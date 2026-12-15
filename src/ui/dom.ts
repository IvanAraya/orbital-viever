type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown> & { class?: string };

/** Crea un elemento con propiedades, eventos (onClick…) e hijos. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key in el && !key.includes('-')) {
      (el as unknown as Record<string, unknown>)[key] = value;
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    parent.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

/** Ícono SVG de una sola ruta (24x24). */
export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.appendChild(path);
  return svg;
}

const ICONS = {
  back: 'M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z',
  camera: 'M9 3 7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  share: 'M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7l-6.7 3.4a3 3 0 1 0 0 3.2L15 17a3 3 0 1 0 3-1z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zm8 0h4v14h-4z',
  gyro: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 0 1 7.9 7H17a5 5 0 0 0-4-4V4zm-1 0v3a5 5 0 0 0-4 4H4.1A8 8 0 0 1 11 4zM4.1 13H7a5 5 0 0 0 4 4v3a8 8 0 0 1-6.9-7zM13 20v-3a5 5 0 0 0 4-4h2.9a8 8 0 0 1-6.9 7zm-1-5a3 3 0 1 1 0-6 3 3 0 0 1 0 6z',
  fullscreen: 'M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z',
  more: 'M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  open: 'M4 4h6l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm8 5-4 4h3v4h2v-4h3z',
  install: 'M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16 6.3 10.3l1.4-1.4 3.3 3.3zM5 18h14v2H5z',
  stop: 'M6 6h12v12H6z',
  download: 'M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16 6.3 10.3l1.4-1.4 3.3 3.3zM5 18h14v2H5z',
} as const;

let toastTimer: number | undefined;

/** Mensaje breve en la parte inferior; opcionalmente con una acción. */
export function toast(message: string, action?: { label: string; run: () => void }, ms = 3500): void {
  document.querySelector('.toast')?.remove();
  window.clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, message));
  if (action) {
    el.appendChild(
      h('button', { class: 'btn btn-text', onClick: () => { el.remove(); action.run(); } }, action.label),
    );
  }
  document.body.appendChild(el);
  if (!action) toastTimer = window.setTimeout(() => el.remove(), ms);
}

/** Diálogo modal sencillo. Resuelve con el valor del botón pulsado (o null). */
export function dialog<T extends string>(opts: {
  title: string;
  body: Node | string;
  actions: { label: string; value: T; primary?: boolean }[];
}): Promise<T | null> {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dialog' });
    const footer = h('div', { class: opts.actions.length > 2 ? 'dialog-actions vertical' : 'dialog-actions' });
    for (const a of opts.actions) {
      footer.appendChild(
        h('button', {
          class: a.primary ? 'btn btn-primary' : 'btn',
          onClick: () => { dlg.close(a.value); },
        }, a.label),
      );
    }
    const body = typeof opts.body === 'string' ? (opts.body ? h('p', {}, opts.body) : null) : opts.body;
    append(dlg, [h('h2', {}, opts.title), body, footer]);
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue as T;
      dlg.remove();
      resolve(opts.actions.some((a) => a.value === v) ? v : null);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** Tamaño legible: «850 KB», «1,8 MB». */
export function formatBytes(n: number): string {
  const fmt = (v: number, d: number) => new Intl.NumberFormat('es', { maximumFractionDigits: d }).format(v);
  if (n < 1024 * 1024) return `${fmt(Math.max(1, Math.round(n / 1024)), 0)} KB`;
  return `${fmt(n / (1024 * 1024), n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function formatDate(ts: number): string {
  return new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' }).format(ts);
}
