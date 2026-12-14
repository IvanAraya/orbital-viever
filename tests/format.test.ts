import { describe, expect, it } from 'vitest';
import {
  HEADER_BITS,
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
  it('codifica y decodifica', () => {
    for (const frames of [8, 24, 36, 48, 72, 256]) {
      const L = computeLayout(frames, 1080, frames % 2 === 0);
      const bits = encodeHeader(L);
      expect(bits).toHaveLength(HEADER_BITS);
      expect(decodeHeader(bits)).toEqual({ cols: L.cols, rows: L.rows, frames, reverse: L.reverse });
    }
  });

  it('rechaza bits alterados', () => {
    const bits = encodeHeader(computeLayout(36, 1080));
    for (let i = 0; i < HEADER_BITS; i++) {
      const bad = [...bits];
      bad[i] = !bad[i];
      expect(decodeHeader(bad)).toBeNull();
    }
  });

  it('umbral adaptativo con ruido y bajo contraste', () => {
    const bits = encodeHeader(computeLayout(36, 1080));
    const luma = bits.map((b, i) => (b ? 170 : 60) + ((i * 37) % 21) - 10);
    expect(decodeHeader(bitsFromLuma(luma))).not.toBeNull();
  });

  it('crc8 conocido', () => {
    expect(crc8([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39])).toBe(0xf4);
  });
});

describe('disposición', () => {
  it('36 fotogramas en 6x6 dentro de 4096 px', () => {
    const L = computeLayout(36, 1080);
    expect([L.cols, L.rows, L.cell, L.width]).toEqual([6, 6, 682, 4092]);
    expect(L.height).toBe(L.band + 6 * 682);
  });

  it('la cuadrícula se recupera tras reescalar', () => {
    const L = computeLayout(36, 1080);
    const s = 1600 / L.height;
    const g = gridGeometry(L.width * s, L.height * s, L);
    expect(g.cell).toBeCloseTo(L.cell * s, 5);
    expect(g.top).toBeCloseTo(L.band * s, 5);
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
