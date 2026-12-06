// Decals: agujeros de bala / sangre / hollín (un InstancedMesh con atlas, orientados a la normal)
// y quemaduras de explosión en el suelo (pool de mallas subdivididas que se adaptan al terreno).
//  - Anillo circular con límite preset.maxDecals; los más viejos se desvanecen antes de reciclarse.
//  - Si un estático destructible desaparece, sus decals se ocultan.
import * as THREE from 'three';
import { GRID, D } from './textures.js';

const _q = new THREE.Quaternion();
const _qz = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _n = new THREE.Vector3();
const _t = new THREE.Vector3();
const _b = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

const FADE_FRACTION = 0.12;

// Celda de decal por superficie
const SURFACE_DECAL = {
  concrete: [D.CONCRETE0, D.CONCRETE1], asphalt: [D.ROCK], rock: [D.ROCK], brick: [D.BRICK],
  metal: [D.METAL], wood: [D.WOOD], grass: [D.EARTH], dirt: [D.EARTH], mud: [D.EARTH], sand: [D.EARTH],
  sandbag: [D.SANDBAG], plaster: [D.PLASTER], stone: [D.STONE],
};
const SURFACE_SIZE = {
  concrete: 0.17, asphalt: 0.13, rock: 0.15, brick: 0.18, metal: 0.09, wood: 0.13,
  grass: 0.2, dirt: 0.22, mud: 0.24, sand: 0.24, sandbag: 0.13, plaster: 0.34, stone: 0.24,
};
// Superficies duras donde un impacto rasante deja un surco de rebote en vez de un agujero
const RICOCHET = { metal: 0.55, stone: 0.5, rock: 0.5, concrete: 0.4, asphalt: 0.35 };

export class DecalSystem {
  constructor(ctx, atlas, scorchTex, capacity = 400, scorchCount = 16) {
    this.ctx = ctx;
    this.capacity = capacity;
    this.limit = capacity;
    this.head = 0;
    this.used = 0;
    this.base = new Float32Array(capacity);       // opacidad base de cada ranura
    this.collider = new Int32Array(capacity).fill(-1);

    const geo = new THREE.PlaneGeometry(1, 1);
    this.aUV = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aOpacity = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.aUV.setUsage(THREE.DynamicDrawUsage);
    this.aOpacity.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iUV', this.aUV);
    geo.setAttribute('iOpacity', this.aOpacity);

    const mat = new THREE.MeshStandardMaterial({
      map: atlas, transparent: true, depthWrite: false, roughness: 0.85, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 iUV;\nattribute float iOpacity;\nvarying float vDecalOpacity;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv = uv * iUV.zw + iUV.xy;\n#endif\nvDecalOpacity = iOpacity;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vDecalOpacity;')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vDecalOpacity;');
    };
    mat.customProgramCacheKey = () => 'fx-decal-v1';
    this.material = mat;
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'fx-decals';
    // matrices a escala 0
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, _m);

    // ── Quemaduras en el suelo ──
    this.scorches = [];
    this.scorchHead = 0;
    this.scorchGroup = new THREE.Group();
    this.scorchGroup.name = 'fx-scorches';
    const segs = 10;
    for (let i = 0; i < scorchCount; i++) {
      const g = new THREE.PlaneGeometry(1, 1, segs, segs);
      g.rotateX(-Math.PI / 2);
      g.getAttribute('position').setUsage(THREE.DynamicDrawUsage);
      const m = new THREE.MeshStandardMaterial({
        map: scorchTex, transparent: true, depthWrite: false, roughness: 1, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, opacity: 0,
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.visible = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      mesh.matrixAutoUpdate = false;
      this.scorchGroup.add(mesh);
      this.scorches.push({ mesh, age: 0, life: 0, opacity: 0, segs });
    }
  }

  addToScene(scene) { scene.add(this.mesh, this.scorchGroup); }

  setLimit(n) {
    const lim = Math.max(16, Math.min(this.capacity, n | 0));
    if (lim === this.limit) return;
    this.limit = lim;
    this._reset();
  }

  // Reinicia el anillo (más simple y seguro que compactar)
  _reset() {
    this.head = 0; this.used = 0;
    this.base.fill(0); this.collider.fill(-1);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < this.capacity; i++) { this.mesh.setMatrixAt(i, _m); this.aOpacity.array[i] = 0; }
    this.mesh.count = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aOpacity.needsUpdate = true;
  }

  /** Agujero de bala según la superficie. */
  addBulletHole(point, normal, surface, colliderId = -1, direction = null) {
    // Impacto muy rasante en superficie dura: rozadura alargada orientada con la bala
    const rico = direction && RICOCHET[surface];
    if (rico) {
      const c = Math.abs(direction.x * normal.x + direction.y * normal.y + direction.z * normal.z);
      if (c < rico * 0.5) {
        this.add(point, normal, D.SCRATCH, (SURFACE_SIZE[surface] || 0.15) * (2.4 + Math.random() * 1.2), colliderId, 0.95, direction);
        return;
      }
    }
    const cells = SURFACE_DECAL[surface] || SURFACE_DECAL.concrete;
    const cell = cells[(Math.random() * cells.length) | 0];
    const size = (SURFACE_SIZE[surface] || 0.15) * (0.8 + Math.random() * 0.45);
    this.add(point, normal, cell, size, colliderId, 1);
  }

  /** Decal genérico. cell = índice del atlas, size en metros. */
  add(point, normal, cell, size, colliderId = -1, opacity = 1, alignDir = null) {
    const i = this.head;
    _n.copy(normal);
    if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0); else _n.normalize();
    _q.setFromUnitVectors(Z, _n);
    _qz.setFromAxisAngle(Z, Math.random() * Math.PI * 2);
    if (alignDir) {
      // eje X local del decal = dirección de la bala proyectada sobre la superficie
      _t.copy(alignDir).addScaledVector(_n, -alignDir.dot(_n));
      if (_t.lengthSq() > 1e-6) {
        _t.normalize(); _b.crossVectors(_n, _t);
        _m.makeBasis(_t, _b, _n); _q.setFromRotationMatrix(_m);
        _qz.identity();
      }
    }
    _q.multiply(_qz);
    _p.copy(point).addScaledVector(_n, 0.012);
    _s.set(size, size, 1);
    _m.compose(_p, _q, _s);
    this.mesh.setMatrixAt(i, _m);
    const cx = cell % GRID, cy = Math.floor(cell / GRID);
    const uv = this.aUV.array;
    uv[i * 4] = cx / GRID; uv[i * 4 + 1] = 1 - (cy + 1) / GRID; uv[i * 4 + 2] = 1 / GRID; uv[i * 4 + 3] = 1 / GRID;
    this.base[i] = opacity;
    this.collider[i] = colliderId;
    this.head = (this.head + 1) % this.limit;
    if (this.used < this.limit) this.used++;
    this.mesh.count = this.used;
    this._refreshFades(i);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aUV.needsUpdate = true;
  }

  _refreshFades(newest) {
    const op = this.aOpacity.array;
    op[newest] = this.base[newest];
    if (this.used < this.limit * (1 - FADE_FRACTION)) { this.aOpacity.needsUpdate = true; return; }
    // Las ranuras más viejas (a partir de head) se desvanecen gradualmente
    const k = Math.max(1, Math.floor(this.limit * FADE_FRACTION));
    for (let j = 0; j <= k; j++) {
      const slot = (this.head + j) % this.limit;
      if (slot === newest) continue;
      op[slot] = this.base[slot] * Math.min(1, j / k);
    }
    this.aOpacity.needsUpdate = true;
  }

  /** Oculta los decals pegados a un estático que ya no existe. */
  removeByCollider(id) {
    if (id == null || id < 0) return;
    let any = false;
    for (let i = 0; i < this.limit; i++) {
      if (this.collider[i] === id) {
        this.base[i] = 0; this.aOpacity.array[i] = 0; this.collider[i] = -1; any = true;
      }
    }
    if (any) this.aOpacity.needsUpdate = true;
  }

  /**
   * Quemadura de explosión. Se adapta al terreno (o queda plana sobre un techo/caja si flatY != null).
   */
  addScorch(x, z, radius, flatY = null, life = 150) {
    const physics = this.ctx.physics;
    const s = this.scorches[this.scorchHead];
    this.scorchHead = (this.scorchHead + 1) % this.scorches.length;
    const pos = s.mesh.geometry.getAttribute('position');
    const arr = pos.array;
    const n = s.segs + 1;
    const ang = Math.random() * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const k = (iz * n + ix) * 3;
        const u = (ix / s.segs - 0.5) * 2 * radius, v = (iz / s.segs - 0.5) * 2 * radius;
        const wx = x + u * ca - v * sa, wz = z + u * sa + v * ca;
        arr[k] = wx; arr[k + 2] = wz;
        arr[k + 1] = (flatY != null ? flatY : physics.getHeightAt(wx, wz)) + 0.04;
      }
    }
    pos.needsUpdate = true;
    s.mesh.geometry.computeBoundingSphere();
    s.mesh.geometry.computeVertexNormals();
    s.age = 0; s.life = life; s.opacity = 0.95;
    s.mesh.material.opacity = s.opacity;
    s.mesh.visible = true;
  }

  update(dt) {
    for (const s of this.scorches) {
      if (!s.mesh.visible) continue;
      s.age += dt;
      const fadeStart = s.life * 0.8;
      if (s.age > fadeStart) {
        const k = 1 - (s.age - fadeStart) / (s.life - fadeStart);
        if (k <= 0) { s.mesh.visible = false; continue; }
        s.mesh.material.opacity = s.opacity * k;
      }
    }
  }

  clear() {
    this._reset();
    for (const s of this.scorches) s.mesh.visible = false;
  }
}
