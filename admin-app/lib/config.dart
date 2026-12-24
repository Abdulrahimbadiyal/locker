// Default points at the live server so an installed APK works out of the box.
// Override for local testing with --dart-define=API_BASE=http://10.0.2.2:4000
const String apiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'https://applock.orbit-group.online',
);
const String appVersion = '1.4.5';
// Must match versionCode in pubspec.yaml (version: 1.4.1+6). Used to detect updates.
const int appVersionCode = 10;

/// Permissions the super admin can grant a team member (mirrors the server's GRANTABLE).
const Map<String, String> grantable = {
  'release_device': 'Release devices (remove the lock app)',
  'view_kyc': 'View full PAN / Aadhaar',
  'create_device': 'Create devices / accounts',
  'create_plan': 'Create EMI plans',
  'set_app_policy': 'Set app / camera policy',
  'set_restrictions': 'Set device restrictions',
  'sms_command': 'Send offline SMS commands',
  'all_retailers': 'Work across every store',
};
