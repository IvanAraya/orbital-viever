import { describe, expect, it } from 'vitest';
import { circularSmooth, fits, planCrops } from '../src/stabilize/plan';
import { track, type Gray } from '../src/stabilize/track';

/** Textura suave determinista (suma de ondas). */
function texture(seed: number) {
  const waves = Array.from({ length: 6 }, (_, i) => {
    const r = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
    const f = r - Math.floor(r);
    return { fx: 0.05 + 0.25 * f, fy: 0.05 + 0.25 * ((f * 7.31) % 1), ph: f * 6.28, a: 20 + 20 * ((f * 3.7) % 1) };
  });
  return (x: number, y: number) => 128 + waves.reduce((s, w) => s + w.a * Math.sin(w.fx * x + w.fy * y + w.ph), 0) / 2;
}

const W = 180;
const H = 320;
const R = 32;

/** Escena: objeto circular con textura propia sobre un fondo que se desplaza distinto. */
function scene(cx: number, cy: number, s: number, bgShift: number): Gray {
  const obj = texture(1);
  const bg = texture(2);
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x - cx) / s;
      const v = (y - cy) / s;
      data[y * W + x] = u * u + v * v < R * R ? obj(u, v) * 1.2 : bg(x + bgShift, y) * 0.6;
    }
  }
  return { w: W, h: H, data };
}

function orbitTruth(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return { x: 90 + 14 * Math.sin(t * 2), y: 160 + 10 * Math.sin(t * 3 + 1), s: 1 + 0.08 * Math.sin(t) };
  });
}

describe('track', () => {
  it('sigue la posición y la escala del objeto en toda la vuelta', () => {
    const truth = orbitTruth(24);
    const frames = truth.map((p, i) => scene(p.x, p.y, p.s, i * 6));
    const r = track(frames, { x: truth[0].x, y: truth[0].y });
    expect(r.ok).toBe(true);
    r.poses.forEach((p, i) => {
      expect(Math.abs(p.x - truth[i].x)).toBeLessThan(2);
      expect(Math.abs(p.y - truth[i].y)).toBeLessThan(2);
      expect(Math.abs(p.s / truth[i].s - 1)).toBeLessThan(0.03);
    });
  });

  it('declara fallo si no hay un objeto que seguir', () => {
    // Fotos de ruido sin relación entre sí
    const frames = Array.from({ length: 12 }, (_, i) => {
      const data = new Float32Array(W * H);
      let s = i * 9301 + 49297;
      for (let k = 0; k < data.length; k++) {
        s = (s * 9301 + 49297) % 233280;
        data[k] = (s / 233280) * 255;
      }
      return { w: W, h: H, data };
    });
    expect(track(frames, { x: 90, y: 160 }).ok).toBe(false);
  });
});

describe('circularSmooth', () => {
  it('promedia con los vecinos, cerrando la vuelta', () => {
    expect(circularSmooth([0, 3, 0, 0, 3], 3)).toEqual([2, 1, 1, 1, 1]);
  });
});

describe('fits', () => {
  it('acepta la foto completa sin giro y la rechaza girada', () => {
    expect(fits(360, 640, 720, 1280, 0, 720, 1280)).toBe(true);
    expect(fits(360, 640, 720, 1280, 0.1, 720, 1280)).toBe(false);
    expect(fits(360, 640, 500, 889, 0.1, 720, 1280)).toBe(true);
  });
});

describe('planCrops', () => {
  const FW = 720;
  const FH = 1280;

  it('centra el objeto y mantiene su tamaño relativo', () => {
    const truth = orbitTruth(24).map((p) => ({ x: p.x * 4, y: p.y * 4, s: p.s }));
    const angles = truth.map((_, i) => 0.03 * Math.sin(i));
    const plan = planCrops(truth, angles, FW, FH, { smooth: 1 });
    expect(plan.factor).toBeGreaterThan(0.6);
    plan.crops.forEach((c, i) => {
      expect(c.cx).toBeCloseTo(truth[i].x, 5);
      expect(c.cy).toBeCloseTo(truth[i].y, 5);
      // El recorte crece con el objeto: el objeto ocupa lo mismo en todas las fotos
      expect(c.w / truth[i].s).toBeCloseTo(plan.crops[0].w / truth[0].s, 5);
      expect(fits(c.cx, c.cy, c.w, (c.w * FH) / FW, c.angle, FW, FH)).toBe(true);
    });
    expect(plan.outW).toBeLessThanOrEqual(540);
    expect(plan.outW / plan.outH).toBeCloseTo(9 / 16, 2);
  });

  it('respeta el recorte mínimo y acerca el centro cuando no cabe', () => {
    const poses = [
      { x: 30, y: 640, s: 1 },
      { x: 360, y: 640, s: 1 },
      { x: 690, y: 640, s: 1 },
    ];
    const plan = planCrops(poses, [0, 0, 0], FW, FH, { smooth: 1, minFactor: 0.6 });
    expect(plan.factor).toBeCloseTo(0.6, 5);
    plan.crops.forEach((c) => expect(fits(c.cx, c.cy, c.w, (c.w * FH) / FW, 0, FW, FH)).toBe(true));
    expect(plan.crops[0].cx).toBeCloseTo(216, 0);
    expect(plan.crops[2].cx).toBeCloseTo(504, 0);
  });
});

describe('rollFromGravity', async () => {
  const { rollFromGravity } = await import('../src/capture/orientation');
  it('es 0 con el teléfono vertical y positivo si se inclina en sentido horario', () => {
    expect(rollFromGravity(0, 9.8)).toBeCloseTo(0);
    // Inclinado 10° en sentido horario: el «arriba» real queda hacia la izquierda del teléfono (x < 0)
    const t = (10 * Math.PI) / 180;
    expect(rollFromGravity(-9.8 * Math.sin(t), 9.8 * Math.cos(t))).toBeCloseTo(t);
    expect(rollFromGravity(1, 1)).toBeNull();
  });
});
