// 線上多人模式：Cloudflare Worker + Durable Object 伺服器權威。
// 前端只收到自己的手牌 + 公開狀態；所有操作由伺服器驗證。
(function (root) {
  'use strict';
  var SERVER = 'https://meow-mayhem.champion-william.workers.dev';
  // MeowUI 由 ui.js 提供，延遲到 showEntry 才取得，避免載入順序造成 undefined
  var UI = null, CARDS = root.MeowCards.CARDS;
  var app = document.getElementById('app');
  var ws = null, view = null, session = null, selected = [], onHome = null;
  var reconnectTimer = null, countdownTimer = null, intentionalClose = false;

  function h(html) { app.innerHTML = html; }
  function saveSession() {
    try { localStorage.setItem('meow-online-session', JSON.stringify(session)); } catch (e) {}
  }
  function loadSession() {
    try { return JSON.parse(localStorage.getItem('meow-online-session')); } catch (e) { return null; }
  }
  function clearSession() { session = null; try { localStorage.removeItem('meow-online-session'); } catch (e) {} }
  function opId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function send(msg) {
    if (!ws || ws.readyState !== 1) { UI.toast('連線中斷，正在重連…'); return; }
    msg.opId = msg.opId || opId();
    ws.send(JSON.stringify(msg));
  }
  function playerName(id) {
    var p = view && view.players.find(function (x) { return x.id === id; });
    return p ? p.name : '玩家';
  }

  function roomUrl(code) {
    return 'https://champion-william.github.io/Meow-Mayhem/?room=' + encodeURIComponent(code);
  }
  async function copyRoomUrl(code, btn) {
    var url = roomUrl(code), ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url); ok = true;
      }
    } catch (e) {}
    if (!ok) {
      // 手機瀏覽器剪貼簿 API 失敗時 fallback：暫時 textarea + execCommand
      try {
        var ta = document.createElement('textarea');
        ta.value = url; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus(); ta.select(); ta.setSelectionRange(0, url.length);
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) {}
    }
    if (ok) {
      if (btn) {
        var old = btn.textContent;
        btn.textContent = '✅ 已複製！';
        setTimeout(function () { btn.textContent = old; }, 1800);
      }
      UI.toast('房間網址已複製，貼給朋友就能加入！');
    } else {
      window.prompt('複製這個房間網址給朋友：', url);
    }
  }

  function showEntry(homeCb, presetCode) {
    UI = root.MeowUI;
    onHome = homeCb; intentionalClose = true;
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    var saved = loadSession();
    var preset = presetCode ? String(presetCode).trim().toUpperCase() : '';
    h('<div class="entry-head"><h2>🌐 線上多人遊玩</h2>'
      + '<p>每個人用自己的手機加入同一局，手牌只有自己看得到。</p></div>'
      + (saved && saved.code !== preset ? '<button class="btn-primary" id="btn-reconnect">↩️ 重連房間 ' + UI.esc(saved.code) + '</button>' : '')
      + '<div class="nick-bar"><label for="nick">🐱 你的暱稱</label>'
      + '<input type="text" id="nick" maxlength="12" placeholder="輸入暱稱" value="' + UI.esc(saved && saved.name || '') + '"></div>'
      + '<div class="entry-grid">'
      // 框一：建立房間
      + '<section class="panel entry-card entry-create">'
      + '<div class="entry-icon">🏠</div><h3>建立房間</h3>'
      + '<p>開一間新房間，拿到房號後分享給朋友加入。</p>'
      + '<label class="host-plays"><input type="checkbox" id="host-plays" checked> 我也要參賽</label>'
      + '<button class="btn-primary" id="btn-create">建立房間 🐾</button></section>'
      // 框二：加入房間
      + '<section class="panel entry-card entry-join">'
      + '<div class="entry-icon">🚪</div><h3>加入房間</h3>'
      + '<p>輸入朋友給你的 6 碼房號，加入他們的房間。</p>'
      + '<input type="text" id="join-code" maxlength="6" placeholder="輸入 6 碼房號" value="' + UI.esc(preset) + '" autocomplete="off" autocapitalize="characters">'
      + '<button class="btn-join" id="btn-join">加入房間 🐾</button></section>'
      + '</div>'
      + '<button class="btn-ghost" id="btn-home">← 回首頁</button>');
    if (preset) {
      var nickEl = document.getElementById('nick');
      if (nickEl && !nickEl.value) nickEl.focus();
      UI.toast('已填入房號 ' + preset + '，輸入暱稱後點加入房間');
    }
    document.getElementById('btn-home').onclick = function () { onHome(); };
    if (saved && document.getElementById('btn-reconnect')) document.getElementById('btn-reconnect').onclick = function () {
      session = saved; connect();
    };
    document.getElementById('btn-create').onclick = async function () {
      var name = document.getElementById('nick').value.trim() || '貓咪玩家';
      var hostPlays = document.getElementById('host-plays').checked;
      this.disabled = true; this.textContent = '建立中…';
      try {
        var res = await fetch(SERVER + '/rooms', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name, hostPlays: hostPlays })
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || '建立失敗');
        session = { code: data.code, token: data.token, name: name };
        saveSession(); connect();
      } catch (e) { UI.toast('建立房間失敗：' + e.message); showEntry(onHome); }
    };
    document.getElementById('btn-join').onclick = function () {
      var name = document.getElementById('nick').value.trim() || '貓咪玩家';
      var code = document.getElementById('join-code').value.trim().toUpperCase();
      if (code.length !== 6) { UI.toast('請輸入 6 碼房號'); return; }
      session = { code: code, token: null, name: name };
      connect();
    };
  }

  function connect() {
    intentionalClose = false;
    h('<div class="panel" style="text-align:center"><h2>🐾 連線中…</h2><p>房號 ' + UI.esc(session.code) + '</p></div>');
    var url = SERVER.replace('https://', 'wss://') + '/rooms/' + session.code + '/ws';
    ws = new WebSocket(url);
    ws.onopen = function () {
      ws.send(JSON.stringify({ type: 'hello', token: session.token, name: session.name }));
    };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'welcome') {
        session.token = msg.token; session.code = msg.code; saveSession();
      } else if (msg.type === 'state') {
        view = msg.view; render();
      } else if (msg.type === 'error') {
        UI.toast(msg.message);
        if (msg.fatal) { clearSession(); intentionalClose = true; showEntry(onHome); }
      }
    };
    ws.onclose = function () {
      if (intentionalClose) return;
      UI.toast('連線中斷，3 秒後自動重連…');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(function () { if (session && session.token) connect(); }, 3000);
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  function leaveRoom() {
    intentionalClose = true;
    clearTimeout(reconnectTimer); clearInterval(countdownTimer);
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    clearSession(); view = null;
    showEntry(onHome);
  }

  function playersBar() {
    return '<div class="players-bar">' + view.players.map(function (p) {
      return '<span class="player-chip' + (p.isCurrent ? ' current' : '') + (p.alive === false ? ' dead' : '') + '">'
        + (p.alive === false ? '☠️ ' : p.playing ? '🐱 ' : '👀 ') + UI.esc(p.name)
        + (p.isHost ? ' 👑' : '') + (p.id === view.myId ? '（你）' : '')
        + (p.handCount != null ? '・' + p.handCount + ' 張' : '')
        + (p.connected ? '' : '・離線') + '</span>';
    }).join('') + '</div>';
  }
  function comboKind(cards) {
    if (cards.length === 2 && cards[0] === cards[1]) return 'pair';
    if (cards.length === 3 && cards[0] === cards[1] && cards[1] === cards[2]) return 'triple';
    if (cards.length === 5 && new Set(cards).size === 5) return 'five';
    return null;
  }
  function deadlineText() {
    if (!view.deadline) return '';
    var sec = Math.max(0, Math.ceil((view.deadline.at - Date.now()) / 1000));
    return '（剩 ' + sec + ' 秒）';
  }

  function render() {
    clearInterval(countdownTimer);
    if (view.deadline) countdownTimer = setInterval(function () {
      var el = document.getElementById('deadline-sec');
      if (el) el.textContent = deadlineText();
    }, 500);
    if (view.phase === 'lobby') return renderLobby();
    if (view.phase === 'ended') return renderEnded();
    return renderGame();
  }

  function renderLobby() {
    var parts = view.players.filter(function (p) { return p.playing; }).length;
    var me = view.players.find(function (p) { return p.id === view.myId; });
    h('<div class="panel"><h2>🏠 等候室</h2>'
      + '<p style="text-align:center">房號</p><div style="text-align:center;font-size:2.6rem;font-weight:900;letter-spacing:.25em">' + UI.esc(view.code) + '</div>'
      + '<button class="btn-secondary" id="btn-copy-room">🔗 複製房間網址</button>'
      + '<p style="text-align:center">把房間網址貼給朋友，點開就能加入；也可以告訴他們房號，在線上模式輸入加入。</p>'
      + playersBar()
      + '<p>參賽玩家 ' + parts + ' / 5 人（需要 2～5 人）</p>'
      + (view.notice ? '<p>📣 ' + UI.esc(view.notice) + '</p>' : '')
      + (view.isHost
        ? '<button class="btn-secondary" id="btn-toggle">' + (me.playing ? '👀 我不參賽，只主持' : '🐱 我要參賽') + '</button>'
          + '<button class="btn-primary" id="btn-start" ' + (parts >= 2 ? '' : 'disabled') + '>開始遊戲 🐾</button>'
        : '<p style="font-weight:800">等待房主開始遊戲…</p>')
      + '<button class="btn-ghost" id="btn-leave" style="color:#5a189a;background:#efe8fb">離開房間</button></div>');
    document.getElementById('btn-leave').onclick = leaveRoom;
    document.getElementById('btn-copy-room').onclick = function () { copyRoomUrl(view.code, this); };
    if (view.isHost) {
      document.getElementById('btn-toggle').onclick = function () { send({ type: 'toggleHostPlays' }); };
      document.getElementById('btn-start').onclick = function () { send({ type: 'start' }); };
    }
  }

  function renderEnded() {
    var winner = view.game && view.game.winnerId;
    h('<div class="logo-wrap anim-pop"><img src="assets/logo.svg" alt="">'
      + '<div class="logo-title">🏆 ' + UI.esc(playerName(winner)) + ' 獲勝！</div>'
      + '<p>最後存活的貓，喵星危機解除！</p></div>'
      + '<div class="panel">' + playersBar()
      + (view.isHost ? '<button class="btn-primary" id="btn-rematch">再玩一局（回等候室）</button>'
                     : '<p style="font-weight:800">等待房主決定是否再玩一局…</p>')
      + '<button class="btn-secondary" id="btn-leave">離開房間</button></div>');
    document.getElementById('btn-leave').onclick = leaveRoom;
    if (view.isHost) document.getElementById('btn-rematch').onclick = function () { send({ type: 'rematch' }); };
  }

  function renderGame() {
    var g = view.game, pending = g.pending;
    var myTurn = g.currentId === view.myId && g.phase === 'play' && view.myAlive;
    var top = g.discard[g.discard.length - 1];
    var banner = '';
    if (g.phase === 'nope' && pending) {
      var eligible = g.nopeEligible.indexOf(view.myId) >= 0;
      var passed = g.nopePasses.indexOf(view.myId) >= 0;
      var hasNope = view.myHand && view.myHand.indexOf('nope') >= 0;
      banner = '<div class="nope-banner anim-shake">🚫 休想反制時間 <span id="deadline-sec">' + deadlineText() + '</span><br>'
        + UI.esc(playerName(pending.actorId)) + ' 出了 ' + UI.esc(pending.describe || '')
        + '，已出休想 ' + pending.nopeCount + ' 張（' + (pending.nopeCount % 2 ? '行動會被取消' : '行動會生效') + '）</div>'
        + (eligible && !passed
          ? '<div class="actions"><button class="btn-danger" id="btn-nope" ' + (hasNope ? '' : 'disabled') + '>🚫 出休想卡！</button>'
            + '<button class="btn-secondary" id="btn-pass-nope">不出</button></div>'
          : '<p style="color:#fff;font-weight:800;text-align:center">' + (passed ? '你已表示不出，等待其他人…' : '等待其他玩家表態…') + '</p>');
    } else if (g.phase === 'favorChoice' && pending) {
      banner = '<div class="nope-banner">🎁 ' + UI.esc(playerName(pending.targetId)) + ' 要選一張手牌交給 '
        + UI.esc(playerName(pending.actorId)) + ' <span id="deadline-sec">' + deadlineText() + '</span></div>';
    } else if (g.phase === 'fiveChoice' && pending) {
      banner = '<div class="nope-banner">🃏 ' + UI.esc(playerName(pending.actorId)) + ' 從棄牌堆選牌中 <span id="deadline-sec">' + deadlineText() + '</span></div>';
    } else if (g.phase === 'defusePlace' && pending) {
      banner = '<div class="nope-banner anim-shake">💥 ' + UI.esc(playerName(pending.actorId)) + ' 抽到危機貓！拆除中… <span id="deadline-sec">' + deadlineText() + '</span></div>';
    }
    var special = '';
    if (g.phase === 'favorChoice' && pending && pending.targetId === view.myId) {
      special = '<div class="panel"><h3>🎁 選一張手牌交給 ' + UI.esc(playerName(pending.actorId)) + '</h3>'
        + '<div class="hand">' + view.myHand.map(function (id, i) { return UI.cardHTML(id, { data: 'favor', value: i }); }).join('') + '</div></div>';
    }
    if (g.phase === 'fiveChoice' && pending && pending.actorId === view.myId) {
      special = '<div class="panel"><h3>🃏 從棄牌堆選一張加入手牌</h3>'
        + '<div class="hand">' + g.discard.map(function (id, i) { return UI.cardHTML(id, { data: 'five', value: i }); }).join('') + '</div></div>';
    }
    if (g.phase === 'defusePlace' && pending && pending.actorId === view.myId) {
      special = '<div class="panel anim-shake" style="text-align:center"><h3>💥 你抽到危機貓！</h3>'
        + '<div style="max-width:220px;margin:0 auto">' + UI.cardHTML('bomb', { anim: 'anim-pop' }) + '</div>'
        + '<p>用拆除卡解除，把危機貓悄悄放回牌庫哪裡？</p>'
        + '<button class="btn-primary" data-pos="top">放最上面（下一位抽就中）</button>'
        + '<button class="btn-secondary" data-pos="second">放第二張</button>'
        + '<button class="btn-secondary" data-pos="third">放第三張</button>'
        + '<button class="btn-secondary" data-pos="middle">放中間</button>'
        + '<button class="btn-secondary" data-pos="bottom">放最下面</button>'
        + '<button class="btn-secondary" data-pos="random">隨機位置</button></div>';
    }
    if (view.peek) {
      special += '<div class="panel anim-pop"><h3>🔮 預見未來（只有你看得到）</h3>'
        + '<p>牌庫最上方三張，由左到右是最上面到第三張。</p>'
        + '<div class="peek-row">' + view.peek.map(function (id) { return UI.cardHTML(id, { anim: 'anim-flip' }); }).join('') + '</div></div>';
    }
    selected = selected.filter(function (i) { return view.myHand && i < view.myHand.length; });
    var handHTML = view.myHand
      ? (view.myHand.map(function (id, i) {
          return UI.cardHTML(id, { data: 'idx', value: i, selected: selected.indexOf(i) >= 0 });
        }).join('') || '<p style="color:#fff;font-weight:800">手牌空了，只能抽牌！</p>')
      : '<p style="color:#fff;font-weight:800">👀 你是主持人，觀戰中。</p>';
    h(banner
      + '<div class="turn-banner">' + (myTurn ? '🐱 輪到你了！' : '🐱 ' + UI.esc(playerName(g.currentId)) + ' 的回合')
      + (g.turnsRemaining > 1 ? '　<span class="turns">⚔️ 還要進行 ' + g.turnsRemaining + ' 個回合</span>' : '')
      + '<br><small>房號 ' + UI.esc(view.code) + '・' + UI.esc(view.notice || '') + '</small></div>'
      + playersBar()
      + '<div class="table-row"><div class="pile"><div class="pile-card">🐾</div>牌庫<br>' + g.deckCount + ' 張</div>'
      + '<div class="pile">' + (top ? '<img src="' + CARDS[top].art + '" alt="棄牌堆最上方">' : '<div class="pile-card">🕳️</div>')
      + '棄牌堆<br>' + g.discard.length + ' 張' + (top ? '（' + UI.esc(CARDS[top].name) + '）' : '') + '</div></div>'
      + special
      + (view.myHand ? '<h3 style="color:#fff">你的手牌' + (myTurn ? '（點選要出的牌）' : '') + '</h3><div class="hand">' + handHTML + '</div>' : handHTML)
      + (myTurn ? '<div class="actions"><button class="btn-primary" id="btn-play" disabled>出牌</button>'
        + '<button class="btn-danger" id="btn-draw">抽牌結束回合</button></div>'
        + '<p style="color:#fff;opacity:.9;font-size:.9rem">選 1 張行動卡；或 2 張同名／3 張同名／5 張不同名稱組合技。出牌後其他人有 20 秒可出休想。</p>' : '')
      + '<div class="log">' + g.log.map(function (l) { return '<div>' + UI.esc(l) + '</div>'; }).join('') + '</div>'
      + '<button class="btn-ghost" id="btn-leave">離開房間</button>');
    document.getElementById('btn-leave').onclick = async function () {
      if (await UI.confirmDialog('離開房間？', '之後可用同一支手機重連回座位（遊戲中斷線會保留）。', '離開')) leaveRoom();
    };
    var nopeBtn = document.getElementById('btn-nope');
    if (nopeBtn) nopeBtn.onclick = function () { send({ type: 'nope' }); };
    var passBtn = document.getElementById('btn-pass-nope');
    if (passBtn) passBtn.onclick = function () { send({ type: 'passNope' }); };
    app.querySelectorAll('[data-favor]').forEach(function (el) {
      el.onclick = async function () {
        var card = view.myHand[+el.dataset.favor];
        if (await UI.confirmDialog('交出這張牌？', '把「' + CARDS[card].name + '」交出去。', '交出'))
          send({ type: 'favorChoice', cardId: card });
      };
    });
    app.querySelectorAll('[data-five]').forEach(function (el) {
      el.onclick = function () { send({ type: 'fiveChoice', discardIndex: +el.dataset.five }); };
    });
    app.querySelectorAll('[data-pos]').forEach(function (b) {
      b.onclick = function () { send({ type: 'defusePlace', position: b.dataset.pos }); };
    });
    if (!myTurn) return;
    var playBtn = document.getElementById('btn-play');
    app.querySelectorAll('.hand .card[data-idx]').forEach(function (el) {
      el.onclick = function () {
        var idx = +el.dataset.idx, pos = selected.indexOf(idx);
        if (pos >= 0) selected.splice(pos, 1); else selected.push(idx);
        el.classList.toggle('selected', selected.indexOf(idx) >= 0);
        var cards = selected.map(function (i) { return view.myHand[i]; });
        var kind = comboKind(cards);
        var single = cards.length === 1 && ['skip','attack','future','shuffle','favor'].indexOf(cards[0]) >= 0;
        playBtn.disabled = !(kind || single);
        playBtn.textContent = kind === 'pair' ? '兩張組合技：隨機偷牌'
          : kind === 'triple' ? '三張組合技：指定索取'
          : kind === 'five' ? '五張組合技：棄牌堆選牌'
          : single ? '出「' + CARDS[cards[0]].name + '」' : '出牌';
      };
    });
    playBtn.onclick = async function () {
      var cards = selected.map(function (i) { return view.myHand[i]; });
      var kind = comboKind(cards) || 'card';
      var action = { kind: kind, cards: cards };
      if (kind === 'pair' || kind === 'triple' || cards[0] === 'favor') {
        var targets = view.players.filter(function (p) { return p.playing && p.alive && p.id !== view.myId; })
          .map(function (p) { return { label: '🐱 ' + p.name + '（' + p.handCount + ' 張手牌）', value: p.id }; });
        var targetId = await UI.chooseDialog('指定一位玩家', targets);
        if (!targetId) return;
        action.targetId = targetId;
      }
      if (kind === 'triple') {
        var named = await UI.chooseDialog('指定要索取的卡牌名稱',
          Object.keys(CARDS).filter(function (id) { return id !== 'bomb'; })
            .map(function (id) { return { label: CARDS[id].icon + ' ' + CARDS[id].name, value: id }; }));
        if (!named) return;
        action.namedCard = named;
      }
      if (kind === 'five' && !g.discard.length) { UI.toast('棄牌堆是空的，不能用五張組合技'); return; }
      if (!(await UI.confirmDialog('確定出牌？', '出牌後其他玩家有 20 秒可以出休想卡反制。', '確定出牌'))) return;
      selected = [];
      send({ type: 'declare', action: action });
    };
    document.getElementById('btn-draw').onclick = async function () {
      if (await UI.confirmDialog('抽牌結束回合？', '從牌庫抽一張。抽到危機貓又沒拆除就會淘汰！', '抽牌'))
        send({ type: 'draw' });
    };
  }

  root.MeowOnline = { available: true, server: SERVER, showEntry: showEntry };
})(typeof window !== 'undefined' ? window : globalThis);
