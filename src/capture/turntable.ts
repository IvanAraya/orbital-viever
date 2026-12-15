/**
 * Plataforma giratoria: las N fotos se reparten de forma pareja en el tiempo
 * que tarda la plataforma en dar una vuelta, así que al terminar se completa
 * exactamente una vuelta.
 */

/** Tiempo mínimo entre fotos: por debajo, la cámara y la codificación JPEG no alcanzan. */
export const MIN_GAP_MS = 150;
export const MIN_TURN_S = 2;
export const MAX_TURN_S = 120;

/** Momento (ms desde el inicio) de cada foto: k · vuelta / n. */
export function shotTimes(turnMs: number, n: number): number[] {
  return Array.from({ length: n }, (_, k) => (k * turnMs) / n);
}

/** null si los valores sirven; si no, el mensaje para el usuario. */
export function validateTurn(turnMs: number, n: number): string | null {
  if (!Number.isFinite(turnMs) || turnMs < MIN_TURN_S * 1000 || turnMs > MAX_TURN_S * 1000) {
    return `El tiempo por vuelta debe estar entre ${MIN_TURN_S} y ${MAX_TURN_S} segundos.`;
  }
  if (turnMs / n < MIN_GAP_MS) {
    const max = Math.floor(turnMs / MIN_GAP_MS);
    return `Demasiadas fotos para esa velocidad: elige menos fotos (máximo ${max}) o una vuelta más lenta.`;
  }
  return null;
}

/** Segundos con un decimal y coma decimal, por ejemplo «12,4». */
export function formatSeconds(ms: number): string {
  return (ms / 1000).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
