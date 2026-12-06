// Naturaleza "viva" del mundo: agua del arroyo, detalles del suelo y estado de lluvia/humedad del terreno.
// WorldSystem solo la crea, la añade a la escena y llama a update()/setPreset().
import * as THREE from 'three';
import { CreekWater } from './water.js';
import { GroundDebris } from './ground.js';
import { AGING } from './materials.js';

export class Nature {
  /**
   * @param hf Heightfield
   * @param heightTex textura de alturas (makeHeightTexture)
   * @param terrainMat material del terreno (makeTerrainMaterial): se le actualizan uRain/uTime
   */
  constructor(hf, heightTex, terrainMat) {
    const u = terrainMat.userData.uniforms;
    this.terrainUniforms = u;
    this.water = new CreekWater(hf, heightTex);
    AGING.uAgeHeight.value = heightTex; // las fachadas envejecidas miden su altura sobre el suelo con este heightmap
    this.debris = new GroundDebris(heightTex, u.uSplatA.value, u.uSplatB.value, u.uDetail.value);
    this.group = new THREE.Group();
    this.group.name = 'Nature';
    this.group.add(this.water.mesh, this.debris.group);
    this.rain = 0;
    this.aging = AGING; // uniformes del envejecimiento de fachadas (uAgeAmount.value = 0..1)
  }

  setPreset(p) { this.debris.setDensity(p?.grassDensity ?? 0.5); }

  /** look: el de RenderSystem ({rain, night, …}); la lluvia entra y sale de forma gradual (charcos, humedad). */
  update(elapsed, camera, look) {
    const target = look?.rain ? 1 : 0;
    this.rain += (target - this.rain) * 0.02;
    if (Math.abs(target - this.rain) < 0.002) this.rain = target;
    this.terrainUniforms.uRain.value = this.rain;
    this.terrainUniforms.uTime.value = elapsed;
    this.water.update(elapsed, look);
    this.debris.update(camera);
  }

  dispose() { this.water.dispose(); this.debris.dispose(); this.group.removeFromParent(); }
}
