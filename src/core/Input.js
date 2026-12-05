// Entrada de teclado y ratón. Las teclas usan KeyboardEvent.code ('KeyW', 'ShiftLeft', 'Space', 'Digit1'...).
// Botones del ratón: 0 = izquierdo, 1 = central, 2 = derecho.
export class Input {
  constructor(element, bus) {
    this.element = element;
    this.bus = bus;
    this.keys = new Set();
    this._pressed = new Set();
    this._released = new Set();
    this.buttons = new Set();
    this._btnPressed = new Set();
    this._btnReleased = new Set();
    this._dx = 0;
    this._dy = 0;
    this._wheel = 0;
    this.pointerLocked = false;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (this.pointerLocked && ['Space', 'Tab', 'KeyF', 'ControlLeft'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code); this._pressed.add(e.code);
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this._released.add(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons.clear(); });

    window.addEventListener('mousedown', (e) => {
      if (!this.pointerLocked) return;
      this.buttons.add(e.button); this._btnPressed.add(e.button);
    });
    window.addEventListener('mouseup', (e) => {
      if (this.buttons.has(e.button)) this._btnReleased.add(e.button);
      this.buttons.delete(e.button);
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      // Ignora picos absurdos que algunos navegadores emiten al bloquear el puntero.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this._dx += e.movementX; this._dy += e.movementY;
    });
    window.addEventListener('wheel', (e) => { if (this.pointerLocked) this._wheel += Math.sign(e.deltaY); }, { passive: true });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.element;
      if (!this.pointerLocked) { this.keys.clear(); this.buttons.clear(); }
      this.bus.emit('input:pointerlock', { locked: this.pointerLocked });
    });
  }

  requestPointerLock() {
    try {
      const p = this.element.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { const q = this.element.requestPointerLock(); if (q && q.catch) q.catch(() => {}); });
    } catch { try { this.element.requestPointerLock()?.catch?.(() => {}); } catch { /* sin captura de ratón */ } }
  }

  exitPointerLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  /** ¿Está la tecla mantenida? */
  isDown(code) { return this.keys.has(code); }
  /** ¿Se pulsó la tecla en este frame? */
  pressed(code) { return this._pressed.has(code); }
  /** ¿Se soltó la tecla en este frame? */
  released(code) { return this._released.has(code); }

  mouseDown(button = 0) { return this.buttons.has(button); }
  mousePressed(button = 0) { return this._btnPressed.has(button); }
  mouseReleased(button = 0) { return this._btnReleased.has(button); }

  /** Devuelve y consume el movimiento del ratón acumulado (píxeles). SOLO lo consume PlayerSystem. */
  consumeMouseDelta() {
    const d = { dx: this._dx, dy: this._dy };
    this._dx = 0; this._dy = 0;
    return d;
  }

  /** Devuelve y consume la rueda acumulada (-1/+1 por paso). La consume WeaponSystem. */
  consumeWheel() { const w = this._wheel; this._wheel = 0; return w; }

  /** Llamado por el bucle principal al final de cada frame. */
  endFrame() {
    this._pressed.clear(); this._released.clear();
    this._btnPressed.clear(); this._btnReleased.clear();
  }
}
