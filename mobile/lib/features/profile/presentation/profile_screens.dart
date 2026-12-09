import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/models/models.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 5: Configuración Inicial (Onboarding perfil + intereses)
class InitialSetupScreen extends ConsumerStatefulWidget {
  const InitialSetupScreen({super.key});

  @override
  ConsumerState<InitialSetupScreen> createState() => _InitialSetupScreenState();
}

class _InitialSetupScreenState extends ConsumerState<InitialSetupScreen> {
  late TextEditingController _usernameCtrl;
  late TextEditingController _displayNameCtrl;
  late TextEditingController _pseudonymCtrl;
  late TextEditingController _bioCtrl;
  final Set<String> _selectedTags = {'bucaramanga', 'uis'};
  bool _saving = false;
  String? _error;

  static const _suggestedTags = [
    'bucaramanga', 'uis', 'cafe', 'eventos', 'confesiones',
    'comida', 'deportes', 'memes', 'universidades', 'cabecera',
  ];

  @override
  void initState() {
    super.initState();
    final u = ref.read(authProvider).user;
    _usernameCtrl = TextEditingController(text: u?.username ?? '');
    _displayNameCtrl = TextEditingController(text: u?.displayName ?? '');
    _pseudonymCtrl = TextEditingController(text: u?.pseudonym ?? '');
    _bioCtrl = TextEditingController(text: u?.bio ?? '');
  }

  @override
  void dispose() {
    _usernameCtrl.dispose();
    _displayNameCtrl.dispose();
    _pseudonymCtrl.dispose();
    _bioCtrl.dispose();
    super.dispose();
  }

  Future<void> _finish() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      await api.patch('/api/v1/users/me', data: {
        'username': _usernameCtrl.text.trim(),
        'displayName': _displayNameCtrl.text.trim(),
        'pseudonym': _pseudonymCtrl.text.trim().isEmpty ? null : _pseudonymCtrl.text.trim(),
        'bio': _bioCtrl.text.trim(),
        'onboardingCompleted': true,
      });
      await api.patch('/api/v1/users/me/preferences', data: {
        'interestTags': _selectedTags.toList(),
      });
      await ref.read(authProvider.notifier).refreshMe();
      if (mounted) context.go('/feed');
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Personaliza tu perfil')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(_error!, style: const TextStyle(color: RumoraColors.danger)),
              ),
            TextField(controller: _displayNameCtrl, decoration: const InputDecoration(labelText: 'Nombre visible')),
            const SizedBox(height: 12),
            TextField(controller: _usernameCtrl, decoration: const InputDecoration(labelText: 'Usuario (@)')),
            const SizedBox(height: 12),
            TextField(
              controller: _pseudonymCtrl,
              decoration: const InputDecoration(
                labelText: 'Seudónimo opcional (para identidad mixta)',
                hintText: 'Ej: PumaSantandereano',
              ),
            ),
            const SizedBox(height: 12),
            TextField(controller: _bioCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'Biografía breve')),
            const SizedBox(height: 18),
            const Text('Temas que te interesan', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: _suggestedTags.map((tag) {
                final selected = _selectedTags.contains(tag);
                return FilterChip(
                  label: Text('#$tag'),
                  selected: selected,
                  onSelected: (v) => setState(() {
                    if (v) {
                      _selectedTags.add(tag);
                    } else {
                      _selectedTags.remove(tag);
                    }
                  }),
                );
              }).toList(),
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: _saving ? null : _finish,
              child: Text(_saving ? 'Guardando...' : 'Entrar a RUMORA'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Screen 15: Perfil (Propio o de otro usuario; opción Admin solo si backend confirma isAdmin)
class ProfileScreen extends ConsumerStatefulWidget {
  final String? username;
  const ProfileScreen({super.key, this.username});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  Map<String, dynamic>? _profileData;
  List<RumoraPost> _posts = [];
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
      final auth = ref.read(authProvider);
      final targetUsername = widget.username ?? auth.user?.username;
      if (targetUsername == null) {
        setState(() => _loading = false);
        return;
      }
      final api = ref.read(apiClientProvider);
      final prof = await api.get('/api/v1/users/$targetUsername');
      final postsRes = await api.get('/api/v1/posts', query: {'username': targetUsername, 'limit': 20});
      setState(() {
        _profileData = prof;
        _posts = (postsRes['posts'] as List<dynamic>? ?? const [])
            .map((p) => RumoraPost.fromJson(p as Map<String, dynamic>))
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
    final auth = ref.watch(authProvider);
    final isOwnProfile = widget.username == null || widget.username == auth.user?.username;

    if (!auth.isAuthenticated && widget.username == null) {
      return Scaffold(
        body: RumoraEmptyState(
          icon: Icons.person_outline_rounded,
          title: 'Inicia sesión en RUMORA',
          message: 'Crea tu perfil, únete a comunidades en Bucaramanga y personaliza tu feed.',
          actionLabel: 'Iniciar sesión',
          onAction: () => context.go('/login'),
        ),
      );
    }

    final userMap = _profileData?['user'] as Map<String, dynamic>?;
    final stats = _profileData?['stats'] as Map<String, dynamic>?;
    final isFollowing = _profileData?['isFollowing'] == true;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: _load,
        child: CustomScrollView(
          slivers: [
            SliverToBoxAdapter(
              child: RumoraGradientHeader(
                title: userMap?['display_name'] as String? ?? auth.user?.displayName ?? 'Perfil',
                subtitle: '@${userMap?['username'] ?? auth.user?.username ?? ''}',
                trailing: isOwnProfile
                    ? Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            tooltip: 'Editar perfil',
                            icon: const Icon(Icons.edit_outlined, color: Color(0xFF0E3531)),
                            onPressed: () async {
                              await context.push('/profile/edit');
                              await _load();
                            },
                          ),
                          IconButton(
                            tooltip: 'Configuración',
                            icon: const Icon(Icons.settings_outlined, color: Color(0xFF0E3531)),
                            onPressed: () => context.push('/settings'),
                          ),
                        ],
                      )
                    : null,
              ),
            ),
            if (_loading)
              const SliverFillRemaining(child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              SliverFillRemaining(
                child: RumoraEmptyState(
                  icon: Icons.error_outline,
                  title: 'No se pudo cargar el perfil',
                  message: _error!,
                  actionLabel: 'Reintentar',
                  onAction: _load,
                ),
              )
            else ...[
              SliverToBoxAdapter(
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if ((userMap?['bio'] as String? ?? '').isNotEmpty) ...[
                          Text(userMap!['bio'] as String),
                          const SizedBox(height: 10),
                        ],
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            if (userMap?['municipality_name'] != null)
                              Chip(
                                avatar: const Icon(Icons.location_on_outlined, size: 16),
                                label: Text(
                                  [userMap!['barrio_name'], userMap['municipality_name']]
                                      .whereType<String>()
                                      .join(', '),
                                ),
                              ),
                            if (userMap?['university_name'] != null)
                              Chip(
                                avatar: const Icon(Icons.school_outlined, size: 16),
                                label: Text(userMap!['university_name'] as String),
                              ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceAround,
                          children: [
                            _StatCol('Publicaciones', '${stats?['publicPosts'] ?? 0}'),
                            _StatCol('Seguidores', '${stats?['followers'] ?? 0}'),
                            _StatCol('Siguiendo', '${stats?['following'] ?? 0}'),
                          ],
                        ),
                        const SizedBox(height: 12),
                        if (isOwnProfile)
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () => context.push('/communities'),
                                icon: const Icon(Icons.groups_outlined, size: 18),
                                label: const Text('Comunidades'),
                              ),
                              OutlinedButton.icon(
                                onPressed: () => context.push('/advertising/business'),
                                icon: const Icon(Icons.storefront_outlined, size: 18),
                                label: const Text('Anunciar negocio'),
                              ),
                              // Strictly rendered ONLY when backend verified admin role in admin_roles
                              if (auth.user?.isAdmin == true)
                                ElevatedButton.icon(
                                  onPressed: () => context.push('/admin'),
                                  icon: const Icon(Icons.admin_panel_settings_outlined, size: 18),
                                  label: const Text('Administración'),
                                ),
                            ],
                          )
                        else if (auth.isAuthenticated && userMap?['id'] != null)
                          Row(
                            children: [
                              Expanded(
                                child: ElevatedButton(
                                  onPressed: () async {
                                    final api = ref.read(apiClientProvider);
                                    final uid = userMap!['id'] as String;
                                    if (isFollowing) {
                                      await api.delete('/api/v1/users/$uid/follow');
                                    } else {
                                      await api.post('/api/v1/users/$uid/follow');
                                    }
                                    await _load();
                                  },
                                  child: Text(isFollowing ? 'Dejar de seguir' : 'Seguir'),
                                ),
                              ),
                              const SizedBox(width: 8),
                              OutlinedButton(
                                onPressed: () async {
                                  final api = ref.read(apiClientProvider);
                                  await api.post('/api/v1/users/${userMap!['id']}/block');
                                  if (context.mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(content: Text('Usuario bloqueado')),
                                    );
                                    context.pop();
                                  }
                                },
                                child: const Text('Bloquear'),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              if (_posts.isEmpty)
                const SliverToBoxAdapter(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(
                      child: Text(
                        'Sin publicaciones públicas todavía.',
                        style: TextStyle(color: RumoraColors.textSecondary),
                      ),
                    ),
                  ),
                )
              else
                SliverList(
                  delegate: SliverChildBuilderDelegate(
                    (ctx, i) => RumoraPostCard(
                      post: _posts[i],
                      onTap: () => context.push('/posts/${_posts[i].id}'),
                    ),
                    childCount: _posts.length,
                  ),
                ),
              const SliverToBoxAdapter(child: SizedBox(height: 80)),
            ],
          ],
        ),
      ),
    );
  }
}

class _StatCol extends StatelessWidget {
  final String label;
  final String value;
  const _StatCol(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(value, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        Text(label, style: const TextStyle(fontSize: 12, color: RumoraColors.textSecondary)),
      ],
    );
  }
}

/// Screen 16: Editar Perfil
class EditProfileScreen extends ConsumerStatefulWidget {
  const EditProfileScreen({super.key});

  @override
  ConsumerState<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends ConsumerState<EditProfileScreen> {
  late TextEditingController _displayNameCtrl;
  late TextEditingController _usernameCtrl;
  late TextEditingController _pseudonymCtrl;
  late TextEditingController _bioCtrl;
  String _visibility = 'public';
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final u = ref.read(authProvider).user;
    _displayNameCtrl = TextEditingController(text: u?.displayName ?? '');
    _usernameCtrl = TextEditingController(text: u?.username ?? '');
    _pseudonymCtrl = TextEditingController(text: u?.pseudonym ?? '');
    _bioCtrl = TextEditingController(text: u?.bio ?? '');
    _visibility = u?.profileVisibility ?? 'public';
  }

  @override
  void dispose() {
    _displayNameCtrl.dispose();
    _usernameCtrl.dispose();
    _pseudonymCtrl.dispose();
    _bioCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiClientProvider).patch('/api/v1/users/me', data: {
        'displayName': _displayNameCtrl.text.trim(),
        'username': _usernameCtrl.text.trim(),
        'pseudonym': _pseudonymCtrl.text.trim().isEmpty ? null : _pseudonymCtrl.text.trim(),
        'bio': _bioCtrl.text.trim(),
        'profileVisibility': _visibility,
      });
      await ref.read(authProvider.notifier).refreshMe();
      if (mounted) context.pop();
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Editar perfil')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(_error!, style: const TextStyle(color: RumoraColors.danger)),
            ),
          TextField(controller: _displayNameCtrl, decoration: const InputDecoration(labelText: 'Nombre visible')),
          const SizedBox(height: 12),
          TextField(controller: _usernameCtrl, decoration: const InputDecoration(labelText: 'Usuario')),
          const SizedBox(height: 12),
          TextField(controller: _pseudonymCtrl, decoration: const InputDecoration(labelText: 'Seudónimo')),
          const SizedBox(height: 12),
          TextField(controller: _bioCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Biografía')),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _visibility,
            decoration: const InputDecoration(labelText: 'Visibilidad del perfil'),
            items: const [
              DropdownMenuItem(value: 'public', child: Text('Público')),
              DropdownMenuItem(value: 'community_only', child: Text('Solo comunidades')),
              DropdownMenuItem(value: 'private', child: Text('Privado')),
            ],
            onChanged: (v) => setState(() => _visibility = v ?? 'public'),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => context.push('/location?fromSettings=true'),
            icon: const Icon(Icons.location_on_outlined),
            label: const Text('Cambiar municipio / barrio / universidad'),
          ),
          const SizedBox(height: 22),
          ElevatedButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Guardando...' : 'Guardar cambios'),
          ),
        ],
      ),
    );
  }
}
