// Registro de sonidos disponibles para AudioSystem.play(name, opts).
//
// Campos de cada entrada:
//   fn        receta (b, t, out, p)
//   pri       prioridad para robar voces (0..10; más alto = más importante)
//   ref       refDistance del PannerNode (m) — distancia a la que suena a volumen 1
//   rolloff   factor de atenuación (modelo inverso)
//   max       distancia máxima audible (m); más lejos no se reproduce
//   reverb    envío a reverberación exterior
//   echo      envío al eco lejano (slapback); crece con la distancia
//   occl      true → comprobar oclusión con physics.lineOfSight
//   perFrame  máximo de instancias nuevas por frame
//   vol       volumen base
import * as W from './sfxWeapons.js';
import * as S from './sfxWorld.js';
import * as F from './sfxFoley.js';
import * as U from './sfxUI.js';
import { rnd } from './SoundBuilder.js';

/** Ráfaga de disparos lejanos en una sola voz (ambiente de batalla). */
function battleBurst(b, t, out, p) {
  const n = Math.max(1, Math.min(10, p.shots || 4));
  const gap = p.gap || 0.1;
  let tt = t;
  for (let i = 0; i < n; i++) {
    W.gunshot(b, tt, out, { wclass: p.wclass || 'rifle', distance: p.distance, pitch: p.pitch });
    tt += gap * rnd(0.85, 1.2);
  }
}

export const RECIPES = {
  // Armas
  gunshot: { fn: W.gunshot, pri: 6, ref: 9, max: 1600, reverb: 0.35, echo: 0.7, occl: true, perFrame: 10, vol: 1 },
  battleBurst: { fn: battleBurst, pri: 1, ref: 9, max: 2000, reverb: 0.35, echo: 0.8, perFrame: 1, vol: 1 },
  casing: { fn: W.casing, pri: 2, ref: 1.5, max: 20, reverb: 0.05, echo: 0, perFrame: 2, vol: 0.8 },
  reload: { fn: W.reload, pri: 5, ref: 2, max: 30, reverb: 0.08, echo: 0, perFrame: 2, vol: 0.9 },
  switch: { fn: W.weaponSwitch, pri: 5, ref: 2, max: 20, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.8 },
  dryfire: { fn: W.dryfire, pri: 5, ref: 2, max: 20, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.9 },
  grenadeThrow: { fn: W.grenadeThrow, pri: 5, ref: 3, max: 50, reverb: 0.1, echo: 0, perFrame: 2, vol: 0.9 },
  grenadePin: { fn: W.grenadePin, pri: 5, ref: 2, max: 25, reverb: 0.05, echo: 0, perFrame: 2, vol: 0.9 },
  grenadeBounce: { fn: W.grenadeBounce, pri: 5, ref: 3, max: 60, reverb: 0.15, echo: 0, occl: true, perFrame: 3, vol: 1 },

  // Mundo
  explosion: { fn: S.explosion, pri: 9, ref: 16, max: 3000, reverb: 0.45, echo: 1.0, occl: true, perFrame: 4, vol: 1 },
  impact: { fn: S.impact, pri: 3, ref: 2.5, max: 130, reverb: 0.15, echo: 0.1, occl: true, perFrame: 5, vol: 0.85 },
  ricochet: { fn: S.ricochet, pri: 3, ref: 3, max: 120, reverb: 0.2, echo: 0.1, perFrame: 2, vol: 0.8 },
  flyby: { fn: S.flyby, pri: 7, ref: 3, max: 60, reverb: 0.1, echo: 0, perFrame: 2, vol: 0.9 },
  shellWhistle: { fn: S.shellWhistle, pri: 8, ref: 25, max: 900, reverb: 0.3, echo: 0.4, perFrame: 3, vol: 1 },
  siren: { fn: S.siren, pri: 4, ref: 60, max: 3000, reverb: 0.9, echo: 1.2, perFrame: 1, vol: 0.9 },
  creak: { fn: S.creak, pri: 4, ref: 1, max: 5, reverb: 0.35, echo: 0, perFrame: 1, vol: 0.9 },
  collapse: { fn: S.collapse, pri: 7, ref: 12, max: 600, reverb: 0.4, echo: 0.6, occl: true, perFrame: 2, vol: 1 },
  bird: { fn: S.bird, pri: 0, ref: 6, max: 200, reverb: 0.25, echo: 0.1, perFrame: 1, vol: 0.35 },
  insect: { fn: S.insect, pri: 0, ref: 3, max: 80, reverb: 0.1, echo: 0, perFrame: 1, vol: 0.2 },

  // Foley del jugador
  step: { fn: F.step, pri: 4, ref: 2, max: 45, reverb: 0.06, echo: 0, perFrame: 2, vol: 0.55 },
  land: { fn: F.land, pri: 5, ref: 2, max: 45, reverb: 0.08, echo: 0, perFrame: 1, vol: 0.8 },
  gear: { fn: (b, t, out, p) => F.gear(b, t, out, p.level ?? 0.6), pri: 2, ref: 2, max: 20, reverb: 0.03, echo: 0, perFrame: 1, vol: 0.6 },
  hurt: { fn: F.hurt, pri: 8, ref: 2, max: 20, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.9 },
  heartbeat: { fn: F.heartbeat, pri: 6, ref: 1, max: 5, reverb: 0, echo: 0, perFrame: 1, vol: 0.8 },

  // Interfaz / retroalimentación
  hitmarker: { fn: U.hitmarker, pri: 8, ref: 1, max: 5, reverb: 0, echo: 0, perFrame: 1, vol: 0.9 },
  kill: { fn: U.kill, pri: 8, ref: 1, max: 5, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.9 },
  flagCaptured: { fn: U.flagCaptured, pri: 8, ref: 1, max: 5, reverb: 0.25, echo: 0, perFrame: 1, vol: 0.7 },
  flagLost: { fn: U.flagLost, pri: 8, ref: 1, max: 5, reverb: 0.25, echo: 0, perFrame: 1, vol: 0.7 },
  flagNeutral: { fn: U.flagNeutral, pri: 7, ref: 1, max: 5, reverb: 0.2, echo: 0, perFrame: 1, vol: 0.6 },
  matchWin: { fn: U.matchWin, pri: 9, ref: 1, max: 5, reverb: 0.3, echo: 0, perFrame: 1, vol: 0.7 },
  matchLose: { fn: U.matchLose, pri: 9, ref: 1, max: 5, reverb: 0.3, echo: 0, perFrame: 1, vol: 0.7 },
  uiClick: { fn: U.uiClick, pri: 7, ref: 1, max: 5, reverb: 0, echo: 0, perFrame: 1, vol: 0.8 },
  uiHover: { fn: U.uiHover, pri: 3, ref: 1, max: 5, reverb: 0, echo: 0, perFrame: 1, vol: 0.7 },
  uiBack: { fn: U.uiBack, pri: 7, ref: 1, max: 5, reverb: 0, echo: 0, perFrame: 1, vol: 0.8 },
  respawn: { fn: U.respawn, pri: 6, ref: 1, max: 5, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.8 },
  radioAlert: { fn: S.radioAlert, pri: 8, ref: 1, max: 5, reverb: 0.05, echo: 0, perFrame: 1, vol: 0.8 },
  callout: { fn: U.callout, pri: 3, ref: 4, max: 70, reverb: 0.2, echo: 0.1, occl: true, perFrame: 1, vol: 0.5 },
};
