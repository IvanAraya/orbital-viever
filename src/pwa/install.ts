import { dialog, h, toast } from '../ui/dom';

const DISMISSED_KEY = 'spin360.install.dismissed';
const NOTICE_KEY = 'spin360.install.notice';

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches;
}

export function canInstall(): boolean {
  return deferred !== null && !isStandalone();
}

export function onInstallChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const emit = () => listeners.forEach((cb) => cb());

/** Lanza el diálogo nativo de instalación (requiere un gesto del usuario). */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const ev = deferred;
  deferred = null;
  emit();
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  if (outcome === 'dismissed') localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  return outcome === 'accepted';
}

async function offerInstall(): Promise<void> {
  if (document.querySelector('dialog[open]')) return;
  const choice = await dialog({
    title: 'Instala Spin360',
    body: h(
      'div',
      {},
      h('p', {}, 'Instala la app para usarla a pantalla completa, sin conexión y para abrir las vistas 360 que te envíen por WhatsApp.'),
    ),
    actions: [
      { label: 'Ahora no', value: 'later' },
      { label: 'Instalar', value: 'install', primary: true },
    ],
  });
  if (choice === 'install') await promptInstall();
  else localStorage.setItem(DISMISSED_KEY, String(Date.now()));
}

/**
 * Ofrece instalar, salvo en la pantalla «Abrir vista 360»: ahí el aviso
 * taparía el botón para elegir la imagen. En ese caso se espera a que el
 * usuario pase a otra pantalla (normalmente, el visor).
 */
function offerWhenIdle(): void {
  const onOpenScreen = () => location.hash.startsWith('#/abrir');
  if (!onOpenScreen()) return void offerInstall();
  const onChange = () => {
    if (onOpenScreen()) return;
    window.removeEventListener('hashchange', onChange);
    setTimeout(() => { if (deferred) void offerInstall(); }, 1500);
  };
  window.addEventListener('hashchange', onChange);
}

export function initInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    emit();
    // Se ofrece al abrir la app por primera vez (y no se insiste si se rechazó).
    if (!localStorage.getItem(DISMISSED_KEY) && !isStandalone()) offerWhenIdle();
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    emit();
    toast('Spin360 se instaló correctamente.');
  });

  // Navegadores sin instalación programática: aviso único recomendando Chrome.
  if (!('onbeforeinstallprompt' in window) && !isStandalone() && !localStorage.getItem(NOTICE_KEY)) {
    localStorage.setItem(NOTICE_KEY, '1');
    setTimeout(() => toast('Para instalar Spin360 y abrir vistas compartidas, usa Google Chrome.', undefined, 6000), 1500);
  }
}
