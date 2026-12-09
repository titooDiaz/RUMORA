import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 4: Selección de Ubicación (GPS estrictamente opcional + Selección manual)
class LocationSelectionScreen extends ConsumerStatefulWidget {
  final bool fromSettings;
  const LocationSelectionScreen({super.key, this.fromSettings = false});

  @override
  ConsumerState<LocationSelectionScreen> createState() => _LocationSelectionScreenState();
}

class _LocationSelectionScreenState extends ConsumerState<LocationSelectionScreen> {
  String? _municipalityId;
  String? _barrioId;
  String? _universityId;
  bool _saving = false;
  bool _detectingGps = false;
  String? _statusMessage;

  @override
  void initState() {
    super.initState();
    final u = ref.read(authProvider).user;
    _municipalityId = u?.municipalityId ?? 'loc_bucaramanga';
    _barrioId = u?.barrioId;
    _universityId = u?.universityId;
  }

  Future<void> _detectApproximateLocation() async {
    setState(() {
      _detectingGps = true;
      _statusMessage = null;
    });
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        setState(() {
          _statusMessage = 'Permiso GPS rechazado. Sin problema: selecciona tu sector manualmente.';
        });
        return;
      }
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.low),
      );
      final api = ref.read(apiClientProvider);
      final res = await api.post('/api/v1/locations/approximate', data: {
        'lat': pos.latitude,
        'lng': pos.longitude,
      });
      if (res['matched'] == true) {
        setState(() {
          _municipalityId = (res['municipality'] as Map<String, dynamic>?)?['id'] as String?;
          _barrioId = (res['barrio'] as Map<String, dynamic>?)?['id'] as String?;
          _statusMessage = 'Sector aproximado detectado (no guardamos tus coordenadas GPS).';
        });
      } else {
        setState(() {
          _statusMessage = res['message'] as String? ?? 'Selecciona tu sector manualmente.';
        });
      }
    } catch (_) {
      setState(() {
        _statusMessage = 'No fue posible usar GPS. Selecciona tu ubicación manualmente.';
      });
    } finally {
      if (mounted) setState(() => _detectingGps = false);
    }
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final api = ref.read(apiClientProvider);
      await api.patch('/api/v1/users/me', data: {
        'municipalityId': _municipalityId,
        'barrioId': _barrioId,
        'universityId': _universityId,
      });
      await ref.read(authProvider.notifier).refreshMe();
      if (!mounted) return;
      if (widget.fromSettings) {
        context.pop();
      } else {
        context.go('/setup');
      }
    } catch (e) {
      setState(() => _statusMessage = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final locsAsync = ref.watch(locationsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Tu ubicación aproximada')),
      body: SafeArea(
        child: locsAsync.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (err, _) => Center(child: Text('Error cargando ubicaciones: $err')),
          data: (locations) {
            final municipalities = locations.where((l) => l.type == 'municipality').toList();
            final barrios = locations
                .where((l) =>
                    (l.type == 'barrio' || l.type == 'sector') &&
                    (_municipalityId == null || l.parentId == _municipalityId))
                .toList();
            final universities = locations.where((l) => l.type == 'university').toList();

            return ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: RumoraColors.mint.withValues(alpha: 0.35),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.privacy_tip_outlined, color: RumoraColors.turquoiseDark),
                      SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'El GPS es completamente opcional. Nunca rastreamos tu ubicación ni guardamos coordenadas exactas.',
                          style: TextStyle(fontSize: 12.5),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                OutlinedButton.icon(
                  onPressed: _detectingGps ? null : _detectApproximateLocation,
                  icon: const Icon(Icons.my_location_rounded),
                  label: Text(_detectingGps ? 'Detectando sector...' : 'Detectar sector aproximado (opcional)'),
                ),
                if (_statusMessage != null) ...[
                  const SizedBox(height: 10),
                  Text(_statusMessage!, style: const TextStyle(fontSize: 12.5, color: RumoraColors.turquoiseDark)),
                ],
                const SizedBox(height: 18),
                DropdownButtonFormField<String>(
                  initialValue: municipalities.any((m) => m.id == _municipalityId) ? _municipalityId : null,
                  decoration: const InputDecoration(labelText: 'Municipio'),
                  items: municipalities
                      .map((m) => DropdownMenuItem(value: m.id, child: Text(m.name)))
                      .toList(),
                  onChanged: (v) => setState(() {
                    _municipalityId = v;
                    _barrioId = null;
                  }),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String?>(
                  initialValue: barrios.any((b) => b.id == _barrioId) ? _barrioId : null,
                  decoration: const InputDecoration(labelText: 'Barrio o sector (opcional)'),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('Todo el municipio')),
                    ...barrios.map((b) => DropdownMenuItem<String?>(value: b.id, child: Text(b.name))),
                  ],
                  onChanged: (v) => setState(() => _barrioId = v),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String?>(
                  initialValue: universities.any((u) => u.id == _universityId) ? _universityId : null,
                  decoration: const InputDecoration(labelText: 'Universidad (opcional)'),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('Ninguna / No aplica')),
                    ...universities.map((u) => DropdownMenuItem<String?>(value: u.id, child: Text(u.name))),
                  ],
                  onChanged: (v) => setState(() => _universityId = v),
                ),
                const SizedBox(height: 24),
                ElevatedButton(
                  onPressed: _saving ? null : _save,
                  child: Text(_saving ? 'Guardando...' : 'Guardar ubicación'),
                ),
                if (!widget.fromSettings)
                  TextButton(
                    onPressed: () => context.go('/setup'),
                    child: const Text('Omitir por ahora'),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
