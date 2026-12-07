# SD-TRUST: 信任風控設計文件（保母實名認證與停權）

| 項目 | 內容 |
|------|------|
| 狀態 | Draft |
| 建立日期 | 2026-12-07 |
| 涵蓋 PRD | PRD-017（Approved 2026-12-07）。`00-SD-PLAN.md` §0 另列 PRD-010（信任圈 / 轉介）、PRD-020（ADMIN 後台）歸本 SD，兩者仍 Draft，核准後再併入本文件；本版只設計 PRD-017 |
| 擁有的 Table | `kyc_standings`（新，保母認證狀態，每位保母至多一列）、`kyc_records`（既有，改造）、`kyc_audit_logs`（新，KYC 稽核，append-only）。其他 SD 只能經本 SD 的 Service（§2.3）讀取 |
| 依賴的 SD | SD-ORDER（新增 `OrderQueryService.findOwnerIdsWithUnfinishedOrders`，CQ-1）；SD-NOTIFY（`NotificationService.enqueue()` 加 `category`、5 個類型範本、`NotificationQueryForTest.findByIds`，CQ-2）；SD-IDENTITY（未撰寫：`SitterProfileQuery.exists`、`AccountQuery.findSummaries`、帳號註銷時呼叫本 SD 的 `KycAccountLifecycle.onAccountClosed`、KT3，CQ-10）；SD-SUPPLY（撰寫中：`PublicProfileQuery.findDisplayName`）；SD-GLOBAL-SPEC（冪等 §2.4、實體基底 §2.5、例外對映 §2.6、空白與字數 §2.7、分頁 §2.8、內部端點 §3.7、稽核 §4.3） |
| 遵守 | `SD-GLOBAL-SPEC.md`、`SD-FRONTEND-SPEC.md`、`docs/sa/00-DOMAIN-BASELINE.md`（下稱 baseline；§3.6 CQ-73 已於 2026-12-07 修訂含保母 KYC 通知）、`SD-ORDER.md`（判斷順序代號 G1–G7 沿用其 §6.1） |
| 取代 | SD-017（本 SD 核准後由使用者改 `Superseded`）；SD-010、SD-020 待 PRD-010 / 020 併入時再處理 |

> 共用概念（角色、SaaS 方案與「只擋新生意」、訂單狀態、錯誤碼與判斷順序、時間規則）一律引用 baseline，本文件不重新定義。保母認證狀態值與轉移以 PRD-017 §5 為準。
> 禁止貼實作程式碼；類別只寫名稱與一句責任。DDL 為契約的一部分，照寫。
> 程式碼只當現況證據（2026-12-07 讀取）；與 PRD 衝突處一律以 PRD 為準，改寫清單見 §8.5。

---

## 1. AC 對應實作

> 端點代號 K1–K9、內部端點 KT1–KT3 / KC1–KC2 定義見 §6；測試類別見 §10.1。NFR-003 SEC-AZ-1 五案例：保母端端點無資源 id（只依 token），「他人 403 `FORBIDDEN`」不適用；ADMIN 端點任何 ADMIN 皆可操作，同樣不適用；其餘四案例（本人 2xx、錯角色 403 `ROLE_MISMATCH`、無 token 401、不存在 404）每支端點皆測（`KycAccessControlIntegrationTest`）。

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-017 | AC-1.1 提交成功與告知文案 | K1 → 201；`/sitter/kyc` 的 `sitter-kyc-collection-notice`、`sitter-kyc-status-badge`、`sitter-kyc-banner` | `kyc_standings.kyc_status` UNVERIFIED → PENDING_REVIEW、`latest_record_id`；`kyc_records`（PENDING、`submitted_at`、物件鍵、判定格式）；`kyc_audit_logs` `KYC_SUBMITTED` | 上傳在交易外；交易內 `KycStandingLock.lock`（`FOR UPDATE`）後重驗 | `KycSubmitIntegrationTest`；E2E KY-01、KY-02 |
| PRD-017 | AC-1.2 冪等 | K1 `@Idempotent`（GLOBAL §2.4，multipart hash = 欄位 + 兩檔 SHA-256） | `idempotency_records` | 段 1 認領短交易；段 3 `complete` 在業務交易內 | `KycSubmitIdempotencyIntegrationTest`；E2E KY-03 ~ KY-05 |
| PRD-017 | AC-1.3 狀態不允許提交與併發 | K1 → 409 `KYC_STATE_CONFLICT`（`currentStatus`） | 無新列；落敗者物件同步刪除，失敗交 KC2 | 預檢（無鎖）擋下不上傳；交易內列鎖重驗擋下 → 回滾 + 刪物件 | `KycSubmitConcurrencyIntegrationTest`（latch：A 停在上傳後、B 完成後放行 A）；E2E KY-06、KY-07 |
| PRD-017 | AC-1.4 退件重提 | K2 / K9（顯示 `rejectReason`）、K1 | 舊紀錄 `superseded_at`、新紀錄 PENDING；`kyc_standings` REJECTED → PENDING_REVIEW | 同 AC-1.1 | `KycSubmitIntegrationTest`；E2E KY-08 |
| PRD-017 | AC-1.5 檔案檢查 | K1 → 422 `KYC_FILE_TYPE_UNSUPPORTED` / `KYC_FILE_TOO_LARGE`、400 `VALIDATION_FAILED` | 物件 `Content-Type` 與副檔名 = 判定格式；`front_format` / `selfie_format` | 檢查在上傳前，不開交易 | `KycFileInspectorTest`（單元，magic bytes 變體）、`KycSubmitIntegrationTest`；E2E KY-09 ~ KY-12 |
| PRD-017 | AC-1.6 上傳失敗清除 | K1 → 503 `STORAGE_UNAVAILABLE` / 500 `INTERNAL_ERROR` | 無紀錄、無稽核；物件同步刪除或 KC2 清除 | 交易外上傳；交易失敗後交易外刪除 | `KycSubmitFailureIntegrationTest`（GCS fake 注入第二次上傳失敗、刪除失敗、repository 例外） |
| PRD-017 | AC-1.7 狀態橫幅與不擋角色 | K9（橫幅）、`sitter-kyc-banner`、`sitter-kyc-status-badge`；本 SD 不對角色切換與方案設定加任何檢查 | — | — | E2E KY-01、KY-14、KY-21、KY-33、KYU-01 ~ KYU-05；SD-SUPPLY 方案整合測試含「UNVERIFIED 保母可儲存方案」 |
| PRD-017 | AC-1.8 提交與查詢的權限 | K1、K2、K9：`@PreAuthorize("hasRole('SITTER')")`；無 `@RequirePlan`；profile 不存在 → 404 | 不自動建立 profile / standing | — | `KycAccessControlIntegrationTest`；E2E KY-13、KY-15 |
| PRD-017 | AC-2.1 待審清單 | K3（`submittedAt` 舊到新、`size` ≤ 100）；`/admin/kyc` | `ix_kyc_records_pending_queue` | 唯讀 | `KycAdminReviewIntegrationTest`；E2E KY-20、KYU-10、KYU-11 |
| PRD-017 | AC-2.2 核准 | K5 → 200；通知 `KYC_APPROVED`（mandatory）；E31 `BOOKABLE` | `kyc_standings` → VERIFIED；紀錄 → APPROVED、`reviewed_by` / `reviewed_at`；稽核 `KYC_APPROVED` | `KycStandingLock.lock` 後重驗「保母 PENDING_REVIEW 且紀錄 PENDING 且為最新」 | `KycAdminReviewIntegrationTest`、`KycBookabilityIntegrationTest`（真 E31）；E2E KY-21 |
| PRD-017 | AC-2.3 退件與原因 | K6（`rejectReason` 1–500 code point）→ 200；通知 `KYC_REJECTED`（含原因、連結 `/sitter/kyc`） | 紀錄 `reject_reason`；稽核 `reason` | 同 AC-2.2 | `KycAdminReviewIntegrationTest`；E2E KY-23、KY-24 |
| PRD-017 | AC-2.4 停權只擋新生意 | K7（`suspendReason` 1–300）→ 200；通知保母 `SITTER_SUSPENDED` + 每位未結束訂單飼主一則 `SITTER_SUSPENDED_OWNER`；E31 `PAUSED`、E1 / E6 403 `SUBSCRIPTION_LOCKED`、F3 照常 | `kyc_standings` → SUSPENDED、`suspend_reason`、`suspended_at`、`suspended_by`；不碰公開 / 隱藏設定 | 列鎖；飼主清單在同交易內查（SD-ORDER CQ-1） | `SitterSuspensionIntegrationTest`（含真 E31 / E1 / E6 / F3）；E2E KY-30 ~ KY-33 |
| PRD-017 | AC-2.5 解除停權 | K8（`unsuspendReason` 1–300）→ 200；通知保母 `SITTER_UNSUSPENDED`（不含原因）；不通知飼主 | `kyc_standings` → VERIFIED，清空 `suspend_*`；原因只進 `kyc_audit_logs.reason` | 列鎖 | `SitterSuspensionIntegrationTest`；E2E KY-35 ~ KY-37 |
| PRD-017 | AC-2.6 不允許的轉移與重送 | K5–K8 → 409 `KYC_STATE_CONFLICT`（`currentStatus`）；前端依 `currentStatus` 判斷視為完成 | 無寫入、無通知 | 鎖內重驗 | `KycAdminReviewIntegrationTest`、`SitterSuspensionIntegrationTest`；E2E KY-22、KY-25 ~ KY-28、KY-34、KYU-12、KYU-13 |
| PRD-017 | AC-2.7 ADMIN 併發 | K5 vs K6、K8 vs K8 | 稽核與通知恰 1 組 | 同一 `kyc_standings` 列 `FOR UPDATE` 序列化 | `KycAdminConcurrencyIntegrationTest`（兩執行緒 + latch：核准 vs 退件、解除 vs 解除、停權 vs 解除）；E2E KY-38、KY-39 |
| PRD-017 | AC-2.8 稽核同交易與寄信失敗 | K5 / K6 | 稽核 `KycAuditWriter`（`MANDATORY`）；通知 `enqueue`（`MANDATORY`） | 注入失敗 → 整筆回滾 | `KycAuditAtomicityIntegrationTest`、`KycNotificationIntegrationTest`（Resend stub 500 → `email_status` 仍 `PENDING`、`email_attempts` 遞增） |
| PRD-017 | AC-3.1 私有物件 | 物件以 `uploadPrivateIfAbsent` 寫入，不設公開 ACL | 物件鍵 `kyc/{sitterId}/{recordId}/...` | — | E2E KY-40（真 GCS）；MAN：`gcloud storage objects describe` 看 ACL |
| PRD-017 | AC-3.2 本人與 ADMIN 讀取 | K2、K4：V4 簽名網址 300 秒；只回最新一筆 | 不存網址；冪等回放 body 不含網址（K1 201 本來就不含） | 唯讀 | `KycSignedUrlIntegrationTest`（直接查 `kyc_records`、`idempotency_records.response_body` 不含 `X-Goog-`）；E2E KY-41、KY-42 |
| PRD-017 | AC-3.3 他人無路徑可讀 | K2 不宣告任何 id 參數（多帶被忽略）；K4 / K5 限 ADMIN | — | — | `KycAccessControlIntegrationTest`；E2E KY-43 |
| PRD-017 | AC-3.4 ADMIN 端點權限與不存在 | K3–K8 | — | — | `KycAccessControlIntegrationTest`；E2E KY-44 |
| PRD-017 | AC-3.5 簽發失敗 | K2 / K4 → 503 `STORAGE_UNAVAILABLE`，整筆不回部分網址 | — | 簽名在交易外 | `KycSignedUrlIntegrationTest`（簽名 fake 拋例外）；E2E KYU-14 |
| PRD-017 | AC-3.6 舊紀錄證件保存期限 | KC1 每日 | `kyc_records.superseded_at`、`files_deleted_at`；稽核 `KYC_FILES_DELETED`（`SYSTEM`、`SUPERSEDED_EXPIRED`） | 先刪 GCS（交易外），兩物件都成功才開短交易鎖紀錄列重驗並寫標記 + 稽核 | `KycFileRetentionCronIntegrationTest`（注入 `Clock`：`2026-11-30T23:59:59Z` 不刪、`2026-12-01T00:00:00Z` 刪；第二物件刪除失敗 → 標記空、稽核 0，移除注入後重跑成功）；E2E KY-50 ~ KY-52 |
| PRD-017 | AC-3.7 帳號註銷後刪除證件 | KC1；帳號註銷由 SD-IDENTITY 呼叫 `KycAccountLifecycle.onAccountClosed`（§2.3.2） | `kyc_standings.account_closed_at`；稽核 `deletionCause=ACCOUNT_CLOSED` | 同 AC-3.6 | `KycFileRetentionCronIntegrationTest`；E2E KY-55（依賴 KT3） |

## 2. 模組邊界

### 2.1 負責

- **保母認證狀態**（`kyc_status`，PRD-017 §5 五值）與 T1–T5 全部轉移的 API、鎖、稽核、通知。
- **KYC 紀錄與證件物件**：提交、檔案內容檢查、私有物件上傳、300 秒簽名網址、被取代 30 天後與帳號註銷後刪除實體檔、孤兒物件清除。
- **對外的認證 / 停權查詢**（`SitterStandingQuery`）：SD-ORDER（E1、E6、E31）、SD-SUPPLY（公開檔案、設定鎖定、我的最愛）、SD-BILLING（`SubscriptionQuery.locked` 的停權部分）唯一資料來源。
- **移除「開放預約」開關**（PRD-017 BR-22）：刪除 `PUT/GET /api/sitter/kyc/open`、`KycService` 的 open 方法；`profiles.is_open` 欄位於 contract 遷移刪除（§5.3，CQ-8）。

### 2.2 不負責

| 項目 | 歸屬 | 本 SD 的關係 |
|------|------|-------------|
| 預約頁 `bookability` 判斷、送單 / 報價 403 | SD-ORDER（E1、E6、E31） | 只提供 `SitterStanding` 值；對應規則見 PRD-017 BR-2，判斷順序以 PRD-005 為準 |
| 公開檔案內容、公開 / 隱藏、停權時設定 403 | SD-SUPPLY | 只提供 `SitterStanding`；停權與解除**不改寫**公開 / 隱藏（BR-4） |
| 訂閱逾期鎖定 | SD-BILLING | `SubscriptionStatus.locked` = 逾期 或 `SitterStanding.suspended`（SD-ORDER §2.4.2 既有語意），BILLING 實作時呼叫本 SD |
| 角色切換、保母 profile 是否存在、帳號 Email / 姓名、帳號註銷 | SD-IDENTITY | 本 SD 呼叫 `SitterProfileQuery`、`AccountQuery`；註銷時由 IDENTITY 呼叫本 SD hook |
| 通知範本渲染、偏好、Email 投遞與重試 | SD-NOTIFY | 本 SD 在轉移交易內 `enqueue()` 並決定 `mandatory` 與類別 |
| 信用分數（`profiles.trust_score`）、信任圈、轉介 | PRD-020 / PRD-010（Draft） | 現有端點原樣保留、不在本版設計（§8.5 M12） |
| ADMIN 後台入口與保母管理清單 | PRD-020（Draft） | 本版只提供過渡入口（§9.1、CQ-6） |

### 2.3 對外提供

#### 2.3.1 `SitterStandingQuery`（取代過渡 `TransitionalSitterStandingQuery`）

| 方法 | 參數 | 回傳 | 傳播 | 規則 |
|------|------|------|------|------|
| `get` | `UUID sitterId` | `SitterStanding`：`kycStatus`（`KycStatus` 五值：`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED` / `SUSPENDED`）、`suspended`（= `kycStatus == SUSPENDED`）；方法 `kycPassed()` = `VERIFIED` 或 `SUSPENDED` | `SUPPORTS`，唯讀、不取鎖 | `kyc_standings` 無列 → `UNVERIFIED`；不檢查保母 profile 是否存在（呼叫端自行處理 404）；不揭露原因 |
| `getAll` | `Collection<UUID> sitterIds`（≤ 200，超過拋 `IllegalArgumentException`） | `Map<UUID, SitterStanding>`，每個輸入 id 都有值（無列 → `UNVERIFIED`） | `SUPPORTS` | 單次 `WHERE sitter_id = ANY(:ids)` 查詢，供我的最愛 / 清單類避免 N+1 |

- **語意變更**（相對 SD-ORDER §2.4.2 現行過渡實作）：過渡版把 `SUSPENDED` 壓成 `kycStatus=VERIFIED, suspended=true`；新版 `kycStatus` 回原值 `SUSPENDED`。呼叫端一律用 `kycPassed()` 判斷「KYC 已通過」、用 `suspended` 判斷停權，**不得**比對字串 `"VERIFIED"`。`BookingRules` 的 `verified()` 改名 `kycPassed()`（語意相同，§8.5 M5）。
- 給呼叫端的對應（只引用，不重新定義）：`kycPassed()=false` → PRD-005 `NOT_VERIFIED`；`suspended=true` → baseline §2.2 停權（PRD-005 `PAUSED`、新生意 403 `SUBSCRIPTION_LOCKED`）。
- 一致性：與 SD-ORDER E31、SD-SUPPLY 公開檔案的讀取一樣不加鎖；停權與送單同時發生時，送單可能讀到停權前的值（不跨模組鎖，接受，CQ-11）。

#### 2.3.2 `KycAccountLifecycle`（給 SD-IDENTITY 呼叫的 hook）

| 方法 | 參數 | 傳播 | 規則 |
|------|------|------|------|
| `onAccountClosed` | `UUID userId`、`OffsetDateTime closedAt` | `MANDATORY`（在 IDENTITY 的註銷交易內） | `INSERT ... ON CONFLICT (sitter_id) DO UPDATE SET account_closed_at = COALESCE(kyc_standings.account_closed_at, :closedAt)`；對非保母帳號寫入一列也無副作用（KC1 只看有紀錄者）。不刪檔（交下一次 KC1，PRD-017 2026-12-07 核准紀錄：最長約 1 天） |

- SD-IDENTITY 尚未撰寫（PRD-000 Draft）：本 SD 發布時以過渡方式在 `AuthService.deactivateAccount` 的同一交易內呼叫（§8.5 M10）；SD-IDENTITY 撰寫時接手並列入其依賴（CQ-10）。

#### 2.3.3 給前端的端點

見 §6.2（K1–K9）。

### 2.4 依賴的介面

| 提供 SD | 介面 / 方法 | 參數 → 回傳 | 傳播 | 用途 | 現況 / 過渡 |
|--------|------------|-----------|------|------|-----------|
| SD-ORDER | `OrderQueryService.findOwnerIdsWithUnfinishedOrders` **（新增，CQ-1）** | `UUID sitterId` → `Set<UUID>`（該保母主狀態非 `COMPLETED` / `CANCELLED` 的訂單之相異 `owner_id`，含 `PENDING`） | `SUPPORTS`，單次 `SELECT DISTINCT` | T4 飼主通知收件者 | SD-ORDER 未有，需同批修訂 |
| SD-NOTIFY | `NotificationService.enqueue(NotificationCommand)` | 新增可選欄位 `category`（預設 `ORDER_AFFAIR`，CQ-2）；`relatedOrderId` 傳 null | `MANDATORY` | 5 種通知（§7.2） | 現行 `enqueue` 寫死 `ORDER_AFFAIR` 類別與偏好；本 SD 發布時一併改（過渡，SD-NOTIFY 接手） |
| SD-NOTIFY | `NotificationTemplates` 新增 5 個類型 | §7.2 文案 | — | 渲染 | 同上 |
| SD-NOTIFY | `NotificationQueryForTest.findByIds(Set<UUID>)` **（新增）** | → `type`、`recipientUserId`、`recipientRole`、`mandatory`、`emailStatus`、`linkPath`、`title`、`content`、`createdAt` | `SUPPORTS` | KT1 `notifications[]` | 同上 |
| SD-IDENTITY | `SitterProfileQuery.exists` | `UUID userId` → `boolean`（有 SITTER profile） | `SUPPORTS` | K1 / K2 / K9 / K4 / K7 / K8 的 404 | 過渡：`profiles WHERE user_id AND type='SITTER'` |
| SD-IDENTITY | `AccountQuery.findSummaries` | `Set<UUID>`（≤ 200）→ `Map<UUID, AccountSummary>`（`email`、`fullName`、`closed`） | `SUPPORTS`，單次查詢 | K3 / K4 的 Email 與註冊姓名；飼主通知名稱退回值 | 過渡：`users` |
| SD-SUPPLY | `PublicProfileQuery.findDisplayName` | `UUID sitterId` → `Optional<String>`（公開檔案顯示名稱，去頭尾空白後非空才回；不論公開 / 隱藏） | `SUPPORTS` | 飼主停權通知的「{顯示名稱}」 | 過渡：`profiles(type=SITTER).display_name`；SD-SUPPLY 撰寫時接手 |
| GLOBAL | `IdempotencyService`、`@Idempotent` | §2.4 | — | K1 | 已實作 |
| GLOBAL | `MediaStorageService.uploadPrivateIfAbsent` / `deleteObject` / `generateSignedUrl(key, ttl, contentType)` / `listObjects(prefix)` | — | 交易外 | 證件物件 | 已存在；`uploadKycFile` 刪除 |

- 飼主停權通知的保母名稱（使用者 2026-12-07 決定，TS-JOURNEY-05 Q-2）：`PublicProfileQuery.findDisplayName` → 沒有則 `AccountQuery` 的 `fullName`（帳號顯示名稱）→ 兩者皆空見 CQ-4。

### 2.5 跨模組介面簽名（本 SD 實作）

| 介面 / 方法 | 參數 | 回傳 | 傳播 | 例外 |
|------------|------|------|------|------|
| `SitterStandingQuery.get` | `UUID sitterId` | `SitterStanding` | `SUPPORTS` | 無 |
| `SitterStandingQuery.getAll` | `Collection<UUID>` ≤ 200 | `Map<UUID, SitterStanding>` | `SUPPORTS` | `IllegalArgumentException`（程式錯誤） |
| `KycAccountLifecycle.onAccountClosed` | `UUID userId`、`OffsetDateTime closedAt` | 無 | `MANDATORY` | 無業務例外；DB 例外使註銷交易回滾 |
| `KycTestSupport.setStanding`（只給 test-data，ArchUnit 限呼叫者） | `UUID sitterId`、`KycStatus status`、`String suspendReason`（SUSPENDED 時預設「E2E 測試停權」） | 無 | `REQUIRED` | 無 |
| `KycTestSupport.purgeForUsers`（只給 cleanup） | `Set<UUID> userIds` | `List<String>` 物件鍵 | `MANDATORY` | 無 |

---

## 3. 狀態機

### 3.1 保母認證狀態（`kyc_standings.kyc_status`）

```mermaid
stateDiagram-v2
    [*] --> UNVERIFIED: 無列即 UNVERIFIED（lazy）
    UNVERIFIED --> PENDING_REVIEW: T1 SITTER 提交（兩檔合格）
    REJECTED --> PENDING_REVIEW: T1 SITTER 重新提交
    PENDING_REVIEW --> VERIFIED: T2 ADMIN 核准（目標紀錄為最新且 PENDING）
    PENDING_REVIEW --> REJECTED: T3 ADMIN 退件（原因 1-500）
    VERIFIED --> SUSPENDED: T4 ADMIN 停權（原因 1-300）
    SUSPENDED --> VERIFIED: T5 ADMIN 解除停權（原因 1-300，只進稽核）
```

### 3.2 KYC 紀錄（`kyc_records.status`）

```mermaid
stateDiagram-v2
    [*] --> PENDING: T1 建立
    PENDING --> APPROVED: T2
    PENDING --> REJECTED: T3
```

- 被新提交取代只寫 `superseded_at`，紀錄狀態不變（BR-13）；`files_deleted_at` 是檔案生命週期標記，不是狀態。T4 / T5 不改紀錄。
- 不變式（正式路徑）：`kyc_status = PENDING_REVIEW` ⇔ `latest_record_id` 指向一筆 `PENDING` 紀錄。測試資料例外見 §11 決策 13。

### 3.3 轉移表

| 轉移 | API | 鎖 | 前置（鎖內重驗） | 不符時 |
|------|-----|----|----------------|-------|
| T1 | K1 | `KycStandingLock.lock(sitterId)` | `kyc_status ∈ {UNVERIFIED, REJECTED}` | 409 `KYC_STATE_CONFLICT`（`currentStatus`），回滾並刪除已上傳兩物件 |
| T2 | K5 | 同上（先以不加鎖查詢由 `recordId` 取 `sitterId`，鎖後重讀紀錄） | 保母 `PENDING_REVIEW` 且 `latest_record_id = recordId` 且紀錄 `PENDING` | 409 `KYC_STATE_CONFLICT`（`currentStatus` = 保母當下狀態） |
| T3 | K6 | 同 T2 | 同 T2 | 同 T2 |
| T4 | K7 | 同上 | `kyc_status = VERIFIED`（不要求有紀錄，使用者 2026-12-07 決定：test-data 造的無紀錄 VERIFIED 保母可停權 / 解除） | 409 `KYC_STATE_CONFLICT` |
| T5 | K8 | 同上 | `kyc_status = SUSPENDED` | 409 `KYC_STATE_CONFLICT` |

### 3.4 鎖與交易規則

- **鎖鍵**：`kyc_standings` 的 `sitter_id`（唯一）。`KycStandingLock.lock(sitterId)`（`MANDATORY`）：`SET LOCAL lock_timeout = '3s'` → `INSERT INTO kyc_standings (sitter_id) VALUES (:id) ON CONFLICT (sitter_id) DO NOTHING`（確保列存在；併發插入時後到者等待前者 commit）→ `SELECT ... FROM kyc_standings WHERE sitter_id = :id FOR UPDATE` → 已在 persistence context 時 `refresh`。逾時 / 死結（55P03 / 40P01）→ 409 `ORDER_BUSY` + `Retry-After: 1`（GLOBAL §2.6，決策 6）。
- **鎖順序**：一律先鎖 `kyc_standings`，再讀寫 `kyc_records`、`kyc_audit_logs`。KC1 只鎖單一 `kyc_records` 列（`SKIP LOCKED`），不鎖 standing，且只處理已被取代或已註銷者，與 T1 / T2 / T3 寫入的列不重疊（T1 只改「目前最新」那筆的 `superseded_at`）。
- **交易邊界**：每支轉移一個交易（K1 另有冪等認領短交易）；GCS 上傳 / 刪除 / 簽名一律在交易外。交易內只有 DB 寫入、`enqueue`、稽核、冪等 `complete`。
- **`@Version`**：`KycStanding` 繼承 `VersionedEntity`（GLOBAL §2.5），只作最後防線（BR-11）；衝突 → 409 `ORDER_BUSY`。`KycRecord` 繼承 `AuditedEntity`（所有寫入都在 standing 鎖下或 KC1 列鎖下，不需版本）。不接受客戶端 `version`。
- **Hikari ≤ 2 / 3**：一個請求同一時間只佔 1 條連線（認領短交易結束才開業務交易）；交易內無外部 I/O，最長持鎖時間 = 數個 SQL。

---

## 4. 流程

### 4.1 T1 提交（K1）

```mermaid
sequenceDiagram
    participant FE as 前端
    participant SEC as Security / Idempotency
    participant SVC as KycSubmissionService
    participant GCS as GCS
    participant DB as PostgreSQL
    FE->>SEC: POST /api/sitter/kyc/submissions（multipart、Idempotency-Key）
    SEC->>SEC: G1 401 / G2 回放 / G3 ROLE_MISMATCH
    SEC->>SVC: 進方法
    SVC->>DB: G4 SitterProfileQuery.exists（否 → 404）
    SVC->>SVC: G6 400：key、idCardFront、selfie
    SVC->>DB: G7 IdempotencyService.claim（短交易）
    SVC->>DB: 預檢 kyc_status（無鎖；不允許 → 409，fail 記錄）
    SVC->>SVC: 第 12 步 422：各檔大小、magic bytes
    SVC->>GCS: 上傳 front、selfie（交易外，recordId 先產生）
    alt 任一上傳失敗
        SVC->>GCS: 同步刪已上傳者（失敗交 KC2）
        SVC-->>FE: 503 STORAGE_UNAVAILABLE（冪等紀錄刪除）
    end
    Note over SVC,DB: @Transactional 開始
    SVC->>DB: KycStandingLock.lock（FOR UPDATE，3s）
    SVC->>DB: 重驗 UNVERIFIED / REJECTED
    SVC->>DB: 舊最新紀錄 superseded_at、INSERT 新紀錄、standing → PENDING_REVIEW
    SVC->>DB: kyc_audit_logs KYC_SUBMITTED（MANDATORY）
    SVC->>DB: IdempotencyService.complete（201 body）
    Note over SVC,DB: commit
    SVC-->>FE: 201 recordId、kycStatus、submittedAt
    alt 重驗失敗或交易例外
        Note over SVC,DB: rollback
        SVC->>GCS: 交易外刪除兩物件（失敗交 KC2）
        SVC-->>FE: 409 KYC_STATE_CONFLICT（記錄回放）或 500 INTERNAL_ERROR（冪等紀錄刪除）
    end
```

- `recordId` 由 Service 在上傳前以 UUID 產生，INSERT 時使用同一值；物件鍵含 `recordId`，每次嘗試的物件都獨立，刪除自己的物件永遠安全（不會刪到他人或接手者的物件，與 SD-ORDER E11 的 `claim_token` 判斷不同）。
- T1 提交**不通知任何人**（PRD-017 BR-19 未列）。

### 4.2 T2 / T3 核准、退件（K5 / K6）

```mermaid
sequenceDiagram
    participant FE as ADMIN 前端
    participant SVC as KycReviewService
    participant DB as PostgreSQL
    FE->>SVC: POST /api/admin/kyc/records/{recordId}/approve（無 Idempotency-Key）
    SVC->>DB: 不加鎖讀紀錄取 sitterId（不存在 → 404）
    SVC->>SVC: K6 才有：rejectReason strip 後 1-500（否 → 400）
    Note over SVC,DB: @Transactional
    SVC->>DB: KycStandingLock.lock(sitterId)、重讀紀錄
    SVC->>DB: 重驗（否 → 409 currentStatus，無任何寫入）
    SVC->>DB: 紀錄 APPROVED / REJECTED、reviewed_by、reviewed_at；standing VERIFIED / REJECTED
    SVC->>DB: kyc_audit_logs、NotificationService.enqueue（同交易）
    Note over SVC,DB: commit
    SVC-->>FE: 200
    Note over DB: Email 由 SD-NOTIFY C11 排程寄送，失敗重試最多 5 次，不回滾
```

### 4.3 T4 停權（K7）；T5 解除（K8）

```mermaid
sequenceDiagram
    participant FE as ADMIN 前端
    participant SVC as SitterSuspensionService
    participant ORD as SD-ORDER
    participant SUP as SD-SUPPLY / IDENTITY
    participant DB as PostgreSQL
    FE->>SVC: POST /api/admin/kyc/sitters/{sitterId}/suspend {suspendReason}
    SVC->>SUP: SitterProfileQuery.exists（否 → 404）
    SVC->>SVC: suspendReason 1-300（否 → 400）
    Note over SVC,DB: @Transactional
    SVC->>DB: KycStandingLock.lock、重驗 VERIFIED（否 → 409）
    SVC->>DB: standing SUSPENDED、suspend_reason、suspended_at、suspended_by
    SVC->>ORD: findOwnerIdsWithUnfinishedOrders(sitterId)
    SVC->>SUP: findDisplayName → 退回 AccountQuery.fullName
    SVC->>DB: enqueue 保母 SITTER_SUSPENDED（mandatory）+ 每位飼主一則 SITTER_SUSPENDED_OWNER
    SVC->>DB: kyc_audit_logs SITTER_SUSPENDED（payload 含 notificationIds）
    Note over SVC,DB: commit；任一 enqueue 失敗 → 整筆回滾 500（EX-19）
    SVC-->>FE: 200
```

- T5 相同骨架：重驗 `SUSPENDED` → `VERIFIED`，清空 `suspend_reason` / `suspended_at` / `suspended_by`；`unsuspendReason` 只寫 `kyc_audit_logs.reason`；只通知保母；**不**查飼主、不通知飼主。
- 兩者都**不呼叫**任何 SD-SUPPLY 寫入方法（公開 / 隱藏不變，BR-4）。

### 4.4 KC1 證件實體檔刪除（每日）

```mermaid
sequenceDiagram
    participant SCH as Cloud Scheduler
    participant JOB as KycFileRetentionJob
    participant GCS as GCS
    participant DB as PostgreSQL
    SCH->>JOB: POST /api/internal/cron/kyc/file-retention（X-Internal-Secret）
    JOB->>DB: 唯讀候選（LIMIT 200）
    loop 每筆紀錄（協調者不開交易）
        JOB->>GCS: 刪 front、selfie（不存在視為成功；仍被其他未刪紀錄引用的舊物件鍵略過不刪）
        alt 任一刪除失敗
            JOB->>JOB: failed+1，不寫標記、不寫稽核
        else 兩者成功
            Note over JOB,DB: 短交易
            JOB->>DB: SELECT kyc_records FOR UPDATE SKIP LOCKED（鎖不到 skipped+1）
            JOB->>DB: 重驗 files_deleted_at IS NULL 且條件仍成立
            JOB->>DB: files_deleted_at = now；kyc_audit_logs KYC_FILES_DELETED（SYSTEM）
            Note over JOB,DB: commit，processed+1
        end
    end
    JOB-->>SCH: 200 job、processed、skipped、failed
```

---

## 5. 資料模型

### 5.1 Expand 遷移（本 SD 發布）：`V20261207_10__trust_kyc_expand.sql`

> 版號：目前最大 `V20261122_02`。SD-SUPPLY 同期撰寫，兩者需錯開版號（本 SD 保留 `V20261207_1x`，CQ-9）；實作時若已有更大的版號，改為「屆時最大號 + 1」並同步本節。
> 相容前一版：只新增表 / 欄位 / 約束（新欄位有預設值，舊版程式 INSERT `kyc_records` 不受影響）；不刪任何舊欄位。舊欄位刪除在 §5.3 contract 遷移（下一次發布）。

```sql
SET lock_timeout = '10s';

-- 1. 保母認證狀態（每位保母至多一列；無列 = UNVERIFIED）
CREATE TABLE kyc_standings (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sitter_id          UUID NOT NULL REFERENCES users(id),
    kyc_status         VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED',
    latest_record_id   UUID REFERENCES kyc_records(id),
    suspend_reason     VARCHAR(300),
    suspended_at       TIMESTAMPTZ,
    suspended_by       UUID REFERENCES users(id),
    account_closed_at  TIMESTAMPTZ,
    version            INT NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_kyc_standings_sitter UNIQUE (sitter_id),
    CONSTRAINT ck_kyc_standings_status CHECK (kyc_status IN ('UNVERIFIED','PENDING_REVIEW','VERIFIED','REJECTED','SUSPENDED')),
    CONSTRAINT ck_kyc_standings_suspension CHECK ((kyc_status = 'SUSPENDED') = (suspend_reason IS NOT NULL AND suspended_at IS NOT NULL)),
    CONSTRAINT ck_kyc_standings_suspend_reason CHECK (suspend_reason IS NULL OR char_length(suspend_reason) BETWEEN 1 AND 300)
);
CREATE INDEX ix_kyc_standings_closed ON kyc_standings (account_closed_at) WHERE account_closed_at IS NOT NULL;

-- 2. kyc_records 擴充
ALTER TABLE kyc_records
    ADD COLUMN submitted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN front_format      VARCHAR(8),
    ADD COLUMN selfie_format     VARCHAR(8),
    ADD COLUMN superseded_at     TIMESTAMPTZ,
    ADD COLUMN files_deleted_at  TIMESTAMPTZ;
ALTER TABLE kyc_records
    ADD CONSTRAINT ck_kyc_records_status CHECK (status IN ('PENDING','APPROVED','REJECTED')) NOT VALID,
    ADD CONSTRAINT ck_kyc_records_formats CHECK (
        (front_format IS NULL) = (selfie_format IS NULL)
        AND (front_format IS NULL OR front_format IN ('JPEG','PNG'))
        AND (selfie_format IS NULL OR selfie_format IN ('JPEG','PNG'))),
    ADD CONSTRAINT ck_kyc_records_reject_reason CHECK (
        status <> 'REJECTED' OR (reject_reason IS NOT NULL AND char_length(reject_reason) BETWEEN 1 AND 500)) NOT VALID;
CREATE INDEX ix_kyc_records_pending_queue ON kyc_records (submitted_at, id) WHERE status = 'PENDING';
CREATE INDEX ix_kyc_records_sitter_latest ON kyc_records (sitter_id, submitted_at DESC, id DESC);
CREATE INDEX ix_kyc_records_retention ON kyc_records (superseded_at)
    WHERE files_deleted_at IS NULL AND superseded_at IS NOT NULL;
-- 既有 idx_kyc_sitter_pending_unique（每位保母至多 1 筆 PENDING）保留作防線

-- 3. KYC 稽核（append-only）
CREATE TABLE kyc_audit_logs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sitter_id         UUID NOT NULL REFERENCES users(id),
    record_id         UUID REFERENCES kyc_records(id),
    action            VARCHAR(32) NOT NULL,
    operator_type     VARCHAR(8)  NOT NULL,
    operator_user_id  UUID REFERENCES users(id),
    before_status     VARCHAR(20),
    after_status      VARCHAR(20),
    reason            VARCHAR(500),
    deletion_cause    VARCHAR(24),
    payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_kyc_audit_action CHECK (action IN ('KYC_SUBMITTED','KYC_APPROVED','KYC_REJECTED','SITTER_SUSPENDED','SITTER_UNSUSPENDED','KYC_FILES_DELETED')),
    CONSTRAINT ck_kyc_audit_operator CHECK (operator_type IN ('USER','SYSTEM') AND ((operator_type = 'SYSTEM') = (operator_user_id IS NULL))),
    CONSTRAINT ck_kyc_audit_deletion CHECK ((action = 'KYC_FILES_DELETED') = (deletion_cause IS NOT NULL)
        AND (deletion_cause IS NULL OR deletion_cause IN ('SUPERSEDED_EXPIRED','ACCOUNT_CLOSED')))
);
CREATE INDEX ix_kyc_audit_sitter ON kyc_audit_logs (sitter_id, created_at);
```

**資料回填（同一遷移檔，於 DDL 之後；規則如下，SQL 以實作為準）**

| # | 對象 | 規則 |
|---|------|------|
| B1 | `kyc_records.submitted_at` | = `created_at` |
| B2 | `kyc_records.superseded_at` | 每位保母依 `created_at, id` 排序，非最新者 = 下一筆較新紀錄的 `created_at`；最新者為 NULL |
| B3 | `kyc_records.front_format` / `selfie_format` | 物件鍵副檔名 `jpg` / `jpeg` → `JPEG`、`png` → `PNG`；兩者有任一無法判定 → 兩者皆 NULL（舊資料，K2 / K4 簽名時不帶 `response-content-type`） |
| B4 | `kyc_standings` | 每個 `profiles.type='SITTER'` 一列：`kyc_status` = `profiles.kyc_status`（殘留 `PENDING` → `UNVERIFIED`）；`latest_record_id` = 該保母最新紀錄；`SUSPENDED` 者 `suspend_reason` =「遷移前停權，原因未記錄」（CQ-7）、`suspended_at` = `profiles.updated_at`；`users.is_deleted = true` 者 `account_closed_at` = `users.updated_at` |
| B5 | 稽核 | 不回填（遷移前的操作留在 `log_user_action`，不轉入） |

- **舊物件鍵共用**：舊程式物件鍵固定為 `kyc/{sitterId}/id-front.{ext}` / `selfie.{ext}`，重新提交會**覆寫**前一筆紀錄的物件（違反 BR-13(b)，新程式已改，決策 5）。因此舊資料中多筆紀錄可能指向同一物件鍵；KC1 刪除前檢查「是否有其他 `files_deleted_at IS NULL` 的紀錄引用同一物件鍵」，有則不刪該物件、仍寫標記與稽核（payload `sharedObjectRetained: true`）。新資料物件鍵含 `recordId`，不會共用。

### 5.2 新物件鍵與私有物件

- 路徑：`kyc/{sitterId}/{recordId}/id-card-front.{jpg|png}`、`kyc/{sitterId}/{recordId}/selfie.{jpg|png}`；副檔名與物件 `Content-Type`（`image/jpeg` / `image/png`）由判定格式決定（BR-8、SEC-FILE-3.3 / 3.4）。
- 寫入：`MediaStorageService.uploadPrivateIfAbsent(key, bytes, contentType)`（私有、`ifGenerationMatch=0`）。`kyc/` 前綴已在 GLOBAL §4.1 lifecycle 排除清單內。
- 讀取：`generateSignedUrl(key, PT5M, contentType)` → V4 GET，`X-Goog-Expires=300`，附 `response-content-type` = 判定格式與 `response-content-disposition=inline`（NFR-003 U-7）；舊資料無判定格式時不附 `response-content-type`。

### 5.3 Contract 遷移（下一次發布，前端已部署並驗收後）：`V{屆時最大號 + 1}__trust_kyc_contract.sql`

```sql
ALTER TABLE profiles DROP COLUMN is_open;        -- BR-22；CQ-8 與 SD-SUPPLY 確認只由本 SD 刪
ALTER TABLE profiles DROP COLUMN kyc_status;     -- 已遷入 kyc_standings
ALTER TABLE kyc_records
    DROP COLUMN is_deleted,
    DROP COLUMN created_by,
    DROP COLUMN updated_by,
    DROP COLUMN version;                          -- GLOBAL §2.5：重建模組不用舊 BaseEntity
DROP INDEX IF EXISTS idx_kyc_status;              -- 由 ix_kyc_records_pending_queue 取代
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_status;
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_reject_reason;
```

- `profiles.version` 保留（SD-SUPPLY 公開檔案使用）。
- 前置：expand 發布的程式已不映射 / 不讀寫上列欄位（§8.5）；`V20260707_01` 種子檔寫 `is_open` 屬已上線遷移，不修改（Flyway 不重跑）。

### 5.4 約束與索引理由

| 名稱 | 理由 |
|------|------|
| `ux_kyc_standings_sitter` | 鎖鍵；`INSERT ... ON CONFLICT` 確保列存在且唯一 |
| `ck_kyc_standings_suspension` | 停權必有原因與時間，解除時一併清空（避免 K4 顯示過期原因） |
| `ck_kyc_records_reject_reason` | BR-5；`NOT VALID` 避免舊資料阻擋遷移，contract 時驗證 |
| `idx_kyc_sitter_pending_unique`（既有） | 每位保母至多 1 筆 `PENDING`；被撞（23505）表示鎖失效，對映 409 `KYC_STATE_CONFLICT`（§6.5） |
| `ix_kyc_records_pending_queue` | K3 依 `submitted_at, id` 分頁，部分索引只含待審 |
| `ix_kyc_records_sitter_latest` | K1 取「目前最新」、KT1 依保母列紀錄 |
| `ix_kyc_records_retention`、`ix_kyc_standings_closed` | KC1 兩類候選的範圍掃描 |
| `ix_kyc_audit_sitter` | KT1 / 未來後台依保母查稽核 |
| `ck_kyc_audit_*` | SYSTEM 操作者與刪除事由的一致性（BR-16） |

### 5.5 ER

```mermaid
erDiagram
    USERS ||--o| KYC_STANDINGS : "sitter_id"
    USERS ||--o{ KYC_RECORDS : "sitter_id"
    KYC_STANDINGS |o--o| KYC_RECORDS : "latest_record_id"
    KYC_RECORDS ||--o{ KYC_AUDIT_LOGS : "record_id"
    USERS ||--o{ KYC_AUDIT_LOGS : "sitter_id / operator_user_id"
```

---

## 6. API 契約

### 6.1 共通規則

| 項目 | 規則 |
|------|------|
| 身分 | 一律 `TokenContext.getUserId()`。保母端 K1 / K2 / K9 **不宣告**任何 `sitterId` / `recordId` 參數，多帶被忽略（Q-7）。ADMIN 端的路徑 `recordId` / `sitterId` 是操作對象（GLOBAL §3.4 允許的例外） |
| 角色 | Controller 類別層 `@PreAuthorize`：`SitterKycController` `hasRole('SITTER')`、`AdminKycController` `hasRole('ADMIN')` → 被拒 403 `ROLE_MISMATCH`（GLOBAL §2.6） |
| 方案 | **不標 `@RequirePlan`**：KYC 四級相同、訂閱鎖定 / 停權不擋提交（BR-17）。現行 `SitterKycController` 的 `@RequirePlan(FREE)` 移除 |
| 欄位驗證 | DTO 不掛 `@Valid`；`Idempotency-Key`、`@RequestPart` 皆 `required = false`，由 `KycRequestValidator` 在第 6 步檢查（SD-ORDER §6.1 同規則） |
| 文字 | 原因欄依 GLOBAL §2.7 `TextRules` strip 後計 code point，存 strip 後的值 |
| 時間 | ISO-8601 UTC；伺服器時間取注入 `Clock` |
| null | `non-null` 輸出：值為 null 的欄位不輸出 |
| 分頁 | `page`（0 起）、`size`（預設 20、上限 100，超過 400 `field=size`、`max=100`，GLOBAL `PageParams`）；回應 `{ "content", "page", "size", "totalElements" }` |
| 錯誤格式 | GLOBAL §2.6：`{ code, message, payload, traceId, timestamp }` |
| multipart | 全域上限單檔 20 MB、請求 21 MB（超過 → 400 `VALIDATION_FAILED`，在 `DispatcherServlet` 解析時發生，早於 `@PreAuthorize` 與 404，與 SD-ORDER §6.1 同樣接受）；5,242,880 bytes 上限由 K1 自行檢查回 422 |
| 回應不含網址 | K1、所有錯誤回應、冪等回放 body 不含任何網址；只有 K2、K4 的成功回應含簽名網址 |

### 6.2 總表

| 代號 | Method | Path | 角色 | 方案 | 歸屬檢查 | 冪等 |
|------|--------|------|------|------|---------|------|
| K1 | POST | `/api/sitter/kyc/submissions` | SITTER | — | token 本人；profile 須存在 | `Idempotency-Key` 必填，`@Idempotent`，重送回放第一次結果 |
| K2 | GET | `/api/sitter/kyc` | SITTER | — | token 本人 | — |
| K9 | GET | `/api/sitter/kyc/summary` | SITTER | — | token 本人 | —（橫幅用，不簽網址） |
| K3 | GET | `/api/admin/kyc/pending` | ADMIN | — | — | — |
| K4 | GET | `/api/admin/kyc/sitters/{sitterId}` | ADMIN | — | 保母 profile 須存在 | — |
| K5 | POST | `/api/admin/kyc/records/{recordId}/approve` | ADMIN | — | 紀錄須存在 | 不收 `Idempotency-Key`；重送由狀態機回 409（BR-23） |
| K6 | POST | `/api/admin/kyc/records/{recordId}/reject` | ADMIN | — | 同上 | 同上 |
| K7 | POST | `/api/admin/kyc/sitters/{sitterId}/suspend` | ADMIN | — | 保母 profile 須存在 | 同上 |
| K8 | POST | `/api/admin/kyc/sitters/{sitterId}/unsuspend` | ADMIN | — | 同上 | 同上 |

**刪除的舊端點**（新後端部署後回 404 `NOT_FOUND`；無 token 為 401，Q-8）：`PUT/GET /api/sitter/kyc/open`、`POST /api/sitter/kyc`、`GET /api/sitter/kyc/status`、`GET /api/sitter/kyc/media/{mediaType}`、`GET /api/admin/kyc/{recordId}`、`GET /api/admin/kyc/{sitterId}/media/{mediaType}`、`POST /api/admin/kyc/{recordId}/review`、`POST /api/admin/sitters/{sitterId}/suspend`、`POST /api/admin/sitters/{sitterId}/unsuspend`。注意 `/api/admin/kyc/{recordId}` 移除後，`/api/admin/kyc/pending` 為字面路徑，不會與任何樣板路徑衝突。信用分數端點（`GET /api/admin/sitters/trust-scores`、`POST /api/admin/sitters/{sitterId}/trust-score/adjust`）原樣保留（§8.5 M12）。

### 6.3 端點契約

#### K1 `POST /api/sitter/kyc/submissions`（T1）

Request：`multipart/form-data`，標頭 `Idempotency-Key`（1–128 可見 ASCII）

| part | 型別 | 必填 | 規則 |
|------|------|------|------|
| `idCardFront` | file | ✓ | ≤ 5,242,880 bytes；magic bytes 為 JPEG（`FF D8 FF`）或 PNG（`89 50 4E 47 0D 0A 1A 0A`）；不採信 part 的 `Content-Type` 與檔名 |
| `selfie` | file | ✓ | 同上 |

Response 201：

```json
{ "recordId": "uuid", "kycStatus": "PENDING_REVIEW", "submittedAt": "2026-12-07T02:00:00Z" }
```

判斷順序（baseline §3.7）：G1 401 → G2 冪等回放 → G3 403 `ROLE_MISMATCH` → G4 404 `NOT_FOUND`（無保母 profile，不自動建立）→ G6 400 `VALIDATION_FAILED`：`field=Idempotency-Key` → `field=idCardFront`（缺 part）→ `field=selfie` → G7 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` → 409 `KYC_STATE_CONFLICT`（預檢，緊接第 9 步，CQ-83）→ 第 12 步 422：`idCardFront` 大小 → `idCardFront` 格式 → `selfie` 大小 → `selfie` 格式（0 byte 視為格式不符）→ 上傳 503 `STORAGE_UNAVAILABLE` → 交易：409 `ORDER_BUSY`（鎖逾時）/ 409 `KYC_STATE_CONFLICT`（重驗）/ 500 `INTERNAL_ERROR`。

#### K2 `GET /api/sitter/kyc`

Response 200：

```json
{
  "kycStatus": "REJECTED",
  "suspendReason": "多次違規",
  "latestRecord": {
    "recordId": "uuid",
    "status": "REJECTED",
    "submittedAt": "2026-12-01T02:00:00Z",
    "rejectReason": "照片模糊",
    "files": {
      "idCardFront": { "url": "https://storage.googleapis.com/...&X-Goog-Expires=300&X-Goog-Signature=...", "contentType": "image/jpeg" },
      "selfie": { "url": "https://storage.googleapis.com/...", "contentType": "image/png" }
    },
    "filesUrlExpiresAt": "2026-12-07T02:05:00Z"
  }
}
```

- 從未提交（或 test-data 造的無紀錄狀態）→ 不輸出 `latestRecord`；`suspendReason` 只在 `SUSPENDED` 輸出；`rejectReason` 只在紀錄 `REJECTED` 輸出；`files_deleted_at` 有值時不輸出 `files`。
- **不含**解除停權原因（BR-6）、不含被取代的舊紀錄。
- 錯誤：401 → 403 `ROLE_MISMATCH` → 404 `NOT_FOUND`（無 profile）→ 503 `STORAGE_UNAVAILABLE`（任一張簽名失敗，整筆不回網址）。

#### K9 `GET /api/sitter/kyc/summary`

Response 200：`{ "kycStatus", "rejectReason"?, "suspendReason"? }`（同 K2 規則，不含紀錄與網址）。保母端常駐橫幅（`sitter-kyc-banner`）與徽章初始值用；錯誤同 K2 但無 503。

#### K3 `GET /api/admin/kyc/pending?page=&size=`

Response 200：

```json
{ "content": [ { "recordId": "uuid", "sitterId": "uuid", "email": "a@b.c", "fullName": "王小明", "submittedAt": "2026-12-01T02:00:00Z" } ], "page": 0, "size": 20, "totalElements": 1 }
```

- 只列「`kyc_records.status='PENDING'` 且 `kyc_standings.kyc_status='PENDING_REVIEW'` 且為該保母 `latest_record_id`」者，依 `submitted_at ASC, id ASC`（BR-18）。Email / 姓名經 `AccountQuery.findSummaries` 一次批次取得（固定 3 次查詢：紀錄、計數、帳號）。
- 錯誤：401 → 403 → 400（`page` < 0、`size` 非 1–100）。

#### K4 `GET /api/admin/kyc/sitters/{sitterId}`

Response 200：`{ "sitterId", "email", "fullName", "kycStatus", "suspendReason"?, "suspendedAt"?, "latestRecord"? }`；`latestRecord` 欄位同 K2，另加 `reviewedAt`、`reviewedByUserId`。只回最新一筆（BR-18）。

- 錯誤：401 → 403 → 404（`sitterId` 無保母 profile，含 OWNER 帳號的 userId）→ 503 `STORAGE_UNAVAILABLE`。

#### K5 `POST /api/admin/kyc/records/{recordId}/approve`（T2）

Request：無 body。Response 200：`{ "sitterId", "recordId", "kycStatus": "VERIFIED" }`。

錯誤：401 → 403 → 404（紀錄不存在）→ 409 `ORDER_BUSY`（鎖逾時）→ 409 `KYC_STATE_CONFLICT`（`currentStatus`）。

#### K6 `POST /api/admin/kyc/records/{recordId}/reject`（T3）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `rejectReason` | string | ✓ | strip 後 1–500 code point；缺、null、空白、超長 → 400 `field=rejectReason`（超長另帶 `max=500`） |

Response 200：`{ "sitterId", "recordId", "kycStatus": "REJECTED" }`。錯誤：401 → 403 → 404 → 400 → 409 `ORDER_BUSY` → 409 `KYC_STATE_CONFLICT`。

#### K7 `POST /api/admin/kyc/sitters/{sitterId}/suspend`（T4）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `suspendReason` | string | ✓ | strip 後 1–300 code point；不符 → 400 `field=suspendReason` |

Response 200：`{ "sitterId", "kycStatus": "SUSPENDED" }`。錯誤：401 → 403 → 404（無保母 profile）→ 400 → 409 `ORDER_BUSY` → 409 `KYC_STATE_CONFLICT`；飼主通知 enqueue 失敗 → 500（整筆回滾，EX-19）。

#### K8 `POST /api/admin/kyc/sitters/{sitterId}/unsuspend`（T5）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `unsuspendReason` | string | ✓ | strip 後 1–300 code point；不符 → 400 `field=unsuspendReason`（欄位名定案，PRD-017 BR-6） |

Response 200：`{ "sitterId", "kycStatus": "VERIFIED" }`（不回原因）。錯誤同 K7。

### 6.4 內部端點（排程與測試支援）

> 皆 `X-Internal-Secret`（GLOBAL §3.7，不符 → 403 `FORBIDDEN`）。帶 `sitterId` / `recordId` / `userId` 時對象必須是 `@e2e-journey.test` 帳號，否則 404 `NOT_FOUND`、不處理任何資料（SD-ORDER §10.4 同規則）；錯誤只用共用碼。

| 代號 | Method / Path | 契約 |
|------|--------------|------|
| KC1 | `POST /api/internal/cron/kyc/file-retention`（可選 `?sitterId=`） | 回 `{ "job": "kyc-file-retention", "processed", "skipped", "failed", "startedAt", "finishedAt" }`；計數以紀錄為單位。候選：`files_deleted_at IS NULL` 且（`superseded_at <= :now − 30 天` 或 保母 `account_closed_at IS NOT NULL`），`LIMIT 200`；兩者皆成立時事由記 `ACCOUNT_CLOSED`。無 `sitterId`（Cloud Scheduler）時排除 `@e2e-journey.test` 保母（唯讀 JOIN `users`，排程候選例外，SD-ORDER CQ-22） |
| KC2 | `POST /api/internal/cron/storage/kyc-orphans`（可選 `?sitterId=`） | 列出 `kyc/` 前綴（帶 `sitterId` 時 `kyc/{sitterId}/`）的物件；刪除「物件鍵不被任何 `kyc_records` 引用」且「該保母沒有 `PROCESSING` 的 K1 冪等紀錄」且「建立時間早於 now − 24 小時（帶 `sitterId` 時不設年齡門檻）」者。回同 KC1 格式，`processed` = 刪除物件數。不開 DB 寫入交易 |
| KT1 | `GET /api/internal/test-data/kyc/sitters/{sitterId}/inspect` | 見下 |
| KT2 | `POST /api/internal/test-data/kyc/records/{recordId}/shift-time` | body `{ "target": "SUPERSEDED_AT" 或 "SUBMITTED_AT", "minutes": int }`（負值 = 提前）；`SUPERSEDED_AT` 但該欄為 NULL → 400 `field=target`；不寫稽核（避免影響 TS 的稽核計數）；回 204 |
| KT3 | `POST /api/internal/test-data/accounts/{userId}/close` | **提供方 SD-IDENTITY**（PRD-000 Draft）；本 SD 發布時過渡實作：執行與 `AuthService.deactivateAccount` 相同的註銷核心（不驗密碼；有未結束訂單 → 400 `field=userId`），同交易呼叫 `KycAccountLifecycle.onAccountClosed`；回 204 |

**KT1 回應**

```json
{
  "sitterId": "uuid",
  "profileExists": true,
  "kycStatus": "SUSPENDED",
  "suspendReason": "多次違規",
  "accountClosedAt": null,
  "records": [ { "recordId", "status", "submittedAt", "supersededAt", "filesDeletedAt", "rejectReason", "reviewerUserId", "reviewedAt",
                 "objectKeys": { "idCardFront", "selfie" }, "detectedFormats": { "idCardFront": "PNG", "selfie": "JPEG" } } ],
  "audits": [ { "action", "operator", "recordId", "beforeStatus", "afterStatus", "reason", "deletionCause", "createdAt" } ],
  "storageObjects": [ "kyc/{sitterId}/{recordId}/id-card-front.png" ],
  "notifications": [ { "notificationId", "type", "recipientUserId", "recipientRole", "mandatory", "emailStatus", "linkPath", "createdAt" } ]
}
```

- `records` 依 `submitted_at` 舊到新；`audits` 依 `created_at`；`operator` = userId 字串或 `"SYSTEM"`；`reason` 為稽核原文（含解除原因，只在內部端點可見）。
- `storageObjects`：`MediaStorageService.listObjects("kyc/{sitterId}/")`（runner SA 需 `storage.objects.list`，SD-ORDER D9 已列）。
- `notifications`：取該保母所有稽核 payload 的 `notificationIds` 聯集 → SD-NOTIFY `NotificationQueryForTest.findByIds`（TS-017 Q-1）。
- 唯讀、不取鎖、不含簽名網址、不寫 log。

**既有 test-data 端點的調整（SD-ORDER §10.4）**

| 端點 | 調整 |
|------|------|
| `provision-account` | 不再寫 `profiles.kyc_status`；不建 `kyc_standings` 列（lazy） |
| `sitter-setup` | `kycStatus`（`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED`）與 `suspended` 改呼叫 `KycTestSupport.setStanding`（寫 `kyc_standings`，不建紀錄、不寫稽核、不發通知）；`suspended=true` 的原因固定「E2E 測試停權」；`suspended=false` 且未帶 `kycStatus` → `VERIFIED`。`PENDING_REVIEW` / `REJECTED` 仍接受（TS-005、TS-018 依賴，§11 決策 13） |
| `cleanup-e2e-journeys` | 呼叫 `KycTestSupport.purgeForUsers`：(1) 唯讀收集 `kyc_records` 物件鍵（含已刪除標記者，以 GCS 實況為準）；(2) 交易內依序硬刪 `kyc_audit_logs` → `kyc_standings` → `kyc_records`（測試帳號範圍，以原生 SQL 繞過 append-only Repository，Q-6）；(3) commit 後交易外刪物件，另以 `kyc/{sitterId}/` 前綴 list 補刪孤兒。順序在 `profiles` / `users` 刪除之前 |

### 6.5 例外類別與對映

| 例外（`application/exception/`） | 帶的資料 | 對映（`TrustExceptionHandler`，`@RestControllerAdvice(basePackageClasses = trust controller 套件)` + 最高優先序，繼承 `AbstractModuleExceptionHandler`） |
|------|---------|------|
| `KycException` | `KycErrorCode code`、`Map payload` | 依 code（§6.6）；取代現行 `KycException(HttpStatus, String, String)` 與 `GlobalExceptionHandler.handleKycException` |
| `IdempotencyException` | `REUSED` / `IN_PROGRESS` | 422 / 409（GLOBAL） |
| `StorageUnavailableException` | — | 503 `STORAGE_UNAVAILABLE` |
| 55P03 / 40P01 / `@Version` 衝突 | — | 409 `ORDER_BUSY` + `Retry-After: 1`（GLOBAL §2.6 基底） |
| `DataIntegrityViolationException` 23505 於 `idx_kyc_sitter_pending_unique` | — | 409 `KYC_STATE_CONFLICT`（`currentStatus` 重新查詢）；其他 23505 → `ORDER_BUSY`；其餘 SQLSTATE → 500 |
| `KycStandingLockNotHeldException` | — | 500（程式錯誤） |

### 6.6 錯誤碼總表（本 SD 使用）

| # | HTTP | code | 來源 | payload | 端點 / 對應 PRD EX |
|---|------|------|------|---------|------|
| 1 | 400 | `VALIDATION_FAILED` | baseline | `field`（`Idempotency-Key` / `idCardFront` / `selfie` / `rejectReason` / `suspendReason` / `unsuspendReason` / `size` / `page`）、`max` | K1、K3、K6–K8；EX-10 |
| 2 | 401 | `UNAUTHENTICATED` | baseline | — | 全部；EX-1 |
| 3 | 403 | `ROLE_MISMATCH` | baseline | — | 全部；EX-2、EX-3 |
| 4 | 403 | `FORBIDDEN` | baseline | — | 只有內部端點驗證失敗 |
| 5 | 404 | `NOT_FOUND` | baseline | — | K1、K2、K9（無 profile，EX-4）；K4–K8（EX-5）；舊端點 |
| 6 | 409 | `KYC_STATE_CONFLICT` | 模組（PRD-017 §5 建議名，本 SD 定案） | `currentStatus`（保母當下 `kyc_status`） | K1、K5–K8；EX-6、EX-7、EX-18、EX-20 |
| 7 | 409 | `ORDER_BUSY` | baseline / GLOBAL §2.6 | —（`Retry-After: 1`） | K1、K5–K8；EX-17 |
| 8 | 409 | `IDEMPOTENCY_IN_PROGRESS` | baseline | — | K1；EX-9 |
| 9 | 422 | `IDEMPOTENCY_KEY_REUSED` | baseline | — | K1；EX-9 |
| 10 | 422 | `KYC_FILE_TYPE_UNSUPPORTED` | 模組（定案） | `field`（`idCardFront` / `selfie`） | K1；EX-11 |
| 11 | 422 | `KYC_FILE_TOO_LARGE` | 模組（定案） | `field`、`maxBytes=5242880` | K1；EX-11 |
| 12 | 503 | `STORAGE_UNAVAILABLE` | baseline | — | K1、K2、K4；EX-12、EX-14 |
| 13 | 500 | `INTERNAL_ERROR` | GLOBAL | — | K1（EX-13）、K5–K8（EX-19） |
| 14 | 429 | `RATE_LIMITED` | baseline | `Retry-After` | 全部（全域限流，BR-21；無 KYC 專屬上限） |

- 冪等記錄：K1 的 201、409 `KYC_STATE_CONFLICT`、422 會記錄並回放；`ORDER_BUSY`、`IDEMPOTENCY_IN_PROGRESS`、503、500 不記錄（刪冪等紀錄，可同 key 重試）。

---

## 7. 副作用

### 7.1 稽核（`kyc_audit_logs`，`KycAuditWriter.write`，`MANDATORY`，與狀態變更同交易）

| 觸發 | action | operator | before → after | reason | payload |
|------|--------|----------|---------------|--------|---------|
| T1 | `KYC_SUBMITTED` | 保母 userId | `UNVERIFIED` / `REJECTED` → `PENDING_REVIEW` | — | `supersededRecordId`（有前一筆時）、`formats` |
| T2 | `KYC_APPROVED` | ADMIN userId | `PENDING_REVIEW` → `VERIFIED` | — | `notificationIds` |
| T3 | `KYC_REJECTED` | ADMIN userId | `PENDING_REVIEW` → `REJECTED` | 退件原因 | `notificationIds` |
| T4 | `SITTER_SUSPENDED` | ADMIN userId | `VERIFIED` → `SUSPENDED` | 停權原因 | `notificationIds`（保母 + 各飼主）、`ownerRecipientCount` |
| T5 | `SITTER_UNSUSPENDED` | ADMIN userId | `SUSPENDED` → `VERIFIED` | 解除原因（唯一儲存處） | `notificationIds` |
| KC1 | `KYC_FILES_DELETED` | `SYSTEM` | — | — | `objectKeys`、`sharedObjectRetained`；欄位 `deletion_cause` = `SUPERSEDED_EXPIRED` / `ACCOUNT_CLOSED` |

- `record_id`：T1–T3、KC1 必填；T4 / T5 填當下 `latest_record_id`（可為 NULL）。
- `KycAuditLogRepository` 繼承 `AppendOnlyRepository`（GLOBAL §4.3），沒有任何 API 可改 / 刪；保存 ≥ 5 年；帳號註銷時保留。log 不印稽核全文（GLOBAL §2.9）。
- 主交易回滾 → 稽核 0 列（AC-1.6、AC-2.8）。

### 7.2 通知（交易內 `NotificationService.enqueue()`，`MANDATORY`）

| 觸發 | type | 收件者 / 角色 | category | mandatory | 標題 / 內文（出處） | linkPath |
|------|------|-------------|----------|-----------|-------------------|----------|
| T2 | `KYC_APPROVED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題、內文皆「實名認證已通過」（BR-19） | `/sitter/kyc` |
| T3 | `KYC_REJECTED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題「實名認證未通過」；內文「實名認證未通過：{rejectReason}」（BR-14 文案、BR-19 含原因與 KYC 頁連結） | `/sitter/kyc` |
| T4 | `SITTER_SUSPENDED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題「帳號已暫停接受新預約」；內文「帳號已暫停接受新預約：{suspendReason}」（BR-14、BR-19） | `/sitter/kyc` |
| T4 | `SITTER_SUSPENDED_OWNER` | 每位未結束訂單飼主一則 / OWNER | `ORDER_AFFAIR`（TS-017 Q-3 預設，CQ-3） | ✗（依偏好） | 標題「保母暫停接受新預約」（CQ-4）；內文「保母 {顯示名稱} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」（BR-19、CQ-18），不含原因 | `/owner/orders`（CQ-4） |
| T5 | `SITTER_UNSUSPENDED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題、內文皆「已恢復接受新預約」，不含原因（BR-6） | `/sitter/kyc` |
| T1、KC1 | 不通知 | — | — | — | PRD 未要求 | — |

- `mandatory=true` = baseline §3.6 CQ-73（2026-12-07 修訂）「給保母的 KYC 通知」：Email 不受 PRD-014 偏好影響（`email_status=PENDING`；測試帳號由 C11 記 `SUPPRESSED_TEST`）。
- 同一飼主不論幾張未結束訂單只發一則（SD-ORDER 查詢回相異 `owner_id`）。飼主可能同時是保母本人以外的任何帳號；保母自己預約自己被 baseline CQ-25 禁止，不會出現。
- 冪等回放、409 重送、排程重跑不產生通知。

### 7.3 失敗處理

| 情境 | 處理 |
|------|------|
| K1 任一上傳失敗 | 同步刪已上傳物件；刪除失敗只記 WARN（含 `objectKey`，不含網址），由 KC2 清除；503，冪等紀錄刪除 |
| K1 交易回滾（409 / 500） | 交易外刪兩物件，失敗交 KC2；409 記錄回放、500 不記錄 |
| K2 / K4 簽名失敗 | 503，整筆不回網址 |
| `enqueue` 例外 | 與轉移同交易，整筆回滾 → 500（EX-19） |
| Resend 失敗 | 轉移已提交、站內通知已寫；SD-NOTIFY C11 重試最多 5 次，4xx 直接 `FAILED`（EX-15） |
| KC1 物件刪除失敗 | 該筆不寫標記與稽核，`failed+1`，下一次排程重試（EX-21） |
| KC1 / KC2 單筆例外 | 該筆回滾、記含 id 的 ERROR log，繼續下一筆 |

---

## 8. 排程與外部服務

### 8.1 排程

| 代號 | Job 名稱 | 端點 | Cron（Asia/Taipei） | 候選（唯讀） | 逐筆處理 | 重跑 |
|------|---------|------|--------------------|------------|---------|------|
| KC1 | `kyc-file-retention` | `/api/internal/cron/kyc/file-retention` | `42 3 * * *`（03:42） | §6.4 KC1 | §4.4：先刪 GCS → 短交易 `FOR UPDATE SKIP LOCKED` 重驗 → 標記 + 稽核 | 已標記者不再被查出；GCS 不存在視為成功 |
| KC2 | `kyc-orphan-cleanup` | `/api/internal/cron/storage/kyc-orphans` | `43 4 * * *`（04:43） | §6.4 KC2 | 刪 GCS，不寫 DB | 天然冪等 |

- **分鐘避開 SD-ORDER §8.3 D5**：已佔用 :00/:01/:02/:03/:05/:06/:07/:08/:10 起每 15 分、C11 個位數 4 / 9、FC2 每小時 :27、每日 01:28、02:11、03:12、03:26、04:13、05:41；KC1 03:42、KC2 04:43 落在空檔分鐘（41–43 區間，且當小時無其他每日 job）。SD-SUPPLY 若新增排程不得使用這兩個時刻。
- 共通：時間預算 50 秒（`app.trust.cron.time-budget=PT50S`）、批次 200、一次只佔 1 條連線、`now` 取注入 `Clock`、一筆失敗不影響其他筆（baseline §3.6 排程規則）。
- `LocalCronSimulator`（local profile）加入 KC1、KC2。

### 8.2 外部服務

| 服務 | 用途 | Mock 開關 | 失敗處理 | 設定 / Secret |
|------|------|----------|---------|--------------|
| GCS | 證件私有物件上傳、V4 簽名 GET（300 秒）、刪除、list | `@Profile("local")` → `LocalMediaStorageServiceImpl`；整合測試用可注入失敗的 fake（上傳 / 刪除 / 簽名） | 上傳 503；簽名 503；刪除失敗交 KC1 重試 / KC2 | `gcp.storage.bucket-name`；Cloud Run attached SA 簽名（`iam.serviceAccounts.signBlob`） |
| Resend | Email | SD-NOTIFY 負責 | SD-NOTIFY C11 重試 | SD-NOTIFY |

### 8.3 設定（`app.trust.kyc.*`，可由環境變數覆寫）

| 參數 | 值 | 出處 |
|------|----|------|
| `max-file-bytes` | 5242880 | BR-8 |
| `signed-url-ttl` | PT5M | BR-12 |
| `superseded-file-retention` | P30D（暫定，NFR-008 核准後覆核） | BR-13 |
| `orphan-min-age` | PT24H | 技術決策 10 |
| `lock-timeout` | 3s | baseline §3.6 |
| `reject-reason-max` / `suspend-reason-max` / `unsuspend-reason-max` | 500 / 300 / 300 | BR-5、BR-6 |
| `app.trust.cron.batch-size` / `time-budget` | 200 / PT50S | SD-ORDER §8.1 同值 |

### 8.4 部署清單（只列；雲端變更須使用者當次同意）

| # | 項目 | 內容 | 驗證 |
|---|------|------|------|
| T-D1 | 發布順序 | 第一次發布：後端（expand 遷移）→ 前端，連續執行；第二次發布（前端驗收後）：contract 遷移 | 部署後 TS-017 / TS-JOURNEY-05 綠燈；contract 前 `gcloud run revisions list` 確認舊 revision 無流量 |
| T-D2 | Cloud Scheduler | 建立 KC1、KC2 兩支 job：HTTP POST、`X-Internal-Secret`、時區 Asia/Taipei、`attempt-deadline` 60s、重試 0 | 手動觸發各一次回 200 |
| T-D3 | GCS 權限（唯讀核對） | runner SA 對 bucket 有 `storage.objects.list` / `delete` / `create`、`signBlob`（SD-ORDER D9 已列）；lifecycle 規則不含 `kyc/` | KC2 手動觸發成功 |
| T-D4 | 滾動部署空窗 | expand 發布到前端部署完成之間，舊 revision 若處理 KYC 寫入，只寫 `profiles.kyc_status`（新程式不讀）；產品未上線，安排在無 ADMIN 審核操作時部署，部署後以 KT1 抽查 | 部署後比對 `profiles.kyc_status` 與 `kyc_standings` 無差異（唯讀 SQL） |

### 8.5 既有程式改寫清單（遷移影響）

| # | 檔案（現況） | 現況 | 處置 |
|---|------------|------|------|
| M1 | `SitterKycController` | `/api/sitter/kyc`、`/status`、`/media/{type}`、`/open`；`@RequirePlan(FREE)`；舊包裝格式 `{code:200,data}` | 改為 K1 / K2 / K9；刪 `/open`、`/media`、`/status`；移除 `@RequirePlan`；回應改 GLOBAL 格式 |
| M2 | `AdminKycController` | 詳情以 `recordId`、review 單一端點收 `action`、停權不收原因下限、解除不收原因；全部要 `Idempotency-Key`（`LegacyIdempotencyService`，重複回 409 `DUPLICATE_REQUEST`）；簽名網址另開端點 | 改為 K3–K8；不收 `Idempotency-Key`；信用分數兩支端點移到 `AdminTrustScoreController`（路徑不變） |
| M3 | `KycService` / `KycServiceImpl` | 單一交易內上傳 GCS（交易內外部 I/O）、信任客戶端 `Content-Type`（G-15）、狀態檢查無鎖、稽核寫 `log_user_action`、通知走 `@Async AFTER_COMMIT`、每小時 5 次上限（BR-21 已移除）、簽名 10 分鐘、`setOpen(false)` | 拆為 `KycSubmissionService`、`KycReviewService`、`SitterSuspensionService`、`KycQueryService`、`KycStandingLock`、`KycFileInspector`、`KycAuditWriter`、`KycNotifier`、`KycFileRetentionJob`、`KycOrphanCleanupJob`；信用分數方法移到 `LegacyTrustScoreService`（行為不變） |
| M4 | `TransitionalSitterStandingQuery` | 讀 `profiles.kyc_status`、`SUSPENDED` 壓成 `VERIFIED` | 刪除，改 `SitterStandingQueryImpl`（§2.3.1） |
| M5 | `BookingRules` | `sitterStandingQuery.get(id).verified()` | 改 `kycPassed()` |
| M6 | `TransitionalSubscriptionQuery` | 停權讀 `profiles.kyc_status = SUSPENDED` | 改呼叫 `SitterStandingQuery.get(id).suspended()` |
| M7 | `Profile` 實體 | 映射 `kyc_status`、`is_open` | 移除兩個映射（欄位於 contract 刪） |
| M8 | `SitterPublicProfileServiceImpl`、`PublicProfileResponse` | `gated`、「保母休息中」、`isOpen`、`kycStatus` 讀 profile | 過渡：改讀 `SitterStandingQuery`、移除 `isOpen`；完整改寫歸 SD-SUPPLY（PRD-018 BR-9） |
| M9 | `FavoriteSitterService`、`FavoriteSitterDto`、`ReferralService` | 讀 `isOpen` | 過渡：移除 `isOpen` 條件，KYC 改 `SitterStandingQuery.getAll`；完整改寫歸 SD-SUPPLY / PRD-010 |
| M10 | `AuthService` | 建 profile 時寫 `kycStatus`；`deactivateAccount` 無 KYC 處理 | 移除 `kycStatus` 寫入；`deactivateAccount` 同交易呼叫 `KycAccountLifecycle.onAccountClosed`（過渡，CQ-10） |
| M11 | `PaymentService`（收款帳號建 profile） | 寫 `kycStatus("UNVERIFIED")` | 移除 |
| M12 | `AdminKycController` 信用分數、`SitterTrustScoreDto.kycStatus` | 逐筆 `userRepository.findById`（N+1）讀 profile kycStatus | 只把 `kycStatus` 改為 `SitterStandingQuery.getAll`；其餘留待 PRD-020 |
| M13 | `NotificationListener`、`KycReviewedEvent`、`SitterSuspendedEvent`、`SitterUnsuspendedEvent` | `@Async AFTER_COMMIT` 呼叫 `createNotification`（失敗不補） | 三個 handler 與事件刪除，改交易內 `enqueue` |
| M14 | `NotificationService.enqueue`、`NotificationCommand`、`NotificationTemplates` | 類別寫死 `ORDER_AFFAIR` | 新增 `category`（預設 `ORDER_AFFAIR`）、5 個範本、`NotificationQueryForTest.findByIds`（SD-NOTIFY 過渡，CQ-2） |
| M15 | `MediaStorageService.uploadKycFile`（GCS / Local） | 物件鍵 `kyc/{sitterId}/{type}.{客戶端副檔名}`，重提覆寫舊物件 | 刪除方法；改 `uploadPrivateIfAbsent` + §5.2 鍵 |
| M16 | `KycException`、`GlobalExceptionHandler.handleKycException` | 自訂 HttpStatus + `MSG_DATA_*` 碼 | 改 §6.5 |
| M17 | `KycRecord`（`BaseEntity`）、`KycRecordRepository`（`JpaRepository`、`findPendingWithUser` JOIN `User`） | 舊基底、跨模組 JOIN 實體 | `AuditedEntity`；查詢改 §6.3 K3；新增 `KycStanding`、`KycAuditLog`（`AppendOnlyRepository`） |
| M18 | `E2eTestSetupService`、`TestDataRequests` | 直寫 `profiles.kyc_status` | 改 `KycTestSupport.setStanding`（§6.4） |
| M19 | `E2eJourneyDataCleanupService` | 只刪 `kyc_records` | 改呼叫 `KycTestSupport.purgeForUsers`（§6.4） |
| M20 | `LegacyIdempotencyService` | KYC 仍使用 | KYC 不再使用（只剩照護記事 / 媒體） |
| M21 | `InternalCronController`、`InternalTestDataController` | — | 新增 KC1、KC2、KT1、KT2、KT3 |
| M22 | 前端 `kycApi.ts`、`SitterKycSubmit`、`AdminKycList`、`AdminKycDetail`、`AppHeader`（`${currentRole}-kyc-banner`）、`routes.tsx` | 舊路徑、舊 testid、`/admin/kyc/:kycRecordId`、橫幅讀 `/sitter/kyc/status` | 依 §9 改寫；`AdminKycDetail` 改以 `sitterId` 定位並合併停權工具 |
| M23 | E2E spec | `sitter-kyc-banner.spec.ts`、`admin-kyc-detail.spec.ts`、`ui-layout-contrast.spec.ts`（N1、U7、K9、K10、L2）、`journeys/trust-gating-boundary.spec.ts`、`journeys/sitter-onboarding.spec.ts`（`PUT /api/sitter/kyc/open` 步驟） | 依 TS-017、TS-JOURNEY-05 / 01 重寫，testid 依 §10.3 對照 |
| M24 | `docs/api/openapi.json` | 舊端點 | 重新產生 |

---

## 9. 前端

### 9.1 路由

| 路由 | 角色 | 呼叫端點 | 載入 | 空 | 錯誤 | 無權限 | 主要 testid |
|------|------|---------|------|----|------|-------|------------|
| 保母端全頁（`AppHeader` 橫幅） | SITTER | K9 | 不顯示橫幅 | `VERIFIED` → 無橫幅 | K9 失敗 → 不顯示橫幅（不擋頁面） | 非 SITTER 不呼叫 | `sitter-kyc-banner`（點擊導向 `/sitter/kyc`） |
| `/sitter/kyc`（TID-1，沿用） | SITTER | K2、K1 | 狀態區骨架 | 從未提交：只顯示表單與告知文案 | 404「找不到保母資料」；503「檔案服務暫時無法使用」（不顯示證件圖） | 非 SITTER：「請切換至保母身分」 | `sitter-kyc-status-badge`、`sitter-kyc-reject-reason`、`sitter-kyc-collection-notice`、`sitter-kyc-form`、`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit`、`sitter-kyc-input-id-card-front-error`、`sitter-kyc-input-selfie-error`、`sitter-kyc-error`、`sitter-kyc-image-id-card-front`、`sitter-kyc-image-selfie` |
| `/admin/kyc`（TID-6，沿用） | ADMIN | K3 | 清單骨架 | `admin-kyc-pending-empty`「目前沒有待審核的認證申請」 | 重試按鈕 | 非 ADMIN 不顯示選單 | `admin-kyc-pending-row-{sitterId}`、`admin-kyc-pending-row-{sitterId}-email`、`-full-name`、`-submitted-at`、`admin-kyc-pending-btn-prev-page`、`admin-kyc-pending-btn-next-page`、`admin-kyc-lookup-input-sitter-id`、`admin-kyc-lookup-btn-submit` |
| `/admin/kyc/sitters/:sitterId`（TID-10 / TID-14，新；取代 `/admin/kyc/:kycRecordId`） | ADMIN | K4、K5、K6、K7、K8 | 詳情骨架 | 無紀錄：`admin-kyc-sitter-no-record`「尚無認證資料」（仍可依狀態停權 / 解除） | 404「找不到此認證申請」；503「檔案服務暫時無法使用」 | 同上 | `admin-kyc-sitter-status-badge`、`admin-kyc-sitter-email`、`admin-kyc-sitter-full-name`、`admin-kyc-sitter-submitted-at`、`admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie`、`admin-kyc-sitter-reject-reason`、`admin-kyc-sitter-suspend-reason`、`admin-kyc-sitter-btn-approve`、`admin-kyc-sitter-input-reject-reason`、`admin-kyc-sitter-btn-reject`、`admin-kyc-sitter-input-suspend-reason`、`admin-kyc-sitter-btn-suspend`、`admin-kyc-sitter-input-unsuspend-reason`、`admin-kyc-sitter-btn-unsuspend`、`admin-kyc-sitter-error` |

- 詳情頁依 `kycStatus` 顯示動作區：`PENDING_REVIEW` → 核准 / 退件；`VERIFIED` → 停權；`SUSPENDED` → 解除停權；其他無動作。
- `/admin/kyc` 的 sitterId 查詢框是 PRD-020「保母管理」入口完成前的過渡入口（CQ-6）。

### 9.2 共通行為

- **徽章 / 橫幅文案**依 PRD-017 BR-14（`UNVERIFIED`「未認證」/「尚未完成實名認證，完成後才能接受預約」；`PENDING_REVIEW`「審核中」/「資料審核中，審核結果將以通知告知」；`REJECTED`「未通過」/「實名認證未通過：{退件原因}」；`SUSPENDED`「已停權」/「帳號已暫停接受新預約：{停權原因}」；`VERIFIED`「已認證」/ 無橫幅）。ADMIN 徽章用同一組徽章字。頁面不得出現「工作天」。
- 上傳表單只在 `UNVERIFIED` / `REJECTED` 顯示；告知文案 `sitter-kyc-collection-notice`「證件僅供平台實名審核使用，只有您與平台管理員可檢視」在表單上方。
- 選檔後先依 SD-FRONTEND-SPEC §2.7 重新編碼（維持原格式 JPEG / PNG、長邊 ≤ 4096 px），再檢查格式與 ≤ 5 MB；不符顯示欄位錯誤、不送出；只選一張即送出 → 另一欄「請選擇檔案」。
- `Idempotency-Key` 在按下送出時產生，同一次送出的重試（503 / 500 / `ORDER_BUSY` / `IDEMPOTENCY_IN_PROGRESS`）沿用；失敗後保留已選檔案；改選檔案後重新送出產生新 key。成功後使 K2、K9 query 失效重抓。
- ADMIN 409 `KYC_STATE_CONFLICT`：`payload.currentStatus` 等於本次目標（核准 → `VERIFIED`、退件 → `REJECTED`、停權 → `SUSPENDED`、解除 → `VERIFIED`）→ 不顯示錯誤，重抓 K4；否則 `admin-kyc-sitter-error`「此申請狀態已變更」並重抓 K4（BR-23）。按鈕送出中停用。
- 證件圖只用 K2 / K4 回傳的簽名網址放進 `img`；網址 5 分鐘後過期，重新進頁或點「重新載入」重抓。
- 時間顯示 Asia/Taipei `YYYY/MM/DD HH:mm`（PRD-017 AC-2.1）。
- 錯誤一律經 `getApiError(e)` 讀 `code`（SD-ORDER §9.2）。

**錯誤碼文案（PRD-017 §7 建議文案；SD-FRONTEND-SPEC 尚無錯誤碼對照表，先以本表為準）**

| code | 保母端 | ADMIN 端 |
|------|-------|---------|
| `KYC_STATE_CONFLICT` | 「目前狀態無法提交」並重抓 K2 | 見上（BR-23） |
| `KYC_FILE_TYPE_UNSUPPORTED` | 「僅支援 JPG / PNG」（欄位旁） | — |
| `KYC_FILE_TOO_LARGE` | 「檔案不可超過 5 MB」（欄位旁） | — |
| `VALIDATION_FAILED` | 缺檔：「請選擇檔案」 | 依 `field`：「請填寫退件原因（最多 500 字）」/「請填寫停權原因（最多 300 字）」/「請填寫解除停權原因（最多 300 字）」 |
| `STORAGE_UNAVAILABLE` | 「檔案服務暫時無法使用，請稍後再試」 | 同左 |
| `INTERNAL_ERROR` | 「系統忙碌，請稍後再試」 | 同左 |
| `ORDER_BUSY` | 同 key 自動重試一次，仍失敗「系統忙碌，請稍後再試」 | 同左（無 key） |
| `IDEMPOTENCY_KEY_REUSED` | 「請重新送出」（下一次產生新 key） | — |
| `ROLE_MISMATCH` | 「請切換至保母身分」 | 「無權限」 |
| `NOT_FOUND` | 「找不到保母資料」 | 「找不到此認證申請」 |

---

## 10. 測試設計

### 10.1 整合測試類別（Testcontainers PostgreSQL、真 JWT filter chain、注入 `Clock`、GCS fake；`@DisplayName` 以 `PRD-017 AC-x.y` 開頭）

| 類別 | 涵蓋 |
|------|------|
| `KycSubmitIntegrationTest` | AC-1.1、1.4、1.5（情境 2–5）、1.8；判斷順序（403 先於 400、404 先於 400、400 先於 409、409 先於 422）；物件鍵副檔名與 `Content-Type` |
| `KycFileInspectorTest`（單元） | magic bytes：HTML / SVG / GIF / 截斷 JPEG / PNG 檔頭後接 HTML / polyglot / 0 byte / 副檔名大寫 |
| `KycSubmitIdempotencyIntegrationTest` | AC-1.2；回放先於 409；處理中 409；422 / 409 回放；503 / 500 不記錄可重試；回放 body 不含網址 |
| `KycSubmitConcurrencyIntegrationTest` | AC-1.3 情境 2（兩條執行緒 + latch，落敗者兩物件被刪；刪除失敗時 KC2 清除） |
| `KycSubmitFailureIntegrationTest` | AC-1.6 兩情境；稽核 0 列 |
| `KycSignedUrlIntegrationTest` | AC-3.2（`X-Goog-Expires=300`、只回最新一筆、`kyc_records` 與 `idempotency_records` 不含 `X-Goog-`）、AC-3.5 |
| `KycAccessControlIntegrationTest` | AC-1.8、AC-3.3、AC-3.4；每支端點 SEC-AZ-1 適用案例；拒絕回應不含網址；舊端點 404（Q-8） |
| `KycAdminReviewIntegrationTest` | AC-2.1（排序、`size=101`）、AC-2.2、AC-2.3、AC-2.6 情境 1、2、5 |
| `SitterSuspensionIntegrationTest` | AC-2.4（真 E31 / E1 / E6 / F3；飼主通知去重、`COMPLETED` 不通知、公開設定不變）、AC-2.5、AC-2.6 情境 3、4；無紀錄的 VERIFIED 可停權 / 解除 |
| `KycAdminConcurrencyIntegrationTest` | AC-2.7（核准 vs 退件、解除 vs 解除、停權 vs 解除）；鎖逾時 409 `ORDER_BUSY`；`@Version` 防線（繞過鎖直接併發更新） |
| `KycAuditAtomicityIntegrationTest` | AC-2.8 情境 1；EX-19（停權時 enqueue 例外 → 500，standing、稽核、通知 0） |
| `KycNotificationIntegrationTest` | AC-2.8 情境 2；`mandatory`、類別、文案參數、保母已關閉所有可關閉類別仍 `PENDING` |
| `KycBookabilityIntegrationTest` | AC-2.2 / 2.5 情境 3 的 E31 `BOOKABLE`；PRD-017 BR-2 對應 |
| `KycFileRetentionCronIntegrationTest` | AC-3.6 三情境（秒級邊界）、AC-3.7；共用舊物件鍵不刪；重跑 `processed=0`；自動觸發跳過測試帳號 |
| `KycOrphanCleanupIntegrationTest` | 未引用物件刪除、`PROCESSING` 冪等紀錄時不刪、24 小時門檻 |
| `SitterStandingQueryIntegrationTest` | 無列 → `UNVERIFIED`；`SUSPENDED` 原值；`getAll` 單一查詢、> 200 拋例外 |
| `KycTestDataEndpointsIntegrationTest` | KT1 形狀、KT2、KC1 / KC2 `sitterId` 範圍與非測試帳號 404、cleanup 刪稽核列與物件 |
| `KycMigrationIntegrationTest` | expand 遷移於含舊資料（`SUSPENDED`、已註銷、多筆共用物件鍵）的 DB 上執行後的回填結果 |
| ArchUnit `TrustModuleBoundaryArchTest` | `kyc_*` Repository 只准本模組使用；`KycTestSupport` 只准 test-data / cleanup 呼叫；全域 `AuditAppendOnlyArchTest` 涵蓋 `KycAuditLogRepository` |
| `LogRedactionIntegrationTest`（GLOBAL 既有，補案例） | K2 / K4 簽名後 log 不含 `X-Goog-Signature=` |

### 10.2 TS 需要的後端支援

| 項目 | 契約 | 提供方 |
|------|------|--------|
| 唯讀檢查 | KT1 | 本 SD（+ SD-NOTIFY `findByIds`） |
| 紀錄時間平移 | KT2 | 本 SD |
| 帳號註銷 | KT3 | SD-IDENTITY（過渡由本次發布實作） |
| 排程觸發 | KC1、KC2 帶 `?sitterId=` | 本 SD |
| 保母狀態造資料 | `sitter-setup` 的 `kycStatus` / `suspended`（§6.4） | 本 SD 過渡方法 |
| 通知偏好關閉所有可關閉類別 | `sitter-setup.emailPreferences` 擴充 | SD-NOTIFY（KYC 保母通知為 mandatory，不影響本卡斷言） |
| Cleanup | `KycTestSupport.purgeForUsers` | 本 SD |

### 10.3 TS 佔位符對照（TS-017 §0.2–§0.4、§5.1；TS-JOURNEY-05 沿用）

| 佔位符 | 定案 |
|--------|------|
| `K1` | `POST /api/sitter/kyc/submissions`（multipart `idCardFront`、`selfie`；`Idempotency-Key`；201 `recordId`、`kycStatus`、`submittedAt`） |
| `K2` | `GET /api/sitter/kyc`（`kycStatus`、`suspendReason`、`latestRecord.recordId` / `status` / `submittedAt` / `rejectReason` / `files.idCardFront.url` / `files.selfie.url`；從未提交時 `latestRecord` **不輸出**） |
| （新增）`K9` | `GET /api/sitter/kyc/summary`（橫幅；TS 可不直接呼叫） |
| `K3` | `GET /api/admin/kyc/pending?page=&size=`（`content[].recordId` / `sitterId` / `email` / `fullName` / `submittedAt`、`page`、`size`、`totalElements`） |
| `K4` | `GET /api/admin/kyc/sitters/{sitterId}`（`latestRecord.recordId` 即「取最新 recordId」） |
| `K5` | `POST /api/admin/kyc/records/{recordId}/approve`（無 body） |
| `K6` | `POST /api/admin/kyc/records/{recordId}/reject`（`rejectReason`） |
| `K7` | `POST /api/admin/kyc/sitters/{sitterId}/suspend`（`suspendReason`） |
| `K8` | `POST /api/admin/kyc/sitters/{sitterId}/unsuspend`（`unsuspendReason`，欄位名定案） |
| `KT1` | `GET /api/internal/test-data/kyc/sitters/{sitterId}/inspect`（§6.4；TS 的 `detectedFormats.front` → `detectedFormats.idCardFront`；`objectKeys`（front / selfie）→ `objectKeys.idCardFront` / `objectKeys.selfie`；`notifications[].linkPath`） |
| `KT2` | `POST /api/internal/test-data/kyc/records/{recordId}/shift-time`（`target` = `SUPERSEDED_AT` / `SUBMITTED_AT`、`minutes`） |
| `KT3` | `POST /api/internal/test-data/accounts/{userId}/close`（SD-IDENTITY 擁有，過渡實作） |
| `KC1` | `POST /api/internal/cron/kyc/file-retention?sitterId=`（`processed`、`skipped`、`failed`） |
| `KC2` | `POST /api/internal/cron/storage/kyc-orphans?sitterId=`（`processed`） |
| `N1` | 不變：`GET /api/notifications?role=SITTER` 或 `OWNER`（GLOBAL §4.4；`content[].title` / `content` / `linkUrl` / `type`） |
| 稽核 `action` | 提交 `KYC_SUBMITTED`、核准 `KYC_APPROVED`、退件 `KYC_REJECTED`、停權 `SITTER_SUSPENDED`、解除停權 `SITTER_UNSUSPENDED`、刪除 `KYC_FILES_DELETED` |
| `deletionCause` | 被取代逾期 `SUPERSEDED_EXPIRED`；帳號註銷 `ACCOUNT_CLOSED` |
| 通知 `type` | 核准 `KYC_APPROVED`；退件 `KYC_REJECTED`；停權（保母）`SITTER_SUSPENDED`；停權（飼主）`SITTER_SUSPENDED_OWNER`；解除 `SITTER_UNSUSPENDED`；KYC 頁連結 `linkPath=/sitter/kyc` |
| 錯誤碼 | `KYC_STATE_CONFLICT`、`KYC_FILE_TYPE_UNSUPPORTED`、`KYC_FILE_TOO_LARGE` 定案（PRD 建議名照用）；EX-17 的碼 = `ORDER_BUSY` |
| `TID-1` | 路由 `/sitter/kyc` |
| `TID-2` | `sitter-kyc-input-id-card-front` |
| `TID-3` | `sitter-kyc-input-selfie` |
| `TID-4` | `sitter-kyc-btn-submit` |
| `TID-5` | 欄位錯誤 `sitter-kyc-input-id-card-front-error`、`sitter-kyc-input-selfie-error`；頁面錯誤 `sitter-kyc-error` |
| `TID-6` | 路由 `/admin/kyc` |
| `TID-7` | `admin-kyc-pending-row-{sitterId}` |
| `TID-8` | `admin-kyc-pending-row-{sitterId}-email`、`admin-kyc-pending-row-{sitterId}-full-name`、`admin-kyc-pending-row-{sitterId}-submitted-at` |
| `TID-9` | `admin-kyc-pending-empty` |
| `TID-10` | 路由 `/admin/kyc/sitters/{sitterId}` |
| `TID-11` | `admin-kyc-sitter-status-badge`、`admin-kyc-sitter-email`、`admin-kyc-sitter-full-name`、`admin-kyc-sitter-submitted-at`、`admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie` |
| `TID-12` | `admin-kyc-sitter-btn-approve` |
| `TID-13` | `admin-kyc-sitter-input-reject-reason`、`admin-kyc-sitter-btn-reject` |
| `TID-14` | 同 `TID-10` 路由；`admin-kyc-sitter-input-suspend-reason`、`admin-kyc-sitter-btn-suspend`、`admin-kyc-sitter-input-unsuspend-reason`、`admin-kyc-sitter-btn-unsuspend` |
| `TID-15` | `admin-kyc-sitter-error` |
| `TID-16` | `sitter-kyc-form` |

### 10.4 TS-017 §5.1 待釐清問題的答覆

| # | 決定 / 預設 |
|---|-----------|
| Q-1 | 不改 `notifications` 表：轉移時把 `enqueue` 回傳的 notification id 寫入稽核 payload `notificationIds`，KT1 以 SD-NOTIFY `findByIds` 取回（§6.4、§11 決策 7） |
| Q-2 | 可：KT1 以 GCS list `kyc/{sitterId}/` 取得，runner SA 已需 `storage.objects.list`（SD-ORDER D9）；只限測試帳號 |
| Q-3 | 飼主停權通知類別 `ORDER_AFFAIR`（採建議預設，CQ-3 待使用者確認）；O1–O4 偏好開 → `SUPPRESSED_TEST`，偏好關 → `SKIPPED_PREFERENCE` |
| Q-4 | 註銷完成 = SD-IDENTITY 註銷交易提交（現況 `users.is_deleted=true`），同交易呼叫 hook 寫 `account_closed_at`；實體檔於下一次 KC1 刪除；KT3 直接走註銷核心；E2E 以 `KC1 ?sitterId=` 立即處理 |
| Q-5 | **不採 TS 建議**：`sitter-setup` 仍接受 `PENDING_REVIEW` / `REJECTED`（TS-005 `S-kyc`、TS-018 `S-pending` / `S-kyc` / `U` 依賴）；無紀錄時 K2 / K4 不輸出 `latestRecord`、K3 不列出、K5 / K6 無目標可用。TS-017 仍一律以真實 K1 / K6 造這兩種狀態 |
| Q-6 | 是：`cleanup-e2e-journeys` 硬刪測試帳號的 `kyc_audit_logs`、`kyc_standings`、`kyc_records` 與物件（`KycTestSupport.purgeForUsers` 原生 SQL，ArchUnit 限呼叫者） |
| Q-7 | 忽略回 200；K2 不宣告任何 query 參數 |
| Q-8 | 帶有效 token → 404 `NOT_FOUND`（GLOBAL §6.2 未映射路徑）；無 token → 401 |
| TS-J05 Q-2 | 已決（使用者 2026-12-07）：公開檔案顯示名稱，退回帳號顯示名稱（§2.4） |
| TS-J05 Q-7 | 已決（使用者 2026-12-07）：T4 / T5 只看認證狀態，不要求有紀錄（§3.3） |

---

## 11. 技術決策

| # | 決策 | 選擇 | 捨棄方案與理由 |
|---|------|------|---------------|
| 1 | 認證狀態存放 | 新表 `kyc_standings`（本 SD 擁有、每保母一列） | 沿用 `profiles.kyc_status`：`profiles` 同時承載 IDENTITY（角色 profile）與 SUPPLY（公開檔案）欄位，三個 SD 共寫一列違反表擁有權；鎖 `profiles` 列會與公開檔案編輯互相阻塞 |
| 2 | 轉移序列化 | 全部 5 個轉移都鎖 `kyc_standings` 列（`FOR UPDATE`、3 秒） | 只用條件 UPDATE：拿不到 `before_status` 給稽核、T2 / T3 需同時檢查紀錄列；advisory lock：已有自然列鍵，列鎖較直觀且無 pgbouncer 疑慮 |
| 3 | 狀態列建立時機 | lazy：無列 = `UNVERIFIED`，第一次寫入時 `INSERT ... ON CONFLICT DO NOTHING` | 建 profile 時同步建立：需要 SD-IDENTITY 新 hook，且 lazy 建立的舊 profile 仍要補 |
| 4 | 稽核表 | 新 `kyc_audit_logs` | `order_logs`：必須掛訂單；`log_user_action`：歸 SD-IDENTITY、無前後狀態 / 原因欄、現況 `REQUIRES_NEW` |
| 5 | 物件鍵 | `kyc/{sitterId}/{recordId}/{part}.{ext}` | 舊固定鍵：重提覆寫舊紀錄的物件，BR-13(b)「舊紀錄保留 30 天」不可能成立；也讓交易失敗刪除可能刪到別筆 |
| 6 | 鎖逾時 / `@Version` 的錯誤碼 | 沿用 409 `ORDER_BUSY` + `Retry-After: 1` | 新碼 `KYC_BUSY`：GLOBAL §2.6 已把 55P03 / 40P01 / `@Version` 在所有重建模組統一對映為 `ORDER_BUSY`，另開碼需改 GLOBAL 與前端共通處理；名稱不貼切屬已知代價 |
| 7 | 測試查詢 KYC 通知 | 稽核 payload 記 `notificationIds` | `notifications` 新增 `related_sitter_id`：改 SD-NOTIFY 表結構與索引，只為測試用途 |
| 8 | 橫幅資料來源 | 獨立 K9（不簽網址） | 重用 K2：每個保母頁載入都呼叫 IAM `signBlob` 兩次，且 GCS 故障時連橫幅都 503 |
| 9 | 遷移策略 | expand / contract 兩次發布 | 一次刪欄（SD-ORDER 作法）：違反「遷移相容前一版程式」，滾動部署時舊 revision 讀 `profiles.kyc_status` / `is_open` 會失敗 |
| 10 | 孤兒清除 | 列舉 `kyc/` 前綴比對 `kyc_records`，24 小時年齡門檻 + `PROCESSING` 冪等紀錄保護 | 上傳槽位表（SD-FULFILL 作法）：KYC 量小、每次提交多一張表寫入不值得 |
| 11 | 檔案刪除順序 | 先刪 GCS、成功後短交易寫標記與稽核 | 先寫標記：GCS 失敗會留下「已刪除」但檔案仍在的紀錄（NFR-003 SEC-AUDIT-1 [3]） |
| 12 | ADMIN 頁面 | 審核與停權合併在 `/admin/kyc/sitters/:sitterId` | 分兩頁：兩者都以保母為單位、資料同源，分頁只多一次導航 |
| 13 | `sitter-setup` 的 `PENDING_REVIEW` / `REJECTED` | 繼續接受、不建紀錄 | 拒絕（TS-017 Q-5 建議）：會打壞 TS-005、TS-018 既有前置；造假紀錄：物件不存在，簽名網址 GET 會 404 |
| 14 | 檔案檢查順序 | 逐檔（`idCardFront` → `selfie`）、每檔先大小再 magic bytes | 先型別：讀檔頭前就能以大小拒絕；整批收集多個錯誤：回應只能有一個 code |
| 15 | 簽名讀取 | 每次請求即時簽名，不快取 | 實例快取（SD-FULFILL 決策 13）：KYC 讀取頻率低，快取省不了多少，且 300 秒 TTL 快取後剩餘時間更短 |

## 12. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | **SD-ORDER 修訂**（Approved 文件的介面變更）：新增 `OrderQueryService.findOwnerIdsWithUnfinishedOrders(sitterId)`；`SitterStanding.kycStatus` 改回五值原值、`verified()` 改名 `kycPassed()`；`TransitionalSubscriptionQuery` 停權來源改 `SitterStandingQuery` | 依本 SD §2.3.1、§2.4 修訂；屬純新增唯讀查詢與過渡實作替換、不動 AC，建議以「核准後同步介面」處理、SD-ORDER 狀態維持 Approved（需使用者同意） | Open |
| CQ-2 | **SD-NOTIFY 過渡變更**：`NotificationCommand` 加 `category`、5 個範本、`NotificationQueryForTest.findByIds` | 本 SD 發布時一併實作，SD-NOTIFY 撰寫時接手 | Open |
| CQ-3 | 飼主停權通知的 PRD-014 偏好類別 | `ORDER_AFFAIR`（TS-017 Q-3 建議值） | Open（採預設，待使用者確認） |
| CQ-4 | 飼主停權通知的標題、連結，及公開顯示名稱與帳號姓名皆空時的寫法 | 標題「保母暫停接受新預約」；連結 `/owner/orders`；兩者皆空時內文以「您預約的保母」取代「保母 {顯示名稱}」 | Open |
| CQ-5 | 保母 KYC 通知標題（PRD 只給內文 / 橫幅字） | 依 §7.2（取自 BR-14 橫幅與 BR-19 字面） | Open |
| CQ-6 | PRD-020 保母管理入口未定，ADMIN 如何進入非待審保母的停權頁 | 過渡：`/admin/kyc` 以 sitterId 查詢；PRD-020 改寫時改為 Email 搜尋 / 保母清單 | Open |
| CQ-7 | 遷移前已停權的保母沒有原因 | 回填「遷移前停權，原因未記錄」 | Open |
| CQ-8 | `profiles.is_open` 由誰刪（PRD-017 BR-22 與 PRD-018 §9 都提到） | 由本 SD contract 遷移刪；SD-SUPPLY 只移除讀取，不重複刪欄 | Open（需與 SD-SUPPLY 對齊） |
| CQ-9 | 與 SD-SUPPLY 同期撰寫的 Flyway 版號衝突 | 本 SD 用 `V20261207_1x`，SD-SUPPLY 用其他區段；實作時以屆時最大號 + 1 為準 | Open（需與 SD-SUPPLY 對齊） |
| CQ-10 | SD-IDENTITY 未撰寫：帳號註銷 hook 與 KT3 的提供方 | 本次發布在 `AuthService.deactivateAccount` 過渡呼叫 `onAccountClosed`、過渡實作 KT3；SD-IDENTITY 撰寫時列入其依賴並接手 | Open |
| CQ-11 | 停權與送單 / 飼主清單的跨模組競爭（停權交易查飼主時，同時新建的訂單不會收到停權通知；送單可能讀到停權前狀態） | 接受，不跨模組加鎖（該訂單仍會在報價時被 403 擋下） | Open |
| CQ-12 | 文件狀態：架構師角色規則寫 In Review、本次指派寫 Draft | 依指派維持 Draft，自審後改 In Review | Open |

## 13. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-07 | 建立：依 Approved PRD-017（AC 23 條）設計 KYC 狀態機、`kyc_standings` / `kyc_records` / `kyc_audit_logs`、expand / contract 遷移、K1–K9、KT1–KT3、KC1–KC2、通知與稽核、前端路由與 testid；定案 TS-017 佔位符與 Q-1 ~ Q-8；寫回使用者 2026-12-07 決定（飼主通知顯示名稱、無紀錄 VERIFIED 可停權）。狀態 Draft | PRD-017 核准（使用者 2026-12-07） |
