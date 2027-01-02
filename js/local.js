// 本機輪流模式控制器：畫面流程 + 私密傳遞（手牌不洩漏）
// 規則全部走 MeowEngine，這裡只負責流程與呈現。
(function () {
  'use strict';
  var E = window.MeowEngine, UI = window.MeowUI, CARDS = window.MeowCards.CARDS;
  var app = document.getElementById('app');
  var state = null;          // 引擎狀態
  var selected = [];         // 目前選取的手牌 index 陣列
  var nopeFlow = null;       // {queue:[playerId...], passes:0, lastNopeBy}
  var busy = false;          // 防重複點擊

  function h(html) { app.innerHTML = html; window.scrollTo(0, 0); }
  function playerName(id) { return state.players[id].name; }

  // ---------- 首頁 ----------
  function showHome() {
    state = null;
    h('<section class="hero">'
      + '<span class="hero-paw paw-a">🐾</span><span class="hero-paw paw-b">🐾</span><span class="hero-paw paw-c">✨</span>'
      + '<div class="card-fan" aria-hidden="true">'
      + '<img class="fan-card fan-1" src="assets/nope.svg" alt="">'
      + '<img class="fan-card fan-2" src="assets/defuse.svg" alt="">'
      + '<img class="fan-card fan-3" src="assets/bomb.svg" alt="">'
      + '<img class="fan-card fan-4" src="assets/attack.svg" alt="">'
      + '<img class="fan-card fan-5" src="assets/cat4.svg" alt="">'
      + '</div>'
      + '<img class="hero-logo" src="assets/logo.svg" alt="喵星危機 Logo">'
      + '<div class="logo-title">喵星危機</div><div class="logo-sub">MEOW MAYHEM</div>'
      + '<p class="hero-tagline">抽到危機貓又沒拆除就淘汰，<br>最後存活的貓獲勝！</p>'
      + '<div class="hero-badges"><span>🐱 2～5 人</span><span>🌐 線上多人</span><span>📱 各用自己的手機</span></div>'
      + '</section>'
      + '<div class="panel home-actions"><button class="btn-primary btn-hero" id="btn-online">🌐 線上多人遊玩（2～5 人）</button>'
      + '<button class="btn-secondary" id="btn-rules">📖 遊戲規則與卡牌圖鑑</button></div>'
      + '<p class="trademark">© 2027 Champion All Rights Reserved.<br>網頁設計：Champion AI</p>');
    document.getElementById('btn-rules').onclick = showRules;
    document.getElementById('btn-online').onclick = function () {
      window.MeowOnline.showEntry(showHome);
    };
  }
  function showRules() {
    var gallery = Object.keys(CARDS).map(function (id) { return UI.cardHTML(id); }).join('');
    h('<div class="panel"><h2>📖 遊戲規則</h2><ul class="rules">'
      + '<li>2～5 人，每人起始 8 張（1 張拆除＋7 張），危機貓有「人數－1」張洗進牌庫。</li>'
      + '<li>你的回合：可出任意張牌（或不出），最後抽 1 張結束回合。</li>'
      + '<li>抽到危機貓：有拆除卡就解除並自選位置放回；沒有就淘汰，手牌全棄。</li>'
      + '<li>跳過：結束一個回合不抽牌。攻擊：指定一位玩家連續進行兩個回合，可累積傳遞。</li>'
      + '<li>休想：任何時候取消行動卡或組合技，可連續反制，以休想張數奇偶決定是否取消。不能擋危機貓與拆除。</li>'
      + '<li>組合技（原效果不發動）：兩張同名隨機偷一張；三張同名指定卡名索取；五張不同名稱從棄牌堆選一張。</li>'
      + '<li>最後存活的玩家獲勝！</li></ul>'
      + '<h3>卡牌圖鑑</h3><div class="card-gallery">' + gallery + '</div>'
      + '<button class="btn-primary" id="back">回首頁</button></div>');
    document.getElementById('back').onclick = showHome;
  }

  // ---------- 設定 ----------
  function showSetup() {
    var count = 3;
    function render() {
      var inputs = '';
      for (var i = 0; i < count; i++)
        inputs += '<input type="text" id="name-' + i + '" maxlength="12" placeholder="玩家' + (i + 1) + ' 的暱稱" value="玩家' + (i + 1) + '">';
      h('<div class="panel"><h2>📱 本機輪流遊玩</h2><p>所有人共用這台手機，輪流傳遞。手牌只會在本人確認後顯示。</p>'
        + '<h3>玩家人數</h3><div class="seg">' + [2,3,4,5].map(function (n) {
            return '<button data-n="' + n + '" class="' + (n === count ? 'on' : '') + '">' + n + ' 人</button>'; }).join('') + '</div>'
        + inputs
        + '<button class="btn-primary" id="start">開始遊戲 🐾</button>'
        + '<button class="btn-secondary" id="back">回首頁</button></div>');
      app.querySelectorAll('.seg button').forEach(function (b) {
        b.onclick = function () { count = +b.dataset.n; render(); };
      });
      document.getElementById('back').onclick = showHome;
      document.getElementById('start').onclick = function () {
        var names = [];
        for (var i = 0; i < count; i++) names.push(document.getElementById('name-' + i).value.trim() || ('玩家' + (i + 1)));
        state = E.createGame(names);
        showPass(state.current, '遊戲開始！', function () { showTurn(); });
      };
    }
    render();
  }

  // ---------- 私密傳遞畫面 ----------
  // 只顯示「請交給 X」，X 本人按下按鈕後才執行 next（顯示手牌等私密內容）
  function showPass(playerId, headline, next, btnText) {
    selected = [];
    h('<div class="pass-screen anim-pop"><img src="assets/logo.svg" alt="">'
      + '<p>' + UI.esc(headline) + '</p>'
      + '<div class="big">請把手機交給<br>' + UI.esc(playerName(playerId)) + '</div>'
      + '<p>其他人請不要偷看螢幕 🙈</p>'
      + '<button class="btn-primary" id="pass-ok">' + UI.esc(btnText || ('我是 ' + playerName(playerId))) + '</button></div>');
    document.getElementById('pass-ok').onclick = function () { next(); };
  }

  // ---------- 回合畫面 ----------
  function playersBar() {
    return '<div class="players-bar">' + state.players.map(function (p) {
      return '<span class="player-chip' + (p.id === state.current && p.alive ? ' current' : '') + (p.alive ? '' : ' dead') + '">'
        + (p.alive ? '🐱 ' : '☠️ ') + UI.esc(p.name) + '・' + p.hand.length + ' 張</span>';
    }).join('') + '</div>';
  }
  function pilesHTML() {
    var top = state.discard[state.discard.length - 1];
    return '<div class="table-row">'
      + '<div class="pile"><div class="pile-card">🐾</div>牌庫<br>' + state.deck.length + ' 張</div>'
      + '<div class="pile">' + (top ? '<img src="' + CARDS[top].art + '" alt="棄牌堆最上方">' : '<div class="pile-card">🕳️</div>')
      + '棄牌堆<br>' + state.discard.length + ' 張' + (top ? '（' + UI.esc(CARDS[top].name) + '）' : '') + '</div></div>';
  }
  function logHTML() {
    return '<div class="log">' + state.log.slice(-6).map(function (l) { return '<div>' + UI.esc(l) + '</div>'; }).join('') + '</div>';
  }
  function comboKind(selCards) {
    if (selCards.length === 2 && selCards[0] === selCards[1]) return 'pair';
    if (selCards.length === 3 && selCards[0] === selCards[1] && selCards[1] === selCards[2]) return 'triple';
    if (selCards.length === 5 && new Set(selCards).size === 5) return 'five';
    return null;
  }
  function showTurn(banner) {
    if (state.phase === 'gameover') return showGameOver();
    var me = state.players[state.current];
    selected = [];
    var handHTML = me.hand.map(function (id, i) {
      return UI.cardHTML(id, { data: 'idx', value: i });
    }).join('') || '<p style="color:#fff;font-weight:800">手牌空了，只能抽牌！</p>';
    h((banner ? '<div class="nope-banner anim-pop">' + UI.esc(banner) + '</div>' : '')
      + '<div class="turn-banner">🐱 ' + UI.esc(me.name) + ' 的回合'
      + (state.turnsRemaining > 1 ? '　<span class="turns">⚔️ 還要進行 ' + state.turnsRemaining + ' 個回合</span>' : '')
      + '</div>' + playersBar() + pilesHTML()
      + '<h3 style="color:#fff">你的手牌（點選要出的牌）</h3><div class="hand">' + handHTML + '</div>'
      + '<div class="actions"><button class="btn-primary" id="btn-play" disabled>出牌</button>'
      + '<button class="btn-danger" id="btn-draw">抽牌結束回合</button></div>'
      + '<p style="color:#fff;opacity:.9;font-size:.9rem">選 1 張行動卡出牌；選 2 張同名／3 張同名／5 張不同名稱可發動組合技。拆除與休想不能主動出。</p>'
      + logHTML()
      + '<button class="btn-ghost" id="btn-quit">結束這局回首頁</button>');
    var playBtn = document.getElementById('btn-play');
    app.querySelectorAll('.hand .card').forEach(function (el) {
      el.onclick = function () {
        var idx = +el.dataset.idx, pos = selected.indexOf(idx);
        if (pos >= 0) { selected.splice(pos, 1); el.classList.remove('selected'); }
        else { selected.push(idx); el.classList.add('selected'); }
        var cards = selected.map(function (i) { return me.hand[i]; });
        var kind = comboKind(cards);
        var single = cards.length === 1 && ['skip','attack','future','shuffle','favor'].indexOf(cards[0]) >= 0;
        playBtn.disabled = !(kind || single);
        playBtn.textContent = kind === 'pair' ? '兩張組合技：隨機偷牌'
          : kind === 'triple' ? '三張組合技：指定索取'
          : kind === 'five' ? '五張組合技：棄牌堆選牌'
          : single ? '出「' + CARDS[cards[0]].name + '」' : '出牌';
      };
    });
    playBtn.onclick = function () { if (!busy) declareSelected(); };
    document.getElementById('btn-draw').onclick = function () { if (!busy) drawFlow(); };
    document.getElementById('btn-quit').onclick = async function () {
      if (await UI.confirmDialog('結束這局？', '目前進度不會保存。', '結束回首頁')) showHome();
    };
  }

  async function declareSelected() {
    var me = state.players[state.current];
    var cards = selected.map(function (i) { return me.hand[i]; });
    var kind = comboKind(cards) || 'card';
    var action = { kind: kind, cards: cards };
    // 需要指定目標
    if (kind === 'pair' || kind === 'triple' || cards[0] === 'favor' || cards[0] === 'attack') {
      var targets = state.players.filter(function (p) { return p.alive && p.id !== me.id; })
        .map(function (p) { return { label: '🐱 ' + p.name + '（' + p.hand.length + ' 張手牌）', value: p.id }; });
      var targetId = await UI.chooseDialog('指定一位玩家', targets);
      if (targetId === null) return;
      action.targetId = targetId;
    }
    if (kind === 'triple') {
      var named = await UI.chooseDialog('指定要索取的卡牌名稱',
        Object.keys(CARDS).filter(function (id) { return id !== 'bomb'; })
          .map(function (id) { return { label: CARDS[id].icon + ' ' + CARDS[id].name, value: id }; }));
      if (!named) return;
      action.namedCard = named;
    }
    if (kind === 'five' && !state.discard.length) { UI.toast('棄牌堆是空的，不能用五張組合技'); return; }
    var desc = kind === 'card' ? '出「' + CARDS[cards[0]].name + '」' : '發動組合技';
    if (!(await UI.confirmDialog('確定要' + desc + '嗎？', '出牌後其他玩家可以出休想卡反制。', '確定出牌'))) return;
    busy = true;
    try {
      E.declareAction(state, me.id, action);
    } catch (e) { busy = false; UI.toast(e.message); return; }
    startNopeFlow();
  }

  // ---------- 休想反制流程（逐位私密確認） ----------
  function startNopeFlow() {
    // 從行動者下一位開始，逐位詢問存活玩家；有人出休想就重新輪一圈
    nopeFlow = { passes: 0, lastActor: state.pending.actor };
    nextNopeAsk(state.pending.actor);
  }
  function aliveOthers(excludeId) {
    return state.players.filter(function (p) { return p.alive && p.id !== excludeId; });
  }
  function nextNopeAsk(fromId) {
    var n = state.players.length, next = null;
    for (var i = 1; i <= n; i++) {
      var cand = state.players[(fromId + i) % n];
      if (cand.alive && cand.id !== (state.pending.nopeBy[state.pending.nopeBy.length - 1])) { next = cand; break; }
    }
    // 所有可詢問的人都連續表示不出 → 結算
    var askable = aliveOthers(state.pending.nopeBy[state.pending.nopeBy.length - 1]).length;
    if (!next || nopeFlow.passes >= askable) return settlePending();
    showPass(next.id, '🚫 休想反制時間！' + playerName(state.pending.actor) + ' 出了 ' + E.describe(state.pending)
      + (state.pending.nopeCount ? '，目前已有 ' + state.pending.nopeCount + ' 張休想' : ''),
      function () { showNopeAsk(next.id); }, '我是 ' + next.name + '，查看是否反制');
  }
  function showNopeAsk(playerId) {
    var me = state.players[playerId];
    var hasNope = me.hand.indexOf('nope') >= 0;
    var parity = state.pending.nopeCount % 2 === 1 ? '目前行動會被取消' : '目前行動會生效';
    h('<div class="panel anim-shake"><div class="nope-banner">🚫 休想反制？</div>'
      + '<p><b>' + UI.esc(playerName(state.pending.actor)) + '</b> 出了 ' + UI.esc(E.describe(state.pending))
      + '，已出休想 <b>' + state.pending.nopeCount + '</b> 張（' + parity + '）。</p>'
      + '<p>' + UI.esc(me.name) + '，你要出休想卡嗎？' + (hasNope ? '' : '（你沒有休想卡）') + '</p>'
      + '<button class="btn-danger" id="nope-yes" ' + (hasNope ? '' : 'disabled') + '>🚫 出休想卡！</button>'
      + '<button class="btn-secondary" id="nope-no">不出，交給下一位確認</button></div>');
    document.getElementById('nope-yes').onclick = function () {
      try { E.applyNope(state, playerId); } catch (e) { UI.toast(e.message); return; }
      nopeFlow.passes = 0;
      UI.toast(me.name + ' 出了休想卡！');
      nextNopeAsk(playerId);
    };
    document.getElementById('nope-no').onclick = function () {
      nopeFlow.passes += 1;
      nextNopeAsk(playerId);
    };
  }
  function settlePending() {
    var actorId = state.pending.actor;
    var result;
    try { result = E.resolvePending(state); } catch (e) { busy = false; UI.toast(e.message); return; }
    busy = false;
    if (result.cancelled) {
      return showPass(actorId, '🚫 你的行動被休想取消了！', function () { showTurn('🚫 行動被取消，繼續你的回合'); });
    }
    if (result.needsFavorChoice) return favorFlow();
    if (result.needsFiveChoice) return fiveFlow(actorId);
    if (result.peek) return peekFlow(actorId, result.peek);
    if (result.turnEnded) {
      var nextId = state.current;
      var headline = result.card === 'attack'
        ? '⚔️ 攻擊！你要連續進行 ' + state.turnsRemaining + ' 個回合'
        : '回合結束，換下一位';
      return showPass(nextId, headline, function () { showTurn(); });
    }
    // 洗混/偷牌等不結束回合：回到行動者（需私密確認，避免別人看到手牌）
    var msg = result.stolen ? '🎉 你偷到了一張牌！' : '行動生效！';
    showPass(actorId, msg, function () { showTurn(msg); });
  }
  function peekFlow(actorId, peek) {
    showPass(actorId, '🔮 預見未來：只有你能看', function () {
      h('<div class="panel anim-pop"><h2>🔮 牌庫最上方三張</h2><p>由左到右是最上面到第三張，看完會原順序放回。</p>'
        + '<div class="peek-row">' + peek.map(function (id) { return UI.cardHTML(id, { anim: 'anim-flip' }); }).join('') + '</div>'
        + '<button class="btn-primary" id="peek-ok">記住了，繼續回合</button></div>');
      document.getElementById('peek-ok').onclick = function () { showTurn(); };
    }, '我是 ' + playerName(actorId) + '，查看未來');
  }
  function favorFlow() {
    var targetId = state.pending.targetId, actorId = state.pending.actor;
    showPass(targetId, '🎁 恩惠：' + playerName(actorId) + ' 請你交出一張手牌（你自己選）', function () {
      var target = state.players[targetId];
      if (!target.hand.length) {
        E.resolveFavor(state, null);
        return showPass(actorId, '對方沒有手牌可給', function () { showTurn(); });
      }
      h('<div class="panel"><h2>🎁 選一張手牌交給 ' + UI.esc(playerName(actorId)) + '</h2>'
        + '<div class="hand">' + target.hand.map(function (id, i) { return UI.cardHTML(id, { data: 'idx', value: i }); }).join('') + '</div></div>');
      app.querySelectorAll('.hand .card').forEach(function (el) {
        el.onclick = async function () {
          var card = target.hand[+el.dataset.idx];
          if (!(await UI.confirmDialog('交出這張牌？', '把「' + CARDS[card].name + '」交給 ' + playerName(actorId) + '。', '交出'))) return;
          E.resolveFavor(state, card);
          showPass(actorId, '🎁 你收到了一張手牌！', function () { showTurn('🎁 收到一張手牌'); });
        };
      });
    }, '我是 ' + playerName(targetId) + '，選牌交出');
  }
  function fiveFlow(actorId) {
    showPass(actorId, '🃏 五張組合技：從棄牌堆選一張', function () {
      h('<div class="panel"><h2>🃏 從棄牌堆選一張加入手牌</h2>'
        + '<div class="hand">' + state.discard.map(function (id, i) { return UI.cardHTML(id, { data: 'idx', value: i }); }).join('') + '</div></div>');
      app.querySelectorAll('.hand .card').forEach(function (el) {
        el.onclick = async function () {
          var card = state.discard[+el.dataset.idx];
          if (!(await UI.confirmDialog('拿這張牌？', '把棄牌堆的「' + CARDS[card].name + '」加入手牌。', '拿取'))) return;
          E.resolveFive(state, +el.dataset.idx);
          showTurn('🃏 拿到了「' + CARDS[card].name + '」');
        };
      });
    }, '我是 ' + playerName(actorId) + '，選牌');
  }

  // ---------- 抽牌 ----------
  async function drawFlow() {
    var me = state.players[state.current];
    if (!(await UI.confirmDialog('抽牌結束回合？', me.name + ' 將從牌庫抽一張牌。抽到危機貓又沒拆除就會淘汰！', '抽牌'))) return;
    busy = true;
    var result;
    try { result = E.drawCard(state, me.id); } catch (e) { busy = false; UI.toast(e.message); return; }
    busy = false;
    if (!result.bomb) {
      var nextId = state.current;
      if (nextId === me.id) return showTurn('抽到一張牌，你還有 ' + state.turnsRemaining + ' 個回合');
      return showPass(nextId, me.name + ' 抽完牌了，換你', function () { showTurn(); });
    }
    if (result.needsDefusePlace) return defuseFlow(me.id);
    // 淘汰
    h('<div class="panel anim-shake" style="text-align:center"><h2>💥 ' + UI.esc(me.name) + ' 抽到危機貓！</h2>'
      + '<div style="max-width:240px;margin:0 auto">' + UI.cardHTML('bomb', { anim: 'anim-pop' }) + '</div>'
      + '<p>沒有拆除卡，' + UI.esc(me.name) + ' 被淘汰了 ☠️</p>'
      + '<button class="btn-primary" id="elim-ok">繼續遊戲</button></div>');
    document.getElementById('elim-ok').onclick = function () {
      if (state.phase === 'gameover') return showGameOver();
      showPass(state.current, '換你了', function () { showTurn(); });
    };
  }
  function defuseFlow(playerId) {
    h('<div class="panel anim-shake" style="text-align:center"><h2>💥 抽到危機貓！</h2>'
      + '<div style="max-width:240px;margin:0 auto">' + UI.cardHTML('bomb', { anim: 'anim-pop' }) + '</div>'
      + '<p>好險，你有拆除卡 ✂️ 要把危機貓悄悄放回牌庫的哪個位置？（其他人不要偷看）</p>'
      + '<button class="btn-primary" data-pos="top">放最上面（下一位抽牌就中）</button>'
      + '<button class="btn-secondary" data-pos="second">放第二張</button>'
      + '<button class="btn-secondary" data-pos="third">放第三張</button>'
      + '<button class="btn-secondary" data-pos="middle">放中間</button>'
      + '<button class="btn-secondary" data-pos="bottom">放最下面</button>'
      + '<button class="btn-secondary" data-pos="random">隨機位置</button></div>');
    app.querySelectorAll('[data-pos]').forEach(function (b) {
      b.onclick = function () {
        E.defuseAndPlace(state, playerId, b.dataset.pos);
        if (state.current === playerId) return showTurn('✂️ 拆除成功！你還有 ' + state.turnsRemaining + ' 個回合');
        showPass(state.current, '✂️ ' + playerName(playerId) + ' 拆除了危機貓，換你了', function () { showTurn(); });
      };
    });
  }
  function showGameOver() {
    var winner = state.players[state.winner];
    h('<div class="logo-wrap anim-pop"><img src="assets/logo.svg" alt="">'
      + '<div class="logo-title">🏆 ' + UI.esc(winner.name) + ' 獲勝！</div>'
      + '<p>最後存活的貓，喵星危機解除！</p></div>'
      + '<div class="panel">' + playersBar() + logHTML()
      + '<button class="btn-primary" id="again">再玩一局</button>'
      + '<button class="btn-secondary" id="home">回首頁</button></div>');
    document.getElementById('again').onclick = showSetup;
    document.getElementById('home').onclick = showHome;
  }

  // 朋友點房間網址（?room=XXXXXX）進來：直接進線上模式並預填房號，不自動加入
  var roomParam = '';
  try { roomParam = (new URLSearchParams(window.location.search).get('room') || '').trim().toUpperCase(); } catch (e) {}
  if (/^[A-Z0-9]{6}$/.test(roomParam) && window.MeowOnline) {
    window.MeowOnline.showEntry(showHome, roomParam);
  } else {
    showHome();
  }
})();
