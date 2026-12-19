const String apiBase =
    String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:4000');
const String appVersion = '0.7.0';
// Must match versionCode in pubspec.yaml (version: 0.7.0+7). Used to detect updates.
const int appVersionCode = 7;
