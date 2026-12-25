# SD-NOTIFY: 通知中心、Email 投遞與通知偏好 設計文件

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-12-12 |
| 涵蓋 PRD | PRD-014（Approved 2026-12-25；2026-12-24 回寫 BR-18 / BR-26 / AC-3.1 / 3.7 / 3.8 / CQ-27 / CQ-28 與 §4.4 N-44 / N-47 / N-48 / N-49；前次 Approved 2026-12-12；AC 24 條：子模組 1 / 2 / 3 各 8 條；對應表見 `00-SD-PLAN.md` §0）。範本文案另依觸發 PRD：PRD-020（`ORDER_MEDIATED`；Approved 2026-12-25）、PRD-010（`REFERRAL_RECOMMENDED`、`TRUST_CIRCLE_INVITED`；Approved 2026-12-25；轉介範本改寫待 SD-TRUST 下一輪，§13.10）。**核准前提**：依硬性規則 2，本 SD 須在 PRD-014、PRD-010、PRD-020 重新核准之後才可核准（審查第 5 輪 B1、Q-1；第 6 輪 N6-1） |
| 擁有的 Table | `notifications`（outbox，含 Email 投遞欄位，baseline §3.6）、`notification_preferences`、`notification_templates`（新）。其他 SD 只能經 `NotificationService.enqueue()`（寫）與 §2.4 查詢介面（讀）存取 |
| 依賴的 SD | SD-IDENTITY（未撰寫，本 SD 發布時過渡實作）：`AccountQuery.findSummaries`（既有，帳號 Email / 名稱 / 是否註銷）、`UserDisplayQuery.ownerDisplayNames` / `sitterDisplayNames` / `isTestAccount`（既有）、`AccountRoleQuery.profileRoles`（新，§2.4.2）。SD-ORDER：`OrderQueryService.getParticipants`（C11 `?orderId=` 範圍判定）、`CurrentActor.currentRole()`（token 角色）、§10.4 test-data 掛點與 cleanup。SD-GLOBAL-SPEC：§2.6 例外對映、§2.8 分頁 / 限流、§3.6 對外 HTTP、§3.7 內部端點 |
| 被依賴 | SD-ORDER §7.2、SD-FULFILL §7.2、SD-TRUST §7.2、SD-SUPPLY（PRD-025 增補時）呼叫 `enqueue()`；SD-ORDER §10.4 `inspect`、SD-TRUST KT1 呼叫 `NotificationQueryForTest` |
| 取代 | 舊 SD-014（本 SD 核准後由使用者改 `Superseded`）；SD-GLOBAL-SPEC §4.4 過渡契約；SD-TRUST §14 / CQ-2 的 SD-NOTIFY 過渡變更 |
| 遵守 | `SD-GLOBAL-SPEC.md`、`SD-FRONTEND-SPEC.md`、`docs/sa/00-DOMAIN-BASELINE.md`（§1.1、§1.2、§3.6、§3.7、§5） |

> 共用概念（角色、`currentRole`、資源歸屬、不可關閉通知類別 CQ-73、outbox 與 Email 重試規則 CQ-33 / CQ-52、錯誤碼判斷順序、時間規則）一律引用 baseline，本文件不重新定義。
> 禁止貼實作程式碼；類別只寫名稱與一句責任。DDL 為契約的一部分，照寫。
> 本文件中「CQ-n」未加前綴者指本 SD §12；PRD-014 的 CQ 寫成「PRD CQ-n」，baseline 的寫成「baseline CQ-n」。

---

## 1. AC 對應實作

> PRD-014 共 **24 條 AC**，全數對應。API 代號見 §6.2（NA1–NA8 使用者端點、NC1–NC2 排程、NT1–NT3 測試資料）。「C11」= NC1。測試欄的整合測試類別為新建（§10.2），`@DisplayName` 以 `PRD-014 AC-x.y` 開頭；E2E 以 TS-014（依本 SD 重寫）步驟為準。

### 1.1 子模組 1：通知產生與 Email 投遞

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-014 | AC-1.1 同交易寫入與回滾 | SD-ORDER E1（O1）→ `enqueue()` | `notifications`（`type=NEW_BOOKING_REQUEST`、`role_target=SITTER`、`subject_user_id=O`、`category=ORDER_AFFAIR`、`is_read=false`、`email_status=PENDING`）；`notification_templates` | `enqueue` 傳播 `MANDATORY`，與 O1 同交易；情境 2 以 `@MockitoSpyBean NotificationService`、`doAnswer` 先呼叫真實 `enqueue`（通知列已寫入）再拋 `RuntimeException`（審查 S2） → 訂單、通知皆 0 列；情境 3 刪除範本列 → `NotificationTemplateMissingException`（未處理例外）→ 500 `INTERNAL_ERROR`，整筆回滾 | `NotificationEnqueueIntegrationTest`（三情境；情境 3 斷言訂單與通知 0 列）；`NotificationServiceTest`（無交易呼叫 `enqueue` → `IllegalTransactionStateException`，PRD §8 前言）；另加「飼主 `users.full_name` 為 NULL 時 O3 婉拒 200、內容為『您已婉拒飼主的預約』」（審查 B1、CQ-12） |
| PRD-014 | AC-1.2 偏好判定 | O1、C2（付款提醒）、C3（O8）、E7（O3）→ `enqueue()` | `notification_preferences.enable_email`；`notifications.mandatory`、`email_status`（`SKIPPED_PREFERENCE` / `PENDING`） | 偏好在 `enqueue` 當下單次讀取，不取鎖（PRD CQ-7） | `NotificationEnqueueIntegrationTest`（四情境；情境 1 另跑 NC1 斷言 Resend 0 次） |
| PRD-014 | AC-1.3 寄送成功與 Email 內容 | E7 → `enqueue()`；NC1 | `email_status=SENT`、`email_attempts=1` | Resend 呼叫在任何交易外（BR-6）；結果以單句條件式 UPDATE 寫回 | `NotificationEmailDispatchIntegrationTest`（`FakeResendGateway` 擷取請求：`Idempotency-Key`、收件者、主旨無 CR / LF、HTML 轉義、連結、偽造 `X-Forwarded-Host` 不影響；再跑 NC1 → 0 次。CR / LF 放在名稱**中間**（例 img 標籤字串 + CR / LF + `B`），因 `NotificationParams` 會 strip 頭尾空白，放尾端無法驗到主旨淨化，審查 R2-S9）；`NotificationEmailRendererTest`（單元：轉義與主旨淨化各向量） |
| PRD-014 | AC-1.4 暫時失敗重試與上限 | NC1 | `email_attempts`、`email_next_attempt_at`、`email_last_error`、`email_status=FAILED` | 注入 `Clock` 逐步前進；每次結果寫回同上 | `NotificationEmailDispatchIntegrationTest`（503 × 5、429 + `Retry-After: 120` → T + 120 秒、408 無標頭 → `2^1` 分鐘；斷言訂單狀態不變、站內仍可見）；另加 429 + `Retry-After: 1` → 本輪 Resend 只被呼叫 1 次、attempts = 1、本輪停止；`Retry-After: 7200` → 下次 = T + 1 小時（CQ-13） |
| PRD-014 | AC-1.5 其他 4xx 直接失敗 | NC1 | `email_status=FAILED`、`email_attempts=1` | 同上 | `NotificationEmailDispatchIntegrationTest`（422、403、409 各一：皆 `FAILED`、attempts 1、`email_last_error = HTTP {code}`；再跑 → 0 次；無新增通知列。409 依 CQ-16 屬「其他 4xx」，審查 R3-S6） |
| PRD-014 | AC-1.6 並行搶單與排程身分 | NC1 × 2 並行；NC1 / NC2 無或錯 secret | `email_claim_token`、`email_claimed_until` | 搶單 = 短交易 `FOR UPDATE SKIP LOCKED` + 租約欄位（§4.3）；secret 由 `InternalSecretFilter`（GLOBAL §3.7） | `NotificationDispatchConcurrencyIntegrationTest`（兩條執行緒真打、Fake 延遲 3 秒，Resend 對 N1 恰 1 次、`attempts=1`、兩者 200；搶單期間另一交易持有該訂單 `FOR NO KEY UPDATE` 時搶單不被阻塞，審查 I3）；`InternalCronSecurityTest` 擴充 NC1 / NC2 四種拒絕、資料不變 |
| PRD-014 | AC-1.7 測試網域抑制與範圍參數 | NC1 `?recipientUserId=`、`?orderId=` | `email_status=SUPPRESSED_TEST` | 範圍檢查先於任何寫入；404 時不處理任何資料 | `NotificationEmailDispatchScopeIntegrationTest`（由 SD-TRUST 同名測試接手並擴充：`orderId` 雙方皆測試帳號才處理，G-15） |
| PRD-014 | AC-1.8 已註銷收件者 | E7 → `enqueue()`；NC1；NA1 | `email_status=SKIPPED_ACCOUNT_CLOSED`；NA1 `subjectClosed=true` | `enqueue` 內單次讀帳號狀態；NC1 每批重驗 | `NotificationEnqueueIntegrationTest`（情境 1，資料注入「已註銷 + PENDING 訂單」）；`NotificationEmailDispatchIntegrationTest`（情境 2）；`NotificationCenterIntegrationTest` + TS-014（情境 3，畫面「已註銷使用者」） |

### 1.2 子模組 2：通知中心（檢視與已讀）

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-014 | AC-2.1 角色隔離 | NA1、NA4、NA5；`/sitter/notifications`、`/owner/notifications` | `notifications.role_target` = token `currentRole` | 唯讀；NA5 單句 UPDATE | `NotificationCenterIntegrationTest`（帶 `role=SITTER` 被忽略；OWNER token 標記自己 SITTER 通知 → 403 `ROLE_MISMATCH`、仍未讀）；TS-014（切換角色後群組不同） |
| PRD-014 | AC-2.2 第一層依對象彙整 | NA1；`notification-group-platform`、`notification-group-{subjectUserId}` | `subject_user_id`（NULL = 平台通知）；N-40 `subject_user_id = 保母`、`related_order_id = NULL` | 唯讀，固定 5 次查詢（§6.3 NA1） | `NotificationCenterIntegrationTest`（排序、平台置頂、未讀數、最新標題 / 時間）；SD-TRUST `SitterSuspensionIntegrationTest` 擴充（飼主兩張訂單只 1 則、歸保母群組、關聯訂單空）；TS-014 |
| PRD-014 | AC-2.3 第二層 | NA2；`/sitter/notifications/{subjectUserId}`；`notification-detail-btn-back` | 同上 | 唯讀；進入不寫已讀 | `NotificationCenterIntegrationTest`（NA2 後 `is_read` 不變）；TS-014（時間格式、返回鈕） |
| PRD-014 | AC-2.4 點擊單則與導向安全 | NA5；前端 `getSafeRedirectTarget`（FRONTEND-SPEC §2.5） | `is_read`、`read_at` | NA5 條件式 UPDATE（`WHERE NOT is_read`），重送 `read_at` 不變 | `NotificationCenterIntegrationTest`（重送 200、`readAt` 不變）；Vitest `resolveNotificationLink.test.ts`（六個向量逐一回傳 fallback，含通過 `getSafeRedirectTarget` 但不符已知路由的 `/%09/evil.example`，審查 I4）；`NotificationServiceTest`（後端 `linkPath` 白名單拒絕六向量）；TS-014（未讀 2 → 1、導向；六向量停留通知中心且已讀） |
| PRD-014 | AC-2.5 以網址直接開啟與角色切換提示 | 全站路由守衛 `RoleRouteGuard`（SD-FRONTEND-SPEC 新增全域規則，§9.4）；NA4 `otherRoleAvailable`（CQ-3） | 不寫任何資料（不標已讀） | — | Vitest `roleRouteGuard.test.tsx`（四情境的判定表）；TS-014（情境 1–4，含書籤直開 `/owner/visits`） |
| PRD-014 | AC-2.6 未讀數與全部標為已讀 | NA4、NA6；`nav-bottom-notifications`、`btn-role-toggle-unread-dot` | `is_read`；`profiles`（經 `AccountRoleQuery`） | NA6 單句 UPDATE，只限 token 角色 | `NotificationCenterIntegrationTest`（`unreadCount` 實數 120、`otherRoleHasUnread` 三情境、全部已讀只動目前角色、重送 200）；Vitest `NotificationBadge.test.tsx`（0 / 1–99 / ≥ 100 → `99+`）；TS-014 |
| PRD-014 | AC-2.7 越權與身分 | NA1、NA4、NA5 | — | 判定順序 §6.4 | `NotificationSecurityIntegrationTest`（真 JWT filter chain：他人 → 403 `FORBIDDEN`；他人 SITTER 通知以 OWNER token → 403 `FORBIDDEN`；不存在 → 404；ADMIN → 403 `ROLE_MISMATCH`；皆不改資料） |
| PRD-014 | AC-2.8 分頁與保留期限 | NA1、NA2（`size` 上限 100）；NC2（E2E 一律帶 `?recipientUserId=`，CQ-14） | `created_at`（`idx_notifications_created_at`） | NC2 每批獨立短交易 | `NotificationCenterIntegrationTest`（25 群組 + 平台；`size=101` → 400、`size=100` → 200）；`NotificationRetentionIntegrationTest`（`now − 91 天` 刪、`now − 89 天` 留，未讀數只計後者；帶 `recipientUserId` 時只刪該測試帳號、非測試帳號 404） |

### 1.3 子模組 3：通知偏好

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-014 | AC-3.1 查詢與預設值 | NA7；`/preferences` | 無列 = 預設開啟 | 唯讀 | `NotificationPreferenceIntegrationTest`（只回 3 類且順序 `ORDER_AFFAIR` → `REFERRAL` → `ACCOUNT_AUTH`、`ACCOUNT_AUTH.editable=false`）；TS-014（「信任圈與轉介」可切換與說明文字、帳號與安全開關停用、「帳號與安全通知無法關閉」、無站內開關） |
| PRD-014 | AC-3.2 關閉與重新開啟 | NA8 → O1 → `enqueue()` | `notification_preferences.enable_email` | NA8 單句 upsert | `NotificationPreferenceIntegrationTest`（關 → `SKIPPED_PREFERENCE`；開 → `PENDING`）；TS-014 |
| PRD-014 | AC-3.3 不可關閉的拒絕 | NA8；SD-TRUST K5 → `enqueue()` | 不變 | NA8 驗證先於寫入 | `NotificationPreferenceIntegrationTest`（`ACCOUNT_AUTH` 關 → 400、`enableInApp=false` → 400，資料不變；KYC 核准 → `PENDING`） |
| PRD-014 | AC-3.4 不可關閉事件說明 | `/preferences` 說明文字；SD-ORDER E15（P3）→ `enqueue()` | `mandatory=true` | — | `NotificationEnqueueIntegrationTest`（偏好關閉 + 憑證駁回 → `PENDING`）；TS-014（文案） |
| PRD-014 | AC-3.5 偏好生效時點 | NA8、NC1 | 已存在列的 `email_status` 不重算 | NC1 不讀偏好 | `NotificationEmailDispatchIntegrationTest`（先 `PENDING` 後關偏好 → `SENT`；之後新通知 `SKIPPED_PREFERENCE`） |
| PRD-014 | AC-3.6 帳號層級 | NA8（SITTER token）→ NA7（OWNER token）；O2 → `enqueue()` | 偏好以 `user_id` 為鍵，無角色欄 | — | `NotificationPreferenceIntegrationTest`；TS-014 |
| PRD-014 | AC-3.7 輸入驗證與身分 | NA7、NA8（及 NA1 / NA4 / NA5 / NA6 的 401） | 不變 | — | `NotificationPreferenceIntegrationTest`（`FOO`、`SUBSCRIPTION_MAINTENANCE`、缺欄 → 400；同值重送 200；`REFERRAL` 關閉 → 200，之後 `TRUST_CIRCLE_INVITED` 站內 1 則、`SKIPPED_PREFERENCE`）；`NotificationSecurityIntegrationTest`（無 token → 401、ADMIN → 403 `ROLE_MISMATCH`） |
| PRD-014 | AC-3.8 既有偏好資料轉換 | Flyway `V20261212_10`（P1–P3）、`db/pending/V20261212_20__notify_contract.sql.next`（再執行） | `notification_preferences` | 遷移交易 | `NotificationMigrationIntegrationTest`（Testcontainers：遷移到 `V20261207_20` → 插入 P、Q 舊資料 → Flyway 跑到 `V20261212_10` → 以 `ScriptUtils` 執行 pending contract（比照 `SupplyMigrationIntegrationTest`，審查 I6）→ 斷言值；P 收 N-01 → 站內 1 則、`SKIPPED_PREFERENCE`）。（2026-12-24）與 PRD-014 AC-3.8（2026-12-24 修訂，依已部署行為）一致：P 的 `REFERRAL` Email 為開啟（P2 重設），本測試不改（CQ-17） |

### 1.4 業務規則、例外、投遞轉移的落點

| 項目 | 落點 |
|------|------|
| BR-1 | §2.4.1 `enqueue` 契約（`MANDATORY`、每位收件者一則、例外即回滾） |
| BR-2 | §2.4.1 步驟 5（一律 INSERT）；NA8 拒絕 `enableInApp=false`；偏好表刪除 `enable_in_app`（§5.2） |
| BR-3 | §2.4.1 步驟 4（`enqueue` 當下判定）；NC1 不讀偏好 |
| BR-4 | §7.1 事件表 `mandatory` 欄 = baseline CQ-73 清單；`notification_templates.mandatory` 與呼叫端參數不一致即拋例外（§2.4.1 步驟 2） |
| BR-5 | §4.3 NC1（搶單、`Idempotency-Key`、結果分類、5 次、節流、5 分鐘頻率） |
| BR-6 | §4.3：NC1 協調者不開交易，Resend 呼叫期間不持有連線；`enqueue` 不呼叫 Resend |
| BR-7 | §4.4 `NotificationEmailRenderer`（主旨淨化、HTML 轉義、`app.frontend-base-url` + `linkPath`、屬性轉義）；「路徑參數做 URL 編碼」：所有觸發端的路徑參數皆為 UUID，`enqueue` 以字元白名單保證 `linkPath` 不含需編碼的字元（§2.4.1，審查 S6） |
| BR-8 | §5.1 `notification_templates` + 種子資料（§7.3） |
| BR-9 | §7.1 / §7.3：類型代碼與連結由觸發 SD 定義；「SD-NOTIFY 擬定」文案標於 §7.3，SD 核准時由使用者一起確認（CQ-7） |
| BR-10 | §7.3 範本參數不含完整帳號、戶名、證件或媒體網址；N-35 / N-36 只收「銀行代碼 + 後五碼」字串 |
| BR-11 | §6.3 NA1–NA6 只用 token 角色；§6.4 NA5 判定順序；NA4 `otherRoleHasUnread` |
| BR-12 | `notifications.subject_user_id`（§5.1），由 `enqueue` 參數填入；§7.1「對象」欄 |
| BR-13 | NA1 `platform` 區塊（`subject_user_id IS NULL`） |
| BR-14 | NA5 / NA6 是唯一寫 `is_read` 的路徑；NA2 不寫；前端直開路由不呼叫 NA5；不提供改回未讀 |
| BR-15 | NA4 回實數；前端 `NotificationBadge`（§9.3） |
| BR-16 | NA1 / NA2 分頁（預設 20、上限 100）；NA1 平台區塊只在 `page=0`；NC2（§4.5） |
| BR-17 | 前端點擊流程（§9.2：`getSafeRedirectTarget` 後再比對已知路由，審查 I4）；`enqueue` 另以 §2.4.1 字元白名單拒絕非站內路徑（縱深防禦） |
| BR-18 | NA7 只回 3 類（`ORDER_AFFAIR`、`REFERRAL`、`ACCOUNT_AUTH`；2026-12-24 加入 `REFERRAL`）；NA8 拒絕隱藏類別與 `ACCOUNT_AUTH` 關閉；DB `ck_pref_account_auth_locked` |
| BR-19 | NA1–NA8 `@PreAuthorize("hasAnyRole('OWNER','SITTER')")` |
| BR-20 | 不掛 `@RequirePlan`、不讀訂閱狀態 |
| BR-21 | DB `TIMESTAMPTZ`；範本參數的時間 / 金額由 `NotificationParams` 格式化（§2.4.1、§7.2）；前端 `formatDateTime` |
| BR-22 | NC1 範圍參數與 D6（§4.3、§6.5） |
| BR-23 | 觸發端責任（各 SD 已規定）；投遞端：搶單 + `Idempotency-Key = notification.id` |
| BR-24 | §2.4.1 步驟 3（D7）、§4.3 步驟 4（D8）；NA1 `subjectClosed` |
| BR-25 | SD-FRONTEND-SPEC 全域路由守衛（本 SD §9.4 給規格與 SD-FRONTEND-SPEC 修訂清單 F-2） |
| BR-26 | §5.1.2 P1–P3（expand）、§5.2 再執行（contract） |

| EX | 落點 | EX | 落點 |
|----|------|----|------|
| EX-1 | SecurityConfig `authenticated()` → 401 | EX-13 | §4.3 分類「其他 4xx → FAILED」，不通知、不停用、不補寄 |
| EX-2 | NA5 第 4 步 403 `FORBIDDEN` | EX-14 | §2.4.1：範本缺 / 參數缺 / 不一致 → 拋例外 → 500，主交易回滾 |
| EX-3 | NA5 第 3 步 404 | EX-15 | §4.3 搶單 + `Idempotency-Key` |
| EX-4 | `@PreAuthorize` → 403 `ROLE_MISMATCH` | EX-16 | `InternalSecretFilter` → 403 |
| EX-5 | 端點不宣告 `role` 參數（Spring 忽略） | EX-17 | NC1 範圍檢查 404（§6.5） |
| EX-6 | 不適用（BR-20） | EX-18 | 前端照標已讀後導向；目標頁自行處理 403 / 404 |
| EX-7 | 不適用；寫入皆冪等覆寫 | EX-19 | 前端 `getSafeRedirectTarget` 失敗 → 導 `/{role}/notifications`，仍標已讀 |
| EX-8 | NA5 / NA6 / NA8 天然冪等，不用 `Idempotency-Key` | EX-20 | D7 / D8 |
| EX-9 | NA8 400 | EX-21 | NA5 第 5 步 403 `ROLE_MISMATCH` |
| EX-10 | NA1 / NA2 `PageParams`、NA8 驗證 → 400 | EX-22 | 守衛「取消」→ `/{currentRole}/notifications`，不呼叫 NA5 |
| EX-11 | §4.3 指數退避 | EX-23 | 不適用（不使用 GCS） |
| EX-12 | §4.3 `Retry-After` | EX-24 | NA5 UPDATE 0 列且列已不存在 → 404；NC2 照刪 |

| 轉移 | 落點 |
|------|------|
| D1 / D2 / D7 | §2.4.1 步驟 3–4（`enqueue`） |
| D3 / D4 / D5 / D6 / D8 | §4.3（NC1） |

---

## 2. 模組邊界

### 2.1 負責

- `notifications` 的寫入（只經 `enqueue`）、站內呈現（兩層、依對象彙整）、已讀、未讀數。
- Email 投遞：NC1 搶單、Resend 呼叫、重試、節流、測試網域抑制、已註銷重驗、Email HTML 組裝與轉義。
- 通知範本（`notification_templates`，種子資料）與範本渲染、參數格式化。
- 通知偏好（帳號 × 類別 × Email）與 BR-26 資料轉換。
- 90 天保留清理（NC2）。
- 前端：底部導覽「通知」項與徽章、通知中心兩層頁、偏好頁、角色切換入口圓點。

### 2.2 不負責

| 項目 | 屬於 | 說明 |
|------|------|------|
| 何時通知、通知誰、類型代碼、站內連結、文案字面 | 觸發 SD（SD-ORDER / SD-FULFILL / SD-TRUST / SD-SUPPLY）與其 PRD | 本 SD 只收 `NotificationCommand` 並渲染範本（BR-9） |
| 冪等回放、409 重送、排程重跑不發通知 | 觸發 SD | BR-23 |
| `order_logs` | SD-ORDER | 通知不是訂單轉移；偏好變更與已讀不寫稽核（PRD 未要求，§11 決策 12） |
| 全站角色前綴路由守衛（BR-25） | SD-FRONTEND-SPEC | 本 SD §9.4 提供規格，實作與規則文字歸 SD-FRONTEND-SPEC（§13 F-2） |
| 底部導覽其他 4 項的路由與定義 | SD-FRONTEND-SPEC（待辦 BottomNav） | 本 SD 只定義「通知」項（CQ-6） |
| 帳號註銷、profile、角色切換、顯示名稱 | SD-IDENTITY | 本 SD 經 §2.4.2 介面讀取 |
| Resend bounce / complaint webhook | 不做（PRD CQ-8） | — |
| Web Push、時段免打擾 | 不做（PRD CQ-9、CQ-17） | — |

### 2.3 對外提供

| 介面 | 呼叫者 | 說明 |
|------|--------|------|
| `NotificationService.enqueue(NotificationCommand)` | SD-ORDER `OrderNotifier`、SD-FULFILL `FulfillNotifier`、SD-TRUST `KycNotifier`、SD-SUPPLY（PRD-025 增補時）、未重建模組的過渡呼叫點（§13 M 表） | §2.4.1 |
| `NotificationParams`（建構範本參數的值物件與格式化） | 同上 | §2.4.1 |
| `NotificationQueryForTest.findByRelatedOrderId(orderId)` / `findByIds(ids)` | SD-ORDER §10.4 `inspect`、SD-TRUST KT1 | §2.4.3 |
| `NotificationTestSupport`（偏好造資料、清除） | SD-ORDER §10.4 `sitter-setup` / `owner-setup` / `cleanup-e2e-journeys` | §6.6 |
| NA1–NA8、NC1–NC2、NT1–NT3 | 前端、Cloud Scheduler、E2E | §6 |

### 2.4 跨模組介面簽名

#### 2.4.1 `NotificationService.enqueue`（本 SD 實作，所有觸發 SD 呼叫）

| 項目 | 契約 |
|------|------|
| 簽名 | `UUID enqueue(NotificationCommand cmd)`，回傳 notification id |
| 傳播 | `MANDATORY`：無交易 → `IllegalTransactionStateException`（程式錯誤，500）。與觸發的轉移同一交易，轉移回滾則通知不存在（BR-1） |
| 參數 `NotificationCommand`（record，全部欄位必填語意如下；取消舊 7 參數建構子與 `category` 預設值） | `recipientUserId` UUID 非空；`recipientRole` `OWNER` / `SITTER`；`subjectUserId` UUID 可空（BR-12：訂單類 = 訂單另一方；N-40 / N-42 = 該保母；KYC / 收款帳號 = 空）；`type` 非空，必須存在於 `notification_templates`；`category` 非空，五值之一；`mandatory` boolean；`relatedOrderId` UUID 可空；`linkPath` 非空站內路徑；`params` `NotificationParams`（可空 = 無參數） |
| 建構時檢查（record compact constructor，違反 → `InvalidNotificationException`（`RuntimeException`，未處理例外）→ 500；不用 `IllegalArgumentException`，因為 `GlobalExceptionHandler` 把它對映成 400 `VALIDATION_FAILED`） | `recipientRole` 只能 OWNER / SITTER；`relatedOrderId != null` 時 `subjectUserId` 必須非空；`subjectUserId != recipientUserId`；`linkPath` 必須符合字元白名單 `^/[A-Za-z0-9_.-][A-Za-z0-9/_.-]{0,253}$`（以 `/` 開頭、第二字元不是 `/` 或 `\`、不含 `%`、控制字元、空白、引號、角括號與非 ASCII、長度 ≤ 255；所有觸發端連結的路徑參數皆為 UUID，因此不需要 URL 編碼，BR-7；BR-17 縱深防禦；審查 S6）。不支援 query string，日後需要時另訂 |
| 交易內步驟 | (1) 以主鍵讀 `notification_templates`（每次一個 PK 查詢，不快取，§11 決策 7）；無列 → `NotificationTemplateMissingException`。(2) `cmd.category` / `cmd.mandatory` 必須等於範本列的值，不符 → `NotificationTemplateMismatchException`（防止呼叫端把不可關閉事件標成可關閉，BR-4）。(3) 讀收件者帳號狀態：`AccountQuery.findSummaries({recipient})`；帳號不存在 → `IllegalStateException`；已註銷 → `email_status = SKIPPED_ACCOUNT_CLOSED`（D7，不論偏好與 `mandatory`）。(4) 未註銷：`mandatory` → `PENDING`（D1）；否則讀 `notification_preferences(user_id, category).enable_email`，無列 → `true`（預設全開，PRD CQ-6）→ `PENDING`（D1）或 `SKIPPED_PREFERENCE`（D2）。(5) 以 `NotificationTemplateRenderer` 渲染標題與內容（§7.2）；缺必要參數 → `NotificationRenderException`。(6) INSERT 一列：`created_at` = 注入 `Clock`；`email_attempts = 0`；`PENDING` 時 `email_next_attempt_at = created_at`；`is_read = false`。 |
| 例外 | 上列三種本模組例外皆為 `RuntimeException`，不由任何 advice 轉成業務碼 → `GlobalExceptionHandler` 500 `INTERNAL_ERROR`（EX-14），觸發轉移整筆回滾。呼叫端**不得** try-catch 吞掉（`MANDATORY` 方法拋出例外會使交易標成 rollback-only，吞掉後 commit 會再拋 `UnexpectedRollbackException`）；現有 `CareNoteService`、`CareMediaService` 的 try-catch 需移除，`CareMediaService.deleteMedia` 另需調整 GCS 刪除時點（§13 M-2，審查 I8） |
| 鎖 | 不取任何鎖；不讀寫其他通知列。查詢次數固定 3（範本、帳號、偏好；`mandatory` 或已註銷時 2）+ 1 INSERT |
| 不做 | 不呼叫 Resend、不註冊 `AFTER_COMMIT` listener、不發 Spring 事件；測試網域判斷在 NC1（D6） |
| `NotificationParams` | 不可變值物件，鍵為範本變數名；值型別只接受：`String`（原樣，使用者輸入亦可）、`NotificationParams.money(int)`（輸出 `$ 1,800`，SD-FRONTEND-SPEC §6.4.1）、`OffsetDateTime` / `Instant`（輸出 Asia/Taipei `YYYY-MM-DD HH:mm`）、`LocalDate`（`YYYY-MM-DD`）、`List<NotificationParams>`（範本區段迭代，例：殭屍關閉的行程清單）。其他型別（含裸 `Integer` / `Long` / `BigDecimal`）→ `InvalidNotificationException`（同上，500），避免金額忘記格式化。值為 null 等於未提供；`String` 先依 GLOBAL §2.7 strip，strip 後為空也等於未提供（名稱、原因只有空白時走範本的退回寫法，審查 B1）。範本未引用的鍵只記 WARN（含 type 與鍵名，不含值），不拋例外；觸發端不再傳範本未引用的 `orderId` / `visitId`（審查 S10） |

#### 2.4.2 本 SD 呼叫的介面

| 實作 SD | 介面 / 方法 | 參數 | 回傳 | 傳播 | 用途 |
|--------|------------|------|------|------|------|
| SD-IDENTITY（既有，過渡 `TransitionalAccountQuery`） | `AccountQuery.findSummaries` | `Set<UUID>`（≤ 200） | `Map<UUID, AccountSummary>`（`email`、`fullName`、`closed`） | `SUPPORTS` | `enqueue` D7；NC1 D6 / D8；NA1 / NA2 `subjectClosed` |
| SD-IDENTITY（既有，過渡 `TransitionalUserDisplayQuery`） | `UserDisplayQuery.ownerDisplayNames` / `sitterDisplayNames` | `Set<UUID>`（≤ 100，一頁群組） | `Map<UUID, String>` | `SUPPORTS` | NA1 / NA2 對象名稱：依對象角色選查法，對象為飼主 → `ownerDisplayNames`；對象為保母 → `sitterDisplayNames`（SD-SUPPLY DN-1（公開檔案顯示名稱，不論 PUBLIC / HIDDEN → 帳號顯示名稱 `users.full_name` strip 後非空））。對象角色由 `NotificationSubjectRole.of(收件角色, type)` 判定：OWNER 收件 → 保母；SITTER 收件 → `TRUST_CIRCLE_INVITED` / `TRUST_CIRCLE_ACCEPTED` / `REFERRAL_RECEIVED` 為保母、其餘為飼主（使用者 2026-12-16 決定） |
| SD-IDENTITY（既有） | `UserDisplayQuery.isTestAccount` | `UUID` | `boolean` | `SUPPORTS` | NC1 `?recipientUserId=` 範圍檢查 |
| SD-IDENTITY（**新**，本 SD 發布時過渡實作 `TransitionalAccountRoleQuery`：`SELECT type FROM profiles WHERE user_id = ?`，`CLIENT` → `OWNER`） | `AccountRoleQuery.profileRoles` | `UUID userId` | `Set<String>`（`OWNER` / `SITTER` 子集；ADMIN 帳號為空集合） | `SUPPORTS` | NA4 `otherRoleHasUnread`、`otherRoleAvailable` |
| SD-ORDER（既有） | `OrderQueryService.getParticipants` | `UUID orderId` | `OrderParticipants`（`ownerId`、`sitterId`、`status`） | `SUPPORTS` | NC1 `?orderId=` 範圍檢查；訂單不存在 → 404 |
| SD-ORDER（既有） | `CurrentActor.currentRole()` | — | token 的 `currentRole` 字串 | — | NA1–NA6 角色；建議 SD-GLOBAL-SPEC 把它移到共用套件（§13 G-3） |

#### 2.4.3 `NotificationQueryForTest`（本 SD 實作，test-data 端點專用）

| 方法 | 回傳每列欄位 | 傳播 |
|------|-------------|------|
| `findByRelatedOrderId(UUID orderId)` | `notificationId`、`type`、`category`、`recipientUserId`、`recipientRole`、`subjectUserId`、`mandatory`、`emailStatus`、`emailAttempts`、`isRead`、`linkPath`、`createdAt`（依 `created_at, id`） | `SUPPORTS`、唯讀 |
| `findByIds(Set<UUID> ids)` | 同上 + `title`、`content` | 同上 |

- 只准 `interfaces/controller/**/test` 與 test-data Service 依賴（ArchUnit，§10.2 `NotifyArchTest`）。
- `emailStatus` 值域改為 §3.2 定案值；`NOT_APPLICABLE` 在 contract 後消失（§5.2）。

---

## 3. 狀態機

### 3.1 站內已讀

`未讀 → 已讀`，只由 NA5（單則）與 NA6（全部，限目前角色）寫入；不可逆；重複寫入結果相同（BR-14）。`is_read = true` 恆有 `read_at`（contract 加約束 `ck_notifications_read`）。

### 3.2 Email 投遞（`notifications.email_status`）

| 業務狀態（PRD §5） | 欄位值 |
|-------------------|-------|
| 待寄送 | `PENDING` |
| 已寄送 | `SENT` |
| 失敗 | `FAILED` |
| 不寄送（偏好） | `SKIPPED_PREFERENCE` |
| 不寄送（已註銷） | `SKIPPED_ACCOUNT_CLOSED`（新值，PRD D7 / D8 交由 SD 定名） |
| 不寄送（測試帳號） | `SUPPRESSED_TEST` |
| （過渡）舊 `createNotification` 寫入、無 Email 管道 | `NOT_APPLICABLE`：expand 期間保留，contract 隨舊列刪除一併移出值域（§5.2、CQ-2） |

```mermaid
stateDiagram-v2
    direction LR
    [*] --> PENDING: D1 enqueue（未註銷；mandatory 或偏好開）
    [*] --> SKIPPED_PREFERENCE: D2 enqueue（未註銷；可關閉且偏好關）
    [*] --> SKIPPED_ACCOUNT_CLOSED: D7 enqueue（收件者已註銷）
    PENDING --> SENT: D3 NC1 搶單成功、Resend 2xx
    PENDING --> PENDING: D4 NC1 5xx / 逾時 / 網路 / 429 / 408，attempts 小於 5
    PENDING --> FAILED: D5 NC1 其他 4xx，或第 5 次仍暫時失敗
    PENDING --> SUPPRESSED_TEST: D6 NC1 收件者 Email 為測試網域
    PENDING --> SKIPPED_ACCOUNT_CLOSED: D8 NC1 寄送前重驗已註銷
    SENT --> [*]
    FAILED --> [*]
    SKIPPED_PREFERENCE --> [*]
    SUPPRESSED_TEST --> [*]
    SKIPPED_ACCOUNT_CLOSED --> [*]
```

| 轉移 | 觸發 | 鎖 / 條件 | 不符時 |
|------|------|----------|-------|
| D1 / D2 / D7 | `enqueue`（觸發 SD 的交易） | 無鎖；INSERT | — |
| 搶單 | NC1 | 短交易：`SELECT ... FROM notifications n ... FOR UPDATE OF n SKIP LOCKED` 選出候選並寫 `email_claim_token`、`email_claimed_until = now + claim-lease`（§4.3；只鎖 `notifications` 列，審查 I3） | 被他人鎖住或租約未過 → 不選入 |
| D3 / D4 / D5 / D6 / D8 | NC1 | 單句 UPDATE `WHERE id = ? AND email_claim_token = :mine AND email_status = 'PENDING'`，同時清空兩個搶單欄位 | 0 列（租約過期被他人接手、或列已被 NC2 刪除）→ 計 `skipped`，不重試 |

- 不使用 `@Version`：`notifications` 有兩個互不相干的寫入者（使用者寫已讀欄、NC1 寫投遞欄），JPA 整列 save 會互相覆蓋。所有更新一律是只動自己欄位的條件式 UPDATE（compare-and-set），JPA 實體只用於 INSERT 與讀取，並標 Hibernate `@Immutable`，避免 dirty-checking 產生整列 UPDATE（§11 決策 3、審查 S4）。
- 嘗試次數：`email_attempts` 每次實際呼叫 Resend 後 +1（D3 / D4 / D5）；D6 / D8 不呼叫、不加。上限 5（既有 `ck_notifications_email_attempts`）。
- 租約到期重搶（程序崩潰或逾時未寫回）：搶單時若該列 `email_claim_token` 非空且 `email_claimed_until < now`（= 租約過期，不是預算用完時主動釋放），視為一次**逾時**（D4 / D5 的「逾時」分類）：attempts + 1、`email_last_error = LEASE_EXPIRED`、依指數退避排下次時間、清空租約，**本輪不寄送該列**；attempts 等於 5 → `FAILED`（D5）。記 WARN（含 id）。這樣每次崩潰都消耗一次嘗試，最多 5 次，不會無限重搶，也不新增 PRD 沒有的失敗條件（審查 S11、R2-I2）。實作：`UPDATE ... RETURNING` 只回更新後的值（token 已換成 `:mine`），拿不到舊值，所以搶單改用 CTE 先帶出舊 token：`WITH c AS (SELECT n.id, n.email_claim_token AS old_token FROM notifications n WHERE 候選條件 ORDER BY n.created_at, n.id LIMIT :chunk FOR UPDATE OF n SKIP LOCKED), u AS (UPDATE notifications t SET email_claim_token = :mine, email_claimed_until = :now + lease FROM c WHERE t.id = c.id RETURNING t.id, ..., (c.old_token IS NOT NULL) AS lease_expired) SELECT * FROM u ORDER BY created_at, id`（外層依 PostgreSQL 排序回傳，最後一列即游標）。`lease_expired = true` 的列由協調者直接寫回逾時結果、不呼叫 Resend（審查 R3-S4）。

---

## 4. 流程

### 4.1 `enqueue`（以 O1 為例）

```mermaid
sequenceDiagram
    participant API as SD-ORDER E1
    participant OS as OrderService
    participant NS as NotificationService
    participant ID as AccountQuery
    participant DB as PostgreSQL
    Note over OS,DB: @Transactional 開始（SD-ORDER 交易 B）
    OS->>DB: 鎖 / 建訂單 / order_logs
    OS->>NS: enqueue(SITTER, subject=owner, NEW_BOOKING_REQUEST, ORDER_AFFAIR, mandatory=false)
    NS->>DB: SELECT notification_templates WHERE type
    alt 範本不存在或 category / mandatory 不符
        NS-->>OS: RuntimeException
        Note over OS,DB: 整筆 rollback → 500 INTERNAL_ERROR
    end
    NS->>ID: findSummaries({sitter})
    alt 已註銷
        NS->>DB: INSERT email_status=SKIPPED_ACCOUNT_CLOSED
    else 未註銷
        NS->>DB: SELECT enable_email（mandatory 時略過）
        NS->>DB: INSERT email_status=PENDING 或 SKIPPED_PREFERENCE
    end
    NS-->>OS: notificationId
    Note over OS,DB: commit（通知與轉移同生同滅）
```

### 4.2 通知中心讀取與已讀（NA1 / NA5）

- NA1：無交易外 I/O；以 `@Transactional(readOnly = true)` 一次取 5 個查詢（§6.3），一個請求只佔 1 條連線。
- NA5：`@Transactional` 內 (1) `SELECT user_id, role_target, is_read, read_at WHERE id`；(2) 依 §6.4 判定；(3) `UPDATE notifications SET is_read = true, read_at = :now WHERE id = :id AND is_read = false RETURNING read_at`（回應取 RETURNING 值，不從先前讀入的實體取，審查 S4）；0 列時重讀：列存在（已讀）→ 回現值 200；列不存在（被 NC2 刪除）→ 404（EX-24）。不取列鎖：已讀為單調覆寫，同一使用者多裝置自我併發不處理（doc-conventions 定案）。

### 4.3 NC1 Email 投遞（C11）

```mermaid
sequenceDiagram
    participant CS as Cloud Scheduler
    participant F as InternalSecretFilter
    participant C as InternalNotifyCronController
    participant D as NotificationEmailDispatcher（無交易）
    participant DB as PostgreSQL
    participant R as Resend
    CS->>F: POST /api/internal/cron/notifications/email-dispatch
    F->>F: SHA-256 比對 X-Internal-Secret（不符 403）
    F->>C: 通過
    C->>D: dispatch(scope)
    D->>DB: 範圍檢查（recipientUserId / orderId，不符 404，不寫任何資料）
    loop 直到無候選或時間預算用完
        Note over D,DB: 短交易 A：搶單
        D->>DB: UPDATE ... SET claim_token, claimed_until WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT chunk) RETURNING
        Note over D,DB: commit（釋放列鎖，租約欄位保留歸屬）
        D->>DB: AccountQuery.findSummaries（本批收件者，一次查詢）
        loop 本批每一列
            alt 已註銷
                D->>DB: UPDATE → SKIPPED_ACCOUNT_CLOSED（D8）
            else 測試網域
                D->>DB: UPDATE → SUPPRESSED_TEST（D6）
            else
                D->>D: 節流：距上次呼叫至少 min-interval
                D->>R: POST /emails（Idempotency-Key = notification.id，交易外）
                R-->>D: 狀態碼 / Retry-After / 逾時
                D->>DB: UPDATE → SENT / PENDING（attempts+1、next）/ FAILED（條件 claim_token）
            end
        end
    end
    D->>DB: 預算用完時釋放本批未處理列的租約
    D-->>CS: 200 { job, processed, skipped, failed, startedAt, finishedAt }
```

| 步驟 | 規則 |
|------|------|
| 範圍檢查 | `recipientUserId`：`UserDisplayQuery.isTestAccount` 為 false（含帳號不存在）→ 404 `NOT_FOUND`。`orderId`：`getParticipants` 找不到 → 404；`ownerId` 與 `sitterId` **都**必須是測試帳號，否則 404（BR-22，修正 G-15）。兩者同帶 → 兩項檢查都要過，候選取交集。404 時不寫任何資料 |
| 候選 | `email_status = 'PENDING' AND (email_next_attempt_at IS NULL OR email_next_attempt_at <= :now) AND (email_claimed_until IS NULL OR email_claimed_until < :now)`；帶 `orderId` → `related_order_id = :orderId`；帶 `recipientUserId` → `user_id = :uid`；**兩者皆未帶（Cloud Scheduler）** → 排除收件者為測試帳號、以及 `related_order_id` 指向任一方為測試帳號之訂單的列（以 `NOT EXISTS (SELECT 1 FROM users ...)`、`NOT EXISTS (SELECT 1 FROM orders o JOIN users ...)` 子查詢判斷，不 JOIN 進主查詢，避免列鎖延伸到 `users` / `orders`；排程候選唯讀例外，沿用 SD-ORDER CQ-22；審查 I3），讓 E2E 能在呼叫 NC1 之前斷言 `PENDING`。另以游標排除本輪已搶過的列：排序 `created_at, id`，下一批只取 `(created_at, id) > 上一批最後一筆`（`created_at` 不變，已處理列必在游標之前，同輪不重搶，審查 I1；游標大小固定，不會像 id 集合 `NOT IN` 隨處理量增長而超過綁定參數上限；實作細節，2026-12-15 code review）。候選皆已到期，依建立時間先後處理 |
| 搶單 | `WITH c AS (SELECT n.id, n.email_claim_token AS old_token FROM notifications n WHERE 候選條件 ORDER BY ... LIMIT :chunk FOR UPDATE OF n SKIP LOCKED) UPDATE notifications t SET email_claim_token = :mine, email_claimed_until = :now + lease FROM c WHERE t.id = c.id RETURNING t.id, ..., (c.old_token IS NOT NULL) AS lease_expired`（CTE 帶出舊 token 以判斷租約過期，§3.2，審查 R3-S4）；`FOR UPDATE OF n` 只鎖通知列（不加 `OF` 時 PostgreSQL 會連 FROM 內其他表一起鎖，與 SD-ORDER 訂單鎖互斥，審查 I3）。每批 `chunk-size`（預設 10）列；`:now` 取注入 `Clock`；租約 `claim-lease`（預設 PT2M）> 一批最壞耗時（10 ×（請求逾時 10 秒 + 間隔 0.6 秒）= 106 秒）。崩潰或逾時留下的租約到期後自動可被下一輪搶走；Resend 端以同一 `Idempotency-Key` 擋重寄；過期租約視為一次逾時（§3.2，審查 R2-I2） |
| 寄送前重驗（D8 → D6） | 先判註銷、再判測試網域（PRD §4.1 步驟 4 的順序）；兩者皆不呼叫 Resend、不加 attempts，計 `processed`。防禦性處理（2026-12-15 實作回寫，FK 與 NOT NULL 下實務上不會發生）：`AccountQuery.findSummaries` 查無該收件者帳號 → 視同已註銷，寫 `SKIPPED_ACCOUNT_CLOSED`；帳號 Email 為 null → 視同測試網域，寫 `SUPPRESSED_TEST`（`NotificationEmailDispatcher.processBatch`） |
| 呼叫 | `EmailService.deliver(to, subject, html, idempotencyKey)` 回傳 `EmailDeliveryResult(status, retryAfter)`（現況只回 int，需擴充）；HTTP client 連線逾時 5 秒、請求逾時 10 秒（沿用現況） |
| 結果分類 | 2xx → `SENT`、attempts + 1（D3）。429 / 408 → attempts + 1；attempts 等於 5 → `FAILED`（D5）；否則 `PENDING`，`next = 回應時刻 + min(Retry-After, 1 小時)`（整數秒或 HTTP-date；缺漏、無法解析或負值 → 改用指數退避；上限 1 小時使 5 次重試總跨度遠小於 Resend 冪等鍵保存期，CQ-13）（D4）。**收到 429 後本輪停止寄送**：寫回該列、釋放本批其餘租約、結束迴圈（Resend 限流為帳號層級，繼續只會耗掉其他列的 attempts，CQ-13、審查 I1）；408 不停止。409 屬「429 / 408 以外的 4xx」，依 PRD-014 D5 / BR-5、baseline CQ-52 直接 `FAILED`：attempts + 1、`email_last_error = HTTP 409`、記 WARN（含 notification id）（CQ-16，使用者 2026-12-12 決定；撤回第 1 輪「409 視為暫時錯誤」的寫法，審查 R2-I1）。附註（未線上查證，推測性）：Resend 對同一冪等鍵回 409 多半表示前一次請求已被受理（處理中）或內容不同，`FAILED` 不代表信一定沒寄出。其他 4xx → `FAILED`、attempts + 1（D5）。5xx、逾時、連線錯誤 → attempts + 1；等於 5 → `FAILED`；否則 `PENDING`、`next = 回應時刻 + 2^attempts 分鐘`（2、4、8、16 分鐘，沿用現況）（D4） |
| `email_last_error` | 只記分類字串：`HTTP {code}`（含 `HTTP 409`）、`HTTP {code} retry-after={秒}`、`TIMEOUT`、`NETWORK`、`LEASE_EXPIRED`；不存回應 body（可能含收件者資訊）（審查 R2-S1） |
| 節流 | 單一執行者內兩次 Resend 呼叫的開始時間間隔 ≥ `min-interval`（預設 PT0.6S，Resend 預設每秒 2 次，PRD R-5）；兩個 NC1 重疊時實際速率可能超過上限 → Resend 回 429，依上列規則延後，不遺失（CQ-9） |
| 時間預算 | 50 秒（`app.notify.cron.time-budget=PT50S`，SD-ORDER §8.1 全站一致），每批搶單前檢查是否已超過預算（不呼叫 Resend 的 `SUPPRESSED_TEST` / `SKIPPED_ACCOUNT_CLOSED` / `LEASE_EXPIRED` 路徑也受限，最多多處理一批 `chunk-size` 列）；每次呼叫 Resend 前另檢查剩餘預算 ≥ 請求逾時 + 間隔，不足則停止並以 `UPDATE ... SET email_claim_token = NULL, email_claimed_until = NULL WHERE email_claim_token = :mine AND email_status = 'PENDING'` 釋放本批剩餘列 |
| 計數 | `processed` = 本輪寫成 `SENT` / `SUPPRESSED_TEST` / `SKIPPED_ACCOUNT_CLOSED` 的列；`failed` = 寫成 `FAILED` 或排定重試的列；`skipped` = 結果 UPDATE 0 列 |
| 連線 | 協調者無交易；搶單與每列結果各是自動提交的短語句，Resend 呼叫期間不持有 DB 連線（Hikari ≤ 2，SD-ORDER D8） |
| 容量（推測性） | 每輪最多約 80 封（50 秒 / 0.6 秒），每 5 分鐘一輪 ≈ 每小時 960 封；超過時排隊到下一輪 |

### 4.4 Email 內容組裝（`NotificationEmailRenderer`，BR-7）

| 項目 | 規則 |
|------|------|
| 主旨 | = 站內 `title`；把 U+0000–U+001F、U+007F、U+2028、U+2029 換成一個空白、連續空白合併、strip（GLOBAL §2.7）；結果為空 → 「WhiskerWatch 通知」 |
| 內文 | 固定版型（程式常數，非 DB 範本）：一段內文 + 一個「前往查看」連結。內文 = 站內 `content` 經 HTML 轉義（`&`、`<`、`>`、`"`、`'`，Spring `HtmlUtils.htmlEscape`）後把換行轉成換行標籤；不得把任何未轉義的字串拼進 HTML。HTML 不輸出標題（標題只在主旨）；版型中的每個動態字串（內文、`href`）都經轉義（審查 S7） |
| 連結 | `href` = `app.frontend-base-url`（設定值，去尾端 `/`）+ `linkPath`；`linkPath` 已在 `enqueue` 以字元白名單驗證（§2.4.1），組合後再做 HTML 屬性轉義。不讀 `Host` / `X-Forwarded-Host`（NC1 由排程觸發，本就沒有使用者請求；整合測試仍以偽造標頭驗證） |
| 不含 | 收款帳號完整值、戶名、證件、媒體網址（BR-10，由範本參數規則保證，§7.2） |
| 測試 | `NotificationEmailRendererTest`：顯示名稱為 AC-1.3 的 img 標籤注入字串加 CR / LF、含 `"` 與 `'` 的名稱、`javascript:` 不可能出現在 `href`（enqueue 已擋）、空主旨 |

### 4.5 NC2 保留期限清理

- `POST /api/internal/cron/notifications/cleanup`：`cutoff = Clock.now − 90 天`；迴圈 `DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE created_at <= :cutoff ORDER BY created_at LIMIT 1000)`，每批獨立短交易（`NotificationBatchDeleter`，`REQUIRES_NEW` 改為協調者無交易 + 每批 `REQUIRED`），直到 0 列或 50 秒預算用完。
- 不論已讀與 Email 狀態（BR-16）；帶 `orderId` → 400 `VALIDATION_FAILED`（比照 SD-ORDER C9）。
- 可選 `?recipientUserId=`（CQ-14，使用者 2026-12-12 決定）：只刪該收件者建立滿 90 天的通知；收件者不是 `@e2e-journey.test` 帳號（含不存在）→ 404 `NOT_FOUND`、不刪任何資料（與 NC1 同規則）。E2E 一律帶此參數，正式站跑 E2E 時不會刪到真實使用者的通知（審查 I5）。不帶參數 = 全站清理，只由 Cloud Scheduler 觸發。
- 回應改為排程共通格式 `{ "job": "notifications/cleanup", "processed": 刪除列數, "skipped": 0, "failed": 0, "startedAt", "finishedAt" }`（現況 `{ message, deletedCount }`）。

---

## 5. 資料模型

### 5.0 版號與發布（CQ-4 已決，使用者 2026-12-12 決定）

- 版號通則（目前寫在 SD-TRUST §5.1 / SD-SUPPLY §5.1，repo 未設 `spring.flyway.out-of-order`）：**contract 版號必須大於第一次發布已套用的最大版號**；比已套用最大版號小的待套用遷移會被標 ignored、驗證失敗。SD-GLOBAL-SPEC §6.1 收錄此通則（§13 G-2）。
- 現況：`V20261207_10`、`V20261207_20` 已於 2026-12-11 部署（deploy run 48778043515）。原訂 TRUST / SUPPLY 第二次發布的 `V20261207_21`（`db/pending`）與 `V20261207_30`（SD-TRUST 預留，未寫）**不等其先上**，改號為大於本 SD expand 的版號（使用者 2026-12-12 決定；SD-SUPPLY 檔已以 git mv 改名為 `db/pending/V20261212_30__supply_public_profile_contract.sql.next`）。
- **第一次發布**：只有本 SD expand `V20261212_10__notify_expand.sql`。
- **第二次發布**：三支 contract 同批，依版號順序執行：

| 順序 | 版號 | 檔案 | 所屬 | 動到的物件 |
|------|------|------|------|-----------|
| 1 | `V20261212_20` | `V20261212_20__notify_contract.sql` | SD-NOTIFY | `notifications`、`notification_preferences`；回填唯讀 `orders`、`kyc_audit_logs` |
| 2 | `V20261212_30` | `V20261212_30__supply_public_profile_contract.sql`（原 `V20261207_21`） | SD-SUPPLY | `profiles.is_visible` / `display_name` / `bio` / `avatar_url`；`DROP TABLE sitter_tags`、`sitter_service_areas` |
| 3 | `V20261212_40` | `V20261212_40__trust_kyc_contract.sql`（原 `V20261207_30`） | SD-TRUST | 第一段 KYC 重新同步（讀 `profiles.kyc_status`）；`profiles.is_open`、`profiles.kyc_status`；`kyc_records` 舊欄與索引 |

- 順序理由：
  1. **三支彼此沒有欄位或表的相依**：本 SD contract 只寫 `notifications` / `notification_preferences`，回填讀的 `orders`、`kyc_audit_logs`（`sitter_id`、`payload`）不會被另兩支修改；SD-SUPPLY 與 SD-TRUST 雖然都改 `profiles`，但刪的是不同欄位，SD-SUPPLY contract 明定不刪 `is_open` / `kyc_status`（SD-SUPPLY §5.2、SD-TRUST CQ-8），SD-TRUST 第一段重新同步讀的 `profiles.kyc_status` 只由 SD-TRUST 自己刪。任意順序都不會失敗，排序只為可預期。
  2. **SUPPLY 在 TRUST 前**：沿用原本的相對順序（`_21` 先於 `_30`）；`profiles.is_open` 只由 SD-TRUST contract 刪，且必須在 SD-SUPPLY expand `V20261207_20`（回填讀 `is_open`）之後，新版號 `V20261212_40` 仍滿足。
  3. **本 SD contract 排第一（`_20`）**：沿用 SD-NOTIFY 草案已引用的號碼；它的回填 R3 讀 `kyc_audit_logs`，排在 SD-TRUST contract 之前可避免日後 SD-TRUST 若擴充 contract 去整理稽核表時影響本 SD 回填。
- 約束：三支必須同一次發布；若其中任一支延後，延後者及排在它之後的版號都必須在實際發布時改為大於當時已套用最大版號（否則 Flyway 驗證失敗）。
- 全新 DB（Testcontainers、CI、新本機 DB）依版號執行：`... → V20261207_10 → V20261207_20 → V20261212_10 → V20261212_20 → V20261212_30 → V20261212_40`。SD-SUPPLY `_20` 回填讀 `is_open` 時欄位仍存在；本 SD expand R3 讀 `kyc_audit_logs` 時該表已由 `V20261207_10` 建立。`NotificationMigrationIntegrationTest`、`SupplyMigrationIntegrationTest`、`KycMigrationIntegrationTest` 都從空 DB 跑完全部遷移。
- 已上線遷移 `V20261207_10`、`V20261207_20` 的註解仍寫舊版號 `_30`，屬已套用檔案，**不修改**（改動會使 Flyway checksum 驗證失敗）。

### 5.1 Expand 遷移 `V20261212_10__notify_expand.sql`（第一次發布）

> 相容前一版程式（Cloud Run 滾動部署時舊 revision 仍在接流量）：只新增表 / 欄位 / 索引、放寬 CHECK；不刪欄、不加會擋舊程式寫入的約束（舊程式仍會寫 `role_target = 'ALL' / 'CLIENT'`、不帶 `subject_user_id`、寫 `NOT_APPLICABLE`）。

```sql
SET lock_timeout = '10s';

-- 1. 通知範本（BR-8；種子資料見 §7.3，以 INSERT 寫在同檔）
CREATE TABLE notification_templates (
    type              VARCHAR(48)  PRIMARY KEY,
    category          VARCHAR(32)  NOT NULL,
    mandatory         BOOLEAN      NOT NULL,
    title_template    VARCHAR(300) NOT NULL,
    content_template  TEXT         NOT NULL,
    lifecycle         VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    source            VARCHAR(200) NOT NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ck_ntpl_category CHECK (category IN
        ('ORDER_AFFAIR','ACCOUNT_AUTH','SUBSCRIPTION_MAINTENANCE','SERVICE_RECORD','REFERRAL')),
    CONSTRAINT ck_ntpl_lifecycle CHECK (lifecycle IN ('ACTIVE','TRANSITIONAL')),
    CONSTRAINT ck_ntpl_account_auth_mandatory CHECK (category <> 'ACCOUNT_AUTH' OR mandatory)
);

-- 2. notifications：對象使用者、搶單租約、新投遞狀態
ALTER TABLE notifications
    ADD COLUMN subject_user_id     UUID REFERENCES users(id),
    ADD COLUMN email_claim_token   UUID,
    ADD COLUMN email_claimed_until TIMESTAMPTZ;
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_email_status;
ALTER TABLE notifications
    ADD CONSTRAINT ck_notifications_email_status CHECK (email_status IN
        ('PENDING','SENT','SKIPPED_PREFERENCE','SKIPPED_ACCOUNT_CLOSED','FAILED','NOT_APPLICABLE','SUPPRESSED_TEST')),
    ADD CONSTRAINT ck_notifications_claim CHECK ((email_claim_token IS NULL) = (email_claimed_until IS NULL));

CREATE INDEX ix_notifications_recipient_subject
    ON notifications (user_id, role_target, subject_user_id, created_at DESC, id DESC);
CREATE INDEX ix_notifications_subject ON notifications (subject_user_id) WHERE subject_user_id IS NOT NULL;
DROP INDEX ix_notifications_email_dispatch;
CREATE INDEX ix_notifications_email_dispatch
    ON notifications (email_next_attempt_at NULLS FIRST, created_at, id) WHERE email_status = 'PENDING';

-- 3. 回填 R1–R3（§5.1.1）與偏好轉換 P1–P3（§5.1.2），DML 寫在同檔
```

| 約束 / 索引 | 理由 |
|------------|------|
| `notification_templates.type` PK | `enqueue` 每次以 PK 單列讀取 |
| `ck_ntpl_account_auth_mandatory` | `ACCOUNT_AUTH` 恆為開啟（BR-18），範本若標可關閉即自相矛盾；配合 `enqueue` 步驟 2 讓呼叫端無法把 KYC / 收款帳號通知標成可關閉 |
| `lifecycle` | `TRANSITIONAL` = 所屬 PRD 未核准、只為承接舊呼叫點的範本（§7.3 第 5 組），PRD 核准後改 `ACTIVE` 或刪除；不影響執行邏輯，只供盤點 |
| `subject_user_id` FK `users` | 群組依據不可指向不存在的帳號；帳號註銷為軟刪除（`users.is_deleted`），FK 只在 E2E cleanup 硬刪時生效 → cleanup 須先刪 `subject_user_id` 屬測試帳號的通知（§13 M-9、O-7，審查 S3） |
| `ck_notifications_claim` | 租約兩欄同生同滅 |
| `ix_notifications_recipient_subject` | NA1 `GROUP BY subject_user_id`、NA2 單一對象依時間分頁、NA6 / NA4 皆以 `(user_id, role_target)` 開頭 |
| `ix_notifications_subject` | `subject_user_id` FK 的刪除檢查與 cleanup |
| `ix_notifications_email_dispatch`（重建） | 部分索引只含 `PENDING`，候選篩選走此索引；2026-12-15 搶單排序改為 `created_at, id`（游標，§4.3）後不再直接使用索引順序，`PENDING` 列量小，排序成本可接受（推測性；量大時可另建 `(created_at, id) WHERE email_status = PENDING`） |
| 保留 `idx_notifications_user_role_read_created` | NA4 未讀數 `(user_id, role_target, is_read)` |
| 保留 `idx_notifications_created_at` | NC2 |
| 不新增 `type` → `notification_templates` FK | 範本列改名 / 刪除時會被 90 天內的通知卡住；存在性由 `enqueue` 步驟 1 保證（§11 決策 8） |

#### 5.1.1 notifications 回填（expand 執行一次，contract 第一段再執行一次）

| # | 對象 | 規則 | 理由 |
|---|------|------|------|
| R1 | `role_target` | `CLIENT` → `OWNER`（舊 `ReferralService` 寫入）；`ALL` → `OWNER`（只有舊 `sendNotification` 寫 `ALL`，其四個呼叫點 `CareNoteService` ×2、`CareMediaService` ×2 的收件者皆為飼主） | 新查詢只認 `OWNER` / `SITTER`，不回填的列會從兩種模式都消失 |
| R2 | `subject_user_id`（`related_order_id` 非空、訂單存在、`subject_user_id IS NULL`） | 以收件者判定：`n.user_id = o.owner_id` → `o.sitter_id`；`n.user_id = o.sitter_id` → `o.owner_id`；收件者不是訂單任一方 → 不填（contract R4 刪除） | BR-12「訂單類 = 訂單另一方」。不以 `role_target` 推導：舊 `ALL` 經 R1 一律改 `OWNER`，收件者若其實是保母會把對象填成自己（審查 I7）。只填 NULL，重跑不覆蓋新程式寫入的值（審查 S5）。遷移以 SQL 唯讀讀 `orders`，只在遷移內，不成為執行期依賴 |
| R3 | `subject_user_id`（`type = 'SITTER_SUSPENDED_OWNER'` 且 `subject_user_id IS NULL`） | = `kyc_audit_logs.sitter_id`，條件 `payload -> 'notificationIds' @> to_jsonb(notifications.id::text)`（不用 `?` 運算子，避免 JDBC 當成參數占位符，審查 S5） | BR-12 / PRD CQ-20（N-40 對象 = 該保母）；SD-TRUST 稽核 payload 已記 `notificationIds` |
| R4（只在 contract） | `related_order_id` 非空且（訂單已不存在，或收件者不是訂單任一方，或 R2 後 `subject_user_id` 仍為 NULL） | 刪除該通知列 | 否則違反 `ck_notifications_subject_for_order`；只可能是 E2E cleanup 殘留或舊程式錯誤資料 |
| R5（只在 contract） | 已讀與讀取時間不一致（雙向） | `is_read AND read_at IS NULL` → `read_at = created_at`；`NOT is_read AND read_at IS NOT NULL` → `read_at = NULL` | 讓 `ck_notifications_read` 可驗證（審查 I7）；舊程式兩欄同寫，預期 0 列 |
| R6（只在 contract） | `type` 非 NULL 但 `link_url IS NULL` | `link_url = CASE role_target WHEN 'SITTER' THEN '/sitter/notifications' ELSE '/owner/notifications' END`（R1、R7 之後執行，否則未正規化的角色值會填錯連結，審查 R4-S1） | 讓 `link_url SET NOT NULL` 可執行；退回收件角色通知中心（BR-17 預設頁）（審查 I7） |
| R7（只在 contract） | `role_target` 不在 `OWNER` / `SITTER`（R1 處理 `ALL` / `CLIENT` 之後仍異常，例大小寫或其他值） | `upper(btrim(role_target))` 為 `OWNER` / `SITTER` 者改寫；其餘刪除 | 讓 `ck_notifications_role` 可驗證（審查 I7）；N-D2 預檢會先列出筆數 |
| R8（只在 contract，排在 R2 之前） | `subject_user_id = user_id`（對象等於收件者） | `subject_user_id = NULL`；有關聯訂單者接著由 R2 依收件者重填訂單另一方，R2 推導不出者由 R4 刪除 | 讓 `ck_notifications_subject_not_self` 可驗證（審查 R3-I1）。新程式的 `NotificationCommand` 已擋，預期 0 列；冪等（設 NULL 後條件不再成立） |
| R9（只在 contract，排在刪除 `type IS NULL` 之後） | `type IS NOT NULL AND email_status = 'NOT_APPLICABLE'` | `email_status = 'SKIPPED_PREFERENCE'`（不刪除） | 讓移除 `NOT_APPLICABLE` 的 `ck_notifications_email_status` 可驗證（審查 R3-I1）。**選改寫不選刪除的理由**：(1) 這些列是使用者看得到的站內通知，BR-2「站內一律寫入」，刪除會讓通知中心少一則；(2) `NOT_APPLICABLE` 表示當初就沒有排 Email，改成另一個「不寄送」終態不會觸發 NC1 補寄，對收件者沒有可見影響；(3) 標籤語意不完全精確（不是因偏好而不寄），但只出現在 `inspect` / NT1 內部查詢，且預期 0 列（新程式一律寫明確狀態，只有以原生 SQL 插入、未帶欄位的測試資料會出現）。冪等 |

#### 5.1.2 偏好資料轉換（BR-26、AC-3.8）

| # | 規則 | 說明 |
|---|------|------|
| P1 | 刪除 `is_deleted = true` 的列 | 舊程式查詢一律 `IsDeletedFalse`，軟刪列語意上不存在；保留會讓 `(user_id, category)` 唯一約束擋住新程式 upsert |
| P2 | `category IN ('SUBSCRIPTION_MAINTENANCE','SERVICE_RECORD','REFERRAL')` → `enable_email = true` | BR-26「隱藏 3 類重設為開啟」 |
| P3 | `category = 'ACCOUNT_AUTH'` → `enable_email = true` | BR-26「強制開啟」；既有 `chk_pref_account_auth_locked` 已保證，此句為防禦 |
| — | `ORDER_AFFAIR` 的 `enable_email` 不動；`enable_in_app` 不讀不寫（contract 刪欄）；無偏好列的使用者不補列（讀取時預設開啟） | BR-26 其餘各項 |

- 滾動部署空窗：舊 revision 仍可能寫偏好（例：舊偏好頁把 `SERVICE_RECORD` Email 關閉）；contract 第一段再執行 P1–P2 收斂。
- 新程式在 expand 期間寫入偏好時只動 `enable_email`、`updated_at`，`enable_in_app` 等舊欄由欄位預設值補（`DEFAULT true` / `0` / `false`），舊程式讀到的值仍合法。

### 5.2 Contract 遷移 `V20261212_20__notify_contract.sql`（第二次發布：新前端已部署並驗收、`gcloud run revisions list` 確認舊 revision 無流量之後）

> 部署前預檢：`db/ops/notify_contract_precheck.sql`（唯讀，§8.4 N-D2；審查 R2-S6）。**執行時機：expand `V20261212_10` 已套用（第一次發布完成）、contract 尚未套用**；第一次發布前執行會因 `subject_user_id` 不存在而報錯。檔內 c0 先檢查 `flyway_schema_history` 與欄位是否存在（審查 R3-S1）。
>
> **檔案位置**（審查 I6）：第一次發布時放在 `backend/src/main/resources/db/pending/V20261212_20__notify_contract.sql.next`（不在 Flyway 路徑，與 SD-SUPPLY contract 同做法）；第二次發布時移回 `db/migration` 並去掉 `.next`。誤放進 `db/migration` 會在第一次發布就執行，`ck_notifications_role` 擋下舊 revision 寫的 `ALL` / `CLIENT`、`DROP COLUMN version` 使舊 revision 寫入失敗，滾動部署期間所有 `enqueue` 的轉移 500。

```sql
SET lock_timeout = '10s';

-- 0. 依序：R1 → R8 → R2 → R3 → P1 → P2 → R4 → R5 → R7 → R6（§5.1.1、§5.1.2；R8 須在 R2 之前，R4 須在 R2 之後，R6 須在 R7 之後：R6 依 `role_target` 選退回連結，角色須先正規化，審查 R4-S1）
--    → 刪除 type IS NULL（第 1 段）→ R9（只剩有類型的列）→ 加約束。全部規則可重跑
-- 1. 舊 createNotification / sendNotification 寫入、type 為 NULL 的列刪除（CQ-2 已決）
--    DELETE FROM notifications WHERE type IS NULL;

ALTER TABLE notifications
    ALTER COLUMN type SET NOT NULL,
    ALTER COLUMN link_url SET NOT NULL,
    ALTER COLUMN role_target DROP DEFAULT,
    ALTER COLUMN email_status DROP DEFAULT,
    DROP COLUMN is_deleted,
    DROP COLUMN version,
    DROP COLUMN created_by,
    DROP COLUMN updated_by,
    DROP COLUMN updated_at;
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_email_status;
ALTER TABLE notifications
    ADD CONSTRAINT ck_notifications_email_status CHECK (email_status IN
        ('PENDING','SENT','SKIPPED_PREFERENCE','SKIPPED_ACCOUNT_CLOSED','FAILED','SUPPRESSED_TEST')),
    ADD CONSTRAINT ck_notifications_role CHECK (role_target IN ('OWNER','SITTER')),
    ADD CONSTRAINT ck_notifications_subject_for_order CHECK (related_order_id IS NULL OR subject_user_id IS NOT NULL),
    ADD CONSTRAINT ck_notifications_subject_not_self CHECK (subject_user_id IS NULL OR subject_user_id <> user_id),
    ADD CONSTRAINT ck_notifications_read CHECK (is_read = (read_at IS NOT NULL));

ALTER TABLE notification_preferences DROP CONSTRAINT chk_pref_account_auth_locked;
ALTER TABLE notification_preferences
    DROP COLUMN enable_in_app,
    DROP COLUMN is_deleted,
    DROP COLUMN version,
    DROP COLUMN created_by,
    DROP COLUMN updated_by;
ALTER TABLE notification_preferences
    ADD CONSTRAINT ck_pref_account_auth_locked CHECK (category <> 'ACCOUNT_AUTH' OR enable_email);
DROP INDEX idx_notification_prefs_user;
```

| 變更 | 理由 |
|------|------|
| `type` / `link_url` NOT NULL | G-12：類型非空；新通知一律有站內連結（BR-17） |
| 刪 `is_deleted` / `version` / `created_by` / `updated_by` / `updated_at` | GLOBAL §2.5：重建模組不用舊 `BaseEntity`、不做軟刪除；版本欄改由條件式 UPDATE 取代（§3.2）；建立者恆為系統 |
| `ck_notifications_role` | BR-11：收件角色只有 OWNER / SITTER（R1 已收斂 `ALL` / `CLIENT`） |
| `ck_notifications_subject_for_order` | BR-12：訂單類通知一定有對象；擋住呼叫端漏帶 `subjectUserId`（expand 不能加：舊程式不帶此欄） |
| `ck_notifications_subject_not_self` | 對象 = 「另一方」，不得是收件者自己 |
| `ck_notifications_read` | 已讀恆有讀取時間（AC-2.4「讀取時間寫入」） |
| 偏好刪 `enable_in_app` 並重建 `ck_pref_account_auth_locked` | BR-2 / BR-18：偏好只剩 Email；舊約束引用 `enable_in_app`，須先刪後建 |
| 刪 `idx_notification_prefs_user` | 與 `uk_user_category (user_id, category)` 前綴重複 |
| `email_status` 移除 `NOT_APPLICABLE` | 只有舊呼叫點寫，第 1 段已刪除那些列（CQ-2 已決） |

### 5.3 ER

```mermaid
erDiagram
    USERS ||--o{ NOTIFICATIONS : "recipient (user_id)"
    USERS |o--o{ NOTIFICATIONS : "subject (subject_user_id)"
    NOTIFICATION_TEMPLATES ||..o{ NOTIFICATIONS : "type（無 FK，enqueue 保證）"
    ORDERS |o..o{ NOTIFICATIONS : "related_order_id（無 FK，連結用）"
    USERS ||--o{ NOTIFICATION_PREFERENCES : "user_id × category 唯一"
```

### 5.4 範本更新遷移 `V20261224_10__notify_templates_prd020_010.sql`（2026-12-24，PRD-020 / PRD-010 核准回寫）

> 只改 `notification_templates` 既有兩列，不動結構。檔頭依 §5.0 與既有遷移寫法 `SET lock_timeout = '10s';`（審查第 5 輪 N5-5）。版號大於目前已套用最大版號 `V20261220_10`（§5.0 通則）；若實際發布時已有更大版號，依通則改號。不修改已上線的 `V20261212_10` 種子。

| 範本 | 變更 | 相容前一版程式（滾動部署） |
|------|------|------------------------|
| `ORDER_MEDIATED` | `content_template` 改為 §7.3 第 1 組新值（加 `outcomeLabel` 可空區段）；`lifecycle = 'ACTIVE'`；`source` 改「PRD-020 BR-13」；`updated_at = now()` | 舊程式傳 `NotificationParams.empty()`：區段不成立，渲染為舊文字「平台已完成此訂單的調解」，不拋例外；新程式在舊範本上傳 `outcomeLabel`：範本未引用的鍵只記 WARN（§2.4.1），不拋例外。故遷移與 SD-ORDER M35 先後皆可 |
| `TRUST_CIRCLE_INVITED` | 只改 `lifecycle = 'ACTIVE'`、`source` 改「PRD-010 BR-13」；標題、內容、參數不變 | 不改文字，無相容問題 |

- 兩句皆為 `UPDATE notification_templates SET … WHERE type = …`，以 `type` 主鍵定位；重跑結果相同（冪等）。`category` / `mandatory` 不變，`enqueue` 步驟 2 的比對不受影響。
- 測試：`NotificationTemplateSeedTest` 對 `ORDER_MEDIATED` 以 `outcomeLabel` = 「已結案」、「已取消」、缺值三案例渲染（前兩者等於 PRD-020 BR-13 字面）；`NotificationMigrationIntegrationTest` 從空 DB 跑到 `V20261224_10` 後兩列 `lifecycle = ACTIVE`。


---

## 6. API 契約

### 6.1 共通規則

| 項目 | 規則 |
|------|------|
| 角色 | NA1–NA8 controller 類別層 `@PreAuthorize("hasAnyRole('OWNER','SITTER')")`；ADMIN → `AuthorizationDeniedException` → `GlobalExceptionHandler` 403 `ROLE_MISMATCH`（BR-19、EX-4）。未帶 token → URL 層 `authenticated()` → 401 `UNAUTHENTICATED`（GLOBAL §3.4.1） |
| 目前角色 | 一律 `CurrentActor.currentRole()`；端點**不宣告** `role` 參數，舊前端帶的 `?role=` 由 Spring 忽略（EX-5） |
| 身分 | `TokenContext.getUserId()`；路徑上的 `subjectUserId` 是「操作對象」篩選條件（GLOBAL §3.4 允許的例外），查詢永遠再加 `user_id = token` |
| 方案 | 無 `@RequirePlan`（BR-20） |
| 冪等 | 不使用 `Idempotency-Key`：NA5 / NA6 / NA8 為冪等覆寫（EX-8） |
| 分頁 | `PageParams`（GLOBAL §2.8）：`page` ≥ 0、`size` 預設 20、上限 100，違反 → 400 `VALIDATION_FAILED`（`field=page` / `size`、`max`）；回應 `{ "content": [], "page", "size", "totalElements" }`（同 SD-ORDER §6.1） |
| 回應格式 | 不再用舊包裝 `{ code, message, data }`；成功直接回本節定義的 JSON；錯誤依 GLOBAL §2.6；null 欄位不輸出（G-12） |
| 時間 | ISO-8601 UTC；畫面以 Asia/Taipei `YYYY-MM-DD HH:mm` 顯示（BR-21） |
| 例外 | `NotificationException`（改寫現有類別：只用共用碼 `VALIDATION_FAILED` / `NOT_FOUND` / `FORBIDDEN` / `ROLE_MISMATCH`，取消 `MSG_DATA_F11`、`MSG_DATA_INVALID_INPUT`）；`NotificationExceptionHandler extends AbstractModuleExceptionHandler`，`@RestControllerAdvice(basePackageClasses = interfaces.controller.notify)`，最高優先序 |
| Controller 位置 | 新套件 `interfaces/controller/notify/`：`NotificationController`（NA1–NA6）、`NotificationPreferenceController`（NA7–NA8）、`InternalNotifyCronController`（NC1–NC2，C11 自 `InternalOrderCronController` 移入、路徑不變；NC2 自 `InternalCronController` 移入）、`NotifyTestDataController`（NT1–NT3） |

### 6.2 總表

| 代號 | Method | Path | 角色 | 方案 | 歸屬檢查 | 冪等 |
|------|--------|------|------|------|---------|------|
| NA1 | GET | `/api/notifications/groups` | OWNER / SITTER | — | 只查 `user_id = token`、`role_target = currentRole` | — |
| NA2 | GET | `/api/notifications/groups/{subjectUserId}/items` | 同上 | — | 同上 + `subject_user_id = 路徑值` | — |
| NA3 | GET | `/api/notifications/groups/platform/items` | 同上 | — | 同上 + `subject_user_id IS NULL` | — |
| NA4 | GET | `/api/notifications/unread-count` | 同上 | — | 同上 | — |
| NA5 | POST | `/api/notifications/{notificationId}/read` | 同上 | — | `user_id = token`（403 `FORBIDDEN`）→ `role_target = currentRole`（403 `ROLE_MISMATCH`） | 天然冪等 |
| NA6 | POST | `/api/notifications/read-all` | 同上 | — | 只更新 `user_id = token AND role_target = currentRole` | 天然冪等 |
| NA7 | GET | `/api/notifications/preferences` | 同上 | — | `user_id = token`（帳號層級，不分角色） | — |
| NA8 | PUT | `/api/notifications/preferences` | 同上 | — | 同上 | 天然冪等 |
| NC1 | POST | `/api/internal/cron/notifications/email-dispatch` | `X-Internal-Secret` | — | 可選 `orderId`、`recipientUserId`（限測試帳號） | 可重跑 |
| NC2 | POST | `/api/internal/cron/notifications/cleanup` | `X-Internal-Secret` | — | 可選 `recipientUserId`（限測試帳號，CQ-14） | 可重跑 |
| NT1 | GET | `/api/internal/test-data/notifications` | `X-Internal-Secret` | — | `recipientUserId` 必須是測試帳號 | — |
| NT2 | POST | `/api/internal/test-data/notifications` | `X-Internal-Secret` | — | 收件者與對象必須是測試帳號 | — |
| NT3 | POST | `/api/internal/test-data/notifications/{notificationId}/shift-time` | `X-Internal-Secret` | — | 收件者必須是測試帳號 | — |

- 刪除：`GET /api/notifications`（舊平鋪列表，SD-GLOBAL-SPEC §4.4 過渡契約）→ 新版後端不映射（404）；`PUT /api/notifications/preferences` 的舊 body 欄位 `enableInApp` 仍被接受但只能為 `true`（AC-3.3）。

### 6.3 端點契約

#### NA1 `GET /api/notifications/groups?page=0&size=20`

查詢（`readOnly` 交易內，固定次數、與群組數無關）：(1) 群組頁：`SELECT subject_user_id, count(*) FILTER (WHERE NOT is_read) AS unread, max(created_at) AS latest_at FROM notifications WHERE user_id = :u AND role_target = :r AND subject_user_id IS NOT NULL GROUP BY subject_user_id ORDER BY latest_at DESC, subject_user_id LIMIT :size OFFSET :page*size`；(2) 群組總數 `count(DISTINCT subject_user_id)`；(3) 本頁各群組最新一則 `DISTINCT ON (subject_user_id) ... ORDER BY subject_user_id, created_at DESC, id DESC`；(4) `page = 0` 時平台群組（`subject_user_id IS NULL`）的未讀數與最新一則；(5) 對象名稱與註銷狀態：依 (3) 取得的最新一則 `type` 以 `NotificationSubjectRole` 判定每個對象的角色，飼主對象批次呼叫 `UserDisplayQuery.ownerDisplayNames` 一次、保母對象批次呼叫 `UserDisplayQuery.sitterDisplayNames` 一次（DN-1，該類對象為空時不呼叫），註銷狀態 `AccountQuery.findSummaries` 一次。同一對象群組內混有不同情境（例：雙角色帳號既是訂單飼主、又邀請收件保母加入信任圈）時，以**群組最新一則通知**的情境為準。實作細節：通知表 4 句 + 每種對象角色各 1 次名稱呼叫 + 註銷 1 次呼叫；`NotificationCenterIntegrationTest` 以 spy 斷言 3 個與 25 個群組時次數相同（依序為通知表句數 / `UserDisplayQuery` 呼叫 / `AccountQuery` 呼叫 / `PublicProfileQuery.findDisplayNames` 呼叫：SITTER 模式飼主群組 4 / 1 / 1 / 0；OWNER 模式保母群組 4 / 1 / 1 / 1（`sitterDisplayNames` 內部查公開名稱 1 次），無 N+1）。NA2 另以 1 句取該對象最新一則 `type` 判定角色，名稱規則同 NA1。

**Response 200**

```json
{
  "platform": {
    "unreadCount": 1,
    "latest": { "notificationId": "uuid", "title": "實名認證已通過", "createdAt": "2026-12-08T02:00:00Z" }
  },
  "content": [
    {
      "subjectUserId": "uuid",
      "subjectDisplayName": "飼主 A",
      "subjectClosed": false,
      "unreadCount": 2,
      "latest": { "notificationId": "uuid", "title": "新預約申請", "createdAt": "2026-12-10T02:00:00Z" }
    }
  ],
  "page": 0,
  "size": 20,
  "totalElements": 25
}
```

- `platform`：只在 `page = 0` 且目前角色有平台通知時輸出，不計入 `content` 的 20 筆與 `totalElements`（BR-16）。
- `subjectClosed = true` 時不輸出 `subjectDisplayName`，前端顯示「已註銷使用者」（BR-24）。名稱查無（未註銷但飼主帳號名稱為空、保母 DN-1 公開名稱與帳號顯示名稱皆空）時退回「飼主」/「保母」（使用者 2026-12-16 決定，取代 CQ-10 在群組名稱的「未命名使用者」）。後端因此對未註銷對象一定輸出 `subjectDisplayName`，前端「未命名使用者」分支只剩防禦用途。
- 排序：`latest_at` 由新到舊，平手以 `subjectUserId` 遞增。

#### NA2 `GET /api/notifications/groups/{subjectUserId}/items?page=0&size=20`、NA3 `GET /api/notifications/groups/platform/items?page=0&size=20`

**Response 200**

```json
{
  "subject": { "subjectUserId": "uuid", "subjectDisplayName": "飼主 A", "subjectClosed": false },
  "content": [
    {
      "id": "uuid",
      "type": "NEW_BOOKING_REQUEST",
      "category": "ORDER_AFFAIR",
      "title": "新預約申請",
      "content": "您收到 飼主 A 的新預約申請",
      "linkPath": "/sitter/orders/{orderId}",
      "isRead": false,
      "createdAt": "2026-12-10T02:00:00Z"
    }
  ],
  "page": 0,
  "size": 20,
  "totalElements": 2
}
```

- NA3 不輸出 `subject`（前端標題固定「平台通知」）。
- 依 `created_at DESC, id DESC`；不寫已讀（BR-14）；`isRead = true` 時另輸出 `readAt`。
- 對象下沒有本人目前角色的通知（含對象不存在、亂填 UUID）→ 200、`content` 空、`subject` 只有 `subjectUserId`；不回 404（群組不是資源，只是篩選；不透露任意 UUID 是否為帳號）。路徑 UUID 格式錯 → 400（進方法前）。
- 不輸出 `email*`、`mandatory`、`relatedOrderId`、`roleTarget`（前端不需要）。

#### NA4 `GET /api/notifications/unread-count`

**Response 200**

```json
{ "unreadCount": 3, "otherRoleHasUnread": true, "otherRoleAvailable": true }
```

- `unreadCount`：`count(*) WHERE user_id AND role_target = currentRole AND NOT is_read`，實際數字不封頂（BR-15）。
- `otherRoleAvailable`：`AccountRoleQuery.profileRoles(user)` 含另一個角色（BR-25 守衛用，CQ-3）。
- `otherRoleHasUnread`：`otherRoleAvailable` 為 false → 固定 `false`；否則另一角色是否有任何未讀（`EXISTS`，只回布林，BR-11）。
- 查詢 3 次（未讀數、profile、EXISTS）。前端每 60 秒輪詢（§9.3），全站限流 300 / 分鐘不受影響。

#### NA5 `POST /api/notifications/{notificationId}/read`

無 body。**Response 200** `{ "id": "uuid", "isRead": true, "readAt": "2026-12-12T03:00:00Z" }`；已讀者重送回原 `readAt`（AC-2.4 情境 3）。

#### NA6 `POST /api/notifications/read-all`

無 body。`UPDATE notifications SET is_read = true, read_at = :now WHERE user_id = :u AND role_target = :r AND NOT is_read`。**Response 200** `{ "updated": 3 }`；再送 → `{ "updated": 0 }`。

#### NA7 `GET /api/notifications/preferences`

**Response 200**

```json
{
  "items": [
    { "category": "ORDER_AFFAIR", "enableEmail": true, "editable": true },
    { "category": "REFERRAL", "enableEmail": true, "editable": true },
    { "category": "ACCOUNT_AUTH", "enableEmail": true, "editable": false }
  ]
}
```

- 只回這三類、固定此順序 `ORDER_AFFAIR` → `REFERRAL` → `ACCOUNT_AUTH`（BR-18、PRD CQ-13、CQ-27；2026-12-24 加入 `REFERRAL`）；無列 → `enableEmail = true`；`ACCOUNT_AUTH` 恆為 `true` / `editable = false`（不讀列）。`ORDER_AFFAIR`、`REFERRAL` 兩類以同一次 `WHERE user_id = ? AND category IN (…)` 查詢讀取。
- 相容前一版前端（先後端再前端）：舊偏好頁依 `category` 渲染已知類別，多出的 `REFERRAL` 項目不影響既有兩個開關（前端未知類別一律不渲染）。
- 不回站內欄位（BR-2）。

#### NA8 `PUT /api/notifications/preferences`

**Request**

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `category` | string | 是 | 接受 `ORDER_AFFAIR`、`REFERRAL`（2026-12-24 起，PRD-014 BR-18）；`ACCOUNT_AUTH` 只接受 `enableEmail = true`（no-op）；`SUBSCRIPTION_MAINTENANCE` / `SERVICE_RECORD` 與未知值 → 400 `field=category` |
| `enableEmail` | boolean | 是 | 缺漏或非布林 → 400 `field=enableEmail`；`ACCOUNT_AUTH` 帶 `false` → 400 `field=enableEmail` |
| `enableInApp` | boolean | 否 | 舊前端相容欄位；出現且為 `false` → 400 `field=enableInApp`（BR-2、AC-3.3）；`true` 或缺漏 → 忽略 |

- 寫入：`INSERT ... ON CONFLICT (user_id, category) DO UPDATE SET enable_email = EXCLUDED.enable_email, updated_at = :now`（單句；同值重送結果相同，EX-8）。
- **Response 200**：同 NA7（整份偏好）。
- DTO 不掛 `@Valid`，欄位以 `JsonNode` / 包裝型別接收，由 `NotificationPreferenceValidator` 檢查（GLOBAL §2.6「欄位驗證時點」：本端點只有 401 / 403 / 400，順序上無衝突，但沿用一致寫法）。

### 6.4 錯誤碼與判斷順序

| HTTP | code | 情境（PRD EX） | 端點 | 拋出位置 |
|------|------|---------------|------|---------|
| 400 | `VALIDATION_FAILED` | `page` 負數、`size` > 100 或 < 1（EX-10，`field`、`max`） | NA1–NA3 | `PageParams` → `RequestValidationException` |
| 400 | `VALIDATION_FAILED` | 未知 / 隱藏類別、缺欄位、`ACCOUNT_AUTH` 關閉、`enableInApp = false`（EX-9、EX-10） | NA8 | `NotificationException.validation(field)` |
| 400 | `VALIDATION_FAILED` | 路徑 UUID 格式錯、JSON 無法解析（進方法前） | NA2、NA5、NA8 | `GlobalExceptionHandler` |
| 401 | `UNAUTHENTICATED` | 未帶 / 無效 token（EX-1） | 全部 NA | `authenticationEntryPoint` |
| 403 | `ROLE_MISMATCH` | token 角色非 OWNER / SITTER（ADMIN，EX-4） | 全部 NA | `@PreAuthorize` → `GlobalExceptionHandler` |
| 404 | `NOT_FOUND` | 通知不存在（含已被 NC2 刪除，EX-3、EX-24） | NA5 | `NotificationException.notFound()` |
| 403 | `FORBIDDEN` | 通知不屬本人（不論收件角色，EX-2） | NA5 | `NotificationException.forbidden()` |
| 403 | `ROLE_MISMATCH` | 本人通知但收件角色 ≠ token 角色（EX-21） | NA5 | `NotificationException.roleMismatch()` |
| 500 | `INTERNAL_ERROR` | `enqueue` 失敗（EX-14），由觸發端點回出 | 觸發 SD 的端點 | 未處理例外 → `GlobalExceptionHandler` |

- NA5 判斷順序（BR-11、baseline §3.7 2026-12-12 補充）：(1) 401 → (2) 403 `ROLE_MISMATCH`（端點層）→ (3) 404 → (4) 403 `FORBIDDEN` → (5) 403 `ROLE_MISMATCH`（資源層）；皆不改資料。
- 其他 NA 只有 (1)、(2)、400。
- 錯誤 `payload`：400 帶 `field`（分頁再帶 `max`）；其餘無 payload。

### 6.5 內部排程端點

| 代號 | 契約 |
|------|------|
| NC1 | `POST /api/internal/cron/notifications/email-dispatch`（可選 `?orderId=`、`?recipientUserId=`，保留並正式定義 SD-TRUST CQ-2 的過渡參數）。規則見 §4.3。回 200 `{ "job": "notifications/email-dispatch", "processed", "skipped", "failed", "startedAt", "finishedAt" }`。404 `NOT_FOUND`（範圍參數指向非測試資料或不存在，EX-17）、400 `VALIDATION_FAILED`（UUID 格式錯）、403 `FORBIDDEN`（secret，EX-16） |
| NC2 | `POST /api/internal/cron/notifications/cleanup`（可選 `?recipientUserId=`，§4.5）。回 200 同格式；403（secret）；`recipientUserId` 非測試帳號或不存在 → 404 `NOT_FOUND`、不刪任何資料；UUID 格式錯或帶 `orderId` → 400 |

### 6.6 測試資料端點（`/api/internal/test-data/**`，錯誤格式與碼依 SD-ORDER §10.4 前言）

| 代號 | 契約 |
|------|------|
| NT1 | `GET /api/internal/test-data/notifications?recipientUserId={uuid}&recipientRole=OWNER或SITTER&type=&page=0&size=50`：收件者非測試帳號 → 404。回 `{ "content": [ { "notificationId", "type", "category", "recipientRole", "subjectUserId", "relatedOrderId", "mandatory", "title", "content", "linkPath", "isRead", "readAt", "emailStatus", "emailAttempts", "emailNextAttemptAt", "emailLastError", "createdAt" } ], "page", "size", "totalElements" }`，依 `created_at DESC, id DESC`；`size` 上限 100。取代 E2E 現用的 `GET /api/notifications?role=`（§10.4） |
| NT2 | `POST /api/internal/test-data/notifications`：body `{ "recipientUserId", "recipientRole", "subjectUserId"（可空）, "type", "params"（字串 map）, "relatedOrderId"（可空）, "linkPath", "count"（1–150，預設 1）, "createdAt"（可空，ISO，指定建立時間）, "isRead"（預設 false）}`。收件者與對象必須是測試帳號（否則 404）、`type` 必須存在（否則 400 `field=type`）；在一個交易內呼叫 `enqueue` `count` 次（`category` / `mandatory` 取範本值），再依需要改寫 `created_at` / `is_read`（改寫前先 flush，`enqueue` 經 JPA save 的 INSERT 才會先落地）。`linkPath` 不符 §2.4.1 白名單 → 400 `field=linkPath`；對象 = 收件者、或有 `relatedOrderId` 但無對象 → 400 `field=subjectUserId`（先擋成 400，避免 `InvalidNotificationException` 變 500；實作細節）。回 HTTP 200 `{ "notificationIds": [] }`。供 TS-014 造少量群組、120 則未讀、跨日時間（AC-2.2、2.6、2.8）；25 個群組的分頁情境由整合測試覆蓋（審查 S13） |
| NT3 | `POST /api/internal/test-data/notifications/{notificationId}/shift-time`：body `{ "minutes": int }`（負值 = 提前），平移 `created_at`；收件者非測試帳號 → 404。供 TS-014 驗 90 天清理（AC-2.8 情境 3）；之後呼叫 NC2 必帶 `?recipientUserId=`（CQ-14） |
| 偏好造資料 | SD-ORDER §10.4 `sitter-setup` / `owner-setup` 的 `emailPreferences` 改呼叫 `NotificationTestSupport.setEmailPreferences(userId, map)`：可寫五類（含隱藏類別，測試需要）；`ACCOUNT_AUTH = false` 或未知類別 → 400 `VALIDATION_FAILED`，`field = emailPreferences.{類別}`（取代現況 DB 約束觸發的 `field=body`，PRD §9.2 由本 SD 定案）；整筆 rollback |
| Cleanup | `NotificationTestSupport.purgeForUsers(userIds)`：同一交易 `DELETE FROM notifications WHERE user_id IN (:ids) OR subject_user_id IN (:ids)`、`DELETE FROM notification_preferences WHERE user_id IN (:ids)`；由 `E2eJourneyDataCleanupService` 在刪 `users` 之前呼叫（取代現況兩句 native SQL） |

---

## 7. 副作用

| 觸發 | 稽核 | 事件 | 通知 | 失敗處理 |
|------|------|------|------|---------|
| `enqueue` | 不寫（屬觸發轉移；觸發 SD 自寫 `order_logs` / `kyc_audit_logs`） | 無 Spring 事件；outbox 列即 Email 工作 | 本身即通知 | 例外 → 觸發轉移整筆回滾（EX-14） |
| NC1 | 不寫（GLOBAL §4.3「寄信類不以寄送結果寫稽核」） | 無 | — | 單列失敗不影響其他列；重試規則 §4.3；崩潰由租約到期補 |
| NA5 / NA6 / NA8 | 不寫（§11 決策 12） | 無 | 無 | — |
| NC2 | 不寫 | 無 | 無 | 單批失敗下一輪再刪 |

### 7.1 事件清單與實作對照（PRD §4.4 N-01 ~ N-49）

> 「對象」= `subjectUserId`：「另一方」= 訂單另一方；「—」= 空（平台通知）。✓ = `mandatory`（baseline CQ-73）。類型代碼由觸發 SD 定義（BR-9），本表為對照。

| # | type（收件角色） | 類別 | ✓ | 對象 | 觸發 SD / 現況 |
|---|----------------|------|---|------|---------------|
| N-01 | `NEW_BOOKING_REQUEST`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER，已實作 |
| N-02 | `QUOTE_SENT`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-ORDER |
| N-03 | `QUOTE_SENT_WITH_PAYMENT_REMINDER`（OWNER） | ORDER_AFFAIR | ✓ | 另一方 | SD-ORDER |
| N-04 | `BOOKING_DECLINED`（OWNER）、`BOOKING_DECLINED_SELF`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER |
| N-05 | `BOOKING_WITHDRAWN`（SITTER）、`BOOKING_WITHDRAWN_SELF`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-ORDER |
| N-06 | `REVIEW_EXPIRED_OWNER`、`REVIEW_EXPIRED_SITTER` | ORDER_AFFAIR | | 另一方 | SD-ORDER C1 |
| N-07 | `SITTER_CANCELLED`（OWNER）、`SITTER_CANCELLED_SELF`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER |
| N-08 | `PAYMENT_PROOF_SUBMITTED`（收款方） | ORDER_AFFAIR | | 另一方 | SD-ORDER P1 |
| N-09 | `ORDER_ACTIVATED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER P2 |
| N-10 | `PAYMENT_REJECTED`（付款方） | ORDER_AFFAIR | ✓ | 另一方 | SD-ORDER P3 |
| N-11 | `PAYMENT_REMINDER`（OWNER） | ORDER_AFFAIR | ✓ | 另一方 | SD-ORDER C2 |
| N-12 | `PAYMENT_EXPIRED`（雙方） | ORDER_AFFAIR | ✓ | 另一方 | SD-ORDER C3 |
| N-13 | `PAYMENT_ESCALATED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER C4 |
| N-14 | `PAYMENT_VOIDED_BY_ADMIN`（雙方） | ORDER_AFFAIR | ✓ | 另一方 | SD-ORDER E16 |
| N-15 | `MODIFICATION_REQUESTED`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER T1 |
| N-16 | `MODIFICATION_PROPOSED`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-ORDER T2 |
| N-17 | `MODIFICATION_QUOTED`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-ORDER T3 |
| N-18 | `MODIFICATION_REJECTED_BY_SITTER`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-ORDER T4 |
| N-19 | `MODIFICATION_WITHDRAWN`（對方） | ORDER_AFFAIR | | 另一方 | SD-ORDER T5 |
| N-20 | `MODIFICATION_EXPIRED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER C5 |
| N-21 | `MODIFICATION_SETTLED`（雙方）、`MODIFICATION_ACCEPTED_SUPPLEMENT`（SITTER）、`SUPPLEMENT_REQUIRED`（OWNER）、`REFUND_REQUIRED`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER E23 |
| N-22 | `MODIFICATION_REJECTED_BY_OWNER`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER |
| N-23 | `SUPPLEMENT_VERIFIED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER T7 |
| N-24 | `SUPPLEMENT_EXPIRED`（雙方）、`SYSTEM_REFUND_REQUIRED`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER C6 |
| N-25 | `REFUND_VERIFIED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER T10 |
| N-26 | `ORDER_CANCELLED_BY_MODIFICATION`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER O10 |
| N-27 | `PAYMENT_DISPUTE_OPENED`（另一方） | ORDER_AFFAIR | | 另一方 | SD-ORDER O14 |
| N-28 | `SUPPLEMENT_VOIDED_BY_ADMIN`（雙方） | ORDER_AFFAIR | ✓（**改**：SD-ORDER §7.2 現為 ✗，§13 O-4） | 另一方 | SD-ORDER E29 |
| N-29 | `VISIT_CLOSED_BY_SYSTEM_SITTER`、`VISIT_CLOSED_BY_SYSTEM_OWNER` | ORDER_AFFAIR | | 另一方 | SD-FULFILL `closeZombieVisits` |
| N-30 | `VISIT_AUTO_COMPLETED`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-FULFILL FC1 |
| N-31 | `CARE_LOG_SUBMITTED`（OWNER） | ORDER_AFFAIR | | 另一方 | SD-FULFILL F15 |
| N-32 | `ORDER_COMPLETED_BY_OWNER`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER E25 |
| N-33 | `ORDER_AUTO_COMPLETED`（雙方） | ORDER_AFFAIR | | 另一方 | SD-ORDER C8 |
| N-34 | `SERVICE_DISPUTE_OPENED`（SITTER） | ORDER_AFFAIR | | 另一方 | SD-ORDER E26 |
| N-35 | `PAYOUT_ACCOUNT_SET`（SITTER）**建議代碼** | ACCOUNT_AUTH | ✓ | — | SD-SUPPLY（PRD-025 尚未併入 SD-SUPPLY，現況未實作；代碼由 SD-SUPPLY 增補時定案，§13 S-1） |
| N-36 | `PAYOUT_ACCOUNT_CHANGED`（SITTER）**建議代碼** | ACCOUNT_AUTH | ✓ | — | 同上 |
| N-37 | `KYC_APPROVED`（SITTER） | ACCOUNT_AUTH | ✓ | — | SD-TRUST K5 |
| N-38 | `KYC_REJECTED`（SITTER） | ACCOUNT_AUTH | ✓ | — | SD-TRUST K6 |
| N-39 | `SITTER_SUSPENDED`（SITTER） | ACCOUNT_AUTH | ✓ | — | SD-TRUST K7 |
| N-40 | `SITTER_SUSPENDED_OWNER`（OWNER，每位一則） | ORDER_AFFAIR | | **該保母**（關聯訂單空） | SD-TRUST K7（需補 `subjectUserId`，§13 T-1） |
| N-41 | `SITTER_UNSUSPENDED`（SITTER） | ACCOUNT_AUTH | ✓ | — | SD-TRUST K8 |
| N-42 | 未定（建議 `SUBSCRIPTION_LOCKED_OWNER`） | ORDER_AFFAIR | | 該保母 | PRD-012 / SD-BILLING 未核准；不建範本，核准後由 SD-BILLING 以新遷移加入 |
| N-43 | — | （預計 SUBSCRIPTION_MAINTENANCE） | | — | PRD-012 未核准；不實作 |
| N-49（PRD-014 §4.4 B 表；待 PRD-012 核准） | ADMIN 人工設定訂閱等級 / 到期日的保母通知（PRD-012 主流程 D.6；代碼由 SD-BILLING 定） | ACCOUNT_AUTH | ✓ | — | PRD-012 仍 Draft：不建範本、不實作；PRD-012 核准且 PRD-014 §4.4、baseline §3.6 回寫後，由 SD-BILLING 以新遷移加入（§13.10 N-4） |
| N-44 | `REFERRAL_RECOMMENDED`（OWNER）：**事件已定（PRD-010 BR-13）、範本與程式待 SD-TRUST**，範本 `lifecycle` 維持 `TRANSITIONAL`；`REFERRAL_RECEIVED`（SITTER）**停用**（PRD-010 BR-14） | REFERRAL | | 推薦人保母（原保母） | SD-TRUST（PRD-010 併入後接手 `ReferralService`）。目標：一次轉介只發 1 則給訂單 owner（不論選幾位），列出全部被推薦保母，`linkPath = /owner/referrals/{referralId}`；Email 沿用一個連結版型、內文純文字列名稱（§13.10 N-1 已決）；範本參數清單化、`REFERRAL_RECEIVED` 停發與範本列刪除順序隨 SD-TRUST 下一輪設計，§13.10 N-1、N-2。現況程式（M-4：每位被推薦保母 1 則、`link = /booking/{id}`，並發 `REFERRAL_RECEIVED`）在 SD-TRUST 改寫前維持（審查第 5 輪 N5-4） |
| N-45 | — | — | | — | PRD-011 跳過；不實作 |
| N-46 | `MEDIA_EXPIRY_WARNING`（OWNER）**過渡** | SERVICE_RECORD | | 另一方（保母） | 舊 `NotificationListener` 改由 `MediaExpiryWarningBatchProcessor` 交易內 `enqueue`（CQ-5） |
| N-47 | `ORDER_MEDIATED`（雙方）**正式**（PRD-020 BR-13，2026-12-24） | ORDER_AFFAIR | | 另一方 | SD-ORDER E29；文案「平台已完成此訂單的調解，結果：{已結案 / 已取消}」，參數 `outcomeLabel`（SD-ORDER §7.2）；範本以 `V20261224_10` 更新（§5.4） |
| N-48 | `TRUST_CIRCLE_INVITED`（SITTER） | REFERRAL | | 邀請者保母 | SD-TRUST（PRD-010 BR-13、BR-22；PRD-014 §4.4 A 表 N-48）。2026-12-24 起範本 `ACTIVE`（`V20261224_10`，§5.4）**只代表文案定案**；觸發條件「只對可投遞邀請、每次建立都發」依 SD-TRUST 下一輪改寫，現況 `TrustCircleService` 仍依舊條件發送（審查第 5 輪 N5-1、N5-4） |
| （無編號，過渡） | `CARE_NOTE_UPDATED`、`CARE_MEDIA_UPLOADED`、`CARE_MEDIA_REMOVED`（OWNER）；`TRUST_CIRCLE_ACCEPTED`（SITTER，2026-12-24 起**停用**，PRD-010 BR-13「接受不通知」；停發與範本列刪除待 SD-TRUST，§13.10 N-2） | SERVICE_RECORD / REFERRAL | | 保母 / 對方保母 | 舊 `CareNoteService`、`CareMediaService`、`TrustCircleService` 改走 `enqueue`（CQ-5）；現況照護記事 / 媒體誤寫為 `ACCOUNT_AUTH`「系統通知」（G-5） |

- 審查 S9 **已處理（使用者 2026-12-16 決定）**：過渡事件 `TRUST_CIRCLE_*`、`REFERRAL_RECEIVED` 在 SITTER 模式的對象是保母，NA1 / NA2 名稱改依 `NotificationSubjectRole` 判定對象為保母後走 `sitterDisplayNames`（DN-1，§6.3）。同日範本參數一併對齊 DN-1：`TrustCircleService`（`requesterName`、`targetName`）、`ReferralService`（`referrerName`、`recommendedName`，推薦人 + 被推薦保母一次批次、依 `PublicProfileQuery.MAX_BATCH` 分批）改由 `sitterDisplayNames` 取名，查無傳 null 走範本退回「保母」（原本直接帶 `users.full_name`，會略過公開名稱）；`SITTER_SUSPENDED_OWNER` 原本即走 `sitterDisplayNames`，不變。

### 7.2 範本渲染規則（`NotificationTemplateRenderer`）

| 項目 | 規則 |
|------|------|
| 語法 | Mustache 子集，以 jmustache 實作（CQ-1 已決）：`{{name}}` 變數；`{{#name}}...{{/name}}` 有值才輸出（值為清單時逐項迭代）；`{{^name}}...{{/name}}` 無值才輸出 |
| jmustache 設定（審查 B1） | `escapeHTML(false)`：輸出是純文字，HTML 轉義只在 Email 組裝時做一次（§4.4），避免雙重轉義。`strictSections(false)`：區段 / 反向區段引用的變數不存在時視為假值，不拋例外——可空參數（`reason`、名稱、`message`）都寫成區段，`true` 會讓值為 null 時整筆 500（原 CQ-1 寫 `strictSections` 為錯誤）。`emptyStringIsFalse(true)`：空字串視為假值，`reason = ""` 不會輸出「，原因：」（`NotificationParams` 已把空白字串當未提供，此為第二道防線）。**不設** `defaultValue` / `nullValue`：區段外的 `{{name}}` 缺值仍拋 `NotificationRenderException` |
| 缺參數 | 區段外的 `{{name}}` 缺值 → `NotificationRenderException`（EX-14）；區段內的參數只在區段成立時要求（由 `strictSections(false)` 保證）。§7.3「參數」欄逐列標「必填」/「可空」：**必填**者由觸發端保證非空（依據寫在該列，例：PRD 規定原因 1–200 字必填）；**可空**者在範本一律以區段寫法並給退回字樣 |
| 名稱退回（CQ-12，使用者 2026-12-12 決定） | 範本內文與標題中的對方顯示名稱一律「可空」，查不到時退回「飼主」或「保母」，例 `您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約` → 有名稱「您已婉拒 王小明 的預約」、無名稱「您已婉拒飼主的預約」。`SITTER_SUSPENDED_OWNER` 維持 SD-TRUST CQ-4「您預約的保母」。CQ-10「未命名使用者」只用在通知中心群組名稱，不進範本 |
| 值格式 | 由 `NotificationParams`（§2.4.1）在放入時決定：金額 `$ 1,800`、時間 Asia/Taipei `YYYY-MM-DD HH:mm`、日期 `YYYY-MM-DD` |
| 控制字元 | 渲染後標題：控制字元換空白、合併、strip；超過 150 code point → 截為 149 + 「…」（`title` 欄 VARCHAR(150)）。內容：保留換行（清單逐行），移除其他控制字元，strip 尾端換行（清單區段每項以 `\n` 結尾，審查 S1） |
| 不得出現 | 收款帳號完整值、戶名、證件、媒體網址（BR-10）：`NotificationParams` 不接受 `PayoutAccountSnapshot` 等型別；N-35 / N-36 只接受預先組好的「銀行代碼 / …後五碼」字串 |
| 測試 | `NotificationTemplateSeedTest`：對 §7.3 每一列以樣本參數渲染成功、標題 ≤ 150；`VISIT_CLOSED_BY_SYSTEM_*` 渲染兩筆行程時結果含真正的換行、不含反斜線（審查 R2-S3）；每個「可空」參數以缺值與空字串各渲染一次，成功且不輸出區段（審查 B1）；必填參數缺值 → 例外；程式碼中所有 `enqueue` 呼叫點使用的 `type` 皆有範本列（掃描常數） |

### 7.3 範本種子資料（`notification_templates`，BR-8；以 Flyway `V20261212_10` 寫入）

> 「字面」= 觸發 PRD 已給字面；「擬」= 本 SD 擬定，**SD 核准時由使用者一起確認**（BR-9、CQ-7）。變數名以觸發 SD 傳入的參數為準，§13 列出需要觸發 SD 新增的參數。參數欄：「必填」= 觸發端保證非空；「可空」= 範本以區段處理；金額為 `money`、時間 / 日期為型別值（§2.4.1）。名稱類參數一律可空並退回「飼主」/「保母」（CQ-12）。

**第 1 組：SD-ORDER（40 列，`ORDER_AFFAIR`）**

| type | ✓ | 標題 | 內容 | 參數 | 出處 |
|------|---|------|------|------|------|
| `NEW_BOOKING_REQUEST` | | 新預約申請 | 您收到{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的新預約申請 | `ownerName` 可空（退回「飼主」） | 標題字面 PRD-005 BR-16；內容擬 |
| `QUOTE_SENT` | | 保母已報價 | 保母已報價 {{totalAmount}}，請於 {{dueAt}} 前完成付款 | `totalAmount` money 必填、`dueAt` 必填 | 字面 PRD-006 BR-11 |
| `QUOTE_SENT_WITH_PAYMENT_REMINDER` | ✓ | 保母已報價（付款提醒） | 保母已報價 {{totalAmount}}，請於 {{dueAt}} 前完成付款；付款期限將至，逾期訂單將自動取消 | 同上（皆必填） | 內容前半字面、後半擬（PRD-006 AC-2.5） |
| `BOOKING_DECLINED` | | 預約已婉拒 | 預約已婉拒{{#reason}}，原因：{{reason}}{{/reason}} | `reason` 可空 | 字面 PRD-027 BR-2 |
| `BOOKING_DECLINED_SELF` | | 您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約 | 您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約 | `ownerName` 可空（退回「飼主」，CQ-12） | 字面 PRD-027 BR-2；標題含名稱（PRD-014 AC-1.3 主旨含顯示名稱） |
| `BOOKING_WITHDRAWN` | | 飼主已撤回預約 | 飼主已撤回預約（{{firstServiceDate}}）{{#reason}}，原因：{{reason}}{{/reason}} | `firstServiceDate` date 必填、`reason` 可空 | 字面 PRD-026 BR-6 |
| `BOOKING_WITHDRAWN_SELF` | | 您已撤回預約 | 您已撤回預約 | — | 字面 PRD-026 BR-6 |
| `REVIEW_EXPIRED_OWNER` | | 預約已自動取消 | 保母未於期限內回覆，預約已自動取消 | — | 字面 PRD-027 BR-2 |
| `REVIEW_EXPIRED_SITTER` | | 預約已逾期 | 預約已逾期自動取消 | — | 字面 PRD-027 BR-2 |
| `SITTER_CANCELLED` | | 保母已取消訂單 | 保母已取消訂單{{#reason}}，原因：{{reason}}{{/reason}} | `reason` 可空 | 字面 PRD-027 BR-2 |
| `SITTER_CANCELLED_SELF` | | 您已取消訂單 | 您已取消訂單 | — | 字面 PRD-027 BR-2 |
| `PAYMENT_PROOF_SUBMITTED` | | 收到{{proofLabel}}憑證 | 已收到 {{amount}} 的{{proofLabel}}憑證，請前往核對 | `amount` money 必填、`proofLabel` 必填（付款 / 補款 / 退款，由觸發端依 payment 用途決定） | 擬（PRD-007 §9） |
| `ORDER_ACTIVATED` | | 訂單啟動成功 | 訂單啟動成功 | — | 字面 PRD-007 BR-9 |
| `SUPPLEMENT_VERIFIED` | | 補款已確認 | 補款已確認，變更已生效 | — | 字面 PRD-023 §4.3 |
| `REFUND_VERIFIED` | | 退款已確認 | 退款已確認，變更已完成 | — | 字面 PRD-023 §4.4 |
| `PAYMENT_REJECTED` | ✓ | {{proofLabel}}憑證被駁回 | {{proofLabel}}憑證被駁回，原因：{{reason}}，請重新上傳 | `proofLabel` 必填、`reason` 必填（SD-ORDER E15 原因 1–200 字必填） | 擬（PRD-007 §4.2 含原因；AC-3.4「付款憑證被駁回」） |
| `PAYMENT_REMINDER` | ✓ | 付款提醒 | 請於 {{dueAt}} 前完成付款 {{amount}}，逾期訂單將自動取消 | `dueAt` 必填、`amount` money 必填 | 擬（PRD-007 BR-13） |
| `PAYMENT_EXPIRED` | ✓ | 付款逾期，訂單已取消 | 付款期限 {{dueAt}} 已過且未完成付款，訂單已自動取消 | `dueAt` 必填 | 擬（PRD-007 BR-26；雙方共用中性文案） |
| `PAYMENT_ESCALATED` | | 付款待平台協助核對 | 付款憑證逾時未核對，已轉交平台協助處理 | — | 擬（PRD-007 BR-15） |
| `PAYMENT_VOIDED_BY_ADMIN` | ✓ | 付款已作廢 | 平台已作廢此筆付款，款項請由雙方自行處理 | — | 字面 PRD-007 §4.4 |
| `MODIFICATION_REQUESTED` | | 飼主提出訂單變更 | 飼主提出訂單變更 | — | 字面 PRD-016 AC-1.1 |
| `MODIFICATION_PROPOSED` | | 保母提出訂單變更 | 保母提出訂單變更並附上報價，請前往查看並回覆 | — | 擬（PRD-016 §4.2） |
| `MODIFICATION_QUOTED` | | 保母已回覆變更報價 | 保母已回覆變更報價 | — | 字面 PRD-016 AC-2.1 |
| `MODIFICATION_REJECTED_BY_SITTER` | | 保母已拒絕變更 | 保母已拒絕變更，原因：{{reason}} | `reason` 必填（SD-ORDER E21 SITTER 原因必填） | 字面 PRD-016 §4.3 |
| `MODIFICATION_REJECTED_BY_OWNER` | | 飼主已拒絕變更 | 飼主已拒絕變更 | — | 字面 PRD-023 AC-1.6 |
| `MODIFICATION_WITHDRAWN` | | 變更已撤回 | {{initiatorLabel}}已撤回變更請求 | `initiatorLabel` 必填（飼主 / 保母） | 飼主字面 PRD-016 AC-3.1；保母擬 |
| `MODIFICATION_EXPIRED` | | 變更請求已逾期 | 變更請求已逾期 | — | 字面 PRD-016 AC-3.3 |
| `MODIFICATION_SETTLED` | | 變更已生效 | 變更已生效 | — | 字面 PRD-023 AC-1.1 |
| `MODIFICATION_ACCEPTED_SUPPLEMENT` | | 飼主已同意變更 | 飼主已同意變更，待飼主於 {{dueAt}} 前補款 {{amount}} | `dueAt` 必填、`amount` money 必填 | 擬（PRD-023 §4.1 SITTER 側） |
| `SUPPLEMENT_REQUIRED` | | 請完成補款 | 請於 {{dueAt}} 前完成補款 {{amount}} | `dueAt` 必填、`amount` money 必填 | 字面 PRD-023 BR-20 |
| `REFUND_REQUIRED` | | 請退款 | 請退還 {{amount}} 並上傳退款憑證 | `amount` money 必填 | 字面 PRD-023 AC-1.3 |
| `SUPPLEMENT_EXPIRED` | | 補款逾期 | 補款逾期，新增行程未生效 | — | 字面 PRD-023 §4.3 |
| `SYSTEM_REFUND_REQUIRED` | | 請退款 | 請退還 {{amount}} | `amount` money 必填 | 字面 PRD-023 §4.3 |
| `ORDER_CANCELLED_BY_MODIFICATION` | | 訂單已取消 | 訂單已取消 | — | 字面 PRD-023 §4.5 |
| `PAYMENT_DISPUTE_OPENED` | | 訂單已進入爭議處理 | 訂單已進入爭議處理 | — | 字面 PRD-024 §4.1 |
| `SERVICE_DISPUTE_OPENED` | | 訂單進入爭議處理 | 飼主回報服務問題，訂單進入爭議處理 | — | 字面 PRD-009 BR-20 |
| `ORDER_MEDIATED` | | 平台已完成調解 | 平台已完成此訂單的調解{{#outcomeLabel}}，結果：{{outcomeLabel}}{{/outcomeLabel}} | `outcomeLabel` 可空（SD-ORDER 一律傳「已結案」/「已取消」；寫成區段只為滾動部署時舊程式不帶參數仍可渲染，§5.4） | 內容字面 PRD-020 BR-13（2026-12-24 起 `lifecycle = ACTIVE`，`V20261224_10`）；標題擬 |
| `SUPPLEMENT_VOIDED_BY_ADMIN` | ✓ | 補款已由平台作廢 | 此筆補款由雙方自行處理 | — | 內容字面 PRD-024 BR-15；標題擬 |
| `ORDER_COMPLETED_BY_OWNER` | | 飼主已確認結案 | 飼主已確認結案 | — | 字面 PRD-009 BR-20 |
| `ORDER_AUTO_COMPLETED` | | 訂單已自動結案 | 訂單已自動結案 | — | 字面 PRD-009 BR-20 |

**第 2 組：SD-FULFILL（4 列，`ORDER_AFFAIR`，皆非 mandatory）**

| type | 標題 | 內容 | 參數 | 出處 |
|------|------|------|------|------|
| `VISIT_CLOSED_BY_SYSTEM_SITTER` | 行程已由系統關閉 | `{{#visits}}{{serviceDate}} {{name}} 未於期限內開始，已由系統關閉\n{{/visits}}`（每項一行，渲染後 strip 尾端換行，審查 S1）。種子 SQL 以 `E'...\n...'`（或 `chr(10)`）寫入真正的換行字元，不得用標準字串常值（`'...\n...'` 是反斜線加 n 兩個字元）（審查 R2-S3） | `visits` 必填非空清單（每項 `serviceDate` date 必填、`name` 必填；本批為空時觸發端不發通知） | 字面 PRD-008 4.3 |
| `VISIT_CLOSED_BY_SYSTEM_OWNER` | 行程已由系統關閉 | `{{#visits}}保母未於期限內開始 {{serviceDate}} {{name}}，系統已關閉此行程\n{{/visits}}`（同上） | 同上 | 字面 PRD-008 4.3 |
| `VISIT_AUTO_COMPLETED` | 行程已自動結束 | {{serviceDate}} {{name}} 開始後超過 24 小時未結束，系統已自動結束。請於 {{careLogDeadlineAt}} 前送出照護日誌 | `serviceDate` date 必填、`name` 必填（`VisitNameResolver` 恆有值）、`careLogDeadlineAt` 必填 | 字面 PRD-008 §4.4 |
| `CARE_LOG_SUBMITTED` | 照護日誌已回報 | {{serviceDate}} {{name}} 的照護日誌已由保母回報，快來看看毛孩的近況吧！ | `serviceDate` date 必填、`name` 必填 | 字面 PRD-022 BR-17 |

**第 3 組：SD-TRUST（5 列，接手 SD-TRUST §7.2 / CQ-2 的 5 個過渡範本）**

| type | 類別 | ✓ | 標題 | 內容 | 參數 | 出處 |
|------|------|---|------|------|------|------|
| `KYC_APPROVED` | ACCOUNT_AUTH | ✓ | 實名認證已通過 | 實名認證已通過 | — | SD-TRUST §7.2 |
| `KYC_REJECTED` | ACCOUNT_AUTH | ✓ | 實名認證未通過 | 實名認證未通過：{{rejectReason}} | `rejectReason` 必填（K6 1–500 必填） | 同上 |
| `SITTER_SUSPENDED` | ACCOUNT_AUTH | ✓ | 帳號已暫停接受新預約 | 帳號已暫停接受新預約：{{suspendReason}} | `suspendReason` 必填（K7 1–300 必填） | 同上 |
| `SITTER_SUSPENDED_OWNER` | ORDER_AFFAIR | | 保母暫停接受新預約 | {{#sitterName}}保母 {{sitterName}}{{/sitterName}}{{^sitterName}}您預約的保母{{/sitterName}} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價 | `sitterName` 可空（退回「您預約的保母」） | 同上（SD-TRUST CQ-4） |
| `SITTER_UNSUSPENDED` | ACCOUNT_AUTH | ✓ | 已恢復接受新預約 | 已恢復接受新預約 | — | 同上 |

**第 4 組：SD-SUPPLY（2 列，`ACCOUNT_AUTH`、✓；代碼為建議值）**

| type | 標題 | 內容 | 參數 | 出處 |
|------|------|------|------|------|
| `PAYOUT_ACCOUNT_SET` | 收款帳號已設定 | 收款帳號已設定：{{after}} | `after` 必填（例「812 / …78901」） | 標題字面 PRD-025 BR-8 / BR-11；內容擬 |
| `PAYOUT_ACCOUNT_CHANGED` | 收款帳號已變更 | 收款帳號已變更（{{changedFields}}）：{{before}} → {{after}} | `changedFields`、`before`、`after` 皆必填 | 標題字面 PRD-025 BR-8；內容擬 |

**第 5 組：過渡（`lifecycle = TRANSITIONAL`、皆非 mandatory；所屬 PRD 未核准，文案沿用現況，CQ-5）**

| type | 類別 | 標題 | 內容 | 參數 | 現況呼叫點 |
|------|------|------|------|------|-----------|
| `CARE_NOTE_UPDATED` | SERVICE_RECORD | 記事本已更新 | 記事本已更新 | — | `CareNoteService` ×2 |
| `CARE_MEDIA_UPLOADED` | SERVICE_RECORD | 媒體庫有新上傳內容 | 媒體庫有新上傳內容 | — | `CareMediaService.uploadMedia` |
| `CARE_MEDIA_REMOVED` | SERVICE_RECORD | 保母已移除部分媒體 | 保母已移除部分媒體 | — | `CareMediaService.deleteMedia` |
| `MEDIA_EXPIRY_WARNING` | SERVICE_RECORD | 照護影像即將過期提醒 | 您的服務報告內含照片 / 影片將於 {{expiryDate}} 自動移除，請儘速下載備份。 | `expiryDate` date 必填 | `NotificationListener.onMediaExpiryWarning` |
| `TRUST_CIRCLE_INVITED`（2026-12-24 起 `ACTIVE`，PRD-010 BR-13，§5.4） | REFERRAL | 信任圈邀請 | {{#requesterName}}{{requesterName}} {{/requesterName}}{{^requesterName}}保母{{/requesterName}}邀請您加入信任圈 | `requesterName` 可空（退回「保母」）；取自 `sitterDisplayNames`（DN-1） | `TrustCircleService.sendTrustRequest` |
| `TRUST_CIRCLE_ACCEPTED`（2026-12-24 停用，PRD-010 BR-13；列待刪，§13.10 N-2） | REFERRAL | 信任圈邀請已同意 | {{#targetName}}{{targetName}} {{/targetName}}{{^targetName}}保母{{/targetName}}同意加入您的信任圈 | `targetName` 可空（退回「保母」）；取自 `sitterDisplayNames`（DN-1） | `TrustCircleService.respondToTrustRequest` |
| `REFERRAL_RECOMMENDED`（PRD-010 核准後改為清單參數，待設計，§13.10 N-1） | REFERRAL | 保母推薦 | {{#referrerName}}{{referrerName}} {{/referrerName}}{{^referrerName}}保母{{/referrerName}}推薦保母{{#recommendedName}} {{recommendedName}}{{/recommendedName}}{{#message}}：{{message}}{{/message}} | 三者皆可空（名稱退回「保母」）；`referrerName`、`recommendedName` 取自 `sitterDisplayNames`（DN-1） | `ReferralService.createReferral` |
| `REFERRAL_RECEIVED`（2026-12-24 停用，PRD-010 BR-14；列待刪，§13.10 N-2） | REFERRAL | 收到轉介 | {{#referrerName}}{{referrerName}} {{/referrerName}}{{^referrerName}}保母{{/referrerName}}將飼主{{#ownerName}} {{ownerName}} {{/ownerName}}轉介給您 | 兩者皆可空；`referrerName` 取自 `sitterDisplayNames`（DN-1），`ownerName` 為飼主帳號名稱 | 同上 |

- 合計 59 列（40 + 4 + 5 + 2 + 8）。`ORDER_MEDIATED` 計在第 1 組；2026-12-24 起 `ORDER_MEDIATED` 與 `TRUST_CIRCLE_INVITED` 改 `ACTIVE`（`V20261224_10`，§5.4），列數不變。第 5 組標「停用」的兩列在 SD-TRUST 停發後以新遷移刪除（§13.10 N-2），屆時合計 57 列。

### 7.4 失敗處理

| 情境 | 處理 |
|------|------|
| `enqueue` 例外 | 觸發轉移整筆回滾，500（EX-14）；ERROR log 含 `type`、收件者 userId（不含參數值） |
| Resend 5xx / 逾時 / 網路 / 429 / 408 | §4.3 重試，最多 5 次；觸發轉移不受影響（EX-11、EX-12） |
| Resend 429 | 本輪停止寄送，`Retry-After` 上限 1 小時（CQ-13） |
| Resend 409 | 直接 `FAILED`、attempts + 1、`HTTP 409`、WARN（CQ-16；PRD D5 / BR-5）；409 多半代表前一次已被受理，`FAILED` 不代表沒寄出（推測性） |
| Resend 其他 4xx（含測試模式拒收） | `FAILED`，不重試、不通知使用者（EX-13、PRD CQ-8、R-1） |
| NC1 程序崩潰 / 逾時（租約過期） | 租約到期後，下一輪搶到該列時記為一次逾時：attempts + 1、`LEASE_EXPIRED`、依退避排下次時間，**本輪不寄**；滿 5 次 `FAILED`（§3.2，審查 R2-I2）。之後依退避重寄時沿用同一 `Idempotency-Key`，Resend 端擋重複（BR-23）（審查 R3-S5 合併兩列） |
| NC1 結果 UPDATE 0 列 | 計 `skipped`，WARN log 含 notification id |
| 長期失敗率監控（推測性） | `FAILED` 比例無告警機制；建議上線後以 Cloud Logging 查 NC1 回應的 `failed` 計數（§12 CQ-9 附註） |

---

## 8. 外部服務、設定與部署

### 8.1 外部服務

| 服務 | 用途 | Mock 開關 | 失敗處理 | 設定 / Secret |
|------|------|----------|---------|--------------|
| Resend | 通知 Email（NC1）；既有忘記密碼信 `sendEmail` 不變 | `app.email.mode`：`RESEND` / `LOG`（新）。local、test 預設 `LOG`（只記遮蔽後的收件者與主旨，回 200 等效結果）；prod 必須 `RESEND` 且 `RESEND_API_KEY` 非空，否則啟動失敗（取代現況「key 空白即回 0 視為已寄出」，那會讓正式站靜默把所有通知標成 `SENT`）。整合測試以 `FakeResendGateway` bean 腳本化狀態碼、延遲與 `Retry-After` | §4.3 | `RESEND_API_KEY`（既有 Secret `resend-api`）、`app.email.from-address`（既有）；`OutboundHttpArchTest` 列冊仍為 `EmailService`（若拆出 `ResendGateway` 類別須同步列冊，GLOBAL §3.6） |
| Cloud Scheduler | 觸發 NC1、NC2 | local 用 `LocalCronSimulator`（加入 NC1） | 單次失敗由下一輪補 | `INTERNAL_CRON_SECRET`（既有） |
| GCS | 不使用 | — | — | — |

### 8.2 設定（`app.notify.*`，皆可由環境變數覆寫）

| 參數 | 預設 | 出處 |
|------|------|------|
| `email.max-attempts` | 5 | baseline CQ-52 |
| `email.backoff-base` | PT1M（下次 = base × 2^attempts） | 現況沿用（PRD §9.1 一致部分） |
| `email.min-interval` | PT0.6S | PRD R-5（Resend 每秒 2 次）；CQ-9 |
| `email.retry-after-cap` | PT1H | CQ-13（使用者 2026-12-12 決定） |
| `email.stop-on-429` | true（本輪停止寄送） | CQ-13、審查 I1 |
| `email.claim-chunk` | 10 | §4.3 |
| `email.claim-lease` | PT2M | §4.3 |
| `email.request-timeout` | PT10S | 現況沿用 |
| `email.connect-timeout` | PT5S（`HttpClient` 建立時讀取，執行期改值不生效） | 現況沿用 |
| `cron.time-budget` | PT50S | SD-ORDER §8.1 全站一致 |
| `retention-days` | 90 | PRD BR-16 |
| `cleanup.batch-size` | 1000 | 現況沿用 |
| `app.frontend-base-url` | 既有；prod 由 `FRONTEND_BASE_URL` 注入（deploy.yml 已設） | BR-7 |
| `app.email.mode` | `LOG`（`APP_EMAIL_MODE`）；`application-prod.yml` 固定 `RESEND` | §8.1、決策 15 |
| `app.email.resend-endpoint` | `https://api.resend.com/emails`；整合測試指向本機 `FakeResendGateway`（JDK `HttpServer`，`OrderIntegrationTestBase` 以 `@DynamicPropertySource` 設定） | §10.1 |

> 實作細節：`NotifySettings`（`@Component`）集中讀取上列參數並提供 setter，只供整合測試在執行期縮短預算 / 調整節流；正式程式不呼叫 setter。

### 8.3 排程

| 代號 | Job（現況名稱以 `gcloud scheduler jobs list` 唯讀核對為準） | Path | Cron（Asia/Taipei） | 現況 | 本次 |
|------|------------------------------------------------------|------|--------------------|------|------|
| NC1 | `notification-email-dispatch` | `/api/internal/cron/notifications/email-dispatch` | `4-59/5 * * * *`（SD-ORDER D5 已登記） | 啟用 | 路徑不變，不需改 job；controller 換類別 |
| NC2 | `cat-sitter-notifications-cleanup`（README；SD-ORDER D5 表記為 `notification-cleanup`） | `/api/internal/cron/notifications/cleanup` | `11 2 * * *`（SD-ORDER D5 已登記分鐘） | **PAUSED**（README，每日 04:00 UTC） | **維持 PAUSED，到正式上線前才恢復**（CQ-15，使用者 2026-12-12 決定）；恢復時改 cron 為 `11 2 * * *` Asia/Taipei（雲端變更需當次同意） |

### 8.4 部署清單（只列，不在本文件執行；雲端變更與部署需使用者當次同意）

| # | 項目 | 內容 | 驗證 |
|---|------|------|------|
| N-D0 | 備份（建議） | 每次發布前（含遷移）由使用者在本機以唯讀連線執行 `pg_dump` 匯出，檔案留在本機、不進 repo、不上傳雲端；連線密碼不得寫入檔案或指令歷史（環境變數讀取）。第一次發布：`notifications`、`notification_preferences`。第二次發布（三支 contract 同批）：上列兩表，加 `profiles`（含將被刪的 `is_visible`、`display_name`、`bio`、`avatar_url`、`is_open`、`kyc_status` 六欄）、`sitter_tags`、`sitter_service_areas`（SD-SUPPLY contract `DROP TABLE`）、`kyc_records`（SD-TRUST contract 刪舊欄）（審查 I10） | 本機檔案存在、可 `pg_restore --list` |
| N-D1 | 第一次發布 | 遷移**只有** SD-NOTIFY expand `V20261212_10`（不含任何 contract）。後端（含 §13 所有後端改寫）→ 前端，連續執行。**接受空窗**（比照 SD-TRUST T-D1、SD-ORDER D6）：新後端上線到新前端上線之間，舊前端的鈴鐺下拉與 `/notifications`（打已刪除的 `GET /api/notifications` → 404）、未讀徽章（回應格式改變）、偏好頁（回應格式改變）暫時異常；產品未上線，連續部署即可 | TS-014、TS-JOURNEY 全綠；手動以測試帳號呼叫 NC1 `?recipientUserId=` 一次回 200；部署前唯讀查詢 `SELECT count(*) FROM notifications WHERE email_status = 'PENDING' AND email_attempts > 0`（舊 dispatcher 嘗試過的列；新版 HTML 重試時 Resend 可能回 409，依 CQ-16 會直接 `FAILED`），預期 0 或極少，數字記入部署紀錄；非 0 時由使用者決定是否先等舊 dispatcher 把它們寄完再部署 |
| N-D2 | 第二次發布 | (1) **部署前唯讀預檢**（審查 I7、R2-S6、R3-S1~S3，由使用者以唯讀連線執行）：`backend/src/main/resources/db/ops/notify_contract_precheck.sql`。執行時機：**expand 已套用、contract 尚未套用**（第一次發布完成後、第二次發布前）；先看 c0：`expand_applied = 1`、`contract_applied = 0`、`subject_column_exists = 1`，否則結果無意義。檔案以 `BEGIN READ ONLY; ... ROLLBACK;` 包住，任何寫入會被資料庫拒絕；`NotificationMigrationIntegrationTest` 以 `ScriptUtils.splitSqlScript` 拆句、略過 `BEGIN` / `ROLLBACK`，在 `readOnly = true` 的 `TransactionTemplate` 內以 `JdbcTemplate.queryForList` 逐句執行同一份檔案並斷言各計數。計數與對應規則：c1（R7）、c2 / c3（R4）、c4 對象等於收件者（R8）、c5（R5）、c6（R6）、c7（R4，與 c2 / c3 重疊不可相加）、c8 `type IS NULL`（刪除）、c10 有類型但 `NOT_APPLICABLE`（R9）、c11（R1）、c12（P1）、c13（P2）、c14 R4 實際刪除筆數（去重），c9 為 N-D1 參考。**每一項都有對應規則，非 0 不會讓 contract 失敗**（R3-I1 補 R8 / R9 後成立）；預檢只為事先知道刪 / 改規模，c8、c14 規模異常時先停下來查。(2) 新前端驗收後、`gcloud run revisions list` 確認舊 revision 無流量 → 後端含三支 contract，依序 `V20261212_20`（SD-NOTIFY）→ `V20261212_30`（SD-SUPPLY）→ `V20261212_40`（SD-TRUST）；三支同批（§5.0）。檔案移動：`db/pending/V20261212_20__notify_contract.sql.next`、`db/pending/V20261212_30__supply_public_profile_contract.sql.next` 移回 `db/migration` 並去掉 `.next`；SD-TRUST contract 屆時新建於 `db/migration`（審查 I6）。另需滿足 SD-SUPPLY §5.2、SD-TRUST §5.3 各自的前置條件（程式已不讀被刪欄位、`Profile` 實體已移除映射） | 遷移成功、`flyway_schema_history` 最大版號 = `20261212.40`；三支遷移整合測試於 CI 綠燈 |
| N-D3 | NC2 排程 | 正式站**維持 PAUSED 到正式上線前**（CQ-15，使用者 2026-12-12 決定），本次發布不改 job；上線前恢復時以 `gcloud scheduler jobs update http` 改 `11 2 * * *` Asia/Taipei 並 `resume`（需使用者當次同意；恢復即刪除建立滿 90 天的通知，不可逆）。E2E 呼叫 NC2 一律帶 `?recipientUserId=`（CQ-14），不受 PAUSED 影響 | `gcloud scheduler jobs describe` 狀態仍為 PAUSED（唯讀） |
| N-D4 | NC1 排程 | 不需改動；部署後唯讀核對仍為 `4-59/5`、`attempt-deadline` 60s、重試 0 | `gcloud scheduler jobs describe notification-email-dispatch`（唯讀） |
| N-D5 | 設定 | prod 新增 `APP_EMAIL_MODE=RESEND`（或以 `application-prod.yml` 寫死 `RESEND`，推薦後者，不需改 deploy.yml）；無新 Secret | prod 缺 key 時啟動失敗（本機以 prod profile 驗） |
| N-D6 | Resend 帳號 | 仍為測試模式（PRD R-1）：非白名單收件者全數 4xx → `FAILED`。上線前須完成網域驗證（使用者在 Resend 後台操作，非本 SD 範圍） | Resend 後台 |
| N-D7 | 不可逆操作 | expand：P1 刪除偏好軟刪列、P2 把隱藏 3 類的 Email 偏好改回開啟（BR-26 規定，覆蓋使用者原值）、R1 改寫 `role_target`。contract：刪除 `type IS NULL` 的舊通知（CQ-2）、R4 刪除孤兒通知、刪欄（`enable_in_app`、`is_deleted`、`version`、`created_by`、`updated_by`、`updated_at`）。第二次發布另含：SD-SUPPLY contract（§5.2）刪 `profiles.is_visible` / `display_name` / `bio` / `avatar_url` 與 `DROP TABLE sitter_tags`、`sitter_service_areas`（部署清單見 SD-SUPPLY §8.2、§8.3）；SD-TRUST contract（§5.3）刪 `profiles.is_open` / `kyc_status` 與 `kyc_records` 舊欄、索引（見 SD-TRUST §8.4 T-D1、T-D4）（審查 I10）。遷移成功即不可回滾，只能 forward fix | 見 N-D0 本機唯讀備份 |
| N-D8 | README | 排程表更新（NC2 名稱 / cron 依 N-D3 結果；NC1 補列） | 文件 |

---

## 9. 前端

### 9.1 路由

| 路由 | 角色 | API | 狀態（載入 / 空 / 錯誤 / 無權限） | 主要 testid |
|------|------|-----|--------------------------------|------------|
| `/sitter/notifications`、`/owner/notifications`（第一層） | 該前綴角色（`RequireRole` + 全域守衛 §9.4） | NA1、NA4、NA6 | 載入：骨架 `notification-groups-loading`；空（無平台、無群組）：「目前沒有通知」`notification-groups-empty`；錯誤：「載入失敗，請稍後再試」+ 重試 `notification-groups-error`、`notification-groups-btn-retry`；403 `ROLE_MISMATCH`（理論上不發生）：「請切換至{角色}身分」；「全部已讀」失敗：`notification-groups-read-all-error` | 頁面容器 `notification-groups-page`、`notification-group-platform`、`notification-group-{subjectUserId}`、`notification-group-{key}-name`、`notification-group-{key}-unread`、`notification-group-{key}-latest-title`、`notification-group-{key}-latest-time`、`notification-groups-btn-read-all`、`notification-groups-btn-prev`、`notification-groups-btn-next`（`{key}` = `platform` 或 subjectUserId） |
| `/sitter/notifications/:subjectKey`、`/owner/notifications/:subjectKey`（第二層；`subjectKey` = UUID 或 `platform`） | 同上 | NA2 / NA3、NA5 | 載入：`notification-detail-loading`；空：「此對象目前沒有通知」`notification-detail-empty`；錯誤：同上 `notification-detail-error` + 重試 `notification-detail-btn-retry`；點單則 NA5 失敗：`notification-detail-action-error`（404 →「此通知已不存在」並重抓列表；403 `ROLE_MISMATCH` →「請切換至{角色}身分」；其他 →「操作失敗，請稍後再試」）；`subjectKey` 非 UUID 且非 `platform` → 直接導回第一層 | 頁面容器 `notification-detail-page`、`notification-detail-btn-back`、`notification-detail-title`、`notification-item-{id}`、`notification-item-{id}-title`、`notification-item-{id}-content`、`notification-item-{id}-time`、`notification-item-{id}-unread-dot`、`notification-detail-btn-prev`、`notification-detail-btn-next` |
| `/preferences`（沿用路徑；入口暫放 `/demo` 的 `btn-go-preferences`，「我的」頁待 SD-FRONTEND-SPEC §3 BottomNav 定義後移入） | OWNER / SITTER（ADMIN → `RequireRole` 導回） | NA7、NA8 | 載入：`preferences-loading`；錯誤：`preferences-error` + 重試 `preferences-btn-retry`；送出失敗：開關回復原值並顯示 `preferences-save-error`「設定未儲存，請稍後再試」 | 頁面容器 `preferences-page`、`preferences-toggle-order-affair-email`、`preferences-toggle-referral-email`（「信任圈與轉介」，2026-12-24）與其下說明 `preferences-referral-note`「保母夥伴邀請、婉拒後的轉介推薦」（PRD-014 CQ-27）、`preferences-toggle-account-auth-email`（`disabled`）、`preferences-account-auth-locked-note`「帳號與安全通知無法關閉」、`preferences-order-affair-mandatory-note`「關閉後，付款提醒、付款逾期取消、付款憑證被駁回、平台作廢付款或補款的通知仍會寄送 Email」（AC-3.4 字面） |
| `/notifications`（舊路由） | 任一登入角色 | — | 導向 `/{目前角色}/notifications`；ADMIN → `/demo` | — |
| 全站 | — | NA4 | 底部導覽「通知」徽章；角色切換入口圓點；守衛切換失敗訊息（§9.4） | `nav-bottom-notifications`、`nav-bottom-notifications-badge`、`btn-role-toggle-unread-dot`、`role-switch-error` |
| `/demo`（暫代「我的」的入口，2026-12-15 使用者決定） | OWNER / SITTER（帳號設定含 ADMIN） | — | — | `btn-go-notifications`（依角色連 `/sitter/notifications` 或 `/owner/notifications`）、`btn-go-preferences`（→ `/preferences`，OWNER / SITTER）、`btn-go-account-settings`（→ `/account-settings`，所有角色） |

- 移除 `AppHeader` 鈴鐺與下拉（`{role}-header-bell*`）、舊 `NotificationsPage` 的平鋪列表與 `{role}-notifications-*` testid（G-1）。
- testid 命名：PRD-014 AC 已指定 `notification-group-*`、`notification-detail-btn-back`、`nav-bottom-notifications`，兩種角色共用同一頁元件，不加角色前綴；依 SD-FRONTEND-SPEC §4 登記為「跨角色共用頁 / 全域元件」例外（§13 F-3，已登記）。
- 偏好 / 帳號設定入口暫放 `/demo`（使用者 2026-12-15 決定）：SD-FRONTEND-SPEC §3 BottomNav 只實作「通知」一項（CQ-6），「我的」頁未定義前，`btn-go-preferences`、`btn-go-account-settings` 留在 `/demo`；「我的」定義後移入並保留同名 testid。

### 9.2 第一層 / 第二層畫面規則

| 項目 | 規則 |
|------|------|
| 群組列 | 名稱（`subjectClosed` → 「已註銷使用者」；無名稱 → 「未命名使用者」，CQ-10；2026-12-16 起後端對未註銷對象一律回名稱（退「飼主」/「保母」），此分支僅防禦）、未讀數（0 不顯示）、最新一則標題、最新時間 `formatDateTime`（Asia/Taipei `YYYY-MM-DD HH:mm`）。平台群組固定標題「平台通知」，只在第 1 頁置頂 |
| 排序 / 分頁 | 依 NA1 回應順序；每頁 20；上一頁 / 下一頁按鈕 |
| 全部已讀 | 第一層頁首按鈕；成功後重抓 NA1、NA4；只影響目前角色；**未讀 0 時不停用**（照常可按，NA6 回 `{ "updated": 0 }`，使用者 2026-12-15 決定），只在送出中停用並顯示「處理中…」；失敗顯示 `notification-groups-read-all-error` |
| 第二層 | 頁首：返回鈕（回第一層並保留原頁碼）+ 對象名稱；每則：標題、內容（保留換行，純文字渲染，不用 `dangerouslySetInnerHTML`）、時間、未讀圓點；進入不呼叫 NA5 |
| 點擊單則 | 呼叫 NA5 → 成功後依序：(1) 舊路徑相容轉換（`/client/orders` → `/owner/orders` 等，保留現行 `resolveNotificationLink`）；(2) `getSafeRedirectTarget(linkPath, '/{role}/notifications')`（SD-FRONTEND-SPEC §2.5）；(3) **以 React Router `matchRoutes` 比對 `routes.tsx` 的已知路由**，不匹配 → fallback（`/%09/evil.example` 等通過 (2) 但不是站內頁的值在此被擋，審查 I4）。fallback = 導 `/{role}/notifications`（BR-17、EX-19）；NA5 回 404 → `notification-detail-action-error`「此通知已不存在」並重抓列表；NA5 其他錯誤 → 同一 testid 顯示錯誤、不導向。**點已讀通知仍呼叫 NA5**（前端不依 `isRead` 略過；NA5 對已讀通知冪等、回原 `readAt`（§6.3），使用者 2026-12-15 決定） |
| 快取失效 | NA5 / NA6 成功、角色切換後：invalidate `['notifications', role, ...]` 與 `['notifications', 'unread-count', role]` |

### 9.3 徽章與輪詢

| 項目 | 規則 |
|------|------|
| `nav-bottom-notifications-badge` | `unreadCount` 0 → 不渲染；1–99 → 數字；≥ 100 → 「99+」（BR-15） |
| `btn-role-toggle-unread-dot` | `otherRoleHasUnread = true` 時顯示圓點（不顯示數字）；掛在「切到另一角色」的那顆按鈕上（使用者 2026-12-15 決定）：目前保母 → 掛在 `btn-role-toggle`（切換為飼主），目前飼主 → 掛在 `btn-role-switch-sitter`（切換為保母）；ADMIN 不顯示。現況兩顆按鈕都在 `/demo`，BottomNav「我的」內的切換入口定義後同樣掛（CQ-6） |
| 輪詢 | NA4：`staleTime` 30 秒、`refetchInterval` 60 秒、`refetchOnWindowFocus`、背景不輪詢（沿用現況 `useNotifications`）；**`retry: false`**（使用者 2026-12-15 決定）：失敗不走全域重試（1 + 2 + 4 秒），避免 §9.4 守衛卡在 `role-switch-guard-loading` 約 7 秒，徽章與圓點靠下一輪 60 秒輪詢補回；不使用 WebSocket / SSE（Cloud Run `min-instances: 0`，§11 決策 11） |
| ADMIN | 不渲染通知項、不呼叫 NA4（避免 403） |
| NA4 舊格式容錯 | 回應缺 `unreadCount` / `otherRoleHasUnread` / `otherRoleAvailable`（例：舊後端或舊 mock 回 `{ data: 0 }`）時，`unreadCount` 視為 0、兩個布林視為 false（使用者 2026-12-15 決定）：徽章不顯示、圓點不顯示、守衛不提示（交給 `RequireRole`） |

### 9.4 BR-25 全站路由守衛（規格；實作歸 SD-FRONTEND-SPEC，AC-2.5 對應實作引用）

| 項目 | 規則 |
|------|------|
| 位置 | `RoleRouteGuard`（實作與掛載見 SD-FRONTEND-SPEC §2.12：`RequireAuth` > `App` > `RoleRouteGuard` > 各 `RequireRole`），包在 `RequireAuth` 內、`RequireRole` 外，依 pathname 只套用 `/owner/*` 與 `/sitter/*` 兩組角色前綴路由。公開別名 `/sitter/:sitterId/profile`（轉址 `/booking/:sitterId`，在 `RequireAuth` 外）不套用（CQ-8） |
| 判定 | 路由角色：`/owner/` → OWNER、`/sitter/` → SITTER。路由角色 = 目前角色 → 直接放行。目前角色為 ADMIN → 不提示，交給 `RequireRole`。不同時讀 NA4 `otherRoleAvailable`（React Query 快取；載入中顯示 `role-switch-guard-loading`，不渲染目標頁）：false 或 NA4 失敗 → 不提示，交給 `RequireRole`（現況導 `/demo`）；NA4 不重試（§9.3），失敗即放行；NA4 回舊格式視為 false（§9.3）；true → 顯示對話框 |
| 對話框 | `role-switch-prompt`；文字 `role-switch-prompt-message`「此頁面屬於{飼主 / 保母}身分，是否切換？」；`role-switch-prompt-btn-confirm` → 呼叫既有角色切換（`RoleContext.setRole` → manual 模式 `POST /api/auth/switch-role`）成功後以原 URL `replace` 導向；切換失敗 → 視同取消，導向 `/{目前角色}/notifications` 並在頁面上方顯示 `role-switch-error`；`role-switch-prompt-btn-cancel` → 不切換、`replace` 導向 `/{目前角色}/notifications` |
| 不做 | 不判定來源（Email / 書籤 / 分享 / 手動輸入一律相同）；不自動切換（baseline §1.1）；不觸發動態建立 profile（只在 `otherRoleAvailable = true` 時提示）；不呼叫 NA5（不標已讀，BR-14） |
| 無前綴路由 | `/orders/{orderId}/modifications/...`、`/orders/{orderId}/visits/{visitId}/care-log` 等不判定、不提示（AC-2.5 情境 4；CQ-11） |
| 測試 | Vitest `roleRouteGuard.test.tsx`（判定表：同角色、異角色有 profile、異角色無 profile、ADMIN、無前綴、NA4 失敗、確認、取消）；TS-014 E2E |

---

## 10. 測試設計

### 10.1 共通

- 整合測試：Testcontainers PostgreSQL、真 JWT filter chain（GLOBAL §3.4 迴歸測試寫法）、注入 `Clock`、`FakeResendGateway`（可設定每個收件者的狀態碼序列、延遲、`Retry-After`，並記錄每次請求的標頭與 body）。
- 每支 NA 端點覆蓋 NFR-003 SEC-AZ-1 五案例：本人 2xx、他人 403 `FORBIDDEN`（只 NA5 適用；其他端點只查本人資料，「他人」不適用）、錯角色 403 `ROLE_MISMATCH`（ADMIN）、無 token 401、不存在 404（只 NA5 適用）。

### 10.2 測試類別

| 類別 | 層 | 必測 |
|------|----|------|
| `NotificationServiceTest` | 單元 | 無交易 `enqueue` 拋例外；`NotificationCommand` 建構檢查（角色、`linkPath` 六個惡意向量、對象 = 收件者、有訂單無對象） |
| `NotificationTemplateRendererTest` | 單元 | 變數、區段、反向區段、清單、缺參數例外、標題截斷、控制字元 |
| `NotificationParamsTest` | 單元 | 金額 / 時間 / 日期格式；拒絕裸數字 |
| `NotificationEmailRendererTest` | 單元 | AC-1.3 轉義、主旨 CR / LF、`href` 屬性轉義、base URL 去尾斜線 |
| `NotificationTemplateSeedTest` | 整合 | §7.3 每列可渲染；程式中所有類型常數都有範本列；`ACCOUNT_AUTH` 範本皆 mandatory |
| `NotificationEnqueueIntegrationTest` | 整合 | AC-1.1、1.2、1.8 情境 1、3.3（KYC 段）、3.4；`category` / `mandatory` 與範本不符 → 回滾；飼主 `full_name` 為 NULL 時 O3 婉拒 200、內容退回「飼主」；保母無名稱時 K7 停權 200、飼主通知為「您預約的保母」（審查 B1） |
| `NotificationEmailDispatchIntegrationTest` | 整合 | AC-1.3、1.4、1.5、1.8 情境 2、3.5；租約過期視為一次逾時（attempts + 1、退避，滿 5 次 `FAILED`，審查 R2-I2）；預算用完釋放租約；`email_last_error` 不含 body；429 + `Retry-After: 1` 本輪只呼叫 1 次並停止、同輪不重搶（審查 I1）；`Retry-After` 上限 1 小時（CQ-13）；409 → `FAILED`、attempts + 1、`HTTP 409`（CQ-16） |
| `NotificationDispatchConcurrencyIntegrationTest` | 整合（兩條執行緒） | AC-1.6 情境 1；搶單期間第三個執行緒的 NA5 不被阻塞；另一交易持有訂單 `FOR NO KEY UPDATE` 時搶單不被阻塞且仍搶到該通知（`FOR UPDATE OF n`，審查 I3） |
| `NotificationThrottleIntegrationTest` | 整合 | 3 列待寄，Fake 記錄呼叫時間，相鄰間隔 ≥ `min-interval`（BR-5 節流，PRD 指定以模擬計時的 IT 驗證，不列 AC） |
| `NotificationEmailDispatchScopeIntegrationTest` | 整合 | AC-1.7（自 SD-TRUST 接手）；自動觸發跳過測試資料 |
| `NotificationCenterIntegrationTest` | 整合 | AC-2.1、2.2、2.3、2.4（API）、2.6（API）、2.8 情境 1–2；NA1 查詢次數與群組數無關（3 群組與 25 群組句數相同；實際 6–7 句，使用者 2026-12-15 接受） |
| `NotificationSecurityIntegrationTest` | 整合 | AC-2.7、3.7 的 401 / 403；權限矩陣：每支 NA × {OWNER、SITTER、ADMIN、匿名}；NA5 判定順序五步 |
| `NotificationPreferenceIntegrationTest` | 整合 | AC-3.1、3.2、3.3、3.6、3.7 |
| `NotificationRetentionIntegrationTest` | 整合 | AC-2.8 情境 3；EX-24（刪除後 NA5 → 404）；NC2 `?recipientUserId=` 只刪該測試帳號、非測試帳號 404 不刪任何資料（CQ-14）；`InternalCronSecurityTest` 擴充 NC1 / NC2 |
| `NotificationMigrationIntegrationTest` | 整合 | AC-3.8；R1–R9（含收件者為保母但 `role_target = ALL` 的列、`read_at` 雙向不一致、`link_url` 為 NULL、`role_target` 小寫或異常值，審查 I7；對象等於收件者（有 / 無關聯訂單各一）、有類型但 `email_status = NOT_APPLICABLE`，審查 R3-I1）；contract 第 0 段連跑兩次結果相同（可重跑）；預檢檔各計數與樣本數一致、執行後資料不變（READ ONLY）。預檢檔的執行方式：以 `ScriptUtils.splitSqlScript` 拆出語句（Spring Framework 7 起該方法為 package-private，測試以同套件存取口 `org.springframework.jdbc.datasource.init.ScriptSplitAccess` 轉呼叫，拆句規則不變），略過 `BEGIN` / `ROLLBACK`，在 `TransactionTemplate`（`readOnly = true`）內以 `JdbcTemplate.queryForList` 逐句執行並斷言 c0 與 c01~c14 的計數；不用 `ScriptUtils.executeSqlScript`（會丟棄 `SELECT` 結果集，拿不到計數，審查 R4-S2）；pending contract 以 `ScriptUtils` 執行（審查 I6）；expand 後以舊欄位模擬舊程式寫入（`ALL`、`CLIENT`、無 subject、`NOT_APPLICABLE`）→ contract 收斂；從空 DB 跑完全部遷移 |
| `NotifyArchTest` | ArchUnit | `NotificationRepository`、`NotificationPreferenceRepository`、`NotificationTemplateRepository` 只准 `application/service/notify` 依賴；除 `NotificationService` 外無類別 INSERT `notifications`；`enqueue` 不得從 `@TransactionalEventListener` / `@Async` 方法呼叫 |
| 刪除 / 改寫 | — | `NotificationListTypeIntegrationTest`（過渡契約，刪除）、`NotificationControllerTest`（依 NA 改寫）、`NotificationListenerLinkTest`（改為掃描所有 `enqueue` 呼叫點的 `linkPath` 樣板是否存在於 `routes.tsx`）、`InternalCronControllerTest`（NC2 回應格式）、`E2eJourneyCleanupIntegrationTest`（第 68 行以原生 SQL 插入通知）、`NotificationEmailDispatchScopeIntegrationTest`（第 52 行同上）：contract 後 `type` / `link_url` NOT NULL、`role_target` / `email_status` 無預設值，改用 `enqueue` 造資料或補齊欄位（審查 R2-S8） |
| 前端 Vitest | 單元 | `NotificationBadge.test.tsx`、`roleRouteGuard.test.tsx`、`resolveNotificationLink.test.ts`（依序：舊路徑相容 → `getSafeRedirectTarget` → `matchRoutes` 比對已知路由；六個向量逐一回 fallback，審查 R2-S4）、`NotificationGroupsPage.test.tsx`（已註銷名稱、平台置頂） |

### 10.3 E2E（TS-014 依本 SD 重寫）

| 範圍 | 方式 |
|------|------|
| AC-2.1–2.6、3.1、3.2、3.4、3.6 畫面 | 真後端 journey：以 NT2 造前提資料（U 雙角色、飼主 A / B、平台通知、保母 C）；以 SD-ORDER test-data `provision-account` 建雙角色帳號 |
| AC-2.5 | 真後端：U 為 SITTER 時 `page.goto('/owner/orders/{id}')`、`goto('/owner/visits')`；W（只有 OWNER）`goto('/sitter/orders/{id}')` |
| AC-2.8 情境 1 | 25 個群組的分頁由 `NotificationCenterIntegrationTest` 覆蓋；E2E 只以 NT2 造 3 個對象驗排序與換頁（`size=2`）（審查 S13）。情境 3：NT3 平移後呼叫 NC2 **一律帶 `?recipientUserId=`**（CQ-14），不會刪到正式站其他使用者的通知 |
| AC-2.6 情境 2 | NT2 `count = 120` |
| 後端專屬（AC-1.x、3.3、3.5、3.7、3.8） | 不寫 E2E；TS-014 標明「後端整合測試覆蓋」 |

### 10.4 現有 E2E 盤點（PRD-014 §9.2「直接開另一角色網址、預期看到 403」）

**盤點方法**：(1) 在 `frontend/e2e/**/*.spec.ts` 以測試區塊為單位，比對「`mockDemoSession` / `setBrowserAuth` 指定的角色」與「同一測試內 `page.goto('/owner/...')` / `goto('/sitter/...')` 的前綴」是否相反（腳本放在 scratchpad，未進 repo）；(2) grep `403`、`ROLE_MISMATCH`、`無權限`、`導回`、`toHaveURL(/\/demo/)`。

**結果**：沒有任何現有 spec 步驟「以 A 角色直接開 B 角色前綴網址、預期 403 畫面或被導回」。與 BR-25 相關但**不受影響**的項目：

| 檔案:行 | 內容 | 為何不受影響 |
|--------|------|-------------|
| `frontend/e2e/order-decline-cancel.spec.ts:732–752`（QRM-05） | mock E7 回 403 `ROLE_MISMATCH`，斷言「請切換至保母身分」 | 頁面角色與前綴相同，403 來自 API mock，不經路由守衛 |
| `frontend/e2e/public-profile.spec.ts:227–235`（PM-06） | mock SP2 回 403 `ROLE_MISMATCH` | 同上 |
| `frontend/e2e/journeys/sitter-kyc.spec.ts:832、913–914、2175、2205` | API 層 `ROLE_MISMATCH` 斷言 | 純 API 呼叫 |
| `frontend/e2e/journeys/order-modification-negotiation.spec.ts:575–579、1829–1834`；`journeys/public-profile-edit.spec.ts:1035–1042` | API 層 `ROLE_MISMATCH` | 純 API 呼叫 |
| `frontend/e2e/seed-auto-login-scope.spec.ts:181、196` | Demo 模式開 `/sitter/ledger`、`/sitter/{id}/profile` | 種子預設角色為 sitter，與前綴相同；`/sitter/{id}/profile` 是公開別名（CQ-8 排除） |

**受本 SD 影響、必須改寫的 E2E**（通知 API / 頁面改版，不是 BR-25）：

| 檔案:行 | 現況 | 處置 |
|--------|------|------|
| `frontend/e2e/journeys/helpers.ts:1727–1772`（`awaitNotification`）、`:2106–2158`（`listMyNotifications`、`countMyNotifications`、`newNotificationsSince`、`notificationIds`） | 打 `GET /api/notifications?role=` 平鋪列表、舊包裝 `data.content` | 改打 NT1（`recipientUserId` + `recipientRole`），欄位 `linkUrl` → `linkPath`、`roleTarget` → `recipientRole`；呼叫者 `booking-to-payment`（10 處）、`order-modification-negotiation`（10）、`service-execution-and-completion`（6）、`sitter-kyc`（13）、`trust-gating-boundary`（23）不需改呼叫方式 |
| `frontend/e2e/journeys/helpers.ts:2165–2170`（`ALL_EMAIL_PREFERENCES_OFF`） | 含隱藏三類 | 維持（test-data 允許寫隱藏類別，§6.6）；400 欄位名改 `emailPreferences.{類別}`（TS-017 同步） |
| `frontend/e2e/support/mockSession.ts:85–95` | mock `unread-count` 回 `{"data":0}`、mock 平鋪列表 | 改回 `{ "unreadCount": 0, "otherRoleHasUnread": false, "otherRoleAvailable": false }`；改 mock NA1（`/api/notifications/groups`） |
| `frontend/e2e/notification-links.spec.ts`（全檔，`:151–227` 等 7 處） | 開 `/notifications`、`client-notifications-item-*` | 依 §9 新頁面改寫為 TS-014 mock spec（連結導向、不安全連結、舊路徑相容） |
| `frontend/e2e/journeys/sitter-kyc.spec.ts:1348–1349` | `goto('/notifications')`、`sitter-notifications-item-{id}` | 改 `goto('/sitter/notifications/platform')`、`notification-item-{id}` |
| `frontend/e2e/ui-layout-contrast.spec.ts:864` | `goto('/notifications')` 量測 | 改新路由與 testid |
| `frontend/e2e/journeys/service-execution-and-completion.spec.ts:909–913`（J3-15，CI 必跑） | `ownerPage.goto('/notifications')` 後點 `client-notifications-item-{id}` | 改 `goto('/owner/notifications/{sitterUserId}')`、點 `notification-item-{id}`；導向斷言不變（審查 I9） |
| `frontend/e2e/seed-auto-login-scope.spec.ts:229–231` | mock `unread-count` 回舊格式 `{"data":0}`、mock 平鋪列表 | 改 NA4 新格式、改 mock NA1（審查 I9） |
| `frontend/src/pages/DemoHome.tsx:161`（非 E2E） | 按鈕連到 `/notifications` | 舊路由轉址涵蓋（§9.1），可不改；建議改連 `/{role}/notifications`（審查 I9） |

---

## 11. 技術決策

| # | 決策 | 選擇 | 捨棄方案與理由 |
|---|------|------|---------------|
| 1 | 搶單方式（G-8） | 短交易 `FOR UPDATE SKIP LOCKED` 選列 + 寫租約欄位（`email_claim_token`、`email_claimed_until`），交易提交後在交易外呼叫 Resend，結果以 `claim_token` 條件寫回 | 只用 `FOR UPDATE SKIP LOCKED` 不加租約：列鎖必須持有到 Resend 回應，等於在交易內做外部 I/O（違反 BR-6）並佔住連線；advisory lock：同樣需持有連線；只靠 Resend `Idempotency-Key`：嘗試次數會錯（G-8 現況問題） |
| 2 | 租約到期後重寄的安全性 | 依賴 Resend `Idempotency-Key`（24 小時內同 key 不重寄）+ 結果 UPDATE 以 token 比對。限制（未線上查證，推測性）：冪等鍵只在 Resend 保存期內、且請求內容相同時有效；重試之間收件者 Email、`app.frontend-base-url` 或版型變動時，Resend 可能以 409 拒絕，依 PRD D5 / BR-5 直接 `FAILED`（CQ-16，使用者 2026-12-12 決定）。不採「換版型時換冪等鍵前綴」：BR-5 明定 `Idempotency-Key = 通知 id`，改前綴需改 PRD（審查 I2、R2-I1） | 加「寄送中」狀態：多一個業務狀態，PRD 狀態機沒有，且仍需逾時回收 |
| 3 | `notifications` 不加 `@Version` | 所有更新為只動自己欄位的條件式 UPDATE；實體只 INSERT / 讀 | `@Version` + 整列 save：已讀與投遞兩個寫入者會互相造成樂觀鎖失敗，且 NC1 會覆蓋使用者剛寫的已讀欄 |
| 4 | 對象使用者存欄位 | `subject_user_id` 由 `enqueue` 參數寫入 | 由 `related_order_id` 推導：N-40 / N-42 無訂單（PRD CQ-20），且讀取時要 JOIN SD-ORDER 的表 |
| 5 | 第一層分頁查詢 | `GROUP BY subject_user_id` + `DISTINCT ON` 取最新一則，固定 5 次查詢 | 另建「群組彙總表」：多一張需同步維護的表，每次 `enqueue` / 已讀都要更新，MVP 資料量不需要 |
| 6 | 範本渲染時點 | `enqueue` 時渲染並存 `title` / `content` | 讀取時渲染：改範本會改寫歷史通知的意義，Email 與站內可能不一致 |
| 7 | 範本不快取 | 每次 `enqueue` 一個 PK 查詢 | 行程內快取：滾動部署時新舊 revision 範本可能不同步；AC-1.1 情境 3 需要「範本不存在」能即時生效；成本只是一次 PK 查詢 |
| 8 | `type` 不設 FK 到範本表 | `enqueue` 保證存在 | FK：範本改名 / 刪除會被 90 天內的通知擋住 |
| 9 | 範本表同時存 `category` / `mandatory` 並與呼叫端比對 | 不一致即拋例外 | 只信呼叫端：N-28 這類錯誤（SD-ORDER §7.2 標錯 `mandatory`）無人攔；只信範本：PRD §4.1 步驟 1 規定由呼叫端傳入，且呼叫端需知道自己發的是不可關閉通知 |
| 10 | 遷移策略 | expand / contract 兩次發布 | 一次到位：舊 revision 寫 `ALL` / `CLIENT` / 無 subject 會被新約束擋下，使轉移失敗（違反「遷移相容前一版程式」） |
| 11 | 未讀數更新 | React Query 輪詢 60 秒 + 視窗聚焦 + 操作後 invalidate（沿用舊 SD-014 §1.1） | WebSocket / SSE：長連線使 Cloud Run 無法縮到 0 |
| 12 | 已讀與偏好變更不寫稽核 | 不寫 | 寫 `order_logs`：非訂單動作；GLOBAL §4.3 稽核範圍是狀態變更、財務、免責同意；PRD 未要求 |
| 13 | Email 外框版型放程式常數 | 只有標題 / 內容在 DB | 整封 HTML 放 DB：DB 內容未經轉義審查即成為 HTML，擴大 XSS 面（SEC-WEB-6） |
| 14 | 群組不存在回 200 空列表 | NA2 對任意 `subjectUserId` 回 200 | 回 404：可被用來探測任意 UUID 是否為帳號 |
| 15 | Mock 開關改為明確 `app.email.mode` | prod 缺 key 啟動失敗 | 沿用「key 空白即視為已寄出」：正式站設定遺漏時會把所有通知靜默標 `SENT`（GLOBAL §3.3 要求 Mock 開關，但不得以缺設定當開關） |
| 16 | 移除 `GET /api/notifications` 平鋪列表 | 不保留 | 保留到 contract：只多一個要維護的端點；E2E 改用 NT1，前端改用 NA1 / NA2 |
| 17 | 搶單鎖範圍 | `FOR UPDATE OF n SKIP LOCKED`，測試資料排除改 `NOT EXISTS` 子查詢 | 不加 `OF`：PostgreSQL 會鎖 FROM 內所有表的列，與訂單鎖互斥（審查 I3） |
| 18 | 通知點擊導向 | `getSafeRedirectTarget` 後再比對已知路由 | 只靠 `getSafeRedirectTarget`：`/%09/evil.example` 會通過並導向空白頁（審查 I4） |
| 19 | 429 處理 | 本輪停止 + 同輪不重搶 + `Retry-After` 上限 1 小時 | 照常寄其他列：帳號層級限流下只會耗光 attempts（審查 I1、CQ-13） |
| 20 | `CareMediaService.deleteMedia` 的 GCS 刪除 | 交易提交後才刪 GCS 物件。**刻意偏離 GLOBAL §4.3「刪除類先在交易外完成 I/O，再開交易寫狀態」**：該規則以「保留列 + 寫刪除標記」為前提，這裡是直接刪列，先刪物件再交易失敗會留下指向不存在物件的列，比孤兒物件更糟（審查 R2-S5、跨 SD Y3）。已知缺口：提交後刪除失敗或程序在提交與刪除之間結束會留下 `care_media/` 孤兒物件，該前綴不受 lifecycle 管理、目前無清除排程 → 列 §13.8 SD-CARE 待辦 | 交易內先刪 GCS：`enqueue` 或 commit 失敗時 DB 回滾、物件已刪，留下壞列（審查 I8） |

## 12. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 範本語法與渲染實作（純技術選擇） | 採 jmustache（單一 jar、無遞移依賴；設定 `escapeHTML(false)`、`strictSections(false)`、`emptyStringIsFalse(true)`、區段外缺值拋例外，2026-12-12 依審查 B1 修正：原寫 `strictSections` 會讓可空區段在值為 null 時拋例外，見 §7.2）。捨棄：手寫 `{name}` 取代（要自己實作可空區段與清單，殭屍關閉多行、停權飼主名稱可空都需要）；Thymeleaf text mode（依賴重、語法對文案維護不友善） | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-2 | contract 時，舊 `createNotification` / `sendNotification` 寫入、`type IS NULL` 的通知怎麼處理 | 刪除。理由：產品未上線；這些列沒有對象使用者，只會落入「平台通知」；90 天後本就會被 NC2 刪除；保留需新增一個 `LEGACY_MESSAGE` 類型與前端顯示分支。替代：回填 `type = 'LEGACY_MESSAGE'` 並保留 `NOT_APPLICABLE`（§5.2 末列） | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-3 | BR-25 守衛需要知道「帳號是否有另一個角色的 profile」，目前沒有任何 API 提供 | NA4 回應加 `otherRoleAvailable`（與 `otherRoleHasUnread` 同一次 profile 查詢、前端本來就每頁輪詢）。捨棄：新增 SD-IDENTITY 端點（例 `GET /api/auth/me`）——SD-IDENTITY 未撰寫，本 SD 不宜代為定義帳號端點；SD-IDENTITY 撰寫時可提供正式端點並讓守衛改讀它 | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-4 | 本 SD expand（`V20261212_10`）與 TRUST / SUPPLY 第二次發布（原 `V20261207_21`、`_30`）的先後 | （原建議：TRUST / SUPPLY 第二次發布先上）**改採**：不等 TRUST / SUPPLY；第一次發布只有本 SD expand；SD-SUPPLY contract 改號 `V20261212_30`、SD-TRUST contract 改號 `V20261212_40`，與本 SD contract `V20261212_20` 同批於第二次發布，順序 `_20` → `_30` → `_40`（理由與相依檢查見 §5.0）；SD-TRUST / SD-SUPPLY 版號引用同步改（核准後修訂，狀態不動） | 已決（使用者 2026-12-12 決定） |
| CQ-5 | 未核准 PRD 的既有通知（照護記事 / 媒體、媒體到期、信任圈、轉介）在本次改走 `enqueue` 還是先停發 | 改走 `enqueue`，以 `TRANSITIONAL` 範本沿用現況文案；類別改為 `SERVICE_RECORD` / `REFERRAL`（現況照護類誤寫 `ACCOUNT_AUTH`）；`mandatory = false`（隱藏類別偏好恆為開啟，Email 照寄）。理由：PRD-014 G-5 要求全部改走 `enqueue()`；停發會讓現有功能少了通知。PRD-010 / 013 / 021 核准後重新定義 | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-6 | AC-2.6 需要底部導覽「通知」項，但全站 `BottomNav` 仍是 SD-FRONTEND-SPEC 待辦 | SD-FRONTEND-SPEC 本批定義 `BottomNav`（BR §2.1 / §2.2 各 5 項、`nav-bottom-{item}`）並於本次實作；本 SD 只負責「通知」項與徽章。若 SD-FRONTEND-SPEC 本批不定義，則本次只在現有導覽區加「通知」單項（`nav-bottom-notifications`） | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-7 | §7.3 標「擬」的文案（14 處：N-01 內容、N-03 後半、N-08、N-10、N-11、N-12、N-13、N-16、N-19 保母撤回、N-21 保母側、N-28 標題、N-35 內容、N-36 內容、N-47 `ORDER_MEDIATED`（2026-12-24 起內容改 PRD-020 BR-13 字面，只剩標題為擬））| 採 §7.3 擬定文案；使用者核准本 SD 時一併確認（BR-9、PRD CQ-12） | 已決（使用者 2026-12-12 決定：採建議預設值；14 則文案維持本 SD 擬定版本，**SD 核准時再由使用者一起確認**） |
| CQ-8 | 公開別名 `/sitter/:sitterId/profile`（轉址到 `/booking/:sitterId`）是否套用 BR-25 守衛 | 不套用：它不是保母身分頁，而是公開預約頁的舊網址，且位於 `RequireAuth` 之外；套用會讓飼主開分享連結時被問是否切換成保母 | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-9 | 節流參數：Resend 帳號實際速率上限未查證（PRD R-5 寫預設每秒 2 次） | `min-interval` 預設 0.6 秒、可由環境變數覆寫；上線前以 Resend 後台確認上限後調整。附註：建議上線後以 Cloud Logging 觀察 NC1 回應的 `failed` 計數，超過門檻再加告警（推測性，不在本次範圍） | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-10 | 對象未註銷但查不到顯示名稱（飼主帳號名稱為空、保母 DN-1 退回後仍為空）時第一層顯示什麼（PRD 未定） | 顯示「未命名使用者」 | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-11 | SD-ORDER 變更類通知連結 `/orders/{orderId}/modifications/{id}`、SD-FULFILL `CARE_LOG_SUBMITTED` 連結無角色前綴：BR-25 不提示，雙角色帳號以錯誤角色開啟時會看到 API 403 `ROLE_MISMATCH` 錯誤頁 | 本次不改（AC-2.5 情境 4 明定無前綴不提示）；列入 SD-ORDER / SD-FULFILL 後續評估是否改為角色前綴路徑（PRD §9.2 已提） | 已決（使用者 2026-12-12 決定：採建議預設值） |
| CQ-12 | （審查第 1 輪 Q1 / B1）對方顯示名稱查不到時，範本中的名稱（例 PRD-027 BR-2「您已婉拒 {飼主顯示名稱} 的預約」）顯示什麼；目前名稱為空會讓轉移整筆 500 | 退回「飼主」/「保母」（與現行程式相同），例「您已婉拒飼主的預約」；`SITTER_SUSPENDED_OWNER` 維持 SD-TRUST CQ-4「您預約的保母」。CQ-10「未命名使用者」只用在通知中心群組名稱 | 已決（使用者 2026-12-12 決定：採建議預設值）→ §7.2、§7.3 |
| CQ-13 | （審查第 1 輪 Q2 / I1）Resend 429 的 `Retry-After` 是否設上限（極大值會超出 Resend 冪等鍵 24 小時保存期） | 上限 1 小時；收到 429 時本輪停止寄送，同一輪也不重選已處理過的列 | 已決（使用者 2026-12-12 決定：採建議預設值）→ §4.3 |
| CQ-14 | （審查第 1 輪 Q3 / I5）AC-2.8 情境 3 的 E2E 會在正式站呼叫 NC2，刪除全部滿 90 天通知 | NC2 加可選 `?recipientUserId=`（限測試帳號，不符 404），E2E 一律帶參數 | 已決（使用者 2026-12-12 決定：採建議預設值）→ §4.5、§6.5、§10.3 |
| CQ-15 | （審查第 1 輪 Q4，§8.4 N-D3）正式站 NC2 何時恢復 | 維持 PAUSED 到正式上線前 | 已決（使用者 2026-12-12 決定：採建議預設值）→ §8.3、§8.4 N-D3 |
| CQ-16 | （審查第 2 輪 Q5 / R2-I1）Resend 回 409 時，依 PRD-014 D5 / BR-5、baseline CQ-52 直接判失敗，還是當作暫時錯誤重試（後者需先修訂上游） | 依 PRD 直接判失敗（attempts + 1、`email_last_error = HTTP 409`、記 WARN），PRD-014 與 baseline 都不改 | 已決（使用者 2026-12-12 決定）→ §4.3、§7.4、§11 決策 2 |
| CQ-17 | （2026-12-24）PRD-014 CQ-28 / BR-26 / AC-3.8 原要求保留舊 `REFERRAL` Email 值，但 §5.1.2 P2 已在正式站執行（`V20261212_10`，2026-12-19 contract 再執行一次），舊值已被重設為開啟、無從還原；已上線遷移不可修改 | 不補救，維持已部署行為（`REFERRAL` 由 `V20261212_10` 重設為開啟）；`NotificationMigrationIntegrationTest` 不改；PRD-014 BR-26 / AC-3.8 / CQ-28 由主流程改寫對齊 | 已決（使用者決定 2026-12-24） |

## 13. 需同步修訂的文件（本 SD 核准時一併處理）

### 13.1 SD-GLOBAL-SPEC

| # | 修訂內容 | 依據 |
|---|---------|------|
| G-1 | **已完成 2026-12-15**：**刪除 §4.4 過渡契約**（含 4 項待辦），改為一行引用：「通知列表、未讀數、已讀、偏好：見 SD-NOTIFY §6」。待辦 (1) 類型代碼清單 → 本 SD §7.1 / §7.3；(2) 回應格式 → §6.1；(3) `linkUrl` 空字串 → 改 `linkPath` 缺欄；(4) 舊呼叫點 → §13.6 | PRD-014 §9.2；SD-PLAN §0 註記 |
| G-2 | §6.1 新增 Flyway 版號通則：「contract 版號必須大於第一次發布已套用的最大版號；repo 不開 `out-of-order`」（目前只在 SD-TRUST / SD-SUPPLY） | §5.0 |
| G-3 | （建議）`CurrentActor.currentRole()` 移到共用套件，供 SD-NOTIFY 等非訂單模組使用 | §2.4.2 |
| G-4 | §3.6 `OutboundHttpArchTest` 列冊：若 Resend 呼叫拆出新類別，同步列冊 | §8.1 |
| G-5 | §7 變更紀錄 | — |
| G-6 | §3.4「允許的例外」補：通知群組篩選 `GET /api/notifications/groups/{subjectUserId}/items` 的 `subjectUserId` 是操作對象（查詢恆加 `user_id = token`），AU 白名單同步 | 審查 S8 |

### 13.2 SD-FRONTEND-SPEC

| # | 修訂內容 | 依據 |
|---|---------|------|
| F-1 | **已完成 2026-12-15**（依 CQ-6 退路：只實作「通知」一項，其餘 4 項待定，SD-FRONTEND-SPEC §3）：§3 待辦 `BottomNav`：定義保母 / 飼主各 5 項、路由、`nav-bottom-{item}`；「通知」項依本 SD §9.3（CQ-6） | PRD-014 AC-2.6 |
| F-2 | **已完成 2026-12-15**（SD-FRONTEND-SPEC §2.12）：**新增全域規則「角色前綴路由守衛」**（BR-25 為規則出處，規格見本 SD §9.4）：適用範圍、判定、對話框文案與 testid、取消導向、不觸發動態建立 profile、公開別名排除（CQ-8）。本 SD AC-2.5 對應實作引用該節 | PRD-014 BR-25、§9.2 |
| F-3 | **已完成 2026-12-15**（另登記 `role-switch-error`）：§4 testid 規範登記例外：`nav-bottom-*`（全域）、`notification-*`、`preferences-*`（跨角色共用頁）、`role-switch-prompt-*`、`role-switch-guard-loading`（全域）、`btn-role-toggle-unread-dot` | §9.1；審查 S8 |
| F-4 | **已完成 2026-12-15**：§3 目錄：移除 `AppHeader` 鈴鐺描述；新增 `NotificationGroupsPage`、`NotificationDetailPage`、`RoleRouteGuard` | G-1 |
| F-5 | **已完成 2026-12-15**（SD-FRONTEND-SPEC §2.5）：§2.5 新增規則：由 API 回應決定、可能指向任意站內路徑的導頁（目前只有通知點擊）在 `getSafeRedirectTarget` 之後，必須再以 `matchRoutes` 比對 `routes.tsx` 的已知路由，不匹配 → fallback（通知為 `/{role}/notifications`） | BR-17；審查 I4（X7） |

### 13.3 SD-ORDER

> 本節 O-1 ~ O-4、O-7 **必須與 SD-NOTIFY 同一次發布（第一次發布）**（跨 SD 檢查 X1、X3、X5）：`enqueue` 新契約（範本比對 `mandatory`、`NotificationParams` 拒收裸數字、`relatedOrderId` 需帶 `subjectUserId`）上線後，漏改的呼叫點在執行期才 500、該轉移整筆回滾。SD-ORDER 以核准後修訂處理。

| # | 修訂內容 | 依據 |
|---|---------|------|
| O-1 | **已完成 2026-12-15**：§2.3.3 / §2.4.2 `NotificationCommand` 改為本 SD §2.4.1 新簽名（加 `subjectUserId`、`category` 必填、`NotificationParams`）；`mandatory` 清單補「ADMIN 調解作廢補款」 | §2.4.1；baseline CQ-73 |
| O-2 | **已完成 2026-12-15**：`OrderNotifier` 集中補 `subjectUserId`：收件 OWNER → `order.sitterId`，SITTER → `order.ownerId`；`category = ORDER_AFFAIR` | BR-12 |
| O-3 | **已完成 2026-12-15**：§7.2 參數調整：金額改 `NotificationParams.money`、時間 / 日期傳型別值（不再預先格式化字串）；`NEW_BOOKING_REQUEST` 必傳 `ownerName` 鍵，值可為 null（範本退回「飼主」，CQ-12；審查 R2-S2）；`PAYMENT_PROOF_SUBMITTED` / `PAYMENT_REJECTED` 新增 `proofLabel`（付款 / 補款 / 退款）；`MODIFICATION_WITHDRAWN` 改帶 `initiatorLabel`（取代 `initiatedBy`）；`PAYMENT_REMINDER` 帶 `dueAt`、`amount`；`PAYMENT_EXPIRED`、`MODIFICATION_ACCEPTED_SUPPLEMENT` 帶 `dueAt`（及 `amount`）；名稱類參數（`ownerName`）可為 null，由範本退回（CQ-12）；不再傳範本未引用的 `orderId`（審查 S10）。涉及呼叫點：`OrderNotifier`、`OrderCancelService`、`ModificationService`、`AdminOrderService` 等所有 `OrderNotifier` 呼叫者（X3） | §7.3 |
| O-4 | **已完成 2026-12-15**：**§7.2 N-28 `SUPPLEMENT_VOIDED_BY_ADMIN` 的 `mandatory` 改 ✓**（不可關閉）；程式 `AdminOrderService.java:320` 現傳 `false`，同批改為 `true`，否則 `enqueue` 範本比對拋例外、E29 調解作廢補款 500（X1） | PRD-014 BR-4、PRD CQ-14、baseline CQ-73 |
| O-5 | **已完成 2026-12-15**：§7.2「範本由 SD-NOTIFY 擬定」改為「見 SD-NOTIFY §7.3」；「Email 依偏好」措辭對齊 | BR-9 |
| O-6 | **已完成 2026-12-15**：§5.1.1a 改為引用 SD-NOTIFY §5；§8.1 C11 列改引用 SD-NOTIFY NC1（`?orderId=` 雙方皆測試帳號才處理，修正 G-15）；§8.3 D5 表 `notification-cleanup` 名稱與狀態依 N-D3 | §4.3、§8.3 |
| O-7 | **已完成 2026-12-15**：§8.4.1 SD-NOTIFY 列改為「已由 SD-NOTIFY 正式定義」；§10.4 `inspect.notifications` 欄位改 §2.4.3、`emailStatus` 值域改 §3.2；`sitter-setup` / `owner-setup` `emailPreferences` 改呼叫 `NotificationTestSupport`、400 欄位 `emailPreferences.{類別}`；cleanup 改呼叫 `NotificationTestSupport.purgeForUsers`（含 `subject_user_id`） | §6.6 |
| O-8 | **已完成 2026-12-15**：`InternalOrderCronController` 移除 C11 方法（改由 `InternalNotifyCronController`） | §6.1 |

### 13.4 SD-FULFILL

| # | 修訂內容 | 依據 |
|---|---------|------|
| U-1 | **已完成 2026-12-15**：`FulfillNotifier` 補 `subjectUserId`（收件者的訂單另一方）與 `category`；`serviceDate` 傳 `LocalDate`、`careLogDeadlineAt` 傳 `OffsetDateTime`（不再預先格式化）；`visits` 由 `List<Map>` 改為 `List<NotificationParams>`；不再傳範本未引用的 `orderId` / `visitId`（審查 S10、X3）。**必須與 SD-NOTIFY 同一次發布（第一次發布）** | §2.4.1 |
| U-2 | **已完成 2026-12-15**：§7.2「偏好關閉者 = 無投遞」改為「投遞狀態 = 不寄送（偏好）`SKIPPED_PREFERENCE`」；「`SERVICE_RECORD` 偏好列去留交 SD-NOTIFY」改為「依 SD-NOTIFY §5.1.2（BR-26）」；§7.2 前端類型標籤段改引用 SD-NOTIFY §6.3 | PRD-014 §9.2 |
| U-3 | **已完成 2026-12-15**：§12 CQ-9 註記已由 SD-NOTIFY 決定 | — |

### 13.5 SD-TRUST

| # | 修訂內容 | 依據 |
|---|---------|------|
| T-1 | **已完成 2026-12-15**：§7.2 `SITTER_SUSPENDED_OWNER` 補 `subjectUserId = sitterId`（關聯訂單維持空）；`KycNotifier` 改用新 `NotificationCommand`。**必須與 SD-NOTIFY 同一次發布（第一次發布）**（X3） | PRD CQ-20、BR-12 |
| T-2 | **已完成 2026-12-15**：§7.2 範本定義改為「種子資料見 SD-NOTIFY §7.3 第 3 組」；§14 SD-NOTIFY 列與 CQ-2 改「已由 SD-NOTIFY 接手」（`category`、5 個範本、`findByIds`、NC1 `?recipientUserId=`） | SD-TRUST CQ-2 |
| T-3 | **已完成 2026-12-15**：§9.1 `/sitter/kyc` 列「非 SITTER 直接開啟：沿用 RequireRole 導回」補：雙角色帳號以 OWNER 開啟時先出現 BR-25 切換提示 | BR-25 |
| T-4 | **已完成 2026-12-15**：§10.2 / §14 測試資料、TS-017、TS-JOURNEY-05：`emailPreferences` 400 欄位名由 `field=body` 改 `emailPreferences.ACCOUNT_AUTH`；`NotificationEmailDispatchScopeIntegrationTest` 移交本 SD；CQ-2 改已決（同 T-2）。**必須與 SD-NOTIFY 同一次發布（第一次發布）**：test-data 錯誤欄位名隨後端改變，TS-017 斷言同批改（X4） | §6.6 |
| T-5 | **已完成 2026-12-12**（核准後措辭修訂，狀態維持 Approved）：§5.3 補「contract 檔在第一次發布前放 `db/pending/V20261212_40__trust_kyc_contract.sql.next`，第二次發布時移回 `db/migration`」（比照 SD-SUPPLY §5.2） | 跨 SD Y2 |

### 13.6 SD-SUPPLY 與未重建模組（過渡改寫）

| # | 檔案 | 現況 | 處置 |
|---|------|------|------|
| S-1 | SD-SUPPLY（PRD-025 增補時） | 收款帳號通知未實作 | **已登記 2026-12-15**（SD-SUPPLY §7；實作待 PRD-025 增補）：採用 `PAYOUT_ACCOUNT_SET` / `PAYOUT_ACCOUNT_CHANGED`（或另定代碼並以新遷移改範本）、`ACCOUNT_AUTH`、`mandatory`、`subjectUserId = null`、`linkPath = /sitter/payment-settings`；參數只傳遮蔽字串 |
| M-1 | `CareNoteService.java:93、258` | `sendNotification(ownerId, "記事本已更新")`，try-catch 吞例外 | **已完成 2026-12-15**（程式已照改）：改 `enqueue(CARE_NOTE_UPDATED, OWNER, subject = sitterId, SERVICE_RECORD, link = /care-notes/view/{sitterId}/{ownerId})`，移除 try-catch（CQ-5） |
| M-2 | `CareMediaService.java:78、123` | 同上（上傳 / 移除）；`deleteMedia` 現況順序為刪 DB 列 → 稽核 → **交易內刪 GCS** → 通知 | **已完成 2026-12-15**（程式已照改）：`CARE_MEDIA_UPLOADED` / `CARE_MEDIA_REMOVED`，同上。`deleteMedia` 改為：交易內（刪 DB 列、稽核、`enqueue`）→ **提交後**在交易外刪 GCS 物件（拆成協調者 + `@Transactional` 方法，比照 SD-ORDER E11 的交易外 I/O；GCS 刪除失敗記 **ERROR** 並帶 `objectKey`（GLOBAL §2.9 允許記物件鍵，不記簽名網址），留孤兒物件，不影響一致性；孤兒清除為 SD-CARE 待辦 C-1，審查 R2-S5）。理由：`enqueue` 不吞例外後，若 GCS 先刪、交易再回滾，會留下指向不存在物件的媒體列（審查 I8、X8）。`uploadMedia` 已有外層 catch 補刪 GCS，順序不變 |
| M-3 | `TrustCircleService.java:79、101` | `createNotification(..., "REFERRAL", null, "SITTER")`，無連結 | **已完成 2026-12-15**（程式已照改）：`TRUST_CIRCLE_INVITED` / `TRUST_CIRCLE_ACCEPTED`，SITTER，subject = 對方保母，`link = /sitter/trust-circle` |
| M-4 | `ReferralService.java:139、146` | `createNotification`，飼主那則 `role_target = "CLIENT"` | **已完成 2026-12-15**（程式已照改）：`REFERRAL_RECOMMENDED`（OWNER，subject = 推薦人保母，`link = /booking/{recommendedSitterId}`）、`REFERRAL_RECEIVED`（SITTER，subject = 推薦人保母，`link = /sitter/trust-circle`） |
| M-5 | `NotificationListener.onMediaExpiryWarning`（`@Async` AFTER_COMMIT）、`MediaExpiryWarningEvent`、`MediaExpiryWarningBatchProcessor.java:27` | 交易後非同步寫通知，不走 outbox | **已完成 2026-12-15**（程式已照改）：刪除 listener 與事件；`processWarning` 交易內直接 `enqueue(MEDIA_EXPIRY_WARNING, OWNER, subject = sitterId, SERVICE_RECORD, link = /owner/orders/{orderId})`（需 `MediaExpiryView` 帶 `sitterId`） |
| M-6 | `NotificationService.createNotification` / `sendNotification`、`NotificationPreferenceDefaults`、`NotificationTemplates`（程式內範本） | 舊 API | **已完成 2026-12-15**（程式已照改）：刪除（M-1 ~ M-5 完成後無呼叫者） |
| M-7 | `EmailService.deliver` | 回傳 int、key 空白回 0 | **已完成 2026-12-15**（程式已照改）：回傳 `EmailDeliveryResult`（含 `Retry-After`）；`app.email.mode`（§8.1） |
| M-8 | `NotificationEmailDispatcher` | 無搶單、4xx 全失敗、HTML 未轉義、`orderId` 任一方測試即處理 | **已完成 2026-12-15**（程式已照改）：依 §4.3 / §4.4 重寫 |
| M-9 | `E2eJourneyDataCleanupService.java:101、123、124` | 直寫 `notifications` / `notification_preferences` | **已完成 2026-12-15**（程式已照改）：改呼叫 `NotificationTestSupport.purgeForUsers`（`related_order_id` 那句保留在訂單段，另補 `subject_user_id`） |
| M-10 | `E2eTestSetupService.java:276–282` | 直寫偏好、寫 `enable_in_app` / `is_deleted` | **已完成 2026-12-15**（程式已照改）：改呼叫 `NotificationTestSupport.setEmailPreferences` |
| M-11 | `LocalCronSimulator` | 未呼叫 C11 | **已完成 2026-12-15**（程式已照改）：加入 NC1 |

### 13.7 SD-IDENTITY（未撰寫）待辦

| # | 內容 | 依據 |
|---|------|------|
| I-1 | `AccountRoleQuery.profileRoles`（§2.4.2）正式實作取代過渡版 | §2.4.2、CQ-3 |
| I-2 | **Resend 帳號速率上限由 NC1 與 OTP / 忘記密碼 `sendEmail` 共用**（PRD-014 R-5 預設每秒 2 次；NC1 以 0.6 秒間隔約用掉 1.67 次 / 秒，推測性、未實測）：SD-IDENTITY 撰寫時定義 `sendEmail` 收到 429 的處理（重試或回錯），或與本 SD 協調調高 NC1 `min-interval`（CQ-9 可覆寫） | 跨 SD 檢查 X9 |

### 13.8 SD-CARE（未撰寫）待辦

| # | 內容 | 依據 |
|---|------|------|
| C-1 | **照護媒體孤兒物件清除**：`CareMediaService.deleteMedia` 改為提交後刪 GCS（M-2、決策 20），刪除失敗或程序在提交與刪除之間結束會在 `care_media/` 留下孤兒物件，該前綴排除在 lifecycle 之外（GLOBAL §4.1），會永久留存。SD-CARE 重建時補清除排程（比照 SD-ORDER C10、SD-TRUST KC2：列前綴、年齡門檻、比對 `care_media` 引用後刪除）；在此之前為**已知缺口**，以 M-2 的 ERROR log（含 `objectKey`）人工追查 | 審查 R2-S5、跨 SD Y3 |
| C-2 | §7.3 第 5 組 `CARE_NOTE_UPDATED`、`CARE_MEDIA_UPLOADED`、`CARE_MEDIA_REMOVED`、`MEDIA_EXPIRY_WARNING` 為過渡範本，PRD-021 / PRD-013 核准後重新定義 | CQ-5、跨 SD X8 |

### 13.9 其他文件

| 文件 | 修訂內容 |
|------|---------|
| `docs/sd/00-SD-PLAN.md` | 「移除過渡契約註記」**已完成 2026-12-15**（改為已接手註記）；§0 SD-NOTIFY 狀態（本次已改為 Draft）；核准後改 Approved，SD-014 改 Superseded；移除「SD-NOTIFY 待接手的過渡契約」註記（已完成 2026-12-15） |
| `docs/sd/SD-ERD.md` | 本次已同步（§1 關聯圖、§2.9；§2.3 TRUST / SUPPLY contract 新版號）；核准後移除「Draft」註記（已完成 2026-12-15） |
| SD-TRUST、SD-SUPPLY 版號 | **已完成 2026-12-12**（核准後修訂，狀態維持 Approved，CQ-4）：SD-TRUST §5.1 版號說明與規則、§5.1.1 位置 (2)、§5.3、T-D1、`KycMigrationIntegrationTest`、決策 21、CQ-8、CQ-9、§14；SD-SUPPLY §5.1、§5.2、§8.3 發布說明、`SupplyMigrationIntegrationTest`、R-9。程式：pending 檔 git mv、檔頭版號、`SupplyMigrationIntegrationTest` 路徑、`Profile.java` 註解、`db/ops/kyc_standings_resync.sql` 註解 |
| `docs/sd/SD-014-notification-center.md` | 本 SD 核准後狀態改 `Superseded`（由使用者）（已完成 2026-12-12） |
| TS-014 | 依 PRD-014 與本 SD 重寫（§10.3、§10.4）；**本 SD 核准前或同時完成**，回頭核對 §9.1 testid 與 §10.3（審查 S12：本輪未處理，TS 由 ts-skill 另行撰寫，不在 SD 修訂範圍） |
| TS-017、TS-JOURNEY-05 | **已完成**（TS-017 §0 已改 `field=emailPreferences.{類別}` 與 `N1`；TS-JOURNEY-05 無 `field=body` 斷言，2026-12-15 核對）：`emailPreferences` 400 欄位名；KT1 `notifications[]` 欄位增加 |
| `docs/api/openapi.json` | 重新產生（已完成 2026-12-15，b4f54e2） |
| README | **已完成 2026-12-15**：排程表（§8.4 N-D8：NC2 註明恢復時改 `11 2 * * *` Asia/Taipei、補 NC1 列）；模組狀態表新增 SD-NOTIFY 列（已實作、未部署） |
| PRD-001（Draft） | PRD-001 改寫時納入 BR-25 切換提示與 `otherRoleAvailable`（PRD-014 §9.2 已列） |

### 13.10 PRD-010 / 012 / 020 核准回寫待辦（2026-12-24）

| # | 內容 | 狀態 | 依據 |
|---|------|------|------|
| N-0 | `ORDER_MEDIATED` 範本改 PRD-020 BR-13 字面、`TRUST_CIRCLE_INVITED` 改 `ACTIVE`（§5.4 `V20261224_10`）；SD-ORDER M35 同一次發布 | 本次設計完成 | PRD-020 §9.2、PRD-010 §9.2 |
| N-1 | `REFERRAL_RECOMMENDED` 範本改寫：參數由單一 `recommendedName` 改為清單（暫名 `sitters`，每項 DN-1 名稱，可空退回「保母」），`referrerName`、`message` 維持可空；一次轉介 1 則、`linkPath = /owner/referrals/{referralId}`、`subjectUserId` = 原保母；`NotificationListenerLinkTest` 需能在 `routes.tsx` 找到 `/owner/referrals/:referralId`。**Email 呈現已決**：沿用 §4.4 現行「一段內文 + 一個連結」版型，不改版型：內文以純文字列出被推薦保母名稱（不列各自的預約網址），唯一連結指向 `/owner/referrals/{referralId}`（使用者稱「查看轉介」），飼主在轉介明細頁點各保母的預約連結。連結文字維持 §4.4 版型常數「前往查看」，不改版型（使用者決定 2026-12-24） | 已決（使用者決定 2026-12-24）：Email 版型不改；範本參數清單化與範本列更新遷移仍隨 SD-TRUST 下一輪轉介改寫同批（程式與範本參數須一起發布） | PRD-010 BR-13、BR-24；§4.4 |
| N-2 | 停用 `TRUST_CIRCLE_ACCEPTED`、`REFERRAL_RECEIVED`：先由 SD-TRUST 改寫的程式停止 `enqueue` 這兩型（M-3、M-4 呼叫點），部署並確認舊 revision 無流量後，下一次發布以新遷移 `DELETE FROM notification_templates WHERE type IN (…)`。順序不可顛倒：範本列先刪會讓舊程式的接受邀請 / 轉介 `NotificationTemplateMissingException` → 500（§2.4.1）。已寫入的通知列不受影響（`type` 無 FK，§11 決策 8） | **待設計（/sd 下一輪）**，遷移版號隨 SD-TRUST 發布決定 | PRD-010 BR-13、BR-14 |
| N-3 | `REFERRAL` 類別開放於偏好頁與 API（PRD-014 BR-18、EX-10、AC-3.1、AC-3.7、CQ-27 已回寫，PRD-014 Approved 2026-12-25）：NA7 回三類、NA8 接受 `REFERRAL`、`/preferences` 加「信任圈與轉介」開關（§6.3 NA7 / NA8、§9.1、§1.3）。不需遷移：`notification_templates`、`notifications.category` 的值域本就含 `REFERRAL`，偏好表無 category 值域約束。既有資料依已部署行為：P2 已把舊 `REFERRAL` 列重設為開啟，與 PRD-014 BR-26 / AC-3.8（2026-12-24 修訂）一致（CQ-17） | 已實作（2026-12-25，SD-ORDER M35 同批） | PRD-010 §9.2；PRD-014 BR-18、BR-26、CQ-27、CQ-28 |
| N-4 | ADMIN 人工設定訂閱的保母通知範本（PRD-012 主流程 D.6 草擬文案「平台已將你的方案調整為 {等級}，有效至 {到期日}」與 FREE 版「平台已將你的方案調整為免費方案」，`ACCOUNT_AUTH`、`mandatory`）：PRD-012 仍 Draft，依專案規則下游只能依 Approved 上游，本 SD 不建範本 | **待上游**（使用者決定 2026-12-24：維持待辦）：PRD-012 核准、baseline §3.6 與 PRD-014 §4.4 回寫後，由 SD-BILLING 以新遷移加入（範本列屬本 SD 擁有，代碼與參數由 SD-BILLING 定） | PRD-012 D.6（Draft）；`_prd-cross-check.md` 第 2 輪 R2-6 |
| N-5 | TS-014 同步：NP-01「只有兩個開關」改為三個開關（含 `preferences-toggle-referral-email` 與 `preferences-referral-note` 說明文字），補 AC-3.7 `REFERRAL` 情境（關閉後收到 N-48 → 站內 1 則、`SKIPPED_PREFERENCE`）；與 N-3 前端同批（由 `/ts` 處理） | 部分完成：NP-01 三個開關已同步（2026-12-25）；AC-3.7 `REFERRAL` 情境待 `/ts` 補（後端已有 `NotificationPreferenceIntegrationTest::referralToggle`） | 審查第 5 輪 N5-2 |

## 14. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-25 | 狀態標籤同步（非設計變更，狀態維持 Approved）：表頭與 §13.10 N-3 的 PRD-014 / 020 / 010 改 Approved 2026-12-25；N-3 標已實作、N-5 標 NP-01 已同步 | SD-ORDER M35 實作審查 `reports/code-review/SD-ORDER-M35.md` |
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | 審查第 6 輪修正（狀態維持 In Review）：N6-1 表頭 PRD-020 改 In Review，核准前提加 PRD-020 | `docs/reviews/SD-NOTIFY.review.md` 第 6 輪；`_sd-cross-check.md` Z11 |
| 2026-12-24 | 審查第 5 輪修正（狀態維持 In Review）：B1 表頭 PRD-014、PRD-010 改為 In Review（待重新核准）並註明本 SD 須在其後核准；N5-1 §7.1 標題改 N-01 ~ N-49，`TRUST_CIRCLE_INVITED` 拆為 N-48 列、ADMIN 訂閱通知標 N-49；N5-2 §13.10 新增 N-5（TS-014 NP-01 與 AC-3.7 `REFERRAL` 情境）；N5-3 §1.3 AC-3.8 與 N-3 刪除過時的「落差」說明，改為與 PRD-014 修訂一致；N5-4 N-44 改為「事件已定、範本與程式待 SD-TRUST」（`lifecycle` 維持 `TRANSITIONAL`），N-48 註明 `ACTIVE` 只代表文案；N5-5 §5.4 補 `SET lock_timeout`。本 SD 所有 CQ 皆已決 | `docs/reviews/SD-NOTIFY.review.md` 第 5 輪 |
| 2026-12-24 | 使用者決定（狀態維持 In Review）：CQ-17 已決（不補救，維持 `V20261212_10` 已部署的 `REFERRAL` 重設為開啟，`NotificationMigrationIntegrationTest` 不改）；§13.10 N-1 連結文字維持版型常數「前往查看」、不改版型，附註關閉；N-3 與 §1.3 AC-3.8 註記同步 | 使用者決定 2026-12-24 |
| 2026-12-24 | 使用者決定與 PRD-014 回寫（狀態維持 In Review）：§13.10 N-1 已決（Email 沿用一個連結版型，內文純文字列被推薦保母名稱，連結 `/owner/referrals/{referralId}`）；N-3 改為本次設計完成：§6.3 NA7 回 `ORDER_AFFAIR` / `REFERRAL` / `ACCOUNT_AUTH` 三類、NA8 接受 `REFERRAL`，§9.1 偏好頁加 `preferences-toggle-referral-email`、`preferences-referral-note`，§1.3 AC-3.1 / 3.7 / 3.8 測試同步；新增 CQ-17（CQ-28 保留舊值與已執行的 P2 衝突）；N-4 維持待 PRD-012 核准 | 使用者決定 2026-12-24；PRD-014 BR-18、CQ-27、CQ-28 回寫（`docs/sa/fr/PRD-014-notification-center.md`） |
| 2026-12-24 | 狀態 Approved → In Review（範本內容與新遷移屬規格變更）：表頭涵蓋 PRD 註記 PRD-020 / PRD-010；§7.1 N-44 `REFERRAL_RECOMMENDED` 改正式、`REFERRAL_RECEIVED` 停用，N-47 `ORDER_MEDIATED` 改正式，過渡列 `TRUST_CIRCLE_INVITED` 改正式、`TRUST_CIRCLE_ACCEPTED` 停用，新增 ADMIN 訂閱設定待 PRD-012 列；§7.3 `ORDER_MEDIATED` 內容改 PRD-020 BR-13 字面（`outcomeLabel` 可空區段）並 `ACTIVE`，第 5 組四列加註；新增 §5.4 `V20261224_10__notify_templates_prd020_010.sql`（兩列 UPDATE，相容前一版程式）；新增 §13.10 待辦 N-0~N-4（轉介範本與 Email 多連結、停用事件刪除順序、`REFERRAL` 偏好開放、ADMIN 訂閱範本） | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫（`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1） |
| 2026-12-19 | 第二次發布（狀態維持 Approved）：contract `V20261212_20__notify_contract.sql` 由 `db/pending/*.sql.next` 移入 `db/migration`，與 SD-SUPPLY `_30`、SD-TRUST `_40` 同批；部署前唯讀預檢（N-D2）2026-12-19 於正式站執行，c0 expand 已套 / contract 未套，c01–c14 全為 0；舊 revision 無流量（100% 在最新 revision） | 第二次發布 |
| 2026-12-16 | 通知中心對象名稱改依對象實際角色（狀態不變）：§2.4 `UserDisplayQuery` 列、§6.3 NA1 查詢 (5) 與名稱規則、NA2 名稱、§7.1 審查 S9 改為已處理、§7.3 過渡範本參數說明。新增 `NotificationSubjectRole`（收件角色 + `type` 判定對象角色）；對象為保母時改走 `sitterDisplayNames`（原本 SITTER 模式一律 `ownerDisplayNames`，保母對象只會顯示帳號名稱），查無退「保母」、飼主查無退「飼主」，取代 CQ-10 在群組名稱的「未命名使用者」；雙角色以群組最新一則通知情境為準；名稱查詢依角色各批次 1 次，無 N+1。`TrustCircleService`、`ReferralService` 範本中的保母名稱由 `users.full_name` 改走 `sitterDisplayNames`。同日曾改為「只用公開名稱、隱藏 / 查無不退回帳號名稱」，使用者 2026-12-16 改決定撤回，**維持 SD-SUPPLY DN-1**，僅保留依對象角色選查法 | 使用者 2026-12-16 決定、2026-12-16 改決定（/code-review 指出 SITTER 模式一律 `ownerDisplayNames`） |
| 2026-12-15 | 核准後同批文件回寫（狀態維持 Approved）：§4.3 寄送前重驗補防禦性處理（查無帳號 → `SKIPPED_ACCOUNT_CLOSED`、Email 為 null → `SUPPRESSED_TEST`，照 `NotificationEmailDispatcher.processBatch` 實況）；§13.3 O-1 ~ O-8、§13.4 U-1 ~ U-3、§13.5 T-1 ~ T-4、§13.6 M-1 ~ M-11 標註已完成、S-1 標註已登記（SD-SUPPLY §7），§13.9 00-SD-PLAN、TS-017 / TS-JOURNEY-05、README 列標註已完成 | 實作審查 `reports/code-review/SD-NOTIFY-impl-review.md` #2、#7 |
| 2026-12-15 | 核准後實作細節回寫（狀態維持 Approved），只改 §9 與 §13：§9.1 補 testid（頁面容器 `notification-groups-page`、`notification-detail-page`、`preferences-page`；`notification-groups-read-all-error`、`notification-detail-action-error`、`notification-detail-btn-retry`、`preferences-btn-retry`、`role-switch-error`、`btn-go-account-settings`），`/preferences` 入口改為 `/demo` 的 `btn-go-preferences`，`btn-go-notifications` 依角色連 `/{role}/notifications`；寫入使用者已同意的 6 項前端決定：(1) `btn-role-toggle-unread-dot` 掛在切到另一角色的按鈕（保母 → `btn-role-toggle`、飼主 → `btn-role-switch-sitter`，§9.3）；(2) NA4 `retry: false`、靠 60 秒輪詢補回（§9.3、§9.4）；(3)「全部已讀」未讀 0 時不停用（§9.2）；(4) 點已讀通知仍呼叫 NA5（§9.2）；(5) 偏好 / 帳號設定入口暫放 `/demo`（§9.1）；(6) NA4 回舊格式視為 0 / false（§9.3、§9.4）；§9.4 守衛切換失敗導向與 `role-switch-error`；§13.1 G-1、§13.2 F-1 ~ F-5 標註已完成 | SD-NOTIFY 實作回寫，使用者已同意的前端決定 |
| 2026-12-15 | code review 修正回寫（狀態不變）：§4.3 同輪不重搶改為 `(created_at, id)` 游標（取代記憶體 id 集合 `NOT IN`）、搶單排序改 `created_at, id`；時間預算改為每批搶單前也檢查 | /code-review high |
| 2026-12-15 | 實作細節回寫（狀態不變）：建構檢查例外改 `InvalidNotificationException`（避開全域 `IllegalArgumentException` → 400）；NA1 查詢次數改寫為實際句數（使用者 2026-12-15 接受）；§8.2 補 `email.connect-timeout`、`app.email.mode`、`app.email.resend-endpoint`、`NotifySettings`；NT2 補 `linkPath` / `subjectUserId` 400 與 flush；§10.2 註明 `splitSqlScript` 存取方式 | /dev SD-NOTIFY 後端實作 |
| 2026-12-12 | 使用者核准，狀態 → Approved；CQ-7 的 14 則擬定文案（§7.3）一併由使用者確認 | 使用者 2026-12-12 核准 |
| 2026-12-12 | 建立（Draft）：依 Approved PRD-014（24 條 AC）設計 outbox 投遞欄位與對象使用者、`notification_templates`（59 列種子）、偏好只剩 Email 與 BR-26 轉換、expand `V20261212_10` / contract `V20261212_20`、NA1–NA8、NC1–NC2、NT1–NT3、`enqueue` 新契約、NC1 搶單 / 退避 / 節流 / 轉義、前端兩層通知中心與 BR-25 守衛規格；接手 SD-GLOBAL-SPEC §4.4 與 SD-TRUST CQ-2；CQ-1~11 待使用者決定 | PRD-014 核准（使用者 2026-12-12） |
| 2026-12-12 | 核准後修訂（審查 R4-S1 / R4-S2），狀態維持 Approved：§5.2 contract 第 0 段順序改為 `... R5 → R7 → R6`，§5.1.1 R6 註記改「R1、R7 之後」；§10.2 與 N-D2 寫明遷移 IT 以 `splitSqlScript` 拆句、在唯讀交易內以 `JdbcTemplate` 逐句執行預檢檔並斷言計數；預檢檔檔頭同步 | 審查第 4 輪（`docs/reviews/SD-NOTIFY.review.md`） |
| 2026-12-12 | 第 3 輪審查修訂（`docs/reviews/SD-NOTIFY.review.md` 第 3 輪），狀態 Needs Clarification → In Review。R3-I1：新增 R8（對象等於收件者 → 設 NULL，排在 R2 前）、R9（有類型但 `NOT_APPLICABLE` → `SKIPPED_PREFERENCE`，理由見 §5.1.1），§5.2 第 0 段寫明規則順序，預檢補 c10，檔頭與 N-D2 改為「每項都有對應規則」，遷移 IT 補樣本與可重跑。R3-S1：預檢與 §5.2 / N-D2 寫明「expand 後、contract 前」，加 c0 前置檢查。R3-S2：預檢以 `BEGIN READ ONLY` / `ROLLBACK` 包住。R3-S3：檔頭補 c11–c13（R1、P1、P2），c7 與 c2 / c3 重疊改以 c14 去重。R3-S4：搶單改 CTE 取舊 token。R3-S5：§7.4 兩列合併。R3-S6：409 測試移到 AC-1.5 | 審查第 3 輪 |
| 2026-12-12 | 第 2 輪審查修訂（`docs/reviews/SD-NOTIFY.review.md` 第 2 輪、`_sd-cross-check.md` SD-NOTIFY 第 2 輪），狀態 Needs Clarification → In Review。CQ-16 已決（使用者 2026-12-12 決定）。R2-I1：撤回 409 視為暫時錯誤，改依 PRD D5 / BR-5 直接 `FAILED`（attempts + 1、`HTTP 409`、WARN），§4.3、§7.4、決策 2、N-D1、測試同步。R2-I2：拿掉「租約連續兩次過期即 `FAILED`」，租約過期改算一次逾時（attempts + 1、退避、滿 5 次 `FAILED`）。R2-S1 分類字串補 `LEASE_EXPIRED`；R2-S2 O-3 措辭；R2-S3 種子換行以 `E'...'` 寫入；R2-S4 Vitest 描述；R2-S5 決策 20 註明偏離 GLOBAL §4.3、刪除失敗記 ERROR 帶 `objectKey`、新增 §13.8 SD-CARE 待辦（併 Y3）；R2-S6 預檢 SQL 寫成 `db/ops/notify_contract_precheck.sql`；R2-S7 §13.3 引用段移到表格前；R2-S8 兩個原生 SQL 插入通知的測試列入改寫；R2-S9 AC-1.3 CR / LF 放名稱中間。Y2：SD-TRUST §5.3 補 contract 放置規則（T-5）。原 §13.8 其他文件改為 §13.9 | 審查第 2 輪；使用者 2026-12-12 決定（CQ-16） |
| 2026-12-12 | 第 1 輪審查修訂（`docs/reviews/SD-NOTIFY.review.md`、`docs/reviews/_sd-cross-check.md`），狀態 Needs Clarification → In Review。CQ-12~15 已決（使用者 2026-12-12 決定）。B1：jmustache 改 `strictSections(false)` + `emptyStringIsFalse(true)`，名稱一律區段寫法並退回「飼主」/「保母」，§7.3 參數逐列標必填 / 可空，`NotificationParams` 空白字串視為未提供。I1 / CQ-13：429 本輪停止、同輪不重搶、`Retry-After` 上限 1 小時。I2：Resend 409 保守視為暫時錯誤（未線上查證），決策 2 補冪等限制，N-D1 補唯讀查詢。I3：搶單 `FOR UPDATE OF n`、`NOT EXISTS` 排除。I4：通知導向加已知路由比對（§9.2、F-5、決策 18）。I5 / CQ-14：NC2 `?recipientUserId=`。I6：NOTIFY contract 第一次發布放 `db/pending/*.next`。I7：R2 改用收件者判定、R4 擴大、R5 雙向、新增 R6（`link_url`）/ R7（`role_target` 異常值），N-D2 唯讀預檢。I8：`CareMediaService.deleteMedia` 提交後才刪 GCS（M-2、決策 20）。I9：§10.4 補 3 列。I10：N-D0 / N-D7 補 SUPPLY / TRUST contract。S1~S8、S10、S11、S13 處理；S9 不處理（理由見 §7.1 末）；S12 屬 TS 撰寫（§13.8）。跨 SD：X1、X3、X4 於 §13.3 / §13.4 / §13.5 註明同批發布，U-1 補 `visits`，G-6，X9 列 §13.7 SD-IDENTITY 待辦 | 審查第 1 輪；使用者 2026-12-12 決定（CQ-12~15） |
| 2026-12-12 | CQ-1~3、CQ-5~11 已決（採建議預設值；CQ-7 文案於 SD 核准時再確認）；CQ-4 改採「改號、不等 TRUST / SUPPLY」：§5.0 改寫（第二次發布三支 contract `V20261212_20` → `_30` → `_40` 與相依檢查）、§8.4 N-D1 / N-D2 改寫、N-D0 改為本機唯讀 `pg_dump` 備份（建議）；正文移除待決說法；狀態維持 Draft | 使用者 2026-12-12 決定 |
