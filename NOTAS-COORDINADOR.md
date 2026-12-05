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

## Pendiente
- Medición A/B de rendimiento: NO hecha (se acabó el tiempo). Coste esperado pequeño: 2 MG + figuras ocultas por vehículo
  (~+12 draw calls por vehículo ocupado), humo/llamas solo bajo 50 % de vida con partículas del pool existente.
- Pasajeros no disparan su arma; bots no suben a vehículos ni usan cohetes (ola 2).
- No probado en multijugador real (solo en individual).
