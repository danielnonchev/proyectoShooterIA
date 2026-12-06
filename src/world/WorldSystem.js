// Agente 2 — Sistema de Mundo "Valle de Hierro": terreno procedural PBR por capas, hierba y bosque instanciados,
// pueblo en ruinas, trincheras, atrezo militar y vehículos destruidos. Registra todo en ctx.physics.
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import * as layout from './layout.js';
import { Heightfield } from './heightfield.js';
import { WorldMaterials, AGING } from './materials.js';
import { BatchSet } from './instancing.js';
import { buildTerrainTextures, makeTerrainMaterial, buildNearTerrain, buildFarTerrain, makeHeightTexture } from './terrain.js';
import { GrassField } from './grass.js';
import { buildBuilding, buildRuinedWall, buildWindmill, buildBridge } from './structures.js';
import { buildCathedral } from './cathedral.js';
import { Masonry } from './masonry.js';
import { createProps } from './props.js';
import { buildScenery } from './scenery.js';
import { reserveFrontline, buildFrontline } from './frontline.js';
import { createVegetation, updateVegetation } from './vegetation.js';
import { renderMinimap, markCollapse } from './minimap.js';
import { Nature } from './nature.js';
import { placeWarzone, damageTown, addCraters } from './warzone.js';
import { BridgeCollapse, TowerCollapse } from './collapse.js';
import { buildOutskirts, cullOutskirts } from './outskirts.js';

// Columnas de humo permanentes del pueblo por calidad (cada una ≈ 25 partículas vivas)
const WAR_SMOKE = { low: 1, medium: 2, high: 3, ultra: 3 };

// Lotes pequeños que en calidad baja no proyectan sombra (ver _applyDetailShadows).
const DETAIL_SHADOW_RE = /^(deco|sandbag|fences|rocks|rubble|barrels|hay|poles|hedgehogs|barriers|cath_(archHead|tymp|rose|pinnacle|shaft|hood))/;

// Distancia (m) a la que se ocultan enteras las zonas de la ampliación (caserío, estación, vía), por calidad
const OUTSKIRTS_RANGE = { low: 190, medium: 225, high: 255, ultra: 320 };

const COVER_CAP = 1600; // tope de puntos de cobertura (decimación uniforme y determinista)
const tick = () => new Promise((r) => setTimeout(r, 0));
const _v = new THREE.Vector3();
const _box = new THREE.Box3();

export default class WorldSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.hf = null;
    this.wind = { direction: new THREE.Vector2(0.8, 0.6).normalize(), strength: 0.6 };
    this.grass = null;
    this.vegetation = null;
    this.windmillHub = null;
    this.W = null;
    this._cover = [];
    this._spawns = { blue: [], red: [] };
    this._minimap = null;
    this._treeCount = -1;
    this.stats = {};
  }

  _load(text, p) { this.ctx.setLoading?.(text, p); }

  async init() {
    const { scene, physics, config, bus } = this.ctx;
    this._load('Generando relieve…', 0.04);
    await tick();
    const hf = (this.hf = new Heightfield(20250).build());
    physics.setHeightProvider(hf.getHeight, hf.maxHeight);
    physics.setSurfaceProvider(hf.getSurface);
    physics.setBounds(-layout.PLAY_X, layout.PLAY_X, -layout.PLAY_Z, layout.PLAY_Z);

    this._load('Pintando materiales…', 0.12);
    await tick();
    const aniso = this.ctx.renderer?.capabilities?.getMaxAnisotropy?.() ?? 4;
    // En calidad Baja, fachadas sin envejecimiento (shader más ligero)
    AGING.enabled = this.ctx.config.quality !== 'low';
    const materials = await new WorldMaterials(aniso).create((p) => this._load('Pintando materiales…', 0.12 + p * 0.18));

    // ── contexto de construcción ──
    const W = (this.W = {
      ctx: this.ctx, scene, physics, hf, mats: materials.m, layout,
      rand: mulberry32(9001), H: hf.getHeight,
      batches: new BatchSet(), colliders: [], cover: [], meshes: [],
      boxGeo: new THREE.BoxGeometry(1, 1, 1), reserved: [], props: null, windmillHub: null,
      reserve(x, z, hw, hd) { this.reserved.push({ x, z, hw, hd }); },
      free(x, z, r = 1) {
        for (const q of this.reserved) if (Math.abs(x - q.x) < q.hw + r && Math.abs(z - q.z) < q.hd + r) return false;
        return true;
      },
      styleBatch(style) { return this.batches.get('style_' + style, this.boxGeo, this.mats[style]); },
      rubbleAround(cx, cz, hw, hd, n) {
        for (let i = 0; i < n; i++) {
          const side = this.rand() < 0.5;
          const x = cx + (side ? (this.rand() * 2 - 1) * hw * 1.1 : (this.rand() < 0.5 ? -1 : 1) * (hw + this.rand() * 1.4));
          const z = cz + (side ? (this.rand() < 0.5 ? -1 : 1) * (hd + this.rand() * 1.4) : (this.rand() * 2 - 1) * hd * 1.1);
          this.props.rubbleBit(x, z, 0.35 + this.rand() * 0.55);
        }
      },
    });
    W.props = createProps(W);
    W.masonry = this.masonry = new Masonry(W);

    this._load('Construyendo el pueblo…', 0.34);
    await tick();
    for (const b of layout.BUILDINGS) W.reserve(b.x, b.z, b.w / 2 + 0.6, b.d / 2 + 0.6);
    const C = layout.CATHEDRAL;
    W.reserve((C.x0 + C.x1) / 2 - 1.8, C.zc, (C.x1 - C.x0) / 2 + 2.4, (C.z1 - C.z0) / 2 + 2.2);
    W.reserve(layout.WINDMILL.x, layout.WINDMILL.z, layout.WINDMILL.r + 1, layout.WINDMILL.r + 1);
    for (const w of layout.RUINED_WALLS) W.reserve(w.x, w.z, w.axis === 'x' ? w.len / 2 + 0.5 : 1, w.axis === 'x' ? 1 : w.len / 2 + 0.5);
    reserveFrontline(W);
    W.reserve(layout.BRIDGE.x, (layout.BRIDGE.z0 + layout.BRIDGE.z1) / 2, layout.BRIDGE.w / 2 + 1, (layout.BRIDGE.z1 - layout.BRIDGE.z0) / 2 + 1);
    const houses = layout.BUILDINGS.map((b) => buildBuilding(W, b));
    this._load('Levantando la catedral…', 0.42);
    await tick();
    buildCathedral(W, C);
    for (const w of layout.RUINED_WALLS) buildRuinedWall(W, w);
    buildWindmill(W, layout.WINDMILL);
    this.windmillHub = W.windmillHub;
    const bridgeSpan = buildBridge(W, layout.BRIDGE);

    this._load('Colocando atrezo…', 0.5);
    await tick();
    buildScenery(W);
    buildFrontline(W);
    placeWarzone(W);
    // Ampliación M4 (F Caserío, G Estación): tras colocar todo lo antiguo, con semilla propia; el atrezo ligero se
    // añade al final de los lotes compartidos (claves e índices antiguos intactos), casas/vagones/vía en lotes de zona
    this._load('Levantando el caserío y la estación…', 0.56);
    await tick();
    this.outskirts = buildOutskirts(W);

    this._load('Registrando colisiones…', 0.6);
    await tick();
    W.batches.buildAll(W);
    // Derrumbes raros (puente E, campanario C) y daños previos del pueblo (antes de modelar el terreno: cráteres)
    W.onCollapse = () => this._buildCover();
    this.bridgeCollapse = W.bridgeCollapse = new BridgeCollapse(W, bridgeSpan);
    this.towerCollapse = W.towerCollapse = W.cathedralTower ? new TowerCollapse(W, W.cathedralTower) : null;
    damageTown(W, houses);
    addCraters(W);

    // ── Terreno (tras marcar huellas en el splat) ──
    this._load('Modelando el terreno…', 0.66);
    await tick();
    const tex = await buildTerrainTextures(aniso, (p) => this._load('Modelando el terreno…', 0.66 + p * 0.14));
    const terrainMat = makeTerrainMaterial(tex, hf);
    this.terrainMaterial = terrainMat;
    this.terrainNear = buildNearTerrain(hf, terrainMat);
    this.terrainFar = buildFarTerrain(hf, terrainMat);
    scene.add(this.terrainNear, this.terrainFar);

    // ── Hierba ──
    this._load('Plantando hierba y bosque…', 0.84);
    await tick();
    const u = terrainMat.userData.uniforms;
    const heightTex = makeHeightTexture(hf);
    this.grass = new GrassField(heightTex, u.uSplatA.value, u.uSplatB.value, this.wind);
    this.grass.setDensity(config.preset.grassDensity);
    scene.add(this.grass.mesh);
    this.nature = new Nature(hf, heightTex, terrainMat);
    this.nature.setPreset(config.preset);
    scene.add(this.nature.group);

    this.vegetation = createVegetation(W, config.preset);
    this._treeCount = config.preset.treeCount;
    this._applyDetailShadows(config.preset);

    // ── Datos de juego ──
    this._buildCover();
    this._buildSpawns();
    this._minimap = renderMinimap(hf, this._sunDir());
    this.stats = { colliders: physics.statics.size, cover: this._cover.length, trees: this.vegetation.placedTrees };

    this._offCfg = bus.on('config:changed', (e) => this._onConfig(e));
    this._offRm = bus.on('physics:staticRemoved', (e) => this._onStaticRemoved(e));
    this._offDes = bus.on('destructible:destroyed', (e) => this.towerCollapse?.onDestroyed(e?.position));
    // el minimapa refleja los derrumbes (puente E, campanario C)
    this._offBr = bus.on('world:bridgeDestroyed', (e) => markCollapse(this._minimap, 'bridge', e?.bounds));
    this._offTw = bus.on('world:towerCollapsed', (e) => { if (e?.phase === 2) markCollapse(this._minimap, 'tower', e?.bounds); });
    this._smokeIds = [];
    this._smokeT = 0;
    this._load('Mundo listo', 0.98);
    bus.emit('world:ready', { colliders: physics.statics.size });
  }

  _sunDir() {
    const s = this.ctx.systems?.render?.sunDirection;
    return s ? [s.x, s.y, s.z] : [-0.5, 0.75, -0.35];
  }

  _onConfig(e) {
    const p = e?.preset || this.ctx.config.preset;
    if (!p || !this.W) return;
    this.grass?.setDensity(p.grassDensity);
    this.nature?.setPreset(p);
    this._applyDetailShadows(p);
    if (p.treeCount !== this._treeCount) {
      this._treeCount = p.treeCount;
      this.vegetation?.dispose();
      this.vegetation = createVegetation(this.W, p);
      this._buildCover();
    }
  }

  /** En baja, los objetos pequeños (sacos, piedras, vallas, molduras…) no proyectan sombra. */
  _applyDetailShadows(p) {
    const on = p.detailShadows !== false;
    for (const root of this.W?.meshes || []) {
      root.traverse?.((m) => {
        if (!m.isMesh || !DETAIL_SHADOW_RE.test(m.name || '')) return;
        if (m.userData.baseCastShadow === undefined) m.userData.baseCastShadow = m.castShadow;
        m.castShadow = m.userData.baseCastShadow && on;
      });
    }
  }

  _onStaticRemoved({ id }) {
    if (!this._cover.length) return;
    this._cover = this._cover.filter((c) => c.colliderId !== id);
  }

  // ───────────── Puntos de cobertura ─────────────
  _buildCover() {
    const { physics } = this.ctx;
    const W = this.W, H = W.H;
    const out = [];
    const trees = [];
    const add = (arr, cx, cz, nx, nz, kind, id, off) => {
      const px = cx + nx * off, pz = cz + nz * off;
      const py = H(px, pz);
      _v.set(px, py + 0.9, pz);
      if (physics.isInsideStatic(_v)) return;
      arr.push({ position: new THREE.Vector3(px, py, pz), normal: new THREE.Vector3(nx, 0, nz), height: kind, colliderId: id });
    };
    for (const c of W.cover) {
      if (!physics.getStatic(c.id)) continue;
      const b = c.box, sx = b.max.x - b.min.x, sz = b.max.z - b.min.z, sy = b.max.y - b.min.y;
      if (sy < 0.55) continue;
      const kind = c.kind || (sy < 1.25 ? 'low' : 'high');
      const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
      const small = sx < 1.6 && sz < 1.6;
      const arr = small && sy > 3 ? trees : out;
      if (small) {
        const o = Math.max(sx, sz) / 2 + 0.7;
        add(arr, cx, cz, 1, 0, kind, c.id, o); add(arr, cx, cz, -1, 0, kind, c.id, o);
        add(arr, cx, cz, 0, 1, kind, c.id, o); add(arr, cx, cz, 0, -1, kind, c.id, o);
      } else if (sx >= sz) {
        const o = sz / 2 + 0.7, n = sx > 5 ? 3 : sx > 2.6 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const ux = cx + (n === 1 ? 0 : (i / (n - 1) - 0.5) * (sx - 1.6));
          add(arr, ux, cz, 0, 1, kind, c.id, o); add(arr, ux, cz, 0, -1, kind, c.id, o);
        }
      } else {
        const o = sx / 2 + 0.7, n = sz > 5 ? 3 : sz > 2.6 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const uz = cz + (n === 1 ? 0 : (i / (n - 1) - 0.5) * (sz - 1.6));
          add(arr, cx, uz, 1, 0, kind, c.id, o); add(arr, cx, uz, -1, 0, kind, c.id, o);
        }
      }
    }
    // Los árboles aportan cobertura omnidireccional, limitados para no inflar la lista
    const keep = Math.min(trees.length, 500);
    const stepT = trees.length / Math.max(1, keep);
    for (let i = 0; i < keep; i++) out.push(trees[Math.floor(i * stepT)]);
    // Limitar la lista para que la IA la consulte rápido (decimación uniforme y determinista)
    if (out.length > COVER_CAP) { const st = out.length / COVER_CAP; const r = []; for (let i = 0; i < COVER_CAP; i++) r.push(out[Math.floor(i * st)]); out.length = 0; out.push(...r); }
    this._cover = out;
  }

  // ───────────── Puntos de reaparición ─────────────
  _buildSpawns() {
    const { physics } = this.ctx;
    const rand = mulberry32(31337);
    for (const team of ['blue', 'red']) {
      const b = layout.BASES[team], dz = team === 'blue' ? -1 : 1;
      const cx = b.x, cz = b.z - dz * 4, pts = [];
      let tries = 0;
      while (pts.length < 16 && tries++ < 600) {
        const a = rand() * Math.PI * 2, r = 4 + rand() * 13;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (Math.abs(x) > 190 || Math.abs(z) > 190) continue;
        const y = this.hf.getHeight(x, z);
        _box.min.set(x - 0.8, y + 0.2, z - 0.8); _box.max.set(x + 0.8, y + 1.9, z + 0.8);
        if (physics.queryBox(_box, []).length) continue;
        if (pts.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 6.25)) continue;
        if (this.hf.slopeAt(x, z) > 0.12) continue;
        pts.push(new THREE.Vector3(x, y + 0.05, z));
      }
      if (!pts.length) pts.push(new THREE.Vector3(cx, this.hf.getHeight(cx, cz) + 0.05, cz));
      this._spawns[team] = pts;
    }
  }

  // ───────────── API pública (contrato §6.2) ─────────────
  /** Puntos de aparición (pies, sobre el terreno) de la base del equipo. */
  getSpawnPoints(team) {
    const list = this._spawns[team] || this._spawns.blue;
    return list.map((p) => p.clone());
  }

  /** Banderas A–G: [{id, name, position}] con la posición sobre el terreno (F y G: ampliación M4). */
  getFlagPositions() {
    return layout.ALL_FLAGS.map((f) => ({ id: f.id, name: f.name, position: new THREE.Vector3(f.x, this.hf.getHeight(f.x, f.z), f.z) }));
  }

  /** [{position, normal /* desde el obstáculo hacia el lado protegido; el enemigo debe estar en -normal *\/, height:'low'|'high', colliderId}] */
  getCoverPoints() { return this._cover; }

  getBounds() { return { minX: -layout.PLAY_X, maxX: layout.PLAY_X, minZ: -layout.PLAY_Z, maxZ: layout.PLAY_Z }; }

  /** Canvas cenital del mapa (mismos límites que getBounds; x→derecha, z→abajo; norte/rojo arriba). */
  getMinimapImage() {
    if (!this._minimap) this._minimap = renderMinimap(this.hf, this._sunDir());
    return this._minimap;
  }

  getHeightAt(x, z) { return this.hf.getHeight(x, z); }

  /** Profundidad del agua del arroyo en (x,z) en metros (0 si está seco). Máx. ~1 m; ~1,5 m en la poza del puente. */
  waterDepthAt(x, z) { return this.hf ? this.hf.waterDepthAt(x, z) : 0; }

  /** Altura de la superficie del agua en (x,z), o null si no hay agua (para salpicaduras). */
  waterSurfaceAt(x, z) { return this.hf ? this.hf.waterSurfaceAt(x, z) : null; }

  update(dt, elapsed) {
    const t = elapsed ?? this.ctx.time.elapsed;
    const w = this.wind;
    const ang = 0.6 + 0.35 * Math.sin(t * 0.045) + 0.12 * Math.sin(t * 0.17);
    w.direction.set(Math.cos(ang), Math.sin(ang));
    w.strength = Math.min(1, Math.max(0.25, 0.58 + 0.2 * Math.sin(t * 0.13) + 0.14 * Math.sin(t * 0.41 + 1.3)));
    this.grass?.update(t, this.ctx.camera, this.ctx.entities?.list);
    this.nature?.update(t, this.ctx.camera, this.ctx.systems?.render?.look);
    updateVegetation(t, w.strength);
    if (this.windmillHub) this.windmillHub.rotation.z += dt * (0.18 + w.strength * 0.55);
    this.masonry?.update(dt);
    this.bridgeCollapse?.update(dt);
    this.towerCollapse?.update(dt);
    this._updateWarSmoke(dt);
    this._cullT = (this._cullT ?? 0) - dt;
    if (this._cullT <= 0 && this.outskirts) {
      this._cullT = 0.25;
      cullOutskirts(this.outskirts, this.ctx.camera, OUTSKIRTS_RANGE[this.ctx.config.quality] ?? 330);
    }
  }

  /** Mantiene las columnas de humo del pueblo (Effects vacía sus emisores al empezar partida o cambiar calidad). */
  _updateWarSmoke(dt) {
    this._smokeT -= dt;
    if (this._smokeT > 0) return;
    this._smokeT = 2;
    const fx = this.ctx.systems?.effects;
    const town = this.W?.warSmoke || [], extra = this.W?.outskirtsSmoke || [];
    const spots = this._smokeSpots ??= [...town, ...extra];
    if (!fx?.ready || !fx.emitters || !spots.length) return;
    const q = this.ctx.config.quality;
    const n = Math.min(town.length, WAR_SMOKE[q] ?? 2);
    const alive = (id) => id && fx.emitters.slots.some((s) => s.active && s.id === id);
    for (let i = 0; i < spots.length; i++) {
      const want = i < town.length ? i < n : q !== 'low'; // el vagón quemado de la estación, salvo en baja
      const id = this._smokeIds[i];
      if (want && !alive(id)) {
        const s = spots[i];
        this._smokeIds[i] = fx.emitters.start('smoke', s.x, s.y, s.z, { duration: Infinity, scale: s.scale, rate: 1.1, tone: 0.05, ambient: true });
      } else if (!want && alive(id)) { fx.emitters.stop(id); this._smokeIds[i] = 0; }
    }
  }
}
