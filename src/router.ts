export interface ViewContext {
  root: HTMLElement;
  arg?: string;
  params: URLSearchParams;
  /** Se aborta al salir de la vista: úsalo para limpiar recursos. */
  signal: AbortSignal;
}

export type View = (ctx: ViewContext) => void | Promise<void>;

let current: AbortController | null = null;
let routes: Record<string, View> = {};

function parse() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const [name = '', arg] = path.split('/');
  return { name, arg: arg ? decodeURIComponent(arg) : undefined, params: new URLSearchParams(query) };
}

function render(): void {
  current?.abort();
  current = new AbortController();
  const root = document.getElementById('app')!;
  root.replaceChildren();
  const { name, arg, params } = parse();
  const view = routes[name] ?? routes[''];
  window.scrollTo(0, 0);
  Promise.resolve(view({ root, arg, params, signal: current.signal })).catch((err) => {
    console.error(err);
    root.textContent = 'Ocurrió un error inesperado.';
  });
}

export function startRouter(r: Record<string, View>): void {
  routes = r;
  window.addEventListener('hashchange', render);
  render();
}

export function navigate(path: string, replace = false): void {
  const hash = '#/' + path;
  if (replace) {
    history.replaceState(null, '', hash);
    render();
  } else location.hash = hash;
}
