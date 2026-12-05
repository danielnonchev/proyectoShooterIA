// Plugin de Vite: expone `virtual:voces` con la lista de .mp3/.ogg/.wav de public/audio/voces.
// Así el juego sabe qué frases grabadas existen sin pedir archivos a ciegas (Cloudflare no lista carpetas).
// En desarrollo, al añadir o borrar un archivo se recarga la página con la lista nueva.
import fs from 'node:fs';
import path from 'node:path';

const ID = 'virtual:voces';
const RID = '\0' + ID;
const EXT = /\.(mp3|ogg|wav|m4a)$/i;

export function voicesManifest() {
  let dir = '';
  return {
    name: 'fda-voices-manifest',
    configResolved(cfg) { dir = path.join(cfg.publicDir, 'audio', 'voces'); },
    resolveId(id) { return id === ID ? RID : null; },
    load(id) {
      if (id !== RID) return null;
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => EXT.test(f)).sort(); } catch { /* sin carpeta */ }
      return `export default ${JSON.stringify(files)};`;
    },
    configureServer(server) {
      const reload = (file) => {
        if (!file.startsWith(dir) || !EXT.test(file)) return;
        const mod = server.moduleGraph.getModuleById(RID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add(dir);
      server.watcher.on('add', reload);
      server.watcher.on('unlink', reload);
    },
  };
}
