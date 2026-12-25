# TS-014: 通知中心、Email 投遞與通知偏好

| 項目 | 內容 |
|------|------|
| 狀態 | Approved 2026-12-15 |
| 對應 PRD | PRD-014（Approved 2026-12-12，AC 24 條：子模組 1 / 2 / 3 各 8 條）；前置資料與觸發事件另用到 PRD-005（O1 送單 → N-01）、PRD-006（報價 → N-02）、PRD-007（憑證駁回 → N-10）、PRD-027（婉拒 → N-04）、PRD-017（KYC 核准 → N-37、停權 → N-40）、PRD-001（角色切換）、PRD-000（帳號註銷，Draft，只用 KT3 造前提） |
| 對應 SD | SD-NOTIFY（Approved 2026-12-12：NA1–NA8、NC1–NC2、NT1–NT3、§6.4 判定順序、§9.1 testid、§9.4 路由守衛、§10.3 E2E 範圍、§10.4 現有 E2E 盤點）；SD-ORDER E1、E2、E6、E7、E11、E15、`GET /orders/{orderId}/inspect`、§10.4（`provision-account`、`sitter-setup`、`owner-setup`、`cleanup-e2e-journeys`）；SD-TRUST K1、K4、K5、K7、KT3；SD-FRONTEND-SPEC §4（`btn-role-toggle`、testid 命名）、§4.1（mock 隔離） |
| 類型 | 旅程（打真後端，§2.1–§2.4）：角色隔離、依對象彙整、已讀、越權、判定順序、偏好判定、測試網域抑制、範圍參數、保留期限、路由守衛；模組（mock 後端，`assertNoUnmockedApi`，§2.5）：真後端造不出的資料（不安全連結、舊路徑、錯誤回應、徽章邊界）；Resend 實際回應（2xx / 429 / 408 / 5xx / 409 / 其他 4xx）、租約過期、並行搶單、遷移由後端整合測試覆蓋（§4） |
| 自動化路徑 | 旅程 `frontend/e2e/journeys/notification-center.spec.ts`（§2.1，前綴 `NF-`）、`frontend/e2e/journeys/notification-role-guard.spec.ts`（§2.2，前綴 `RG-`）、`frontend/e2e/journeys/notification-delivery.spec.ts`（§2.3，前綴 `ND-`）、`frontend/e2e/journeys/notification-preferences.spec.ts`（§2.4，前綴 `NP-`）；模組 `frontend/e2e/notification-links.spec.ts`（§2.5，整份重寫，前綴 `NL-`）；現有 spec 改寫點見 §5.2 |
| 自動化狀態 | 🟡 已撰寫、待正式站執行（2026-12-16：§2.5 NL-01 ~ NL-10 本機綠燈；§2.1 ~ §2.4 NF / RG / ND / NP 四支旅程 spec 已撰寫，lint / tsc 通過，新後端部署後由 e2e-runner 對正式站執行；§5.2 現有 spec 改寫完成） |

> 取代 2026-05 舊版 TS-014（舊平鋪列表、頁首鈴鐺、他人通知 404、`?role=` 篩選、站內偏好開關，皆已被 PRD-014 §9.1 G-1 ~ G-15 推翻）。本 TS 只依 PRD-014、DOMAIN-BASELINE 與 Approved SD 撰寫，**未參考程式碼**。
> SD 未定義的畫面元素（例：訂單詳情頁的落地斷言）以業務名稱描述，由 e2e-author 依該頁 SD 的 testid 對應。

---

## 0. 共用約定

### 0.1 一般約定

| 項目 | 約定 |
|------|------|
| 帳號 | 一律 `{代號}-{runId}@e2e-journey.test`，以 `POST /api/internal/test-data/provision-account`（`roles[]`、`displayName`、`sitterProfile`）建立後走真實登入取 token（SD-ORDER §10.4）。每個 test 自己 provision，可獨立重跑 |
| 角色切換 | 畫面：開 `/demo`（現況角色切換入口所在頁，SD-NOTIFY §9.3）點 `btn-role-toggle`；API：`POST /api/auth/switch-role`，`targetRole` 飼主身分值沿用後端現行 `CLIENT`（TS-018 §1.1 `U` 已記錄後端不收 `OWNER`）、保母 `SITTER` |
| 日期記號 | `D+n` = 今天 + n 天（Asia/Taipei），「今天」取 E31 回應 `serverTime` 換算，不用執行機時鐘（同 TS-017 §0.1） |
| 時間記號 | `now` = 步驟開始時 E31 `serverTime`；`now−2d` = 往前 2 天，截到整分鐘。NT2 `createdAt` 一律用相對時間（不用 PRD 範例的 `2026-12-10T02:00:00Z`，避免日後超過 90 天被清理或與真實時間錯置）；畫面預期時間 = 該 UTC 值換成 Asia/Taipei 的 `YYYY-MM-DD HH:mm` |
| `emailStatus` 讀法 | 一律讀 NT1 `content[].emailStatus`。正式站 Cloud Scheduler 觸發的 NC1（不帶參數）**排除測試帳號**（SD-NOTIFY §4.3 候選），所以測試帳號的列在 E2E 主動呼叫 NC1 前恆為 enqueue 當下的值（`PENDING` / `SKIPPED_PREFERENCE` / `SKIPPED_ACCOUNT_CLOSED`）；呼叫 `NC1 ?recipientUserId=` 後，`PENDING` 轉 `SUPPRESSED_TEST`（D6）。E2E 永遠看不到 `SENT` / `FAILED`（測試網域不呼叫 Resend），這兩值只由 §4 整合測試斷言 |
| 計數基準 | 「通知 +n」= 該步驟前後各讀一次 NT1（同一 `recipientUserId` + `recipientRole`）的 `totalElements` 差值 |
| 「回應一致」 | 比對 `code`、`message`、`payload`，排除 `traceId`、`timestamp` |
| 徽章 / 圓點更新 | NA4 前端輪詢 60 秒（SD-NOTIFY §9.3），斷言徽章前先 `page.reload()` 或等 NA5 / NA6 成功後的 invalidate 重抓，不靠等待輪詢 |

> **正式站安全守則（必讀）**
> 1. **NC2 一律帶 `?recipientUserId={測試帳號}`**（SD-NOTIFY CQ-14）。**禁止呼叫不帶參數的 NC2**：那是全站清理，會刪正式站所有建立滿 90 天的通知。連 403（secret 錯誤）的負向測試也帶 `?recipientUserId=`，萬一 secret 檢查失效也只會動到測試帳號。
> 2. NC1 一律帶 `?recipientUserId=` 或 `?orderId=`（指向雙方皆測試帳號的訂單）。
> 3. 「非測試帳號」的範圍檢查（AC-1.7 情境 2、AC-2.8 / CQ-14 的 404）一律以**隨機 UUID**（不存在的帳號）代入，不使用任何真實使用者 id；真實非測試帳號的分支由 §4 整合測試覆蓋。

### 0.2 業務端點（SD-NOTIFY §6.2）

| 代號 | 路徑 | 呼叫者 | 備註 |
|------|------|-------|------|
| NA1 | `GET /api/notifications/groups?page=&size=` | OWNER / SITTER | 第一層；`platform`（只在 `page=0` 且有平台通知時輸出）、`content[]`（`subjectUserId`、`subjectDisplayName`、`subjectClosed`、`unreadCount`、`latest.title` / `latest.createdAt`）、`totalElements` |
| NA2 | `GET /api/notifications/groups/{subjectUserId}/items?page=&size=` | 同上 | 第二層；`content[]`（`id`、`type`、`title`、`content`、`linkPath`、`isRead`、`readAt`、`createdAt`）依 `createdAt DESC` |
| NA3 | `GET /api/notifications/groups/platform/items` | 同上 | 平台通知第二層，不輸出 `subject` |
| NA4 | `GET /api/notifications/unread-count` | 同上 | `unreadCount`（實數不封頂）、`otherRoleHasUnread`、`otherRoleAvailable` |
| NA5 | `POST /api/notifications/{notificationId}/read` | 同上 | 回 `id`、`isRead`、`readAt`；重送回原 `readAt` |
| NA6 | `POST /api/notifications/read-all` | 同上 | 回 `updated` |
| NA7 | `GET /api/notifications/preferences` | 同上 | `items` 固定兩列：`ORDER_AFFAIR`（`editable=true`）、`ACCOUNT_AUTH`（`enableEmail=true`、`editable=false`） |
| NA8 | `PUT /api/notifications/preferences` | 同上 | body `category`、`enableEmail`、（舊相容）`enableInApp`；回同 NA7 |
| 舊端點 | `GET /api/notifications`（平鋪列表） | — | 已移除，新後端不映射（SD-NOTIFY §6.2 末段） |
| E1、E2、E6、E7、E11、E15、E31 | 送單、訂單詳情、報價、婉拒、上傳憑證、駁回憑證、預約頁 context | — | SD-ORDER §6.3 |
| K1、K4、K5、K7 | KYC 提交、ADMIN 讀保母、核准、停權 | — | SD-TRUST §6.2（程序同 TS-017 §1.2 `SUBMIT` / `APPROVE` / `SUSPEND`） |

### 0.3 內部端點（皆帶 `X-Internal-Secret`；只接受 `@e2e-journey.test` 帳號，否則 404）

| 代號 | 路徑 | 用途 |
|------|------|------|
| NT1 | `GET /api/internal/test-data/notifications?recipientUserId=&recipientRole=&type=&page=0&size=50` | 平鋪查詢某測試帳號的通知（含 `emailStatus`、`emailAttempts`、`mandatory`、`category`、`subjectUserId`、`relatedOrderId`、`linkPath`、`isRead`、`readAt`、`createdAt`）。**本 TS 所有「DB 僅 n 筆」「狀態為 X」的斷言都以 NT1 查** |
| NT2 | `POST /api/internal/test-data/notifications` | 造通知：`recipientUserId`、`recipientRole`、`subjectUserId`（可空 = 平台）、`type`、`params`、`relatedOrderId`、`linkPath`、`count`（1–150）、`createdAt`、`isRead`；經真實 `enqueue`（`category` / `mandatory` 取範本） |
| NT3 | `POST /api/internal/test-data/notifications/{notificationId}/shift-time` | body `minutes`（負值 = 提前），平移 `created_at` |
| NC1（C11） | `POST /api/internal/cron/notifications/email-dispatch?recipientUserId=` 或 `?orderId=` | 回 `job`、`processed`、`skipped`、`failed`、`startedAt`、`finishedAt`；範圍指向非測試資料或不存在 → 404 |
| NC2 | `POST /api/internal/cron/notifications/cleanup?recipientUserId=` | **必帶參數**（§0.1 守則）；回同 NC1 格式，`processed` = 刪除列數 |
| inspect | `GET /api/internal/test-data/orders/{orderId}/inspect` | `notifications[]`（`type`、`recipientUserId`、`recipientRole`、`mandatory`、`emailStatus`）作訂單維度交叉核對 |
| KT3 | `POST /api/internal/test-data/accounts/{userId}/close` | 帳號註銷（SD-IDENTITY 擁有、SD-TRUST 過渡實作）；204；有未結束訂單 → 400 |
| `sitter-setup` / `owner-setup` | SD-ORDER §10.4 | `emailPreferences` 改經 `NotificationTestSupport.setEmailPreferences`：可寫五類；`ACCOUNT_AUTH=false` 或未知類別 → 400 `field=emailPreferences.{類別}`（SD-NOTIFY §6.6） |

### 0.4 路由與 testid（SD-NOTIFY §9.1、§9.4）

| 畫面 | 路由 | testid |
|------|------|--------|
| 第一層 | `/sitter/notifications`、`/owner/notifications` | `notification-group-platform`、`notification-group-{subjectUserId}`、`notification-group-{key}-name`、`-unread`、`-latest-title`、`-latest-time`、`notification-groups-btn-read-all`、`notification-groups-btn-prev`、`notification-groups-btn-next`、`notification-groups-loading`、`notification-groups-empty`、`notification-groups-error`、`notification-groups-btn-retry`（`{key}` = `platform` 或 subjectUserId） |
| 第二層 | `/sitter/notifications/{subjectKey}`、`/owner/notifications/{subjectKey}`（`subjectKey` = UUID 或 `platform`） | `notification-detail-btn-back`、`notification-detail-title`、`notification-item-{id}`、`notification-item-{id}-title`、`-content`、`-time`、`-unread-dot`、`notification-detail-btn-prev`、`notification-detail-btn-next`、`notification-detail-loading`、`notification-detail-empty`、`notification-detail-error` |
| 偏好 | `/preferences`（入口：`/demo` 的 `btn-go-preferences`；「我的」頁待 SD-FRONTEND-SPEC F-1 定義後改） | `preferences-toggle-order-affair-email`、`preferences-toggle-account-auth-email`（`disabled`）、`preferences-account-auth-locked-note`、`preferences-order-affair-mandatory-note`、`preferences-loading`、`preferences-error`、`preferences-save-error` |
| 全站 | — | `nav-bottom-notifications`、`nav-bottom-notifications-badge`、`btn-role-toggle`、`btn-role-toggle-unread-dot` |
| 路由守衛 | 任何 `/owner/*`、`/sitter/*` | `role-switch-prompt`、`role-switch-prompt-message`、`role-switch-prompt-btn-confirm`、`role-switch-prompt-btn-cancel`、`role-switch-guard-loading` |

**定案文案**：守衛對話框「此頁面屬於飼主身分，是否切換？」/「此頁面屬於保母身分，是否切換？」；`preferences-account-auth-locked-note`「帳號與安全通知無法關閉」；`preferences-order-affair-mandatory-note`「關閉後，付款提醒、付款逾期取消、付款憑證被駁回、平台作廢付款或補款的通知仍會寄送 Email」；空狀態「目前沒有通知」；已註銷對象「已註銷使用者」；無名稱對象「未命名使用者」。

---

## 1. 前置資料

> 不寫死 UUID。可預約保母的標準設定（下稱「可預約設定」）= `sitter-setup`：`tier=FREE`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`、`profileVisible=true`、`payoutAccount` 四欄、`plans=[P1（單價 500、CAT）]`。飼主標準設定 = `owner-setup`：1 隻貓。偏好未特別寫者不帶 `emailPreferences`（= 預設全開）。

### 1.1 帳號

**`journeys/notification-center.spec.ts`**

| 代號 | 角色 | 建立方式 | 用途 |
|------|------|---------|------|
| `U` | OWNER + SITTER | `roles=[OWNER, SITTER]`、`displayName`「雙角色U」；可預約設定 + 飼主標準設定（`owner-setup` 1 隻貓，`BOOK(U, C)` 送單需要毛孩） | AC-2.1–2.4、2.6、2.7、2.8 主角 |
| `A`、`B`、`D` | OWNER | `displayName` 分別「飼主A」「飼主B」「飼主D」；`A` 飼主標準設定 | `U` 保母身分的三個對象 |
| `C` | SITTER | `roles=[SITTER]`、`displayName`「保母C」；可預約設定 | `U` 飼主身分的對象；「只有 SITTER profile」對照（AC-2.6） |
| `V` | SITTER | `roles=[SITTER]` | 他人通知（BOLA） |
| `Z0` | SITTER | `roles=[SITTER]`，不造任何通知 | 未讀 0 |
| `X`、`Y` | SITTER、OWNER | 各 `provision-account` | `X` 收 120 則未讀，對象 `Y` |
| `P`、`O2` | SITTER、OWNER | `P`：`displayName`「停權保母P」、可預約設定；`O2`：飼主標準設定 | AC-2.2 情境 2（N-40） |
| `S-cl`、`O-cl` | SITTER、OWNER | `O-cl` `displayName`「將註銷飼主」 | AC-1.8 情境 3 |
| `R`、`R-o` | SITTER、OWNER | 各 `provision-account` | AC-2.8 情境 3 保留期限 |
| `admin` | ADMIN | `roles=[ADMIN]` | AC-2.7、K7 |

**`journeys/notification-role-guard.spec.ts`**

| 代號 | 角色 | 建立方式 | 用途 |
|------|------|---------|------|
| `Ug` | OWNER + SITTER | 同 `U` | AC-2.5 主角 |
| `Ag` | OWNER | 飼主標準設定 | 向 `Ug` 送單 |
| `Cg` | SITTER | 可預約設定 | `Ug` 以飼主身分向他送單 |
| `Wg` | OWNER | `roles=[OWNER]` | 只有 OWNER profile |
| `admin` | ADMIN | `roles=[ADMIN]` | 守衛對 ADMIN 不提示 |

**`journeys/notification-delivery.spec.ts`**

| 代號 | 角色 | 建立方式 | 用途 |
|------|------|---------|------|
| `T`、`T-o` | SITTER、OWNER | `T` 可預約設定；`T-o` 飼主標準設定 | AC-1.1 情境 1、AC-1.7、AC-1.6 情境 2 |
| `S-off` | SITTER | 可預約設定 + `emailPreferences.ORDER_AFFAIR=false` | AC-1.2 情境 1、AC-1.3 站內面 |
| `O-dec` | OWNER | `displayName` = §1.2 `xss-name`；飼主標準設定 + `emailPreferences.ORDER_AFFAIR=false` | AC-1.2 情境 4 |
| `Z`、`Z-o` | SITTER、OWNER | 各 `provision-account`，`Z` 無任何訂單 | AC-1.8 情境 2 |

**`journeys/notification-preferences.spec.ts`**

| 代號 | 角色 | 建立方式 | 用途 |
|------|------|---------|------|
| `P-new` | SITTER | `roles=[SITTER]`，不帶偏好 | AC-3.1 預設值 |
| `U2` | OWNER + SITTER | `roles=[OWNER, SITTER]`；可預約設定；飼主標準設定 | AC-3.2、3.6 |
| `O-u2` | OWNER | 飼主標準設定 | 向 `U2` 送單兩次 |
| `S-q` | SITTER | 可預約設定 | 報價給 `U2`（飼主身分） |
| `S-kyc` | SITTER | `roles=[SITTER]`、`sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30`（`UNVERIFIED`） | AC-3.3（之後走真實 `SUBMIT` + `APPROVE`） |
| `S-rj`、`O-rj` | SITTER、OWNER | `S-rj` 可預約設定；`O-rj` 飼主標準設定 + `emailPreferences.ORDER_AFFAIR=false` | AC-3.4 憑證駁回 |
| `admin` | ADMIN | `roles=[ADMIN]` | AC-3.7、K5 |

### 1.2 測試字串與檔案

- `xss-name`：`<img src=x onerror=alert(1)>B`（不含 CR / LF；控制字元與主旨淨化只能在整合測試以資料注入驗，見 §4）。`provision-account` 接受此 `displayName`（§5.1 #6 已確認）。
- 付款憑證圖片：沿用 TS-005 / TS-007 的憑證 fixture（`frontend/e2e/support/imageFixtures.ts` 執行時產生）。
- KYC 檔案：沿用 TS-017 §1.4 `jpg-ok`、`png-ok`。

### 1.3 程序

| 程序 | 步驟 | 結果 |
|------|------|------|
| `BOOK(o, s, D+n)` | `o` 以 E1 送單（P1、首日 `D+n`、每日 1 次、`expectedAmount` 取 E31 試算），`Idempotency-Key` 新 UUID | 201，記 `orderId`；`s` 收 N-01 `NEW_BOOKING_REQUEST`（對象 `o`、連結 `/sitter/orders/{orderId}`） |
| `QUOTE(s, order)` | `s` 以 E6 原價報價 | 200；飼主收 N-02 `QUOTE_SENT`（首日 ≥ `D+20` 時未達付款提醒點，PRD-006 BR-11；不足則會變 N-03 mandatory） |
| 確認鏈 | 同 TS-005 §1（E1 → E6 → E11 → E14） | `CONFIRMED` |
| `SUBMIT` / `APPROVE` / `SUSPEND` | 同 TS-017 §1.2 | — |
| `SEED(r, role, subject, type, link, opts)` | NT2：`recipientUserId=r`、`recipientRole=role`、`subjectUserId=subject`（`null` = 平台）、`type`、`linkPath=link`，`opts` 含 `relatedOrderId`、`createdAt`、`isRead`、`count` | 回 `notificationIds` |
| `DISPATCH(u)` | NC1 `?recipientUserId={u}` | 200 |

本 TS 用的 NT2 `type` 一律選**無必填參數**的範本（避免金額 / 時間型別經字串 map 傳入的不確定性）：`ORDER_ACTIVATED`（標題 / 內容「訂單啟動成功」）、`ORDER_COMPLETED_BY_OWNER`（「飼主已確認結案」）、`KYC_APPROVED`（「實名認證已通過」）。

### 1.4 `U` 的前提資料（NF-01 建立；對應 PRD AC-2.x 前提，時間改相對值）

| 代號 | 收件角色 | 對象 | 建立 | 時間 | 已讀 | 連結 |
|------|---------|------|------|------|------|------|
| `ord-AU` | — | — | `BOOK(A, U, D+3)` | — | — | — |
| `nA1` | SITTER | `A` | `ord-AU` 送單時真實產生的 N-01 | `now`（最新） | 否 | `/sitter/orders/{ord-AU}` |
| `nA2` | SITTER | `A` | `SEED(U, SITTER, A, ORDER_ACTIVATED, /sitter/orders/{ord-AU}, relatedOrderId=ord-AU, createdAt=now−2d)` | `now−2d` | 否 | 同左 |
| `nB` | SITTER | `B` | `SEED(U, SITTER, B, ORDER_COMPLETED_BY_OWNER, /sitter/orders, createdAt=now−3d, isRead=true)` | `now−3d` | 是 | `/sitter/orders` |
| `nD` | SITTER | `D` | 同 `nB`，對象 `D`、`createdAt=now−5d` | `now−5d` | 是 | `/sitter/orders` |
| `nK` | SITTER | 平台 | `SEED(U, SITTER, null, KYC_APPROVED, /sitter/kyc, createdAt=now−4d)` | `now−4d` | 否 | `/sitter/kyc` |
| `ord-UC` | — | — | `U` 切飼主身分 `BOOK(U, C, D+3)` | — | — | — |
| `nC` | OWNER | `C` | `SEED(U, OWNER, C, ORDER_ACTIVATED, /owner/orders/{ord-UC}, relatedOrderId=ord-UC, createdAt=now−1d)` | `now−1d` | 否 | `/owner/orders/{ord-UC}` |
| `nV` | SITTER（`V`） | `B` | `SEED(V, SITTER, B, ORDER_ACTIVATED, /sitter/orders, createdAt=now−1d)` | — | 否 | — |

結果：`U` 保母身分未讀 3（`nA1`、`nA2`、`nK`）、群組 4（平台 + A、B、D；D 為 PRD 前提之外加的第三個對象，供 AC-2.8 分頁，SD-NOTIFY §10.3 S13）；飼主身分未讀 1（`nC`）。

清除：`cleanup-e2e-journeys` → `NotificationTestSupport.purgeForUsers`（`DELETE notifications WHERE user_id IN (:ids) OR subject_user_id IN (:ids)`、`DELETE notification_preferences WHERE user_id IN (:ids)`，SD-NOTIFY §6.6）；訂單相關通知另由 SD-ORDER cleanup 依 `related_order_id` 刪除。NT2 造的列、KT3 註銷後的帳號、NC2 已刪的列皆在範圍內（KT3 註銷只設 `is_deleted`、email 不變，cleanup 仍認得，§5.1 #5）。

---

## 2. 測試步驟

> 步驟 ID 前綴：`NF-` 通知中心、`RG-` 路由守衛、`ND-` 投遞、`NP-` 偏好、`NL-` mock。e2e spec 的 `step()` / `apiStep()` 標籤必須以同一 ID 開頭。
> 「API / 資料斷言」欄的 NT1 查詢一律帶 `recipientUserId` + `recipientRole`，必要時加 `type`。

### 2.1 通知中心（`journeys/notification-center.spec.ts`，前綴 `NF-`）

**test 1：`U` 主流程（NF-01 ~ NF-13，依序執行，單一 test）**

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NF-01 | 前置（§1.4） | 系統 | 依 §1.4 建立 `ord-AU`、`nA2`、`nB`、`nD`、`nK`、`ord-UC`、`nC`、`nV` | — | `BOOK` 201；NT2 各回 1 個 id；NT1(`U`, SITTER) `totalElements=5`、未讀 3；NT1(`U`, OWNER) 1 則 `nC`；NT1(`C`, SITTER, `NEW_BOOKING_REQUEST`) 1 則（`ord-UC` 送單產生） | API JSON |
| NF-02 | AC-2.6-情境 1；BR-15 | U（SITTER） | 以保母身分登入，開 `/sitter/notifications`；再開 `/demo` | `nav-bottom-notifications-badge` 文字「3」；`/demo` 上 `btn-role-toggle-unread-dot` 可見（不顯示數字） | 頁面發出的 NA4 → 200 `{ unreadCount: 3, otherRoleHasUnread: true, otherRoleAvailable: true }` | 截圖 ×2 + API JSON |
| NF-03 | AC-2.2-情境 1；AC-2.1（SITTER 不見 C）；BR-12、BR-13、BR-16、BR-21 | U（SITTER） | 開 `/sitter/notifications` | 群組由上到下：`notification-group-platform`（名稱「平台通知」、`-unread`「1」）→ `notification-group-{A}`（`-name`「飼主A」、`-unread`「2」、`-latest-title`「新預約申請」、`-latest-time` = `nA1.createdAt` 的 Asia/Taipei `YYYY-MM-DD HH:mm`）→ `notification-group-{B}`（無 `-unread` 元素）→ `notification-group-{D}`；頁面無 `notification-group-{C}` | NA1 → 200：`platform.unreadCount=1`、`platform.latest.title`「實名認證已通過」；`content[].subjectUserId` 依序 `[A, B, D]`；`content[0].unreadCount=2`、`subjectClosed=false`；`totalElements=3`（平台不計入） | 截圖 + API JSON |
| NF-04 | AC-2.8-情境 1（E2E 範圍：3 個對象換頁，SD-NOTIFY §10.3） | U（SITTER） | 以 U 的 SITTER token 呼叫 NA1 `?page=0&size=2`、`?page=1&size=2` | — | 第 0 頁：有 `platform`、`content` = `[A, B]`、`totalElements=3`；第 1 頁：`content` = `[D]`、**無** `platform` 鍵 | API JSON |
| NF-05 | AC-2.8-情境 2；EX-10 | U（SITTER） | NA1 `?size=101`、`?size=100`、`?page=-1`；NA2（`A`）`?size=101`、`?size=100` | — | `size=101` → 400 `VALIDATION_FAILED`、`payload.field=size`、`payload.max=100`（NA1、NA2 各一）；`size=100` → 200（各一）；`page=-1` → 400 `field=page` | API JSON |
| NF-06 | AC-2.3；BR-12、BR-14、BR-21 | U（SITTER） | 點 `notification-group-{A}`；之後點 `notification-detail-btn-back` | 進入後 URL `/sitter/notifications/{A}`；`notification-detail-title`「飼主A」；`notification-item-{nA1}` 在 `notification-item-{nA2}` 之上；兩則各有 `-title`、`-content`、`-time`（符合 `^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$` 且等於各自 `createdAt` 換算值）、`-unread-dot` 可見；點返回後 URL `/sitter/notifications`、群組列表可見 | NA2 → 200、`content` 依序 `[nA1, nA2]`、兩者 `isRead=false`；進入第二層期間**無** NA5 請求；NT1 `nA1`、`nA2` 仍 `isRead=false` | 截圖 ×2 + API JSON |
| NF-07 | AC-2.4-情境 1；BR-14、BR-17 | U（SITTER） | 再進 `/sitter/notifications/{A}`，點 `notification-item-{nA1}`；導向後返回 `/sitter/notifications` 並 reload | 點擊後 URL = `/sitter/orders/{ord-AU}`，保母訂單詳情頁渲染（以 SD-ORDER §9.1 該頁狀態徽章斷言）；返回後 `notification-group-{A}-unread`「1」；`nav-bottom-notifications-badge`「2」 | NA5 恰 1 次 → 200 `{ id: nA1, isRead: true, readAt }`；NT1 `nA1` `isRead=true`、`readAt` = NA5 回應值；NA4 `unreadCount=2` | 截圖 ×2 + API JSON |
| NF-08 | AC-2.4-情境 3；EX-8 | U（SITTER） | 以 API 對 `nA1` 再呼叫 NA5 | — | 200、`readAt` 與 NF-07 相同；NT1 `nA1.readAt` 不變 | API JSON |
| NF-09 | AC-2.1；BR-11；EX-5；EX-21 | U | 開 `/demo` 點 `btn-role-toggle` 切到飼主；開 `/owner/notifications`；再以 U 的 OWNER token 呼叫 NA1 `?role=SITTER`、NA4 `?role=SITTER`、NA5（`nA2`） | 只有 `notification-group-{C}`（`-unread`「1」）；無 `notification-group-platform`、無 A / B / D 群組 | 切換請求 `POST /api/auth/switch-role` 200；NA1 `?role=SITTER` → 200、`content` = `[C]`、無 `platform` 鍵；NA4 `?role=SITTER` → `unreadCount=1`、`otherRoleHasUnread=true`；NA5（`nA2`）→ 403 `ROLE_MISMATCH`，NT1 `nA2` 仍 `isRead=false` | 截圖 + API JSON |
| NF-10 | AC-2.7；BR-11 判定順序；EX-2、EX-3、EX-4 | U、admin、匿名 | 依序：(a) U（OWNER token）NA5(`nV`)；(b) U 切回保母，SITTER token NA5(`nV`)；(c) U NA5(隨機 UUID)；(d) U NA5(`not-a-uuid`)；(e) admin NA1、NA4、NA5(隨機 UUID)；(f) 無 token NA5(隨機 UUID) | — | (a) 403 `FORBIDDEN`（不是 `ROLE_MISMATCH`：第 4 步先於第 5 步，不洩漏他人通知收件角色）；(b) 403 `FORBIDDEN`；(c) 404 `NOT_FOUND`；(d) 400 `VALIDATION_FAILED`；(e) 三者皆 403 `ROLE_MISMATCH`（NA5 對不存在 id 仍回 `ROLE_MISMATCH`：第 2 步先於第 3 步）；(f) 401 `UNAUTHENTICATED`（第 1 步先於第 3 步）；NT1(`V`) `nV` 仍 `isRead=false`、`readAt` 不存在 | API JSON |
| NF-11 | AC-2.6-情境 3；BR-14；EX-8 | U（SITTER） | 開 `/sitter/notifications` 點 `notification-groups-btn-read-all`；再點一次；開 `/demo` | 第一次後 `nav-bottom-notifications-badge` 不存在、所有群組無 `-unread`；`/demo` 上 `btn-role-toggle-unread-dot` **仍可見**（OWNER 仍有未讀） | 第一次 NA6 → 200 `{ updated: 2 }`（`nA2`、`nK`；`nA1` 已於 NF-07 讀過）；第二次 → 200 `{ updated: 0 }`；NT1(`U`, SITTER) 全部 `isRead=true`；NT1(`U`, OWNER) `nC` 仍 `isRead=false`；NA4 `{ unreadCount: 0, otherRoleHasUnread: true, otherRoleAvailable: true }` | 截圖 ×2 + API JSON |
| NF-12 | AC-2.6-情境 1（OWNER 全讀後圓點消失） | U | 切飼主身分，開 `/owner/notifications` 點 `notification-groups-btn-read-all`；開 `/demo` 點 `btn-role-switch-sitter` 切回保母 | `btn-role-toggle-unread-dot` 不存在 | OWNER NA6 `{ updated: 1 }`；切回後 SITTER NA4 `{ unreadCount: 0, otherRoleHasUnread: false, otherRoleAvailable: true }` | 截圖 + API JSON |
| NF-13 | AC-2.6-情境 1（只有 SITTER profile） | C | 以 C 的 token 呼叫 NA4 | — | `otherRoleHasUnread=false`、`otherRoleAvailable=false`；`unreadCount` ≥ 1（NF-01 的 N-01） | API JSON |

**test 2：徽章邊界（NF-20 ~ NF-21）**

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NF-20 | AC-2.6-情境 2（未讀 0）；BR-15 | Z0 | 登入，開 `/sitter/notifications` | `notification-groups-empty`「目前沒有通知」；`nav-bottom-notifications-badge` 不存在 | NA4 `unreadCount=0`；NA1 `content=[]`、無 `platform` | 截圖 + API JSON |
| NF-21 | AC-2.6-情境 2（120 → 99+）；BR-15 | X | `SEED(X, SITTER, Y, ORDER_ACTIVATED, /sitter/orders, count=120)`；X 登入開 `/sitter/notifications` | `nav-bottom-notifications-badge`「99+」；`notification-group-{Y}-unread` 顯示 120 的呈現由 SD 決定（只斷言徽章） | NT2 回 120 個 id；NA4 `unreadCount=120`（實數不封頂）；NA1 `content[0].unreadCount=120` | 截圖 + API JSON |

**test 3：停權通知歸保母群組（NF-22 ~ NF-23）**

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NF-22 | AC-2.2-情境 2 前置 | O2、P、admin | `ord-P1`：O2 → P 確認鏈（首日 `D+3`）→ `CONFIRMED`；`ord-P2`：`BOOK(O2, P, D+10)` → `PENDING`；記下 NT1(`O2`, OWNER, `SITTER_SUSPENDED_OWNER`) 計數；admin `SUSPEND(P, "E2E 停權")` | — | `ord-P1` E2 `status=CONFIRMED`、`ord-P2` `PENDING`；K7 200 | API JSON |
| NF-23 | AC-2.2-情境 2；BR-12（N-40 對象 = 該保母，關聯訂單空）；PRD-017 BR-19 | O2（OWNER） | O2 登入開 `/owner/notifications`，點 `notification-group-{P}` | 有 `notification-group-{P}`（`-name`「停權保母P」、`-latest-title`「保母暫停接受新預約」）；**無** `notification-group-platform`；第二層有一則標題「保母暫停接受新預約」 | NT1(`O2`, OWNER, `SITTER_SUSPENDED_OWNER`) 通知 +1（兩張訂單只 1 則）：`subjectUserId=P`、`relatedOrderId` 鍵不存在、`category=ORDER_AFFAIR`、`mandatory=false`；NA3 `content=[]` | 截圖 + API JSON |

**test 4：已註銷對象（NF-24）**

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NF-24 | AC-1.8-情境 3；BR-24 | S-cl、O-cl | `SEED(S-cl, SITTER, O-cl, ORDER_ACTIVATED, /sitter/orders)`；KT3 註銷 `O-cl`（無訂單）；S-cl 登入開 `/sitter/notifications` | `notification-group-{O-cl}-name`「已註銷使用者」（不出現「將註銷飼主」） | KT3 204；NA1 `content[0].subjectClosed=true`、無 `subjectDisplayName` 鍵；NT1(`S-cl`) 該則仍存在 | 截圖 + API JSON |

**test 5：保留期限（NF-25 ~ NF-27）**

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NF-25 | AC-2.8-情境 3 前置 | 系統 | `SEED(R, SITTER, R-o, ORDER_ACTIVATED, /sitter/orders)` 兩次得 `n-old`、`n-new`（皆未讀）；NT3：`n-old` `minutes = −91 × 1440`、`n-new` `minutes = −89 × 1440` | — | NT3 各 2xx；NT1(`R`) 兩則的 `createdAt` 分別約 `now−91d`、`now−89d`；R 的 NA4 `unreadCount=2` | API JSON |
| NF-26 | AC-2.8-情境 3；BR-16；CQ-14 | 系統、R | NC2 `?recipientUserId={R}`（**必帶**）；R 開 `/sitter/notifications` | 群組 `R-o` `-unread`「1」 | NC2 200、`job=notifications/cleanup`、`processed=1`；NT1(`R`) 只剩 `n-new`；NA4 `unreadCount=1`；NA2(`R-o`) `totalElements=1` | 截圖 + API JSON |
| NF-27 | EX-3、EX-24；CQ-14 範圍檢查 | R、系統 | R 對 `n-old` 呼叫 NA5；NC2 `?recipientUserId={隨機 UUID}`；NC2 `?recipientUserId={R}&orderId={隨機 UUID}` | — | NA5 → 404 `NOT_FOUND`；NC2 隨機 UUID → 404 `NOT_FOUND`；帶 `orderId` → 400 `VALIDATION_FAILED`；之後 NT1(`R`) `n-new` 仍在 | API JSON |

### 2.2 路由守衛（`journeys/notification-role-guard.spec.ts`，前綴 `RG-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| RG-01 | AC-2.5 前置 | 系統 | `BOOK(Ag, Ug, D+3)` 得 `ord-g1`（Ug 收 `ng1`，連結 `/sitter/orders/{ord-g1}`）；Ug 切飼主身分 `BOOK(Ug, Cg, D+3)` 得 `ord-g2`；`SEED(Ug, OWNER, Cg, ORDER_ACTIVATED, /owner/orders/{ord-g2}, relatedOrderId=ord-g2)` 得 `ng2`；`SEED(Ug, OWNER, Cg, ORDER_ACTIVATED, /owner/orders)`（不帶 `relatedOrderId`）得 `ng2b`（讓兩角色未讀數不同，RG-05 才分得出切換後取的是哪個角色）；Ug 切回保母 | — | NT1(`Ug`, SITTER) `ng1` 未讀；NT1(`Ug`, OWNER) `ng2`、`ng2b` 未讀；SITTER NA4 `{ unreadCount: 1, otherRoleHasUnread: true, otherRoleAvailable: true }`、OWNER NA4 `{ unreadCount: 2, otherRoleHasUnread: true, otherRoleAvailable: true }`（O1 只通知保母，SD-NOTIFY §4.1） | API JSON |
| RG-02 | AC-2.5-情境 1；BR-14 | Ug（SITTER） | 新分頁直接 `goto('/sitter/orders/{ord-g1}')`（模擬 Email「前往查看」） | 無 `role-switch-prompt`；保母訂單詳情頁渲染 | 期間無 NA5 請求；NT1 `ng1` 仍 `isRead=false` | 截圖 + API JSON |
| RG-03 | AC-2.5-情境 2（取消）；EX-22；BR-25 | Ug（SITTER） | `goto('/owner/orders/{ord-g2}')`，點 `role-switch-prompt-btn-cancel` | 先顯示 `role-switch-prompt`，`role-switch-prompt-message`「此頁面屬於飼主身分，是否切換？」，目標頁內容未渲染；取消後 URL = `/sitter/notifications`，群組列表含 `notification-group-{Ag}`（仍為保母身分） | 無 `POST /api/auth/switch-role` 請求；無 NA5；NT1 `ng2` 仍 `isRead=false` | 截圖 ×2 + API JSON |
| RG-04 | AC-2.5-情境 3（書籤，不區分來源） | Ug（SITTER） | `goto('/owner/visits')`，點 `role-switch-prompt-btn-cancel` | 同 RG-03 的對話框與文案；取消後 URL = `/sitter/notifications` | 無切換請求 | 截圖 |
| RG-05 | AC-2.5-情境 2（確認） | Ug（SITTER） | `goto('/owner/orders/{ord-g2}')`，點 `role-switch-prompt-btn-confirm` | URL = `/owner/orders/{ord-g2}`；飼主訂單詳情頁渲染 | `POST /api/auth/switch-role` 恰 1 次 → 200（目標為飼主身分）；之後最後一次 NA4 為 OWNER 角色的值 `{ unreadCount: 2, otherRoleHasUnread: true, otherRoleAvailable: true }`；NT1 `ng2`、`ng2b` 仍 `isRead=false`（以網址開啟不標已讀）；飼主訂單詳情狀態徽章 `PENDING` | 截圖 + API JSON |
| RG-06 | AC-2.5-情境 4（無角色前綴） | Ug | 開 `/demo` 點 `btn-role-switch-sitter` 切回保母（`btn-role-toggle` 固定是「切換為飼主」）；`goto('/orders/{ord-g1}/visits/{隨機 UUID}/care-log')` | 頁面穩定（network idle）後 `role-switch-prompt` 數量 0；URL 未被改導 `/sitter/notifications` | 無切換請求 | 截圖 |
| RG-07 | AC-2.5-情境 4（無該角色 profile）；BR-25「不觸發動態建立 profile」 | Wg（OWNER） | 登入，`goto('/sitter/orders/{ord-g1}')` | `role-switch-prompt` 數量 0；最終畫面由 `RequireRole` 決定（現況導 `/demo`，SD-NOTIFY §9.4） | NA4 `otherRoleAvailable=false`；無切換請求；之後 Wg 的 NA4 仍 `otherRoleAvailable=false`（未建立 SITTER profile） | 截圖 + API JSON |
| RG-08 | BR-25（ADMIN 不提示，SD-NOTIFY §9.4） | admin | 登入，`goto('/owner/orders/{ord-g2}')` | `role-switch-prompt` 數量 0 | 無 NA4 請求（ADMIN 不呼叫 NA4，SD-NOTIFY §9.3）；無切換請求 | 截圖 |

### 2.3 投遞（`journeys/notification-delivery.spec.ts`，前綴 `ND-`）

> SD-NOTIFY §10.3 將 AC-1.x 劃為後端整合測試；以下是正式站做得到、成本低的補強，不取代 §4 的整合測試。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| ND-01 | AC-1.1-情境 1；BR-1、BR-2、BR-12；D1 | T-o、T | `BOOK(T-o, T, D+3)` 得 `ord-T` | — | NT1(`T`, SITTER, `NEW_BOOKING_REQUEST`) 恰 1 則：`category=ORDER_AFFAIR`、`recipientRole=SITTER`、`subjectUserId=T-o`、`relatedOrderId=ord-T`、`mandatory=false`、`isRead=false`、`emailStatus=PENDING`、`emailAttempts=0`、`linkPath=/sitter/orders/{ord-T}`；inspect(`ord-T`) `notifications` 恰 1 列同上 | API JSON |
| ND-02 | AC-1.7-情境 1；BR-22；D6 | 系統、T | `DISPATCH(T)`；T 登入開 `/sitter/notifications/{T-o}` | 該則仍在、未讀圓點可見 | NC1 200、`processed=1`、`failed=0`；NT1 該則 `emailStatus=SUPPRESSED_TEST`、`emailAttempts=0`（D6 不呼叫 Resend、不加次數）、`isRead=false` | 截圖 + API JSON |
| ND-03 | AC-1.7-情境 3（雙方皆測試，只處理該訂單）；BR-22（交集） | 系統 | `BOOK(T-o, T, D+5)` 得 `ord-T2`（T 收新 PENDING `nT2`）；`SEED(T, SITTER, T-o, ORDER_ACTIVATED, /sitter/orders/{ord-T}, relatedOrderId=ord-T)` 得 `nT1b`；NC1 `?orderId={ord-T2}&recipientUserId={T-o}`；NC1 `?orderId={ord-T}` | — | 第一次（交集：T-o 在 `ord-T2` 無通知）200、`processed=0`，`nT2` 仍 `PENDING`；第二次 200、`processed=1`：`nT1b` → `SUPPRESSED_TEST`，`nT2` 仍 `PENDING` | API JSON |
| ND-04 | AC-1.7-情境 2（範圍不符 → 404）；EX-17 | 系統 | NC1 `?recipientUserId={隨機 UUID}`；NC1 `?orderId={隨機 UUID}`；NC1 `?recipientUserId=abc` | — | 404 `NOT_FOUND`、404 `NOT_FOUND`、400 `VALIDATION_FAILED`；NT1(`T`) `nT2` 仍 `PENDING`（404 不處理任何資料） | API JSON |
| ND-05 | AC-1.6-情境 2；EX-16 | 系統 | NC1 `?recipientUserId={T}` 不帶 secret、帶錯 secret；NC2 `?recipientUserId={T}` 不帶 secret、帶錯 secret | — | 四次皆 403 `FORBIDDEN`；前後 NT1(`T`) 全部列（含 `nT2` `PENDING`、`emailAttempts`）逐欄相同、`totalElements` 相同 | API JSON |
| ND-06 | AC-1.2-情境 1；BR-3；D2 | O-dec、S-off | `BOOK(O-dec, S-off, D+3)` 得 `ord-off`；`DISPATCH(S-off)` | — | NT1(`S-off`, SITTER, `NEW_BOOKING_REQUEST`) 恰 1 則、`isRead=false`、`emailStatus=SKIPPED_PREFERENCE`；NC1 200、`processed=0`，該則仍 `SKIPPED_PREFERENCE`、`emailAttempts=0`（「Resend 0 次」的直接證據只能在 §4） | API JSON |
| ND-07 | AC-1.2-情境 4；BR-3；N-04 | S-off、O-dec | S-off 以 E7 婉拒 `ord-off`（新 `Idempotency-Key`，原因填「檔期已滿」；SD-ORDER E7 `reason` 必填 1–200 字） | — | E7 200；NT1(`O-dec`, OWNER, `BOOKING_DECLINED`) 恰 1 則：`mandatory=false`、`emailStatus=SKIPPED_PREFERENCE`、`subjectUserId=S-off`；NT1(`S-off`, SITTER, `BOOKING_DECLINED_SELF`) 恰 1 則、`emailStatus=SKIPPED_PREFERENCE` | API JSON |
| ND-08 | AC-1.3（站內面：使用者輸入以純文字呈現，SD-NOTIFY §9.2）；BR-7 | S-off | 登入開 `/sitter/notifications/{O-dec}` | `notification-item-{ND-07 BOOKING_DECLINED_SELF id}-title` 的 `textContent` = 「您已婉拒 」+ `xss-name` +「 的預約」（字面）；該 item 內 `img` 元素數量 0；整個步驟無 `dialog` 事件 | NA2 該則 `title` 同上字面 | 截圖 + API JSON |
| ND-09 | AC-1.8-情境 2；BR-24；D8 | 系統 | `SEED(Z, SITTER, Z-o, ORDER_ACTIVATED, /sitter/orders)` 得 `nZ`；KT3 註銷 `Z`；`DISPATCH(Z)` | — | `nZ` 起始 `PENDING`；KT3 204；NC1 200、`processed=1`；NT1(`Z`) `nZ` `emailStatus=SKIPPED_ACCOUNT_CLOSED`、`emailAttempts=0`（D8 先於 D6，不是 `SUPPRESSED_TEST`）、站內列仍存在（註銷後仍為測試帳號，§5.1 #5 已確認） | API JSON |

### 2.4 偏好（`journeys/notification-preferences.spec.ts`，前綴 `NP-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| NP-01 | AC-3.1；AC-3.4（說明文字）；BR-4、BR-18 | P-new | 登入，開 `/demo` 點 `btn-go-preferences` 進 `/preferences` | 只有三個開關：`preferences-toggle-order-affair-email` 開啟可操作、`preferences-toggle-referral-email`「信任圈與轉介」開啟可操作（說明 `preferences-referral-note`）、`preferences-toggle-account-auth-email` 開啟且 `disabled`；`preferences-account-auth-locked-note`「帳號與安全通知無法關閉」；`preferences-order-affair-mandatory-note` 為 §0.4 定案字面；頁面無任何站內通知開關（無含「站內」字樣的開關） | NA7 → 200，`items` 恰 3 列依序 `{ ORDER_AFFAIR, enableEmail: true, editable: true }`、`{ REFERRAL, enableEmail: true, editable: true }`、`{ ACCOUNT_AUTH, enableEmail: true, editable: false }`；無 `enableInApp` 鍵；無 `SUBSCRIPTION_MAINTENANCE` / `SERVICE_RECORD` | 截圖 + API JSON |
| NP-02 | AC-3.2（關閉）；BR-3 | U2（SITTER） | 開 `/preferences` 點 `preferences-toggle-order-affair-email`；reload | 開關變關；reload 後仍為關 | 頁面發出 NA8 body `{ category: ORDER_AFFAIR, enableEmail: false }` → 200（回應同 NA7、`ORDER_AFFAIR.enableEmail=false`）；reload 的 NA7 同值 | 截圖 ×2 + API JSON |
| NP-03 | AC-3.2（關閉後收件）；BR-2 | O-u2、U2 | `BOOK(O-u2, U2, D+3)` | — | NT1(`U2`, SITTER, `NEW_BOOKING_REQUEST`) 通知 +1：`isRead=false`（站內照寫）、`emailStatus=SKIPPED_PREFERENCE` | API JSON |
| NP-04 | AC-3.6（帳號層級） | U2 | `/demo` 點 `btn-role-toggle` 切飼主；開 `/preferences` | `preferences-toggle-order-affair-email` 為關 | OWNER token NA7 `ORDER_AFFAIR.enableEmail=false` | 截圖 + API JSON |
| NP-05 | AC-3.6（飼主身分收 N-02） | U2、S-q | U2（飼主）`BOOK(U2, S-q, D+20)`；`QUOTE(S-q, 該單)` | — | NT1(`U2`, OWNER, `QUOTE_SENT`) 恰 1 則：`mandatory=false`、`emailStatus=SKIPPED_PREFERENCE`（若出現 `QUOTE_SENT_WITH_PAYMENT_REMINDER` 表示首日太近，屬測試資料錯誤） | API JSON |
| NP-06 | AC-3.2（重新開啟） | U2、O-u2 | U2 切回保母，`/preferences` 點開關；`BOOK(O-u2, U2, D+6)` | 開關變開 | NA8 `enableEmail=true` → 200；新的 `NEW_BOOKING_REQUEST` `emailStatus=PENDING`；NP-03 那則仍 `SKIPPED_PREFERENCE`（不回溯） | 截圖 + API JSON |
| NP-07 | AC-3.3；BR-2、BR-18；EX-9 | S-kyc | 以 API：NA8 `{ ACCOUNT_AUTH, enableEmail: false }`；NA8 `{ ORDER_AFFAIR, enableEmail: true, enableInApp: false }`；之後 NA7 | — | 400 `VALIDATION_FAILED` `field=enableEmail`；400 `VALIDATION_FAILED` `field=enableInApp`；NA7 與呼叫前相同（兩類皆 `true`） | API JSON |
| NP-08 | AC-3.3（嘗試後 KYC 通知仍寄）；BR-4；N-37 | S-kyc、admin | `SUBMIT(S-kyc)` → `APPROVE(S-kyc)` | — | NT1(`S-kyc`, SITTER, `KYC_APPROVED`) 恰 1 則：`category=ACCOUNT_AUTH`、`mandatory=true`、`subjectUserId` 鍵不存在、`emailStatus=PENDING` | API JSON |
| NP-09 | AC-3.4（偏好關閉 + 憑證駁回仍待寄送）；BR-4；N-10 | O-rj、S-rj | `BOOK(O-rj, S-rj, D+20)` → `QUOTE` → O-rj E11 上傳付款憑證 → S-rj E15 駁回（原因「金額不符」） | — | NT1(`O-rj`, OWNER, `QUOTE_SENT`) `emailStatus=SKIPPED_PREFERENCE`（對照組）；NT1(`O-rj`, OWNER, `PAYMENT_REJECTED`) 恰 1 則：`mandatory=true`、`emailStatus=PENDING`、`content` 含「金額不符」 | API JSON |
| NP-10 | AC-3.7（輸入驗證、同值重送）；EX-8、EX-10 | P-new | NA8 依序：`{ FOO, true }`、`{ SUBSCRIPTION_MAINTENANCE, true }`、`{ enableEmail: true }`（缺 category）、`{ ORDER_AFFAIR }`（缺 enableEmail）、`{ ORDER_AFFAIR, enableEmail: "yes" }`、`{ ORDER_AFFAIR, true }` ×2、`{ ACCOUNT_AUTH, true }` | — | 前 5 次 400 `VALIDATION_FAILED`，`field` 依序 `category`、`category`、`category`、`enableEmail`、`enableEmail`，每次之後 NA7 不變；`ORDER_AFFAIR true` 兩次皆 200 且回應相同；`ACCOUNT_AUTH true` 200（no-op） | API JSON |
| NP-11 | AC-3.7（身分）；EX-1、EX-4；BR-19 | 匿名、admin | 無 token 呼叫 NA7、NA8、NA1、NA4、NA5（隨機 UUID）、NA6；admin 呼叫 NA7、NA8 | — | 無 token 六次皆 401 `UNAUTHENTICATED`；admin 兩次 403 `ROLE_MISMATCH` | API JSON |

### 2.5 模組（mock）：`notification-links.spec.ts`（整份重寫，前綴 `NL-`）

> 一律 `mockDemoSession(page, role)`（例外：NL-10(b) 要讓切換打 `POST /api/auth/switch-role`，seed 模式的 `setRole` 會改登種子帳號、不打該端點，所以改用 manual session：`mockSessionApis` + 未簽名 JWT，同 `manual-role-switch.spec.ts`） + `test.afterEach(assertNoUnmockedApi)`（SD-FRONTEND-SPEC §4.1）。mock 的 NA1 / NA2 / NA4 / NA5 須符合 SD-NOTIFY §6.3 回應格式；NA5 mock 有狀態（被呼叫後 NA2 重抓回 `isRead: true`）。導頁後的落地頁一併 mock 並在截圖前斷言業務內容。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | 請求斷言 | 證據 |
|------|----|------|------|---------|---------|------|
| NL-01 | AC-2.4-情境 2；BR-17；EX-19 | sitter | mock NA2 一個群組含 6 則未讀，`linkPath` 依序 `//evil.example`、`/\evil.example`、`https://evil.example`、`javascript:alert(1)`、`/%09/evil.example`、`%2F%2Fevil.example`；開 `/sitter/notifications/{g}`，逐一點擊 | 每次點擊後 pathname = `/sitter/notifications`（SD-NOTIFY §9.2 fallback = 目前角色第一層）、origin 不變；重抓後該則 `-unread-dot` 消失；無 `dialog` | 每則 NA5 恰 1 次（id 正確）；全程無對 `evil.example` 的請求、主框架無跨 origin 導覽 | 每向量截圖（點前 / 點後）+ 請求紀錄 |
| NL-02 | BR-17（舊路徑相容，SD-NOTIFY §9.2 (1)）；舊 TS-014 情境六迴歸 | owner | mock 三則：`/client/orders`、`/client/orders/{id}`、`/owner/orders/{id}`；逐一點擊 | 分別導 `/owner/orders`（列表空狀態）、`/owner/orders/{id}`（狀態徽章）、`/owner/orders/{id}` | 每則 NA5 1 次 | 截圖 ×3 |
| NL-03 | EX-24（UI）；SD-NOTIFY §9.2 | sitter | mock NA5 回 404 `NOT_FOUND`；點一則 | 顯示「此通知已不存在」；不導向 | NA2（或 NA1）被重抓 1 次 | 截圖 + 請求紀錄 |
| NL-04 | SD-NOTIFY §9.2（NA5 其他錯誤不導向） | sitter | mock NA5 回 500 `INTERNAL_ERROR`；點一則 | 顯示錯誤；URL 不變 | NA5 1 次 | 截圖 |
| NL-05 | SD-NOTIFY §9.1 狀態 | sitter | NA1 延遲 → 回 500 → 點 `notification-groups-btn-retry` → 回空資料 | 依序 `notification-groups-loading`、`notification-groups-error`「載入失敗，請稍後再試」、`notification-groups-empty`「目前沒有通知」 | 初次載入的 NA1 含前端全域 5xx 自動重試（SD-FRONTEND-SPEC，非 NA4 不設 `retry: false`），次數不斷言；點 `notification-groups-btn-retry` 後 NA1 恰好再 1 次 | 截圖 ×3 |
| NL-06 | SD-NOTIFY §9.1（舊路由、`subjectKey` 驗證） | owner、sitter、admin | owner 開 `/notifications`；sitter 開 `/notifications`；admin 開 `/notifications`；sitter 開 `/sitter/notifications/abc` | 分別導 `/owner/notifications`、`/sitter/notifications`、`/demo`、`/sitter/notifications` | admin 全程無 NA4 / NA1 請求 | 截圖 ×4 |
| NL-07 | AC-2.6（徽章邊界 1 / 99 / 100）；BR-15 | sitter | mock NA4 `unreadCount` 分別 1、99、100，各 reload | `nav-bottom-notifications-badge` 分別「1」「99」「99+」 | — | 截圖 ×3 |
| NL-08 | AC-1.8-情境 3（畫面）；SD-NOTIFY CQ-10 | sitter | mock NA1 兩群組：`subjectClosed: true`（無名稱）、`subjectClosed: false` 且無 `subjectDisplayName` | 名稱分別「已註銷使用者」「未命名使用者」（後者為前端防禦分支：SD-NOTIFY §6.3 2026-12-16 起後端對未註銷對象一定回名稱，查不到退「飼主」或「保母」，真後端造不出此資料） | — | 截圖 |
| NL-09 | AC-2.3（第二層內容純文字、保留換行）；SD-NOTIFY §9.2 | sitter | mock 一則 `content` 含換行與 `xss-name` | `-content` 顯示兩行；item 內 `img` 數量 0 | — | 截圖 |
| NL-10 | BR-25（NA4 失敗不提示；切換失敗視同取消，SD-NOTIFY §9.4） | sitter（雙角色） | (a) mock NA4 500，開 `/owner/orders/{id}`；(b) mock NA4 `otherRoleAvailable: true`、`POST /api/auth/switch-role` 回 500，開 `/owner/orders/{id}` 點確認 | (a) 無 `role-switch-prompt`，交由 `RequireRole`（現況導 `/demo`）；(b) 顯示錯誤，之後導 `/sitter/notifications` | (b) switch-role 1 次 | 截圖 ×2 |

### 2.6 AC 追溯表

| AC | 情境 | E2E 步驟 | 整合測試 / 其他（§4） | 覆蓋判定 |
|----|------|---------|---------------------|---------|
| AC-1.1 | 情境 1 | ND-01 | `NotificationEnqueueIntegrationTest` | E2E + IT |
| AC-1.1 | 情境 2、3 | — | `NotificationEnqueueIntegrationTest` | 僅 IT |
| AC-1.2 | 情境 1、4 | ND-06、ND-07 | `NotificationEnqueueIntegrationTest`（Resend 0 次） | E2E + IT |
| AC-1.2 | 情境 2、3 | — | `NotificationEnqueueIntegrationTest` | 僅 IT |
| AC-1.3 | 全部（Email 標頭、轉義、連結、`X-Forwarded-Host`、SENT、再跑 0 次） | ND-08（只驗站內純文字呈現） | `NotificationEmailDispatchIntegrationTest`、`NotificationEmailRendererTest`；手動驗證真實信 | 僅 IT（Email 部分） |
| AC-1.4 | 情境 1–3 | — | `NotificationEmailDispatchIntegrationTest` | 僅 IT |
| AC-1.5 | — | — | `NotificationEmailDispatchIntegrationTest` | 僅 IT |
| AC-1.6 | 情境 1 | — | `NotificationDispatchConcurrencyIntegrationTest` | 僅 IT |
| AC-1.6 | 情境 2 | ND-05 | `InternalCronSecurityTest` | E2E + IT |
| AC-1.7 | 情境 1 | ND-02 | `NotificationEmailDispatchScopeIntegrationTest` | E2E + IT |
| AC-1.7 | 情境 2 | ND-04（隨機 UUID） | 同上（真實非測試帳號） | E2E（部分）+ IT |
| AC-1.7 | 情境 3 | ND-03（訂單 Y）、ND-04 | 同上（訂單 X：一方非測試帳號） | E2E（部分）+ IT |
| AC-1.8 | 情境 1 | — | `NotificationEnqueueIntegrationTest`（資料注入） | 僅 IT |
| AC-1.8 | 情境 2 | ND-09 | `NotificationEmailDispatchIntegrationTest` | E2E + IT |
| AC-1.8 | 情境 3 | NF-24、NL-08 | `NotificationCenterIntegrationTest`、`NotificationGroupsPage.test.tsx` | E2E + IT |
| AC-2.1 | — | NF-03、NF-09 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.2 | 情境 1 | NF-03 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.2 | 情境 2 | NF-22、NF-23 | SD-TRUST `SitterSuspensionIntegrationTest` | E2E + IT |
| AC-2.3 | — | NF-06、NL-09 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.4 | 情境 1、3 | NF-07、NF-08、NL-02 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.4 | 情境 2 | NL-01（mock） | `resolveNotificationLink.test.ts`、`NotificationServiceTest` | mock E2E + 單元 |
| AC-2.5 | 情境 1–4 | RG-02 ~ RG-08、NL-10 | `roleRouteGuard.test.tsx` | E2E + 單元 |
| AC-2.6 | 情境 1 | NF-02、NF-11、NF-12、NF-13 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.6 | 情境 2 | NF-20、NF-21、NL-07 | `NotificationBadge.test.tsx` | E2E + 單元 |
| AC-2.6 | 情境 3 | NF-11 | `NotificationCenterIntegrationTest`（3 則全讀） | E2E + IT |
| AC-2.7 | — | NF-10 | `NotificationSecurityIntegrationTest`（判定順序五步） | E2E + IT |
| AC-2.8 | 情境 1 | NF-04（3 對象，`size=2`） | `NotificationCenterIntegrationTest`（25 群組） | E2E（縮小）+ IT |
| AC-2.8 | 情境 2 | NF-05 | `NotificationCenterIntegrationTest` | E2E + IT |
| AC-2.8 | 情境 3 | NF-25、NF-26、NF-27 | `NotificationRetentionIntegrationTest`（`now − 91 天` / `now − 89 天` 邊界） | E2E + IT |
| AC-3.1 | — | NP-01 | `NotificationPreferenceIntegrationTest` | E2E + IT |
| AC-3.2 | — | NP-02、NP-03、NP-06 | `NotificationPreferenceIntegrationTest` | E2E + IT |
| AC-3.3 | — | NP-07、NP-08 | `NotificationPreferenceIntegrationTest`、`NotificationEnqueueIntegrationTest` | E2E + IT |
| AC-3.4 | — | NP-01（文案）、NP-09 | `NotificationEnqueueIntegrationTest` | E2E + IT |
| AC-3.5 | — | —（E2E 造不出 `SENT`） | `NotificationEmailDispatchIntegrationTest` | 僅 IT |
| AC-3.6 | — | NP-04、NP-05 | `NotificationPreferenceIntegrationTest` | E2E + IT |
| AC-3.7 | — | NP-10、NP-11 | `NotificationPreferenceIntegrationTest`、`NotificationSecurityIntegrationTest` | E2E + IT |
| AC-3.8 | — | —（遷移只在上線時跑一次） | `NotificationMigrationIntegrationTest` | 僅 IT |

**指定項目的覆蓋**

| 項目 | 步驟 |
|------|------|
| BR-25 全域路由守衛（AC-2.5 四情境） | 情境 1 RG-02；情境 2 RG-03（取消）、RG-05（確認）；情境 3 RG-04；情境 4 RG-06（無前綴）、RG-07（無該角色 profile）；延伸 RG-08（ADMIN）、NL-10（NA4 失敗、切換失敗） |
| 錯誤判定順序（AC-2.7、BR-11、SD-NOTIFY §6.4） | (1) 401 先於 404：NF-10(f)；(2) 端點層 `ROLE_MISMATCH` 先於 404：NF-10(e)；(3) 404：NF-10(c)；(4) `FORBIDDEN` 先於資源層 `ROLE_MISMATCH`：NF-10(a)；(5) 資源層 `ROLE_MISMATCH`：NF-09；全部組合矩陣 `NotificationSecurityIntegrationTest` |
| 偏好轉換（AC-3.8、BR-26） | 僅 IT：`NotificationMigrationIntegrationTest`（P、Q 舊資料 → expand → pending contract → 斷言值；P 收 N-01 → `SKIPPED_PREFERENCE`）。E2E 不覆蓋理由：轉換只在 `V20261212_10` 上線時執行一次，正式站測試帳號建立於遷移之後，不可能有舊格式偏好列；上線後以 SD-NOTIFY §8.4 N-D2 預檢檔 c12 / c13 計數核對（手動、唯讀） |

---

## 3. 權限與例外

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| NF-10(f)、NP-11 | EX-1 | 未帶 token 呼叫 NA1 / NA4 / NA5 / NA6 / NA7 / NA8 | 401 `UNAUTHENTICATED` |
| NF-10(a)(b) | EX-2 | 標記他人通知已讀（含以 OWNER token 標他人 SITTER 通知） | 403 `FORBIDDEN`，不改資料 |
| NF-10(c)、NF-27 | EX-3 | 不存在 / 已被清理的通知 | 404 `NOT_FOUND` |
| NF-10(e)、NP-11、RG-08 | EX-4 | ADMIN 呼叫通知 / 偏好端點；ADMIN 開角色前綴路由 | 403 `ROLE_MISMATCH`；前端不提示、不呼叫 NA4 |
| NF-09 | EX-5 | OWNER token 帶 `role=SITTER` | 忽略參數，只回 OWNER |
| — | EX-6 | SaaS 方案不足 | 不適用（BR-20 四級相同）；本 TS 帳號皆 FREE，即為證明 |
| — | EX-7 | 樂觀鎖 409 | 不適用（PRD EX-7） |
| NF-08、NF-11、NP-10 | EX-8 | 重複已讀、全部已讀、偏好同值 | 200、結果相同 |
| NP-07 | EX-9 | 關閉 `ACCOUNT_AUTH`、`enableInApp=false` | 400 `VALIDATION_FAILED` |
| NF-05、NP-10 | EX-10 | 未知 / 隱藏類別、缺欄位、`size` > 100、負 `page` | 400 `VALIDATION_FAILED` + `field` |
| §4 | EX-11 | Resend 5xx / 逾時 / 網路錯誤 | 僅後端 IT |
| §4 | EX-12 | Resend 429 / 408 | 僅後端 IT |
| §4 | EX-13 | Resend 其他 4xx（含 409） | 僅後端 IT |
| §4 | EX-14 | `enqueue` 拋例外 → 整筆回滾 500 | 僅後端 IT |
| §4 | EX-15 | 兩個 C11 同時執行 | 僅後端 IT |
| ND-05 | EX-16 | C11 / 清理排程 secret 缺漏或錯誤 | 403 `FORBIDDEN`，資料不變 |
| ND-04、NF-27 | EX-17 | 範圍參數指向非測試資料 | 404 `NOT_FOUND`，不處理（真實非測試帳號見 §4） |
| NF-07（反面）、§4 | EX-18 | 連結目標已無權限 | 前端照標已讀後導向，目標頁自行 403 / 404；E2E 不另造無權限目標（RG-06 已示範目標頁自行處理），由 `NotificationCenterIntegrationTest` 與 SD-ORDER 各頁 TS 覆蓋 |
| NL-01 | EX-19 | 非站內相對路徑 | 不導向，停在目前角色通知中心，該則已讀 |
| ND-09、NF-24、§4 | EX-20 | 收件者已註銷 | 站內照寫；`SKIPPED_ACCOUNT_CLOSED` |
| NF-09 | EX-21 | 以 A 角色 token 標自己 B 角色通知 | 403 `ROLE_MISMATCH` |
| RG-03、RG-04 | EX-22 | 切換提示按取消 | 不切換、導目前角色通知中心、不標已讀 |
| — | EX-23 | GCS 失敗 | 不適用（通知不含檔案） |
| NF-27、NL-03、§4 | EX-24 | 已讀與清理同時 | 清理後 NA5 404；畫面「此通知已不存在」並重抓 |

---

## 4. 不在 E2E 覆蓋的項目

> 類別名依 SD-NOTIFY §10.2；新測試 `@DisplayName` 以 `PRD-014 AC-x.y` 開頭。Resend 一律以 `FakeResendGateway`（可設定狀態碼序列、延遲、`Retry-After`，並記錄標頭與 body）、時間以注入 `Clock`。

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.1-情境 2（寫入通知後轉移失敗 → 訂單 0、通知 0）、情境 3（範本不存在 → 500 `INTERNAL_ERROR`）、EX-14 | 正式站無法注入交易失敗或刪範本 | `NotificationEnqueueIntegrationTest`（`@MockitoSpyBean` + `doAnswer`；刪範本列） |
| BR-1 `MANDATORY`（無交易呼叫 `enqueue`） | 無外部可觀察面 | `NotificationServiceTest`（`IllegalTransactionStateException`）、`NotifyArchTest`（不得從 `@TransactionalEventListener` / `@Async` 呼叫） |
| AC-1.2-情境 1「Resend 呼叫 0 次」、情境 2（付款提醒 N-11）、情境 3（付款逾期 O8，N-12） | Resend 呼叫數只在 Fake 可數；情境 2 / 3 依賴 C2 / C3 排程與時間平移，屬 TS-007 範圍 | `NotificationEnqueueIntegrationTest`（四情境；情境 1 另跑 NC1 斷言 Fake 0 次） |
| AC-1.3（`Idempotency-Key = N1`、收件者、主旨無 CR / LF、HTML 角括號轉義、「前往查看」連結 = `app.frontend-base-url` + 路徑、偽造 `X-Forwarded-Host` 不影響、`SENT`、`processed=1`、再跑 0 次） | 測試網域不呼叫 Resend（D6）；Resend 帳號測試模式 | `NotificationEmailDispatchIntegrationTest`（CR / LF 放名稱中間，SD-NOTIFY 審查 R2-S9）、`NotificationEmailRendererTest`（各轉義向量、`href` 屬性轉義、空主旨） |
| 真實 Email 內容 | Resend 測試模式只能寄到專案擁有者信箱（PRD R-1）；測試網域被抑制 | **手動驗證**：以專案擁有者信箱（Resend 白名單）建立一個非 `@e2e-journey.test` 的保母，另建一個**同樣非測試網域**的飼主（`displayName` 含 `xss-name`；飼主若是測試帳號，排程 NC1 會依 SD-NOTIFY §4.3 排除該訂單的通知，永遠不寄），飼主送單後保母婉拒，等 Cloud Scheduler 下一輪 NC1（非測試帳號不能用 `?recipientUserId=` / `?orderId=`，會 404）；核對收到 1 封：主旨含字面名稱、內文角括號未被執行、「前往查看」連結為 `https://wd-pet-sitter.web.app/sitter/orders/{orderId}`。驗完以 `cleanup-e2e-journeys` 清不掉（非測試網域），需手動處理該帳號，見 §5.1 #9 |
| AC-1.4-情境 1（503 × 5 → `FAILED`、到期前不呼叫、訂單不變）、情境 2（429 + `Retry-After: 120` → T + 120 秒）、情境 3（408 無標頭 → 2 分鐘）；EX-11、EX-12 | 正式站不能讓 Resend 故障 | `NotificationEmailDispatchIntegrationTest`；另含 429 本輪停止（`Retry-After: 1` 本輪只 1 次）、`Retry-After: 7200` 封頂 1 小時（SD-NOTIFY CQ-13） |
| 5xx / 逾時 / 網路錯誤的指數退避（2、4、8、16 分鐘） | 同上 | `NotificationEmailDispatchIntegrationTest` |
| AC-1.5（422 / 403 → `FAILED`、attempts 1、不再呼叫、無告知通知）；EX-13 | 同上 | `NotificationEmailDispatchIntegrationTest` |
| Resend 409（直接 `FAILED`、`email_last_error = HTTP 409`，SD-NOTIFY CQ-16） | 同上 | `NotificationEmailDispatchIntegrationTest`（409 案例） |
| 租約過期（崩潰後下一輪視為一次逾時：attempts + 1、`LEASE_EXPIRED`、不寄、滿 5 次 `FAILED`）；預算用完釋放租約 | 無法讓正式站 NC1 崩潰 | `NotificationEmailDispatchIntegrationTest`（租約過期案例） |
| AC-1.6-情境 1（兩個 NC1 並行，Resend 恰 1 次、attempts 1、兩者 200）；EX-15；搶單不被訂單鎖阻塞 | 無法在正式站讓兩個排程確定性交錯，且需延遲 3 秒的 Fake | `NotificationDispatchConcurrencyIntegrationTest` |
| BR-5 節流（相鄰呼叫 ≥ `min-interval`） | PRD 明定以模擬計時的 IT 驗證、不列 AC | `NotificationThrottleIntegrationTest` |
| AC-1.6-情境 2 的完整四種拒絕 + 資料不變 | ND-05 已驗正式站；IT 另驗每列欄位 | `InternalCronSecurityTest`（擴充 NC1 / NC2） |
| AC-1.7-情境 2（真實非測試帳號 → 404）、情境 3 訂單 X（飼主測試、保母非測試 → 404） | 正式站不得以真實使用者 id 或建立非測試帳號訂單 | `NotificationEmailDispatchScopeIntegrationTest`；排程自動觸發跳過測試資料亦在此 |
| AC-1.8-情境 1（已註銷飼主仍有 `PENDING` 訂單 → 婉拒 200、`SKIPPED_ACCOUNT_CLOSED`） | 需資料注入（PRD-000 正常流程不允許）；KT3 有未結束訂單會 400 | `NotificationEnqueueIntegrationTest` |
| AC-2.4-情境 2 的真後端資料 | `enqueue` 以字元白名單拒絕所有 6 個向量（SD-NOTIFY §2.4.1），NT2 造不出；畫面行為由 NL-01 mock 驗 | `resolveNotificationLink.test.ts`（六向量逐一回 fallback）、`NotificationServiceTest`（`linkPath` 六向量建構失敗） |
| AC-2.5 判定表全組合（同角色、異角色有 / 無 profile、ADMIN、無前綴、NA4 失敗、確認、取消） | RG 只走主要路徑 | `roleRouteGuard.test.tsx` |
| AC-2.6 徽章 0 / 1–99 / ≥ 100 元件邏輯 | NF-20、NF-21、NL-07 已驗畫面 | `NotificationBadge.test.tsx` |
| AC-2.6-情境 3「SITTER 的 3 則」 | E2E 中 1 則已在 NF-07 讀過，NA6 `updated=2` | `NotificationCenterIntegrationTest`（3 則一次全讀） |
| AC-2.7 判定順序全組合矩陣（每支 NA × OWNER / SITTER / ADMIN / 匿名） | NF-10 只抽 5 個代表組合 | `NotificationSecurityIntegrationTest` |
| AC-2.8-情境 1（25 群組 + 平台：第 1 頁 20 + 平台、第 2 頁 5 無平台） | SD-NOTIFY §10.3 S13：E2E 只驗 3 群組 | `NotificationCenterIntegrationTest` |
| AC-2.8-情境 3 精確邊界與 EX-24 競爭 | E2E 以 −91 / −89 天近似，時鐘不可注入 | `NotificationRetentionIntegrationTest` |
| NA1 查詢次數固定 5 次 | 非功能、無外部觀察面 | `NotificationCenterIntegrationTest`（datasource-proxy） |
| AC-3.5（`PENDING` 後關偏好 → NC1 仍 `SENT`；之後新通知 `SKIPPED_PREFERENCE`） | E2E 造不出 `SENT`（D6） | `NotificationEmailDispatchIntegrationTest` |
| AC-3.8；BR-26（既有偏好轉換） | 遷移只在上線時跑一次，正式站無舊格式資料 | `NotificationMigrationIntegrationTest` |
| 範本種子完整性（59 列可渲染、可空參數退回字樣） | 非 AC | `NotificationTemplateSeedTest`、`NotificationTemplateRendererTest`、`NotificationParamsTest` |

---

## 5. 已知限制 / 待補

### 5.1 限制與需後端配合

| # | 項目 | 影響 | 建議 / 需要的後端配合 |
|---|------|------|---------------------|
| 1 | NT2 只能造白名單內的 `linkPath`（`enqueue` 縱深防禦） | AC-2.4-情境 2 只能 mock（NL-01） | 不改。**待 SD 補充**：SD-NOTIFY §6.6 未定義 NT2 收到非法 `linkPath` 的回應碼（推測為 `IllegalArgumentException` → 500），建議補「400 `VALIDATION_FAILED` `field=linkPath`」；本 TS 不測，SD 補充後也不列步驟（屬測試端點行為） |
| 2 | NT2 `params` 為字串 map | 帶金額 / 時間型別參數的範本（`QUOTE_SENT` 等）可能無法由 NT2 造 | 本 TS 只用無必填參數的三個範本（§1.3）；需要這類通知時走真實流程（NP-05、NP-09） |
| 3 | PRD AC-2.x 前提的固定時間戳 | 直接照抄會隨日期推移超過 90 天、或與「最新」排序衝突 | 改相對時間（§0.1、§1.4）；斷言改比對換算值 |
| 4 | 角色切換入口目前在 `/demo`（SD-NOTIFY §9.3） | `btn-role-toggle-unread-dot` 的斷言位置；BottomNav「我的」內入口定義後要改 | SD-FRONTEND-SPEC F-1 定義 BottomNav 後，NF-02 / NF-11 / NF-12 改到新入口 |
| 5 | KT3 註銷後的帳號是否仍被 `UserDisplayQuery.isTestAccount`、NT1、`cleanup-e2e-journeys` 視為測試帳號 | ND-09、NF-24 前提 | **已確認（主流程 2026-12-12 查證）**：`AuthService.closeAccount`（`backend/.../AuthService.java:395`）只設 `users.is_deleted = true`、不改寫 email，註銷後仍是 `@e2e-journey.test`，`isTestAccount`、NT1、cleanup 皆認得。ND-09 維持 E2E |
| 6 | `provision-account` 是否接受 `xss-name` 當 `displayName` | ND-08 前提 | **已確認（主流程 2026-12-12 查證）**：`E2eTestSetupService.provisionAccount`（約第 78 行）把 `displayName` 直接寫入 `users.full_name`，無字元驗證，可接受。ND-08 維持 E2E |
| 7 | `switch-role` 的飼主身分值為 `CLIENT`（TS-018 §1.1） | API 直切時的 body | SD-IDENTITY 重建後若改收 `OWNER`，§0.1 同步 |
| 8 | NF-22 確認鏈需上傳付款憑證（GCS） | 執行時間、依賴 TS-005 程序 | 沿用 TS-005 §1；若要縮短，可評估由 SD-TRUST 測試確認 N-40 對 `CONFIRMED` 的涵蓋後改為兩張 `PENDING`（偏離 PRD AC-2.2 字面，需使用者同意） |
| 9 | §4 手動驗證會建立兩個非 `@e2e-journey.test` 帳號與一張真實訂單 | `cleanup-e2e-journeys` 清不掉；飼主那封婉拒信會被 Resend 測試模式以 4xx 拒收 → `FAILED`（R-1，屬預期） | 手動驗證完由使用者自行處理帳號與訂單；不得寫進 spec |
| 10 | SD-NOTIFY §10.3 將 AC-1.x 劃為不寫 E2E | ND spec 是本 TS 加的補強 | CI 時間吃緊時 ND-01 ~ ND-09 可整支移出 CI 必跑，但 ND-02 ~ ND-05（範圍參數與 secret，正式站安全相關）建議保留 |
| 11 | `sitter-setup` / `owner-setup` 的 `emailPreferences` 400 欄位名由 `field=body` 改 `field=emailPreferences.{類別}`（SD-NOTIFY §6.6） | TS-017 §0.3、§5 #6 的敘述過時；`helpers.ts` 常數 `ALL_EMAIL_PREFERENCES_OFF` 不變 | 已同步 TS-017 §0.2（`N1` → NT1 / NA3）、§0.3、§5 #6（2026-12-12，狀態維持 Approved，記變更紀錄） |
| 12 | 部署順序 | 新端點（NA1–NA8、NT1–NT3、NC2 `?recipientUserId=`）未上線前本 TS 全部無法跑 | SD-NOTIFY §8.4 N-D1 第一次發布後才跑；同批必須完成 §5.2 改寫，否則既有 journey 會因 `GET /api/notifications` 404 全紅 |

**需要後端提供 / 確認的前置**（彙整）：NT1、NT2（含 `createdAt`、`isRead`、`count`）、NT3；NC1 `?recipientUserId=` / `?orderId=`（雙方皆測試帳號）；NC2 `?recipientUserId=`（CQ-14）；`NotificationTestSupport.setEmailPreferences` / `purgeForUsers` 接上 `sitter-setup`、`owner-setup`、`cleanup-e2e-journeys`；KT3（§5.1 #5 已確認）；`provision-account` 接受特殊字元 `displayName`（§5.1 #6 已確認）；inspect 的 `notifications` 改走 `findByRelatedOrderId` 新值域。不需要新的 internal 端點。

### 5.2 自動化落點

**新 spec**

| spec | 步驟 | 類型 | 備註 |
|------|------|------|------|
| `frontend/e2e/journeys/notification-center.spec.ts` | NF-01 ~ NF-13（test 1，依序）、NF-20 ~ NF-21（test 2）、NF-22 ~ NF-23（test 3）、NF-24（test 4）、NF-25 ~ NF-27（test 5） | 旅程 | 5 個獨立 test，各自 provision（比照 TS-017 §5 #8，retry 只重跑失敗者） |
| `frontend/e2e/journeys/notification-role-guard.spec.ts` | RG-01 ~ RG-08 | 旅程 | 1 個 test |
| `frontend/e2e/journeys/notification-delivery.spec.ts` | ND-01 ~ ND-05（test 1）、ND-06 ~ ND-08（test 2）、ND-09（test 3） | 旅程 | §5.1 #10 |
| `frontend/e2e/journeys/notification-preferences.spec.ts` | NP-01、NP-10、NP-11（test 1）、NP-02 ~ NP-06（test 2）、NP-07 ~ NP-08（test 3）、NP-09（test 4） | 旅程 | — |
| `frontend/e2e/notification-links.spec.ts` | NL-01 ~ NL-10 | mock | **整份重寫**（SD-NOTIFY §10.4）：舊 `/notifications` 平鋪列表、`client-notifications-item-*` 全刪；舊「`//` 不導覽」與「舊路徑相容」迴歸分別併入 NL-01、NL-02 |

**現有 spec 改寫（SD-NOTIFY §10.4，同一次發布完成）**

| 檔案:行 | 改寫內容 | 由哪個 TS 步驟驗證 |
|--------|---------|------------------|
| `frontend/e2e/journeys/helpers.ts:1727–1772`（`awaitNotification`）、`:2106–2158`（`listMyNotifications`、`countMyNotifications`、`newNotificationsSince`、`notificationIds`） | 由 `GET /api/notifications?role=` 改打 NT1（`recipientUserId` + `recipientRole`）；欄位 `linkUrl` → `linkPath`、`roleTarget` → `recipientRole`；舊包裝 `data.content` → `content`。呼叫者（booking-to-payment 10 處、order-modification-negotiation 10、service-execution-and-completion 6、sitter-kyc 13、trust-gating-boundary 23）不改呼叫方式 | 本 TS 所有 NT1 斷言共用此 helper；回歸靠上述 5 支 journey 全綠 |
| `frontend/e2e/journeys/helpers.ts:2165–2170`（`ALL_EMAIL_PREFERENCES_OFF`） | 內容不變（test-data 允許寫隱藏類別）；若有斷言 400 `field=body` 的地方改 `field=emailPreferences.{類別}` | §5.1 #11 |
| `frontend/e2e/support/mockSession.ts:85–95` | `unread-count` mock 由 `{"data":0}` 改 `{ "unreadCount": 0, "otherRoleHasUnread": false, "otherRoleAvailable": false }`；平鋪列表 mock 改 mock NA1 `/api/notifications/groups`（回 `{ content: [], page: 0, size: 20, totalElements: 0 }`） | 所有 mock spec（含 NL-）的 `assertNoUnmockedApi` |
| `frontend/e2e/journeys/sitter-kyc.spec.ts:1348–1349` | `goto('/notifications')` → `goto('/sitter/notifications/platform')`；`sitter-notifications-item-{id}` → `notification-item-{id}` | TS-017 該步驟（KYC 通知點擊導向 `/sitter/kyc`）；TS-017 §0.2 `N1` 改指 NT1 / NA3，需同步 |
| `frontend/e2e/ui-layout-contrast.spec.ts:864`（N17 通知中心左右留白） | `goto('/notifications')` → `goto('/{role}/notifications')`，量測對象改第一層頁容器 | §6 2026-10-25 bug 的迴歸 |
| `frontend/e2e/journeys/service-execution-and-completion.spec.ts:909–913`（J3-15，CI 必跑） | `ownerPage.goto('/notifications')` 點 `client-notifications-item-{id}` → `goto('/owner/notifications/{sitterUserId}')` 點 `notification-item-{id}`；導向斷言不變 | 對應旅程 TS 的 J3-15 步驟；導向行為同 NF-07 |
| `frontend/e2e/seed-auto-login-scope.spec.ts:229–231` | `unread-count` mock 改 NA4 新格式；平鋪列表 mock 改 NA1 | 該 spec 原步驟 |
| `frontend/src/pages/DemoHome.tsx:161`（非 E2E） | 連 `/notifications`，舊路由轉址可涵蓋（NL-06）；建議改 `/{role}/notifications` | NL-06 |

BR-25 盤點結論（SD-NOTIFY §10.4）：現有 spec 沒有「以 A 角色直接開 B 角色前綴網址、預期 403 / 被導回」的步驟，無需因路由守衛改寫；`order-decline-cancel.spec.ts:732–752`、`public-profile.spec.ts:227–235` 等的 403 來自 API mock，不經守衛。

## 6. 本測試發現並修復的真實 bug

> 以下為 2026-05 舊版 TS-014 的紀錄（舊頁面、舊 testid），保留供回歸參考；新設計以 §0.4 為準。各項的迴歸落點已依 §5.2 搬到新 spec。

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|
| 2026-10 | 舊情境六（Backlog 第 3 批 D1） | 通知連結寫成不存在的路由：付款確認 / 退回、照護日誌通知連 `/client/orders`，影像到期提醒連 `/visits/report?orderId=`，前端只認 3 個寫死字串；影像到期與保母推薦點了沒反應。後端改寫真實路由、前端 `resolveNotificationLink()` 轉換舊路徑並拒絕非同源。新版迴歸：NL-02（舊路徑）、NL-01（`//` 等不安全連結）；後端連結必須存在於 `routes.tsx` 改由 `NotificationListenerLinkTest`（SD-NOTIFY §10.2 改寫為掃描所有 `enqueue` 呼叫點） | 見 git 歷史 |
| 2026-10-24 | 舊情境六（驗收 R1，測試缺陷） | `notification-links.spec.ts` 自寫 session mock、未攔落地頁 API，截圖是「Refresh token 找不到或無效」但斷言只看 URL 而綠。改用 `mockDemoSession` 與落地頁 mock、截圖前斷言業務內容、`assertNoUnmockedApi`。新版 NL- 全部沿用此規範 | 見 git 歷史 |
| 2026-12-17 | NF-01 前置 BOOK、NP-04、RG-01 前置 BOOK（e2e-cycle 20261217 F1/F3/F4） | `POST /api/auth/switch-role {targetRole: CLIENT}` 簽出的 JWT `role` claim 是 `CLIENT`（login 簽 `OWNER`），`JwtAuthenticationFilter` 組成 `ROLE_CLIENT`，所有 `hasRole('OWNER')` / `hasAnyRole('OWNER','SITTER')` 端點回 403 `ROLE_MISMATCH`：從保母切回飼主後 E1 下單、NA4 未讀數、NA7 偏好全部失敗（偏好頁顯示「載入失敗」），refresh 後仍壞。正式使用者在 `/demo` 或路由守衛切回飼主同樣受影響。E2E helper `switchRole()` 把回傳角色自行寫成 `OWNER`，把錯誤 claim 蓋掉。修法：`AuthService` CLIENT → `OWNER` claim（含 `active_role` 與 refresh 正規化，SD-001 技術設計決策 2）；helper 改從 token 解 claim、不符即丟錯；BOOK 失敗訊息附 token role claim。迴歸：`AuthControllerTest.should_SignOwnerClaim_When_SwitchRoleToClient`、`should_NormalizeLegacyClientActiveRole_When_Refresh` | 見 git 歷史（fix/e2e-cycle-20261217） |
| 2026-10-25 | 驗收 A5 / N17 | 通知中心頁容器 `padding: '1.5rem 0'`，左右比其他頁寬 24px；改 `PAGE_PADDING`。新版迴歸：`ui-layout-contrast.spec.ts:864` 改量第一層新路由（§5.2） | 見 git 歷史 |

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-25 | NP-01 改三個開關（`REFERRAL` 開放，PRD-014 BR-18 / AC-3.1、SD-NOTIFY N-3 / N-5）；狀態維持 Approved | SD-NOTIFY N-3 實作，`frontend/e2e/journeys/notification-preferences.spec.ts` 同步 |
| 2026-12-17 | §6 補 switch-role CLIENT 簽出 `role=CLIENT` claim 的真實 bug。測試步驟未改，狀態維持 Approved | e2e-cycle 20261217 F1/F3/F4 |
| 2026-12-16 | §1.1 `U`（`Ug` 同）補飼主標準設定；RG-01 多 SEED `ng2b` 使 Ug 兩角色未讀數不同（SITTER 1、OWNER 2），RG-05 斷言切換後 NA4 `unreadCount=2`；表頭自動化狀態改「已撰寫、待正式站執行」。狀態維持 Approved | /e2e-write 第二段回報 |
| 2026-12-16 | ND-07 婉拒改填原因「檔期已滿」（原寫「不填原因」與 SD-ORDER E7 `reason` 必填衝突）。狀態維持 Approved | /e2e-write 第二段回報 |
| 2026-12-16 | NL-05 API 斷言改為「初次載入含全域自動重試不計次，點重試後恰好再 1 次」（使用者 2026-12-16 決定改 TS，不改產品重試行為）；§2.5 前言補 NL-10(b) 改用 manual session 的例外；NL-08 註明「未命名使用者」為防禦分支。狀態維持 Approved | /e2e-write 第一段回報 |
| 2026-12-15 | RG-06、NF-12「切回保母」改點 `btn-role-switch-sitter`（`btn-role-toggle` 固定切飼主）；§0.4 與 NP-01 偏好入口改 `/demo` 的 `btn-go-preferences`（「我的」頁未定義）。狀態維持 Approved | SD-NOTIFY 前端實作回報（2026-12-15） |
| 2026-12-15 | 狀態 Draft → Approved | 使用者核准 |
| 2026-12-12 | **全文重寫**：依 Approved PRD-014（AC 24 條）與 Approved SD-NOTIFY 撰寫；旅程 `NF-` 21 列、`RG-` 8 列、`ND-` 9 列、`NP-` 11 列，mock `NL-` 10 列，共 59 步；新增 AC 追溯表（含 BR-25 四情境、AC-2.7 判定順序、AC-3.8 偏好轉換的覆蓋說明）、EX 對應、整合測試範圍（Resend 429 / 408 / 5xx / 409 / 其他 4xx、租約過期、並行搶單、節流、遷移皆僅 IT）、正式站安全守則（NC2 必帶 `?recipientUserId=`）、現有 E2E 改寫落點（SD-NOTIFY §10.4）；舊版情境一 ~ 六（404 隱藏存在性、`SUBSCRIPTION_MAINTENANCE` 預設關、站內偏好、無參數清理、`role=ALL`、平鋪連結）依 PRD-014 §9.1 G-1 ~ G-15 全數作廢，舊 bug 紀錄移入 §6。狀態 Draft | PRD-014、SD-NOTIFY 核准（使用者 2026-12-12） |
| 2026-05-09 | 建立（舊版，依舊 SD-014） | — |
