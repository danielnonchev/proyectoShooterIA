# Progreso del proyecto (a 2026-12-08)

Resumen para retomar el trabajo en una sesión nueva. El detalle técnico de cada rama del swarm está en `NOTAS-COORDINADOR.md`; la arquitectura, en `ARCHITECTURE.md`; el despliegue, en `DESPLIEGUE.md`.

## Hecho (todo en `main`, publicado con `npm run deploy`)

- **Rendimiento:** límite de FPS (60 por defecto), ahorro en menús y sin foco, calidad Alta más ligera; noche con 3 luces dinámicas como máximo.
- **Mapa:** coberturas en tierra de nadie, verticalidad, mapa ampliado a ±290×±200 con banderas F (Caserío) y G (Estación); setos, pueblo en guerra, puente y campanario destructibles; sin pórtico grúa en D.
- **Visual:** hierba, suelo, bosque, arroyo con agua (frena y salpica), fachadas envejecidas (desactivadas en calidad Baja), impactos por material, armas en primera persona de época.
- **Batalla de fondo:** fogonazos en el horizonte, bengalas, cazas y bombarderos con combates aéreos, flak y artillería visual.
- **Escuadras:** de 4 con líder y órdenes, despliegue sobre compañeros, marcado de enemigos.
- **Vehículos:** jeep realista (marchas, suspensión), tanque con blindaje por zonas, plazas F1–F4, daño visible, clase Ingeniero (LC-90, minas AT, soplete), IA que conduce y dispara desde vehículos.
- **Modos:** Conquista y **Avance** (ataque por sectores, refuerzos al tomar cada uno, defensor sin límite de tickets); selector en menú y en salas.
- **HUD:** tecla **M** para el mapa táctico completo.
- **Multijugador:** salas con Worker + Durable Objects, WebRTC con relé; todo lo anterior replicado en `NetSystem` (vehículos 'V…', sector 'G.sc', cohetes, minas, dueño de objetos).
- **Voces:** el usuario las graba él mismo en `public/audio/voces/` (no generarlas).

## Pendiente

- **J7 Progresión:** rangos por puntos y desbloqueos (accesorios o variantes de arma por clase), guardado en localStorage y visible en menú y fin de partida. No empezado.
- Probar en multijugador real el modo Avance y la IA en vehículos con varios jugadores.
- Medir el rendimiento de noche en una pestaña en primer plano (las medidas en el panel de vista previa salieron ralentizadas).

## Reglas de trabajo acordadas

- No añadir paquetes npm sin permiso.
- El usuario despliega con `npm run deploy`; tras desplegar, recargar con Ctrl+F5.
- Preguntar antes de fusionar ramas.
- Ninguna mejora puede desplomar el rendimiento.
- Por defecto un solo agente; swarm en worktrees solo si se pide.
