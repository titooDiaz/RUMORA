import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'app/router.dart';
import 'core/theme/rumora_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Firebase.initializeApp();
  runApp(const ProviderScope(child: RumoraApp()));
}

class RumoraApp extends StatelessWidget {
  const RumoraApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'RUMORA',
      debugShowCheckedModeBanner: false,
      theme: RumoraTheme.light(),
      routerConfig: rumoraRouter,
    );
  }
}
