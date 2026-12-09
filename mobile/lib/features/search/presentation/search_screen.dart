import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/models/models.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 19: Búsqueda Global (Usuarios, Comunidades, Publicaciones, Temas, Ubicaciones)
class SearchScreen extends ConsumerStatefulWidget {
  final String? initialQuery;
  const SearchScreen({super.key, this.initialQuery});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  late TextEditingController _ctrl;
  Map<String, dynamic>? _results;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: widget.initialQuery ?? '');
    if (_ctrl.text.trim().length >= 2) {
      _search(_ctrl.text.trim());
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _search(String q) async {
    if (q.trim().length < 2) {
      setState(() => _results = null);
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/search', query: {'q': q.trim()});
      setState(() => _results = res);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final posts = (_results?['posts'] as List<dynamic>? ?? const [])
        .map((e) => RumoraPost.fromJson(e as Map<String, dynamic>))
        .toList();
    final communities = (_results?['communities'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
    final users = (_results?['users'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
    final locations = (_results?['locations'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();

    return Scaffold(
      body: Column(
        children: [
          RumoraGradientHeader(
            title: 'Descubrir',
            subtitle: 'Busca comunidades, temas, barrios o personas',
            bottom: TextField(
              controller: _ctrl,
              textInputAction: TextInputAction.search,
              onSubmitted: _search,
              decoration: InputDecoration(
                hintText: 'Ej: UIS, Cabecera, café, confesiones...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.arrow_forward_rounded),
                  onPressed: () => _search(_ctrl.text),
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 4),
            child: Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => context.push('/trends'),
                    icon: const Icon(Icons.trending_up_rounded, size: 17),
                    label: const Text('Tendencias'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => context.push('/map'),
                    icon: const Icon(Icons.map_outlined, size: 17),
                    label: const Text('Mapa'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => context.push('/communities'),
                    icon: const Icon(Icons.groups_outlined, size: 17),
                    label: const Text('Grupos'),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? RumoraEmptyState(icon: Icons.search_off, title: 'Error', message: _error!)
                    : _results == null
                        ? const RumoraEmptyState(
                            icon: Icons.explore_outlined,
                            title: 'Explora Bucaramanga',
                            message: 'Escribe al menos 2 letras para buscar en RUMORA.',
                          )
                        : ListView(
                            children: [
                              if (communities.isNotEmpty) ...[
                                const Padding(
                                  padding: EdgeInsets.fromLTRB(18, 10, 18, 4),
                                  child: Text('Comunidades', style: TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                ...communities.map(
                                  (cm) => Card(
                                    child: ListTile(
                                      title: Text(cm['name'] as String? ?? ''),
                                      subtitle: Text('${cm['member_count']} miembros · ${cm['visibility']}'),
                                      onTap: () => context.push('/communities/${cm['id']}'),
                                    ),
                                  ),
                                ),
                              ],
                              if (users.isNotEmpty) ...[
                                const Padding(
                                  padding: EdgeInsets.fromLTRB(18, 10, 18, 4),
                                  child: Text('Personas', style: TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                ...users.map(
                                  (u) => Card(
                                    child: ListTile(
                                      leading: RumoraAvatar(label: u['display_name'] as String? ?? 'U'),
                                      title: Text(u['display_name'] as String? ?? ''),
                                      subtitle: Text('@${u['username']}'),
                                      onTap: () => context.push('/u/${u['username']}'),
                                    ),
                                  ),
                                ),
                              ],
                              if (locations.isNotEmpty) ...[
                                const Padding(
                                  padding: EdgeInsets.fromLTRB(18, 10, 18, 4),
                                  child: Text('Ubicaciones', style: TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14),
                                  child: Wrap(
                                    spacing: 6,
                                    children: locations
                                        .map((l) => Chip(label: Text('${l['name']} (${l['type']})')))
                                        .toList(),
                                  ),
                                ),
                              ],
                              if (posts.isNotEmpty) ...[
                                const Padding(
                                  padding: EdgeInsets.fromLTRB(18, 10, 18, 4),
                                  child: Text('Publicaciones', style: TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                ...posts.map(
                                  (p) => RumoraPostCard(
                                    post: p,
                                    onTap: () => context.push('/posts/${p.id}'),
                                  ),
                                ),
                              ],
                              if (posts.isEmpty && communities.isEmpty && users.isEmpty && locations.isEmpty)
                                const Padding(
                                  padding: EdgeInsets.all(28),
                                  child: Center(
                                    child: Text(
                                      'Sin resultados para tu búsqueda.',
                                      style: TextStyle(color: RumoraColors.textSecondary),
                                    ),
                                  ),
                                ),
                              const SizedBox(height: 80),
                            ],
                          ),
          ),
        ],
      ),
    );
  }
}
