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
