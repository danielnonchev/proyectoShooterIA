// Elementos del HUD para clases, rachas, reanimación, prismáticos, vehículos (plazas, ametralladora, reaparición),
// reparación con soplete y marcas de enemigos.
import * as THREE from 'three';
import './hud-extras.css';
import { h, setText, show, escapeHtml } from './dom.js';
import { getClass } from '../game/Classes.js';
import { STREAKS } from '../game/Streaks.js';

const _p = new THREE.Vector3();
const MAX_SPOTS = 16;

export class HudExtras {
  constructor(ctx, hud) {
    this.ctx = ctx;
    this.hud = hud;
    this._acc = 0;

    // Kit: clase, herramienta y racha
    this.clsIcon = h('div.hx-cls-icon');
    this.clsName = h('div.hx-cls-name');
    this.gName = h('span.hx-g-name');
    this.gFill = h('div.hx-g-fill');
    this.gadget = h('div.hx-gadget', h('span.hx-key', 'T'), this.gName, h('div.hx-g-bar', this.gFill));
    this.stName = h('span.hx-s-name');
    this.stPips = h('div.hx-pips');
    this.streak = h('div.hx-streak', h('span.hx-key', 'X'), this.stName, this.stPips);
    // Vehículos propios destruidos: cuánto falta para que reaparezcan y dónde
    this.vResp = h('div.hx-vresp.is-hidden');
    this.kit = h('div.hx-kit', this.vResp, h('div.hx-cls', this.clsIcon, this.clsName), this.gadget, this.streak);

    // Aviso central (reanimar / subir a vehículo) con barra de progreso
    this.promptText = h('div.hx-prompt-text');
    this.promptFill = h('div.hx-prompt-fill');
    this.prompt = h('div.hx-prompt.is-hidden', this.promptText, h('div.hx-prompt-bar', this.promptFill));

    // Prismáticos
    this.binoRange = h('div.hx-bino-range');
    this.bino = h('div.hx-bino.is-hidden',
      h('div.hx-bino-mask'),
      h('div.hx-bino-ret', h('i.v'), h('i.hz'), h('i.c')),
      h('div.hx-bino-info', h('b', 'ARTILLERÍA DE APOYO'), this.binoRange,
        h('span', 'Clic izq.: pedir fuego sobre el punto · Clic der.: guardar prismáticos')));

    // Vehículo
    this.vName = h('div.hx-v-name');
    this.vHpFill = h('div.hx-v-hp-fill');
    this.vSpeed = h('div.hx-v-speed');
    this.vGun = h('div.hx-v-gun');
    this.vHelp = h('div.hx-v-help');
    this.vSeats = h('div.hx-v-seats');
    this.vehicle = h('div.hx-vehicle.is-hidden', this.vName, h('div.hx-v-hp', this.vHpFill), h('div.hx-v-row', this.vSpeed, this.vGun), this.vSeats, this.vHelp);
    // Mira de la ametralladora montada (plaza del artillero)
    this.vCross = h('div.hx-v-cross.is-hidden', h('i.l'), h('i.r'), h('i.t'), h('i.b'));

    // Marcas de enemigos avistados
    this.spots = h('div.hx-spots');
    this._spotEls = [];
    for (let i = 0; i < MAX_SPOTS; i++) { const d = h('div.hx-spot'); d.style.display = 'none'; this.spots.appendChild(d); this._spotEls.push(d); }

    // Indicador de voz
    this.voice = h('div.hx-voice.is-hidden');

    this.el = h('div.hx', this.spots, this.kit, this.prompt, this.bino, this.vehicle, this.vCross, this.voice);
    hud.el.appendChild(this.el);
    // Distribución tipo HUD de batalla: kit sobre la escuadra (abajo izq.), herramienta junto a las granadas
    hud.bl?.prepend(this.kit);
    hud.gRow?.appendChild(this.gadget);
    this._listen();
  }

  _listen() {
    const { bus } = this.ctx;
    bus.on('entity:revived', (e) => this._addReviveRow(e));
    bus.on('streak:earned', (e) => {
      const s = STREAKS.find((x) => x.id === e.id);
      this.hud._pushNotice(`${s ? s.name.toUpperCase() : 'RACHA'} DISPONIBLE`, `${e.kills} bajas seguidas · pulsa X para usarla`, 'amber');
    });
    bus.on('streak:used', (e) => {
      if (e.id === 'recon') this.hud._pushNotice('RECONOCIMIENTO AÉREO', `${e.count} enemigos marcados en el mapa durante 15 s`, 'blue');
    });
    bus.on('artillery:incoming', (e) => {
      const mine = this.ctx.systems.game?.myTeam?.();
      if (e.called && e.team === mine) this.hud._pushNotice('ARTILLERÍA ALIADA', 'Fuego de apoyo en camino · no te acerques a la zona', 'blue');
    });
    bus.on('streak:binoculars', ({ on }) => show(this.bino, on));
    bus.on('player:revived', () => this.hud._pushNotice('REANIMADO', 'Un médico te ha devuelto al combate', 'blue'));
    bus.on('support:resupply', () => { this._flash(this.gadget); });
    bus.on('voice:error', (e) => this.hud._pushNotice('MICRÓFONO NO DISPONIBLE', e?.reason === 'denied' ? 'Permite el micrófono en el navegador para hablar con V' : 'Este navegador no admite chat de voz', 'red'));
    bus.on('vehicle:destroyed', (e) => { if (e?.by?.isPlayer && e.team !== e.by.team) this.hud._pushNotice('VEHÍCULO DESTRUIDO', e.type === 'tank' ? 'Tanque enemigo fuera de combate' : 'Jeep enemigo fuera de combate', 'amber'); });
    bus.on('vehicle:respawn', (e) => {
      const mine = this.ctx.systems.game?.myTeam?.() || this.ctx.systems.player?.entity?.team;
      if (e?.team && e.team === mine) this.hud._pushNotice(e.type === 'tank' ? 'TANQUE DISPONIBLE' : 'JEEP DISPONIBLE', `Ha reaparecido en ${e.where === 'Base' || !e.where ? 'la base' : 'la bandera ' + e.where}`, 'blue');
    });
  }

  _flash(el) { el.animate([{ background: 'rgba(232,163,61,.35)' }, { background: 'transparent' }], { duration: 500 }); }

  _addReviveRow(e) {
    if (!e || !e.victim) return;
    const name = (ent) => (ent ? (ent.isPlayer ? 'TÚ' : ent.name || 'Soldado') : '');
    const tc = (ent) => (ent && ent.team === 'red' ? 'red' : 'blue');
    const pe = this.ctx.systems.player?.entity;
    const row = h('div.kf-row.kf-revive',
      e.medic ? h(`span.kf-name.${tc(e.medic)}`, name(e.medic)) : null,
      h('span.kf-weapon', h('span.kf-rv', '✚'), h('span.kf-wname', 'REANIMA A')),
      h(`span.kf-name.${tc(e.victim)}`, name(e.victim)));
    if (e.medic === pe || e.victim === pe) row.classList.add('me');
    const kf = this.hud.killfeed;
    kf.prepend(row);
    while (kf.children.length > 6) kf.lastChild.remove();
    setTimeout(() => row.isConnected && row.remove(), 6000);
  }

  /** Aviso central: texto + progreso (0..1) o null para ocultar. */
  setPrompt(text, progress = null) {
    if (!text) { show(this.prompt, false); this._promptText = ''; return; }
    show(this.prompt, true);
    if (text !== this._promptText) { this._promptText = text; this.promptText.innerHTML = text; }
    this.prompt.classList.toggle('has-bar', progress != null);
    if (progress != null) this.promptFill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;
  }

  update(dt) {
    const { systems, camera } = this.ctx;
    const game = systems.game;
    const pe = systems.player?.entity;
    if (!game || !pe) return;
    const alive = pe.alive;

    // Kit (4 Hz)
    this._acc -= dt;
    if (this._acc <= 0) {
      this._acc = 0.25;
      const c = getClass(game.playerClass);
      if (this._cls !== c.id) {
        this._cls = c.id;
        this.clsIcon.innerHTML = c.icon;
        setText(this.clsName, c.name.toUpperCase());
      }
      const g = game.support.getGadgetState();
      setText(this.gName, g.ready ? g.name : `${g.name} · ${Math.ceil(g.cdLeft)} s`);
      this.gadget.classList.toggle('ready', g.ready);
      this.gFill.style.transform = `scaleX(${g.ready ? 1 : (1 - g.cdLeft / g.cd).toFixed(3)})`;
      const st = game.streaks.getState();
      const rw = st.rewards[0] ? STREAKS.find((s) => s.id === st.rewards[0]) : null;
      this.streak.classList.toggle('ready', !!rw);
      if (rw) setText(this.stName, `${rw.name.toUpperCase()} LISTA${st.rewards.length > 1 ? ` (+${st.rewards.length - 1})` : ''}`);
      else if (st.next) setText(this.stName, `RACHA ${st.count} · ${st.next.kills - st.count} PARA ${st.next.short}`);
      else setText(this.stName, `RACHA ${st.count}`);
      this._updateVehicleRespawn(game, pe);
      const max = STREAKS[STREAKS.length - 1].kills;
      const pips = Math.min(st.count, max);
      if (this._pips !== pips) {
        this._pips = pips;
        this.stPips.innerHTML = Array.from({ length: max }, (_, i) => `<i class="${i < pips ? 'on' : ''}${STREAKS.some((s) => s.kills === i + 1) ? ' mark' : ''}"></i>`).join('');
      }
    }

    // Aviso central: vehículo > reanimar
    const veh = systems.game.vehicles;
    const sup = game.support;
    let promptSet = false;
    // Con el soplete en la mano manda la reparación sobre "subir al vehículo"
    if (alive) promptSet = this._repairPrompt(systems.weapons);
    if (!promptSet && alive && veh) {
      const vp = veh.getPrompt?.();
      if (vp) { this.setPrompt(vp); promptSet = true; }
    }
    if (!promptSet && alive && sup.reviveProgress > 0 && sup.reviveTarget) {
      this.setPrompt(`REANIMANDO A <b>${escapeHtml(sup.reviveTarget.name || 'ALIADO')}</b>`, sup.reviveProgress); promptSet = true;
    } else if (!promptSet && alive && sup.reviveHint) {
      this.setPrompt(`Mantén <span class="hx-key">F</span> para reanimar a <b>${escapeHtml(sup.reviveHint.name || 'aliado')}</b>`); promptSet = true;
    }
    if (!promptSet) this.setPrompt(null);

    // Prismáticos: distancia al punto
    if (game.streaks.binoculars) {
      const ap = game.streaks.aimPoint;
      setText(this.binoRange, ap ? `${Math.round(ap.distanceTo(camera.position))} m` : 'SIN OBJETIVO');
    }

    // Vehículo
    const vs = veh?.getHudState?.();
    show(this.vehicle, !!vs);
    show(this.kit, !vs);
    const vt = vs ? `${vs.type}:${vs.role}` : '';
    if (vt !== this._vt) {
      this._vt = vt;
      this.hud.el.classList.toggle('in-vehicle', !!vs);
      this.hud.el.classList.toggle('in-jeep', vs?.type === 'jeep');
      let help = '';
      if (vs?.role === 'gunner') help = 'Ratón: apuntar · Clic: ametralladora (se recalienta) · F1–F4: plaza · F: bajar';
      else if (vs?.role === 'passenger') help = 'Ratón: mirar alrededor · F1–F4: cambiar de plaza · F: bajar';
      else if (vs?.type === 'tank') help = 'W/S avanzar · A/D girar · Ratón: torreta · Clic: cañón · Clic dcho: mirilla · F1–F4: plaza · F: bajar';
      else if (vs) help = 'W/S acelerar · A/D girar · Espacio: freno de mano · F1–F4: plaza · F: bajar';
      setText(this.vHelp, help);
    }
    show(this.vCross, !!vs?.crosshair);
    if (vs?.crosshair) this.vCross.classList.toggle('hot', !!vs.overheat);
    if (vs) {
      setText(this.vName, vs.name);
      this.vHpFill.style.transform = `scaleX(${vs.hp.toFixed(3)})`;
      this.vehicle.classList.toggle('low', vs.hp < 0.3);
      setText(this.vSpeed, vs.gear ? `${Math.round(vs.speed)} km/h · ${vs.gear === 'R' ? 'MARCHA ATRÁS' : `${vs.gear}.ª`}` : `${Math.round(vs.speed)} km/h`);
      setText(this.vGun, vs.gun || '');
      const key = vs.seats.map((x) => (x.me ? 'm' : x.taken ? 't' : 'f')).join('');
      if (key !== this._seatKey) {
        this._seatKey = key;
        this.vSeats.innerHTML = vs.seats.map((x) => `<span class="hx-seat${x.me ? ' me' : x.taken ? ' taken' : ''}"><i>${x.key}</i>${escapeHtml(x.name)}</span>`).join('');
      }
    } else this._seatKey = '';

    // Voz
    const vc = systems.net?.voice;
    const talking = vc?.talking;
    show(this.voice, !!(vc && (talking || vc.speakers?.size)));
    if (vc && (talking || vc.speakers?.size)) {
      const names = [...(vc.speakers || [])].slice(0, 3).join(', ');
      this.voice.innerHTML = talking ? '<b>● HABLANDO</b> (V)' : `<b>🔊</b> ${escapeHtml(names)}`;
    }

    this._updateSpots(camera);
  }

  /** Soplete del ingeniero: progreso de la reparación del vehículo al que apunta. Devuelve true si muestra algo. */
  _repairPrompt(w) {
    if (!w) return false;
    const rt = w.repairTarget;
    if (w.torchLocked && (rt || w.toolOn || w.getCurrentWeapon?.().kind === 'tool')) {
      this.setPrompt('SOPLETE <b>SOBRECALENTADO</b> · espera a que se enfríe', 1 - w.torchHeat);
      return true;
    }
    if (!rt) return false;
    const f = Math.max(0, Math.min(1, rt.hp / rt.T.hp));
    const name = escapeHtml(rt.T.name);
    const pct = Math.floor(f * 100);
    if (f >= 0.999) this.setPrompt(`<b>${name}</b> sin daños`);
    else if (w.toolOn) this.setPrompt(`REPARANDO <b>${name}</b> · ${pct} %`, f);
    else this.setPrompt(`Mantén <span class="hx-key">CLIC</span> para reparar el <b>${name}</b> · ${pct} %`, f);
    return true;
  }

  /** Línea sobre el kit con los vehículos propios destruidos y su cuenta atrás. */
  _updateVehicleRespawn(game, pe) {
    const veh = game.vehicles;
    const team = game.myTeam?.() || pe.team;
    const down = veh?.getRespawnInfo ? veh.getRespawnInfo(team).filter((x) => !x.alive) : [];
    show(this.vResp, down.length > 0);
    if (!down.length) return;
    const txt = down.map((x) => {
      const n = x.type === 'tank' ? 'TANQUE' : 'JEEP';
      const where = !x.where || x.where === 'Base' ? 'BASE' : `BANDERA ${x.where.toUpperCase()}`;
      return `<b>${n}</b> REAPARECE EN ${Math.ceil(x.respawnIn)} s · ${escapeHtml(where)}`;
    }).join('<br>');
    if (txt !== this._vrTxt) { this._vrTxt = txt; this.vResp.innerHTML = txt; }
  }

  /** Rombos rojos sobre los enemigos marcados (francotirador / reconocimiento). */
  _updateSpots(camera) {
    const map = this.hud.mapData?.spotted || this.hud.minimap?.data?.spotted;
    const W = window.innerWidth, H = window.innerHeight;
    const now = this.ctx.time.elapsed;
    let i = 0;
    if (map) {
      for (const [e, until] of map) {
        if (i >= MAX_SPOTS) break;
        if (until < now || !e.alive) continue;
        _p.copy(e.position); _p.y += (e.height || 1.7) + 0.5;
        _p.project(camera);
        if (_p.z > 1 || _p.z < -1 || Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05) continue;
        const el = this._spotEls[i++];
        el.style.display = '';
        el.style.transform = `translate3d(${((_p.x * 0.5 + 0.5) * W).toFixed(0)}px, ${((-_p.y * 0.5 + 0.5) * H).toFixed(0)}px, 0)`;
      }
    }
    for (; i < MAX_SPOTS; i++) { if (this._spotEls[i].style.display !== 'none') this._spotEls[i].style.display = 'none'; }
  }
}
