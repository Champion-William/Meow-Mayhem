// 音樂與音效：WebAudio 合成，無外部音檔。首次互動後才播（瀏覽器規定）。
(function (root) {
  'use strict';
  var ctx = null, master = null, bgmTimer = null, step = 0;
  var enabled = true;
  try { enabled = localStorage.getItem('meow-sound') !== 'off'; } catch (e) {}
  function ensure() {
    if (!enabled) return null;
    if (!ctx) {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, type, vol, delay, slideTo) {
    if (!ensure()) return;
    var t = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol, delay) {
    if (!ensure()) return;
    var t = ctx.currentTime + (delay || 0);
    var len = Math.floor(ctx.sampleRate * dur);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var g = ctx.createGain(); g.gain.value = vol || 0.3;
    var f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    src.connect(f); f.connect(g); g.connect(master); src.start(t);
  }
  // 輕快 BGM：C 大調琶音循環，音量壓低不吵
  var MELODY = [523, 659, 784, 659, 587, 698, 880, 698, 523, 659, 784, 1047, 784, 659, 587, 523];
  var BASS = [131, 175, 196, 131];
  function bgmStep() {
    if (!enabled || !ctx) return;
    tone(MELODY[step % MELODY.length], 0.32, 'triangle', 0.045);
    if (step % 4 === 0) tone(BASS[(step / 4) % BASS.length], 0.9, 'sine', 0.06);
    step++;
  }
  function startBgm() {
    if (!enabled || bgmTimer || !ensure()) return;
    bgmStep();
    bgmTimer = setInterval(bgmStep, 340);
  }
  function stopBgm() { clearInterval(bgmTimer); bgmTimer = null; }
  var SFX = {
    click: function () { tone(880, 0.07, 'triangle', 0.12); },
    select: function () { tone(1175, 0.08, 'triangle', 0.1); },
    bomb: function () { noise(0.7, 0.5); tone(160, 0.7, 'sawtooth', 0.25, 0, 40); tone(1200, 0.25, 'square', 0.08, 0.05, 300); },
    defuse: function () { [784, 988, 1175, 1568].forEach(function (f, i) { tone(f, 0.18, 'triangle', 0.14, i * 0.09); }); },
    attack: function () { tone(300, 0.22, 'sawtooth', 0.18, 0, 900); noise(0.18, 0.15, 0.05); },
    skip: function () { tone(659, 0.14, 'triangle', 0.12); tone(988, 0.18, 'triangle', 0.12, 0.1); },
    steal: function () { tone(1047, 0.12, 'sine', 0.14); tone(784, 0.16, 'sine', 0.14, 0.1); },
    nope: function () { tone(392, 0.16, 'square', 0.1); tone(330, 0.22, 'square', 0.1, 0.12); },
    draw: function () { noise(0.12, 0.08); tone(587, 0.1, 'triangle', 0.08, 0.04); },
    eliminated: function () { [523, 440, 349, 262].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.16, i * 0.18); }); },
    win: function () { [523, 659, 784, 1047, 784, 1047, 1319].forEach(function (f, i) { tone(f, 0.32, 'triangle', 0.16, i * 0.14); }); },
    turn: function () { tone(784, 0.14, 'triangle', 0.12); tone(1047, 0.2, 'triangle', 0.12, 0.12); }
  };
  function play(name) { if (enabled && SFX[name]) { try { SFX[name](); } catch (e) {} } }
  function renderToggle() {
    var b = document.getElementById('sound-toggle');
    if (!b) { b = document.createElement('button'); b.id = 'sound-toggle'; document.body.appendChild(b); }
    b.textContent = enabled ? '🔊' : '🔇';
    b.title = enabled ? '關閉音樂與音效' : '開啟音樂與音效';
    b.setAttribute('aria-label', b.title);
  }
  document.addEventListener('DOMContentLoaded', function () {
    renderToggle();
    document.getElementById('sound-toggle').addEventListener('click', function (ev) {
      ev.stopPropagation();
      enabled = !enabled;
      try { localStorage.setItem('meow-sound', enabled ? 'on' : 'off'); } catch (e) {}
      renderToggle();
      if (enabled) { ensure(); startBgm(); play('click'); } else stopBgm();
    });
    // 首次互動啟動 BGM；所有按鍵/卡牌都有聲音
    document.addEventListener('pointerdown', function (ev) {
      if (!enabled) return;
      ensure(); startBgm();
      var t = ev.target.closest && ev.target.closest('button,.card');
      if (t && t.id !== 'sound-toggle') play(t.classList.contains('card') ? 'select' : 'click');
    }, true);
  });
  root.MeowAudio = { play: play, startBgm: startBgm, isEnabled: function () { return enabled; } };
})(typeof window !== 'undefined' ? window : globalThis);
