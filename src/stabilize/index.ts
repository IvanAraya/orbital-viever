/** Interfaz para estabilizar en un worker. */
import type { StabilizeMessage, StabilizeRequest } from './worker';

export type StabilizeResult = Extract<StabilizeMessage, { type: 'done' }>;

export function stabilize(
  req: StabilizeRequest,
  onProgress: (fraction: number, stage: 'prep' | 'track' | 'apply') => void,
): Promise<StabilizeResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    // Peso aproximado de cada etapa en el tiempo total
    const span = { prep: [0, 0.2], track: [0.2, 0.75], apply: [0.75, 1] } as const;
    worker.onmessage = (e: MessageEvent<StabilizeMessage>) => {
      const m = e.data;
      if (m.type === 'progress') {
        const [a, b] = span[m.stage];
        onProgress(a + ((b - a) * m.done) / m.total, m.stage);
        return;
      }
      worker.terminate();
      if (m.type === 'done') resolve(m);
      else reject(new Error(m.message));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'Error en el worker de estabilización'));
    };
    worker.postMessage(req);
  });
}
