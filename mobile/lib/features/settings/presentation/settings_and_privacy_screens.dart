import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 20: Configuración (Notificaciones personalizables, Identidad, Negocios, Cierre de sesión)
class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _notifyComments = true;
  bool _notifyReplies = true;
  bool _notifyReactions = true;
  bool _notifyTrends = true;
  bool _notifyEvents = true;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final p = ref.read(authProvider).preferences;
    if (p != null) {
      _notifyComments = p['notify_comments'] != 0;
      _notifyReplies = p['notify_replies'] != 0;
      _notifyReactions = p['notify_reactions'] != 0;
      _notifyTrends = p['notify_trends'] != 0;
      _notifyEvents = p['notify_events'] != 0;
    }
  }

  Future<void> _savePrefs() async {
    setState(() => _saving = true);
    try {
      await ref.read(apiClientProvider).patch('/api/v1/users/me/preferences', data: {
        'notifyComments': _notifyComments,
        'notifyReplies': _notifyReplies,
        'notifyReactions': _notifyReactions,
        'notifyTrends': _notifyTrends,
        'notifyEvents': _notifyEvents,
      });
      await ref.read(authProvider.notifier).refreshMe();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Preferencias guardadas')),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;

    return Scaffold(
      appBar: AppBar(title: const Text('Configuración')),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Card(
            child: Column(
              children: [
                const ListTile(
                  title: Text('Notificaciones personalizables', style: TextStyle(fontWeight: FontWeight.w800)),
                ),
                SwitchListTile(
                  title: const Text('Comentarios'),
                  value: _notifyComments,
                  onChanged: (v) => setState(() => _notifyComments = v),
                ),
                SwitchListTile(
                  title: const Text('Respuestas'),
                  value: _notifyReplies,
                  onChanged: (v) => setState(() => _notifyReplies = v),
                ),
                SwitchListTile(
                  title: const Text('Reacciones'),
                  value: _notifyReactions,
                  onChanged: (v) => setState(() => _notifyReactions = v),
                ),
                SwitchListTile(
                  title: const Text('Tendencias locales'),
                  value: _notifyTrends,
                  onChanged: (v) => setState(() => _notifyTrends = v),
                ),
                SwitchListTile(
                  title: const Text('Eventos'),
                  value: _notifyEvents,
                  onChanged: (v) => setState(() => _notifyEvents = v),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
                  child: SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: _saving ? null : _savePrefs,
                      child: Text(_saving ? 'Guardando...' : 'Guardar preferencias'),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.location_on_outlined),
                  title: const Text('Ubicación aproximada'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/location?fromSettings=true'),
                ),
                ListTile(
                  leading: const Icon(Icons.privacy_tip_outlined),
                  title: const Text('Privacidad, bloqueos y Ley 1581'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/privacy'),
                ),
                ListTile(
                  leading: const Icon(Icons.flag_outlined),
                  title: const Text('Reportes y apelaciones'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/reports'),
                ),
                ListTile(
                  leading: const Icon(Icons.storefront_outlined),
                  title: const Text('Gestión comercial y publicidad'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/advertising/business'),
                ),
                if (user?.isAdmin == true)
                  ListTile(
                    leading: const Icon(Icons.admin_panel_settings_outlined, color: RumoraColors.turquoiseDark),
                    title: const Text('Panel administrativo'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.push('/admin'),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () async {
              await ref.read(authProvider.notifier).logout();
              if (context.mounted) context.go('/welcome');
            },
            icon: const Icon(Icons.logout, color: RumoraColors.danger),
            label: const Text('Cerrar sesión', style: TextStyle(color: RumoraColors.danger)),
          ),
        ],
      ),
    );
  }
}

/// Screen 21: Privacidad (Recomendaciones geográficas, Bloqueos, Ley 1581, Eliminar cuenta)
class PrivacyScreen extends ConsumerStatefulWidget {
  const PrivacyScreen({super.key});

  @override
  ConsumerState<PrivacyScreen> createState() => _PrivacyScreenState();
}

class _PrivacyScreenState extends ConsumerState<PrivacyScreen> {
  bool _allowGeoRecs = true;
  List<Map<String, dynamic>> _blocks = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    final p = ref.read(authProvider).preferences;
    _allowGeoRecs = p?['allow_location_recommendations'] != 0;
    _loadBlocks();
  }

  Future<void> _loadBlocks() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/users/me/blocks');
      setState(() {
        _blocks = (res['blocks'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Privacidad y datos')),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Card(
            child: SwitchListTile(
              title: const Text('Recomendaciones por ubicación aproximada'),
              subtitle: const Text('Solo usa tu barrio/municipio/universidad seleccionado, nunca rastreo GPS.'),
              value: _allowGeoRecs,
              onChanged: (v) async {
                setState(() => _allowGeoRecs = v);
                await ref.read(apiClientProvider).patch('/api/v1/users/me/preferences', data: {
                  'allowLocationRecommendations': v,
                });
                await ref.read(authProvider.notifier).refreshMe();
              },
            ),
          ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Usuarios bloqueados', style: TextStyle(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  if (_loading)
                    const CircularProgressIndicator()
                  else if (_blocks.isEmpty)
                    const Text('No tienes usuarios bloqueados.', style: TextStyle(color: RumoraColors.textSecondary))
                  else
                    ..._blocks.map(
                      (b) => ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text('@${b['username']}'),
                        trailing: TextButton(
                          onPressed: () async {
                            await ref.read(apiClientProvider).delete('/api/v1/users/${b['id']}/block');
                            await _loadBlocks();
                          },
                          child: const Text('Desbloquear'),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Protección de Datos (Ley 1581 de 2012)', style: TextStyle(fontWeight: FontWeight.w800)),
                  SizedBox(height: 6),
                  Text(
                    'RUMORA nunca entrega datos personales a anunciantes, elimina metadatos EXIF de imágenes y protege el anonimato frente a usuarios y moderadores comunitarios. Puedes suprimir tu cuenta en cualquier momento.',
                    style: TextStyle(fontSize: 13, height: 1.4),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          ElevatedButton.icon(
            style: ElevatedButton.styleFrom(backgroundColor: RumoraColors.danger),
            icon: const Icon(Icons.delete_forever_rounded),
            label: const Text('Eliminar mi cuenta permanentemente'),
            onPressed: () async {
              final ok = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: const Text('¿Eliminar cuenta?'),
                  content: const Text(
                    'Se cerrarán tus sesiones y se suprimirán tus datos identificables según la Ley 1581. Esta acción no se puede deshacer.',
                  ),
                  actions: [
                    TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(backgroundColor: RumoraColors.danger),
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Sí, eliminar'),
                    ),
                  ],
                ),
              );
              if (ok == true) {
                await ref.read(authProvider.notifier).deleteAccount();
                if (context.mounted) context.go('/welcome');
              }
            },
          ),
        ],
      ),
    );
  }
}
