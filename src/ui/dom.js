// Utilidades DOM mínimas para la interfaz.

/**
 * Crea un elemento. h('div.clase.otra#id', {attrs}, ...hijos)
 * Los hijos pueden ser strings, nodos o arrays. Las props on* añaden listeners.
 */
export function h(tag, props, ...children) {
  let name = tag, id = null;
  const classes = [];
  const m = tag.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  if (m) {
    name = m[1] || 'div';
    (m[2].match(/[.#][\w-]+/g) || []).forEach((t) => { if (t[0] === '.') classes.push(t.slice(1)); else id = t.slice(1); });
  }
  const el = document.createElement(name);
  if (id) el.id = id;
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props); props = null;
  }
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  appendAll(el, children);
  return el;
}

function appendAll(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) appendAll(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Crea un nodo a partir de HTML (para SVG inline). */
export function svg(html, cls) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  const n = t.content.firstElementChild;
  if (cls) n.classList.add(...cls.split(' '));
  return n;
}

/** Escribe textContent solo si cambió. */
export function setText(el, value) {
  const s = String(value);
  if (el._t !== s) { el._t = s; el.textContent = s; }
}

/** Activa/desactiva una clase solo si cambió. */
export function toggle(el, cls, on) {
  const k = `_c_${cls}`;
  if (el[k] !== on) { el[k] = on; el.classList.toggle(cls, on); }
}

/** Muestra/oculta (clase 'hidden'). */
export function show(el, on) { toggle(el, 'is-hidden', !on); }

/** Escribe una propiedad de estilo solo si cambió. */
export function setStyle(el, prop, value) {
  const k = `_s_${prop}`;
  if (el[k] !== value) { el[k] = value; el.style[prop] = value; }
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function fireModeLabel(m) {
  if (!m) return '';
  const k = String(m).toLowerCase();
  return ({ auto: 'AUTO', automatic: 'AUTO', full: 'AUTO', semi: 'SEMI', single: 'SEMI', burst: 'RÁFAGA',
    rafaga: 'RÁFAGA', bolt: 'CERROJO', pump: 'CORREDERA', safe: 'SEGURO' })[k] || String(m).toUpperCase();
}
