import 'package:flutter/services.dart' show appFlavor;

const String apiBase = String.fromEnvironment('API_BASE',
    defaultValue: 'https://locker.jodiban.com');
// Built with `--flavor tracker`: this is Safety Tracker, not the EMI Locker app.
const bool trackerMode = appFlavor == 'tracker';
const String appVersion = '0.9.0';
// Must match versionCode in pubspec.yaml (version: 0.9.0+9). Used to detect updates.
const int appVersionCode = 9;
