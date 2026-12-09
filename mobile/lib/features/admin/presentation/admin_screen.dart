import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 23: Panel Administrativo Móvil (Autorizado por rol en backend)
class AdminScreen extends ConsumerStatefulWidget {
  const AdminScreen({super.key});

  @override
  ConsumerState<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends ConsumerState<AdminScreen> {
  Map<String, dynamic>? _dashboard;
  Map<String, dynamic>? _finance;
  List<Map<String, dynamic>> _reports = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      final dash = await api.get('/api/v1/admin/dashboard');
      final fin = await api.get('/api/v1/finance/summary');
      final rep = await api.get('/api/v1/moderation/global/queue');
      setState(() {
        _dashboard = dash;
        _finance = fin;
        _reports = (rep['reports'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;
    if (user?.isAdmin != true) {
      return Scaffold(
        appBar: AppBar(title: const Text('Administración')),
        body: const RumoraEmptyState(
          icon: Icons.lock_outline,
          title: 'Acceso restringido',
          message: 'Esta sección requiere un rol administrativo verificado en el servidor.',
        ),
      );
    }

    final eng = _dashboard?['engagement'] as Map<String, dynamic>?;
    final bal = _finance?['balance'] as Map<String, dynamic>?;
    final inc = _finance?['income'] as Map<String, dynamic>?;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Panel Administrativo'),
        actions: [IconButton(icon: const Icon(Icons.refresh), onPressed: _load)],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? RumoraEmptyState(icon: Icons.error_outline, title: 'Error', message: _error!, actionLabel: 'Reintentar', onAction: _load)
              : ListView(
                  padding: const EdgeInsets.all(14),
                  children: [
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Estadísticas agregadas', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                            const SizedBox(height: 10),
                            Wrap(
                              spacing: 12,
                              runSpacing: 8,
                              children: [
                                Chip(label: Text('DAU: ${eng?['dau'] ?? 0}')),
                                Chip(label: Text('WAU: ${eng?['wau'] ?? 0}')),
                                Chip(label: Text('MAU: ${eng?['mau'] ?? 0}')),
                                Chip(label: Text('Retención D1: ${eng?['retentionD1Percent'] ?? 0}%')),
                                Chip(label: Text('Posts hoy: ${eng?['dailyPosts'] ?? 0}')),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Balance financiero (COP)', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                            const SizedBox(height: 8),
                            Text('Ingresos cobrados: \$${inc?['collectedCop'] ?? 0}'),
                            Text('Caja real: \$${bal?['cashBalanceCop'] ?? 0}'),
                            Text('Utilidad incl. desarrollo: \$${bal?['netProfitIncludingLaborCop'] ?? 0}'),
                            Text(
                              bal?['breakEvenReached'] == true
                                  ? 'Punto de equilibrio alcanzado ✓'
                                  : 'Faltan \$${bal?['breakEvenGapCop'] ?? 0} para punto de equilibrio',
                              style: const TextStyle(color: RumoraColors.turquoiseDark, fontWeight: FontWeight.w700),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const Padding(
                      padding: EdgeInsets.fromLTRB(6, 10, 6, 4),
                      child: Text('Cola global de reportes', style: TextStyle(fontWeight: FontWeight.w800)),
                    ),
                    if (_reports.isEmpty)
                      const Card(child: ListTile(title: Text('Sin reportes pendientes.')))
                    else
                      ..._reports.map(
                        (r) => Card(
                          child: ListTile(
                            title: Text('${r['category']} · ${r['target_type']}'),
                            subtitle: Text((r['post_content'] ?? r['details'] ?? '').toString()),
                            trailing: IconButton(
                              icon: const Icon(Icons.visibility_off, color: RumoraColors.danger),
                              onPressed: () async {
                                await ref.read(apiClientProvider).post(
                                  '/api/v1/moderation/reports/${r['id']}/resolve',
                                  data: {'actionType': 'hide_content', 'reason': 'Moderado desde panel móvil'},
                                );
                                await _load();
                              },
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
    );
  }
}
