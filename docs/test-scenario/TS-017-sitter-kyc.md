# TS-017: 保母實名認證與資格審查（KYC）

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 對應 PRD | PRD-017（Approved 2026-12-07）；前置資料與跨卡斷言另用到 PRD-005（E31 `bookability`、送單 403）、PRD-006（停權時報價 403）、PRD-008（停權不擋開始行程）、PRD-018（公開 / 隱藏設定）、PRD-003（AC-1.7 儲存方案）、PRD-001（角色切換）、PRD-014（通知偏好）、PRD-000（AC-3.7 帳號註銷，PRD-000 仍 Draft） |
| 對應 SD | SD-TRUST（Approved 2026-12-10：K1–K9、KT1–KT3、KC1–KC2、§9 testid、§10.3 佔位符對照、§10.4 待釐清答覆）；SD-SUPPLY（Approved 2026-12-10：SP1、SP5）；SD-ORDER E1、E2、E3、E6、E31、§10.4（`provision-account`、`sitter-setup`、`owner-setup`、`cleanup-e2e-journeys`）、C11（`?recipientUserId=` 為 SD-NOTIFY 過渡變更，隨 SD-TRUST 發布）；SD-FULFILL F1、F2、F3、FT1；SD-003（現行 `POST /api/sitter/plans`）；SD-001（`POST /api/auth/switch-role`）；SD-014 §4.1 站內通知清單（SD-NOTIFY 重建後以其契約為準）；SD-FRONTEND-SPEC §4（`btn-role-toggle`、testid 命名）、§4.1（mock 隔離） |
| 類型 | 旅程（打真後端）：提交、審核、停權、權限、冪等、併發、證件存取、排程刪除（§2.1–§2.4）；模組（mock 後端，`assertNoUnmockedApi`）：只驗單一畫面文案與前端錯誤處理（§2.5）；故障注入與秒級邊界由後端整合測試覆蓋（§4） |
| 自動化路徑 | `frontend/e2e/journeys/sitter-kyc.spec.ts`（§2.1、§2.2、§2.3 各一個獨立 test，KY-45 獨立 describe）；`frontend/e2e/journeys/sitter-kyc-retention.spec.ts`（§2.4）；`frontend/e2e/sitter-kyc-ui.spec.ts`（§2.5，mock） |
| 自動化狀態 | ✅ 已自動化（2026-12-10；2026-12-11 §2.1–§2.3 拆為 3 個獨立 test；mock spec 本機綠燈，journey spec 待 e2e-runner 對正式站執行） |

> 取代舊版 TS-017（依舊 AC-1 ~ AC-6、`gated` / `isOpen` / 「保母休息中」斷言，PRD-017 §9.1 X-6）。TS 只依 PRD-017、DOMAIN-BASELINE 與 Approved SD 撰寫，**未參考程式碼**。
> PRD-017 卡首規定以「AC-x.y-情境 n」逐列對應，本 TS 的 AC 欄照此寫法。
> 2026-12-10 起，原佔位符（`TID-*`、`S1`、`S2`、`RS`、`KC-EMAIL`）已依 SD-TRUST §10.3、SD-SUPPLY §10.3 換成定案 testid / 路徑；`K1`–`K9`、`KT1`–`KT3`、`KC1`–`KC2` 已是 SD-TRUST 的正式端點代號（與 SD-ORDER 的 E1、E31 同一用法），路徑見 §0.2、§0.3。

---

## 0. 共用約定

### 0.1 一般約定

| 項目 | 約定 |
|------|------|
| 帳號 | 一律 `{代號}-{runId}@e2e-journey.test`，以 `POST /api/internal/test-data/provision-account`（`roles[]`、`displayName`、`sitterProfile`）建立後走真實登入取 token（SD-ORDER §10.4） |
| 日期記號 | `D+n` = 今天 + n 天（Asia/Taipei），「今天」取 E31 回應 `serverTime` 換算，不用執行機時鐘；spec 開始時若 Asia/Taipei 在 23:50–00:10 之間則等到 00:10 後再跑（同 TS-005 §0） |
| 唯一字串 | 原因文字凡需「回應中不得出現」的斷言，一律在 AC 指定文字後不加任何後綴（AC 逐字斷言）；另以「全文搜尋回應 JSON 字串」判斷不含，不只比對單一欄位 |
| 「不含網址」 | 回應 JSON 字串不含 `http`、`X-Goog-` 子字串 |
| 空白 | 「空白」依 SD-GLOBAL-SPEC §2.7 `strip()`（含全形空白 U+3000） |
| 字數 | 一律以 Unicode code point 計（BR-5）；`🐱` 算 1 |
| 「回應一致」 | 比對 `code`、`message`、`payload` 全部鍵與值，排除 `traceId`、`timestamp` |
| 站內通知文案查法 | 通知 `type`、`mandatory`、`emailStatus`、`linkPath` 以 `KT1.notifications` 斷言；標題 / 內文 / 連結由收件者以自己的 token 呼叫站內通知清單 `N1` 核對 |
| `emailStatus` | 值域沿用 SD-ORDER §10.4：測試帳號應寄者為 `SUPPRESSED_TEST`、偏好關閉為 `SKIPPED_PREFERENCE`。**讀 `KT1.notifications[].emailStatus` 前，必須先對該收件者呼叫一次 C11 `POST /api/internal/cron/notifications/email-dispatch?recipientUserId={收件者 userId}`**（SD-TRUST §7.2、§10.2；未呼叫前為 `PENDING`） |
| 計數基準 | 「稽核 +n」「通知 +n」= 該步驟前後各讀一次 `KT1` 的差值，不依賴絕對值 |
| 前端重新編碼 | 經畫面上傳的檔案會依 SD-FRONTEND-SPEC §2.7 重新編碼（SD-TRUST §9.2），送出的 bytes ≠ fixture。需要比對 bytes 或冪等回放的步驟，一律用攔截到的 K1 request 原文，或改以 API 直接送 fixture（SD-TRUST §10.3） |

### 0.2 業務端點（SD-TRUST §6.2 定案）

| 代號 | 定案路徑 | 呼叫者 | 備註 |
|------|---------|-------|------|
| `K1` | `POST /api/sitter/kyc/submissions` | SITTER | multipart part `idCardFront`、`selfie`；標頭 `Idempotency-Key`；201 body `recordId`、`kycStatus`、`submittedAt` |
| `K2` | `GET /api/sitter/kyc/me` | SITTER | 不宣告任何 id 參數（多帶忽略）；回 `kycStatus`、`suspendReason`（只在 `SUSPENDED`）、`latestRecord`（`recordId`、`status`、`submittedAt`、`rejectReason`、`files.idCardFront.url` / `files.selfie.url`、`filesUrlExpiresAt`）；從未提交時 `latestRecord` **不輸出** |
| `K9` | `GET /api/sitter/kyc/summary` | SITTER | `kycStatus`、`rejectReason`（最新紀錄 `REJECTED` 時）、`suspendReason`（`SUSPENDED` 時）；不含網址。保母端每頁的 `AppHeader` 橫幅（`sitter-kyc-banner`）都會呼叫 |
| `K3` | `GET /api/admin/kyc/pending?page=&size=` | ADMIN | `content[].recordId` / `sitterId` / `email` / `fullName` / `submittedAt`、`page`、`size`（預設 20、上限 100）、`totalElements` |
| `K4` | `GET /api/admin/kyc/sitters/{sitterId}` | ADMIN | 只回最新一筆；`latestRecord.recordId` 即「取最新 recordId」 |
| `K5` | `POST /api/admin/kyc/records/{recordId}/approve` | ADMIN | 無 body；不收 `Idempotency-Key` |
| `K6` | `POST /api/admin/kyc/records/{recordId}/reject` | ADMIN | body `rejectReason` |
| `K7` | `POST /api/admin/kyc/sitters/{sitterId}/suspend` | ADMIN | body `suspendReason` |
| `K8` | `POST /api/admin/kyc/sitters/{sitterId}/unsuspend` | ADMIN | body `unsuspendReason`（欄位名定案） |
| `SP1` | `GET /api/sitter/profile`（SD-SUPPLY） | SITTER | 原 `S2`；讀 `visibility`（`PUBLIC` / `HIDDEN`） |
| `SP5` | `GET /api/sitters/{sitterId}/profile`（SD-SUPPLY） | 任何人 | 公開檔案（KY-24） |
| 方案新增 | `POST /api/sitter/plans`、清單 `GET /api/sitter/plans`（SD-003 現行；PRD-003 尚未重建） | SITTER | 原 `S1` |
| 角色切換 | `POST /api/auth/switch-role`（SD-001，body `targetRole`） | 雙角色帳號 | 原 `RS`；畫面 `btn-role-toggle` |
| `N1` | SD-NOTIFY 發布後：資料斷言改用 NT1 `GET /api/internal/test-data/notifications?recipientUserId=&recipientRole=`（`X-Internal-Secret`；`content[].title` / `content` / `linkPath` / `type`）；畫面與收件者本人可見性改用 NA3 `GET /api/notifications/groups/platform/items`（KYC 通知無對象，歸「平台通知」）、飼主停權通知用 NA2 `GET /api/notifications/groups/{保母 userId}/items` | NT1：spec（內部端點）；NA2 / NA3：收件者本人 | SD-NOTIFY §6.3、§6.6（Approved 2026-12-12）；舊 `GET /api/notifications?role=` 平鋪列表已移除（新後端 404），欄位 `linkUrl` 改 `linkPath` |
| E1、E2、E3、E6、E31 | 送單、訂單詳情、飼主訂單列表、報價、預約頁 context | — | SD-ORDER §6.3 |
| F1、F2、F3 | 行程列表、行程詳情、開始行程 | — | SD-FULFILL §6.3 |

**已刪除的舊端點**（SD-TRUST §6.2；帶有效 token 一律 404 `NOT_FOUND`、無 token 401）：`PUT/GET /api/sitter/kyc/open`、`POST /api/sitter/kyc`、`GET /api/sitter/kyc/status`、`GET /api/sitter/kyc/media/{mediaType}`、`GET /api/admin/kyc/{recordId}`、`GET /api/admin/kyc/{sitterId}/media/{mediaType}`、`POST /api/admin/kyc/{recordId}/review`、`POST /api/admin/sitters/{sitterId}/suspend`、`POST /api/admin/sitters/{sitterId}/unsuspend`。

### 0.3 內部測試端點（SD-TRUST §6.4；皆 `X-Internal-Secret`、只接受 `@e2e-journey.test` 帳號，否則 404）

| 代號 | 定案路徑 | 需要回傳 / 參數 |
|------|---------|---------------|
| `KT1` | `GET /api/internal/test-data/kyc/sitters/{sitterId}/inspect` | `sitterId`、`profileExists`、`kycStatus`、`suspendReason`、`accountClosedAt`；`records[]`（`recordId`、`status`、`submittedAt`、`supersededAt`、`filesDeletedAt`、`rejectReason`、`reviewerUserId`、`reviewedAt`、`objectKeys.idCardFront` / `objectKeys.selfie`、`detectedFormats.idCardFront` / `detectedFormats.selfie`），依 `submittedAt` 舊到新；`audits[]`（`action`、`operator`（userId 或 `SYSTEM`）、`recordId`、`beforeStatus`、`afterStatus`、`reason`、`deletionCause`、`createdAt`）；`storageObjects[]`（GCS list `kyc/{sitterId}/`）；`notifications[]`（`notificationId`、`type`、`recipientUserId`、`recipientRole`、`mandatory`、`emailStatus`、`linkPath`、`createdAt`）。不檢查帳號是否已註銷（KY-55） |
| `KT2` | `POST /api/internal/test-data/kyc/records/{recordId}/shift-time` | body `target`（`SUPERSEDED_AT` / `SUBMITTED_AT`）、`minutes`（負值 = 提前）；204；不寫稽核 |
| `KT3` | `POST /api/internal/test-data/accounts/{userId}/close` | SD-IDENTITY 擁有，SD-TRUST 本次發布過渡實作；204；有未結束訂單 → 400 `field=userId` |
| `KC1` | `POST /api/internal/cron/kyc/file-retention?sitterId=` | 回 `job`、`processed`、`skipped`、`failed`、`startedAt`、`finishedAt`；無 `sitterId`（排程自動觸發）時跳過測試帳號 |
| `KC2` | `POST /api/internal/cron/storage/kyc-orphans?sitterId=` | 回同 KC1 格式，`processed` = 刪除物件數；帶 `sitterId` 時不設 24 小時年齡門檻 |
| C11 | `POST /api/internal/cron/notifications/email-dispatch?recipientUserId=` | 原 `KC-EMAIL`；只處理該收件者的待寄通知，收件者非測試帳號 → 404 |
| `sitter-setup` | SD-ORDER §10.4 | `kycStatus`（`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED`，不建紀錄）、`suspended`（原因固定「E2E 測試停權」）；`emailPreferences` 需能關閉 PRD-014 **所有可關閉類別** = `ORDER_AFFAIR`、`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL`（SD-NOTIFY 擴充，§5 #6）；`ACCOUNT_AUTH` 由 DB 約束 `chk_pref_account_auth_locked` 鎖定為開、不可關（PRD-014 帳號安全類強制開啟），帶 `ACCOUNT_AUTH=false` 會 400 `VALIDATION_FAILED` `field=emailPreferences.ACCOUNT_AUTH`（未知類別為 `field=emailPreferences.{類別}`；SD-NOTIFY §6.6、§13.5 T-4 實作之後的行為，與 SD-NOTIFY 第一次發布同批；之前的舊後端為 `field=body`） |

**定案值**（SD-TRUST §10.3）

| 項目 | 值 |
|------|----|
| 稽核 `action` | 提交 `KYC_SUBMITTED`、核准 `KYC_APPROVED`、退件 `KYC_REJECTED`、停權 `SITTER_SUSPENDED`、解除停權 `SITTER_UNSUSPENDED`、刪除檔案 `KYC_FILES_DELETED` |
| `deletionCause` | 被取代逾期 `SUPERSEDED_EXPIRED`；帳號註銷 `ACCOUNT_CLOSED` |
| 通知 `type` | 核准 `KYC_APPROVED`；退件 `KYC_REJECTED`；停權（保母）`SITTER_SUSPENDED`；停權（飼主）`SITTER_SUSPENDED_OWNER`；解除 `SITTER_UNSUSPENDED` |
| 通知 `linkPath` | 保母四種 `/sitter/kyc`；飼主停權 `/owner/orders` |
| 通知標題（SD-TRUST §7.2） | 核准「實名認證已通過」；退件「實名認證未通過」；停權（保母）「帳號已暫停接受新預約」；停權（飼主）「保母暫停接受新預約」；解除「已恢復接受新預約」 |
| 錯誤碼 | `KYC_STATE_CONFLICT`（payload `currentStatus`）、`KYC_FILE_TYPE_UNSUPPORTED`（`field`）、`KYC_FILE_TOO_LARGE`（`field`、`maxBytes=5242880`）；EX-17 = 409 `ORDER_BUSY` + `Retry-After: 1` |
| 物件鍵 | `kyc/{sitterId}/{recordId}/id-card-front.{jpg 或 png}`、`kyc/{sitterId}/{recordId}/selfie.{jpg 或 png}` |

### 0.4 路由與 testid（SD-TRUST §9.1）

| 畫面 | 路由 | testid |
|------|------|--------|
| 保母端全頁橫幅 | — | `sitter-kyc-banner`（點擊導向 `/sitter/kyc`） |
| 保母 KYC 頁 | `/sitter/kyc` | `sitter-kyc-status-badge`、`sitter-kyc-reject-reason`、`sitter-kyc-collection-notice`、`sitter-kyc-form`、`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit`、`sitter-kyc-input-id-card-front-error`、`sitter-kyc-input-selfie-error`、`sitter-kyc-error`、`sitter-kyc-image-id-card-front`、`sitter-kyc-image-selfie`、`sitter-kyc-btn-reload` |
| ADMIN 待審清單 | `/admin/kyc` | `admin-kyc-pending-row-{sitterId}`、`admin-kyc-pending-row-{sitterId}-email`、`admin-kyc-pending-row-{sitterId}-full-name`、`admin-kyc-pending-row-{sitterId}-submitted-at`、`admin-kyc-pending-empty`、`admin-kyc-pending-btn-prev-page`、`admin-kyc-pending-btn-next-page`、`admin-kyc-lookup-input-sitter-id`、`admin-kyc-lookup-btn-submit` |
| ADMIN 保母認證詳情（審核 + 停權 / 解除合併） | `/admin/kyc/sitters/{sitterId}` | `admin-kyc-sitter-status-badge`、`admin-kyc-sitter-email`、`admin-kyc-sitter-full-name`、`admin-kyc-sitter-submitted-at`、`admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie`、`admin-kyc-sitter-reject-reason`、`admin-kyc-sitter-suspend-reason`、`admin-kyc-sitter-btn-approve`、`admin-kyc-sitter-input-reject-reason`、`admin-kyc-sitter-btn-reject`、`admin-kyc-sitter-input-suspend-reason`、`admin-kyc-sitter-btn-suspend`、`admin-kyc-sitter-input-unsuspend-reason`、`admin-kyc-sitter-btn-unsuspend`、`admin-kyc-sitter-input-reject-reason-error`、`admin-kyc-sitter-input-suspend-reason-error`、`admin-kyc-sitter-input-unsuspend-reason-error`、`admin-kyc-sitter-error`、`admin-kyc-sitter-btn-reload`、`admin-kyc-sitter-no-record` |
| 共用 | — | `btn-role-toggle`（SD-FRONTEND-SPEC §4） |

詳情頁動作區依 `kycStatus`：`PENDING_REVIEW` → 核准 / 退件；`VERIFIED` → 停權；`SUSPENDED` → 解除停權；其他無動作。

## 1. 前置資料

> 不寫死 UUID。每個 test 自己 provision、可獨立重跑。`PENDING_REVIEW` / `REJECTED` 一律走真實 `K1` / `K6` 造出（需要真紀錄與物件；`sitter-setup` 雖仍接受這兩值但不建紀錄，SD-TRUST 決策 13）；`VERIFIED` / `SUSPENDED` 只在步驟不需要紀錄時才用 `sitter-setup`（無紀錄的 `VERIFIED` 可停權 / 解除，SD-TRUST §3.3）。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `S-new` | SITTER | `roles=[SITTER]`；`sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30` | `UNVERIFIED`（預設，無 `kyc_standings` 列） |
| `S-nokey` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-ver` | SITTER | 同 `S-new`，`kycStatus=VERIFIED` | `VERIFIED`（無紀錄） |
| `S-sus` | SITTER | 同 `S-new`，`kycStatus=VERIFIED`、`suspended=true` | `SUSPENDED`（無紀錄） |
| `S-race` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-rej` | SITTER | 同 `S-new` | 經 `SUBMIT` + `REJECT` 造出（KY-08） |
| `S-file` | SITTER | 同 `S-new` | `UNVERIFIED`（只收錯誤請求） |
| `S-max` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-png` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-dual` | OWNER + SITTER | `roles=[OWNER, SITTER]`；`sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30` | `UNVERIFIED` |
| `S-noprof` | SITTER | `roles=[SITTER]`、`sitterProfile=false` | 無保母 profile |
| `S-lock` | SITTER | 同 `S-new`，`subscriptionExpiresAt=D-1` | `UNVERIFIED`、訂閱鎖定 |
| `S-A`、`S-B`、`S-C` | SITTER | 同 `S-new` | 待審清單用 |
| `S-ap` | SITTER | `sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30`、`profileVisible=true`、`payoutAccount` 四欄、`plans=[P1（單價 500、CAT）]`、`emailPreferences` 所有可關閉類別（`ORDER_AFFAIR`、`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL`）= 關，`ACCOUNT_AUTH` 不帶（DB 鎖定不可關，§0.3） | `UNVERIFIED` → 經 `SUBMIT` 成 `PENDING_REVIEW`；本月 0 張 `CONFIRMED`、無全域白名單 |
| `S-rj` | SITTER | 同 `S-ap` | 經 `SUBMIT` 成 `PENDING_REVIEW` |
| `S-sm` | SITTER | `displayName="小明"`；`sitter-setup`：`tier=PRO`、`subscriptionExpiresAt=D+30`、`profileVisible=true`（公開顯示名稱未儲存時以帳號名稱「小明」自動補上，SD-SUPPLY §10.2）、`payoutAccount` 四欄、`plans=[P1（單價 500、CAT）]`、`emailPreferences` 所有可關閉類別（`ORDER_AFFAIR`、`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL`）= 關，`ACCOUNT_AUTH` 不帶（DB 鎖定不可關，§0.3） | 經 `SUBMIT` + `APPROVE` 成 `VERIFIED`；訂單見 §1.3 |
| `S-us2` | SITTER | 同 `S-ap`，`kycStatus=VERIFIED` | AC-2.5-情境 3 |
| `S-cc` | SITTER | 同 `S-new` | 經 `SUBMIT` 成 `PENDING_REVIEW`（ADMIN 併發） |
| `S-cu` | SITTER | 同 `S-new`，`kycStatus=VERIFIED` | 經 `K7` 成 `SUSPENDED`（ADMIN 併發） |
| `S-ret` | SITTER | 同 `S-new` | 保存期限（§2.4） |
| `S-cl` | SITTER | 同 `S-new` | 帳號註銷後刪除（§2.4） |
| `S-keep` | SITTER | 同 `S-new` | 對照組，經 `SUBMIT` + `APPROVE` 成 `VERIFIED` |
| `O1`、`O2`、`O4` | OWNER | `owner-setup`：各 1 隻貓；`emailPreferences.ORDER_AFFAIR=開` | `S-sm` 的飼主 |
| `O3` | OWNER | `owner-setup`：1 隻貓；`emailPreferences.ORDER_AFFAIR=關` | `S-sm` 的飼主（偏好關閉 → `SKIPPED_PREFERENCE`，SD-TRUST §10.4 Q-3） |
| `owner-X` | OWNER | `owner-setup`：1 隻貓 | 停權後送單 |
| `owner-Z` | OWNER | `owner-setup`：1 隻貓 | 權限測試用 OWNER token |
| `admin`、`admin2` | ADMIN | `roles=[ADMIN]` | 兩位 ADMIN（併發） |

### 1.2 程序

| 程序 | 步驟 | 結果 |
|------|------|------|
| `SUBMIT(S, key?)` | S 以 API 呼叫 `K1` 送 fixture `jpg-ok`（`idCardFront`）+ `png-ok`（`selfie`），`Idempotency-Key` = 新 UUID（或指定 key） | 201；記下 `recordId` |
| `APPROVE(S)` | `admin` 以 `K4` 取 S 的 `latestRecord.recordId` → `K5` | 200、`kycStatus=VERIFIED` |
| `REJECT(S, reason)` | 同上 → `K6`（`rejectReason=reason`） | 200、`kycStatus=REJECTED` |
| `SUSPEND(S, reason)` | `admin` `K7`（`suspendReason=reason`） | 200、`kycStatus=SUSPENDED` |
| `UNSUSPEND(S, reason)` | `admin` `K8`（`unsuspendReason=reason`） | 200、`kycStatus=VERIFIED` |
| `DISPATCH(U)` | C11 `POST /api/internal/cron/notifications/email-dispatch?recipientUserId={U}` | 200；之後才讀 `KT1.notifications[].emailStatus` |
| 確認鏈 / 結案鏈 | 同 TS-005 §1（E1 → E6 原價報價 → E10 / E11 憑證 → E14 核對；結案鏈另加 FT1 `IN_PROGRESS` → `DONE`（`careLogSubmitted=true`）→ E25） | `CONFIRMED` / `COMPLETED` |
| `NCOUNT(U)` | U 以自己 token 呼叫 `N1`，回傳通知總數與清單 | — |

### 1.3 `S-sm` 的訂單（AC-2.4、AC-2.5）

| 代號 | 飼主 | 建立 | 狀態 |
|------|------|------|------|
| `ord-O1` | `O1` | E1（P1、`D+0`、每日 1 次）→ 確認鏈 | `CONFIRMED`，F1 取今日行程 `V1`（`PENDING`） |
| `ord-O2` | `O2` | E1（P1、`D+1`）→ 結案鏈 | `COMPLETED` |
| `ord-O3` | `O3` | E1（P1、`D+5`），不報價 | `PENDING`（O3 與 `S-sm` 只有這一張） |
| `ord-O4a`、`ord-O4b` | `O4` | E1 ×2（P1、`D+6`、`D+7`），不報價 | 兩張 `PENDING`（BR-19「同一飼主只發一則」） |

### 1.4 測試檔案（fixture，由 e2e-author 放在 `frontend/e2e/fixtures/kyc/`，SHA-256 於執行時計算）

| 代號 | 內容 |
|------|------|
| `jpg-ok`、`jpg-ok2` | 約 200 KB 合法 JPEG（兩張內容不同） |
| `png-ok`、`png-ok2` | 約 200 KB 合法 PNG（兩張內容不同） |
| `html-as-jpg` | 內容為 HTML 文字，上傳時宣告 `Content-Type: image/jpeg`、檔名 `a.jpg` |
| `svg-as-png` | 內容為 SVG，宣告 `image/png`、檔名 `a.png` |
| `gif` | 合法 GIF（前端以檔頭判定、不重繪，KYU-06 格式錯誤用） |
| `png-as-jpg` | 合法 PNG 位元組，宣告 `image/jpeg`、檔名 `a.jpg` |
| `jpg-5242880` | 恰 5,242,880 bytes 的合法 JPEG（只用於 API 直送） |
| `jpg-5242881` | 恰 5,242,881 bytes 的合法 JPEG（只用於 API 直送） |
| `png-noise-4096` | 長邊 4096 px 的隨機雜訊 PNG；前端無損重繪（維持 PNG、長邊 ≤ 4096）後仍 > 5,242,880 bytes（KYU-06 前端大小限制用，SD-TRUST §10.3） |
| `bin-20mb1` | 20 × 1,048,576 + 1 bytes（JPEG 檔頭 + 填充） |
| `bin-10_6mb` | 約 10.6 MB（兩張合計 > 21 MB，單張 < 20 MB） |

清除：`cleanup-e2e-journeys` 呼叫 `KycTestSupport.purgeForUsers`，硬刪測試帳號的 `kyc_audit_logs`、`kyc_standings`、`kyc_records` 與 `kyc/{sitterId}/` 前綴下所有物件（SD-TRUST §6.4、§10.4 Q-6）。

---

## 2. 測試步驟

> 步驟 ID：旅程 `KY-NN`、mock `KYU-NN`；e2e spec 的 `step()` / `apiStep()` 標籤必須以同一 ID 開頭。
> 「物件已刪除」在 E2E 以 `KT1.storageObjects` 判斷；若 `KC2` 尚未處理，先呼叫 `KC2 ?sitterId=` 再斷言（PRD 允許「或孤兒清除排程執行後不存在」）。

### 2.1 子模組 1：保母提交與查看（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-01 | AC-1.1-情境 1；AC-1.7-情境 1（`UNVERIFIED` 橫幅）；BR-14 | S-new | 登入後進保母端，開 `/sitter/kyc` | `sitter-kyc-collection-notice` 文字 =「證件僅供平台實名審核使用，只有您與平台管理員可檢視」且位於 `sitter-kyc-form` 上方；`sitter-kyc-status-badge`「未認證」；`sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」；`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit` 可見；無 `sitter-kyc-reject-reason` | 頁面發出的 `K2` → 200、`kycStatus=UNVERIFIED`、`latestRecord` 鍵不存在、不含網址；頁面發出的 `K9` → 200、`kycStatus=UNVERIFIED` | 截圖 + API JSON |
| KY-02 | AC-1.1-情境 2；BR-13；BR-14；BR-16；BR-20 | S-new | 於 `sitter-kyc-input-id-card-front` 選 `jpg-ok`、`sitter-kyc-input-selfie` 選 `png-ok`，點 `sitter-kyc-btn-submit` | `sitter-kyc-status-badge`「審核中」；`sitter-kyc-banner`「資料審核中，審核結果將以通知告知」；整頁文字不含「工作天」；`sitter-kyc-form` 不再顯示 | 攔截頁面發出的 `K1`：保存 request 原文（含 multipart boundary）為 BODY-K、`Content-Type` 標頭為 CT-K，並解析出 `idCardFront` part bytes 為 BYTES-F（以 JPEG magic bytes 開頭）、`selfie` part bytes 為 BYTES-S（以 PNG magic bytes 開頭）；標頭 `Idempotency-Key` 有值（記為 K）；回應 201，body `kycStatus=PENDING_REVIEW`、有 `recordId`（記為 R-new）、`submittedAt`，不含網址；`KT1`：`kycStatus=PENDING_REVIEW`，`records` 恰 1 筆 R-new `PENDING`；`audits` +1（`action=KYC_SUBMITTED`、`operator` = S-new userId、`beforeStatus=UNVERIFIED`、`afterStatus=PENDING_REVIEW`、`recordId=R-new`）；`storageObjects` 恰 2 個且 = R-new 的 `objectKeys.idCardFront`、`objectKeys.selfie`；`notifications` +0 | 截圖 + API JSON |
| KY-03 | AC-1.2-情境 1；EX-8；§3 判斷順序（回放先於 409） | S-new | 以 API 呼叫 `K1`：`Idempotency-Key`=K、`Content-Type`=CT-K、body = BODY-K 原樣重送（不重新組 multipart，因畫面上傳的 bytes 已重新編碼，與 fixture 不同） | — | 201，`recordId=R-new`、`submittedAt` 與 KY-02 相同（此時狀態已是 `PENDING_REVIEW`，仍回放不回 409）；body 不含網址；`KT1` `records` 仍 1 筆、`audits` 無新增、`storageObjects` 仍 2 個 | API JSON |
| KY-04 | AC-1.2-情境 2；EX-9 | S-new | 以 K 用 API 送 fixture `jpg-ok` + `png-ok2`（內容與 BODY-K 不同） | — | 422 `IDEMPOTENCY_KEY_REUSED`；`KT1` `records` 仍 1 筆、`storageObjects` 仍 2 個 | API JSON |
| KY-05 | AC-1.2-情境 3；BR-20；EX-10 | S-nokey | 不帶 `Idempotency-Key` 送合法兩檔 | — | 400 `VALIDATION_FAILED`、`payload.field=Idempotency-Key`；`KT1`：`kycStatus=UNVERIFIED`、`records` 0 筆、`storageObjects` 0 個 | API JSON |
| KY-06 | AC-1.3-情境 1；§5 不允許表；EX-6 | S-new、S-ver、S-sus | 三位各以新 key 送合法兩檔 | — | 依序 409 `KYC_STATE_CONFLICT`，`payload.currentStatus` = `PENDING_REVIEW`、`VERIFIED`、`SUSPENDED`；三位 `KT1` 的 `records` 數、`audits` 數、`storageObjects` 數、`notifications` 數皆與送出前相同 | API JSON |
| KY-07 | AC-1.3-情境 2；BR-10；BR-11；EX-18 | S-race | 以兩把不同 key **同時**（`Promise.all`）送 `K1`（兩次都用 `jpg-ok` + `png-ok`）；之後若 `KT1.storageObjects` > 2 則呼叫 `KC2 ?sitterId={S-race}` 再讀 `KT1` | — | 恰一個 201、另一個 409 `KYC_STATE_CONFLICT`（`currentStatus=PENDING_REVIEW`）；`KT1`：`PENDING` 紀錄恰 1 筆、`KYC_SUBMITTED` 稽核恰 1 筆；最終 `storageObjects` 恰 2 個且 = 成功紀錄的 `objectKeys`（落敗者若已上傳，其物件已刪除）。註：兩請求未必真正交錯，交錯路徑的確定性驗證見 §4 | API JSON |
| KY-08 | AC-1.4；BR-5（去頭尾空白）；BR-13；BR-14；T1 | S-rej、admin | 前置：`SUBMIT(S-rej)` 得 R0 → `REJECT(S-rej, "  照片模糊  ")`。S-rej 開 `/sitter/kyc`；接著選 `jpg-ok2`、`png-ok2` 點 `sitter-kyc-btn-submit` | 送出前：`sitter-kyc-reject-reason`「照片模糊」（無前後空白）、`sitter-kyc-banner`「實名認證未通過：照片模糊」、`sitter-kyc-status-badge`「未通過」、`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit` 可用；送出後徽章「審核中」 | 送出前 `K2`：`kycStatus=REJECTED`、`latestRecord.recordId=R0`、`latestRecord.rejectReason="照片模糊"`；`K9` `rejectReason="照片模糊"`；送出 `K1` 201（新 `recordId` = R1）、`kycStatus=PENDING_REVIEW`；`KT1`：R0 `status=REJECTED`、`rejectReason="照片模糊"`、`supersededAt` 有值；R1 `PENDING`、`supersededAt` 不存在；`audits` +1（`KYC_SUBMITTED`、`REJECTED` → `PENDING_REVIEW`、`recordId=R1`） | 截圖 ×2 + API JSON |
| KY-09 | AC-1.5-情境 1；BR-8；EX-11 | S-file | `K1`：`idCardFront=html-as-jpg`、`selfie=png-ok`；再送 `idCardFront=jpg-ok`、`selfie=svg-as-png`；再送 `idCardFront=gif`、`selfie=png-ok`（各用新 key） | — | 三者皆 422 `KYC_FILE_TYPE_UNSUPPORTED`，`payload.field` 依序 `idCardFront`、`selfie`、`idCardFront`；`KT1`：`kycStatus=UNVERIFIED`、`records` 0 筆、`storageObjects` 0 個、`audits` 0 筆 | API JSON |
| KY-10 | AC-1.5-情境 2；BR-8；EX-11 | S-file、S-max | S-file `K1`：`idCardFront=jpg-5242881`、`selfie=png-ok`；S-max `K1`：`idCardFront=jpg-5242880`、`selfie=png-ok` | — | S-file 422 `KYC_FILE_TOO_LARGE`、`field=idCardFront`、`maxBytes=5242880`，`KT1` `records` 0、`storageObjects` 0；S-max 201、`kycStatus=PENDING_REVIEW` | API JSON |
| KY-11 | AC-1.5-情境 3；BR-8；BR-12 | S-png | API `K1`：`idCardFront=png-as-jpg`、`selfie=jpg-ok`；之後 `K2`，以 `latestRecord.files.idCardFront.url` GET | — | `K1` 201；`KT1` 該紀錄 `detectedFormats.idCardFront=PNG`、`objectKeys.idCardFront` 以 `id-card-front.png` 結尾、`objectKeys.selfie` 以 `selfie.jpg` 結尾；`K2` `files.idCardFront.contentType=image/png`；GET 簽名網址 200、回應標頭 `Content-Type: image/png`、body SHA-256 = `png-as-jpg` 檔 | API JSON |
| KY-12 | AC-1.5-情境 4、5；BR-8；EX-10 | S-file | `K1` 只附 `idCardFront=jpg-ok`；只附 `selfie=png-ok`；`idCardFront=bin-20mb1`、`selfie=png-ok`；`idCardFront=bin-10_6mb`、`selfie=bin-10_6mb`（皆新 key） | — | 依序 400 `VALIDATION_FAILED`：`field=selfie`、`field=idCardFront`、（單檔 > 20 MB）、（整個請求 > 21 MB）；`KT1` `records` 0、`storageObjects` 0 | API JSON |
| KY-13 | §3 判斷順序（CQ-70、CQ-83） | owner-Z、S-noprof、S-new | owner-Z 不帶 key 呼叫 `K1`；S-noprof 不附檔、不帶 key 呼叫 `K1`；S-new（`PENDING_REVIEW`）只附 `idCardFront`（新 key）；S-new 以新 key 送 `html-as-jpg` + `png-ok` | — | 依序 403 `ROLE_MISMATCH`（先於 400）；404 `NOT_FOUND`（先於 400）；400 `VALIDATION_FAILED`、`field=selfie`（先於 409）；409 `KYC_STATE_CONFLICT`、`currentStatus=PENDING_REVIEW`（先於 422）；S-new `KT1` `records` 仍 1 筆 | API JSON |
| KY-14 | AC-1.7-情境 1；BR-15；BR-22 | S-dual | 以 OWNER 身分登入，點 `btn-role-toggle` 切到保母；點 `sitter-kyc-banner`；回保母端以 `POST /api/sitter/plans` 新增 1 個合法方案（標題「到府餵食」、單價 500、CAT）；另以 S-dual 的 SITTER token 呼叫舊端點 `PUT /api/sitter/kyc/open`、`GET /api/sitter/kyc/open`、`GET /api/sitter/kyc/status`、`POST /api/sitter/kyc` | 切換後顯示保母端，`sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」；點擊後 URL = `/sitter/kyc`、`sitter-kyc-status-badge`「未認證」 | 頁面發出的 `POST /api/auth/switch-role`（`targetRole=SITTER`）200；`POST /api/sitter/plans` 2xx，再以 `GET /api/sitter/plans` 讀方案清單含「到府餵食」；4 支舊端點皆 404 `NOT_FOUND`（SD-TRUST §6.2、§10.4 Q-8） | 截圖 ×2 + API JSON |
| KY-15 | AC-1.8；§3；BR-17；EX-1；EX-2；EX-4 | owner-Z、admin、匿名、S-noprof、S-lock | owner-Z、admin 各呼叫 `K1`（合法兩檔、新 key）、`K2`、`K9`；無 token 呼叫 `K1`、`K2`、`K9`；S-noprof 呼叫 `K1`（合法）、`K2`、`K9`；S-lock 以 `SUBMIT` 提交 | — | owner-Z、admin：皆 403 `ROLE_MISMATCH`（6 次）；無 token：401 `UNAUTHENTICATED` ×3；S-noprof：404 `NOT_FOUND` ×3，`KT1(S-noprof)` `profileExists=false`；以上拒絕回應皆不含網址；S-lock 201、`kycStatus=PENDING_REVIEW` | API JSON |
| KY-16 | BR-2（PRD-005 對應） | 匿名、owner-X | 對 S-nokey（`UNVERIFIED`）、S-new（`PENDING_REVIEW`）、S-rj 退件後（`REJECTED`；§2.1 test 內以 API `SUBMIT(S-rj)` + `REJECT(S-rj, RR)` 自建，RR 同 KY-24，見 §5 #8）各呼叫 E31（無 token）；owner-X 對 S-new 以標準請求 E1 | — | E31 三者皆 `bookability=NOT_VERIFIED`；E1 403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`，E3 無新訂單 | API JSON |

### 2.2 子模組 2：ADMIN 審核與停權（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-20 | AC-2.1；BR-18 | admin | 前置：`SUBMIT(S-A)`，等 1 秒後 `SUBMIT(S-B)`；`SUBMIT(S-C)` → `REJECT(S-C, "照片模糊")`。admin 以 `K3`（`size=100`）逐頁讀到 S-A、S-B 都出現為止；開 `/admin/kyc`，以 `admin-kyc-pending-btn-next-page` 翻到兩列所在頁 | `admin-kyc-pending-row-{S-A}` 在 `admin-kyc-pending-row-{S-B}` 之前（同頁時比 DOM 順序；不同頁時 S-A 所在頁較前）；`admin-kyc-pending-row-{S-A}-email` = S-A 帳號 Email、`-full-name` = 註冊姓名、`-submitted-at` = `KT1(S-A)` `submittedAt` 換算 Asia/Taipei 的 `YYYY/MM/DD HH:mm`；無 `admin-kyc-pending-row-{S-C}` | `K3` 200；S-A 索引 < S-B 索引；全部頁面無 S-C；每頁 `submittedAt` 非遞減；每列的保母目前皆為 `PENDING_REVIEW`（抽 S-A、S-B 以 `K4` 確認）；`K3` 不帶 `size` → `size=20` 且 `content` 筆數 ≤ 20；`K3 size=101` → 400 `VALIDATION_FAILED`（`field=size`、`max=100`）。正式站有其他待審資料，「只列 A、B」與空清單改由 KYU-10、KYU-11（mock）驗 | 截圖 + API JSON |
| KY-21 | AC-2.2；AC-1.7-情境 3；BR-2；BR-16；BR-19；baseline §3.6 CQ-73 | admin、S-ap | 前置：`SUBMIT(S-ap)`；匿名 E31 S-ap。admin 開 `/admin/kyc/sitters/{S-ap}`，點 `admin-kyc-sitter-btn-approve`；S-ap 開 `/sitter/kyc` 並讀 `N1`；`DISPATCH(S-ap)` 後讀 `KT1` | 詳情 `admin-kyc-sitter-status-badge`「審核中」、`admin-kyc-sitter-email` = S-ap Email、`admin-kyc-sitter-full-name` = 註冊姓名、`admin-kyc-sitter-submitted-at` 有值、`admin-kyc-sitter-image-id-card-front` 與 `admin-kyc-sitter-image-selfie` 已載入（`naturalWidth > 0`）；核准後徽章「已認證」；S-ap KYC 頁 `sitter-kyc-status-badge`「已認證」、無 `sitter-kyc-banner`；`N1` 有 1 則標題「實名認證已通過」 | 核准前 E31 `bookability=NOT_VERIFIED`；頁面發出的 `K5` 恰 1 次、200、`kycStatus=VERIFIED`；`KT1`：`kycStatus=VERIFIED`、紀錄 `APPROVED`、`reviewerUserId=admin`；`audits` +1（`KYC_APPROVED`、`PENDING_REVIEW` → `VERIFIED`、`operator=admin`）；`notifications` +1（`type=KYC_APPROVED`、收件者 S-ap、`recipientRole=SITTER`、`mandatory=true`、`linkPath=/sitter/kyc`、`emailStatus=SUPPRESSED_TEST`，S-ap 已關閉所有可關閉類別仍不是 `SKIPPED_PREFERENCE`）；匿名 E31 `bookability=BOOKABLE` | 截圖 ×2 + API JSON |
| KY-22 | AC-2.6-情境 5（API）；AC-2.6-情境 1（已 `APPROVED`）；BR-23；EX-20 | admin | 對 S-ap 同一 `recordId` 再送一次 `K5`（不帶 `Idempotency-Key`） | — | 409 `KYC_STATE_CONFLICT`、`currentStatus=VERIFIED`；`KT1` `KYC_APPROVED` 稽核仍 1 筆、`KYC_APPROVED` 通知仍 1 則；`kycStatus=VERIFIED`。畫面「不顯示錯誤、重新載入顯示已認證」由 KYU-12 驗 | API JSON |
| KY-23 | AC-2.3-情境 1；BR-5；EX-10 | admin | 前置：`SUBMIT(S-rj)`。`K6` 依序帶 `rejectReason`：`""`、`"   "`、`"　　"`（全形）、501 code point（`"a"×500 + "🐱"`）；另不帶 `rejectReason` 欄位 | — | 五者皆 400 `VALIDATION_FAILED`、`field=rejectReason`（501 那次另帶 `max=500`）；`KT1`：`kycStatus=PENDING_REVIEW`、紀錄 `PENDING`、`audits` 只有提交 1 筆、`notifications` 0 | API JSON |
| KY-24 | AC-2.3-情境 2；BR-5；BR-19；T3 | admin、S-rj、owner-X | admin 於 `/admin/kyc/sitters/{S-rj}` 的 `admin-kyc-sitter-input-reject-reason` 輸入 500 code point 原因 RR（`"退件測試" + "a"×495 + "🐱"`），點 `admin-kyc-sitter-btn-reject`；S-rj 讀 `N1`、開 `/sitter/notifications/platform`（SD-NOTIFY §9.1 平台通知第二層）點 `notification-item-{id}`；`DISPATCH(S-rj)` 後讀 `KT1`；匿名與 owner-X 各呼叫 E31 S-rj 與 SP5 `GET /api/sitters/{S-rj}/profile`，owner-X 開 `/booking/{S-rj}` | 退件後 `admin-kyc-sitter-status-badge`「未通過」；S-rj 點通知後 URL = `/sitter/kyc`，`sitter-kyc-reject-reason` = RR；`/booking/{S-rj}` 整頁不含「退件測試」 | `K6` 200、`kycStatus=REJECTED`；`KT1`：`kycStatus=REJECTED`、紀錄 `REJECTED`、`rejectReason=RR`；`audits` +1（`KYC_REJECTED`、`PENDING_REVIEW` → `REJECTED`、`reason=RR`）；`notifications` +1（`type=KYC_REJECTED`、S-rj、`mandatory=true`、`emailStatus=SUPPRESSED_TEST`、`linkPath=/sitter/kyc`）；`N1` 該則標題「實名認證未通過」、內文 =「實名認證未通過：」+ RR；E31 與 SP5 皆 `bookability=NOT_VERIFIED`；E31 與 SP5 回應 JSON 字串皆不含「退件測試」 | 截圖 + API JSON |
| KY-25 | AC-2.6-情境 2 | admin | 對 S-rj 的同一 `recordId` 再送 `K6`（原因「再退一次」） | — | 409 `KYC_STATE_CONFLICT`、`currentStatus=REJECTED`；`KT1` `rejectReason` 仍為 RR、`KYC_REJECTED` 稽核仍 1 筆、通知仍 1 則 | API JSON |
| KY-26 | AC-2.6-情境 1（已被取代）；§5 不允許表 | admin | 對 S-rej 的舊紀錄 R0（KY-08 已被 R1 取代）送 `K5`、送 `K6` | — | 皆 409 `KYC_STATE_CONFLICT`、`currentStatus=PENDING_REVIEW`；`KT1` R0 仍 `REJECTED`、R1 仍 `PENDING`；`audits`、`notifications` 數不變 | API JSON |
| KY-27 | AC-2.6-情境 3；§5 不允許表（T4） | admin | `K7`（原因「測試」）分別對 S-new（`PENDING_REVIEW`）、S-nokey（`UNVERIFIED`）、S-rj（`REJECTED`） | — | 依序 409 `KYC_STATE_CONFLICT`，`currentStatus` = `PENDING_REVIEW`、`UNVERIFIED`、`REJECTED`；各 `KT1` 狀態、`audits`、`notifications` 不變 | API JSON |
| KY-28 | AC-2.6-情境 4；§5 不允許表（T5） | admin | `K8`（原因「測試」）分別對 S-ap（`VERIFIED`）、S-nokey、S-new、S-rj | — | 依序 409 `KYC_STATE_CONFLICT`，`currentStatus` = `VERIFIED`、`UNVERIFIED`、`PENDING_REVIEW`、`REJECTED`；各 `KT1` 不變 | API JSON |
| KY-30 | BR-5；T4；EX-10 | admin | 前置：S-sm 依 §1.3 造好 4 類訂單（期間 S-sm 為 `VERIFIED`，經 `SUBMIT` + `APPROVE`）。`K7` 依序帶 `suspendReason`：`""`、`"　"`、301 code point | — | 三者 400 `VALIDATION_FAILED`、`field=suspendReason`；`KT1` `kycStatus=VERIFIED` | API JSON |
| KY-31 | AC-2.4（停權本身）；BR-4；BR-16；T4 | admin | 記 O1~O4 的 `NCOUNT`；admin 開 `/admin/kyc/sitters/{S-sm}`，於 `admin-kyc-sitter-input-suspend-reason` 輸入「多次違規」，點 `admin-kyc-sitter-btn-suspend` | `admin-kyc-sitter-status-badge`「已停權」；`admin-kyc-sitter-suspend-reason`「多次違規」 | 頁面發出的 `K7` 200、`kycStatus=SUSPENDED`；`KT1`：`kycStatus=SUSPENDED`、`suspendReason="多次違規"`、最新紀錄仍 `APPROVED`；`audits` +1（`SITTER_SUSPENDED`、`VERIFIED` → `SUSPENDED`、`reason="多次違規"`、`operator=admin`）；`SP1`（S-sm token）`visibility=PUBLIC`（停權不改寫公開設定） | 截圖 + API JSON |
| KY-32 | AC-2.4（只擋新生意）；BR-2；BR-3 | 匿名、owner-X、S-sm | 匿名 E31 S-sm；owner-X 以標準請求 E1 對 S-sm 送單；S-sm F3 開始 `ord-O1` 的 `V1`；S-sm E6 對 `ord-O3` 原價報價 | — | E31 `bookability=PAUSED`、`plans` 長度 ≥ 1（方案可見）；E1 403 `SUBSCRIPTION_LOCKED`、E3 owner-X 無新訂單；F3 200，F2 `V1` `status=IN_PROGRESS`；E6 403 `SUBSCRIPTION_LOCKED`，E2 `ord-O3` `status=PENDING` | API JSON |
| KY-33 | AC-2.4（通知）；AC-1.7-情境 2；BR-14；BR-19 | S-sm、O1、O2、O3、O4 | S-sm 開 `/sitter/kyc`、讀 `N1`；O1~O4 各讀 `N1`（與 KY-31 前 `NCOUNT` 比對）；`DISPATCH` S-sm、O1、O3、O4 後讀 `KT1(S-sm)` | S-sm：`sitter-kyc-banner`「帳號已暫停接受新預約：多次違規」、`sitter-kyc-status-badge`「已停權」、無 `sitter-kyc-form` | S-sm `N1` 新增 1 則、標題「帳號已暫停接受新預約」、內文含「多次違規」；`KT1` 該則 `type=SITTER_SUSPENDED`、`mandatory=true`、`linkPath=/sitter/kyc`、`emailStatus=SUPPRESSED_TEST`；O1、O3、O4 各新增恰 1 則，標題「保母暫停接受新預約」、內文 =「保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」且不含「多次違規」（O4 有 2 張 `PENDING` 仍只 1 則）；O2 新增 0 則；`KT1` 飼主通知恰 3 則：`type=SITTER_SUSPENDED_OWNER`、`recipientRole=OWNER`、`mandatory=false`、`linkPath=/owner/orders`；`emailStatus`：O1、O4 = `SUPPRESSED_TEST`（`ORDER_AFFAIR` 開），O3 = `SKIPPED_PREFERENCE`（`ORDER_AFFAIR` 關；類別 `ORDER_AFFAIR`，SD-TRUST CQ-3） | 截圖 + API JSON |
| KY-34 | AC-2.6-情境 3（`SUSPENDED`）；AC-1.3-情境 1（停權不可提交，補真紀錄版） | admin、S-sm | admin 再送 `K7`（「再停一次」）；S-sm 以新 key `SUBMIT` | — | 兩者皆 409 `KYC_STATE_CONFLICT`、`currentStatus=SUSPENDED`；`KT1` `suspendReason` 仍「多次違規」、`SITTER_SUSPENDED` 稽核仍 1 筆、`records` 數不變、飼主通知無新增 | API JSON |
| KY-35 | AC-2.5-情境 1；BR-6；EX-10 | admin | `K8` 不帶 `unsuspendReason`；帶 `"  "`；帶 301 code point | — | 三者 400 `VALIDATION_FAILED`、`field=unsuspendReason`；`KT1` `kycStatus=SUSPENDED` | API JSON |
| KY-36 | AC-2.5-情境 2；BR-4；BR-6；BR-16；BR-19 | admin、S-sm、O1、O3、O4 | `sitter-setup` 將 S-sm `profileVisible=false`（內部端點，不經停權時 403 的 SP4）；記 O1、O3、O4 `NCOUNT`；admin 於 `/admin/kyc/sitters/{S-sm}` 的 `admin-kyc-sitter-input-unsuspend-reason` 輸入「申訴成立」，點 `admin-kyc-sitter-btn-unsuspend`；S-sm 開 `/sitter/kyc`、讀 `N1`、呼叫 `K2`、`K9`；`DISPATCH(S-sm)` 後讀 `KT1`；匿名 E31；O1、O3、O4 讀 `N1` | `admin-kyc-sitter-status-badge`「已認證」；S-sm KYC 頁徽章「已認證」、無橫幅、整頁不含「申訴成立」 | 頁面發出的 `K8` 200、`kycStatus=VERIFIED`，回應不含「申訴成立」；`KT1`：`kycStatus=VERIFIED`、`audits` +1（`SITTER_UNSUSPENDED`、`SUSPENDED` → `VERIFIED`、`reason="申訴成立"`）；S-sm `N1` 新增 1 則，標題與內文「已恢復接受新預約」且不含「申訴成立」；`KT1` 該則 `type=SITTER_UNSUSPENDED`、`mandatory=true`、`emailStatus=SUPPRESSED_TEST`；`K2`、`K9` 回應 JSON 字串皆不含「申訴成立」；`SP1`（S-sm）`visibility=HIDDEN`；E31 `bookability=UNAVAILABLE`；O1、O3、O4 通知數與解除前相同 | 截圖 + API JSON |
| KY-37 | AC-2.5-情境 3；BR-4 | admin、匿名 | S-us2（`VERIFIED`、公開、FREE、訂閱有效、0 張 `CONFIRMED`）：`SUSPEND(S-us2, "測試停權")` → 匿名 E31 → `UNSUSPEND(S-us2, "測試解除")` → 匿名 E31 | — | 停權後 E31 `PAUSED`；解除後 E31 `bookability=BOOKABLE` | API JSON |
| KY-38 | AC-2.7-情境 1；BR-11；EX-7 | admin、admin2 | 前置：`SUBMIT(S-cc)` 得 Rc。admin `K5` Rc 與 admin2 `K6` Rc（原因「併發退件」）以 `Promise.all` 同時送出 | — | 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`（`currentStatus` = 成功者的目標狀態）或 409 `ORDER_BUSY`（鎖逾時）；`KT1`：（`kycStatus=VERIFIED` 且 Rc `APPROVED`）或（`REJECTED` 且 Rc `REJECTED`），兩者一致；`KYC_APPROVED` + `KYC_REJECTED` 稽核合計恰 1 筆；`notifications` 恰 1 則 | API JSON |
| KY-39 | AC-2.7-情境 2；BR-11；BR-23；EX-7 | admin、admin2 | 前置：`SUSPEND(S-cu, "併發停權")`。admin 與 admin2 以 `Promise.all` 同時送 `K8`（原因各「A 解除」「B 解除」） | — | 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`、`currentStatus=VERIFIED`（或 409 `ORDER_BUSY`）；`KT1`：`kycStatus=VERIFIED`、`SITTER_UNSUSPENDED` 稽核恰 1 筆（原因 = 成功者的原因）、`SITTER_UNSUSPENDED` 通知恰 1 則 | API JSON |

### 2.3 子模組 3：證件存取安全（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-40 | AC-3.1；BR-12 | 匿名 | 取 KY-11 S-png `K2` 的 `files.idCardFront.url`、`files.selfie.url`，去掉 query string 得 `https://storage.googleapis.com/{bucket}/{objectKey}`，不帶任何憑證 GET | — | 兩者皆 401 或 403；body 不以 PNG / JPEG magic bytes 開頭，SHA-256 ≠ 原檔 | API JSON |
| KY-41 | AC-3.2（本人與 ADMIN）；BR-12；SEC-FILE-2.5 | S-new、admin | S-new `K2`；admin `K4` S-new；各 GET 回傳的兩個網址；admin 開 `/admin/kyc/sitters/{S-new}` | `admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie` 已載入（`naturalWidth > 0`） | 兩次皆 200；每個網址含 `X-Goog-Signature` 與 `X-Goog-Expires=300`；`filesUrlExpiresAt` 有值；GET 皆 200、`idCardFront` body SHA-256 = SHA-256(BYTES-F)、`selfie` body SHA-256 = SHA-256(BYTES-S)（KY-02 攔截到的上傳 bytes，不與 fixture 比對）；KY-02、KY-03 的 `K1` 201 body 不含網址（已斷言）。DB 與冪等紀錄不含網址見 §4 | 截圖 + API JSON |
| KY-42 | AC-3.2（只回最新一筆）；BR-18 | admin | admin `K4` S-rej（R0 已被 R1 取代）；開 `/admin/kyc/sitters/{S-rej}` | `admin-kyc-sitter-submitted-at` = R1 提交時間（Asia/Taipei）；兩張圖已載入；無 `admin-kyc-sitter-reject-reason`；頁面不含「照片模糊」 | 回應 `latestRecord.recordId=R1`；回應 JSON 字串不含 R0 的 `recordId`、不含「照片模糊」、不含 `KT1` R0 的任一物件鍵 | 截圖 + API JSON |
| KY-43 | AC-3.3；BR-12；EX-2；EX-3 | S-png、owner-Z | S-png 呼叫 `GET /api/sitter/kyc/me?sitterId={S-new}&recordId={R-new}`；S-png 以 `K4` 查 S-new；S-png 以 `K5` 核准 R-new；owner-Z `K2` | — | 第一個 200，`latestRecord.recordId` = S-png 自己的紀錄、網址物件鍵屬 S-png（= `KT1(S-png)` 的 `objectKeys`），不含 R-new；`K4`、`K5` 皆 403 `ROLE_MISMATCH`；owner-Z 403 `ROLE_MISMATCH`；三個拒絕回應不含網址；`KT1(S-new)` 狀態、`audits` 不變 | API JSON |
| KY-44 | AC-3.4；§3；EX-1；EX-2；EX-5 | S-ver、owner-Z、匿名、admin | S-ver、owner-Z 各呼叫 `K3`、`K4`（S-new）、`K5`（R-new）、`K6`（R-new，原因「x」）、`K7`（S-ap，原因「x」）、`K8`（S-sm，原因「x」）；無 token 呼叫同 6 支；admin `K5`、`K6` 帶隨機 UUID `recordId`，`K4`、`K7`、`K8` 帶隨機 UUID `sitterId`，`K4` 帶 owner-Z 的 userId | — | S-ver、owner-Z：403 `ROLE_MISMATCH` ×12；無 token：401 `UNAUTHENTICATED` ×6；admin：404 `NOT_FOUND` ×6；所有被拒對象的 `KT1` 不變 | API JSON |
| KY-45 | BR-12（300 秒有效期，獨立 describe、`test.setTimeout(420_000)`、retries 0，見 §5 #2） | S-new | `K2` 取網址後立即 GET；等 305 秒再 GET 同一網址 | — | 立即 200；305 秒後 400 或 403（GCS 過期），body 不含原檔 | API JSON |

### 2.4 證件保存與刪除（`journeys/sitter-kyc-retention.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-50 | AC-3.6-情境 1（近似：不到期不刪） | S-ret、admin、system | 前置：`SUBMIT(S-ret)` 得 R1 → `REJECT(S-ret, "重拍")` → `SUBMIT(S-ret)` 得 R2（R1 被取代）。`KT2` R1（`target=SUPERSEDED_AT`）平移使 `supersededAt + 30 天` = 伺服器現在 + 10 分鐘；`KC1 ?sitterId={S-ret}` | — | `KT2` 204；`KC1` 200、`processed=0`；`KT1`：R1 `filesDeletedAt` 不存在、`storageObjects` 含 R1 與 R2 共 4 個；`KYC_FILES_DELETED` 稽核 0 筆 | API JSON |
| KY-51 | AC-3.6-情境 2（近似：到期即刪）；BR-13；BR-16 | system、admin | `KT2` R1 平移使 `supersededAt + 30 天` = 伺服器現在 − 1 分鐘；`KC1 ?sitterId={S-ret}`；admin `K4` S-ret 並 GET 網址 | — | `KC1` `processed=1`、`failed=0`；`KT1`：`storageObjects` 不含 R1 兩個物件鍵、仍含 R2 兩個；R1 `filesDeletedAt` 有值、`status=REJECTED`、`rejectReason="重拍"` 仍在；`audits` +1（`KYC_FILES_DELETED`、`operator=SYSTEM`、`recordId=R1`、`deletionCause=SUPERSEDED_EXPIRED`）；`K4` 回 R2、兩個網址 GET 200 | API JSON |
| KY-52 | BR-13（排程可重跑，baseline §3.6） | system | 再呼叫一次 `KC1 ?sitterId={S-ret}` | — | `processed=0`；`KT1` `KYC_FILES_DELETED` 稽核仍 1 筆、R1 `filesDeletedAt` 不變 | API JSON |
| KY-55 | AC-3.7；BR-13；BR-16（暫定待 NFR-008）；SD-TRUST CQ-13 | system、admin | 前置：`SUBMIT(S-cl)` 得 R1 → `REJECT` → `SUBMIT(S-cl)` 得 R2 → `APPROVE`（R1 被取代未滿 30 天）；`SUBMIT(S-keep)` → `APPROVE`。`KT3` 註銷 S-cl；`KC1 ?sitterId={S-cl}`；`KC1 ?sitterId={S-keep}`；admin `K4` S-cl | — | `KT3` 204；S-cl：`KC1` `processed=2`；`KT1(S-cl)`（已註銷仍 200）：`accountClosedAt` 有值、`storageObjects` 為空；R1、R2 `filesDeletedAt` 有值，R1 `REJECTED`、R2 `APPROVED` 與原因仍在；`audits` +2（各 1 筆 `KYC_FILES_DELETED`，`operator=SYSTEM`、`deletionCause=ACCOUNT_CLOSED`、`recordId` 分別 R1、R2）；admin `K4` S-cl → 404 `NOT_FOUND`（已註銷視為不存在）。S-keep：`processed=0`、`storageObjects` 仍 2 個 | API JSON |

### 2.5 模組：畫面文案與前端錯誤處理（`sitter-kyc-ui.spec.ts`，mock）

> 一律 `mockDemoSession(page, role)` + `assertNoUnmockedApi`（SD-FRONTEND-SPEC §4.1）。**保母端每一列都必須同時 mock `K2` 與 `K9`，且兩者 `kycStatus`（與 `rejectReason` / `suspendReason`）一致**：`AppHeader` 在每個保母頁（含 `/sitter/kyc`）都會呼叫 `K9`，漏 mock 會使 `assertNoUnmockedApi` 失敗且拿不到橫幅文字（SD-TRUST §10.3）。mock 回應形狀依 §0.2。錯誤文案依 SD-TRUST §9.2（定案）。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KYU-01 | AC-1.1-情境 1；AC-1.7-情境 1；BR-14 | sitter | mock `K2` = `{ kycStatus: UNVERIFIED }`（無 `latestRecord`）、`K9` = `{ kycStatus: UNVERIFIED }`；開 `/sitter/kyc` | `sitter-kyc-collection-notice`、徽章「未認證」、橫幅文字同 KY-01；`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit` 可見 | — | 截圖 |
| KYU-02 | AC-1.1-情境 2；BR-14 | sitter | mock `K2` / `K9` = `PENDING_REVIEW`（`K2` 含 `latestRecord` `PENDING`） | 徽章「審核中」；橫幅「資料審核中，審核結果將以通知告知」；整頁不含「工作天」；無 `sitter-kyc-form` | — | 截圖 |
| KYU-03 | AC-1.4；BR-14 | sitter | mock `K2` = `REJECTED`、`latestRecord.rejectReason="照片模糊"`；`K9` = `REJECTED`、`rejectReason="照片模糊"` | `sitter-kyc-reject-reason`「照片模糊」；橫幅「實名認證未通過：照片模糊」；徽章「未通過」；`sitter-kyc-form` 可用 | — | 截圖 |
| KYU-04 | AC-1.7-情境 2；BR-14 | sitter | mock `K2` / `K9` = `SUSPENDED`、`suspendReason="多次違規"` | 橫幅「帳號已暫停接受新預約：多次違規」；徽章「已停權」；無 `sitter-kyc-form` | — | 截圖 |
| KYU-05 | AC-1.7-情境 3；BR-14 | sitter | mock `K2` / `K9` = `VERIFIED` | 無 `sitter-kyc-banner`；徽章「已認證」；無 `sitter-kyc-form` | — | 截圖 |
| KYU-06 | BR-8（前端限制）；EX-11 | sitter | mock `K2` / `K9` = `UNVERIFIED`；`sitter-kyc-input-id-card-front` 選 `gif`；改選 `png-noise-4096`（重繪後仍 > 5 MB）；改選 `jpg-ok`、`sitter-kyc-input-selfie` 不選，點 `sitter-kyc-btn-submit` | 依序：`sitter-kyc-input-id-card-front-error`「僅支援 JPG / PNG」；同欄「檔案不可超過 5 MB」；`sitter-kyc-input-selfie-error`「請選擇檔案」 | 三種情況頁面皆未發出 `K1` | 截圖 ×3 + 請求紀錄 |
| KYU-07 | EX-6（保母端） | sitter | mock `K2` / `K9` 初始 `UNVERIFIED`；mock `K1` 回 409 `KYC_STATE_CONFLICT`（`currentStatus=PENDING_REVIEW`），之後 `K2` / `K9` 回 `PENDING_REVIEW`；選 `jpg-ok`、`png-ok` 送出 | `sitter-kyc-error`「目前狀態無法提交」並重新載入，徽章「審核中」 | 送出後 `K2` 被再呼叫 1 次 | 截圖 |
| KYU-08 | EX-12；EX-13；BR-20（重試沿用 key） | sitter | mock `K2` / `K9` = `UNVERIFIED`；mock `K1` 第 1 次 503 `STORAGE_UNAVAILABLE`、第 2 次 500 `INTERNAL_ERROR`、第 3 次 201（之後 `K2` / `K9` 回 `PENDING_REVIEW`）；選合法兩檔，送出 → 點 `sitter-kyc-btn-submit` 重試 → 再重試 | `sitter-kyc-error` 依序「檔案服務暫時無法使用，請稍後再試」、「系統忙碌，請稍後再試」；第 3 次後徽章「審核中」；已選檔案於失敗後仍保留 | 3 次 `K1` 的 `Idempotency-Key` 相同（PRD-017 §4.1 步驟 3） | 截圖 ×3 + 請求紀錄 |
| KYU-09 | EX-11（伺服器 422） | sitter | mock `K2` / `K9` = `UNVERIFIED`；mock `K1` 回 422 `KYC_FILE_TYPE_UNSUPPORTED`（`field=idCardFront`），再一次回 422 `KYC_FILE_TOO_LARGE`（`field=selfie`、`maxBytes=5242880`） | 分別 `sitter-kyc-input-id-card-front-error`「僅支援 JPG / PNG」、`sitter-kyc-input-selfie-error`「檔案不可超過 5 MB」 | — | 截圖 ×2 |
| KYU-10 | AC-2.1（排序與時間顯示） | admin | mock `K3` = [A（`submittedAt=2026-12-01T02:00:00Z`）、B（`2026-12-02T01:00:00Z`）]；開 `/admin/kyc` | `admin-kyc-pending-row-{A}` 在 `admin-kyc-pending-row-{B}` 之前；`-submitted-at` 分別「2026/12/01 10:00」「2026/12/02 09:00」；各列 `-email`、`-full-name` 有值 | — | 截圖 |
| KYU-11 | AC-2.1（無待審） | admin | mock `K3` 空清單 | `admin-kyc-pending-empty`「目前沒有待審核的認證申請」 | — | 截圖 |
| KYU-12 | AC-2.6-情境 5；BR-23；EX-20 | admin | 開 `/admin/kyc/sitters/{id}`，依序 4 組：`K4` 為 `PENDING_REVIEW`，點 `admin-kyc-sitter-btn-approve`，mock `K5` 409（`currentStatus=VERIFIED`）；`K4` 為 `PENDING_REVIEW`，`admin-kyc-sitter-input-reject-reason` 填合法原因後點 `admin-kyc-sitter-btn-reject`，mock `K6` 409（`REJECTED`）；`K4` 為 `VERIFIED`，填停權原因點 `admin-kyc-sitter-btn-suspend`，mock `K7` 409（`SUSPENDED`）；`K4` 為 `SUSPENDED`，填解除原因點 `admin-kyc-sitter-btn-unsuspend`，mock `K8` 409（`VERIFIED`）。每組 409 之後的 `K4` mock 回目標狀態 | 4 組皆不出現 `admin-kyc-sitter-error`，重新載入後 `admin-kyc-sitter-status-badge` 分別「已認證」「未通過」「已停權」「已認證」 | 每組 409 後 `K4` 被再呼叫 1 次 | 截圖 ×4 |
| KYU-13 | BR-23（`currentStatus` ≠ 目標）；EX-6（ADMIN 端） | admin | `K4` 為 `PENDING_REVIEW`；點 `admin-kyc-sitter-btn-approve`，mock `K5` 409（`currentStatus=REJECTED`），之後 `K4` 回 `REJECTED` | `admin-kyc-sitter-error`「此申請狀態已變更」，重新載入後徽章「未通過」 | `K4` 再呼叫 1 次 | 截圖 |
| KYU-14 | AC-3.5（畫面）；EX-14 | sitter、admin | sitter：mock `K9` = `PENDING_REVIEW`、`K2` 503 `STORAGE_UNAVAILABLE`，開 `/sitter/kyc`；admin：mock `K4` 503，開 `/admin/kyc/sitters/{id}` | 兩畫面皆顯示含「檔案服務暫時無法使用」的錯誤（保母 `sitter-kyc-error`、ADMIN `admin-kyc-sitter-error`）；頁面無任何 `img` 指向 `storage.googleapis.com` | — | 截圖 ×2 |
| KYU-15 | EX-17（`ORDER_BUSY` 前端處理） | sitter | mock `K2` / `K9` = `UNVERIFIED`；mock `K1` **持續**回 409 `ORDER_BUSY`（`Retry-After: 1`，攔截不限次數）；選合法兩檔送出 | `sitter-kyc-error`「系統忙碌，請稍後再試」 | `K1` 恰 2 次（自動重試一次）、兩次 `Idempotency-Key` 相同 | 截圖 + 請求紀錄 |

### 2.6 AC 追溯表

| AC | 情境 | 步驟 | 備註 |
|----|------|------|------|
| AC-1.1 | 情境 1 | KY-01、KYU-01 | — |
| AC-1.1 | 情境 2 | KY-02、KYU-02 | — |
| AC-1.2 | 情境 1–3 | KY-03、KY-04、KY-05 | 處理中 409 見 §4 |
| AC-1.3 | 情境 1 | KY-06、KY-34 | — |
| AC-1.3 | 情境 2 | KY-07 | 交錯路徑確定性見 §4 |
| AC-1.4 | — | KY-08、KYU-03 | — |
| AC-1.5 | 情境 1–5 | KY-09、KY-10、KY-11、KY-12 | magic bytes 變體見 §4 |
| AC-1.6 | 情境 1、2 | KYU-08（畫面）；§4 | 故障注入只能後端整合測試 |
| AC-1.7 | 情境 1 | KY-01、KY-14、KYU-01 | — |
| AC-1.7 | 情境 2 | KY-33、KYU-04 | — |
| AC-1.7 | 情境 3 | KY-21、KYU-05 | — |
| AC-1.8 | — | KY-15、KY-13 | — |
| AC-2.1 | — | KY-20、KYU-10、KYU-11 | 正式站有他人資料，精確清單與空清單用 mock |
| AC-2.2 | — | KY-21 | — |
| AC-2.3 | 情境 1、2 | KY-23、KY-24 | — |
| AC-2.4 | — | KY-30、KY-31、KY-32、KY-33 | — |
| AC-2.5 | 情境 1–3 | KY-35、KY-36、KY-37 | — |
| AC-2.6 | 情境 1 | KY-22、KY-26 | — |
| AC-2.6 | 情境 2 | KY-25 | — |
| AC-2.6 | 情境 3 | KY-27、KY-34 | — |
| AC-2.6 | 情境 4 | KY-28 | — |
| AC-2.6 | 情境 5 | KY-22（API）、KYU-12（畫面） | — |
| AC-2.7 | 情境 1、2 | KY-38、KY-39 | 交錯路徑確定性見 §4 |
| AC-2.8 | 情境 1、2 | §4 | 故障注入只能後端整合測試 |
| AC-3.1 | — | KY-40 | — |
| AC-3.2 | — | KY-41、KY-42 | DB / 冪等紀錄不含網址見 §4 |
| AC-3.3 | — | KY-43 | — |
| AC-3.4 | — | KY-44 | — |
| AC-3.5 | — | KYU-14（畫面）；§4 | 簽名故障只能後端整合測試 |
| AC-3.6 | 情境 1、2 | KY-50、KY-51、KY-52 | 秒級邊界見 §4 |
| AC-3.6 | 情境 3 | §4 | GCS 刪除失敗注入 |
| AC-3.7 | — | KY-55 | `KT3` 由 SD-TRUST 本次發布過渡實作（SD-IDENTITY 擁有） |

---

## 3. 權限與例外

> PRD-017 每個 EX 的對應位置；越權一律以另一個真實帳號對正式站打 API。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| KY-15、KY-44 | EX-1 | 未登入呼叫保母端與 ADMIN 端點 | 401 `UNAUTHENTICATED` |
| KY-13、KY-15、KY-43、KY-44 | EX-2 | OWNER / ADMIN 呼叫保母端；SITTER / OWNER 呼叫 ADMIN 端點 | 403 `ROLE_MISMATCH`，不含網址 |
| KY-43 | EX-3 | 保母帶他人 id 讀證件 | 保母端忽略多帶參數只回本人；ADMIN 端點 403 |
| KY-13、KY-15 | EX-4 | SITTER token 無保母 profile | 404 `NOT_FOUND`，不自動建立 |
| KY-44、KY-55 | EX-5 | ADMIN 帶不存在的 `recordId` / `sitterId`（含已註銷保母） | 404 `NOT_FOUND` |
| KY-06、KY-13、KY-25~KY-28、KY-34、KYU-07、KYU-13 | EX-6 | 不允許的轉移 | 409 `KYC_STATE_CONFLICT` + `currentStatus`，資料與通知不變 |
| KY-38、KY-39 | EX-7 | 兩位 ADMIN 同時處理 | 一個 200、一個 409 |
| KY-03 | EX-8 | 同 key 同內容 | 回放同一 `recordId` |
| KY-04 | EX-9 | 同 key 不同內容 | 422 `IDEMPOTENCY_KEY_REUSED`（處理中 409 見 §4） |
| KY-05、KY-12、KY-20、KY-23、KY-30、KY-35 | EX-10 | 缺檔、缺 key、原因空白 / 超長、multipart 超限、`size` > 100 | 400 `VALIDATION_FAILED` + `field` |
| KY-09、KY-10、KYU-06、KYU-09 | EX-11 | 非 JPEG / PNG、> 5,242,880 bytes | 422，不建紀錄、不留物件 |
| KYU-08；§4 | EX-12 | GCS 上傳失敗 | 503 `STORAGE_UNAVAILABLE`（後端行為見 §4） |
| KYU-08；§4 | EX-13 | 上傳成功、交易失敗 | 500 `INTERNAL_ERROR`（後端行為見 §4） |
| KYU-14；§4 | EX-14 | 簽發網址失敗 | 503，不含網址 |
| §4 | EX-15 | Resend 失敗 | 轉移成功、站內通知存在、Email 重試中 |
| — | EX-16 | SaaS 方案不足 | 不適用（四級相同；KY-15 S-lock 證明鎖定不擋提交） |
| KYU-15；§4 | EX-17 | `@Version` / 鎖逾時最後防線 | 409 `ORDER_BUSY` + `Retry-After: 1`；前端同 key 自動重試一次 |
| KY-07 | EX-18 | 同保母兩把 key 同時提交 | 恰一筆成功 |
| §4 | EX-19 | 停權時 enqueue 失敗 | 整筆回滾 500 |
| KY-22、KY-25、KY-34、KYU-12、KYU-13 | EX-20 | ADMIN 重送 | 409，不重複稽核 / 通知；前端依 `currentStatus` 處理 |
| §4 | EX-21 | 排程刪除時 GCS 失敗 | 不寫標記 / 稽核，下次重試 |

---

## 4. 不在 E2E 覆蓋的項目

> 後端整合測試類別依 SD-TRUST §10.1；`@DisplayName` 以 `PRD-017 AC-x.y` 開頭（doc-conventions 追溯規則）。GCS 以可注入失敗的 fake。

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.6-情境 1、EX-12（第二張上傳失敗 → 503、狀態 `UNVERIFIED`、無紀錄、無稽核、第一張物件已刪；刪除也失敗時由孤兒清除排程刪除） | 正式站無法讓 GCS 上傳失敗 | `KycSubmitFailureIntegrationTest`；刪除失敗後的清除由 `KycOrphanCleanupIntegrationTest` |
| AC-1.6-情境 2、EX-13（寫紀錄時交易失敗 → 500、稽核 0 列、兩物件已刪） | 正式站無法注入交易失敗 | `KycSubmitFailureIntegrationTest` |
| AC-1.3-情境 2 交錯路徑（落敗者已上傳兩物件後條件更新 0 列 → 回滾、刪除兩物件、409） | E2E 無法保證兩請求在「預檢後、交易前」交錯；KY-07 只驗結果不變式 | `KycSubmitConcurrencyIntegrationTest`（兩條執行緒 + latch） |
| AC-2.7 交錯路徑（兩位 ADMIN 在鎖內重驗的先後） | 同上；KY-38、KY-39 只驗結果不變式 | `KycAdminConcurrencyIntegrationTest`（核准 vs 退件、解除 vs 解除、停權 vs 停權） |
| AC-2.8-情境 1、EX-19（寫稽核後交易失敗 → 500、保母 `PENDING_REVIEW`、紀錄 `PENDING`、稽核 0、通知 0；停權時 enqueue 例外整筆回滾） | 正式站無法注入 | `KycAuditAtomicityIntegrationTest` |
| AC-2.8-情境 2、EX-15（Resend 回 500 → 退件 200、站內通知存在、Email 列狀態為重試中；最多 5 次、4xx 直接失敗） | 正式站不能讓 Resend 故障；測試帳號 `SUPPRESSED_TEST` 不呼叫 Resend | `KycNotificationIntegrationTest` + SD-NOTIFY C11 重試整合測試（Resend stub） |
| 真實 Email 內容（核准 / 退件含原因與 KYC 頁連結 / 停權含原因 / 解除不含原因；飼主停權通知） | Resend 測試模式只能寄給專案擁有者信箱 | 手動驗證：以專案擁有者信箱建立一個非 `@e2e-journey.test` 的測試保母走一輪，核對 4 封保母信與 1 封飼主信內文 |
| AC-3.2「資料庫與冪等紀錄不含簽名網址」 | 正式站無查冪等紀錄 body 的端點；E2E 只驗 201 body 無網址（KY-02、KY-03） | `KycSignedUrlIntegrationTest`、`KycSubmitIdempotencyIntegrationTest`（回放 body 不含網址） |
| AC-3.5、EX-14（簽名失敗 → 503、不含網址） | 正式站無法讓 GCS 簽名失敗；畫面行為由 KYU-14 驗 | `KycSignedUrlIntegrationTest` |
| AC-3.6-情境 1、2 的秒級邊界（被取代 `2026-11-01T00:00:00Z`，`2026-11-30T23:59:59Z` 不刪、`2026-12-01T00:00:00Z` 刪） | 正式站時鐘不可注入；E2E 以 KY-50、KY-51 的「前 10 分鐘 / 後 1 分鐘」近似 | `KycFileRetentionCronIntegrationTest`（注入 `Clock`） |
| AC-3.6-情境 3、EX-21（第二個物件刪除失敗 → 標記空、稽核 0；移除注入後再跑 → 刪除、標記、稽核 1；其他筆照常） | 正式站無法讓 GCS 刪除失敗 | `KycFileRetentionCronIntegrationTest`（GCS fake 注入） |
| AC-3.7 註銷 hook 與排程自動觸發跳過測試帳號 | KY-55 以 `KT3` + `KC1 ?sitterId=` 驗主路徑；自動觸發不處理測試帳號 | `KycFileRetentionCronIntegrationTest`、`KycTestDataEndpointsIntegrationTest` |
| EX-9 後半（同 key 處理中 → 409 `IDEMPOTENCY_IN_PROGRESS`） | 處理窗極短，無法穩定重現 | `KycSubmitIdempotencyIntegrationTest` |
| EX-17（`@Version` 衝突最後防線、鎖逾時 `ORDER_BUSY`） | 正常路徑已被列鎖 / 條件更新擋下，無法從外部觸發；畫面由 KYU-15 驗 | `KycAdminConcurrencyIntegrationTest`（繞過鎖直接併發更新） |
| magic bytes 變體（截斷 JPEG、PNG 檔頭後接 HTML、polyglot、0 byte、副檔名大寫） | 屬檢驗器單元行為，大量特製檔案 | `KycFileInspectorTest`（SEC-FILE-3） |
| 429 `RATE_LIMITED`（全域限流先於 401，CQ-85） | 非本卡規則；正式站打限流會影響其他 spec | 全域限流整合測試 |
| BR-16「稽核 append-only、`MANDATORY` 傳播」 | 傳播屬性無外部可觀察面；回滾後稽核 0 列已列於 AC-1.6 / AC-2.8 | `KycAuditAtomicityIntegrationTest` + `TrustModuleBoundaryArchTest`、`AuditAppendOnlyArchTest` |
| AC-1.7「`UNVERIFIED` 保母可儲存方案」的後端保證 | KY-14 已以真 API 驗；PRD-003 未重建 | `KycBookabilityIntegrationTest` |
| 舊資料（格式未知）簽名 `application/octet-stream` + 下載連結 | 正式站測試帳號不會有遷移前資料 | `KycSignedUrlIntegrationTest`；畫面 `sitter-kyc-legacy-file-*` / `admin-kyc-sitter-legacy-file-*` 由 e2e-author 視需要補 mock 列 |

---

## 5. 已知限制 / 待補

| # | 項目 | 影響 | 建議 |
|---|------|------|------|
| 1 | 正式站 `K3` 待審清單含其他 run 與真實資料 | KY-20 無法斷言「只列 A、B」與空清單 | 已改為相對順序 + mock（KYU-10、KYU-11） |
| 2 | KY-45 需等 305 秒 | CI 時間 | 獨立 describe（`test.describe.configure({ retries: 0 })`，不受 CI retries=2 影響）、`test.setTimeout(420_000)`（專案預設 timeout 30 秒，`test.slow()` 只有 90 秒，不夠 provision + 330 秒輪詢）；如不可接受改列手動驗證 |
| 3 | KY-07、KY-38、KY-39 的「同時」在正式站未必真正交錯 | 只驗不變式 | 交錯路徑由 §4 後端整合測試確定性驗證；e2e-author 可重複 3 次 |
| 4 | `sitter-setup` 仍接受 `kycStatus=PENDING_REVIEW` / `REJECTED` 但不建紀錄（SD-TRUST 決策 13，未採本 TS Q-5 建議） | 這類保母 `K2` / `K4` 無 `latestRecord`、`K3` 不列、`K5` / `K6` 無目標 | 本 TS 一律以真實 `K1` / `K6` 造這兩種狀態；不改 |
| 5 | 方案新增端點屬 PRD-003 / SD-003 現行版（尚未重建） | KY-14 依現行 `POST /api/sitter/plans` | PRD-003 重建後若路徑改變，KY-14 跟著改 |
| 6 | `sitter-setup.emailPreferences` 關閉「所有可關閉類別」需 SD-NOTIFY 擴充（SD-TRUST §10.2、CQ-2 仍 Open） | KY-21「已關閉所有可關閉類別仍 `SUPPRESSED_TEST`」只能在擴充後完整成立 | 現行實作已接受任意類別；可關閉類別 = `ORDER_AFFAIR`、`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL`，`ACCOUNT_AUTH` 受 DB 約束鎖定、不得帶 `false`（2026-12-11 正式站因此 400 `field=body`，見 §6）。SD-NOTIFY §13.5 T-4 實作之後（與 SD-NOTIFY 第一次發布同批），錯誤改由 `NotificationTestSupport.setEmailPreferences` 先行檢查，回 400 `VALIDATION_FAILED` `field=emailPreferences.ACCOUNT_AUTH`（未知類別為 `field=emailPreferences.{類別}`，SD-NOTIFY §6.6）；隱藏三類仍可寫 |
| 7 | C11 `?recipientUserId=` 為 SD-NOTIFY 過渡變更，隨 SD-TRUST 發布（CQ-2 已決此項） | 未部署時 KY-21、KY-24、KY-33、KY-36 的 `emailStatus` 仍為 `PENDING` | 部署順序檢查：SD-TRUST 發布後才跑本 spec |
| 8 | §2.1–§2.3 拆成 3 個互相獨立的 test（不用 `describe.serial`，retry 只重跑失敗的子模組），各自 provision 只用到的 §1.1 帳號 | 原本跨子模組共用的紀錄改在用到的 test 內自建：KY-16 的 S-rj 退件（API `SUBMIT` + `REJECT(S-rj, RR)`）；KY-26、KY-42 的 S-rej R0 / R1（API 版 KY-08：`SUBMIT` → `REJECT("  照片模糊  ")` → 以 `jpg-ok2` / `png-ok2` 再 `SUBMIT`）；KY-27、KY-28 的 S-new `PENDING_REVIEW`（`SUBMIT`）；KY-40、KY-43 的 S-png 紀錄（API 版 KY-11）；KY-41 的 BYTES-F / BYTES-S 由 §2.3 test 重走 KY-02 的畫面上傳並攔截 K1 原文（仍不與 fixture 比對）；KY-44 的 S-ap、S-sm 不需紀錄，以 `sitter-setup` 造 `VERIFIED` / `SUSPENDED`（權限失守時 K7 / K8 會成功轉移，「資料不變」有鑑別力） | timeout 依 deploy run 48778043515 實測各步驟耗時取約 2 倍：§2.1 480 秒、§2.2 780 秒、§2.3 240 秒（估算依據寫在 spec 註解） |

### 5.1 佔位符與待釐清事項的定案（SD-TRUST §10.3、§10.4；SD-SUPPLY §10.3）

**A. testid / 路由佔位符 → 定案**（保留供舊版 spec 或證據對照）

| 舊代號 | 定案 |
|--------|------|
| `TID-1` | 路由 `/sitter/kyc` |
| `TID-2`、`TID-3`、`TID-4` | `sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit` |
| `TID-5` | 欄位錯誤 `sitter-kyc-input-id-card-front-error`、`sitter-kyc-input-selfie-error`；頁面錯誤 `sitter-kyc-error` |
| `TID-6` | 路由 `/admin/kyc` |
| `TID-7`、`TID-8` | `admin-kyc-pending-row-{sitterId}`；`-email`、`-full-name`、`-submitted-at` |
| `TID-9` | `admin-kyc-pending-empty` |
| `TID-10`、`TID-14` | 路由 `/admin/kyc/sitters/{sitterId}`（審核與停權同頁） |
| `TID-11` | `admin-kyc-sitter-status-badge`、`admin-kyc-sitter-email`、`admin-kyc-sitter-full-name`、`admin-kyc-sitter-submitted-at`、`admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie` |
| `TID-12`、`TID-13` | `admin-kyc-sitter-btn-approve`；`admin-kyc-sitter-input-reject-reason`、`admin-kyc-sitter-btn-reject` |
| `TID-14` 輸入 / 按鈕 | `admin-kyc-sitter-input-suspend-reason`、`admin-kyc-sitter-btn-suspend`、`admin-kyc-sitter-input-unsuspend-reason`、`admin-kyc-sitter-btn-unsuspend` |
| `TID-15` | `admin-kyc-sitter-error` |
| `TID-16` | `sitter-kyc-form` |
| `S1` | `POST /api/sitter/plans`（SD-003 現行） |
| `S2` | SP1 `GET /api/sitter/profile` 的 `visibility`（SD-SUPPLY §10.3 `EP-SELF`） |
| `RS` | `POST /api/auth/switch-role`（SD-001） |
| `KC-EMAIL` | C11 `POST /api/internal/cron/notifications/email-dispatch?recipientUserId=` |

**B. 端點佔位符**：已定案，見 §0.2（K2 = `GET /api/sitter/kyc/me`；`latestRecord` 無紀錄時不輸出；網址鍵 `files.idCardFront.url` / `files.selfie.url`；`K8` body `unsuspendReason`；三個模組錯誤碼照 PRD 建議名）。

**C. 內部測試端點**：已定案，見 §0.3（`KT1`、`KT2`、`KC1`、`KC2` 由 SD-TRUST 提供；`KT3` 由 SD-IDENTITY 擁有、SD-TRUST 過渡實作；`sitter-setup.emailPreferences` 擴充仍待 SD-NOTIFY，§5 #6）。

**D. 待釐清問題**

| # | 問題 | 定案 | 狀態 |
|---|------|------|------|
| Q-1 | `KT1.notifications` 如何關聯因某保母 KYC 轉移產生的通知 | 不改 `notifications` 表；轉移時把 notification id 寫入稽核 payload `notificationIds`，`KT1` 以 SD-NOTIFY `findByIds` 取回 | 已決（SD-TRUST §10.4 Q-1、決策 7） |
| Q-2 | `KT1.storageObjects` 能否以 GCS list 實作 | 可，list `kyc/{sitterId}/`，只限測試帳號 | 已決（SD-TRUST §10.4 Q-2） |
| Q-3 | 飼主停權通知屬哪個偏好類別 | `ORDER_AFFAIR`；先 C11 `?recipientUserId=` 後，偏好開 → `SUPPRESSED_TEST`、偏好關 → `SKIPPED_PREFERENCE`（KY-33 O3 改為偏好關以覆蓋後者） | 已決（SD-TRUST §10.4 Q-3、CQ-3） |
| Q-4 | 帳號註銷「完成」的判定與刪除時機 | 註銷交易提交時同交易寫 `account_closed_at`；實體檔於下一次 `KC1` 刪除；`KT3` 走註銷核心；E2E 以 `KC1 ?sitterId=` 立即處理 | 已決（SD-TRUST §10.4 Q-4） |
| Q-5 | `sitter-setup` 是否拒絕 `PENDING_REVIEW` / `REJECTED` | **不採建議**：仍接受、不建紀錄（TS-005、TS-018 依賴）；本 TS 仍以真實 `K1` / `K6` 造這兩種狀態 | 已決（SD-TRUST §10.4 Q-5、決策 13） |
| Q-6 | cleanup 是否刪測試帳號的 KYC 稽核列 | 是，`KycTestSupport.purgeForUsers` 硬刪 `kyc_audit_logs`、`kyc_standings`、`kyc_records` 與物件 | 已決（SD-TRUST §10.4 Q-6） |
| Q-7 | `K2` 多帶 `sitterId` / `recordId` 時的行為 | 忽略回 200；`K2` 不宣告任何 query 參數 | 已決（SD-TRUST §10.4 Q-7） |
| Q-8 | 舊 `kyc/open` 端點移除後的回應碼 | 帶有效 token 404 `NOT_FOUND`、無 token 401；§0.2 所列舊端點一致 | 已決（SD-TRUST §10.4 Q-8） |

## 6. 本測試發現並修復的真實 bug

> 以下為重建前舊版 TS-017 的紀錄（舊 UI、舊 testid），保留供回歸參考；舊 testid 不代表新設計，新版以 §0.4 定案為準。

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|
| 2026-10-24 | 舊版驗收 N1 / N2 | `/admin/kyc` 在 390px 殼內停權工具卡落在殼外、待審欄被擠成一字一行；核准後按鈕停用外觀與可按時相同。改單欄、清單改堆疊列，`.btn-primary` 補 `:disabled` 樣式；迴歸 `ui-layout-contrast.spec.ts` N1、`admin-kyc-detail.spec.ts` U2 | 見 git 歷史 |
| 2026-10-24 | 舊版驗收 N17 | KYC 審核詳情頁左右內距被拿掉，內容比其他頁寬 24px；改回共用 `PAGE_PADDING`；迴歸 `admin-kyc-detail.spec.ts` U1 | 見 git 歷史 |
| 2026-10-25 | 舊版 fix-batch12 U7 | KYC 狀態徽章與成功訊息在淺色主題對比不足（約 1.6–2.5:1）；改用 `STATUS_TONE_STYLE` 與 `SUCCESS_TEXT_COLOR`；迴歸 `ui-layout-contrast.spec.ts` U7 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch13 K9 | 停權工具「執行停權」「解除停權」白字低對比（3.76:1、2.54:1）；改 `--color-error` + `--color-on-error`、`#047857`；迴歸 `ui-layout-contrast.spec.ts` K9 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch13 K10 | KYC 駁回 / 停權說明標題低對比；改深色字並將錯誤字改 `--color-error`；迴歸 `ui-layout-contrast.spec.ts` K10 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch14 L2 | KYC 詳情「返回待審清單」是未定義樣式的原生按鈕；改 `Button variant="secondary"`；迴歸 `ui-layout-contrast.spec.ts` L2 | 見 git 歷史 |

> 2026-12-11 正式站首跑（deploy run 48577800184）失敗均為測試端 bug，非產品 bug，不列入上表：§2.1–§2.3 前置 `S-ap` 的 `emailPreferences` 帶 `ACCOUNT_AUTH=false` 違反 `chk_pref_account_auth_locked`，`sitter-setup` 400 `field=body`（helper 常數拿掉 `ACCOUNT_AUTH`；後端 catch 補 WARN log 印 SQLSTATE 與約束名；迴歸 `InternalTestDataErrorFormatIntegrationTest.setupErrors`）。KY-45 用 `test.slow()` 只得 90 秒，必定在 330 秒輪詢前 timeout，改 `test.setTimeout(420_000)` 並單獨 retries 0。 KY-02 攔截 K1 原文同因（推測，前置修好前未跑到）：另 `trackRawRequests` 原以 `page.on('request')` 讀 `postDataBuffer()`，Chromium 對含 File / Blob 的 FormData 不帶 body（回 null），改以 `page.route` 攔截讀 body 後 `fallback()`。 KY-20（deploy run 48778043515 前兩次各卡到 20 分鐘 timeout）：正式站待審只有一頁時清單不渲染分頁列，spec 收尾讀分頁標籤的 `textContent()` 在專案未設 `actionTimeout` 下無限等待；另換頁時清單先回到載入中，舊 `nextPage` 只等「標籤 ≠ 舊值」，載入中讀到 0 列會連按兩次而跳過一頁。改為先看分頁列是否存在、換頁後等標籤 = 下一頁且列已渲染、按下一頁前先 `toBeEnabled`（10 秒內失敗不卡住）；仍以 `admin-kyc-pending-btn-next-page` 逐頁翻，K3 推算的頁碼只記為證據。

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-16 | KY-24 點通知的入口註明為平台通知第二層 `/sitter/notifications/platform` 的 `notification-item-{id}`。狀態不變 | SD-NOTIFY 實作 |
| 2026-12-12 | §0.2 `N1` 改指 SD-NOTIFY NT1（資料斷言）與 NA3 / NA2（收件者本人畫面與可見性），註明舊 `GET /api/notifications?role=` 已移除、`linkUrl` 改 `linkPath`；§0.3 `sitter-setup` 與 §5 #6 的 `emailPreferences` 400 欄位名改為 `field=emailPreferences.{類別}`，註明為 SD-NOTIFY §13.5 T-4 實作之後的行為。核准後修訂（同步實作細節，不改 AC / 斷言意圖），狀態維持 Approved | SD-NOTIFY 核准（使用者 2026-12-12）；TS-014 重寫時盤點（SD-NOTIFY §10.4、T-4） |
| 2026-12-11 | 自動化：`journeys/sitter-kyc.spec.ts` §2.1–§2.3 由 1 個 test 拆為 3 個獨立 test（§2.1 KY-01 ~ KY-16、§2.2 KY-20 ~ KY-39、§2.3 KY-40 ~ KY-44），跨子模組資料改在各 test 內自建；KY-16 操作欄改註明 S-rj 退件於 §2.1 test 內自建；新增 §5 #8；§6 補 KY-20 翻頁卡住的測試端 bug。KY 編號、斷言、證據不變。狀態維持 Approved | 正式站 E2E KY-20 卡 20 分鐘 timeout，單一 test retry 整段重跑多花約 40 分鐘 |
| 2026-12-11 | §6 補 KY-02 原文擷取的測試端 bug 說明（`trackRawRequests` 改 `page.route`）。狀態維持 Approved | 正式站 E2E PE-18 同 helper 失敗，KY-02 同因 |
| 2026-12-11 | KY-45、§5 #2 改為獨立 describe、`test.setTimeout(420_000)`、retries 0；§6 補 KY-45 timeout 說明。狀態維持 Approved | 正式站 E2E KY-45 90 秒 timeout |
| 2026-12-11 | §0.3、§1.1 `S-ap` / `S-sm`、§5 #6 明列可關閉類別 4 類，註明 `ACCOUNT_AUTH` 受 DB 約束鎖定不可關；§6 補正式站首跑測試端 bug 說明。狀態維持 Approved | 正式站 E2E `sitter-setup` 400（`chk_pref_account_auth_locked`） |
| 2026-12-10 | 自動化：`journeys/sitter-kyc.spec.ts`（KY-01 ~ KY-45）、`journeys/sitter-kyc-retention.spec.ts`（KY-50 ~ KY-55）、`sitter-kyc-ui.spec.ts`（KYU-01 ~ KYU-15）；§1.4 fixture 改於執行時產生（`e2e/support/imageFixtures.ts`），不放 `frontend/e2e/fixtures/kyc/` | /e2e-write |
| 2026-12-10 | 狀態改 Approved | 使用者核准 |
| 2026-12-10 | 依 Approved SD-TRUST §10.3 / §10.4 / §14 與 SD-SUPPLY §10.3 / §11.3 R-8b 回填：§0.2–§0.4 改為定案路徑、testid、稽核 / 通知 / 錯誤碼值，`TID-*`、`S1`、`S2`、`RS`、`KC-EMAIL` 全數替換（舊代號對照留 §5.1 A）；K2 = `GET /api/sitter/kyc/me`、無紀錄時 `latestRecord` 不輸出；KY-02 保存攔截的 K1 原文與 part bytes，KY-03 改以攔截原文原樣回放，KY-41 SHA-256 改比對攔截 bytes；KY-21 / 24 / 33 / 36 讀 `emailStatus` 前呼叫 C11 `?recipientUserId=`；KY-33 Q-3 已決 `ORDER_AFFAIR`，O3 改偏好關斷言 `SKIPPED_PREFERENCE`；KY-14 舊端點補 `GET /api/sitter/kyc/status`、`POST /api/sitter/kyc` 404；KY-15 補 K9；KY-55 補 `accountClosedAt` 與已註銷 K4 404（CQ-13）；§2.5 mock 一律同時 mock K2 與 K9、文案改定案、KYU-06 大小案例改 `png-noise-4096`、新增 KYU-15（`ORDER_BUSY` 自動重試一次）；§3 EX-17 碼定為 `ORDER_BUSY`；§4 改填 SD-TRUST §10.1 類別名；§5 / §5.1 Q-1~Q-8 標已決（Q-5 未採建議）。狀態維持 Draft | SD-TRUST、SD-SUPPLY 核准（使用者 2026-12-10） |
| 2026-12-07 | 全文重寫：依 Approved PRD-017（AC-1.1 ~ AC-3.7，23 條）撰寫；旅程 `KY-` 45 列（§2.1–§2.4）+ mock `KYU-` 14 列（§2.5）；新增 AC 追溯表（§2.6）、EX 對應（§3）、後端整合測試範圍（§4）；SD-TRUST 未出，端點 / testid / 內部端點以 `K*` / `TID-*` / `KT*` / `KC*` 佔位並列 §5.1；刪除舊 `gated`、`isOpen`、「保母休息中」斷言（PRD-017 §9.1 X-6）；通知不可關閉依 baseline §3.6 CQ-73（2026-12-07 修訂）；停權語意依 PRD-005 `PAUSED` / 403 `SUBSCRIPTION_LOCKED`、飼主文案依 CQ-18；舊版 bug 紀錄移入 §6 表格。狀態 Draft | PRD-017 核准（使用者 2026-12-07）；§9.1 X-6 |
