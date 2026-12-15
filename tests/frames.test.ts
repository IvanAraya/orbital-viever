import { describe, expect, it } from 'vitest';
import { frameAt } from '../src/viewer/frames';

describe('frameAt', () => {
  it('avanza en orden sin invertir', () => {
    expect([0, 1, 2, 35, 36, 37].map((k) => frameAt(k, 36, false, 0))).toEqual([0, 1, 2, 35, 0, 1]);
  });
  it('retrocede al invertir', () => {
    expect([0, 1, 2].map((k) => frameAt(k, 36, true, 0))).toEqual([0, 35, 34]);
  });
  it('respeta el inicio y las posiciones negativas', () => {
    expect(frameAt(0, 36, false, 10)).toBe(10);
    expect(frameAt(-1, 36, false, 0)).toBe(35);
    expect(frameAt(-37, 36, false, 0)).toBe(35);
    expect(frameAt(-1, 36, true, 5)).toBe(6);
  });
});
