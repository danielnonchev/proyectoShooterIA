// Punto de entrada. Crea el contexto compartido (ctx), inicializa los 9 sistemas y corre el bucle.
import * as THREE from 'three';
import { EventBus } from './core/EventBus.js';
import { Input } from './core/Input.js';
import { Config } from './core/Config.js';
import { PhysicsWorld } from './core/Physics.js';
import { EntityManager } from './core/Entities.js';
import { Combat } from './core/Combat.js';

import RenderSystem from './render/RenderSystem.js';
import WorldSystem from './world/WorldSystem.js';
import PlayerSystem from './player/PlayerSystem.js';
import WeaponSystem from './weapons/WeaponSystem.js';
import EffectsSystem from './effects/EffectsSystem.js';
import AISystem from './ai/AISystem.js';
import AudioSystem from './audio/AudioSystem.js';
import GameSystem from './game/GameSystem.js';
import UISystem from './ui/UISystem.js';
import NetSystem from './net/NetSystem.js';

// Orden de init(): cada sistema puede usar los que se inicializaron antes.
const INIT_ORDER = ['render', 'world', 'player', 'weapons', 'effects', 'ai', 'audio', 'game', 'net', 'ui'];
// Orden de update() cada frame. render.render() se llama siempre al final.
const UPDATE_ORDER = ['game', 'net', 'player', 'weapons', 'ai', 'world', 'effects', 'audio', 'ui'];
// Estos sistemas solo se actualizan cuando ctx.state.mode === 'playing'.
const GAMEPLAY_ONLY = new Set(['player', 'weapons', 'ai', 'effects']);
// En multijugador el mundo no se detiene con el menú de pausa: estos siguen funcionando.
const NET_PAUSE_LIVE = new Set(['weapons', 'ai', 'effects']);

const CLASSES = {
  render: RenderSystem, world: WorldSystem, player: PlayerSystem, weapons: WeaponSystem,
  effects: EffectsSystem, ai: AISystem, audio: AudioSystem, game: GameSystem, ui: UISystem, net: NetSystem,
};

function setLoading(text, progress) {
  const el = document.getElementById('loading-text');
  const bar = document.getElementById('loading-bar-fill');
  if (el) el.textContent = text;
  if (bar && progress != null) bar.style.width = `${Math.round(progress * 100)}%`;
}

async function boot() {
  const container = document.getElementById('game-root');
  const bus = new EventBus();
  const config = new Config(bus);

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  // Resolución interna = densidad de la pantalla (limitada por calidad) × escala del preset × escala dinámica.
  const dyn = { scale: 1, acc: 0, frames: 0, good: 0, ceiling: 1, ceilingTimer: 0 };
  const basePixelRatio = () => {
    const p = config.preset;
    const dpr = Math.min(window.devicePixelRatio || 1, p.maxDevicePixelRatio || 2);
    return dpr * p.pixelRatio * (p.dynamicResolution ? dyn.scale : 1);
  };
  renderer.setPixelRatio(basePixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(config.fov, window.innerWidth / window.innerHeight, 0.05, 1500);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const physics = new PhysicsWorld(bus);
  const entities = new EntityManager(bus);
  physics.entities = entities;

  const ctx = {
    THREE, bus, config, renderer, scene, camera, physics, entities,
    input: new Input(renderer.domElement, bus),
    combat: null,
    systems: {},
    state: { mode: 'loading' },        // 'loading' | 'menu' | 'playing' | 'paused' | 'ended' (lo gestiona GameSystem)
    time: { elapsed: 0, dt: 0, frame: 0 },
    stats: { fps: 0, frameMs: 0 },
    setLoading,
  };
  ctx.combat = new Combat(ctx);
  window.__game = ctx; // depuración / QA

  for (const name of INIT_ORDER) ctx.systems[name] = new CLASSES[name](ctx);

  for (let i = 0; i < INIT_ORDER.length; i++) {
    const name = INIT_ORDER[i];
    setLoading(`Cargando ${name}…`, i / INIT_ORDER.length);
    // Deja pintar la pantalla de carga (con timeout por si la pestaña está oculta y rAF se pausa).
    await new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 50); });
    try {
      await ctx.systems[name].init();
    } catch (err) {
      console.error(`[main] init de "${name}" falló:`, err);
    }
  }
  setLoading('Listo', 1);
  document.getElementById('loading')?.classList.add('hidden');
  if (ctx.state.mode === 'loading') ctx.state.mode = 'menu';
  bus.emit('game:ready', {});

  // Redimensionado
  const onResize = () => {
    const w = container.clientWidth || window.innerWidth || 1;
    const h = container.clientHeight || window.innerHeight || 1;
    renderer.setPixelRatio(basePixelRatio());
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    bus.emit('resize', { width: w, height: h, pixelRatio: renderer.getPixelRatio() });
  };
  window.addEventListener('resize', onResize);
  new ResizeObserver(onResize).observe(container);
  onResize();
  bus.on('config:changed', (e) => {
    if (e.key !== 'quality') return;
    dyn.scale = 1; dyn.ceiling = 1; dyn.acc = 0; dyn.frames = 0; dyn.good = 0;
    onResize();
  });
  ctx.renderScale = () => (config.preset.dynamicResolution ? dyn.scale : 1);

  // Resolución dinámica: si el equipo no llega a ~50 FPS en partida, baja la resolución interna por pasos
  // (nunca por debajo de minRenderScale); si va sobrado durante un rato, la vuelve a subir.
  let lastFrameT = performance.now();
  function updateDynamicResolution() {
    const now = performance.now();
    const real = (now - lastFrameT) / 1000;
    lastFrameT = now;
    const p = config.preset;
    if (!p.dynamicResolution || ctx.state.mode !== 'playing' || document.hidden || real > 0.5) { dyn.acc = 0; dyn.frames = 0; return; }
    dyn.acc += real; dyn.frames++;
    dyn.ceilingTimer = Math.max(0, dyn.ceilingTimer - real);
    if (dyn.ceilingTimer === 0) dyn.ceiling = 1;
    if (dyn.acc < 1.5) return;
    const fps = dyn.frames / dyn.acc;
    dyn.acc = 0; dyn.frames = 0;
    const min = p.minRenderScale || 0.5;
    let next = dyn.scale;
    // Umbrales relativos al objetivo: con el límite a 30 FPS no debe bajar la resolución por ir "lento".
    const target = Math.min(60, frameCap() || 60);
    if (fps < target * 0.78 && dyn.scale > min + 0.001) {
      next = Math.max(min, dyn.scale * (fps < target * 0.58 ? 0.8 : 0.9));
      dyn.ceiling = dyn.scale; dyn.ceilingTimer = 30; dyn.good = 0;    // no volver a esta escala en 30 s
    } else if (fps > target * 0.95) {
      if (++dyn.good >= 3 && dyn.scale < 1) {
        const up = Math.min(1, dyn.scale * 1.1);
        if (up < dyn.ceiling - 0.001) next = up;
        dyn.good = 0;
      }
    } else dyn.good = 0;
    if (Math.abs(next - dyn.scale) > 0.001) { dyn.scale = next; onResize(); }
  }

  // Límite de FPS: el del jugador en partida; 30 en menús y pausa; 20 con la ventana sin foco
  // (30 si hay partida en red, para que el anfitrión no ralentice la simulación). 0 = sin límite.
  let focused = document.hasFocus();
  window.addEventListener('focus', () => { focused = true; });
  window.addEventListener('blur', () => { focused = false; });
  function frameCap() {
    const user = config.fpsLimit || 0;
    const min = (a, b) => (a && b ? Math.min(a, b) : a || b);
    const inNet = !!ctx.net?.inMatch;
    let cap = user;
    if (ctx.state.mode !== 'playing' && !inNet) cap = min(cap, 30);
    if (!focused) cap = min(cap, inNet ? 30 : 20);
    return cap;
  }
  let lastRun = 0;

  // Bucle principal
  const errorCounts = {};
  const clock = new THREE.Clock();
  let fpsAcc = 0, fpsFrames = 0;

  function frame() {
    requestAnimationFrame(frame);
    const t0 = performance.now();
    const cap = frameCap();
    if (cap) {
      const interval = 1000 / cap;
      const since = t0 - lastRun;
      // margen de 1,5 ms para no saltarse frames por el redondeo del refresco del monitor
      if (since < interval - 1.5) return;
      // a tiempo o algo antes: ancla aquí; tarde: conserva el sobrante para no derivar (salvo tirones)
      lastRun = since >= interval && since < interval * 3 ? t0 - (since % interval) : t0;
    } else lastRun = t0;
    const dt = Math.min(clock.getDelta(), 0.05);
    ctx.time.dt = dt;
    ctx.time.elapsed += dt;
    ctx.time.frame++;
    const playing = ctx.state.mode === 'playing';
    const netLive = !playing && ctx.state.mode === 'paused' && !!ctx.net?.inMatch;

    for (const name of UPDATE_ORDER) {
      if (GAMEPLAY_ONLY.has(name) && !playing && !(netLive && NET_PAUSE_LIVE.has(name))) continue;
      const sys = ctx.systems[name];
      try {
        sys.update?.(dt, ctx.time.elapsed);
      } catch (err) {
        errorCounts[name] = (errorCounts[name] || 0) + 1;
        if (errorCounts[name] <= 3) console.error(`[main] update de "${name}" falló:`, err);
      }
    }
    try {
      ctx.systems.render.render(dt, ctx.time.elapsed);
    } catch (err) {
      errorCounts.render = (errorCounts.render || 0) + 1;
      if (errorCounts.render <= 3) console.error('[main] render falló:', err);
    }
    ctx.input.endFrame();
    updateDynamicResolution();

    ctx.stats.frameMs = performance.now() - t0;
    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { ctx.stats.fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  }
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  setLoading(`Error al iniciar: ${err.message}`);
});
