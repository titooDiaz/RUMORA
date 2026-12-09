import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 24: Gestión Comercial (Perfiles de negocios anunciantes locales)
class AdvertiserScreen extends ConsumerStatefulWidget {
  const AdvertiserScreen({super.key});

  @override
  ConsumerState<AdvertiserScreen> createState() => _AdvertiserScreenState();
}

class _AdvertiserScreenState extends ConsumerState<AdvertiserScreen> {
  final _nameCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  String _category = 'cafe';
  List<Map<String, dynamic>> _advertisers = [];
  bool _loading = true;
  String? _message;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _descCtrl.dispose();
    _emailCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/ads/advertisers/mine');
      setState(() {
        _advertisers = (res['advertisers'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _message = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _create() async {
    try {
      await ref.read(apiClientProvider).post('/api/v1/ads/advertisers', data: {
        'businessName': _nameCtrl.text.trim(),
        'category': _category,
        'description': _descCtrl.text.trim(),
        'contactEmail': _emailCtrl.text.trim().isEmpty ? null : _emailCtrl.text.trim(),
      });
      _nameCtrl.clear();
      _descCtrl.clear();
      setState(() => _message = 'Perfil comercial creado y enviado a verificación.');
      await _load();
    } catch (e) {
      setState(() => _message = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Gestión comercial'),
        actions: [
          TextButton(
            onPressed: () => context.push('/advertising/campaigns'),
            child: const Text('Campañas'),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_message != null)
            Card(
              color: RumoraColors.mint.withValues(alpha: 0.35),
              child: Padding(padding: const EdgeInsets.all(12), child: Text(_message!)),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Registrar negocio local en Bucaramanga', style: TextStyle(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 10),
                  TextField(controller: _nameCtrl, decoration: const InputDecoration(labelText: 'Nombre del negocio')),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: _category,
                    decoration: const InputDecoration(labelText: 'Categoría'),
                    items: const [
                      DropdownMenuItem(value: 'restaurant', child: Text('Restaurante')),
                      DropdownMenuItem(value: 'cafe', child: Text('Cafetería')),
                      DropdownMenuItem(value: 'bar', child: Text('Bar')),
                      DropdownMenuItem(value: 'gym', child: Text('Gimnasio')),
                      DropdownMenuItem(value: 'store', child: Text('Tienda')),
                      DropdownMenuItem(value: 'commerce', child: Text('Comercio')),
                      DropdownMenuItem(value: 'events', child: Text('Eventos')),
                    ],
                    onChanged: (v) => setState(() => _category = v ?? 'cafe'),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _descCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'Descripción')),
                  const SizedBox(height: 10),
                  TextField(controller: _emailCtrl, decoration: const InputDecoration(labelText: 'Correo de contacto')),
                  const SizedBox(height: 12),
                  ElevatedButton(onPressed: _create, child: const Text('Crear perfil anunciante')),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          const Text('Mis negocios', style: TextStyle(fontWeight: FontWeight.w800)),
          if (_loading)
            const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator()))
          else
            ..._advertisers.map(
              (a) => Card(
                child: ListTile(
                  title: Text(a['business_name'] as String? ?? ''),
                  subtitle: Text('${a['category']} · Estado: ${a['status']}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/advertising/campaigns?advertiserId=${a['id']}'),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Screen 25: Gestión Publicitaria (Crear campañas, pausar/activar, métricas agregadas)
class AdCampaignsScreen extends ConsumerStatefulWidget {
  final String? advertiserId;
  const AdCampaignsScreen({super.key, this.advertiserId});

  @override
  ConsumerState<AdCampaignsScreen> createState() => _AdCampaignsScreenState();
}

class _AdCampaignsScreenState extends ConsumerState<AdCampaignsScreen> {
  late TextEditingController _advIdCtrl;
  final _titleCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();
  final _urlCtrl = TextEditingController(text: 'https://');
  List<Map<String, dynamic>> _campaigns = [];
  bool _loading = true;
  String? _message;

  @override
  void initState() {
    super.initState();
    _advIdCtrl = TextEditingController(text: widget.advertiserId ?? '');
    _load();
  }

  @override
  void dispose() {
    _advIdCtrl.dispose();
    _titleCtrl.dispose();
    _bodyCtrl.dispose();
    _urlCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).get('/api/v1/ads/campaigns');
      setState(() {
        _campaigns = (res['campaigns'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _message = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _createCampaign() async {
    try {
      await ref.read(apiClientProvider).post('/api/v1/ads/campaigns', data: {
        'advertiserId': _advIdCtrl.text.trim(),
        'title': _titleCtrl.text.trim(),
        'body': _bodyCtrl.text.trim(),
        'targetUrl': _urlCtrl.text.trim(),
        'ctaLabel': 'Conocer más',
      });
      _titleCtrl.clear();
      _bodyCtrl.clear();
      setState(() => _message = 'Campaña enviada a revisión. No compartimos datos personales de usuarios.');
      await _load();
    } catch (e) {
      setState(() => _message = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Gestión publicitaria')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_message != null)
            Card(
              color: RumoraColors.mint.withValues(alpha: 0.35),
              child: Padding(padding: const EdgeInsets.all(12), child: Text(_message!)),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Crear anuncio nativo discreto', style: TextStyle(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 10),
                  TextField(controller: _advIdCtrl, decoration: const InputDecoration(labelText: 'ID de anunciante (adv_...)')),
                  const SizedBox(height: 10),
                  TextField(controller: _titleCtrl, decoration: const InputDecoration(labelText: 'Título del anuncio')),
                  const SizedBox(height: 10),
                  TextField(controller: _bodyCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'Texto breve')),
                  const SizedBox(height: 10),
                  TextField(controller: _urlCtrl, decoration: const InputDecoration(labelText: 'Enlace comercial (https://...)')),
                  const SizedBox(height: 12),
                  ElevatedButton(onPressed: _createCampaign, child: const Text('Enviar campaña a aprobación')),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          const Text('Campañas registradas (estadísticas agregadas)', style: TextStyle(fontWeight: FontWeight.w800)),
          if (_loading)
            const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator()))
          else
            ..._campaigns.map(
              (c) => Card(
                child: ListTile(
                  title: Text(c['title'] as String? ?? ''),
                  subtitle: Text(
                    'Estado: ${c['status']} · ${c['impression_count']} imp · ${c['click_count']} clics (${c['ctrPercent']}% CTR)',
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
