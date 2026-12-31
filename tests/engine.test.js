'use strict';
const assert = require('assert');
const E = require('../js/engine.js');
const { CARDS } = require('../js/cards.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('✔', name); }
function fresh(n, seed) { return E.createGame(Array.from({length:n},(_,i)=>'P'+(i+1)), seed||42); }
function totalCards(s){ return s.deck.length + s.discard.length + s.players.reduce((a,p)=>a+p.hand.length,0); }

test('牌組總數56與各卡數量', () => {
  const total = Object.values(CARDS).reduce((a,c)=>a+c.count,0);
  assert.strictEqual(total, 56);
  assert.strictEqual(CARDS.bomb.count,4); assert.strictEqual(CARDS.defuse.count,6);
  assert.strictEqual(CARDS.nope.count,5); assert.strictEqual(CARDS.future.count,5);
  ['attack','skip','favor','shuffle','cat1','cat2','cat3','cat4','cat5'].forEach(id=>assert.strictEqual(CARDS[id].count,4,id));
});
test('配牌：2-5人每人8張含1拆除，危機貓=人數-1，總張數守恆', () => {
  for (let n=2;n<=5;n++){
    const s=fresh(n,100+n);
    s.players.forEach(p=>{ assert.strictEqual(p.hand.length,8); assert.ok(p.hand.includes('defuse')); });
    assert.strictEqual(s.deck.filter(c=>c==='bomb').length, n-1);
    assert.strictEqual(s.deck.filter(c=>c==='defuse').length, E.defusesBackInDeck(n));
    // 在場總數 = 56 - 移出的拆除 - 移出的危機貓
    const removedDefuse = 6 - n - E.defusesBackInDeck(n);
    const removedBomb = 4 - (n-1);
    assert.strictEqual(totalCards(s), 56 - removedDefuse - removedBomb);
  }
});
test('跳過：結束回合不抽牌', () => {
  const s=fresh(3); s.players[0].hand=['skip'];
  const deckBefore=s.deck.length;
  E.declareAction(s,0,{kind:'card',cards:['skip']});
  const r=E.resolvePending(s);
  assert.strictEqual(r.cancelled,false); assert.strictEqual(s.current,1); assert.strictEqual(s.deck.length,deckBefore);
});
test('攻擊累積傳遞：2回合被攻擊再攻擊→下一位3回合', () => {
  const s=fresh(3); s.players[0].hand=['attack']; s.players[1].hand=['attack'];
  E.declareAction(s,0,{kind:'card',cards:['attack']}); E.resolvePending(s);
  assert.strictEqual(s.current,1); assert.strictEqual(s.turnsRemaining,2);
  E.declareAction(s,1,{kind:'card',cards:['attack']}); E.resolvePending(s);
  assert.strictEqual(s.current,2); assert.strictEqual(s.turnsRemaining,3); // 剩1+2
});
test('被攻擊時跳過只抵銷一個回合', () => {
  const s=fresh(2); s.turnsRemaining=2; s.players[0].hand=['skip'];
  E.declareAction(s,0,{kind:'card',cards:['skip']}); E.resolvePending(s);
  assert.strictEqual(s.current,0); assert.strictEqual(s.turnsRemaining,1);
});
test('休想奇偶：1張取消、2張生效、3張取消', () => {
  for (const [nopes,cancelled] of [[1,true],[2,false],[3,true]]){
    const s=fresh(3); s.players[0].hand=['shuffle'];
    s.players[1].hand=['nope','nope']; s.players[2].hand=['nope'];
    const deckBefore=s.deck.slice();
    E.declareAction(s,0,{kind:'card',cards:['shuffle']});
    const order=[1,2,1];
    for(let i=0;i<nopes;i++) E.applyNope(s,order[i]);
    const r=E.resolvePending(s);
    assert.strictEqual(r.cancelled,cancelled,'nopes='+nopes);
    if(cancelled) assert.deepStrictEqual(s.deck,deckBefore);
  }
});
test('休想不能連續同一人、沒休想不能出', () => {
  const s=fresh(2); s.players[0].hand=['skip']; s.players[1].hand=['nope'];
  E.declareAction(s,0,{kind:'card',cards:['skip']});
  E.applyNope(s,1);
  assert.throws(()=>E.applyNope(s,1));
  assert.throws(()=>E.applyNope(s,0)); // P1沒休想
});
test('拆除放回位置：最上面/第二張/中間/最下面', () => {
  for (const [pos,idx] of [['top',0],['second',1],['middle',2],['bottom',5]]){
    const s=fresh(2); s.players[0].hand=['defuse']; s.deck=['bomb','cat1','cat2','cat3','cat4','cat5'];
    const r=E.drawCard(s,0); assert.ok(r.needsDefusePlace);
    const placed=E.defuseAndPlace(s,0,pos);
    assert.strictEqual(placed.placedAt,idx,pos);
    assert.strictEqual(s.deck[idx],'bomb');
    assert.strictEqual(s.current,1);
  }
});
test('抽到危機貓沒拆除淘汰、手牌棄掉、最後存活獲勝', () => {
  const s=fresh(2); s.players[0].hand=['cat1','cat2']; s.deck=['bomb','cat3'];
  const r=E.drawCard(s,0);
  assert.ok(r.eliminated); assert.strictEqual(s.players[0].alive,false);
  assert.strictEqual(s.players[0].hand.length,0);
  assert.strictEqual(s.winner,1); assert.strictEqual(s.phase,'gameover');
});
test('兩張同名隨機偷一張', () => {
  const s=fresh(2); s.players[0].hand=['cat1','cat1']; s.players[1].hand=['defuse'];
  E.declareAction(s,0,{kind:'pair',cards:['cat1','cat1'],targetId:1});
  const r=E.resolvePending(s);
  assert.strictEqual(r.stolen,'defuse'); assert.ok(s.players[0].hand.includes('defuse'));
  assert.strictEqual(s.players[1].hand.length,0);
});
test('三張同名指定卡名：有就交出、沒有拿不到', () => {
  const s=fresh(2); s.players[0].hand=['cat2','cat2','cat2']; s.players[1].hand=['defuse','skip'];
  E.declareAction(s,0,{kind:'triple',cards:['cat2','cat2','cat2'],targetId:1,namedCard:'defuse'});
  assert.strictEqual(E.resolvePending(s).stolen,'defuse');
  const s2=fresh(2); s2.players[0].hand=['cat2','cat2','cat2']; s2.players[1].hand=['skip'];
  E.declareAction(s2,0,{kind:'triple',cards:['cat2','cat2','cat2'],targetId:1,namedCard:'defuse'});
  assert.strictEqual(E.resolvePending(s2).stolen,undefined);
});
test('五張不同從棄牌堆選一張；五張有重複名稱不合法', () => {
  const s=fresh(2);
  s.players[0].hand=['cat1','cat2','cat3','cat4','cat5']; s.discard=['defuse','skip'];
  assert.throws(()=>E.declareAction(s,0,{kind:'five',cards:['cat1','cat1','cat2','cat3','cat4']}));
  E.declareAction(s,0,{kind:'five',cards:['cat1','cat2','cat3','cat4','cat5']});
  const r=E.resolvePending(s); assert.ok(r.needsFiveChoice);
  assert.strictEqual(E.resolveFive(s,0),'defuse');
  assert.ok(s.players[0].hand.includes('defuse'));
});
test('恩惠：對方自選一張交出', () => {
  const s=fresh(2); s.players[0].hand=['favor']; s.players[1].hand=['cat1','defuse'];
  E.declareAction(s,0,{kind:'card',cards:['favor'],targetId:1});
  assert.ok(E.resolvePending(s).needsFavorChoice);
  E.resolveFavor(s,'cat1');
  assert.ok(s.players[0].hand.includes('cat1'));
});
test('預見未來看上3張不改變順序', () => {
  const s=fresh(2); s.players[0].hand=['future']; s.deck=['cat1','bomb','skip','cat2'];
  E.declareAction(s,0,{kind:'card',cards:['future']});
  const r=E.resolvePending(s);
  assert.deepStrictEqual(r.peek,['cat1','bomb','skip']);
  assert.deepStrictEqual(s.deck,['cat1','bomb','skip','cat2']);
});
test('非法操作：不是你的回合、普通貓單出、重複出牌', () => {
  const s=fresh(2); s.players[1].hand=['skip'];
  assert.throws(()=>E.declareAction(s,1,{kind:'card',cards:['skip']}));
  s.players[0].hand=['cat1'];
  assert.throws(()=>E.declareAction(s,0,{kind:'card',cards:['cat1']}));
  s.players[0].hand=['skip'];
  E.declareAction(s,0,{kind:'card',cards:['skip']});
  assert.throws(()=>E.declareAction(s,0,{kind:'card',cards:['skip']})); // 反制窗口中
  assert.throws(()=>E.drawCard(s,0));
});
test('淘汰玩家自動跳過', () => {
  const s=fresh(3); s.players[1].alive=false; s.players[1].hand=[];
  s.players[0].hand=['skip'];
  E.declareAction(s,0,{kind:'card',cards:['skip']}); E.resolvePending(s);
  assert.strictEqual(s.current,2);
});
console.log('\n全部通過：'+passed+' 項測試');
