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
