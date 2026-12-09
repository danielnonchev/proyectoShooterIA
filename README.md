<div align="center">

<img src="docs/img/menu.jpg" alt="Menú principal de Frente de Acero" width="100%">

# FRENTE DE ACERO

**Shooter bélico en primera persona para el navegador, ambientado en 1944.**<br>
Batallas de pelotones por el control de un valle, con vehículos, artillería y multijugador en línea.

[![Jugar ahora](https://img.shields.io/badge/%E2%96%B6%20JUGAR%20AHORA-e8a33d?style=for-the-badge&labelColor=16130c)](https://frente-de-acero.danielnonchev.workers.dev)

![Three.js](https://img.shields.io/badge/Three.js-0.170-000000?style=flat-square&logo=threedotjs)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![WebRTC](https://img.shields.io/badge/WebRTC-multijugador-333333?style=flat-square&logo=webrtc)
![Hecho con IA](https://img.shields.io/badge/Hecho%20con-IA-8A2BE2?style=flat-square)
![Estado](https://img.shields.io/badge/estado-prototipo%20v0.1-e8a33d?style=flat-square)

</div>

---

## La guerra en el valle

Dos ejércitos se disputan un valle de montaña: la **Coalición del Norte** y la **Legión Carmesí**. Entre ellos hay un pueblo con su iglesia, un río, granjas, un molino y una estación de tren, y cada uno de esos lugares es una bandera que conquistar.

Te despliegas como un soldado más de tu pelotón, eliges clase y entras en un combate de **decenas de soldados controlados por IA** (o por tus amigos, en línea) que avanzan, se cubren, lanzan granadas, conducen carros de combate y reaniman a sus heridos. Gana el bando que agote antes los refuerzos del enemigo.

<table>
  <tr>
    <td width="50%"><img src="docs/img/combate.jpg" alt="Combate en las calles del pueblo al atardecer"></td>
    <td width="50%"><img src="docs/img/soldados.jpg" alt="Soldados de la Coalición avanzando por el campo"></td>
  </tr>
  <tr>
    <td align="center"><sub>Combate en las calles del pueblo al atardecer</sub></td>
    <td align="center"><sub>Pelotón de la Coalición avanzando entre la hierba</sub></td>
  </tr>
</table>

## ✦ Lo que hace especial a este proyecto

> **Todo el juego está generado por código, sin un solo recurso descargado.**
> Los modelos 3D, las texturas, el terreno, la vegetación, los edificios, las armas, los efectos y **todos los sonidos** se crean de forma procedural al cargar la página: geometría con Three.js, texturas pintadas en `<canvas>`, shaders propios y audio sintetizado con Web Audio. El proyecto se ha desarrollado programando junto a una IA.

## Características

**Combate**
- Tiroteo con retroceso, dispersión, apuntado con mira, asomarse a los lados (Q/E), agacharse y tumbarse.
- Fusiles, subfusiles, ametralladora, fusil de cerrojo, pistola, granadas, humo, lanzacohetes y minas.
- Soldados con modelo detallado (uniforme, correaje, casco y equipo) y animación procedural: pasos con apoyo de talón y puntera, respiración, rodilla en tierra o fusil al pecho al esprintar.
- **Muertes con ragdoll físico**: los cuerpos caen según el impacto (disparo, tiro en la cabeza o explosión) y chocan con el suelo y los edificios.
- Rachas de bajas para pedir **reconocimiento** o **fuego de artillería**.

**Campo de batalla**
- Mapa de 580 × 400 m con pueblo, iglesia, río, carreteras de asfalto agrietado, bosques y montañas nevadas.
- **Vehículos**: jeep y carro de combate con cañón.
- Cazas sobrevolando el frente, bombardeos de fondo y edificios dañados.
- Hora del día (día, atardecer, noche) y clima (despejado, lluvia, niebla).
- Iluminación física (PBR), sombras dinámicas, niebla de altura y post-procesado cinematográfico.

**Táctica y escuadra**
- Escuadras con líder: da órdenes a tu pelotón sobre las banderas.
- IA que busca cobertura, flanquea, suprime y reanima.
- Minimapa, mapa táctico completo (M) y marcado de enemigos.

**Multijugador**
- Salas en línea con lista pública, contraseña, chat y elección de equipo.
- Conexión directa entre jugadores (WebRTC), con retransmisión automática por servidor si un router lo bloquea.
- Chat de voz por proximidad (mantén V).

<p align="center">
  <img src="docs/img/valle.jpg" alt="Vista aérea del valle, el pueblo y las montañas" width="100%">
  <br><sub>El valle: un pueblo, un río y siete banderas que conquistar</sub>
</p>

## Modos de juego

| Modo | Objetivo |
|---|---|
| **Conquista** | Captura y mantén las banderas del mapa para desgastar los refuerzos enemigos. Pierde el primer bando que se quede sin tickets. |
| **Avance** | Ataca valle arriba, sector a sector. Toma todas las banderas de un sector para abrir el siguiente antes de que se agoten tus refuerzos. |

## Clases

| Clase | Equipo | Papel |
|---|---|---|
| **Asalto** | Fusil AR-7, granadas y granada de humo | Primera línea y avance |
| **Médico** | Subfusil CB-5 y bolsas médicas | Reanima a los caídos (mantén F) |
| **Apoyo** | Ametralladora LM-4 con cargador de 75 | Supresión y reparto de munición |
| **Ingeniero** | Subfusil CB-5, lanzacohetes LC-90, minas y soplete | Antiblindaje y reparación de vehículos |
| **Francotirador** | Fusil de cerrojo Halcón | Larga distancia y marcado de enemigos |

## Controles

| Acción | Tecla | | Acción | Tecla |
|---|---|---|---|---|
| Moverse | `W` `A` `S` `D` | | Disparar / apuntar | Clic izq. / clic der. |
| Correr | `Mayús` | | Recargar | `R` |
| Saltar | `Espacio` | | Cambiar arma | `1` `2` `3` · rueda |
| Agacharse / tumbarse | `C` / `Z` | | Granada | `G` |
| Asomarse | `Q` / `E` | | Herramienta de clase | `T` |
| Subir a un vehículo / reanimar | `F` | | Usar racha | `X` |
| Mapa completo | `M` | | Puntuaciones | `Tab` |
| Hablar por voz (en línea) | `V` | | Pausa | `Esc` |

## Ejecutarlo en local

Necesitas [Node.js](https://nodejs.org) 18 o superior.

```bash
git clone https://github.com/danielnonchev/proyectoShooterIA.git
cd proyectoShooterIA
npm install
npm run dev
```

Abre <http://localhost:5173>. El servidor de desarrollo incluye también el servidor de salas, así que el multijugador funciona en local.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo con recarga en caliente |
| `npm run build` | Compila la versión de producción en `dist/` |
| `npm run cf:dev` | Prueba en local la versión de producción con el Worker de Cloudflare |
| `npm run deploy` | Compila y publica en Cloudflare Workers (ver [DESPLIEGUE.md](DESPLIEGUE.md)) |

## Tecnología

- **[Three.js](https://threejs.org) 0.170**: renderizado WebGL, con `InstancedMesh` para soldados, vegetación y escombros, y shaders propios para terreno, agua y niebla.
- **Vite 6**: desarrollo y compilación. JavaScript con módulos ES, sin TypeScript y sin más dependencias que Three.js.
- **Web Audio API**: todo el sonido (disparos, explosiones, ambiente, música e interfaz) se sintetiza en tiempo real.
- **Cloudflare Workers + Durable Objects**: alojamiento del juego y directorio de salas multijugador.
- **WebRTC**: conexión directa entre jugadores, con señalización a través de la sala.

## Estructura del proyecto

```
src/
├── core/      Contexto, configuración, física, bus de eventos y utilidades de ruido
├── render/    Renderizado, iluminación, cielo, post-procesado y entorno (hora y clima)
├── world/     Terreno, río, vegetación, edificios y texturas procedurales
├── player/    Movimiento y cámara del jugador
├── weapons/   Armas, balística, modelos en primera persona y manos
├── ai/        Soldados: modelo, animación, ragdoll y cerebro de la IA
├── effects/   Partículas, impactos, explosiones y batalla de fondo
├── audio/     Síntesis de sonido, ambiente y música
├── game/      Reglas de Conquista y Avance, clases, vehículos y artillería
├── net/       Multijugador: salas, WebRTC y sincronización
└── ui/        HUD, menús, mapa táctico y pantallas
server/        Worker de Cloudflare y servidor de salas
```

Para más detalle técnico consulta [ARCHITECTURE.md](ARCHITECTURE.md).

## Estado del proyecto

Prototipo jugable (**v0.1**) en desarrollo activo. En camino:

- [ ] Modo historia para un jugador
- [ ] Voces originales de los soldados
- [ ] Más mapas

---

<div align="center">
<sub>Creado por <a href="https://github.com/danielnonchev">danielnonchev</a> · Desarrollado programando junto a una IA</sub>
</div>
