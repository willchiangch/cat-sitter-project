# 實作審查：SD-TRUST + SD-SUPPLY（2026-12-10，BASE bfb6280 → HEAD 74ebb06）

結論：**需修正**（1 項阻擋：prod 部署會因缺 `APP_SUPPLY_AVATAR_BUCKET` 啟動失敗；2 項重要）。後端邏輯、狀態機、鎖、冪等、稽核、通知、遷移與 SD 高度一致，46 條 AC 全部有實作與實質斷言的測試。

- 範圍：`git diff bfb6280...HEAD`（250 檔）；工作目錄乾淨，無未 commit 變更。
- 對照文件：SD-TRUST、SD-SUPPLY（Approved 2026-12-10）、PRD-017 / PRD-018、TS-017 / TS-018 / TS-JOURNEY-05、SD-ORDER / SD-GLOBAL-SPEC / SD-FRONTEND-SPEC / NFR-003 的 2026-12-10 核准後修訂。
- 實跑：`JAVA_HOME=JDK21 mvn -q test -Dtest='com.petsitter.trust.**,com.petsitter.supply.**,TrustModuleBoundaryArchTest,AuditAppendOnlyArchTest,AnonymousAccessIntegrationTest,LogRedactionIntegrationTest,BookingContextIntegrationTest'` → 144 tests、0 fail、0 error（注意：預設 JDK 17 會因 class file 65 失敗，需 JDK 21）。前端 `vitest`（ClampedText / imageFormat / imageReencode）33 passed；`tsc -p tsconfig.app.json` / `tsconfig.test.json` 通過。
- 路徑縮寫：`B/` = `backend/src/main/java/com/petsitter/`、`T/` = `backend/src/test/java/com/petsitter/`、`F/` = `frontend/src/`。

## AC 對照

### PRD-017（SD-TRUST，23 條）

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-017 | AC-1.1 | `B/interfaces/controller/trust/SitterKycController.java:37`；`B/application/service/trust/KycSubmissionService.java` submit / applyInTx（列鎖重驗、superseded、INSERT、standing、稽核、complete）；`F/components/layout/AppHeader.tsx:54,416`、`F/pages/sitter/SitterKycSubmit.tsx:163,224` | `T/trust/KycSubmitIntegrationTest.java:21` submitSuccess | 符合 |
| PRD-017 | AC-1.2 | `@Idempotent` + `IdempotencyService.claim` / `complete`（同交易） | `T/trust/KycSubmitIdempotencyIntegrationTest.java:22,38,49,81,97` | 符合 |
| PRD-017 | AC-1.3 | 預檢 `KycSubmissionService` submit（claim 後、上傳前）；鎖內重驗 applyInTx；23505 `ux_kyc_records_open_pending` → 409 | `T/trust/KycSubmitConcurrencyIntegrationTest.java:24,38,83`（latch：A 停在上傳後） | 符合 |
| PRD-017 | AC-1.4 | applyInTx 舊紀錄 `superseded_at`、payload `supersededRecordId`；`F/pages/sitter/SitterKycSubmit.tsx:169` | `T/trust/KycSubmitIntegrationTest.java:46` | 符合 |
| PRD-017 | AC-1.5 | `B/application/service/trust/KycFileInspector.java:46-80`（大小 → 格式、magic bytes、不採信宣告）；物件鍵副檔名 / Content-Type 由判定格式決定 | `T/trust/KycFileInspectorTest.java:39,58,74`；`KycSubmitIntegrationTest.java:64,94,111` | 符合 |
| PRD-017 | AC-1.6 | 上傳失敗同步刪除、交易失敗交易外刪除（KycSubmissionService submit / deleteQuietly） | `T/trust/KycSubmitFailureIntegrationTest.java:19,32,43` | 符合 |
| PRD-017 | AC-1.7 | K9 `B/application/service/trust/KycQueryService.java:97-106`；`F/components/layout/kycBanner.ts`；不檢查角色 / 方案 | `T/trust/KycSummaryIntegrationTest.java:25,52`；`KycBookabilityIntegrationTest.java:56`（UNVERIFIED 存方案 2xx） | 符合 |
| PRD-017 | AC-1.8 | `@PreAuthorize("hasRole('SITTER')")`、無 `@RequirePlan`；`isActiveSitter` → 404 | `T/trust/KycAccessControlIntegrationTest.java:36`；`KycSubmitIntegrationTest.java:120` | 符合 |
| PRD-017 | AC-2.1 | `KycQueryService.java:109-138`（latest_record_id + PENDING_REVIEW + 未註銷、submitted_at ASC, id ASC、3 次查詢）；`F/pages/admin/AdminKycList.tsx:40-110` | `T/trust/KycAdminReviewIntegrationTest.java:22` | 符合 |
| PRD-017 | AC-2.2 | `B/application/service/trust/KycReviewService.java:56-73,108-120`；`KycNotifier.java:30` | `KycAdminReviewIntegrationTest.java:52`；`KycBookabilityIntegrationTest.java:32`（真 E31） | 符合 |
| PRD-017 | AC-2.3 | `KycReviewService.java:75-94`；`KycReasonParser.java:18-31`（strip、code point、max） | `KycAdminReviewIntegrationTest.java:74` | 符合 |
| PRD-017 | AC-2.4 | `B/application/service/trust/SitterSuspensionService.java:56-88`；`OrderQueryService.findOwnerIdsWithUnfinishedOrders`；`TransitionalSubscriptionQuery`（停權來源改 standing） | `T/trust/SitterSuspensionIntegrationTest.java:24`（真 E31 / E1 / E6 / F3、去重、COMPLETED 不通知、visibility 不變）、`:74`、`:135` | 符合 |
| PRD-017 | AC-2.5 | `SitterSuspensionService.java:90-110`（清空 suspend_*、原因只進稽核、只通知保母） | `SitterSuspensionIntegrationTest.java:88`；`KycBookabilityIntegrationTest.java:45` | 符合 |
| PRD-017 | AC-2.6 | 鎖內重驗 → 409 `currentStatus`；前端 `F/pages/admin/AdminKycDetail.tsx:134-137` 依 `currentStatus` 視為完成 | `KycAdminReviewIntegrationTest.java:99`；`SitterSuspensionIntegrationTest.java:115` | 符合 |
| PRD-017 | AC-2.7 | `B/application/service/trust/KycStandingLock.java:37-54`（lock_timeout 3s、ON CONFLICT、FOR UPDATE、refresh） | `T/trust/KycAdminConcurrencyIntegrationTest.java:44,58,71,98` | 符合 |
| PRD-017 | AC-2.8 | `KycAuditWriter`（MANDATORY）、`KycNotifier`（MANDATORY）同交易 | `T/trust/KycAuditAtomicityIntegrationTest.java:23,40,54`；`KycNotificationIntegrationTest.java:24` | 符合 |
| PRD-017 | AC-3.1 | `MediaStorageService.uploadPrivateIfAbsent`；鍵 `kyc/{sitterId}/{recordId}/...`（`KycSubmissionService.objectKey`） | SD 指定 E2E KY-40 + MAN（尚未寫，屬 /e2e-write） | 符合 |
| PRD-017 | AC-3.2 | `KycQueryService.java:154-185`（TTL `PT5M`、判定格式 + inline；舊資料 octet-stream + attachment）；`B/infrastructure/storage/GcsMediaStorageServiceImpl.java` generateSignedUrl（disposition 參數） | `T/trust/KycSignedUrlIntegrationTest.java:20,58,78` | 符合 |
| PRD-017 | AC-3.3 | K2 無任何 id 參數（`SitterKycController.java:46`） | `KycAccessControlIntegrationTest.java:57` | 符合 |
| PRD-017 | AC-3.4 | `AdminKycController` 類別層 `hasRole('ADMIN')`；404 判斷 | `KycAccessControlIntegrationTest.java:71,113,139` | 符合 |
| PRD-017 | AC-3.5 | `KycQueryService.java:172-185`（任一失敗 → `StorageUnavailableException`，整筆不回） | `KycSignedUrlIntegrationTest.java:46` | 符合 |
| PRD-017 | AC-3.6 | `B/application/service/trust/KycFileRetentionJob.java:57-166`（先刪 GCS、SKIP LOCKED 短交易、共用舊鍵保留） | `T/trust/KycFileRetentionCronIntegrationTest.java:48,74,106,128` | 符合 |
| PRD-017 | AC-3.7 | `KycAccountLifecycleImpl.java:25-31`；`AuthService.closeAccount`（deactivate 與 KT3 共用、同交易呼叫 hook）；KC1 `ACCOUNT_CLOSED` | `KycFileRetentionCronIntegrationTest.java:92`；`KycTestDataEndpointsIntegrationTest.java:62` | 符合 |

### PRD-018（SD-SUPPLY，23 條）

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-018 | AC-1.1 | `B/application/service/supply/PublicProfileCommandService.java:46-70`；`PublicProfileChildStore.java:25-40`（整組刪除重建） | `T/supply/PublicProfileEditIntegrationTest.java` 整筆覆寫、缺鍵 vs null 兩案 | 符合 |
| PRD-018 | AC-1.2 | `B/application/service/supply/ProfileSaveRequestParser.java:38-128`；`TagDedupKey.java:16-26`；`TaiwanDistrictCatalog` | `PublicProfileEditIntegrationTest`（上限邊界）；`T/supply/TagDedupKeyTest.java`；`TaiwanDistrictCatalogTest.java` | 符合 |
| PRD-018 | AC-1.3 | `B/application/service/supply/SitterAvatarService.java:58-109`（只讀檔頭、先格式後大小、交易外上傳）；`MediaInspector.inspectHeader` | `T/supply/SitterAvatarIntegrationTest.java` 大小邊界 / 檔頭判定 / 容器上限 | 測試不足（容器上限只以反射呼叫 handler，見 #12） |
| PRD-018 | AC-1.4 | `SitterAvatarService.java:86-104`（GCS 失敗 503、交易 B 失敗刪新物件） | `SitterAvatarIntegrationTest.java:79-112`（只測鎖逾時 → 409 分支） | 測試不足（500 分支未測，見 #11） |
| PRD-018 | AC-1.5 | `B/application/service/supply/SupplyLockPolicy.java:23-27`（locked OR suspended）；SP2 第 62 行、SP4 第 86 行、SP3 第 78 行 | `PublicProfileEditIntegrationTest`「鎖定與停權」案例 | 符合 |
| PRD-018 | AC-1.6 | `SitterPublicProfileController` 類別層 `hasRole('SITTER')`；`requireSitter`（`PublicProfileCommandService.java:93-99`），404 不建列 | `T/supply/SupplyIdentityFromTokenSecurityTest.java`（真 filter chain） | 符合 |
| PRD-018 | AC-1.7 | `PublicProfileCommandService.java:74-91`；DB `ck_spp_public_needs_name` | `PublicProfileEditIntegrationTest`「預設隱藏與切換」（真打 E6） | 符合 |
| PRD-018 | AC-1.8 | `SitterAvatarService.java:105-107`（提交後刪舊，失敗 WARN）；`AvatarOrphanCleanupJob.java:46-87` | `SitterAvatarIntegrationTest`「更換頭像」；`T/supply/AvatarOrphanCleanupIntegrationTest.java` | 符合 |
| PRD-018 | AC-2.1 | `B/application/service/supply/PublicProfileViewService.java:28-40`；`PublicProfileViews.FullPublicProfileView` | `T/supply/PublicProfileViewIntegrationTest.java` | 符合 |
| PRD-018 | AC-2.2 | `PublicProfileViewService.java:34-36`（`LimitedPublicProfileView` 兩鍵） | 同上 | 符合 |
| PRD-018 | AC-2.3 | 同上，三成因同一路徑 | 同上（逐鍵相同、BASIC / PRO 門禁失效） | 符合 |
| PRD-018 | AC-2.4 | `TokenContext.tryGetUserId()` 為檢視者，SELF 由 BookingRules 先判 | 同上（不論 currentRole、viewerId 被忽略） | 符合 |
| PRD-018 | AC-2.5 | `PublicProfileViewService.java:29-31`（`sitterExists` = `isActiveSitter`） | 同上（不存在 / 已註銷 / 只有 OWNER） | 符合 |
| PRD-018 | AC-2.6 | SP5 → `SitterBookabilityQueryImpl.java:24-26`；E31 `B/application/service/order/BookingContextService.java:32-33` 直接呼叫 `BookingRules.evaluate`（同一判斷，見 #10） | 同上（五組資料兩端點比對） | 符合 |
| PRD-018 | AC-2.7 | `F/components/ui/ClampedText.tsx`（5 行、ResizeObserver、`-toggle`、aria-expanded）；`F/components/orders/BookingSitterCard.tsx:180` | `F/components/ui/ClampedText.test.tsx`（Vitest）；PM-08 / PM-09 屬 /e2e-write | 符合 |
| PRD-018 | AC-3.1 | `B/application/service/supply/KeywordNormalizer.java:17-43`（NFKC、空白、P / S、Cf、Mn、ASCII 小寫）；`ForbiddenKeywordMatcher.java:64-77`（正規化後空跳過 + WARN） | `T/supply/KeywordNormalizerTest.java`；`ForbiddenKeywordMatchIntegrationTest.java` | 符合 |
| PRD-018 | AC-3.2 | `PublicProfileCommandService.java:49-61`（displayName → bio → rawTags，index = 請求位置；區域不檢查；儲存不正規化） | `ForbiddenKeywordMatchIntegrationTest` | 符合 |
| PRD-018 | AC-3.3 | `ForbiddenKeywordMatcher.java:35-62`（indexOf 子字串） | 同上 | 符合 |
| PRD-018 | AC-3.4 | 每次 SP2 即時讀詞庫、無快取 | 同上 | 符合 |
| PRD-018 | AC-3.5 | `B/application/service/supply/ForbiddenKeywordService.java:69-99`（strip、20、NORMALIZED_EMPTY、advisory 7002、正規化重複 409） | `T/supply/ForbiddenKeywordAdminIntegrationTest.java`（含兩執行緒併發） | 符合 |
| PRD-018 | AC-3.6 | `ForbiddenKeywordService.java:46-65,103-112`；Controller 無 PUT / PATCH | 同上 | 符合 |
| PRD-018 | AC-3.7 | `AdminForbiddenKeywordController` 類別層 `hasRole('ADMIN')` | `SupplyIdentityFromTokenSecurityTest` | 符合 |
| PRD-018 | AC-3.8 | `ForbiddenKeywordAuditWriter`（MANDATORY、append-only） | `ForbiddenKeywordAdminIntegrationTest`（寫稽核後注入失敗 → 詞與稽核 0 列） | 符合 |

**合計：46 條 AC，44 符合、2 測試不足（實作皆符合）、0 偏離、0 未實作。**

## SD 一致性逐項檢查（摘要）

| 項目 | 結果 | 依據 |
|------|------|------|
| 遷移 | `_10`、`_20` 在 `db/migration`；`_21` 在 `db/pending/*.sql.next`（不在 Flyway 路徑）；`_30` 未建立；舊遷移未修改；DDL 與 SD §5.1 / SUPPLY §5.1 逐字一致；B1–B4 回填、`ux_kyc_records_open_pending` 先建後刪舊索引；`db/ops/kyc_standings_resync.sql` 存在 | SD-TRUST §5.1 / §5.1.1、SD-SUPPLY §5.1 / §5.2 |
| 判斷順序（baseline §3.7） | K1：404 → 400（key → idCardFront → selfie）→ claim → 預檢 409 → 422（逐檔大小 → 格式）→ 503 → 交易；K5–K8：404 → 400 → 鎖 → 409；SP2：404 → 400 → 422 → 403 → 鎖；SP3：404 → 400 → 422 格式 → 422 大小 → 403 → 503；SP4：鎖後 422 → 403 | `KycSubmissionService` submit、`KycReviewService.java:56-103`、`SitterSuspensionService.java:56-61`、`PublicProfileCommandService.java:46-91`、`SitterAvatarService.java:58-92` |
| 列鎖 | `kyc_standings` FOR UPDATE、`sitter_public_profiles` FOR NO KEY UPDATE，皆 `SET LOCAL lock_timeout='3s'` + ON CONFLICT；55P03 → ORDER_BUSY | `KycStandingLock.java:37-54`、`PublicProfileRowLocker.java:34-52` |
| `@Version` | `KycStanding`、`SitterPublicProfile` 繼承 `VersionedEntity`；`KycRecord` 繼承 `AuditedEntity` | domain/model/trust、supply |
| 稽核同交易 | KYC 與敏感詞稽核皆 MANDATORY、append-only Repository | `KycAuditLogRepository`、`ForbiddenKeywordAuditRepository` |
| 通知 | 保母 4 種 mandatory / ACCOUNT_AUTH / `/sitter/kyc`；飼主 ORDER_AFFAIR / 非 mandatory / `/owner/orders`、不含原因、DN-1 取名 | `KycNotifier.java:29-63`、`NotificationTemplates.java:73-80` |
| 簽名網址 | TTL PT5M、inline / attachment、交易外、每次即時簽 | `KycQueryService.java:154-185`、`KycSettings.java:19-20` |
| 頭像 | 公開 bucket、鍵 `avatars/{sitterId}/{uploadId}.{jpg或png}`、不設 per-object ACL、SC1 generation 前置條件刪除 | `SitterAvatarService.java:85`、`GcsPublicObjectStorage` put / delete |
| 前端頭像 | 原檔先判格式與 2 MB，再一律 JPEG 0.9、長邊 1024、白底 | `F/utils/imageReencode.ts` AVATAR_OPTIONS、`F/pages/sitter/SitterProfileSettings.tsx:270-302` |
| 前端 KYC 選檔 | 檔頭判定 → 維持格式重編碼（4096）→ 重編碼後 ≤ 5,242,880 | `F/utils/imageFormat.ts` prepareKycFile |
| 舊端點 | `/api/sitter/kyc` 本身無映射；舊路徑一律 404 / 401 | `KycAccessControlIntegrationTest.java:113` |
| 匿名白名單 | `GET /api/sitters/*/profile`、`/local-media/public/**`（LOCAL_ONLY） | `B/infrastructure/security/AnonymousEndpoints.java` |
| 排程 | KC1 `42 3`、KC2 `43 4`、SC1 `58 4`（LocalCronSimulator 同步） | `B/infrastructure/cron/LocalCronSimulator.java` |
| 測試支援 | KT1–KT3、ST1 / ST2、`sitter-setup`（standing / forceVisibility / publicDisplayName）、cleanup（KYC 與公開檔案在刪 users 之前、交易外刪物件、外部稽核引用者跳過） | `KycTestDataService`、`KycTestSupport`、`E2eJourneyDataCleanupService` |
| 預約頁 403 | `SUBSCRIPTION_LOCKED` 保留已選內容、重抓 E31 與 SP5 | `F/pages/client/PublicBookingPage.tsx:275-280` |
| 跨模組邊界 | `kyc_*` / supply Repository 與兩個 TestSupport 只准本模組 / 指定呼叫者（ArchUnit 通過） | `T/architecture/TrustModuleBoundaryArchTest.java` |
| 全域規則 | 新程式無 `LocalDateTime.now()`；時間 `OffsetDateTime` / TIMESTAMPTZ；log 不含簽名網址、只記物件鍵 / id | grep 結果、`LogRedactionIntegrationTest` |

## 已回報偏差的評估

| # | 偏差 | 判定 | 理由 |
|---|------|------|------|
| D1 | `FavoriteSitterDto` 拿掉 `tags` | 接受，但列 #9 | 舊標籤來源 `sitter_tags` 將於 `_21` 刪除，`PublicProfileQuery` 沒有標籤批次方法；SD-SUPPLY §8.4 未要求保留。附帶問題：同一方法自組 DN-1 退回（見 #9） |
| D2 | E31 仍直接呼叫 `BookingRules` | 接受，列 #10（建議） | E31 需要 `Gate.gatekeeper()` 過濾方案，`SitterBookabilityQueryImpl` 包的是同一個 `BookingRules.evaluate(..., planPolicy.status(...))`，沒有第二份判斷；AC-2.6 測試五組資料比對通過。但 SD-ORDER §2.4.1 第 398 行字面寫「E31 改為呼叫本介面」 |
| D3 | K1 每檔逾時以 `Future.get(10s)` 實作 | 接受 | 符合 SD-TRUST §6.4 / §8.3 `upload-timeout=PT10S`。已知代價：逾時後背景上傳可能晚於 `deleteQuietly` 完成而留下孤兒，由 KC2（24 小時門檻）清除，屬 SD 已涵蓋情境 |
| D4 | 子表 23505 → 500 但沒有 ERROR log | 列 #4（建議） | SD-SUPPLY §6.4 明寫「500 `INTERNAL_ERROR` + ERROR log」；`AbstractModuleExceptionHandler.java:53-58` 命中 mapping 時直接 return，不記 log |
| D5 | 飼主通知退回文案有空白（「您預約的保母 目前暫停…」） | 接受 | SD-TRUST §7.2 字面是把「保母 {顯示名稱}」整段換成「您預約的保母」，後面的空白本來就在範本內；`SitterSuspensionIntegrationTest.java:155` 已鎖定此字面。要去掉空白需先改 SD |
| D6 | `KycStandingLockNotHeldException` 未使用 | 接受，列 #14（建議） | `KycStandingLock.lock` 以 `Propagation.MANDATORY` 擋未持交易的呼叫（Spring 拋 `IllegalTransactionStateException` → 500），效果等同。死碼，刪掉類別或刪 SD §6.5 該列擇一 |
| D7 | 信用分數空白原因錯誤碼 `MSG_DATA_INVALID_INPUT` → `INVALID_PARAMETER` | 列 #6（建議） | SD-TRUST §8.5 M2 / M3 / M12 要求「行為不變」。前端與 E2E 沒有依賴此碼（grep 無結果），影響小 |
| D8 | REJECTED 徽章「未通過」vs SD-FRONTEND-SPEC §6.4「被駁回」 | 程式接受；文件列 #3 | PRD-017 BR-14 與 SD-TRUST §9.2 都是「未通過」，程式對。SD-FRONTEND-SPEC.md:272 在 2026-12-10 修訂時仍寫「被駁回」，屬文件落後 |
| D9 | ADMIN 原因欄空白錯誤要 touch 後才顯示 | 列 #7（建議，設計問題） | SD-TRUST §9.2 寫「strip 後為空…立即顯示」。目前 `AdminKycDetail.tsx:116-120` 超長時立即顯示，空白要 touch 後才顯示，按鈕則一律停用。這比較符合一般 UX，建議改 SD 而不是改程式 |
| D10 | 角色不符直接開頁 → 轉址 `/demo`，不顯示頁內訊息 | 接受，列 #8（設計問題） | 這是全站既有的 `F/components/auth/RequireRole.tsx:14-16` 行為；頁內文案（「請切換至保母身分」/「無權限」）仍用在 API 回 `ROLE_MISMATCH` 時（TS-018 PM-06 走這條）。SD §9.1 的「無權限」欄應改寫成與全站路由守衛一致 |
| D11 | `admin-keyword-dialog-delete-confirm` 放在確認按鈕上 | 接受 | TS-018 KW-18「於 `admin-keyword-dialog-delete-confirm` 確認」是點擊動作，testid 放在按鈕上才可直接點；`F/pages/admin/AdminForbiddenKeywords.tsx:274` |

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 阻擋 | 偏離設計 | `.github/workflows/deploy.yml:95`；`backend/src/main/resources/application-prod.yml:32-34`；`B/infrastructure/storage/GcsPublicObjectStorage.java:31-35` | SD-SUPPLY §8.1 / §8.2 SD-3：prod 必須有環境變數 `APP_SUPPLY_AVATAR_BUCKET`（未設 → 啟動失敗） | `deploy.yml` 用 `--set-env-vars` 整組覆寫 Cloud Run 環境變數，清單裡沒有 `APP_SUPPLY_AVATAR_BUCKET`；`@Value("${app.supply.avatar-bucket}")` 解析不到 → prod 新 revision 起不來。就算手動在 Cloud Run 加上，下一次 deploy 也會被洗掉 | 在 `deploy.yml` 的 `--set-env-vars` 加 `APP_SUPPLY_AVATAR_BUCKET=${{ vars.SUPPLY_AVATAR_BUCKET }}`（或固定值），並在部署前建好 SD-1 公開 bucket（雲端變更需使用者同意）。修這項之前不可觸發部署 |
| 2 | 重要 | 偏離設計 | `frontend/e2e/journeys/trust-gating-boundary.spec.ts:62,109,159,171,193,197,228`；`frontend/e2e/journeys/sitter-onboarding.spec.ts:39,69,145,153,165,175,255` | SD-TRUST §8.5 M23、SD-SUPPLY R-8c：這兩支 journey spec 依 TS-JOURNEY-05 / 01（已於 2026-12-10 修訂）重寫 | 仍呼叫已刪除的 `/api/sitter/kyc/status`、`PUT/GET /api/sitter/kyc/open`、`GET /api/sitter/profile/{id}`、`isVisible`；部署後 `/e2e-cycle ci` 必紅 | 進 /e2e-write 依 TS-JOURNEY-05 / TS-JOURNEY-01 重寫；在重寫前不要跑 ship 的 CI E2E |
| 3 | 重要 | 文件落後 | `docs/sd/SD-FRONTEND-SPEC.md:272-273` | PRD-017 BR-14、SD-TRUST §9.2：`REJECTED` 徽章「未通過」，ADMIN 用同一組 | 規格表仍寫「被駁回」（2026-12-10 修訂同一列時沒有改）；程式 `F/components/ui/statusLabels.ts:74` 是「未通過」 | 改 SD-FRONTEND-SPEC §6.4 兩列為「未通過」（`kyc_records.status` 的 REJECTED 若管理端仍要另一組字，需另外寫明） |
| 4 | 建議 | 偏離設計 | `B/application/exception/AbstractModuleExceptionHandler.java:53-58`；`B/interfaces/advice/SupplyExceptionHandler.java:33-37` | SD-SUPPLY §6.4：`ux_spt_order` / `ux_spsa_order` / `ux_spsa_area` / `ux_spp_avatar_key` 23505 → 500 + ERROR log | 回 500，但命中 mapping 時直接 return、不記 log（程式錯誤會無聲） | 在 `SupplyExceptionHandler` 覆寫或在基底 mapped 分支，對 status 5xx 的 mapping 補 `log.error(describe(c))` |
| 5 | 建議 | 偏離設計 | `B/application/service/FavoriteSitterService.java:134`；`F/pages/client/FavoriteSitters.tsx:274` | SD-SUPPLY §2.3 DN-1：完整退回只有一份實作（`UserDisplayQuery.sitterDisplayNames`），呼叫端不得自組 | 自組 `card.displayName → sitter.getFullName()`，而且帳號名稱沒有 strip / 空白判斷；另外 DTO 拿掉 `tags` 後前端還留著 `f.tags` 分支（死碼） | 名稱改呼叫 `UserDisplayQuery.sitterDisplayNames(ids)`（1 次批次），退回邏輯集中；刪掉前端 `tags` 顯示與 `favoriteApi.ts:7` 型別 |
| 6 | 建議 | 偏離設計 | `B/application/service/LegacyTrustScoreService.java:42` | SD-TRUST §8.5 M2 / M3 / M12：信用分數兩支端點搬家、「行為不變」 | 空白原因錯誤碼由 `MSG_DATA_INVALID_INPUT` 變 `INVALID_PARAMETER` | 恢復原碼，或在 SD-TRUST M12 註明此碼調整（目前沒有呼叫端依賴） |
| 7 | 建議 | 設計問題 | `F/pages/admin/AdminKycDetail.tsx:116-120` | SD-TRUST §9.2：原因 strip 後為空或超長時「立即顯示」`*-reason-error` 並停用按鈕 | 超長立即顯示；空白只在 touch 後顯示；按鈕一律停用 | 建議改 SD 為「空白於輸入過後顯示、按鈕一律停用」（現行 UX 較合理）；若維持 SD 字面就把 `touched` 條件拿掉 |
| 8 | 建議 | 設計問題 | `F/components/auth/RequireRole.tsx:14-16`；SD-TRUST §9.1、SD-SUPPLY §9.1「無權限」欄 | 非 SITTER 開 `/sitter/kyc`、`/sitter/profile-settings` 顯示「請切換至保母身分」；非 ADMIN 開 `/admin/forbidden-keywords` 顯示「無權限」 | 全站路由守衛直接轉址 `/demo`；頁內文案只在 API 回 `ROLE_MISMATCH` 時出現 | 改兩份 SD §9.1：直接開頁依全站 `RequireRole` 轉址，頁內文案只對 API 403 |
| 9 | 建議 | 多做 | `B/application/dto/FavoriteSitterDto.java`（移除 `tags`） | SD-SUPPLY §8.4 只寫 hidden / 名稱 / 頭像 / KYC 的改寫，沒有寫移除欄位 | 回應少了 `tags`（我的最愛畫面不再顯示標籤） | 由使用者決定：接受（PRD-019 增補時再定）並在 SD-SUPPLY §8.4 補一句，或替 `PublicProfileQuery.findCards` 加標籤 |
| 10 | 建議 | 偏離設計 | `B/application/service/order/BookingContextService.java:32-33` | SD-ORDER §2.4.1（第 398 行）：E31 改為呼叫 `SitterBookabilityQuery` 取 bookability | E31 直接呼叫 `bookingRules.evaluate(sitterId, viewerId, planPolicy.status(sitterId))`；實作與 `SitterBookabilityQueryImpl.java:25` 相同 | 二擇一：讓 `SitterBookabilityQuery` 回傳 `Gate`（E31 也用它），或在 SD-ORDER 註明「E31 需 gatekeeper，直接用 BookingRules，同一判斷」 |
| 11 | 建議 | 測試不足 | `T/supply/SitterAvatarIntegrationTest.java:79-112` | SD-SUPPLY AC-1.4 / §10.1：交易 B 非預期失敗 → 500 `INTERNAL_ERROR`、新物件已刪 | 只測了列鎖逾時 → 409 `ORDER_BUSY` 分支；500 分支沒測 | 加一案：以 spy 讓 `getOrCreateForUpdate` 或 flush 拋 `RuntimeException` → 斷言 500、新物件不存在、參照不變 |
| 12 | 建議 | 測試不足 | `T/supply/SitterAvatarIntegrationTest.java:66-75` | SD-SUPPLY §10.1：20,971,521 bytes → 400；兩個 part 各 11 MB（請求 > 21 MB）→ 400 | 只讀設定值並以反射直接呼叫 `GlobalExceptionHandler.handleMultipart`，沒有走真實 multipart 解析 | 用 MockMvc multipart（或 Testcontainers + RestTemplate）實送超限請求，斷言 400 `VALIDATION_FAILED` |
| 13 | 建議 | 測試不足 | `frontend/e2e/sitter-profile.spec.ts`（刪除 265 行）；TS-018 / TS-017 mock spec | SD-SUPPLY §10.1 E2E 列、SD-TRUST §10.1 E2E KY / KYU | 舊公開檔案 mock spec 刪除，TS-018 PE / PM / KW、TS-017 KYU 系列尚未寫；AC-2.7 實際行數（PM-08 / 09）、AC-3.1 真 GCS（KY-40）目前沒有自動化 | 屬 /e2e-write 階段，ship 前補齊 |
| 14 | 建議 | 多做 | `B/application/exception/KycStandingLockNotHeldException.java` | SD-TRUST §6.5 列出此例外 → 500 | 類別存在但無任何引用（MANDATORY 傳播已達到同效果） | 刪類別並刪 SD §6.5 該列，或在 `KycStandingLock` 取鎖前檢查 `TransactionSynchronizationManager.isActualTransactionActive()` 時使用 |

附註（不列問題）：
- `KycMigrationIntegrationTest.java:184` 只跑 `_10 → _20`，SD-TRUST §10.1 要求含 `_21`、`_30` 的全鏈；`_30` 依設計第二次發布才建立，屆時必須補上「空 DB 依版號跑 `_10 → _20 → _21 → _30`」與「`is_open` 已不存在時 contract 不失敗」兩案。`SupplyMigrationIntegrationTest` 已驗 `_21`（pending）可套用。
- 本機跑後端測試需 JDK 21（預設 JDK 17 會 `UnsupportedClassVersionError`）。

## 問題統計

| 分類 | 數量 | 項目 |
|------|------|------|
| 偏離設計 | 6 | #1、#2、#4、#5、#6、#10 |
| 多做 | 2 | #9、#14 |
| 設計問題 | 2 | #7、#8 |
| 測試不足 | 3 | #11、#12、#13 |
| 全域違反 | 0 | — |
| 文件落後 | 1 | #3 |

| 嚴重度 | 數量 |
|--------|------|
| 阻擋 | 1（#1） |
| 重要 | 2（#2、#3） |
| 建議 | 11 |
