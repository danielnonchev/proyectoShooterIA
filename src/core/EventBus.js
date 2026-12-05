// Bus de eventos global. Toda comunicación "lateral" entre sistemas pasa por aquí.
// Catálogo de eventos: ver ARCHITECTURE.md §5.
export class EventBus {
  constructor() {
    this._listeners = new Map();
    this.debug = false;
  }

  /** Suscribe un listener. Devuelve una función para desuscribirse. */
  on(event, fn) {
    let set = this._listeners.get(event);
    if (!set) { set = new Set(); this._listeners.set(event, set); }
    set.add(fn);
    return () => this.off(event, fn);
  }

  once(event, fn) {
    const off = this.on(event, (data) => { off(); fn(data); });
    return off;
  }

  off(event, fn) {
    const set = this._listeners.get(event);
    if (set) set.delete(fn);
  }

  emit(event, data) {
    if (this.debug) console.debug('[bus]', event, data);
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(data); } catch (err) { console.error(`[bus] listener de "${event}" falló:`, err); }
    }
  }
}
