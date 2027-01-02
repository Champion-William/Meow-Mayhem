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
