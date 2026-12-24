import 'package:flutter/material.dart';
import 'money.dart';
import 'theme.dart';
import 'permissions.dart';
import 'permissions_screen.dart';

// The activated phone's main screen: a Home tab (loan + active controls + agreement)
// and a Permissions tab, so the customer can grant anything skipped at install without
// ever being trapped on a blocking screen.
class StatusScreen extends StatefulWidget {
  final String contact;
  final Map<String, dynamic>? loan;
  final int blockedCount, restrictionCount;
  final bool cameraDisabled;
  final Future<Map<String, dynamic>> Function()? loadAgreement;
  final bool updateAvailable;
  final String updateVersion;
  final Future<void> Function()? onUpdate;
  final Future<bool> Function()? onCheckUpdate;
  final String appVersion;
  final Permissions? permissions;
  final bool missingPerms;
  final VoidCallback? onPermsChanged;
  const StatusScreen(
      {super.key,
      required this.contact,
      this.loan,
      this.blockedCount = 0,
      this.restrictionCount = 0,
      this.cameraDisabled = false,
      this.loadAgreement,
      this.updateAvailable = false,
      this.updateVersion = '',
      this.onUpdate,
      this.onCheckUpdate,
      this.appVersion = '',
      this.permissions,
      this.missingPerms = false,
      this.onPermsChanged});

  @override
  State<StatusScreen> createState() => _StatusScreenState();
}

class _StatusScreenState extends State<StatusScreen> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    final home = _HomeBody(
      contact: widget.contact,
      loan: widget.loan,
      blockedCount: widget.blockedCount,
      restrictionCount: widget.restrictionCount,
      cameraDisabled: widget.cameraDisabled,
      loadAgreement: widget.loadAgreement,
      updateAvailable: widget.updateAvailable,
      updateVersion: widget.updateVersion,
      onUpdate: widget.onUpdate,
    );
    return Scaffold(
      appBar: AppBar(
          title: const Row(children: [
        Icon(Icons.lock_outline, color: Brand.blue),
        SizedBox(width: 8),
        Text('Locker')
      ])),
      body: IndexedStack(index: _tab, children: [
        home,
        PermissionsPanel(
            permissions: widget.permissions,
            enrolled: true,
            onChanged: widget.onPermsChanged),
        _SettingsBody(
            appVersion: widget.appVersion,
            updateVersion: widget.updateVersion,
            onCheckUpdate: widget.onCheckUpdate,
            onUpdate: widget.onUpdate),
      ]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          const NavigationDestination(
              icon: Icon(Icons.home_outlined),
              selectedIcon: Icon(Icons.home),
              label: 'Home'),
          NavigationDestination(
              icon: Badge(
                  isLabelVisible: widget.missingPerms,
                  child: const Icon(Icons.verified_user_outlined)),
              selectedIcon: const Icon(Icons.verified_user),
              label: 'Permissions'),
          const NavigationDestination(
              icon: Icon(Icons.settings_outlined),
              selectedIcon: Icon(Icons.settings),
              label: 'Settings'),
        ],
      ),
    );
  }
}

// Home tab body (no Scaffold/appBar — the tab host provides those).
class _HomeBody extends StatelessWidget {
  final String contact;
  final Map<String, dynamic>? loan;
  final int blockedCount, restrictionCount;
  final bool cameraDisabled;
  final Future<Map<String, dynamic>> Function()? loadAgreement;
  final bool updateAvailable;
  final String updateVersion;
  final Future<void> Function()? onUpdate;
  const _HomeBody(
      {required this.contact,
      this.loan,
      this.blockedCount = 0,
      this.restrictionCount = 0,
      this.cameraDisabled = false,
      this.loadAgreement,
      this.updateAvailable = false,
      this.updateVersion = '',
      this.onUpdate});

  Widget _row(String k, String v, {Color? color}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Text(k, style: const TextStyle(color: Brand.muted)),
        const SizedBox(width: 12),
        Flexible(
            child: Text(v,
                textAlign: TextAlign.end,
                style: TextStyle(fontWeight: FontWeight.w600, color: color))),
      ]));

  void _showAgreement(BuildContext context) {
    showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        builder: (_) => FutureBuilder<Map<String, dynamic>>(
            future: loadAgreement!(),
            builder: (c, snap) {
              if (snap.hasError)
                return const Padding(
                    padding: EdgeInsets.all(24),
                    child: Text(
                        'Could not load your agreement. Try again when online.'));
              if (!snap.hasData)
                return const Padding(
                    padding: EdgeInsets.all(40),
                    child: Center(child: CircularProgressIndicator()));
              final a = snap.data!['acknowledgement'] as Map?;
              final controls = (snap.data!['controls'] as List? ?? const [])
                  .whereType<Map>()
                  .map((e) => (e['label'] ?? '').toString());
              return SafeArea(
                  child: ListView(
                      shrinkWrap: true,
                      padding: const EdgeInsets.all(20),
                      children: [
                    const Text('My agreement',
                        style: TextStyle(
                            fontSize: 20, fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    if (a != null) ...[
                      _row('Signed by', (a['customerName'] ?? '').toString()),
                      _row(
                          'On',
                          (a['agreedAt'] ?? '')
                              .toString()
                              .replaceFirst('T', ' ')
                              .split('.')
                              .first),
                      _row('Terms', (a['termsVersion'] ?? '').toString()),
                    ],
                    const SizedBox(height: 10),
                    const Text('What your financier can do',
                        style: TextStyle(fontWeight: FontWeight.bold)),
                    for (final c in controls)
                      Padding(
                          padding: const EdgeInsets.symmetric(vertical: 3),
                          child: Text('•  $c')),
                  ]));
            }));
  }

  @override
  Widget build(BuildContext context) {
    final l = loan;
    final overdue = l == null ? 0 : (l['overdueCount'] as int? ?? 0);
    final good = overdue == 0;
    final active = <(IconData, String)>[
      if (blockedCount > 0)
        (
          Icons.block,
          '$blockedCount app${blockedCount == 1 ? '' : 's'} suspended'
        ),
      if (cameraDisabled) (Icons.no_photography_outlined, 'Camera disabled'),
      if (restrictionCount > 0)
        (
          Icons.rule,
          '$restrictionCount restriction${restrictionCount == 1 ? '' : 's'} on'
        ),
    ];
    final months = (l?['months'] as num?)?.toInt() ?? 0;
    final paid = (l?['paidCount'] as num?)?.toInt() ?? 0;
    final tone = good ? Brand.green : Brand.amber;
    return ListView(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
        children: [
            if (updateAvailable)
              Container(
                padding: const EdgeInsets.all(14),
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                    color: Brand.blue.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Brand.blue)),
                child: Row(children: [
                  const Icon(Icons.system_update, color: Brand.blue),
                  const SizedBox(width: 10),
                  Expanded(
                      child: Text(
                          'Update available${updateVersion.isNotEmpty ? ' (v$updateVersion)' : ''} — install the latest Locker.',
                          style: const TextStyle(fontWeight: FontWeight.w600))),
                  const SizedBox(width: 8),
                  _UpdateButton(onUpdate: onUpdate),
                ]),
              ),
            // Status hero
            Container(
              padding: const EdgeInsets.all(18),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                  gradient: LinearGradient(
                      colors: good
                          ? const [Brand.navy, Color(0xFF1B3358)]
                          : const [Color(0xFF4A2A06), Color(0xFF7A4A0C)],
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight),
                  borderRadius: BorderRadius.circular(20)),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Icon(
                          good
                              ? Icons.verified_user
                              : Icons.warning_amber_rounded,
                          color: tone,
                          size: 28),
                      const SizedBox(width: 10),
                      Expanded(
                          child: Text(
                              good
                                  ? 'Device active. EMI plan in good standing.'
                                  : 'Payment overdue. Pay to avoid a device lock.',
                              style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700))),
                    ]),
                    if (l != null) ...[
                      const SizedBox(height: 18),
                      const Eyebrow('Outstanding', color: Colors.white60),
                      const SizedBox(height: 2),
                      Text(rupees(l['outstanding']),
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 32,
                              fontWeight: FontWeight.w800)),
                      const SizedBox(height: 14),
                      ClipRRect(
                          borderRadius: BorderRadius.circular(99),
                          child: LinearProgressIndicator(
                              value: months == 0 ? 0 : paid / months,
                              minHeight: 8,
                              backgroundColor: Colors.white24,
                              color: tone)),
                      const SizedBox(height: 6),
                      Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            const Text('EMIs paid',
                                style: TextStyle(color: Colors.white70)),
                            Text('$paid of $months',
                                style: const TextStyle(
                                    color: Colors.white,
                                    fontWeight: FontWeight.w700)),
                          ]),
                    ],
                  ]),
            ),
            if (l != null)
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Row(children: [
                              IconBadge(Icons.receipt_long_outlined, size: 34),
                              SizedBox(width: 10),
                              Text('My loan',
                                  style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 16))
                            ]),
                            const SizedBox(height: 10),
                            _row('Instalments',
                                '${l['months']} × ${rupees(l['instalmentAmount'])}'),
                            if (overdue > 0)
                              _row('Overdue now',
                                  '${rupees(l['overdueAmount'])} ($overdue)',
                                  color: Brand.red),
                            if (l['nextDue'] != null)
                              _row('Next due', l['nextDue']),
                          ]))),
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(children: [
                            IconBadge(Icons.tune, color: Brand.amber, size: 34),
                            SizedBox(width: 10),
                            Text('Controls active now',
                                style: TextStyle(
                                    fontWeight: FontWeight.w800, fontSize: 16))
                          ]),
                          const SizedBox(height: 10),
                          if (active.isEmpty)
                            const Row(children: [
                              Icon(Icons.check_circle_outline,
                                  color: Brand.green, size: 18),
                              SizedBox(width: 8),
                              Text('None')
                            ])
                          else
                            for (final a in active)
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 4),
                                  child: Row(children: [
                                    Icon(a.$1, size: 18, color: Brand.amber),
                                    const SizedBox(width: 8),
                                    Text(a.$2)
                                  ])),
                        ]))),
            if (loadAgreement != null)
              OutlinedButton.icon(
                  onPressed: () => _showAgreement(context),
                  icon: const Icon(Icons.description_outlined),
                  label: const Text('View my agreement')),
            if (contact.isNotEmpty)
              Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.support_agent,
                            size: 18, color: Brand.muted),
                        const SizedBox(width: 6),
                        Text('Support: $contact',
                            style: const TextStyle(color: Brand.muted))
                      ])),
        ]);
  }
}

// Settings tab: current version + a manual "Check for updates" that re-syncs with the
// server and installs the latest build if one is offered.
class _SettingsBody extends StatefulWidget {
  final String appVersion;
  final String updateVersion;
  final Future<bool> Function()? onCheckUpdate;
  final Future<void> Function()? onUpdate;
  const _SettingsBody(
      {required this.appVersion,
      this.updateVersion = '',
      this.onCheckUpdate,
      this.onUpdate});
  @override
  State<_SettingsBody> createState() => _SettingsBodyState();
}

class _SettingsBodyState extends State<_SettingsBody> {
  bool _checking = false;
  bool? _updateAvailable; // null until checked at least once

  Future<void> _check() async {
    if (widget.onCheckUpdate == null) return;
    setState(() => _checking = true);
    bool avail = false;
    try {
      avail = await widget.onCheckUpdate!();
    } catch (_) {/* treat as no result */}
    if (!mounted) return;
    setState(() {
      _checking = false;
      _updateAvailable = avail;
    });
    if (!avail) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(
              "You're on the latest version (v${widget.appVersion}).")));
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), children: [
      Card(
          child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(children: [
                      IconBadge(Icons.system_update, color: Brand.blue, size: 34),
                      SizedBox(width: 10),
                      Text('App updates',
                          style: TextStyle(
                              fontWeight: FontWeight.w800, fontSize: 16)),
                    ]),
                    const SizedBox(height: 12),
                    Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text('Installed version',
                              style: TextStyle(color: Brand.muted)),
                          Text('v${widget.appVersion}',
                              style:
                                  const TextStyle(fontWeight: FontWeight.w600)),
                        ]),
                    const SizedBox(height: 14),
                    if (_updateAvailable == true)
                      Container(
                        padding: const EdgeInsets.all(12),
                        margin: const EdgeInsets.only(bottom: 12),
                        decoration: BoxDecoration(
                            color: Brand.blue.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Brand.blue)),
                        child: Row(children: [
                          Expanded(
                              child: Text(
                                  'Update available${widget.updateVersion.isNotEmpty ? ' (v${widget.updateVersion})' : ''}.',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600))),
                          const SizedBox(width: 8),
                          _UpdateButton(onUpdate: widget.onUpdate),
                        ]),
                      ),
                    SizedBox(
                        width: double.infinity,
                        child: OutlinedButton.icon(
                            onPressed: _checking ? null : _check,
                            icon: _checking
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                        strokeWidth: 2))
                                : const Icon(Icons.refresh),
                            label: Text(_checking
                                ? 'Checking…'
                                : 'Check for updates'))),
                  ]))),
    ]);
  }
}

// Shown after the financier releases the phone: nothing is managed any more.
class ReleasedScreen extends StatelessWidget {
  const ReleasedScreen({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(
        body: SafeArea(
            child: Center(
                child: Padding(
                    padding: EdgeInsets.all(28),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      IconBadge(Icons.lock_open, color: Brand.green, size: 72),
                      SizedBox(height: 16),
                      Text('This phone has been released',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                              fontSize: 22, fontWeight: FontWeight.bold)),
                      SizedBox(height: 10),
                      Text(
                          'Your financier no longer manages this device. You can now uninstall Locker like any other app.',
                          textAlign: TextAlign.center),
                    ])))),
      );
}

// Update button with a short in-progress state, so the customer sees the tap registered.
class _UpdateButton extends StatefulWidget {
  final Future<void> Function()? onUpdate;
  const _UpdateButton({this.onUpdate});
  @override
  State<_UpdateButton> createState() => _UpdateButtonState();
}

class _UpdateButtonState extends State<_UpdateButton> {
  bool _busy = false;
  @override
  Widget build(BuildContext context) => ElevatedButton(
        onPressed: _busy || widget.onUpdate == null
            ? null
            : () async {
                setState(() => _busy = true);
                try {
                  await widget.onUpdate!();
                } finally {
                  if (mounted) setState(() => _busy = false);
                }
              },
        style: ElevatedButton.styleFrom(
            backgroundColor: Brand.blue, foregroundColor: Colors.white),
        child: _busy
            ? const SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(
                    strokeWidth: 2, color: Colors.white))
            : const Text('Update now'),
      );
}
