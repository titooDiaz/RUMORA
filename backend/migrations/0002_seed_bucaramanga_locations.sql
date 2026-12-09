-- RUMORA Migration 0002: Seed Bucaramanga Metropolitan Area Locations & Universities
-- Expandable to any Colombian city by inserting new department/municipality/barrio rows.

INSERT OR IGNORE INTO locations (id, parent_id, type, name, slug, approx_lat, approx_lng) VALUES
  -- Country & Department
  ('loc_co', NULL, 'country', 'Colombia', 'colombia', 4.5709, -74.2973),
  ('loc_santander', 'loc_co', 'department', 'Santander', 'santander', 7.1254, -73.1198),

  -- Municipalities (Área Metropolitana de Bucaramanga)
  ('loc_bucaramanga', 'loc_santander', 'municipality', 'Bucaramanga', 'bucaramanga', 7.1193, -73.1227),
  ('loc_floridablanca', 'loc_santander', 'municipality', 'Floridablanca', 'floridablanca', 7.0622, -73.0864),
  ('loc_giron', 'loc_santander', 'municipality', 'Girón', 'giron', 7.0682, -73.1698),
  ('loc_piedecuesta', 'loc_santander', 'municipality', 'Piedecuesta', 'piedecuesta', 6.9897, -73.0507),

  -- Barrios / Sectores de Bucaramanga
  ('loc_bga_cabecera', 'loc_bucaramanga', 'barrio', 'Cabecera del Llano', 'cabecera-del-llano', 7.1173, -73.1095),
  ('loc_bga_sotomayor', 'loc_bucaramanga', 'barrio', 'Sotomayor', 'sotomayor', 7.1205, -73.1135),
  ('loc_bga_san_alonso', 'loc_bucaramanga', 'barrio', 'San Alonso', 'san-alonso', 7.1318, -73.1202),
  ('loc_bga_san_francisco', 'loc_bucaramanga', 'barrio', 'San Francisco', 'san-francisco', 7.1322, -73.1275),
  ('loc_bga_centro', 'loc_bucaramanga', 'sector', 'Centro', 'centro-bucaramanga', 7.1195, -73.1258),
  ('loc_bga_real_de_minas', 'loc_bucaramanga', 'barrio', 'Real de Minas', 'real-de-minas', 7.1086, -73.1246),
  ('loc_bga_ciudadela', 'loc_bucaramanga', 'barrio', 'Ciudadela Real de Minas', 'ciudadela-real-de-minas', 7.1059, -73.1225),
  ('loc_bga_provenza', 'loc_bucaramanga', 'barrio', 'Provenza', 'provenza', 7.0868, -73.1180),
  ('loc_bga_mutis', 'loc_bucaramanga', 'barrio', 'Mutis', 'mutis', 7.1055, -73.1338),
  ('loc_bga_mejoras_publicas', 'loc_bucaramanga', 'barrio', 'Mejoras Públicas', 'mejoras-publicas', 7.1219, -73.1167),
  ('loc_bga_el_prado', 'loc_bucaramanga', 'barrio', 'El Prado', 'el-prado', 7.1182, -73.1112),
  ('loc_bga_alvarez', 'loc_bucaramanga', 'barrio', 'Álvarez', 'alvarez', 7.1268, -73.1118),
  ('loc_bga_morrorico', 'loc_bucaramanga', 'sector', 'Morrorico', 'morrorico', 7.1335, -73.1060),
  ('loc_bga_la_universidad', 'loc_bucaramanga', 'barrio', 'La Universidad', 'la-universidad', 7.1398, -73.1215),
  ('loc_bga_antonia_santos', 'loc_bucaramanga', 'barrio', 'Antonia Santos', 'antonia-santos', 7.1245, -73.1210),
  ('loc_bga_norte', 'loc_bucaramanga', 'sector', 'Norte / Kennedy', 'norte-kennedy', 7.1518, -73.1320),
  ('loc_bga_la_aurora', 'loc_bucaramanga', 'barrio', 'La Aurora', 'la-aurora', 7.1256, -73.1162),
  ('loc_bga_diamante', 'loc_bucaramanga', 'barrio', 'Diamante II', 'diamante-ii', 7.0952, -73.1155),

  -- Barrios / Sectores de Floridablanca
  ('loc_flo_canaveral', 'loc_floridablanca', 'barrio', 'Cañaveral', 'canaveral', 7.0715, -73.1055),
  ('loc_flo_lagos', 'loc_floridablanca', 'barrio', 'Lagos', 'lagos-floridablanca', 7.0695, -73.1008),
  ('loc_flo_foscal', 'loc_floridablanca', 'sector', 'Sector FOSCAL / El Bosque', 'sector-foscal-el-bosque', 7.0680, -73.1088),
  ('loc_flo_casco_antiguo', 'loc_floridablanca', 'sector', 'Casco Antiguo Floridablanca', 'casco-antiguo-floridablanca', 7.0625, -73.0865),
  ('loc_flo_la_cumbre', 'loc_floridablanca', 'barrio', 'La Cumbre', 'la-cumbre', 7.0612, -73.0745),
  ('loc_flo_ruitoque', 'loc_floridablanca', 'sector', 'Ruitoque', 'ruitoque', 7.0435, -73.0815),

  -- Barrios / Sectores de Girón
  ('loc_gir_centro_historico', 'loc_giron', 'sector', 'Centro Histórico Girón', 'centro-historico-giron', 7.0684, -73.1695),
  ('loc_gir_poblado', 'loc_giron', 'barrio', 'El Poblado', 'el-poblado-giron', 7.0735, -73.1630),
  ('loc_gir_rio_frio', 'loc_giron', 'sector', 'Río Frío', 'rio-frio', 7.0780, -73.1520),

  -- Barrios / Sectores de Piedecuesta
  ('loc_pie_centro', 'loc_piedecuesta', 'sector', 'Centro Piedecuesta', 'centro-piedecuesta', 6.9892, -73.0504),
  ('loc_pie_barroblanco', 'loc_piedecuesta', 'barrio', 'Barroblanco', 'barroblanco', 7.0010, -73.0565),
  ('loc_pie_san_cristobal', 'loc_piedecuesta', 'barrio', 'San Cristóbal', 'san-cristobal-piedecuesta', 6.9835, -73.0462),

  -- Universidades estratégicas del Área Metropolitana
  ('loc_uni_uis', 'loc_bucaramanga', 'university', 'Universidad Industrial de Santander (UIS)', 'uis', 7.1408, -73.1211),
  ('loc_uni_unab', 'loc_bucaramanga', 'university', 'Universidad Autónoma de Bucaramanga (UNAB)', 'unab', 7.1167, -73.1052),
  ('loc_uni_upb', 'loc_piedecuesta', 'university', 'Universidad Pontificia Bolivariana (UPB)', 'upb-bucaramanga', 7.0378, -73.0695),
  ('loc_uni_usta', 'loc_bucaramanga', 'university', 'Universidad Santo Tomás (USTA)', 'usta-bucaramanga', 7.1297, -73.1225),
  ('loc_uni_udes', 'loc_bucaramanga', 'university', 'Universidad de Santander (UDES)', 'udes', 7.1052, -73.0958),
  ('loc_uni_uts', 'loc_bucaramanga', 'university', 'Unidades Tecnológicas de Santander (UTS)', 'uts', 7.1045, -73.1235),
  ('loc_uni_udi', 'loc_bucaramanga', 'university', 'Universidad de Investigación y Desarrollo (UDI)', 'udi', 7.1286, -73.1258);
