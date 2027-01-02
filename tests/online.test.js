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
ok('房主主動離開立即解散（等候室與遊戲中）', () => {
  const s = Core.createRoom('BBB222', 'H', true);
  Core.joinRoom(s, 'P');
  Core.handleAction(s, s.hostId, { type: 'leave', opId: 'lv1' });
  assert.strictEqual(s.phase, 'dissolved');
  assert.strictEqual(Core.viewFor(s, s.players[1].id).dissolved, true);
  assert.throws(() => Core.joinRoom(s, '遲到'), /房間已結束/);
  const g = setup(2);
  Core.handleAction(g.s, g.host.id, { type: 'leave', opId: 'lv2' });
  assert.strictEqual(g.s.phase, 'dissolved');
});
ok('房主斷線寬限：重連不解散、逾時解散', () => {
  const { s, host, others } = setup(2);
  const now = Date.now();
  const r = Core.onDisconnect(s, host.id, now);
  assert.strictEqual(s.phase, 'playing');
  assert.strictEqual(r.alarmAt, now + Core.HOST_GRACE_MS);
  Core.onReconnect(s, host.id);
  assert.strictEqual(s.hostGraceAt, null);
  Core.handleTimeout(s, now + Core.HOST_GRACE_MS + 1);
  assert.strictEqual(s.phase, 'playing'); // 已重連不解散
  Core.onDisconnect(s, host.id, now);
  Core.handleTimeout(s, now + Core.HOST_GRACE_MS + 1);
  assert.strictEqual(s.phase, 'dissolved');
});
ok('非房主離開不解散；等候室移除、遊戲中保留座位', () => {
  const s = Core.createRoom('CCC333', 'H', true);
  const p = Core.joinRoom(s, 'P');
  Core.handleAction(s, p.id, { type: 'leave', opId: 'lv1' });
  assert.strictEqual(s.players.length, 1);
  assert.strictEqual(s.phase, 'lobby');
  const g = setup(2);
  Core.handleAction(g.s, g.others[0].id, { type: 'leave', opId: 'lv2' });
  assert.strictEqual(g.s.phase, 'playing');
  assert.strictEqual(g.s.players.length, 2);
});
ok('遊戲開始後加入被拒（明確錯誤）', () => {
  const { s } = setup(2);
  assert.throws(() => Core.joinRoom(s, '遲到'), /遊戲已開始，無法加入/);
});
ok('休想窗口 10 秒', () => {
  assert.strictEqual(Core.NOPE_WINDOW_MS, 10000);
  const { s, host } = setup(2);
  s.game.players[0].hand = ['skip', 'defuse'];
  const now = Date.now();
  const r = Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['skip'] } }, now);
  assert.strictEqual(s.deadline.at, now + 10000);
  assert.strictEqual(r.alarmAt, now + 10000);
});
ok('不能休想自己的行動；被休想後可反制', () => {
  const { s, host, others } = setup(3);
  s.game.players[0].hand = ['attack', 'defuse', 'nope'];
  s.game.players[1].hand = ['nope', 'defuse'];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1', action: { kind: 'card', cards: ['attack'] } });
  assert.ok(!Core.nopeEligible(s).includes(host.id), '發起者不在可休想名單');
  assert.throws(() => Core.handleAction(s, host.id, { type: 'nope', opId: 'n0' }), /輪不到你出休想/);
  assert.throws(() => Core.handleAction(s, host.id, { type: 'passNope', opId: 'p0' }), /不需要你表態/);
  Core.handleAction(s, others[0].id, { type: 'nope', opId: 'n1' });
  assert.ok(Core.nopeEligible(s).includes(host.id), '被休想後發起者可反制');
  assert.ok(!Core.nopeEligible(s).includes(others[0].id), '剛出休想者不能連續出');
  Core.handleAction(s, host.id, { type: 'nope', opId: 'n2' }); // 合法反制
  assert.strictEqual(s.game.pending.nopeCount, 2);
});
ok('偷牌資訊只給拿到的人（兩張/三張/恩惠/五張）', () => {
  // 兩張隨機偷
  let g = setup(2);
  g.s.game.players[0].hand = ['cat1', 'cat1', 'defuse'];
  g.s.game.players[1].hand = ['shuffle'];
  Core.handleAction(g.s, g.host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'pair', cards: ['cat1', 'cat1'], targetId: g.others[0].id } });
  Core.handleAction(g.s, g.others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.card, 'shuffle');
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.kind, 'pair');
  assert.strictEqual(Core.viewFor(g.s, g.others[0].id).gain, null);
  assert.ok(!Core.viewFor(g.s, g.others[0].id).notice.includes('洗混'), '公開通知不洩漏牌面');
  // 三張指定偷
  g = setup(2);
  g.s.game.players[0].hand = ['cat2', 'cat2', 'cat2'];
  g.s.game.players[1].hand = ['defuse', 'cat1'];
  Core.handleAction(g.s, g.host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'triple', cards: ['cat2', 'cat2', 'cat2'], targetId: g.others[0].id, namedCard: 'defuse' } });
  Core.handleAction(g.s, g.others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.card, 'defuse');
  assert.strictEqual(Core.viewFor(g.s, g.others[0].id).gain, null);
  // 恩惠
  g = setup(2);
  g.s.game.players[0].hand = ['favor'];
  g.s.game.players[1].hand = ['attack'];
  Core.handleAction(g.s, g.host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'card', cards: ['favor'], targetId: g.others[0].id } });
  Core.handleAction(g.s, g.others[0].id, { type: 'passNope', opId: 'p1' });
  Core.handleAction(g.s, g.others[0].id, { type: 'favorChoice', opId: 'f1', cardId: 'attack' });
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.card, 'attack');
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.kind, 'favor');
  assert.strictEqual(Core.viewFor(g.s, g.others[0].id).gain, null);
  // 五張
  g = setup(2);
  g.s.game.players[0].hand = ['cat1', 'cat2', 'cat3', 'cat4', 'cat5'];
  g.s.game.discard = ['shuffle'];
  Core.handleAction(g.s, g.host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'five', cards: ['cat1', 'cat2', 'cat3', 'cat4', 'cat5'] } });
  Core.handleAction(g.s, g.others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(g.s.game.phase, 'fiveChoice');
  const idx = g.s.game.discard.indexOf('shuffle');
  Core.handleAction(g.s, g.host.id, { type: 'fiveChoice', opId: 'f1', discardIndex: idx });
  assert.strictEqual(Core.viewFor(g.s, g.host.id).gain.card, 'shuffle');
  assert.strictEqual(Core.viewFor(g.s, g.others[0].id).gain, null);
});
ok('恩惠對方沒手牌不卡局', () => {
  const { s, host, others } = setup(2);
  s.game.players[0].hand = ['favor', 'defuse'];
  s.game.players[1].hand = [];
  Core.handleAction(s, host.id, { type: 'declare', opId: 'd1',
    action: { kind: 'card', cards: ['favor'], targetId: others[0].id } });
  Core.handleAction(s, others[0].id, { type: 'passNope', opId: 'p1' });
  assert.strictEqual(s.game.phase, 'play');
});
ok('滿房與開始後不能加入', () => {
  const { s } = setup(2);
  assert.throws(() => Core.joinRoom(s, '遲到'));
});

ok('房主踢人：等候室移除、遊戲中淘汰且憑證失效、再來一場清除', () => {
  const s = Core.createRoom('KICK11', 'H', true);
  const p = Core.joinRoom(s, 'P'); const oldToken = p.token;
  assert.throws(() => Core.handleAction(s, p.id, { type: 'kick', opId: 'k0', targetId: s.hostId }), /只有房主/);
  const r = Core.handleAction(s, s.hostId, { type: 'kick', opId: 'k1', targetId: p.id });
  assert.strictEqual(r.kickedId, p.id);
  assert.strictEqual(s.players.length, 1);
  assert.strictEqual(Core.byToken(s, oldToken), undefined);
  const g = setup(3);
  const victim = g.others[0]; const vt = victim.token;
  g.s.game.current = 1; // 輪到被踢者
  Core.handleAction(g.s, g.host.id, { type: 'kick', opId: 'k2', targetId: victim.id });
  assert.strictEqual(g.s.game.players[1].alive, false);
  assert.strictEqual(g.s.game.players[1].hand.length, 0);
  assert.notStrictEqual(g.s.game.current, 1);
  assert.strictEqual(Core.byToken(g.s, vt), undefined);
  assert.strictEqual(Core.viewFor(g.s, g.host.id).players[1].kicked, true);
  // 結束後回等候室：被踢者被清除
  g.s.phase = 'ended';
  Core.handleAction(g.s, g.host.id, { type: 'rematch', opId: 'rm1' });
  assert.strictEqual(g.s.phase, 'lobby');
  assert.ok(!g.s.players.some(x => x.id === victim.id));
});
ok('房主斷線寬限拉長到 3 分鐘', () => {
  assert.strictEqual(Core.HOST_GRACE_MS, 180000);
});

console.log(`\n線上核心測試 ${passed} 項全過`);
