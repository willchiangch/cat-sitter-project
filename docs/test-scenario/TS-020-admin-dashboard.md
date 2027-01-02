# TS-020: ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 對應 PRD | PRD-020（Approved 2026-12-28；依本 TS Q-2 / Q-3 / Q-9 回寫 AC-1.3、AC-2.1、AC-2.2、AC-3.1、AC-3.2 後重新核准；2026-12-27 新增 AC-3.6、BR-19、§4.6 第 3 點後再核准；2026-12-28 新增 AC-3.7、擴充 BR-19、CQ-19 ~ CQ-21 後再核准）；PRD-007 AC-1.2（Approved 2026-12-29，退款帳號提示依角色與狀態；本 TS 驗真實後端的 `MODIFICATION_REFUND` `VOID` / `VERIFIED` / `UNPAID` 與 `ADMIN_ADJUSTMENT`，PRD-007 §9.1 TS-020 列）；PRD-007 BR-2 / AC-1.1 / AC-2.7（2027-01-01 再核准，收款帳號快照當事人限 `UNPAID` / `SUBMITTED`、ADMIN 不論狀態；本 TS 驗調解作廢 `SUBMITTED` 補款的真實路徑，PRD-007 §9.1 TS-020 列）；PRD-009 BR-27 / AC-1.8（2027-01-01 再核准，服務期間取有效行程首末、無有效行程退回原預約日期；PRD-009 §9.1 TS-020 列）；前置資料與沿途斷言另用到 PRD-007（O16 後端規則、C4 待辦）、PRD-009（O11 / O13、`COMPLETED` 畫面）、PRD-016 / PRD-023（變更、補款、退款）、PRD-024（O14、`DISPUTED` 凍結）、PRD-008（行程開始）、PRD-014（通知偏好、不可關閉類別）、PRD-000 主流程 G（ADMIN 帳號） |
| 對應 SD | SD-ORDER（Approved 2026-12-26；§9.3 / §9.4 / M38 補登 testid 後重新核准）：§1.10 AC 對應、§3.5 `admin_tasks` 與唯讀範圍、§4.5 E29 時序、§6.3 E2 / E10 / E12 / E13 / E16 / E24 / E26 / E27 / E28 / E29、§7.1 `order_logs` payload、§7.2 通知、§9.1 路由與 testid、§9.2 確認框與調解結果區塊、§9.3 補定 testid（含 2026-12-26 依本 TS Q-4 ~ Q-7 補登者）、§9.4 ADMIN 錯誤文案與顯示位置、§10.3 後端測試類別、§10.4 test-data、§12 CQ-53 / CQ-54、§8.4.2 M35–M38；2026-12-27 M39（再核准）：§3.3「`endedReason` 推導」、§6.3 E17 / E18 / E19 / E21 / E23 / E27 `modifications[]`、§9.1 變更歷史列與協商頁、§9.2「調解結束的變更」、§9.3 `modification-history-status-{id}` / `modification-history-mediated-note-{id}` / `modification-detail-status` / `modification-detail-mediated-note`、§11.4 / §12 CQ-58；2026-12-29 M40（再核准）：§6.3 E10（退款帳號提示由前端衍生）/ E19（`agreed_*` 調解不改）、§9.1 飼主訂單詳情（`COMPLETED` 不渲染付款區塊）/ 協商頁（只列該變更 payment、`modification-detail-diff` 加註）/ ADMIN 訂單頁（`viewerRole=ADMIN`、服務期間）、§9.2「協商頁差額加註」「退款帳號提示」（含真值表與 E2E 斷言前提）、§9.3 `payment-refund-account-hint`、§12 CQ-59；2027-01-01 M41（核准）：§6.3 E2 / E27「服務期間口徑」、E10 快照可見規則與斷言方式（回應不含 `accountSnapshot` 欄位）、§9.1 / §9.3 `owner-order-detail-service-period`、`sitter-order-detail-service-period`、`admin-order-service-period`；SD-FULFILL F1、F3、FT1、FT2；SD-NOTIFY NT1、C11；SD-FRONTEND-SPEC §2.13（ADMIN 預設頁、`/admin/sitters` 過渡轉址）、§4、§4.1、§6.4（`StatusChip` `data-status` / `data-tone` / `dataAttrs`、變更狀態衍生顯示）、§6.4.1（含差額文案與「（未執行）」）、§6.4.2（服務期間） |
| 類型 | 旅程（打真後端）：§2.1–§2.6、§3（狀態轉移、權限、冪等、跨角色、通知）；模組（mock 後端，`assertNoUnmockedApi`）：§2.7（固定時間顯示、空狀態、無法在正式站造出的錯誤回應與舊資料） |
| 自動化路徑 | `frontend/e2e/journeys/admin-dashboard.spec.ts`（§2.1–§2.6、§3，新建）；`frontend/e2e/admin-dashboard-ui.spec.ts`（§2.7，mock，新建） |
| 自動化狀態 | ✅ 全部已自動化並驗收（107 / 107 步；M41 6 步 2027-01-02 /e2e-cycle ci：deploy run 53138413566（main 8137bfb）513 passed / 0 failed / 0 flaky / 1 skipped（fixme，與 M41 無關）；e2e-acceptance ACCEPT，6 / 6 PASS）。2027-01-01 依 PRD-007 BR-2、PRD-009 BR-27、SD-ORDER M41 回寫的 AR-23、AR-24、AR-25 修改與 AR-31、AR-32、AR-33 新增：2027-01-01 /e2e-write 已寫（6 / 6 步對應）：AR-23 改用 `admin-order-service-period`、付款區加 I 快照四欄與 R / ADJ 快照 0、API 加 E27 / E10 快照欄位；AR-24、AR-25 各新增第 2 張截圖步驟（補款區塊 `payment-block-{S}` 快照為 0、頁面 E10 S 不含 `accountSnapshot`），E19 加 `payment.paymentId` = S；AR-31 接「§2.5 O17 調解取消」test 的 AR-20 之後、AR-08 之前（飼主 / 保母各 1 張截圖 + API JSON）；AR-32 接 AR-08 之後（頁首服務期間、付款區各 1 張截圖 + API JSON）；AR-33 接「§2.6 補款爭議調解與通知」test 的 AR-25 之後（截圖 + API JSON）。6 步依賴 SD-ORDER M41 前後端，須於 M41 部署後由 /e2e-cycle 驗收。以下為回寫前紀錄：✅ 全部已自動化並驗收（104 / 104 步）。2026-12-29 回寫的 AR-15、AR-17、AR-18 修改與 AR-22 ~ AR-30、AU-12 新增：2027-01-01 /e2e-cycle：deploy run 52561173640（main 7c96b49）489 passed / 2 failed（ENAMETOOLONG，TEST_BUG，PR #66 修 evidence.ts）/ 1 skipped；第 2 輪 local（main 33188b5）2 / 2 passed；e2e-acceptance ACCEPT_WITH_GAPS，13 / 13 PASS（AR-24 ~ AR-30 以第 2 輪證據）。既有 81 步 ✅ 已自動化並驗收（2026-12-26 /e2e-write：journey 11 個 test 涵蓋 §2.1–§2.6、§3 共 70 步；mock 10 個 test 涵蓋 AU-01 ~ AU-11。2026-12-27 /e2e-cycle ci 第 3 輪：deploy run 52074955438（main cffb66a）21 個 test 全綠，e2e-acceptance ACCEPT，81 步全 PASS）。2026-12-27 新增 AR-09 ~ AR-21（13 步，AC-3.6 與補充）：✅ /e2e-write 已寫（2026-12-27，13 / 13 步對應；AR-09 ~ AR-19 新建 test「§2.6.1 調解結束的變更顯示（AR-09 ~ AR-19：M-END，M0 對照組）」；AR-20 併入「§2.5 O17 調解取消」test 的 AR-07 之後、AR-08 之前（§5 Q-12 依預設）；AR-21 併入「§2.6 補款爭議調解與通知」test 的 AR-04 之後）。2026-12-28 /e2e-cycle ci 第 1 輪：deploy run 52135533181（main 1b33246）481 passed / 0 failed / 1 skipped，e2e-acceptance ACCEPT，AR-09 ~ AR-21 共 13 步全 PASS；新增後旅程 83 步 + mock 11 步 = 94 步，全部已驗收。2026-12-29 依 PRD-020 AC-3.7、PRD-007 AC-1.2、SD-ORDER M40 回寫：修改 AR-15、AR-17、AR-18（⬜ spec 待更新）；新增 AR-22 ~ AR-30（旅程 9 步）與 AU-12（mock 1 步）。回寫後旅程 92 步 + mock 12 步 = 104 步。2026-12-29 /e2e-write 已寫（13 / 13 步對應）：AR-22 接「§2.6.1」test 的 AR-09 之後、AR-10 之前；AR-23 接 AR-13 之後（付款區、服務期間各 1 張截圖 + API JSON；服務期間依 §5 Q-14 以「服務期間」標籤所在列定位，未補 testid）；AR-15、AR-18 各新增第 2 張截圖步驟（金額卡與退款區塊）；AR-17 新增付款區步驟；AR-24、AR-25 併入「§2.6 補款爭議調解與通知」test 的 AR-21 之後；AR-26 ~ AR-30 新建 test「§2.6.2 差額加註對照組」；AU-12 併入 mock spec（本機綠燈）。journey 新步驟依賴 SD-ORDER M40 前端，須於 M40 部署後由 /e2e-cycle 驗收 |

> TS 只依 PRD-020、DOMAIN-BASELINE 與 Approved SD 撰寫，**未參考程式碼**（`frontend/src`、`backend/src`、`frontend/e2e` 皆未開啟）。SD 沒定義 testid 的元素以畫面業務名稱描述，列 §5 待釐清，交 e2e-author 對應。
> 本檔全文重寫，取代舊版「SD-020 內部信用指標管理」（舊 Scenario 1–3、驗證矩陣 1–4）。

**移出範圍（舊 TS-020 內容的歸屬）**

| 舊內容 | 新歸屬 | 說明 |
|-------|-------|------|
| Scenario 1 手動調整信用指標並寫稽核、Scenario 2 原因空白 400、Scenario 3 低於 60 標高風險、矩陣 2 冪等、矩陣 3 前台不可見 | PRD-029 / TS-029（尚未建立）；SD-TRUST | PRD-020 CQ-1、CQ-6：信用指標另立 PRD-029。本卡只保留 `/admin/sitters` 導覽入口（AN-02） |
| 既有 `frontend/e2e/admin-trust-scores.spec.ts` | TS-029 | `/admin/trust-scores` 為 PRD-029 頁面；`/admin/sitters` 在 P29-6 前轉址至此（SD-FRONTEND-SPEC §2.13），本 TS 只斷言入口落地 URL |
| 既有 `frontend/e2e/admin-kyc-detail.spec.ts` | TS-017（PRD-017） | KYC 審核與停權頁；本 TS 只斷言 `admin-nav-kyc` 入口 |
| 舊 PRD-020 主流程 B / C / D（KYC、停權、爭議結案） | TS-017；本 TS §2.5（調解改寫） | — |
| 訂閱人工開通 / 展期 | PRD-012 / TS-012（PRD-012 仍 Draft） | 本 TS 只斷言 `admin-nav-subscription` 入口 |

**既有自動化對照**（依 TS-JOURNEY-04 記載；本 TS 未開啟 spec 內容）

| 既有步驟 | 涵蓋本 TS | 差異 / 仍需 /e2e-write |
|---------|----------|----------------------|
| TS-JOURNEY-04 J4-29（`/admin/tasks` 出現 `admin-task-item-{id}`） | AT-02 的部分 | 未驗分頁、排序、類型文案、已處理分頁 |
| TS-JOURNEY-04 J4-31（E27 + 開 `/admin/orders/{order}`） | AO-01 的部分 | 未驗 §9.1 各區 testid、`allowedActions` 對應入口 |
| TS-JOURNEY-04 J4-32（API 呼叫 E29 O17、E27 調解後 200） | AM-06 的 API 部分、AO-04 | 只走 API，未驗調解區塊、確認框、調解結果區塊、通知文案 |
| TS-JOURNEY-04 J4-E10（從未有待辦 E27 403） | AO-05 的 API 部分 | 未驗畫面「無權限檢視此訂單」 |
| TS-007 PS-22、PS-26（`btn-admin-void` UI 作廢、舊畫面 403） | AV-02、AV-06 | TS-007 自身是否已自動化以該 TS 表頭為準；本 TS 補原因停用、201 字、雙 ADMIN |
| `admin-trust-scores.spec.ts`、`admin-kyc-detail.spec.ts` | 無（移出範圍） | — |

---

## 0. 共用約定

| 項目 | 約定 |
|------|------|
| 帳號 | 一律 `{代號}-{runId}@e2e-journey.test`，以 `POST /api/internal/test-data/provision-account`（`roles[]`、`displayName`）建立（SD-ORDER §10.4）。OWNER / SITTER 走真實登入取 token |
| ADMIN session | `admin`、`admin2` 以 `provision-account roles=[ADMIN]` 建立，session 暫用現行 journey helper `provisionAndLogin`（對 provision 出的 ADMIN 帳號走密碼登入取 token，TS-JOURNEY-04 J4-32 已以此方式在正式站通過；主流程 2026-12-26 查證）。此做法與 PRD-000 AC-6（以密碼登入 ADMIN 一律 401）衝突，待 SD-IDENTITY（R2）決定，見 §5 Q-1；真實 WebAuthn 登入後導向 `/admin/tasks` 另列 AN-01 / §4 |
| 內部端點 | `/api/internal/test-data/**`、`/api/internal/cron/**` 帶 `X-Internal-Secret`（值取自 CI 環境變數，不得寫入檔案、證據或 log） |
| 日期記號 | `D` = E2 `serverTime` 換算的 Asia/Taipei 日期；`D+n` 由 spec 計算；Asia/Taipei 23:50–00:10 之間不執行（spec 等到 00:10 或 `test.skip` 並註記） |
| 字數 | 依 SD-GLOBAL-SPEC §2.7 strip（含 U+3000、U+00A0）後以 Unicode code point 計；長字串以「貓」重複產生（例 `貓×201`） |
| 金額 / 時間顯示 | `$ 1,800`（`$` 後為 U+00A0，SD-FRONTEND-SPEC §6.4.1）；時間 Asia/Taipei `YYYY-MM-DD HH:mm` |
| 計數基準 | 「新增 n 筆」= 步驟前後各讀一次 `INSPECT` 的差值 |
| 「資料不變」 | 步驟前後 `INSPECT` 的 `status`、`totalAmount`、`payments[]`（`status`、`amount`）、`adminTasks[]`（`status`、`resolution`）、`orderLogs` 列數、`notifications` 列數、`fulfill.visits[].status` 完全相同；變更另以 E18 / E19 比對 |
| 錯誤回應 | 依 SD-GLOBAL-SPEC §2.6（`code`、`message`、`payload`、`traceId`），斷言 `code` 與 `payload` |
| 頁面送出的請求 | 以 `page.waitForRequest` / `waitForResponse` 攔截頁面發出的 E16 / E29，斷言恰 1 次（或指定次數）、`Idempotency-Key` 標頭存在，並記錄回應 |

**端點代號**（SD-ORDER §6.3 / SD-FULFILL / SD-NOTIFY）

| 代號 | 路徑 |
|------|------|
| E2 | `GET /api/orders/{orderId}` |
| E10 / E12 / E13 | `GET /api/orders/{orderId}/payments`、`GET .../payments/{paymentId}/submissions`、`GET .../submissions/{submissionId}/proof-url` |
| E14 | `POST /api/orders/{orderId}/payments/{paymentId}/verify` |
| E17 | `POST /api/orders/{orderId}/modifications`（`type`、`reason`、`removeVisitIds[]`、`addItems[]`） |
| E21 / E23 | `POST /api/orders/{orderId}/modifications/{modificationId}/reject`（body `reason`，SITTER 必填）、`POST .../modifications/{modificationId}/accept` |
| E24 | `POST /api/orders/{orderId}/payment-disputes`（body `description`） |
| E16 | `POST /api/admin/orders/{orderId}/payments/{paymentId}/void`（body `reason`） |
| E18 / E19 | `GET /api/orders/{orderId}/modifications`、`GET .../modifications/{modificationId}` |
| E25 / E26 | `POST /api/orders/{orderId}/complete`、`POST /api/orders/{orderId}/service-disputes` |
| E27 | `GET /api/admin/orders/{orderId}` |
| E28 | `GET /api/admin/tasks?status=&type=&page=&size=` |
| E29 | `POST /api/admin/orders/{orderId}/mediation`（body `basis`、`refundDecisions[]`、`adjustment.amount`） |
| F1 / F3 | `GET /api/orders/{orderId}/visits`、`POST /api/orders/{orderId}/visits/{visitId}/start` |
| FT1 / FT2 | `POST /api/internal/test-data/visits/{visitId}/force-status`、`POST /api/internal/test-data/visits/{visitId}/shift-time`（`target=SERVICE_DATE`、`days`） |
| `INSPECT` | `GET /api/internal/test-data/orders/{orderId}/inspect`（`status`、`totalAmount`、`orderLogs`、`notifications`、`adminTasks`、`payments`、`fulfill.visits`） |
| `SHIFT` | `POST /api/internal/test-data/orders/{orderId}/shift-time`（`target`、`paymentId` / `submissionId`、`minutes`） |
| C4 | `POST /api/internal/cron/payments/escalation?orderId=` |
| C11 | `POST /api/internal/cron/notifications/email-dispatch?recipientUserId=` |
| NT1 | `GET /api/internal/test-data/notifications?recipientUserId=&recipientRole=`（`content[].title` / `content` / `type` / `linkPath`） |

## 1. 前置資料

> 不寫死 UUID。每個 test 自己 provision 帳號與訂單、可獨立重跑；行程 id 由 F1 依 `serviceDate` 排序取 V1、V2…；方案 / 毛孩 id 以 setup 回應的 `key` 對應。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `ownerA` | OWNER | `roles=[OWNER]`；`owner-setup`：`pets` key M1、M2（CAT）、`emailPreferences.ORDER_AFFAIR=關` | AC-3.1 飼主 Email 關 |
| `sitterA` | SITTER | `roles=[SITTER]`；`sitter-setup`：`tier=ULTIMATE`、`subscriptionExpiresAt=now+30 天`、`suspended=false`、`kycStatus=VERIFIED`、`profileVisible=true`、`payoutAccount` 四欄、`plans` key P（單價 500、CAT、無區間、`active=true`）、`questions=[]`、`emailPreferences.ORDER_AFFAIR=開` | AC-1.8 的 ULTIMATE 對照組 |
| `ownerQ`、`sitterQ` | OWNER、SITTER | 同 `ownerA`、`sitterA`，但兩者 `emailPreferences.ORDER_AFFAIR=關` | AC-3.2 |
| `sitterL` | SITTER | 同 `sitterA`；訂單到達前置狀態後 upsert `tier=FREE`、`subscriptionExpiresAt=now−1 天` | FREE 且訂閱逾期鎖定 |
| `sitterU` | SITTER | 同 `sitterA`；訂單到達前置狀態後 upsert `suspended=true` | 停權 |
| `ownerB` | OWNER | `roles=[OWNER]`；一隻毛孩 | 越權用第三人 |
| `admin`、`admin2` | ADMIN | `provision-account roles=[ADMIN]` 各一 | 兩位 ADMIN（AC-1.7、AC-2.6） |

### 1.2 造單程序（皆走真 API，每次新 `Idempotency-Key`）

| 程序 | 步驟 | 結果 |
|------|------|------|
| `MK-CONFIRMED(o, s, n)` | o E1 方案 P、日期 D+3 起連續 n 天、每日 1 次、`petIds=[M1]`、`expectedAmount=500×n` → s E6 原價 → o E11 INITIAL（`disclaimerAgreed=true`、`lastFive=12345`、PNG fixture）→ s E14 | `CONFIRMED`；`netPaid=500×n`；n 個 `PENDING` 行程 |
| `MK-ESC(o, s)` | o E1（n=2）→ s E6 → o E11 INITIAL（`SUBMITTED`）→ `SHIFT`（`target=ESCALATE_AT`、`paymentId`=INITIAL、`minutes` 使其已過）→ C4 `?orderId` | `PENDING_PAYMENT`；INITIAL `SUBMITTED`；`INSPECT.adminTasks` 1 筆 `INITIAL_PAYMENT_UNVERIFIED` `OPEN` |
| `DONE+LOG(V)` | FT1 `status=DONE`、`careLogSubmitted=true` | 行程 `DONE`、日誌已送出；訂單 `IN_PROGRESS` |
| `TODAY(V)` | FT2 `target=SERVICE_DATE`，`days` 使 V 的 `serviceDate = D` | V 可於今天開始 |
| `REFUND_WAIT(o, s, Vs)` | s E17 `type=CHANGE`、減少 Vs、`reason=測試`、不加減 → o E23 | 變更 `AWAITING_REFUND`；退款 R `UNPAID`（500 × Vs 數）；Vs `CANCELLED` |
| `REFUND_SUB` | 接 `REFUND_WAIT`；s E11 對 R（`lastFive=33333`、PNG） | R `SUBMITTED` |
| `SUP_SUB(o, s)` | o E17 新增 D+7 一次 → s E20 不加減 → o E23 → o E11 對補款 S（`lastFive=54321`）→ `SHIFT`（`target=SUBMISSION_AT`、`minutes=-(72*60+1)`） | 變更 `AWAITING_SUPPLEMENT`；S 500 `SUBMITTED` 已滿 72h |
| `DISPUTE(role, text)` | 該角色 E24 `description=text` | `DISPUTED`；1 筆 `MODIFICATION_PAYMENT_DISPUTE` `OPEN` |
| `SVC_DISPUTE(o, text)` | o E26 `description=text` | `DISPUTED`；1 筆 `SERVICE_DISPUTE` `OPEN` |
| `OWNER_REJ(o, s, V)` | o E17 `type=CHANGE`、`removeVisitIds=[V]`、`reason=M0 對照組` → 201 `status=REQUESTED`、`initiatedBy=OWNER`，記下 `modificationId` 為 M0 → s E21 `reason=當週無法服務` | M0 `REJECTED`（PRD-016 AC-2.6；從未報價、從未同意、從未進入 `AWAITING_*`）；V 仍 `PENDING`、`totalAmount` 不變 |
| `SITTER_QUOTE_REJ(o, s, V)` | s E17 `type=CHANGE`、`removeVisitIds=[V]`、`reason=對照組報價`、不加減 → 201 `status=QUOTED`、`initiatedBy=SITTER`（PRD-016 AC-1.3），記下 `modificationId` → o E21 `reason=不同意減少` | 變更 `REJECTED`（PRD-023 AC-1.6，飼主拒絕報價；從未同意、從未進入 `AWAITING_*`）；V 仍 `PENDING`；無退款 payment |
| `REFUND_SETTLE` | 接 `REFUND_SUB`；o E14 對 R（飼主確認收到退款，PRD-023 AC-3.1） | R `VERIFIED`；變更 `SETTLED` |
| `ADMIN_OPEN(order)` | ADMIN 開 `/admin/orders/{order}`，等待 `admin-order-detail` 可見且 E27 回應已收到 | 記下此次 E27 回應 |

### 1.3 各段訂單

| 代號 | owner / sitter | 建立 | 前置狀態 | 用於 |
|------|---------------|------|---------|------|
| `O-ESC`、`O-ESC2`、`O-ESC3`、`O-ESC4` | ownerA / sitterA | 各自 `MK-ESC` | `PENDING_PAYMENT`、INITIAL `SUBMITTED`、OPEN 待辦 | AC-1.6、AC-1.7 |
| `M-REF` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `DONE+LOG(V1)` → `REFUND_WAIT(V3)` → `REFUND_SUB` → `DISPUTE(sitter, 飼主遲未確認退款)` | `DISPUTED`；CHARGE 1500 `VERIFIED`；R 500 `SUBMITTED`；V1 `DONE`、V2 `PENDING` | AC-1.4、AC-2.3 |
| `M-O15` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `DONE+LOG(V1)` → `REFUND_WAIT(V3)` → `DISPUTE(owner, 保母遲未退款)` | `DISPUTED`（O14 進入，PRD-020 AC-2.1 Given）；CHARGE INITIAL 1500 `VERIFIED`、已收淨額 1500；R 500 `UNPAID`；V1 `DONE`、V2 `PENDING`；1 筆 OPEN `MODIFICATION_PAYMENT_DISPUTE` | AC-2.1、AC-2.6、AC-3.1、AC-3.3、AC-1.5（X） |
| `M-O13` | ownerA / sitterA | `MK-CONFIRMED`（n=2）→ `DONE+LOG(V1)`、`DONE+LOG(V2)` → `SVC_DISPUTE(服務品質爭議)` | `DISPUTED`；`SERVICE_DISPUTE` `OPEN`；無 `PENDING` 行程 | AC-2.1（O13 入口情境，PRD-020 2026-12-26 回寫） |
| `M-O17`、`M-O17N` | ownerA / sitterA | 各自 `MK-CONFIRMED`（n=4）→ `REFUND_WAIT(V3, V4)` → `DISPUTE(owner, 保母遲未退款)` | `DISPUTED`（O14 於 `CONFIRMED`）；CHARGE 2000；R 1000 `UNPAID`；V1、V2 `PENDING`，無 `DONE` / `CLOSED_BY_SYSTEM`；`REFUND_WAIT` 的 E17 回應 `modificationId` 記為 M2；原預約（BOOKING）首末日 = E1 送出的 D+3 / D+6（spec 於送單時記錄，後續不以當下日期重算） | AC-2.2、AC-3.1（O17）、AC-3.4、AC-3.6（M2，AR-20 用 `M-O17N`）；`M-O17N` 另用於 PRD-007 AC-1.1 / AC-2.7 與 PRD-009 AC-1.8 / BR-27（AR-31、AR-32：調解取消後無有效行程） |
| `M-END` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `OWNER_REJ(V2)`（M0）→ `DONE+LOG(V1)` → `REFUND_WAIT(V3)`（E17 回應 `modificationId` 記為 M1）→ `DISPUTE(owner, 保母遲未退款)` | 與 `M-O15` 同條件（AC-2.1 Given），另多一筆 M0 `REJECTED`；V1 `DONE`、V2 `PENDING`、V3 `CANCELLED`；M1 `AWAITING_REFUND`；R 500 `UNPAID`；1 筆 OPEN `MODIFICATION_PAYMENT_DISPUTE`。不沿用 `M-O15`（PRD-020 AC-3.6 Given）。M1 議定新總額 1000、已收淨額 1500、差額 −500（PRD-020 AC-3.7 Given） | AC-3.6（AR-09 ~ AR-19）、AC-3.7（AR-22、AR-15、AR-18）、PRD-007 AC-1.2（AR-22、AR-15、AR-17、AR-18、AR-23）、PRD-007 AC-2.7（AR-23，ADMIN 看 INITIAL `VERIFIED` 快照）、CQ-59 / PRD-009 BR-27（AR-23，有有效行程） |
| `M-REJ` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `SITTER_QUOTE_REJ(V3)`（變更記為 M3） | `CONFIRMED`；M3 `REJECTED`、無 `endedReason`、報價差額 −500；V3 `PENDING`。不放進 `M-END`（AR-12 斷言 E18 恰 2 筆，PRD-020 AC-3.7 對照組） | AC-3.7 對照組 (1)（AR-26 ~ AR-28） |
| `M-SET` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `REFUND_WAIT(V3)`（E17 回應 `modificationId` 記為 M4）→ `REFUND_SUB` → `REFUND_SETTLE` | `CONFIRMED`；M4 `SETTLED`、議定差額 −500；R 500 `VERIFIED`；V3 `CANCELLED`。不放進 `M-END`（同上） | AC-3.7 對照組 (2)（AR-29、AR-30）、PRD-007 AC-1.2（`VERIFIED`，AR-30） |
| `M-VAL`、`M-IDEM` | ownerA / sitterA | 同 `M-O15` | 同 `M-O15` | AC-2.5、AC-2.7 |
| `M-INP` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `REFUND_WAIT(V3)` → `DISPUTE(owner, 測試)` → `TODAY(V1)` → sitter F3 開始 V1 | `DISPUTED`；V1 `IN_PROGRESS` | AC-2.4 |
| `M-RACE`、`M-SEQ` | ownerA / sitterA | `MK-CONFIRMED`（n=3）→ `DONE+LOG(V1)` → `REFUND_WAIT(V3)` → `DISPUTE(owner, 測試)` → `TODAY(V2)` | `DISPUTED`；V1 `DONE`、V2 `PENDING` 且為今天 | AC-2.8 |
| `M-SUP` | ownerQ / sitterQ | `MK-CONFIRMED`（n=3）→ `DONE+LOG(V1)` → `SUP_SUB` → `DISPUTE(owner, 保母未核對補款)` | `DISPUTED`；S 500 `SUBMITTED`；`SUP_SUB` 的 E17 回應 `modificationId` 記為 MS（純新增，`AWAITING_SUPPLEMENT`；議定新總額 2000、已收淨額 1500、差額 +500） | AC-3.2、AC-3.6 補充（AR-21）、AC-3.7（AR-24、AR-25）、PRD-007 AC-1.1（AR-24、AR-25：調解作廢 `SUBMITTED` 補款，當事人快照為 0）、PRD-007 AC-2.7（AR-33：同筆 ADMIN 仍四欄） |
| `O-CONF` | ownerA / sitterA | `MK-CONFIRMED`（n=2） | `CONFIRMED`、`INSPECT.adminTasks=[]` | AC-1.5（Y） |
| `O-O11` | ownerA / sitterA | `MK-CONFIRMED`（n=1）→ `DONE+LOG(V1)` → ownerA E25 | `COMPLETED`（O11） | AC-3.3（無調解區塊） |
| `O-ESC-L`、`M-L` | ownerA / sitterL | 各自依 `MK-ESC`、`M-O15` 造到前置狀態後，sitterL upsert FREE + 逾期 | 保母 FREE 且鎖定 | AC-1.8 |
| `O-ESC-U`、`M-U` | ownerA / sitterU | 同上，sitterU upsert `suspended=true` | 保母停權 | AC-1.8 |
| `T-A`、`T-B`、`T-C`、`T-D` | ownerA / sitterA | 依序建立：`T-A` = `MK-ESC`；`T-B` = 同 `M-O13`；`T-C` = 同 `M-O15`；`T-D` = `MK-ESC` 後 admin E16（`reason=待辦清單測試`） | 待辦 T-A `INITIAL_PAYMENT_UNVERIFIED` OPEN、T-B `SERVICE_DISPUTE` OPEN、T-C `MODIFICATION_PAYMENT_DISPUTE` OPEN、T-D `RESOLVED`（`ADMIN_VOIDED`） | AC-1.3 |

清除：`cleanup-e2e-journeys`（SD-ORDER §10.4：訂單全套含 `payments` / `ADMIN_ADJUSTMENT`（先刪帶 `source_payment_id` 的列）/ `payment_submissions` / GCS 憑證、`modification_requests`、`admin_tasks`、`order_logs`、`visits`、通知、帳號與 WebAuthn 憑證）。本 TS 無 cleanup 清不掉的新資料型態。

## 2. 測試步驟

### 2.1 導覽與角色（AC-1.1）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AN-01 | AC-1.1 | admin | 取得 ADMIN session 後 `goto('/')` | URL 以 `replace` 變為 `/admin/tasks`（不經 `/demo`，SD-FRONTEND-SPEC §2.13）；`admin-tasks-tab-open` 為選取狀態 | 頁面發出 E28 `status=OPEN`、`size=20` | 截圖 |
| AN-02 | AC-1.1 | admin | 在 `/admin/tasks` 讀 `admin-nav` 內的 5 個入口文字；依序點 `admin-nav-tasks`、`admin-nav-kyc`、`admin-nav-forbidden-keywords`、`admin-nav-subscription`、`admin-nav-sitters`，每次點擊後讀 URL 並截圖落地頁，再 `goBack` 回 `/admin/tasks` 另截一張 | `admin-nav` 內恰有 `admin-nav-tasks`「待辦」、`admin-nav-kyc`「實名認證審核」、`admin-nav-forbidden-keywords`「敏感詞庫」、`admin-nav-subscription`「訂閱開通」、`admin-nav-sitters`「保母管理」；點擊後 URL 依序為 `/admin/tasks`、`/admin/kyc`、`/admin/forbidden-keywords`、`/admin/subscription`；`admin-nav-sitters` 點擊後 URL 為 `/admin/trust-scores`（P29-6 上線前 `/admin/sitters` 以 `replace` 過渡轉址；須等轉址完成才 `goBack`，否則轉址會覆蓋回到的 `/admin/tasks` 歷史；P29-6 反轉時改為 `/admin/sitters`）；`nav-bottom-notifications` 數量 0（ADMIN 不渲染 BottomNav） | 各目的頁內容不斷言（屬 PRD-017 / 018 / 012 / 029） | 截圖（落地頁 ×5、goBack 後 ×4） |
| AN-03 | AC-1.1 | admin | `ADMIN_OPEN(M-O15)` | 頁面同樣有 `admin-nav` 與 5 個 `admin-nav-*` | — | 截圖 |
| AN-04 | AC-1.1、EX-2 | ownerA | ownerA 登入後在 `/demo`；再 `goto('/admin/tasks')`、`goto('/admin/orders/{M-O15}')` | `/demo` 上 `admin-nav` 與任何 `[data-testid^="admin-nav-"]` 數量 0；兩次 `goto` 後 URL 皆被導回 `/demo`（CQ-53），畫面無「無權限」文字、無 `admin-order-detail`、無 `admin-task-item-*` | 期間無任何 `/api/admin/**` 請求回 200（若有請求，必為 403 `ROLE_MISMATCH`） | 截圖 |
| AN-05 | AC-1.1、EX-2 | sitterA | 同 AN-04，以 sitterA | 同 AN-04 | 同 AN-04 | 截圖 |

### 2.2 待辦清單（AC-1.3）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AT-01 | AC-1.3 | admin | 建立 `T-A`、`T-B`、`T-C`、`T-D`（§1.3 順序）；以 API 逐頁呼叫 E28 `status=OPEN&size=20`（`page=0..`）直到找到三筆，記下各自所在頁與位置 | — | 三筆皆出現；依 (頁, 位置) 排序為 T-A < T-B < T-C；三筆 `createdAt` 遞增；每列 `type` 分別為 `INITIAL_PAYMENT_UNVERIFIED`、`SERVICE_DISPUTE`、`MODIFICATION_PAYMENT_DISPUTE`；`orderId` 對應；T-A 的 `paymentId` = 該單 INITIAL；`resolution`、`resolvedAt` 不輸出；T-D 不出現在任何 OPEN 頁；整個清單 `createdAt` 非遞減 | API JSON |
| AT-02 | AC-1.3 | admin | 開 `/admin/tasks`，以 `admin-tasks-btn-next-page` 翻到 AT-01 記下的頁；每次點擊後等待 `admin-tasks-page-indicator` 文字變為「{page+1} / {totalPages}」再繼續（換頁請求中下一頁鈕可能未停用，不得連點） | 第 1 頁 `admin-tasks-btn-prev-page` 為 disabled；`admin-tasks-page-indicator` 的 totalPages = `ceil(E28 totalElements / 20)`；到達目標頁後`admin-task-item-{T-A}`、`-{T-B}`、`-{T-C}` 依 DOM 順序 T-A 在 T-B 前、T-B 在 T-C 前；各列文字分別含「首次付款待核對」「服務爭議」「款項爭議」、含「訂單 {該 `orderId` 前 8 碼大寫}」（完整 `orderId` 由 AT-03 / AT-05 點擊後 URL 驗）、建立時間為 E28 `createdAt` 換算 Asia/Taipei 的 `YYYY-MM-DD HH:mm`；`admin-task-item-{T-D}` 數量 0 | — | 截圖 |
| AT-03 | AC-1.3 | admin | 點 `admin-task-item-{T-B}` | URL 為 `/admin/orders/{T-B 的 orderId}`；`admin-order-detail` 可見 | 頁面 E27 200、`status=DISPUTED` | 截圖 + API JSON |
| AT-04 | AC-1.3、BR-4 | admin | 回 `/admin/tasks`，點 `admin-tasks-tab-resolved`；以 API 逐頁呼叫 E28 `status=RESOLVED` 找到 T-D，以 `admin-tasks-btn-next-page` 翻到該頁（每次等 `admin-tasks-page-indicator` 更新） | 切換分頁後 `admin-tasks-page-indicator` 回到「1 / {totalPages}」；`admin-task-item-{T-D}` 可見、文字含「首次付款待核對」與處理結果「平台已作廢」；`admin-task-item-{T-A}` / `-{T-B}` / `-{T-C}` 數量 0 | 頁面 E28 `status=RESOLVED`；T-D `resolution=ADMIN_VOIDED`、`resolvedAt` 有值；RESOLVED 清單 `createdAt` 非遞減 | 截圖 + API JSON |
| AT-05 | AC-1.3、BR-4 | admin | 點 `admin-task-item-{T-D}` | 導向 `/admin/orders/{T-D 的 orderId}`；`admin-order-detail` 可見；`btn-admin-void`、`admin-mediation-btn-submit` 數量 0 | E27 200（訂單 `CANCELLED`、待辦 `RESOLVED`，「曾有待辦」範圍）；`allowedActions=[]` | 截圖 + API JSON |
| AT-06 | AC-1.3、EX-17 | admin | API：E28 `size=51`；E28 `size=50`；E28 `size=101` | — | `size=51`（AC-1.3 邊界）與 `size=101` 皆 400 `VALIDATION_FAILED`、`payload.field=size`、`payload.max=50`；`size=50` 200 | API JSON |
| AT-07 | AC-1.3 | admin | API：E28 `status=FOO`；E28 `type=FOO` | — | 皆 400 `VALIDATION_FAILED`，`payload.field` 分別為 `status`、`type`（SD-ORDER E28） | API JSON |

> AC-1.3 的固定建立時間（2026-12-01T02:00:00Z →「2026-12-01 10:00」）與兩種空狀態在正式站無法保證（E28 為全站清單、無法改 `created_at`），由 §2.7 AU-01 ~ AU-03 以 mock 覆蓋。

### 2.3 訂單唯讀頁與唯讀範圍（AC-1.4、AC-1.5）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AO-01 | AC-1.4、BR-5 | admin | `ADMIN_OPEN(M-REF)` | `admin-order-detail` 內可見：報價明細 `order-detail-quote-original-total`、`order-detail-quote-current-total`；行程列 `admin-order-visit-{V1}`、`-{V2}`（各含日期、方案名稱、狀態文字「已完工」「待執行」），`admin-order-visit-{V3}` 數量 0（V3 已被變更取消，SD-ORDER §11.4 不列入 E27 `visits[]`），`admin-order-visit-{V1}-care-log-link`「查看照護日誌」存在且 `href=/orders/{M-REF}/visits/{V1}/care-log`，V2 無此連結；`payment-account-snapshot`（INITIAL CHARGE）；`submission-history`（含 INITIAL 與 R 各自的 `submission-history-item-{submissionId}`）；`modification-history-item-{modificationId}`；待辦列 `admin-order-task-{taskId}` 文字含「款項爭議」「待處理」與建立時間；`admin-order-logs` 內 `admin-order-log-0`…`admin-order-log-{n-1}` 共 n 列（n = E27 `logs` 長度），各列動作與時間順序與 E27 `logs[]` 一致 | E27 200：`status=DISPUTED`；`visits` 的 `visitId` 集合恰為 V1（`DONE`）、V2（`PENDING`）；`payments` INITIAL `accountSnapshot` 四欄、R `accountSnapshot` 不輸出；`modifications` 含該變更 `AWAITING_REFUND`；`adminTasks` 1 筆 `MODIFICATION_PAYMENT_DISPUTE` `OPEN`；`logs` 依 `createdAt` 正序且含 `ORDER_CREATED` … `PAYMENT_DISPUTE_OPENED`；`allowedActions=["MEDIATE"]` | 截圖 + API JSON |
| AO-02 | AC-1.4、BR-5、BR-6 | admin | 同頁計數寫入元素 | `admin-mediation-btn-submit` 可見；`btn-admin-void` 數量 0；`btn-verify-payment`、`btn-reject-payment`、`reject-submit-btn`、`proof-submit-btn`、`owner-order-detail-btn-modify`、`sitter-order-detail-btn-modify`、`modification-btn-*` 數量皆 0；行程區塊內無 `button`、`input`（連結除外）；調解區塊外無 `input` / `textarea` | — | 截圖 |
| AO-03 | AC-1.4 | admin | 點 `admin-order-visit-{V1}-care-log-link` | 導向 `/orders/{M-REF}/visits/{V1}/care-log`，日誌內容唯讀顯示（頁面規格屬 PRD-022） | — | 截圖 |
| AO-04 | AC-1.5、BR-4 | admin | 接 AM-04（`M-O15` 已 `COMPLETED`、待辦 `RESOLVED`）：`ADMIN_OPEN(M-O15)`；API 以新 key 呼叫 E29（`basis=再次調解`） | 頁面唯讀，`admin-mediation-btn-submit`、`btn-admin-void` 數量 0；`admin-order-mediation-result` 可見 | E27 200、`allowedActions=[]`；E29 409 `ORDER_STATE_CONFLICT`、`payload.currentStatus=COMPLETED`；`INSPECT` 資料不變 | 截圖 + API JSON |
| AO-05 | AC-1.5、EX-3 | admin | `O-CONF`：`INSPECT` 確認 `adminTasks=[]`；開 `/admin/orders/{O-CONF}`；API E27；API E29 body `{}`（新 key）；API E29 body `{ "basis": "測試" }`（新 key） | `admin-order-error` 顯示「無權限檢視此訂單」、其內無重試按鈕；`admin-order-detail` 數量 0；不渲染任何訂單區塊（無 `admin-order-visit-*`、`payment-account-snapshot`、`submission-history`、`admin-order-logs`） | E27 403 `FORBIDDEN`，回應 JSON 不含 `status`、`payments`、`visits`、`quote` 鍵；兩次 E29 皆 403 `FORBIDDEN`（空 body 也回 403，證明 G5 先於欄位驗證）；`INSPECT(O-CONF)` 資料不變、仍 `CONFIRMED` | 截圖 + API JSON |
| AO-06 | AC-1.5、EX-4 | admin | 以 `crypto.randomUUID()` 開 `/admin/orders/{random}`；API E27 同 id | `admin-order-error` 顯示「找不到此訂單」、其內無重試按鈕；`admin-order-detail` 數量 0 | E27 404 `NOT_FOUND` | 截圖 + API JSON |

### 2.4 O16 作廢畫面（AC-1.6、AC-1.7）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AV-01 | AC-1.6 | admin | `ADMIN_OPEN(O-ESC)` | `btn-admin-void` 可見；`admin-mediation-btn-submit` 數量 0；`btn-verify-payment` 與任何文字為「確認收款」的按鈕數量 0；`submission-history-item-{sub}` 可見 | E27 `allowedActions=["VOID_INITIAL_PAYMENT"]`；`adminTasks` 1 筆 `INITIAL_PAYMENT_UNVERIFIED` `OPEN` | 截圖 + API JSON |
| AV-02 | AC-1.6、EX-7 | admin | 點 `btn-admin-void`；`admin-void-input-reason` 依序：留空、填全形空白 `　　`、填 `貓×201`、填 `貓×200`、填「飼主與保母均未回應，雙方自行處理」 | 前三者 `admin-void-btn-confirm` 為 disabled；`貓×200` 與正式原因時 enabled；全程頁面未送出 E16 | 無 E16 請求 | 截圖 ×4（留空、全形空白、`貓×201` 三種停用狀態各 1 張，啟用 1 張） |
| AV-03 | AC-1.6、T1、BR-16 | admin | 點 `admin-void-btn-confirm` | 頁面重新載入後：`order-status-badge` 文字「已取消」且 `data-status=CANCELLED`（點擊前為 `PENDING_PAYMENT`）；`btn-admin-void` 數量 0；`submission-history-item-{sub}` 標示「已作廢」 | 頁面 E16 恰 1 次、帶 `Idempotency-Key`，200 `{ orderId, status: "CANCELLED", cancelledBy: "ADMIN", paymentStatus: "VOID" }`；之後頁面重抓 E27；E12 該 submission `voided=true` | 截圖 + API JSON |
| AV-04 | AC-1.6（PRD-007 AC-3.6） | — | `INSPECT(O-ESC)`；NT1 對 ownerA、sitterA | — | `status=CANCELLED`；INITIAL `VOID`、`voidedAt` 有值；待辦 `RESOLVED`、`resolution=ADMIN_VOIDED`；`orderLogs` 新增 1 筆 `PAYMENT_VOIDED_BY_ADMIN`（`operatorRole=ADMIN`、`payload.reason=飼主與保母均未回應，雙方自行處理`、`submissionId`、`adminTaskId`）；`notifications` 新增 `PAYMENT_VOIDED_BY_ADMIN` 2 筆（雙方、`mandatory=true`）；NT1 內容含「平台已作廢此筆付款，款項請由雙方自行處理」；E2（ownerA）`cancellation.cancelledBy=ADMIN`、`reasonCode=ADMIN_VOIDED` | API JSON |
| AV-05 | BR-16、EX-15 | admin | 以 AV-03 攔截到的同一 `Idempotency-Key` 與同 body 再 API 呼叫 E16 | — | 200、body 與 AV-03 相同；`INSPECT` `PAYMENT_VOIDED_BY_ADMIN` 仍 1 筆、通知仍 2 筆 | API JSON |
| AV-06 | AC-1.7、EX-5 | admin、sitterA | `ADMIN_OPEN(O-ESC2)`，不重新整理；sitterA API E14（目前 submission）；admin 在舊畫面點 `btn-admin-void` → 填「測試作廢」→ `admin-void-btn-confirm` | INITIAL 的 `payment-block-{paymentId}` 內 `payment-action-error` 顯示「此待辦已處理，無法作廢」，頁面重抓 E27 後仍保留；`order-status-badge` 文字「已確認」且 `data-status=CONFIRMED`；`btn-admin-void` 數量 0 | E14 200；頁面 E16 403 `FORBIDDEN`；之後 E27 200（曾有待辦）、`status=CONFIRMED`、`allowedActions=[]`；`INSPECT` 待辦 `resolution=SITTER_VERIFIED`、無 `PAYMENT_VOIDED_BY_ADMIN` | 截圖 + API JSON |
| AV-07 | AC-1.7、EX-6 | admin、sitterA | `O-ESC3`：`Promise.all` 同時送 sitterA E14 與 admin E16（`reason=競爭測試`）；重複 3 次（每次新 `MK-ESC`），記錄勝方 | — | 每次恰一方 200：保母勝 → E2 `CONFIRMED`、payment `VERIFIED`，admin 得 409 `PAYMENT_STATE_CONFLICT`（ADMIN 授權檢查晚於保母提交時為 403 `FORBIDDEN`，兩者皆接受）；ADMIN 勝 → E2 `CANCELLED`、sitterA 409 `PAYMENT_STATE_CONFLICT`；`INSPECT.orderLogs` 的 `PAYMENT_VERIFIED` 與 `PAYMENT_VOIDED_BY_ADMIN` 恰出現其一。保母先取鎖時「409 + 畫面『此訂單目前不可作廢』」的確定性分支見 AU-07 與 §4 | API JSON |
| AV-08 | AC-1.7 | admin、admin2 | `O-ESC4`：admin 與 admin2 各自 `ADMIN_OPEN`；admin UI 作廢成功；admin2 在舊畫面填「第二位作廢」並確認；另以新 `O-ESC4'` 做 `Promise.all`（admin、admin2 各自 E16，不同 key） | admin2 舊畫面 INITIAL 的 `payment-block-{paymentId}` 內 `payment-action-error`「此待辦已處理，無法作廢」；重抓後 `order-status-badge` `data-status=CANCELLED` | 依序：admin 200、admin2 403 `FORBIDDEN`；並行：恰一方 200、另一方 403 `FORBIDDEN` 或 409 `PAYMENT_STATE_CONFLICT`；兩張單 `INSPECT` 皆 `PAYMENT_VOIDED_BY_ADMIN` 恰 1 筆、`PAYMENT_VOIDED_BY_ADMIN` 通知恰 2 筆（每方 1） | 截圖 + API JSON |

### 2.5 調解結案（AC-2.1 ~ AC-2.8）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AM-01 | AC-2.1 | admin | 記下 `INSPECT(M-O15).totalAmount` 為 T0；`ADMIN_OPEN(M-O15)` | 調解區塊可見：`admin-mediation-input-amount`、`admin-mediation-input-basis`、`admin-mediation-btn-submit`；R 為 `UNPAID`，無 `admin-mediation-refund-*`；`btn-admin-void` 數量 0；依據空白時 `admin-mediation-btn-submit` disabled | E27 `allowedActions=["MEDIATE"]`；`visits` 恰為 V1 `DONE`、V2 `PENDING`（V3 已被變更取消，依 SD-ORDER §11.4 不列入 E27 `visits[]`），畫面 `admin-order-visit-{V1}`、`-{V2}` 可見、`admin-order-visit-{V3}` 數量 0；`INSPECT.fulfill.visits` V3 `CANCELLED` | 截圖 |
| AM-02 | AC-2.1、BR-7 | admin | `admin-mediation-input-amount` 填 `500`、`admin-mediation-input-basis` 填「雙方同意退還第二天費用」；點 `admin-mediation-btn-submit` | `admin-mediation-confirm-dialog` 出現；`admin-mediation-confirm-dialog-outcome` 文字「依目前行程，送出後訂單將結案」；`admin-mediation-confirm-dialog-amount`「調解退款 $ 500」 | 至此頁面未送出 E29 | 截圖 |
| AM-03 | AC-2.1、BR-7 | admin | 點 `admin-mediation-confirm-dialog-btn-cancel` | 確認框關閉；金額 `500` 與依據文字仍保留在欄位中 | 無 E29 請求；E2 仍 `DISPUTED`；`INSPECT` 資料不變 | 截圖 + API JSON |
| AM-04 | AC-2.1、T2、T6、T7、T8、BR-8、BR-11 | admin | 再點 `admin-mediation-btn-submit` → `admin-mediation-confirm-dialog-btn-confirm` | 頁面重抓後調解區塊消失；`admin-order-mediation-result` 顯示「已結案」與「$ 500」、依據全文 | 頁面 E29 恰 1 次、帶 `Idempotency-Key`、body 含頂層 `basis=雙方同意退還第二天費用`、`adjustment.amount=500`、不含任何終態欄位；200 `status=COMPLETED`、`adjustmentPaymentIds` 長度 1 | 截圖 + API JSON |
| AM-05 | AC-2.1、T4、T5、BR-8、BR-11 | — | `INSPECT(M-O15)`；ownerA E2、E10、E19；F1 | — | `status=COMPLETED`；`totalAmount=T0`；`fulfill.visits` V1 `DONE`、V2 `CANCELLED`；E10 R `VOID`，新增 1 筆 `direction=REFUND`、`method=ADMIN_ADJUSTMENT`、`amount=500`、`status=VERIFIED`；E2 `netPaid=1000`；E19 `REJECTED`、`endedAt` 有值；`adminTasks` 該筆 `RESOLVED`、`resolution=ADMIN_MEDIATED`；`orderLogs` 新增恰 1 筆 `ORDER_MEDIATED`（`operatorRole=ADMIN`、`payload.outcome=COMPLETED`、`adjustmentAmount=500`、`basis=雙方同意退還第二天費用`、`cancelledVisitIds=[V2]`、`rejectedModificationIds` 含該變更、`resolvedAdminTaskIds` 含該待辦、`adjustmentPaymentIds` = AM-04 回應） | API JSON |
| AM-06 | AC-2.1（O13 入口情境）、T8 | admin | `M-O13`（V1、V2 皆 `DONE`；CHARGE 1000、E2 `netPaid=1000`；1 筆 OPEN `SERVICE_DISPUTE`）：`ADMIN_OPEN`；填依據「平台查證後部分退款」、金額 `300`；送出並確認 | 確認框「…將結案」「調解退款 $ 300」；成功後 `admin-order-mediation-result`「已結案」「$ 300」 | E29 200 `COMPLETED`；`INSPECT` `SERVICE_DISPUTE` 待辦 `RESOLVED`（`ADMIN_MEDIATED`）；`ORDER_MEDIATED.payload.cancelledVisitIds=[]`；新增 `ADMIN_ADJUSTMENT` 300；E2 `netPaid=700` | 截圖 + API JSON |
| AM-07 | AC-2.2、T3、BR-7 | admin | `M-O17`：`ADMIN_OPEN`；依據「服務未開始，雙方同意取消並全額退款」、金額 `2000`；送出 | `admin-mediation-confirm-dialog-outcome`「依目前行程，送出後訂單將取消」；`-amount`「調解退款 $ 2,000」 | 無 E29 請求 | 截圖 |
| AM-08 | AC-2.2、T3、T5、T6、T7 | admin | 點 `-btn-confirm`；`INSPECT(M-O17)`；ownerA E2、E10、E19 | 結果區塊「已取消」「$ 2,000」 | E29 200 `status=CANCELLED`；E2 `cancellation.cancelledBy=ADMIN`、`reasonCode=ADMIN_MEDIATED`；`fulfill.visits` V1–V4 皆 `CANCELLED`；E19 `REJECTED`；E10 R `VOID`、新增 `ADMIN_ADJUSTMENT` 2000 `VERIFIED`；E2 `netPaid=0`；`ORDER_MEDIATED.payload.outcome=CANCELLED`、`cancelledVisitIds=[V1, V2]` | 截圖 + API JSON |
| AM-09 | AC-2.2 | admin | `M-O17N`：只填依據「服務未開始，雙方同意取消」，金額留空；送出 → 確認 | 確認框「…將取消」，`admin-mediation-confirm-dialog-amount` 數量 0 | E29 body 無 `adjustment`（或 `adjustment=null`）；200 `CANCELLED`、`adjustmentPaymentIds=[]`；E10 無 `ADMIN_ADJUSTMENT`；E2 `netPaid=2000`；`ORDER_MEDIATED.payload.adjustmentAmount` 為 null | 截圖 + API JSON |
| AM-10 | AC-2.3、EX-10 | admin | `ADMIN_OPEN(M-REF)` | 調解區塊有 `admin-mediation-refund-{R}-exported` 與 `admin-mediation-refund-{R}-not-exported`，文字含「退款 $ 500 是否已實際匯出？」；填依據後兩者皆未選時 `admin-mediation-btn-submit` disabled | — | 截圖 |
| AM-11 | AC-2.3、EX-10 | admin | API：E29 `{ basis: "測試", refundDecisions: [] }`（新 key）；再 E29 `{ basis: "測試", refundDecisions: [{ paymentId: 隨機 UUID, exported: true }] }`（新 key） | — | 兩次皆 400 `VALIDATION_FAILED`、`payload.field=refundDecisions`、`payload.paymentIds=[R]`（第二次：非本訂單 id 被忽略，仍缺 R）；`INSPECT(M-REF)` 資料不變（訂單 `DISPUTED`、R `SUBMITTED`、變更 `AWAITING_REFUND`、待辦 `OPEN`） | API JSON |
| AM-12 | AC-2.3、EX-12 | admin | UI 選 `admin-mediation-refund-{R}-exported`、金額 `1001`、依據「已匯出部分退款，另補退」；送出 → 確認 | `admin-mediation-error` 顯示「調解退款不得超過 $ 1,000」；調解區塊仍在 | 頁面 E29 422 `INVALID_ADJUSTMENT_AMOUNT`、`payload.maxAmount=1000`；`INSPECT` 資料不變 | 截圖 + API JSON |
| AM-13 | AC-2.3、T4、T5、T6、BR-10 | admin | 金額改 `1000`，送出 → 確認 | 結果區塊 `admin-order-mediation-result` 依序列出「$ 500（已匯出退款補登）」、「$ 1,000」（後者無加註） | E29 200 `COMPLETED`、`adjustmentPaymentIds` 長度 2（先補登、後手動）；E10 R `VOID`；新增兩筆 `ADMIN_ADJUSTMENT` `VERIFIED`：500（補登）、1000（手動）；E2 `netPaid=0`；E19 `REJECTED`；`ORDER_MEDIATED.payload.refundDecisions=[{paymentId: R, exported: true}]`、`adjustmentAmount=1000` | 截圖 + API JSON |
| AM-14 | AC-2.3、§4.6、M37 | ownerA | ownerA 開 `/owner/orders/{M-REF}`；E2 | `owner-order-detail-mediation-result` 內依序「$ 500（已匯出退款補登）」、「$ 1,000」 | E2 `mediation.adjustments` 依序 `[{amount: 500, source: EXPORTED_REFUND}, {amount: 1000, source: MANUAL}]`，`paymentId` 與 AM-13 `adjustmentPaymentIds` 同序 | 截圖 + API JSON |
| AM-15 | AC-2.4、EX-9 | admin | `ADMIN_OPEN(M-INP)`；填依據「測試」送出 → 確認 | 確認框「…將取消」（V1 為 `IN_PROGRESS`，無 `DONE` / `CLOSED_BY_SYSTEM`）；送出後 `admin-mediation-error` 顯示「仍有進行中的行程，請待行程結束後再調解」，調解區塊仍在、未重抓 E27 | 頁面 E29 409 `VISITS_NOT_FINISHED`、`payload.visitIds=[V1]`；`INSPECT(M-INP)` 資料不變（`DISPUTED`、V1 `IN_PROGRESS`、變更 `AWAITING_REFUND`、R `UNPAID`、待辦 `OPEN`、`orderLogs` 無新增） | 截圖 + API JSON |
| AM-16 | AC-2.5、EX-11 | admin | `ADMIN_OPEN(M-VAL)`；`admin-mediation-input-basis` 依序：留空、`　　`（全形空白）、`貓×501`；每次皆不填金額 | 三者 `admin-mediation-btn-submit` 皆 disabled | 無 E29 請求 | 截圖 ×3 |
| AM-17 | AC-2.5、EX-11 | admin | 依據填「測試」，`admin-mediation-input-amount` 依序 `0`、`1000000`、`1.5`、`-1` | 每次顯示 `admin-mediation-input-amount-error`「調解退款須為 1 至 999,999 的整數」，`admin-mediation-btn-submit` disabled | 無 E29 請求 | 截圖 ×4 |
| AM-18 | AC-2.5、EX-11 | admin | API（各新 key）：`{ basis: "" }`、`{ basis: "　" }`、`{ basis: 貓×501 }`、無 `basis` 鍵、`{ basis: "測試", adjustment: { amount: 0 } }`、`amount: 1000000`、`amount: 1.5` | — | 前四者 400 `VALIDATION_FAILED`、`payload.field=basis`；後三者 400、`payload.field=adjustment.amount`；每次後 `INSPECT(M-VAL)` 資料不變 | API JSON |
| AM-19 | AC-2.5 | admin | UI：依據 `貓×500`、金額 `1`；送出 → 確認 | 結果區塊「已結案」「$ 1」、依據 500 字全文 | E29 200 `COMPLETED`；`ORDER_MEDIATED.payload.basis` 長度 500 code point | 截圖 + API JSON |
| AM-20 | AC-2.6、EX-8 | admin、admin2 | 另建 `M-O15'`（同 `M-O15`）；admin、admin2 各自 `ADMIN_OPEN`；admin UI 調解（金額 500、依據「ADMIN-1 調解」）成功；admin2 在舊畫面填金額 `300`、依據「ADMIN-2 調解」送出 → 確認 | admin2 的 `admin-mediation-error` 顯示「此訂單已不在爭議處理中，請重新整理」，之後頁面重抓 E27：調解區塊消失但 `admin-mediation-error` 仍保留、`order-status-badge` `data-status=COMPLETED`、`admin-order-mediation-result` 顯示 ADMIN-1 的內容（$ 500） | admin2 的 E29 409 `ORDER_STATE_CONFLICT`、`payload.currentStatus=COMPLETED`；`INSPECT` `ORDER_MEDIATED` 恰 1 筆（`basis=ADMIN-1 調解`）、`ADMIN_ADJUSTMENT` 恰 1 筆 500 | 截圖 + API JSON |
| AM-21 | AC-2.6 | admin、admin2 | 另建 `M-O15''`；admin 與 admin2 以 `Promise.all` 各送 E29（不同 key，金額 500 / 300） | — | 先記錄兩方狀態碼與 code 再斷言。恰一方 200 `COMPLETED`；另一方 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`），或依 SD-ORDER E29 錯誤順序（鎖等待逾時先於狀態檢查）得 409 `ORDER_BUSY`（PRD-020 EX-14）。若為後者，斷言回應 `Retry-After` 為 `1`，等該秒數後以**同一把** `Idempotency-Key` 重送一次（等同前端 EX-14 自動重試），得 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`）；`ORDER_MEDIATED` 恰 1 筆、`ADMIN_ADJUSTMENT` 恰 1 筆且金額等於勝方送出值。嚴格並行（兩方同時取鎖）的 `ORDER_STATE_CONFLICT` 由 `MediationConcurrencyIntegrationTest` 驗 | API JSON |
| AM-22 | AC-2.7、EX-11 | admin | `M-IDEM`：API E29 不帶 `Idempotency-Key`（body `{ basis: "冪等測試", adjustment: { amount: 500 } }`） | — | 400 `VALIDATION_FAILED`、`payload.field=Idempotency-Key`；`INSPECT` 資料不變 | API JSON |
| AM-23 | AC-2.7、BR-16、EX-15 | admin | 以 key K 送同一 body 兩次（第二次在第一次回應後） | — | 兩次皆 200、body 完全相同（含 `adjustmentPaymentIds`）；`INSPECT` `ADMIN_ADJUSTMENT` 1 筆、`ORDER_MEDIATED` 1 筆、`ORDER_MEDIATED` 通知 2 筆（每方 1） | API JSON |
| AM-24 | AC-2.7、EX-16 | admin | 以 key K 送 `adjustment.amount=400`（其餘同） | — | 422 `IDEMPOTENCY_KEY_REUSED`；`INSPECT` 與 AM-23 後相同 | API JSON |
| AM-25 | AC-2.8、EX-13 | sitterA、admin | `M-RACE`：`Promise.all` 同時送 sitterA F3 開始 V2 與 admin E29（`basis=競爭測試`、無金額）；重複 3 次（每次新 `M-RACE`），記錄勝方 | — | 每次恰一方成功：保母勝 → F3 200（V2 `IN_PROGRESS`）、E29 409 `VISITS_NOT_FINISHED`（`visitIds=[V2]`）、訂單仍 `DISPUTED`；ADMIN 勝 → E29 200 `COMPLETED`、V2 `CANCELLED`、F3 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`）；兩者不同時成功。輸家若因勝方持鎖超過 `lock_timeout` 先得 409 `ORDER_BUSY`（PRD-020 EX-14），斷言回應 `Retry-After` 為 `1`，等該秒數後以同一把 `Idempotency-Key` 重送一次，再依上述勝方分支斷言；證據記錄首輪兩方狀態碼與是否重送 | API JSON |
| AM-26 | AC-2.8 | admin、sitterA | `M-SEQ`：admin E29 先完成（200 `COMPLETED`）；之後 sitterA 開 `/sitter/orders/{M-SEQ}` 行程並 API F3 開始 V2 | 保母頁無開始 V2 的入口 | F3 409 `ORDER_STATE_CONFLICT`、`payload.currentStatus=COMPLETED`；`INSPECT` V2 `CANCELLED` | 截圖 + API JSON |

> 「保母先取得鎖 → 調解 409」的確定性版本即 AM-15（行程已 `IN_PROGRESS` 後調解）。

### 2.6 調解結果呈現與通知（AC-3.1 ~ AC-3.4、AC-3.6、AC-3.7）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AR-01 | AC-3.1、BR-13 | — | 接 AM-05（尚未呼叫任何 C11）：`INSPECT(M-O15).notifications`；C11 對 ownerA、對 sitterA 各一次；再 `INSPECT`；NT1 對 ownerA（`recipientRole=OWNER`）、sitterA（`SITTER`） | — | AM-04 新增 `ORDER_MEDIATED` 恰 2 筆（ownerA、sitterA 各 1）、`category=ORDER_AFFAIR`、`mandatory=false`；C11 前 sitterA 那筆 `emailStatus=PENDING`（應寄送）；C11 後 sitterA 那筆 `SUPPRESSED_TEST`（測試網域，PRD-014 BR-22）、ownerA 那筆 `SKIPPED_PREFERENCE`（偏好關閉）；以「應寄 vs 偏好關閉」區分；NT1 兩人內容皆「平台已完成此訂單的調解，結果：已結案」 | API JSON |
| AR-02 | AC-3.1 | — | 接 AM-08：`INSPECT(M-O17)`；NT1 雙方 | — | `ORDER_MEDIATED` 2 筆，內容「平台已完成此訂單的調解，結果：已取消」 | API JSON |
| AR-03 | AC-3.2、BR-10、BR-14 | admin | `ADMIN_OPEN(M-SUP)`（補款 S 為 `SUBMITTED`，不出現 `admin-mediation-refund-{S}-*`）；填依據「補款爭議由雙方自行處理」送出 → 確認 | 確認框「…將結案」（V1 `DONE`）；成功後結果區塊「無調解退款」 | E29 200 `COMPLETED`、`adjustmentPaymentIds=[]`；E10 S `VOID`、無新 payment；E19 `REJECTED` | 截圖 + API JSON |
| AR-04 | AC-3.2、BR-14 | — | 接 AR-03（尚未呼叫 C11）：`INSPECT(M-SUP).notifications`；C11 對 ownerQ、sitterQ；再 `INSPECT`；NT1 雙方 | — | 新增 `ORDER_MEDIATED` 2 筆（`mandatory=false`，C11 後 `emailStatus=SKIPPED_PREFERENCE`）與 `SUPPLEMENT_VOIDED_BY_ADMIN` 2 筆（`mandatory=true`，C11 前 `PENDING`（應寄送，不可關閉）、C11 後 `SUPPRESSED_TEST`）；NT1 後者內容含「此筆補款由雙方自行處理」 | API JSON |
| AR-21 | AC-3.6 補充（CQ-17，不計入 AC 覆蓋）、BR-19 | ownerQ | 接 AR-04（`M-SUP` 已 `COMPLETED`）：ownerQ 以 OWNER token 呼叫 E19（MS，`SUP_SUB` 的純新增補款變更） | — | 200：`status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`allowedActions=[]`（純新增 `AWAITING_SUPPLEMENT` 被調解結束同樣回衍生欄位，PRD-020 §4.6 第 3 點） | API JSON |
| AR-24 | AC-3.7（補款，OWNER）；PRD-007 AC-1.1（調解作廢 `SUBMITTED` 補款，OWNER） | ownerQ | 接 AR-21：ownerQ `goto('/orders/{M-SUP}/modifications/{MS}')`，等 `modification-detail-diff` 可見；再定位補款 `payment-block-{S}` | `modification-detail-status` 符合 §2.6.1「調解結束」共用斷言；`modification-detail-diff` `toContainText('應補款 $ 500（未執行）')`、`not.toContainText('應退款')`，卡內含「$ 2,000」（新總額）與「$ 1,500」（已收淨額）；協商頁「無動作按鈕」共用斷言成立。補款區塊：頁面 `[data-testid^="payment-block-"]` 恰 1 個且為 S；`payment-block-{S}` 符合 §2.6.1「快照為 0」共用斷言（S 已 `VOID`，容器內不含 sitterQ 收款帳號的帳號與戶名） | 頁面 E19（MS）200：`status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`newTotalAmount=2000`、`netPaid=1500`、`diff=500`（議定值，調解不改，SD-ORDER E19）、`payment.paymentId` = S；頁面 E10（OWNER token）S：`purpose=SUPPLEMENT`、`status=VOID`、有 `voidedAt`、不含 `accountSnapshot` 欄位（`not.toHaveProperty`） | 截圖 ×2（金額卡斷言通過後；補款區塊斷言通過後） + API JSON |
| AR-25 | AC-3.7（補款，SITTER）；PRD-007 AC-1.1（調解作廢 `SUBMITTED` 補款，SITTER） | sitterQ | 接 AR-24：sitterQ `goto('/orders/{M-SUP}/modifications/{MS}')`；再定位補款 `payment-block-{S}` | 同 AR-24（含補款區塊「快照為 0」） | 同 AR-24（以 SITTER token 由頁面發出；E10 S 不含 `accountSnapshot` 欄位） | 截圖 ×2（同 AR-24 時機） + API JSON |
| AR-33 | PRD-007 AC-2.7（ADMIN 看調解作廢 `VOID` 補款與 `VERIFIED` INITIAL）、BR-2 | admin | 接 AR-25：`ADMIN_OPEN(M-SUP)`；捲到付款區定位 INITIAL `payment-block-{I}` 與補款 `payment-block-{S}` | I、S 兩容器皆符合 §2.6.1「快照四欄」共用斷言（sitterQ 的 `payoutAccount`；S 為 `VOID`、I 為 `VERIFIED`，訂單 `COMPLETED`、待辦 `RESOLVED`）；S 容器付款狀態「已作廢」；`admin-mediation-btn-submit`、`btn-admin-void` 數量 0 | 頁面 E27 200：`status=COMPLETED`、`allowedActions=[]`；`payments` 中 S `purpose=SUPPLEMENT`、`status=VOID`、`accountSnapshot` 四欄，I `purpose=INITIAL`、`status=VERIFIED`、`accountSnapshot` 四欄；同一筆 S 對 ownerQ / sitterQ 不含 `accountSnapshot`（AR-24 / AR-25 對照） | 截圖（付款區兩容器斷言通過後） + API JSON |
| AR-05 | AC-3.3、BR-15 | ownerA、sitterA | 接 AM-05：ownerA 開 `/owner/orders/{M-O15}`；sitterA 開 `/sitter/orders/{M-O15}`；雙方 E2 | `owner-order-detail-mediation-result` 與 `sitter-order-detail-mediation-result` 皆含標題「平台調解結果」、結果「已結案」、調解時間 = E2 `mediation.mediatedAt` 換算 Asia/Taipei `YYYY-MM-DD HH:mm`、「$ 500」（無加註）、依據「雙方同意退還第二天費用」；區塊內 `button` 數量 0；頁面其餘依 PRD-009 `COMPLETED` 列，無 `owner-order-detail-btn-modify`、`owner-order-detail-btn-report-issue`、付款操作按鈕 | 雙方 E2 `mediation` 完全相同：`outcome=COMPLETED`、`basis=雙方同意退還第二天費用`、`adjustments=[{paymentId, amount: 500, source: MANUAL}]`；`mediatedAt` = E2 `completedAt` | 截圖 ×2 + API JSON |
| AR-06 | AC-3.3 | ownerA、sitterA | `O-O11`：雙方開訂單頁；E2 | `owner-order-detail-mediation-result`、`sitter-order-detail-mediation-result` 數量 0 | E2 不含 `mediation` 鍵 | 截圖 + API JSON |
| AR-07 | AC-3.4、BR-15 | ownerA、sitterA | 接 AM-09：雙方開 `M-O17N` 訂單頁；E2 | 飼主 `owner-order-detail-cancel-result` 顯示「平台調解後取消」；保母 `sitter-order-detail-cancel-result` 顯示「平台調解後取消」；雙方調解結果區塊「已取消」「無調解退款」、依據「服務未開始，雙方同意取消」全文；調解時間 = `mediatedAt` 換算 | E2 `cancellation.reasonCode=ADMIN_MEDIATED`；`mediation.outcome=CANCELLED`、`adjustments=[]`、`mediatedAt` = `cancellation.cancelledAt` | 截圖 ×2 + API JSON |
| AR-08 | AC-3.4 | admin | `ADMIN_OPEN(M-O17N)` | `admin-order-mediation-result` 內容與 AR-07 相同；`admin-mediation-btn-submit`、`btn-admin-void` 數量 0 | E27 `mediation` 與 E2 相同；`allowedActions=[]` | 截圖 + API JSON |

#### 2.6.1 調解結束的變更顯示（AC-3.6、AC-3.7）

> AR-09 ~ AR-19 為新建的一個 journey test（`M-END`，自己 provision ownerA / sitterA / admin，可獨立重跑）；AR-22 接在同 test 的 AR-09 之後、AR-10 之前，AR-23 接在 AR-13 之後（同一 ADMIN 頁）；AR-20 併入既有造出 `M-O17N` 並執行 AM-09 / AR-07 / AR-08 的 test（§5 Q-12）；AR-24、AR-25 併入「§2.6 補款爭議調解與通知」test 的 AR-21 之後，AR-33 接在 AR-25 之後；AR-26 ~ AR-30 為新建的一個 journey test（`M-REJ`、`M-SET`，自己 provision ownerA / sitterA）；AR-31 接在造出 `M-O17N` 的 test 內 AR-20 之後、AR-08 之前，AR-32 接在 AR-08 之後（PRD-009 §9.1 TS-020 列：「在造出 `M-O17N` 的 test 內」斷言）。共用斷言：
> - 「調解結束」狀態元素：`toHaveText('平台調解結束')`、`data-status="REJECTED"`、`data-ended-reason="ADMIN_MEDIATED"`、`data-tone="neutral"`；說明元素 `toHaveText('已取消的行程維持取消，款項以平台調解結果為準')`。
> - 「一般拒絕」狀態元素：`toHaveText('已拒絕')`、`data-status="REJECTED"`、`data-tone="danger"`、無 `data-ended-reason` 屬性（`getAttribute` 為 null）；該筆說明元素數量 0。
> - 不斷言 computed color（SD-ORDER §9.2、CQ-15）。「`endedReason` 鍵不存在」以 `expect(obj).not.toHaveProperty('endedReason')` 斷言（SD-ORDER §6.1 null 不輸出，PRD-020 CQ-18）。
> - 協商頁「無動作按鈕」：`[data-testid^="modification-btn-"]`、`modification-input-reject-reason`、`payment-dispute-btn-submit`、`payment-refund-dispute-link`、`proof-submit-btn`、`btn-verify-payment`、`btn-reject-payment` 數量皆 0。
> - 「差額加註」（PRD-020 AC-3.7、SD-ORDER §9.2「協商頁差額加註」）：`modification-detail-diff` `toContainText('應退款 $ 500（未執行）')`（補款為 `'應補款 $ 500（未執行）'`；全形括號、與金額間無空白；`$` 後為 U+00A0，`toContainText` 會正規化為空白）。「差額不加註」：`modification-detail-diff` `toContainText('應退款 $ 500')` 且 `not.toContainText('（未執行）')`。
> - 「退款提示為 0」（PRD-007 AC-1.2、SD-ORDER §9.2「退款帳號提示」E2E 斷言前提）：先 `expect(payment-block-{paymentId}).toBeVisible()`，再斷言其內 `payment-refund-account-hint` 數量 0，且其內 `getByText('退款帳號請與飼主自行聯繫')`、`getByText('請將退款帳號提供給保母')` 數量皆 0。區塊不可見即判失敗，不得以「數量 0」放行。飼主訂單詳情在訂單 `COMPLETED` 時不渲染付款區塊（SD-ORDER §9.1），故 `M-END` 調解後飼主視角只在協商頁驗。
> - 「快照為 0」（PRD-007 BR-2 / AC-1.1、SD-ORDER E10 快照可見規則，M41；適用 CHARGE `VERIFIED` / `VOID` 對飼主 / 保母）：先 `expect(payment-block-{paymentId}).toBeVisible()`，再斷言其內 `payment-account-snapshot` 數量 0；API 該筆以 `expect(p).not.toHaveProperty('accountSnapshot')` 斷言（回應省略欄位，不是 JSON `null`；不得用 `toBeNull()`），`amount`、`status` 照常存在。區塊不可見即判失敗。
> - 「快照四欄」（ADMIN，PRD-007 AC-2.7）：先斷言 `payment-block-{paymentId}` 可見，其內 `payment-account-snapshot` 含該保母 `sitter-setup` 送出的 `payoutAccount` 四值（銀行代碼、分行、帳號、戶名），區塊內無 `input`、無編輯按鈕；API 該筆 `accountSnapshot` 四欄與 `payoutAccount` 相同。
> - 「服務期間」（PRD-009 BR-27、SD-ORDER E2 / E27「服務期間口徑」，M41）：以 `admin-order-service-period`（ADMIN 頁）、`owner-order-detail-service-period`、`sitter-order-detail-service-period`（詳情頁）的值元素 `toHaveText` 比對；格式依 SD-FRONTEND-SPEC §6.4.2（同日只顯示一個日期、不同日「{首日} ~ {末日}」）。有有效行程（`≠ CANCELLED`）→ 有效行程首末日；無有效行程 → 原預約（BOOKING）首末日；API `firstServiceDate` / `lastServiceDate` 皆存在且不為 null。
> - 截圖一律在該步所有畫面斷言通過、且目標列 / 狀態元素已 `scrollIntoViewIfNeeded` 之後拍攝。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AR-09 | AC-3.6（Given）、PRD-016 AC-2.6 | ownerA、sitterA | 依 §1.3 造 `M-END`；每個子程序後記錄回應；調解前以 ownerA 呼叫 E18、E19（M0）、E19（M1）作基準 | — | `OWNER_REJ`：E17 201 `REQUESTED`、`initiatedBy=OWNER`；E21 200 `status=REJECTED`、`endedAt` 有值。`REFUND_WAIT`：M1 E17 201、E23 200 `status=AWAITING_REFUND`。E24 200 `status=DISPUTED`。基準：E18 恰 2 筆、依 `createdAt` 倒序為 M1、M0；M0 `status=REJECTED`、無 `endedReason` 鍵；M1 `status=AWAITING_REFUND`、無 `endedReason` 鍵；E19（M0）`rejectReason=當週無法服務`、`allowedActions=[]`、無 `endedReason` 鍵；`INSPECT` `status=DISPUTED`、`fulfill.visits` V1 `DONE` / V2 `PENDING` / V3 `CANCELLED`、`adminTasks` 1 筆 `MODIFICATION_PAYMENT_DISPUTE` `OPEN` | API JSON |
| AR-22 | AC-3.7（調解前）；PRD-007 AC-1.2（`UNPAID`，OWNER） | ownerA | 接 AR-09（尚未調解）：ownerA 以 API 呼叫 E19（M1），記下 `newTotalAmount`、`netPaid`、`diff`、`payment.paymentId`（= R）為調解前基準；`goto('/orders/{M-END}/modifications/{M1}')`，等 `modification-detail-diff` 可見 | 「差額不加註」共用斷言成立（「應退款 $ 500」）；`modification-detail-diff` 內含「$ 1,000」（新總額）與「$ 1,500」（已收淨額）；`modification-detail-status` `data-status="AWAITING_REFUND"`、無 `data-ended-reason`。退款區塊：`payment-block-{R}` 可見，其內 `payment-refund-account-hint` 數量 1、`toHaveText('請將退款帳號提供給保母')`，`getByText('退款帳號請與飼主自行聯繫')` 數量 0（訂單 `DISPUTED` 期間 `UNPAID` 退款照常顯示，SD-ORDER §9.2） | E19（M1）200：`status=AWAITING_REFUND`、`newTotalAmount=1000`、`netPaid=1500`、`diff=-500`、無 `endedReason` 鍵、`payment.paymentId` = `INSPECT.payments` 中 `purpose=MODIFICATION_REFUND` 那筆（`status=UNPAID`、`amount=500`） | 截圖（金額卡與退款區塊斷言通過後） + API JSON |
| AR-10 | AC-3.6（When）、T2、T4 | admin | 以 API 送 E29（新 `Idempotency-Key`，body `{ basis: "雙方同意退還第二天費用", adjustment: { amount: 500 } }`）；再 `INSPECT(M-END)` | — | E29 200 `status=COMPLETED`、`adjustmentPaymentIds` 長度 1；`INSPECT.fulfill.visits` V1 `DONE`、V2 `CANCELLED`、V3 仍 `CANCELLED`；`adminTasks` 該筆 `RESOLVED`、`resolution=ADMIN_MEDIATED`；`orderLogs` 新增 1 筆 `ORDER_MEDIATED`，`payload.rejectedModificationIds` 恰為 `[M1]`（不含 M0）。調解畫面流程已由 AM-01 ~ AM-04 覆蓋，本步只走 API | API JSON |
| AR-11 | AC-3.6、BR-19 | ownerA、sitterA、admin | 分別以 OWNER、SITTER、ADMIN token 呼叫 E19（M1）與 E19（M0），共 6 次 | — | 6 次皆 200。M1 三次皆 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`endedAt` 有值、`allowedActions=[]`、無 `rejectReason` 鍵（E29 不寫，SD-ORDER E19）；三方回應的 `status`、`endedReason`、`endedAt` 完全相同。M0 三次皆 `status=REJECTED`、無 `endedReason` 鍵、`rejectReason=當週無法服務`、`endedAt` 與 AR-09 E21 回應相同（調解未改動 M0） | API JSON |
| AR-12 | AC-3.6、BR-19 | ownerA、sitterA、admin | ownerA、sitterA、admin 各呼叫 E18；admin 呼叫 E27 | — | 三次 E18 皆恰 2 筆、順序 M1、M0；M1 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`；M0 `status=REJECTED`、無 `endedReason` 鍵；三方 E18 回應完全相同（SD-ORDER E18「OWNER、SITTER、ADMIN 回傳相同」）。E27 `modifications[]` 中 M1、M0 的 `status` / `endedReason` 與 E18 相同（M0 無 `endedReason` 鍵）；E27 `allowedActions=[]` | API JSON |
| AR-13 | AC-3.6、§4.6 第 3 點、CQ-16 | admin | `ADMIN_OPEN(M-END)`；捲到變更歷史區讀 M1、M0 兩列；截圖 1；點 `modification-history-item-{M1}` 本身，等 500 ms 後讀 URL；截圖 2 | `modification-history-item-{M1}`、`-{M0}` 皆可見。M1：`modification-history-status-{M1}` 符合「調解結束」共用斷言，列文字不含「已拒絕」；`modification-history-mediated-note-{M1}` 文字為共用說明。M0：`modification-history-status-{M0}` 符合「一般拒絕」共用斷言；`modification-history-mediated-note-{M0}` 數量 0。不可點：兩列各自 `locator('a[href]')` 數量 0、`evaluate(el => el.tagName)` 不為 `A`、`role` 屬性不為 `link` / `button`；點擊 M1 列後 URL 仍為 `/admin/orders/{M-END}`、`admin-order-detail` 仍可見 | 頁面 E27 200（同 AR-12 斷言）；點擊後無導向 `/orders/{M-END}/modifications/**` 的導覽，且無新的 E19 請求 | 截圖 ×2（截圖 1：兩列屬性斷言通過後；截圖 2：點擊 M1 列後 URL 未變） |
| AR-23 | PRD-007 AC-1.2（`VOID`、`ADMIN_ADJUSTMENT`，ADMIN）；PRD-007 AC-2.7（ADMIN 看 INITIAL `VERIFIED` 快照）；PRD-009 BR-27（有有效行程）、SD-ORDER CQ-59、PRD-020 CQ-21 | admin | 接 AR-13（admin 仍在 `/admin/orders/{M-END}`）：捲到付款區讀三筆 payment：INITIAL（I）、R、AR-10 `adjustmentPaymentIds[0]`（ADJ）；再讀頁首 `admin-order-service-period`（SD-ORDER §9.3，M41；§5 Q-14 已決） | I、R、ADJ 三筆各自「退款提示為 0」共用斷言成立（ADMIN 一律不渲染，SD-ORDER §9.2 真值表）；`admin-order-detail` 全頁 `payment-refund-account-hint` 數量 0。I 符合 §2.6.1「快照四欄」共用斷言（sitterA 的 `payoutAccount`；INITIAL `VERIFIED`、訂單 `COMPLETED`，ADMIN 不論狀態可讀）；R、ADJ 容器內 `payment-account-snapshot` 數量 0（REFUND 一律不顯示帳號）。§2.6.1「服務期間」共用斷言成立：`admin-order-service-period` `toHaveText` 為 V1 的 `serviceDate`（`YYYY-MM-DD`，單一日期）且不含「~」（調解後唯一有效行程為 V1；SD-FRONTEND-SPEC §6.4.2 同一天只顯示一個日期）。ADMIN 頁無協商頁金額卡，全頁不含「（未執行）」（CQ-21） | 頁面 E27 / E10 回應：R `purpose=MODIFICATION_REFUND`、`status=VOID`、不含 `accountSnapshot`；ADJ `purpose=ADMIN_ADJUSTMENT`、`method=ADMIN_ADJUSTMENT`、`status=VERIFIED`、`amount=500`、不含 `accountSnapshot`；I `purpose=INITIAL`、`VERIFIED`、`accountSnapshot` 四欄。E27 `firstServiceDate` = `lastServiceDate` = F1 中 V1 的 `serviceDate`（PRD-009 BR-27、SD-ORDER「服務期間口徑」：有有效行程時取有效行程（`≠ CANCELLED`）最早 / 最晚日，不讀下單首日欄位；調解後 V2、V3 皆 `CANCELLED`，只剩 V1 `DONE`） | 截圖 ×2（付款區三筆斷言通過後；頁首服務期間斷言通過後） + API JSON |
| AR-14 | AC-3.6 | ownerA | ownerA 開 `/owner/orders/{M-END}`，捲到變更歷史區讀 M1、M0 兩列 | M1：`modification-history-status-{M1}` 符合「調解結束」共用斷言、列文字不含「已拒絕」；`modification-history-mediated-note-{M1}` 文字為共用說明。M0：`modification-history-status-{M0}` 符合「一般拒絕」共用斷言；`modification-history-mediated-note-{M0}` 數量 0 | 頁面 E18 回應同 AR-12 | 截圖（兩列斷言通過後） |
| AR-15 | AC-3.6、AC-3.7；PRD-007 AC-1.2（`VOID`，OWNER） | ownerA | 接 AR-14：點 `modification-history-item-{M1}` | URL 為 `/orders/{M-END}/modifications/{M1}`；`modification-detail-status` 符合「調解結束」共用斷言；`modification-detail-mediated-note` 文字為共用說明；協商頁「無動作按鈕」共用斷言成立。金額卡：「差額加註」共用斷言成立（「應退款 $ 500（未執行）」），`modification-detail-diff` 內仍含「$ 1,000」（新總額）與「$ 1,500」（已收淨額），與 AR-22 相同（不改為調解後淨額 1,000）。退款區塊：`payment-block-{R}` 符合「退款提示為 0」共用斷言（R 已 `VOID`）；協商頁只列該變更的 payment，`payment-block-{ADJ}` 數量 0 | 頁面發出 E19（M1），回應 `endedReason=ADMIN_MEDIATED`、`allowedActions=[]`，`newTotalAmount`、`netPaid`、`diff` 與 AR-22 基準相同（1000、1500、−500），`payment.paymentId` = R；E10 R `status=VOID` | 截圖 ×2（狀態與說明可見、按鈕計數斷言通過後；金額卡與退款區塊斷言通過後） |
| AR-16 | AC-3.6（對照組） | ownerA | `goBack` 回 `/owner/orders/{M-END}`（等 `modification-history-item-{M0}` 可見）；點 `modification-history-item-{M0}` | URL 為 `/orders/{M-END}/modifications/{M0}`；`modification-detail-status` 符合「一般拒絕」共用斷言；`modification-detail-mediated-note` 數量 0；協商頁「無動作按鈕」共用斷言成立（M0 為終態） | 頁面發出 E19（M0），回應無 `endedReason` 鍵 | 截圖（狀態斷言通過後） |
| AR-17 | AC-3.6；PRD-007 AC-1.2（`VOID`、`ADMIN_ADJUSTMENT`，SITTER） | sitterA | sitterA 開 `/sitter/orders/{M-END}`，同 AR-14；再捲到付款區讀 R、ADJ 兩筆 | 同 AR-14。付款區（保母訂單詳情在 `COMPLETED` 仍渲染付款區塊，SD-ORDER §9.1）：R、ADJ 各自「退款提示為 0」共用斷言成立 | 頁面 E18 回應同 AR-12；E10 R `VOID`、ADJ `ADMIN_ADJUSTMENT` `VERIFIED` | 截圖 ×2（兩列斷言通過後；付款區斷言通過後） |
| AR-18 | AC-3.6、AC-3.7；PRD-007 AC-1.2（`VOID`，SITTER） | sitterA | 接 AR-17：點 `modification-history-item-{M1}` | 同 AR-15（URL `/orders/{M-END}/modifications/{M1}`；「應退款 $ 500（未執行）」；`payment-block-{R}`「退款提示為 0」，保母文案「退款帳號請與飼主自行聯繫」亦數量 0） | 同 AR-15 | 截圖 ×2（同 AR-15 時機） |
| AR-19 | AC-3.6（對照組） | sitterA | `goBack`；點 `modification-history-item-{M0}` | 同 AR-16（URL `/orders/{M-END}/modifications/{M0}`） | 同 AR-16 | 截圖（同 AR-16 時機） |
| AR-20 | AC-3.6（O17）、T3、T4 | ownerA | 接 AR-07（`M-O17N` 已 `CANCELLED`、ownerA 已在 `/owner/orders/{M-O17N}`）：ownerA API 呼叫 E19（M2）；同一頁捲到變更歷史區讀 M2 列 | `modification-history-status-{M2}` 符合「調解結束」共用斷言、列文字不含「已拒絕」；`modification-history-mediated-note-{M2}` 文字為共用說明（減少 V3、V4 的變更，與 M1 同一句，CQ-17） | E19（M2）200：`status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`allowedActions=[]`、無 `rejectReason` 鍵 | 截圖（M2 列斷言通過後；與 AR-07 的取消結果截圖分開） + API JSON |
| AR-31 | PRD-009 AC-1.8、BR-27（無有效行程 → 原預約首末日）；PRD-007 AC-1.1（INITIAL `VERIFIED`，當事人） | ownerA、sitterA | 接 AR-20（`M-O17N` 已 `CANCELLED`，V1 ~ V4 皆 `CANCELLED`；ownerA 已在 `/owner/orders/{M-O17N}`）：ownerA 讀服務期間並捲到付款區定位 INITIAL `payment-block-{I}`；sitterA 開 `/sitter/orders/{M-O17N}`，同樣讀服務期間與 `payment-block-{I}` | 兩頁 §2.6.1「服務期間」共用斷言成立：`owner-order-detail-service-period`、`sitter-order-detail-service-period` 皆 `toHaveText('{D+3} ~ {D+6}')`（原預約首末日；不是「—」、不是單一日期）；兩頁 `payment-block-{I}` 皆符合「快照為 0」共用斷言（訂單 `CANCELLED` 仍渲染付款區塊，SD-ORDER §9.1 只在 `COMPLETED` 不渲染） | ownerA、sitterA 各自 E2：`status=CANCELLED`、`firstServiceDate` = D+3、`lastServiceDate` = D+6（皆存在、不為 null）、`visits=[]`；`INSPECT.fulfill.visits` 4 筆皆 `CANCELLED`；ownerA、sitterA 各自 E10 I：`status=VERIFIED`、`amount=2000`、不含 `accountSnapshot` 欄位 | 截圖 ×2（各頁服務期間與付款區斷言通過後） + API JSON |
| AR-32 | PRD-009 BR-27（ADMIN 頁，PRD-020 §4.3 跨卡）、SD-ORDER CQ-59（不同日格式）；PRD-007 AC-2.7（ADMIN 結案後 `VERIFIED` 快照） | admin | 接 AR-08（admin 已在 `/admin/orders/{M-O17N}`）：讀頁首服務期間；捲到付款區定位 INITIAL `payment-block-{I}` | `admin-order-service-period` `toHaveText('{D+3} ~ {D+6}')`（與 AR-31 相同）；`[data-testid^="admin-order-visit-"]` 數量 0（E27 `visits[]` 不列 `CANCELLED`，SD-ORDER §11.4）；`payment-block-{I}` 符合 §2.6.1「快照四欄」共用斷言（sitterA 的 `payoutAccount`；同一筆對當事人為 0，AR-31） | 頁面 E27 200：`status=CANCELLED`、`firstServiceDate` = D+3、`lastServiceDate` = D+6（不為 null）、`visits=[]`；`payments` 中 I `status=VERIFIED`、`accountSnapshot` 四欄 | 截圖 ×2（頁首服務期間斷言通過後；付款區斷言通過後） + API JSON |

#### 2.6.2 差額加註對照組（AC-3.7）

> 兩筆對照變更各用獨立訂單（`M-REJ`、`M-SET`），不加入 `M-END`（AR-12 斷言 E18 恰 2 筆）；兩單皆無爭議、不調解。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AR-26 | AC-3.7（對照組 1 Given）、PRD-016 AC-1.3、PRD-023 AC-1.6 | ownerA、sitterA | 依 §1.3 造 `M-REJ`；每個子程序後記錄回應；ownerA 以 API 呼叫 E19（M3） | — | sitterA E17 201：`status=QUOTED`、`initiatedBy=SITTER`；ownerA E21 200：`status=REJECTED`；E19（M3）200：`status=REJECTED`、無 `endedReason` 鍵（`expect(obj).not.toHaveProperty('endedReason')`）、`diff=-500`、`newTotalAmount=1000`、`netPaid=1500`、`allowedActions=[]`；`INSPECT(M-REJ)` `status=CONFIRMED`、`fulfill.visits` V3 `PENDING`、`payments` 只有 INITIAL 一筆 | API JSON |
| AR-27 | AC-3.7（對照組 1，OWNER） | ownerA | ownerA `goto('/orders/{M-REJ}/modifications/{M3}')` | `modification-detail-status` 符合 §2.6.1「一般拒絕」共用斷言；`modification-detail-mediated-note` 數量 0；「差額不加註」共用斷言成立（「應退款 $ 500」、不含「（未執行）」） | 頁面 E19（M3）同 AR-26 | 截圖（金額卡斷言通過後） |
| AR-28 | AC-3.7（對照組 1，SITTER） | sitterA | sitterA `goto('/orders/{M-REJ}/modifications/{M3}')` | 同 AR-27 | 同 AR-27（SITTER token） | 截圖（同 AR-27 時機） |
| AR-29 | AC-3.7（對照組 2 Given）、PRD-023 AC-1.3 → AC-3.1 | ownerA、sitterA | 依 §1.3 造 `M-SET`；ownerA 以 API 呼叫 E19（M4）、E10 | — | `REFUND_WAIT` E23 200 `status=AWAITING_REFUND`；`REFUND_SUB` E11 成功（2xx，R `SUBMITTED`）；`REFUND_SETTLE` E14 200；E19（M4）200：`status=SETTLED`、無 `endedReason` 鍵、`diff=-500`、`newTotalAmount=1000`、`netPaid=1500`、`payment.paymentId` = R；E10 R `purpose=MODIFICATION_REFUND`、`status=VERIFIED`；E2 `status=CONFIRMED` | API JSON |
| AR-30 | AC-3.7（對照組 2）；PRD-007 AC-1.2（`VERIFIED`，OWNER） | ownerA | ownerA `goto('/orders/{M-SET}/modifications/{M4}')` | `modification-detail-status` `data-status="SETTLED"`、無 `data-ended-reason`；`modification-detail-mediated-note` 數量 0；`modification-detail-result-message`「變更已完成」（SD-ORDER §9.1，退款方向）；「差額不加註」共用斷言成立；`payment-block-{R}` 符合「退款提示為 0」共用斷言（`VERIFIED` 不顯示） | 頁面 E19（M4）同 AR-29 | 截圖（金額卡與退款區塊斷言通過後） |

### 2.7 模組（mock 後端，`frontend/e2e/admin-dashboard-ui.spec.ts`）

> 以 `mockDemoSession(page, <ADMIN 或 OWNER 角色>)`（SD-FRONTEND-SPEC §4.1）進站，所有 `/api/**` 皆以 `page.route` mock，`afterEach` 呼叫 `assertNoUnmockedApi`。mock 回應格式依 SD-ORDER §6.1 / §6.3。截圖前先斷言業務內容已渲染。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| AU-01 | AC-1.3 | admin | mock E28 `status=OPEN` 回 T-A（`INITIAL_PAYMENT_UNVERIFIED`、`createdAt=2026-12-01T02:00:00Z`）、T-B（`SERVICE_DISPUTE`、2026-12-02T02:00:00Z）、T-C（`MODIFICATION_PAYMENT_DISPUTE`、2026-12-03T02:00:00Z）；`status=RESOLVED` 回 T-D（`resolution=ADMIN_VOIDED`）；開 `/admin/tasks` | 依序 `admin-task-item-{T-A}`、`-{T-B}`、`-{T-C}`，類型「首次付款待核對」「服務爭議」「款項爭議」；T-A 建立時間「2026-12-01 10:00」；無 T-D | 頁面 E28 請求 `status=OPEN`、`size=20` | 截圖 |
| AU-02 | AC-1.3 | admin | 點 `admin-tasks-tab-resolved` | 只有 `admin-task-item-{T-D}`，含「平台已作廢」；另 mock 三筆 `SITTER_VERIFIED` / `SITTER_REJECTED` / `ADMIN_MEDIATED` 時分別顯示「保母已確認」「保母已駁回」「平台已調解」 | 請求 `status=RESOLVED` | 截圖 |
| AU-03 | AC-1.3、BR-3 | admin | mock E28 兩種 `status` 皆回空 `content` | 「待處理」顯示 `admin-tasks-empty`「目前沒有待辦」；切「已處理」顯示 `admin-tasks-empty`「目前沒有已處理的待辦」；兩者 `admin-tasks-page-indicator`、`admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page` 數量 0 | — | 截圖 ×2 |
| AU-04 | AC-2.1、AC-2.2、BR-7 | admin | mock E27（`DISPUTED`、`allowedActions=["MEDIATE"]`）三種 `visits[]`：(a) 只有 `CLOSED_BY_SYSTEM` + `PENDING`、(b) 只有 `PENDING`（E27 `visits[]` 不含 `CANCELLED`，SD-ORDER §11.4）、(c) `DONE`；各自填依據送出 | (a)、(c) `admin-mediation-confirm-dialog-outcome`「…將結案」；(b)「…將取消」；按 `-btn-cancel` 後確認框關閉 | 全程 E29 呼叫次數 0 | 截圖 ×6（每種 `visits[]` 確認框開啟時 1 張、按取消後 1 張） |
| AU-05 | CQ-54、BR-15 | owner | mock E2：`COMPLETED`、`mediation` 有 `outcome`、`mediatedAt`、`adjustments`，**不含** `basis` 鍵；開 `/owner/orders/{id}` | `owner-order-detail-mediation-result` 依據處顯示「（未記錄）」 | — | 截圖 |
| AU-06 | EX-18 | admin | mock E27（含 submission）、E13 回 503 `STORAGE_UNAVAILABLE` | 憑證圖片位置顯示「憑證圖片暫時無法載入，請稍後再試」；`admin-order-detail` 其餘區塊與調解區塊照常 | — | 截圖 |
| AU-07 | AC-1.7、EX-6 | admin | mock E27（O16 可作廢）；E16 回 409 `PAYMENT_STATE_CONFLICT`；作廢送出 | 該 payment 的 `payment-block-{paymentId}` 內 `payment-action-error`「此訂單目前不可作廢」；重抓 E27 後仍保留 | E27 被呼叫第 2 次 | 截圖 |
| AU-08 | EX-14 | admin | mock E29 連續兩次回 409 `ORDER_BUSY` + `Retry-After: 1`；調解送出 → 確認 | 第二次失敗後 `admin-mediation-error` 顯示「系統忙碌，請稍後再試」 | E29 恰 2 次、兩次 `Idempotency-Key` 相同；第二次距第一次 ≥ 1 秒 | 截圖 |
| AU-09 | EX-16 | admin | mock E29 第一次 409 `IDEMPOTENCY_IN_PROGRESS`、第二次 200；另一案例回 422 `IDEMPOTENCY_KEY_REUSED` | 前者 `admin-mediation-error` 數量 0、直接進入成功後狀態；後者 `admin-mediation-error` 顯示「請重新送出」，下次送出 `Idempotency-Key` 為新值 | 前者 E29 2 次同 key | 截圖 |
| AU-10 | AC-3.5、EX-19 | admin | mock E29 回 500 `INTERNAL_ERROR` | `admin-mediation-error`「系統錯誤，請稍後再試」；調解區塊仍在、不重抓 E27 | E27 只被呼叫 1 次 | 截圖 |
| AU-11 | EX-3 | admin | mock E29 回 403 `FORBIDDEN` | `admin-mediation-error`「無權限檢視此訂單」；`admin-order-detail` 仍在（寫入錯誤不改為載入錯誤畫面） | — | 截圖 |
| AU-12 | AC-3.7（「無差額」不加註，CQ-19） | owner | mock E19：`status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`diff=0`、`allowedActions=[]`、無 `payment`；協商頁其餘請求（E2 等，依頁面實際請求補齊，`assertNoUnmockedApi` 守護）一併 mock；開 `/orders/{id}/modifications/{mid}` | `modification-detail-status` 符合 §2.6.1「調解結束」共用斷言；`modification-detail-diff` `toContainText('無差額')` 且 `not.toContainText('（未執行）')` | — | 截圖 |

## 3. 權限與例外

> 越權一律用另一個真實帳號打 API（旅程 spec）。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| AE-01 | AC-1.2、EX-2（BOLA） | `M-REF` 前置後：ownerA 以 OWNER token 呼叫 E27（`M-REF`，本人訂單）、E28、E16（`O-ESC2` 的 INITIAL，須在 AV-06 之前、`reason=越權`）、E29（`M-REF`，`{ basis: "越權" }`），E16 / E29 帶新 key | 4 次皆 403 `ROLE_MISMATCH`；回應 JSON 只有 `code` / `message` / `payload` / `traceId`，不含 `status`、`payments`、`content` 等資料鍵；`INSPECT(M-REF)`、`INSPECT(O-ESC2)` 資料不變 |
| AE-02 | AC-1.2、EX-2 | 同 AE-01，以 sitterA（SITTER token） | 同 AE-01 |
| AE-03 | AC-1.2、EX-1 | 無 token 呼叫 E27、E28、E16、E29（同上 id） | 4 次皆 401 `UNAUTHENTICATED`；資料不變 |
| AE-04 | AC-1.2、EX-2 | ownerB（第三人）以 OWNER token 呼叫 E27（`M-REF`） | 403 `ROLE_MISMATCH`（角色檢查先於歸屬） |
| AE-05 | EX-3（E16 範圍外） | admin 對 `O-CONF` 的 INITIAL（`VERIFIED`、從未有待辦）呼叫 E16 | 403 `FORBIDDEN`；`INSPECT(O-CONF)` 不變 |
| AE-06 | EX-7 | `O-ESC2`（尚未處理時）：admin API E16 `reason=""`、`reason=貓×201`、不帶 `Idempotency-Key`（`reason=測試`） | 皆 400 `VALIDATION_FAILED`（`payload.field` 分別為 `reason`、`reason`、`Idempotency-Key`）；INITIAL 仍 `SUBMITTED`、待辦仍 `OPEN` |
| AE-07 | AC-1.8、EX-21 | `O-ESC-L`（sitterL FREE + 逾期鎖定）：admin UI 作廢；`M-L`：admin UI 調解（金額 500、依據「鎖定保母調解」） | E16 200、E29 200 `COMPLETED`；回應形狀與 AV-03 / AM-04（ULTIMATE 的 sitterA）相同；`INSPECT` 副作用相同（INITIAL `VOID`、待辦 `RESOLVED`；`ADMIN_ADJUSTMENT` 500、V2 `CANCELLED`）；全程無 403 `SUBSCRIPTION_LOCKED` / `PLAN_REQUIRED` |
| AE-08 | AC-1.8、EX-21 | `O-ESC-U`、`M-U`（sitterU 停權）同 AE-07 | 同 AE-07 |
| AE-09 | EX-9（缺漏防呆） | admin 對 `M-INP` 以 API 送 E29 並帶 `adjustment.amount=999999` | 409 `VISITS_NOT_FINISHED`（行程檢查先於金額上限 422） |
| AE-10 | EX-8 | 接 AM-13（`M-REF` 已 `COMPLETED`）：admin 以新 key 送 E29 含 `refundDecisions=[{paymentId: R, exported: true}]` | 409 `ORDER_STATE_CONFLICT`、`currentStatus=COMPLETED`；`ADMIN_ADJUSTMENT` 仍 2 筆 |

## 4. 不在 E2E 覆蓋的項目

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.1「以 WebAuthn 登入成功後進入 `/admin/tasks`」的真實 WebAuthn 儀式 | ADMIN 只能 WebAuthn 登入，正式站測試 ADMIN 無已註冊憑證，註冊需一次性註冊連結（NFR-003 CQ-11，agent 不經手明文）；Playwright 虛擬驗證器需後端配合（§5 Q-1） | AN-01 以「已登入 ADMIN 開 `/` → `/admin/tasks`」替代；登入後導向的路由邏輯由前端元件測試覆蓋；真實儀式手動驗證：使用者以自己的 ADMIN 帳號在桌機瀏覽器以 WebAuthn 登入，確認落地 `/admin/tasks` |
| AC-1.7 兩種確定性分支（保母先取鎖 → ADMIN 409；兩位 ADMIN 已通過授權後 → 409） | 正式站無法控制鎖的交錯；AV-07 / AV-08 只接受「恰一方成功」 | `AdminVoidConcurrencyIntegrationTest`（`@MockitoSpyBean OrderLockService` + `CountDownLatch`）；畫面文案 AU-07 |
| AC-2.6、AC-2.8 的嚴格並行（同時取鎖） | 同上；AM-20 / AM-26 以依序版本確定性驗證，AM-21 / AM-25 接受任一勝方（輸家 `ORDER_BUSY` 時同 key 重送一次） | `MediationConcurrencyIntegrationTest` |
| AC-3.5、EX-19（通知 outbox 寫入失敗整筆回滾） | 正式站無法注入例外 | `MediationIntegrationTest`（`@MockitoSpyBean NotificationService`）；畫面文案 AU-10 |
| EX-14（`ORDER_BUSY` 鎖等待逾時）的確定性驗證 | 正式站無法控制持鎖時間：一筆成功的 E29 本身可能持鎖超過 `lock_timeout` 3 秒（e2e-cycle 20261227-0001 實測輸家 409 `ORDER_BUSY`），但不保證每次發生，故 AM-21 / AM-25 只接受「`ORDER_BUSY` → 同 key 重送一次」分支，不斷言必定出現 | `OrderLockServiceTest`、`LockFreshnessIntegrationTest`；前端自動重試 AU-08 |
| EX-16 `IDEMPOTENCY_IN_PROGRESS` | 無法在正式站讓同 key 停在處理中 | §10.2 冪等共通必測（`MediationIntegrationTest`）；前端 AU-09 |
| EX-18（E13 簽名失敗） | 正式站無法注入 GCS 故障 | `PaymentQueryIntegrationTest`；畫面 AU-06 |
| EX-20（Resend 寄信失敗）、真實 Email 內容 | Resend 為測試模式，只能寄給專案擁有者信箱；測試帳號收件者不呼叫 Resend（`SUPPRESSED_TEST`） | SD-NOTIFY 投遞整合測試；手動驗證：以專案擁有者信箱建立一組非測試網域的 OWNER / SITTER，走一次 O14 → 調解，人工確認收到「平台已完成此訂單的調解，結果：已結案」 |
| CQ-54 舊資料（payload `basis` 為 null / 缺鍵 → 退回 `adjustment_basis` → 「（未記錄）」）的後端退回邏輯 | 現行 E29 一律寫 `basis`，正式站無法造出舊格式 log；無 test-data 端點可寫舊 payload | `OrderDetailMediationIntegrationTest`（`"basis": null` 與缺鍵兩案例）；畫面 AU-05 |
| M37 同一 `created_at` 時 `EXPORTED_REFUND` 先於 `MANUAL`、再依 `id` | 正式站時鐘無法讓兩筆同時間；AM-13 / AM-14 只驗一般順序 | `OrderDetailMediationIntegrationTest`（刻意讓 `MANUAL` UUID 較小） |
| `mediatedAt` 精確等於 `completed_at` / `cancelled_at`（而非 log `created_at`）的毫秒差 | E2E 只比對 E2 同次回應的兩欄（AR-05、AR-07） | `OrderDetailMediationIntegrationTest` |
| AC-1.3 固定時間 2026-12-01T02:00:00Z 與空狀態 | E28 為全站清單、無法改 `created_at`、無法保證為空 | AU-01 ~ AU-03（mock）；`AdminTaskListIntegrationTest` |
| E29 過渡相容（只帶 `adjustment.basis` 當 `basis`，M35 / M36） | 過渡行為，M36 後移除；不屬 PRD-020 AC | `MediationIntegrationTest` |
| AC-3.6「非紅字拒絕樣式」的實際色碼 | SD-ORDER §9.2（CQ-15）規定 E2E 只斷言 `data-tone` / `data-ended-reason`，不斷言 computed color | AR-13 ~ AR-20 斷言屬性；`statusTone.ts` 前端單元測試覆蓋 `neutral` / `danger` 對映；人工目視可看 AR-13 / AR-14 截圖 |
| `endedReason` 推導的其他組合：`WITHDRAWN` / `EXPIRED`、SYSTEM 退款變更 | E2E 只取 AC-3.6 / AC-3.7 規定的 M0 / M1 / M2 / MS 與 AC-3.7 對照組 M3（飼主拒絕報價，PRD-023 T4，AR-26 ~ AR-28）/ M4（`SETTLED`，AR-29、AR-30）；其餘組合在正式站造單成本高且屬推導函式的分支 | SD-ORDER §3.3 `ModificationRequest` 衍生方法單元測試與 E18 / E19 / E27 整合測試（M39）；`setAgreedAt` 呼叫範圍由 ArchUnit 守護。純新增 `AWAITING_SUPPLEMENT` 被調解：API 面 AR-21、協商頁畫面 AR-24 / AR-25（2026-12-29 起） |
| AC-3.7「無差額」不加註（CQ-19）、`diff` 缺值顯示「—」 | 依 baseline §3.4 差額 0 於同意時直接 `SETTLED`，正式站造不出調解結束且差額 0 的變更 | AU-12（mock）；`modificationDraft.test.ts`（SD-ORDER §10.3，`diff` ∈ {−500, +500, 0, 缺值}） |
| AC-3.7 已匯出退款自動補登時仍「（未執行）」（CQ-20） | `M-END` 的 R 為 `UNPAID`，不走 `refundDecisions`；另造 `SUBMITTED` 退款 + 已匯出的調解只多驗同一前端函式 | `OrderDetailMediationIntegrationTest`（PRD-020 AC-3.7，E29 `exported=true` 後 E19 `netPaid` 仍 1500，SD-ORDER R7-1）；前端判斷不看 payment，由 `modificationDraft.test.ts` 覆蓋 |
| PRD-007 AC-1.2 飼主訂單詳情在 `COMPLETED` 訂單上的 `VOID` / `ADMIN_ADJUSTMENT` 不顯示 | 飼主訂單詳情 `COMPLETED` 不渲染付款區塊（SD-ORDER §9.1），數 0 會假陽性 | 飼主視角改在協商頁驗（AR-15）；O17（`CANCELLED`）飼主訂單詳情與真值表全組合由 TS-007 與 `refundAccountHint` 單元測試（SD-ORDER §10.3，48 組）覆蓋 |
| CQ-59 服務期間缺值「—」（資料異常，PRD-009 BR-27 非業務情境） | 正式流程 API 永不回 null（SD-ORDER「服務期間口徑」），E2E 造不出。同一天（AR-23）與不同日「{first} ~ {last}」（AR-31、AR-32，2027-01-01 起）已在旅程覆蓋 | `servicePeriod.test.ts`、`AdminOrderPage.test.tsx`（SD-ORDER §10.3）；`ServicePeriodIntegrationTest`（M41） |
| PRD-009 BR-27 其他組合（原首日行程被變更取消 → 首日改下一個有效行程日、`MODIFICATION` 新增行程不算原預約） | 屬 PRD-009 / TS-009 範圍；本 TS 只取 `M-END`（有有效行程）與 `M-O17N`（無有效行程）兩種自然資料 | TS-009；`ServicePeriodIntegrationTest`（SD-ORDER §10.3，M41） |
| PRD-007 AC-1.1 飼主在 `COMPLETED` 訂單詳情的 CHARGE 快照為 0（`M-END`、`M-SUP`） | 飼主訂單詳情 `COMPLETED` 不渲染付款區塊（SD-ORDER §9.1），數 0 會假陽性 | 飼主視角改在協商頁（AR-24）與 `CANCELLED` 的 `M-O17N` 訂單詳情（AR-31）驗；O16 / O8 / 補款逾時 / `VERIFIED` 各組合由 TS-007 P-03a ~ P-03e、P-07a 與 `PaymentQueryIntegrationTest`（M41）覆蓋 |

## 5. 已知限制 / 待釐清

| # | 問題 | 建議預設值 | 需要誰 |
|---|------|-----------|-------|
| Q-1 | ADMIN E2E session：PRD-000 AC-6 規定以密碼登入 ADMIN 一律 401、只能 WebAuthn；SD-ORDER §10.4 `provision-account` 只寫 `roles[]` 含 `ADMIN`，未定義測試 ADMIN 如何取得 session。主流程 2026-12-26 查證：現行 `frontend/e2e/journeys/helpers.ts` 的 `provisionAndLogin` 對 provision 出的 ADMIN 帳號走密碼登入取 token，TS-JOURNEY-04 J4-32 已以此方式在正式站通過，與 PRD-000 AC-6 衝突 | **暫用現行 helper，待 SD-IDENTITY（R2）決定**。選項 (a)：在 SD-IDENTITY / SD-ORDER §10.4 明文登記「僅 `@e2e-journey.test` 的 ADMIN 例外」，並由 `OrderIdentitySecurityTest` 守護非測試網域仍 401；選項 (b)：改用虛擬驗證器，新增 test-data 端點（例 `provision-account` 選項 `webauthnPublicKey`，或 `POST /api/internal/test-data/accounts/{userId}/webauthn-credential` 寫入虛擬驗證器公鑰），spec 以 Playwright CDP `WebAuthn.addVirtualAuthenticator` 登入，同時可在 E2E 驗 AC-1.1 前半 | 暫用現行 helper，待 SD-IDENTITY（R2）決定 |
| Q-2 | **已回寫 PRD-020 2026-12-26**。原問題：AC-2.1 的 Given「O13 進入、V2 `PENDING`」與 PRD-009 O13 前置（E26 要求有效行程全部結束）矛盾 | PRD-020 AC-2.1 現為 O14 進入（原 3 天 V1–V3，V1 `DONE`、減少 V3 的變更 `AWAITING_REFUND`、退款 `UNPAID` 500、OPEN `MODIFICATION_PAYMENT_DISPUTE`），Then 補變更 `REJECTED`、退款 `VOID`（T4、T5）、`total_amount` 與調解前相同；另加 O13 入口情境（V1、V2 `DONE`、CHARGE 1000、`SERVICE_DISPUTE`、調解退款 300 → `COMPLETED`、淨額 700）。本 TS `M-O15` / AM-01 ~ AM-05、`M-O13` / AM-06 已對齊 | 已決 |
| Q-3 | **已回寫 PRD-020 2026-12-26**。原問題：AC-2.2 範例金額（退款 800）以單價 500 造不出 | PRD-020 AC-2.2 現為 4 天 × 500、退款 `UNPAID` 1000；`M-O17` / `M-O17N` / AM-07 ~ AM-09 已對齊 | 已決 |
| Q-4 | **已回寫 SD-ORDER §9.3 2026-12-26** | 訂單狀態用共用 `order-status-badge`（帶 `data-status`，同頁唯一，已存在）；AV-03、AV-06、AV-08、AM-20 斷言 `data-status` | 已決 |
| Q-5 | **已回寫 SD-ORDER §9.3 2026-12-26**。原問題：`/admin/tasks` 翻頁元素未定義；E28 為全站清單，測試待辦可能不在第一頁 | `admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator`（「{page+1} / {totalPages}」；空清單不渲染；切換分頁回第 1 頁）；換頁請求中下一頁鈕可能未停用，spec 每次翻頁等頁碼更新；spec 仍先以 E28 API 找頁碼。AT-02、AT-04、AU-03 已對齊（已實作，M38） | 已決 |
| Q-6 | **已回寫 SD-ORDER §9.3 2026-12-26** | `sitter-order-detail-cancel-result`（已存在）；AR-07 已對齊 | 已決 |
| Q-7 | **已回寫 SD-ORDER §9.3 / §9.4 2026-12-26**。原問題：403 時是否渲染 `admin-order-detail`、錯誤顯示位置 | 載入錯誤 `admin-order-error`（403 / 404 不渲染 `admin-order-detail`、無重試鈕）→ AO-05、AO-06；調解錯誤 `admin-mediation-error`（`admin-order-detail` 內、調解區塊外，重抓後仍保留）→ AM-12、AM-15、AM-20、AU-08 ~ AU-11；作廢錯誤為 `payment-block-{paymentId}` 內 `payment-action-error`（重抓後仍保留）→ AV-06、AV-08、AU-07（待實作，M38） | 已決 |
| Q-8 | 待辦列、調解結果區塊內的子欄位（類型、訂單編號、建立時間、處理結果；結果、時間、金額列、依據）無子 testid | 維持以容器內文字斷言；若改版面造成誤判，再補 `admin-task-item-{taskId}-type` 等子 testid | 暫不需 |
| Q-9 | **已回寫 PRD-020 2026-12-26**。原問題：AC-3.1 / AC-3.2「Email 為待寄送」，測試帳號在 C11 後為 `SUPPRESSED_TEST`，不會停在待寄送 | PRD-020 AC-3.1 / AC-3.2 現為「應寄送（寫入時 `PENDING`，測試網域 C11 後 `SUPPRESSED_TEST`）vs `SKIPPED_PREFERENCE`」；AR-01、AR-04 已改為 C11 前斷言應寄者 `PENDING`、C11 後 `SUPPRESSED_TEST` 對 `SKIPPED_PREFERENCE` | 已決 |
| Q-10 | AN-02 `admin-nav-subscription` 的目的頁屬 SD-BILLING（PRD-012 仍 Draft，路由可能尚未存在） | 只斷言點擊後 URL 為 `/admin/subscription`，不斷言頁面內容；若路由未登記導致其他轉址，記為 PRD-012 缺口，不算本 TS 失敗 | e2e-author 執行時確認 |
| Q-11 | **已決（主流程 2026-12-27 已將 PRD-020 CQ-15 / CQ-18 標已決，依 SD-ORDER CQ-58）**。原問題：PRD-020 §10 CQ-15、CQ-18 仍標「待 SD 決定」，AC-3.6 原文寫「斷言方式依 SD-ORDER §9.1（CQ-15），寫 TS 前須定案」；SD-ORDER 已於 2026-12-27 核准定案（§9.2 屬性斷言、§9.3 testid、§6.1 null 不輸出），PRD 未回寫 | 本 TS 依 SD-ORDER 定案撰寫；建議主流程把 PRD-020 CQ-15 / CQ-18 標「已決（SD-ORDER 2026-12-27）」並註明 testid 實際為 `modification-history-mediated-note-{id}`（PRD CQ-15 建議值 `modification-history-item-{id}-mediated-note` 已依 SD 審查 R5-B1 改名）。屬同步實作細節，不改 AC 語意 | 主流程 |
| Q-12 | 已決（e2e-author 2026-12-27：`M-O17` 與 `M-O17N` 同一 test，AR-20 接在 AR-07 之後、AR-08 之前，採預設）。AR-20 併入哪個 test：本 TS 未開 spec，不知道 `M-O17` 與 `M-O17N` 是否同一 test | 預設併入執行 AR-07 的 test（該 test 已造出 `M-O17N`、ownerA 已在飼主訂單頁，零額外造單）；若 AR-07 不在同 test 或 timeout 吃緊，改接在 AM-08 / AR-02（`M-O17`）之後，兩者皆為 AC-2.2 的 O17 訂單，均符合 AC-3.6；步驟 ID 不變 | e2e-author |
| Q-13 | **已決（使用者 2026-12-27）**。原問題：AC-3.6 只要求 M1（減少，`AWAITING_REFUND`）與 M2；`AWAITING_SUPPLEMENT` 被調解（CQ-17「純新增也同一句」）沒有 E2E | 採建議：AR-04 後新增 AR-21，以 ownerQ（OWNER token）呼叫 E19（`M-SUP` 的 MS）斷言 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`allowedActions=[]`；記為 AC-3.6 補充，不計入 AC 覆蓋 | 已決 |
| Q-14 | **已決（2027-01-01，PRD-009 CQ-18、SD-ORDER §9.3 M41）**。原問題：ADMIN 訂單頁頁首「服務期間」無 testid，AR-23 只能以標籤文字定位 | SD-ORDER §9.3 已登記 `admin-order-service-period`（值 `span`，不含標籤文字；另有 `owner-order-detail-service-period`、`sitter-order-detail-service-period`）；AR-23、AR-31、AR-32 改用 testid | 已決 |
| Q-15 | **已決（2027-01-01，改依 PRD-009 BR-27、SD-ORDER E2 / E27「服務期間口徑」M41）**。原問題：AR-23 預期 E27 `firstServiceDate` = `lastServiceDate` = V1 的依據。原答案「`firstServiceDate` 取 `orders.first_service_date`（下單首日、不重算）」已被取代 | 首末一律取有效行程（`≠ CANCELLED`）最早 / 最晚日，有有效行程時不讀下單首日欄位；無有效行程時退回原預約（BOOKING）首末日，API 不為 null。AR-23 期望不變（`M-END` 調解後唯一有效行程為 V1）；新增 AR-31 / AR-32 驗 `M-O17N` 調解取消全部行程後顯示原預約首末日 D+3 ~ D+6 | 已決 |
| Q-16 | 使用者交辦「Q-14 / Q-15（ADMIN 看已 `VERIFIED` / `VOID` 付款仍看得到快照）」，但本 TS 原 Q-14 / Q-15 內容為服務期間，無快照議題 | 依 PRD-009 §9.1 把 Q-14 / Q-15 標已決；ADMIN 看 `VERIFIED` / `VOID` 快照改以步驟覆蓋：AR-23（`M-END` INITIAL `VERIFIED`）、AR-32（`M-O17N` INITIAL `VERIFIED`、訂單 `CANCELLED`）、AR-33（`M-SUP` 調解作廢 `VOID` 補款）；AO-01 既有 INITIAL `VERIFIED` 四欄斷言不變 | 主流程確認 |

需要後端配合的前置（彙整）：

1. Q-1 ADMIN session：暫用現行 `provisionAndLogin`（密碼登入測試 ADMIN），待 SD-IDENTITY（R2）決定明文登記測試網域例外或改虛擬驗證器（後者需新 test-data 端點）。
2. 第二個 ADMIN 帳號：`provision-account roles=[ADMIN]` 呼叫兩次即可，SD-ORDER §10.4 已支援。
3. FREE + 鎖定、停權保母：`sitter-setup` 的 `tier`、`subscriptionExpiresAt`、`suspended` upsert，已支援。
4. `DISPUTED` + `SUBMITTED` 退款、`IN_PROGRESS` 行程：以真流程 + FT1 / FT2 / `SHIFT` 造出，已支援；不需新 provision 參數。
5. 通知 `emailStatus` 與內容：`INSPECT.notifications`、C11 `?recipientUserId=`、NT1，已支援。
6. testid 補登：Q-4 ~ Q-7 **已回寫 SD-ORDER §9.3 / §9.4 2026-12-26**。`order-status-badge`、`sitter-order-detail-cancel-result` 已存在；`admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator`、`admin-order-error`、`admin-mediation-error`、`payment-action-error` 已由 SD-ORDER M38 於 /e2e-write TS-020 實作（2026-12-26）。
7. AC-3.6（AR-09 ~ AR-21）：不需新 provision 參數或新 internal 端點。`M-END` 以真 API（E17 / E21 / E23 / E24 / E29）+ FT1 造出；`modification-history-status-{id}`、`modification-history-mediated-note-{id}`、`modification-detail-status` 的 `data-tone` / `data-ended-reason`、`modification-detail-mediated-note` 與 E18 / E19 / E27 `endedReason` 依 SD-ORDER M39 標為已實作，須在 /e2e-write 前確認 M39 已部署至正式站（branch `feature/sd-order-m39-mediation-ended-reason` 尚未合併 / 部署時，AR-09 ~ AR-20 會失敗）。`cleanup-e2e-journeys` 已涵蓋 `modification_requests`，無新資料型態。
8. AC-3.7 與 PRD-007 AC-1.2（AR-22 ~ AR-30、AR-15 / AR-17 / AR-18 修改、AU-12）：不需新 provision 參數或新 internal 端點。`M-REJ`、`M-SET` 以真 API（E17 / E21 / E23 / E11 / E14）造出；`payment-refund-account-hint`、協商頁「（未執行）」加註、ADMIN 服務期間格式屬 SD-ORDER M40（純前端），/e2e-write 前須確認 M40 已部署至正式站（2026-12-29 時 M40 僅在 branch `feature/sd-order-m40-refund-hint-mediated-diff`，未合併 / 部署時 AR-15、AR-17、AR-18、AR-22 ~ AR-25、AR-30 會失敗；AR-27、AR-28 為不加註對照組，M40 前也會通過，不能用來證明 M40 已部署）。
9. PRD-007 BR-2 快照可見規則與 PRD-009 BR-27 服務期間（AR-23 ~ AR-25 修改、AR-31 ~ AR-33 新增）：不需新 provision 參數或新 internal 端點（`M-END`、`M-SUP`、`M-O17N` 皆沿用既有造單）。依賴 SD-ORDER M41（後端 E10 / E27 快照判斷、E2 / E27 服務期間口徑；前端三個服務期間 testid），2027-01-01 時 M41 只在 branch `feature/sd-order-m41-service-period-snapshot-visibility`（實作 3e6cd90），/e2e-cycle 前須合併並部署，否則 AR-24 / AR-25（E10 仍回 `accountSnapshot`）、AR-31 / AR-32（E2 `lastServiceDate` 為 null 或末日錯誤、testid 不存在）會失敗。AR-23 的 V1 期望在 M41 前後相同，不能用來證明 M41 已部署。

## 6. 本測試發現並修復的真實 bug

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-26 | 依 PRD-020（Approved 2026-12-25）全文重寫：旅程 §2.1–§2.6 + §3（AN 5、AT 7、AO 6、AV 8、AM 26、AR 8、AE 10，共 70 步）、mock §2.7（AU 11 步）；PRD-020 21 條 AC 全數有步驟；舊「內部信用指標」情境移出至 PRD-029 / TS-029；列 Q-1 ~ Q-10 待釐清；狀態 In Review | PRD-020 改寫（CQ-1、CQ-11 ~ 14）；SD-ORDER Approved 2026-12-25（§1.10、§9、M35、M37） |
| 2026-12-26 | 同步 PRD-020 與 SD-ORDER 回寫（步驟數不變，旅程 70 + mock 11）：§5 Q-2、Q-3、Q-9 標已回寫 PRD-020，Q-4 ~ Q-7 標已回寫 SD-ORDER §9.3 / §9.4，Q-1 改「暫用現行 `provisionAndLogin`，待 SD-IDENTITY（R2）決定」；`M-O15` 前置補 O14 進入描述、AM-05 補 T4 / T5、AM-06 補 O13 情境前置（CHARGE 1000、淨額 1000）；AR-01 / AR-04 補 C11 前應寄者 `PENDING`；AT-06 以 `size=51` 為邊界；testid 改 SD 登記值：`order-status-badge` `data-status`（AV-03、AV-06、AV-08、AM-20）、`admin-tasks-btn-prev-page` / `-next-page` / `-page-indicator`（AT-02、AT-04、AU-03）、`sitter-order-detail-cancel-result`（AR-07）、`admin-order-error` 與 `admin-order-detail` 數量 0（AO-05、AO-06）、`admin-mediation-error`（AM-12、AM-15、AM-20、AU-08 ~ AU-11）、`payment-action-error`（AV-06、AV-08、AU-07）；待實作 testid 由 SD-ORDER M38 實作。狀態維持 In Review | 使用者 2026-12-26 決定；PRD-020、SD-ORDER 回寫 |
| 2026-12-26 | 狀態 In Review → Approved；對應 PRD-020、SD-ORDER 同批再核准 | 使用者 2026-12-26「核准 PRD-020、SD-ORDER、TS-020」 |
| 2026-12-26 | AT-02（狀態 Approved → In Review）：待辦列訂單斷言由「含該 `orderId`」改為「含『訂單 {`orderId` 前 8 碼大寫}』」，完整 `orderId` 由 AT-03 / AT-05 URL 驗；同步 SD-ORDER §9.1。§6 前置第 6 點 M38 testid 標已實作 | `/e2e-write TS-020` 發現畫面只顯示前 8 碼；使用者 2026-12-26 決定改 TS / SD 配合畫面 |
| 2026-12-26 | 狀態 In Review → Approved；SD-ORDER 同批再核准 | 使用者 2026-12-26「核准 SD-ORDER、TS-020」 |
| 2026-12-27 | 狀態 Approved → In Review。AM-01：E27 `visits` 改為恰 V1 `DONE`、V2 `PENDING`（V3 依 SD-ORDER §11.4 不列入），另驗 `admin-order-visit-{V3}` 數量 0、`INSPECT.fulfill.visits` V3 `CANCELLED`；AM-21 / AM-25：輸家可能依 SD-ORDER E29 錯誤順序得 409 `ORDER_BUSY`（PRD-020 EX-14），以同一把 key 等 1 秒重送一次後再斷言，AM-21 斷言前先記錄兩方狀態碼；§4 EX-14 列刪除「正式站無法持鎖 3 秒」錯誤前提；AN-02 `admin-nav-sitters` 只認轉址後 `/admin/trust-scores`，落地頁與 goBack 分開截圖；AU-04 (b) 改為只有 `PENDING`（貼近 E27 契約）。步驟數不變（旅程 70 + mock 11） | `.e2e-runs/20261227-0001/triage.md` F1 / F2 與證據稽核；使用者 2026-12-26/27 決定「照建議，修 TS-020 和 spec」，F1 維持 ADMIN 頁不列已取消行程（不改產品） |
| 2026-12-27 | 狀態 In Review → Approved | 使用者 2026-12-27「核准 TS-020」 |
| 2026-12-27 | 狀態 Approved → In Review。AO-01：行程列改為 `admin-order-visit-{V1}`、`-{V2}` 可見且 `admin-order-visit-{V3}` 數量 0，E27 `visits` 的 `visitId` 集合恰為 V1、V2（SD-ORDER §11.4；原文要求 V3 列存在，與 AM-01 同一矛盾，spec 走訪 E27 回傳值造成假陽性）；全文複查無其他步驟假設 E27 / ADMIN 頁列出 `CANCELLED` 行程（其餘 `CANCELLED` 行程斷言皆走 `INSPECT.fulfill.visits`）。AV-02：`貓×201` 停用獨立截圖（截圖 ×4）；AU-04：確認框預估文案與按取消分開截圖（截圖 ×6）；AM-21 / AM-25：`ORDER_BUSY` 時斷言 `Retry-After=1` 並依該秒數等待後重送。步驟數不變（旅程 70 + mock 11） | `.e2e-runs/20261227-0347/acceptance.md` A1 ~ A4；使用者 2026-12-27 決定 A1 改 TS 配合現行（E27 不列 `CANCELLED`，不改產品）、A2 ~ A4 修正 |
| 2026-12-27 | 狀態 In Review → Approved（e2e-cycle 第 2 輪 A1~A4 修正後） | 使用者 2026-12-27「核准 TS-020」 |
| 2026-12-27 | 狀態 Approved → In Review。新增 §2.6.1 AR-09 ~ AR-20（12 步，PRD-020 AC-3.6）：新訂單 `M-END`（與 `M-O15` 同條件，另加 M0 = 飼主發起、保母以「當週無法服務」拒絕）；API 調解後以 OWNER / SITTER / ADMIN token 驗 E19、E18、E27 `modifications[]`（M1 `endedReason=ADMIN_MEDIATED`、M0 無 `endedReason` 鍵）；三方訂單頁變更歷史列「平台調解結束」、說明文字、`data-status` / `data-ended-reason` / `data-tone`（對照組 `danger`）；ADMIN 列不可點（無 `a[href]`、非 `a`、點擊不導向）；飼主 / 保母協商頁唯讀明細與 M0 對照；AR-20 以 `M-O17N` 驗 M2（OWNER E19 + 飼主歷史列）。§0 端點補 E17、E21 / E23、E24；§1.2 新增 `OWNER_REJ`；§1.3 新增 `M-END`、`M-O17N` 註記 M2；§4 補色碼與 `endedReason` 其他組合的覆蓋歸屬；§5 新增 Q-11 ~ Q-13；前置第 7 點。另依使用者決定（Q-13）於 AR-04 後新增 AR-21：ownerQ 以 OWNER token 呼叫 E19（`M-SUP` 純新增補款變更 MS）斷言 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`allowedActions=[]`，記為 AC-3.6 補充、不計入 AC 覆蓋；§1.3 `M-SUP` 註記 MS；Q-11 標已決（主流程已將 PRD-020 CQ-15 / CQ-18 標已決，依 SD-ORDER CQ-58）、Q-13 標已決，Q-12 留給 e2e-author。步驟數：旅程 70 → 83、mock 11，共 94 步；新增步驟自動化狀態 ⬜ 待 /e2e-write | PRD-020 2026-12-27 新增 AC-3.6、BR-19、§4.6 第 3 點（使用者核准）；SD-ORDER M39（§3.3、§6.3 E18 / E19 / E27、§9.1 ~ §9.3、CQ-58）2026-12-27 核准；使用者 2026-12-27 決定 Q-13 採建議 |
| 2026-12-27 | 狀態 In Review → Approved（AC-3.6 AR-09 ~ AR-21，共 94 步） | 使用者 2026-12-27「核准 TS-020」 |
| 2026-12-27 | /e2e-write：AR-09 ~ AR-21 已寫入 journey spec；Q-12 依 spec 實況標已決（採預設），步驟與斷言不變 | e2e-author |
| 2026-12-29 | 狀態 Approved → In Review。依 PRD-020 AC-3.7 / BR-19 / CQ-19 ~ CQ-21、PRD-007 AC-1.2、SD-ORDER M40（§9.2「協商頁差額加註」「退款帳號提示」與 E2E 斷言前提、§9.3、CQ-59）回寫：修改 AR-15、AR-18（`modification-detail-diff`「應退款 $ 500（未執行）」、新總額 / 已收淨額與調解前相同、`payment-block-{R}` 可見後 `payment-refund-account-hint` 數量 0、協商頁無 ADJ block）、AR-17（保母訂單詳情 R / ADJ 提示 0）；新增 AR-22（調解前 M1 協商頁不加註、飼主 `UNPAID` 提示 1）、AR-23（ADMIN 訂單頁 I / R / ADJ 提示 0、服務期間同一天單日期）、AR-24 / AR-25（MS 飼主 / 保母「應補款 $ 500（未執行）」）、§2.6.2 AR-26 ~ AR-30（對照組 `M-REJ` 飼主拒絕報價、`M-SET` `SETTLED`，各自獨立訂單，不動 `M-END`）、AU-12（mock「無差額」不加註）；§1.2 新增 `SITTER_QUOTE_REJ`、`REFUND_SETTLE`；§1.3 新增 `M-REJ`、`M-SET`，`M-END` / `M-SUP` 補議定金額；§2.6.1 新增「差額加註」「退款提示為 0」共用斷言；§4 補 4 列、改 1 列；§5 新增 Q-14、Q-15；前置第 8 點。步驟數：旅程 83 → 92、mock 11 → 12，共 94 → 104；修改與新增步驟自動化狀態 ⬜ 待 /e2e-write | PRD-020 2026-12-28 再核准（AC-3.7）、PRD-007 2026-12-29 再核准（AC-1.2）、SD-ORDER 2026-12-29 核准（M40）；PRD-020 §9.2 / PRD-007 §9.1 TS-020 回寫列 |
| 2026-12-29 | 狀態 In Review → Approved | 使用者 2026-12-29「核准 TS-007、TS-020、TS-023、TS-JOURNEY-04」 |
| 2027-01-01 | 自動化狀態回寫（M40 正式站驗收）；狀態不變 | 2027-01-01 /e2e-cycle：deploy run 52561173640（main 7c96b49）489 passed / 2 failed（ENAMETOOLONG，TEST_BUG，PR #66 修 evidence.ts）/ 1 skipped；第 2 輪 local（main 33188b5）2 / 2 passed；e2e-acceptance ACCEPT_WITH_GAPS |
| 2027-01-01 | 狀態 Approved → In Review。依 PRD-007 BR-2 / AC-1.1 / AC-2.7（CHARGE 快照當事人限 `UNPAID` / `SUBMITTED`，`VERIFIED` / `VOID` 回應不含 `accountSnapshot`；ADMIN 不論狀態四欄）、PRD-009 BR-27 / AC-1.8（服務期間取有效行程首末、無有效行程退回原預約首末日）與 SD-ORDER M41 回寫（PRD-007 §9.1、PRD-009 §9.1 TS-020 列）：§2.6.1 新增「快照為 0」「快照四欄」「服務期間」共用斷言；修改 AR-23（改用 `admin-order-service-period`、依 BR-27 說明期望、I 快照四欄、R / ADJ 無快照）、AR-24 / AR-25（協商頁補款 S `VOID` 快照為 0、E10 不含 `accountSnapshot`）；新增 AR-31（`M-O17N` 飼主 / 保母服務期間 = 原預約 D+3 ~ D+6、INITIAL 快照為 0）、AR-32（`M-O17N` ADMIN 服務期間 = 原預約、INITIAL 快照四欄）、AR-33（`M-SUP` ADMIN 看 `VOID` 補款與 INITIAL 四欄）；§1.3 `M-O17N` / `M-END` / `M-SUP` 用途；§4 改 1 列、補 2 列；§5 Q-14、Q-15 標已決，新增 Q-16；前置第 9 點。步驟數：旅程 92 → 95、mock 12，共 104 → 107；修改與新增 6 步 ⬜ 未自動化 | PRD-007 BR-2 / PRD-009 BR-27 / SD-ORDER M41（PRD-007、PRD-009、DOMAIN-BASELINE 2027-01-01 核准 8d24b38；SD-ORDER M41 2027-01-01 核准 98fce02、實作 3e6cd90） |
| 2027-01-01 | 狀態 In Review → Approved（M41 回寫） | 使用者 2027-01-01「核准 TS-009、TS-007、TS-020」 |
| 2027-01-01 | 自動化狀態回寫（/e2e-write M41）；狀態不變 | /e2e-write：`journeys/admin-dashboard.spec.ts` 修改 AR-23、AR-24、AR-25，新增 AR-31、AR-32（「§2.5 O17 調解取消」test）、AR-33（「§2.6 補款爭議調解與通知」test）；6 / 6 步對應；共用斷言「快照為 0」「快照四欄」「服務期間」以 `e2e/support/paymentAssertions.ts` 實作；e2e:lint、tsc 通過，mock spec 11 / 11 本機綠燈；待 M41 部署後 /e2e-cycle 驗收 |
| 2027-01-02 | 自動化狀態回寫（M41 正式站驗收）；狀態不變 | 2027-01-02 /e2e-cycle ci：deploy run 53138413566（main 8137bfb）513 passed / 0 failed / 0 flaky / 1 skipped（fixme，與 M41 無關）；e2e-acceptance ACCEPT（.e2e-runs/20270101-2329/acceptance.md） |
