import 'dart:async';
import 'dart:io' show Platform;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_sign_in/google_sign_in.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../models/models.dart';

final apiClientProvider = Provider<RumoraApiClient>((ref) {
  return RumoraApiClient();
});

class AuthState {
  final bool initialized;
  final bool loading;
  final RumoraUser? user;
  final Map<String, dynamic>? preferences;
  final String? error;

  const AuthState({
    this.initialized = false,
    this.loading = false,
    this.user,
    this.preferences,
    this.error,
  });

  bool get isAuthenticated => user != null;

  AuthState copyWith({
    bool? initialized,
    bool? loading,
    RumoraUser? user,
    bool clearUser = false,
    Map<String, dynamic>? preferences,
    String? error,
    bool clearError = false,
  }) =>
      AuthState(
        initialized: initialized ?? this.initialized,
        loading: loading ?? this.loading,
        user: clearUser ? null : (user ?? this.user),
        preferences: clearUser ? null : (preferences ?? this.preferences),
        error: clearError ? null : (error ?? this.error),
      );
}

class AuthNotifier extends StateNotifier<AuthState> {
  final RumoraApiClient api;
  StreamSubscription<String>? _tokenRefreshSubscription;

  AuthNotifier({required this.api}) : super(const AuthState());

  @override
  void dispose() {
    unawaited(_tokenRefreshSubscription?.cancel());
    super.dispose();
  }

  String _platformName() {
    if (kIsWeb) return 'web';
    return Platform.isIOS ? 'ios' : 'android';
  }

  Future<void> restoreSession() async {
    state = state.copyWith(loading: true, clearError: true);
    final firebaseUser = FirebaseAuth.instance.currentUser;
    if (firebaseUser == null) {
      state =
          state.copyWith(initialized: true, loading: false, clearUser: true);
      return;
    }
    try {
      final res = await api.get('/api/v1/auth/me');
      state = state.copyWith(
        initialized: true,
        loading: false,
        user: RumoraUser.fromJson(res['user'] as Map<String, dynamic>),
        preferences: res['preferences'] as Map<String, dynamic>?,
      );
      if (FirebaseAuth.instance.currentUser != null) {
        await _registerMessagingToken(requestPermission: false);
      }
    } catch (_) {
      state =
          state.copyWith(initialized: true, loading: false, clearUser: true);
    }
  }

  Future<bool> signInWithGoogle() async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final googleSignIn = GoogleSignIn(
        scopes: const ['email', 'profile'],
        serverClientId: AppConfig.googleServerClientId.isNotEmpty
            ? AppConfig.googleServerClientId
            : null,
      );
      final account = await googleSignIn.signIn();
      if (account == null) {
        state = state.copyWith(loading: false);
        return false;
      }
      final auth = await account.authentication;
      final idToken = auth.idToken;
      if (idToken == null || idToken.isEmpty) {
        throw Exception(
            'No se recibió idToken de Google. Configura GOOGLE_SERVER_CLIENT_ID.');
      }
      await FirebaseAuth.instance.signInWithCredential(
        GoogleAuthProvider.credential(
          idToken: idToken,
          accessToken: auth.accessToken,
        ),
      );
      final firebaseIdToken =
          await FirebaseAuth.instance.currentUser?.getIdToken();
      if (firebaseIdToken == null || firebaseIdToken.isEmpty) {
        throw Exception('Firebase no entregó un token de sesión válido.');
      }
      final res = await api.post('/api/v1/auth/firebase', data: {
        'idToken': firebaseIdToken,
        'platform': _platformName(),
      });
      state = state.copyWith(
        initialized: true,
        loading: false,
        user: RumoraUser.fromJson(res['user'] as Map<String, dynamic>),
      );
      await _registerMessagingToken();
      return true;
    } catch (e) {
      state = state.copyWith(loading: false, error: e.toString());
      return false;
    }
  }

  Future<void> refreshMe() async {
    try {
      final res = await api.get('/api/v1/auth/me');
      state = state.copyWith(
        user: RumoraUser.fromJson(res['user'] as Map<String, dynamic>),
        preferences: res['preferences'] as Map<String, dynamic>?,
      );
    } catch (_) {}
  }

  Future<void> logout({bool allDevices = false}) async {
    await _removeMessagingToken();
    await _tokenRefreshSubscription?.cancel();
    _tokenRefreshSubscription = null;
    try {
      await api.post('/api/v1/auth/logout?all=$allDevices');
    } catch (_) {}
    await FirebaseAuth.instance.signOut();
    state = const AuthState(initialized: true);
  }

  Future<void> _registerMessagingToken({bool requestPermission = true}) async {
    if (kIsWeb) return;
    try {
      final messaging = FirebaseMessaging.instance;
      var settings = await messaging.getNotificationSettings();
      if (settings.authorizationStatus == AuthorizationStatus.notDetermined &&
          requestPermission) {
        settings = await messaging.requestPermission();
      }
      if (settings.authorizationStatus != AuthorizationStatus.authorized &&
          settings.authorizationStatus != AuthorizationStatus.provisional) {
        return;
      }

      final token = await messaging.getToken();
      if (token != null && token.isNotEmpty) {
        await _sendMessagingToken(token);
      }

      _tokenRefreshSubscription ??= messaging.onTokenRefresh.listen((token) {
        unawaited(_sendMessagingToken(token).catchError((Object error) {
          debugPrint('Failed to register refreshed FCM token: $error');
        }));
      });
    } catch (error) {
      debugPrint('Failed to register FCM token: $error');
    }
  }

  Future<void> _sendMessagingToken(String token) async {
    await api.post('/api/v1/notifications/device-tokens', data: {
      'token': token,
      'platform': _platformName(),
    });
  }

  Future<void> _removeMessagingToken() async {
    if (kIsWeb) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null && token.isNotEmpty) {
        await api.delete(
          '/api/v1/notifications/device-tokens/${Uri.encodeComponent(token)}',
        );
      }
    } catch (error) {
      debugPrint('Failed to remove FCM token: $error');
    }
  }

  Future<void> deleteAccount() async {
    await api.delete('/api/v1/auth/account');
    await FirebaseAuth.instance.signOut();
    state = const AuthState(initialized: true);
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  return AuthNotifier(api: ref.watch(apiClientProvider));
});

final locationsProvider = FutureProvider<List<RumoraLocation>>((ref) async {
  final api = ref.watch(apiClientProvider);
  final res = await api.get('/api/v1/locations');
  return (res['locations'] as List<dynamic>? ?? const [])
      .map((e) => RumoraLocation.fromJson(e as Map<String, dynamic>))
      .toList();
});
