const String apiBase =
    String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:4000');
const String appVersion = '0.9.0';
// Must match versionCode in pubspec.yaml (version: 0.9.0+9). Used to detect updates.
const int appVersionCode = 9;
