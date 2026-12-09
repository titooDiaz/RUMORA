import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import '../../../core/theme/rumora_theme.dart';
import '../../../shared/providers/app_providers.dart';

/// Screen 18: Mapa de Actividad Local (OpenStreetMap / k-anonimato >= 3 autores)
class MapScreen extends ConsumerStatefulWidget {
  const MapScreen({super.key});

  @override
  ConsumerState<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends ConsumerState<MapScreen> {
  String? _municipalityId;
  List<Map<String, dynamic>> _zones = [];
  List<Map<String, dynamic>> _communities = [];
  Map<String, dynamic>? _selectedZone;
  bool _loading = true;
  String? _error;

  static const _bucaramangaCenter = LatLng(7.1193, -73.1227);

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
      final res = await ref.read(apiClientProvider).get('/api/v1/map/activity', query: {
        if (_municipalityId != null) 'municipalityId': _municipalityId,
      });
      setState(() {
        _zones = (res['zones'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
        _communities = (res['communities'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final markers = <Marker>[];
    for (final z in _zones) {
      final lat = (z['approxLat'] as num?)?.toDouble();
      final lng = (z['approxLng'] as num?)?.toDouble();
      if (lat == null || lng == null) continue;
      final active = z['hasVisibleActivity'] == true;
      final count = (z['postCount'] as num?)?.toInt() ?? 0;

      markers.add(
        Marker(
          point: LatLng(lat, lng),
          width: active ? 52 : 34,
          height: active ? 52 : 34,
          child: GestureDetector(
            onTap: () => setState(() => _selectedZone = z),
            child: Container(
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: active
                    ? RumoraColors.turquoise.withValues(alpha: 0.88)
                    : RumoraColors.textSecondary.withValues(alpha: 0.38),
                border: Border.all(color: RumoraColors.white, width: 2),
              ),
              alignment: Alignment.center,
              child: Text(
                active ? '$count' : '•',
                style: const TextStyle(color: RumoraColors.white, fontWeight: FontWeight.w800, fontSize: 12),
              ),
            ),
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Mapa de actividad local'),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: _load),
        ],
      ),
      body: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              children: [
                for (final entry in const [
                  [null, 'Área Metropolitana'],
                  ['loc_bucaramanga', 'Bucaramanga'],
                  ['loc_floridablanca', 'Floridablanca'],
                  ['loc_giron', 'Girón'],
                  ['loc_piedecuesta', 'Piedecuesta'],
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: ChoiceChip(
                      label: Text(entry[1] as String),
                      selected: _municipalityId == entry[0],
                      onSelected: (_) {
                        setState(() => _municipalityId = entry[0]);
                        _load();
                      },
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: Stack(
              children: [
                FlutterMap(
                  options: const MapOptions(
                    initialCenter: _bucaramangaCenter,
                    initialZoom: 12.6,
                  ),
                  children: [
                    TileLayer(
                      urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'co.rumora.rumora',
                    ),
                    MarkerLayer(markers: markers),
                    const RichAttributionWidget(
                      attributions: [
                        TextSourceAttribution('© OpenStreetMap contributors · Actividad agregada k-anónima'),
                      ],
                    ),
                  ],
                ),
                if (_loading)
                  const Positioned(
                    top: 12,
                    right: 12,
                    child: Card(
                      child: Padding(padding: EdgeInsets.all(8), child: CircularProgressIndicator(strokeWidth: 2)),
                    ),
                  ),
                if (_error != null)
                  Positioned(
                    top: 12,
                    left: 12,
                    right: 12,
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(10),
                        child: Text(_error!, style: const TextStyle(color: RumoraColors.danger)),
                      ),
                    ),
                  ),
                if (_selectedZone != null)
                  Positioned(
                    left: 12,
                    right: 12,
                    bottom: 24,
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    _selectedZone!['name'] as String? ?? '',
                                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                                  ),
                                ),
                                IconButton(
                                  icon: const Icon(Icons.close, size: 18),
                                  onPressed: () => setState(() => _selectedZone = null),
                                ),
                              ],
                            ),
                            Text(
                              _selectedZone!['hasVisibleActivity'] == true
                                  ? '${_selectedZone!['postCount']} publicaciones recientes · ${_selectedZone!['interactionVolume']} interacciones'
                                  : 'Volumen insuficiente para mostrar métricas (protección de k-anonimato).',
                              style: const TextStyle(fontSize: 13, color: RumoraColors.textSecondary),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                ElevatedButton(
                                  onPressed: () => context.push('/search?q=${_selectedZone!['name']}'),
                                  child: const Text('Explorar sector'),
                                ),
                                const SizedBox(width: 8),
                                Text('${_communities.length} comunidades públicas', style: const TextStyle(fontSize: 12)),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
