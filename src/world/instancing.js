// Lotes de instancias: acumulan objetos (con colisionador opcional) y crean un InstancedMesh por lote.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color();

/** AABB de una caja local (w,h,d) centrada en (x, y+cy, z) girada `yaw` alrededor de Y. */
export function aabbFor(x, y, z, yaw, w, h, d, cy = 0) {
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  const hx = (c * w + s * d) / 2, hz = (s * w + c * d) / 2;
  return new THREE.Box3(new THREE.Vector3(x - hx, y + cy - h / 2, z - hz), new THREE.Vector3(x + hx, y + cy + h / 2, z + hz));
}

export class Batch {
  constructor(geometry, material, opts = {}) {
    this.geometry = geometry;
    this.material = material;
    this.items = [];
    this.castShadow = opts.castShadow ?? true;
    this.receiveShadow = opts.receiveShadow ?? true;
    this.name = opts.name || 'batch';
    this.mesh = null;
  }

  /**
   * it: {x,y,z, sx,sy,sz, yaw,pitch,roll, color, collider}
   * collider: {material, destructible, health, size:[w,h,d] (por defecto la escala), cy, userData, cover:'low'|'high'|true}
   */
  add(it) { this.items.push(it); return this.items.length - 1; }

  build(world) {
    const n = this.items.length;
    if (!n) return null;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, n);
    mesh.name = this.name;
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = this.receiveShadow;
    for (let i = 0; i < n; i++) {
      const it = this.items[i];
      _p.set(it.x, it.y, it.z);
      _e.set(it.pitch || 0, it.yaw || 0, it.roll || 0, 'YXZ');
      _q.setFromEuler(_e);
      _s.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
      mesh.setColorAt(i, _c.set(it.color ?? 0xffffff));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    world.scene.add(mesh);
    world.meshes.push(mesh);
    this.mesh = mesh;
    for (let i = 0; i < n; i++) {
      const it = this.items[i];
      const c = it.collider;
      if (!c) continue;
      const size = c.size || [it.sx ?? 1, it.sy ?? 1, it.sz ?? 1];
      const box = aabbFor(it.x, it.y, it.z, it.yaw || 0, size[0], size[1], size[2], c.cy || 0);
      const id = world.physics.addStatic({
        box, material: c.material || 'concrete', destructible: !!c.destructible, health: c.health ?? 100,
        object: null, userData: { instancedMesh: mesh, instanceId: i, ...(c.userData || {}) },
      });
      it.id = id;
      world.colliders.push(id);
      if (c.cover) world.cover.push({ box, id, kind: c.cover === true ? null : c.cover });
    }
    return mesh;
  }
}

/** Registro get-or-create de lotes por clave. */
export class BatchSet {
  constructor() { this.map = new Map(); }
  get(key, makeGeo, material, opts) {
    let b = this.map.get(key);
    if (!b) { b = new Batch(typeof makeGeo === 'function' ? makeGeo() : makeGeo, material, { name: key, ...opts }); this.map.set(key, b); }
    return b;
  }
  buildAll(world) { for (const b of this.map.values()) b.build(world); }
}

/** Escala los UV de una geometría (para materiales con textura repetida sin tocar la textura). */
export function scaleUV(geo, su, sv = su) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}
