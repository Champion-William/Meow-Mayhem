// 線上多人模式：Cloudflare Worker + Durable Object 伺服器權威。
// 前端只收到自己的手牌 + 公開狀態；所有操作由伺服器驗證。
(function (root) {
  'use strict';
  var SERVER = 'https://meow-mayhem.champion-william.workers.dev';
  // MeowUI 由 ui.js 提供，延遲到 showEntry 才取得，避免載入順序造成 undefined
  var UI = null, CARDS = root.MeowCards.CARDS;
  var app = document.getElementById('app');
  var ws = null, view = null, session = null, selected = [], onHome = null;
  var reconnectTimer = null, countdownTimer = null, intentionalClose = false, retryAttempt = 0, listenersBound = false;
  var shownGainId = 0, nopePromptKey = null, handKey = null, peekHiddenKey = null, welcomed = false, connectTimer = null, gainTimer = null;
  var decisionKey = null, prevCurrentId = null, turnPromptedFor = null, prevLogLen = 0, prevPhase = null;

  function h(html) { app.innerHTML = html; }
  function saveSession() {
    try { localStorage.setItem('meow-online-session', JSON.stringify(session)); } catch (e) {}
  }
  function loadSession() {
    try { return JSON.parse(localStorage.getItem('meow-online-session')); } catch (e) { return null; }
  }
  function clearSession() { session = null; try { localStorage.removeItem('meow-online-session'); } catch (e) {} }
  // 暱稱與重連憑證分開存：暱稱永遠保留，憑證失敗也不連帶清掉名字
  function saveNickname(name) { try { if (name) localStorage.setItem('meow-nickname', name); } catch (e) {} }
  function loadNickname() {
    try { return localStorage.getItem('meow-nickname') || (loadSession() || {}).name || ''; } catch (e) { return ''; }
  }
  function bindGlobalListeners() {
    if (listenersBound) return; listenersBound = true;
    var wake = function () {
      if (!intentionalClose && session && session.token && (!ws || ws.readyState > 1)) { retryAttempt = 0; connect(); }
    };
    document.addEventListener('visibilitychange', function () { if (!document.hidden) wake(); });
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
  }
  function scheduleRetry() {
    clearTimeout(reconnectTimer);
    var delay = Math.min(15000, 1000 * Math.pow(2, retryAttempt++));
    reconnectTimer = setTimeout(function () { if (session && session.token && !intentionalClose) connect(); }, delay);
    return Math.round(delay / 1000);
  }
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
    UI = root.MeowUI; bindGlobalListeners();
    var saved = loadSession();
    var preset = presetCode ? String(presetCode).trim().toUpperCase() : '';
    // 點房間連結回來且本機有同房憑證：自動回原座位/手牌，不用再按加入
    if (preset && saved && saved.code === preset && saved.token) {
      session = saved; saveNickname(saved.name); connect(); return;
    }
    h('<div class="entry-head"><h2>🌐 線上多人遊玩</h2>'
      + '<p>每個人用自己的手機加入同一局，手牌只有自己看得到。</p></div>'
      + (saved && saved.token ? '<button class="btn-primary" id="btn-reconnect">↩️ 重連房間 ' + UI.esc(saved.code) + '（回原座位）</button>' : '')
      + '<div class="nick-bar"><label for="nick">🐱 你的暱稱</label>'
      + '<input type="text" id="nick" maxlength="12" placeholder="輸入暱稱" value="' + UI.esc(loadNickname()) + '"></div>'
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
    var nickInput = document.getElementById('nick');
    if (nickInput) nickInput.addEventListener('input', function () { saveNickname(nickInput.value.trim()); });
    if (saved && document.getElementById('btn-reconnect')) document.getElementById('btn-reconnect').onclick = function () {
      session = saved; retryAttempt = 0; connect();
    };
    document.getElementById('btn-create').onclick = async function () {
      var name = document.getElementById('nick').value.trim() || '貓咪玩家';
      saveNickname(name);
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
      saveNickname(name);
      var code = document.getElementById('join-code').value.trim().toUpperCase();
      if (code.length !== 6) { UI.toast('請輸入 6 碼房號'); return; }
      var prev = loadSession();
      // 同房已有憑證就用憑證回座位；不同房先不覆蓋舊憑證，成功 welcome 才存
      session = (prev && prev.code === code && prev.token)
        ? { code: code, token: prev.token, name: name }
        : { code: code, token: null, name: name };
      retryAttempt = 0; connect();
    };
  }

  function connect() {
    intentionalClose = false; welcomed = false;
    clearTimeout(connectTimer);
    connectTimer = setTimeout(function () {
      if (!welcomed) {
        if (ws) { try { ws.close(); } catch (e) {} ws = null; }
        if (session && session.token) { // 有憑證：保留並自動重試，不清存檔
          UI.toast('連線逾時，自動重連中…（座位保留）');
          scheduleRetry();
        } else {
          intentionalClose = true; showEntry(onHome, session && session.code);
          UI.toast('連不上這個房間（可能不存在或已結束），請確認房號再試一次');
        }
      }
    }, 8000);
    if (!view) h('<div class="panel connecting-panel" style="text-align:center"><div class="connecting-cat">🐱</div><h2>🐾 連線中…</h2><p>房號 ' + UI.esc(session.code) + '</p></div>');
    var url = SERVER.replace('https://', 'wss://') + '/rooms/' + session.code + '/ws';
    ws = new WebSocket(url);
    ws.onopen = function () {
      ws.send(JSON.stringify({ type: 'hello', token: session.token, name: session.name }));
    };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'welcome') {
        welcomed = true; retryAttempt = 0; clearTimeout(connectTimer);
        session.token = msg.token; session.code = msg.code; saveSession(); saveNickname(session.name);
      } else if (msg.type === 'state') {
        welcomed = true; retryAttempt = 0; clearTimeout(connectTimer);
        view = msg.view; render();
      } else if (msg.type === 'kicked') {
        clearTimeout(connectTimer); clearTimeout(reconnectTimer);
        intentionalClose = true; clearSession(); view = null;
        if (ws) { try { ws.close(); } catch (e) {} ws = null; }
        showEntry(onHome); UI.toast('🚪 ' + (msg.message || '你已被房主踢出房間'));
      } else if (msg.type === 'error') {
        if (msg.fatal) {
          clearTimeout(connectTimer); intentionalClose = true;
          if (ws) { try { ws.close(); } catch (e) {} ws = null; }
          // 只有憑證確定失效才清憑證；加入被拒（遊戲開始/房滿）不清舊座位憑證，暱稱永遠保留
          if (msg.code === 'invalid_token') clearSession();
          var keepCode = session && session.code;
          showEntry(onHome, keepCode); UI.toast(msg.message);
        } else UI.toast(msg.message);
      }
    };
    ws.onclose = function () {
      if (intentionalClose) return;
      clearTimeout(connectTimer);
      if (session && session.token) {
        var sec = scheduleRetry();
        UI.toast('連線中斷，' + sec + ' 秒後自動重連…（座位與手牌保留）');
        return;
      }
      if (!welcomed) {
        intentionalClose = true;
        showEntry(onHome, session && session.code);
        UI.toast('找不到這個房間，請確認房號再試一次');
      }
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  function leaveRoom() {
    if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ type: 'leave', opId: opId() })); } catch (e) {} }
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
        + (p.isHost ? ' 👑' : '') + (p.id === view.myId ? '（你）' : '') + (p.isCurrent ? ' 👉輪到他' : '')
        + (p.handCount != null ? '・' + p.handCount + ' 張' : '')
        + (p.connected ? '' : '・離線')
        + (view.isHost && p.id !== view.myId && !p.kicked
            ? ' <button class="kick-btn" data-kick="' + p.id + '" data-kick-name="' + UI.esc(p.name) + '">踢出</button>' : '')
        + '</span>';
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

  function showGain(gain) {
    if (!gain || gain.id === shownGainId) return;
    shownGainId = gain.id; if (root.MeowAudio) root.MeowAudio.play('steal');
    var verb = gain.kind === 'pair' ? '你偷到了' : gain.kind === 'triple' ? '你拿到了'
      : gain.kind === 'favor' ? '你收到了' : '你從棄牌堆拿到了';
    var from = gain.fromId ? '（來自 ' + playerName(gain.fromId) + '）' : '';
    var rootEl = document.getElementById('gain-root');
    if (!rootEl) { rootEl = document.createElement('div'); rootEl.id = 'gain-root'; document.body.appendChild(rootEl); }
    rootEl.innerHTML = '<div class="gain-back" id="gain-back"><div class="gain-box anim-pop">'
      + '<div class="gain-title">🃏 ' + verb + '「' + UI.esc(CARDS[gain.card].name) + '」！</div>'
      + '<div class="gain-card">' + UI.cardHTML(gain.card, { anim: 'anim-flip' }) + '</div>'
      + '<p>' + UI.esc(from) + '已加入你的手牌（點一下關閉）</p></div></div>';
    var close = function () { rootEl.innerHTML = ''; clearTimeout(gainTimer); };
    document.getElementById('gain-back').onclick = close;
    clearTimeout(gainTimer); gainTimer = setTimeout(close, 2200);
  }
  function syncNopePrompt() {
    var g = view.game, pending = g && g.pending;
    var eligible = !!(g && g.phase === 'nope' && pending && g.nopeEligible.indexOf(view.myId) >= 0
      && g.nopePasses.indexOf(view.myId) < 0);
    if (!eligible) {
      if (nopePromptKey) { nopePromptKey = null; UI.closeModal(); }
      return;
    }
    var key = [pending.actorId, pending.describe, pending.nopeCount, view.deadline && view.deadline.at].join('|');
    if (key === nopePromptKey) return;
    nopePromptKey = key;
    var hasNope = view.myHand && view.myHand.indexOf('nope') >= 0;
    var lastNopeBy = pending.nopeByIds && pending.nopeByIds[pending.nopeByIds.length - 1];
    var title = pending.nopeCount === 0
      ? '🚫 要不要休想？'
      : '🚫 ' + playerName(lastNopeBy) + ' 出了休想，要反制嗎？';
    var el = UI.modal('<div style="text-align:center"><h3 style="font-size:1.5rem">' + UI.esc(title) + '</h3>'
      + '<p style="font-size:1.1rem;font-weight:800">' + UI.esc(playerName(pending.actorId)) + ' 出了 '
      + UI.esc(pending.describe || '') + '</p>'
      + '<p>已出休想 ' + pending.nopeCount + ' 張，目前行動' + (pending.nopeCount % 2 ? '會被取消' : '會生效')
      + '<br>剩餘 <b class="deadline-sec">' + deadlineText() + '</b>，逾時自動結算</p>'
      + (hasNope ? '' : '<p style="color:#c9184a;font-weight:900">你沒有休想卡，只能按「不休想」</p>')
      + '<button class="btn-danger" id="modal-nope" ' + (hasNope ? '' : 'disabled') + '>🚫 休想！</button>'
      + '<button class="btn-secondary" id="modal-pass-nope">不休想</button></div>');
    el.querySelector('#modal-nope').onclick = function () { nopePromptKey = null; UI.closeModal(); send({ type: 'nope' }); };
    el.querySelector('#modal-pass-nope').onclick = function () { nopePromptKey = null; UI.closeModal(); send({ type: 'passNope' }); };
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {} }
  // 需要本人做決定時一律中央彈框：恩惠選牌 / 五張選牌 / 拆除放回
  function syncDecisionPrompt() {
    var g = view.game, pending = g && g.pending;
    var kind = null;
    if (g && pending) {
      if (g.phase === 'favorChoice' && pending.targetId === view.myId) kind = 'favor';
      else if (g.phase === 'fiveChoice' && pending.actorId === view.myId) kind = 'five';
      else if (g.phase === 'defusePlace' && pending.actorId === view.myId) kind = 'defuse';
    }
    if (!kind) {
      if (decisionKey) { decisionKey = null; UI.closeModal(); }
      return;
    }
    var key = kind + '|' + (view.deadline && view.deadline.at);
    if (key === decisionKey) return;
    decisionKey = key; buzz();
    var el;
    if (kind === 'favor') {
      el = UI.modal('<div style="text-align:center"><h3 style="font-size:1.4rem">🎁 輪到你選牌！</h3>'
        + '<p style="font-weight:800">' + UI.esc(playerName(pending.actorId)) + ' 用了恩惠卡，選一張你的手牌交給他。'
        + '<br>剩餘 <b class="deadline-sec">' + deadlineText() + '</b></p></div>'
        + '<div class="hand">' + view.myHand.map(function (id, i) { return UI.cardHTML(id, { data: 'mfavor', value: i }); }).join('') + '</div>');
      el.querySelectorAll('[data-mfavor]').forEach(function (c) {
        c.onclick = async function () {
          var card = view.myHand[+c.dataset.mfavor];
          if (await UI.confirmDialog('交出這張牌？', '把「' + CARDS[card].name + '」交出去。', '交出')) {
            decisionKey = null; UI.closeModal();
            send({ type: 'favorChoice', cardId: card });
          } else { decisionKey = null; syncDecisionPrompt(); }
        };
      });
    } else if (kind === 'five') {
      var byType = {};
      g.discard.forEach(function (id, i) { (byType[id] = byType[id] || []).push(i); });
      el = UI.modal('<div style="text-align:center"><h3 style="font-size:1.4rem">🃏 五張組合技生效！</h3>'
        + '<p style="font-weight:800">從棄牌堆選一張加入你的手牌。<br>剩餘 <b class="deadline-sec">' + deadlineText() + '</b></p></div>'
        + '<div class="hand">' + Object.keys(byType).map(function (id) {
            var idxs = byType[id];
            return UI.cardHTML(id, { data: 'mfive', value: idxs[idxs.length - 1], count: idxs.length });
          }).join('') + '</div>');
      el.querySelectorAll('[data-mfive]').forEach(function (c) {
        c.onclick = function () { decisionKey = null; UI.closeModal(); send({ type: 'fiveChoice', discardIndex: +c.dataset.mfive }); };
      });
    } else {
      el = UI.modal('<div style="text-align:center"><h3 style="font-size:1.5rem">💥 你抽到危機貓！</h3>'
        + '<div style="max-width:200px;margin:0 auto">' + UI.cardHTML('bomb', { anim: 'anim-pop' }) + '</div>'
        + '<p style="font-weight:800">用拆除卡解除，把危機貓悄悄放回牌庫哪裡？'
        + '<br>剩餘 <b class="deadline-sec">' + deadlineText() + '</b>，逾時隨機放回</p>'
        + '<button class="btn-primary" data-mpos="top">放最上面（下一位抽就中）</button>'
        + '<button class="btn-secondary" data-mpos="second">放第二張</button>'
        + '<button class="btn-secondary" data-mpos="third">放第三張</button>'
        + '<button class="btn-secondary" data-mpos="middle">放中間</button>'
        + '<button class="btn-secondary" data-mpos="bottom">放最下面</button>'
        + '<button class="btn-secondary" data-mpos="random">隨機位置</button></div>');
      el.querySelectorAll('[data-mpos]').forEach(function (b) {
        b.onclick = function () { decisionKey = null; UI.closeModal(); send({ type: 'defusePlace', position: b.dataset.mpos }); };
      });
    }
  }
  // 輪到你時中央彈框 + 震動（同一回合只跳一次）
  function syncTurnPrompt() {
    var g = view.game;
    if (!g || view.phase !== 'playing') { prevCurrentId = null; return; }
    var myTurn = g.currentId === view.myId && g.phase === 'play' && view.myAlive;
    if (myTurn && prevCurrentId !== view.myId && turnPromptedFor !== view.version) {
      // 用「回合開始時的 version」當標記，避免自己出牌後重複跳
      if (!syncTurnPrompt._open) {
        syncTurnPrompt._open = true; buzz(); if (root.MeowAudio) root.MeowAudio.play('turn');
        var el = UI.modal('<div style="text-align:center"><h3 style="font-size:1.7rem">🐱 輪到你了！</h3>'
          + '<p style="font-weight:800;font-size:1.05rem">你可以：<br>・點選手牌出行動卡或組合技<br>・或按「抽牌結束回合」'
          + (g.turnsRemaining > 1 ? '<br>⚔️ 你被攻擊了，還要進行 ' + g.turnsRemaining + ' 個回合' : '')
          + '</p><button class="btn-primary" id="turn-ok">知道了，開始行動 🐾</button></div>');
        el.querySelector('#turn-ok').onclick = function () { syncTurnPrompt._open = false; UI.closeModal(); };
      }
    }
    if (!myTurn) syncTurnPrompt._open = false;
    if (g.phase === 'play') prevCurrentId = g.currentId;
  }
  function bindKickButtons() {
    app.querySelectorAll('[data-kick]').forEach(function (b) {
      b.onclick = async function (ev) {
        ev.stopPropagation();
        if (await UI.confirmDialog('踢出 ' + b.dataset.kickName + '？',
          '他會立刻離開房間，遊戲中會被淘汰且不能用舊憑證回來。', '踢出'))
          send({ type: 'kick', targetId: b.dataset.kick });
      };
    });
  }
  function lobbyScene() {
    var cats = ['cat1','cat2','cat3','cat4','cat5','cat1'];
    var total = Math.max(5, view.players.length);
    var seats = '';
    for (var i = 0; i < total; i++) {
      var ang = (i / total) * Math.PI * 2 - Math.PI / 2;
      var x = 50 + Math.cos(ang) * 38, y = 52 + Math.sin(ang) * 33;
      var p = view.players[i];
      seats += '<div class="lobby-seat' + (p ? '' : ' empty') + (p && !p.connected ? ' offline' : '') + '" style="left:' + x + '%;top:' + y + '%">'
        + '<div class="lobby-chair">🪑</div>'
        + (p ? '<img class="lobby-cat" src="' + CARDS[cats[i % cats.length]].art + '" alt="">'
             + '<div class="lobby-name">' + (p.isHost ? '👑 ' : '') + UI.esc(p.name)
             + (p.id === view.myId ? '（你）' : '') + (p.playing ? '' : ' 👀')
             + (p.connected ? '' : '<br>離線') + '</div>'
             + (view.isHost && p.id !== view.myId
                 ? '<button class="kick-btn" data-kick="' + p.id + '" data-kick-name="' + UI.esc(p.name) + '">踢出</button>' : '')
           : '<div class="lobby-name empty-name">空位</div>')
        + '</div>';
    }
    return '<div class="lobby-room"><div class="lobby-floor"></div>'
      + '<div class="round-table"><div class="table-logo">🐾</div><div class="table-code">' + UI.esc(view.code) + '</div>'
      + '<div class="table-sub">喵星危機</div></div>' + seats + '</div>';
  }
  function sfxForLog(line) {
    if (!root.MeowAudio) return;
    if (/抽到危機貓/.test(line)) root.MeowAudio.play('bomb');
    else if (/拆除了危機貓/.test(line)) root.MeowAudio.play('defuse');
    else if (/攻擊！/.test(line)) root.MeowAudio.play('attack');
    else if (/跳過這個回合/.test(line)) root.MeowAudio.play('skip');
    else if (/偷走|交出|交給|拿回/.test(line)) root.MeowAudio.play('steal');
    else if (/休想/.test(line)) root.MeowAudio.play('nope');
    else if (/被淘汰|踢出/.test(line)) root.MeowAudio.play('eliminated');
    else if (/獲勝/.test(line)) root.MeowAudio.play('win');
    else if (/抽了一張牌/.test(line)) root.MeowAudio.play('draw');
  }
  function syncSfx() {
    var g = view.game;
    if (view.phase === 'ended' && prevPhase !== 'ended' && root.MeowAudio) root.MeowAudio.play('win');
    prevPhase = view.phase;
    if (!g || !g.log) { prevLogLen = 0; return; }
    if (g.log.length < prevLogLen) prevLogLen = 0;
    for (var i = prevLogLen; i < g.log.length; i++) sfxForLog(g.log[i]);
    prevLogLen = g.log.length;
  }
  function render() {
    clearInterval(countdownTimer);
    if (view.dissolved || view.phase === 'dissolved') {
      intentionalClose = true; clearSession();
      if (ws) { try { ws.close(); } catch (e) {} ws = null; }
      showEntry(onHome);
      UI.toast('主持人已離開，房間結束');
      return;
    }
    if (view.deadline) countdownTimer = setInterval(function () {
      document.querySelectorAll('.deadline-sec').forEach(function (el) { el.textContent = deadlineText(); });
    }, 500);
    if (view.phase === 'lobby') renderLobby();
    else if (view.phase === 'ended') renderEnded();
    else renderGame();
    bindKickButtons();
    syncSfx();
    showGain(view.gain);
    syncNopePrompt();
    syncDecisionPrompt();
    syncTurnPrompt();
  }

  function renderLobby() {
    var parts = view.players.filter(function (p) { return p.playing; }).length;
    var me = view.players.find(function (p) { return p.id === view.myId; });
    h('<div class="panel lobby-panel"><h2 style="text-align:center">🏠 等候室</h2>'
      + lobbyScene()
      + '<button class="btn-secondary" id="btn-copy-room">🔗 複製房間網址</button>'
      + '<p style="text-align:center">把房間網址貼給朋友，點開就能加入；也可以告訴他們房號 ' + UI.esc(view.code) + ' 加入。</p>'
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
      + (view.isHost ? '<button class="btn-primary" id="btn-rematch">🔄 回等候室再來一場</button>'
                     : '<p style="font-weight:800">等待房主帶大家回等候室再來一場…</p>')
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
      var lastBy = pending.nopeByIds && pending.nopeByIds[pending.nopeByIds.length - 1];
      banner = '<div class="nope-banner anim-shake">🚫 休想反制時間 <span class="deadline-sec">' + deadlineText() + '</span><br>'
        + UI.esc(playerName(pending.actorId)) + ' 出了 ' + UI.esc(pending.describe || '')
        + '，已出休想 ' + pending.nopeCount + ' 張（目前行動' + (pending.nopeCount % 2 ? '會被取消' : '會生效') + '）<br>'
        + (eligible && !passed ? '👆 請在彈出框框決定要不要休想'
          : passed ? '你已表示不休想，等待其他人…'
          : pending.actorId === view.myId && pending.nopeCount === 0 ? '⏳ 等待其他玩家決定是否休想你的行動（你不能休想自己）'
          : lastBy === view.myId ? '⏳ 你剛出了休想，等待其他人是否反制…'
          : '⏳ 等待其他玩家表態…') + '</div>';
    } else if (g.phase === 'favorChoice' && pending) {
      banner = '<div class="nope-banner">🎁 ' + UI.esc(playerName(pending.targetId)) + ' 要選一張手牌交給 '
        + UI.esc(playerName(pending.actorId)) + ' <span class="deadline-sec">' + deadlineText() + '</span></div>';
    } else if (g.phase === 'fiveChoice' && pending) {
      banner = '<div class="nope-banner">🃏 ' + UI.esc(playerName(pending.actorId)) + ' 從棄牌堆選牌中 <span class="deadline-sec">' + deadlineText() + '</span></div>';
    } else if (g.phase === 'defusePlace' && pending) {
      banner = '<div class="nope-banner anim-shake">💥 ' + UI.esc(playerName(pending.actorId)) + ' 抽到危機貓！拆除中… <span class="deadline-sec">' + deadlineText() + '</span></div>';
    }
    var special = '';
    if (g.phase === 'favorChoice' && pending && pending.targetId === view.myId) {
      special = '<div class="panel"><h3>🎁 選一張手牌交給 ' + UI.esc(playerName(pending.actorId)) + '</h3>'
        + '<div class="hand">' + view.myHand.map(function (id, i) { return UI.cardHTML(id, { data: 'favor', value: i }); }).join('') + '</div></div>';
    }
    if (g.phase === 'fiveChoice' && pending && pending.actorId === view.myId) {
      var byType = {};
      g.discard.forEach(function (id, i) { (byType[id] = byType[id] || []).push(i); });
      special = '<div class="panel"><h3>🃏 五張組合技生效！從棄牌堆選一張加入手牌</h3>'
        + '<p>點一張牌就會拿到它（同名牌合併顯示，×N 是棄牌堆裡有幾張）。</p>'
        + '<div class="hand">' + Object.keys(byType).map(function (id) {
            var idxs = byType[id];
            return UI.cardHTML(id, { data: 'five', value: idxs[idxs.length - 1], count: idxs.length });
          }).join('') + '</div></div>';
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
    var peekKey = view.peek ? view.peek.join(',') + '|' + g.deckCount : null;
    if (view.peek && peekKey !== peekHiddenKey) {
      special += '<div class="panel anim-pop"><h3>🔮 預見未來（只有你看得到）</h3>'
        + '<p>牌庫最上方三張，由左到右是最上面到第三張。</p>'
        + '<div class="peek-row">' + view.peek.map(function (id) { return UI.cardHTML(id, { anim: 'anim-flip' }); }).join('') + '</div>'
        + '<button class="btn-secondary" id="btn-peek-close">知道了，關閉</button></div>';
    }
    var newHandKey = view.myHand ? view.myHand.join(',') : '';
    if (newHandKey !== handKey) { handKey = newHandKey; selected = []; }
    var handHTML = view.myHand
      ? (view.myHand.map(function (id, i) {
          return UI.cardHTML(id, { data: 'idx', value: i, selected: selected.indexOf(i) >= 0 });
        }).join('') || '<p style="color:#fff;font-weight:800">手牌空了，只能抽牌！</p>')
      : '<p style="color:#fff;font-weight:800">👀 你是主持人，觀戰中。</p>';
    var statusText;
    if (view.myAlive === false) statusText = '☠️ 你已被淘汰，觀戰中。等待 ' + playerName(g.currentId) + ' 行動…';
    else if (!view.myHand) statusText = '👀 你是主持人，觀戰中。現在是 ' + playerName(g.currentId) + ' 的回合。';
    else if (g.phase === 'nope') statusText = '🚫 休想反制中，行動還沒結算…';
    else if (g.phase === 'favorChoice' && pending) statusText = pending.targetId === view.myId
      ? '🎁 輪到你選一張手牌交給 ' + playerName(pending.actorId) + '！'
      : '🎁 等待 ' + playerName(pending.targetId) + ' 選牌交給 ' + playerName(pending.actorId) + '…';
    else if (g.phase === 'fiveChoice' && pending) statusText = pending.actorId === view.myId
      ? '🃏 輪到你從棄牌堆選一張牌！' : '🃏 等待 ' + playerName(pending.actorId) + ' 從棄牌堆選牌…';
    else if (g.phase === 'defusePlace' && pending) statusText = pending.actorId === view.myId
      ? '💥 你抽到危機貓！選放回牌庫的位置！' : '💥 ' + playerName(pending.actorId) + ' 抽到危機貓，拆除中…';
    else if (myTurn) statusText = '🐱 輪到你了！選牌出，或抽牌結束回合。'
      + (g.turnsRemaining > 1 ? '（⚔️ 被攻擊中，還要進行 ' + g.turnsRemaining + ' 個回合）' : '');
    else statusText = '🐱 ' + playerName(g.currentId) + ' 的回合，等待他出牌或抽牌…'
      + (g.turnsRemaining > 1 ? '（⚔️ 他還要進行 ' + g.turnsRemaining + ' 個回合）' : '');
    h(banner
      + (view.hostOffline ? '<div class="nope-banner">⚠️ 主持人斷線了，3 分鐘內重連就能繼續…</div>' : '')
      + '<div class="status-banner">' + UI.esc(statusText) + '</div>'
      + (view.notice ? '<div class="event-banner">📣 ' + UI.esc(view.notice) + '</div>' : '')
      + '<div class="turn-banner">房號 ' + UI.esc(view.code)
      + (g.turnsRemaining > 1 ? '　<span class="turns">⚔️ ' + UI.esc(playerName(g.currentId)) + ' 剩 ' + g.turnsRemaining + ' 個回合</span>' : '')
      + '</div>'
      + playersBar()
      + '<div class="table-row"><div class="pile"><div class="pile-card">🐾</div>牌庫<br>' + g.deckCount + ' 張</div>'
      + '<div class="pile">' + (top ? '<img src="' + CARDS[top].art + '" alt="棄牌堆最上方">' : '<div class="pile-card">🕳️</div>')
      + '棄牌堆<br>' + g.discard.length + ' 張' + (top ? '（' + UI.esc(CARDS[top].name) + '）' : '') + '</div></div>'
      + special
      + (view.myHand ? '<h3 style="color:#fff">你的手牌' + (myTurn ? '（點選要出的牌）' : '') + '</h3><div class="hand">' + handHTML + '</div>' : handHTML)
      + (myTurn ? '<div class="actions"><button class="btn-primary" id="btn-play" disabled>出牌</button>'
        + '<button class="btn-danger" id="btn-draw">抽牌結束回合</button></div>'
        + '<p id="play-hint" style="color:#fff;opacity:.95;font-size:.95rem;font-weight:700">點選手牌：1 張行動卡，或 2 張同名／3 張同名／5 張不同名稱組合技。出牌後其他人有 10 秒可出休想。</p>' : '')
      + '<div class="log">' + g.log.map(function (l) { return '<div>' + UI.esc(l) + '</div>'; }).join('') + '</div>'
      + '<button class="btn-ghost" id="btn-leave">離開房間</button>');
    document.getElementById('btn-leave').onclick = async function () {
      var body = view.isHost ? '你是主持人，離開會解散房間，所有玩家將回到入口。'
        : '之後可用同一支手機重連回座位（遊戲中斷線會保留）。';
      if (await UI.confirmDialog('離開房間？', body, '離開')) leaveRoom();
    };
    var peekClose = document.getElementById('btn-peek-close');
    if (peekClose) peekClose.onclick = function () { peekHiddenKey = peekKey; render(); };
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
    var hintEl = document.getElementById('play-hint');
    function updatePlayBtn() {
      var cards = selected.map(function (i) { return view.myHand[i]; });
      var kind = comboKind(cards);
      var single = cards.length === 1 && ['skip','attack','future','shuffle','favor'].indexOf(cards[0]) >= 0;
      playBtn.disabled = !(kind || single);
      playBtn.textContent = kind === 'pair' ? '兩張組合技：隨機偷牌'
        : kind === 'triple' ? '三張組合技：指定索取'
        : kind === 'five' ? '五張組合技：棄牌堆選牌'
        : single ? '出「' + CARDS[cards[0]].name + '」' : '出牌';
      if (hintEl) {
        hintEl.textContent = !cards.length
          ? '點選手牌：1 張行動卡，或 2 張同名／3 張同名／5 張不同名稱組合技。出牌後其他人有 10 秒可出休想。'
          : kind === 'pair' ? '✅ 兩張同名組合技：按出牌後選一位玩家，隨機偷他一張手牌（偷到什麼會放大給你看）。'
          : kind === 'triple' ? '✅ 三張同名組合技：按出牌後選玩家＋指定卡名，對方有就必須交給你。'
          : kind === 'five' ? '✅ 五張不同名稱組合技：生效後從棄牌堆選一張加入手牌。'
          : single ? '✅ 可以出「' + CARDS[cards[0]].name + '」' + (cards[0] === 'favor' ? '，按出牌後選一位玩家交牌給你。' : cards[0] === 'attack' ? '，按出牌後指定一位玩家連續進行兩個回合。' : '。')
          : cards.length === 1 ? '這張牌不能單獨出（普通貓/拆除/休想要湊組合技，或等時機用）。再選同名牌湊 2 張、3 張，或選 5 張不同名稱。'
          : cards.length === 2 ? '兩張不同名稱不能組組合技：要兩張同名，或繼續選到 5 張不同名稱。'
          : cards.length === 3 ? '三張要全部同名才是組合技，或繼續選到 5 張不同名稱。'
          : cards.length === 4 ? '再選 1 張不同名稱，就能組五張組合技。'
          : cards.length === 5 ? '五張組合技需要五種不同名稱，你選的裡面有重複。'
          : '選太多了：組合技最多 5 張。';
      }
    }
    updatePlayBtn();
    app.querySelectorAll('.hand .card[data-idx]').forEach(function (el) {
      el.onclick = function () {
        var idx = +el.dataset.idx, pos = selected.indexOf(idx);
        if (pos >= 0) selected.splice(pos, 1); else selected.push(idx);
        el.classList.toggle('selected', selected.indexOf(idx) >= 0);
        updatePlayBtn();
      };
    });
    playBtn.onclick = async function () {
      var cards = selected.map(function (i) { return view.myHand[i]; });
      var kind = comboKind(cards) || 'card';
      var action = { kind: kind, cards: cards };
      if (kind === 'pair' || kind === 'triple' || cards[0] === 'favor' || cards[0] === 'attack') {
        var targets = view.players.filter(function (p) { return p.playing && p.alive && p.id !== view.myId && (cards[0] === 'attack' || p.handCount > 0); })
          .map(function (p) { return { label: '🐱 ' + p.name + '（' + p.handCount + ' 張手牌）', value: p.id }; });
        if (!targets.length) { UI.toast(cards[0] === 'attack' ? '沒有可攻擊的玩家' : '其他玩家都沒有手牌，沒得偷'); return; }
        var targetId = await UI.chooseDialog(kind === 'pair' ? '隨機偷誰的手牌？'
          : kind === 'triple' ? '向誰索取指定的牌？' : cards[0] === 'attack' ? '⚔️ 攻擊誰？他要連續進行兩個回合' : '指定誰交一張手牌給你？', targets);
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
      if (!(await UI.confirmDialog('確定出牌？', '出牌後其他玩家有 10 秒可以出休想卡反制。', '確定出牌'))) return;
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
