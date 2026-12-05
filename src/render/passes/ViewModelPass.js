// Dibuja la escena del arma en primera persona encima del mundo, limpiando solo la profundidad,
// para que el arma nunca atraviese paredes. No intercambia buffers.
import { Pass } from 'three/addons/postprocessing/Pass.js';

export class ViewModelPass extends Pass {
  constructor(scene, camera, root) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.root = root;
    this.needsSwap = false;
    this.clear = false;
  }

  render(renderer, writeBuffer, readBuffer) {
    if (!this.root || this.root.children.length === 0 || !this.root.visible) return;
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = oldAutoClear;
  }
}
