// 線上房間核心邏輯（伺服器權威）。無 Cloudflare API 依賴，可在 Node 測試。
// 狀態只存在伺服器；viewFor() 是唯一送往前端的資料形狀，嚴格資訊隔離。
(function (root) {
  'use strict';
  var E = (typeof module !== 'undefined' && module.exports)
    ? require('../js/engine.js') : root.MeowEngine;

  var NOPE_WINDOW_MS = 20000;      // 休想反制窗口
  var CHOICE_TIMEOUT_MS = 60000;   // 恩惠/五張/拆除選擇逾時自動處理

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
      version: 1, nopePasses: [], deadline: null, peek: null,
      notice: '房間建立！把房號分享給朋友吧。', createdAt: Date.now()
    };
  }
  function byId(s, id) { return s.players.find(function (p) { return p.id === id; }); }
  function byToken(s, token) { return s.players.find(function (p) { return p.token === token; }); }
  function participants(s) { return s.players.filter(function (p) { return p.playing; }); }
  function seatOf(s, playerId) { return s.seatMap.indexOf(playerId); }
  function touch(s) { s.version += 1; }

  function joinRoom(s, name) {
    if (s.phase !== 'lobby') fail('遊戲已經開始，無法加入');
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
    s.phase = 'playing'; s.nopePasses = []; s.deadline = null; s.peek = null;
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
    var actorSeat = s.game.pending.actor;
    var result = E.resolvePending(s.game);
    s.nopePasses = []; s.deadline = null; s.peek = null;
    if (result.peek) s.peek = { playerId: s.seatMap[actorSeat], cards: result.peek };
    if (result.cancelled) s.notice = '🚫 休想成功，行動被取消！';
    else if (s.game.phase === 'favorChoice') s.notice = '🎁 等待對方選一張手牌交出…';
    else if (s.game.phase === 'fiveChoice') s.notice = '🃏 等待從棄牌堆選牌…';
    else s.notice = '行動生效！';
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
    var seat = seatOf(s, playerId);
    switch (msg.type) {
      case 'toggleHostPlays':
        if (playerId !== s.hostId) fail('只有房主可以調整');
        if (s.phase !== 'lobby') fail('遊戲已開始');
        if (!me.playing && participants(s).length >= 5) fail('參賽玩家已滿 5 人');
        me.playing = !me.playing; touch(s); break;
      case 'start': startGame(s, playerId); break;
      case 'rematch':
        if (playerId !== s.hostId) fail('只有房主可以再開一局');
        if (s.phase !== 'ended') fail('這局還沒結束');
        s.phase = 'lobby'; s.game = null; s.seatMap = []; s.deadline = null; s.peek = null;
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
        s.notice = '🚫 休想反制時間！' + me.name + ' 出了牌，其他人可以出休想。';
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
        s.notice = '🚫 ' + me.name + ' 出了休想卡！可以再反制。';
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
        E.resolveFavor(s.game, msg.cardId);
        s.deadline = null; s.notice = '🎁 手牌已交出，繼續回合。'; touch(s); break;
      }
      case 'fiveChoice': {
        if (!s.game || s.game.phase !== 'fiveChoice') fail('現在不是五張組合技選牌階段');
        if (s.seatMap[s.game.pending.actor] !== playerId) fail('不是你選牌');
        E.resolveFive(s.game, msg.discardIndex);
        s.deadline = null; s.notice = '🃏 已從棄牌堆拿牌，繼續回合。'; touch(s); break;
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
    return { alarmAt: s.deadline ? s.deadline.at : null };
  }

  // 逾時處理（DO alarm 觸發）
  function handleTimeout(s, now) {
    now = now || Date.now();
    if (!s.deadline || now < s.deadline.at) return { alarmAt: s.deadline ? s.deadline.at : null };
    var kind = s.deadline.kind;
    try {
      if (kind === 'nope' && s.game && s.game.phase === 'nope') resolveNope(s, now);
      else if (kind === 'favorChoice' && s.game.phase === 'favorChoice') {
        var target = s.game.players[s.game.pending.targetId];
        E.resolveFavor(s.game, target.hand[0] || null);
        s.deadline = null; s.notice = '🎁 逾時，系統自動交出一張手牌。'; touch(s);
      } else if (kind === 'fiveChoice' && s.game.phase === 'fiveChoice') {
        E.resolveFive(s.game, s.game.discard.length - 1);
        s.deadline = null; s.notice = '🃏 逾時，系統自動從棄牌堆拿一張。'; touch(s);
      } else if (kind === 'defusePlace' && s.game.phase === 'defusePlace') {
        E.defuseAndPlace(s.game, s.game.pending.actor, 'random');
        s.deadline = null; s.notice = '✂️ 逾時，危機貓被隨機放回牌庫。'; touch(s);
      } else s.deadline = null;
    } catch (e) { s.deadline = null; }
    return { alarmAt: s.deadline ? s.deadline.at : null };
  }

  function onDisconnect(s, playerId) {
    var p = byId(s, playerId);
    if (!p) return;
    p.connected = false;
    // 等候室房主離線：轉移給最早加入且在線的玩家
    if (s.phase === 'lobby' && playerId === s.hostId) {
      var next = s.players.find(function (x) { return x.id !== playerId && x.connected; });
      if (next) { s.hostId = next.id; s.notice = '房主離線，' + next.name + ' 成為新房主。'; }
    }
    touch(s);
  }

  // 唯一送往前端的檢視：自己的手牌 + 公開狀態。絕不含牌庫順序/他人手牌。
  function viewFor(s, playerId) {
    var me = byId(s, playerId);
    var g = s.game;
    var mySeat = seatOf(s, playerId);
    var view = {
      code: s.code, phase: s.phase, version: s.version, notice: s.notice,
      hostId: s.hostId, myId: playerId, isHost: playerId === s.hostId,
      deadline: s.deadline,
      players: s.players.map(function (p) {
        var seat = seatOf(s, p.id);
        return {
          id: p.id, name: p.name, playing: p.playing, connected: p.connected,
          isHost: p.id === s.hostId,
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
    viewFor: viewFor, nopeEligible: nopeEligible,
    NOPE_WINDOW_MS: NOPE_WINDOW_MS, CHOICE_TIMEOUT_MS: CHOICE_TIMEOUT_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MeowRoomCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
