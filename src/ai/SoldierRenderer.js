// Dibujo instanciado de todos los soldados: por equipo, una InstancedMesh por pieza rígida (13 draw calls por
// equipo en total, con sombras). Cada soldado ocupa un "slot"; los primeros slots se reservan para cadáveres,
// que conservan la última pose, se hunden en el suelo y desaparecen.
import * as THREE from 'three';
import { getSoldierAssets, PART, PART_COUNT } from './SoldierModel.js';
import { AI } from './constants.js';

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const WHITE = new THREE.Color(1, 1, 1);

export class SoldierRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    this.assets = getSoldierAssets();
    this.corpseSlots = AI.corpseSlotsPerTeam;
    this.teams = {};
    this.shadows = true;
  }

  _create(team, soldierCap) {
    const { scene } = this.ctx;
    const old = this.teams[team];
    const capacity = this.corpseSlots + soldierCap;
    const geos = this.assets.geometries[team] || this.assets.geometries.blue;
    const meshes = [];
    for (let p = 0; p < PART_COUNT; p++) {
      const m = new THREE.InstancedMesh(geos[p], this.assets.materialFor(p), capacity);
      m.name = `ai-${team}-part${p}`;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = this.shadows;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      for (let i = 0; i < capacity; i++) m.setMatrixAt(i, HIDDEN);
      if (p === PART.HEAD) for (let i = 0; i < capacity; i++) m.setColorAt(i, WHITE);
      m.count = this.corpseSlots;
      scene.add(m);
      meshes.push(m);
    }
    const t = {
      meshes, capacity, soldierCap,
      used: new Uint8Array(capacity),
      corpses: [],
      dirty: true, colorDirty: true,
    };
    // Conserva lo que hubiera (al ampliar en mitad de partida)
    if (old) {
      const n = Math.min(old.capacity, capacity);
      for (let p = 0; p < PART_COUNT; p++) {
        meshes[p].instanceMatrix.array.set(old.meshes[p].instanceMatrix.array.subarray(0, n * 16));
        if (p === PART.HEAD && old.meshes[p].instanceColor) {
          meshes[p].instanceColor.array.set(old.meshes[p].instanceColor.array.subarray(0, n * 3));
        }
        meshes[p].count = old.meshes[p].count;
        scene.remove(old.meshes[p]);
        old.meshes[p].dispose();
      }
      t.used.set(old.used.subarray(0, n));
      t.corpses = old.corpses;
    }
    this.teams[team] = t;
    return t;
  }

  ensureCapacity(team, soldierCap) {
    const t = this.teams[team];
    if (!t || t.soldierCap < soldierCap) return this._create(team, Math.max(soldierCap, t ? t.soldierCap * 2 : 8));
    return t;
  }

  allocSlot(team) {
    let t = this.teams[team] || this.ensureCapacity(team, 8);
    let slot = -1;
    for (let i = this.corpseSlots; i < t.capacity; i++) if (!t.used[i]) { slot = i; break; }
    if (slot < 0) {
      t = this.ensureCapacity(team, t.soldierCap + 4);
      for (let i = this.corpseSlots; i < t.capacity; i++) if (!t.used[i]) { slot = i; break; }
    }
    t.used[slot] = 1;
    this._updateCount(t);
    return slot;
  }

  freeSlot(team, slot) {
    const t = this.teams[team];
    if (!t || slot < 0) return;
    t.used[slot] = 0;
    this.hide(team, slot);
    this._updateCount(t);
  }

  _updateCount(t) {
    let maxUsed = this.corpseSlots - 1;
    for (let i = t.capacity - 1; i >= this.corpseSlots; i--) if (t.used[i]) { maxUsed = i; break; }
    for (const m of t.meshes) m.count = maxUsed + 1;
  }

  /** Copia las matrices de los huesos del rig al slot. */
  write(team, slot, rig) {
    const t = this.teams[team];
    if (!t) return;
    const parts = rig.parts, meshes = t.meshes;
    for (let p = 0; p < PART_COUNT; p++) meshes[p].setMatrixAt(slot, parts[p].matrixWorld);
    t.dirty = true;
  }

  setSkin(team, slot, color) {
    const t = this.teams[team];
    if (!t) return;
    t.meshes[PART.HEAD].setColorAt(slot, color);
    t.colorDirty = true;
  }

  hide(team, slot) {
    const t = this.teams[team];
    if (!t) return;
    for (const m of t.meshes) m.setMatrixAt(slot, HIDDEN);
    t.dirty = true;
  }

  /** Deja una copia estática de la pose actual del soldado como cadáver. */
  makeCorpse(team, slot) {
    const t = this.teams[team];
    if (!t || this.corpseSlots <= 0) return;
    let cs = -1;
    const taken = new Set(); // solo al morir: no es bucle caliente
    for (const c of t.corpses) taken.add(c.slot);
    for (let i = 0; i < this.corpseSlots; i++) if (!taken.has(i)) { cs = i; break; }
    if (cs < 0) {
      // reutiliza el más antiguo
      let oldest = 0;
      for (let i = 1; i < t.corpses.length; i++) if (t.corpses[i].t > t.corpses[oldest].t) oldest = i;
      cs = t.corpses[oldest].slot;
      t.corpses.splice(oldest, 1);
    }
    for (const m of t.meshes) {
      const a = m.instanceMatrix.array;
      a.copyWithin(cs * 16, slot * 16, slot * 16 + 16);
    }
    const head = t.meshes[PART.HEAD];
    if (head.instanceColor) head.instanceColor.array.copyWithin(cs * 3, slot * 3, slot * 3 + 3);
    t.corpses.push({ slot: cs, t: 0, sunk: 0 });
    t.dirty = true; t.colorDirty = true;
  }

  update(dt) {
    for (const team in this.teams) {
      const t = this.teams[team];
      for (let i = t.corpses.length - 1; i >= 0; i--) {
        const c = t.corpses[i];
        c.t += dt;
        if (c.t > AI.corpseLife) {
          const dy = Math.min(0.6 - c.sunk, (dt / AI.corpseSink) * 0.6);
          c.sunk += dy;
          for (const m of t.meshes) m.instanceMatrix.array[c.slot * 16 + 13] -= dy;
          t.dirty = true;
          if (c.sunk >= 0.6 - 1e-4) {
            for (const m of t.meshes) m.setMatrixAt(c.slot, HIDDEN);
            t.corpses.splice(i, 1);
          }
        }
      }
      if (t.dirty) { for (const m of t.meshes) m.instanceMatrix.needsUpdate = true; t.dirty = false; }
      if (t.colorDirty) {
        const ic = t.meshes[PART.HEAD].instanceColor;
        if (ic) ic.needsUpdate = true;
        t.colorDirty = false;
      }
    }
  }

  setShadows(on) {
    this.shadows = on;
    for (const team in this.teams) for (const m of this.teams[team].meshes) m.castShadow = on;
  }

  /** Oculta todo (fin de partida). */
  clear() {
    for (const team in this.teams) {
      const t = this.teams[team];
      for (const m of t.meshes) {
        for (let i = 0; i < t.capacity; i++) m.setMatrixAt(i, HIDDEN);
        m.count = this.corpseSlots;
      }
      t.used.fill(0);
      t.corpses.length = 0;
      t.dirty = true;
    }
  }
}
