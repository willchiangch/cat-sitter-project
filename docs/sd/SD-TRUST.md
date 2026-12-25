# SD-TRUST: 信任風控設計文件（保母實名認證與停權）

| 項目 | 內容 |
|------|------|
| 狀態 | Approved （範圍與歸屬；PRD-019 / 010 / 029 細部設計待下一輪 /sd，核准前不得 /dev） |
| 建立日期 | 2026-12-07 |
| 涵蓋 PRD | PRD-017（Approved 2026-12-07，本版完整設計）；PRD-010（信任邀請、信任圈、婉拒後轉介；Approved 2026-12-25（2026-12-24 核准後因 BR-13 / AC-3.3 轉介 Email 修訂退回，2026-12-25 重新核准））、PRD-029（保母管理清單與內部信用指標，Approved 2026-12-24）：本版只登記範圍、歸屬與待設計項（§2.6），另設計 P10-0 暫時收緊（§2.6.1），API、DDL、狀態機與 AC 對應待下一輪 /sd 增補。PRD-020 已改歸 SD-ORDER（PRD-020 CQ-11，2026-12-24），不再屬本 SD |
| 擁有的 Table | `kyc_standings`（新，保母認證狀態，每位保母至多一列）、`kyc_records`（既有，改造）、`kyc_audit_logs`（新，KYC 稽核，append-only）。2026-12-24 起另擁有（設計待下一輪，§2.6）：`trust_relationships`（既有，信任邀請 / 信任圈，PRD-010；需改造）、`referral_logs`（既有，轉介紀錄，PRD-010；需改造為每訂單一筆轉介 + 被推薦保母明細）、信用指標稽核表（新，PRD-029 BR-7，表名待定，append-only）、`profiles.trust_score` 欄位（PRD-029 BR-1；`profiles` 表本身歸 SD-IDENTITY，本 SD 只擁有此欄的寫入）。其他 SD 只能經本 SD 的 Service（§2.3）讀取 |
| 依賴的 SD | SD-ORDER（新增 `OrderQueryService.findOwnerIdsWithUnfinishedOrders`，核准後修訂，CQ-1；2026-12-24 新增 `OrderQueryService.hasDeclinedOrderOf`（P10-0，SD-ORDER §2.3.5）；PRD-010 另依賴 `isDeclinedBySitter`（既有）、`SitterBookabilityQuery.evaluateAll`（**待設計**，SD-ORDER §2.4.1））；SD-NOTIFY（`NotificationService.enqueue()` 加 `category`、5 個類型範本、`NotificationQueryForTest.findByIds`、C11 可選 `?recipientUserId=`，過渡變更，CQ-2；PRD-010 另依 SD-NOTIFY §13.10 N-1（轉介範本清單化）、N-2（停用事件刪除順序），**待設計**）；SD-IDENTITY（未撰寫：`SitterAccountQuery.isActiveSitter`、`AccountQuery.findSummaries`、`UserDisplayQuery.sitterDisplayNames`（既有過渡實作 `TransitionalUserDisplayQuery`，SD-SUPPLY DN-1 完整退回規則的唯一實作）、帳號註銷時呼叫本 SD 的 `KycAccountLifecycle.onAccountClosed`、KT3，CQ-10；PRD-010 / 029 另需（皆**待設計**）：依正規化 Email 查保母帳號（P10-3）、信任圈與轉介的註銷掛勾（P10-7，同一掛勾點）、`SitterAdminDirectoryQuery`（P29-1，CQ-16））；SD-SUPPLY（同期撰寫：本 SD 不直接呼叫其介面；顯示名稱規則 DN-1、`SitterPublicProfileServiceImpl` 等過渡改寫歸 SD-SUPPLY；轉介候選條件 2026-12-24 起歸本 SD（§2.2），SD-SUPPLY §2.5 只剩過渡紀錄）；SD-GLOBAL-SPEC（冪等 §2.4 含新增 `IdempotencyService.hasActiveClaim`、實體基底 §2.5、例外對映 §2.6、空白與字數 §2.7、分頁 §2.8、內部端點 §3.7、稽核 §4.3、advisory lock 命名空間登記 §2.3）。需同步修訂的文件見 §14 |
| 遵守 | `SD-GLOBAL-SPEC.md`、`SD-FRONTEND-SPEC.md`、`docs/sa/00-DOMAIN-BASELINE.md`（下稱 baseline；§3.6 CQ-73 已於 2026-12-07 修訂含保母 KYC 通知）、`SD-ORDER.md`（判斷順序代號 G1–G7 沿用其 §6.1） |
| 取代 | SD-017（本 SD 核准後由使用者改 `Superseded`）；SD-010、SD-020 已由使用者改 `Superseded`（2026-12-24）：舊 SD-010（信任圈 / 轉介）由本 SD P10 取代；舊 SD-020 只涵蓋 PRD-020 主流程 E（信用指標，現為 PRD-029），由本 SD P29 取代（不是 SD-ORDER，跨 SD Z2）；兩者在下一輪 /sd 完成前只作現況參考 |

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
| PRD-017 | AC-1.7 狀態橫幅與不擋角色 | K9（橫幅）、`sitter-kyc-banner`、`sitter-kyc-status-badge`；本 SD 不對角色切換與方案設定加任何檢查 | — | — | `KycSummaryIntegrationTest`；`KycBookabilityIntegrationTest`（`UNVERIFIED` 保母呼叫現行方案儲存端點 → 2xx）；E2E KY-01、KY-14、KY-21、KY-33、KYU-01 ~ KYU-05（mock K2 + K9） |
| PRD-017 | AC-1.8 提交與查詢的權限 | K1、K2、K9：`@PreAuthorize("hasRole('SITTER')")`；無 `@RequirePlan`；`SitterAccountQuery.isActiveSitter` 為否 → 404 | 不自動建立 profile / standing | — | `KycAccessControlIntegrationTest`；E2E KY-13、KY-15 |
| PRD-017 | AC-2.1 待審清單 | K3（`submittedAt` 舊到新、`size` ≤ 100）；`/admin/kyc` | `ix_kyc_records_pending_queue` | 唯讀 | `KycAdminReviewIntegrationTest`；E2E KY-20、KYU-10、KYU-11 |
| PRD-017 | AC-2.2 核准 | K5 → 200；通知 `KYC_APPROVED`（mandatory）；E31 `BOOKABLE` | `kyc_standings` → VERIFIED；紀錄 → APPROVED、`reviewed_by` / `reviewed_at`；稽核 `KYC_APPROVED` | `KycStandingLock.lock` 後重驗「保母 PENDING_REVIEW 且紀錄 PENDING 且為最新」 | `KycAdminReviewIntegrationTest`、`KycBookabilityIntegrationTest`（真 E31）；E2E KY-21 |
| PRD-017 | AC-2.3 退件與原因 | K6（`rejectReason` 1–500 code point）→ 200；通知 `KYC_REJECTED`（含原因、連結 `/sitter/kyc`） | 紀錄 `reject_reason`；稽核 `reason` | 同 AC-2.2 | `KycAdminReviewIntegrationTest`；E2E KY-23、KY-24 |
| PRD-017 | AC-2.4 停權只擋新生意 | K7（`suspendReason` 1–300）→ 200；通知保母 `SITTER_SUSPENDED` + 每位未結束訂單飼主一則 `SITTER_SUSPENDED_OWNER`；E31 `PAUSED`、E1 / E6 403 `SUBSCRIPTION_LOCKED`、F3 照常 | `kyc_standings` → SUSPENDED、`suspend_reason`、`suspended_at`、`suspended_by`；不碰公開 / 隱藏設定 | 列鎖；飼主清單在同交易內查（SD-ORDER CQ-1） | `SitterSuspensionIntegrationTest`（含真 E31 / E1 / E6 / F3）；E2E KY-30 ~ KY-33 |
| PRD-017 | AC-2.5 解除停權 | K8（`unsuspendReason` 1–300）→ 200；通知保母 `SITTER_UNSUSPENDED`（不含原因）；不通知飼主 | `kyc_standings` → VERIFIED，清空 `suspend_*`；原因只進 `kyc_audit_logs.reason` | 列鎖 | `SitterSuspensionIntegrationTest`；E2E KY-35 ~ KY-37 |
| PRD-017 | AC-2.6 不允許的轉移與重送 | K5–K8 → 409 `KYC_STATE_CONFLICT`（`currentStatus`）；前端依 `currentStatus` 判斷視為完成 | 無寫入、無通知 | 鎖內重驗 | `KycAdminReviewIntegrationTest`、`SitterSuspensionIntegrationTest`；E2E KY-22、KY-25 ~ KY-28、KY-34、KYU-12、KYU-13 |
| PRD-017 | AC-2.7 ADMIN 併發 | K5 vs K6、K8 vs K8 | 稽核與通知恰 1 組 | 同一 `kyc_standings` 列 `FOR UPDATE` 序列化 | `KycAdminConcurrencyIntegrationTest`（兩執行緒 + latch：核准 vs 退件、解除 vs 解除、停權 vs 停權）；E2E KY-38、KY-39 |
| PRD-017 | AC-2.8 稽核同交易與寄信失敗 | K5 / K6 | 稽核 `KycAuditWriter`（`MANDATORY`）；通知 `enqueue`（`MANDATORY`） | 注入失敗 → 整筆回滾 | `KycAuditAtomicityIntegrationTest`、`KycNotificationIntegrationTest`（Resend stub 500 → `email_status` 仍 `PENDING`、`email_attempts` 遞增） |
| PRD-017 | AC-3.1 私有物件 | 物件以 `uploadPrivateIfAbsent` 寫入，不設公開 ACL | 物件鍵 `kyc/{sitterId}/{recordId}/...` | — | E2E KY-40（真 GCS）；MAN：`gcloud storage objects describe` 看 ACL |
| PRD-017 | AC-3.2 本人與 ADMIN 讀取 | K2、K4：V4 簽名網址 300 秒；只回最新一筆 | 不存網址；冪等回放 body 不含網址（K1 201 本來就不含） | 唯讀 | `KycSignedUrlIntegrationTest`（直接查 `kyc_records`、`idempotency_records.response_body` 不含 `X-Goog-`）；E2E KY-41、KY-42 |
| PRD-017 | AC-3.3 他人無路徑可讀 | K2 不宣告任何 id 參數（多帶被忽略）；K4 / K5 限 ADMIN | — | — | `KycAccessControlIntegrationTest`；E2E KY-43 |
| PRD-017 | AC-3.4 ADMIN 端點權限與不存在 | K3–K8 | — | — | `KycAccessControlIntegrationTest`；E2E KY-44 |
| PRD-017 | AC-3.5 簽發失敗 | K2 / K4 → 503 `STORAGE_UNAVAILABLE`，整筆不回部分網址 | — | 簽名在交易外 | `KycSignedUrlIntegrationTest`（簽名 fake 拋例外）；E2E KYU-14 |
| PRD-017 | AC-3.6 舊紀錄證件保存期限 | KC1 每日 | `kyc_records.superseded_at`、`files_deleted_at`；稽核 `KYC_FILES_DELETED`（`SYSTEM`、`SUPERSEDED_EXPIRED`） | 先刪 GCS（交易外），兩物件都成功才開短交易鎖紀錄列重驗並寫標記 + 稽核 | `KycFileRetentionCronIntegrationTest`（注入 `Clock`：`2026-11-30T23:59:59Z` 不刪、`2026-12-01T00:00:00Z` 刪；第二物件刪除失敗 → 標記空、稽核 0，移除注入後重跑成功）；E2E KY-50 ~ KY-52 |
| PRD-017 | AC-3.7 帳號註銷後刪除證件 | KC1；帳號註銷由 SD-IDENTITY 呼叫 `KycAccountLifecycle.onAccountClosed`（§2.3.2） | `kyc_standings.account_closed_at`（hook 寫入；滾動部署空窗由 §5.1.1 規則 (d) 補齊）；稽核 `deletionCause=ACCOUNT_CLOSED` | 同 AC-3.6 | `KycFileRetentionCronIntegrationTest`；E2E KY-55（依賴 KT3） |

## 2. 模組邊界

### 2.1 負責

- **保母認證狀態**（`kyc_status`，PRD-017 §5 五值）與 T1–T5 全部轉移的 API、鎖、稽核、通知。
- **KYC 紀錄與證件物件**：提交、檔案內容檢查、私有物件上傳、300 秒簽名網址、被取代 30 天後與帳號註銷後刪除實體檔、孤兒物件清除。
- **對外的認證 / 停權查詢**（`SitterStandingQuery`）：SD-ORDER（E1、E6、E31）、SD-SUPPLY（公開檔案、設定鎖定、我的最愛）、SD-BILLING（`SubscriptionQuery.locked` 的停權部分）唯一資料來源。
- **移除「開放預約」開關**（PRD-017 BR-22）：刪除 `PUT/GET /api/sitter/kyc/open`、`KycService` 的 open 方法；`profiles.is_open` 欄位**只由本 SD** 的 contract 遷移刪除（§5.3，CQ-8 已決），前置是 SD-SUPPLY expand 已執行且 SD-SUPPLY 程式已不讀該欄。

### 2.2 不負責

| 項目 | 歸屬 | 本 SD 的關係 |
|------|------|-------------|
| 預約頁 `bookability` 判斷、送單 / 報價 403 | SD-ORDER（E1、E6、E31） | 只提供 `SitterStanding` 值；對應規則見 PRD-017 BR-2，判斷順序以 PRD-005 為準 |
| 公開檔案內容、公開 / 隱藏、停權時設定 403 | SD-SUPPLY | 只提供 `SitterStanding`；停權與解除**不改寫**公開 / 隱藏（BR-4） |
| 訂閱逾期鎖定 | SD-BILLING | `SubscriptionStatus.locked` = 逾期 或 `SitterStanding.suspended`（SD-ORDER §2.4.2 既有語意），BILLING 實作時呼叫本 SD |
| 角色切換、保母帳號是否有效（有 SITTER profile 且未註銷）、帳號 Email / 姓名、帳號註銷 | SD-IDENTITY | 本 SD 呼叫 `SitterAccountQuery`、`AccountQuery`；註銷時由 IDENTITY 呼叫本 SD hook |
| 保母顯示名稱（規則 DN-1：公開名稱 → 帳號名稱） | 規則：SD-SUPPLY §2.3 DN-1；完整退回的唯一實作：SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（內部呼叫 SD-SUPPLY `findDisplayNames` 再退回 `users.full_name`） | 本 SD 只呼叫 `UserDisplayQuery.sitterDisplayNames`，不自行組合退回、不呼叫 `PublicProfileQuery.findDisplayName`（它只回公開名稱） |
| `SitterPublicProfileServiceImpl`、`PublicProfileResponse`、`FavoriteSitterService`、`FavoriteSitterDto` 的過渡改寫；`ReferralService` 第一次發布的過渡改寫（SD-SUPPLY §2.5，已實作） | SD-SUPPLY（同一次發布）。2026-12-24 起 `ReferralService` 後續改寫歸本 SD（§2.6，PRD-010 BR-11） | 本 SD 只提供 `SitterStandingQuery` 五值語意（§2.3.1）；§8.5 M8 列檢查清單 |
| 通知範本渲染、偏好、Email 投遞與重試 | SD-NOTIFY | 本 SD 在轉移交易內 `enqueue()` 並決定 `mandatory` 與類別 |
| 信用分數（`profiles.trust_score`，PRD-029）、信任圈與轉介（PRD-010） | **本 SD**（2026-12-24 併入；PRD-029 Approved，PRD-010 Approved 2026-12-25） | 範圍已登記於 §2.6，細部設計待下一輪 /sd；設計完成前現有端點原樣保留（§8.5 M2、M12） |
| ADMIN 後台導覽入口（PRD-020） | SD-ORDER（PRD-020 CQ-11） | 導覽「實名認證審核」連本 SD `/admin/kyc`、「保母管理」連本 SD `/admin/sitters`（PRD-029）；本 SD 不擁有導覽。保母管理清單屬本 SD（PRD-029，§2.6），取代 `/admin/kyc` 的 sitterId 過渡查詢框（CQ-6） |

### 2.3 對外提供

#### 2.3.1 `SitterStandingQuery`（取代過渡 `TransitionalSitterStandingQuery`）

| 方法 | 參數 | 回傳 | 傳播 | 規則 |
|------|------|------|------|------|
| `get` | `UUID sitterId` | `SitterStanding`：`kycStatus`（`KycStatus` 五值：`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED` / `SUSPENDED`）、`suspended`（= `kycStatus == SUSPENDED`）；方法 `kycPassed()` = `VERIFIED` 或 `SUSPENDED` | `SUPPORTS`，唯讀、不取鎖 | `kyc_standings` 無列 → `UNVERIFIED`；不檢查保母 profile 是否存在（呼叫端自行處理 404）；不揭露原因 |
| `getAll` | `Collection<UUID> sitterIds`（≤ 200，超過拋 `IllegalStateException`，屬程式錯誤 → 500；呼叫端自行分批） | `Map<UUID, SitterStanding>`，每個輸入 id 都有值（無列 → `UNVERIFIED`） | `SUPPORTS` | 單次 `WHERE sitter_id = ANY(:ids)` 查詢，供我的最愛 / 清單類避免 N+1 |

- **語意變更**（相對 SD-ORDER §2.4.2 現行過渡實作）：過渡版把 `SUSPENDED` 壓成 `kycStatus=VERIFIED, suspended=true`；新版 `kycStatus` 回原值 `SUSPENDED`。呼叫端一律用 `kycPassed()` 判斷「KYC 已通過」、用 `suspended` 判斷停權，**不得**比對字串 `"VERIFIED"`（新語意下 `"VERIFIED".equals(...)` 會把停權保母排除，與 `kycPassed()` 結果不同）。「已認證且未停權」= `kycPassed() && !suspended()`。`BookingRules` 的 `verified()` 改名 `kycPassed()`（語意相同，§8.5 M5）。SD-SUPPLY 的公開檔案、我的最愛、轉介改寫依本節語意（SD-SUPPLY 修訂見 §14）。
- 給呼叫端的對應（只引用，不重新定義）：`kycPassed()=false` → PRD-005 `NOT_VERIFIED`；`suspended=true` → baseline §2.2 停權（PRD-005 `PAUSED`、新生意 403 `SUBSCRIPTION_LOCKED`）。
- 一致性：與 SD-ORDER E31、SD-SUPPLY 公開檔案的讀取一樣不加鎖；停權與送單同時發生時，送單可能讀到停權前的值（不跨模組鎖，接受，CQ-11）。

#### 2.3.2 `KycAccountLifecycle`（給 SD-IDENTITY 呼叫的 hook）

| 方法 | 參數 | 傳播 | 規則 |
|------|------|------|------|
| `onAccountClosed` | `UUID userId`、`OffsetDateTime closedAt` | `MANDATORY`（在 IDENTITY 的註銷交易內） | `INSERT ... ON CONFLICT (sitter_id) DO UPDATE SET account_closed_at = COALESCE(kyc_standings.account_closed_at, :closedAt)`；對非保母帳號寫入一列也無副作用（KC1 只看有紀錄者）。不刪檔（交下一次 KC1，PRD-017 2026-12-07 核准紀錄：最長約 1 天） |

- SD-IDENTITY 尚未撰寫（PRD-000 Draft）：本 SD 發布時以過渡方式在 `AuthService.deactivateAccount` 的同一交易內呼叫（§8.5 M10）；SD-IDENTITY 撰寫時接手並列入其依賴（CQ-10）。**所有**會把 `users.is_deleted` 設為 true 的路徑都必須在同一交易呼叫本 hook（現況只有 `AuthService.deactivateAccount` 與 KT3；SD-IDENTITY 新增註銷路徑時同樣適用）。
- **註銷來源與不變式**（CQ-13）：「保母已註銷」的權威來源是 SD-IDENTITY 的帳號狀態（現況 `users.is_deleted`，經 `SitterAccountQuery.isActiveSitter` 讀取，K1 / K2 / K9 / K4–K8 使用）；`kyc_standings.account_closed_at` 是本模組的鏡像，供 K3 分頁查詢與 KC1 候選使用（不可跨模組 JOIN `users`）。不變式：`account_closed_at IS NOT NULL` ⇔ 帳號已註銷（對有 `kyc_standings` 列或有 `kyc_records` 的保母）。維持方式：(1) 正式路徑由本 hook 在註銷交易內寫入；(2) 滾動部署空窗內經舊 revision 註銷（舊程式不呼叫 hook）由 §5.1.1 規則 (d) 補齊；(3) 註銷無復原流程（登入與 Google 登入皆拒絕已註銷帳號），不需要反向清除。

#### 2.3.3 給前端的端點

見 §6.2（K1–K9）。

### 2.4 依賴的介面

| 提供 SD | 介面 / 方法 | 參數 → 回傳 | 傳播 | 用途 | 現況 / 過渡 |
|--------|------------|-----------|------|------|-----------|
| SD-ORDER | `OrderQueryService.findOwnerIdsWithUnfinishedOrders` **（新增，CQ-1）** | `UUID sitterId` → `Set<UUID>`（該保母主狀態非 `COMPLETED` / `CANCELLED` 的訂單之相異 `owner_id`，含 `PENDING`） | `SUPPORTS`，單次 `SELECT DISTINCT` | T4 飼主通知收件者 | SD-ORDER 未有，需同批修訂 |
| SD-NOTIFY | `NotificationService.enqueue(NotificationCommand)` | 契約見 SD-NOTIFY §2.4.1（2026-12-15 回寫，T-1）：`category` 必填；`subjectUserId` 保母通知為 null、`SITTER_SUSPENDED_OWNER` 為 `sitterId`；`relatedOrderId` 傳 null | `MANDATORY` | 5 種通知（§7.2） | 已由 SD-NOTIFY 接手（CQ-2） |
| SD-NOTIFY | 5 個類型範本（`notification_templates` 種子，SD-NOTIFY §7.3 第 3 組；取代程式內 `NotificationTemplates`） | §7.2 文案 | — | 渲染 | 同上 |
| SD-NOTIFY | `NotificationQueryForTest.findByIds(Set<UUID>)` **（新增）** | → `type`、`recipientUserId`、`recipientRole`、`mandatory`、`emailStatus`、`linkPath`、`title`、`content`、`createdAt` | `SUPPORTS` | KT1 `notifications[]` | 同上 |
| SD-IDENTITY | `SitterAccountQuery.isActiveSitter` | `UUID userId` → `boolean`（帳號存在、未註銷、有 SITTER profile） | `SUPPORTS` | K1 / K2 / K9 / K4–K8 的 404（已註銷 = 不存在，CQ-13）；KT1 **不**使用（§6.4） | 過渡：`TransitionalSitterAccountQuery`（讀 `users.is_deleted` 與 `profiles.type='SITTER'`），與 SD-SUPPLY 共用同一個過渡實作，同一次發布先實作者建立 |
| SD-IDENTITY | `AccountQuery.findSummaries` | `Set<UUID>`（≤ 200）→ `Map<UUID, AccountSummary>`（`email`、`fullName`、`closed`） | `SUPPORTS`，單次查詢 | K3 / K4 的 Email 與註冊姓名；K3 以 `closed` 核對 §2.3.2 不變式 | 過渡：`users` |
| SD-IDENTITY | `UserDisplayQuery.sitterDisplayNames` | `Set<UUID>` → `Map<UUID, String>`（依 SD-SUPPLY DN-1：公開檔案顯示名稱，未設定退回帳號名稱 `users.full_name` strip 後非空；兩者皆空則不含該鍵） | `SUPPORTS`，固定次數查詢 | 飼主停權通知的「{顯示名稱}」，呼叫 `sitterDisplayNames(Set.of(sitterId))` | **既有**介面（`application/port/UserDisplayQuery`），過渡實作 `TransitionalUserDisplayQuery` 由 SD-SUPPLY §8.4 同一次發布改為「`PublicProfileQuery.findDisplayNames` → 退回 `users.full_name`」 |
| GLOBAL | `IdempotencyService`、`@Idempotent` | §2.4 | — | K1 | 已實作 |
| GLOBAL | `IdempotencyService.hasActiveClaim` **（新增，GLOBAL 擁有）** | `UUID userId`、`String routeTemplate` → `boolean`（存在 `status='PROCESSING' AND locked_until > now` 的紀錄） | `SUPPORTS`，單次查詢 | KC2 孤兒判斷（§6.4） | GLOBAL 修訂（§14）；`IdempotencyRecordRepository` 仍只准共用套件使用 |
| GLOBAL | `MediaStorageService.uploadPrivateIfAbsent` / `deleteObject` / `generateSignedUrl(key, ttl, contentType, disposition)` / `listObjects(prefix)`（含物件建立時間） | — | 交易外 | 證件物件 | 已存在；`uploadKycFile` 刪除 |

- 飼主停權通知的保母名稱（使用者 2026-12-07 決定，TS-JOURNEY-05 Q-2）：只呼叫 `UserDisplayQuery.sitterDisplayNames(Set.of(sitterId))`；結果不含該保母（公開名稱與帳號名稱皆空）時內文改用「您預約的保母」（CQ-4 已決）。本 SD 不呼叫 `PublicProfileQuery.findDisplayName`（只回公開名稱，SD-SUPPLY DN-1），也不以 `AccountQuery.fullName` 自行補退回，避免同一規則兩份實作。

### 2.5 跨模組介面簽名（本 SD 實作）

| 介面 / 方法 | 參數 | 回傳 | 傳播 | 例外 |
|------------|------|------|------|------|
| `SitterStandingQuery.get` | `UUID sitterId` | `SitterStanding` | `SUPPORTS` | 無 |
| `SitterStandingQuery.getAll` | `Collection<UUID>` ≤ 200 | `Map<UUID, SitterStanding>` | `SUPPORTS` | `IllegalStateException`（程式錯誤 → 500，不得用 `IllegalArgumentException`，GLOBAL §2.6 會轉成 400） |
| `KycAccountLifecycle.onAccountClosed` | `UUID userId`、`OffsetDateTime closedAt` | 無 | `MANDATORY` | 無業務例外；DB 例外使註銷交易回滾 |
| `KycTestSupport.setStanding`（只給 test-data，ArchUnit 限呼叫者） | `UUID sitterId`、`KycStatus status`、`String suspendReason`（SUSPENDED 時預設「E2E 測試停權」） | 無 | `REQUIRED` | 無 |
| `KycTestSupport.purgeForUsers`（只給 cleanup） | `Set<UUID> userIds` | `List<String>` 物件鍵 | `MANDATORY` | 無 |

### 2.6 PRD-010、PRD-029 範圍登記（細部待設計（/sd 下一輪））

> 本節只記錄範圍、歸屬、已知約束與待設計項，不是契約。下一輪 /sd 依 PRD-010、PRD-029 撰寫完整 §1 AC 對應、§3 狀態機、§5 DDL、§6 API、§9 前端後，取代本節。
> 本 SD 的核准只涵蓋範圍、歸屬與 §2.6.1 P10-0（CQ-17，使用者決定 2026-12-24）：**PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev**（P10-0 例外，可依 §2.6.1 另開 /dev）。下一輪 /sd 之前須先以 `/ts` 重寫 TS-010（現行為 2026-07 舊版）並撰寫 TS-029（尚不存在），下一輪以其為準（跨 SD Z10）。

**PRD-010 信任圈與婉拒後轉介**（AC 依 PRD-010 §8，3 個子模組）

| # | 項目 | 已知約束 | 狀態 |
|---|------|---------|------|
| P10-1 | 信任邀請紀錄 DDL：改造 `trust_relationships`（目前 `requester_id` / `target_id` 皆 NOT NULL、`(requester_id, target_id)` 全唯一、只有 `PENDING` / `ACCEPTED`）為：邀請者、正規化 `target_email`、受邀帳號可空（不可投遞）、五狀態 `PENDING` / `ACCEPTED` / `DECLINED` / `WITHDRAWN` / `REMOVED`、送出 / 回應 / 移除時間；同一對保母不分方向至多一筆可投遞的 `PENDING` 或 `ACCEPTED`（例：partial unique on `(LEAST, GREATEST)`）；每次送出一筆；既有 `is_deleted = true` 列（現況 `AuthService` 註銷時 `softDeleteByPartyId` 軟刪）在遷移時的處理見 CQ-18（建議比照 SD-SUPPLY CQ-11 硬刪除） | PRD-010 BR-2、BR-3、BR-21、BR-25、§5 T1~T9；遷移相容前一版程式 | 待設計（/sd 下一輪） |
| P10-2 | 狀態機與併發：`stateDiagram-v2`；T6 反向邀請視為接受、兩人同時互送只成立一筆；接受 vs 撤回跨使用者互斥（409 `TRUST_REQUEST_STATE_CONFLICT`）；接受時雙方 50 位上限（跨列序列化：每位保母一把 `pg_advisory_xact_lock`，命名空間登記於 SD-GLOBAL-SPEC §2.3 `AdvisoryLockKeys` 登記表（暫名 `TRUST_CIRCLE_MEMBER`）；一次需要兩把時**一律依實際傳入的 int key（`UUID.hashCode()`）由小到大取鎖、兩者相同只取一次**（SD-GLOBAL-SPEC §2.3，審查第 4 輪 T4-7），避免 A 接受 B、B 接受 A 互等死鎖；鎖等待逾時的錯誤碼下一輪定，比照 P29-2 `TRUST_SCORE_BUSY` 命名為模組碼（跨 SD Z5）） | PRD-010 BR-3、BR-7、BR-8；GLOBAL §2.3 | 待設計（/sd 下一輪） |
| P10-3 | 邀請 API：`targetEmail` 送出一律 202 同 body（防列舉，目標相關判斷在 202 之後）；已送出清單、收到的邀請（分頁）、信任圈清單、接受 / 拒絕 / 撤回 / 移除；錯誤碼 `TRUST_INVITE_SELF_NOT_ALLOWED`、`TRUST_CIRCLE_LIMIT_REACHED`、`TRUST_INVITE_PENDING_LIMIT_REACHED`、`TRUST_REQUEST_STATE_CONFLICT`；Email 比對需 SD-IDENTITY 提供依正規化 Email 查保母帳號的介面。目標相關判斷在 Cloud Run 上必須同一請求、同一交易同步完成（無常駐背景執行緒，且 BR-13 要求通知與寫入同交易），可投遞路徑多一次 `enqueue`，回應時間會有差異（時間側通道，推測影響很小）：下一輪決定接受或兩條路徑做相同數量的查詢（審查第 3 輪 S1） | PRD-010 BR-2、BR-6、BR-8、BR-9、BR-21、BR-26；PRD-001 BR-14 | 待設計（/sd 下一輪） |
| P10-4 | 轉介：候選查詢以 `orderId`（飼主取自訂單，刪除 `?ownerId=`，GLOBAL §3.4 例外已刪）、前置條件用 SD-ORDER `OrderQueryService.isDeclinedBySitter`；候選 = 夥伴中對訂單 owner `bookability = BOOKABLE`（SD-ORDER `SitterBookabilityQuery` 批次版，SD-ORDER §2.4.1 待設計註記；本 SD 提出需求）；送出帶 `Idempotency-Key`、同一訂單一次（409 `REFERRAL_ALREADY_SENT`）、送出時重驗（422 `REFERRAL_TARGET_INVALID` 不指出是誰）；`referral_logs` 改為訂單唯一的轉介 + 被推薦保母明細 | PRD-010 BR-10~BR-12、BR-17、BR-18、BR-20；SD-SUPPLY §2.5（已取代）、RR-2（移入） | 待設計（/sd 下一輪） |
| P10-5 | 飼主轉介明細頁 `/owner/referrals/{referralId}`（只有訂單 owner 可讀；`owner-referral-*`；已註銷保母顯示「帳號已移除」） | PRD-010 BR-24、CQ-21 | 待設計（/sd 下一輪） |
| P10-6 | 通知：`REFERRAL_RECOMMENDED` 1 則 + 1 封列出全部、`TRUST_CIRCLE_INVITED` 只對可投遞紀錄；停發 `TRUST_CIRCLE_ACCEPTED`、`REFERRAL_RECEIVED`（SD-NOTIFY §13.10 N-1、N-2，含範本列刪除順序） | PRD-010 BR-13、BR-14 | 待設計（/sd 下一輪） |
| P10-7 | 註銷掛勾：SD-IDENTITY 註銷同交易呼叫本 SD（與 `KycAccountLifecycle.onAccountClosed` 同一掛勾點，§2.3.2）執行 BR-23 T7~T9 | PRD-010 BR-23、CQ-20；CQ-10 | 待設計（/sd 下一輪）；介面待 SD-IDENTITY |
| P10-8 | 前端：`/sitter/trust-circle`（`sitter-trust-circle-*`，刪除 `trust-search-*`）、婉拒成功對話框轉介選單（`sitter-referral-*`；入口 `sitter-order-decline-btn-referral` 屬 SD-ORDER §9.1）；舊 `/sitter/referral/:ownerId` 路由（路徑帶飼主 id，`routes.tsx:207`；DemoHome 另有不帶 `orderId` 的入口）：建議改為 `/sitter/orders/:orderId/referral`、舊路由轉址 `/sitter/orders`，已登記於 SD-FRONTEND-SPEC §2.13 待確認（審查第 3 輪 S3、跨 SD Z8） | PRD-010 §9 畫面 | 待設計（/sd 下一輪） |
| P10-9 | 測試支援：`TrustTestSupport.seedPartners`（已成立夥伴）、`cleanup(userIds)`；SD-ORDER §10.4 `E2eJourneyDataCleanupService` 直接 `DELETE FROM referral_logs / trust_relationships` 改呼叫 `TrustTestSupport.cleanup`（跨 SD Z6）；PRD-010 AC 需 provision「已婉拒訂單 + 已成立夥伴 + 黑 / 白名單對象」，以重寫後的 TS-010 為準 | PRD-010 §8；審查第 3 輪 S2 | 待設計（/sd 下一輪） |
| P10-10 | 跨模組直接寫表（跨 SD Z6）：`AuthService.deactivateAccount`（`AuthService.java:413`，SD-IDENTITY）以 `trustRelationshipRepository.softDeleteByPartyId` 軟刪註銷者全部關係，與 BR-23 T7 / T8 / T9 不同且占用全表唯一鍵 → 改呼叫本 SD 註銷掛勾（P10-7，§8.5 M27） | PRD-010 BR-23；審查第 3 輪 I3 | 待設計（/sd 下一輪）；**正式上線前必須修正** |

**PRD-029 保母管理清單與內部信用指標**（AC 依 PRD-029 §8，2 個子模組）

| # | 項目 | 已知約束 | 狀態 |
|---|------|---------|------|
| P29-1 | 保母管理清單 API（ADMIN）：分頁、依指標低到高、同分 Email 字母序；Email 部分比對、不分大小寫、萬用字元字面化、strip 後為空 = 不搜尋；排除已註銷；每列姓名（帳號姓名）、Email、KYC 五值、停權、指標、高風險（< 60）。Email 屬 SD-IDENTITY，查詢歸屬已決（CQ-16，使用者決定 2026-12-24）：SD-IDENTITY 提供 `SitterAdminDirectoryQuery.search(emailFragment, page, size)`，單一 SQL join `users` + `profiles`（`type = SITTER`、排除已註銷），回 `sitterId`、`email`、`fullName`、`trustScore`，依 `trust_score ASC, email ASC` 排序並分頁；本 SD 以 `SitterStandingQuery.getAll`（每頁 ≤ 100）補 KYC / 停權。`trust_score` 由 SD-IDENTITY 唯讀，寫入只歸本 SD。SD-IDENTITY 未撰寫前以 Transitional 實作放在本 SD（比照 `TransitionalSitterAccountQuery`） | PRD-029 §4.1、BR-4、BR-11、BR-14、BR-15；PRD-029 §9.1 SD-IDENTITY 列 | 待設計（/sd 下一輪） |
| P29-2 | 調整 API：增減值非 0、絕對值 1–100；原因 strip 後 1–200；必帶 `Idempotency-Key`；保母指標列鎖（`SELECT … FOR UPDATE`）序列化兩位 ADMIN；調整後 < 0 → 422 `TRUST_SCORE_BELOW_MIN`（`currentScore`）；回應含前後值；已註銷 → 404；不通知。**鎖等待逾時**（CQ-15，使用者決定 2026-12-24）：新增模組碼 409 `TRUST_SCORE_BUSY` + `Retry-After: 1`（前端以同一把 `Idempotency-Key` 自動重試一次，仍失敗顯示「系統忙碌，請稍後再試」），下一輪登記於 §6.6 錯誤碼表與 §9.2；KYC 既有的 `ORDER_BUSY` 不變（決策 6）。**跨模組遺失更新**（審查第 3 輪 I4）：`Profile` 實體（SD-IDENTITY）以 JPA 映射 `trust_score` 並帶 `@Version`，其他模組（`AuthService`、`PaymentService`）存 `Profile` 時預設全欄位 UPDATE，會以舊值蓋掉調整後的指標且版本檢查照過 → `Profile.trustScore` 改 `@Column(updatable = false)`，指標只由本 SD 以原生 `UPDATE … SET trust_score = …` 在列鎖內寫入；加 IT 驗證「其他模組存 `Profile` 不改 `trust_score`」。**發布限制**（使用者決定 2026-12-24，審查第 4 輪 T4-2）：`updatable = false` 必須與 P29-5（以原生 `UPDATE` + 列鎖取代 `LegacyTrustScoreService`）**同一次發布，絕不可單獨上線**。理由：現行 `LegacyTrustScoreService`（`setTrustScore` → `profileRepository.save`，`LegacyTrustScoreService.java:47-49`）在該欄被排除於 UPDATE 後會**靜默不寫入**（Hibernate 不拋例外），而稽核 log 仍記下 `newScore`，`/admin/trust-scores` 調整變成假成功、稽核與實際值不一致；`KycTrustScoreTest` 也會變紅。其他寫入點 `AuthService.java:343`、`PaymentService.java:32` 皆為 builder `.trustScore(100)` 新建（INSERT），不受影響 | PRD-029 §4.2、BR-2、BR-3、BR-8、BR-9、BR-14 | 待設計（/sd 下一輪） |
| P29-3 | 信用指標稽核表（新，append-only，`AppendOnlyRepository`）與調整歷史 API（新到舊、分頁、操作者 Email 或「系統」） | PRD-029 BR-7、BR-12；NFR-003 SEC-AUDIT-1~3 | 待設計（/sd 下一輪） |
| P29-4 | 遷移：先把 < 0 改 0 並逐位寫 `SYSTEM` 稽核（可重跑），再加 `CHECK (trust_score >= 0)`；兩步的發布順序需相容前一版程式（舊程式可寫負值，約束須在舊 revision 無流量後的 contract 加） | PRD-029 §4.4、BR-2、BR-13 | 待設計（/sd 下一輪） |
| P29-5 | 取代現行端點：`GET /api/admin/sitters/trust-scores`、`POST /api/admin/sitters/{sitterId}/trust-score/adjust`（`AdminTrustScoreController` / `LegacyTrustScoreService`，§8.5 M2、M3、M12；現況寫通用 audit log `ADMIN_TRUST_SCORE_ADJUST`、無下限、無列鎖） | PRD-029 §9 API | 待設計（/sd 下一輪） |
| P29-6 | 前端：`/admin/sitters`（PRD-029 §9 全部 testid）、`/admin/trust-scores` 轉址；每列連 `/admin/kyc/sitters/{sitterId}` 與 `/admin/subscription?sitterId={sitterId}`（後者頁面屬 SD-BILLING / PRD-012 Draft；現況 `AdminSubscriptionPage` 不讀 `?sitterId=`，預填由 SD-BILLING 實作，之前 ADMIN 需手動輸入，PRD-029 AC-1.4 只斷言 URL）。**過渡路由**（SD-ORDER CQ-57，使用者決定 2026-12-24）：P29-6 上線前 `/admin/sitters` → `/admin/trust-scores`，P29-6 上線時反轉 | PRD-029 §4.1、§9 畫面；SD-FRONTEND-SPEC §2.13 | 待設計（/sd 下一輪） |
| P29-7 | 指標不得出現在任何 OWNER / SITTER / 匿名回應（現況 `SitterTrustScoreDto` 只在 ADMIN 端點；需確認其他 DTO 未帶出） | PRD-029 BR-5、BR-6 | 待設計（/sd 下一輪；以 ArchUnit 或回應掃描測試保證） |
| P29-8 | 測試支援：PRD-029 AC-1.7（負值遷移）以 Testcontainers 遷移測試造資料，不提供正式站端點；`sitter-setup` 可設 `trustScore`（≥ 0），P29-2 上線後必須以原生 SQL 寫入（`updatable = false` 後經實體 `save` 不會生效）；清單與調整歷史的 provision 以撰寫後的 TS-029 為準 | PRD-029 §8；審查第 3 輪 S2 | 待設計（/sd 下一輪） |


#### 2.6.1 P10-0 已部署轉介 `ownerId` 通道暫時收緊（CQ-14，使用者決定 2026-12-24；只改後端、可單獨 /dev）

> 這是 P10-4 正式改寫前的小型暫時變更，**是契約**（本節例外於 §2.6「不是契約」）。目的：關閉現況兩個可濫用通道（審查第 3 輪 B2、跨 SD Z7）：(a) `POST /api/sitter/trust-circle/referrals` 在 `orderId = null` 時接受任意 `ownerId`，任何保母都能對拿得到 UUID 的飼主發送附任意文字的站內通知與 Email；(b) `GET /api/sitter/trust-circle/referral-candidates?ownerId=` 可對任意飼主探測夥伴的黑名單過濾結果（違反 PRD-001 §3 不揭露）。

| 端點（現行，不改路徑） | 變更 | 錯誤（`TrustCircleException` 拋出，`GlobalExceptionHandler.handleTrustCircle` 依 `status` / `error` 原樣輸出，body 依 GLOBAL §2.6 格式；`TrustCircleException` 需新增可選 `payload`（`field`、`max`），handler 改呼叫帶 payload 的 `ApiErrors.of`） |
|------|------|------|
| `POST /api/sitter/trust-circle/referrals`（`ReferralService.createReferral`；所有檢查放在 service 層，直接呼叫 service 的測試同樣受約束） | `orderId` 改為必填：缺漏或 null → 400；`ownerId` 欄位即使送了也一律忽略（飼主只取自訂單，`OrderQueryService.getParticipants`）；`message` 去頭尾空白（GLOBAL §2.7）後 0–200 code point（PRD-010 BR-12），超過 → 400；`referral_logs.message` 與通知 `message` 參數都存 / 傳 strip 後的值（現況兩處用原值）；`recommendedSitterIds` 先去重（現況重複 id 會重複發通知）。**同一訂單只能轉介一次**（CQ-19，使用者決定 2026-12-24，PRD-010 BR-12）：通過訂單狀態檢查後、寫入前查 `referral_logs` 是否已有該 `orderId` 的列，有 → 409；同一保母的自我併發依定案不處理（不加鎖、不加唯一鍵；`referral_logs.order_id` 目前無索引，MVP 量級全表掃描可接受，P10-4 改造為訂單唯一時一併建唯一索引）。**送出時的對象檢查合併**（審查第 4 輪 T4-3）：「非信任圈夥伴」與「該夥伴已將飼主列入黑名單」現況是兩個不同的 403 與文案（`ReferralService.createReferral` 原本直接說出黑名單），改為同一個 403 `NOT_IN_TRUST_CIRCLE`、同一文案「無法轉介給所選的保母」，不指出是哪一位、也不區分成因。其餘既有檢查不變（訂單不存在 404、非該訂單 sitter 403、非已婉拒訂單 409） | 400 `VALIDATION_FAILED`（`field=recommendedSitterIds`：空陣列，現況 `MSG_DATA_INVALID_INPUT` 一併改碼，審查第 4 輪 T4-5）；400 `VALIDATION_FAILED`（`field=orderId`）；400 `VALIDATION_FAILED`（`field=message`，payload `max=200`）；409 `REFERRAL_ALREADY_SENT`（新模組碼，PRD-010 BR-12）；403 `NOT_IN_TRUST_CIRCLE`（合併後）。判斷順序：401 → 403 `ROLE_MISMATCH`（類別層 `@PreAuthorize("hasRole('SITTER')")`）→ `recommendedSitterIds` 空 → `orderId` 缺 → `message` 長度 → 訂單 404 → 非該訂單 sitter 403 → 非已婉拒 409 → 已轉介過 409 `REFERRAL_ALREADY_SENT` → 對象檢查 403。前端除下列兩項外不讀錯誤碼，一律顯示「轉介未送出，請稍後再試」（PRD-027 EX-16）；前端補強（使用者決定 2026-12-25，CQ-21）：推薦語輸入框以 code point 計數、strip 後 > 200 時停用送出並提示「推薦語最多 200 字」（`referral-message-counter`）；409 `REFERRAL_ALREADY_SENT` 顯示專用文案「此訂單已轉介過」並停用送出（不切成功畫面：重送時所選夥伴可能已改變） |
| `GET /api/sitter/trust-circle/referral-candidates?ownerId=`（`ReferralService.getReferralCandidates`） | 保留 `ownerId` 參數（前端現行只帶它），但先檢查 SD-ORDER `OrderQueryService.hasDeclinedOrderOf(token sitterId, ownerId)`：呼叫者沒有任何一張自己婉拒、owner 等於該 `ownerId` 的訂單 → 403，不回任何候選；有 → 照現行過渡邏輯回傳（SD-SUPPLY §2.5） | 403 `FORBIDDEN`（`ownerId` 不存在也回 403，不回 404，避免列舉帳號）；缺 `ownerId` 維持框架 400 |

- **已知暫時殘留**（審查第 4 輪 T4-3）：已婉拒某飼主訂單的保母，仍可從候選清單的缺漏（現行候選以黑名單過濾）推知哪位夥伴封鎖該飼主；送出時的 403 已不再說出成因。此資訊只對「與該飼主有婉拒訂單」的保母可得，影響有限；P10-4 依 PRD-010 BR-11 / BR-12（只列 `BOOKABLE`、送出不符 → 422 `REFERRAL_TARGET_INVALID`、不區分成因）解決。
- **核准與開發時點**（審查第 4 輪 Q4-2，依建議預設）：P10-0 隨本 SD 一起核准（本 SD 須等 PRD-010 重新核准），核准後即可單獨開 /dev，不另拆文件。
- **不變**：路徑、request / response 欄位、遷移、通知內容；前端只有 CQ-21 兩項補強（`SitterReferral.tsx`）。`CreateReferralRequest.ownerId` 欄位暫留在 DTO（Jackson 忽略即可，避免舊前端送出時 400），P10-4 時刪除。
- **前端相容（已查證 `frontend/src` 2026-12-24）**：婉拒成功對話框 `sitter-order-decline-btn-referral` 導向 `/sitter/referral/{ownerId}?orderId={orderId}`（`SitterOrderDetail.tsx:578`），`SitterReferral.tsx` 有 `orderId` 時只送 `orderId`，候選查詢帶 `ownerId`（該保母剛婉拒此飼主的訂單，`hasDeclinedOrderOf` 為真）→ 正常流程不受影響。仍會失敗的呼叫點（皆非正式入口）：(1) `DemoHome.tsx:230` 連到 `/sitter/referral/{mockParams.ownerId}`（無 `orderId`）：候選 403、送出 400；(2) 直接開 `/sitter/referral/:ownerId` 不帶 `?orderId=`：同上；(3) ~~`SitterReferral.tsx` 的 `message` 無長度限制與字數提示~~ 已於 2026-12-25 補前端計數與上限（CQ-21）；(4) mock E2E `e2e/trust-circle-and-referral.spec.ts`（「轉介頁面顯示信任圈候選名單」，經 DemoHome 不帶 `orderId`）以 `page.route` mock API，不受後端影響，但測的是已關閉的通道，P10-4 時改寫。以上 (1)–(2) 不在本次修，P10-4 前端改寫時處理。
- **部署安全**：只改後端、無遷移、無 schema 變更；後端單獨退版即恢復現況，無資料相容問題。滾動部署期間舊 revision 仍接受無 `orderId` 的送出，屬可接受空窗。
- **測試**（`TrustCircleAndReferralTest` 改寫 / 新增 `ReferralInterimHardeningIntegrationTest`）：(1) 不帶 `orderId`、只帶 `ownerId` 送出 → 400 `field=orderId`，`referral_logs`、`notifications` 皆 0 列新增；(2) `message` 200 字 → 200、201 字 → 400 `field=message`（含 U+3000 strip 邊界）；(3) 帶 `orderId` 且同時帶他人 `ownerId` → 通知收件者為訂單 owner，不是 body 的 `ownerId`；(4) 候選：呼叫者對該飼主有已婉拒訂單 → 200；只有 `COMPLETED` / O4 逾期 / O7 取消 / 飼主撤回的訂單 → 403；`ownerId` 不存在 → 403；他保母婉拒的訂單不算 → 403；(5) 既有「訂單關聯轉介成功」案例改為帶 `orderId`。現有測試中以 `ownerId` 送出的兩個案例（`TrustCircleAndReferralTest` 第 128、145 行附近）改為先造婉拒訂單再帶 `orderId`。
- **既有測試會變紅、需同批改寫**（審查第 4 輪 T4-1；檢查放在 service，直接呼叫 service 的測試也受影響）：
  - `TrustCircleAndReferralTest.java:173`（`should_ExcludeBlacklistedSitter_FromReferralCandidates`，直呼 `getReferralCandidates(sitterA, ownerId)`，無婉拒訂單 → 403）：先以 `OrderFixtures` / `OrderIntegrationTestBase` 造一張 sitterA 婉拒、owner = ownerId 的訂單（`CANCELLED`、`cancelled_by=SITTER`、`ORDER_REJECTED` log），斷言不變。
  - `GatekeeperNullTargetIntegrationTest.java:82`（直呼 `getReferralCandidates(referrer, owner)`）：同上，先造 referrer 婉拒 owner 的訂單。
  - `ReferralAndFavoriteIntegrationTest.java:52`（直呼 `getReferralCandidates(sitter, owner)`，斷言五種 `available`）：同上，先造婉拒訂單。
  - `NotificationSitterNameIntegrationTest.java:104`（`POST /referrals` 只帶 `ownerId` → P10-0 後 400）：先造 a 婉拒 o 的訂單，改帶 `orderId`；斷言 `REFERRAL_RECOMMENDED` 文字不變（同一訂單只送一次）。
  - 另加安全案例（GLOBAL §3.4、NFR-003 SEC-AZ-1）：兩端點以 OWNER token 呼叫 → 403 `ROLE_MISMATCH`；無 token → 401 `UNAUTHENTICATED`。
  - 新增：同一 `orderId` 第二次送出 → 409 `REFERRAL_ALREADY_SENT`，`referral_logs` 與通知不增加；`message` 前後含空白時存 strip 後值；`recommendedSitterIds` 含重複 id 時每位只寫 1 列、通知只 1 則；非夥伴與被黑名單的夥伴回相同 403 `NOT_IN_TRUST_CIRCLE` 與相同文案；空 `recommendedSitterIds` → 400 `field=recommendedSitterIds`。
- **GLOBAL §3.4**：本變更後 `CreateReferralRequest.ownerId` 不再有效果，`referral-candidates?ownerId=` 改為「需有已婉拒訂單」的對象參數；GLOBAL §3.4 的違規註記同步改為「已收緊，P10-4 改為 `orderId` 後刪除」。
- **P10-4 上線時**：候選查詢改以 `orderId`，刪除 `ownerId` 參數、`CreateReferralRequest.ownerId` 與 `hasDeclinedOrderOf`。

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
- 不變式（正式路徑）：`kyc_status = PENDING_REVIEW` ⇔ `latest_record_id` 指向一筆 `PENDING` 紀錄；每位保母至多一筆「`PENDING` 且 `superseded_at IS NULL`」（`ux_kyc_records_open_pending`）。遷移回填與重新同步依同一推導規則建立此不變式（§5.1 B4、§5.1.1）。測試資料例外見 §11 決策 13。
- 遷移前殘留、已被取代的 `PENDING` 舊紀錄（`superseded_at` 有值）不再參與任何轉移：K3 不列、K5 / K6 回 409，證件檔照 KC1 規則於 30 天後刪除；紀錄狀態維持 `PENDING`（不偽造審核結果）。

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
    SVC->>DB: G4 SitterAccountQuery.isActiveSitter（否 → 404）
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
    SVC->>DB: 不加鎖讀紀錄取 sitterId（不存在或 isActiveSitter 為否 → 404）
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
    participant IDN as SD-IDENTITY
    participant DB as PostgreSQL
    FE->>SVC: POST /api/admin/kyc/sitters/{sitterId}/suspend {suspendReason}
    SVC->>IDN: SitterAccountQuery.isActiveSitter（否 → 404）
    SVC->>SVC: suspendReason 1-300（否 → 400）
    Note over SVC,DB: @Transactional
    SVC->>DB: KycStandingLock.lock、重驗 VERIFIED（否 → 409）
    SVC->>DB: standing SUSPENDED、suspend_reason、suspended_at、suspended_by
    SVC->>ORD: findOwnerIdsWithUnfinishedOrders(sitterId)
    SVC->>IDN: UserDisplayQuery.sitterDisplayNames（無值 → 「您預約的保母」）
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
    JOB->>DB: 唯讀候選（ORDER BY 事由時間, id；LIMIT 200）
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

> 版號（CQ-9 已決，與 SD-SUPPLY 協調 2026-12-07，第 2 輪審查修正，兩份 SD 寫死）：第一次發布 = 本 SD expand `V20261207_10`、SD-SUPPLY expand `V20261207_20`；第二次發布 = SD-NOTIFY contract `V20261212_20` → SD-SUPPLY contract `V20261212_30` → 本 SD contract `V20261212_40`（2026-12-12 改號，原 `V20261207_21` / `_30`，依 SD-NOTIFY CQ-4，使用者 2026-12-12 決定：SD-NOTIFY expand `V20261212_10` 先於兩份 contract 上線，contract 須大於它；三支同批，順序理由見 SD-NOTIFY §5.0）。全新 DB（Testcontainers、CI、新本機 DB）依版號執行 `V20261207_10` → `V20261207_20` → `V20261212_10` → `V20261212_20` → `V20261212_30` → `V20261212_40`，SD-SUPPLY `_20` 回填讀 `is_open` 時欄位仍存在。
> **版號規則**（repo 未設 `spring.flyway.out-of-order`，Flyway 預設 `outOfOrder=false`，比已套用最大版號小的待套用遷移會被標為 ignored、`validateOnMigrate` 失敗、後端起不來）：(1) expand 實作時若 repo 已有大於 `V20261207_20` 的版號，兩個 expand 依序改為屆時最大號之後，並同步兩份 SD；(2) **contract 版號必須大於第一次發布已套用的最大版號**，且本 SD contract 必須大於 SD-SUPPLY expand（回填讀 `is_open`）；第二次發布實作時若 repo 已有大於 `V20261212_40` 的版號，三支 contract 依原順序改為屆時最大號之後。目前 repo 已套用最大 `V20261207_20`（2026-12-11 部署），下一支為 SD-NOTIFY `V20261212_10`。
> 相容前一版：只新增表 / 欄位 / 約束 / 索引（新欄位有預設值，舊版程式 INSERT `kyc_records` 不受影響）；不刪任何舊欄位。唯一刪除的是索引 `idx_kyc_sitter_pending_unique`，在同一檔內先建立涵蓋舊程式寫入的 `ux_kyc_records_open_pending` 之後才刪（舊程式不設 `superseded_at`，新索引對舊程式寫入的保護等同舊索引）。舊欄位刪除在 §5.3 contract 遷移（下一次發布）。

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
    CONSTRAINT ck_kyc_standings_suspended CHECK (kyc_status <> 'SUSPENDED' OR (suspend_reason IS NOT NULL AND suspended_at IS NOT NULL)),
    CONSTRAINT ck_kyc_standings_not_suspended CHECK (kyc_status = 'SUSPENDED' OR (suspend_reason IS NULL AND suspended_at IS NULL AND suspended_by IS NULL)),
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
-- 每位保母至多 1 筆「未被取代的 PENDING」：於回填 B2 之後建立（見下方回填順序），再刪舊 idx_kyc_sitter_pending_unique
-- CREATE UNIQUE INDEX ux_kyc_records_open_pending ON kyc_records (sitter_id) WHERE status = 'PENDING' AND superseded_at IS NULL;
-- DROP INDEX idx_kyc_sitter_pending_unique;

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

**資料回填（同一遷移檔，於 DDL 之後依 B1 → B5 順序執行；規則如下，SQL 以實作為準）**

共通定義（B2、B4 與 §5.1.1 重新同步共用）：

- **有效紀錄** = `kyc_records.is_deleted = false`。
- **最新紀錄** = 該保母有效紀錄依 `created_at DESC, id DESC` 排序的第一筆（遷移後 `submitted_at = created_at`，與 `ix_kyc_records_sitter_latest` 同序）。
- **副檔名** = 物件鍵最後一個 `.` 之後的字串取 `lower()`（舊程式取客戶端檔名，會有 `.JPG`）。

| # | 對象 | 規則 |
|---|------|------|
| B1 | `kyc_records.submitted_at` | = `created_at` |
| B2 | `kyc_records.superseded_at` | 有效紀錄：非最新者 = 下一筆較新有效紀錄的 `created_at`，最新者 NULL。`is_deleted = true` 的紀錄：= `created_at`（視為已被取代，KC1 於 30 天後刪檔；contract 刪掉 `is_deleted` 欄後這些列以「已取代的歷史紀錄」保留，不參與任何轉移，保留理由：可能被稽核列引用且證件檔須走正規刪除路徑） |
| B2a | 索引 | B2 完成後建立 `ux_kyc_records_open_pending`，再 `DROP INDEX idx_kyc_sitter_pending_unique` |
| B3 | `kyc_records.front_format` / `selfie_format` | 副檔名 `jpg` / `jpeg` → `JPEG`、`png` → `PNG`；兩者有任一無法判定 → 兩者皆 NULL（舊資料，簽名規則見 §5.2） |
| B4 | `kyc_standings` | 每個 `profiles.type='SITTER'` 一列，`kyc_status` **依紀錄推導，再以 profile 值覆蓋**：`profiles.kyc_status` 為 `SUSPENDED` 或 `VERIFIED` → 沿用；其餘（`UNVERIFIED`、`PENDING_REVIEW`、`REJECTED`、殘留 `PENDING`）依最新紀錄推導：`PENDING` → `PENDING_REVIEW`、`REJECTED` → `REJECTED`、`APPROVED` → `VERIFIED`、無有效紀錄 → `UNVERIFIED`。`latest_record_id` = 最新紀錄（無則 NULL）；`SUSPENDED` 者 `suspend_reason` =「遷移前停權，原因未記錄」（CQ-7 已決）、`suspended_at` = `profiles.updated_at`；`users.is_deleted = true` 者 `account_closed_at` = `users.updated_at` |
| B5 | 稽核 | 不回填（遷移前的操作留在 `log_user_action`，不轉入） |

- 推導後 §3.2 不變式成立：`PENDING_REVIEW` 只來自「最新紀錄為 `PENDING`」；非最新的 `PENDING` 一律有 `superseded_at`，不佔 `ux_kyc_records_open_pending`，所以 `UNVERIFIED` / `REJECTED` 保母的 K1 不會撞唯一索引。`VERIFIED` / `SUSPENDED` 但最新紀錄為 `PENDING` 的舊資料：保母狀態不變（K1 依狀態回 409），該紀錄 K3 不列、K5 / K6 回 409，不造成卡死。
- `KycMigrationIntegrationTest` 樣本：`PENDING_REVIEW` 但最新紀錄 `REJECTED`、`PENDING_REVIEW` 但無紀錄、`UNVERIFIED` 但留有 `PENDING` 紀錄、`REJECTED` 且非最新紀錄為 `PENDING`、`is_deleted = true` 的最新紀錄、`.JPG` 大寫副檔名、`SUSPENDED`、已註銷、多筆共用物件鍵；斷言回填後不變式成立，且每位 `UNVERIFIED` / `REJECTED` 保母能以 K1 成功提交。

#### 5.1.1 滾動部署空窗的重新同步（可重跑）

expand 遷移在新 revision 啟動時執行，舊 revision 仍在接流量；舊程式的 KYC 寫入只改 `profiles.kyc_status` 與 `kyc_records`（舊鍵、`superseded_at` 為 NULL），不寫 `kyc_standings`。重新同步規則：

| 項目 | 規則 |
|------|------|
| 範圍 | 保母同時滿足：(a) 該保母 `kyc_audit_logs` 為 0 列（新程式從未處理過）；(b) 不是 `@e2e-journey.test` 帳號（避免覆寫 `sitter-setup` 造的狀態）；(c) `profiles.updated_at` 或任一 `kyc_records.created_at` ≥ expand 遷移套用時間（`flyway_schema_history` 中 version `20261207.10` 的 `installed_on`） |
| 動作 | 對範圍內保母重跑 B1、B2、B3（只處理 `submitted_at` / `superseded_at` / 格式尚未依規則設定的紀錄）與 B4（`INSERT ... ON CONFLICT (sitter_id) DO UPDATE`，只更新 `kyc_status`、`latest_record_id`、停權欄） |
| 規則 (d) 註銷同步（**不受 (a)(b)(c) 限制**） | 對所有 `profiles.type='SITTER'` 且 `users.is_deleted = true`、且（無 `kyc_standings` 列，或 `account_closed_at IS NULL`）的保母：`INSERT ... ON CONFLICT (sitter_id) DO UPDATE SET account_closed_at = COALESCE(kyc_standings.account_closed_at, users.updated_at)`。理由：註銷只改 `users`，(c) 看不到；舊 revision 註銷不呼叫 hook，`account_closed_at` 會一直是 NULL，造成 KC1 永不刪證件（AC-3.7）且 K3 列出 K4–K8 回 404 的保母（§2.3.2 不變式） |
| 冪等 | 同一資料重跑結果相同；已被新程式處理者因 (a) 不會再被覆寫；(d) 只填 NULL，不改已有值 |
| 交易 | 單一交易、`SET LOCAL lock_timeout = '10s'`；逾時整批回滾可重跑 |
| 位置 | (1) 部署清單 T-D4：新 revision 接 100% 流量後執行一次（`backend/src/main/resources/db/ops/kyc_standings_resync.sql`，不在 Flyway 路徑內，執行需使用者當次同意）；(2) contract 遷移 `V20261212_40` 的第一段，在任何 `DROP` 之前再執行一次，確保刪欄前最後一次同步 |

- 測試：`KycMigrationIntegrationTest` 加「expand 後以舊欄位模擬舊程式寫入（改 `profiles.kyc_status`、插入 `PENDING` 紀錄）→ 執行重新同步 → 不變式成立；再跑一次結果不變；已有稽核的保母不被覆寫」與「expand 後以舊路徑註銷（只設 `users.is_deleted = true`，不呼叫 hook）→ 重新同步後 `account_closed_at` 有值、KC1 選得到、K3 不列；該保母已有稽核列時 (d) 仍生效」。

- **舊物件鍵共用**：舊程式物件鍵固定為 `kyc/{sitterId}/id-front.{ext}` / `selfie.{ext}`，重新提交會**覆寫**前一筆紀錄的物件（違反 BR-13(b)，新程式已改，決策 5）。因此舊資料中多筆紀錄可能指向同一物件鍵；KC1 刪除前檢查「是否有其他 `files_deleted_at IS NULL` 的紀錄引用同一物件鍵」，有則不刪該物件、仍寫標記與稽核（payload `sharedObjectRetained: true`）。新資料物件鍵含 `recordId`，不會共用。

### 5.2 新物件鍵與私有物件

- 路徑：`kyc/{sitterId}/{recordId}/id-card-front.{jpg|png}`、`kyc/{sitterId}/{recordId}/selfie.{jpg|png}`；副檔名與物件 `Content-Type`（`image/jpeg` / `image/png`）由判定格式決定（BR-8、SEC-FILE-3.3 / 3.4）。
- 寫入：`MediaStorageService.uploadPrivateIfAbsent(key, bytes, contentType)`（私有、`ifGenerationMatch=0`）。`kyc/` 前綴已在 GLOBAL §4.1 lifecycle 排除清單內。
- 讀取：`generateSignedUrl(key, PT5M, contentType)` → V4 GET，`X-Goog-Expires=300`，附 `response-content-type` = 判定格式與 `response-content-disposition=inline`（NFR-003 U-7）。
- 舊資料（判定格式為 NULL，物件 `Content-Type` 是舊程式沿用的客戶端宣告，可能是 `text/html`，NFR-003 G-15）：簽名固定附 `response-content-type=application/octet-stream` 與 `response-content-disposition=attachment`，回應的 `contentType` 為 `application/octet-stream`；前端不放進 `img`，改顯示下載連結（§9.1 `*-legacy-file-*`）。不在 API 內解析舊物件內容。

### 5.3 Contract 遷移（下一次發布，前端已部署並驗收後）：`V20261212_40__trust_kyc_contract.sql`（原 `V20261207_30`，2026-12-12 依 SD-NOTIFY CQ-4 改號，使用者 2026-12-12 決定）

> 版號 `V20261212_40` 大於第一次發布的 `_10` / `_20`、SD-NOTIFY expand `V20261212_10`，也大於 SD-NOTIFY contract `V20261212_20` 與 SD-SUPPLY contract `V20261212_30`（版號規則見 §5.1）。本檔與另兩支 contract 無欄位相依：本檔只動 `profiles.is_open` / `kyc_status` 與 `kyc_records`，SD-SUPPLY contract 只動 `profiles` 的公開檔案舊欄與舊表，SD-NOTIFY contract 只動 `notifications` / `notification_preferences`（其回填唯讀 `kyc_audit_logs`，本檔不改該表）。
> **檔案放置**（2026-12-12 補，依 SD-NOTIFY 審查跨 SD Y2，比照 SD-SUPPLY §5.2）：第二次發布前不得放入 `db/migration`；若在第一次發布前或期間提前撰寫，放 `backend/src/main/resources/db/pending/V20261212_40__trust_kyc_contract.sql.next`（不在 Flyway 路徑），第二次發布時移回 `db/migration` 並去掉 `.next`。誤放會在錯的發布執行，舊 revision 讀 `profiles.is_open` / `kyc_status` 失敗。

```sql
SET lock_timeout = '10s';
-- 第一段：§5.1.1 重新同步（規則同 §5.1.1，SQL 以實作為準），必須在任何 DROP 之前
ALTER TABLE profiles DROP COLUMN IF EXISTS is_open;     -- BR-22；只由本 SD 刪（CQ-8 已決）
ALTER TABLE profiles DROP COLUMN IF EXISTS kyc_status;  -- 已遷入 kyc_standings
ALTER TABLE kyc_records
    DROP COLUMN IF EXISTS is_deleted,
    DROP COLUMN IF EXISTS created_by,
    DROP COLUMN IF EXISTS updated_by,
    DROP COLUMN IF EXISTS version;                       -- GLOBAL §2.5：重建模組不用舊 BaseEntity
DROP INDEX IF EXISTS idx_kyc_status;                     -- 由 ix_kyc_records_pending_queue 取代
DROP INDEX IF EXISTS idx_kyc_sitter_id;                  -- 由 ix_kyc_records_sitter_latest 涵蓋
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_status;
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_reject_reason;
```

- `profiles.version` 不刪，去留由 SD-IDENTITY 決定（SD-SUPPLY 不使用，其版本欄在 `sitter_public_profiles.version`）。
- **協調依據**：`profiles` 表歸 SD-IDENTITY / SD-SUPPLY；`profiles.kyc_status`、`profiles.is_open` 經協調（使用者 2026-12-07、CQ-8）由本 SD 刪除，SD-SUPPLY contract（`V20261212_30`）不刪這兩欄。兩欄都用 `IF EXISTS` 防禦；SD-SUPPLY `_20` 回填另以 `to_jsonb(p) ->> 'is_open'` 讀欄位，欄位不存在時視為 NULL（SD-SUPPLY §5.1），兩道防線互不依賴。
- **前置條件**（全部滿足才可合併）：
  1. 本 SD expand（`V20261207_10`）與 **SD-SUPPLY expand（`V20261207_20`，其公開狀態回填要讀 `is_open`）** 都已在先前的發布中執行；本檔版號大於兩者（§5.1 版號規則）。
  2. 程式已不映射 / 不讀寫上列欄位：本 SD §8.5；**SD-SUPPLY 的程式已不讀 `is_open`**（`FavoriteSitterService`、`SitterPublicProfileServiceImpl`、`ReferralService`，SD-SUPPLY §8.4）；`Profile` 實體已移除兩個映射（`ddl-auto: validate`）。
  3. `AdminOrderService` / `OrderCancellationApplier` 的 `isOpen()` 是 `Payment` / `ModificationRequest` 的方法，與本欄無關（已核對，不需改）。
  4. 舊 revision 無流量（T-D1）。
- `V20260707_01` 種子檔寫 `is_open` 屬已上線遷移，不修改（Flyway 不重跑）。
- **實作**（2026-12-19，`db/pending/V20261212_40__trust_kyc_contract.sql.next`，第二次發布移回 `db/migration`）：
  - 整檔在 Flyway 單一交易內執行（PostgreSQL DDL 可交易），開頭 `SET lock_timeout = '10s'`；任一句失敗（含 `VALIDATE`、鎖逾時）全部回滾，欄位不刪、重新同步不生效、不記版號，修正後可直接重跑。
  - 第一段（`-- BEGIN RESYNC` / `-- END RESYNC`）內嵌 `db/ops/kyc_standings_resync.sql` 全部語句（去掉檔頭說明與 `SET LOCAL lock_timeout`，由檔頭 `SET` 涵蓋），不用 `\i` 引用；暫存表 `kyc_resync_scope ON COMMIT DROP` 依賴交易內執行。`KycMigrationIntegrationTest` 逐句比對兩檔，任一邊修改都要同步。第一段讀 `profiles.kyc_status` 與 `kyc_records.is_deleted`，不讀 `is_open`。
  - 第二段（`-- BEGIN CONTRACT` / `-- END CONTRACT`）即上方 SQL 的 DROP / VALIDATE，全部 `IF EXISTS` / 冪等，欄位與索引都已不存在時重跑不失敗。
  - 部署前唯讀預檢 `db/ops/trust_contract_precheck.sql`（`BEGIN READ ONLY` … `ROLLBACK`）：c0 前置（expand 已套用、contract 未套用、`profiles.kyc_status` / `kyc_records.is_deleted` 仍存在）、c01 違反 `ck_kyc_records_status` 筆數、c02 違反 `ck_kyc_records_reject_reason` 筆數、c03 參考：重新同步範圍 (a)(b)(c) 保母數、c04 參考：規則 (d) 待補 `account_closed_at` 保母數。c01 / c02 正常必為 0：expand B1 對 `kyc_records` 全表 `UPDATE`，每列已通過兩個 `NOT VALID` 約束（違規列會讓 expand 失敗），之後寫入也受檢查；非 0 表示約束曾被手動改動，`VALIDATE` 會失敗、整檔回滾，資料修正規則本 SD 未定義，須另行決定後再部署。
  - 前置條件 2 核對（2026-12-19）：`Profile` 實體無 `kyc_status` / `is_open` 映射、`KycRecord` 繼承 `AuditedEntity` 不映射 4 個舊欄；`backend/src/main`、`backend/src/test`（含 `E2eJourneyDataCleanupService`、`KycTestSupport`、`OrderFixtures`、`DatabaseCleanupListener`）與 `e2e/` 均無讀寫 `profiles.kyc_status` / `is_open` 或 `kyc_records.is_deleted` / `created_by` / `updated_by` / `version`；唯一例外為遷移測試在 expand 前後以舊欄位造樣本（模擬舊 schema / 舊 revision，屬預期）。

### 5.4 約束與索引理由

| 名稱 | 理由 |
|------|------|
| `ux_kyc_standings_sitter` | 鎖鍵；`INSERT ... ON CONFLICT` 確保列存在且唯一 |
| `ck_kyc_standings_suspended`、`ck_kyc_standings_not_suspended` | 停權必有原因與時間；非停權時原因、時間、操作者皆為 NULL（解除時一併清空，避免 K4 顯示過期原因） |
| `ck_kyc_records_reject_reason` | BR-5；`NOT VALID` 避免舊資料阻擋遷移，contract 時驗證 |
| `ux_kyc_records_open_pending`（取代既有 `idx_kyc_sitter_pending_unique`） | 每位保母至多 1 筆未被取代的 `PENDING`；排除已取代者，讓遷移前殘留的舊 `PENDING` 不擋新提交；被撞（23505）表示鎖失效，對映 409 `KYC_STATE_CONFLICT`（§6.5） |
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
| K2 | GET | `/api/sitter/kyc/me` | SITTER | — | token 本人 | — |
| K9 | GET | `/api/sitter/kyc/summary` | SITTER | — | token 本人 | —（橫幅用，不簽網址） |
| K3 | GET | `/api/admin/kyc/pending` | ADMIN | — | — | — |
| K4 | GET | `/api/admin/kyc/sitters/{sitterId}` | ADMIN | — | 保母 profile 須存在 | — |
| K5 | POST | `/api/admin/kyc/records/{recordId}/approve` | ADMIN | — | 紀錄須存在 | 不收 `Idempotency-Key`；重送由狀態機回 409（BR-23） |
| K6 | POST | `/api/admin/kyc/records/{recordId}/reject` | ADMIN | — | 同上 | 同上 |
| K7 | POST | `/api/admin/kyc/sitters/{sitterId}/suspend` | ADMIN | — | 保母 profile 須存在 | 同上 |
| K8 | POST | `/api/admin/kyc/sitters/{sitterId}/unsuspend` | ADMIN | — | 同上 | 同上 |

**刪除的舊端點**（新後端部署後回 404 `NOT_FOUND`；無 token 為 401，Q-8）。K2 刻意放在 `/api/sitter/kyc/me`、`/api/sitter/kyc` 本身不映射任何方法：若 K2 用 `GET /api/sitter/kyc`，舊 `POST /api/sitter/kyc` 會因路徑仍存在而得到 405（`HttpRequestMethodNotSupportedException`，GLOBAL §2.6 未對映，可能落入 500），所以改路徑讓所有舊端點一致回 404（技術決策 16）。清單：`PUT/GET /api/sitter/kyc/open`、`POST /api/sitter/kyc`、`GET /api/sitter/kyc/status`、`GET /api/sitter/kyc/media/{mediaType}`、`GET /api/admin/kyc/{recordId}`、`GET /api/admin/kyc/{sitterId}/media/{mediaType}`、`POST /api/admin/kyc/{recordId}/review`、`POST /api/admin/sitters/{sitterId}/suspend`、`POST /api/admin/sitters/{sitterId}/unsuspend`。注意 `/api/admin/kyc/{recordId}` 移除後，`/api/admin/kyc/pending` 為字面路徑，不會與任何樣板路徑衝突。信用分數端點（`GET /api/admin/sitters/trust-scores`、`POST /api/admin/sitters/{sitterId}/trust-score/adjust`）原樣保留（§8.5 M12）。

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

#### K2 `GET /api/sitter/kyc/me`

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

Response 200：`{ "kycStatus", "rejectReason"?, "suspendReason"? }`（同 K2 規則：`rejectReason` 只在最新紀錄 `REJECTED` 時輸出、`suspendReason` 只在 `SUSPENDED` 時輸出；不含紀錄與網址，不呼叫 GCS）。保母端常駐橫幅（`sitter-kyc-banner`）與徽章初始值用；錯誤同 K2 但無 503（GCS 故障時仍回 200）。

#### K3 `GET /api/admin/kyc/pending?page=&size=`

Response 200：

```json
{ "content": [ { "recordId": "uuid", "sitterId": "uuid", "email": "a@b.c", "fullName": "王小明", "submittedAt": "2026-12-01T02:00:00Z" } ], "page": 0, "size": 20, "totalElements": 1 }
```

- 只列「`kyc_records.status='PENDING'` 且 `kyc_standings.kyc_status='PENDING_REVIEW'` 且為該保母 `latest_record_id` 且 `kyc_standings.account_closed_at IS NULL`」者（已註銷不列，CQ-13），依 `submitted_at ASC, id ASC`（BR-18）。Email / 姓名經 `AccountQuery.findSummaries` 一次批次取得（固定 3 次查詢：紀錄、計數、帳號）。
- 註銷判斷用 `account_closed_at`（本模組鏡像，可在 SQL 分頁內過濾），與 K4–K8 的 `isActiveSitter` 同源（§2.3.2 不變式）。防線：`findSummaries` 回 `closed=true` 但 `account_closed_at IS NULL` 的列照常輸出（不改分頁計數），並記 ERROR log（含 sitterId，表示不變式被破壞，需執行 §5.1.1 重新同步）。
- 錯誤：401 → 403 → 400（`page` < 0、`size` 非 1–100）。

#### K4 `GET /api/admin/kyc/sitters/{sitterId}`

Response 200：`{ "sitterId", "email", "fullName", "kycStatus", "suspendReason"?, "suspendedAt"?, "latestRecord"? }`；`latestRecord` 欄位同 K2，另加 `reviewedAt`、`reviewedByUserId`。只回最新一筆（BR-18）。

- 錯誤：401 → 403 → 404（`isActiveSitter` 為否：無保母 profile（含 OWNER 帳號的 userId）或已註銷，CQ-13）→ 503 `STORAGE_UNAVAILABLE`。

#### K5 `POST /api/admin/kyc/records/{recordId}/approve`（T2）

Request：無 body。Response 200：`{ "sitterId", "recordId", "kycStatus": "VERIFIED" }`。

錯誤：401 → 403 → 404（紀錄不存在，或紀錄的保母 `isActiveSitter` 為否，CQ-13）→ 409 `ORDER_BUSY`（鎖逾時）→ 409 `KYC_STATE_CONFLICT`（`currentStatus`）。

#### K6 `POST /api/admin/kyc/records/{recordId}/reject`（T3）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `rejectReason` | string | ✓ | strip 後 1–500 code point；缺、null、空白、超長 → 400 `field=rejectReason`（超長另帶 `max=500`） |

Response 200：`{ "sitterId", "recordId", "kycStatus": "REJECTED" }`。錯誤：401 → 403 → 404 → 400 → 409 `ORDER_BUSY` → 409 `KYC_STATE_CONFLICT`。

#### K7 `POST /api/admin/kyc/sitters/{sitterId}/suspend`（T4）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `suspendReason` | string | ✓ | strip 後 1–300 code point；不符 → 400 `field=suspendReason` |

Response 200：`{ "sitterId", "kycStatus": "SUSPENDED" }`。錯誤：401 → 403 → 404（`isActiveSitter` 為否）→ 400 → 409 `ORDER_BUSY` → 409 `KYC_STATE_CONFLICT`；飼主通知 enqueue 失敗 → 500（整筆回滾，EX-19）。

#### K8 `POST /api/admin/kyc/sitters/{sitterId}/unsuspend`（T5）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `unsuspendReason` | string | ✓ | strip 後 1–300 code point；不符 → 400 `field=unsuspendReason`（欄位名定案，PRD-017 BR-6） |

Response 200：`{ "sitterId", "kycStatus": "VERIFIED" }`（不回原因）。錯誤同 K7。

### 6.4 內部端點（排程與測試支援）

> 皆 `X-Internal-Secret`（GLOBAL §3.7，不符 → 403 `FORBIDDEN`）。帶 `sitterId` / `recordId` / `userId` 時對象必須是 `@e2e-journey.test` 帳號，否則 404 `NOT_FOUND`、不處理任何資料（SD-ORDER §10.4 同規則）；錯誤只用共用碼。

| 代號 | Method / Path | 契約 |
|------|--------------|------|
| KC1 | `POST /api/internal/cron/kyc/file-retention`（可選 `?sitterId=`） | 回 `{ "job": "kyc-file-retention", "processed", "skipped", "failed", "startedAt", "finishedAt" }`；計數以紀錄為單位。候選：`files_deleted_at IS NULL` 且（`superseded_at <= :now − 30 天` 或 保母 `account_closed_at IS NOT NULL`），`ORDER BY coalesce(superseded_at, account_closed_at), id`，`LIMIT 200`；兩者皆成立時事由記 `ACCOUNT_CLOSED`。同一輪內失敗的紀錄不重試（下一輪再選）；持續失敗的紀錄排在前面會佔用批次，`failed` 連續 > 0 時以 ERROR log（含 recordId）告警。無 `sitterId`（Cloud Scheduler）時排除 `@e2e-journey.test` 保母（唯讀 JOIN `users`，排程候選例外，SD-ORDER CQ-22） |
| KC2 | `POST /api/internal/cron/storage/kyc-orphans`（可選 `?sitterId=`） | 回同 KC1 格式，`processed` = 刪除物件數；不開 DB 寫入交易。K1 於上傳前以 GLOBAL `extendClaim` 將認領延長至 50 秒，確保 `hasActiveClaim` 涵蓋整段上傳。**判斷順序（固定，不可調換）**：(1) 列出 `kyc/` 前綴（帶 `sitterId` 時 `kyc/{sitterId}/`）的物件與建立時間；(2) 排除建立時間晚於 now − 24 小時者（帶 `sitterId` 時不設年齡門檻）；(3) 依物件鍵解析 `sitterId`，對每位保母呼叫 `IdempotencyService.hasActiveClaim(sitterId, "POST /api/sitter/kyc/submissions")`，為真 → 該保母的物件本輪全部略過；(4) 剩餘物件鍵以單一查詢比對 `kyc_records.id_card_front_key` / `selfie_key`，未被引用者刪除。理由：物件存在代表當時 K1 已認領；K1 的「寫入紀錄」與「認領標成完成」在同一交易提交，所以先查認領、後查引用：查認領時尚未提交 → 略過；已提交 → 之後的引用查詢一定看得到紀錄。若順序相反（先查引用、後查認領），中間剛好提交的 K1 會被誤判為孤兒。用 `locked_until > now` 而非 `status='PROCESSING'`：程序崩潰留下的 `PROCESSING` 紀錄在 `locked_until` 後即不再保護，帶 `sitterId` 的觸發不會被擋 24 小時。K1 兩檔上傳總時間須小於 GLOBAL §2.4 認領鎖定 30 秒：每檔上傳逾時 `app.trust.kyc.upload-timeout=PT10S`（§8.3），逾時視為上傳失敗回 503，確保 K1 在認領仍有效時進入業務交易（交易內只有數個 SQL）。排程觸發另有 24 小時年齡門檻，兩道保護下不會刪到即將被引用的物件 |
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

- **不檢查 `isActiveSitter`**（與 K 系列不同）：已註銷的測試保母照常回 200（`profileExists` 依 SITTER profile 是否存在、`accountClosedAt` 有值），TS-017 KY-55 在 KT3 註銷後讀 KT1。對象檢查只看帳號 Email 是否為 `@e2e-journey.test`（註銷不改 Email）；帳號不存在 → 404。
- `records` 依 `submitted_at` 舊到新；`audits` 依 `created_at`；`operator` = userId 字串或 `"SYSTEM"`；`reason` 為稽核原文（含解除原因，只在內部端點可見）。
- `storageObjects`：`MediaStorageService.listObjects("kyc/{sitterId}/")`（runner SA 需 `storage.objects.list`，SD-ORDER D9 已列）。
- `notifications`：取該保母所有稽核 payload 的 `notificationIds` 聯集 → SD-NOTIFY `NotificationQueryForTest.findByIds`（TS-017 Q-1）。
- 唯讀、不取鎖、不含簽名網址、不寫 log。

**既有 test-data 端點的調整（SD-ORDER §10.4）**

| 端點 | 調整 |
|------|------|
| `provision-account` | 不再寫 `profiles.kyc_status`；不建 `kyc_standings` 列（lazy） |
| `sitter-setup` | `kycStatus`（`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED`）與 `suspended` 改呼叫 `KycTestSupport.setStanding`（寫 `kyc_standings`，不建紀錄、不寫稽核、不發通知）；`suspended=true` 的原因固定「E2E 測試停權」；`suspended=false` 且未帶 `kycStatus` → `VERIFIED`。`PENDING_REVIEW` / `REJECTED` 仍接受（TS-005、TS-018 依賴，§11 決策 13） |
| `cleanup-e2e-journeys` | 呼叫 `KycTestSupport.purgeForUsers`：(1) 唯讀收集 `kyc_records` 物件鍵（含已刪除標記者，以 GCS 實況為準）；(2) 交易內依序硬刪 `kyc_audit_logs` → `kyc_standings` → `kyc_records`（測試帳號範圍，以原生 SQL 繞過 append-only Repository，Q-6）；(3) commit 後交易外刪物件，另以 `kyc/{sitterId}/` 前綴 list 補刪孤兒。順序在 `profiles` / `users` 刪除之前。前提：測試 ADMIN 只操作測試保母；防線：同一交易內把**非測試保母**列上等於測試帳號的 `kyc_records.reviewed_by`、`kyc_standings.suspended_by` 設為 NULL（`suspended_by` 為 NULL 不違反 `ck_kyc_standings_suspended`）；`kyc_audit_logs.operator_user_id` 屬 append-only 不改寫，若存在指向測試帳號的非測試保母稽核列，該測試帳號跳過刪除並記 ERROR（含 userId），其他帳號照常清除 |

### 6.5 例外類別與對映

| 例外（`application/exception/`） | 帶的資料 | 對映（`TrustExceptionHandler`，`@RestControllerAdvice(basePackageClasses = trust controller 套件)` + 最高優先序，繼承 `AbstractModuleExceptionHandler`） |
|------|---------|------|
| `KycException` | `KycErrorCode code`、`Map payload` | 依 code（§6.6）；取代現行 `KycException(HttpStatus, String, String)` 與 `GlobalExceptionHandler.handleKycException` |
| `IdempotencyException` | `REUSED` / `IN_PROGRESS` | 422 / 409（GLOBAL） |
| `StorageUnavailableException` | — | 503 `STORAGE_UNAVAILABLE` |
| 55P03 / 40P01 / `@Version` 衝突 | — | 409 `ORDER_BUSY` + `Retry-After: 1`（GLOBAL §2.6 基底） |
| `DataIntegrityViolationException` 23505 於 `ux_kyc_records_open_pending` | — | 409 `KYC_STATE_CONFLICT`（`currentStatus` 重新查詢）；其他 23505 → `ORDER_BUSY`；其餘 SQLSTATE → 500 |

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

> 2026-12-15 回寫（SD-NOTIFY §13.5 T-1、T-2）：範本定義的種子資料見 SD-NOTIFY §7.3 第 3 組（下表文案為出處紀錄）；`KycNotifier` 改用 SD-NOTIFY §2.4.1 新 `NotificationCommand`，保母四種通知 `subjectUserId = null`（歸「平台通知」群組），`SITTER_SUSPENDED_OWNER` 的 `subjectUserId = sitterId`（關聯訂單仍為空，PRD-014 CQ-20、BR-12），參數 `sitterName`。

| 觸發 | type | 收件者 / 角色 | category | mandatory | 標題 / 內文（出處） | linkPath |
|------|------|-------------|----------|-----------|-------------------|----------|
| T2 | `KYC_APPROVED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題、內文皆「實名認證已通過」（BR-19） | `/sitter/kyc` |
| T3 | `KYC_REJECTED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題「實名認證未通過」；內文「實名認證未通過：{rejectReason}」（BR-14 文案、BR-19 含原因與 KYC 頁連結） | `/sitter/kyc` |
| T4 | `SITTER_SUSPENDED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題「帳號已暫停接受新預約」；內文「帳號已暫停接受新預約：{suspendReason}」（BR-14、BR-19） | `/sitter/kyc` |
| T4 | `SITTER_SUSPENDED_OWNER` | 每位未結束訂單飼主一則 / OWNER | `ORDER_AFFAIR`（CQ-3 已決） | ✗（依偏好） | 標題「保母暫停接受新預約」（CQ-4 已決）；內文「保母 {顯示名稱} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」（BR-19、CQ-18），不含原因；`{顯示名稱}` 取自 `UserDisplayQuery.sitterDisplayNames`（DN-1：公開名稱 → 帳號名稱），結果無值時「保母 {顯示名稱}」整段改為「您預約的保母」 | `/owner/orders`（CQ-4 已決） |
| T5 | `SITTER_UNSUSPENDED` | 保母 / SITTER | `ACCOUNT_AUTH` | ✓ | 標題、內文皆「已恢復接受新預約」，不含原因（BR-6） | `/sitter/kyc` |
| T1、KC1 | 不通知 | — | — | — | PRD 未要求 | — |

- 保母四種通知標題依上表（CQ-5 已決，使用者 2026-12-07）。
- `mandatory=true` = baseline §3.6 CQ-73（2026-12-07 修訂）「給保母的 KYC 通知」：Email 不受 PRD-014 偏好影響（建立時 `email_status=PENDING`）。KYC 通知沒有 `related_order_id`，C11 現行只能以 `orderId` 指定範圍、自動觸發時又跳過測試收件者，所以本次發布一併讓 C11 接受可選 `?recipientUserId=`（SD-NOTIFY 過渡變更，CQ-2；使用者 2026-12-07 決定）：只處理該收件者的待寄通知；收件者不是 `@e2e-journey.test` 帳號 → 404 `NOT_FOUND`、不處理任何資料（與 `orderId` 同規則）；`orderId` 與 `recipientUserId` 同時帶 → 取交集。E2E 在讀 KT1 `emailStatus` 前先呼叫一次，測試收件者即由 `PENDING` 變 `SUPPRESSED_TEST`（偏好關閉的非 mandatory 通知為 `SKIPPED_PREFERENCE`）。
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

- **分鐘避開 SD-ORDER §8.3 D5**：已佔用 :00/:01/:02/:03/:05/:06/:07/:08/:10 起每 15 分、C11 個位數 4 / 9、FC2 每小時 :27、每日 01:28、02:11、03:12、03:26、04:13、05:41；KC1 03:42、KC2 04:43 落在空檔分鐘（41–43 區間，且當小時無其他每日 job）；SD-SUPPLY SC1 用 04:58（56–58 區間），三支互不衝突。D5 是全站分鐘佔用的唯一登記處，KC1 / KC2 登記於 D5（§14 SD-ORDER 列，與 SD-SUPPLY R-13 同批）。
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
| `upload-timeout` | PT10S（每檔） | §6.4 KC2：兩檔合計小於冪等認領鎖定 30 秒 |
| `lock-timeout` | 3s | baseline §3.6 |
| `reject-reason-max` / `suspend-reason-max` / `unsuspend-reason-max` | 500 / 300 / 300 | BR-5、BR-6 |
| `app.trust.cron.batch-size` / `time-budget` | 200 / PT50S | SD-ORDER §8.1 同值 |

### 8.4 部署清單（只列；雲端變更須使用者當次同意）

| # | 項目 | 內容 | 驗證 |
|---|------|------|------|
| T-D1 | 發布順序 | 第一次發布（與 SD-SUPPLY expand 同批）：後端（`V20261207_10`、`V20261207_20`）→ 前端，連續執行；第二次發布（前端驗收後，與 SD-NOTIFY contract 同批）：SD-NOTIFY `V20261212_20` → SD-SUPPLY `V20261212_30` → 本 SD `V20261212_40`（2026-12-12 依 SD-NOTIFY CQ-4 改號，使用者 2026-12-12 決定；前置見 §5.3；版號規則見 §5.1，實作時 repo 已有更大版號則依原順序改為屆時最大號之後）。**接受空窗**（比照 SD-ORDER D6）：新後端上線到新前端上線之間，舊前端的 `POST /api/sitter/kyc`、`GET /api/sitter/kyc/status`、ADMIN 舊 KYC 頁都回 404，KYC 頁與橫幅暫時不可用；產品未上線，兩者連續部署即可 | 部署後 TS-017 / TS-JOURNEY-05 綠燈；contract 前 `gcloud run revisions list` 確認舊 revision 無流量 |
| T-D2 | Cloud Scheduler | 建立 KC1、KC2 兩支 job：HTTP POST、`X-Internal-Secret`、時區 Asia/Taipei、`attempt-deadline` 60s、重試 0 | 手動觸發各一次回 200 |
| T-D3 | GCS 權限與 ACL（唯讀核對） | runner SA 對 bucket 有 `storage.objects.list` / `delete` / `create`、`signBlob`（SD-ORDER D9 已列）；lifecycle 規則不含 `kyc/`；`gcloud storage buckets describe` 確認預設物件 ACL 不含 `allUsers`（AC-3.1 依賴；公開頭像目前同 bucket，NFR-003 G-3）。UBLA / PAP 的啟用時機依 NFR-003 CQ-17（SD-SUPPLY 把頭像搬到公開 bucket 之後），本 SD 不啟用 | KC2 手動觸發成功；describe 輸出存證 |
| T-D4 | 滾動部署空窗 | expand 遷移執行後、舊 revision 停止接流量前，舊程式的 KYC 寫入只改 `profiles.kyc_status` 與 `kyc_records`。步驟：(1) 新 revision 接 100% 流量後，以唯讀 SQL 比對「§5.1.1 範圍內保母的 `profiles.kyc_status` 推導值 ≠ `kyc_standings.kyc_status`」的筆數，加上「§5.1.1 規則 (d) 的候選數（已註銷但 `account_closed_at` 為 NULL 或無列）」；(2) 筆數 > 0 → 執行 `db/ops/kyc_standings_resync.sql`（§5.1.1，可重跑，**需使用者當次同意**）；(3) 重跑 (1) 應為 0。contract 遷移第一段會再同步一次 | (1) 的筆數為 0；KT1 抽查一位保母 |

### 8.5 既有程式改寫清單（遷移影響）

| # | 檔案（現況） | 現況 | 處置 |
|---|------------|------|------|
| M1 | `SitterKycController` | `/api/sitter/kyc`、`/status`、`/media/{type}`、`/open`；`@RequirePlan(FREE)`；舊包裝格式 `{code:200,data}` | 改為 K1 / K2 / K9；刪 `/open`、`/media`、`/status`；`/api/sitter/kyc` 本身不再有任何映射（§6.2）；移除 `@RequirePlan`；回應改 GLOBAL 格式 |
| M2 | `AdminKycController` | 詳情以 `recordId`、review 單一端點收 `action`、停權不收原因下限、解除不收原因；全部要 `Idempotency-Key`（`LegacyIdempotencyService`，重複回 409 `DUPLICATE_REQUEST`）；簽名網址另開端點 | 改為 K3–K8；不收 `Idempotency-Key`；信用分數兩支端點移到 `AdminTrustScoreController`（路徑不變）。2026-12-24：兩支端點將由 PRD-029 正式設計取代（清單分頁 / Email 搜尋、調整冪等與列鎖、下限 0、稽核表，§2.6 P29-1~P29-5，待設計） |
| M3 | `KycService` / `KycServiceImpl` | 單一交易內上傳 GCS（交易內外部 I/O）、信任客戶端 `Content-Type`（G-15）、狀態檢查無鎖、稽核寫 `log_user_action`、通知走 `@Async AFTER_COMMIT`、每小時 5 次上限（BR-21 已移除）、簽名 10 分鐘、`setOpen(false)` | 拆為 `KycSubmissionService`、`KycReviewService`、`SitterSuspensionService`、`KycQueryService`、`KycStandingLock`、`KycFileInspector`、`KycAuditWriter`、`KycNotifier`、`KycFileRetentionJob`、`KycOrphanCleanupJob`；信用分數方法移到 `LegacyTrustScoreService`（行為不變） |
| M4 | `TransitionalSitterStandingQuery` | 讀 `profiles.kyc_status`、`SUSPENDED` 壓成 `VERIFIED` | 刪除，改 `SitterStandingQueryImpl`（§2.3.1） |
| M5 | `BookingRules` | `sitterStandingQuery.get(id).verified()` | 改 `kycPassed()` |
| M6 | `TransitionalSubscriptionQuery` | 停權讀 `profiles.kyc_status = SUSPENDED` | 改呼叫 `SitterStandingQuery.get(id).suspended()` |
| M7 | `Profile` 實體 | 映射 `kyc_status`、`is_open` | 移除兩個映射（欄位於本 SD contract 刪）；SD-SUPPLY 同次發布移除其他公開檔案欄位映射，同一檔案、不同欄位 |
| M8 | `SitterPublicProfileServiceImpl`、`PublicProfileResponse`、`FavoriteSitterService`、`FavoriteSitterDto`、`ReferralService` | 讀 `profiles.kyc_status` / `isOpen`、`gated`、「保母休息中」 | **由 SD-SUPPLY 改寫**（同一次發布，SD-SUPPLY §8.4；`ReferralService` 第一次發布的過渡條件見 SD-SUPPLY §2.5，已實作。2026-12-24 起 `ReferralService` 後續改寫歸本 SD，§2.6 P10-4）。本 SD 只負責檢查清單：合併前 `grep` 確認 main 程式碼無任何讀寫 `profiles.kyc_status`、`Profile.kycStatus`、`isOpen` 的地方，且無 `"VERIFIED".equals(standing.kycStatus())` 類比對 |
| M10 | `AuthService` | 建 profile 時寫 `kycStatus`；`deactivateAccount` 無 KYC 處理 | 移除 `kycStatus` 寫入；`deactivateAccount` 同交易呼叫 `KycAccountLifecycle.onAccountClosed`（過渡，CQ-10）；它是目前唯一寫 `users.is_deleted=true` 的正式路徑（KT3 共用同一註銷核心），新增註銷路徑時同樣須呼叫（§2.3.2） |
| M11 | `PaymentService`（收款帳號建 profile） | 寫 `kycStatus("UNVERIFIED")` | 移除 |
| M12 | `AdminKycController` 信用分數、`SitterTrustScoreDto.kycStatus` | 逐筆 `userRepository.findById`（N+1）讀 profile kycStatus | 只把 `kycStatus` 改為 `SitterStandingQuery.getAll`；其餘留待 PRD-029（2026-12-24 Approved，原「PRD-020 主流程 E」）：§2.6 P29-1~P29-7，待設計；程式註解「PRD-020 主流程 E」實作時改 PRD-029 |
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
| M25 | 測試夾具直寫 `profiles.kyc_status`：`testsupport/order/OrderFixtures.java`、`BookingIntegrationTest`、`BookingContextIntegrationTest`、`SitterPublicProfileControllerTest`、`ServicePlanControllerTest`、`TrustCircleAndReferralTest`、`KycTrustScoreTest`、`AuthControllerTest`、`KycControllerTest` | expand 後寫 `profiles.kyc_status` 不再有效果（例：設成 `SUSPENDED` 不會讓 E31 回 `PAUSED`），SD-ORDER 回歸測試會失敗或測錯 | 改用 `KycTestSupport.setStanding` 或直接寫 `kyc_standings`；`KycControllerTest` 依 K1–K9 重寫或刪除 |
| M26 | `TransitionalSitterAccountQuery`（新） | 現行 `TransitionalPublicProfileQuery.sitterExists` 的邏輯 | SD-IDENTITY 過渡實作 `SitterAccountQuery.isActiveSitter`；與 SD-SUPPLY 共用，同一次發布先實作者建立，另一方直接使用 |
| M27 | `AuthService.deactivateAccount` → `trustRelationshipRepository.softDeleteByPartyId`（`AuthService.java:413`，SD-IDENTITY）（2026-12-24） | 軟刪註銷者全部信任關係；與 PRD-010 BR-23 T7（`REMOVED`）/ T8（`WITHDRAWN`）/ T9（清空受邀帳號、維持 `PENDING`）不同，軟刪列仍占 `(requester_id, target_id)` 唯一鍵 | 改呼叫本 SD 註銷掛勾（§2.6 P10-7、P10-10）；**正式上線前必須修正**；既有軟刪列處理見 CQ-18 |
| M28 | `ReferralService.createReferral` / `getReferralCandidates`、`TrustCircleController`（2026-12-24） | 無 `orderId` 時接受任意 `ownerId`、`message` 無上限、候選可對任意飼主查詢 | 依 §2.6.1 P10-0 暫時收緊（CQ-14） |

---

## 9. 前端

### 9.1 路由

| 路由 | 角色 | 呼叫端點 | 載入 | 空 | 錯誤 | 無權限 | 主要 testid |
|------|------|---------|------|----|------|-------|------------|
| 保母端全頁（`AppHeader` 橫幅，含 `/sitter/kyc`） | SITTER | K9 | 不顯示橫幅 | `VERIFIED` → 無橫幅 | K9 失敗 → 不顯示橫幅（不擋頁面） | 非 SITTER 不呼叫 | `sitter-kyc-banner`（點擊導向 `/sitter/kyc`） |
| `/sitter/kyc`（TID-1，沿用） | SITTER | K2、K1 | 狀態區骨架 | 從未提交：只顯示表單與告知文案 | 404「找不到保母資料」；503「檔案服務暫時無法使用」（不顯示證件圖） | 非 SITTER 直接開啟：沿用全站 `RequireRole` 導回首頁（API 層 403 `ROLE_MISMATCH` 文案見 §9.2）；雙角色帳號以 OWNER 開啟時，先出現 BR-25 角色切換提示（SD-NOTIFY §9.4、SD-FRONTEND-SPEC §2.12；2026-12-15，T-3） | `sitter-kyc-status-badge`、`sitter-kyc-reject-reason`、`sitter-kyc-collection-notice`、`sitter-kyc-form`、`sitter-kyc-input-id-card-front`、`sitter-kyc-input-selfie`、`sitter-kyc-btn-submit`、`sitter-kyc-input-id-card-front-error`、`sitter-kyc-input-selfie-error`、`sitter-kyc-error`、`sitter-kyc-image-id-card-front`、`sitter-kyc-image-selfie`、`sitter-kyc-btn-reload`（重抓 K2）、`sitter-kyc-legacy-file-id-card-front`、`sitter-kyc-legacy-file-selfie`（舊資料下載連結，§5.2） |
| `/admin/kyc`（TID-6，沿用） | ADMIN | K3 | 清單骨架 | `admin-kyc-pending-empty`「目前沒有待審核的認證申請」 | 重試按鈕 | 非 ADMIN 不顯示選單 | `admin-kyc-pending-row-{sitterId}`、`admin-kyc-pending-row-{sitterId}-email`、`-full-name`、`-submitted-at`、`admin-kyc-pending-btn-prev-page`、`admin-kyc-pending-btn-next-page`、`admin-kyc-lookup-input-sitter-id`、`admin-kyc-lookup-btn-submit` |
| `/admin/kyc/sitters/:sitterId`（TID-10 / TID-14，新；取代 `/admin/kyc/:kycRecordId`） | ADMIN | K4、K5、K6、K7、K8 | 詳情骨架 | 無紀錄：`admin-kyc-sitter-no-record`「尚無認證資料」（仍可依狀態停權 / 解除） | 404「找不到此認證申請」；503「檔案服務暫時無法使用」 | 同上 | `admin-kyc-sitter-status-badge`、`admin-kyc-sitter-email`、`admin-kyc-sitter-full-name`、`admin-kyc-sitter-submitted-at`、`admin-kyc-sitter-image-id-card-front`、`admin-kyc-sitter-image-selfie`、`admin-kyc-sitter-reject-reason`、`admin-kyc-sitter-suspend-reason`、`admin-kyc-sitter-btn-approve`、`admin-kyc-sitter-input-reject-reason`、`admin-kyc-sitter-btn-reject`、`admin-kyc-sitter-input-suspend-reason`、`admin-kyc-sitter-btn-suspend`、`admin-kyc-sitter-input-unsuspend-reason`、`admin-kyc-sitter-btn-unsuspend`、`admin-kyc-sitter-input-reject-reason-error`、`admin-kyc-sitter-input-suspend-reason-error`、`admin-kyc-sitter-input-unsuspend-reason-error`、`admin-kyc-sitter-error`、`admin-kyc-sitter-btn-reload`（重抓 K4）、`admin-kyc-sitter-legacy-file-id-card-front`、`admin-kyc-sitter-legacy-file-selfie` |

- 詳情頁依 `kycStatus` 顯示動作區：`PENDING_REVIEW` → 核准 / 退件；`VERIFIED` → 停權；`SUSPENDED` → 解除停權；其他無動作。
- `/admin/kyc` 的 sitterId 查詢框是 PRD-029 保母管理清單 `/admin/sitters`（Email 搜尋）上線前的過渡入口（CQ-6；2026-12-24 起正式入口由 PRD-029 取代，原寫「PRD-020『保母管理』」）。`/admin/sitters` 上線時移除查詢框與 `admin-kyc-lookup-*` testid（§2.6 P29-6）。

### 9.2 共通行為

- **徽章 / 橫幅文案**依 PRD-017 BR-14（`UNVERIFIED`「未認證」/「尚未完成實名認證，完成後才能接受預約」；`PENDING_REVIEW`「審核中」/「資料審核中，審核結果將以通知告知」；`REJECTED`「未通過」/「實名認證未通過：{退件原因}」；`SUSPENDED`「已停權」/「帳號已暫停接受新預約：{停權原因}」；`VERIFIED`「已認證」/ 無橫幅）。ADMIN 徽章用同一組徽章字。頁面不得出現「工作天」。
- 上傳表單只在 `UNVERIFIED` / `REJECTED` 顯示；告知文案 `sitter-kyc-collection-notice`「證件僅供平台實名審核使用，只有您與平台管理員可檢視」在表單上方。
- 選檔後順序：(1) 以檔頭 magic bytes 判定格式，非 JPEG / PNG →「僅支援 JPG / PNG」，不重繪（避免 GIF / HEIC 被 canvas 轉成 PNG 後通過）；(2) 依 SD-FRONTEND-SPEC §2.7 重新編碼（維持原格式、長邊 ≤ 4096 px）；(3) 以重新編碼後的 bytes 檢查 ≤ 5,242,880 →「檔案不可超過 5 MB」。不符顯示欄位錯誤、不送出；只選一張即送出 → 另一欄「請選擇檔案」。
- 送出的檔案是重新編碼後的 bytes，與使用者選的原檔不同（影響 TS 比對方式，§10.3）。
- ADMIN 三個原因輸入框依 SD-FRONTEND-SPEC §2.9：不截斷；超過上限（500 / 300 / 300 code point）時欄位下方立即顯示 `*-reason-error`；strip 後為空時對應按鈕一律停用，欄位輸入過後才顯示必填錯誤（避免開頁即出現錯誤；文案同錯誤碼表 `VALIDATION_FAILED` 列）。
- `Idempotency-Key` 在按下送出時產生，同一次送出的重試（503 / 500 / `ORDER_BUSY` / `IDEMPOTENCY_IN_PROGRESS`）沿用；失敗後保留已選檔案；改選檔案後重新送出產生新 key。成功後使 K2、K9 query 失效重抓。
- ADMIN 409 `KYC_STATE_CONFLICT`：`payload.currentStatus` 等於本次目標（核准 → `VERIFIED`、退件 → `REJECTED`、停權 → `SUSPENDED`、解除 → `VERIFIED`）→ 不顯示錯誤，重抓 K4；否則 `admin-kyc-sitter-error`「此申請狀態已變更」並重抓 K4（BR-23）。按鈕送出中停用。
- 證件圖只用 K2 / K4 回傳的簽名網址放進 `img`（`contentType` 為 `application/octet-stream` 的舊資料改顯示下載連結）；網址 5 分鐘後過期，重新進頁或點「重新載入」（`sitter-kyc-btn-reload` / `admin-kyc-sitter-btn-reload`）重抓。
- 時間顯示 Asia/Taipei `YYYY/MM/DD HH:mm`（PRD-017 AC-2.1）。
- 錯誤一律經 `getApiError(e)` 讀 `code`（SD-ORDER §9.2）。

**錯誤碼文案（PRD-017 §7 建議文案；模組錯誤碼文案由各模組 SD §9 定義、SD-FRONTEND-SPEC 只放共通碼，與 SD-SUPPLY R-5(3) 一致，回寫見 §14 SD-FRONTEND-SPEC 列；PRD-017 §7「由 SD-FRONTEND-SPEC 錯誤碼對照表定案」的字面列核准後小修，§14 PRD-017 列）**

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
| `KycSignedUrlIntegrationTest` | AC-3.2（`X-Goog-Expires=300`、只回最新一筆、`kyc_records` 與 `idempotency_records` 不含 `X-Goog-`）、AC-3.5；舊資料（格式 NULL）簽名帶 `application/octet-stream` + `attachment` |
| `KycSummaryIntegrationTest` | K9：五種狀態的欄位輸出（`rejectReason` 只在最新紀錄 `REJECTED`、`suspendReason` 只在 `SUSPENDED`）；回應字串不含 `http` / `X-Goog-`；GCS 簽名替身拋例外時仍 200；不呼叫簽名 |
| `KycAccessControlIntegrationTest` | AC-1.8、AC-3.3、AC-3.4；每支端點 SEC-AZ-1 適用案例；拒絕回應不含網址；§6.2 清單內每支舊端點（含 `POST /api/sitter/kyc`）帶有效 token 皆 404、無 token 401（Q-8）；已註銷保母 K4–K8 404、K3 不列（CQ-13；同一保母兩邊結果一致） |
| `KycAdminReviewIntegrationTest` | AC-2.1（排序、`size=101`）、AC-2.2、AC-2.3、AC-2.6 情境 1、2、5 |
| `SitterSuspensionIntegrationTest` | AC-2.4（真 E31 / E1 / E6 / F3；飼主通知去重、`COMPLETED` 不通知、公開設定不變）、AC-2.5、AC-2.6 情境 3、4；無紀錄的 VERIFIED 可停權 / 解除；飼主通知顯示名稱三案例（真 `UserDisplayQuery`）：只有公開名稱 → 公開名稱、只有帳號名稱 → 帳號名稱、兩者皆空 →「您預約的保母」 |
| `KycAdminConcurrencyIntegrationTest` | AC-2.7（核准 vs 退件、解除 vs 解除、停權 vs 停權：各恰一個 200、另一個 409，稽核與通知恰 1 組）；鎖逾時 409 `ORDER_BUSY`；`@Version` 防線（繞過鎖直接併發更新） |
| `KycAuditAtomicityIntegrationTest` | AC-2.8 情境 1；EX-19（停權時 enqueue 例外 → 500，standing、稽核、通知 0） |
| `KycNotificationIntegrationTest` | AC-2.8 情境 2；`mandatory`、類別、文案參數、保母已關閉所有可關閉類別仍 `PENDING` |
| `KycBookabilityIntegrationTest` | AC-2.2 / 2.5 情境 3 的 E31 `BOOKABLE`；PRD-017 BR-2 對應；AC-1.7：`UNVERIFIED` 保母呼叫現行方案儲存端點 → 2xx（PRD-003 尚未重建，本 SD 負責此案例） |
| `KycFileRetentionCronIntegrationTest` | AC-3.6 三情境（秒級邊界）、AC-3.7；共用舊物件鍵不刪；重跑 `processed=0`；自動觸發跳過測試帳號 |
| `KycOrphanCleanupIntegrationTest` | 未引用物件刪除；有效認領（`locked_until > now`）時不刪；`PROCESSING` 但 `locked_until` 已過 → 照刪；24 小時門檻；交錯：KC2 列出物件後、查認領前 K1 提交 → 不刪（latch 控制） |
| `SitterStandingQueryIntegrationTest` | 無列 → `UNVERIFIED`；`SUSPENDED` 原值；`getAll` 單一查詢、> 200 拋 `IllegalStateException` |
| `KycTestDataEndpointsIntegrationTest` | KT1 形狀、KT1 對已註銷測試保母仍 200 且 `accountClosedAt` 有值（KY-55）、KT2、KC1 / KC2 `sitterId` 範圍與非測試帳號 404、cleanup 刪稽核列與物件；cleanup 遇非測試保母引用測試 ADMIN 時清空 `reviewed_by` / `suspended_by`、稽核列引用時跳過該帳號 |
| `NotificationEmailDispatchScopeIntegrationTest`（已移交 SD-NOTIFY §10.2 AC-1.7，2026-12-15，T-4；檔案現位於 `backend/src/test/java/com/petsitter/trust/`） | C11 `?recipientUserId=`：只處理該收件者；非測試帳號 404；與 `orderId` 交集；KYC mandatory 通知 → `SUPPRESSED_TEST` |
| `KycMigrationIntegrationTest` | expand 遷移回填（樣本見 §5.1 回填說明，含兩種不一致狀態、`is_deleted`、大寫副檔名）後 §3.2 不變式成立且可提交；§5.1.1 重新同步可重跑且不覆寫有稽核者、規則 (d) 補齊舊路徑註銷的 `account_closed_at`；**從空 DB 依版號跑完全部遷移**（含 `V20261207_10`、`V20261207_20`、`V20261212_10`、`V20261212_20`、`V20261212_30`、`V20261212_40`）成功，且 SD-SUPPLY `_20` 回填時 `is_open` 仍存在（`V20261212_40` 排在 `V20261207_20` 之後）；contract 在 `is_open` 已不存在時不失敗。contract `V20261212_40`（pending 檔以 `ScratchDatabase.migrateWithPending` 複製到暫存目錄去掉 `.next`、真 Flyway 依版號執行）：第一段與 `kyc_standings_resync.sql` 逐句相同且在任何 DROP 之前；空 DB 跑到第一次發布 → 舊 revision 寫入（舊路徑停權、提交、註銷）→ 唯讀預檢計數 → 套 pending 三支 → 重新同步生效（`SUSPENDED` 只能來自 DROP 前的 `profiles.kyc_status`）、舊欄與舊索引刪除、`profiles.version` 保留、兩約束 `convalidated`；約束被改動而有違規列時預檢 c01 / c02 計數、`VALIDATE` 失敗整檔回滾（欄位、索引、`kyc_standings` 不變、不記版號），修正資料後重跑成功；第二段在欄位已不存在時重跑兩次不失敗 |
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
| 通知偏好關閉所有可關閉類別 | `sitter-setup.emailPreferences` 擴充；可關閉類別 = `ORDER_AFFAIR`、`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL`，`ACCOUNT_AUTH` 不在可關閉範圍（帶 `false` 或未知類別 → 400 `VALIDATION_FAILED` `field=emailPreferences.{類別}`，例 `emailPreferences.ACCOUNT_AUTH`；經 SD-NOTIFY `NotificationTestSupport.setEmailPreferences`，SD-NOTIFY §6.6；2026-12-15 由 `field=body` 改，T-4） | SD-NOTIFY（KYC 保母通知為 mandatory，不影響本卡斷言） |
| Cleanup | `KycTestSupport.purgeForUsers` | 本 SD |
| Email 派送觸發 | `POST /api/internal/cron/notifications/email-dispatch?recipientUserId={測試帳號}`（§7.2）；讀 KT1 `emailStatus` 前呼叫 | SD-NOTIFY NC1（§6.5，已接手 CQ-2） |

### 10.3 TS 佔位符對照（TS-017 §0.2–§0.4、§5.1；TS-JOURNEY-05 沿用）

| 佔位符 | 定案 |
|--------|------|
| `K1` | `POST /api/sitter/kyc/submissions`（multipart `idCardFront`、`selfie`；`Idempotency-Key`；201 `recordId`、`kycStatus`、`submittedAt`） |
| `K2` | `GET /api/sitter/kyc/me`（`kycStatus`、`suspendReason`、`latestRecord.recordId` / `status` / `submittedAt` / `rejectReason` / `files.idCardFront.url` / `files.selfie.url`；從未提交時 `latestRecord` **不輸出**） |
| （新增）`K9` | `GET /api/sitter/kyc/summary`（`kycStatus`、`rejectReason`、`suspendReason`）。保母端每頁（含 KYC 頁）的 `AppHeader` 都會呼叫；**mock spec（KYU-01 ~ KYU-06）必須同時 mock K2 與 K9，兩者狀態一致**，否則 `assertNoUnmockedApi` 失敗且拿不到橫幅文字 |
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
| `N1` | SD-NOTIFY 發布後舊 `GET /api/notifications?role=` 已移除：資料斷言用 NT1 `GET /api/internal/test-data/notifications?recipientUserId=&recipientRole=`；收件者本人用 NA3 `GET /api/notifications/groups/platform/items`（KYC 通知無對象）、飼主停權通知用 NA2 `GET /api/notifications/groups/{保母 userId}/items`；欄位 `linkUrl` 改 `linkPath`（SD-NOTIFY §6.3、§6.6；與 TS-017 §0 `N1` 一致） |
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
| `KC-EMAIL` | `POST /api/internal/cron/notifications/email-dispatch?recipientUserId=`（§10.2；KY-21、KY-24、KY-33、KY-36、J5-10、J5-21、J5-31 斷言 `emailStatus` 前呼叫） |

- **前端重新編碼**（§9.2、SD-FRONTEND-SPEC §2.7）：經畫面上傳的檔案 bytes ≠ fixture。需要比對 bytes 或冪等回放的步驟，必須用攔截到的 K1 multipart 原文，或改用 API 直接送 fixture：KY-03 以 KY-02 攔截到的 K1 request body（含 boundary 與兩檔 bytes）與同一 `Idempotency-Key` 原樣重送；KY-41 的 SHA-256 改與 KY-02 攔截到的上傳 bytes 比對（或改比對 KY-11 以 API 上傳的 S-png fixture）。KY-11 本來就是 API 上傳，不受影響。
- KYU-06 的「超過 5 MB」：前端以重新編碼後的大小判斷，`jpg-5242881` 重繪後可能低於 5 MB；fixture 需改為重繪後仍 > 5,242,880 bytes 的圖（例：長邊 4096 px 的隨機雜訊 PNG，無損重繪大小不降），格式錯誤案例用 `gif`（檔頭判定，不重繪）。

### 10.4 TS-017 §5.1 待釐清問題的答覆

| # | 決定 / 預設 |
|---|-----------|
| Q-1 | 不改 `notifications` 表：轉移時把 `enqueue` 回傳的 notification id 寫入稽核 payload `notificationIds`，KT1 以 SD-NOTIFY `findByIds` 取回（§6.4、§11 決策 7） |
| Q-2 | 可：KT1 以 GCS list `kyc/{sitterId}/` 取得，runner SA 已需 `storage.objects.list`（SD-ORDER D9）；只限測試帳號 |
| Q-3 | 飼主停權通知類別 `ORDER_AFFAIR`（CQ-3 已決，使用者 2026-12-07）；先呼叫 `KC-EMAIL ?recipientUserId=` 後，O1–O4 偏好開 → `SUPPRESSED_TEST`，偏好關 → `SKIPPED_PREFERENCE` |
| Q-4 | 註銷完成 = SD-IDENTITY 註銷交易提交（現況 `users.is_deleted=true`），同交易呼叫 hook 寫 `account_closed_at`；實體檔於下一次 KC1 刪除；KT3 直接走註銷核心；E2E 以 `KC1 ?sitterId=` 立即處理 |
| Q-5 | **不採 TS 建議**：`sitter-setup` 仍接受 `PENDING_REVIEW` / `REJECTED`（TS-005 `S-kyc`、TS-018 `S-pending` / `S-kyc` / `U` 依賴）；無紀錄時 K2 / K4 不輸出 `latestRecord`、K3 不列出、K5 / K6 無目標可用。TS-017 仍一律以真實 K1 / K6 造這兩種狀態 |
| Q-6 | 是：`cleanup-e2e-journeys` 硬刪測試帳號的 `kyc_audit_logs`、`kyc_standings`、`kyc_records` 與物件（`KycTestSupport.purgeForUsers` 原生 SQL，ArchUnit 限呼叫者） |
| Q-7 | 忽略回 200；K2 不宣告任何 query 參數 |
| Q-8 | 帶有效 token → 404 `NOT_FOUND`（GLOBAL 未映射路徑 `NoResourceFoundException` → 404）；無 token → 401。§6.2 所有舊端點（含 `POST /api/sitter/kyc`，因 K2 改在 `/me`）一致 404，KY-14 不需改 |
| TS-J05 Q-2 | 已決（使用者 2026-12-07）：公開檔案顯示名稱，退回帳號顯示名稱；規則為 SD-SUPPLY DN-1，完整退回由 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames` 實作，兩者皆空 →「您預約的保母」（§2.4） |
| TS-J05 Q-4 | 已決（使用者 2026-12-07）：C11 接受 `?recipientUserId=`（限測試帳號，§7.2、§10.2）；J5-10 / J5-21 / J5-31 在讀 KT1 前呼叫一次，斷言維持 `emailStatus=SUPPRESSED_TEST`，不需放寬 |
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
| 10 | 孤兒清除 | 列舉 `kyc/` 前綴 → 年齡門檻 → GLOBAL `hasActiveClaim`（`locked_until > now`）→ 比對 `kyc_records` 引用（順序固定，§6.4） | 上傳槽位表（SD-FULFILL 作法）：KYC 量小、每次提交多一張表寫入不值得；以 `status='PROCESSING'` 判斷：崩潰殘留紀錄會擋到 TTL；先查引用再查認領：中間提交的 K1 會被誤刪；直接查 `idempotency_records`：違反 GLOBAL 表擁有權 |
| 11 | 檔案刪除順序 | 先刪 GCS、成功後短交易寫標記與稽核 | 先寫標記：GCS 失敗會留下「已刪除」但檔案仍在的紀錄（NFR-003 SEC-AUDIT-1 [3]） |
| 12 | ADMIN 頁面 | 審核與停權合併在 `/admin/kyc/sitters/:sitterId` | 分兩頁：兩者都以保母為單位、資料同源，分頁只多一次導航 |
| 13 | `sitter-setup` 的 `PENDING_REVIEW` / `REJECTED` | 繼續接受、不建紀錄 | 拒絕（TS-017 Q-5 建議）：會打壞 TS-005、TS-018 既有前置；造假紀錄：物件不存在，簽名網址 GET 會 404 |
| 14 | 檔案檢查順序 | 逐檔（`idCardFront` → `selfie`）、每檔先大小再 magic bytes | 先型別：讀檔頭前就能以大小拒絕；整批收集多個錯誤：回應只能有一個 code |
| 15 | 簽名讀取 | 每次請求即時簽名，不快取 | 實例快取（SD-FULFILL 決策 13）：KYC 讀取頻率低，快取省不了多少，且 300 秒 TTL 快取後剩餘時間更短 |
| 16 | K2 路徑 | `GET /api/sitter/kyc/me`，`/api/sitter/kyc` 本身不映射 | `GET /api/sitter/kyc`：舊 `POST /api/sitter/kyc` 會回 405，需 GLOBAL 新增 405 對映與共用錯誤碼（baseline 未定義），舊端點行為也與其他舊端點不一致 |
| 17 | 每位保母一筆 `PENDING` 的唯一約束 | 部分唯一索引排除已取代紀錄（`ux_kyc_records_open_pending`） | 沿用舊 `idx_kyc_sitter_pending_unique`：遷移前殘留的非最新 `PENDING` 會讓該保母 K1 永遠撞 23505；把殘留紀錄改成 `REJECTED`：偽造審核結果與稽核不符 |
| 18 | 滾動部署空窗 | 可重跑的重新同步 SQL（部署清單 + contract 第一段） | 只偵測不修復：舊 revision 寫入的 `PENDING` 會造成卡死；在新程式讀取時即時修補：讀取路徑要寫入、且要讀即將刪除的舊欄位 |
| 19 | 舊資料（格式未知）簽名 | `application/octet-stream` + `attachment`，前端顯示下載連結 | 不帶 `response-content-type`：GCS 回舊程式存的客戶端 `Content-Type`，可能是 `text/html`（U-7）；不回 `files`：遷移前待審紀錄 ADMIN 無法審核 |
| 20 | 已註銷保母 | `isActiveSitter` 為否即 404（K1–K9），K3 不列 | 另開「有 profile、不論註銷」查詢給 ADMIN：SD-IDENTITY 要多一個語意相近的方法；已註銷帳號的證件會在下一次 KC1 刪除，審核 / 停權已無意義 |
| 21 | contract 遷移版號 | 大於第一次發布所有版號（原 `V20261207_30`；2026-12-12 改為 `V20261212_40`，大於先上線的 SD-NOTIFY expand `V20261212_10`，依 SD-NOTIFY CQ-4，使用者 2026-12-12 決定），維持 Flyway `outOfOrder=false` | 預分 `_11`（第 1 輪做法）：全新 DB 會先刪 `is_open` 使 SD-SUPPLY `_20` 回填失敗，正式站第二次發布時 `_11` 小於已套用的 `_20` 被標 ignored、驗證失敗；開 `spring.flyway.out-of-order=true`：全站遷移順序不再由版號決定，全新 DB 與正式站的執行順序可能不同，只為一支遷移不值得 |
| 22 | 已註銷的判斷來源 | 權威 = SD-IDENTITY 帳號狀態；本模組 `account_closed_at` 為鏡像，hook + 重新同步規則 (d) 維持不變式 | K3 改用 `findSummaries.closed` 過濾：分頁計數與內容不一致；K4–K8 改讀 `account_closed_at`：仍需 `isActiveSitter` 判斷 profile 存在，兩次查詢且語意分裂 |

## 12. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | **SD-ORDER 修訂**（Approved 文件的介面變更）：新增 `OrderQueryService.findOwnerIdsWithUnfinishedOrders(sitterId)`；`SitterStanding.kycStatus` 改回五值原值、`verified()` 改名 `kycPassed()`；`TransitionalSubscriptionQuery` 停權來源改 `SitterStandingQuery`；§10.4 `sitter-setup` 改寫 `kyc_standings` | 核准後修訂，SD-ORDER 狀態維持 Approved（清單見 §14） | 已決（使用者 2026-12-07 採預設） |
| CQ-2 | **SD-NOTIFY 過渡變更**：`NotificationCommand` 加 `category`、5 個範本、`NotificationQueryForTest.findByIds`、C11 可選 `?recipientUserId=` | 本 SD 發布時一併實作，SD-NOTIFY 撰寫時接手。`?recipientUserId=` 部分已決（使用者 2026-12-07，Q-R1 / TS-J05 Q-4） | 已決（2026-12-15：已由 SD-NOTIFY 接手：`category`、5 個範本（SD-NOTIFY §7.3 第 3 組）、`findByIds`（§2.4.3）、NC1 `?recipientUserId=`（§6.5），T-2 / T-4） |
| CQ-3 | 飼主停權通知的 PRD-014 偏好類別 | `ORDER_AFFAIR` | 已決（使用者 2026-12-07 採預設） |
| CQ-4 | 飼主停權通知的標題、連結，及顯示名稱為空時的寫法 | 標題「保母暫停接受新預約」；連結 `/owner/orders`；`UserDisplayQuery.sitterDisplayNames` 無值（公開名稱與帳號名稱皆空）時以「您預約的保母」取代「保母 {顯示名稱}」 | 已決（使用者 2026-12-07 採預設） |
| CQ-5 | 保母 KYC 通知標題（PRD 只給內文 / 橫幅字） | 依 §7.2 | 已決（使用者 2026-12-07 採預設） |
| CQ-6 | PRD-020 保母管理入口未定，ADMIN 如何進入非待審保母的停權頁 | 過渡：`/admin/kyc` 以 sitterId 查詢；PRD-020 改寫時改為 Email 搜尋 / 保母清單 | 已決（使用者 2026-12-07 採預設）。2026-12-24 更新：正式入口為 PRD-029 保母管理清單 `/admin/sitters`（Email 搜尋，PRD-029 BR-10），每列連 `/admin/kyc/sitters/{sitterId}`；`/admin/sitters` 上線後移除 `/admin/kyc` 的 sitterId 查詢框（`admin-kyc-lookup-*`），隨 §2.6 P29-6 設計 |
| CQ-7 | 遷移前已停權的保母沒有原因 | 回填「遷移前停權，原因未記錄」 | 已決（使用者 2026-12-07 採預設） |
| CQ-8 | `profiles.is_open` 由誰刪 | 只由本 SD contract（`V20261212_40`，原 `V20261207_30`）刪，`IF EXISTS`；前置 SD-SUPPLY expand 已執行、SD-SUPPLY 程式不讀該欄（§5.3） | 已決（與 SD-SUPPLY 協調 2026-12-07；SD-SUPPLY 需同步修訂表頭與 contract） |
| CQ-9 | 與 SD-SUPPLY 同期撰寫的 Flyway 版號衝突 | TRUST `V20261207_10` / `V20261212_40`；SUPPLY `V20261207_20` / `V20261212_30`；contract 版號必須大於第一次發布已套用的最大版號（§5.1 版號規則） | 已決（與 SD-SUPPLY 協調 2026-12-07；第 2 輪審查 R2-B1 將 TRUST contract 由 `_11` 改 `_30`；2026-12-12 兩支 contract 改為 `V20261212_40` / `_30`，依 SD-NOTIFY CQ-4，使用者 2026-12-12 決定） |
| CQ-10 | SD-IDENTITY 未撰寫：`SitterAccountQuery.isActiveSitter`、`AccountQuery.findSummaries`、`UserDisplayQuery.sitterDisplayNames`（DN-1 完整退回）、帳號註銷 hook 與 KT3 的提供方 | 本次發布過渡實作（`TransitionalSitterAccountQuery` 與 SD-SUPPLY 共用；`TransitionalUserDisplayQuery` 由 SD-SUPPLY 改寫；`AuthService.deactivateAccount` 呼叫 `onAccountClosed`；KT3）；SD-IDENTITY 撰寫時列入其依賴並接手，且寫明「所有註銷路徑都必須同交易呼叫 hook」（§2.3.2） | Open（待 SD-IDENTITY 撰寫） |
| CQ-11 | 停權與送單 / 飼主清單的跨模組競爭 | 接受，不跨模組加鎖（該訂單仍會在報價時被 403 擋下） | 已決（使用者 2026-12-07 採預設） |
| CQ-13 | 已註銷保母在 ADMIN 端的行為（PRD-017 未寫） | 視為不存在：K4–K8 回 404、K3 不列；證件於下一次 KC1 刪除（技術決策 20）。兩邊同源（§2.3.2 不變式、§5.1.1 規則 (d)）；KT1 不適用（§6.4） | 已決（使用者 2026-12-07 採預設：已註銷保母在 ADMIN 端視同不存在） |
| CQ-14 | （2026-12-24 審查第 3 輪 Q-1）已部署的轉介 `ownerId` 通道（`orderId = null` 時任意保母可對任意飼主送出附任意文字的通知與 Email；`referral-candidates?ownerId=` 可探測夥伴黑名單）現在先收緊，還是等 P10-4？ | 現在先收緊（P10-0，只改後端）：無 `orderId` → 400 `VALIDATION_FAILED`；候選查詢要求呼叫者有一張自己婉拒、owner = `ownerId` 的訂單，否則 403 `FORBIDDEN`；`message` 限 200 字 | 已決（使用者決定 2026-12-24：現在只改後端收緊）→ §2.6.1 P10-0、§8.5 M28 |
| CQ-15 | （審查第 3 輪 Q-2）PRD-029 調整指標鎖等待逾時（409 + `Retry-After: 1`）的錯誤碼；PRD-029 EX-8 不用 `ORDER_BUSY`，但 KYC / SUPPLY 已在非訂單鎖用 `ORDER_BUSY` | 新增模組碼 `TRUST_SCORE_BUSY`（409、`Retry-After: 1`，前端同 key 自動重試一次），§9.2 登記；KYC 既有 `ORDER_BUSY` 不改 | 已決（使用者決定 2026-12-24：新模組碼 `TRUST_SCORE_BUSY`，KYC `ORDER_BUSY` 不變）→ §2.6 P29-2 |
| CQ-16 | （審查第 3 輪 Q-3）保母管理清單分頁查詢（跨 `users`、`profiles.trust_score`、`kyc_standings`）由誰負責 SQL | SD-IDENTITY 提供 `SitterAdminDirectoryQuery.search(emailFragment, page, size)`：單一 SQL join `users` + `profiles`，依 `trust_score ASC, email ASC` 分頁、排除已註銷；本 SD 以 `SitterStandingQuery.getAll` 補 KYC / 停權；`trust_score` 寫入仍只歸本 SD | 已決（使用者決定 2026-12-24：SD-IDENTITY 提供 `SitterAdminDirectoryQuery`，列為 SD-IDENTITY 依賴）→ §2.6 P29-1、表頭依賴、§14 |
| CQ-17 | （審查第 3 輪 Q-B）本輪核准的意義；舊 SD-010 / SD-020（仍 Approved、內容與 PRD-010 / 029 相反）如何處理 | 只核准範圍與歸屬，§2.6 不是契約、PRD-010 / 029 在下一輪 /sd 核准前不得進入 /dev；舊 SD-010 / SD-020 表頭加註「需求已由 PRD-010 / PRD-029 取代，只作現況參考」，Superseded 由使用者決定 | 已決（使用者決定 2026-12-24：只核准範圍與歸屬；§2.6 明寫「PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev」；舊 SD-010 / SD-020 已由使用者改 Superseded）→ §2.6、表頭取代欄 |
| CQ-18 | （2026-12-24 審查第 3 輪 I3）`trust_relationships` 既有 `is_deleted = true` 列（現況註銷時 `softDeleteByPartyId` 軟刪）在 P10-1 改造時怎麼處理？ | 比照 SD-SUPPLY CQ-11：遷移時一律硬刪除 `is_deleted = true` 的列（尚未上線，只影響測試資料；軟刪的 `ACCEPTED` 關係不會恢復） | Open（下一輪 /sd 決定；不影響本輪範圍核准） |
| CQ-19 | （審查第 4 輪 Q4-1）P10-0 是否一併擋「同一張訂單重複轉介」（PRD-010 BR-12 已定 409 `REFERRAL_ALREADY_SENT`） | 擋：送出前查 `referral_logs` 是否已有該 `orderId`，有 → 409 `REFERRAL_ALREADY_SENT`；自我併發不處理；不改前端；補測試 | 已決（使用者決定 2026-12-24）→ §2.6.1 |
| CQ-20 | （審查第 4 輪 T4-2）`Profile.trustScore` `updatable = false` 的發布時點 | 必須與 P29-5 取代 `LegacyTrustScoreService` 同一次發布，絕不單獨上線（理由見 P29-2） | 已決（使用者決定 2026-12-24）→ §2.6 P29-2 |
| CQ-21 | （P10-0 /dev `/code-review` 2026-12-25）P10-0 後推薦語 > 200 字送出必 400，前端無上限與提示、重複送出 409 顯示失敗，是否現在補前端 | 現在補：code point 計數與 200 上限（不用原生 `maxLength`，UTF-16 會誤擋 emoji）、409 `REFERRAL_ALREADY_SENT` 顯示「此訂單已轉介過」並停用送出 | 已決（使用者決定 2026-12-25）→ §2.6.1 |

- 其他已定案（使用者 2026-12-07）：鎖 / 版本衝突用 `ORDER_BUSY`（決策 6）；expand / contract 兩次發布（決策 9）；`sitter-setup` 仍接受 `PENDING_REVIEW` / `REJECTED`（決策 13）；獨立輕量橫幅 API K9（決策 8）。

## 13. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-25 | P10-0 前端補強（CQ-21，使用者決定）：§2.6.1 錯誤欄、「不變」與「前端相容」(3) 改為前端計數 / 200 上限與 409 顯示「此訂單已轉介過」；API 契約與後端不變 | P10-0 `/code-review` high；使用者決定 2026-12-25 |
| 2026-12-25 | 狀態標籤同步（非設計變更，狀態維持 Approved）：表頭與 §2.2 歸屬表 PRD-010 由 In Review 改為 Approved 2026-12-25；§2.6.1 原引用行號 `ReferralService.java:134` 改為方法名 | P10-0 /dev 實作審查 `reports/code-review/SD-TRUST-P10-0.md` #3 |
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | 審查第 4 輪修正（狀態維持 In Review）：§2.6.1 P10-0 加同一訂單只轉介一次 → 409 `REFERRAL_ALREADY_SENT`（CQ-19）、檢查放 service、判斷順序含 401 / `ROLE_MISMATCH`、空 `recommendedSitterIds` 改 `VALIDATION_FAILED`、`message` strip 後存檔與通知、`recommendedSitterIds` 去重；送出時「非夥伴」與「黑名單」合併為同一 403 `NOT_IN_TRUST_CIRCLE` 與文案，並寫明候選清單的暫時殘留；測試補 4 支會變紅的既有測試改法與 OWNER → 403、無 token → 401；Q4-2 依建議預設（P10-0 隨本 SD 核准後開 /dev）；P10-2 取鎖順序改依實際 int key；P29-2 `updatable = false` 必須與 P29-5 同發布（CQ-20，理由：Legacy `save` 靜默不寫入但稽核仍記）；P29-8 provision 改原生 SQL | `docs/reviews/SD-TRUST.review.md` 第 4 輪；`_sd-cross-check.md` Z12；使用者決定 2026-12-24 |
| 2026-12-24 | 審查第 3 輪修正（狀態 Needs Clarification → In Review）：B1 表頭與 §2.2 / §2.6 標題 PRD-010 改 In Review；B2 / CQ-14 新增 §2.6.1 P10-0 暫時收緊（只改後端：無 `orderId` → 400、候選需有已婉拒訂單否則 403、`message` ≤ 200；前端相容查證與仍會失敗的非正式入口、測試、部署安全），§8.5 新增 M28；I1 依賴欄補 PRD-010 / 029 新依賴（標待設計）並更正轉介條件歸屬；I2 / Z2 取代欄改為舊 SD-020 由本 SD P29 取代、SD-010 / 020 已 Superseded；I3 §8.5 新增 M27、P10-10，新增 CQ-18（既有軟刪列，Open，下一輪）；I4 P29-2 補 `Profile.trustScore` `updatable = false`；I5 / CQ-15 `TRUST_SCORE_BUSY`；I6 / CQ-16 `SitterAdminDirectoryQuery`；S1 P10-3 同步判斷與時間側通道；S2 新增 P10-9、P29-8 測試支援；S3 P10-8 舊路由建議並登記 FRONTEND §2.13；S4 §14 補五列；S5 P29-6 `?sitterId=` 預填由 SD-BILLING；Z5 P10-2 鎖命名空間與 UUID 排序取鎖；CQ-17 §2.6 加「PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev」與 TS-010 / TS-029 先行；P29-6 登記 `/admin/sitters` 過渡轉址 | `docs/reviews/SD-TRUST.review.md` 第 3 輪；`_sd-cross-check.md` Z1、Z2、Z5、Z6、Z7、Z8、Z10；使用者決定 2026-12-24 |
| 2026-12-24 | 狀態 Approved → In Review（範圍與擁有表變更）：表頭涵蓋 PRD 加 PRD-010、PRD-029（只登記範圍）、移除 PRD-020（改歸 SD-ORDER），擁有的 Table 加 `trust_relationships`、`referral_logs`、信用指標稽核表（新）、`profiles.trust_score` 欄位，取代欄 SD-020 改由 SD-ORDER；§2.2 第 69–70 行改為本 SD 範圍 / SD-ORDER 導覽，`ReferralService` 後續改寫自 SD-SUPPLY 移入；新增 §2.6 範圍登記與待設計 P10-1~P10-8、P29-1~P29-7；CQ-6 正式入口改 PRD-029 `/admin/sitters`；§8.5 M2 / M8 / M12 改指 PRD-029 / 本 SD；§9.1 過渡查詢框說明改 PRD-029。PRD-017 的既有設計內容未改 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫（`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1；PRD-010 §9.2、PRD-029 §9.1） |
| 2026-12-19 | 第二次發布（狀態維持 Approved）：contract `V20261212_40__trust_kyc_contract.sql` 由 `db/pending/*.sql.next` 移入 `db/migration`，與 SD-NOTIFY `_20`、SD-SUPPLY `_30` 同批；唯讀預檢 `trust_contract_precheck.sql` 2026-12-19 於正式站執行，c0 expand 已套 / contract 未套 / 兩欄仍在，c01–c04 全為 0；`KycMigrationIntegrationTest` 改以真 Flyway 依版號跑 `db/migration`（`ScratchDatabase.migrateWithPending` 移除），`fullChainFromEmpty` 改停在 `20261212.10` 驗第一次發布狀態 | 第二次發布 |
| 2026-12-16 | 飼主停權通知 `SITTER_SUSPENDED_OWNER` 的保母名稱維持 SD-SUPPLY DN-1（`UserDisplayQuery.sitterDisplayNames`，TS-J05 Q-2、CQ-4 不變），內容無變更（狀態不變）。同日曾改為「只用公開名稱」，已撤回 | 使用者 2026-12-16 改決定，維持 DN-1 |
| 2026-12-15 | 核准後實作細節回寫（狀態維持 Approved），落實 SD-NOTIFY §13.5 T-1 ~ T-4：§2.4 SD-NOTIFY 介面列與 §7.2 前註改用新 `NotificationCommand`（`SITTER_SUSPENDED_OWNER` 的 `subjectUserId = sitterId`）、範本改引用 SD-NOTIFY §7.3 第 3 組（T-1、T-2）；§9.1 `/sitter/kyc` 補雙角色以 OWNER 開啟先出現 BR-25 切換提示（T-3）；§10.2 `emailPreferences` 400 欄位名改 `emailPreferences.{類別}`、`NotificationEmailDispatchScopeIntegrationTest` 移交 SD-NOTIFY、Email 派送觸發改引用 NC1；§12 CQ-2 改已決；§14 SD-NOTIFY 列改已接手（T-4） | SD-NOTIFY 同批文件回寫（實作審查 #2） |
| 2026-12-15 | 引用更新（狀態維持 Approved）：§10.3 `N1` 由引用 SD-GLOBAL-SPEC §4.4（已刪除）的舊平鋪列表改為 SD-NOTIFY NT1 / NA2 / NA3，對齊 TS-017 | SD-NOTIFY 實作回寫，使用者已同意的前端決定 |
| 2026-12-19 | 實作回饋（狀態維持 Approved）：§5.3 補 contract `V20261212_40` 實作細節（放 `db/pending/*.sql.next`、單一交易、第一段內嵌重新同步並以測試比對 ops 檔、第二段冪等）、唯讀預檢 `db/ops/trust_contract_precheck.sql`（c0–c04；c01 / c02 正常必為 0 的理由）、前置條件 2 核對結果；§13 `KycMigrationIntegrationTest` 補 contract 測試項目 | 後端 feature/trust-contract-40 |
| 2026-12-12 | 核准後措辭修訂（狀態維持 Approved）：§5.3 補 contract 檔放置規則（第一次發布前放 `db/pending/V20261212_40__trust_kyc_contract.sql.next`，第二次發布移回 `db/migration`），比照 SD-SUPPLY §5.2 | SD-NOTIFY 第 2 輪審查跨 SD Y2（`docs/reviews/_sd-cross-check.md`） |
| 2026-12-12 | 核准後修訂（狀態維持 Approved）：依 SD-NOTIFY CQ-4 使用者 2026-12-12 決定改號。contract `V20261207_30` → `V20261212_40`、SD-SUPPLY contract `V20261207_21` → `V20261212_30`；第二次發布改為與 SD-NOTIFY contract `V20261212_20` 同批，順序 `_20` → `_30` → `_40`；同步 §5.1 版號說明與規則、§5.1.1 位置 (2)、§5.3 標題與版號說明（補三支 contract 無欄位相依）、T-D1、`KycMigrationIntegrationTest`、決策 21、CQ-8、CQ-9 | SD-NOTIFY expand `V20261212_10` 先上線，原 contract 版號會小於已套用最大版號（Flyway `outOfOrder=false`） |
| 2026-12-11 | 實作回饋（狀態維持 Approved）：§10.2 通知偏好列明列可關閉類別 4 類，`ACCOUNT_AUTH` 不在可關閉範圍 | 正式站 E2E `sitter-setup` 400（TS-017 §6） |
| 2026-12-10 | 實作審查回饋（狀態維持 Approved）：§6.4 KC2 註明 K1 上傳前延長認領；§6.5 刪除未使用的 `KycStandingLockNotHeldException`；K5–K8 鎖內重驗 `account_closed_at` 有值 → 404 | 後端 9dd5250 |
| 2026-12-10 | 實作審查回饋（狀態維持 Approved），使用者 2026-12-10 決定：§9.1 非 SITTER 直接開頁沿用 RequireRole 導回；§9.2 ADMIN 原因欄空白錯誤於輸入過後才顯示 | docs/reviews/IMPL-TRUST-SUPPLY.review.md |
| 2026-12-10 | 狀態改 Approved | 使用者核准 |
| 2026-12-07 | 建立：依 Approved PRD-017（AC 23 條）設計 KYC 狀態機、`kyc_standings` / `kyc_records` / `kyc_audit_logs`、expand / contract 遷移、K1–K9、KT1–KT3、KC1–KC2、通知與稽核、前端路由與 testid；定案 TS-017 佔位符與 Q-1 ~ Q-8；寫回使用者 2026-12-07 決定（飼主通知顯示名稱、無紀錄 VERIFIED 可停權）。狀態 Draft | PRD-017 核准（使用者 2026-12-07） |
| 2026-12-07 | 依 `docs/reviews/SD-TRUST.review.md` 第 1 輪修訂（B1–B2、I1–I9、S1–S13 全數處理）：Flyway 版號寫死 `V20261207_10` / `_11`（SD-SUPPLY `_20` / `_21`）；`profiles.is_open` 只由本 SD contract 刪、`IF EXISTS`、補 SD-SUPPLY 前置；回填改為依最新紀錄推導（排序鍵、`is_deleted`、小寫副檔名），唯一索引改為排除已取代紀錄；新增 §5.1.1 可重跑重新同步與 T-D4 修復步驟、T-D1 接受 KYC 頁空窗；依賴改 `SitterAccountQuery.isActiveSitter`、`PublicProfileQuery.findDisplayName`（退回規則歸 SD-SUPPLY）；M8 / M9 改寫歸 SD-SUPPLY；KC2 判斷順序與 GLOBAL `hasActiveClaim`；K2 改為 `/api/sitter/kyc/me` 讓舊端點一致 404；C11 `?recipientUserId=`；TS 重新編碼對照、mock K9、`KycSummaryIntegrationTest`；停權約束拆兩條、舊資料簽名 `octet-stream`、KC1 排序、cleanup FK 防線、測試夾具 M25、bucket ACL 核對；CQ-1、3–9、11 改已決，CQ-12 刪除，新增 CQ-13；新增 §14 需同步修訂清單。狀態維持 Draft | SD-TRUST 審查第 1 輪；使用者 2026-12-07 決定；與 SD-SUPPLY 協調 |
| 2026-12-07 | 依 `docs/reviews/SD-TRUST.review.md` 第 2 輪修訂（R2-B1、R2-B2、R2-I1、R2-I2、R2-S1–S4 全數處理，與 SD-SUPPLY 同批）：contract 改 `V20261207_30`，版號規則改為「contract 必須大於第一次發布已套用的最大版號」（§5.1、§5.3、T-D1、CQ-8 / CQ-9、決策 21），補「從空 DB 跑完全部遷移」測試；飼主停權通知顯示名稱改依賴 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（DN-1 完整退回的唯一實作），不再呼叫 `PublicProfileQuery.findDisplayName`（§2.2、§2.4、§4.3、§7.2、§10.4、CQ-4），補三案例測試；§5.1.1 新增規則 (d) 同步 `account_closed_at`、§2.3.2 寫明註銷來源與不變式、K3 防線（決策 22）、T-D4 檢查加 (d)；KT1 不檢查 `isActiveSitter`；M8 轉介條件改引用 SD-SUPPLY §2.5；`profiles.version` 說法改為「去留由 SD-IDENTITY 決定」；§8.1 改登記 D5；§9.2 錯誤碼文案歸屬；§14 補 SD-ORDER D5、SD-FRONTEND-SPEC、PRD-017 列並改寫 SD-SUPPLY、SD-IDENTITY 列；CQ-13 改已決。狀態維持 Draft | SD-TRUST 審查第 2 輪；使用者 2026-12-07 決定（CQ-13 採預設） |

## 14. 需同步修訂的文件（本 SD 核准時一併處理）

| 文件 | 修訂內容 | 依據 |
|------|---------|------|
| SD-ORDER（Approved，核准後修訂，CQ-1）（**已完成 2026-12-10**，核准後修訂） | §2.4.2：`SitterStanding.kycStatus` 改回五值原值、`verified()` 改名 `kycPassed()`、回傳說明改引用本 SD §2.3.1；新增 `OrderQueryService.findOwnerIdsWithUnfinishedOrders(sitterId)`（`SUPPORTS`、單次 `SELECT DISTINCT owner_id`、主狀態非 `COMPLETED` / `CANCELLED`）；`TransitionalSubscriptionQuery` 停權來源改 `SitterStandingQuery.suspended()`；§10.4 `sitter-setup` 的 `kycStatus` / `suspended` 改為寫 `kyc_standings`（`KycTestSupport.setStanding`）、`provision-account` 不再寫 `profiles.kyc_status`；§11 C11 列補 `?recipientUserId=`；§8.3 D5 分鐘表登記 KC1 `42 3 * * *`（`/api/internal/cron/kyc/file-retention`）、KC2 `43 4 * * *`（`/api/internal/cron/storage/kyc-orphans`），與 SD-SUPPLY R-13（SC1）同批 | §2.3.1、§2.4、§6.4、§7.2、§8.1 |
| SD-GLOBAL-SPEC（**已完成 2026-12-10**，核准後修訂） | §2.4 新增 `IdempotencyService.hasActiveClaim(userId, routeTemplate)`（條件 `status='PROCESSING' AND locked_until > now`）；§4.1 `MediaStorageService.listObjects` 回傳含物件建立時間、`generateSignedUrl` 可指定 `response-content-disposition`（`inline` / `attachment`）。建議（非本 SD 阻擋）：§2.6 補 `HttpRequestMethodNotSupportedException` → 405 的對映，避免其他模組錯誤方法落入 500（本 SD 已以決策 16 避開） | §2.4、§5.2、§6.4 |
| SD-NOTIFY（**已由 SD-NOTIFY 接手**，2026-12-15，CQ-2 已決） | `NotificationCommand.category`（改必填，SD-NOTIFY §2.4.1）；5 個範本（SD-NOTIFY §7.3 第 3 組）；`NotificationQueryForTest.findByIds`（§2.4.3）；NC1 可選 `?recipientUserId=`（限 `@e2e-journey.test`，不符 404；與 `orderId` 交集，§6.5）；`NotificationEmailDispatchScopeIntegrationTest` 移交 SD-NOTIFY；`emailPreferences` 400 欄位名 `emailPreferences.{類別}` | §2.4、§7.2、§10.2 |
| SD-SUPPLY（同期 Draft） | 已於同批對齊（SD-SUPPLY R-9）：expand / contract `V20261207_20` / `_21`，本 SD contract `_30`（2026-12-12 依 SD-NOTIFY CQ-4 改為 SUPPLY `V20261212_30`、TRUST `V20261212_40`，使用者 2026-12-12 決定），SD-SUPPLY §5.1 寫入同一版號規則，`_20` 回填以 `to_jsonb(p) ->> 'is_open'` 防禦讀取；表頭移除 `profiles.is_open`、contract 不刪 `is_open`；DN-1：`findDisplayName(s)` 只回公開名稱，完整退回唯一實作為 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`；§2.4 `SitterStandingQuery` 引用本 SD §2.3.1 五值語意；`ReferralService` 候選條件以 SD-SUPPLY §2.5（四條件）為準；共用 `TransitionalSitterAccountQuery`；SC1 `58 4 * * *` 不撞 KC1 / KC2 | §2.2、§2.4、§5.1、§5.3、§8.5 M8 / M26 |
| SD-IDENTITY（未撰寫，CQ-10） | `SitterAccountQuery.isActiveSitter`、`AccountQuery.findSummaries`、`UserDisplayQuery.sitterDisplayNames`（DN-1 完整退回，既有介面）、註銷交易呼叫 `KycAccountLifecycle.onAccountClosed`（所有註銷路徑，§2.3.2 不變式）、KT3 | §2.3.2、§2.4、§6.4 |
| SD-FRONTEND-SPEC（**已完成 2026-12-10**，核准後修訂） | 錯誤碼文案歸屬改為「模組錯誤碼文案由各模組 SD §9 定義，FRONTEND-SPEC 只放共通碼」（與 SD-SUPPLY R-5(3) 同一修訂） | §9.2 |
| PRD-017（Approved，核准後小修）（**已完成 2026-12-10**，核准後修訂） | §7「錯誤碼文案由 SD-FRONTEND-SPEC 錯誤碼對照表定案」改為「由 SD-TRUST §9.2 定案」（配合 SD-FRONTEND-SPEC 列；SD-SUPPLY R-5(3) 對 PRD-018 §7 同步處理）；由主流程代寫 | §9.2 |
| SD-ERD（**已完成 2026-12-10**，核准後修訂） | 新增 `kyc_standings`、`kyc_audit_logs`；`kyc_records` 新欄位；移除 `profiles.kyc_status`（值含 `PENDING` 的舊敘述）與 `profiles.is_open` | §5 |
| NFR-003（**已完成 2026-12-10**，核准後修訂） | SEC-FILE-2 [4] 與 CQ-18：KYC TTL 定為 300 秒（PRD-017 BR-12）；SEC-FILE-3 [2] 補 KYC 模組碼 `KYC_FILE_TYPE_UNSUPPORTED`、[3] 補舊物件（格式未知）以 `octet-stream` + `attachment` 簽名的例外；SEC-FILE-4 [3] 補 `KYC_FILE_TOO_LARGE`；G-4（KYC 每小時 5 次）標為已移除（PRD-017 BR-21）；G-15 KYC 部分標為由本 SD 解決 | §5.2、§6.6、§11 決策 19 |
| TS-017 | 佔位符依 §10.3 替換（K2 = `/api/sitter/kyc/me`）；KY-03 以攔截到的 K1 request body 原樣重送；KY-41 SHA-256 改比對攔截到的上傳 bytes（或 KY-11 API 上傳）；§2.5 mock spec 同時 mock K2 與 K9；KYU-06 的 5 MB fixture 改為重繪後仍超過上限的圖；KY-21 / 24 / 33 / 36 讀 KT1 前呼叫 `KC-EMAIL ?recipientUserId=`；KY-33 Q-3 改已決 `ORDER_AFFAIR`；Q-8 維持 404 | §9.2、§10.3、§10.4 |
| TS-JOURNEY-05 | J5-10 / J5-21 / J5-31 讀 KT1 前呼叫 `KC-EMAIL ?recipientUserId=`，`emailStatus=SUPPRESSED_TEST` 斷言維持；Q-4 改已決；經畫面上傳的步驟不比對 fixture bytes | §7.2、§10.3、§10.4 |
| TS-JOURNEY-01 | 步驟 2–3 的 `GET /api/sitter/kyc/status` 改 K2 / K9；刪步驟 6 `PUT /api/sitter/kyc/open`（PRD-017 X-5a 已列） | §6.2 |
| SD-ORDER（2026-12-24） | `OrderQueryService.hasDeclinedOrderOf`（P10-0，**已寫入 SD-ORDER §2.3.5 / §2.4.1**）；`SitterBookabilityQuery.evaluateAll`（P10-4，下一輪） | §2.6.1、§2.6 P10-4 |
| SD-IDENTITY（未撰寫，2026-12-24） | 依正規化 Email 查保母帳號（P10-3）、信任圈與轉介註銷掛勾（P10-7，同 `onAccountClosed` 掛勾點）、`SitterAdminDirectoryQuery`（P29-1，CQ-16）；`AuthService` 改呼叫掛勾（M27）；`Profile.trustScore` `updatable = false`（P29-2）。下一輪處理 | §2.6、§8.5 M27 |
| SD-NOTIFY（2026-12-24） | N-1 轉介範本清單化、N-2 停用事件刪除順序、N-48 觸發條件；下一輪與 P10-6 同批 | §2.6 P10-6 |
| SD-GLOBAL-SPEC（2026-12-24） | §2.3 `AdvisoryLockKeys` 登記表加 `TRUST_CIRCLE_MEMBER`（P10-2，下一輪）；§3.4 違規註記改為 P10-0 已收緊 | §2.6 P10-2、§2.6.1 |
| PRD-001（Approved） / 程式註解 | PRD-001 引言與 §9.1「內部信用指標歸 PRD-020」改 PRD-029（PRD-029 §9.1，主流程處理）；`LegacyTrustScoreService`、`AdminTrustScoreController`、`AdminKycList` 註解「PRD-020 主流程 E」實作時改 PRD-029 | §8.5 M12 |

