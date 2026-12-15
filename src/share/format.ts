/**
 * Formato de intercambio Spin360 (funciones puras, sin DOM).
 *
 * Una vista 360 se comparte como una sola imagen JPEG:
 *
 *   ┌───────────────────────────────┐
 *   │ ■□■■□□■ … (48 bloques)        │  ← franja de cabecera: 48 bits en bloques blanco/negro
 *   ├───┬───┬───┬───┬───┬───┬───┬───┤
 *   │ 0 │ 1 │ 2 │ 3 │ 4 │ 5 │ 6 │ 7 │  ← fotogramas en cuadrícula (cols × rows),
 *   ├───┼───┼───┼───┼───┼───┼───┼───┤    verticales 9:16 (v2) o cuadrados (v1)
 *   │ 8 │ … │   │   │   │   │   │   │
 *   └───┴───┴───┴───┴───┴───┴───┴───┘
 *
 * La franja usa bloques grandes, así que resiste la recompresión y el
 * reescalado que aplica WhatsApp al enviar la imagen como foto. La posición
 * de la cuadrícula se deduce de las proporciones, no de medidas absolutas.
 * Si la imagen llega intacta (enviada como documento), además se leen
 * metadatos completos (nombre, fecha) de un segmento COM del JPEG.
 */

export const HEADER_BITS = 48;
export const MAGIC = 0xb5;
export const FORMAT_VERSION = 2;
export const MAX_SHEET = 4096;

export type SpinKind = 'object' | 'panorama';
export type Aspect = 'square' | 'portrait';

/** Alto/ancho de cada proporción admitida, y su código en la cabecera. */
export const ASPECTS: Record<Aspect, { ratio: number; code: number; unit: number }> = {
  square: { ratio: 1, code: 0, unit: 1 },
  portrait: { ratio: 16 / 9, code: 1, unit: 9 },
};

export function aspectOf(width: number, height: number): Aspect {
  if (width === height) return 'square';
  if (Math.abs(height / width - 16 / 9) < 0.02) return 'portrait';
  throw new Error('Proporción de fotograma no admitida');
}

export interface SheetHeader {
  cols: number;
  rows: number;
  frames: number;
  reverse: boolean;
  kind: SpinKind;
  aspect: Aspect;
}

export interface SheetLayout extends SheetHeader {
  cellW: number;
  cellH: number;
  width: number;
  band: number;
  height: number;
}

export function computeLayout(
  frames: number,
  frameW: number,
  frameH: number,
  opts: { reverse?: boolean; kind?: SpinKind } = {},
  maxSheet = MAX_SHEET,
): SheetLayout {
  if (frames < 2 || frames > 256) throw new Error('Número de fotogramas no válido');
  const aspect = aspectOf(frameW, frameH);
  const { ratio, unit } = ASPECTS[aspect];
  // Columnas elegidas para que la imagen completa quede casi cuadrada.
  const cols = Math.min(frames, Math.ceil(Math.sqrt(frames * ratio)));
  const rows = Math.ceil(frames / cols);
  const maxBand = Math.ceil(maxSheet / HEADER_BITS);
  let cellW = Math.min(frameW, Math.floor(maxSheet / cols), Math.floor((maxSheet - maxBand) / (rows * ratio)));
  cellW = Math.max(unit * 2, Math.floor(cellW / unit) * unit); // alto entero exacto
  const cellH = Math.round(cellW * ratio);
  const width = cols * cellW;
  const band = bandHeight(width);
  return {
    cols, rows, frames,
    reverse: !!opts.reverse,
    kind: opts.kind ?? 'object',
    aspect,
    cellW, cellH, width, band,
    height: band + rows * cellH,
  };
}

export function bandHeight(width: number): number {
  return Math.max(16, Math.round(width / HEADER_BITS));
}

/** Posición de la cuadrícula en una imagen de tamaño arbitrario (posiblemente reescalada). */
export function gridGeometry(width: number, height: number, h: SheetHeader) {
  const cellW = width / h.cols;
  const cellH = cellW * ASPECTS[h.aspect].ratio;
  const top = height - h.rows * cellH;
  return { cellW, cellH, top };
}

export function crc8(bytes: ArrayLike<number>): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}

function bytesToBits(bytes: number[]): boolean[] {
  const bits: boolean[] = [];
  for (const byte of bytes) for (let b = 7; b >= 0; b--) bits.push(((byte >> b) & 1) === 1);
  return bits;
}

function bitsToBytes(bits: boolean[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | (bits[i + b] ? 1 : 0);
    out.push(v);
  }
  return out;
}

/**
 * 6 bytes = 48 bits: [magic][versión<<4 | flags][cols-1][rows-1][frames-1][crc8].
 * flags (v2): bit 0 = invertir sentido, bit 1 = paisaje, bits 2–3 = proporción.
 * La versión 1 solo usaba el bit 0 (fotogramas cuadrados, objeto).
 */
export function encodeHeader(h: SheetHeader): boolean[] {
  if (h.cols < 1 || h.cols > 256 || h.rows < 1 || h.rows > 256 || h.frames < 1 || h.frames > 256) {
    throw new Error('Cabecera fuera de rango');
  }
  const flags = (h.reverse ? 1 : 0) | (h.kind === 'panorama' ? 2 : 0) | (ASPECTS[h.aspect].code << 2);
  const body = [MAGIC, (FORMAT_VERSION << 4) | flags, h.cols - 1, h.rows - 1, h.frames - 1];
  return bytesToBits([...body, crc8(body)]);
}

export function decodeHeader(bits: boolean[]): SheetHeader | null {
  if (bits.length !== HEADER_BITS) return null;
  const bytes = bitsToBytes(bits);
  if (bytes[0] !== MAGIC) return null;
  if (crc8(bytes.slice(0, 5)) !== bytes[5]) return null;
  const version = bytes[1] >> 4;
  const flags = bytes[1] & 0x0f;
  if (version !== 1 && version !== 2) return null;
  if (version === 1 && flags > 1) return null;
  const aspectCode = flags >> 2;
  const aspect = (Object.keys(ASPECTS) as Aspect[]).find((a) => ASPECTS[a].code === aspectCode);
  if (!aspect) return null;
  const h: SheetHeader = {
    reverse: (flags & 1) === 1,
    kind: flags & 2 ? 'panorama' : 'object',
    aspect,
    cols: bytes[2] + 1,
    rows: bytes[3] + 1,
    frames: bytes[4] + 1,
  };
  if (h.frames > h.cols * h.rows || h.frames <= (h.rows - 1) * h.cols) return null;
  return h;
}

/** Convierte luminancias medias de cada bloque en bits con umbral adaptativo. */
export function bitsFromLuma(luma: number[]): boolean[] {
  const min = Math.min(...luma);
  const max = Math.max(...luma);
  const threshold = (min + max) / 2;
  return luma.map((v) => v > threshold);
}

// ---------- Metadatos en segmento COM del JPEG ----------

export interface SheetMeta {
  app: 'spin360';
  v: number;
  name: string;
  createdAt: number;
}

/** Inserta un segmento COM (0xFFFE) con JSON tras el SOI/APP0 de un JPEG. */
export function insertJpegComment(jpeg: Uint8Array, text: string): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('No es un JPEG');
  const data = new TextEncoder().encode(text);
  if (data.length > 65533) throw new Error('Comentario demasiado largo');
  let pos = 2;
  // Mantener APP0 (JFIF) como primer segmento si existe.
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) pos = 4 + ((jpeg[4] << 8) | jpeg[5]);
  const len = data.length + 2;
  const seg = new Uint8Array(4 + data.length);
  seg.set([0xff, 0xfe, len >> 8, len & 0xff]);
  seg.set(data, 4);
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, pos));
  out.set(seg, pos);
  out.set(jpeg.subarray(pos), pos + seg.length);
  return out;
}

/** Busca un segmento COM con metadatos Spin360 antes del inicio de los datos de imagen. */
export function readJpegComment(jpeg: Uint8Array): SheetMeta | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 4 <= jpeg.length) {
    if (jpeg[pos] !== 0xff) return null;
    const marker = jpeg[pos + 1];
    if (marker === 0xda || marker === 0xd9) return null; // SOS / EOI
    const len = (jpeg[pos + 2] << 8) | jpeg[pos + 3];
    if (marker === 0xfe) {
      try {
        const text = new TextDecoder().decode(jpeg.subarray(pos + 4, pos + 2 + len));
        const meta = JSON.parse(text) as SheetMeta;
        if (meta && meta.app === 'spin360') return meta;
      } catch {
        /* comentario ajeno */
      }
    }
    pos += 2 + len;
  }
  return null;
}
