import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 11: Tendencias (General, Municipio, Sector, Universidad)
class TrendsScreen extends ConsumerStatefulWidget {
  const TrendsScreen({super.key});

  @override
  ConsumerState<TrendsScreen> createState() => _TrendsScreenState();
}

class _TrendsScreenState extends ConsumerState<TrendsScreen> {
  String _scope = 'general';
  List<Map<String, dynamic>> _topics = [];
  List<Map<String, dynamic>> _hotPosts = [];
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
      final user = ref.read(authProvider).user;
      String? locId;
      if (_scope == 'municipality') locId = user?.municipalityId ?? 'loc_bucaramanga';
      if (_scope == 'sector') locId = user?.barrioId ?? 'loc_bga_cabecera';
      if (_scope == 'university') locId = user?.universityId ?? 'loc_uni_uis';

      final res = await ref.read(apiClientProvider).get('/api/v1/trends', query: {
        'scope': _scope,
        if (locId != null) 'locationId': locId,
      });
      setState(() {
        _topics = (res['topics'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
        _hotPosts = (res['hotPosts'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Tendencias locales')),
      body: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Row(
              children: [
                for (final entry in const [
                  ['general', 'General'],
                  ['municipality', 'Bucaramanga'],
                  ['sector', 'Mi sector'],
                  ['university', 'Universidad (UIS)'],
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(entry[1]),
                      selected: _scope == entry[0],
                      onSelected: (_) {
                        setState(() => _scope = entry[0]);
                        _load();
                      },
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? RumoraEmptyState(icon: Icons.trending_up, title: 'Error', message: _error!, actionLabel: 'Reintentar', onAction: _load)
                    : RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          children: [
                            if (_topics.isNotEmpty) ...[
                              const Padding(
                                padding: EdgeInsets.fromLTRB(18, 8, 18, 6),
                                child: Text('Temas en crecimiento (72h)', style: TextStyle(fontWeight: FontWeight.w800)),
                              ),
                              ..._topics.map(
                                (t) => Card(
                                  child: ListTile(
                                    leading: const CircleAvatar(
                                      backgroundColor: RumoraColors.mint,
                                      child: Icon(Icons.tag, color: RumoraColors.turquoiseDark),
                                    ),
                                    title: Text('#${t['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                                    subtitle: Text('${t['postCount']} publicaciones · ${t['uniqueAuthors']} autores únicos'),
                                    trailing: Chip(label: Text('Score ${t['trendScore']}')),
                                    onTap: () => context.push('/search?q=${t['name']}'),
                                  ),
                                ),
                              ),
                            ],
                            const Padding(
                              padding: EdgeInsets.fromLTRB(18, 12, 18, 6),
                              child: Text('Conversaciones destacadas', style: TextStyle(fontWeight: FontWeight.w800)),
                            ),
                            if (_hotPosts.isEmpty)
                              const Padding(
                                padding: EdgeInsets.all(24),
                                child: Center(child: Text('Aún no hay tendencias activas en este alcance.')),
                              )
                            else
                              ..._hotPosts.map(
                                (p) => Card(
                                  child: ListTile(
                                    title: Text((p['title'] as String?)?.isNotEmpty == true ? p['title'] as String : p['excerpt'] as String),
                                    subtitle: Text('${p['reaction_count']} reacciones · ${p['comment_count']} comentarios'),
                                    onTap: () => context.push('/posts/${p['id']}'),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
          ),
        ],
      ),
    );
  }
}
