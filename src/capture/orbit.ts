/**
 * Decide cuándo tomar cada fotograma mientras el usuario rodea el objeto.
 * Se toma un fotograma cada 360/N grados en el sentido en que empezó a moverse.
 */
export type OrbitEvent =
  | { type: 'capture'; index: number; duplicate: boolean }
  | { type: 'backwards' }
  | { type: 'done' };

export class OrbitPlanner {
  readonly step: number;
  private dir = 0;
  private next = 1; // el fotograma 0 se toma al empezar
  progress = 0;

  constructor(readonly frames: number) {
    this.step = 360 / frames;
  }

  get captured(): number {
    return this.next;
  }

  get direction(): number {
    return this.dir;
  }

  get finished(): boolean {
    return this.next >= this.frames;
  }

  /** total: giro acumulado en grados desde el inicio. */
  update(total: number): OrbitEvent[] {
    if (this.finished) return [];
    if (this.dir === 0) {
      if (Math.abs(total) < this.step / 2) return [];
      this.dir = Math.sign(total);
    }
    const p = total * this.dir;
    const events: OrbitEvent[] = [];
    if (p < this.progress - this.step / 2) events.push({ type: 'backwards' });
    this.progress = Math.max(this.progress, p);
    let first = true;
    while (!this.finished && p >= this.next * this.step) {
      events.push({ type: 'capture', index: this.next, duplicate: !first });
      first = false;
      this.next++;
    }
    if (this.finished) events.push({ type: 'done' });
    return events;
  }
}
