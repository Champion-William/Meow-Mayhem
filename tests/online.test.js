// 線上房間核心測試：資訊隔離、休想流程、防重複、逾時、房主轉移
const assert = require('assert');
const Core = require('../worker/room-core.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('✓', name); }
function setup(n = 3) {
  const s = Core.createRoom('ABC234', '房主', true);
  const host = s.players[0]; host.connected = true;
  const others = [];
  for (let i = 1; i < n; i++) { const p = Core.joinRoom(s, '玩家' + (i + 1)); p.connected = true; others.push(p); }
  Core.handleAction(s, host.id, { type: 'start', opId: 'start1' });
  return { s, host, others, all: s.players.slice() };
}

ok('建房/加入/開始，每人 8 張', () => {
  const { s } = setup(4);
  assert.strictEqual(s.phase, 'playing');
  s.game.players.forEach(p => assert.strictEqual(p.hand.length, 8));
});
ok('資訊隔離：view 不含他人手牌與牌庫', () => {
  const { s, host } = setup(3);
  const v = Core.viewFor(s, host.id);
  const raw = JSON.stringify(v);
  assert.ok(!raw.includes('"deck":'), '不應有 deck 欄位');
  assert.ok(!raw.includes(host.token), '不應洩漏 token');
  s.players.slice(1).forEach(p => assert.ok(!raw.includes(p.token)));
  assert.strictEqual(v.myHand.length, 8);
  assert.strictEqual(v.players[1].handCount, 8);
  assert.strictEqual(v.game.deckCount, s.game.deck.length);
});
ok('房主不參賽也能開局', () => {
  const s = Core.createRoom('XYZ789', '主持人', false);
  const a = Core.joinRoom(s, 'A'), b = Core.joinRoom(s, 'B');
  Core.handleAction(s, s.hostId, { type: 'start', opId: 's1' });
  assert.strictEqual(s.seatMap.length, 2);
  assert.strictEqual(Core.viewFor(s, s.hostId).myHand, null);
});
ok('非法操作被拒：非回合出牌/非房主開始', () => {
  const { s, others } = setup(3);
  assert.throws(() => Core.handleAction(s, others[0].id,
    { type: 'declare', opId: 'x1', action: { kind: 'card', cards: ['skip'] } }));
  const s2 = Core.createRoom('AAA111', 'H', true);
  const p = Core.joinRoom(s2, 'P');
  assert.throws(() => Core.handleAction(s2, p.id, { type: 'start', opId: 'x2' }));
});
ok('防重複 opId', () => {
  const { s, host } = setup(2);
  s.game.players[0].hand = ['shuffle', 'defuse'];
  const msg = { type: 'declare', opId: 'dup1', action: { kind: 'card', cards: ['shuffle'] } };
  Core.handleAction(s, host.id, msg);
  const r = Core.handleAction(s, host.id, msg);
  assert.strictEqual(r.duplicate, true);
});
ok('休想窗口：全員放棄後結算生效', () => {
  const { s, host, others } = setup(3);
  s.game.players[0].hand = ['skip', 'defuse'];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['skip'] } });
  assert.strictEqual(s.game.phase, 'nope');
  others.forEach((p, i) => Core.handleAction(s, p.id, { type: 'passNope', opId: 'p' + i }));
  assert.strictEqual(s.game.phase, 'play');
  assert.strictEqual(s.game.current, 1); // 跳過生效換下一位
});
ok('休想奇偶：1 張取消、反制後生效', () => {
  const { s, host, others } = setup(3);
  s.game.players[0].hand = ['attack', 'defuse', 'nope'];
  s.game.players[1].hand = ['nope', 'defuse'];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['attack'] } });
  Core.handleAction(s, others[0].id, { type: 'nope', opId: 'n1' });
  // 行動者可反制
  Core.handleAction(s, host.id, { type: 'nope', opId: 'n2' });
  Core.handleAction(s, others[0].id, { type: 'passNope', opId: 'p1' });
  Core.handleAction(s, others[1].id, { type: 'passNope', opId: 'p2' });
  assert.strictEqual(s.game.current, 1);
  assert.strictEqual(s.game.turnsRemaining, 2); // 攻擊生效
});
ok('休想逾時自動結算', () => {
  const { s, host } = setup(2);
  s.game.players[0].hand = ['skip', 'defuse'];
  const now = Date.now();
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['skip'] } }, now);
  Core.handleTimeout(s, now + Core.NOPE_WINDOW_MS + 1);
  assert.strictEqual(s.game.phase, 'play');
  assert.strictEqual(s.game.current, 1);
});
ok('預見未來只給本人', () => {
  const { s, host, others } = setup(2);
  s.game.players[0].hand = ['future', 'defuse'];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['future'] } });
  Core.handleAction(s, others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(Core.viewFor(s, host.id).peek.length, 3);
  assert.strictEqual(Core.viewFor(s, others[0].id).peek, null);
});
ok('恩惠：只有被指定者能選牌', () => {
  const { s, host, others } = setup(2);
  s.game.players[0].hand = ['favor', 'defuse'];
  s.game.players[1].hand = ['cat1', 'defuse'];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'card', cards: ['favor'], targetId: others[0].id } });
  Core.handleAction(s, others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(s.game.phase, 'favorChoice');
  assert.throws(() => Core.handleAction(s, host.id, { type: 'favorChoice', opId: 'f0', cardId: 'cat1' }));
  Core.handleAction(s, others[0].id, { type: 'favorChoice', opId: 'f1', cardId: 'cat1' });
  assert.ok(s.game.players[0].hand.includes('cat1'));
});
ok('抽到危機貓拆除放回 + 淘汰勝利', () => {
  const { s, host, others } = setup(2);
  s.game.deck = ['bomb'];
  s.game.players[0].hand = ['defuse'];
  Core.handleAction(s, host.id, { type: 'draw', opId: 'dr1' });
  assert.strictEqual(s.game.phase, 'defusePlace');
  Core.handleAction(s, host.id, { type: 'defusePlace', opId: 'dp1', position: 'top' });
  assert.strictEqual(s.game.deck[0], 'bomb');
  s.game.players[1].hand = ['cat1'];
  Core.handleAction(s, others[0].id, { type: 'draw', opId: 'dr2' });
  assert.strictEqual(s.phase, 'ended');
  assert.strictEqual(Core.viewFor(s, host.id).game.winnerId, host.id);
});
ok('等候室房主離線轉移', () => {
  const s = Core.createRoom('BBB222', 'H', true);
  const p = Core.joinRoom(s, 'P'); p.connected = true;
  Core.onDisconnect(s, s.hostId);
  assert.strictEqual(s.hostId, p.id);
});
ok('滿房與開始後不能加入', () => {
  const { s } = setup(2);
  assert.throws(() => Core.joinRoom(s, '遲到'));
});
console.log(`\n線上核心測試 ${passed} 項全過`);
