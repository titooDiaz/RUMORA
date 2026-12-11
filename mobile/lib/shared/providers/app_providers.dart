import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_sign_in/google_sign_in.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../../core/storage/token_storage.dart';
import '../models/models.dart';

final tokenStorageProvider = Provider<TokenStorage>((ref) => TokenStorage());

final apiClientProvider = Provider<RumoraApiClient>((ref) {
  return RumoraApiClient(tokenStorage: ref.watch(tokenStorageProvider));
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
  final TokenStorage storage;

  AuthNotifier({required this.api, required this.storage}) : super(const AuthState());

  String _platformName() {
    if (kIsWeb) return 'web';
    return Platform.isIOS ? 'ios' : 'android';
  }

  Future<void> restoreSession() async {
    state = state.copyWith(loading: true, clearError: true);
    final token = await storage.getAccessToken();
    if (token == null || token.isEmpty) {
      state = state.copyWith(initialized: true, loading: false, clearUser: true);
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
    } catch (_) {
      await storage.clear();
      state = state.copyWith(initialized: true, loading: false, clearUser: true);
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
        throw Exception('No se recibió idToken de Google. Configura GOOGLE_SERVER_CLIENT_ID.');
      }
      await FirebaseAuth.instance.signInWithCredential(
        GoogleAuthProvider.credential(
          idToken: idToken,
          accessToken: auth.accessToken,
        ),
      );
      final res = await api.post('/api/v1/auth/google', data: {
        'idToken': idToken,
        'platform': _platformName(),
      });
      await storage.saveTokens(
        accessToken: res['accessToken'] as String,
        refreshToken: res['refreshToken'] as String,
      );
      state = state.copyWith(
        initialized: true,
        loading: false,
        user: RumoraUser.fromJson(res['user'] as Map<String, dynamic>),
      );
      return true;
    } catch (e) {
      state = state.copyWith(loading: false, error: e.toString());
      return false;
    }
  }

  Future<bool> signInDev({
    required String email,
    required String username,
    String? displayName,
  }) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await api.post('/api/v1/auth/dev-login', data: {
        'email': email.trim(),
        'username': username.trim(),
        'displayName': (displayName ?? username).trim(),
        'platform': _platformName(),
      });
      await storage.saveTokens(
        accessToken: res['accessToken'] as String,
        refreshToken: res['refreshToken'] as String,
      );
      state = state.copyWith(
        initialized: true,
        loading: false,
        user: RumoraUser.fromJson(res['user'] as Map<String, dynamic>),
      );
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
    try {
      await api.post('/api/v1/auth/logout?all=$allDevices');
    } catch (_) {}
    await storage.clear();
    await FirebaseAuth.instance.signOut();
    state = const AuthState(initialized: true);
  }

  Future<void> deleteAccount() async {
    await api.delete('/api/v1/auth/account');
    await storage.clear();
    await FirebaseAuth.instance.signOut();
    state = const AuthState(initialized: true);
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  return AuthNotifier(
    api: ref.watch(apiClientProvider),
    storage: ref.watch(tokenStorageProvider),
  );
});

final locationsProvider = FutureProvider<List<RumoraLocation>>((ref) async {
  final api = ref.watch(apiClientProvider);
  final res = await api.get('/api/v1/locations');
  return (res['locations'] as List<dynamic>? ?? const [])
      .map((e) => RumoraLocation.fromJson(e as Map<String, dynamic>))
      .toList();
});
