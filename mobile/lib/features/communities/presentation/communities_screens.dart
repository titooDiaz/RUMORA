import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/models/models.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 12: Comunidades (Explorar + Mis comunidades)
class CommunitiesScreen extends ConsumerStatefulWidget {
  const CommunitiesScreen({super.key});

  @override
  ConsumerState<CommunitiesScreen> createState() => _CommunitiesScreenState();
}

class _CommunitiesScreenState extends ConsumerState<CommunitiesScreen> {
  bool _mineOnly = false;
  List<RumoraCommunity> _communities = [];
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
      final res = await ref.read(apiClientProvider).get('/api/v1/communities', query: {
        if (_mineOnly) 'mine': 'true',
      });
      setState(() {
        _communities = (res['communities'] as List<dynamic>? ?? const [])
            .map((e) => RumoraCommunity.fromJson(e as Map<String, dynamic>))
            .toList();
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
      appBar: AppBar(
        title: const Text('Comunidades'),
        actions: [
          IconButton(
            tooltip: 'Crear comunidad',
            icon: const Icon(Icons.add_circle_outline_rounded),
            onPressed: () async {
              await context.push('/communities/create');
              await _load();
            },
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Row(
              children: [
                ChoiceChip(
                  label: const Text('Explorar'),
                  selected: !_mineOnly,
                  onSelected: (_) {
                    setState(() => _mineOnly = false);
                    _load();
                  },
                ),
                const SizedBox(width: 8),
                ChoiceChip(
                  label: const Text('Mis comunidades'),
                  selected: _mineOnly,
                  onSelected: (_) {
                    setState(() => _mineOnly = true);
                    _load();
                  },
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? RumoraEmptyState(icon: Icons.groups, title: 'Error', message: _error!, actionLabel: 'Reintentar', onAction: _load)
                    : _communities.isEmpty
                        ? RumoraEmptyState(
                            icon: Icons.groups_outlined,
                            title: 'No hay comunidades todavía',
                            message: 'Crea una comunidad para tu barrio, universidad o interés.',
                            actionLabel: 'Crear comunidad',
                            onAction: () => context.push('/communities/create'),
                          )
                        : RefreshIndicator(
                            onRefresh: _load,
                            child: ListView.builder(
                              itemCount: _communities.length,
                              itemBuilder: (ctx, i) {
                                final cm = _communities[i];
                                return Card(
                                  child: ListTile(
                                    leading: CircleAvatar(
                                      backgroundColor: RumoraColors.mint.withValues(alpha: 0.6),
                                      child: Icon(
                                        cm.visibility == 'private' ? Icons.lock_outline : Icons.public,
                                        color: RumoraColors.turquoiseDark,
                                      ),
                                    ),
                                    title: Text(cm.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                                    subtitle: Text(
                                      '${cm.memberCount} miembros · ${cm.visibility == 'private' ? 'Privada' : 'Pública'} · ${cm.membershipMode == 'approval' ? 'Con solicitud' : 'Libre'}',
                                    ),
                                    trailing: const Icon(Icons.chevron_right),
                                    onTap: () => context.push('/communities/${cm.id}'),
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

/// Screen 13: Crear Comunidad (Abierta a cualquier usuario)
class CreateCommunityScreen extends ConsumerStatefulWidget {
  const CreateCommunityScreen({super.key});

  @override
  ConsumerState<CreateCommunityScreen> createState() => _CreateCommunityScreenState();
}

class _CreateCommunityScreenState extends ConsumerState<CreateCommunityScreen> {
  final _nameCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  final _rulesCtrl = TextEditingController(text: 'Respeto entre miembros\nSin spam comercial');
  String _visibility = 'public';
  String _membershipMode = 'open';
  String _category = 'local';
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _descCtrl.dispose();
    _rulesCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final rules = _rulesCtrl.text
          .split('\n')
          .map((r) => r.trim())
          .where((r) => r.isNotEmpty)
          .toList();
      final res = await ref.read(apiClientProvider).post('/api/v1/communities', data: {
        'name': _nameCtrl.text.trim(),
        'description': _descCtrl.text.trim(),
        'category': _category,
        'visibility': _visibility,
        'membershipMode': _membershipMode,
        'rules': rules,
      });
      final id = (res['community'] as Map<String, dynamic>)['id'] as String;
      if (mounted) context.go('/communities/$id');
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Crear comunidad')),
      body: ListView(
        padding: const EdgeInsets.all(18),
        children: [
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(_error!, style: const TextStyle(color: RumoraColors.danger)),
            ),
          TextField(controller: _nameCtrl, decoration: const InputDecoration(labelText: 'Nombre de la comunidad')),
          const SizedBox(height: 12),
          TextField(controller: _descCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Descripción')),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _category,
            decoration: const InputDecoration(labelText: 'Categoría'),
            items: const [
              DropdownMenuItem(value: 'local', child: Text('Barrio / Sector')),
              DropdownMenuItem(value: 'university', child: Text('Universidad')),
              DropdownMenuItem(value: 'hobbies', child: Text('Intereses / Cultura')),
              DropdownMenuItem(value: 'sports', child: Text('Deportes')),
              DropdownMenuItem(value: 'general', child: Text('General')),
            ],
            onChanged: (v) => setState(() => _category = v ?? 'local'),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _visibility,
            decoration: const InputDecoration(labelText: 'Visibilidad'),
            items: const [
              DropdownMenuItem(value: 'public', child: Text('Pública (contenido visible)')),
              DropdownMenuItem(value: 'private', child: Text('Privada (solo miembros aprobados)')),
            ],
            onChanged: (v) => setState(() => _visibility = v ?? 'public'),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _membershipMode,
            decoration: const InputDecoration(labelText: 'Ingreso de miembros'),
            items: const [
              DropdownMenuItem(value: 'open', child: Text('Incorporación directa')),
              DropdownMenuItem(value: 'approval', child: Text('Solicitud y aprobación')),
            ],
            onChanged: (v) => setState(() => _membershipMode = v ?? 'open'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _rulesCtrl,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'Reglas propias (una por línea)'),
          ),
          const SizedBox(height: 22),
          ElevatedButton(
            onPressed: _saving ? null : _submit,
            child: Text(_saving ? 'Creando...' : 'Crear comunidad'),
          ),
        ],
      ),
    );
  }
}

/// Screen 14: Detalle de Comunidad (Posts, solicitudes, moderación comunitaria anónima)
class CommunityDetailScreen extends ConsumerStatefulWidget {
  final String communityId;
  const CommunityDetailScreen({super.key, required this.communityId});

  @override
  ConsumerState<CommunityDetailScreen> createState() => _CommunityDetailScreenState();
}

class _CommunityDetailScreenState extends ConsumerState<CommunityDetailScreen> {
  RumoraCommunity? _community;
  List<RumoraPost> _posts = [];
  List<Map<String, dynamic>> _pendingRequests = [];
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
      final cRes = await api.get('/api/v1/communities/${widget.communityId}');
      final comm = RumoraCommunity.fromJson(cRes['community'] as Map<String, dynamic>);

      List<RumoraPost> posts = [];
      if (comm.canAccessContent) {
        final pRes = await api.get('/api/v1/posts', query: {'communityId': comm.id});
        posts = (pRes['posts'] as List<dynamic>? ?? const [])
            .map((e) => RumoraPost.fromJson(e as Map<String, dynamic>))
            .toList();
      }

      List<Map<String, dynamic>> reqs = [];
      if (comm.myRole == 'owner' || comm.myRole == 'moderator') {
        try {
          final rRes = await api.get('/api/v1/communities/${comm.id}/requests');
          reqs = (rRes['requests'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
        } catch (_) {}
      }

      setState(() {
        _community = comm;
        _posts = posts;
        _pendingRequests = reqs;
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final comm = _community;
    return Scaffold(
      appBar: AppBar(title: Text(comm?.name ?? 'Comunidad')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || comm == null
              ? RumoraEmptyState(icon: Icons.groups, title: 'No disponible', message: _error ?? 'No encontrada')
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    children: [
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(comm.name, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                              const SizedBox(height: 4),
                              Text(comm.description),
                              const SizedBox(height: 10),
                              Text(
                                '${comm.memberCount} miembros · ${comm.visibility == 'private' ? 'Privada' : 'Pública'} · ${comm.membershipMode == 'approval' ? 'Requiere aprobación' : 'Ingreso libre'}',
                                style: const TextStyle(fontSize: 12.5, color: RumoraColors.textSecondary),
                              ),
                              if (comm.rules.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                const Text('Reglas:', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                                ...comm.rules.map((r) => Text('• $r', style: const TextStyle(fontSize: 12.5))),
                              ],
                              const SizedBox(height: 12),
                              Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                children: [
                                  if (comm.myMembershipStatus == 'active') ...[
                                    ElevatedButton.icon(
                                      onPressed: () => context.push('/create-post?communityId=${comm.id}'),
                                      icon: const Icon(Icons.edit, size: 17),
                                      label: const Text('Publicar aquí'),
                                    ),
                                    OutlinedButton(
                                      onPressed: () async {
                                        await ref.read(apiClientProvider).post('/api/v1/communities/${comm.id}/leave');
                                        await _load();
                                      },
                                      child: const Text('Abandonar'),
                                    ),
                                  ] else if (comm.myMembershipStatus == 'pending')
                                    const Chip(label: Text('Solicitud pendiente'))
                                  else
                                    ElevatedButton(
                                      onPressed: () async {
                                        await ref.read(apiClientProvider).post('/api/v1/communities/${comm.id}/join', data: {});
                                        await _load();
                                      },
                                      child: Text(comm.membershipMode == 'approval' ? 'Solicitar ingreso' : 'Unirme'),
                                    ),
                                  if (comm.isAbandoned)
                                    OutlinedButton(
                                      onPressed: () async {
                                        await ref.read(apiClientProvider).post('/api/v1/communities/${comm.id}/claim');
                                        await _load();
                                      },
                                      child: const Text('Adoptar comunidad abandonada'),
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (_pendingRequests.isNotEmpty) ...[
                        const Padding(
                          padding: EdgeInsets.fromLTRB(18, 10, 18, 4),
                          child: Text('Solicitudes de ingreso pendientes', style: TextStyle(fontWeight: FontWeight.w700)),
                        ),
                        ..._pendingRequests.map(
                          (r) => Card(
                            child: ListTile(
                              title: Text('@${r['username']}'),
                              subtitle: Text((r['request_message'] as String?) ?? 'Quiere unirse'),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  IconButton(
                                    icon: const Icon(Icons.check_circle, color: RumoraColors.turquoise),
                                    onPressed: () async {
                                      await ref.read(apiClientProvider).post(
                                        '/api/v1/communities/${comm.id}/requests/${r['user_id']}/review',
                                        data: {'decision': 'approve'},
                                      );
                                      await _load();
                                    },
                                  ),
                                  IconButton(
                                    icon: const Icon(Icons.cancel, color: RumoraColors.danger),
                                    onPressed: () async {
                                      await ref.read(apiClientProvider).post(
                                        '/api/v1/communities/${comm.id}/requests/${r['user_id']}/review',
                                        data: {'decision': 'reject'},
                                      );
                                      await _load();
                                    },
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                      if (!comm.canAccessContent)
                        const RumoraEmptyState(
                          icon: Icons.lock_outline,
                          title: 'Comunidad privada',
                          message: 'Solicita ingreso para ver las publicaciones de esta comunidad.',
                        )
                      else if (_posts.isEmpty)
                        const Padding(
                          padding: EdgeInsets.all(24),
                          child: Center(child: Text('Todavía no hay publicaciones en esta comunidad.')),
                        )
                      else
                        ..._posts.map(
                          (p) => RumoraPostCard(
                            post: p,
                            onTap: () => context.push('/posts/${p.id}'),
                          ),
                        ),
                    ],
                  ),
                ),
    );
  }
}
