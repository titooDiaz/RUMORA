class AppConfig {
  static const bool _isReleaseMode = bool.fromEnvironment('dart.vm.product') ||
      bool.fromEnvironment('dart.vm.profile');
  static const String _configuredApiBaseUrl =
      String.fromEnvironment('API_BASE_URL');
  static const String _firebaseApiBaseUrl =
      'https://rumora-ae053.web.app';

  static String get apiBaseUrl {
    final apiUrl = _configuredApiBaseUrl.isNotEmpty
        ? _configuredApiBaseUrl
        : _firebaseApiBaseUrl;
    if (_isReleaseMode && Uri.tryParse(apiUrl)?.scheme != 'https') {
      throw StateError('Release builds require an HTTPS API_BASE_URL.');
    }
    return apiUrl;
  }

  static const String googleServerClientId = String.fromEnvironment(
    'GOOGLE_SERVER_CLIENT_ID',
    defaultValue:
        '269749108907-q2tujh7cseofjfua62hahn52amohtnvm.apps.googleusercontent.com',
  );

  static const String appVersion = '1.0.0';
}
