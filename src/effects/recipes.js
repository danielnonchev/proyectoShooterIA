// "Recetas" de efectos: combinan partículas, decals, escombros, luces y mallas de explosión.
// Todas reciben `fx` (EffectsSystem) y NO crean objetos por llamada salvo lo inevitable en eventos raros.
import * as THREE from 'three';
import { P, resetP } from './ParticlePool.js';
import { F, D } from './textures.js';

const _v = new THREE.Vector3();
const _r = new THREE.Vector3();
const _s = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _col = new THREE.Color();
const DOWN = new THREE.Vector3(0, -1, 0);

const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));
const SMOKES = [F.SMOKE0, F.SMOKE1, F.SMOKE2, F.SMOKE3, F.SMOKE4, F.SMOKE5];
const smokeFrame = () => SMOKES[(Math.random() * 6) | 0];

/** Color de polvo/escombro por superficie (albedo lineal aproximado). */
export const SURFACE_COLORS = {
  grass: [0.34, 0.31, 0.22], dirt: [0.4, 0.33, 0.24], mud: [0.2, 0.15, 0.1], sand: [0.62, 0.54, 0.4],
  rock: [0.45, 0.43, 0.4], asphalt: [0.28, 0.28, 0.28], concrete: [0.58, 0.57, 0.54], brick: [0.55, 0.32, 0.24],
  wood: [0.48, 0.36, 0.22], metal: [0.36, 0.34, 0.32], sandbag: [0.6, 0.53, 0.4], flesh: [0.35, 0.02, 0.02],
  // materiales que EffectsSystem deduce del colisionador (no vienen de la física)
  plaster: [0.8, 0.76, 0.68], stone: [0.62, 0.6, 0.56], water: [0.82, 0.88, 0.92], foliage: [0.16, 0.26, 0.08],
};
const EARTHY = new Set(['grass', 'dirt', 'mud', 'sand']);

/** Rellena (x,y,z) de P con un punto y una pequeña dispersión. */
function at(p, j = 0) {
  P.x = p.x + (Math.random() - 0.5) * j; P.y = p.y + (Math.random() - 0.5) * j; P.z = p.z + (Math.random() - 0.5) * j;
}

/** Vector aleatorio en un cono alrededor de `dir` (normalizado) con apertura `spread` (0..1+). */
function cone(out, dir, spread) {
  out.set(dir.x + (Math.random() - 0.5) * 2 * spread, dir.y + (Math.random() - 0.5) * 2 * spread, dir.z + (Math.random() - 0.5) * 2 * spread);
  return out.normalize();
}

// ───────────────────────── Impactos de bala ─────────────────────────
// Cada material tiene su propia "firma": polvo, trozos, chispas o salpicadura distintos.
//  plaster (revoque sobre ladrillo): polvo blanco denso + cascajos claros y algún ladrillo.
//  brick / concrete / stone: polvo de su color, esquirlas angulosas; la piedra y el metal sacan chispas.
//  wood: astillas largas y serrín. metal: lluvia de chispas y fogonazo; rebote si es rasante.
//  grass / dirt / mud / sand: terrones, chorro de tierra, briznas. sandbag: chorrito de arena.
//  water: columna de gotas y bruma. foliage: hojas que caen girando.
const _rico = new THREE.Vector3();

export function impact(fx, point, normal, surface = 'dirt', direction = null, scale = 1) {
  const lod = fx.lod(point, 150);
  if (lod <= 0) return;
  const k = scale * lod;
  const n = _t1.copy(normal || DOWN).normalize();
  if (normal == null) n.set(0, 1, 0);
  // Dirección de salpicadura: normal mezclada con la reflexión de la bala
  let grazing = 0;
  if (direction) {
    _r.copy(direction).normalize();
    grazing = 1 - Math.abs(_r.dot(n));            // 0 = de frente, 1 = rasante
    _r.addScaledVector(n, -2 * _r.dot(n));
    _s.copy(n).multiplyScalar(0.65).addScaledVector(_r, 0.35).normalize();
  } else _s.copy(n);
  const ground = fx.physics.getHeightAt(point.x, point.z);
  const c = SURFACE_COLORS[surface] || SURFACE_COLORS.dirt;
  const pr = fx.priority(1);
  if (pr <= 0) return;
  const m = k * pr * fx.detail;

  if (surface === 'water') return splash(fx, point, m);
  if (surface === 'foliage') return leaves(fx, point, n, m);
  const mineral = surface === 'plaster' || surface === 'stone' || surface === 'brick' || surface === 'concrete' || surface === 'rock' || surface === 'asphalt';

  // Polvo
  const powder = surface === 'plaster';
  const puffs = Math.max(1, Math.round((EARTHY.has(surface) ? 4 : powder ? 4 : 3) * m));
  for (let i = 0; i < puffs; i++) {
    resetP();
    at(point, 0.05);
    P.x += n.x * 0.08; P.y += n.y * 0.08; P.z += n.z * 0.08;
    const sp = rnd(0.6, 2.0);
    cone(_v, _s, 0.45);
    P.vx = _v.x * sp; P.vy = _v.y * sp + 0.2; P.vz = _v.z * sp;
    P.frame = Math.random() < 0.5 ? F.DUST : smokeFrame();
    P.size0 = rnd(0.12, 0.25); P.size1 = rnd(0.7, 1.4) * (surface === 'sand' || surface === 'sandbag' ? 1.4 : powder ? 1.1 : 1);
    P.life = rnd(1.0, 2.2) * (powder ? 1.05 : 1); P.alpha = powder ? rnd(0.4, 0.55) : rnd(0.4, 0.6);
    const sh = rnd(0.85, 1.1);
    P.r0 = c[0] * sh; P.g0 = c[1] * sh; P.b0 = c[2] * sh;
    P.lit = 1; P.drag = 2.8; P.grav = 0.12; P.wind = 0.4; P.turb = 0.3;
    P.fadeIn = 0.04; P.fadeOut = 0.3; P.rot = rnd(0, 6.28); P.rotV = rnd(-0.6, 0.6); P.sizePow = 3;
    P.ground = ground;
    fx.particles.spawn(P);
  }

  // Trozos/astillas
  let chips = 0, chipFrame = F.CHUNK, chipSize = 0.04, cr = c[0] * 0.7, cg = c[1] * 0.7, cb = c[2] * 0.7, stick = -1;
  switch (surface) {
    case 'concrete': case 'brick': case 'rock': case 'asphalt': chips = 7; chipSize = 0.035; cr = c[0] * 0.9; cg = c[1] * 0.9; cb = c[2] * 0.9; stick = 0.25; break;
    case 'stone': chips = 9; chipSize = 0.03; cr = c[0] * 0.95; cg = c[1] * 0.95; cb = c[2] * 0.95; stick = 0.3; break;
    case 'plaster': chips = 8; chipSize = 0.04; cr = 0.82; cg = 0.78; cb = 0.7; stick = 0.15; break;
    case 'wood': chips = 9; chipFrame = F.SPLINTER; chipSize = 0.12; cr = 0.55; cg = 0.42; cb = 0.27; break;
    case 'grass': chips = 6; chipSize = 0.04; break;
    case 'dirt': case 'sand': chips = 6; chipSize = 0.04; break;
    case 'mud': chips = 3; chipSize = 0.05; break;
    case 'sandbag': chips = 4; chipSize = 0.03; cr = 0.62; cg = 0.55; cb = 0.4; break;
    case 'metal': chips = 0; break;
    default: chips = 4;
  }
  chips = Math.round(chips * m);
  for (let i = 0; i < chips; i++) {
    resetP();
    at(point, 0.03);
    const sp = surface === 'wood' ? rnd(2, 6.5) : rnd(2.5, 7);
    cone(_v, _s, surface === 'wood' ? 0.8 : 0.6);
    P.vx = _v.x * sp; P.vy = _v.y * sp + rnd(0.5, 2); P.vz = _v.z * sp;
    P.frame = chipFrame; P.size0 = P.size1 = chipSize * rnd(0.6, 1.4);
    P.life = rnd(0.7, 1.4); P.alpha = 1; P.r0 = cr; P.g0 = cg; P.b0 = cb; P.lit = 1;
    // astillas de madera más claras por dentro
    if (surface === 'wood' && i % 3 === 0) { P.r0 = 0.74; P.g0 = 0.6; P.b0 = 0.4; }
    // revoque: algún ladrillo asoma entre los cascajos
    if (surface === 'plaster' && i % 4 === 0) { P.r0 = 0.5; P.g0 = 0.26; P.b0 = 0.19; }
    P.grav = -9.8; P.drag = surface === 'wood' ? 0.8 : 0.4; P.rot = rnd(0, 6.28); P.rotV = rnd(-15, 15) * (surface === 'wood' ? 1.6 : 1);
    P.fadeIn = 0.001; P.fadeOut = 0.8; P.ground = ground; P.bounce = stick;
    fx.particles.spawn(P);
  }
  // Madera: serrín fino que se queda flotando
  if (surface === 'wood') {
    for (let i = 0; i < Math.max(1, Math.round(3 * m)); i++) {
      resetP(); at(point, 0.04);
      cone(_v, _s, 0.6); const sp = rnd(0.5, 1.6);
      P.vx = _v.x * sp; P.vy = _v.y * sp + 0.3; P.vz = _v.z * sp;
      P.frame = F.DUST; P.size0 = 0.08; P.size1 = rnd(0.35, 0.6); P.life = rnd(0.8, 1.5);
      P.r0 = 0.62; P.g0 = 0.47; P.b0 = 0.3; P.lit = 1; P.alpha = 0.5;
      P.drag = 2.4; P.grav = -0.2; P.wind = 0.3; P.fadeIn = 0.04; P.fadeOut = 0.5; P.rot = rnd(0, 6.28); P.ground = ground;
      fx.particles.spawn(P);
    }
  }
  // Hierba: briznas verdes
  if (surface === 'grass') {
    for (let i = 0; i < Math.round(3 * m); i++) {
      resetP(); at(point, 0.05);
      cone(_v, _s, 0.7); const sp = rnd(1.5, 4);
      P.vx = _v.x * sp; P.vy = _v.y * sp + 1; P.vz = _v.z * sp;
      P.frame = F.SPLINTER; P.size0 = P.size1 = rnd(0.05, 0.08); P.life = rnd(0.8, 1.4);
      P.r0 = 0.16; P.g0 = 0.24; P.b0 = 0.07; P.lit = 1; P.grav = -6; P.drag = 1.5; P.rotV = rnd(-12, 12);
      P.fadeIn = 0.001; P.fadeOut = 0.7; P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
  }
  // Terrones: trozos oscuros y pesados que describen un arco más alto
  if (surface === 'grass' || surface === 'dirt' || surface === 'mud') {
    for (let i = 0; i < Math.round(3 * m); i++) {
      resetP(); at(point, 0.03);
      const sp = rnd(2.2, 5);
      P.vx = _s.x * sp * 0.5 + rnd(-0.6, 0.6); P.vy = rnd(2.5, 5.5); P.vz = _s.z * sp * 0.5 + rnd(-0.6, 0.6);
      P.frame = F.CHUNK; P.size0 = P.size1 = rnd(0.045, 0.09); P.life = rnd(0.9, 1.5);
      P.r0 = c[0] * 0.5; P.g0 = c[1] * 0.5; P.b0 = c[2] * 0.5; P.lit = 1;
      P.grav = -11; P.drag = 0.15; P.rot = rnd(0, 6.28); P.rotV = rnd(-9, 9); P.fadeIn = 0.001; P.fadeOut = 0.8; P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
  }
  // Barro: salpicadura húmeda
  if (surface === 'mud') {
    for (let i = 0; i < Math.round(4 * m); i++) {
      resetP(); at(point, 0.04);
      cone(_v, _s, 0.5); const sp = rnd(2, 4.5);
      P.vx = _v.x * sp; P.vy = _v.y * sp + 1.5; P.vz = _v.z * sp;
      P.frame = F.BLOOD; P.size0 = rnd(0.08, 0.14); P.size1 = rnd(0.25, 0.4); P.life = rnd(0.45, 0.75);
      P.r0 = 0.13; P.g0 = 0.1; P.b0 = 0.07; P.lit = 0.8; P.grav = -9.8; P.drag = 1; P.rot = rnd(0, 6.28);
      P.fadeIn = 0.01; P.fadeOut = 0.5; P.alpha = 0.95; P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
  }
  // Sacos: chorrito de arena
  if (surface === 'sandbag') {
    for (let i = 0; i < Math.round(5 * m); i++) {
      resetP(); at(point, 0.02);
      P.vx = n.x * rnd(0.2, 0.6); P.vy = rnd(-0.3, 0.2); P.vz = n.z * rnd(0.2, 0.6);
      P.frame = F.DUST; P.size0 = 0.05; P.size1 = rnd(0.15, 0.3); P.life = rnd(0.8, 1.4);
      P.r0 = 0.66; P.g0 = 0.58; P.b0 = 0.43; P.lit = 1; P.grav = -3.5; P.drag = 0.6;
      P.fadeIn = 0.05; P.fadeOut = 0.5; P.alpha = 0.7; P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
  }
  // Chispas: metal (muchas), piedra (a menudo), roca/hormigón (alguna)
  let sparks = 0;
  if (surface === 'metal') sparks = rint(8, 14);
  else if (surface === 'stone') sparks = Math.random() < 0.6 ? rint(2, 5) : 0;
  else if ((surface === 'rock' || surface === 'concrete' || surface === 'asphalt') && Math.random() < 0.35) sparks = rint(1, 3);
  sparks = Math.round(sparks * m);
  // Impacto rasante en metal/piedra: las chispas salen disparadas en la dirección del rebote
  const ricochet = direction && grazing > 0.7 && (surface === 'metal' || surface === 'stone' || surface === 'rock');
  if (ricochet) { sparks += Math.round(5 * m); _rico.copy(_r); }
  for (let i = 0; i < sparks; i++) {
    resetP(); at(point, 0.01);
    if (ricochet && i < sparks - 1) {
      cone(_v, _rico, 0.18); const sp = rnd(10, 26);
      P.vx = _v.x * sp; P.vy = _v.y * sp + rnd(0, 1.5); P.vz = _v.z * sp;
    } else {
      cone(_v, _s, 0.55); const sp = rnd(4, 13);
      P.vx = _v.x * sp; P.vy = _v.y * sp + rnd(0, 2); P.vz = _v.z * sp;
    }
    P.frame = F.SPARK; P.size0 = P.size1 = rnd(0.018, 0.03); P.stretch = 0.022;
    P.life = rnd(0.2, 0.55); P.r0 = 4.5; P.g0 = 2.6; P.b0 = 1.0; P.r1 = 1.6; P.g1 = 0.35; P.b1 = 0.05;
    P.add0 = 1; P.grav = -9.8; P.drag = 0.8; P.fadeIn = 0.001; P.fadeOut = 0.6;
    P.ground = ground; P.bounce = 0.4;
    fx.particles.spawn(P);
  }
  if (surface === 'metal') {
    resetP(); at(point, 0); P.x += n.x * 0.03; P.y += n.y * 0.03; P.z += n.z * 0.03;
    P.frame = F.FLASH; P.size0 = 0.2; P.size1 = 0.32; P.life = 0.06; P.rot = rnd(0, 6.28);
    P.r0 = 5; P.g0 = 3.6; P.b0 = 2.2; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.3;
    fx.particles.spawn(P);
    // hilo de humo de pintura quemada
    resetP(); at(point, 0.02); P.x += n.x * 0.06; P.y += n.y * 0.06; P.z += n.z * 0.06;
    P.vx = n.x * 0.3; P.vy = 0.7; P.vz = n.z * 0.3;
    P.frame = smokeFrame(); P.size0 = 0.05; P.size1 = 0.32; P.life = rnd(0.7, 1.1);
    P.r0 = P.g0 = P.b0 = 0.3; P.lit = 1; P.alpha = 0.28; P.drag = 1.5; P.grav = 0.5; P.fadeIn = 0.05; P.fadeOut = 0.6; P.rot = rnd(0, 6.28); P.sizePow = 2;
    fx.particles.spawn(P);
  } else if (surface === 'stone' || ((surface === 'rock' || surface === 'concrete') && mineral && Math.random() < 0.3)) {
    // chispazo corto sobre piedra
    resetP(); at(point, 0); P.x += n.x * 0.03; P.y += n.y * 0.03; P.z += n.z * 0.03;
    P.frame = F.FLASH; P.size0 = 0.14; P.size1 = 0.22; P.life = 0.05; P.rot = rnd(0, 6.28);
    P.r0 = 3.4; P.g0 = 2.8; P.b0 = 2.1; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.3;
    fx.particles.spawn(P);
  }
  // Tierra: chorro vertical de suciedad (spurt)
  if (EARTHY.has(surface) && surface !== 'mud') {
    for (let i = 0; i < Math.round(3 * m); i++) {
      resetP(); at(point, 0.03);
      const sp = rnd(1.8, 3.5);
      P.vx = _s.x * sp * 0.6 + rnd(-0.3, 0.3); P.vy = Math.max(1.5, _s.y * sp + 1.5); P.vz = _s.z * sp * 0.6 + rnd(-0.3, 0.3);
      P.frame = smokeFrame(); P.size0 = rnd(0.08, 0.14); P.size1 = rnd(0.45, 0.7); P.life = rnd(0.7, 1.1);
      P.r0 = c[0] * 0.55; P.g0 = c[1] * 0.55; P.b0 = c[2] * 0.55; P.lit = 1; P.alpha = 0.85;
      P.grav = -5; P.drag = 2.2; P.rot = rnd(0, 6.28); P.fadeIn = 0.02; P.fadeOut = 0.4; P.ground = ground;
      fx.particles.spawn(P);
    }
  }
}

/** Salpicadura en el agua: columna de gotas, bruma y un par de chorritos laterales. */
function splash(fx, point, m) {
  const y0 = point.y;
  const drops = Math.max(3, Math.round(9 * m));
  for (let i = 0; i < drops; i++) {
    resetP(); P.x = point.x + rnd(-0.06, 0.06); P.y = y0 + 0.02; P.z = point.z + rnd(-0.06, 0.06);
    const a = rnd(0, 6.28), h = rnd(0.2, 1.1), sp = rnd(1.2, 3.8) * (0.4 + 0.6 * h);
    P.vx = Math.cos(a) * sp * 0.55; P.vy = rnd(2.6, 6.2); P.vz = Math.sin(a) * sp * 0.55;
    P.frame = F.SPARK; P.size0 = P.size1 = rnd(0.028, 0.05); P.stretch = 0.03;
    P.life = rnd(0.5, 0.9); P.r0 = 0.82; P.g0 = 0.9; P.b0 = 0.95; P.lit = 0.9; P.alpha = 0.9;
    P.grav = -9.8; P.drag = 0.3; P.fadeIn = 0.001; P.fadeOut = 0.6; P.ground = y0 - 0.02; P.bounce = -1;
    fx.particles.spawn(P);
  }
  // Bruma blanca que sube y se abre
  for (let i = 0; i < Math.max(2, Math.round(3 * m)); i++) {
    resetP(); P.x = point.x + rnd(-0.1, 0.1); P.y = y0 + 0.05; P.z = point.z + rnd(-0.1, 0.1);
    P.vx = rnd(-0.3, 0.3); P.vy = rnd(0.9, 1.8); P.vz = rnd(-0.3, 0.3);
    P.frame = Math.random() < 0.5 ? F.DUST : F.BLOOD; P.size0 = rnd(0.12, 0.2); P.size1 = rnd(0.55, 0.9); P.life = rnd(0.45, 0.8);
    P.r0 = 0.86; P.g0 = 0.92; P.b0 = 0.96; P.lit = 1; P.alpha = 0.55; P.drag = 2.2; P.grav = -1.5;
    P.fadeIn = 0.03; P.fadeOut = 0.55; P.rot = rnd(0, 6.28); P.ground = y0 - 0.02; P.sizePow = 2;
    fx.particles.spawn(P);
  }
  // Destello de la gota central
  resetP(); P.x = point.x; P.y = y0 + 0.12; P.z = point.z;
  P.vy = 3.2; P.frame = F.SPARK; P.size0 = 0.07; P.size1 = 0.05; P.stretch = 0.06; P.life = 0.3;
  P.r0 = 1.4; P.g0 = 1.5; P.b0 = 1.6; P.add0 = 0.5; P.grav = -11; P.fadeIn = 0.001; P.fadeOut = 0.7; P.ground = y0 - 0.02;
  fx.particles.spawn(P);
}

/** Impacto en follaje: hojas y briznas que caen girando y una pizca de polvo verde. */
function leaves(fx, point, n, m) {
  const ground = fx.physics.getHeightAt(point.x, point.z);
  const cnt = Math.max(3, Math.round(9 * m));
  for (let i = 0; i < cnt; i++) {
    resetP(); at(point, 0.12);
    const sp = rnd(0.8, 3.2);
    cone(_v, _s.copy(n), 0.9);
    P.vx = _v.x * sp; P.vy = _v.y * sp + rnd(0.2, 1.4); P.vz = _v.z * sp;
    P.frame = F.SPLINTER; P.size0 = P.size1 = rnd(0.07, 0.13); P.stretch = 0;
    P.life = rnd(1.2, 2.4);
    const g = rnd(0.7, 1.2), dry = Math.random() < 0.25;
    P.r0 = (dry ? 0.34 : 0.13) * g; P.g0 = (dry ? 0.28 : 0.24) * g; P.b0 = (dry ? 0.1 : 0.06) * g; P.lit = 1; P.alpha = 1;
    P.grav = -1.6; P.drag = 2.2; P.wind = 0.8; P.turb = 1.2; P.rot = rnd(0, 6.28); P.rotV = rnd(-9, 9);
    P.fadeIn = 0.001; P.fadeOut = 0.4; P.ground = ground; P.bounce = -1;
    fx.particles.spawn(P);
  }
  resetP(); at(point, 0.05);
  P.vx = n.x * 0.4; P.vy = 0.3; P.vz = n.z * 0.4;
  P.frame = F.DUST; P.size0 = 0.15; P.size1 = 0.7; P.life = 0.9; P.r0 = 0.2; P.g0 = 0.28; P.b0 = 0.1; P.lit = 1; P.alpha = 0.3;
  P.drag = 2; P.grav = -0.2; P.fadeIn = 0.04; P.fadeOut = 0.5; P.rot = rnd(0, 6.28); P.ground = ground;
  fx.particles.spawn(P);
}

// ───────────────────────── Sangre ─────────────────────────
export function blood(fx, point, direction, scale = 1, decal = true) {
  const lod = fx.lod(point, 120);
  if (lod <= 0) return;
  const pr = fx.priority(1);
  if (pr <= 0) return;
  const m = scale * lod * pr;
  const d = _t1;
  if (direction && direction.lengthSq() > 1e-6) d.copy(direction).normalize(); else d.set(0, 0.3, 0).normalize();
  const ground = fx.physics.getHeightAt(point.x, point.z);
  for (let i = 0; i < Math.max(2, Math.round(4 * m)); i++) {
    resetP(); at(point, 0.08);
    const sp = rnd(0.6, 1.8);
    cone(_v, d, 0.5);
    P.vx = _v.x * sp; P.vy = _v.y * sp + 0.2; P.vz = _v.z * sp;
    P.frame = i % 2 ? F.BLOOD : smokeFrame(); P.size0 = rnd(0.12, 0.2) * scale; P.size1 = rnd(0.5, 0.8) * scale;
    P.life = rnd(0.45, 0.9); P.alpha = rnd(0.6, 0.85); P.rot = rnd(0, 6.28); P.rotV = rnd(-1, 1);
    P.r0 = 0.32; P.g0 = 0.015; P.b0 = 0.015; P.r1 = 0.2; P.g1 = 0.01; P.b1 = 0.01; P.lit = 0.6;
    P.drag = 3; P.grav = -1.2; P.fadeIn = 0.02; P.fadeOut = 0.35; P.ground = ground; P.sizePow = 3;
    fx.particles.spawn(P);
  }
  for (let i = 0; i < Math.round(8 * m); i++) {
    resetP(); at(point, 0.05);
    const sp = rnd(1.5, 4.5);
    cone(_v, d, 0.6);
    P.vx = _v.x * sp; P.vy = _v.y * sp + rnd(0.5, 1.5); P.vz = _v.z * sp;
    P.frame = F.SPARK; P.size0 = P.size1 = rnd(0.02, 0.035); P.stretch = 0.012;
    P.life = rnd(0.5, 1.0); P.r0 = 0.25; P.g0 = 0.0; P.b0 = 0.0; P.lit = 0.4; P.alpha = 1;
    P.grav = -9.8; P.drag = 0.5; P.fadeIn = 0.001; P.fadeOut = 0.85; P.ground = ground; P.bounce = -1;
    fx.particles.spawn(P);
  }
  if (!decal || fx.lod(point, 40) <= 0) return;
  // Salpicadura en la pared detrás o en el suelo
  const hit = fx.physics.raycast(point, d, 2.2, { entities: false });
  if (hit && hit.surface !== 'flesh') {
    fx.decals.add(hit.point, hit.normal, Math.random() < 0.5 ? D.BLOOD0 : D.BLOOD1, rnd(0.35, 0.6) * scale, hit.collider ? hit.collider.id : -1, 0.9);
  } else {
    const down = fx.physics.raycast(_t2.copy(point).addScaledVector(d, 0.4), DOWN, 2.5, { entities: false });
    if (down) fx.decals.add(down.point, down.normal, Math.random() < 0.5 ? D.BLOOD0 : D.BLOOD1, rnd(0.4, 0.75) * scale, down.collider ? down.collider.id : -1, 0.85);
  }
}

// ───────────────────────── Explosión ─────────────────────────
const SIZE_K = { small: 0.6, medium: 1.0, large: 1.8 };
export function sizeFactor(size, radius) {
  if (SIZE_K[size]) return SIZE_K[size];
  if (radius) return Math.max(0.4, Math.min(2.5, radius / 7));
  return 1;
}

export function explosion(fx, position, size = 'medium', opts = {}) {
  const k = sizeFactor(size, opts.radius);
  const physics = fx.physics;
  const x = position.x, y = position.y, z = position.z;
  const terrainY = physics.getHeightAt(x, z);
  const groundY = Math.max(terrainY, physics.getGroundHeight(x, z, y + 0.4, 0.3, 0));
  const height = y - groundY;
  const onGround = height < 2.5 * k;
  const onStatic = groundY > terrainY + 0.05;
  const surface = !onGround ? null : onStatic ? 'concrete' : physics.getSurfaceAt(x, z);
  const c = SURFACE_COLORS[surface] || SURFACE_COLORS.dirt;
  const lodRaw = fx.lod(position, 600);
  const lod = Math.max(0.25, lodRaw);
  const big = lod * k;
  const cy = Math.max(y, groundY + 0.3 * k);

  // Mallas: bola de fuego + onda de choque + luz
  fx.explo.fireball(x, cy + 0.35 * k, z, 2.3 * k, 0.75 + 0.3 * k, 1);
  _col.setRGB(c[0] * 0.8, c[1] * 0.8, c[2] * 0.8);
  fx.explo.shockwave(x, cy, z, groundY, 8 * k, _col, onGround);
  fx.explo.flash(x, cy + 1.5 * k, z, 900 * k * k, 30 * k, 0.35 + 0.25 * k, 0xffa45a, 0.35);

  // Destello
  for (let i = 0; i < 2; i++) {
    resetP(); P.x = x; P.y = cy + 0.5 * k; P.z = z;
    P.frame = F.FLASH; P.size0 = 5 * k; P.size1 = 8 * k; P.life = 0.1 + i * 0.05; P.rot = rnd(0, 6.28);
    P.r0 = 8; P.g0 = 6; P.b0 = 4; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.2;
    fx.particles.spawn(P);
  }
  // Llamarada inicial
  for (let i = 0, n = Math.round(18 * big); i < n; i++) {
    resetP(); at(_t2.set(x, cy, z), 0.6 * k);
    _v.set(rnd(-1, 1), rnd(0.1, 1.2), rnd(-1, 1)).normalize();
    const sp = rnd(3, 9) * Math.sqrt(k);
    P.vx = _v.x * sp; P.vy = _v.y * sp; P.vz = _v.z * sp;
    P.frame = i % 3 === 0 ? F.FLAME0 + (i & 1) : smokeFrame();
    P.size0 = rnd(1.0, 1.6) * k; P.size1 = rnd(2.2, 3.2) * k; P.life = rnd(0.35, 0.8);
    P.r0 = 6; P.g0 = 3.2; P.b0 = 1.1; P.r1 = 0.7; P.g1 = 0.14; P.b1 = 0.03; P.add0 = 1; P.add1 = 0.55;
    P.alpha = 0.9; P.drag = 4; P.grav = 2.5; P.rot = rnd(0, 6.28); P.rotV = rnd(-1.5, 1.5);
    P.fadeIn = 0.02; P.fadeOut = 0.45; P.ground = groundY; P.sizePow = 3;
    fx.particles.spawn(P);
  }
  // Chispas / metralla incandescente
  for (let i = 0, n = Math.round(30 * big); i < n; i++) {
    resetP(); P.x = x; P.y = cy + 0.2; P.z = z;
    _v.set(rnd(-1, 1), rnd(0.05, 1.3), rnd(-1, 1)).normalize();
    const sp = rnd(10, 34) * Math.sqrt(k);
    P.vx = _v.x * sp; P.vy = _v.y * sp; P.vz = _v.z * sp;
    P.frame = F.SPARK; P.size0 = P.size1 = rnd(0.03, 0.06) * Math.sqrt(k); P.stretch = 0.025;
    P.life = rnd(0.5, 1.6); P.r0 = 5; P.g0 = 2.6; P.b0 = 0.9; P.r1 = 1.8; P.g1 = 0.35; P.b1 = 0.05;
    P.add0 = 1; P.grav = -9.8; P.drag = 0.7; P.fadeIn = 0.001; P.fadeOut = 0.7; P.ground = groundY; P.bounce = 0.35;
    fx.particles.spawn(P);
  }
  // Humo denso inicial (iluminado desde dentro por el fuego)
  for (let i = 0, n = Math.round(20 * big); i < n; i++) {
    resetP(); at(_t2.set(x, cy + 0.6 * k, z), 2.2 * k);
    _v.set(P.x - x, P.y - cy, P.z - z).normalize();
    const sp = rnd(1, 3.5) * k;
    P.vx = _v.x * sp; P.vy = Math.abs(_v.y) * sp + rnd(0.8, 2.2) * k; P.vz = _v.z * sp;
    P.frame = smokeFrame(); P.size0 = rnd(1.6, 2.4) * k; P.size1 = rnd(5.5, 8) * k; P.life = rnd(4, 8) * Math.sqrt(k);
    const g = rnd(0.07, 0.13); P.r0 = g; P.g0 = g * 0.95; P.b0 = g * 0.9;
    P.r1 = g * 1.8; P.g1 = g * 1.75; P.b1 = g * 1.7;
    P.lit = 1; P.emissive = rnd(0.8, 1.3); P.alpha = rnd(0.75, 0.92);
    P.drag = 1.3; P.grav = 0.5; P.wind = 0.25; P.turb = 0.6; P.rot = rnd(0, 6.28); P.rotV = rnd(-0.25, 0.25);
    P.fadeIn = 0.03; P.fadeOut = 0.55; P.ground = groundY; P.sizePow = 3;
    fx.particles.spawn(P);
  }

  if (onGround) {
    const earthy = EARTHY.has(surface);
    // Penacho de tierra: columnas que suben y caen
    for (let i = 0, n = Math.round((earthy ? 24 : 14) * big); i < n; i++) {
      resetP(); P.x = x + rnd(-0.6, 0.6) * k; P.y = groundY + 0.3; P.z = z + rnd(-0.6, 0.6) * k;
      cone(_v, _t2.set(0, 1, 0), 0.35);
      const sp = rnd(8, 20) * Math.sqrt(k);
      P.vx = _v.x * sp; P.vy = _v.y * sp; P.vz = _v.z * sp;
      P.frame = smokeFrame(); P.size0 = rnd(0.5, 0.9) * k; P.size1 = rnd(2.0, 3.2) * k; P.life = rnd(1.5, 2.6);
      const sh = rnd(0.45, 0.7);
      P.r0 = c[0] * sh; P.g0 = c[1] * sh; P.b0 = c[2] * sh; P.lit = 1; P.alpha = 0.92;
      P.drag = 1.1; P.grav = -8; P.rot = rnd(0, 6.28); P.rotV = rnd(-0.5, 0.5);
      P.fadeIn = 0.02; P.fadeOut = 0.5; P.ground = groundY; P.sizePow = 2;
      fx.particles.spawn(P);
    }
    // Terrones / cascotes pequeños
    for (let i = 0, n = Math.round(30 * big); i < n; i++) {
      resetP(); P.x = x; P.y = groundY + 0.3; P.z = z;
      cone(_v, _t2.set(0, 1, 0), 0.75);
      const sp = rnd(6, 20) * Math.sqrt(k);
      P.vx = _v.x * sp; P.vy = _v.y * sp; P.vz = _v.z * sp;
      P.frame = F.CHUNK; P.size0 = P.size1 = rnd(0.06, 0.18) * Math.sqrt(k); P.life = rnd(2, 3.2);
      const sh = rnd(0.35, 0.6);
      P.r0 = c[0] * sh; P.g0 = c[1] * sh; P.b0 = c[2] * sh; P.lit = 1; P.grav = -9.8; P.drag = 0.2;
      P.rot = rnd(0, 6.28); P.rotV = rnd(-10, 10); P.fadeIn = 0.001; P.fadeOut = 0.85; P.ground = groundY; P.bounce = -1;
      fx.particles.spawn(P);
    }
    // Anillo de polvo rasante
    for (let i = 0, n = Math.round(14 * big); i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.2, 0.2);
      resetP(); P.x = x + Math.cos(a) * 0.8 * k; P.y = groundY + 0.5 * k; P.z = z + Math.sin(a) * 0.8 * k;
      const sp = rnd(8, 15) * Math.sqrt(k);
      P.vx = Math.cos(a) * sp; P.vy = rnd(0.2, 1.0); P.vz = Math.sin(a) * sp;
      P.frame = Math.random() < 0.5 ? F.DUST : smokeFrame(); P.size0 = rnd(0.8, 1.3) * k; P.size1 = rnd(3, 4.5) * k;
      P.life = rnd(2, 3.8); const sh = rnd(0.8, 1.0);
      P.r0 = c[0] * sh; P.g0 = c[1] * sh; P.b0 = c[2] * sh; P.lit = 1; P.alpha = 0.6;
      P.drag = 2.6; P.grav = 0.15; P.wind = 0.4; P.rot = rnd(0, 6.28); P.rotV = rnd(-0.3, 0.3);
      P.fadeIn = 0.03; P.fadeOut = 0.45; P.ground = groundY; P.sizePow = 3;
      fx.particles.spawn(P);
    }
    // Escombros con física (efímeros)
    const nd = Math.round(5 * k * Math.min(1, lodRaw * 1.5));
    for (let i = 0; i < nd; i++) {
      cone(_v, _t2.set(0, 1, 0), 0.8);
      const sp = rnd(5, 13) * Math.sqrt(k);
      const s = rnd(0.07, 0.2) * Math.sqrt(k);
      const sh = rnd(0.4, 0.65);
      fx.debris.spawn(x + rnd(-0.4, 0.4), groundY + 0.3, z + rnd(-0.4, 0.4), _v.x * sp, _v.y * sp, _v.z * sp,
        s * rnd(0.8, 1.4), s * rnd(0.6, 1.0), s * rnd(0.8, 1.3), c[0] * sh, c[1] * sh, c[2] * sh, false, rnd(6, 12));
    }
    // Quemadura en el suelo
    fx.decals.addScorch(x, z, 2.0 * k + rnd(0, 0.6), onStatic ? groundY : null, 180);
    // Columna de humo residual
    fx.emitters.start('crater', x, groundY, z, { duration: 8 + 10 * k, scale: k });
  }
}

/** Polvo, yeso y arenilla que caen del techo alrededor de la cámara cuando tiembla el edificio. */
export function ceilingDust(fx, cam, ceilY, k) {
  if (k < 0.05) return;
  const n = Math.round(10 + 34 * k);
  for (let i = 0; i < n; i++) {
    const a = rnd(0, 6.28), r = Math.sqrt(Math.random()) * 5.5;
    resetP(); P.x = cam.x + Math.cos(a) * r; P.y = ceilY - 0.05; P.z = cam.z + Math.sin(a) * r;
    const sheet = Math.random() < 0.55;
    if (sheet) {
      // Cortina de polvo fino
      P.vx = rnd(-0.1, 0.1); P.vy = rnd(-0.8, -0.2); P.vz = rnd(-0.1, 0.1);
      P.frame = F.DUST; P.size0 = rnd(0.15, 0.35); P.size1 = rnd(0.9, 1.6); P.life = rnd(2.5, 4.5);
      const g = rnd(0.5, 0.7); P.r0 = g; P.g0 = g * 0.95; P.b0 = g * 0.88; P.lit = 1; P.alpha = rnd(0.25, 0.45);
      P.drag = 1.5; P.grav = -0.6; P.wind = 0; P.turb = 0.25; P.rot = rnd(0, 6.28); P.rotV = rnd(-0.3, 0.3);
      P.fadeIn = 0.15; P.fadeOut = 0.5; P.sizePow = 1.5; P.ground = cam.y - 2.2;
    } else {
      // Arenilla y trocitos de yeso
      P.vx = rnd(-0.2, 0.2); P.vy = rnd(-1, 0); P.vz = rnd(-0.2, 0.2);
      P.frame = F.CHUNK; P.size0 = P.size1 = rnd(0.01, 0.035); P.life = rnd(1.2, 2.2);
      const g = rnd(0.45, 0.7); P.r0 = g; P.g0 = g * 0.93; P.b0 = g * 0.85; P.lit = 1;
      P.grav = -9.8; P.drag = 0.3; P.rot = rnd(0, 6.28); P.rotV = rnd(-8, 8); P.fadeIn = 0.001; P.fadeOut = 0.6;
      P.ground = cam.y - 1.7; P.bounce = 0.2;
    }
    fx.particles.spawn(P);
  }
}

// ───────────────────────── Fuego ─────────────────────────
/** Una llama (aditiva) + ocasionalmente ascuas. Usado por los emisores de fuego. */
export function flame(fx, x, y, z, scale, ground) {
  resetP();
  P.x = x + rnd(-0.45, 0.45) * scale; P.y = y + rnd(0, 0.2) * scale; P.z = z + rnd(-0.45, 0.45) * scale;
  P.vx = rnd(-0.2, 0.2); P.vy = rnd(1.2, 2.6) * Math.sqrt(scale); P.vz = rnd(-0.2, 0.2);
  P.frame = Math.random() < 0.5 ? F.FLAME0 : F.FLAME1;
  P.size0 = rnd(0.9, 1.3) * scale; P.size1 = rnd(0.25, 0.45) * scale; P.life = rnd(0.55, 1.0);
  P.r0 = 4.2; P.g0 = 2.0; P.b0 = 0.6; P.r1 = 1.3; P.g1 = 0.22; P.b1 = 0.04; P.add0 = 1; P.alpha = 0.85;
  P.grav = 1.8; P.drag = 0.6; P.turb = 1.2; P.wind = 0.25; P.rot = rnd(-0.25, 0.25); P.rotV = rnd(-0.4, 0.4);
  P.fadeIn = 0.12; P.fadeOut = 0.55; P.ground = ground - 1; P.sizePow = 1;
  fx.particles.spawn(P);
}

export function ember(fx, x, y, z, scale, ground) {
  resetP();
  P.x = x + rnd(-0.5, 0.5) * scale; P.y = y + rnd(0.2, 0.8) * scale; P.z = z + rnd(-0.5, 0.5) * scale;
  P.vx = rnd(-0.5, 0.5); P.vy = rnd(1.5, 4) * Math.sqrt(scale); P.vz = rnd(-0.5, 0.5);
  P.frame = F.EMBER; P.size0 = P.size1 = rnd(0.03, 0.06); P.life = rnd(1.5, 3.5);
  P.r0 = 5; P.g0 = 2.2; P.b0 = 0.6; P.r1 = 1.5; P.g1 = 0.2; P.b1 = 0.02; P.add0 = 1;
  P.grav = 0.3; P.drag = 0.8; P.turb = 3; P.wind = 0.6; P.fadeIn = 0.05; P.fadeOut = 0.6; P.ground = ground;
  fx.particles.spawn(P);
}

/** Bocanada de humo (iluminada). tone: gris del albedo (0.05 negro .. 0.6 claro). */
export function smokePuff(fx, x, y, z, scale, tone, opts) {
  resetP();
  P.x = x + rnd(-0.4, 0.4) * scale; P.y = y; P.z = z + rnd(-0.4, 0.4) * scale;
  const rise = opts?.rise ?? 1.5;
  P.vx = rnd(-0.3, 0.3); P.vy = rise * rnd(0.7, 1.3) * Math.sqrt(scale); P.vz = rnd(-0.3, 0.3);
  P.frame = smokeFrame();
  P.size0 = rnd(0.8, 1.3) * scale * (opts?.size0 ?? 1); P.size1 = rnd(3.5, 5.5) * scale * (opts?.grow ?? 1);
  P.life = rnd(0.75, 1.25) * (opts?.life ?? 7);
  const t = tone * rnd(0.85, 1.15);
  const cr = opts?.color;
  P.r0 = cr ? cr[0] * t : t; P.g0 = cr ? cr[1] * t : t * 0.97; P.b0 = cr ? cr[2] * t : t * 0.94;
  P.lit = 1; P.emissive = opts?.emissive ?? 0; P.alpha = (opts?.alpha ?? 0.8) * rnd(0.8, 1.05);
  P.drag = 0.5; P.grav = opts?.buoy ?? 0.6; P.wind = opts?.wind ?? 0.8; P.turb = 0.5;
  P.rot = rnd(0, 6.28); P.rotV = rnd(-0.2, 0.2); P.fadeIn = 0.08; P.fadeOut = 0.55; P.sizePow = 2;
  P.ground = opts?.ground ?? -1e5;
  fx.particles.spawn(P);
}

// ───────────────────────── Fogonazo / trazadora genéricos ─────────────────────────
export function muzzleFlash(fx, position, direction, scale = 1) {
  const d = _t1.copy(direction || DOWN).normalize();
  resetP(); P.x = position.x; P.y = position.y; P.z = position.z;
  P.frame = F.FLASH; P.size0 = 0.32 * scale; P.size1 = 0.42 * scale; P.life = 0.05; P.rot = rnd(0, 6.28);
  P.r0 = 6; P.g0 = 4; P.b0 = 2.2; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.3;
  fx.particles.spawn(P);
  for (let i = 0; i < 3; i++) {
    resetP();
    const o = rnd(0.03, 0.2) * scale;
    P.x = position.x + d.x * o; P.y = position.y + d.y * o; P.z = position.z + d.z * o;
    P.vx = d.x * 3; P.vy = d.y * 3; P.vz = d.z * 3; P.stretch = 0.05 * scale;
    P.frame = F.FLAME0 + (i & 1); P.size0 = P.size1 = rnd(0.08, 0.14) * scale; P.life = 0.045;
    P.r0 = 5; P.g0 = 2.6; P.b0 = 0.9; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.3;
    fx.particles.spawn(P);
  }
  if (fx.priority(0) > 0) {
    for (let i = 0; i < 2; i++) {
      resetP();
      P.x = position.x + d.x * 0.1; P.y = position.y + d.y * 0.1; P.z = position.z + d.z * 0.1;
      P.vx = d.x * rnd(0.6, 1.5); P.vy = d.y * rnd(0.6, 1.5) + 0.25; P.vz = d.z * rnd(0.6, 1.5);
      P.frame = smokeFrame(); P.size0 = 0.08 * scale; P.size1 = rnd(0.4, 0.7) * scale; P.life = rnd(0.7, 1.3);
      P.r0 = P.g0 = P.b0 = 0.55; P.lit = 1; P.alpha = 0.22; P.drag = 2.5; P.grav = 0.25; P.wind = 0.5;
      P.rot = rnd(0, 6.28); P.fadeIn = 0.05; P.fadeOut = 0.4; P.sizePow = 3;
      fx.particles.spawn(P);
    }
  }
  if (fx.lod(position, 60) > 0) fx.explo.flash(position.x, position.y, position.z, 25 * scale, 9, 0.06, 0xffb868, 0.2, true);
}

export function tracer(fx, from, to, opts = {}) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.5) return;
  const speed = opts.speed || 650;
  resetP();
  P.x = from.x; P.y = from.y; P.z = from.z;
  P.vx = dx / dist * speed; P.vy = dy / dist * speed; P.vz = dz / dist * speed;
  P.life = dist / speed; P.frame = F.SPARK; P.size0 = P.size1 = opts.size || 0.06; P.stretch = 0.011;
  const c = opts.color || [4.5, 2.2, 0.8];
  P.r0 = c[0]; P.g0 = c[1]; P.b0 = c[2]; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.95;
  fx.particles.spawn(P);
}
