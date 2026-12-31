// 線上模式介面（第二階段）：伺服器權威架構預留。
// 規劃：Supabase（Postgres + Realtime + Edge Functions）。
// - 遊戲狀態只存在伺服器，Edge Function 載入同一套 engine.js 驗證每個操作。
// - 前端只收到「自己的手牌 + 公開狀態」，永遠拿不到別人的手牌與牌庫順序。
// - 前端只放 anon key + RLS 規則；service_role 管理金鑰絕不放前端。
// 本階段不假裝可用：createRoom/joinRoom 會明確回報尚未開放。
(function (root) {
  'use strict';
  function notReady() {
    return Promise.reject(new Error('線上模式即將推出：需要先建立 Supabase 專案並部署伺服器權威邏輯。'));
  }
  root.MeowOnline = {
    available: false,
    createRoom: notReady,
    joinRoom: notReady,
    // 未來介面形狀（與本機模式共用 engine 動作格式）：
    // sendAction(roomId, action) / subscribe(roomId, onPublicState)
  };
})(typeof window !== 'undefined' ? window : globalThis);
