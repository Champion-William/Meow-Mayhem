// 線上整合測試：連正式 Worker，模擬 3 位玩家建房/加入/開始/出牌休想/抽牌到分出勝負
// 用法：node tests/online-integration.mjs [serverUrl]
const SERVER = process.argv[2] || 'https://meow-mayhem.champion-william.workers.dev';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let op = 0;
class Client {
  constructor(name) { this.name = name; this.view = null; this.waiters = []; }
  connect(code, token) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(SERVER.replace('https://', 'wss://') + `/rooms/${code}/ws`);
      const to = setTimeout(() => reject(new Error(this.name + ' 連線逾時')), 15000);
      this.ws.onopen = () => this.ws.send(JSON.stringify({ type: 'hello', token, name: this.name }));
      this.ws.onerror = e => { clearTimeout(to); reject(new Error(this.name + ' WS error')); };
      this.ws.onmessage = ev => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'welcome') { this.token = msg.token; this.id = msg.playerId; }
        if (msg.type === 'state') {
          this.view = msg.view;
          this.waiters = this.waiters.filter(w => !w(this.view));
          if (!this.ready) { this.ready = true; clearTimeout(to); resolve(); }
        }
        if (msg.type === 'error') { this.lastError = msg; console.log(`  [${this.name}] 伺服器錯誤:`, msg.message); }
      };
    });
  }
  send(msg) { msg.opId = 'op' + (++op); this.ws.send(JSON.stringify(msg)); }
  waitFor(pred, desc, timeout = 25000) {
    if (this.view && pred(this.view)) return Promise.resolve(this.view);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(this.name + ' 等待逾時: ' + desc)), timeout);
      this.waiters.push(v => { if (pred(v)) { clearTimeout(to); resolve(v); return true; } return false; });
    });
  }
}
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('✓', m); };

const res = await fetch(SERVER + '/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: '房主喵', hostPlays: true }) });
assert(res.ok, '建立房間 HTTP ' + res.status);
const room = await res.json();
console.log('房號', room.code);
const host = new Client('房主喵'), p2 = new Client('玩家二'), p3 = new Client('玩家三');
await host.connect(room.code, room.token);
await p2.connect(room.code, null);
await p3.connect(room.code, null);
await host.waitFor(v => v.players.length === 3, '等候室 3 人');
assert(true, '三位玩家加入等候室');
host.send({ type: 'start' });
await Promise.all([host, p2, p3].map(c => c.waitFor(v => v.phase === 'playing' && v.myHand?.length === 8, '開局 8 張')));
assert(true, '開局每人 8 張手牌');
// 資訊隔離檢查：view 不應含他人手牌內容欄位
const raw = JSON.stringify(p2.view);
assert(!raw.includes('"deck":') && !raw.includes(host.token), '資訊隔離（無牌庫/他人 token）');
// 遊戲開始後加入：應收到 fatal 錯誤，不卡住
const late = new Client('遲到者');
await new Promise(resolve => {
  late.ws = new WebSocket(SERVER.replace('https://', 'wss://') + `/rooms/${room.code}/ws`);
  late.ws.onopen = () => late.ws.send(JSON.stringify({ type: 'hello', token: null, name: '遲到者' }));
  late.ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.type === 'error') { late.lastError = m; resolve(); } };
  setTimeout(resolve, 8000);
});
assert(late.lastError?.fatal && late.lastError.message.includes('遊戲已開始'), '開始後加入收到 fatal 錯誤：' + late.lastError?.message);
try { late.ws.close(); } catch {}
const clients = [host, p2, p3];
const byId = id => clients.find(c => c.id === id);

// 自動打完整局：能出行動卡就出，休想隨機表態，恩惠/五張/拆除自動選，否則抽牌
let steps = 0;
while (steps++ < 600) {
  const v = host.view;
  if (v.phase === 'ended') break;
  const g = v.game;
  if (g.phase === 'nope') {
    for (const pid of g.nopeEligible) {
      if (g.nopePasses.includes(pid)) continue;
      const c = byId(pid);
      if (c.view.myHand?.includes('nope') && Math.random() < 0.4) c.send({ type: 'nope' });
      else c.send({ type: 'passNope' });
    }
    await sleep(350); continue;
  }
  if (g.phase === 'favorChoice') {
    const c = byId(g.pending.targetId);
    c.send({ type: 'favorChoice', cardId: c.view.myHand[0] });
    await sleep(300); continue;
  }
  if (g.phase === 'fiveChoice') {
    byId(g.pending.actorId).send({ type: 'fiveChoice', discardIndex: g.discard.length - 1 });
    await sleep(300); continue;
  }
  if (g.phase === 'defusePlace') {
    byId(g.pending.actorId).send({ type: 'defusePlace', position: 'random' });
    await sleep(300); continue;
  }
  // play phase
  const cur = byId(g.currentId);
  const hand = cur.view.myHand;
  const actionCard = hand.find(c => ['skip','attack','future','shuffle','favor'].includes(c));
  if (actionCard && Math.random() < 0.7) {
    const action = { kind: 'card', cards: [actionCard] };
    if (actionCard === 'favor') {
      const target = v.players.find(p => p.playing && p.alive && p.id !== cur.id);
      action.targetId = target.id;
    }
    cur.send({ type: 'declare', action });
  } else {
    cur.send({ type: 'draw' });
  }
  await sleep(350);
}
assert(host.view.phase === 'ended', `完整一局結束（${steps} 步），贏家 ${host.view.players.find(p => p.id === host.view.game.winnerId)?.name}`);
console.log('紀錄尾段:', host.view.game.log.slice(-3).join(' / '));
// 重連測試
const p2token = p2.token; p2.ws.close(); await sleep(500);
const p2b = new Client('玩家二');
await p2b.connect(room.code, p2token);
assert(p2b.id === p2.id, '斷線重連回同一座位');
// 房主主動離開 -> 房間解散，其他人收到 dissolved
host.send({ type: 'leave' });
await p2b.waitFor(v => v.dissolved || v.phase === 'dissolved', '房主離開解散', 8000);
assert(true, '房主離開，房間解散並通知其他玩家');
clients.forEach(c => { try { c.ws.close(); } catch {} });
try { p2b.ws.close(); } catch {}
console.log('\n線上整合測試全過');
process.exit(0);
