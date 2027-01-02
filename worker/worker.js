// 喵星危機線上伺服器：Cloudflare Worker + Durable Object（每房一個 DO）
// 由 build.mjs 把 cards.js + engine.js + room-core.js + 本檔打包成單一 module 部署。
// 遊戲狀態只存在 DO storage；前端只收到 viewFor() 的個人檢視。
const Core = globalThis.MeowRoomCore;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json', ...CORS }
  });
}
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 易讀，避開易混淆字元
function genCode() {
  const a = new Uint8Array(6); crypto.getRandomValues(a);
  return Array.from(a).map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, game: '喵星危機 MEOW MAYHEM', online: true });
    }
    if (url.pathname === '/rooms' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: '格式錯誤' }, 400); }
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = genCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch('https://room/init', {
          method: 'POST', body: JSON.stringify({ code, name: body.name, hostPlays: body.hostPlays !== false })
        });
        if (res.ok) return json(await res.json());
        if (res.status !== 409) return json({ error: '建立房間失敗' }, 500);
      }
      return json({ error: '房號產生失敗，請再試一次' }, 500);
    }
    const m = url.pathname.match(/^\/rooms\/([A-Za-z0-9]{6})\/ws$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ error: '需要 WebSocket' }, 426);
      const code = m[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      return stub.fetch(request);
    }
    return json({ error: 'not found' }, 404);
  }
};

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    this.state = null;
    this.ctx.blockConcurrencyWhile(async () => {
      this.state = (await this.ctx.storage.get('room')) || null;
    });
  }
  async save() { await this.ctx.storage.put('room', this.state); }
  async setAlarm(alarmAt) {
    if (alarmAt) await this.ctx.storage.setAlarm(alarmAt);
    else await this.ctx.storage.deleteAlarm();
  }
  sockets() { return this.ctx.getWebSockets(); }
  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }
  broadcast() {
    if (!this.state) return;
    for (const ws of this.sockets()) {
      const att = ws.deserializeAttachment() || {};
      if (att.playerId) this.send(ws, { type: 'state', view: Core.viewFor(this.state, att.playerId) });
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') {
      if (this.state) return json({ error: '房號已存在' }, 409);
      const body = await request.json();
      this.state = Core.createRoom(body.code, body.name, body.hostPlays);
      await this.save();
      const host = this.state.players[0];
      return json({ code: this.state.code, playerId: host.id, token: host.token });
    }
    if (request.headers.get('Upgrade') === 'websocket') {
      if (!this.state) return json({ error: '找不到這個房間，請確認房號' }, 404);
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ playerId: null });
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ error: 'not found' }, 404);
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return this.send(ws, { type: 'error', message: '訊息格式錯誤' }); }
    if (!this.state) return this.send(ws, { type: 'error', message: '房間不存在' });
    const att = ws.deserializeAttachment() || {};
    try {
      if (msg.type === 'hello') {
        let player = msg.token ? Core.byToken(this.state, msg.token) : null;
        if (!player) {
          if (msg.token) return this.send(ws, { type: 'error', code: 'invalid_token', message: '重連憑證失效，請重新加入房間', fatal: true });
          player = Core.joinRoom(this.state, msg.name);
        }
        Core.onReconnect(this.state, player.id);
        ws.serializeAttachment({ playerId: player.id });
        await this.save();
        await this.setAlarm(Core.alarmAtOf(this.state));
        this.send(ws, { type: 'welcome', code: this.state.code, playerId: player.id, token: player.token });
        this.broadcast();
        return;
      }
      if (!att.playerId) return this.send(ws, { type: 'error', message: '請先加入房間' });
      const result = Core.handleAction(this.state, att.playerId, msg, Date.now());
      await this.save();
      await this.setAlarm(result.alarmAt);
      if (result.duplicate) this.send(ws, { type: 'state', view: Core.viewFor(this.state, att.playerId) });
      else this.broadcast();
      if (result.kickedId) for (const s2 of this.sockets()) {
        if ((s2.deserializeAttachment() || {}).playerId === result.kickedId) {
          this.send(s2, { type: 'kicked', message: '你已被房主踢出房間' });
          try { s2.close(1000, 'kicked'); } catch {}
        }
      }
      if (this.state.dissolved) for (const s2 of this.sockets()) { try { s2.close(1000, 'room dissolved'); } catch {} }
    } catch (e) {
      // 加入失敗（遊戲已開始/房滿/房間結束）：fatal 讓前端回加入畫面，不卡 loading
      this.send(ws, { type: 'error', code: msg.type === 'hello' ? 'join_rejected' : 'action_rejected', message: e.message || '操作失敗', fatal: msg.type === 'hello' });
      if (att.playerId && msg.type !== 'hello') this.send(ws, { type: 'state', view: Core.viewFor(this.state, att.playerId) });
    }
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!this.state || !att.playerId) return;
    // 同一玩家可能有其他連線（重連），全斷才算離線
    const stillConnected = this.sockets().some(other =>
      other !== ws && (other.deserializeAttachment() || {}).playerId === att.playerId);
    if (!stillConnected) {
      const r = Core.onDisconnect(this.state, att.playerId, Date.now());
      await this.save();
      await this.setAlarm(r.alarmAt);
      this.broadcast();
    }
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }

  async alarm() {
    if (!this.state) return;
    const result = Core.handleTimeout(this.state, Date.now());
    await this.save();
    await this.setAlarm(result.alarmAt);
    this.broadcast();
    if (this.state.dissolved) for (const s2 of this.sockets()) { try { s2.close(1000, 'room dissolved'); } catch {} }
  }
}
