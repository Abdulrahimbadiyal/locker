# Test cases

Three layers. Run the first two on every change; run the third on real handsets before a release.

| Layer | Command | What it proves |
|---|---|---|
| Server | `cd server && npm test` | API rules, incl. `test/loan-control.test.js`: acknowledgement and every control end to end |
| Client (Flutter) | `cd app && flutter test` | Setup flow, lock screen, loan figures, what the phone reports back |
| Live | open `/admin/control.html` | Every control against a running server, confirmed by a phone |

## Live check with the Locker Control page

`http://<server>/admin/control.html`, signed in as an admin. Left: the retailer console.
Right: the phone.

- **Client 2 (browser phone).** Pick a device that is not activated and activate it on the
  phone in the page. It is a real client of the device API and polls every 2 seconds.
- **Android phone.** Activate the device from the Android app instead. The phone in the page
  then mirrors what the handset last reported (the app polls every 10 seconds while open,
  the background service every 25).

The **Control check** panel turns a control green only when the phone confirms it.

## Android handset cases

Setup for each handset: factory reset, skip adding a Google account, install the APK, then

```
adb shell dpm set-device-owner com.locker.locker_app/com.locker.locker_app.LockerAdminReceiver
```

Run TC-01 to TC-14 once as Device Owner. TC-15 covers a phone that is not Device Owner.

| ID | Case | Steps | Expected on the phone | Expected in the console |
|---|---|---|---|---|
| TC-01 | Wrong code | Enter `LK-WRONG`, Continue | "not recognised", stays on step 1 | Device still "not activated" |
| TC-02 | Loan shown before agreeing | Enter the real code, Continue | Retailer, price, down payment, instalments, overdue, list of controls | Nothing changes yet |
| TC-03 | Acknowledgement is required | Try Activate with no name, or no tick | Button stays disabled | Controls stay greyed out |
| TC-04 | Activate | Type name, tick, Acknowledge & activate | Home screen with "My loan" | "Acknowledged by <name> on <date>", Device Owner, online |
| TC-05 | Lock | Lock device | Red lock screen within one poll; Home, Back, Recents do nothing | Locked; Lock check green |
| TC-06 | Lock survives reboot | Reboot while locked | Lock screen returns after boot without opening the app | Stays Locked |
| TC-07 | Emergency call | On the lock screen tap Emergency call, and Call support | Dialer opens with 112 / the support number | - |
| TC-08 | Lock message | Set message | New text on the lock screen | Lock message check green |
| TC-09 | Unlock | Unlock | Lock screen goes, phone usable | Unlocked; Unlock check green |
| TC-10 | Reminder and alarm | Send reminder; Sound alarm | Notification appears; alarm sound and vibration | Both checks green |
| TC-11 | App blocking | Block an installed app; toggle Camera | App icon greyed, will not open; camera app reports it is disabled | App blocking check green |
| TC-12 | Restrictions | Turn on Factory reset, Safe boot, Developer options, USB transfer | Settings shows each as blocked by admin; ADB stops when Developer options is restricted | Restrictions check green |
| TC-13 | Location | Request location (location permission granted, GPS on) | - | Pin and coordinates; Location check green |
| TC-14 | Offline SMS lock | Airplane mode off but mobile data and Wi-Fi off; send the SMS text from another phone | Lock screen with "LOCKED VIA SMS" | After data returns: "Locked by SMS" |
| TC-15 | Pay to unlock | Lock, then Mark instalment paid until Overdue is 0 | Stays locked while anything is overdue, unlocks on the last one | Outstanding drops ₹2,000 each time; auto-unlocked |
| TC-16 | Not Device Owner | Repeat TC-04, TC-05 on a phone without the `dpm` step | Lock screen shows but Home leaves it; apps and restrictions do not apply | "not Device Owner"; App blocking and Restrictions stay amber |
| TC-17 | SIM change | Swap the SIM, open the app | - | "SIM changed" on the device in the admin list |
| TC-18 | App killed | Swipe the app away, then Lock | Lock screen comes up within ~25 s (foreground service) | Locked |

| TC-19 | IMEI binding | Create an account with phone A's IMEI, enter the code on phone B (Device Owner) | "belongs to a different phone" | Device stays "not activated"; `imei_mismatch` in Reports |
| TC-20 | Uninstall blocked | As Device Owner, try to uninstall Locker from Settings | Uninstall is greyed out / "blocked by admin" | "Uninstall protection is ON" |
| TC-21 | Release | Control, Release phone & allow uninstall | "This phone has been released"; uninstall now works | Released; customer moves to Closed |
| TC-22 | Team access | Sign in as a staff member without "Remove client app" | - | Release button disabled; API returns 403 |

## Accounts and EMI (admin page)

| ID | Case | Expected |
|---|---|---|
| AC-01 | New account: price 40,000, advance 10,000, 12% reducing, 10 EMIs, fee 500 | Loan 30,000; EMI 3,167.46; interest 1,674.61; collect now 10,500 |
| AC-02 | Same at 0% | EMI 3,000; no interest; fee still listed |
| AC-03 | Wrong PAN, Aadhaar or IMEI | Refused with the reason; nothing is created |
| AC-04 | Customers: tick "EMI received" on the first EMI | EMIs paid 1, balance 9, Received and Outstanding move by one EMI |
| AC-05 | Customers: filter chips | Not activated, Active, Default (an EMI is late), Suspended (phone locked), Closed (all paid or released) |
| AC-06 | An EMI passes its due date | Customer shows Default; the phone is NOT locked until you press Lock |

Handsets to cover, since vendors differ in how hard they kill background apps and how they
treat lock-task mode:

| Android | Example handsets | Watch for |
|---|---|---|
| 8 to 9 | older Samsung J/A, Redmi 6/7 | SMS receiver, lock-task keyguard feature |
| 10 to 11 | Realme, Vivo Y, Oppo A | Battery optimisation killing the service (TC-18) |
| 12 to 13 | Samsung A/M, Redmi Note, ZTE Blade | Background activity start limits (TC-06, TC-18), notification permission (TC-10) |
| 14 to 15 | Pixel, Samsung, ZTE nubia | Foreground-service type, restricted settings for sideloaded apps |

TC-12 turns off USB debugging on the handset. Turn Developer options back on from the
console before you need `adb` again.
