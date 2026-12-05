# Notas de la sesión "Frente" (M1, M2, M3, G5) — estado: SIN TERMINAR (se acabó el uso)

## Hecho (compila, carga sin errores en el menú; NO probado en partida)
- G5 `src/world/hedge.js`: setos con volumen (superelipsoide + ruido) y ramilletes de hojas con alphaTest; 2 variantes (por posición, sin gastar `W.rand`). Colisión igual que antes.
- M1 `src/world/warzone.js`: 8 coches quemados, 4 carros quemados, 1 tanque destruido (torre arrancada), 16 pilas de munición, 22 sacos reventados, +14 alambradas, +30 erizos, 34 cráteres nuevos (`Heightfield.addCrater`), 10 casas del pueblo con boquetes y 4 tramos de tejado hundidos (retirados sin efectos antes de la partida), 58 ventanas tapiadas, 3 columnas de humo permanentes (1/2/3 según calidad). `W.rand` se sustituye mientras se coloca: claves de red existentes y vegetación sin cambios.
- M2 `src/world/collapse.js` (BridgeCollapse) + `structures.js` buildBridge: los 5 tramos sobre el cauce son destructibles con un fondo de vida común (`userData.heavy`, 2200; tanque ~8 disparos, granadas ~30). Al caer: tramos, pretiles y pilar retirados, losas y trozos en el agua con colisión. Replica por clave (el tramo que cae dispara la secuencia en todos).
- M3 `collapse.js` (TowerCollapse) + `cathedral.js`: torre norte (campanario). Fase 1 (aguja cae animada hacia la plaza y queda tumbada con colisión) al perder 15 % de los sillares bajos o si rompen la aguja; fase 2 (torre se derrumba de arriba abajo, muñón, montón de sillares en la plaza con colisión, se retiran escalera/forjado/campana) al 32 %.
- `Destruction.js`: `_heavyHit` (daño acumulado, pesos por tipo de explosión), `dustBurst()`, evento `destructible:heavyDamaged`.
- `WorldSystem.js`: integración, tope de cobertura 1100 → 1300, mantenimiento del humo.

## Eventos nuevos
- `world:bridgeDestroyed` {position, bounds} · `world:towerCollapsed` {position, bounds, phase} · `world:navChanged` {bounds, reason}
- `destructible:heavyDamaged` {id, kind, hp, max, position}

## Necesito del coordinador
- IA: recalcular rutas con `world:navChanged` (NavGrid ya detecta cambios de nº de estáticos).
- Vehicles.js (sesión Vehículos): no aplastar colisionadores con `userData.heavy` (hoy no ocurre porque el tablero queda bajo el vehículo, pero conviene blindarlo).
- Red: un jugador que entra tarde verá caer la aguja/torre al aplicar el historial (se podría saltar la animación).

## Pendiente
- Probar en partida: volar el puente y la torre (p. ej. `__game.systems.world.W.bridgeCollapse.trigger()`), IA navegando y capturando, consola limpia.
- Medir rendimiento después (base en Alta 1600×900: 302–477 llamadas, GPU 2,95–3,5 ms) y capturas de M1/M2/M3.
- Minimapa no refleja derrumbes.
