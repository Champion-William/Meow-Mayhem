// UI 呈現輔助：卡牌、Modal、Toast（無遊戲規則）
(function (root) {
  'use strict';
  var CARDS = root.MeowCards.CARDS;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
  function cardHTML(id, opts) {
    opts = opts || {};
    var c = CARDS[id];
    return '<div class="card' + (opts.selected ? ' selected' : '') + (opts.anim ? ' ' + opts.anim : '') + '"'
      + (opts.data ? ' data-' + opts.data + '="' + esc(opts.value) + '"' : '')
      + ' role="button" aria-label="' + esc(c.name) + '">'
      + (opts.count > 1 ? '<span class="count-badge">×' + opts.count + '</span>' : '')
      + '<img src="' + c.art + '" alt="' + esc(c.name) + '插畫" loading="lazy">'
      + '<div class="card-name" style="color:' + c.color + '">' + c.icon + ' ' + esc(c.name) + '</div>'
      + '<div class="card-desc">' + esc(c.desc) + '</div></div>';
  }
  function modal(html) {
    var rootEl = document.getElementById('modal-root');
    rootEl.innerHTML = '<div class="modal-back"><div class="modal">' + html + '</div></div>';
    return rootEl;
  }
  function closeModal() { document.getElementById('modal-root').innerHTML = ''; }
  // 確認對話框（防誤觸），回傳 Promise<boolean>
  function confirmDialog(title, body, okText) {
    return new Promise(function (resolve) {
      var el = modal('<h3>' + esc(title) + '</h3><p>' + esc(body) + '</p>'
        + '<button class="btn-primary" id="cf-ok">' + esc(okText || '確定') + '</button>'
        + '<button class="btn-secondary" id="cf-cancel">取消</button>');
      el.querySelector('#cf-ok').onclick = function () { closeModal(); resolve(true); };
      el.querySelector('#cf-cancel').onclick = function () { closeModal(); resolve(false); };
    });
  }
  // 選項清單，options:[{label,value}]，回傳 Promise<value|null>
  function chooseDialog(title, options) {
    return new Promise(function (resolve) {
      var el = modal('<h3>' + esc(title) + '</h3>'
        + options.map(function (o, i) { return '<button class="opt" data-i="' + i + '">' + esc(o.label) + '</button>'; }).join('')
        + '<button class="btn-ghost" style="color:#5a189a;background:#efe8fb" id="ch-cancel">取消</button>');
      el.querySelectorAll('.opt').forEach(function (b) {
        b.onclick = function () { closeModal(); resolve(options[+b.dataset.i].value); };
      });
      el.querySelector('#ch-cancel').onclick = function () { closeModal(); resolve(null); };
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast-root');
    el.innerHTML = '<div class="toast">' + esc(msg) + '</div>';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.innerHTML = ''; }, 2600);
  }
  root.MeowUI = { esc: esc, cardHTML: cardHTML, modal: modal, closeModal: closeModal,
    confirmDialog: confirmDialog, chooseDialog: chooseDialog, toast: toast };
})(typeof window !== 'undefined' ? window : globalThis);
