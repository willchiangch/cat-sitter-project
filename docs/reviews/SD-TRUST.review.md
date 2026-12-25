# SD-TRUST 審查紀錄

> 受審：`docs/sd/SD-TRUST.md`（Draft，commit 752ca6a）。
> 基準：PRD-017（Approved 2026-12-07，23 條 AC）、`docs/sa/00-DOMAIN-BASELINE.md`（§2.2、§3.6 含 CQ-73 2026-12-07 修訂、§3.7）、SD-GLOBAL-SPEC（§2.4–§2.9、§3.4、§3.7、§4.1、§4.3）、SD-FRONTEND-SPEC（§2.6、§2.7、§2.9、§4、§4.1）、NFR-003（SEC-FILE-1～4、SEC-AUDIT-1、U-7、U-10）、SD-ORDER（Approved：§2.4.2、§8.3 D5、§10.4）、SD-FULFILL（Approved：§8.1 FC1 / FC2）、SD-SUPPLY（Draft，825653e，同期撰寫）、TS-017、TS-JOURNEY-05。
> 唯讀查證：`backend/src/main/resources/db/migration`（最大 `V20261122_02`；`kyc_records` DDL 見 `V20260606_01`）、`SitterKycController` / `AdminKycController` 映射、`GcsMediaStorageServiceImpl.uploadKycFile`、`MediaStorageService`、`NotificationService.enqueue`、`NotificationEmailDispatcher`、`AuthService.deactivateAccount`、`E2eTestSetupService`、`TransitionalSitterStandingQuery`、`backend/src/test/java` 中寫 `profiles.kyc_status` 的測試、`frontend/src/routes.tsx`、`AppHeader.tsx`、`docs/api/openapi.json`。
> 已定案、不列為問題：使用者 2026-12-07 採用的預設值（鎖 / 版本衝突用 `ORDER_BUSY`；兩次發布 expand / contract；`sitter-setup` 仍接受 `PENDING_REVIEW` / `REJECTED`；獨立輕量橫幅 API K9；SD-ORDER 介面變更以核准後修訂處理；遷移前停權原因佔位文字；ADMIN 以 `/admin/kyc` 輸入 sitterId 找非待審保母），以及 doc-conventions 列出的產品決策。

---

## 第 1 輪（2026-12-07）

### 結論

**Needs Clarification**：2 項阻擋、9 項重要、13 項建議；5 題待使用者回答。

- **AC 追溯**：以 `^- \[.\] \*\*AC-` 點數 PRD-017 共 23 條（子模組 1：8、2：8、3：7），§1 逐條比對 **23 / 23 皆有列**，無缺號、重號或 PRD 不存在的 AC。每列都有 API、資料、鎖與測試欄；§10.1 反向展開也涵蓋 23 條。
- **例外與錯誤碼**：PRD-017 EX-1～EX-21 中需要 HTTP 碼的項目都能在 §6.6 找到（EX-17 定為 `ORDER_BUSY`，屬使用者決定）；EX-15、EX-16、EX-21 不需要碼，§7.3 已寫處理方式。三個模組碼（`KYC_STATE_CONFLICT`、`KYC_FILE_TYPE_UNSUPPORTED`、`KYC_FILE_TOO_LARGE`）沿用 PRD 建議名，與 baseline §3.7 不衝突。
- **判斷順序**：K1 的錯誤鏈（401 → 冪等回放 → 403 → 404 → 400（key → idCardFront → selfie）→ 冪等衝突 → 409 `KYC_STATE_CONFLICT` → 422 → 503）符合 baseline §3.7 第 1–12 步與 CQ-83；K5–K8 的 404 → 400 → 409 也正確。冪等回放位於 `@PreAuthorize` 之前，符合 GLOBAL §2.4 段 0。
- **狀態機**：§3.1 / §3.3 的 T1–T5 與 PRD-017 §5 轉移表、不允許表一致；T2 / T3 的「紀錄是最新一筆且為 `PENDING`」重驗條件涵蓋 AC-2.6 情境 1（已被取代）與情境 2。
- **併發**：五種轉移都先鎖 `kyc_standings` 列（`lock_timeout 3s`），鎖內重驗，GCS I/O 都在交易外；KC1 用 `SKIP LOCKED`，只碰已被取代或已註銷的紀錄，和 T1–T3 寫的列不重疊。`@Version` 只當最後防線。Hikari prod 上限 3：每個請求同一時間最多佔 1 條連線，可行。
- **稽核 / 通知**：`KycAuditWriter` 與 `enqueue` 都用 `MANDATORY`、與轉移同交易。四種保母通知 `mandatory=true`，符合 baseline §3.6 CQ-73（2026-12-07 修訂）；飼主通知依偏好；T1 與 KC1 不發通知，PRD 也沒要求。`ACCOUNT_AUTH` 類別已存在於 `chk_notification_category`。
- **排程分鐘**：KC1 `42 3 * * *`、KC2 `43 4 * * *` 與 SD-ORDER D5（C1–C8 每 15 分的 :00/:01/:02/:03/:05/:06/:08/:10 起、C11 個位數 4 / 9、每日 01:28、02:11、03:12、03:26、04:13、05:41）及 SD-FULFILL FC1 `7-59/15`、FC2 `:27` 都不重疊。
- **GCS**：證件放私有物件、鍵含 `recordId`（不再覆寫）、簽名網址 300 秒並帶 `response-content-type` / `inline`（U-7）、不存 DB、不進冪等回放 body；`kyc/` 已在 lifecycle 排除清單內。

主要問題：(1) 與 SD-SUPPLY 撞 Flyway 版號，且兩份 SD 都在 contract 遷移刪 `profiles.is_open`，照字面實作會讓後端啟動失敗或第二個 contract 遷移失敗（阻擋）；(2) 回填 B4 沒處理舊資料的不一致狀態，會產生無法離開的卡死保母；expand 部署空窗只能偵測差異，沒有修復步驟；(3) 跨 SD 介面不一致：`PublicProfileQuery` 方法名與形狀、SD-IDENTITY 過渡查詢重複、M8 / M9 和 SD-SUPPLY 改同一批類別；(4) TS-017 / TS-JOURNEY-05 有三類斷言照目前設計做不到：KYC 通知的 `emailStatus=SUPPRESSED_TEST`、前端重新編碼後的冪等回放與 SHA-256、mock 頁漏 mock K9。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋 | §5.1 第 287–289 行；§12 CQ-9；SD-SUPPLY §5.1 第 230 行 | 兩份 SD 都把 expand 遷移命名為 `V20261207_10`（本 SD `__trust_kyc_expand`、SD-SUPPLY `__supply_public_profile_expand`）。兩者同一次發布（SD-SUPPLY 第 605 行），Flyway 遇到重複版號會在啟動時直接失敗，後端無法啟動。本 SD 文字說「保留 `V20261207_1x`」，但實際用的 `_10` 正好落在另一份也會用的號碼上 | 直接分配、兩份 SD 同步寫死：本 SD `V20261207_10__trust_kyc_expand.sql`，SD-SUPPLY 改為 `V20261207_20__supply_public_profile_expand.sql`（或反過來，但要兩邊一致）。兩個 expand 互不依賴，先後順序無關。contract 也預先分號（例：TRUST `_11`、SUPPLY `_21`，日期改實作日）。CQ-9 改為已決並寫入兩份 SD 的變更紀錄 |
| B2 | 阻擋 | §5.3 第 379 行；§2.1 第 56 行；§12 CQ-8；SD-SUPPLY 表頭第 8 行、§5.2 第 322–325 行 | 本 SD contract 寫 `ALTER TABLE profiles DROP COLUMN is_open`，SD-SUPPLY contract 也寫 `DROP COLUMN is_open, DROP COLUMN is_visible, ...`，且 SD-SUPPLY 表頭把 `profiles.is_open` 列為自己「過渡期暫留、待收縮遷移刪除」的欄位。兩者都沒有 `IF EXISTS`，後跑的那個 contract 遷移一定失敗（Flyway 失敗即停止部署）。另外 SD-SUPPLY 的 expand 回填（第 300 行 `CASE WHEN p.is_visible AND p.is_open ...`）要讀 `is_open`，本 SD §5.3 的前置條件沒寫「必須在 SD-SUPPLY expand 已執行之後」 | 依主流程方向定案：`profiles.is_open` **只由 SD-TRUST 刪**。本 SD §5.3 前置條件補三點：(a) SD-SUPPLY expand（含 `is_open` 回填）已在先前的發布中執行；(b) SD-SUPPLY 的程式已不讀 `is_open`（`FavoriteSitterService`、`SitterPublicProfileServiceImpl`、`ReferralService`）；(c) `AdminOrderService` / `OrderCancellationApplier` 的 `isOpen()` 是 `Payment` / `ModificationRequest` 的方法，與本欄無關（已核對）。SD-SUPPLY 修訂：表頭移除 `profiles.is_open`、§5.2 的 `DROP COLUMN` 拿掉 `is_open`、R-9 補「`is_open` 欄由 SD-TRUST contract 刪」。CQ-8 改為已決 |
| I1 | 重要 | §5.1 回填 B2–B4 第 360–366 行；§3.2 第 148 行不變式 | B4 直接把 `profiles.kyc_status` 搬過來、`latest_record_id` 設為最新紀錄，沒驗證和紀錄狀態是否一致。舊程式不保證 §3.2 的不變式，回填後會出現沒有出口的狀態：(1) `PENDING_REVIEW` 但最新紀錄不是 `PENDING`（或沒有紀錄）→ K1 回 409（狀態不允許）、K3 不列（不是最新 `PENDING`）、K5 / K6 回 409、K7 回 409，這位保母永遠卡住，ADMIN 也沒有工具可以處理；(2) `UNVERIFIED` / `REJECTED` 但留有 `PENDING` 紀錄 → K1 預檢通過，INSERT 撞 `idx_kyc_sitter_pending_unique`（23505）→ 每次都回 409 `KYC_STATE_CONFLICT`（`currentStatus=UNVERIFIED`），同樣卡死。另外：B2 / B4 的「最新」沒定義排序鍵；`kyc_records.is_deleted = true` 的列沒說要不要排除（contract 會刪掉該欄，這些列之後會重新出現）；B3 的副檔名對照沒寫要不分大小寫（舊程式用客戶端檔名，會有 `.JPG`） | B4 改成「依紀錄推導，再用 profile 值覆蓋」：`SUSPENDED` / `VERIFIED` 沿用 profile；其餘依該保母最新紀錄（排序 `created_at DESC, id DESC`，排除 `is_deleted = true`）推導：`PENDING` → `PENDING_REVIEW`、`REJECTED` → `REJECTED`、`APPROVED` → `VERIFIED`、沒有紀錄 → `UNVERIFIED`。非最新的 `PENDING` 舊紀錄一律設 `superseded_at`。B3 寫明 `lower(ext)`。`is_deleted = true` 的紀錄回填時要嘛硬刪，要嘛寫明保留理由。`KycMigrationIntegrationTest` 補上述兩種不一致樣本，並驗證回填後 §3.2 不變式成立（`PENDING_REVIEW` ⇔ `latest_record_id` 為 `PENDING`） |
| I2 | 重要 | §8.4 T-D4 第 712 行；§11 決策 9 | expand 遷移在新 revision 啟動時執行，這時舊 revision 仍在接流量。舊 revision 的 KYC 寫入只會改 `profiles.kyc_status` 與 `kyc_records`（舊鍵），不會寫 `kyc_standings`。T-D4 只寫「部署後以唯讀 SQL 比對差異」，比對出差異之後要怎麼修沒有寫。舊 revision 在空窗期提交的 `PENDING` 紀錄會直接造成 I1(2) 的卡死。另外，新後端上線到新前端上線之間，舊前端呼叫 `POST /api/sitter/kyc`、`GET /status` 都會失敗（API 不向後相容）；本 SD 沒像 SD-ORDER D6 那樣明寫「接受此空窗」 | T-D4 補修復步驟：比對到差異時，以 I1 的推導規則重新回填這些保母（條件：該保母的 `kyc_audit_logs` 為 0 列，代表新程式還沒碰過），寫成可重跑的 SQL，放進部署清單（需使用者同意才執行）；或直接放進 contract 遷移的第一段（在 DROP 之前先重新同步一次）。T-D1 補一句「新後端到新前端之間 KYC 頁不可用，接受短暫空窗（比照 SD-ORDER D6）」 |
| I3 | 重要 | §2.4 第 103–105 行、第 109 行；§4.3；SD-SUPPLY §2.3 第 77 行、§2.4 第 101 行 | (1) 本 SD 依賴 `PublicProfileQuery.findDisplayName(UUID) → Optional<String>`，但 SD-SUPPLY 提供的是 `findDisplayNames(Set<UUID>) → Map<UUID, String>`（只含已儲存者，≤ 200），方法名與形狀都不同。(2) 「公開名稱 → 帳號名稱」的退回規則，SD-SUPPLY 放在 SD-IDENTITY 的 `UserDisplayQuery.sitterDisplayNames`；本 SD 在 §2.4 第 109 行又自己用 `AccountQuery.fullName` 實作一次，同一條規則（TS-JOURNEY-05 Q-2）有兩份實作，未來容易分歧。(3) 「保母 profile 是否存在」本 SD 用 SD-IDENTITY 的 `SitterProfileQuery.exists`，SD-SUPPLY 用 `SitterAccountQuery.isActiveSitter`（多了「未註銷」），兩個都是 SD-IDENTITY 的過渡介面，名稱與語意不同 | (1) 改依賴 `PublicProfileQuery.findDisplayNames(Set.of(sitterId))`。(2) 飼主通知的保母名稱直接呼叫 `UserDisplayQuery.sitterDisplayNames`（退回規則只放這裡）；只有兩者都空時才套 CQ-4 的「您預約的保母」。(3) 本 SD 的 404 語意是「有 SITTER profile，不論是否註銷」（K4 要能查已註銷的保母），與 `isActiveSitter` 不同屬合理，但兩個方法要一起列進 SD-IDENTITY 待辦清單並寫明差異（CQ-10）。三點同步到 SD-SUPPLY R-9 / R-10 |
| I4 | 重要 | §7.2 第 655 行；§10.2；TS-017 KY-21、KY-24、KY-33、KY-36；TS-JOURNEY-05 Q-4 | §7.2 寫「測試帳號由 C11 記 `SUPPRESSED_TEST`」，但現行 C11（`NotificationEmailDispatcher.dispatch(orderId, …)`，SD-ORDER D5 / §11）只能用 `orderId` 指定範圍，自動觸發時又會排除 `@e2e-journey.test` 的收件者。KYC 通知沒有 `related_order_id`，所以測試帳號的 KYC 通知會永遠停在 `PENDING`，E2E 讀不到 `SUPPRESSED_TEST`。TS-017 四個步驟與 TS-JOURNEY-05 J5-10 / J5-21 / J5-31 的斷言照設計做不到；本 SD §10.4 也沒回答 TS-JOURNEY-05 Q-4 | 二擇一（見待回答 Q-R1）：(a) 建議：列入 CQ-2 的 SD-NOTIFY 過渡變更，讓 C11 多收一個可選參數 `?recipientUserId=`（限測試帳號，不符 404，與 `orderId` 同規則）；§10.2 加一列，TS 在 KT1 斷言前先呼叫一次；(b) TS 放寬為「`emailStatus ∈ {PENDING, SUPPRESSED_TEST}`，且不是 `SKIPPED_PREFERENCE`」（TS-JOURNEY-05 Q-4 的退路），`SUPPRESSED_TEST` 改由後端整合測試驗。無論選哪個，§10.4 都要補 TS-J05 Q-4 的答覆 |
| I5 | 重要 | §9.2 第 763 行；SD-FRONTEND-SPEC §2.7；TS-017 KY-02、KY-03、KY-41 | 本 SD 依 FRONTEND-SPEC §2.7 規定前端送出前要先重新編碼，所以 KY-02 經畫面送出的檔案 bytes ≠ fixture `jpg-ok` / `png-ok`。結果：(1) KY-03「以 K、同兩檔（fixture）用 API 重送」時 multipart hash 不同 → 422 `IDEMPOTENCY_KEY_REUSED`，不會是預期的 201 回放；(2) KY-41「GET 簽名網址的 body SHA-256 = KY-02 上傳的 fixture」不會成立。§10.3 對照表沒提醒 TS | §10.3 加註：「經畫面上傳的檔案已重新編碼；需要比對 bytes 或冪等回放的步驟，必須用攔截到的 K1 multipart 原文，或改用 API 直接送 fixture」。主流程同步請 TS-017 修訂：KY-03 用攔截到的 K1 request body 原樣重送；KY-41 改為和攔截到的上傳 bytes 比對（或改比對 S-png 的 API 上傳）。KY-11 本來就是 API 上傳，不受影響 |
| I6 | 重要 | §6.4 KC2 第 558 行；§11 決策 10；GLOBAL §2.4（`IdempotencyRecordRepository` 只准共用套件依賴） | KC2 的條件「該保母沒有 `PROCESSING` 的 K1 冪等紀錄」有三個缺口：(1) `idempotency_records` 歸 GLOBAL，ArchUnit 限制只有共用套件能用 Repository，本 SD §2.4 沒列需要新增的 `IdempotencyService` 查詢方法（依使用者 + 路由樣板 + 狀態）；(2) 程序崩潰後留下的 `PROCESSING` 紀錄會一直存在到 TTL（24 小時）、C9 清除之後；用 `status` 判斷會讓帶 `sitterId` 的觸發長時間刪不掉該保母的孤兒（KY-07 需要）；(3) 沒寫判斷順序。若先查冪等紀錄、再列物件，兩步中間另一個 K1 剛好認領並上傳，物件會被當成孤兒刪掉，之後那次 K1 commit 時紀錄會指向不存在的物件 | (1) §2.4 補 `IdempotencyService.hasActiveClaim(userId, routeTemplate)`（GLOBAL 擁有，條件 `status='PROCESSING' AND locked_until > now`），並列入 CQ-2 同批的 GLOBAL 變更；(2) 條件改用 `locked_until > now`，不要用 `status`；(3) 寫明順序：先列物件，再查「是否被 `kyc_records` 引用」與「是否有進行中的認領」（物件存在代表當時已認領，之後 commit 會在同一交易寫入紀錄並把認領標成完成，所以這個順序沒有空窗）；`KycOrphanCleanupIntegrationTest` 補這個交錯情境 |
| I7 | 重要 | §8.5 M8、M9 第 725–726 行；SD-SUPPLY 第 611–617 行、第 99 行、第 605 行 | 兩份 SD 同一次發布，但都改寫 `SitterPublicProfileServiceImpl`、`PublicProfileResponse`、`FavoriteSitterService`、`ReferralService`，而且改法不同：本 SD M9 寫「移除 `isOpen` 條件，KYC 改 `SitterStandingQuery.getAll`」，SD-SUPPLY 寫 `hidden = !PublicProfileQuery.isVisible`、名稱與頭像改 `findCards`；`ReferralService` 兩邊都列，SD-SUPPLY R-9 說由 SD-TRUST 改成 `isVisible && VERIFIED`，但本 SD 沒寫判斷式。另外，新語意下 `kycStatus` 會回原值 `SUSPENDED`，所以 `"VERIFIED".equals(...)` 會把停權保母排除，`kycPassed()` 則會把他們算進來，兩者行為不同。SD-SUPPLY §2.4 第 99 行還寫「`SitterStandingQuery` 既有、本 SD 沿用不改」，沒反映五值變更 | 劃清歸屬：`SitterPublicProfileServiceImpl`、`PublicProfileResponse`、`FavoriteSitterService` 由 SD-SUPPLY 改（本 SD 刪掉 M8，M9 只留 `ReferralService`），本 SD 只負責「不再有任何程式讀 `profiles.kyc_status`」的檢查清單。`ReferralService` 的候選條件寫死為 `PublicProfileQuery.isVisible(id) && standing.kycPassed() && !standing.suspended()`（等同舊行為「已認證且未停權」）。SD-SUPPLY §2.4 第 99 行改為引用本 SD §2.3.1 的五值語意，並註明只使用 `suspended()` |
| I8 | 重要 | §6.2 第 453 行（舊端點 404）；§10.1 `KycAccessControlIntegrationTest`「舊端點 404」 | 新的 K2 是 `GET /api/sitter/kyc`，舊端點 `POST /api/sitter/kyc` 的路徑仍然存在（只是方法不同），Spring 會丟 `HttpRequestMethodNotSupportedException`，結果是 405，不是 404。GLOBAL §2.6 也沒定義這個例外的對映，可能落到 500。照字面寫的測試「舊端點 404」會失敗。其他舊路徑（`/status`、`/media/*`、`/open`、`/api/admin/kyc/{recordId}`…）確實已無映射，回 404 沒問題 | §6.2 把 `POST /api/sitter/kyc` 拿出來單獨寫：預期 405（帶 `Allow: GET`），body 用 GLOBAL §2.6 格式、碼 `VALIDATION_FAILED` 或新增的共用碼。這需要 GLOBAL §2.6 補 `HttpRequestMethodNotSupportedException` 的對映，列進 CQ-2 同批。如果希望維持 404，就把 K2 改到不同路徑（例 `GET /api/sitter/kyc/me`）。TS-017 KY-14 只測 `/open`，不受影響 |
| I9 | 重要 | §9.1 第 751 行（K9 橫幅）；§10.3 第 832 行；TS-017 KYU-01～KYU-05；§10.1 | `AppHeader` 橫幅改讀 K9 之後，mock spec KYU-01～05 只 mock K2，`assertNoUnmockedApi`（FRONTEND-SPEC §4.1）會因 K9 沒被 mock 而失敗，橫幅文字也拿不到；§10.3 只寫「TS 可不直接呼叫」。另外 §10.1 沒有測試驗 K9 的內容（`rejectReason` / `suspendReason` 的輸出條件、不含網址、無 503），只有存取控制 | §10.3 的 K9 列改為：「保母端每頁都會呼叫；mock spec 必須同時 mock K2 與 K9，兩者狀態一致」，並請 TS-017 §2.5 補上。§10.1 新增 `KycSummaryIntegrationTest`（或併入 `KycSignedUrlIntegrationTest`）：五種狀態的欄位輸出、K9 回應字串不含 `http` / `X-Goog-`、GCS 簽名替身拋例外時 K9 仍回 200 |
| S1 | 建議 | §5.1 第 310 行 `ck_kyc_standings_suspension` | `(kyc_status = 'SUSPENDED') = (suspend_reason IS NOT NULL AND suspended_at IS NOT NULL)`：非停權狀態下「有原因但時間為 NULL」仍可通過檢查，殘留原因擋不住（§5.4 說的「解除時一併清空」沒有被約束保證） | 改成兩條：`kyc_status = 'SUSPENDED'` 時 `suspend_reason`、`suspended_at` 皆 NOT NULL；不是 `SUSPENDED` 時 `suspend_reason`、`suspended_at`、`suspended_by` 皆 NULL |
| S2 | 建議 | §5.1 B3 第 364 行；§5.2 第 374 行 | 舊資料判定格式為 NULL 時，簽名網址不帶 `response-content-type`，GCS 會回物件原本的 Content-Type。舊程式的 Content-Type 是客戶端宣告的（NFR-003 G-15），可能是 `text/html` | 判定格式為 NULL 的舊物件，簽名時固定帶 `response-content-type=application/octet-stream` 與 `response-content-disposition=attachment`；或者回應不輸出 `files`，畫面顯示「舊資料，請保母重新提交」 |
| S3 | 建議 | §9.2 第 763 行、第 765 行；SD-FRONTEND-SPEC §2.9 | (1) 寫的是「先重新編碼再檢查格式」，GIF / HEIC 這類格式先丟進 canvas 重繪，結果會因瀏覽器而異（可能被轉成 PNG 而通過）；KYU-06 預期顯示「僅支援 JPG / PNG」。(2) ADMIN 的三個原因輸入框沒寫前端即時檢查（FRONTEND-SPEC §2.9：超過上限要立即顯示欄位錯誤並停用送出），也沒有對應的欄位錯誤 testid。(3) §9.2 提到的「重新載入」按鈕（網址過期後）沒有 testid | 順序改成：先以檔頭判定格式 → 重新編碼 → 再檢查 5 MB。補 `admin-kyc-sitter-input-reject-reason-error`、`-suspend-reason-error`、`-unsuspend-reason-error`，以及 `sitter-kyc-btn-reload`、`admin-kyc-sitter-btn-reload` |
| S4 | 建議 | §10.1 `KycAdminConcurrencyIntegrationTest` 第 802 行 | 「停權 vs 解除」從 `VERIFIED` 開始時，如果停權先執行，解除接著重驗看到的是 `SUSPENDED`，兩個都會成功；預期結果沒定義。AC-2.7 只要求「核准 vs 退件」與「解除 vs 解除」 | 改為「停權 vs 停權」（恰一個 200），或寫明「停權 vs 解除」的兩種合法結果與稽核筆數 |
| S5 | 建議 | §1 AC-1.7 第 31 行 | 測試欄寫「SD-SUPPLY 方案整合測試含『UNVERIFIED 保母可儲存方案』」，但 SD-SUPPLY 本版不設計 PRD-003（方案），這個測試沒有人負責 | 改由本 SD 負責：`KycBookabilityIntegrationTest` 補一個案例（`UNVERIFIED` 保母呼叫現行方案儲存端點 → 200），或在既有 `ServicePlanControllerTest` 補一個案例並寫在本列 |
| S6 | 建議 | §2.3.1 第 77 行、§2.5 第 116 行 | `getAll` 超過 200 筆丟 `IllegalArgumentException`。GLOBAL §2.6 會把 `IllegalArgumentException` 對映成 400 `VALIDATION_FAILED`，程式錯誤會被當成使用者錯誤，看不出問題 | 改丟 `IllegalStateException`（→ 500），或呼叫端自行分批 |
| S7 | 建議 | `docs/sd/SD-ERD.md` 第 92 行 | ERD 仍寫 `profiles.kyc_status`（值含 `PENDING`），沒有 `kyc_standings`、`kyc_audit_logs` | 本 SD 核准時一併更新 SD-ERD |
| S8 | 建議 | §5.3 第 378–389 行 | (1) `ix_kyc_records_sitter_latest (sitter_id, submitted_at DESC, id DESC)` 已涵蓋舊的 `idx_kyc_sitter_id`，contract 可以一起刪；(2) `profiles.kyc_status` 所在的 `profiles` 表歸 SD-IDENTITY / SD-SUPPLY，由本 SD 刪別人表上的欄位，需要在表頭或 §5.3 註明「經協調由本 SD 執行」 | contract 加 `DROP INDEX IF EXISTS idx_kyc_sitter_id`；§5.3 註明 `profiles.kyc_status`、`profiles.is_open` 由本 SD 刪的協調依據（使用者 2026-12-07） |
| S9 | 建議 | §8.5 改寫清單 | 測試碼中直接寫 `profiles.kyc_status` 的地方沒列：`testsupport/order/OrderFixtures.java:38`、`BookingIntegrationTest`（:198、:258）、`BookingContextIntegrationTest`（:39、:90、:94）、`SitterPublicProfileControllerTest`、`ServicePlanControllerTest`、`TrustCircleAndReferralTest`、`KycTrustScoreTest`、`AuthControllerTest:249`、`KycControllerTest`。expand 之後這些寫入不再有效果（例：直接把 profile 設成 `SUSPENDED` 不會再讓 E31 回 `PAUSED`），SD-ORDER 的回歸測試會失敗或測錯東西 | 補 M25「測試夾具改用 `KycTestSupport.setStanding` 或直接寫 `kyc_standings`」，列出上述檔案 |
| S10 | 建議 | §6.4 KC1 第 557 行；§4.4 | 候選 `LIMIT 200` 沒寫排序。刪除一直失敗的紀錄每輪都會被選到，如果超過 200 筆，後面的紀錄永遠排不到 | 加 `ORDER BY coalesce(superseded_at, account_closed_at), id`，並註明同一輪內失敗的紀錄不重試 |
| S11 | 建議 | §6.4 cleanup 第 591 行 | `purgeForUsers` 只刪「保母是測試帳號」的列。測試 ADMIN 的 id 也會出現在 `kyc_records.reviewed_by`、`kyc_standings.suspended_by`、`kyc_audit_logs.operator_user_id`（都有 FK 指向 `users`）；只要測試 ADMIN 曾經操作過非測試保母，刪 `users` 時就會撞 FK，整個 cleanup 失敗 | 寫明前提「測試 ADMIN 只操作測試保母」，並加防線：purge 時把非測試保母列上這三欄等於測試帳號的值設為 NULL（稽核列的 `operator_user_id` 需同時改 `operator_type`），或 cleanup 遇到 FK 錯誤時記 ERROR 並跳過該帳號 |
| S12 | 建議 | §8.4 T-D3 第 711 行；NFR-003 SEC-FILE-1 [2] | AC-3.1 依賴 bucket 預設物件 ACL 不含 `allUsers`。目前公開頭像與 KYC 在同一個 bucket（NFR-003 G-3），T-D3 沒核對 bucket 預設 ACL / UBLA / PAP | T-D3 補唯讀核對：`gcloud storage buckets describe` 確認預設物件 ACL 不含 `allUsers`；UBLA / PAP 的啟用時機引用 NFR-003 CQ-17（SD-SUPPLY 把頭像搬到公開 bucket 之後） |
| S13 | 建議 | §12 CQ-1、CQ-6、CQ-7、CQ-12；§13 | 使用者 2026-12-07 已採用 CQ-1（SD-ORDER 以核准後修訂處理）、CQ-6（`/admin/kyc` 以 sitterId 查詢）、CQ-7（佔位原因文字）的預設值，但 §12 仍是 Open；CQ-12 屬撰寫流程，不需要使用者回答 | CQ-1、CQ-6、CQ-7 改為「已決（使用者 2026-12-07 採預設）」，§13 補一列；CQ-12 刪除，或改由主流程處理 |

### 跨 SD 衝突（需在兩邊同步修訂）

| # | 對象 | 衝突 | 處理 |
|---|------|------|------|
| X1 | SD-SUPPLY | Flyway `V20261207_10` 撞號 | B1 |
| X2 | SD-SUPPLY | `profiles.is_open` 由兩份 SD 刪；SD-SUPPLY 表頭把它列為自己的欄位；SD-SUPPLY 的 expand 回填依賴這個欄位 | B2：只由 SD-TRUST 刪，contract 在 SD-SUPPLY expand 之後執行 |
| X3 | SD-SUPPLY / SD-IDENTITY | `PublicProfileQuery.findDisplayName` 與 `findDisplayNames` 不一致；顯示名稱的退回規則有兩份實作；`SitterProfileQuery.exists` 與 `SitterAccountQuery.isActiveSitter` 是兩個名稱、兩種語意 | I3 |
| X4 | SD-SUPPLY | M8 / M9 和 SD-SUPPLY 的過渡改寫範圍重疊；SD-SUPPLY 寫 `SitterStandingQuery`「沿用不改」，沒反映五值語意 | I7 |
| X5 | SD-SUPPLY / SD-ORDER | SD-SUPPLY 的 SC1 排在每日 03:00，和 SD-ORDER C1（`0-59/15`）同一分鐘（不是本 SD 的問題，但本 SD §8.1 有寫排程錯開規則） | SD-SUPPLY 改到空檔分鐘（例 `56 3 * * *`） |
| X6 | SD-ORDER（Approved） | 新增 `findOwnerIdsWithUnfinishedOrders`；`SitterStanding.kycStatus` 改回五值原值；`verified()` 改名為 `kycPassed()`；`TransitionalSubscriptionQuery` 的資料來源 | 使用者已決定以核准後修訂處理（CQ-1）；SD-ORDER §2.4.2 第 415 行的回傳說明、§10.4 `sitter-setup` 第 2250 行（`suspended` 會把 `kyc_status` 設為 `SUSPENDED`）要同步改寫成 `kyc_standings` |
| X7 | SD-NOTIFY（過渡）/ SD-ORDER C11 | C11 只能用 `orderId` 指定範圍，KYC 通知無法在 E2E 變成 `SUPPRESSED_TEST` | I4 |
| X8 | GLOBAL | KC2 需要新的 `IdempotencyService` 查詢方法；`HttpRequestMethodNotSupportedException` 沒有對映 | I6、I8 |
| X9 | TS-017 / TS-JOURNEY-05 | KY-03 / KY-41 和前端重新編碼衝突；KYU-01～05 漏 mock K9；KY-21 / 24 / 33 / 36、J5-10 / 21 / 31 的 `emailStatus` | I5、I9、I4 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| CQ-3 | 飼主停權通知要歸在 PRD-014 的哪個偏好類別（決定飼主會不會收到 Email） | `ORDER_AFFAIR`（訂單事務） |
| CQ-4 | 飼主停權通知的標題、點擊連結，以及保母沒有公開顯示名稱、帳號姓名也是空的時候，內文怎麼寫 | 標題「保母暫停接受新預約」；連結 `/owner/orders`；兩個名稱都空時寫「您預約的保母」 |
| CQ-5 | 保母 KYC 四種通知的標題（PRD 只給了內文） | 依 §7.2：「實名認證已通過」「實名認證未通過」「帳號已暫停接受新預約」「已恢復接受新預約」 |
| CQ-11 | 停權與飼主送單同時發生時，可能有一張新訂單建立成功但沒收到停權通知；是否接受不跨模組加鎖 | 接受：該訂單之後報價時會被 403 擋下 |
| Q-R1 | E2E 要怎麼驗證「保母 KYC 通知不受偏好影響、Email 確實排入寄送」（I4） | 擴充寄信排程，讓它能只處理某個測試帳號的通知（`?recipientUserId=`），E2E 就能斷言「已排入寄送」；不做的話，E2E 只驗「沒有被偏好擋掉」，完整寄送狀態改由後端整合測試驗 |

---

## 第 2 輪（2026-12-07）

> 受審：`docs/sd/SD-TRUST.md`（Draft，commit 7c04d2f）；同期對照 `docs/sd/SD-SUPPLY.md`（Draft，094fd98）。
> 唯讀查證：`application-prod.yml` / `application-local.yml` 的 `spring.flyway`（未設 `out-of-order`、`ignore-migration-patterns`，Spring Boot 4.1.3 → Flyway 預設 `outOfOrder=false`）；`AuthService.deactivateAccount`（唯一寫 `users.is_deleted=true` 的路徑，第 384 行；登入 / Google 登入皆拒絕已註銷帳號，無復原流程）；`UserDisplayQuery` / `TransitionalUserDisplayQuery.sitterDisplayNames`（已存在）；SD-ORDER §8.3 D5 分鐘表；SD-FULFILL FC1 / FC2；TS-017 KY-55；PRD-017 AC-3.4、EX-5。

### 結論

**Needs Revision**：2 項阻擋、2 項重要、4 項建議；待使用者回答 1 項（CQ-13）。

- **AC 追溯**：PRD-017 23 條 AC 仍 **23 / 23** 在 §1 有列，§10.1 反向涵蓋完整。
- **第 1 輪處理情形**：B2、I1–I9、S1–S13 皆已處理且內容正確。B1 照第 1 輪建議寫死 `_10` / `_11` / `_20` / `_21`，但**第 1 輪建議本身有錯**（contract 預分 `_11`，見 R2-B1），需改號。I3 在本 SD 端已改，但與 SD-SUPPLY 修訂後的 DN-1 方向相反（R2-B2）。I7 歸屬已劃清，但轉介條件兩份 SD 寫法不同（R2-I2）。另 SD-SUPPLY 第 1 輪 S14 / X6（`profiles.version`）在本 SD 端未改（R2-S1）。
- **跨 SD 一致性，已一致**：`SitterAccountQuery.isActiveSitter` 語意（帳號存在、未註銷、有 SITTER profile）兩份 SD 相同，SD-SUPPLY `sitterExists` 委派它；`TransitionalSitterAccountQuery` 兩邊都寫「共用、先實作者建立」；`SitterStandingQuery` 五值、`kycPassed()`、`suspended` 用法兩邊一致（SD-SUPPLY `SupplyLockPolicy` 只讀 `suspended`）；`is_open` 只由本 SD 刪、`IF EXISTS`、SD-SUPPLY contract 不碰；`getAll` / `findDisplayNames` 超量都拋 `IllegalStateException`。
- **排程**：KC1 03:42、KC2 04:43、SD-SUPPLY SC1 04:58 都落在 SD-ORDER D5 列出的空檔（41–43、56–58），和每 15 分系列、C11 `4-59/5`、FC1 `7-59/15`、FC2 :27 以及既有每日 job（01:28、02:11、03:12、03:26、04:13、05:41）都不撞。
- **CQ-13 評估**：設計合理，建議使用者採預設。理由：(1) 目前唯一的註銷路徑是 `AuthService.deactivateAccount`，而且有未結束訂單時不允許註銷，所以已註銷的保母不會有需要停權才能擋的新生意；(2) 已註銷帳號無法登入、也沒有復原流程，審核或停權都沒有後續效果；(3) 證件會在下一次 KC1 刪除，ADMIN 看到的也只會是即將刪掉的檔案；(4) PRD-017 AC-3.4 / EX-5 只要求「不存在 → 404」，「已註銷等同不存在」沒有違反字面。需要補的兩點：K3 用 `kyc_standings.account_closed_at` 判斷註銷，K4–K8 用 `users.is_deleted` 判斷，兩個來源要保持一致（見 R2-I1）；KT1 不能因為帳號已註銷就回 404，否則 KY-55 讀不到結果（見 R2-S4）。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R2-B1 | 阻擋 | §5.1 版號說明；§5.3 標題 `V20261207_11`；§5.1.1「位置」(2)；§8.4 T-D1；§12 CQ-8 / CQ-9；§14；SD-SUPPLY §5.1 / §8.3 | contract `V20261207_11` 的版號比 SD-SUPPLY expand `V20261207_20` 小，會出兩個問題。(1) **全新 DB**（Testcontainers 整合測試、CI、新的本機 DB）依版號順序執行 `_10` → `_11` → `_20`：`_11` 先刪掉 `profiles.is_open`，`_20` 的回填 `CASE WHEN p.is_visible AND p.is_open` 就會因欄位不存在而失敗。`IF EXISTS` 只保護 `_11` 自己，保護不了 `_20`。§10.1 的 `KycMigrationIntegrationTest`「contract 在 SD-SUPPLY expand 之後執行」照這組版號做不到。(2) **正式站**第二次發布時，`_20` 已經套用，`_11` 變成比已套用最大版號還小的待套用遷移。repo 沒有設定 `spring.flyway.out-of-order`，Flyway 會把 `_11` 標成 ignored，`validateOnMigrate` 失敗，後端起不來。本 SD 寫的「若已有大於 `_21` 的版號，四個號碼一起改」沒有涵蓋這種情況。這個錯誤源自第 1 輪 B1 的建議（預分 `_11`），是審查失誤 | contract 改成大於第一次發布所有版號的號碼，例如 `V20261207_30__trust_kyc_contract.sql`；SD-SUPPLY `_21` 不用改。這樣全新 DB 的順序是 `_10` → `_20` → `_21` → `_30`，正式站第二次發布 `_21`、`_30` 都大於 `_20`。規則改寫成：「contract 版號必須大於第一次發布已套用的最大版號（Flyway `outOfOrder=false`）；第二次發布實作時，若 repo 已有更大的版號，改為屆時最大號 + 1」。以下位置同步修改：§5.1.1 引用的版號、T-D1、CQ-8 / CQ-9、§14、SD-SUPPLY §5.1 / §8.3 / R-9。§10.1 補一個測試：Testcontainers 從空 DB 跑完全部遷移 |
| R2-B2 | 阻擋 | §2.2「保母顯示名稱」列；§2.4 `PublicProfileQuery.findDisplayName` 列與其下方說明；§4.3；§7.2 T4 飼主通知；§10.4 TS-J05 Q-2；§14 SD-SUPPLY 列；SD-SUPPLY §2.3 DN-1 | 兩份 SD 對 `findDisplayName` 的語意**正好相反**。本 SD 寫「`findDisplayName` 已套用退回規則（公開名稱 → 帳號名稱）」，並且「本 SD 不讀 `AccountQuery.fullName`」。SD-SUPPLY DN-1 寫「`findDisplayName` **只回**公開檔案名稱；帳號名稱那一步由呼叫端補（SD-TRUST 用 `AccountQuery.fullName`）」。兩份照字面實作的結果是：保母沒設公開名稱、但帳號有姓名時，飼主停權通知會顯示「您預約的保母」，違反使用者 2026-12-07 的決定（TS-JOURNEY-05 Q-2：退回帳號名稱）。兩邊都以為對方會做退回，結果沒有人做 | 只留一份退回實作。建議本 SD 改依賴 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames(Set.of(sitterId))`：這個介面已存在（`TransitionalUserDisplayQuery`），SD-SUPPLY §8.4 也已把它改成「`findDisplayNames` → 退回 `users.full_name`」，也就是 DN-1 的完整實作。回 empty 時才用「您預約的保母」。§2.2、§2.4、§4.3（participant 改 IDENTITY）、§7.2、§10.4 TS-J05 Q-2、§14 SD-SUPPLY 列同步修改，`SitterSuspensionIntegrationTest` 補三個案例：只有公開名稱、只有帳號名稱、兩者皆空。替代方案：照 SD-SUPPLY DN-1 字面，本 SD 先呼叫 `findDisplayName`，empty 時再從已依賴的 `AccountQuery.findSummaries` 取 `fullName` 做 strip 後判斷。這樣也行，但會和 `TransitionalUserDisplayQuery` 形成兩份第 (2) 步實作 |
| R2-I1 | 重要 | §5.1.1 範圍 (c) 與動作；§6.3 K3；§12 CQ-13 | §5.1.1 重新同步只更新 `kyc_status`、`latest_record_id`、停權欄，**沒有同步 `account_closed_at`**。範圍條件 (c) 看的是 `profiles.updated_at` / `kyc_records.created_at`，但註銷只會改 `users`，也抓不到。結果：保母在滾動部署空窗內透過舊 revision 註銷時，舊程式不會呼叫 hook，`account_closed_at` 一直是 NULL，造成 (1) KC1 永遠不會刪他的證件（違反 AC-3.7）；(2) 依 CQ-13，K3 仍然列出他的待審紀錄（K3 看 `account_closed_at`），但 K4 / K5 / K6 回 404（看 `users.is_deleted`），ADMIN 看到一筆點不進去的列 | §5.1.1 另加一條規則，不受 (a)(c) 限制：`users.is_deleted = true` 且（無 standing 列，或 `account_closed_at IS NULL`）→ upsert `account_closed_at = users.updated_at`，冪等。§3.2 或 CQ-13 寫明不變式「`account_closed_at IS NOT NULL` ⇔ `users.is_deleted`」，SD-IDENTITY 待辦（CQ-10）補「所有註銷路徑都必須呼叫 hook」。`KycMigrationIntegrationTest` 補一個樣本：expand 後以舊路徑註銷 → 重新同步後 KC1 可以選到 |
| R2-I2 | 重要 | §8.5 M8「`ReferralService` 候選條件為公開 `&& kycPassed() && !suspended()`」；§14 SD-SUPPLY 列；SD-SUPPLY §2.5 | 改寫責任已歸 SD-SUPPLY，但本 SD 仍寫了一個不同的「最終條件」。SD-SUPPLY §2.5 是四個條件，比本 SD 多一個 `!SubscriptionQuery.current(id).locked()`。實作者會在兩份 Draft 看到兩個寫法 | 以 SD-SUPPLY §2.5 為準（四個條件）。理由：§2.5 的定義是「對無關飼主會得到 `BOOKABLE` 的必要條件」，訂閱逾期鎖定依 baseline §2.2 同樣擋新生意（E31 `PAUSED`），漏掉 `!locked` 會把逾期保母列成可轉介。`!suspended` 和 `locked` 有重疊（`locked` 含停權），但無害（SD-SUPPLY D-6）。本 SD M8、§14 改成只寫「條件見 SD-SUPPLY §2.5」，不重述 |
| R2-S1 | 建議 | §5.3「`profiles.version` 保留（SD-SUPPLY 公開檔案使用）」 | SD-SUPPLY 第 1 輪 S14 / X6 已確認 SD-SUPPLY 的版本欄在 `sitter_public_profiles.version`，不使用 `profiles.version`，SD-SUPPLY 表頭與 §5.2 也已寫「去留由 SD-IDENTITY 決定」。本 SD 這句還是舊說法 | 改成「`profiles.version` 不刪，去留由 SD-IDENTITY 決定（SD-SUPPLY 不使用）」 |
| R2-S2 | 建議 | §14 SD-ORDER 列；§8.1 | SD-ORDER §8.3 D5 寫明「表外的 job 一律補排進空檔分鐘」，也是全站分鐘佔用的唯一登記處。SD-SUPPLY 已列 R-13 登記 SC1，本 SD 的 §14 沒有登記 KC1 / KC2。以後其他 SD 只看 D5 選分鐘的話，會撞到 03:42、04:43 | §14 SD-ORDER 列補「§8.3 D5 分鐘表登記 KC1 `42 3 * * *`、KC2 `43 4 * * *`（與 SD-SUPPLY R-13 同批）」 |
| R2-S3 | 建議 | §9.2 錯誤碼文案表「SD-FRONTEND-SPEC 尚無錯誤碼對照表，先以本表為準」；§14 | PRD-017 §7 寫文案「由 SD-FRONTEND-SPEC 錯誤碼對照表定案」。SD-SUPPLY R-5(3) 建議把歸屬改成「各模組 SD §9 定義」。本 SD §14 沒有 SD-FRONTEND-SPEC 列，兩份 SD 對文案歸屬的寫回沒有對齊 | §14 補 SD-FRONTEND-SPEC 列，內容和 SD-SUPPLY R-5(3) 一致（錯誤碼文案由各模組 SD §9 定義，FRONTEND-SPEC 只放共通碼）；PRD-017 §7 的「由 FRONTEND-SPEC 定案」改成核准後小修，或在本 SD 註明偏離 |
| R2-S4 | 建議 | §6.4 KT1；§12 CQ-13 | CQ-13 讓 K1–K9 對已註銷保母一律回 404。KT1 的契約只寫「對象必須是 `@e2e-journey.test` 帳號」，沒寫已註銷時要不要回 404。TS-017 KY-55 在 KT3 註銷後要讀 KT1，如果實作者照 K 系列的習慣套用 `isActiveSitter`，KY-55 會失敗 | KT1 列補一句：「不檢查 `isActiveSitter`；已註銷的測試保母照常回傳（`profileExists` 依 profile 是否存在、`accountClosedAt` 有值）」 |

### 跨 SD 衝突（第 2 輪）

| # | 對象 | 衝突 | 處理 |
|---|------|------|------|
| X2-1 | SD-SUPPLY | contract `_11` < expand `_20`：全新 DB 時 `_20` 回填失敗；正式站 Flyway 驗證失敗 | R2-B1：TRUST contract 改 `_30`（或更大） |
| X2-2 | SD-SUPPLY | `findDisplayName` 是否含帳號名稱退回，兩份寫法相反 | R2-B2：統一走 `UserDisplayQuery.sitterDisplayNames` |
| X2-3 | SD-SUPPLY | 轉介候選條件少了 `!locked` | R2-I2：以 SD-SUPPLY §2.5 為準 |
| X2-4 | SD-SUPPLY | `profiles.version` 說法不一致 | R2-S1 |
| X2-5 | SD-ORDER D5 | KC1 / KC2 未登記（SC1 已由 SD-SUPPLY R-13 登記） | R2-S2 |
| X2-6 | SD-FRONTEND-SPEC | 錯誤碼文案歸屬 | R2-S3 |

需同步修訂清單核對（兩份 SD 互相對照）：SD-ORDER（本 SD §14 + SD-SUPPLY R-1 / R-2 / R-4 / R-13：§2.4.2 兩邊各改不同列，§10.4 `sitter-setup` 兩邊各改不同欄位、cleanup 兩邊都排在刪 `users` 之前，無衝突；本 SD 缺 D5 登記）；SD-GLOBAL（本 SD：`hasActiveClaim`、`listObjects`、簽名 disposition；SD-SUPPLY R-3：白名單；不重疊）；SD-NOTIFY C11 `?recipientUserId=` 只有本 SD 需要，SD-SUPPLY 沒有依賴，一致；NFR-003（本 SD SEC-FILE-2/3/4、G-4、G-15 KYC 部分；SD-SUPPLY R-3 SEC-AZ-2、R-7 SEC-FILE-3 [1]；G-15 的頭像部分沒有人列，見 SD-SUPPLY 審查）；SD-ERD 兩邊都有列；TS-017 / 018 / J05 兩邊一致；TS-JOURNEY-01 本 SD 只列 KYC 步驟（2–3、6），步驟 6.5 / 8 屬 SD-SUPPLY 但 SD-SUPPLY 沒有列（見 SD-SUPPLY 審查）。

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| CQ-13 | 已註銷的保母在 ADMIN 端要怎麼處理（PRD-017 沒寫） | 視同不存在：待審清單不列，查詢 / 核准 / 退件 / 停權 / 解除都回「找不到」；證件於下一次每日排程刪除。理由見本輪結論 |

---

## 第 3 輪（2026-12-24，PRD-010 / 029 併入、PRD-020 移出回寫）

> 受審：`docs/sd/SD-TRUST.md`（In Review，HEAD fd763ce；`git diff cf0b38f..HEAD`）。同期對照 SD-SUPPLY、SD-ORDER、SD-NOTIFY（皆 In Review）、SD-ERD、00-SD-PLAN、SD-GLOBAL-SPEC §3.4（2026-12-24 移除 `ownerId` 例外）、SD-FRONTEND-SPEC §2.13 / §5。
> 基準：PRD-017（Approved，23 條 AC）、PRD-010（**目前 In Review**：2026-12-24 核准後，同日因 BR-13 Email 單一連結退回，見 PRD-010 第 297–298 行；23 條 AC）、PRD-029（Approved 2026-12-24，15 條 AC）、PRD-020（Approved，已改歸 SD-ORDER）。
> 唯讀查證：`TrustCircleController`（`GET /referral-candidates?ownerId=`、`POST /referrals`、`GET /search?query=`、`POST /requests/{targetId}`）；`ReferralService.java:96-160`（`orderId == null` 時改用 `request.getOwnerId()`，沒有訂單前置條件；`message` 沒有長度限制，`CreateReferralRequest.java:19`）；`AuthService.java:413`（`trustRelationshipRepository.softDeleteByPartyId`）；`Profile.java:36-52`（`trust_score` 由 JPA 映射，實體有 `@Version`）；`AuthService` / `PaymentService` / `LegacyTrustScoreService` 會存 `Profile`；`E2eJourneyDataCleanupService.java:103-109`；`frontend/src/routes.tsx:207、270、273`（`/sitter/referral/:ownerId`、`/admin/trust-scores`、`/admin/subscription`，沒有 `/admin/sitters`）；`SitterOrderDetail.tsx:578`；舊 `SD-010-trust-circle-referral.md`（**Approved**，第 37–38、57、64 行設計主動分享 `ownerId`）、`SD-020-admin-dashboard.md`（Approved Partial，只涵蓋主流程 E 信用指標）；`docs/test-scenario`：TS-010 是 2026-07 的舊版，**TS-029 不存在**。
> 已定案、不列為問題：KYC 的鎖 / 版本衝突用 `ORDER_BUSY`（使用者 2026-12-07）；PRD-010 BR-22 重複邀請騷擾的取捨；PRD-029 CQ-1~7。

### 結論

**Needs Clarification**：阻擋 2、重要 6、建議 5；待使用者回答 4（其中 1 項與 SD-SUPPLY 共用）。

- **本輪性質**：範圍、擁有表、歸屬登記。PRD-017 的既有設計沒有變動（diff 只動表頭、§2.2、§2.6、§8.5 M2 / M8 / M12、§9.1、CQ-6），PRD-017 的 AC **23 / 23** 維持。PRD-010 **0 / 23**、PRD-029 **0 / 15**，刻意延後到 §2.6。§2.6 開頭已寫明「不是契約」，延後的做法可以接受。
- **歸屬一致的部分**：`trust_relationships`、`referral_logs`、信用指標稽核表、`profiles.trust_score` 的寫入權，和 SD-ERD §2.3 / §2.4、00-SD-PLAN 第 12 行一致。轉介改寫由 SD-SUPPLY 移入（SD-SUPPLY §2.2 / §2.5 / §8.4 已同步）。PRD-020 移到 SD-ORDER，導覽入口只連到本 SD 的頁面。CQ-6 的入口改成 `/admin/sitters`，與 PRD-029 BR-10、PRD-017 §4.4 一致（PRD-017 已回寫）。
- **P10 / P29 涵蓋**：PRD-010 BR-1~BR-26、PRD-029 BR-1~BR-15 都有對應的待設計項目。PRD-029 EX-8「鎖逾時碼名」沒有列入（I5）。
- **要求現在就決定的事**：已部署的程式違反剛收緊的 GLOBAL §3.4，而且是可以被濫用的通道（B2）。這不屬於「下一輪再設計」可以等的範圍，至少要現在決定處理方式。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋（流程） | SD-TRUST.md:3 狀態說明、:7「涵蓋 PRD」、:125 §2.6 標題；00-SD-PLAN.md:12；SD-NOTIFY.md:7 | 三處都寫「PRD-010 … Approved 2026-12-24」，但 PRD-010 目前是 **In Review**（第 297 行：BR-13 / AC-3.3 改了，退回）。依硬性規則 2，本 SD 不能以未核准的 PRD 作為依據。另外 PRD-010 表頭「歸屬 SD」還寫著「目前 SD-TRUST 只涵蓋 PRD-017，本卡核准後併入」，已經過時（PRD 端的問題，交主流程處理） | 三處都改成「PRD-010（2026-12-24 核准後修訂中，In Review）」。使用者重新核准 PRD-010 之後再核准本 SD；或本輪先只核准 PRD-029 的範圍，PRD-010 的範圍在 PRD 重新核准後補上 |
| B2 | 阻擋（需決定） | SD-TRUST.md:136 P10-4；SD-GLOBAL-SPEC.md:127；`ReferralService.java:113-120`；`TrustCircleController` `GET /referral-candidates?ownerId=` | 已部署的程式：(a) `POST /api/sitter/trust-circle/referrals` 在 `orderId = null` 時，接受客戶端傳入任意 `ownerId`，不檢查訂單前置條件，就對該飼主 `enqueue` `REFERRAL_RECOMMENDED`（站內通知 + Email），`message` 沒有長度上限。任何 SITTER 都能利用平台的寄信網域，對拿得到 UUID 的飼主發送任意文字（訂單詳情 `counterpart.userId` 會回傳飼主 id）。(b) `referral-candidates?ownerId=` 對任意飼主回傳「哪些夥伴被過濾掉」，等於可以探測夥伴的黑名單，違反 PRD-001 §3 不揭露原則。GLOBAL §3.4 已把這兩項改列為「違規」，但沒有時程和暫時措施；舊 SD-010（Approved）還把這兩項當成正式設計。目前「有記錄、沒有遷移路徑」，問題就在這裡 | 二選一（待回答 Q-1）：(1) **建議**：新增 P10-0「暫時收緊」，只改後端、前端不動：`createReferral` 在 `orderId == null` 時回 400 `VALIDATION_FAILED`（`field=orderId`）；候選查詢保留 `ownerId`，但要求呼叫者有一張被自己婉拒、owner 等於該 `ownerId` 的訂單，否則 403 `FORBIDDEN`；`message` 先限制 200 字（PRD-010 BR-12）。現行前端婉拒後的入口本來就會帶 `orderId`（`SitterOrderDetail.tsx:578`），不受影響。(2) 接受風險到 P10-4 上線，但寫成「正式上線前的阻擋條件」，並記錄在 README 或 HANDOFF 的上線檢查清單 |
| I1 | 重要 | SD-TRUST.md:9「依賴的 SD」 | 還寫著「SD-SUPPLY：…轉介候選條件 §2.5…等過渡改寫歸 SD-SUPPLY」，和本輪 §2.2 第 67 行「2026-12-24 起歸本 SD」互相矛盾。也沒有列出新的依賴：SD-ORDER `SitterBookabilityQuery`（含 `evaluateAll`）與 `isDeclinedBySitter`；SD-IDENTITY 的「依正規化 Email 查保母帳號」（P10-3）、Email 部分比對搜尋（P29-1）、信任圈的註銷掛勾（P10-7）；SD-NOTIFY N-1 / N-2 | 改寫依賴欄，新增的依賴標註「待設計」 |
| I2 | 重要 | SD-TRUST.md:11「取代」；00-SD-PLAN.md:9、12 | 「SD-020 改由 SD-ORDER 取代」有誤：舊 SD-020 只涵蓋 PRD-020 **主流程 E（信用指標）**（`SD-020-admin-dashboard.md:6-8`），這部分已拆成 PRD-029，歸本 SD。00-SD-PLAN 也把 SD-020 列在 SD-ORDER 的取代欄 | 取代欄改為「SD-020（信用指標，主流程 E）由本 SD P29 取代，待 PRD-029 設計完成」；00-SD-PLAN 第 9 行刪除 SD-020，或註明「僅 PRD-020 的其他流程（SD-020 未涵蓋）」，第 12 行加上 SD-020 |
| I3 | 重要 | SD-TRUST.md:139 P10-7；§8.5（沒有對應列） | `AuthService.java:413` 現在用 `trustRelationshipRepository.softDeleteByPartyId` 把註銷者的全部關係軟刪除，和 PRD-010 BR-23 的 T7（改 `REMOVED`）/ T8（改 `WITHDRAWN`）/ T9（清空受邀帳號、維持 `PENDING`）不同。軟刪除列還會繼續占用 `(requester_id, target_id)` 全表唯一鍵 | §8.5 新增 M 列：`AuthService.deactivateAccount` 的 `trustRelationshipRepository.softDeleteByPartyId` → 改呼叫本 SD 的註銷掛勾（P10-7）。P10-1 補上「既有 `is_deleted = true` 列在遷移時的處理方式」（建議與 SD-SUPPLY Q-1 相同：硬刪除） |
| I4 | 重要 | SD-TRUST.md:147 P29-2 | `profiles` 屬於 SD-IDENTITY，`Profile` 實體以 JPA 映射 `trust_score`，並帶 `@Version`。如果 P29-2 用 `FOR UPDATE` 加原生 `UPDATE trust_score` 但不遞增 `version`，其他模組在調整之前載入的 `Profile`（`AuthService`、`PaymentService`）之後再 `save`，Hibernate 預設會更新全部欄位，舊的 `trust_score` 就會蓋掉新值，而且 `@Version` 檢查會通過。這是跨模組的遺失更新 | P29-2 的已知約束補上：`Profile.trustScore` 改為 `@Column(insertable = true, updatable = false)`（只由本 SD 以原生 SQL 寫入），或調整時同時遞增 `version`。另加一個 ArchUnit / IT 驗證「其他模組存 `Profile` 不會改到 `trust_score`」 |
| I5 | 重要 | SD-TRUST.md:147 P29-2；PRD-029 EX-8；本 SD 決策 6 | PRD-029 EX-8 要求鎖等待逾時回 409 + `Retry-After: 1`，「碼名由 SD-TRUST 定；`ORDER_BUSY` 只用於訂單鎖」。但本 SD 的 KYC（決策 6）和 SD-SUPPLY 都已經用 `ORDER_BUSY` 處理非訂單的鎖 / 版本衝突（使用者 2026-12-07 決定）。P29-2 沒有列碼名，而且這個前提和既有設計不一致 | P29-2 補上碼名的待決項（待回答 Q-2）；決定後在 baseline §3.7 或本 SD §9.2 登記文案 |
| I6 | 重要 | SD-TRUST.md:146 P29-1 | 清單要「依 `trust_score`（profiles）排序、同分依 Email（users）字母序、Email 部分比對、分頁」，三個欄位分別在 SD-IDENTITY 的兩張表和本 SD 的欄位。P29-1 只寫「需 SD-IDENTITY 提供搜尋介面（含排序所需欄位）」，沒說是誰的 SQL 負責 join 和分頁。如果分兩次查詢再合併，就沒辦法正確分頁 | 待回答 Q-3；P29-1 寫明查詢歸屬 |
| S1 | 建議 | SD-TRUST.md:135 P10-3 | 「目標相關判斷在 202 之後」：Cloud Run 不能有常駐背景執行緒，而且 PRD-010 BR-13 要求通知與寫入在同一交易，所以判斷必須在同一個請求、同一個交易內同步完成。這表示「Email 已註冊」與「未註冊」的回應時間會不同（可投遞的那條路多了 `enqueue`），是時間側通道（推測，影響很小） | P10-3 註明「同步、同一交易；回應時間差異接受，或兩條路徑都做相同數量的查詢」 |
| S2 | 建議 | §2.6 | 可測試性沒有登記：TS-010 是舊版，TS-029 不存在，依流程下一輪 /sd 之前要先 /ts；`E2eJourneyDataCleanupService.java:103-109` 由 SD-ORDER §10.4 直接刪除 `referral_logs`、`trust_relationships`；PRD-010 AC 需要 provision「已婉拒的訂單 + 已成立的夥伴 + 黑名單 / 白名單對象」，PRD-029 AC-1.7 需要「把 `trust_score` 設成負值」的測試入口（新約束上線後無法直接寫入） | §2.6 新增 P10-9 / P29-8「測試支援」：`TrustTestSupport.seedPartners`、`cleanup`、遷移前負值資料由 Testcontainers 遷移測試處理（不提供正式站端點） |
| S3 | 建議 | SD-TRUST.md:140 P10-8；SD-FRONTEND-SPEC §2.13 | 舊路由 `/sitter/referral/:ownerId`（`routes.tsx:207`，路徑帶飼主 id）的去留只寫在 P10-8，FRONTEND-SPEC §2.13 的路由表沒有登記 | 決定後同步到 §2.13；建議改為 `/sitter/orders/:orderId/referral`，舊路由轉址到 `/sitter/orders` |
| S4 | 建議 | §14 | 本輪新增的對外修訂沒有登記：SD-ORDER `evaluateAll`、SD-IDENTITY 三個介面、SD-NOTIFY N-1 / N-2、PRD-001 引言改 PRD-029（PRD-029 §9.1）、程式註解「PRD-020 主流程 E」 | §14 加上這幾列，並標註「下一輪處理」 |
| S5 | 建議 | SD-TRUST.md:151 P29-6 | `/admin/subscription` 現在不讀 `?sitterId=`（`AdminSubscriptionPage.tsx:26` 以空字串初始化），頁面屬於 SD-BILLING，而 PRD-012 仍是 Draft。PRD-029 AC-1.4 只斷言 URL，可以接受；但點過去之後 ADMIN 要自己再輸入 | P29-6 註明「`?sitterId=` 預填由 SD-BILLING 實作；之前 ADMIN 需手動輸入」 |

### 跨 SD 衝突（第 3 輪）

見 `docs/reviews/_sd-cross-check.md`「PRD-019 / 010 / 020 / 029 回寫（2026-12-24）」Z1–Z9。

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | 已部署的轉介 `ownerId` 通道（任何保母都能對任意飼主發送附任意文字的通知與 Email、探測夥伴黑名單）要現在先收緊，還是等 P10-4？ | 現在先收緊（P10-0，只改後端）：沒有 `orderId` → 400；候選查詢要求呼叫者有一張被自己婉拒、owner 等於該 `ownerId` 的訂單，否則 403；`message` 限制 200 字。改動約數十行，前端不用改 |
| Q-2 | PRD-029 調整信用指標時，鎖等待逾時（409 + `Retry-After: 1`）用什麼錯誤碼？PRD 說不用 `ORDER_BUSY`，但 KYC / SUPPLY 都已經在非訂單鎖用 `ORDER_BUSY` | 新增模組碼 `TRUST_SCORE_BUSY`（409，`Retry-After: 1`，前端以同一把 key 自動重試一次），在本 SD §9.2 登記；KYC / SUPPLY 既有的 `ORDER_BUSY` 不改 |
| Q-3 | 保母管理清單的分頁查詢（跨 `users`、`profiles.trust_score`、`kyc_standings`）由誰負責 SQL？ | SD-IDENTITY 提供 `SitterAdminDirectoryQuery.search(emailFragment, page, size)`：單一 SQL join `users` + `profiles`，回傳 `sitterId`、`email`、`fullName`、`trustScore`，依 `trust_score ASC, email ASC` 排序並分頁、排除已註銷帳號；本 SD 再以 `SitterStandingQuery.getAll`（≤ 100）補上 KYC / 停權。`trust_score` 由 SD-IDENTITY 唯讀，寫入仍只歸本 SD |
| Q-B（與 SD-SUPPLY 共用） | 本輪核准的意義，以及舊 SD-010 / SD-020（仍是 Approved，內容與新 PRD 相反）怎麼處理？ | 只核准範圍與歸屬，PRD-010 / 029 在下一輪 /sd 核准前不得進入 /dev；舊 SD-010 / SD-020 表頭加註「需求已由 PRD-010 / PRD-029（2026-12-24）取代，只作現況參考」，狀態改 Superseded 由使用者決定 |

---

## 第 4 輪（2026-12-24，delta 複審 `bb095f3..a680dd7`）

> 範圍：只看修正 commit（10ffd77、1eb377f、a680dd7）對 SD-TRUST §2.6 / §2.6.1 / §8.5 M27–M28 / §12 CQ-14–18 / §14 的變動。未變動內容不重審。
> 唯讀查證：`ReferralService.java`（`createReferral` 第 96–160 行、`getReferralCandidates`）、`TrustCircleController.java:22`（類別層 `@PreAuthorize("hasRole('SITTER')")`）、`GlobalExceptionHandler.java:275`（`handleTrustCircle` 只呼叫三參數 `ApiErrors.of`）、`ApiErrors.java:35`（已有帶 payload 的 overload）、`CreateReferralRequest.java:17`；前端 `SitterOrderDetail.tsx:578`（`/sitter/referral/${counterpart.userId}?orderId=${orderId}`，已確認）、`SitterReferral.tsx`（有 `orderId` 只送 `orderId`；候選帶 `ownerId`；`message` 無上限）、`DemoHome.tsx:230`（`/sitter/referral/${mockParams.ownerId}`，無 `orderId`，已確認）、`routes.tsx:207`；`frontend/e2e/order-decline-cancel.spec.ts:178`、`trust-circle-and-referral.spec.ts` 皆以 mock API，不受影響；`OrderQueryService.java:168`（`isDeclinedBySitter`）；`V20261122_01`（`ix_orders_owner_list`、`ix_order_logs_action` 存在）；`LegacyTrustScoreService.java:48`、`AuthService.java:343`、`PaymentService.java:32`（`trust_score` 寫入點）；`AdvisoryLockKeys.java`、`CareNoteService.java:125`、`CareMediaService.java:61`、`AdvisoryLockService.java:31`。

### 結論

**需修正**（設計方向正確，無新阻擋；上游 PRD-010 仍 In Review，核准順序不變）。PRD-017 AC 23 / 23 維持；PRD-010 0 / 23、PRD-029 0 / 15 依 §2.6 延後（可接受）。P10-0 的授權與防列舉成立，但測試清單漏掉 4 支會壞的既有測試（T4-1），且 `updatable = false` 會讓現行 ADMIN 調整端點靜默失效（T4-2）。

### 第 3 輪項目核對

| # | 結果 | 位置 |
|---|------|------|
| B1 | 已解決 | SD-TRUST.md:5、:7；00-SD-PLAN.md:12；SD-NOTIFY.md:7 |
| B2 | 已解決（P10-0），測試清單不完整見 T4-1 | SD-TRUST.md:159–174、:852 M28 |
| I1 | 已解決 | SD-TRUST.md:9 |
| I2 | 已解決 | SD-TRUST.md:11；00-SD-PLAN.md:9、:12 |
| I3 | 已解決（M27、P10-10、CQ-18 Open 屬下一輪） | SD-TRUST.md:851、:1051 |
| I4 | 部分：方向正確，但漏了既有寫入者 `LegacyTrustScoreService`，見 T4-2 | SD-TRUST.md:150 |
| I5 / I6 | 已解決（CQ-15 / CQ-16） | SD-TRUST.md:150、P29-1 |
| S1–S5 | 已解決 | P10-3、P10-9、P29-8、P10-8、§14、P29-6 |

### P10-0 檢查

- 授權：token sitterId → `hasDeclinedOrderOf(sitterId, ownerId)`；`ownerId` 不存在、是保母 id、存在但無自己婉拒的訂單，三者都是同一個 403 `FORBIDDEN`、同一次 `EXISTS`，無列舉 oracle、無明顯時間差。送出改由訂單取 owner，body `ownerId` 被忽略，關閉了「任意飼主」通道。
- 錯誤碼：400 `VALIDATION_FAILED`（`field` / `max`）、403 `FORBIDDEN` 符合 GLOBAL §2.6。
- 前端相容：已依程式確認，正式入口（婉拒對話框）不受影響；DemoHome 與直接開路由會失敗，已列明。
- 退版：只改後端、無遷移，退版安全，說法正確。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| T4-1 | 重要 | SD-TRUST.md:171 測試 | 只列 `TrustCircleAndReferralTest` 第 128、145 行。檢查若放在 `ReferralService.getReferralCandidates`（P10-0 表格寫在 service），以下既有測試直接呼叫 service 或用 `ownerId` 送出，P10-0 後會變紅：`TrustCircleAndReferralTest.java:173`（候選，無婉拒訂單 → 403）、`GatekeeperNullTargetIntegrationTest.java:82`、`ReferralAndFavoriteIntegrationTest.java:52`（兩者都直呼 `getReferralCandidates`，無婉拒訂單）、`NotificationSitterNameIntegrationTest.java:104`（`POST` 只帶 `ownerId` → 400）。另外 SEC-AZ-1 的 OWNER 呼叫 → 403 `ROLE_MISMATCH`、無 token → 401 沒有列 | 測試段補這 4 支的改法（先用 `OrderIntegrationTestBase` / fixture 造一張婉拒訂單，再帶 `orderId`）；明寫檢查放在 service（讓直呼 service 的測試也受約束）；加 OWNER token 與無 token 兩個案例 |
| T4-2 | 重要（下一輪 P29-2 必寫） | SD-TRUST.md:150 P29-2 | `Profile.trustScore` 改 `@Column(updatable = false)` 後，現行 `LegacyTrustScoreService.java:47-49`（`setTrustScore` → `profileRepository.save`）會**靜默不寫入**：Hibernate 把該欄排除在 UPDATE 外，不拋例外，稽核 log 仍記 `newScore`，`/admin/trust-scores` 調整變成假成功。`KycTrustScoreTest` 也會紅。其他寫入點 `AuthService.java:343`、`PaymentService.java:32` 都是 builder `.trustScore(100)` 新建（INSERT），不受影響。P29-8 `sitter-setup` 設 `trustScore` 也必須用原生 SQL | P29-2 寫明：`updatable = false` 與 P29-5 取代 `LegacyTrustScoreService` 同一次發布；或在那之前先把 `LegacyTrustScoreService` 改成原生 `UPDATE profiles SET trust_score = ? WHERE …`。P29-8 註明 provision 走原生 SQL |
| T4-3 | 重要 | SD-TRUST.md:165 送出列 | 回應訊息仍揭露黑名單：現行 `ReferralService.java:134` 對已封鎖該飼主的夥伴回 403「此保母已將該飼主列入黑名單，無法轉介」，與 `NOT_IN_TRUST_CIRCLE` 不同。P10-0 寫「其餘既有檢查不變」。在 P10-0 下，這個資訊只對有婉拒訂單的飼主可得，而候選清單的過濾本來就會揭露同樣的資訊（現行候選只以黑名單過濾），所以這是**已接受的暫時殘留**，但 SD 沒有寫出來 | 二選一：(a) 把「已婉拒該飼主的保母可從候選缺漏或送出 403 推知哪位夥伴封鎖該飼主」寫成 P10-0 已知殘留，P10-4（BR-11 / BR-12 `REFERRAL_TARGET_INVALID`）解決；(b) 成本低：兩個 403 合併為同一 code 與文案。建議 (a)+(b) 的文案部分 |
| T4-4 | 建議（待回答 Q4-1） | SD-TRUST.md:165 | 同一張婉拒訂單可無限次送出，每次發一封附 200 字自訂文字的 Email 給該飼主，P10-0 沒有擋。PRD-010 BR-12 已規定「同一訂單只能轉介一次 → 409 `REFERRAL_ALREADY_SENT`」 | 見 Q4-1 |
| T4-5 | 建議 | SD-TRUST.md:165 | 同一端點兩種 400 碼：`recommendedSitterIds` 空沿用 `MSG_DATA_INVALID_INPUT`，新檢查用 `VALIDATION_FAILED`。前端不讀碼（PRD-027 EX-16），不影響功能 | 一併改 `VALIDATION_FAILED`（`field=recommendedSitterIds`），或明寫刻意保留 |
| T4-6 | 建議 | SD-TRUST.md:165 | 沒寫 `referral_logs.message` 與通知 `message` 參數都用 strip 後的值（現行程式兩處都用原值）；`recommendedSitterIds` 重複 id 會重複發通知 | 補一句「存檔與通知都用 strip 後的值；`recommendedSitterIds` 去重」 |
| T4-7 | 建議 | SD-TRUST.md:135 P10-2；SD-GLOBAL-SPEC.md:41 | 「依 UUID 字典序取鎖」：`(int, int)` 版本的第二參數是 `UUID.hashCode()`（比照 `AdvisoryLockService.java:31`），不同 UUID 可能撞到同一個 int。依 UUID 排序但實際鎖的是 hash 值，兩組不同的保母對在 hash 碰撞時仍可能交叉取鎖而死鎖（機率極低，推測） | 改成「依實際傳入的 lock key（int）由小到大取鎖；兩把 key 相同時只取一次」 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q4-1 | P10-0 要不要一併擋「同一張訂單重複轉介」？（PRD-010 BR-12 已定 409 `REFERRAL_ALREADY_SENT`；不擋的話，婉拒過的保母可以對同一位飼主重複寄附自訂文字的 Email） | 擋：送出前查 `referral_logs` 是否已有該 `orderId`，有 → 409 `REFERRAL_ALREADY_SENT`。同一位保母的自我併發依定案不處理。前端顯示既有的通用失敗文案，不需改前端 |
| Q4-2 | P10-0 標「可單獨 /dev」，但 SD-TRUST 要等 PRD-010 重新核准後才能核准，P10-0 也跟著卡住。要另外處理嗎？ | 不拆：PRD-010 只差 BR-13 文案的重新核准，先核准 PRD-010，再核准 SD-TRUST（含 P10-0），之後直接 /dev |
