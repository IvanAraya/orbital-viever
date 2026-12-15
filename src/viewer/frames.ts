/**
 * Conversión entre la posición del visor y el índice real de cada foto.
 * Convención: una posición creciente significa girar a la derecha.
 */

/** Índice real (0…n−1) de la foto que corresponde a la posición entera k. */
export function frameAt(k: number, n: number, reverse: boolean, start: number): number {
  const p = k * (reverse ? -1 : 1) + start;
  return ((p % n) + n) % n;
}

/** Fotos vecinas y proporción de mezcla para el fundido entre la foto a y la b. */
export function blendAt(pos: number): { a: number; b: number; t: number } {
  const a = Math.floor(pos);
  return { a, b: a + 1, t: pos - a };
}
