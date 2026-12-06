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

## Ola 2 · J4: IA en vehículos (src/ai/Drivers.js)
Solo corre donde manda la IA (anfitrión o individual).
- **Tripulaciones**: cada segundo, por equipo, un bot libre (sin combate inmediato) a ≤55 m de un jeep o tanque propio
  libre (vida >40 %, sin jugadores dentro ni un jugador del equipo a <18 m) lo coge si su bandera objetivo está a
  >120 m o hay un blindado enemigo a <160 m. Conductor + su escuadra (Squads) a ≤30 m: artillero primero (vale un
  compañero cercano sin escuadra) y pasajeros. Corren a su plaza; el conductor espera hasta 7 s a los demás.
- **Conducción**: rejilla de holgura propia derivada de la NavGrid (distancia al obstáculo, transformada de chaflán;
  ignora colisionadores de vehículos) y A* sobre celdas de 2 m que exige holgura (jeep 3 m, tanque 4 m, relaja si no
  hay ruta) y penaliza barro, agua y pendientes (el jeep no sube taludes embarrados). Seguidor con punto adelantado
  (5 m + 0,75·v), frena antes de las curvas (cambio de rumbo en los próximos 25 m), sonda de obstáculos con esquiva
  lateral, frena ante aliados delante, marcha atrás y ruta nueva si se atasca, replanifica si se sale >14 m.
  Decide a 10 Hz y aplica mandos cada frame con la misma física del jugador (`vehicles.botDrive`).
- **Bajarse**: jeep al llegar a la bandera (radio+6 m) o atascado cerca de ella; tanque se queda a radio+28 m dando
  apoyo y busca la siguiente bandera cuando la suya es propia y no tiene a quién disparar; todos se bajan con el
  vehículo ardiendo (<25 % de vida) o tras 6 atascos. Sin conductor: el artillero del tanque pasa a conducir.
- **Tanque**: el conductor maneja torreta y cañón: blindados enemigos con visión (≤350 m, con adelanto), y si no,
  grupos de ≥2 soldados (o uno si no hay artillero) a >20 m; error según pericia. Artilleros (jeep y torreta del
  tanque): ametralladora a lo que ven, en ráfagas, con dispersión según pericia y recalentamiento normal.
- **Ingenieros**: LC-90 contra blindados enemigos con visión a ≤150 m (se agachan, apuntan 0,8–1,6 s, adelanto y
  caída; 3 cohetes, 4,4 s entre disparos, uno más cada 45 s); soplete a vehículos propios parados con <75 % a ≤50 m
  (uno por vehículo, 55 hp/s, chispas); minas AT en asfalto/tierra lejos de su base y de otras minas propias
  (máx. 2 por bot; la más vieja se retira).
- Probado (individual, pasos simulados): suben, conducen hasta las banderas y se bajan; los tanques se baten entre
  sí y con infantería; 3 cohetes de bot = 3 impactos a 66 m; reparación 500→1000 hp; jugador de pasajero en un
  jeep conducido por bots; HUD con la marcha.

### Ganchos en archivos de otros (mínimos)
- **src/ai/AISystem.js** (5 líneas): `import { Drivers }`; `this.drivers = new Drivers(this)` en el constructor;
  `this.drivers.update(dt, now)` tras `_processPaths()`; en el bucle de soldados, tras el de muertos:
  `if (s.inVehicle) { this.drivers.occupant(s, dt, now); continue; }`; `this.drivers.clear()` al principio de
  `endMatch()`. No toco `chooseObjective` (la tripulación lo llama para elegir bandera).
- **src/ai/Brain.js**: `think()` y `tick()` preguntan primero a `this.sys.drivers` (1 línea cada uno);
  `_canSee(eye, e, s)` ignora el colisionador del vehículo propio y del objetivo (si no, quien va dentro no ve).
- **src/ui/HudExtras.js**: velocidad del vehículo con la marcha del jeep (`42 km/h · 2.ª` / `MARCHA ATRÁS`).
- Vehicles.js: API para la IA (`botEnter/botExit/botDrive/botAimTurret/botFireGun/botGunner`); el anfitrión es la
  autoridad de los vehículos conducidos por bots y manda su estado (`Vs` a 12 Hz, `Vg` del artillero); los
  clientes los ven como un conductor remoto más (la plaza lleva el id `bN` del bot, ya resuelto por NetSystem).
- Pendiente de la ola 1, hecho: los colisionadores con `userData.heavy` (puente) ya no se aplastan.

### Rendimiento (calidad Alta, individual, 19 bots, 4 vehículos tripulados, 2 min simulados)
- Lógica de Drivers: ~0,10 ms/frame de media (exploración 1 Hz, decisiones 10 Hz); más ~0,15 ms/frame de física de
  los vehículos conducidos (la misma que si los llevara un jugador). Ocupantes ~0,03 ms; ganchos de Brain <0,01 ms.
- A*: como mucho una búsqueda por frame entre todas las tripulaciones, ~1–2,5 ms (3 000 nodos de 2 m). Rejilla de
  holgura: 2–5 ms, solo si cambiaron los estáticos y como mucho cada 15 s; coste del terreno por tandas al empezar
  (3 filas/frame, ~1 ms). Sin reservas de memoria por frame (vectores y listas reutilizados).
- GPU: nada nuevo que dibujar (las figuras de las plazas ya existían; el soldado se oculta dentro del vehículo).

## Pendiente
- Un jugador no puede quitarle el volante a un bot (si el bot conduce, la plaza está ocupada); podría cederla.
- La salida de las bases es estrecha: a veces el jeep maniobra unos segundos antes de salir.
- Multijugador real sin probar (solo individual): revisar en clientes el vehículo conducido por bot (12 Hz) y los
  cohetes y minas de bots ('Vl', 'X').
- Pasajeros (plazas 3–4) no disparan su arma.
