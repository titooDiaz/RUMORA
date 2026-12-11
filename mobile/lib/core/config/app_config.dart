class AppConfig {
  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:8787',
  );

  static const bool enableDevLogin = bool.fromEnvironment(
    'ENABLE_DEV_LOGIN',
    defaultValue: true,
  );

  static const String googleServerClientId = String.fromEnvironment(
    'GOOGLE_SERVER_CLIENT_ID',
    defaultValue:
        '269749108907-q2tujh7cseofjfua62hahn52amohtnvm.apps.googleusercontent.com',
  );

  static const String appVersion = '1.0.0';
}
