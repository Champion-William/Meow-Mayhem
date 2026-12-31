# 喵星危機 MEOW MAYHEM

原創多人卡牌桌遊。抽到「危機貓」又沒有拆除卡就淘汰，最後存活的玩家獲勝。
名稱、角色與美術皆為原創；玩法為抽牌淘汰類卡牌遊戲。

## 目前狀態

- ✅ **線上多人遊玩**（每人自己的手機）：建立房間產生 6 碼房號、輸入房號＋暱稱加入、等候室、房主可選是否參賽、WebSocket 即時同步、斷線重連回座位
- ✅ 完整規則：跳過／攻擊累積／預見未來／洗混／恩惠／休想連續反制（奇偶結算）／拆除自選放回位置／兩張・三張・五張不同組合技／淘汰與勝利
- ✅ 13 種卡牌各有獨立原創插畫（`assets/`）
- ✅ 規則引擎 + 線上房間核心測試（Node），並已用腳本連正式伺服器模擬 3 位玩家打完整一局
- ✅ GitHub Pages 已上線：https://champion-william.github.io/Meow-Mayhem/
- ✅ 線上伺服器：https://meow-mayhem.champion-william.workers.dev （Cloudflare Worker + Durable Objects）

## 遊戲規則

- 牌組 56 張：危機貓 4、拆除 6、休想 5、預見未來 5、攻擊 4、跳過 4、恩惠 4、洗混 4、普通貓 5 種（奶茶貓／星塵貓／壽司貓／魔法貓／海盜貓）各 4。
- 開局每人 1 張拆除＋發 7 張＝8 張；剩餘拆除洗回牌庫（2～3 人 2 張、4 人 2 張、5 人 1 張），其餘移出；危機貓放「人數－1」張洗入牌庫。
- 回合：可出任意張牌或不出，最後抽 1 張結束。
- 跳過結束一個回合不抽牌（被攻擊時抵銷一個回合）；攻擊結束回合不抽，下一位連續兩個回合，累積傳遞（剩餘回合＋2）。
- 預見未來私看牌庫上 3 張原順序放回；洗混洗亂牌庫；恩惠指定玩家，由對方自選一張手牌交出。
- 休想任何時候取消行動卡或組合技，可連續反制，以休想張數奇偶決定是否取消；不能擋危機貓與拆除。
- 拆除解除危機貓並自選放回牌庫位置（最上面／第二張／第三張／中間／最下面／隨機）。
- 組合技（原效果不發動）：兩張同名隨機偷指定玩家一張；三張同名指定卡名＋玩家，對方有就交出；五張不同名稱從棄牌堆選一張。
- 抽到危機貓沒拆除淘汰、手牌棄掉；最後存活獲勝。

## 專案結構

```
index.html        入口
css/style.css     樣式（手機優先）
js/cards.js       卡牌定義
js/engine.js      規則引擎（純邏輯，瀏覽器與 Node 共用，線上將搬到伺服器）
js/ui.js          卡牌/Modal/Toast 呈現
js/local.js       首頁與規則/圖鑑畫面（本機模式已移除，只留線上遊玩）
js/online.js      線上多人模式（WebSocket 連 Worker）
worker/room-core.js  線上房間核心邏輯（伺服器權威，可 Node 測試）
worker/worker.js     Cloudflare Worker 入口 + Durable Object（每房一個）
worker/build.mjs     打包 Worker（cards+engine+room-core+worker）
worker/wrangler.toml Worker 設定（DO binding + SQLite migration）
assets/*.svg      13 種卡牌原創插畫 + Logo
tests/            規則測試
```

## 本地執行與測試

直接用瀏覽器開 `index.html`，或起靜態伺服器：

```bash
npx serve .
npm test                    # 規則 + 線上核心測試
npm run test:online         # 連正式伺服器模擬多位玩家打一局
```

## 部署（GitHub Pages）

Repo Settings → Pages → Build and deployment → Source 選「Deploy from a branch」，
Branch 選 `main` / `/ (root)`，儲存後網址為
`https://champion-william.github.io/Meow-Mayhem/`。

## 線上多人架構（Cloudflare Workers + Durable Objects）

伺服器：`https://meow-mayhem.champion-william.workers.dev`
（Worker 名稱 `meow-mayhem`，workers.dev 子網域 `champion-william`）

- **伺服器權威**：每個房間是一個 Durable Object，完整遊戲狀態（牌庫順序、所有手牌）
  只存在 DO storage。所有操作（出牌、休想反制、恩惠選牌、拆除放回、抽牌）
  都由伺服器載入同一套 `js/engine.js` 驗證合法性，非法操作直接拒絕；
  每個操作帶唯一 opId 防重複出牌／抽牌。
- **資訊隔離**：伺服器只送 `viewFor()` 個人檢視給每位玩家——自己的手牌＋公開狀態
  （各玩家手牌張數、棄牌堆、牌庫張數、紀錄）。別人的手牌、牌庫順序、玩家 token
  永遠不傳到前端；預見未來結果與偷到的牌只送給本人（前端放大展示）。
- **休想反制窗口**：行動宣告後開 10 秒反制窗口，可出休想或表示不出；
  全員表態或逾時後依休想張數奇偶結算；有人出休想會重置窗口，可連續反制。
  恩惠選牌／五張選牌／拆除放回逾時 60 秒由系統自動處理，避免卡局。
- **房間與重連**：建立房間產生 6 碼易讀房號；房主可選參賽或只主持；
  主持人（房主）主動離開立即解散房間並通知所有玩家；房主斷線有 30 秒重連寬限，
  逾時未重連同樣解散。其他玩家斷線以玩家 token（存 localStorage）重連回原座位，手牌保留。
  遊戲開始後加入會收到「遊戲已開始，無法加入」並回到加入畫面。
- **成本**：Cloudflare Workers 免費方案（每天 10 萬次請求、SQLite-backed
  Durable Objects 免費可用），朋友同樂遠低於額度，且不會因閒置被暫停。
- **安全**：前端不含任何金鑰；Cloudflare API Token 只用於部署、存在安全儲存，
  不進 repo、不進前端。玩家身分以伺服器核發的隨機 token 辨識。
- **重新部署 Worker**：`npm run build:worker` 產生 `worker/dist-worker.js`，
  再用 `wrangler deploy`（設定見 `worker/wrangler.toml`）或 Cloudflare API 上傳，
  需 Durable Object binding `ROOMS` → class `Room` 與 `new_sqlite_classes` migration。

© 2026 Champion All Rights Reserved.
網頁設計：Champion AI
