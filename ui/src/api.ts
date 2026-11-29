declare global {
  interface Window {
    chrome?: {
      webview?: {
        postMessage(message: unknown): void;
        addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
      };
    };
  }
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

type EventHandler = (data: unknown) => void;

const pending = new Map<string, Pending>();
const listeners = new Map<string, Set<EventHandler>>();
let seq = 0;
let initialized = false;

function ensureListener() {
  if (initialized) return;
  initialized = true;
  window.chrome?.webview?.addEventListener('message', (ev) => {
    const msg = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'response' && msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.type === 'event' && msg.event) {
      const set = listeners.get(msg.event);
      if (set) set.forEach((fn) => fn(msg.data));
    }
  });
}

export function isDesktopHost(): boolean {
  return Boolean(window.chrome?.webview);
}

export function callHost<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  ensureListener();
  const webview = window.chrome?.webview;
  if (!webview) {
    return Promise.reject(new Error('FinLocal doit être lancé via l’application Windows FinLocal.exe.'));
  }
  const id = `req_${++seq}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    webview.postMessage({ id, method, params });
  });
}

export function onHostEvent(eventName: string, handler: EventHandler): () => void {
  ensureListener();
  let set = listeners.get(eventName);
  if (!set) {
    set = new Set();
    listeners.set(eventName, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}
