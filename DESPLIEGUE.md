# Despliegue en Cloudflare (salas multijugador)

El juego se publica como **un solo Worker con archivos estáticos** (aparece en el panel
*Workers & Pages* de Cloudflare). No se usa "Pages" a secas porque Pages no puede alojar
Durable Objects, que es donde viven las salas.

| Pieza | Archivo | Qué hace |
|---|---|---|
| Directorio de salas | `server/worker.js` → `LobbyDirectory` | Lista en vivo de salas abiertas |
| Cada sala | `server/worker.js` → `LobbyRoom` | Jugadores, chat, equipos, contraseña, señalización WebRTC |
| Lógica común | `server/lobby-core.js` | La misma lógica que usa el servidor de desarrollo |
| Desarrollo local | `server/dev-server.js` | `npm run dev` ya incluye el servidor de salas |

## Primera vez

1. Crea una cuenta gratuita en <https://dash.cloudflare.com>.
2. En esta carpeta:

   ```
   npx wrangler@4 login
   npm run deploy
   ```

   Esto compila (`vite build`) y sube `dist/` y el Worker. Al terminar te da una URL
   `https://frente-de-acero.<tu-subdominio>.workers.dev`. Puedes ponerle un dominio propio
   desde el panel (Workers & Pages → frente-de-acero → Settings → Domains & Routes).

El plan gratuito basta: los Durable Objects usan almacenamiento SQLite (`new_sqlite_classes`
en `wrangler.jsonc`).

## Conexión entre jugadores

- Los jugadores se conectan **directamente** (WebRTC) con el anfitrión de la sala.
- Si un router no lo permite, la partida pasa sola a **modo retransmitido** a través del
  servidor de la sala tras ~9 s. Funciona, pero con algo más de retardo.
- Opcional, para que casi todos conecten directo: crea una app TURN en
  *Cloudflare → Realtime → TURN* y guarda sus claves como secretos:

  ```
  npx wrangler@4 secret put TURN_KEY_ID
  npx wrangler@4 secret put TURN_KEY_API_TOKEN
  ```

## Límites configurados (`server/lobby-core.js` → `LIMITS`)

- 2 a 16 jugadores por sala; nombre de jugador de 2 a 16 caracteres.
- 3 salas abiertas por IP a la vez.
- Las salas vacías desaparecen del listado al momento y se borran a los 10 minutos.
- Si el anfitrión se va, el jugador más antiguo pasa a ser anfitrión (la partida en curso
  vuelve a la sala de espera).

## Probar el Worker en local (opcional)

```
npm run cf:dev
```

## Chat de voz (tecla V)

- El navegador pide permiso de micrófono la primera vez que alguien pulsa V. Solo funciona en
  HTTPS (la dirección `*.workers.dev` ya lo es) o en `localhost`.
- La voz va directa entre jugadores (WebRTC, una conexión solo de audio por pareja) y usa la misma
  señalización y los mismos servidores ICE/TURN que la partida. Sin TURN, dos jugadores detrás de
  NAT estrictos pueden no oírse aunque la partida funcione por el relé: configura TURN (arriba).
- Al publicar con `npm run deploy` no hace falta nada más: el servidor solo reenvía la señalización.
