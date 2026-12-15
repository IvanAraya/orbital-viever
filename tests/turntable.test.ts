import { describe, expect, it } from 'vitest';
import { MIN_GAP_MS, formatSeconds, shotTimes, validateTurn } from '../src/capture/turntable';

describe('plataforma giratoria', () => {
  it('reparte las fotos en una vuelta', () => {
    const t = shotTimes(20000, 36);
    expect(t).toHaveLength(36);
    expect(t[0]).toBe(0);
    expect(t[35]).toBeCloseTo(20000 - 20000 / 36, 6);
    for (let k = 1; k < t.length; k++) expect(t[k] - t[k - 1]).toBeCloseTo(20000 / 36, 6);
  });

  it('valida tiempo y cantidad de fotos', () => {
    expect(validateTurn(20000, 36)).toBeNull();
    expect(validateTurn(3000, 72)).toMatch(/máximo 20/);
    expect(validateTurn(1000, 24)).toMatch(/entre 2 y 120/);
    expect(validateTurn(121000, 24)).toMatch(/entre 2 y 120/);
    expect(validateTurn(Number.NaN, 24)).not.toBeNull();
    expect(validateTurn(24 * MIN_GAP_MS, 24)).toBeNull();
  });

  it('formatea segundos con coma decimal', () => {
    expect(formatSeconds(12400)).toBe('12,4');
    expect(formatSeconds(3000)).toBe('3,0');
  });
});
