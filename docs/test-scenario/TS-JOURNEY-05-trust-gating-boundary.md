# TS-JOURNEY-05: 信任與預約門禁邊界（未認證 → 認證可預約 → 停權只擋新生意 → 解除停權）

| 項目 | 內容 |
|------|------|
| 狀態 | Draft |
| 對應 PRD | PRD-017（KYC 狀態機、停權 / 解除停權、通知，Approved 2026-12-07）、PRD-018（公開檔案對外呈現、公開 / 隱藏、停權時設定 403，Approved 2026-12-07）、PRD-005（§4.1 可預約判斷、送單 403，Approved 2026-11-22）——主線；PRD-006（停權時報價 403、評估頁提示）、PRD-007（停權不擋付款上傳與確認，BR-10）、PRD-008（停權不擋開始行程，BR-6）——沿途觀察。共用定義依 `docs/sa/00-DOMAIN-BASELINE.md` §2.2（只擋新生意，CQ-19）、§3.6（CQ-73 保母 KYC 通知不可關閉，2026-12-07 修訂） |
| 對應 SD | SD-ORDER（§6.3 E1、E2、E3、E5、E6、E10、E11、E14、E31；§9.1 `/booking/:sitterId` testid；§10.4 `provision-account`、`sitter-setup`、`owner-setup`、`inspect`、cleanup）；SD-FULFILL（F1、F2、F3）；SD-014 §4.1 站內通知清單（SD-NOTIFY 重建後以其契約為準）；SD-FRONTEND-SPEC §4。SD-TRUST、SD-SUPPLY **尚未撰寫**：KYC 端點沿用 TS-017 代號 `K1`–`K8`、`KT1`、`N1`、`TID-*`；公開檔案端點沿用 TS-018 代號 `EP-*`、`T-*`、`H-*` |
| 類型 | 旅程（打真後端）：同一位保母依序走過 `UNVERIFIED` → `PENDING_REVIEW` → `REJECTED` → `PENDING_REVIEW` → `VERIFIED` → `SUSPENDED` → `VERIFIED`，每一站驗證公開檔案（SD-SUPPLY）、預約頁 / 送單 / 報價（SD-ORDER）、行程（SD-FULFILL）、通知（SD-NOTIFY）的跨模組結果；細項邊界由 TS-005 / TS-017 / TS-018 承擔 |
| 自動化路徑 | `frontend/e2e/journeys/trust-gating-boundary.spec.ts`（現有 spec 依舊版 `gated` / `isOpen` 寫成，需依本 TS 全部重寫） |
| 自動化狀態 | ⬜ 未自動化 |

> TS 只依 PRD、SD、DOMAIN-BASELINE 與 Draft TS-017 / TS-018 的代號撰寫，**未參考程式碼**——照程式寫出的 TS 只會把 bug 驗證成規格。
> 取代舊版 TS-JOURNEY-05（`gated=true`、`displayName="保母休息中"`、`isOpen`、`PUT/GET /api/sitter/kyc/open`、「停權與未認證共用同一套 gating」全部作廢，PRD-017 §9.1 X-5、PRD-018 §9.1 X-5）。舊版「停權不影響在途訂單」的意圖保留，出處改為 baseline §2.2 CQ-19、PRD-017 BR-3、AC-2.4。

---

## 0. 定位、共用約定與涵蓋範圍

### 0.1 定位

本旅程只驗證「保母信任狀態變動時，各模組對外行為是否一致切換」：未認證時公開頁與預約頁都不給內容、匿名可看不需登入；核准後可預約並真的成立訂單；停權後對外呈現 `PAUSED`、新生意（送單、報價、公開檔案設定）一律 403，但已報價 / 已成立的訂單（付款確認、開始行程）照常、公開 / 隱藏設定不被改寫、保母與受影響飼主收到正確通知；解除停權後恢復 `BOOKABLE`、不通知飼主、不向保母揭露解除原因。另驗證「隱藏」與「停權」在 PRD 規定應該無法分辨的地方確實無法分辨。

### 0.2 共用約定

| 項目 | 約定 |
|------|------|
| 帳號 | 一律 `{代號}-{runId}@e2e-journey.test`，以 `POST /api/internal/test-data/provision-account` 建立後走真實登入取 token（SD-ORDER §10.4）；測試資料端點帶 `X-Internal-Secret`（值取自 CI 環境變數，不得寫入檔案、證據或 log） |
| 日期 | `D+n` = 今天 + n 天（Asia/Taipei），「今天」取 E31 回應 `serverTime` 換算，不用執行機時鐘；spec 開始時若 Asia/Taipei 在 23:50–00:10 之間則等到 00:10 後再跑（同 TS-005 §0）。ord-A 用 `D+0` 是為了停權後能當日開始行程（F3 要求今天 ≥ `serviceDate`） |
| KYC 端點 | 沿用 TS-017 §0.2：`K1` 提交、`K2` 保母查本人、`K4` ADMIN 依 `sitterId` 查、`K5` 核准、`K6` 退件、`K7` 停權（`suspendReason`）、`K8` 解除停權（`unsuspendReason`）；`KT1` 唯讀檢查（`kycStatus`、`suspendReason`、`records[]`、`audits[]`、`notifications[]`，TS-017 §0.3）；`N1` 站內通知清單（SD-014 §4.1 `GET /api/notifications?role=…`） |
| 公開檔案端點 | 沿用 TS-018 §0.1：`EP-SELF` 保母讀自己的檔案、`EP-SAVE` 整筆覆寫、`EP-AVATAR` 上傳頭像、`EP-VIS` 切換公開 / 隱藏（`PUBLIC` / `HIDDEN`）、`EP-PUBLIC` 依 `sitterId` 讀公開檔案（匿名可）。TS-017 的 `S2`（保母讀公開 / 隱藏設定）與 `EP-SELF` 是同一業務動作，本 TS 一律寫 `EP-SELF`（§5.1 Q-1） |
| 訂單端點 | SD-ORDER：E1 `POST /api/orders`、E2 `GET /api/orders/{orderId}`、E3 `GET /api/orders/owner`、E5 `GET /api/orders/{orderId}/evaluation`、E6 `POST /api/orders/{orderId}/quote`、E10 `GET /api/orders/{orderId}/payments`、E11 上傳憑證、E14 確認收款、E31 `GET /api/sitters/{sitterId}/booking-context`；`inspect` = `GET /api/internal/test-data/orders/{orderId}/inspect`。SD-FULFILL：F1 行程列表、F2 行程詳情、F3 `POST /api/orders/{orderId}/visits/{visitId}/start` |
| 「不含檔案內容」 | 同 TS-018 §0.2：`EP-PUBLIC` 回應中 `displayName`、avatar 欄、`bio`、`tags`、`serviceAreas` 皆不存在；也不含 `isOpen`、`gated`；原始 body 字串不含「保母休息中」與該保母已儲存的顯示名稱、自介文字 |
| 「完整檔案」 | `EP-PUBLIC` 的 `displayName`、avatar 欄、`bio`、`tags`（含順序）、`serviceAreas` 與保母本人 `EP-SELF` 相同；不含 `isOpen`、`gated` 鍵 |
| 「不揭露停權」 | `EP-PUBLIC` 與 E31 回應不含 `kycStatus`、`suspended`、`suspendReason` 鍵；原始 body 字串不含 `SUSPENDED`、停權原因文字；預約頁整頁文字不含「停權」、停權原因文字、「尚未完成實名認證」 |
| 「回應一致」 | 比對 body 全部鍵與值，排除 `sitterId`、`serverTime`、`traceId`、`timestamp`（TS-018 §0.2、PRD-005 EX-5） |
| E31 無方案 | `NOT_VERIFIED` / `UNAVAILABLE` 時 `plans` 欄位不存在或長度 0（SD-ORDER E31「不回方案」；null 不輸出，SD-ORDER §6.1）；`public-booking-plan-card-*` 數量 0 |
| 匿名頁面 | 「全新匿名 context」= 新開 `browser.newContext()`，不注入任何 storage；斷言整段期間 `POST /api/auth/login` 請求數 0，且頁面發出的 `EP-PUBLIC` / E31 請求不帶 `Authorization` 標頭（PRD-005 US-1、PRD-018 §3 匿名可讀；舊版驗收 C1 迴歸，§6） |
| 標準送單 `BOOK(o, s, d)` | o 以 E1、新 `Idempotency-Key` 送：`sitterId=s`、`groups=[{ planId: s 的 P1, dates: [d], dailyCount: 1, petIds: [o 的貓] }]`、`expectedAmount=500` |
| 確認鏈 | 同 TS-017 §1.2：s E6 原價報價（`expectedAmount=500`）→ o E11 上傳憑證（`disclaimerAgreed=true`、`lastFive=12345`、spec 產生的約 200 KB PNG）→ s E14 確認（`submissionId` = 該筆） |
| 通知計數 | `NCOUNT(U)` = U 以自己 token 呼叫 `N1` 的通知總數；「+n」= 步驟前後差值。通知 `mandatory` / `emailStatus` 以 `KT1.notifications` 斷言；測試帳號應寄 Email 者為 `SUPPRESSED_TEST`（SD-ORDER §10.4 值域） |
| 證據 | UI 步驟截圖；API 斷言以 `apiStep()` 留 JSON（token、`X-Internal-Secret`、`X-Goog-Signature` / `X-Goog-Credential` 遮蔽，SD-FRONTEND-SPEC §4.1） |

### 0.3 涵蓋範圍（PRD AC → 本旅程步驟）

| PRD | AC | 本旅程步驟 | 模組 TS 主要覆蓋 |
|-----|----|-----------|----------------|
| PRD-005 | AC-1.1-情境 1（匿名瀏覽可預約保母） | J5-11 | TS-005 |
| PRD-005 | AC-1.2-情境 1（`PENDING_REVIEW`）、情境 2（`UNVERIFIED`） | J5-03、J5-04、J5-05 | TS-005；TS-017 KY-16 |
| PRD-005 | AC-1.3-情境 2（隱藏，回應欄位一致） | J5-41 | TS-005；TS-018 PV-08 |
| PRD-005 | AC-1.6-情境 1（訂閱鎖定，作為停權的對照組）、情境 3（ADMIN 停權） | J5-22、J5-28、J5-E05 | TS-005 |
| PRD-006 | AC-3.6-情境 1、情境 2（停權時報價 403、評估頁提示） | J5-23 | TS-006 |
| PRD-007 | AC-2.1（鎖定 / 停權仍可確認首次付款）；BR-10 | J5-25 | TS-007 |
| PRD-008 | AC-1.7-情境 4（鎖定 / 停權仍可開始行程）；BR-6 | J5-24 | TS-008 |
| PRD-017 | AC-1.4（退件後重提，跨模組部分） | J5-06、J5-07 | TS-017 KY-08 |
| PRD-017 | AC-1.7-情境 1、2、3（保母端橫幅 / 徽章） | J5-02、J5-21、J5-31 | TS-017 KY-01、KY-33、KY-21 |
| PRD-017 | AC-2.2（核准 → `BOOKABLE`、通知） | J5-10、J5-11 | TS-017 KY-21 |
| PRD-017 | AC-2.3-情境 2（退件後仍 `NOT_VERIFIED`、飼主端不含原因） | J5-06 | TS-017 KY-24 |
| PRD-017 | AC-2.4（停權只擋新生意、通知、不改公開設定） | J5-20 ~ J5-27 | TS-017 KY-31 ~ KY-33 |
| PRD-017 | AC-2.5-情境 2（解除後隱藏仍 `UNAVAILABLE`、不揭露原因、不通知飼主）、情境 3（解除後 `BOOKABLE`） | J5-30 ~ J5-33、J5-43 | TS-017 KY-36、KY-37 |
| PRD-017 | AC-2.6-情境 3、4（不允許的停權 / 解除，不重發通知） | J5-E02、J5-E03、J5-E04 | TS-017 KY-27、KY-28、KY-34 |
| PRD-017 | AC-3.4（ADMIN 端點越權，抽樣） | J5-E01 | TS-017 KY-44 |
| PRD-017 | BR-2（狀態值 → `bookability` 對應全表） | J5-01、J5-03、J5-05、J5-06、J5-11、J5-21、J5-32 | — |
| PRD-018 | AC-1.5-情境 2（停權時編輯 403）、情境 3（`PENDING_REVIEW` 可編輯） | J5-26、J5-05、J5-42 | TS-018 PE-29、PE-30 |
| PRD-018 | AC-2.1-情境 1（`BOOKABLE` 完整檔案）、情境 2（`PAUSED` 完整檔案） | J5-11、J5-21、J5-32 | TS-018 PV-01 ~ PV-05 |
| PRD-018 | AC-2.2（`NOT_VERIFIED` 不回內容） | J5-03、J5-05 | TS-018 PV-07 |
| PRD-018 | AC-2.3-情境 1（隱藏 `UNAVAILABLE`） | J5-41 | TS-018 PV-08 |
| PRD-018 | AC-2.4（本人 `SELF`，抽樣） | J5-01 | TS-018 PV-15、PV-16 |
| PRD-018 | AC-2.6（同一檢視者公開檔案與 E31 `bookability` 相同，五值全出現） | J5-01、J5-03、J5-11、J5-21、J5-22、J5-41 | TS-018 PV-19 |
| PRD-018 | BR-11（停權 / 解除不改寫公開設定） | J5-20、J5-32、J5-40、J5-43 | TS-018 PV-03、PV-05 |

## 1. 前置資料

> 不寫死 UUID。兩個 `test()` 各自 provision、可獨立重跑。`PENDING_REVIEW` / `REJECTED` 一律走真實 `K1` / `K6` 造出（TS-017 §1 規則）；公開檔案內容與公開 / 隱藏一律走真實 `EP-SAVE` / `EP-VIS`，且必須在鎖定 / 停權**之前**完成（TS-018 §1 規則）；只有「改 KYC 為 `VERIFIED` / 等級 / 訂閱 / 方案 / 收款帳號」用 `sitter-setup`。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `sitter` | SITTER | `provision-account`（`roles=[SITTER]`、`displayName=小明`）；`sitter-setup`：`tier=PRO`、`subscriptionExpiresAt=D+30`、`payoutAccount` 四欄、`plans=[{ key: P1, 標題「到府餵食」, 單價 500, CAT, active=true }]`、`questions=[]`、`emailPreferences.ORDER_AFFAIR=開`；不送 `kycStatus`、`suspended`、`profileVisible` | `UNVERIFIED`、公開檔案 `HIDDEN`、顯示名稱未儲存（主角，T1 全程） |
| `owner-A` | OWNER | `provision-account`（`roles=[OWNER]`）；`owner-setup`：1 隻貓 `catA`、`emailPreferences.ORDER_AFFAIR=開` | ord-A 的飼主（`CONFIRMED`） |
| `owner-B` | OWNER | 同 `owner-A`（貓 `catB`） | ord-B 的飼主（`PENDING_PAYMENT`） |
| `owner-C` | OWNER | 同 `owner-A`（貓 `catC`） | ord-C 的飼主（`PENDING`） |
| `owner-X` | OWNER | 同 `owner-A`（貓 `catX`） | 與 `sitter` 無訂單；停權期間嘗試新預約、通知對照組 |
| `owner-Y` | OWNER | 同 `owner-A`（貓 `catY`） | T2 隱藏比對用 |
| `admin` | ADMIN | `provision-account`（`roles=[ADMIN]`） | — |
| `S-lock` | SITTER | `provision-account`（`displayName=鎖定保母`）；`sitter-setup`：`tier=PRO`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`、`plans=[P1 單價 500 CAT]`；本人 `EP-SAVE`（`displayName`「鎖定保母」，其餘同 TS-018 標準檔案）→ `EP-VIS PUBLIC`；之後 `sitter-setup`：`subscriptionExpiresAt=D-1` | 訂閱逾期鎖定、公開（J5-28 對照組：鎖定與停權應無法分辨） |
| `S-h0` | SITTER | `provision-account`（`displayName=隱藏保母`）；`sitter-setup`：`tier=PRO`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`、`plans=[P1]`；本人 `EP-SAVE`（`displayName`「隱藏保母」），不公開 | `VERIFIED`、`HIDDEN`（T2） |
| `S-h` | SITTER | 同 `S-h0`（`displayName`「隱藏停權保母」） | `VERIFIED`、`HIDDEN`，T2 中被停權 |

### 1.2 訂單（T1，`sitter` 核准後建立）

| 代號 | 飼主 | 建立 | 停權前狀態 |
|------|------|------|-----------|
| `ord-A` | `owner-A` | 預約頁 UI 送單（J5-12，P1、`D+0`、每日 1 次）→ 確認鏈（J5-13） | `CONFIRMED`；F1 取今日行程 `V1`（`PENDING`） |
| `ord-B` | `owner-B` | `BOOK(owner-B, sitter, D+3)` → `sitter` E6 原價報價 | `PENDING_PAYMENT`，記下 INITIAL `paymentId` = `PB` |
| `ord-C` | `owner-C` | `BOOK(owner-C, sitter, D+5)` | `PENDING` |

### 1.3 測試檔案

| 代號 | 出處 |
|------|------|
| `jpg-ok`、`png-ok`、`jpg-ok2`、`png-ok2` | TS-017 §1.4（`frontend/e2e/fixtures/kyc/`） |
| `jpg500` | TS-018 §1.2（`frontend/e2e/fixtures/public-profile/`） |
| 付款憑證 PNG | spec 執行時產生（帶正確 magic bytes），不放 repo（同 TS-JOURNEY-02 §1.2） |

清除：`POST /api/internal/cron/test-data/cleanup-e2e-journeys`（SD-ORDER §10.4：訂單全套含 payment / submission / GCS 憑證、行程、`order_logs`、通知；跨模組範圍含 SD-TRUST KYC 與 KYC 證件 GCS 物件、SD-SUPPLY 公開檔案與保母頭像、方案、帳號）。KYC 稽核列是否在清除範圍、被更換的舊頭像物件，依 TS-017 §5.1 Q-6、TS-018 §5-2(c) 待定；本旅程沒有其他新資料型態。

## 2. 測試步驟

> 步驟 ID 前綴 `J5-`：T1 未認證 J5-01–J5-07、核准與成立 J5-10–J5-14、停權 J5-20–J5-28、解除停權 J5-30–J5-33；T2 隱藏 vs 停權 J5-40–J5-43；權限例外 J5-E01–J5-E05。e2e spec 的 `step()` / `apiStep()` 標籤以同一 ID 開頭。
> spec 結構：T1（§2.1–§2.4）一個 `test()` 依序執行，§3 標了插入時機的例外列在同一 test 內執行；T2（§2.5）另一個 `test()`。
> AC 欄寫法：`PRD-NNN AC-x.y-情境 n`，括號內為對應模組 TS 步驟。

### 2.1 未認證：`NOT_VERIFIED` 不給內容、匿名可看、送單被擋（T1）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| J5-01 | PRD-018 §4.4 判斷順序、AC-2.4、AC-2.6；PRD-017 BR-2（TS-018 PV-15、PV-19） | 匿名、sitter | 不帶 token 呼叫 `EP-PUBLIC`（`sitter`）與 E31；`sitter` 以自己的 token 呼叫同兩支 | — | `KT1(sitter)` `kycStatus=UNVERIFIED`；`EP-SELF` visibility 欄 = `HIDDEN`。匿名：`EP-PUBLIC` 200、`bookability=NOT_VERIFIED`（隱藏也成立，但 `NOT_VERIFIED` 先於 `UNAVAILABLE`）、不含檔案內容；E31 200、`bookability=NOT_VERIFIED`、無方案。`sitter` 本人：兩者皆 `bookability=SELF`（`SELF` 先於 `NOT_VERIFIED`） | API JSON |
| J5-02 | PRD-018 BR-7、AC-1.7-情境 2 前半；PRD-017 BR-15、AC-1.7-情境 1（TS-018 PE-35；TS-017 KY-01） | sitter | 登入，開啟 `R-EDIT`：`T-name` 填「小明」、`T-bio` 填「小明的自介：十年貓咪照護經驗」、新增標籤「老貓照護」、新增區域（臺北市, 大安區），點 `T-save`；再點 `sitter-profile-visibility-toggle` 切公開；開保母端首頁 | 儲存成功；切公開後 `sitter-profile-hidden-hint` 消失；保母端 `sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」 | 頁面發出的 `EP-SAVE` 200、`EP-VIS PUBLIC` 200（KYC `UNVERIFIED` 不擋編輯與公開）；`EP-SELF` `displayName`=「小明」、visibility 欄 `PUBLIC`；記下 `EP-SELF` 全文為快照 PF0 | 截圖 + API JSON |
| J5-03 | PRD-005 AC-1.2-情境 2；PRD-018 AC-2.2、AC-2.6；PRD-017 BR-2 | 匿名 | 全新匿名 context 開啟 `/booking/{sitter}`；同 context 的 request 不帶 token 呼叫 `EP-PUBLIC`、E31 | `public-booking-unavailable-message`「此保母尚未完成實名認證，暫不開放預約」；`public-booking-plan-card-*` 數量 0；`H-name`、`H-avatar`、`H-bio`、`H-tags`、`H-areas` 數量 0；整頁文字不含「小明」「十年貓咪照護經驗」「保母休息中」 | 匿名頁面約定（§0.2）成立；`EP-PUBLIC` 200、`bookability=NOT_VERIFIED`、不含檔案內容；E31 200、`bookability=NOT_VERIFIED`、無方案；兩者 `bookability` 相同 | 截圖 + API JSON |
| J5-04 | PRD-005 AC-1.2-情境 2、EX-4 | owner-A | `BOOK(owner-A, sitter, D+3)` | — | 403 `SITTER_NOT_BOOKABLE`、`payload.reason=NOT_VERIFIED`；owner-A E3 `tab=EVALUATING` `totalElements=0` | API JSON |
| J5-05 | PRD-005 AC-1.2-情境 1；PRD-018 AC-1.5-情境 3、AC-2.2；PRD-017 T1（TS-018 PE-30、PV-07；TS-017 KY-16） | sitter、owner-A | `sitter` 以 `K1` 提交 `jpg-ok` + `png-ok`（新 `Idempotency-Key`）；`sitter` `EP-SAVE`（PF0 但 `bio`「審核中更新的自介」）；`owner-A` 登入後開啟 `/booking/{sitter}`；`BOOK(owner-A, sitter, D+3)` | owner-A 頁面同 J5-03（「此保母尚未完成實名認證，暫不開放預約」、無方案、無頁首五欄），整頁不含「審核中更新的自介」 | `K1` 201、`kycStatus=PENDING_REVIEW`；`EP-SAVE` 200（審核中可編輯）；owner-A 的 `EP-PUBLIC` 與 E31 皆 `bookability=NOT_VERIFIED`、`EP-PUBLIC` 不含檔案內容；E1 403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`；E3 仍 0 筆。接著執行 J5-E03 | 截圖 + API JSON |
| J5-06 | PRD-017 AC-2.3-情境 2（跨模組部分）、BR-2、BR-5；PRD-005 BR-11（TS-017 KY-24） | admin、匿名、owner-A | `admin` 以 `K4` 取 `sitter` 最新 `recordId`（R0）→ `K6`（`rejectReason`「照片模糊」）；匿名呼叫 `EP-PUBLIC`、E31；全新匿名 context 開啟 `/booking/{sitter}`；`BOOK(owner-A, sitter, D+3)` | 頁面同 J5-03；整頁不含「照片模糊」 | `K6` 200；`KT1` `kycStatus=REJECTED`；`EP-PUBLIC`、E31 皆 `bookability=NOT_VERIFIED`，兩者原始 body 字串皆不含「照片模糊」；E1 403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`、回應字串不含「照片模糊」 | 截圖 + API JSON |
| J5-07 | PRD-017 AC-1.4（跨模組部分）、T1（TS-017 KY-08） | sitter | `sitter` 以 `K1` 提交 `jpg-ok2` + `png-ok2`（新 key）；匿名 E31 | — | `K1` 201、`kycStatus=PENDING_REVIEW`、新 `recordId` = R1；`KT1` R0 `REJECTED` 且 `supersededAt` 有值、R1 `PENDING`；E31 `bookability=NOT_VERIFIED`；`EP-SELF` visibility 欄仍 `PUBLIC` | API JSON |

### 2.2 核准 → `BOOKABLE` → 飼主預約到成立（T1 接續）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| J5-10 | PRD-017 AC-2.2（跨模組部分）、BR-16、BR-19；PRD-017 AC-1.7-情境 3（TS-017 KY-21） | admin、sitter | 記 `NCOUNT(sitter)`；`admin` 開 `TID-10`（`sitter` 詳情），點 `TID-12` 核准；`sitter` 開 KYC 頁（`TID-1`）並讀 `N1` | 詳情 `TID-11` 核准前「審核中」、核准後「已認證」；`sitter` KYC 頁 `sitter-kyc-status-badge`「已認證」、`sitter-kyc-banner` 數量 0 | 頁面發出的 `K5` 恰 1 次、200；`KT1`：`kycStatus=VERIFIED`、R1 `APPROVED`、`audits` +1（核准、`PENDING_REVIEW` → `VERIFIED`、`operator=admin`）；`N1(sitter)` +1，標題含「實名認證已通過」；`KT1.notifications` 該則 `recipientRole=SITTER`、`mandatory=true`、`emailStatus=SUPPRESSED_TEST` | 截圖 + API JSON |
| J5-11 | PRD-005 AC-1.1-情境 1；PRD-018 AC-2.1-情境 1、AC-2.6、BR-18；PRD-017 AC-2.2（`BOOKABLE`）（TS-018 PV-01、PV-02） | 匿名 | 全新匿名 context 開啟 `/booking/{sitter}`；同 context 呼叫 `EP-PUBLIC`、E31 | `H-name`「小明」、`H-bio`「審核中更新的自介」、`H-tags`「老貓照護」、`H-areas`（臺北市, 大安區）；出現 `public-booking-plan-card-{P1}`；`public-booking-unavailable-message` 數量 0；`public-booking-login-hint` 可見；整頁不含「保母休息中」 | 匿名頁面約定成立；`EP-PUBLIC` 200、`bookability=BOOKABLE`、完整檔案（與當下 `EP-SELF` 相同）、無 `isOpen` / `gated` 鍵；E31 200、`bookability=BOOKABLE`、`plans` 長度 1（`planId=P1`、`unitPrice=500`） | 截圖 + API JSON |
| J5-12 | PRD-005 AC-3.1（主線送單，細項見 TS-JOURNEY-02 J2-04） | owner-A | owner-A 登入後開啟 `/booking/{sitter}`：新增群組，選方案 P1、日期 `D+0`、每日 1 次，毛孩維持預設；點 `public-booking-btn-submit` | `public-booking-group-0-pet-checkbox-{catA}` 已勾選；`public-booking-estimate-amount`「$ 500」；`public-booking-urgent-hint` 可見（首日 < 送單時間 + 2h）；送出後導向 `/owner/orders/{ord-A}` | 頁面發出的 E1 恰 1 次、帶 `Idempotency-Key`，201：`status=PENDING`、`baseAmount=500`；E3 `tab=EVALUATING` `totalElements=1` | 截圖 + API JSON |
| J5-13 | PRD-006 AC-2.1；PRD-007 AC-2.1（前置鏈，細項見 TS-JOURNEY-02） | sitter、owner-A | 對 ord-A 走確認鏈；F1 取行程 | `owner-A` 開 `/owner/orders/{ord-A}`：`order-status-badge` 為 `CONFIRMED` 對應文字（SD-FRONTEND-SPEC §6.4） | E6 200 `status=PENDING_PAYMENT`；E11 201；E14 200；E2 `status=CONFIRMED`；F1 恰 1 筆 V1：`serviceDate=D+0`、`status=PENDING` | 截圖 + API JSON |
| J5-14 | 前置（§1.2） | owner-B、owner-C、sitter | 建 ord-B、ord-C；記下快照：`NCOUNT` of `sitter`、`owner-A`、`owner-B`、`owner-C`、`owner-X`；`EP-SELF(sitter)` 全文為 PF1 | — | ord-B E2 `status=PENDING_PAYMENT`、E10 INITIAL `UNPAID`（= `PB`）；ord-C E2 `status=PENDING` | API JSON |

### 2.3 停權：只擋新生意（T1 接續）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| J5-20 | PRD-017 AC-2.4（停權本身）、T4、BR-4、BR-16；PRD-018 BR-11（TS-017 KY-31） | admin | 先執行 J5-E01；`admin` 開 `TID-14`（`sitter` 保母認證狀態頁），停權原因輸入「多次違規」，點停權 | 畫面顯示「已停權」 | 頁面發出的 `K7` 恰 1 次、200；`KT1`：`kycStatus=SUSPENDED`、`suspendReason="多次違規"`、R1 仍 `APPROVED`；`audits` +1（停權、`VERIFIED` → `SUSPENDED`、`reason="多次違規"`、`operator=admin`）；`EP-SELF(sitter)` 與 PF1 完全相同（visibility 欄仍 `PUBLIC`，停權不改寫公開設定） | 截圖 + API JSON |
| J5-21 | PRD-017 AC-2.4（通知）、AC-1.7-情境 2、BR-14、BR-19、CQ-18（TS-017 KY-33） | sitter、owner-A、owner-B、owner-C、owner-X | 緊接 J5-20、在任何其他寫入之前：`sitter` 開 KYC 頁並讀 `N1`；四位飼主各讀 `N1`；接著執行 J5-E02 | `sitter` KYC 頁：`sitter-kyc-banner`「帳號已暫停接受新預約：多次違規」、`sitter-kyc-status-badge`「已停權」 | `N1(sitter)` +1，內文含「多次違規」；`KT1` 該則 `mandatory=true`、`emailStatus=SUPPRESSED_TEST`。`owner-A`（`CONFIRMED`）、`owner-B`（`PENDING_PAYMENT`）、`owner-C`（`PENDING`）各 +1 且恰 1 則，內文 =「保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」，不含「多次違規」；`KT1` 這 3 則 `recipientRole=OWNER`、`mandatory=false`；`owner-X` +0 | 截圖 + API JSON |
| J5-22 | PRD-005 AC-1.6-情境 3、BR-10、BR-23、EX-6；PRD-018 AC-2.1-情境 2、AC-2.6；PRD-017 AC-2.4（`PAUSED`、送單 403）（TS-018 PV-04） | 匿名、owner-X | 全新匿名 context 開啟 `/booking/{sitter}`，同 context 呼叫 `EP-PUBLIC`、E31；`owner-X` 登入開啟 `/booking/{sitter}`、以 token 呼叫 `EP-PUBLIC`、E31；`BOOK(owner-X, sitter, D+3)` | 兩個頁面相同：`H-name`「小明」等頁首五欄完整顯示；`public-booking-plan-card-{P1}` 可見；`public-booking-btn-submit` disabled；`public-booking-unavailable-message`「保母目前暫停接受新預約」；不顯示「尚未完成實名認證」；「不揭露停權」（§0.2）成立 | 匿名頁面約定成立；匿名與 owner-X 的 `EP-PUBLIC` 皆 200、`bookability=PAUSED`、完整檔案；E31 皆 `bookability=PAUSED`、`plans` 含 P1；同一檢視者 `EP-PUBLIC` 與 E31 `bookability` 相同；「不揭露停權」成立。E1 403 `SUBSCRIPTION_LOCKED`（不是 `SITTER_NOT_BOOKABLE`），記下回應為 ERR-SUS；owner-X E3 `totalElements=0` | 截圖 + API JSON |
| J5-23 | PRD-006 AC-3.6-情境 1、情境 2、BR-14；PRD-017 AC-2.4（`PENDING` 報價 403） | sitter | `sitter` 對 ord-C 以 E6 原價報價（`expectedAmount=500`）；開 `/sitter/orders/{ord-C}` | `sitter-order-eval-precheck-banner`「您的訂閱已到期或遭停權，暫時無法接新訂單」 | E6 403 `SUBSCRIPTION_LOCKED`；E2 ord-C `status=PENDING`；E10 ord-C 為空陣列；`inspect(ord-C).orderLogs` 無 `ORDER_QUOTED`；E5 200（讀取不擋）、`precheck.subscriptionLocked=true` | 截圖 + API JSON |
| J5-24 | PRD-008 AC-1.7-情境 4、BR-6；PRD-017 AC-2.4（行程照常）、BR-3（TS-017 KY-32） | sitter | `sitter` 以 F3 開始 ord-A 的 V1（新 `Idempotency-Key`） | — | F3 200；F2 V1 `status=IN_PROGRESS`；E2 ord-A `status=IN_PROGRESS`（O9）；`inspect(ord-A).orderLogs` 新增 `ORDER_STARTED`（PRD-008 AC-1.7），無任何 `SUBSCRIPTION_LOCKED` 相關錯誤 | API JSON |
| J5-25 | PRD-007 AC-2.1、BR-10；PRD-017 CQ-18（已報價訂單照常） | owner-B、sitter | `owner-B` 以 E11 對 `PB` 上傳憑證（`lastFive=54321`）；`sitter` 以 E14 確認 | — | E11 201、`paymentStatus=SUBMITTED`；E14 200、`paymentStatus=VERIFIED`；E2 ord-B `status=CONFIRMED`；`inspect(ord-B).orderLogs` 新增 `PAYMENT_PROOF_SUBMITTED`、`PAYMENT_VERIFIED` 各 1 筆 | API JSON |
| J5-26 | PRD-018 AC-1.5-情境 2、BR-7、EX-8；PRD-017 BR-3（TS-018 PE-29） | sitter | `sitter` 開 `R-EDIT`，`T-name` 改「停權改名」點 `T-save`；以 API 依序 `EP-AVATAR`（`jpg500`）、`EP-VIS HIDDEN`、`EP-SELF` | `T-page-error`「帳號目前無法變更公開檔案」；重新整理後 `T-name` 仍「小明」 | 頁面發出的 `EP-SAVE` 403 `SUBSCRIPTION_LOCKED`；`EP-AVATAR`、`EP-VIS` 皆 403 `SUBSCRIPTION_LOCKED`；`EP-SELF` 200 且與 PF1 完全相同（visibility 欄 `PUBLIC`、avatar 欄不存在） | 截圖 + API JSON |
| J5-27 | PRD-005 BR-10「不影響既有訂單」；PRD-017 AC-2.4 | owner-A、owner-C | `owner-A` 開 `/owner/orders/{ord-A}`；`owner-C` 開 `/owner/orders/{ord-C}` | ord-A 頁面不含「停權」「多次違規」；ord-C 頁面不含「停權」「多次違規」 | E2 ord-A（owner token）`status=IN_PROGRESS`、回應不含 `kycStatus`、`suspended`；E2 ord-C `status=PENDING` | 截圖 + API JSON |
| J5-28 | PRD-005 AC-1.6-情境 1、BR-23；SD-ORDER E31（`PAUSED` 不揭露原因）；PRD-018 AC-2.1 | 匿名、owner-X | 匿名呼叫 `EP-PUBLIC`（`S-lock`）、E31（`S-lock`）；全新匿名 context 開啟 `/booking/{S-lock}`；`BOOK(owner-X, S-lock, D+3)` | 頁面 `public-booking-unavailable-message` 文字與 J5-22 完全相同；`public-booking-btn-submit` disabled、方案卡可見 | `EP-PUBLIC`、E31 皆 `bookability=PAUSED`；`S-lock` 的 `EP-PUBLIC` 鍵集合與 J5-22 匿名 `EP-PUBLIC` 的鍵集合相同（值因保母不同而異）；E1 403 `SUBSCRIPTION_LOCKED`，與 ERR-SUS 回應一致（§0.2，`code`、`message`、`payload` 全同）——訂閱鎖定與停權對外無法分辨 | 截圖 + API JSON |

### 2.4 解除停權：恢復新生意、不揭露原因、不通知飼主（T1 接續）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| J5-30 | PRD-017 AC-2.5（解除本身）、T5、BR-6、BR-16（TS-017 KY-36） | admin | 記 `NCOUNT` of `sitter`、`owner-A`、`owner-B`、`owner-C`；`admin` 於 `TID-14` 解除原因輸入「申訴成立」，點解除；接著執行 J5-E04 | 畫面顯示「已認證」 | 頁面發出的 `K8` 恰 1 次、200；`KT1`：`kycStatus=VERIFIED`、R1 仍 `APPROVED`、`audits` +1（解除停權、`SUSPENDED` → `VERIFIED`、`reason="申訴成立"`） | 截圖 + API JSON |
| J5-31 | PRD-017 AC-2.5-情境 2（不揭露原因、不通知飼主）、AC-1.7-情境 3、BR-6、BR-19 | sitter、owner-A、owner-B、owner-C | `sitter` 開 KYC 頁、以 `K2` 查本人、讀 `N1`；三位飼主讀 `N1` | `sitter` KYC 頁 `sitter-kyc-status-badge`「已認證」、`sitter-kyc-banner` 數量 0、整頁不含「申訴成立」 | `K2` 原始 body 字串不含「申訴成立」；`N1(sitter)` +1，內文含「已恢復接受新預約」、不含「申訴成立」；`KT1` 該則 `mandatory=true`、`emailStatus=SUPPRESSED_TEST`；`owner-A`、`owner-B`、`owner-C` 皆 +0；`KT1.notifications` 在 `K8` 之後建立的列中無 `recipientRole=OWNER` | 截圖 + API JSON |
| J5-32 | PRD-017 AC-2.5-情境 3、BR-4；PRD-018 AC-2.1-情境 1、BR-11 | 匿名、sitter | `sitter` `EP-SELF`；全新匿名 context 開啟 `/booking/{sitter}`，同 context 呼叫 `EP-PUBLIC`、E31 | 頁首五欄完整、`public-booking-plan-card-{P1}` 可見、`public-booking-unavailable-message` 數量 0 | `EP-SELF` 與 PF1 完全相同（visibility 欄 `PUBLIC`，解除不改寫）；`EP-PUBLIC`、E31 皆 `bookability=BOOKABLE` | 截圖 + API JSON |
| J5-33 | PRD-017 BR-3（新生意恢復）；PRD-006 AC-2.1；PRD-018 AC-1.5（解除後可編輯） | sitter、owner-X | `sitter` 對 ord-C 以 E6 原價報價；`BOOK(owner-X, sitter, D+3)`；`sitter` `EP-SAVE`（PF1 但 `bio`「解除後更新」） | — | E6 200、`status=PENDING_PAYMENT`；E1 201、`status=PENDING`；`EP-SAVE` 200、`EP-SELF` `bio`=「解除後更新」 | API JSON |

### 2.5 隱藏 vs 停權：`UNAVAILABLE` 無法分辨（T2）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| J5-40 | PRD-017 T4、BR-4；PRD-018 BR-11 | admin | `admin` 以 `K7` 停權 `S-h`（`suspendReason`「測試停權」）；`S-h` 呼叫 `EP-SELF` | — | `K7` 200；`KT1(S-h)` `kycStatus=SUSPENDED`；`EP-SELF(S-h)` visibility 欄 `HIDDEN`（未被改寫） | API JSON |
| J5-41 | PRD-005 AC-1.3-情境 2、§4.1 判斷順序（`UNAVAILABLE` 先於 `PAUSED`）、EX-5；PRD-018 AC-2.3-情境 1、BR-10、BR-19、AC-2.6（TS-018 PV-08） | 匿名、owner-Y | 匿名呼叫 `EP-PUBLIC`、E31 各對 `S-h0`、`S-h`；`owner-Y` 以 token 同樣呼叫；`BOOK(owner-Y, S-h0, D+3)`、`BOOK(owner-Y, S-h, D+3)`；全新匿名 context 分別開啟 `/booking/{S-h0}`、`/booking/{S-h}` | 兩頁 `public-booking-unavailable-message` 皆「保母目前不開放預約」；方案卡數量 0；頁首五欄數量 0；整頁不含「隱藏保母」「隱藏停權保母」「暫停接受新預約」 | 四次 `EP-PUBLIC` 皆 200、`bookability=UNAVAILABLE`、不含檔案內容；同一檢視者對 `S-h0` 與 `S-h` 的 `EP-PUBLIC` 回應一致、E31 回應一致（停權 + 隱藏不顯示 `PAUSED`，與單純隱藏無法分辨）；兩次 E1 皆 403 `SITTER_NOT_BOOKABLE`、`reason=UNAVAILABLE`，兩回應一致 | 截圖 + API JSON |
| J5-42 | PRD-018 AC-1.5-情境 2、V2、BR-7 | S-h | `S-h` 送 `EP-VIS PUBLIC` | — | 403 `SUBSCRIPTION_LOCKED`；`EP-SELF(S-h)` visibility 欄仍 `HIDDEN` | API JSON |
| J5-43 | PRD-017 AC-2.5-情境 2（隱藏仍 `UNAVAILABLE`）、BR-4 | admin、S-h、匿名 | `admin` 以 `K8` 解除 `S-h`（`unsuspendReason`「測試解除」）；匿名 E31；`S-h` 送 `EP-VIS PUBLIC`；匿名 E31 | — | `K8` 200；`EP-SELF(S-h)` visibility 欄仍 `HIDDEN`；第一次 E31 `bookability=UNAVAILABLE`；`EP-VIS` 200；第二次 E31 `bookability=BOOKABLE` | API JSON |

## 3. 權限與例外

> 越權一律用另一個真實帳號打 API；每列註明執行時機。完整矩陣在 TS-017 §3、TS-018 §3，本旅程只驗主線交接點上「錯的人、錯的狀態」被擋且不產生副作用（特別是飼主通知不重發）。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| J5-E01 | PRD-017 AC-3.4、EX-2（TS-017 KY-44） | J5-20 之前（`sitter` 為 `VERIFIED`）：`owner-A` 呼叫 `K7`（`sitter`，原因「x」）；`sitter` 以自己的 token 呼叫 `K7`、`K8`（對自己） | 皆 403 `ROLE_MISMATCH`；`KT1(sitter)` `kycStatus=VERIFIED`、`audits` 數不變；四位飼主 `NCOUNT` 不變 |
| J5-E02 | PRD-017 AC-2.6-情境 3、BR-23、EX-20（TS-017 KY-34） | J5-21 之後（`SUSPENDED`）：`admin` 再送 `K7`（「再停一次」） | 409 `KYC_STATE_CONFLICT`、`payload.currentStatus=SUSPENDED`；`KT1` `suspendReason` 仍「多次違規」、停權稽核仍 1 筆；`owner-A`、`owner-B`、`owner-C` `NCOUNT` 與 J5-21 後相同（不重發飼主通知） |
| J5-E03 | PRD-017 AC-2.6-情境 3、§5 不允許表（TS-017 KY-27） | J5-05 之後（`PENDING_REVIEW`）：`admin` 送 `K7`（「測試」） | 409 `KYC_STATE_CONFLICT`、`currentStatus=PENDING_REVIEW`；`KT1` 狀態與 `audits` 不變；E31 仍 `NOT_VERIFIED` |
| J5-E04 | PRD-017 AC-2.6-情境 4（TS-017 KY-28） | J5-30 之後（`VERIFIED`）：`admin` 再送 `K8`（「再解一次」） | 409 `KYC_STATE_CONFLICT`、`currentStatus=VERIFIED`；解除稽核仍 1 筆；`sitter` 與三位飼主 `NCOUNT` 不變 |
| J5-E05 | PRD-005 EX-6、AC-1.6-情境 3；SD-ORDER §9.1（送出錯誤對應 PRD-005 §7 文案） | J5-14 之後、J5-20 之前：`owner-X` 登入開啟 `/booking/{sitter}`（`BOOKABLE`），新增群組選 P1、`D+3`，**不送出**；J5-22 之後（停權已生效、J5-21 通知計數已完成）在同一頁點 `public-booking-btn-submit` | 頁面發出的 E1 403 `SUBSCRIPTION_LOCKED`；頁面顯示「保母目前暫停接受新預約」；owner-X E3 `totalElements=0`。畫面停留在預約頁、已選內容保留（SD-ORDER §9.1 未明定保留，見 §5.1 Q-6） |

## 4. 不在 E2E 覆蓋的項目

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| PRD-017 AC-2.4「`COMPLETED` 訂單的飼主不通知」、BR-19「同一飼主多張未結束訂單只發一則」 | 需結案鏈與同飼主多張 `PENDING`，屬 KYC 模組細項 | TS-017 KY-33（O2 `COMPLETED`、O4 兩張 `PENDING`） |
| PRD-017 AC-2.7（兩位 ADMIN 併發停權 / 解除） | 旅程不做併發 | TS-017 KY-38、KY-39；SD-TRUST 後端整合測試 |
| PRD-017 EX-19（停權時通知飼主 enqueue 失敗整筆回滾） | 正式站無法注入 | TS-017 §4；SD-TRUST 後端整合測試 |
| 真實 Email 內容（保母停權含原因、解除不含原因；飼主停權通知） | Resend 測試模式只能寄給專案擁有者信箱；測試帳號為 `SUPPRESSED_TEST` 不呼叫 Resend | 手動驗證（同 TS-017 §4）：以專案擁有者信箱建立一個非 `@e2e-journey.test` 的保母與飼主走一次停權 / 解除，人工核對 3 封信 |
| PRD-005 AC-1.3-情境 1、AC-1.5（全域黑名單、全域白名單造成的 `UNAVAILABLE`） | 本旅程只比對「隱藏」與「隱藏 + 停權」；門禁成因屬 SD-IDENTITY / SUPPLY 細項 | TS-018 PV-09 ~ PV-14；TS-005 |
| PRD-005 AC-1.7（月額度已滿也是 `PAUSED`） | 需造出本月 3 張 `CONFIRMED`；與停權共用 `PAUSED` 的不揭露性由 J5-28 以訂閱鎖定代表 | TS-005 |
| PRD-005 AC-1.6-情境 1、2 的時間邊界（到期日隔天 00:00） | 正式站時鐘不可注入 | TS-005；`BookingIntegrationTest` |
| PRD-018 AC-2.5（已註銷保母 404）、AC-2.7（自介收合） | 非信任狀態邊界 | TS-018 PV-17、PM-08 |
| 排程時間推移（停權期間 `PENDING` 訂單評估逾期、`PENDING_PAYMENT` 付款逾期） | 不屬本旅程主題；逾期排程不看停權 | TS-027、TS-007 |

## 5. 已知限制 / 待補

1. **SD-TRUST、SD-SUPPLY 尚未撰寫**：`K1`–`K8`、`KT1`、`TID-1`、`TID-10`–`TID-14`（TS-017 §5.1）與 `EP-*`、`R-EDIT`、`T-*`、`H-*`（TS-018 §0.3、§5）路徑與 testid 定案後由 e2e-author 依兩份 TS 的對照表替換，不改步驟語意。
2. **現有 spec 需整支重寫**：`frontend/e2e/journeys/trust-gating-boundary.spec.ts` 依舊版 `gated` / `isOpen` / `PUT /api/sitter/kyc/open` / 舊 `bootstrapParties` + `bootstrapOrder` 撰寫，與本 TS 的步驟、前置、斷言全部不同；e2e-author 重寫時 `step()` 標籤改為 `J5-` 前綴。
3. **時間敏感**：ord-A 用 `D+0`，F3 要求今天 ≥ `serviceDate` 且未逾 `VISIT_ZOMBIE_AT`；T1 若跨過 Asia/Taipei 午夜，J5-24 仍成立（`D+0` 已過去但行程未逾殭屍點），但 J5-12 的試算日期須以送單當下 `serverTime` 計算。
4. **通知 `emailStatus`**：KYC 通知沒有 `relatedOrderId`，`KT1.notifications` 如何關聯與何時由 `PENDING` 變為 `SUPPRESSED_TEST` 同 TS-017 §5.1 Q-1；若需先觸發 Email 派送排程，派送端點需支援以收件者或保母為範圍（§5.1 Q-4）。
5. **刪除舊版的「正式站不存在 mock 訂閱端點」檢查**（舊步驟 1.5，驗收 A7）：該檢查與 PRD-005 / 017 / 018 無關，本 TS 不保留（§5.1 Q-5）。

### 5.1 待釐清事項

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | TS-017 的 `S2`（保母讀自己的公開 / 隱藏設定）與 TS-018 的 `EP-SELF` 是同一業務動作，兩個代號 | 統一為 `EP-SELF`（SD-SUPPLY 擁有該 API）；TS-017 下次修訂時改用 `EP-SELF` |
| Q-2 | PRD-017 BR-19 飼主通知「保母 {顯示名稱}」取帳號顯示名稱還是公開檔案顯示名稱（PRD-018）？兩者可不同，且隱藏保母可能沒有公開顯示名稱 | 取公開檔案顯示名稱，未設定時退回帳號顯示名稱；本旅程兩者皆設「小明」以避開歧義，SD-TRUST / SD-NOTIFY 定案後若不同需補一列斷言；**已決（使用者 2026-12-07 採建議值）**|
| Q-3 | 舊版使用的公開頁路由 `/sitter/{sitterId}/profile` 是否保留？PRD-018 BR-9 規定公開檔案頁即預約頁頁首，但 SD-ORDER §9.1 仍提到「保母公開檔案頁『立即預約』」 | 只保留 `/booking/{sitterId}`；舊路由由 SD-SUPPLY 決定轉址到 `/booking/{sitterId}` 或移除。若保留為獨立頁，本旅程 J5-03、J5-11、J5-22 需在該頁加做同一組斷言；**已決（使用者 2026-12-07 採建議值）**|
| Q-4 | 保母 KYC 通知（無訂單）的 Email 派送如何在 E2E 觸發，才能穩定斷言 `emailStatus=SUPPRESSED_TEST` | Email 派送排程（C11）增加 `?recipientUserId=` 只處理該測試帳號；未提供前，J5-10 / J5-21 / J5-31 的 `emailStatus` 斷言改為「∈ {`PENDING`, `SUPPRESSED_TEST`}，且不是 `SKIPPED_PREFERENCE`」 |
| Q-5 | 舊步驟 1.5「正式站 `POST /api/sitter/gatekeeper/subscription/mock` 404」要移到哪裡 | 移到 TS-012（訂閱）或安全迴歸 spec；本旅程不保留 |
| Q-6 | 預約頁載入後保母才被停權，送出收到 403 `SUBSCRIPTION_LOCKED` 時，已選內容是否保留、是否自動重抓 E31 把頁面切成 `PAUSED` 呈現 | 保留已選內容、顯示「保母目前暫停接受新預約」並重抓 E31（送出鈕轉 disabled）；SD-ORDER §9.1 補一句後 J5-E05 加斷言；**已決（使用者 2026-12-07 採建議值）**|
| Q-7 | `S-lock`、`S-h0`、`S-h` 以 `sitter-setup kycStatus=VERIFIED` 建立，沒有 KYC 紀錄；`K7` / `K8` 對無紀錄的 `VERIFIED` 保母是否成立 | 成立（PRD-017 T4 / T5 只看保母認證狀態；TS-017 `S-cu` 同樣作法）；SD-TRUST 若要求必有紀錄，改為 `SUBMIT` + `APPROVE` 造出；**已決（使用者 2026-12-07 採建議值）**|
| Q-8 | E31 在 `NOT_VERIFIED` / `UNAVAILABLE` 時 `plans` 是不輸出還是 `[]` | 依 SD-ORDER §6.1 null 不輸出、空陣列輸出 `[]`；本 TS 兩者皆接受（§0.2），SD-ORDER 定案後收斂 |

## 6. 本測試發現並修復的真實 bug

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|
| 重建前（舊版測試 1 步驟 2，驗收 C1） | J5-03、J5-11、J5-22（匿名頁面約定） | 匿名開啟保母公開頁時，前端在背景以 `sitter@test.com` 自動登入，公開頁 API 帶 `Authorization`；修正後匿名頁面 0 次登入請求 | 見 git 歷史 |

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-07 | 依新範本全文重寫：同一位保母走 `UNVERIFIED` → `PENDING_REVIEW` → `REJECTED` → `PENDING_REVIEW` → `VERIFIED` → `SUSPENDED` → `VERIFIED`，逐站驗證公開檔案 / E31 `bookability`、送單、報價、付款確認、開始行程、公開檔案設定、通知；新增 T2「隱藏 + 停權」與單純隱藏的 `UNAVAILABLE` 一致性、J5-28 停權與訂閱鎖定的 `PAUSED` 一致性；端點與 testid 沿用 TS-017（`K*`、`KT1`、`N1`、`TID-*`）與 TS-018（`EP-*`、`T-*`、`H-*`）代號。刪除舊版 `gated`、`displayName="保母休息中"`、`isOpen`、`PUT/GET /api/sitter/kyc/open`、「停權與未認證共用 gating」、mock 訂閱端點檢查；「停權不影響在途訂單」改依 baseline CQ-19 / PRD-017 AC-2.4 擴充為付款確認與開始行程兩條。狀態 Draft | PRD-017、PRD-018 核准（使用者 2026-12-07）；PRD-017 §9.1 X-5、PRD-018 §9.1 X-5 |
| 2026-12-06 | 舊版：測試 2 步驟 4 改指 SD-FULFILL F3；前置改以 `PUT /api/sitter/kyc/open` 開啟接單 | 舊版同步（已作廢） |
