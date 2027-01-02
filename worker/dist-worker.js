// 卡牌定義（原創名稱與美術）。瀏覽器與 Node 測試共用。
(function (root) {
  'use strict';
  var CARDS = {
    bomb:    { id:'bomb',    name:'危機貓',     kind:'danger', count:4, color:'#e63946', icon:'💥', desc:'抽到它又沒有拆除卡，就淘汰！', art:'assets/bomb.svg' },
    defuse:  { id:'defuse',  name:'拆除卡',     kind:'action', count:6, color:'#2a9d8f', icon:'✂️', desc:'解除危機貓，並自選位置放回牌庫。', art:'assets/defuse.svg' },
    nope:    { id:'nope',    name:'休想卡',     kind:'action', count:5, color:'#6a4c93', icon:'🚫', desc:'任何時候取消行動卡或組合技，可連續反制。不能擋危機貓與拆除。', art:'assets/nope.svg' },
    future:  { id:'future',  name:'預見未來卡', kind:'action', count:5, color:'#4361ee', icon:'🔮', desc:'私下查看牌庫最上方三張，原順序放回。', art:'assets/future.svg' },
    attack:  { id:'attack',  name:'攻擊卡',     kind:'action', count:4, color:'#f77f00', icon:'⚔️', desc:'結束回合不抽牌，指定一位玩家連續進行兩個回合。', art:'assets/attack.svg' },
    skip:    { id:'skip',    name:'跳過卡',     kind:'action', count:4, color:'#43aa8b', icon:'⏭️', desc:'結束一個回合，不用抽牌。', art:'assets/skip.svg' },
    favor:   { id:'favor',   name:'恩惠卡',     kind:'action', count:4, color:'#ef476f', icon:'🎁', desc:'指定一位玩家，由對方自選一張手牌給你。', art:'assets/favor.svg' },
    shuffle: { id:'shuffle', name:'洗混卡',     kind:'action', count:4, color:'#118ab2', icon:'🌀', desc:'重新洗亂整個牌庫。', art:'assets/shuffle.svg' },
    cat1: { id:'cat1', name:'奶茶貓', kind:'cat', count:4, color:'#c08552', icon:'🧋', desc:'單獨無效果。湊組合技偷牌！', art:'assets/cat1.svg' },
    cat2: { id:'cat2', name:'星塵貓', kind:'cat', count:4, color:'#5e60ce', icon:'⭐', desc:'單獨無效果。湊組合技偷牌！', art:'assets/cat2.svg' },
    cat3: { id:'cat3', name:'壽司貓', kind:'cat', count:4, color:'#e07a5f', icon:'🍣', desc:'單獨無效果。湊組合技偷牌！', art:'assets/cat3.svg' },
    cat4: { id:'cat4', name:'魔法貓', kind:'cat', count:4, color:'#9b5de5', icon:'🪄', desc:'單獨無效果。湊組合技偷牌！', art:'assets/cat4.svg' },
    cat5: { id:'cat5', name:'海盜貓', kind:'cat', count:4, color:'#277da1', icon:'🏴‍☠️', desc:'單獨無效果。湊組合技偷牌！', art:'assets/cat5.svg' }
  };
  var api = { CARDS: CARDS, CARD_IDS: Object.keys(CARDS) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MeowCards = api;
})(typeof window !== 'undefined' ? window : globalThis);

;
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

;
// 線上房間核心邏輯（伺服器權威）。無 Cloudflare API 依賴，可在 Node 測試。
// 狀態只存在伺服器；viewFor() 是唯一送往前端的資料形狀，嚴格資訊隔離。
(function (root) {
  'use strict';
  var E = (typeof module !== 'undefined' && module.exports)
    ? require('../js/engine.js') : root.MeowEngine;

  var NOPE_WINDOW_MS = 10000;      // 休想反制窗口
  var CHOICE_TIMEOUT_MS = 60000;   // 恩惠/五張/拆除選擇逾時自動處理
  var HOST_GRACE_MS = 180000;      // 房主斷線寬限 3 分鐘（手機切背景/換網路），逾時解散房間

  function fail(msg) { var e = new Error(msg); e.code = 'ILLEGAL'; throw e; }
  function uid() {
    var a = new Uint8Array(16);
    (root.crypto || require('crypto').webcrypto).getRandomValues(a);
    return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function cleanName(n) { return String(n || '').trim().slice(0, 12) || '貓咪玩家'; }

  function createRoom(code, hostName, hostPlays) {
    var host = { id: uid(), token: uid() + uid(), name: cleanName(hostName),
      playing: hostPlays !== false, connected: false, opIds: [] };
    return {
      code: code, phase: 'lobby', hostId: host.id,
      players: [host], seatMap: [], game: null,
      version: 1, nopePasses: [], deadline: null, peek: null, gain: null, eventSeq: 0,
      dissolved: false, hostOfflineSince: null, hostGraceAt: null,
      notice: '房間建立！把房號分享給朋友吧。', createdAt: Date.now()
    };
  }
  function byId(s, id) { return s.players.find(function (p) { return p.id === id; }); }
  function byToken(s, token) { return s.players.find(function (p) { return p.token === token; }); }
  function participants(s) { return s.players.filter(function (p) { return p.playing; }); }
  function seatOf(s, playerId) { return s.seatMap.indexOf(playerId); }
  function touch(s) { s.version += 1; }
  function alarmAtOf(s) {
    var times = [];
    if (s.deadline) times.push(s.deadline.at);
    if (s.hostGraceAt) times.push(s.hostGraceAt);
    return times.length ? Math.min.apply(null, times) : null;
  }
  // 私下通知拿到牌的人（viewFor 只送給本人）
  function setGain(s, playerId, card, fromId, kind) {
    if (!card) return;
    s.eventSeq += 1;
    s.gain = { id: s.eventSeq, playerId: playerId, card: card, fromId: fromId || null, kind: kind };
  }
  function dissolveRoom(s) {
    s.dissolved = true; s.phase = 'dissolved'; s.deadline = null; s.hostGraceAt = null;
    s.notice = '主持人已離開，房間結束。'; touch(s);
  }
  function onReconnect(s, playerId) {
    var p = byId(s, playerId); if (!p) return;
    p.connected = true;
    if (playerId === s.hostId && s.hostGraceAt) {
      s.hostGraceAt = null; s.hostOfflineSince = null;
      s.notice = '主持人已重連，遊戲繼續。';
    }
    touch(s);
  }

  function joinRoom(s, name) {
    if (s.dissolved) fail('主持人已離開，房間已結束');
    if (s.phase !== 'lobby') fail('遊戲已開始，無法加入');
    var max = participants(s).length >= 5 ? s.players.length : 6;
    if (s.players.length >= 6 || participants(s).length >= 5) fail('房間已滿（最多 5 位參賽玩家）');
    var p = { id: uid(), token: uid() + uid(), name: cleanName(name),
      playing: true, connected: false, opIds: [] };
    s.players.push(p); touch(s);
    s.notice = p.name + ' 加入了房間！';
    return p;
  }

  function startGame(s, playerId) {
    if (playerId !== s.hostId) fail('只有房主可以開始遊戲');
    if (s.phase !== 'lobby') fail('遊戲已經開始');
    var parts = participants(s);
    if (parts.length < 2 || parts.length > 5) fail('參賽玩家需為 2～5 人（目前 ' + parts.length + ' 人）');
    s.seatMap = parts.map(function (p) { return p.id; });
    s.game = E.createGame(parts.map(function (p) { return p.name; }));
    s.phase = 'playing'; s.nopePasses = []; s.deadline = null; s.peek = null; s.gain = null;
    s.notice = '遊戲開始！每人 8 張手牌。'; touch(s);
  }

  function nopeEligible(s) {
    if (!s.game || s.game.phase !== 'nope' || !s.game.pending) return [];
    var pending = s.game.pending;
    var last = pending.nopeBy[pending.nopeBy.length - 1];
    return s.seatMap.filter(function (pid, seat) {
      if (!s.game.players[seat].alive) return false;
      if (seat === last) return false;
      if (pending.nopeCount === 0 && seat === pending.actor) return false; // 行動者不能先休想自己
      return true;
    });
  }
  function maybeResolveNope(s, now) {
    var eligible = nopeEligible(s);
    if (eligible.length && eligible.every(function (pid) { return s.nopePasses.indexOf(pid) >= 0; })) {
      resolveNope(s, now); return true;
    }
    return false;
  }
  function setChoiceDeadline(s, now) {
    var g = s.game;
    if (g.phase === 'favorChoice' || g.phase === 'fiveChoice' || g.phase === 'defusePlace') {
      s.deadline = { kind: g.phase, at: now + CHOICE_TIMEOUT_MS };
    } else s.deadline = null;
  }
  function resolveNope(s, now) {
    var pending = s.game.pending;
    var actorSeat = pending.actor;
    var actorName = s.game.players[actorSeat].name;
    var describe = E.describe(pending);
    var result = E.resolvePending(s.game);
    s.nopePasses = []; s.deadline = null; s.peek = null;
    if (result.peek) s.peek = { playerId: s.seatMap[actorSeat], cards: result.peek };
    if (result.stolen) setGain(s, s.seatMap[actorSeat], result.stolen,
      result.stolenFrom != null ? s.seatMap[result.stolenFrom] : null, pending.kind);
    if (result.cancelled) s.notice = '🚫 休想成功，' + actorName + ' 的' + describe + '被取消了！';
    else if (s.game.phase === 'favorChoice') s.notice = '🎁 ' + actorName + ' 的恩惠卡生效，等待 ' +
      s.game.players[s.game.pending.targetId].name + ' 選一張手牌交出…';
    else if (s.game.phase === 'fiveChoice') s.notice = '🃏 ' + actorName + ' 的五張組合技生效，等待他從棄牌堆選牌…';
    else if (result.stolen) s.notice = '🃏 ' + actorName + ' 偷到一張手牌！';
    else if (pending.kind === 'pair' || pending.kind === 'triple') s.notice = '🃏 ' + actorName + ' 什麼都沒偷到。';
    else if (result.noFavor) s.notice = '🎁 對方沒有手牌，恩惠卡沒有效果。';
    else s.notice = '✅ ' + actorName + ' 的' + describe + '生效！';
    setChoiceDeadline(s, now); touch(s);
    return result;
  }

  // 處理一個玩家操作。回傳 {alarmAt} 供 DO 設定 alarm。
  function handleAction(s, playerId, msg, now) {
    now = now || Date.now();
    var me = byId(s, playerId);
    if (!me) fail('你不在這個房間');
    if (!msg || !msg.type) fail('未知操作');
    // 防重複：同一 opId 只處理一次
    if (msg.opId) {
      if (me.opIds.indexOf(msg.opId) >= 0) return { duplicate: true };
      me.opIds.push(msg.opId);
      if (me.opIds.length > 60) me.opIds.shift();
    }
    if (s.dissolved) fail('主持人已離開，房間已結束');
    var seat = seatOf(s, playerId);
    switch (msg.type) {
      case 'kick': {
        if (playerId !== s.hostId) fail('只有房主可以踢人');
        var target = byId(s, msg.targetId);
        if (!target || target.id === s.hostId) fail('不能踢這位玩家');
        if (target.kicked) fail('這位玩家已被踢出');
        var kickedId = target.id, kickedName = target.name;
        target.token = uid() + uid(); // 舊重連憑證立即失效
        target.connected = false;
        if (s.phase === 'lobby') {
          s.players = s.players.filter(function (x) { return x.id !== kickedId; });
        } else {
          target.kicked = true; target.playing = false;
          var kSeat = seatOf(s, kickedId), g = s.game;
          if (g && kSeat >= 0) {
            if (g.pending && (g.pending.actor === kSeat || g.pending.targetId === kSeat)) {
              if (g.phase === 'defusePlace') g.discard.push('bomb');
              if (g.pending.cards) g.discard.push.apply(g.discard, g.pending.cards);
              g.pending = null; g.phase = 'play'; s.deadline = null; s.nopePasses = [];
            }
            var gp = g.players[kSeat];
            if (gp.alive) { g.discard.push.apply(g.discard, gp.hand); gp.hand = []; gp.alive = false; }
            var aliveSeats = g.players.filter(function (x) { return x.alive; });
            if (s.phase === 'playing' && aliveSeats.length === 1) {
              g.winner = aliveSeats[0].id; g.phase = 'gameover'; s.phase = 'ended'; s.deadline = null;
            } else if (s.phase === 'playing' && g.current === kSeat) {
              var n = g.players.length;
              for (var i = 1; i <= n; i++) { var nx = (kSeat + i) % n; if (g.players[nx].alive) { g.current = nx; break; } }
              g.turnsRemaining = 1; if (g.phase !== 'nope') g.phase = 'play';
            }
          }
        }
        s.notice = '🚪 ' + kickedName + ' 已被房主踢出房間。';
        touch(s);
        if (s.phase === 'playing') maybeResolveNope(s, now);
        return { alarmAt: alarmAtOf(s), kickedId: kickedId };
      }
      case 'leave':
        if (playerId === s.hostId) { dissolveRoom(s); break; }
        me.connected = false;
        if (s.phase === 'lobby') {
          s.players = s.players.filter(function (x) { return x.id !== playerId; });
          s.notice = me.name + ' 離開了房間。';
        } else s.notice = me.name + ' 離開了（座位保留，可重連）。';
        touch(s); break;
      case 'toggleHostPlays':
        if (playerId !== s.hostId) fail('只有房主可以調整');
        if (s.phase !== 'lobby') fail('遊戲已開始');
        if (!me.playing && participants(s).length >= 5) fail('參賽玩家已滿 5 人');
        me.playing = !me.playing; touch(s); break;
      case 'start': startGame(s, playerId); break;
      case 'rematch':
        if (playerId !== s.hostId) fail('只有房主可以再開一局');
        if (s.phase !== 'ended') fail('這局還沒結束');
        s.players = s.players.filter(function (x) { return !x.kicked; });
        s.phase = 'lobby'; s.game = null; s.seatMap = []; s.deadline = null; s.peek = null; s.nopePasses = []; s.gain = null;
        s.notice = '回到等候室，房主可以再開一局。'; touch(s); break;
      case 'declare': {
        if (s.phase !== 'playing' || seat < 0) fail('你不在這局遊戲中');
        var a = msg.action || {};
        // targetId 前端送 playerId，轉成引擎 seat
        var action = { kind: a.kind, cards: a.cards, namedCard: a.namedCard || null,
          targetId: a.targetId ? seatOf(s, a.targetId) : null };
        if (a.targetId && action.targetId < 0) fail('指定玩家不在這局');
        s.peek = null;
        E.declareAction(s.game, seat, action);
        s.nopePasses = [];
        s.deadline = { kind: 'nope', at: now + NOPE_WINDOW_MS };
        s.notice = '🚫 ' + me.name + ' 出了' + E.describe(s.game.pending) + '，其他人有 10 秒可以出休想反制。';
        touch(s);
        maybeResolveNope(s, now); // 無人可反制時立即結算
        break;
      }
      case 'nope': {
        if (seat < 0) fail('你不在這局遊戲中');
        if (nopeEligible(s).indexOf(playerId) < 0) fail('現在輪不到你出休想');
        E.applyNope(s.game, seat);
        s.nopePasses = [];
        s.deadline = { kind: 'nope', at: now + NOPE_WINDOW_MS };
        s.notice = '🚫 ' + me.name + ' 出了休想卡（共 ' + s.game.pending.nopeCount + ' 張，' + (s.game.pending.nopeCount % 2 ? '目前行動會被取消' : '目前行動會生效') + '），其他人有 10 秒可以再反制。';
        touch(s); maybeResolveNope(s, now); break;
      }
      case 'passNope': {
        if (nopeEligible(s).indexOf(playerId) < 0) fail('現在不需要你表態');
        if (s.nopePasses.indexOf(playerId) < 0) s.nopePasses.push(playerId);
        touch(s); maybeResolveNope(s, now); break;
      }
      case 'favorChoice': {
        if (!s.game || s.game.phase !== 'favorChoice') fail('現在不是恩惠選牌階段');
        if (s.seatMap[s.game.pending.targetId] !== playerId) fail('不是你選牌');
        var favorActor = s.game.pending.actor, favorCard = E.resolveFavor(s.game, msg.cardId);
        setGain(s, s.seatMap[favorActor], favorCard, playerId, 'favor');
        s.deadline = null; s.notice = '🎁 ' + me.name + ' 交出一張手牌，繼續回合。'; touch(s); break;
      }
      case 'fiveChoice': {
        if (!s.game || s.game.phase !== 'fiveChoice') fail('現在不是五張組合技選牌階段');
        if (s.seatMap[s.game.pending.actor] !== playerId) fail('不是你選牌');
        var fiveCard = E.resolveFive(s.game, msg.discardIndex);
        setGain(s, playerId, fiveCard, null, 'five');
        s.deadline = null; s.notice = '🃏 ' + me.name + ' 從棄牌堆拿了一張牌，繼續回合。'; touch(s); break;
      }
      case 'draw': {
        if (s.phase !== 'playing' || seat < 0) fail('你不在這局遊戲中');
        s.peek = null;
        var r = E.drawCard(s.game, seat);
        if (r.needsDefusePlace) { s.notice = '💥 ' + me.name + ' 抽到危機貓！等待拆除…'; setChoiceDeadline(s, now); }
        else if (r.eliminated) s.notice = '☠️ ' + me.name + ' 抽到危機貓被淘汰！';
        else s.notice = me.name + ' 抽了一張牌。';
        if (s.game.phase === 'gameover') { s.phase = 'ended'; s.deadline = null; }
        touch(s); break;
      }
      case 'defusePlace': {
        if (seat < 0) fail('你不在這局遊戲中');
        E.defuseAndPlace(s.game, seat, msg.position);
        s.deadline = null; s.notice = '✂️ ' + me.name + ' 拆除了危機貓！'; touch(s); break;
      }
      default: fail('未知操作：' + msg.type);
    }
    return { alarmAt: alarmAtOf(s) };
  }

  // 逾時處理（DO alarm 觸發）
  function handleTimeout(s, now) {
    now = now || Date.now();
    if (s.hostGraceAt && now >= s.hostGraceAt) {
      var host = byId(s, s.hostId);
      if (!host || !host.connected) { dissolveRoom(s); return { alarmAt: null }; }
      s.hostGraceAt = null; s.hostOfflineSince = null;
    }
    if (!s.deadline || now < s.deadline.at) return { alarmAt: alarmAtOf(s) };
    var kind = s.deadline.kind;
    try {
      if (kind === 'nope' && s.game && s.game.phase === 'nope') resolveNope(s, now);
      else if (kind === 'favorChoice' && s.game.phase === 'favorChoice') {
        var target = s.game.players[s.game.pending.targetId];
        var fActor = s.game.pending.actor, fFrom = s.seatMap[s.game.pending.targetId];
        setGain(s, s.seatMap[fActor], E.resolveFavor(s.game, target.hand[0] || null), fFrom, 'favor');
        s.deadline = null; s.notice = '🎁 逾時，系統自動交出一張手牌。'; touch(s);
      } else if (kind === 'fiveChoice' && s.game.phase === 'fiveChoice') {
        setGain(s, s.seatMap[s.game.pending.actor], E.resolveFive(s.game, s.game.discard.length - 1), null, 'five');
        s.deadline = null; s.notice = '🃏 逾時，系統自動從棄牌堆拿一張。'; touch(s);
      } else if (kind === 'defusePlace' && s.game.phase === 'defusePlace') {
        E.defuseAndPlace(s.game, s.game.pending.actor, 'random');
        s.deadline = null; s.notice = '✂️ 逾時，危機貓被隨機放回牌庫。'; touch(s);
      } else s.deadline = null;
    } catch (e) { s.deadline = null; }
    return { alarmAt: alarmAtOf(s) };
  }

  function onDisconnect(s, playerId, now) {
    now = now || Date.now();
    var p = byId(s, playerId);
    if (!p) return { alarmAt: alarmAtOf(s) };
    p.connected = false;
    if (playerId === s.hostId && !s.dissolved) {
      s.hostOfflineSince = now;
      s.hostGraceAt = now + HOST_GRACE_MS;
      s.notice = '⚠️ 主持人斷線了，' + Math.round(HOST_GRACE_MS / 1000) + ' 秒內未重連，房間將結束。';
    }
    touch(s);
    return { alarmAt: alarmAtOf(s) };
  }

  // 唯一送往前端的檢視：自己的手牌 + 公開狀態。絕不含牌庫順序/他人手牌。
  function viewFor(s, playerId) {
    var me = byId(s, playerId);
    var g = s.game;
    var mySeat = seatOf(s, playerId);
    var view = {
      code: s.code, phase: s.phase, version: s.version, notice: s.notice,
      hostId: s.hostId, myId: playerId, isHost: playerId === s.hostId,
      deadline: s.deadline, dissolved: !!s.dissolved,
      hostOffline: !!(s.hostGraceAt), hostGraceAt: s.hostGraceAt || null,
      gain: s.gain && s.gain.playerId === playerId ? s.gain : null,
      players: s.players.map(function (p) {
        var seat = seatOf(s, p.id);
        return {
          id: p.id, name: p.name, playing: p.playing, connected: p.connected,
          isHost: p.id === s.hostId, kicked: !!p.kicked,
          alive: g && seat >= 0 ? g.players[seat].alive : null,
          handCount: g && seat >= 0 ? g.players[seat].hand.length : null,
          isCurrent: !!(g && seat >= 0 && g.current === seat && s.phase === 'playing')
        };
      }),
      myHand: g && mySeat >= 0 ? g.players[mySeat].hand.slice() : null,
      myAlive: g && mySeat >= 0 ? g.players[mySeat].alive : null,
      peek: s.peek && s.peek.playerId === playerId ? s.peek.cards.slice() : null,
      game: null
    };
    if (g) {
      var pending = null;
      if (g.pending) {
        pending = {
          kind: g.pending.kind,
          actorId: s.seatMap[g.pending.actor],
          targetId: g.pending.targetId != null ? s.seatMap[g.pending.targetId] : null,
          cards: g.pending.cards ? g.pending.cards.slice() : null,
          namedCard: g.pending.namedCard || null,
          nopeCount: g.pending.nopeCount || 0,
          nopeByIds: (g.pending.nopeBy || []).map(function (seat) { return s.seatMap[seat]; }),
          describe: g.pending.cards ? E.describe(g.pending) : null
        };
      }
      view.game = {
        phase: g.phase, deckCount: g.deck.length, discard: g.discard.slice(),
        currentId: s.seatMap[g.current], turnsRemaining: g.turnsRemaining,
        pending: pending, winnerId: g.winner != null ? s.seatMap[g.winner] : null,
        log: g.log.slice(-8),
        nopeEligible: nopeEligible(s), nopePasses: s.nopePasses.slice()
      };
    }
    return view;
  }

  var api = { createRoom: createRoom, joinRoom: joinRoom, byToken: byToken, byId: byId,
    handleAction: handleAction, handleTimeout: handleTimeout, onDisconnect: onDisconnect,
    onReconnect: onReconnect, dissolveRoom: dissolveRoom, alarmAtOf: alarmAtOf,
    viewFor: viewFor, nopeEligible: nopeEligible,
    NOPE_WINDOW_MS: NOPE_WINDOW_MS, CHOICE_TIMEOUT_MS: CHOICE_TIMEOUT_MS, HOST_GRACE_MS: HOST_GRACE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MeowRoomCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

;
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
