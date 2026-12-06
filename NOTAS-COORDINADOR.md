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
