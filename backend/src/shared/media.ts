import { badRequest } from './errors';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_IMAGE_BYTES = 512 * 1024; // 500 KiB limit for 0-COP R2 budget

/**
 * Validates actual file magic bytes rather than trusting client-provided Content-Type or extension.
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Strips JPEG APP1 (EXIF/XMP) and COM metadata segments on the server as a defense-in-depth layer
 * in addition to client-side stripping.
 */
export function stripJpegExif(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const chunks: Uint8Array[] = [bytes.slice(0, 2)]; // SOI
  let offset = 2;

  while (offset < bytes.length - 1) {
    if (bytes[offset] !== 0xff) {
      chunks.push(bytes.slice(offset));
      break;
    }

    const marker = bytes[offset + 1]!;
    // SOS (Start of Scan) or EOI -> copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(bytes.slice(offset));
      break;
    }

    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(bytes.slice(offset, offset + 2));
      offset += 2;
      continue;
    }

    if (offset + 3 >= bytes.length) break;
    const segmentLength = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const nextOffset = offset + 2 + segmentLength;

    // Drop APP1 (0xE1: EXIF/XMP), APP2-APP15 metadata except APP0 (JFIF), and COM (0xFE)
    const isMetadataSegment = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadataSegment) {
      chunks.push(bytes.slice(offset, Math.min(nextOffset, bytes.length)));
    }

    offset = nextOffset;
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}

export function validateAndSanitizeImage(
  buffer: ArrayBuffer,
  maxBytes = MAX_IMAGE_BYTES
): { bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: string } {
  if (buffer.byteLength === 0) {
    throw badRequest('El archivo de imagen está vacío');
  }
  if (buffer.byteLength > maxBytes) {
    throw badRequest(`La imagen supera el tamaño máximo permitido (${Math.round(maxBytes / 1024)} KB)`);
  }

  const raw = new Uint8Array(buffer);
  const detected = detectImageMimeFromBytes(raw);
  if (!detected || !ALLOWED_IMAGE_MIME_TYPES.has(detected)) {
    throw badRequest('Formato de archivo no válido. Solo se permiten imágenes JPEG, PNG o WebP.');
  }

  const sanitized = detected === 'image/jpeg' ? stripJpegExif(raw) : raw;
  const ext = detected === 'image/jpeg' ? 'jpg' : detected === 'image/png' ? 'png' : 'webp';
  return { bytes: sanitized, mimeType: detected, ext };
}
