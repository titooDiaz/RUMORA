import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 22: Reportes y Apelaciones
class ReportsScreen extends ConsumerStatefulWidget {
  final String? targetType;
  final String? targetId;
  const ReportsScreen({super.key, this.targetType, this.targetId});

  @override
  ConsumerState<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends ConsumerState<ReportsScreen> {
  late String _targetType;
  late TextEditingController _targetIdCtrl;
  String _category = 'harassment';
  final _detailsCtrl = TextEditingController();

  final _modActionIdCtrl = TextEditingController();
  final _appealReasonCtrl = TextEditingController();

  bool _submitting = false;
  String? _feedback;

  static const _categories = [
    ['threat', 'Amenaza'],
    ['harassment', 'Acoso dirigido'],
    ['extortion', 'Extorsión'],
    ['doxxing', 'Doxxing / Exposición de datos'],
    ['non_consensual_intimate', 'Imágenes íntimas no consentidas'],
    ['impersonation', 'Suplantación'],
    ['violence', 'Incitación a violencia'],
    ['defamation', 'Difamación identificable'],
    ['illegal', 'Contenido ilegal'],
    ['spam', 'Spam'],
    ['community_rule', 'Regla de comunidad'],
  ];

  @override
  void initState() {
    super.initState();
    _targetType = widget.targetType ?? 'post';
    _targetIdCtrl = TextEditingController(text: widget.targetId ?? '');
  }

  @override
  void dispose() {
    _targetIdCtrl.dispose();
    _detailsCtrl.dispose();
    _modActionIdCtrl.dispose();
    _appealReasonCtrl.dispose();
    super.dispose();
  }

  Future<void> _sendReport() async {
    setState(() {
      _submitting = true;
      _feedback = null;
    });
    try {
      final res = await ref.read(apiClientProvider).post('/api/v1/moderation/reports', data: {
        'targetType': _targetType,
        'targetId': _targetIdCtrl.text.trim(),
        'category': _category,
        'details': _detailsCtrl.text.trim(),
      });
      setState(() => _feedback = 'Reporte enviado (${res['reportId']}) a cola ${res['scope']}.');
      _detailsCtrl.clear();
    } catch (e) {
      setState(() => _feedback = 'Error: $e');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _sendAppeal() async {
    setState(() {
      _submitting = true;
      _feedback = null;
    });
    try {
      final res = await ref.read(apiClientProvider).post('/api/v1/moderation/appeals', data: {
        'moderationActionId': _modActionIdCtrl.text.trim(),
        'reason': _appealReasonCtrl.text.trim(),
      });
      setState(() => _feedback = 'Apelación radicada (${res['appealId']}) para revisión humana.');
      _appealReasonCtrl.clear();
    } catch (e) {
      setState(() => _feedback = 'Error: $e');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Reportes y apelaciones')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_feedback != null)
            Card(
              color: RumoraColors.mint.withValues(alpha: 0.35),
              child: Padding(padding: const EdgeInsets.all(12), child: Text(_feedback!)),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Reportar daño o abuso', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: _targetType,
                    decoration: const InputDecoration(labelText: 'Tipo de objetivo'),
                    items: const [
                      DropdownMenuItem(value: 'post', child: Text('Publicación')),
                      DropdownMenuItem(value: 'comment', child: Text('Comentario')),
                      DropdownMenuItem(value: 'user', child: Text('Usuario')),
                      DropdownMenuItem(value: 'community', child: Text('Comunidad')),
                    ],
                    onChanged: (v) => setState(() => _targetType = v ?? 'post'),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _targetIdCtrl, decoration: const InputDecoration(labelText: 'ID del contenido o cuenta')),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: _category,
                    decoration: const InputDecoration(labelText: 'Categoría'),
                    items: _categories.map((c) => DropdownMenuItem(value: c[0], child: Text(c[1]))).toList(),
                    onChanged: (v) => setState(() => _category = v ?? 'harassment'),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _detailsCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Detalles y contexto')),
                  const SizedBox(height: 14),
                  ElevatedButton(
                    onPressed: _submitting ? null : _sendReport,
                    child: const Text('Enviar reporte'),
                  ),
                ],
              ),
            ),
          ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Apelar una acción de moderación', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _modActionIdCtrl,
                    decoration: const InputDecoration(labelText: 'ID de acción de moderación (mod_...)'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _appealReasonCtrl,
                    maxLines: 3,
                    decoration: const InputDecoration(labelText: 'Explica por qué debe revisarse'),
                  ),
                  const SizedBox(height: 14),
                  OutlinedButton(
                    onPressed: _submitting ? null : _sendAppeal,
                    child: const Text('Radicar apelación'),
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
