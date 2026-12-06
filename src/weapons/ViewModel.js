// Arma en primera persona: modelos, pose (cadera/ADS/sprint/cambio), balanceo, inercia al girar,
// retroceso visual, animaciones de recarga y de lanzamiento de granada, fogonazo (sin luz propia: comparte la reserva
// de ExplosionFX), útiles de apoyo (botiquín, munición, mina, humo), aterrizaje, inspección (tecla I) y la mano del
// cerrojo del Halcón. Sin asignaciones por frame: todo usa vectores temporales y muelles preasignados.
import * as THREE from 'three';
import { buildAR7, buildP9, buildHalcon, buildGrenadeVM, buildLC90, buildTorch } from './models.js';
import { SpringV3, Spring1, PartBuilder, clamp, lerp, smooth, seg } from './util.js';
import { getMaterials } from './materials.js';
import * as T from './textures.js';
import { VM_FOV } from './catalog.js';

const BUILDERS = { ar7: buildAR7, halcon: buildHalcon, p9: buildP9, grenade: buildGrenadeVM, lc90: buildLC90, torch: buildTorch };

const _v = new THREE.Vector3();
const _hp = new THREE.Vector3();
const _hip = new THREE.Vector3();
const _ads = new THREE.Vector3();
const _mzp = new THREE.Vector3();
const PI = Math.PI;

/** Útiles de apoyo que se sacan de la bolsa y se dejan en el suelo (una malla por material, solo visibles al usarlos). */
function buildGadgetProps() {
  const M = getMaterials();
  const make = (fn) => { const g = new THREE.Group(); const b = new PartBuilder(); fn(b); b.build(g); g.visible = false; return g; };
  return {
    medkit: make((b) => {
      b.rbox(M.canvasOD, 0.17, 0.085, 0.07, 0.012, 0, 0, 0);
      b.box(M.cloth, 0.05, 0.05, 0.002, 0, 0.0, 0.036);
      b.box(M.cross, 0.036, 0.011, 0.0025, 0, 0.0, 0.0375);
      b.box(M.cross, 0.011, 0.036, 0.0025, 0, 0.0, 0.0375);
      b.box(M.leather, 0.176, 0.012, 0.074, 0, 0.012, 0);
      b.box(M.steel, 0.012, 0.016, 0.004, 0, 0.012, 0.039);
    }),
    ammo: make((b) => {
      b.rbox(M.crate, 0.21, 0.11, 0.1, 0.006, 0, 0, 0);
      b.box(M.yellow, 0.09, 0.012, 0.002, 0, 0.012, 0.051);
      b.box(M.steel, 0.02, 0.02, 0.004, 0, 0.04, 0.052);
      for (const sx of [-1, 1]) b.box(M.steel, 0.012, 0.114, 0.104, sx * 0.07, 0, 0);
      b.cylX(M.steel, 0.004, 0.06, 0, 0.058, 0, 8);
    }),
    atmine: make((b) => {
      b.cylY(M.crate, 0.095, 0.1, 0.05, 0, 0, 0, 20);
      b.cylY(M.yellow, 0.1005, 0.1005, 0.008, 0, -0.012, 0, 20);
      b.cylY(M.steel, 0.026, 0.026, 0.01, 0, 0.028, 0, 12);
      b.add(new THREE.TorusGeometry(0.03, 0.004, 6, 14), M.steel, [0, 0.036, 0], [PI / 2, 0, 0]);
      b.add(new THREE.TorusGeometry(0.02, 0.004, 6, 12), M.leather, [0.1, 0.0, 0], [0, 0, 0]);
    }),
    smoke: make((b) => {
      b.cylY(M.grenade, 0.028, 0.028, 0.11, 0, 0, 0, 14);
      b.cylY(M.cloth, 0.0285, 0.0285, 0.018, 0, 0.02, 0, 14);
      b.cylY(M.steel, 0.012, 0.016, 0.014, 0, 0.062, 0, 10);
    }),
  };
}

function wrapPi(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

/** Interpolación por tramos: times[], values[] (Vector3) → out. Suavizada por tramo. */
function keyLerp(out, t, times, vals) {
  if (t <= times[0]) return out.copy(vals[0]);
  for (let i = 1; i < times.length; i++) {
    if (t <= times[i]) {
      const k = smooth((t - times[i - 1]) / (times[i] - times[i - 1]));
      return out.lerpVectors(vals[i - 1], vals[i], k);
    }
  }
  return out.copy(vals[vals.length - 1]);
}

export class ViewModel {
  // Al desactivarlo se oculta en el acto: update() solo corre en 'playing', así que en el menú el arma se quedaba dibujada.
  get enabled() { return this._enabled; }
  set enabled(v) { this._enabled = v; if (!v && this.rig) this.rig.visible = false; }

  constructor(ctx, defs) {
    this.ctx = ctx;
    this.rig = new THREE.Group();
    this.rig.name = 'WeaponRig';
    ctx.systems.render.viewModelRoot.add(this.rig);
    this.entries = [];
    this.cur = null;
    this._enabled = true;

    for (const cfg of defs) {
      const model = BUILDERS[cfg.build]();
      model.group.visible = false;
      if (cfg.scale !== 1) model.group.scale.setScalar(cfg.scale);
      this.rig.add(model.group);
      const e = { cfg, model, hip: new THREE.Vector3(...cfg.hip), ads: new THREE.Vector3(), magRest: null, handRest: null };
      if (model.points && model.points.ads) {
        _v.copy(model.points.ads).multiplyScalar(cfg.scale);
        e.ads.set(-_v.x, -_v.y, -cfg.adsDepth - _v.z);
      } else e.ads.copy(e.hip);
      if (model.rest && model.rest.mag) {
        e.magRest = model.rest.mag.pos.clone();
        e.handRest = model.arms ? model.arms.left.restPos.clone() : null;
        // Posiciones clave de la mano izquierda (espacio del grupo del arma)
        e.handMag = e.magRest.clone().add(new THREE.Vector3(0, cfg.kind === 'pistol' ? -0.05 : -0.045, 0));
        e.handOut = e.handMag.clone().add(new THREE.Vector3(0, -0.12, 0.0));
        e.handPouch = e.handMag.clone().add(new THREE.Vector3(-0.1, -0.24, 0.07));
        e.handPlace = e.handRest.clone().add(new THREE.Vector3(0.04, -0.2, -0.1));
      }
      this.entries.push(e);
    }

    // Muelles
    this.kickPos = new SpringV3(260, 22);
    this.kickRot = new SpringV3(200, 18);
    this.swayPos = new SpringV3(70, 9);
    this.swayRot = new SpringV3(60, 8);
    this.bb = new Spring1(700, 36);       // retroceso del cerrojo / corredera
    this.trig = new Spring1(500, 40);
    this.bobAmp = 0; this.bobPhase = 0; this.t = 0;
    this.pYaw = 0; this.pPitch = 0; this.first = true;
    this.cycleT = -1;                      // ciclo del cerrojo manual
    this.nadeReleased = false;
    // Útiles de apoyo, inspección y aterrizaje
    this.props = buildGadgetProps();
    for (const p of Object.values(this.props)) this.rig.add(p);
    this.gadgetT = -1; this.gadgetKind = '';
    this.inspectT = -1;
    this._boltHand = false;
    ctx.bus.on('support:gadget', (e) => {
      if (!e || !e.ok || !this.cur || !this._enabled) return;
      if (this.cur.cfg.kind === 'grenade' || this.reloadingNow) return;
      this.gadgetKind = e.kind; this.gadgetT = 0; this.inspectT = -1;
    });
    ctx.bus.on('player:land', (e) => {
      const k = clamp((e && e.impactSpeed ? e.impactSpeed : 0) / 9, 0, 1.4);
      if (k < 0.15) return;
      this.kickPos.impulse((Math.random() - 0.5) * 0.02 * k, -0.55 * k, 0.04 * k);
      this.kickRot.impulse(0.9 * k, (Math.random() - 0.5) * 0.3 * k, (Math.random() - 0.5) * 0.4 * k);
    });

    // Fogonazo
    this.flashGroup = new THREE.Group();
    const addMat = (map) => new THREE.MeshBasicMaterial({
      map, color: new THREE.Color(2.6, 2.0, 1.2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      toneMapped: false, fog: false, side: THREE.DoubleSide,
    });
    this.flashMats = [addMat(T.flashFront()), addMat(T.flashSide()), addMat(T.flashSide())];
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), this.flashMats[0]);
    front.position.z = -0.01;
    const sgeo = new THREE.PlaneGeometry(0.075, 0.26);
    sgeo.translate(0, 0.13, 0); sgeo.rotateX(-Math.PI / 2);
    const sgeo2 = sgeo.clone(); sgeo2.rotateZ(Math.PI / 2);
    const s1 = new THREE.Mesh(sgeo, this.flashMats[1]);
    const s2 = new THREE.Mesh(sgeo2, this.flashMats[2]);
    for (const m of [front, s1, s2]) { m.frustumCulled = false; m.renderOrder = 5; this.flashGroup.add(m); }
    this.flashFront = front;
    this.flashGroup.visible = false;
    this.flashT = 0; this.flashDur = 0.06; this.flashScale = 1;
    this.light = new THREE.PointLight(0xffa860, 0, 3.5, 2);
    this.rig.add(this.flashGroup, this.light);
  }

  /** Muestra el modelo de la entrada `i`. */
  show(i) {
    if (this.cur) {
      this.cur.model.group.visible = false;
      this._resetParts(this.cur);
    }
    this.cur = this.entries[i] || null;
    if (!this.cur) return;
    const m = this.cur.model;
    m.group.visible = true;
    if (m.parts.nade) { m.parts.nade.visible = true; if (m.parts.pin) m.parts.pin.visible = true; }
    if (m.flashAnchor) {
      m.flashAnchor.add(this.flashGroup, this.light);
    } else {
      this.rig.add(this.flashGroup, this.light);
    }
    this.flashT = 0; this.flashGroup.visible = false; this.light.intensity = 0;
    this.cycleT = -1; this.nadeReleased = false;
    this.bb.x = 0; this.bb.v = 0;
  }

  _resetParts(e) {
    const m = e.model;
    if (m.rest) {
      for (const k of Object.keys(m.rest)) {
        const p = m.parts[k]; if (!p) continue;
        p.position.copy(m.rest[k].pos); p.rotation.copy(m.rest[k].rot); p.visible = true;
      }
    }
    if (m.arms) {
      m.arms.left.hand.position.copy(m.arms.left.restPos); m.arms.left.update();
      m.arms.right.hand.position.copy(m.arms.right.restPos); m.arms.right.update();
    }
    this._boltHand = false;
  }

  /** Impulso de disparo. */
  kick(cfg, adsK) {
    const k = 1 + adsK * (cfg.recoil.ads - 1);
    const r = cfg.kind === 'pistol' ? 1.3 : 1;
    this.kickPos.impulse((Math.random() - 0.5) * 0.04, 0.05 * r * k, 0.7 * r * k);
    this.kickRot.impulse(0.9 * r * k * (cfg.damage > 60 ? 1.8 : 1), (Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 1.2);
    this.bb.x = 1; this.bb.v = 0;
    this.trig.x = 1;
    if (cfg.kind === 'bolt') this.cycleT = 0;
  }

  flash(scale = 1) {
    this.flashT = this.flashDur; this.flashScale = scale;
    this.flashGroup.rotation.z = Math.random() * Math.PI * 2;
    this.flashGroup.scale.setScalar(scale * (0.85 + Math.random() * 0.3));
    this.flashGroup.visible = true;
    // luz sobre el mundo: sin luz propia, comparte la reserva de ExplosionFX
    const ex = this.ctx.systems.effects?.explo;
    if (ex && this.cur) ex.muzzleFlash(this.muzzleWorld(_mzp), 90 * scale, this.flashDur);
  }

  /** Punto local del modelo → espacio del mundo (con corrección de FOV del viewmodel). */
  pointToWorld(local, out) {
    const m = this.cur.model;
    out.copy(local).applyMatrix4(m.group.matrix).applyMatrix4(this.rig.matrix);
    const cam = this.ctx.camera;
    const k = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5)) / Math.tan(THREE.MathUtils.degToRad(VM_FOV * 0.5));
    out.x *= k; out.y *= k;
    return out.applyMatrix4(cam.matrixWorld);
  }

  muzzleWorld(out) {
    if (!this.cur || !this.cur.model.points) return out.copy(this.ctx.camera.position);
    return this.pointToWorld(this.cur.model.points.muzzle, out);
  }

  /** Posición y velocidad iniciales de un casquillo. */
  ejectWorld(outPos, outVel) {
    const p = this.cur.model.points;
    this.pointToWorld(p.eject, outPos);
    outVel.copy(p.ejectDir).applyQuaternion(this.rig.quaternion).applyQuaternion(this.ctx.camera.quaternion);
    outVel.multiplyScalar(2.2 + Math.random() * 1.6);
    outVel.x += (Math.random() - 0.5) * 0.8; outVel.y += Math.random() * 0.8; outVel.z += (Math.random() - 0.5) * 0.8;
    return outPos;
  }

  /**
   * s = { ads, sprint, holster, reloadT, reloadEmpty, throwT, speed, grounded, yaw, pitch, mag, dt }
   * ads/sprint/holster en 0..1; reloadT/throwT = -1 si no aplica.
   */
  update(dt, s) {
    const e = this.cur;
    if (!e) return;
    this.t += dt;
    const m = e.model;
    const cfg = e.cfg;
    this.rig.visible = this.enabled && !s.hide;

    // ── Inercia al girar la cámara ──
    if (this.first) { this.pYaw = s.yaw; this.pPitch = s.pitch; this.first = false; }
    const wy = dt > 0 ? wrapPi(s.yaw - this.pYaw) / dt : 0;
    const wp = dt > 0 ? (s.pitch - this.pPitch) / dt : 0;
    this.pYaw = s.yaw; this.pPitch = s.pitch;
    const adsS = smooth(s.ads);
    const swayK = 1 - 0.7 * adsS;
    this.swayRot.target.set(clamp(-wp * 0.012, -0.07, 0.07) * swayK, clamp(-wy * 0.014, -0.09, 0.09) * swayK, clamp(-wy * 0.01, -0.07, 0.07) * swayK);
    this.swayPos.target.set(clamp(-wy * 0.0035, -0.03, 0.03) * swayK, clamp(wp * 0.003, -0.02, 0.02) * swayK, 0);
    this.swayRot.update(dt); this.swayPos.update(dt);
    this.kickPos.update(dt); this.kickRot.update(dt);

    // ── Balanceo al andar + respiración ──
    const moving = s.grounded ? clamp(s.speed / 5.5, 0, 1.3) : 0.1;
    this.bobAmp = lerp(this.bobAmp, moving, Math.min(1, dt * 8));
    this.bobPhase += dt * (4 + s.speed * 1.9);
    const bobK = this.bobAmp * (1 - 0.88 * adsS) * (1 + s.sprint * 0.9);
    const bx = Math.sin(this.bobPhase) * 0.0055 * bobK;
    const by = Math.abs(Math.cos(this.bobPhase)) * 0.006 * bobK - 0.002 * bobK;
    const bz = Math.sin(this.bobPhase) * 0.012 * bobK;
    const br = Math.sin(this.t * 1.5) * 0.0011 * (1 - 0.6 * adsS);

    // ── Pose base ──
    const sp = smooth(s.sprint);
    const h = smooth(s.holster);
    let px = lerp(e.hip.x, e.ads.x, adsS), py = lerp(e.hip.y, e.ads.y, adsS), pz = lerp(e.hip.z, e.ads.z, adsS);
    px += this.kickPos.pos.x + this.swayPos.pos.x + bx;
    py += this.kickPos.pos.y + this.swayPos.pos.y + by + br;
    pz += this.kickPos.pos.z + this.swayPos.pos.z;
    let rx = this.kickRot.pos.x + this.swayRot.pos.x + Math.sin(this.t * 1.5 + 1) * 0.0018 + bz * 0.5;
    let ry = this.kickRot.pos.y + this.swayRot.pos.y;
    let rz = this.kickRot.pos.z + this.swayRot.pos.z + bx * 2.2;
    if (cfg.kind !== 'grenade') {
      px += -0.055 * sp; py += -0.075 * sp; pz += 0.02 * sp;
      rx += -0.30 * sp; ry += 0.62 * sp; rz += 0.28 * sp;
    }
    py -= 0.34 * h; pz += 0.06 * h; rx -= 0.85 * h; rz += 0.35 * h;

    // ── Cerrojo / corredera / gatillo ──
    const slideLocked = cfg.kind !== 'bolt' && cfg.kind !== 'grenade' && s.slideOpen;
    this.bb.target = slideLocked ? 0.95 : 0;
    this.bb.update(dt); this.trig.target = 0; this.trig.update(dt);
    const bolt = m.parts && (m.parts.slide || m.parts.bolt);
    if (bolt && m.rest) {
      const r0 = m.rest.slide ? m.rest.slide : m.rest.bolt;
      let bz2 = this.bb.x * (cfg.kind === 'pistol' ? 0.034 : 0.03);
      let brot = 0;
      if (cfg.kind === 'bolt') {
        bz2 = 0;
        if (this.cycleT >= 0) {
          this.cycleT += dt / cfg.cycle;
          const c = this.cycleT;
          const lift = seg(c, 0.18, 0.3) - seg(c, 0.82, 0.94);
          const pull = seg(c, 0.3, 0.55) - seg(c, 0.55, 0.8);
          brot = 1.15 * lift; bz2 = 0.085 * pull;
          if (c >= 1) this.cycleT = -1;
        }
      }
      bolt.position.set(r0.pos.x, r0.pos.y, r0.pos.z + bz2);
      bolt.rotation.set(r0.rot.x, r0.rot.y, r0.rot.z + brot);
    }
    if (cfg.kind === 'bolt' && m.arms && bolt && m.points.boltKnob) {
      const c = this.cycleT;
      const k = c >= 0 ? seg(c, 0.05, 0.2) * (1 - seg(c, 0.86, 0.97)) : 0;
      const R = m.arms.right;
      if (k > 0.001) {
        _hp.copy(m.points.boltKnob).applyEuler(bolt.rotation).add(bolt.position);
        R.hand.position.lerpVectors(R.restPos, _hp, k);
        R.update(); this._boltHand = true;
      } else if (this._boltHand) {
        R.hand.position.copy(R.restPos); R.update(); this._boltHand = false;
      }
    }
    if (m.parts && m.parts.trigger && m.rest) {
      const r = m.rest.trigger;
      m.parts.trigger.rotation.set(r.rot.x + 0.4 * this.trig.x, r.rot.y, r.rot.z);
    }

    // ── Recarga ──
    if (s.reloadT >= 0 && e.magRest && m.arms) {
      const t = s.reloadT;
      const tilt = seg(t, 0, 0.14) * (1 - seg(t, 0.84, 1));
      const lowCut = cfg.kind === 'pistol' ? 0.7 : 1;
      px += -0.02 * tilt; py += 0.015 * tilt; pz += 0.03 * tilt;
      rx += -0.20 * tilt * lowCut; ry += 0.22 * tilt; rz += 0.42 * tilt * lowCut;
      const times = [0, 0.12, 0.28, 0.42, 0.54, 0.62, 0.74, 0.88, 1];
      const R = e.handRest;
      keyLerp(_hp, t, times, [R, R, e.handMag, e.handOut, e.handPouch, e.handPouch, e.handMag, e.handMag, R]);
      const arm = m.arms.left;
      arm.hand.position.copy(_hp);
      arm.update();
      const mag = m.parts.mag;
      if (mag) {
        const carry = (t > 0.28 && t < 0.52) || (t > 0.6 && t < 0.74);
        mag.visible = t < 0.52 || t > 0.6;
        if (carry) mag.position.copy(e.magRest).add(_hp).sub(e.handMag);
        else mag.position.copy(e.magRest);
        if (t > 0.6 && t < 0.74) mag.position.x += 0.0; // el cargador nuevo viaja con la mano
      }
      if (bolt && s.slideOpen && t > 0.78) this.bb.target = 0; // suelta el cerrojo
      this._reloading = true;
    } else if (this._reloading) {
      this._reloading = false;
      if (m.arms) { m.arms.left.hand.position.copy(m.arms.left.restPos); m.arms.left.update(); }
      if (m.parts.mag && m.rest) { m.parts.mag.position.copy(m.rest.mag.pos); m.parts.mag.visible = true; }
    }

    // ── Lanzacohetes: cohete visible solo si está cargado; recarga por la boca ──
    if (cfg.kind === 'launcher') {
      const rk = m.parts.rocket;
      if (s.reloadT >= 0) {
        const t = s.reloadT;
        const dip = seg(t, 0, 0.18) * (1 - seg(t, 0.82, 1));
        py -= 0.1 * dip; px -= 0.03 * dip; pz += 0.05 * dip;
        rx += 0.55 * dip; rz += 0.35 * dip; ry += 0.15 * dip;
        if (rk) {
          rk.visible = t > 0.45;
          // El cohete entra deslizando en el tubo
          const ins = seg(t, 0.45, 0.68);
          rk.position.z = m.rest.rocket.pos.z - 0.25 * (1 - ins);
        }
      } else if (rk) {
        rk.visible = !!s.loaded;
        rk.position.z = m.rest.rocket.pos.z;
      }
    } else if (cfg.kind === 'tool' && m.flame) {
      // Soplete: llama con parpadeo mientras se mantiene el gatillo
      m.flame.visible = !!s.toolOn;
      if (s.toolOn) {
        const f = 0.85 + Math.sin(this.t * 61) * 0.1 + Math.sin(this.t * 23.7) * 0.08;
        m.flame.scale.set(1, 1, f);
        px += Math.sin(this.t * 47) * 0.0008; py += Math.sin(this.t * 53) * 0.0008;
      }
    }

    // ── Lanzamiento de granada ──
    if (cfg.kind === 'grenade' && s.throwT >= 0) {
      const t = s.throwT;
      const rise = seg(t, 0, 0.22);
      const pin = seg(t, 0.24, 0.4);
      const wind = seg(t, 0.45, 0.66);
      const thr = seg(t, 0.66, 0.76);
      const out = seg(t, 0.82, 1);
      px = lerp(0.14, 0.09, rise); py = lerp(-0.42, -0.1, rise); pz = lerp(-0.16, -0.28, rise);
      px += 0.04 * wind * (1 - thr) - 0.03 * thr; py += 0.07 * wind * (1 - thr) - 0.05 * thr; pz += 0.12 * wind * (1 - thr) - 0.2 * thr;
      rx = 0.55 * wind * (1 - thr) - 0.5 * thr; ry = -0.3 * wind * (1 - thr);
      rz = 0;
      py -= 0.4 * out;
      const pinMesh = m.parts.pin;
      const arm = m.arms.left;
      _hp.copy(arm.restPos); _hp.x -= 0.11 * pin; _hp.y += 0.02 * pin; _hp.z += 0.03 * pin;
      arm.hand.position.copy(_hp); arm.update();
      if (pinMesh) { pinMesh.position.set(-0.11 * pin, 0.02 * pin, 0.03 * pin); pinMesh.visible = t < 0.42; }
      if (t >= 0.745 && !this.nadeReleased) { this.nadeReleased = true; m.parts.nade.visible = false; }
      if (t < 0.745) { this.nadeReleased = false; m.parts.nade.visible = true; }
      if (t >= 0.745) m.arms.right.visible = true;
    } else if (cfg.kind === 'grenade') {
      m.parts.nade.visible = true;
      if (m.parts.pin) { m.parts.pin.visible = true; m.parts.pin.position.set(0, 0, 0); }
      m.arms.left.hand.position.copy(m.arms.left.restPos); m.arms.left.update();
    }

    // ── Inspección del arma (tecla I) ──
    this.reloadingNow = s.reloadT >= 0;
    if (this.inspectT < 0) {
      if (this.ctx.input?.pressed('KeyI') && this.ctx.state.mode === 'playing' && cfg.kind !== 'grenade' && cfg.kind !== 'tool'
        && s.reloadT < 0 && s.throwT < 0 && s.ads < 0.1 && s.sprint < 0.1 && s.holster < 0.05 && this.gadgetT < 0) this.inspectT = 0;
    } else {
      const busy = s.reloadT >= 0 || s.throwT >= 0 || s.ads > 0.25 || s.sprint > 0.3 || s.holster > 0.05 || this.flashT > 0 || s.speed > 4.5;
      if (busy) this.inspectT = Math.max(this.inspectT, 0.86);          // vuelve a la pose normal
      this.inspectT += dt / 3.6;
      const t = this.inspectT;
      const a = seg(t, 0, 0.18) * (1 - seg(t, 0.86, 1));
      const turn = -0.85 * seg(t, 0.14, 0.38) + 1.75 * seg(t, 0.4, 0.68) - 0.9 * seg(t, 0.7, 0.86);
      px += -0.07 * a; py += 0.06 * a; pz += 0.07 * a;
      rx += 0.12 * a + 0.2 * seg(t, 0.4, 0.55) * (1 - seg(t, 0.62, 0.7)); ry += turn; rz += 0.25 * a * Math.sin(t * 9) * 0.3 + 0.35 * seg(t, 0.4, 0.62) * (1 - seg(t, 0.68, 0.84));
      if (t >= 1) this.inspectT = -1;
    }
    // ── Útiles de apoyo: saca el objeto de la bolsa, lo deja delante y recupera el arma ──
    for (const p of Object.values(this.props)) p.visible = false;
    if (this.gadgetT >= 0) {
      this.gadgetT += dt / 1.15;
      const t = this.gadgetT;
      const dip = seg(t, 0, 0.22) * (1 - seg(t, 0.78, 1));
      py -= 0.13 * dip; px -= 0.02 * dip; rx += 0.32 * dip; rz += 0.24 * dip; ry += 0.1 * dip;
      const prop = this.props[this.gadgetKind];
      if (m.arms && e.handPouch && prop) {
        const toPouch = seg(t, 0.05, 0.3), toPlace = seg(t, 0.32, 0.62), back = seg(t, 0.68, 0.95);
        _hp.lerpVectors(e.handRest, e.handPouch, toPouch);
        _hp.lerp(e.handPlace, toPlace).lerp(e.handRest, back);
        m.arms.left.hand.position.copy(_hp); m.arms.left.update();
        if (t > 0.2 && t < 0.78) {
          prop.visible = true;
          m.group.updateMatrix();
          _v.copy(_hp).applyMatrix4(m.group.matrix);
          prop.position.copy(_v);
          if (this.gadgetKind === 'smoke') prop.position.z -= 0.9 * seg(t, 0.56, 0.7);
          else if (t > 0.6) prop.position.y -= 0.35 * seg(t, 0.6, 0.78);
          prop.position.y += 0.03; prop.position.x -= 0.02;
          prop.rotation.set(0.3, 0.5 + t, 0.2);
        }
      } else if (prop && t > 0.2 && t < 0.7) {
        // arma sin recarga (soplete, lanzacohetes): el objeto aparece delante, abajo a la izquierda
        prop.visible = true; prop.position.set(-0.1, -0.2 + 0.1 * seg(t, 0.2, 0.4) - 0.2 * seg(t, 0.55, 0.7), -0.35); prop.rotation.set(0.3, 0.5 + t, 0.2);
      }
      if (t >= 1) {
        this.gadgetT = -1;
        if (m.arms) { m.arms.left.hand.position.copy(m.arms.left.restPos); m.arms.left.update(); }
      }
    }

    this.rig.position.set(px, py, pz);
    this.rig.rotation.set(rx, ry, rz);
    this.rig.updateMatrix();
    m.group.updateMatrix();

    // ── Fogonazo ──
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / this.flashDur);
      for (const mt of this.flashMats) mt.opacity = Math.min(1, k * 1.6);
      this.light.intensity = 1.6 * this.flashScale * k;
      if (this.flashT <= 0) { this.flashGroup.visible = false; this.light.intensity = 0; }
      else this.ctx.systems.effects?.explo?.setMuzzlePos(this.muzzleWorld(_mzp));
    }
  }

  dispose() {
    this.ctx.systems.render.viewModelRoot.remove(this.rig);
  }
}
