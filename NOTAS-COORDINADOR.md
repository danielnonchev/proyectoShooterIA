# Notas de la sesión "Frente" (M1, M2, M3, G5 + pórtico grúa de D)

## Hecho y probado en partida
Partida contra la IA, con avance manual de 180 s tras derrumbar el puente y la torre:
- Sin errores en la consola ni en los `update` de los sistemas.
- La IA siguió navegando y capturó B, C y E (E es la bandera del puente).
- `vite build` pasa.

Trabajos:
- **G5** `src/world/hedge.js`: setos con volumen y ramilletes de hojas con alphaTest.
  - El volumen sale de un superelipsoide con ruido.
  - Hay 2 variantes, elegidas por la posición sin gastar `W.rand`.
  - La colisión es la misma que antes.
- **M1** `src/world/warzone.js`, el pueblo en guerra:
  - Vehículos: 8 coches quemados, 4 carros quemados y 1 tanque destruido con la torre arrancada.
  - Atrezo: 16 pilas de munición y 22 grupos de sacos reventados.
  - Defensas: +14 alambradas y +30 erizos.
  - 34 cráteres (`Heightfield.addCrater`).
  - Daños en 10 casas del pueblo: boquetes y 4 tramos de tejado hundidos, retirados sin efectos antes de la partida. 58 ventanas tapiadas.
  - 3 columnas de humo permanentes (1, 2 o 3 según la calidad).
  - `W.rand` se sustituye durante la colocación, así que las claves de red existentes y la vegetación no cambian.
- **M2** puente de la bandera E:
  - Código en `collapse.js` (BridgeCollapse) y en `buildBridge` de `structures.js`.
  - Los 5 tramos sobre el cauce comparten un fondo de vida (`userData.heavy`, 2200): un tanque lo tira con unos 8 disparos y las granadas con unas 30.
  - Al caer, se retiran los tramos, los pretiles y el pilar, y quedan losas y trozos en el agua con colisión.
  - Se replica por clave: el tramo que cae dispara la secuencia en todos los clientes.
- **M3** torre norte de la catedral (campanario):
  - Código en `collapse.js` (TowerCollapse) y en `cathedral.js`.
  - Fase 1, cuando se pierde el 15 % de los sillares bajos o se rompe la aguja: la aguja cae hacia la plaza y queda tumbada con colisión.
  - Fase 2, al 32 %: la torre se derrumba hasta un muñón y deja un montón de sillares en la plaza. Se retiran la escalera, el forjado y la campana.
- **Pórtico grúa de D (Depósito)**, retirado a petición del coordinador:
  - Se quitaron la malla, las colisiones y la cobertura (`buildGantry` eliminado de `landmarks.js`).
  - Sus 4 zapatas gastaban `W.rand`; se siguen consumiendo igual (`frontline.js`), así que el resto del atrezo no se mueve.
  - Se mantienen la huella del patio y las reservas.
  - No tenía piezas destructibles, así que no afecta a ninguna clave de red.
  - En su lugar hay 2 pilas de cajas de madera y 2 grupos de bidones, entre los contenedores, que no se han tocado.
- `Destruction.js`:
  - `_heavyHit`: daño acumulado con pesos según el tipo de explosión.
  - `dustBurst()`.
  - Evento `destructible:heavyDamaged`.
- `WorldSystem.js`: integración, tope de cobertura de 1100 a 1300 y mantenimiento del humo.

## Rendimiento
Calidad Alta, 1600×900, pixel ratio 1, sistemas de la escena del menú.

| Vista | Llamadas antes | Llamadas después |
|---|---|---|
| plaza | 468 | 485 |
| calle | 477 | 494 |
| puente | 302 | 314 |
| setos | 475 | 493 |
| alto | 444 | 463 |
| catedral | 464 | 481 |

- **Llamadas de dibujo:** entre +12 y +19, dentro del presupuesto de +60.
- **Triángulos:** de unos 2,57 M a unos 2,78 M. Casi todo son los setos con volumen; el atrezo de M1 aporta unos 32 k.
- **GPU (mínimo por vista):** de 3,1 a 3,7 ms después, frente a 2,95–3,5 ms antes. Son unos +0,1–0,2 ms, dentro de +1 ms.
  - En la prueba A/B (atrezo de M1 visible u oculto en la misma página) la diferencia queda dentro del ruido, ±0,2 ms. M1 cuesta entre 10 y 16 llamadas.
  - Aviso: la medición se hizo con el panel del navegador en segundo plano. Las medianas fueron muy ruidosas y por eso se comparan mínimos.
- Sin asignaciones por fotograma. Las secuencias de derrumbe usan pasos ya precalculados.

## Eventos nuevos
- `world:bridgeDestroyed` {position, bounds}
- `world:towerCollapsed` {position, bounds, phase}
- `world:navChanged` {bounds, reason}: `reason` es 'bridge', 'spire' o 'tower'.
- `destructible:heavyDamaged` {id, kind, hp, max, position}

## Necesito del coordinador
- **IA:** recalcular las rutas al recibir `world:navChanged`. NavGrid ya detecta los cambios en el número de estáticos, y en la prueba la IA siguió capturando.
- **Vehicles.js** (sesión de Vehículos): no aplastar los colisionadores con `userData.heavy`. Hoy no ocurre, pero conviene blindarlo.
- **Red:** un jugador que entra tarde ve caer la aguja y la torre al aplicar el historial. Se podría saltar la animación.

## Pendiente
- El minimapa no refleja los derrumbes.
- Los contenedores marítimos de D siguen en su sitio, como pidió el coordinador.

---

# Notas para el coordinador (rama acabado-visual)

- Nada obligatorio en archivos ajenos. Opcional: `src/audio/AudioSystem.js` podria sonar salpicadura de agua (surface 'water') y follaje; hoy los impactos en agua suenan como tierra/barro.
- G2: `nature.aging.uAgeAmount.value` (0..1) y `setAgingEnabled(mats, bool)` (materials.js) para apagar el envejecimiento (p. ej. en calidad 'low'); no esta conectado al preset.
- G4: los pilares del puente se calculan en water.js desde layout.BRIDGE; `water.setObstacles([[x,z,r],...])` admite mas.
- M5 (guerra aérea y artillería local, effects/Battlefield.js): flota de hasta 8 aviones en Alta (5 Media, 2 Baja sin bombarderos), 2 InstancedMesh + 1 Points (3 draw calls). Combates con persecución, trazadoras, ráfagas (battleBurst), flak (Ambient._flak), derribo en barrena con humo negro que se estrella fuera de la zona (R>270 m), bombarderos en V. Artillería local cada 10-25 s con spawnExplosionVisual: solo visual y sonora, comprueba que no haya soldados a menos de 35 m, no emite el evento "explosion" del bus ni daña. Audio: Ambience lee `battle.audible` (3 voces con Doppler). Local por jugador, no pasa por la red.
- Medicion GPU fachadas (EXT_disjoint_timer_query, ruidosa, GPU compartida): con envejecimiento 4,4-7,6 ms vs sin 6,6-8,6 ms; no se aprecia coste medible. M5 de noche, Alta, 8 aviones a la vista (EXT_disjoint_timer_query, mediana de 40): +0,8 ms por mallas y luces (2,75 vs 1,92 ms), draw calls sin cambio apreciable (296 vs 300 por culling). Partículas (flak, humo, trazadoras) salen del pool compartido. Agua e impactos NO medidos.

---

# Notas para el coordinador — rama vehiculos (J2 Ingeniero, J3 plazas, G6 daño visible)

## Cambios que necesito en archivos tuyos
1. `src/net/NetSystem.js`, caso `'X'` (≈ línea 420): no forzar el tipo a med/ammo y pasar el dueño.
   - Envío: `this._broadcast({ t: 'X', k: e.kind, p: A(e.position), tm: ..., o: this._netIdOf(e.owner) }, true);`
   - Recepción: `const k = ['ammo', 'med', 'atmine'].includes(msg.k) ? msg.k : 'med';`
     `support.placeItem(k, V(msg.p), msg.tm ? 'red' : 'blue', this._entity(msg.o), true);`
   Sin esto, una mina antitanque aparece en los demás como bolsa médica y sin dueño (sin crédito de la baja).
2. `_renderRemoteFire`: si `weaponClass(m.w) === 'rocket'` (o el evento trae `rocket: true`), no dibujar trazadora
   ni impacto; el cohete ya se replica por 'Vl'. Si el puppet va en un vehículo (`ent.inVehicle`), usar `m.m`
   como boca (ametralladora montada) en vez de `p.s.muzzle`.
3. `src/ui/Deploy.js` (opcional): temporizador de vehículos en el mapa de despliegue con
   `game.vehicles.getRespawnInfo(team)` → `[{id, type, name, alive, respawnIn, where, position}]`.
   En el HUD (HudExtras) ya sale una línea "TANQUE REAPARECE EN 23 s · BASE" sobre el kit.
4. Los botones de clase ya son 5 (CSS en hud-extras.css cambiado a `repeat(5, 1fr)`); revisa el menú principal si tiene rejilla propia.

## Mensajes de red nuevos (todos 'V…', ya enrutados a vehicles.onNet)
Vq/Vo/Vx llevan la plaza en `k`; VS manda las plazas como array. Nuevos: Vg (puntería MG), Vb (reparación → autoridad),
Vl (cohete, réplica visual), Vm (mina detonada, réplica). Vr lleva posición/yaw (reaparición en bandera).

## Eventos nuevos
`weapon:rocket`, `vehicle:repaired {id, amount, by, hp}`, `vehicle:seat`, `vehicle:respawn {id, type, team, where}`.
API: `weapons.fireRocket(p)`, `vehicles.repair(v, amount, by)`, `isAuthority`, `occupantTeam`, `teamOf`, `isFriendly`, `getRespawnInfo`.
Ballistics acepta `skipCollider` (id de colisionador que la bala ignora).

## Jeep realista (encargo posterior)
- Modelo nuevo en `src/game/jeepModel.js`: diseño propio de jeep ligero de época (bañera con pasos de rueda,
  guardabarros curvos, capó y calandra de ranuras, parabrisas abatible, volante, asientos de lona, rueda de
  repuesto, bidón, faros, ganchos, antena). Una malla fusionada por material + 2 por rueda; textura procedural de
  pintura oliva con desgaste y barro en colores de vértice. Nada descargado.
- Manejo (solo el jeep; el tanque no cambia): 4 marchas con pausa al cambiar y acelerador progresivo; tracción y
  agarre según `physics.getSurfaceAt` (asfalto, tierra, hierba, roca, barro) y `world.waterDepthAt`; derrape
  lateral que se estabiliza (más ángulo en suelo suelto, freno de mano suelta la trasera); polvo/barro al patinar.
  Suspensión visible por rueda, balanceo en curvas, cabeceo al frenar/acelerar y baches; los jeeps remotos lo
  calculan de la posición replicada (sin mensajes nuevos). No vuelca.
- Arreglado de paso: el balanceo por el terreno (`roll`) tenía el signo al revés (el vehículo se inclinaba contra
  la ladera). Afecta también al tanque.
- Sonido del motor del jeep: sigue las revoluciones de cada marcha (en `Vehicles.js`, sin tocar AudioSystem).

## Rendimiento (medido en la misma sesión, calidad Alta, 1600×900, cámara a 8 m de un jeep)
- Jeeps visibles vs ocultos: +45 llamadas de dibujo (pasada principal + sombras), +34 k triángulos; GPU por
  temporizador `EXT_disjoint_timer_query_webgl2`: diferencia dentro del ruido (mediana 4,6–7,8 ms con jeeps vs
  4,9–6,0 ms sin ellos). El jeep anterior de cajas tenía ~44 mallas sueltas (~88 llamadas con sombras): el nuevo usa
  la mitad.
- Animación de suspensión: ~3,6 µs por jeep y frame; se omite a más de 130 m. Sin reservas de memoria por frame.
- Ingeniero/plazas/daño: el coste es el de las figuras y la ametralladora (pocas mallas) y partículas del pool existente.

## Pendiente
- Pasajeros no disparan su arma; bots no suben a vehículos ni usan cohetes (ola 2).
- No probado en multijugador real (solo en individual con pasos simulados). En especial, revisar que el jeep remoto
  se vea bien con la interpolación de 15 Hz (ruedas y balanceo se deducen de la posición).
- La marcha actual no se muestra en el HUD (se oye en el motor).

# Ola 2 — Acabado visual (armas en primera persona y luces de noche)

## Armas (G1) — `ViewModel.js`, `models.js`, `hands.js`, `materials.js`, `textures.js`
- Aspecto de época: madera de nogal procedural (`textures.wood`), metal pavonado/fosfatado con desgaste, guantes de
  cuero y mangas de lana (`textures.wool`), sin raíles ni velcro. AR-7 reconstruido (cajón, culata y guardamanos de
  madera, cargador curvo, aro trasero + anillo delantero con punto); P-9, Halcón y LC-90 re-vestidos.
- Miras de hierro alineadas: `points.ads` cae sobre el aro trasero y la profundidad de ADS (`adsDepth`) se acortó
  a 0,15 en AR-7/CB-5/LM-4 (`catalog.js`) para que el punto delantero caiga sobre el punto de mira.
- Animaciones: recarga por fases, cerrojo del Halcón con la mano siguiendo el pomo, inspección (tecla `I`, 3,6 s),
  sprint con arma baja, balanceo al andar, patada al aterrizar (`player:land`), retroceso con recuperación y ADS suave.
- Minas, botiquín y munición no tienen arma en el catálogo: el ViewModel escucha `support:gadget {kind, ok}`
  (lo emite Support.js, no se ha tocado) y anima un objeto de mano (caja, cruz, mina, bote) que sigue a la mano izquierda.
- Coste (vista del arma, `renderer.info`): 18–30 mallas visibles por arma (incluidas manos y mangas), 8–15 materiales,
  20–27 k triángulos (la mayor parte son manos/mangas, ya existían). Pasada propia pequeña; sin asignaciones por frame
  (vectores y muelles reutilizados).

## Luces de noche — `ExplosionFX.js`, `EffectsSystem.js`
- Reserva fija de 2 luces (1 en Media/Baja; `EffectsSystem` decide con `config.quality`), nunca cambia el número
  en mitad de la partida. Cada explosión nueva sustituye a la luz con peor puntuación
  `intensidad / (distancia² + 9)` respecto a la cámara, así que siempre iluminan las más cercanas.
- El fogonazo del arma ya no tiene luz propia: `explo.muzzleFlash(pos, pico, dur)` superpone su intensidad
  sobre una luz de la reserva (la que mejor puntúa para él) y la devuelve a su valor al terminar.
- PointLights de mundo de noche: 5 → 3 (2 explosiones + 1 bengala).
- Medición (GPU, `EXT_disjoint_timer_query_webgl2`, noche, panel visible, 75 fotogramas alternados A/B para
  quitar deriva): con 3 luces mín 2,8 ms / p25 27 ms / mediana 51 ms; con 5 luces mín 8,3 ms / p25 48 ms /
  mediana 68 ms. El entorno es muy ruidoso (la GPU compartida cambia de reloj), pero el orden se repite en
  las tres rondas: cada PointLight cuesta de forma apreciable en el sombreado de todos los materiales.

## Pedido al coordinador (fuera de mi alcance)
- **G2**: en calidad Baja, `WorldSystem` debe llamar a `setAgingEnabled(mats, false)` (ya existe el interruptor en
  `world/materials.js`: `if (aging && AGING.enabled) patchAging(...)`) *antes* de crear los materiales.
- `support:gadget` debe seguir emitiéndose con `{kind, ok}` para que se vea la animación del gadget.
