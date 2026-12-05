# FRENTE DE ACERO — Arquitectura y contrato entre agentes

Shooter militar en primera persona, original, para navegador. **Three.js 0.170 + Vite 6**, JavaScript (ES modules), sin TypeScript.
Objetivo visual: **lo más realista posible en WebGL**, con iluminación física (PBR), sombras, post-procesado cinematográfico, destrucción y mucha atmósfera bélica.

> **Regla de oro:** todos los gráficos y sonidos se generan **por código** (geometría, texturas en canvas o shaders y audio con Web Audio). No se descargan modelos, texturas ni sonidos externos. El juego es **original**: no uses nombres, logos, mapas, personajes ni sonidos de juegos comerciales.

Arranque: `npm run dev` → http://localhost:5173. El objeto de contexto queda en `window.__game` para depurar.

---

## 1. Propiedad de archivos (IMPORTANTE)

Cada agente **solo crea y modifica archivos dentro de su carpeta**. Nadie toca la carpeta de otro.

| Agente | Carpeta | Archivo de entrada (export default class) |
|---|---|---|
| Arquitecto | `index.html`, `src/main.js`, `src/core/*`, `package.json` | — |
| 1 · Render | `src/render/` | `RenderSystem.js` |
| 2 · Mundo | `src/world/` | `WorldSystem.js` |
| 3 · Jugador | `src/player/` | `PlayerSystem.js` |
| 4 · Armas | `src/weapons/` | `WeaponSystem.js` |
| 5 · Efectos | `src/effects/` | `EffectsSystem.js` |
| 6 · IA | `src/ai/` | `AISystem.js` |
| 7 · Audio | `src/audio/` | `AudioSystem.js` |
| 8 · Juego + UI | `src/game/` **y** `src/ui/` | `GameSystem.js`, `UISystem.js` |

- Cada carpeta tiene ahora mismo un **STUB** funcional. Reemplázalo y **mantén la API pública** descrita en §6 (puedes añadir métodos).
- Puedes crear todos los archivos que quieras dentro de tu carpeta (`src/world/terrain.js`, `src/world/shaders/grass.js`...).
- **No instales paquetes npm.** Solo existe `three` (incluye `three/addons/...`, p. ej. `three/addons/postprocessing/EffectComposer.js`).
- Si necesitas un cambio en `src/core/` o en `main.js`, **no lo hagas**: anótalo en tu informe final.
- Utilidades compartidas de solo lectura: `src/core/noise.js` (`createNoise(seed)` → `{noise2D, noise3D}`, `fbm2`, `ridged2`, `mulberry32`).
- CSS: el agente de UI importa su CSS desde JS (`import './hud.css'`). Los demás no deberían necesitar CSS.

## 2. Convenciones

- Unidades: **metros, segundos, radianes**. Eje **Y hacia arriba**. La cámara mira hacia **-Z** en espacio local.
- Mapa: cuadrado de `config.mapSize` = 400 m, de **-200 a +200** en X y Z. Equipo **azul (jugador) al sur (z ≈ +170)** y **rojo al norte (z ≈ -170)**.
- `entity.position` = posición de los **pies**. Altura de los ojos ≈ 1,65 m de pie.
- Equipos: `'blue'` (Coalición del Norte, el del jugador) y `'red'` (Legión Carmesí). Nombres y colores en `ctx.config.teams`.
- Materiales: usa `MeshStandardMaterial` / `MeshPhysicalMaterial` (PBR) para que la iluminación y el `scene.environment` de Render funcionen. Pon `castShadow` y `receiveShadow` donde corresponda.
- Superficies (para física, impactos y sonido): `'grass' | 'dirt' | 'mud' | 'sand' | 'rock' | 'asphalt' | 'concrete' | 'brick' | 'wood' | 'metal' | 'sandbag' | 'flesh'`.
- **Rendimiento ante todo:** `InstancedMesh` para todo lo repetido, geometrías y materiales compartidos, pools de objetos (no hagas `new` en el bucle caliente), nada de `scene.add`/`remove` masivo por frame. Objetivo: **60 FPS en calidad 'high'** en una GPU media.
- Respeta `ctx.config.preset` (calidad) y escucha `config:changed` cuando tenga sentido.
- Código y comentarios: se permite español o inglés; **todo el texto visible para el jugador va en español**.

## 3. Ciclo de vida y bucle principal (`src/main.js`)

```js
const sys = new XxxSystem(ctx);   // constructor: NO toques otros sistemas aquí
await sys.init();                 // async permitido. Puedes usar sistemas que se inicializaron ANTES
sys.update(dt, elapsed);          // cada frame (dt limitado a 0,05 s)
```

- **Orden de `init()`:** render → world → player → weapons → effects → ai → audio → game → ui
- **Orden de `update()`:** game → player → weapons → ai → world → effects → audio → ui → **`render.render(dt, elapsed)`**
- `player`, `weapons`, `ai` y `effects` **solo** reciben `update()` cuando `ctx.state.mode === 'playing'`. Los demás siempre.
- `ctx.state.mode`: `'loading' | 'menu' | 'playing' | 'paused' | 'ended'`. **Solo GameSystem lo cambia**, con `game.setMode(mode)`, que emite `game:mode`.
- Los errores en `update()` se capturan y se registran (máximo 3 por sistema), así que un fallo no tumba el juego. Aun así, no debe haber errores.

## 4. Contexto compartido `ctx`

```js
ctx = {
  THREE, bus, config, renderer, scene, camera, physics, entities, input, combat,
  systems: { render, world, player, weapons, effects, ai, audio, game, ui },
  state: { mode },
  time: { elapsed, dt, frame },
  stats: { fps, frameMs },
  setLoading(text, progress0a1),
}
```

### `ctx.renderer` (WebGLRenderer)
Lo crea main.js: sin antialias nativo (el AA va en post-procesado), `outputColorSpace = SRGB` y shadowMap PCFSoft activado. Render ajusta el resto (tone mapping, exposición, tipo de sombras...). Main gestiona el `setSize` y el pixelRatio, y emite `resize`.

### `ctx.camera` (PerspectiveCamera)
Tiene fov = `config.fov`, near 0,05, far 1500, `rotation.order = 'YXZ'` y está añadida a la escena. **Solo PlayerSystem** mueve y rota la cámara (y cambia `fov` y `near`/`far` si lo necesita).

### `ctx.input` (`src/core/Input.js`)
- `isDown(code)`, `pressed(code)`, `released(code)`: teclas por `KeyboardEvent.code`.
- `mouseDown(b)`, `mousePressed(b)`, `mouseReleased(b)`: 0 = izquierdo, 2 = derecho. Los botones solo se registran con el puntero bloqueado.
- `consumeMouseDelta()` → `{dx, dy}`: **lo consume SOLO PlayerSystem**.
- `consumeWheel()`: **lo consume SOLO WeaponSystem**.
- `pointerLocked`, `requestPointerLock()`, `exitPointerLock()`. Al cambiar el bloqueo se emite `input:pointerlock {locked}`.

**Mapa de controles (fijo):**
| Acción | Tecla | Sistema |
|---|---|---|
| Moverse | W A S D | Jugador |
| Correr | Shift izq. | Jugador |
| Saltar / saltar obstáculo | Espacio | Jugador |
| Agacharse (alterna) | C o Ctrl izq. | Jugador |
| Tumbarse (alterna) | Z | Jugador |
| Asomarse izq./der. | Q / E | Jugador |
| Disparar | Clic izq. | Armas |
| Apuntar (ADS) | Clic der. (mantener) | Armas |
| Recargar | R | Armas |
| Cambiar arma | 1 2 3 4 / rueda | Armas |
| Granada | G | Armas |
| Cambiar modo de disparo | B | Armas |
| Marcador / tabla | Tab | UI |
| Pausa | Esc (libera el puntero) | Juego / UI |

### `ctx.physics` (`src/core/Physics.js`)
- **Terreno:** `setHeightProvider(fn(x,z)→y, maxHeight)`, `getHeightAt(x,z)`, `getNormalAt(x,z)`, `setSurfaceProvider(fn)`, `getSurfaceAt(x,z)`, `setBounds()`, `clampToBounds(pos)`, `bounds`.
- **Estáticos (AABB en rejilla espacial):** `addStatic({box, material, destructible, health, object, userData}) → id`, `removeStatic(id)` (emite `physics:staticRemoved`), `updateStatic(id, box)`, `getStatic(id)`, `queryBox(box)`, `querySphere(center, r)`, `isInsideStatic(p)`.
  - Un colisionador es `{ id, box: Box3, material, destructible, health, object, userData }`.
  - Las geometrías complejas se aproximan con varias cajas. Un edificio = varias cajas (paredes, suelos, techo), con huecos en puertas y ventanas.
- **Raycast:** `raycast(origin, dirNormalizada, maxDist, {terrain, statics, entities, ignore, filter})` → `null | {distance, point, normal, type:'terrain'|'static'|'entity', surface, collider?, entity?, headshot?, object?}`. También `lineOfSight(a, b)` (sin entidades).
- **Personajes:** `resolveCylinder(posPies, radio, altura, stepHeight)` empuja fuera de los estáticos (con deslizamiento) y devuelve `{collided, normal}`. Además `getGroundHeight(x, z, fromY, radio)` (terreno o techo de caja pisable) y `getCeilingHeight(x, z, fromY, radio)`.
- `physics.gravity = -9.81`.

### `ctx.entities` (`src/core/Entities.js`)
Registro de combatientes (jugador + soldados IA). Tiene `add(e)`, `remove(e)`, `all()`, `player`, `query({team, notTeam, alive, center, radius, exclude})` y `nearest(center, q)`.

**Interfaz de entidad** (jugador y soldados la cumplen):
```js
{ id, team, isPlayer, name,
  position: Vector3 /* pies */, velocity: Vector3, radius /* 0.35 */, height /* 1.8 / 1.2 agachado / 0.5 tumbado */,
  health, maxHealth, alive, object3D /* malla o null para el jugador */,
  getEyePosition(target) -> Vector3,
  onDamaged?(info), onKilled?(info),
  raycast?(origin, dir, maxDist) -> {distance, point, normal, headshot} | null }
```
El raycast por defecto trata la entidad como un cilindro vertical más una esfera de cabeza en la parte superior (headshot). Si la entidad está tumbada, el soldado de IA debería implementar su propio `raycast`.

### `ctx.combat` (`src/core/Combat.js`)
- **Todo el daño pasa por `combat.damage(target, info)`**, con `info = {amount, source, team, weapon, type:'bullet'|'explosion'|'melee'|'fall'|'environment', point, direction, headshot}`. Este método resta vida, llama a `onDamaged`/`onKilled`, pone `alive = false` y emite `entity:damaged` y `entity:killed`. Respeta `config.friendlyFire` (desactivado, salvo el daño a uno mismo).
- **Explosiones:** cualquier sistema emite `bus.emit('explosion', {...})` y Combat aplica el **daño radial** automáticamente (con reducción si hay cobertura). Effects pinta la explosión y destruye estructuras. Audio la suena.

## 5. Catálogo de eventos (`ctx.bus`)

`bus.on(evt, fn) → unsubscribe`, `bus.once`, `bus.emit(evt, data)`. **No inventes eventos con nombres ya usados aquí con otro significado.** Si necesitas uno nuevo, ponle el prefijo de tu sistema y documéntalo en tu informe.

| Evento | Datos | Lo emite | Lo escuchan (típico) |
|---|---|---|---|
| `game:ready` | `{}` | main | todos |
| `game:mode` | `{mode, prev}` | game | todos |
| `game:matchStart` | `{}` | game | ai, audio, ui, player |
| `game:matchEnd` | `{winner, tickets}` | game | ui, audio, ai |
| `game:tickets` | `{blue, red}` | game | ui |
| `flag:progress` | `{id, owner, capturingTeam, progress(-1..1)}` | game | ui, ai |
| `flag:captured` | `{id, name, team, prevOwner}` | game | ui, audio, ai |
| `resize` | `{width, height, pixelRatio}` | main | render, ui |
| `config:changed` | `{key, value?, quality, preset}` | config | render, world, effects, audio, player |
| `input:pointerlock` | `{locked}` | input | game, ui |
| `player:spawn` | `{position}` | player | ui, weapons, audio |
| `player:death` | `{killer}` | player | game, ui, weapons |
| `player:respawnRequest` | `{spawnId?}` | ui | game |
| `player:step` | `{position, surface, speed, sprinting, crouched}` | player | audio |
| `player:land` | `{position, surface, impactSpeed}` | player | audio, effects |
| `player:stance` | `{stance:'stand'\|'crouch'\|'prone'}` | player | weapons, ui |
| `player:ads` | `{active, zoom, scope}` (`zoom` = multiplicador de aumento, p. ej. 1.3 / 8; `scope: true` = mira telescópica, la UI dibuja la máscara del visor y weapons oculta el arma) | weapons | player (FOV), render (DOF), ui (retícula / visor) |
| `weapon:fire` | `{weapon, origin, direction, owner, team, isPlayer, suppressed, muzzlePosition?}` | weapons | audio, effects, ai (oír disparos), ui |
| `weapon:reload` | `{weapon, owner, isPlayer, duration}` | weapons | audio, ui |
| `weapon:switch` | `{weapon, slot}` | weapons | audio, ui |
| `weapon:ammo` | `{weapon, mag, magSize, reserve, fireMode}` | weapons | ui |
| `weapon:dryfire` | `{weapon}` | weapons | audio |
| `bullet:impact` | `{point, normal, surface, type, collider, entity, object, direction, owner, weapon}` | weapons | effects (decal, chispas, polvo, sangre), audio |
| `bullet:flyby` | `{position, owner}` | weapons | audio, player (supresión) |
| `grenade:throw` | `{position, owner}` | weapons | audio |
| `explosion` | `{position, radius, damage, source, team, weapon, size:'small'\|'medium'\|'large'}` | weapons (granadas), effects (barriles, artillería) | **combat (daño)**, effects (visual + destrucción), audio, player (sacudida, pitido) |
| `destructible:destroyed` | `{id, position, size:Vector3, material}` | effects | audio, ai (invalidar coberturas) |
| `physics:staticRemoved` | `{id, collider}` | physics | ai, world |
| `entity:added` / `entity:removed` | `{entity}` | entities | ui (minimapa) |
| `entity:damaged` | `{target, amount, source, team, weapon, type, point, direction, headshot}` | combat | ui (indicador de daño, hitmarker), audio, effects, ai |
| `entity:killed` | `{victim, killer, weapon, headshot, type, point, direction}` | combat | game (tickets/puntos), ui (killfeed), ai, audio |
| `ai:spotted` | `{spotter, target}` | ai | ui (marcar enemigo en el minimapa) |
| `ai:callout` | `{soldier, text, kind}` | ai | audio (voces sintetizadas, opcional), ui |
| `score:event` | `{text, points}` | game | ui (+100 ELIMINACIÓN) |
| `grenade:bounce` | `{position, speed, surface}` | weapons | audio |
| `ai:respawn` | `{soldier, position}` | ai | ui, game |
| `world:ready` | `{colliders}` | world | — |
| `effects:distantArtillery` | `{position, distance}` | effects | audio (cañonazo lejano) |

## 6. API pública de cada sistema (contrato)

Los demás agentes **pueden llamar a estos métodos** con `ctx.systems.X`. Haz que existan siempre, aunque internamente cambien.

### 1 · `render` (RenderSystem)
- `render(dt, elapsed)`: dibuja el frame (composer de post-procesado).
- `sun`: DirectionalLight principal. `sunDirection`: Vector3 normalizado hacia el sol.
- `viewModelRoot`: Group en **espacio de cámara** (x derecha, y arriba, -z adelante). Lo que se añada aquí se dibuja **encima del mundo** (sin atravesar paredes), con su propia iluminación coherente con el sol y el entorno. Lo usa Weapons para el arma en primera persona.
- `setDOF({enabled, focusDistance, aperture})`: lo usa la mira (ADS).
- `addCameraImpulse()` **no** es de render (la sacudida es del jugador).
- `setPostEffect(name, value)`: genérico para efectos de pantalla de otros sistemas: `'damageVignette'` 0..1, `'suppression'` 0..1 (desenfoque y desaturación), `'flash'` 0..1 (destello de explosión cercana), `'underwater'` (no usado).
- `getEnvironment()`: textura PMREM del cielo (también asignada a `scene.environment`).
- Gestiona el cielo, la niebla (`scene.fog`), las luces globales y la sombra del sol que **sigue a la cámara**, además de `config:changed` y `resize`.

### 2 · `world` (WorldSystem)
- Registra en `physics` la altura, la superficie, los límites y **todos los colisionadores estáticos**.
- `getSpawnPoints(team)` → `Vector3[]` (base de cada equipo, sobre el terreno).
- `getFlagPositions()` → `[{id:'A'..'E', name, position:Vector3}]`, de 3 a 5 puntos de control con nombres en español.
- `getCoverPoints()` → `[{position:Vector3, normal:Vector3 /*hacia donde protege*/, height:'low'|'high', colliderId}]`, para la IA.
- `getBounds()` → `{minX, maxX, minZ, maxZ}`.
- `getMinimapImage()` → `HTMLCanvasElement` (vista cenital de 512×512 del mapa, para la UI).
- `wind`: `{direction:Vector2, strength}` (hierba, árboles, humo).
- Los muros, vallas, casetas y barriles destructibles se registran con `destructible: true`, su `object` (malla o instancia) y `material`. **Quien destruye es Effects.**
  - Para que Effects pueda ocultar algo instanciado: `userData: { instancedMesh, instanceId }`, o bien `object` es una malla independiente.

### 3 · `player` (PlayerSystem)
- `entity`: la entidad del jugador (en `ctx.entities`, `isPlayer: true`, team `'blue'`).
- `spawn(position)`, `yaw`, `pitch`, `stance` (`'stand'|'crouch'|'prone'`), `isSprinting`, `isADS`, `grounded`, `velocity`.
- `addRecoil(pitchRad, yawRad)`: la llama Weapons al disparar (el retroceso se recupera suavemente).
- `addCameraShake(intensity0a1, duration)`: la llaman Effects y Weapons.
- `getAimRay()` → `{origin, direction}` (centro de pantalla con el lean aplicado).
- `canShoot()` → false si corre, está muerto o en transición de postura.
- Mueve la cámara cada frame: posición de los ojos con balanceo al andar, lean, postura y FOV (normal o ADS, según `player:ads`).
- Escucha `explosion` (sacudida según distancia), `bullet:flyby` y `entity:damaged` sobre sí mismo (supresión y viñeta vía `render.setPostEffect`).
- Al morir, emite `player:death` y deja la cámara en modo muerte. GameSystem decide cuándo llamar a `spawn()`.

### 4 · `weapons` (WeaponSystem)
- `fireBullet({origin, direction, owner, team, damage, weapon, speed=850, gravity=true, spread=0, tracer=true, maxDistance})`: **balística compartida** por jugador e IA (proyectil con velocidad y caída, raycast por segmentos, daño vía `combat.damage`, `bullet:impact`, trazadoras y `bullet:flyby` cerca del jugador).
- `throwGrenade({origin, velocity, owner, team, fuse=3.5})`: rebota y emite `explosion` al detonar.
- `getCurrentWeapon()` → `{id, name, mag, magSize, reserve, fireMode, slot}`. `getLoadout()`.
- `resetLoadout()`: munición completa (al reaparecer).
- Arma en primera persona dentro de `render.viewModelRoot`: modelos procedurales detallados, ADS, retroceso visual, balanceo, recarga animada, fogonazo con luz y casquillos.
- Emite `player:ads`, `weapon:*`, `bullet:*` y `grenade:throw`.

### 5 · `effects` (EffectsSystem)
- Escucha `bullet:impact`, `explosion`, `weapon:fire` (solo fogonazo y trazadoras de terceros si Weapons no las pinta) y `entity:damaged`/`entity:killed` (sangre).
- `spawnImpact(point, normal, surface)`, `spawnBlood(point, direction)`, `spawnExplosionVisual(position, size)`, `spawnSmoke(position, opts)`, `spawnFire(position, opts)`, `spawnMuzzleFlash(position, direction, scale)`, `spawnTracer(from, to)`.
- **Destrucción:** con `explosion`, busca `physics.querySphere(...)` con `destructible: true`, los quita (`physics.removeStatic`), oculta su malla o instancia, genera escombros con física simple, polvo y humo, y emite `destructible:destroyed`.
- Decals (agujeros de bala, quemaduras de explosión) con límite `preset.maxDecals`, y un pool de partículas con límite `preset.maxParticles`.
- Ambiente: columnas de humo lejanas, incendios y artillería lejana **solo visual** (sin daño).

### 6 · `ai` (AISystem)
- `startMatch()`: crea `preset.aiPerTeam` soldados por equipo (en el azul, uno menos porque el jugador ocupa una plaza). `endMatch()` los limpia.
- `spawnSoldier(team, position)` → soldado (entidad registrada en `ctx.entities`).
- `getSoldiers()`. Los soldados **reaparecen** solos tras `config.respawnTime` en su base o en una bandera de su equipo.
- Modelos humanoides procedurales con uniforme del color del equipo, casco, chaleco y fusil, con animaciones procedurales (andar, correr, agacharse, apuntar, recargar, morir con caída física).
- Comportamiento: máquina de estados con capturar banderas (`game.getFlags()`), patrullar, buscar cobertura (`world.getCoverPoints()`), disparar con error de puntería, flanquear, lanzar granadas y reaccionar a disparos (`weapon:fire`) y a la supresión.
- Disparan con `weapons.fireBullet(...)` y ponen `bus.emit('weapon:fire', ...)` con `isPlayer: false`. Si `fireBullet` ya lo emite, no lo dupliques.
- LOD de IA: lógica completa cerca del jugador y simplificada lejos.

### 7 · `audio` (AudioSystem)
- Todo con **Web Audio API sintetizado** (ruido filtrado, osciladores, envolventes y convolución para reverberación). Sin archivos.
- Arranca el `AudioContext` con el primer gesto del usuario (`input:pointerlock` con `locked:true` o `game:matchStart`).
- Usa audio 3D con `PannerNode` HRTF, con el listener sincronizado con `ctx.camera` en `update()`.
- `play(name, {position, volume, pitch})`: API genérica.
- Sonidos de disparo por arma (con cola y eco según distancia, más grave y retardado lejos), explosiones, impactos por superficie, pasos por superficie, recarga, casquillos, flyby, viento y ambiente de batalla lejana, y pitido de oídos (`tinnitus`) tras una explosión cercana. Música opcional suave en el menú.
- Respeta `config.masterVolume`, `sfxVolume` y `musicVolume`.

### 8 · `game` (GameSystem) + `ui` (UISystem)
**GameSystem:**
- `setMode(mode)`: única forma de cambiar `ctx.state.mode`.
- `startMatch()`: resetea tickets y banderas, llama a `ai.startMatch()`, hace aparecer al jugador, pide el bloqueo del puntero, pasa a `'playing'` y emite `game:matchStart`.
- Construye la **representación visual de las banderas** (mástil + tela animada con el color del dueño) en `src/game/`.
- En modo `'menu'` mueve la cámara en una órbita cinematográfica lenta sobre el mapa.
- Modo **Conquista**: banderas de `world.getFlagPositions()` con radio de captura de ~12 m. La velocidad de captura depende del número de soldados. Los tickets bajan por bajas y por tener menos banderas. Al llegar a 0 → `game:matchEnd`.
- `getFlags()` → `[{id, name, position, owner:'blue'|'red'|null, progress, capturingTeam}]`.
- `getSpawnOptions()` → base + banderas propias. Gestiona la reaparición del jugador (`player:respawnRequest` → `player.spawn`).
- Puntuación y estadísticas: bajas, muertes, capturas y `score:event`.
- Pausa: al perder el puntero → `'paused'`. Al volver → `'playing'`.

**UISystem (DOM + CSS en `#ui-root`):**
- Menú principal con fondo de la escena (cámara en órbita lenta en modo `'menu'`, la puede mover UI o game, ya que player no se actualiza fuera de `'playing'`), opciones (calidad, FOV, sensibilidad, volumen) y controles.
- HUD táctico militar minimalista: munición y modo de disparo, salud, brújula superior, minimapa (con `world.getMinimapImage()`, aliados y enemigos avistados), banderas A–E con estado, tickets, killfeed, hitmarker (con `entity:damaged` cuyo source es el jugador), indicador de dirección de daño, retícula dinámica (se abre al moverse y desaparece en ADS), marcadores de bandera en el mundo (proyección 3D→2D), pantalla de muerte y reaparición con selección de punto, tabla de puntuación (Tab), menú de pausa y pantalla de fin de partida.
- La pantalla de carga `#loading` ya existe en index.html. UI puede reestilizarla.

## 7. Calidad (`ctx.config.preset`)
Ver `src/core/Config.js`: `pixelRatio, shadows, shadowMapSize, shadowDistance, ssao, bloom, dof, motionBlur, volumetricFog, smaa, grassDensity, treeCount, drawDistance, maxParticles, maxDecals, maxDebris, aiPerTeam`. Calidades: `low | medium | high | ultra`. Cambio en caliente con `config.setQuality(name)` → `config:changed`.

## 8. Cómo verificar tu trabajo (agentes)
- **No arranques el servidor de desarrollo.** El arquitecto lo tiene en el puerto 5173.
- Comprueba la sintaxis: `node --check src/<tu-carpeta>/<archivo>.js` en cada archivo.
- Compila: `npx vite build --outDir <carpeta-temporal>/build-<tu-carpeta> --emptyOutDir`. Puede haber errores de **otras** carpetas mientras los demás trabajan; asegúrate de que **ninguno** venga de la tuya.
- Al terminar, entrega un **informe breve**: archivos creados, API pública final, eventos emitidos y escuchados, dependencias de otros sistemas y lo que no te dio tiempo a hacer o necesitas que cambie el arquitecto.
