// Setos con volumen: núcleo de matas deformado con ruido + tarjetas de hojas en el borde (silueta irregular).
// Una sola malla por variante (núcleo y tarjetas comparten material con alphaTest) → mismo coste en llamadas
// de dibujo que el seto de bloques que sustituye. La textura (hojas) se pinta en un canvas: mitad izquierda opaca
// (follaje denso para el núcleo), mitad derecha cuatro ramilletes recortados sobre transparente (tarjetas).
import * as THREE from 'three';
import { mulberry32, createNoise } from '../core/noise.js';

let _mat = null;

/** Textura atlas de 512×256 (sRGB, con mipmaps). */
function leafTexture() {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rand = mulberry32(4242);
  const leaf = (x, y, s, a, col) => {
    g.save(); g.translate(x, y); g.rotate(a);
    g.fillStyle = col;
    g.beginPath(); g.ellipse(0, 0, s, s * 0.48, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  };
  const green = (l) => `hsl(${78 + rand() * 26}, ${32 + rand() * 22}%, ${l}%)`;
  // ── núcleo: follaje denso y opaco ──
  g.fillStyle = '#26391a';
  g.fillRect(0, 0, 256, H);
  for (let i = 0; i < 4600; i++) {
    const x = rand() * 256, y = rand() * H, s = 2 + rand() * 3.2;
    const l = 15 + rand() * 24 + (i > 3600 ? 10 : 0);
    leaf(x, y, s, rand() * Math.PI, green(l));
  }
  // ── tarjetas: 4 ramilletes de 128×128 ──
  g.clearRect(256, 0, 256, H);
  for (let k = 0; k < 4; k++) {
    const ox = 256 + (k % 2) * 128, oy = Math.floor(k / 2) * 128;
    // ramitas
    g.strokeStyle = 'rgba(70,52,30,1)';
    g.lineWidth = 1.6;
    for (let b = 0; b < 4; b++) {
      g.beginPath(); g.moveTo(ox + 64, oy + 124);
      g.lineTo(ox + 20 + rand() * 88, oy + 14 + rand() * 50); g.stroke();
    }
    for (let i = 0; i < 230; i++) {
      // distribución en abanico desde la base (más hojas arriba): forma de ramillete
      const a = -Math.PI / 2 + (rand() - 0.5) * 2.2, r = Math.sqrt(rand()) * 58;
      const x = ox + 64 + Math.cos(a) * r, y = oy + 120 + Math.sin(a) * r * 1.75;
      if (x < ox + 6 || x > ox + 122 || y < oy + 6 || y > oy + 122) continue;
      leaf(x, y, 3.5 + rand() * 5, rand() * Math.PI, green(16 + rand() * 30));
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** Material compartido de los setos (núcleo + tarjetas). */
export function hedgeMaterial() {
  if (_mat) return _mat;
  _mat = new THREE.MeshStandardMaterial({
    map: leafTexture(), color: 0xc8d8b0, roughness: 0.92, metalness: 0,
    alphaTest: 0.5, side: THREE.FrontSide,
  });
  _mat.name = 'hedge';
  return _mat;
}

/**
 * Geometría de un tramo de seto de 2,4 m (eje X), base en y = 0, ~1,9 m de alto y ~1,1 m de fondo.
 * Los extremos sobresalen 0,15 m para solaparse con el tramo vecino.
 */
export function makeHedgeGeo(seed) {
  const rand = mulberry32(seed);
  const nz = createNoise(seed * 31 + 7);
  const HX = 1.35, HY = 0.9, HZ = 0.55, CY = 0.92;
  // ── núcleo: esfera "cuadrada" (superelipsoide) con bultos de ruido ──
  const sph = new THREE.SphereGeometry(1, 22, 12);
  const sp = sph.attributes.position;
  const shape = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  const P = [], N = [];
  for (let i = 0; i < sp.count; i++) {
    let x = shape(sp.getX(i), 0.55), y = shape(sp.getY(i), 0.7), z = shape(sp.getZ(i), 0.6);
    let px = x * HX, py = y * HY + CY, pz = z * HZ;
    // bultos grandes (matas) y pequeños (ramas); la base se mantiene recta
    const up = Math.min(1, Math.max(0, (py - 0.15) / 0.6));
    const n1 = nz.noise3D(px * 1.4, py * 1.4, pz * 1.4), n2 = nz.noise3D(px * 4.1 + 9, py * 4.1, pz * 4.1);
    const d = (0.16 * n1 + 0.06 * n2) * up;
    const l = Math.hypot(x, y * 1.2, z) || 1;
    px += (x / l) * d * 1.1; py += (y / l) * d; pz += (z / l) * d;
    if (py < 0) py = 0;
    // copa algo irregular en altura a lo largo del seto
    if (y > 0) py += 0.12 * nz.noise3D(px * 0.9, 5.3, 1.7) * y;
    P.push(px, py, pz);
  }
  const idx = sph.index.array;
  const pos = [], uv = [], nor = [];
  // normales: tras deformar, recalcular sobre la malla indexada
  const tmp = new THREE.BufferGeometry();
  tmp.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  tmp.setIndex(Array.from(idx));
  tmp.computeVertexNormals();
  const tn = tmp.attributes.normal;
  for (let i = 0; i < tn.count; i++) N.push(tn.getX(i), tn.getY(i), tn.getZ(i));
  // UV planares en la mitad izquierda del atlas (0,02..0,48): proyección según la normal dominante
  const uvOf = (k) => {
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2], ny = Math.abs(N[k * 3 + 1]);
    const a = (x + HX + 0.3) / (2 * HX + 0.6);
    const b = ny > 0.75 ? (z + HZ + 0.3) / (2 * HZ + 0.6) : y / 2.1;
    return [0.02 + 0.46 * Math.min(1, Math.max(0, a)), 0.02 + 0.96 * Math.min(1, Math.max(0, b))];
  };
  for (let t = 0; t < idx.length; t++) {
    const k = idx[t];
    pos.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]);
    nor.push(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]);
    uv.push(...uvOf(k));
  }
  sph.dispose(); tmp.dispose();

  // ── tarjetas de hojas: ramilletes que asoman del borde (sobre todo en la copa y los costados) ──
  const nCards = 30;
  const vtx = P.length / 3;
  for (let c = 0; c < nCards; c++) {
    // vértice del núcleo por encima de 0,35 m, preferiblemente en la copa
    let k = 0;
    for (let t = 0; t < 12; t++) { k = Math.floor(rand() * vtx); if (P[k * 3 + 1] > 0.35 + rand() * 0.6) break; }
    const ox = P[k * 3], oy = P[k * 3 + 1], oz = P[k * 3 + 2];
    const nx = N[k * 3], ny = N[k * 3 + 1], nzn = N[k * 3 + 2];
    const s = 0.42 + rand() * 0.3;
    // la tarjeta "crece" hacia fuera: base dentro de la mata, punta fuera (eje = normal inclinada hacia arriba)
    let ax = nx, ay = ny + 0.5, az = nzn;
    const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
    // eje lateral: perpendicular al eje y aleatorio alrededor
    const r = rand() * Math.PI * 2;
    let lx = Math.cos(r), ly = 0.2 * Math.sin(r * 3), lz = Math.sin(r);
    const dp = lx * ax + ly * ay + lz * az; lx -= dp * ax; ly -= dp * ay; lz -= dp * az;
    const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
    const bx = ox - ax * s * 0.35, by = oy - ay * s * 0.35, bz = oz - az * s * 0.35;
    const w = s * 0.55;
    const corners = [
      [bx - lx * w, by - ly * w, bz - lz * w], [bx + lx * w, by + ly * w, bz + lz * w],
      [bx + lx * w + ax * s, by + ly * w + ay * s, bz + lz * w + az * s], [bx - lx * w + ax * s, by - ly * w + ay * s, bz - lz * w + az * s],
    ];
    // ramillete q: columna q%2, fila q/2 del canvas (y hacia abajo; la textura se invierte: v = 1 - y/256).
    // La base del ramillete está abajo en el canvas → esquinas 0/1 (base) con vBase, 2/3 (punta) con vTip.
    const q = Math.floor(rand() * 4), qy = Math.floor(q / 2) * 128;
    const u0 = 0.5 + (q % 2) * 0.25 + 0.004, u1 = u0 + 0.242;
    const vBase = 1 - (qy + 128) / 256 + 0.008, vTip = 1 - qy / 256 - 0.008;
    const U2 = [[u0, vBase], [u1, vBase], [u1, vTip], [u0, vTip]];
    // dos caras con la misma normal (hacia fuera de la mata): material de una cara y sin caras negras al dorso
    const tri = [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2];
    for (const j of tri) {
      pos.push(...corners[j]);
      nor.push(nx * 0.7, ny * 0.7 + 0.3, nzn * 0.7);
      uv.push(...U2[j]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}
