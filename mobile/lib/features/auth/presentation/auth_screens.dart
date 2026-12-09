import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/config/app_config.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 1: Splash
class SplashScreen extends ConsumerStatefulWidget {
  const SplashScreen({super.key});

  @override
  ConsumerState<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends ConsumerState<SplashScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() async {
      await ref.read(authProvider.notifier).restoreSession();
      if (!mounted) return;
      final auth = ref.read(authProvider);
      if (auth.isAuthenticated) {
        if (auth.user!.onboardingCompleted) {
          context.go('/feed');
        } else {
          context.go('/location');
        }
      } else {
        context.go('/welcome');
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(gradient: RumoraColors.headerGradient),
        child: const Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              CircleAvatar(
                radius: 38,
                backgroundColor: RumoraColors.white,
                child: Icon(Icons.forum_rounded, size: 38, color: RumoraColors.turquoise),
              ),
              SizedBox(height: 16),
              Text(
                'RUMORA',
                style: TextStyle(
                  fontSize: 30,
                  fontWeight: FontWeight.w900,
                  letterSpacing: 1.5,
                  color: Color(0xFF0E3531),
                ),
              ),
              SizedBox(height: 6),
              Text(
                'Descubre lo que está pasando cerca de ti',
                style: TextStyle(color: Color(0xFF1F544E), fontWeight: FontWeight.w600),
              ),
              SizedBox(height: 24),
              CircularProgressIndicator(color: Color(0xFF0E3531)),
            ],
          ),
        ),
      ),
    );
  }
}

/// Screen 2: Bienvenida
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                gradient: RumoraColors.headerGradient,
                borderRadius: BorderRadius.circular(28),
              ),
              child: const Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.location_city_rounded, size: 44, color: Color(0xFF0E3531)),
                  SizedBox(height: 16),
                  Text(
                    'RUMORA',
                    style: TextStyle(
                      fontSize: 32,
                      fontWeight: FontWeight.w900,
                      color: Color(0xFF0E3531),
                    ),
                  ),
                  SizedBox(height: 8),
                  Text(
                    'Descubre lo que está pasando cerca de ti.',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF124640),
                    ),
                  ),
                  SizedBox(height: 10),
                  Text(
                    'Comunidades locales en Bucaramanga, Floridablanca, Girón, Piedecuesta y la UIS. Publica con tu perfil, seudónimo o de forma anónima.',
                    style: TextStyle(color: Color(0xFF1F544E), height: 1.4),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 24),
            const _FeatureBullet(
              icon: Icons.shield_outlined,
              text: 'Ubicación opcional y aproximada: nunca exigimos GPS.',
            ),
            const _FeatureBullet(
              icon: Icons.visibility_off_outlined,
              text: 'Identidad mixta: pública, seudónimo o anónima real.',
            ),
            const _FeatureBullet(
              icon: Icons.groups_rounded,
              text: 'Crea tus propias comunidades públicas o privadas.',
            ),
            const SizedBox(height: 28),
            ElevatedButton(
              onPressed: () => context.go('/login'),
              child: const Text('Comenzar'),
            ),
            const SizedBox(height: 10),
            TextButton(
              onPressed: () => context.go('/feed'),
              child: const Text('Explorar Bucaramanga primero'),
            ),
          ],
        ),
      ),
    );
  }
}

class _FeatureBullet extends StatelessWidget {
  final IconData icon;
  final String text;
  const _FeatureBullet({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          CircleAvatar(
            radius: 16,
            backgroundColor: RumoraColors.mint.withValues(alpha: 0.6),
            child: Icon(icon, size: 17, color: RumoraColors.turquoiseDark),
          ),
          const SizedBox(width: 12),
          Expanded(child: Text(text, style: const TextStyle(fontSize: 13.5))),
        ],
      ),
    );
  }
}

/// Screen 3: Login (Google OAuth + Dev Login only when enabled)
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _emailCtrl = TextEditingController(text: 'estudiante@rumora.local');
  final _usernameCtrl = TextEditingController(text: 'vecino_bga');
  bool _showDev = false;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _usernameCtrl.dispose();
    super.dispose();
  }

  Future<void> _afterAuth() async {
    if (!mounted) return;
    final user = ref.read(authProvider).user;
    if (user == null) return;
    if (user.onboardingCompleted) {
      context.go('/feed');
    } else {
      context.go('/location');
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Iniciar sesión')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(22),
          children: [
            const Text(
              'Bienvenido a RUMORA',
              style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            const Text(
              'Lanzamiento abierto para toda Bucaramanga y su área metropolitana. No necesitas correo universitario ni invitación.',
              style: TextStyle(color: RumoraColors.textSecondary, height: 1.4),
            ),
            const SizedBox(height: 22),
            if (auth.error != null)
              Container(
                margin: const EdgeInsets.only(bottom: 14),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFFFFF3F3),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: RumoraColors.danger.withValues(alpha: 0.4)),
                ),
                child: Text(auth.error!, style: const TextStyle(color: RumoraColors.danger, fontSize: 13)),
              ),
            ElevatedButton.icon(
              onPressed: auth.loading
                  ? null
                  : () async {
                      final ok = await ref.read(authProvider.notifier).signInWithGoogle();
                      if (ok) await _afterAuth();
                    },
              icon: const Icon(Icons.login_rounded),
              label: Text(auth.loading ? 'Verificando...' : 'Continuar con Google'),
            ),
            const SizedBox(height: 16),
            const Text(
              'Verificamos tu token de Google directamente en el servidor. Nunca almacenamos tu contraseña.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: RumoraColors.textSecondary),
            ),
            if (AppConfig.enableDevLogin) ...[
              const SizedBox(height: 28),
              OutlinedButton(
                onPressed: () => setState(() => _showDev = !_showDev),
                child: Text(_showDev ? 'Ocultar acceso de pruebas local' : 'Acceso rápido local (Dev)'),
              ),
              if (_showDev) ...[
                const SizedBox(height: 12),
                TextField(
                  controller: _emailCtrl,
                  decoration: const InputDecoration(labelText: 'Correo local'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _usernameCtrl,
                  decoration: const InputDecoration(labelText: 'Nombre de usuario'),
                ),
                const SizedBox(height: 12),
                ElevatedButton(
                  onPressed: auth.loading
                      ? null
                      : () async {
                          final ok = await ref.read(authProvider.notifier).signInDev(
                                email: _emailCtrl.text,
                                username: _usernameCtrl.text,
                              );
                          if (ok) await _afterAuth();
                        },
                  child: const Text('Entrar en modo local'),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}
