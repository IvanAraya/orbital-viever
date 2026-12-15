import { describe, expect, it } from 'vitest';
import {
  HEADER_BITS,
  MAGIC,
  bitsFromLuma,
  computeLayout,
  crc8,
  decodeHeader,
  encodeHeader,
  gridGeometry,
  insertJpegComment,
  readJpegComment,
} from '../src/share/format';

describe('cabecera', () => {
  it('codifica y decodifica todas las combinaciones', () => {
    for (const frames of [8, 24, 36, 48, 72, 256]) {
      for (const [w, h] of [[540, 960], [1080, 1080]]) {
        for (const kind of ['object', 'panorama'] as const) {
          for (const reverse of [false, true]) {
            const L = computeLayout(frames, w, h, { reverse, kind });
            const bits = encodeHeader(L);
            expect(bits).toHaveLength(HEADER_BITS);
            expect(decodeHeader(bits)).toEqual({
              cols: L.cols, rows: L.rows, frames, reverse, kind, aspect: w === h ? 'square' : 'portrait',
            });
          }
        }
      }
    }
  });

  it('lee la cabecera de la versión 1 (cuadrada, objeto)', () => {
    // [magic][v1 | reverse][cols-1][rows-1][frames-1][crc]
    const body = [MAGIC, (1 << 4) | 1, 5, 5, 35];
    const bytes = [...body, crc8(body)];
    const bits = bytes.flatMap((b) => Array.from({ length: 8 }, (_, i) => ((b >> (7 - i)) & 1) === 1));
    expect(decodeHeader(bits)).toEqual({ cols: 6, rows: 6, frames: 36, reverse: true, kind: 'object', aspect: 'square' });
  });

  it('rechaza bits alterados', () => {
    const bits = encodeHeader(computeLayout(36, 540, 960));
    for (let i = 0; i < HEADER_BITS; i++) {
      const bad = [...bits];
      bad[i] = !bad[i];
      expect(decodeHeader(bad)).toBeNull();
    }
  });

  it('umbral adaptativo con ruido y bajo contraste', () => {
    const bits = encodeHeader(computeLayout(36, 540, 960));
    const luma = bits.map((b, i) => (b ? 170 : 60) + ((i * 37) % 21) - 10);
    expect(decodeHeader(bitsFromLuma(luma))).not.toBeNull();
  });

  it('crc8 conocido', () => {
    expect(crc8([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39])).toBe(0xf4);
  });
});

describe('disposición', () => {
  it('36 fotos 9:16 en 8×5, dentro de 4096 px', () => {
    const L = computeLayout(36, 540, 960);
    expect([L.cols, L.rows]).toEqual([8, 5]);
    expect(L.cellH * 9).toBe(L.cellW * 16);
    expect(L.width).toBeLessThanOrEqual(4096);
    expect(L.height).toBeLessThanOrEqual(4096);
    expect(L.height).toBe(L.band + 5 * L.cellH);
  });

  it('pocas fotos conservan el tamaño original', () => {
    const L = computeLayout(12, 540, 960);
    expect([L.cellW, L.cellH]).toEqual([540, 960]);
  });

  it('cuadradas (vistas antiguas) en 6×6, dentro de 4096 px de ancho y alto', () => {
    const L = computeLayout(36, 1080, 1080);
    expect([L.cols, L.rows, L.cellW, L.cellH]).toEqual([6, 6, 668, 668]);
    expect(L.height).toBeLessThanOrEqual(4096);
  });

  it('rechaza proporciones no admitidas', () => {
    expect(() => computeLayout(36, 800, 600)).toThrow();
  });

  it('la cuadrícula se recupera tras reescalar', () => {
    for (const [w, h] of [[540, 960], [1080, 1080]]) {
      const L = computeLayout(36, w, h);
      const s = 1600 / Math.max(L.width, L.height);
      const g = gridGeometry(L.width * s, L.height * s, L);
      expect(g.cellW).toBeCloseTo(L.cellW * s, 5);
      expect(g.cellH).toBeCloseTo(L.cellH * s, 5);
      expect(g.top).toBeCloseTo(L.band * s, 5);
    }
  });
});

describe('comentario JPEG', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);

  it('inserta y lee metadatos tras APP0', () => {
    const meta = { app: 'spin360' as const, v: 1, name: 'Zapatilla ñandú', createdAt: 123 };
    const out = insertJpegComment(fakeJpeg, JSON.stringify(meta));
    expect([...out.subarray(0, 6)]).toEqual([...fakeJpeg.subarray(0, 6)]);
    expect(out[8]).toBe(0xff);
    expect(out[9]).toBe(0xfe);
    expect(readJpegComment(out)).toEqual(meta);
  });

  it('devuelve null sin metadatos', () => {
    expect(readJpegComment(fakeJpeg)).toBeNull();
  });
});
