import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/models/models.dart';
import '../../../shared/providers/app_providers.dart';
import '../../../shared/widgets/rumora_widgets.dart';

/// Screen 7: Detalle de Publicación
class PostDetailScreen extends ConsumerStatefulWidget {
  final String postId;
  const PostDetailScreen({super.key, required this.postId});

  @override
  ConsumerState<PostDetailScreen> createState() => _PostDetailScreenState();
}

class _PostDetailScreenState extends ConsumerState<PostDetailScreen> {
  RumoraPost? _post;
  List<RumoraComment> _comments = [];
  bool _loading = true;
  String? _error;
  final _commentCtrl = TextEditingController();
  String _commentIdentity = 'public';
  String? _replyToId;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _commentCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      final pRes = await api.get('/api/v1/posts/${widget.postId}');
      final cRes = await api.get('/api/v1/posts/${widget.postId}/comments');
      setState(() {
        _post = RumoraPost.fromJson(pRes['post'] as Map<String, dynamic>);
        _comments = (cRes['comments'] as List<dynamic>? ?? const [])
            .map((e) => RumoraComment.fromJson(e as Map<String, dynamic>))
            .toList();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _sendComment() async {
    final text = _commentCtrl.text.trim();
    if (text.isEmpty) return;
    if (!ref.read(authProvider).isAuthenticated) {
      context.push('/login');
      return;
    }
    try {
      await ref.read(apiClientProvider).post('/api/v1/posts/${widget.postId}/comments', data: {
        'content': text,
        'parentCommentId': _replyToId,
        'identityMode': _commentIdentity,
      });
      _commentCtrl.clear();
      setState(() => _replyToId = null);
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Publicación'),
        actions: [
          if (_post != null)
            IconButton(
              tooltip: 'Ver todos los comentarios',
              icon: const Icon(Icons.forum_outlined),
              onPressed: () => context.push('/posts/${widget.postId}/comments'),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? RumoraEmptyState(
                  icon: Icons.error_outline,
                  title: 'Publicación no disponible',
                  message: _error!,
                  actionLabel: 'Reintentar',
                  onAction: _load,
                )
              : Column(
                  children: [
                    Expanded(
                      child: RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          children: [
                            if (_post != null)
                              RumoraPostCard(
                                post: _post!,
                                onReact: (rx) async {
                                  await ref.read(apiClientProvider).post('/api/v1/reactions', data: {
                                    'targetType': 'post',
                                    'targetId': _post!.id,
                                    'reactionType': rx,
                                  });
                                  await _load();
                                },
                                onVotePoll: _post!.poll != null
                                    ? (optId) async {
                                        await ref
                                            .read(apiClientProvider)
                                            .post('/api/v1/polls/${_post!.poll!.id}/vote', data: {'optionId': optId});
                                        await _load();
                                      }
                                    : null,
                                onReport: () => context.push('/reports?targetType=post&targetId=${_post!.id}'),
                              ),
                            Padding(
                              padding: const EdgeInsets.fromLTRB(18, 12, 18, 6),
                              child: Text(
                                'Comentarios (${_comments.length})',
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                              ),
                            ),
                            ..._comments.map(
                              (cm) => Padding(
                                padding: EdgeInsets.only(left: cm.parentCommentId != null ? 26 : 0),
                                child: Card(
                                  child: Padding(
                                    padding: const EdgeInsets.all(12),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            RumoraAvatar(
                                              label: cm.author.displayName,
                                              isAnonymous: cm.author.isAnonymous,
                                              radius: 13,
                                            ),
                                            const SizedBox(width: 8),
                                            Expanded(
                                              child: Text(
                                                cm.author.displayName,
                                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                                              ),
                                            ),
                                            TextButton(
                                              onPressed: () => setState(() => _replyToId = cm.id),
                                              child: const Text('Responder', style: TextStyle(fontSize: 12)),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 4),
                                        Text(cm.content),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 20),
                          ],
                        ),
                      ),
                    ),
                    SafeArea(
                      top: false,
                      child: Container(
                        padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
                        decoration: const BoxDecoration(
                          color: RumoraColors.white,
                          border: Border(top: BorderSide(color: RumoraColors.border)),
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (_replyToId != null)
                              Row(
                                children: [
                                  const Text('Respondiendo a comentario', style: TextStyle(fontSize: 12, color: RumoraColors.turquoiseDark)),
                                  const Spacer(),
                                  GestureDetector(
                                    onTap: () => setState(() => _replyToId = null),
                                    child: const Icon(Icons.close, size: 16),
                                  ),
                                ],
                              ),
                            Row(
                              children: [
                                DropdownButton<String>(
                                  value: _commentIdentity,
                                  underline: const SizedBox.shrink(),
                                  items: const [
                                    DropdownMenuItem(value: 'public', child: Text('Público', style: TextStyle(fontSize: 12))),
                                    DropdownMenuItem(value: 'pseudonym', child: Text('Seudónimo', style: TextStyle(fontSize: 12))),
                                    DropdownMenuItem(value: 'anonymous', child: Text('Anónimo', style: TextStyle(fontSize: 12))),
                                  ],
                                  onChanged: (v) => setState(() => _commentIdentity = v ?? 'public'),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: TextField(
                                    controller: _commentCtrl,
                                    decoration: const InputDecoration(
                                      hintText: 'Escribe un comentario...',
                                      isDense: true,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 6),
                                IconButton.filled(
                                  style: IconButton.styleFrom(backgroundColor: RumoraColors.turquoise),
                                  onPressed: _sendComment,
                                  icon: const Icon(Icons.send_rounded, color: RumoraColors.white, size: 19),
                                ),
                              ],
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

/// Screen 8: Crear Publicación (9 tipos, 3 identidades, imagen comprimida, encuesta opcional)
class CreatePostScreen extends ConsumerStatefulWidget {
  final String? initialCommunityId;
  const CreatePostScreen({super.key, this.initialCommunityId});

  @override
  ConsumerState<CreatePostScreen> createState() => _CreatePostScreenState();
}

class _CreatePostScreenState extends ConsumerState<CreatePostScreen> {
  static const _postTypes = [
    ['chisme', 'Chisme'],
    ['confesion', 'Confesión'],
    ['opinion', 'Opinión'],
    ['pregunta', 'Pregunta'],
    ['historia', 'Historia'],
    ['meme', 'Meme'],
    ['experiencia', 'Experiencia'],
    ['recomendacion', 'Recomendación'],
    ['evento', 'Evento'],
  ];

  String _postType = 'opinion';
  String _identityMode = 'public';
  String? _communityId;
  final _titleCtrl = TextEditingController();
  final _contentCtrl = TextEditingController();
  final _tagsCtrl = TextEditingController();
  bool _includePoll = false;
  final _pollQuestionCtrl = TextEditingController();
  final _pollOpt1Ctrl = TextEditingController();
  final _pollOpt2Ctrl = TextEditingController();
  Uint8List? _imageBytes;
  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _communityId = widget.initialCommunityId;
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _contentCtrl.dispose();
    _tagsCtrl.dispose();
    _pollQuestionCtrl.dispose();
    _pollOpt1Ctrl.dispose();
    _pollOpt2Ctrl.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    final picker = ImagePicker();
    // imageQuality compresses JPEG & strips EXIF automatically on mobile
    final picked = await picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1280,
      imageQuality: 72,
    );
    if (picked != null) {
      final bytes = await picked.readAsBytes();
      if (bytes.length > 512 * 1024) {
        setState(() => _error = 'La imagen supera los 500 KB permitidos.');
        return;
      }
      setState(() {
        _imageBytes = bytes;
        _error = null;
      });
    }
  }

  Future<void> _publish() async {
    if (!ref.read(authProvider).isAuthenticated) {
      context.push('/login');
      return;
    }
    if (_contentCtrl.text.trim().length < 3) {
      setState(() => _error = 'Escribe al menos 3 caracteres.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      final tags = _tagsCtrl.text
          .split(',')
          .map((t) => t.trim().replaceAll('#', ''))
          .where((t) => t.isNotEmpty)
          .toList();

      final payload = <String, dynamic>{
        'postType': _postType,
        'identityMode': _identityMode,
        'title': _titleCtrl.text.trim().isEmpty ? null : _titleCtrl.text.trim(),
        'content': _contentCtrl.text.trim(),
        'communityId': _communityId,
        'tags': tags,
      };
      if (_includePoll &&
          _pollQuestionCtrl.text.trim().length >= 4 &&
          _pollOpt1Ctrl.text.trim().isNotEmpty &&
          _pollOpt2Ctrl.text.trim().isNotEmpty) {
        payload['poll'] = {
          'question': _pollQuestionCtrl.text.trim(),
          'options': [_pollOpt1Ctrl.text.trim(), _pollOpt2Ctrl.text.trim()],
          'allowVoteChange': true,
        };
      }

      final created = await api.post('/api/v1/posts', data: payload);
      final postId = (created['post'] as Map<String, dynamic>)['id'] as String;

      if (_imageBytes != null) {
        try {
          await api.uploadImageBytes('/api/v1/posts/$postId/media', _imageBytes!);
        } catch (_) {
          // If R2 is disabled in zero-card mode, keep text post published
        }
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Publicación creada en RUMORA')),
        );
        context.go('/feed');
      }
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Crear publicación'),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 12),
            child: ElevatedButton(
              onPressed: _submitting ? null : _publish,
              child: Text(_submitting ? 'Enviando...' : 'Publicar'),
            ),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(18),
        children: [
          if (_error != null)
            Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFFFFF3F3),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(_error!, style: const TextStyle(color: RumoraColors.danger)),
            ),
          const Text('¿Cómo quieres publicar?', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'public', label: Text('Público'), icon: Icon(Icons.person_outline, size: 17)),
              ButtonSegment(value: 'pseudonym', label: Text('Seudónimo'), icon: Icon(Icons.badge_outlined, size: 17)),
              ButtonSegment(value: 'anonymous', label: Text('Anónimo'), icon: Icon(Icons.visibility_off_outlined, size: 17)),
            ],
            selected: {_identityMode},
            onSelectionChanged: (s) => setState(() => _identityMode = s.first),
          ),
          if (_identityMode == 'anonymous')
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                'Tu nombre nunca será visible para otros usuarios ni moderadores comunitarios.',
                style: TextStyle(fontSize: 12, color: RumoraColors.turquoiseDark),
              ),
            ),
          const SizedBox(height: 14),
          const Text('Tipo de publicación', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: _postTypes
                .map((t) => ChoiceChip(
                      label: Text(t[1]),
                      selected: _postType == t[0],
                      onSelected: (_) => setState(() => _postType = t[0]),
                    ))
                .toList(),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _titleCtrl,
            decoration: const InputDecoration(labelText: 'Título (opcional)'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _contentCtrl,
            maxLines: 5,
            decoration: const InputDecoration(
              labelText: '¿Qué está pasando cerca de ti?',
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _tagsCtrl,
            decoration: const InputDecoration(
              labelText: 'Etiquetas separadas por coma',
              hintText: 'uis, cabecera, cafe',
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              OutlinedButton.icon(
                onPressed: _pickImage,
                icon: const Icon(Icons.image_outlined),
                label: Text(_imageBytes == null ? 'Adjuntar imagen' : 'Imagen lista ✓'),
              ),
              const SizedBox(width: 10),
              FilterChip(
                label: const Text('Añadir encuesta'),
                selected: _includePoll,
                onSelected: (v) => setState(() => _includePoll = v),
              ),
            ],
          ),
          if (_includePoll) ...[
            const SizedBox(height: 12),
            TextField(
              controller: _pollQuestionCtrl,
              decoration: const InputDecoration(labelText: 'Pregunta de la encuesta'),
            ),
            const SizedBox(height: 8),
            TextField(controller: _pollOpt1Ctrl, decoration: const InputDecoration(labelText: 'Opción 1')),
            const SizedBox(height: 8),
            TextField(controller: _pollOpt2Ctrl, decoration: const InputDecoration(labelText: 'Opción 2')),
          ],
        ],
      ),
    );
  }
}

/// Screen 9: Comentarios (Vista dedicada con edición/eliminación)
class CommentsScreen extends ConsumerStatefulWidget {
  final String postId;
  const CommentsScreen({super.key, required this.postId});

  @override
  ConsumerState<CommentsScreen> createState() => _CommentsScreenState();
}

class _CommentsScreenState extends ConsumerState<CommentsScreen> {
  List<RumoraComment> _comments = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/posts/${widget.postId}/comments');
      setState(() {
        _comments = (res['comments'] as List<dynamic>? ?? const [])
            .map((e) => RumoraComment.fromJson(e as Map<String, dynamic>))
            .toList();
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Hilo de comentarios')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _comments.isEmpty
              ? const RumoraEmptyState(
                  icon: Icons.chat_bubble_outline,
                  title: 'Sin comentarios aún',
                  message: 'Vuelve al detalle de la publicación para iniciar la conversación.',
                )
              : ListView.builder(
                  itemCount: _comments.length,
                  itemBuilder: (ctx, i) {
                    final cm = _comments[i];
                    return Card(
                      child: ListTile(
                        leading: RumoraAvatar(label: cm.author.displayName, isAnonymous: cm.author.isAnonymous),
                        title: Text(cm.author.displayName, style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: Text(cm.content),
                        trailing: cm.isMine
                            ? IconButton(
                                icon: const Icon(Icons.delete_outline, color: RumoraColors.danger),
                                onPressed: () async {
                                  await ref.read(apiClientProvider).delete('/api/v1/comments/${cm.id}');
                                  await _load();
                                },
                              )
                            : null,
                      ),
                    );
                  },
                ),
    );
  }
}

/// Screen 10: Encuestas (Vista dedicada + cerrar encuesta)
class PollsScreen extends ConsumerStatefulWidget {
  final String pollId;
  const PollsScreen({super.key, required this.pollId});

  @override
  ConsumerState<PollsScreen> createState() => _PollsScreenState();
}

class _PollsScreenState extends ConsumerState<PollsScreen> {
  PollModel? _poll;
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
      final res = await ref.read(apiClientProvider).get('/api/v1/polls/${widget.pollId}');
      setState(() => _poll = PollModel.fromJson(res['poll'] as Map<String, dynamic>));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Encuesta')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? RumoraEmptyState(icon: Icons.poll_outlined, title: 'Error', message: _error!)
              : Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      if (_poll != null)
                        RumoraPollWidget(
                          poll: _poll!,
                          onVote: (optId) async {
                            await ref.read(apiClientProvider).post('/api/v1/polls/${widget.pollId}/vote', data: {'optionId': optId});
                            await _load();
                          },
                        ),
                      const SizedBox(height: 16),
                      if (_poll != null && !_poll!.isClosed && ref.watch(authProvider).isAuthenticated)
                        OutlinedButton(
                          onPressed: () async {
                            await ref.read(apiClientProvider).post('/api/v1/polls/${widget.pollId}/close');
                            await _load();
                          },
                          child: const Text('Cerrar encuesta (solo autor)'),
                        ),
                    ],
                  ),
                ),
    );
  }
}
