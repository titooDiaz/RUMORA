import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/models/models.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 6: Feed (Top / Nuevo / Siguiendo + Día / Semana / Todo + Anuncios discretos)
class FeedScreen extends ConsumerStatefulWidget {
  const FeedScreen({super.key});

  @override
  ConsumerState<FeedScreen> createState() => _FeedScreenState();
}

class _FeedScreenState extends ConsumerState<FeedScreen> {
  String _tab = 'top';
  String _period = 'week';
  List<FeedItem> _items = [];
  bool _loading = true;
  bool _loadingMore = false;
  bool _hasMore = false;
  int _offset = 0;
  String? _error;
  String? _emptyHint;
  final Set<String> _trackedAdImpressions = {};

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  Future<void> _load({bool reset = false}) async {
    if (reset) {
      setState(() {
        _loading = true;
        _error = null;
        _offset = 0;
      });
    } else {
      if (_loadingMore || !_hasMore) return;
      setState(() => _loadingMore = true);
    }

    try {
      final api = ref.read(apiClientProvider);
      final res = await api.get('/api/v1/feed', query: {
        'tab': _tab,
        'period': _period,
        'limit': 20,
        'offset': _offset,
      });

      final fetched = (res['items'] as List<dynamic>? ?? const [])
          .map((e) => FeedItem.fromJson(e as Map<String, dynamic>))
          .toList();

      // Track impressions once per visible ad without sending PII
      for (final item in fetched) {
        if (item.itemType == 'ad' && item.ad != null && !_trackedAdImpressions.contains(item.ad!.id)) {
          _trackedAdImpressions.add(item.ad!.id);
          api.post('/api/v1/ads/campaigns/${item.ad!.id}/events', data: {'eventType': 'impression'}).ignore();
        }
      }

      setState(() {
        if (reset) {
          _items = fetched;
        } else {
          final existingPostIds = _items.where((i) => i.post != null).map((i) => i.post!.id).toSet();
          for (final item in fetched) {
            if (item.post == null || !existingPostIds.contains(item.post!.id)) {
              _items.add(item);
            }
          }
        }
        _offset = _items.where((i) => i.post != null).length;
        _hasMore = res['hasMore'] == true;
        _emptyHint = (res['emptyReason'] ?? res['message']) as String?;
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  Future<void> _react(RumoraPost post, String reactionType) async {
    final auth = ref.read(authProvider);
    if (!auth.isAuthenticated) {
      context.push('/login');
      return;
    }
    try {
      final api = ref.read(apiClientProvider);
      if (post.myReaction == reactionType) {
        await api.delete('/api/v1/reactions', query: {'targetType': 'post', 'targetId': post.id});
      } else {
        await api.post('/api/v1/reactions', data: {
          'targetType': 'post',
          'targetId': post.id,
          'reactionType': reactionType,
        });
      }
      await _load(reset: true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _votePoll(String pollId, String optionId) async {
    if (!ref.read(authProvider).isAuthenticated) {
      context.push('/login');
      return;
    }
    try {
      await ref.read(apiClientProvider).post('/api/v1/polls/$pollId/vote', data: {'optionId': optionId});
      await _load(reset: true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;
    final zoneLabel = user?.barrioName ?? user?.universityName ?? user?.municipalityName ?? 'Bucaramanga';

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () => _load(reset: true),
        child: CustomScrollView(
          slivers: [
            SliverToBoxAdapter(
              child: RumoraGradientHeader(
                title: 'RUMORA',
                subtitle: 'Cerca de $zoneLabel',
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      tooltip: 'Tendencias',
                      icon: const Icon(Icons.trending_up_rounded, color: Color(0xFF0E3531)),
                      onPressed: () => context.push('/trends'),
                    ),
                    IconButton(
                      tooltip: 'Mapa local',
                      icon: const Icon(Icons.map_outlined, color: Color(0xFF0E3531)),
                      onPressed: () => context.push('/map'),
                    ),
                  ],
                ),
                bottom: Column(
                  children: [
                    // Top / Nuevo / Siguiendo tabs
                    Container(
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        color: RumoraColors.white.withValues(alpha: 0.72),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        children: [
                          _FeedTabBtn(
                            label: 'Top',
                            active: _tab == 'top',
                            onTap: () {
                              setState(() => _tab = 'top');
                              _load(reset: true);
                            },
                          ),
                          _FeedTabBtn(
                            label: 'Nuevo',
                            active: _tab == 'new',
                            onTap: () {
                              setState(() => _tab = 'new');
                              _load(reset: true);
                            },
                          ),
                          _FeedTabBtn(
                            label: 'Siguiendo',
                            active: _tab == 'following',
                            onTap: () {
                              setState(() => _tab = 'following');
                              _load(reset: true);
                            },
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    // Period filters: Día / Semana / Todo el tiempo
                    Row(
                      children: [
                        for (final entry in const [
                          ['day', 'Día'],
                          ['week', 'Semana'],
                          ['all', 'Todo el tiempo'],
                        ])
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: ChoiceChip(
                              label: Text(entry[1]),
                              selected: _period == entry[0],
                              visualDensity: VisualDensity.compact,
                              onSelected: (_) {
                                setState(() => _period = entry[0]);
                                _load(reset: true);
                              },
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            if (_loading)
              const SliverFillRemaining(child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              SliverFillRemaining(
                child: RumoraEmptyState(
                  icon: Icons.wifi_off_rounded,
                  title: 'No pudimos cargar el feed',
                  message: _error!,
                  actionLabel: 'Reintentar',
                  onAction: () => _load(reset: true),
                ),
              )
            else if (_items.isEmpty)
              SliverFillRemaining(
                child: RumoraEmptyState(
                  icon: Icons.forum_outlined,
                  title: 'Aún no hay conversaciones aquí',
                  message: _emptyHint ?? 'Sé el primero en contar qué está pasando en $zoneLabel.',
                  actionLabel: 'Crear publicación',
                  onAction: () => context.push('/create-post'),
                ),
              )
            else
              SliverList(
                delegate: SliverChildBuilderDelegate(
                  (context, index) {
                    if (index == _items.length) {
                      if (_hasMore) {
                        return Padding(
                          padding: const EdgeInsets.all(16),
                          child: OutlinedButton(
                            onPressed: _loadingMore ? null : () => _load(),
                            child: Text(_loadingMore ? 'Cargando...' : 'Cargar más'),
                          ),
                        );
                      }
                      return const SizedBox(height: 88);
                    }
                    final item = _items[index];
                    if (item.itemType == 'ad' && item.ad != null) {
                      return RumoraAdCard(
                        ad: item.ad!,
                        onClickTracked: () {
                          ref
                              .read(apiClientProvider)
                              .post('/api/v1/ads/campaigns/${item.ad!.id}/events', data: {'eventType': 'click'})
                              .ignore();
                        },
                      );
                    }
                    final post = item.post!;
                    return RumoraPostCard(
                      post: post,
                      onTap: () => context.push('/posts/${post.id}'),
                      onReact: (rx) => _react(post, rx),
                      onVotePoll: post.poll != null ? (optId) => _votePoll(post.poll!.id, optId) : null,
                      onReport: () => context.push('/reports?targetType=post&targetId=${post.id}'),
                    );
                  },
                  childCount: _items.length + 1,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _FeedTabBtn extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _FeedTabBtn({required this.label, required this.active, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(
            color: active ? RumoraColors.white : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 13.5,
              color: active ? RumoraColors.turquoiseDark : const Color(0xFF28554F),
            ),
          ),
        ),
      ),
    );
  }
}
