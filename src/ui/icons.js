// Iconos SVG inline (originales). Usan currentColor para heredar el color del texto.

export const ICONS = {
  // Emblema del juego: escudo con chevrones y estrella de cinco puntas recortada.
  emblem: `<svg viewBox="0 0 120 132" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="fdaSteel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e9e4d4"/><stop offset=".55" stop-color="#a7a293"/><stop offset="1" stop-color="#6c685d"/>
      </linearGradient>
    </defs>
    <path d="M60 4 L112 22 V64 C112 98 88 118 60 128 C32 118 8 98 8 64 V22 Z" fill="none" stroke="url(#fdaSteel)" stroke-width="5"/>
    <path d="M60 14 L103 29 V64 C103 92 83 109 60 118 C37 109 17 92 17 64 V29 Z" fill="rgba(20,22,18,.55)" stroke="rgba(232,163,61,.55)" stroke-width="1.5"/>
    <path d="M60 30 L65.9 47.9 L84.7 47.9 L69.5 59 L75.3 76.9 L60 65.8 L44.7 76.9 L50.5 59 L35.3 47.9 L54.1 47.9 Z" fill="#e8a33d"/>
    <path d="M30 86 L60 100 L90 86" fill="none" stroke="url(#fdaSteel)" stroke-width="6" stroke-linejoin="miter"/>
    <path d="M36 98 L60 109 L84 98" fill="none" stroke="url(#fdaSteel)" stroke-width="4" stroke-linejoin="miter"/>
  </svg>`,
  health: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="currentColor"/></svg>`,
  grenade: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 2h5v2h-1v1.2a7 7 0 1 1-4 0V4h0z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15 3h3l2 2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 13h8M12 9v8" stroke="currentColor" stroke-width="1.2" opacity=".6"/></svg>`,
  bullet: `<svg viewBox="0 0 10 24" aria-hidden="true"><path d="M5 1c2 2 3 4 3 7v13H2V8c0-3 1-5 3-7z" fill="currentColor"/><rect x="2" y="21" width="6" height="2" fill="currentColor" opacity=".7"/></svg>`,
  skull: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a8 8 0 0 0-8 8c0 3 1.5 5 3 6v3h2v-2h2v2h2v-2h2v2h2v-3c1.5-1 3-3 3-6a8 8 0 0 0-8-8zm-3.5 7.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z" fill="currentColor"/></svg>`,
  headshot: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5" stroke="currentColor" stroke-width="2"/></svg>`,
  rifle: `<svg viewBox="0 0 64 18" aria-hidden="true"><path d="M2 7h30l3-3h10v3h17v3H46l-2 2h-6l-3 5h-6l2-5H20l-4 4H8l2-4H2z" fill="currentColor"/></svg>`,
  explosion: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l2 6 5-4-2 6 6 1-5 3 4 5-6-2-1 6-3-5-4 4 1-6-6 0 5-4-4-5 6 1z" fill="currentColor"/></svg>`,
  squad: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="7" r="3" fill="currentColor"/><circle cx="16" cy="7" r="3" fill="currentColor"/><path d="M2 20c0-4 2.5-7 6-7s6 3 6 7zM12.5 13.4c1-.3 2.2-.4 3.5-.4 3.5 0 6 3 6 7h-6.2c0-2.6-1.2-5-3.3-6.6z" fill="currentColor"/></svg>`,
  base: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12h-6v-6H9v6z" fill="currentColor"/></svg>`,
  flag: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2v20" stroke="currentColor" stroke-width="2"/><path d="M6 3h13l-3 4 3 4H6z" fill="currentColor"/></svg>`,
  stand: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="3.5" r="2.2" fill="currentColor"/><path d="M10 7h4l1 7h-2l-.5 8h-1L11 14H9z" fill="currentColor"/></svg>`,
  crouch: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="2.2" fill="currentColor"/><path d="M10 10h4l2 5-3 1 1 6h-2l-1.5-5L8 17l-1-3z" fill="currentColor"/></svg>`,
  prone: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="4" cy="15" r="2.2" fill="currentColor"/><path d="M7 14h12l3 2v2H7z" fill="currentColor"/></svg>`,
  close: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" stroke="currentColor" stroke-width="2"/></svg>`,
};

/** Retícula del visor de francotirador (SVG escalable en viewBox 1000×1000). */
export const SCOPE_RETICLE = `<svg viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
  <g stroke="#0a0a0a" fill="none">
    <path d="M0 500H430M570 500H1000" stroke-width="6"/>
    <path d="M500 0V430M500 570V1000" stroke-width="6"/>
    <path d="M430 500H570M500 430V570" stroke-width="1.6"/>
    ${[1, 2, 3, 4].map((i) => `<path d="M${500 + i * 28} 492V508M${500 - i * 28} 492V508M492 ${500 + i * 28}H508" stroke-width="2"/>`).join('')}
    ${[1, 2, 3, 4].map((i) => `<path d="M${500 - 4 * i} ${520 + i * 46}H${500 + 4 * i}" stroke-width="1.5"/>`).join('')}
  </g>
  <circle cx="500" cy="500" r="2.4" fill="#c21d12"/>
</svg>`;
