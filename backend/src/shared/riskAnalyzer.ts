/**
 * Context-aware harm risk analyzer (Phase 16 / Section 4.8).
 * Does NOT blindly censor slang, humor, criticism, confessions, or colloquial Colombian Spanish.
 * Specifically detects severe real-world harm signals:
 * - Doxxing / personal data leaks (Colombian phone numbers, cédulas, residential addresses + names)
 * - Explicit violence / death threats / extortion
 * - Non-consensual intimate content indicators
 * - Automated spam bursts
 */

export interface RiskAssessment {
  score: number; // 0.0 to 1.0
  flags: string[];
  action: 'allow' | 'needs_review' | 'block';
  reason?: string;
}

const DOXXING_PATTERNS: Array<{ pattern: RegExp; flag: string; weight: number }> = [
  // Colombian mobile numbers (3xx xxx xxxx) paired with context words
  {
    pattern: /\b(cel|celular|whatsapp|numero|número|llamen|escriban|teléfono|telefono)\b.{0,30}\b3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/i,
    flag: 'personal_phone_exposure',
    weight: 0.75,
  },
  // Cédula / CC exposure
  {
    pattern: /\b(c[eé]dula|c\.?c\.?|documento)\s*[:#]?\s*\d{6,11}\b/i,
    flag: 'id_document_exposure',
    weight: 0.85,
  },
  // Street address exposure combined with identifying context
  {
    pattern: /\b(vive en|direcci[oó]n|casa en)\b.{0,25}\b(calle|cll|carrera|cra|kr|diagonal|transversal|manzana)\s+\d+/i,
    flag: 'home_address_exposure',
    weight: 0.8,
  },
];

const SEVERE_HARM_PATTERNS: Array<{ pattern: RegExp; flag: string; weight: number }> = [
  {
    pattern: /\b(te voy a matar|voy a matarte|te vamos a matar|te mato|te voy a buscar para matarte|amenaza de muerte)\b/i,
    flag: 'explicit_violence_threat',
    weight: 0.95,
  },
  {
    pattern: /\b(si no pagas|paga o publico|te extorsiono|consigname o filtro|consígname o filtro)\b/i,
    flag: 'extortion_signal',
    weight: 0.95,
  },
  {
    pattern: /\b(vendo pack de|filtro fotos [íi]ntimas|nudes sin permiso|pack filtrado de)\b/i,
    flag: 'non_consensual_intimate',
    weight: 0.95,
  },
  {
    pattern: /\b(hagamosle la vida imposible|acosen a|vamos todos a amenazar a|funemos su casa)\b/i,
    flag: 'targeted_harassment',
    weight: 0.7,
  },
];

const SPAM_PATTERNS: Array<{ pattern: RegExp; flag: string; weight: number }> = [
  {
    pattern: /(https?:\/\/\S+.*){4,}/i,
    flag: 'excessive_links_spam',
    weight: 0.65,
  },
  {
    pattern: /(.)\1{14,}/,
    flag: 'repeated_characters_spam',
    weight: 0.45,
  },
];

export function assessContentRisk(text: string): RiskAssessment {
  const normalized = text.trim();
  const flags: string[] = [];
  let maxWeight = 0;

  for (const rule of [...DOXXING_PATTERNS, ...SEVERE_HARM_PATTERNS, ...SPAM_PATTERNS]) {
    if (rule.pattern.test(normalized)) {
      flags.push(rule.flag);
      if (rule.weight > maxWeight) maxWeight = rule.weight;
    }
  }

  // Cumulative bump if multiple distinct harm signals appear together
  const score = Math.min(1, maxWeight + Math.max(0, flags.length - 1) * 0.1);

  if (score >= 0.9) {
    return {
      score,
      flags,
      action: 'block',
      reason: 'Contenido retenido por detección de daño grave (amenaza, extorsión, contenido íntimo no consentido o exposición crítica de datos personales). Puedes apelar si consideras que fue un error.',
    };
  }

  if (score >= 0.65) {
    return {
      score,
      flags,
      action: 'needs_review',
      reason: 'Contenido marcado para revisión humana prioritaria por posible riesgo de daño o exposición de datos.',
    };
  }

  return { score, flags, action: 'allow' };
}
