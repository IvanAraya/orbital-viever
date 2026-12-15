/**
 * Rumbo (0–360°) hacia donde apunta la cámara trasera, a partir de
 * alpha/beta/gamma de DeviceOrientationEvent (fórmula de la especificación W3C).
 * Funciona con el teléfono en vertical, que es como se sostiene al capturar.
 */
export function cameraHeading(alpha: number, beta: number, gamma: number): number | null {
  const d = Math.PI / 180;
  const x = beta * d;
  const y = gamma * d;
  const z = alpha * d;
  const cY = Math.cos(y);
  const cZ = Math.cos(z);
  const sX = Math.sin(x);
  const sY = Math.sin(y);
  const sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  // Cámara apuntando casi vertical: el rumbo no está definido.
  if (Math.hypot(vx, vy) < 0.25) return null;
  let heading = Math.atan(vx / vy);
  if (vy < 0) heading += Math.PI;
  else if (vx < 0) heading += 2 * Math.PI;
  return heading / d;
}

/** Diferencia angular más corta b − a en (−180, 180]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** Acumula el giro total (sin saltar de 359° a 0°) con un suavizado ligero. */
export class RotationTracker {
  private last: number | null = null;
  total = 0;

  constructor(private readonly smoothing = 0.35) {}

  update(heading: number): number {
    if (this.last === null) {
      this.last = heading;
      return this.total;
    }
    const d = angleDelta(this.last, heading);
    const step = d * this.smoothing;
    this.total += step;
    this.last = (this.last + step + 360) % 360;
    return this.total;
  }

  reset(): void {
    this.last = null;
    this.total = 0;
  }
}

export interface OrientationSample {
  heading: number | null;
  beta: number;
  gamma: number;
}

/**
 * Pide permiso para los sensores de movimiento cuando el navegador lo admite.
 * Solo una denegación explícita cuenta como fallo; si el sensor no existe,
 * quien llama lo detecta porque no llegan eventos.
 */
export async function requestOrientationPermission(): Promise<boolean> {
  if (!('DeviceOrientationEvent' in window)) return false;
  const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventStatic;
  if (typeof ctor.requestPermission === 'function') {
    try {
      return (await ctor.requestPermission()) !== 'denied';
    } catch {
      return true;
    }
  }
  return true;
}

/** Escucha la orientación. Devuelve la función para dejar de escuchar. */
export function watchOrientation(cb: (s: OrientationSample) => void): () => void {
  const handler = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    cb({ heading: cameraHeading(e.alpha, e.beta, e.gamma), beta: e.beta, gamma: e.gamma });
  };
  window.addEventListener('deviceorientation', handler);
  return () => window.removeEventListener('deviceorientation', handler);
}

/**
 * Inclinación del teléfono alrededor del eje de la cámara (radianes), a partir
 * de la gravedad (convención de Android: con el teléfono vertical, y ≈ +9,8).
 *
 * Es el ángulo con que hay que girar la foto (en el sentido del canvas,
 * positivo = horario) para enderezarla: si el teléfono se inclina en sentido
 * horario, la escena aparece girada en sentido antihorario y se corrige
 * girándola en sentido horario. Devuelve null si el teléfono está casi
 * horizontal, porque entonces la gravedad no indica la inclinación.
 */
export function rollFromGravity(gx: number, gy: number): number | null {
  if (Math.hypot(gx, gy) < 4) return null;
  return Math.atan2(-gx, gy);
}

/** Escucha la gravedad y entrega la inclinación suavizada. Devuelve la función para dejar de escuchar. */
export function watchRoll(cb: (roll: number) => void, smoothing = 0.3): () => void {
  let value: number | null = null;
  const handler = (e: DeviceMotionEvent) => {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null || g.y === null) return;
    const r = rollFromGravity(g.x, g.y);
    if (r === null) return;
    value = value === null ? r : value + smoothing * (r - value);
    cb(value);
  };
  window.addEventListener('devicemotion', handler);
  return () => window.removeEventListener('devicemotion', handler);
}
