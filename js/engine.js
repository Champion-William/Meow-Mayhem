// 喵星危機 規則引擎（純邏輯，無 DOM）。瀏覽器與 Node 共用。
// 線上模式把同一套引擎搬到 Cloudflare Worker 伺服器做權威驗證。
(function (root) {
  'use strict';
  var Cards = (typeof module !== 'undefined' && module.exports)
    ? require('./cards.js') : root.MeowCards;
  var CARDS = Cards.CARDS;

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function fail(msg) { var e = new Error(msg); e.code = 'ILLEGAL'; throw e; }
  function countIn(hand, id) { return hand.filter(function (c) { return c === id; }).length; }
  function removeCards(hand, ids) {
    ids.forEach(function (id) {
      var i = hand.indexOf(id);
      if (i < 0) fail('手牌裡沒有這張牌：' + id);
      hand.splice(i, 1);
    });
  }

  // 剩餘拆除洗回牌庫張數：2-3人2張、4人2張、5人1張
  function defusesBackInDeck(n) { return n >= 5 ? 1 : 2; }

  function createGame(names, seed) {
    if (!Array.isArray(names) || names.length < 2 || names.length > 5) fail('玩家人數需為 2～5 人');
    var rng = mulberry32(seed == null ? (Date.now() % 2147483647) : seed);
    var n = names.length;
    // 組牌：先拿掉危機貓與拆除
    var pool = [];
    Object.keys(CARDS).forEach(function (id) {
      if (id === 'bomb' || id === 'defuse') return;
      for (var i = 0; i < CARDS[id].count; i++) pool.push(id);
    });
    shuffle(pool, rng);
    var players = names.map(function (name, i) {
      return { id: i, name: String(name || ('玩家' + (i + 1))).slice(0, 12), alive: true, hand: ['defuse'] };
    });
    for (var r = 0; r < 7; r++) players.forEach(function (p) { p.hand.push(pool.pop()); });
    var deck = pool.slice();
    for (var d = 0; d < defusesBackInDeck(n); d++) deck.push('defuse');
    for (var b = 0; b < n - 1; b++) deck.push('bomb');
    shuffle(deck, rng);
    return {
      players: players, deck: deck, discard: [],
      current: 0, turnsRemaining: 1, phase: 'play', // play|nope|favorChoice|defusePlace|gameover
      pending: null, winner: null, log: ['遊戲開始！每人 8 張手牌，牌庫 ' + deck.length + ' 張。'],
      seed: seed == null ? null : seed, _rngState: Math.floor(rng() * 1e9)
    };
  }
  function rngOf(state) {
    state._rngState = (state._rngState * 1103515245 + 12345) % 2147483648;
    return mulberry32(state._rngState);
  }
  function alivePlayers(state) { return state.players.filter(function (p) { return p.alive; }); }
  function nextAlive(state, from) {
    var n = state.players.length;
    for (var i = 1; i <= n; i++) {
      var idx = (from + i) % n;
      if (state.players[idx].alive) return idx;
    }
    return from;
  }
  function log(state, msg) { state.log.push(msg); if (state.log.length > 80) state.log.shift(); }

  function checkWinner(state) {
    var alive = alivePlayers(state);
    if (alive.length === 1) {
      state.winner = alive[0].id; state.phase = 'gameover';
      log(state, '🏆 ' + alive[0].name + ' 是最後存活的玩家，獲勝！');
      return true;
    }
    return false;
  }
  // 結束目前這一個回合（抽牌/跳過共用）：還有剩餘回合就同一人繼續
  function endOneTurn(state) {
    state.turnsRemaining -= 1;
    if (state.turnsRemaining > 0) {
      log(state, state.players[state.current].name + ' 還有 ' + state.turnsRemaining + ' 個回合。');
    } else {
      state.current = nextAlive(state, state.current);
      state.turnsRemaining = 1;
    }
    state.phase = 'play';
  }

  var ACTION_CARDS = ['skip', 'attack', 'future', 'shuffle', 'favor'];
  // 宣告行動（進入休想反制窗口）。action: {kind:'card'|'pair'|'triple'|'five', cards:[ids], targetId?, namedCard?}
  function declareAction(state, playerId, action) {
    if (state.phase !== 'play') fail('現在不能出牌');
    if (playerId !== state.current) fail('還沒輪到你');
    var p = state.players[playerId];
    if (!p.alive) fail('已淘汰玩家不能出牌');
    if (!action || !Array.isArray(action.cards) || !action.cards.length) fail('沒有選擇卡牌');
    action.cards.forEach(function (id) { if (!CARDS[id]) fail('未知卡牌'); });
    // 驗證手牌足夠（不先移除，反制窗口結束才結算；但先扣下避免重複使用）
    var handCopy = p.hand.slice();
    removeCards(handCopy, action.cards);
    if (action.kind === 'card') {
      if (action.cards.length !== 1 || ACTION_CARDS.indexOf(action.cards[0]) < 0)
        fail('這張牌不能這樣出（拆除/休想/危機貓/普通貓不能單獨出）');
      if (action.cards[0] === 'favor' || action.cards[0] === 'attack') { if (action.targetId != null) validateTarget(state, playerId, action.targetId); }
    } else if (action.kind === 'pair') {
      if (action.cards.length !== 2 || action.cards[0] !== action.cards[1]) fail('兩張組合技需兩張同名牌');
      if (action.cards[0] === 'bomb') fail('危機貓不能組組合技');
      validateTarget(state, playerId, action.targetId);
    } else if (action.kind === 'triple') {
      if (action.cards.length !== 3 || action.cards[0] !== action.cards[1] || action.cards[1] !== action.cards[2])
        fail('三張組合技需三張同名牌');
      if (action.cards[0] === 'bomb') fail('危機貓不能組組合技');
      validateTarget(state, playerId, action.targetId);
      if (!CARDS[action.namedCard] || action.namedCard === 'bomb') fail('請指定要索取的卡牌名稱');
    } else if (action.kind === 'five') {
      var uniq = {};
      action.cards.forEach(function (c) { uniq[c] = true; });
      if (action.cards.length !== 5 || Object.keys(uniq).length !== 5) fail('五張組合技需五張不同名稱的牌');
      if (uniq.bomb) fail('危機貓不能組組合技');
      if (!state.discard.length) fail('棄牌堆是空的');
    } else fail('未知行動');
    removeCards(p.hand, action.cards);
    state.pending = {
      actor: playerId, kind: action.kind, cards: action.cards.slice(),
      targetId: action.targetId == null ? null : action.targetId,
      namedCard: action.namedCard || null, nopeCount: 0, nopeBy: []
    };
    state.phase = 'nope';
    log(state, p.name + ' 出了 ' + describe(state.pending) + '，等待休想反制…');
    return state.pending;
  }
  function validateTarget(state, playerId, targetId) {
    if (targetId == null || !state.players[targetId]) fail('請指定一位玩家');
    if (targetId === playerId) fail('不能指定自己');
    if (!state.players[targetId].alive) fail('對方已淘汰');
  }
  function describe(pending) {
    var names = pending.cards.map(function (c) { return CARDS[c].name; }).join('＋');
    if (pending.kind === 'pair') return '兩張組合技（' + names + '）';
    if (pending.kind === 'triple') return '三張組合技（' + names + '，索取「' + CARDS[pending.namedCard].name + '」）';
    if (pending.kind === 'five') return '五張不同組合技（' + names + '）';
    return '「' + names + '」';
  }
  // 休想反制：任何存活玩家（上一位出休想者除外需交替由 UI 流程保證，這裡也擋連續同一人）
  function applyNope(state, playerId) {
    if (state.phase !== 'nope' || !state.pending) fail('現在沒有可反制的行動');
    var p = state.players[playerId];
    if (!p || !p.alive) fail('已淘汰玩家不能出休想');
    if (state.pending.nopeCount === 0 && playerId === state.pending.actor) fail('不能休想自己的行動');
    if (state.pending.nopeBy[state.pending.nopeBy.length - 1] === playerId) fail('不能連續自己反制自己，要等其他人');
    if (countIn(p.hand, 'nope') < 1) fail('你沒有休想卡');
    removeCards(p.hand, ['nope']);
    state.discard.push('nope');
    state.pending.nopeCount += 1;
    state.pending.nopeBy.push(playerId);
    log(state, p.name + ' 出了休想卡！（第 ' + state.pending.nopeCount + ' 張）');
    return state.pending.nopeCount;
  }
  // 反制窗口結束後結算。回傳 {cancelled, effect...}；恩惠/五張需後續選擇時 phase 會改變
  function resolvePending(state) {
    if (state.phase !== 'nope' || !state.pending) fail('沒有待結算的行動');
    var pending = state.pending;
    var actor = state.players[pending.actor];
    state.discard.push.apply(state.discard, pending.cards);
    state.pending = null;
    if (pending.nopeCount % 2 === 1) {
      log(state, '🚫 休想成功，' + actor.name + ' 的行動被取消了！');
      state.phase = 'play';
      return { cancelled: true };
    }
    if (pending.nopeCount > 0) log(state, '休想被反制，行動照常生效！');
    var result = { cancelled: false, kind: pending.kind };
    if (pending.kind === 'card') {
      var card = pending.cards[0];
      result.card = card;
      if (card === 'skip') { log(state, actor.name + ' 跳過這個回合。'); endOneTurn(state); result.turnEnded = true; }
      else if (card === 'attack') {
        var next = (pending.targetId != null && state.players[pending.targetId] && state.players[pending.targetId].alive)
          ? pending.targetId : nextAlive(state, state.current);
        var passed = (state.turnsRemaining - 1) + 2;
        log(state, '⚔️ ' + actor.name + ' 攻擊！' + state.players[next].name + ' 要連續進行 ' + passed + ' 個回合。');
        state.current = next; state.turnsRemaining = passed; state.phase = 'play';
        result.turnEnded = true;
      }
      else if (card === 'shuffle') { shuffle(state.deck, rngOf(state)); log(state, actor.name + ' 把牌庫洗混了🌀'); state.phase = 'play'; }
      else if (card === 'future') { result.peek = state.deck.slice(0, 3); state.phase = 'play'; }
      else if (card === 'favor') {
        if (!state.players[pending.targetId].hand.length) {
          log(state, state.players[pending.targetId].name + ' 沒有手牌可交。');
          state.phase = 'play'; result.noFavor = true;
        } else {
          state.pending = { actor: pending.actor, targetId: pending.targetId, kind: 'favorChoice' };
          state.phase = 'favorChoice';
          result.needsFavorChoice = true;
        }
      }
    } else if (pending.kind === 'pair') {
      var target = state.players[pending.targetId];
      if (!target.hand.length) { log(state, target.name + ' 沒有手牌可偷。'); }
      else {
        var rng = rngOf(state);
        var idx = Math.floor(rng() * target.hand.length);
        var stolen = target.hand.splice(idx, 1)[0];
        actor.hand.push(stolen);
        result.stolen = stolen; result.stolenFrom = pending.targetId;
        log(state, actor.name + ' 隨機偷走 ' + target.name + ' 一張手牌。');
      }
      state.phase = 'play';
    } else if (pending.kind === 'triple') {
      var t2 = state.players[pending.targetId];
      var i2 = t2.hand.indexOf(pending.namedCard);
      if (i2 >= 0) {
        t2.hand.splice(i2, 1); actor.hand.push(pending.namedCard);
        result.stolen = pending.namedCard; result.stolenFrom = pending.targetId;
        log(state, t2.name + ' 交出「' + CARDS[pending.namedCard].name + '」給 ' + actor.name + '。');
      } else log(state, t2.name + ' 沒有「' + CARDS[pending.namedCard].name + '」，什麼都沒拿到。');
      state.phase = 'play';
    } else if (pending.kind === 'five') {
      state.pending = { actor: pending.actor, kind: 'fiveChoice' };
      state.phase = 'fiveChoice';
      result.needsFiveChoice = true;
    }
    return result;
  }
  function resolveFavor(state, cardId) {
    if (state.phase !== 'favorChoice' || !state.pending) fail('現在不是恩惠選牌階段');
    var target = state.players[state.pending.targetId];
    var actor = state.players[state.pending.actor];
    if (!target.hand.length) { state.pending = null; state.phase = 'play'; return null; }
    if (target.hand.indexOf(cardId) < 0) fail('對方沒有這張牌');
    removeCards(target.hand, [cardId]);
    actor.hand.push(cardId);
    log(state, target.name + ' 把一張手牌交給 ' + actor.name + '。');
    state.pending = null; state.phase = 'play';
    return cardId;
  }
  function resolveFive(state, discardIndex) {
    if (state.phase !== 'fiveChoice' || !state.pending) fail('現在不是五張組合技選牌階段');
    if (discardIndex < 0 || discardIndex >= state.discard.length) fail('棄牌堆沒有這張牌');
    var card = state.discard.splice(discardIndex, 1)[0];
    state.players[state.pending.actor].hand.push(card);
    log(state, state.players[state.pending.actor].name + ' 從棄牌堆拿回「' + CARDS[card].name + '」。');
    state.pending = null; state.phase = 'play';
    return card;
  }
  // 抽牌結束回合。回傳 {card, bomb, eliminated, needsDefusePlace, winner}
  function drawCard(state, playerId) {
    if (state.phase !== 'play') fail('現在不能抽牌');
    if (playerId !== state.current) fail('還沒輪到你');
    if (!state.deck.length) fail('牌庫空了（不應發生）');
    var p = state.players[playerId];
    var card = state.deck.shift();
    if (card !== 'bomb') {
      p.hand.push(card);
      log(state, p.name + ' 抽了一張牌，回合結束。');
      endOneTurn(state);
      return { card: card, bomb: false };
    }
    log(state, '💥 ' + p.name + ' 抽到危機貓！');
    if (countIn(p.hand, 'defuse') > 0) {
      state.pending = { actor: playerId, kind: 'defusePlace' };
      state.phase = 'defusePlace';
      return { card: card, bomb: true, needsDefusePlace: true };
    }
    // 淘汰：手牌全棄，危機貓也進棄牌堆
    state.discard.push.apply(state.discard, p.hand);
    p.hand = []; p.alive = false;
    state.discard.push('bomb');
    log(state, '☠️ ' + p.name + ' 沒有拆除卡，被淘汰了！');
    if (checkWinner(state)) return { card: card, bomb: true, eliminated: true, winner: state.winner };
    state.current = nextAlive(state, playerId);
    state.turnsRemaining = 1; state.phase = 'play';
    return { card: card, bomb: true, eliminated: true };
  }
  // 拆除：position 可為 'top'|'second'|'third'|'middle'|'bottom'|'random' 或數字 index
  function defuseAndPlace(state, playerId, position) {
    if (state.phase !== 'defusePlace' || !state.pending) fail('現在不是拆除階段');
    if (state.pending.actor !== playerId) fail('不是你抽到的危機貓');
    var p = state.players[playerId];
    removeCards(p.hand, ['defuse']);
    state.discard.push('defuse');
    var len = state.deck.length, idx;
    if (typeof position === 'number') idx = Math.max(0, Math.min(len, position));
    else if (position === 'top') idx = 0;
    else if (position === 'second') idx = Math.min(1, len);
    else if (position === 'third') idx = Math.min(2, len);
    else if (position === 'middle') idx = Math.floor(len / 2);
    else if (position === 'bottom') idx = len;
    else if (position === 'random') idx = Math.floor(rngOf(state)() * (len + 1));
    else fail('未知放回位置');
    state.deck.splice(idx, 0, 'bomb');
    state.pending = null;
    log(state, '✂️ ' + p.name + ' 拆除了危機貓，悄悄放回牌庫…');
    endOneTurn(state);
    return { placedAt: idx };
  }

  var api = {
    createGame: createGame, declareAction: declareAction, applyNope: applyNope,
    resolvePending: resolvePending, resolveFavor: resolveFavor, resolveFive: resolveFive,
    drawCard: drawCard, defuseAndPlace: defuseAndPlace,
    defusesBackInDeck: defusesBackInDeck, describe: describe, shuffle: shuffle, mulberry32: mulberry32
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MeowEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
