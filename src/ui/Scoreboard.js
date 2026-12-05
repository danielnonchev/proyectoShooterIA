// Tabla de puntuación (mantener Tab): clase, bajas, muertes, reanimaciones, capturas, puntos y ping.
import { h, setText, escapeHtml, fmtTime } from './dom.js';
import { getClass } from '../game/Classes.js';

export class Scoreboard {
  constructor(ctx) {
    this.ctx = ctx;
    this.visible = false;
    this._acc = 0;
    const { teams } = ctx.config;
    this.time = h('div.sb-time');
    this.sub = h('div.sb-sub');
    this.tBlue = h('b');
    this.tRed = h('b');
    this.cBlue = h('span.sb-count');
    this.cRed = h('span.sb-count');
    this.bodyBlue = h('tbody');
    this.bodyRed = h('tbody');
    const head = () => h('thead', h('tr', h('th', '#'), h('th.c', ''), h('th.n', 'SOLDADO'), h('th', 'B'), h('th', 'M'),
      h('th', { title: 'Reanimaciones' }, 'R'), h('th', { title: 'Capturas' }, 'C'), h('th', 'PUNTOS'), h('th.pg', 'PING')));
    this.el = h('div.scoreboard.is-hidden',
      h('div.sb-head', h('div', h('div.sb-mode', 'CONQUISTA'), this.sub), this.time),
      h('div.sb-cols',
        h('div.sb-col.blue', h('div.sb-team', h('span', teams.blue.name, this.cBlue), this.tBlue), h('table', head(), this.bodyBlue)),
        h('div.sb-col.red', h('div.sb-team', h('span', teams.red.name, this.cRed), this.tRed), h('table', head(), this.bodyRed))),
      h('div.sb-foot', 'B bajas · M muertes · R reanimaciones · C capturas'));
  }

  setVisible(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.el.classList.toggle('is-hidden', !on);
    if (on) { this._acc = 1; this.update(0); }
  }

  update(dt) {
    if (!this.visible) return;
    this._acc += dt;
    if (this._acc < 0.5) return;
    this._acc = 0;
    const game = this.ctx.systems.game;
    if (!game) return;
    const net = this.ctx.net;
    const t = game.getTickets?.() || { blue: 0, red: 0 };
    setText(this.tBlue, Math.round(t.blue));
    setText(this.tRed, Math.round(t.red));
    setText(this.time, fmtTime(game.getMatchTime?.() || 0));
    setText(this.sub, net?.inMatch ? `PARTIDA EN LÍNEA · ${escapeHtml(net.room?.name || '')}` : 'EL VALLE · PARTIDA INDIVIDUAL');
    const sb = game.getScoreboard?.() || { blue: [], red: [] };
    setText(this.cBlue, ` · ${sb.blue.length}`);
    setText(this.cRed, ` · ${sb.red.length}`);
    const showPing = !!net?.inMatch;
    this.el.classList.toggle('no-ping', !showPing);
    const rows = (list) => list.map((r, i) => {
      const c = getClass(r.cls);
      const cls = `${r.isPlayer ? 'me' : ''}${r.alive ? '' : ' dead'}${r.human ? ' human' : ''}`;
      const ping = r.ping == null ? '' : `<span class="${r.ping > 150 ? 'bad' : r.ping > 80 ? 'mid' : 'ok'}">${r.ping}</span>`;
      return `<tr class="${cls}"><td>${i + 1}</td><td class="c" title="${c.name}">${c.icon}</td><td class="n">${escapeHtml(r.name)}${r.human && !r.isPlayer ? '<i class="sb-h">JUGADOR</i>' : ''}</td>`
        + `<td>${r.kills}</td><td>${r.deaths}</td><td>${r.revives || 0}</td><td>${r.captures || 0}</td><td class="p">${r.score}</td><td class="pg">${showPing ? ping : ''}</td></tr>`;
    }).join('') || '<tr class="empty"><td colspan="9">Sin soldados desplegados</td></tr>';
    const hb = rows(sb.blue), hr = rows(sb.red);
    if (hb !== this._hb) { this._hb = hb; this.bodyBlue.innerHTML = hb; }
    if (hr !== this._hr) { this._hr = hr; this.bodyRed.innerHTML = hr; }
  }
}
