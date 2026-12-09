import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 17: Notificaciones
class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  List<Map<String, dynamic>> _items = [];
  int _unread = 0;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!ref.read(authProvider).isAuthenticated) {
      setState(() => _loading = false);
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/notifications');
      setState(() {
        _unread = (res['unreadCount'] as num?)?.toInt() ?? 0;
        _items = (res['notifications'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    if (!auth.isAuthenticated) {
      return Scaffold(
        body: RumoraEmptyState(
          icon: Icons.notifications_none_rounded,
          title: 'Tus notificaciones',
          message: 'Inicia sesión para recibir alertas configurables de comentarios, comunidades y tendencias.',
          actionLabel: 'Iniciar sesión',
          onAction: () => context.go('/login'),
        ),
      );
    }

    return Scaffold(
      body: Column(
        children: [
          RumoraGradientHeader(
            title: 'Notificaciones',
            subtitle: _unread > 0 ? '$_unread sin leer' : 'Todo al día',
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_unread > 0)
                  IconButton(
                    tooltip: 'Marcar todo como leído',
                    icon: const Icon(Icons.done_all_rounded, color: Color(0xFF0E3531)),
                    onPressed: () async {
                      await ref.read(apiClientProvider).post('/api/v1/notifications/read-all');
                      await _load();
                    },
                  ),
                IconButton(
                  tooltip: 'Preferencias',
                  icon: const Icon(Icons.tune_rounded, color: Color(0xFF0E3531)),
                  onPressed: () => context.push('/settings'),
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? RumoraEmptyState(icon: Icons.notifications_off, title: 'Error', message: _error!, actionLabel: 'Reintentar', onAction: _load)
                    : _items.isEmpty
                        ? const RumoraEmptyState(
                            icon: Icons.notifications_none_rounded,
                            title: 'Sin notificaciones',
                            message: 'Aquí verás comentarios, respuestas, reacciones y novedades de tus comunidades.',
                          )
                        : RefreshIndicator(
                            onRefresh: _load,
                            child: ListView.builder(
                              itemCount: _items.length,
                              itemBuilder: (ctx, i) {
                                final n = _items[i];
                                final isRead = n['isRead'] == true;
                                final data = (n['data'] as Map<String, dynamic>?) ?? const {};
                                return Card(
                                  color: isRead ? RumoraColors.white : RumoraColors.mint.withValues(alpha: 0.25),
                                  child: ListTile(
                                    leading: CircleAvatar(
                                      backgroundColor: RumoraColors.mint.withValues(alpha: 0.7),
                                      child: const Icon(Icons.notifications_active_outlined, color: RumoraColors.turquoiseDark),
                                    ),
                                    title: Text(n['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                    subtitle: Text(n['body'] as String? ?? ''),
                                    onTap: () async {
                                      if (!isRead) {
                                        await ref.read(apiClientProvider).post('/api/v1/notifications/${n['id']}/read');
                                      }
                                      if (!context.mounted) return;
                                      if (data['postId'] != null) {
                                        context.push('/posts/${data['postId']}');
                                      } else if (data['communityId'] != null) {
                                        context.push('/communities/${data['communityId']}');
                                      } else {
                                        await _load();
                                      }
                                    },
                                  ),
                                );
                              },
                            ),
                          ),
          ),
        ],
      ),
    );
  }
}
