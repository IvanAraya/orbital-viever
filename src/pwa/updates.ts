import { registerSW } from 'virtual:pwa-register';
import { toast } from '../ui/dom';

export function initUpdates(): void {
  if (!('serviceWorker' in navigator)) return;
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      toast('Hay una versión nueva de Spin360.', { label: 'Actualizar', run: () => void updateSW(true) });
    },
    onOfflineReady() {
      toast('Spin360 está lista para usarse sin conexión.');
    },
    onRegisteredSW(_url, reg) {
      // Buscar actualizaciones cada hora mientras la app está abierta.
      if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000);
    },
  });
}
