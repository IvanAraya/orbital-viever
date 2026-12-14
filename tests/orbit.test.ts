import { describe, expect, it } from 'vitest';
import { OrbitPlanner } from '../src/capture/orbit';
import { RotationTracker, angleDelta, cameraHeading } from '../src/capture/orientation';

describe('OrbitPlanner', () => {
  it('captura N fotogramas en una vuelta completa (sentido negativo)', () => {
    const p = new OrbitPlanner(36);
    const caps: number[] = [];
    for (let a = 0; a >= -361; a -= 1) {
      for (const e of p.update(a)) if (e.type === 'capture') caps.push(e.index);
    }
    expect(caps).toEqual(Array.from({ length: 35 }, (_, i) => i + 1));
    expect(p.finished).toBe(true);
    expect(p.direction).toBe(-1);
  });

  it('marca duplicados si el giro es demasiado rápido', () => {
    const p = new OrbitPlanner(36);
    p.update(6);
    const ev = p.update(31);
    expect(ev.filter((e) => e.type === 'capture').map((e) => (e as { duplicate: boolean }).duplicate))
      .toEqual([false, true, true]);
  });

  it('avisa si se retrocede', () => {
    const p = new OrbitPlanner(36);
    p.update(30);
    expect(p.update(15).some((e) => e.type === 'backwards')).toBe(true);
  });
});

describe('orientación', () => {
  it('angleDelta cruza 0/360', () => {
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
  });

  it('rastreador acumula más de 360°', () => {
    const t = new RotationTracker(1);
    for (let h = 0; h <= 720; h += 5) t.update(h % 360);
    expect(t.total).toBeCloseTo(720, 5);
  });

  it('rumbo de cámara con teléfono vertical sigue a alpha', () => {
    const h1 = cameraHeading(0, 90, 0)!;
    const h2 = cameraHeading(90, 90, 0)!;
    expect(Math.abs(angleDelta(h1, h2))).toBeCloseTo(90, 5);
    expect(cameraHeading(0, 0, 0)).toBeNull();
  });
});
