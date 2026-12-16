# 實作審查：SD-NOTIFY（2026-12-15，BASE fc95a4e → HEAD d227b39）

結論：需修正（程式碼本身符合設計；阻擋項是 SD §10.4 列為必改的現有 E2E 全未改，另有跨 SD 文件落後）

依據：`docs/sd/SD-NOTIFY.md`（Approved）、`docs/sa/fr/PRD-014-notification-center.md`（24 AC）、`docs/test-scenario/TS-014-notification-center.md`、SD-GLOBAL-SPEC、SD-FRONTEND-SPEC。範圍：`git diff fc95a4e..HEAD`（b4f54e2 後端、3d8f334 前端、d227b39 TS 文件），工作樹乾淨。

實跑驗證：
- 後端：`JAVA_HOME=openjdk@21 mvn -q test -Dtest='com.petsitter.notify.*Test,com.petsitter.application.service.notify.*Test,NotifyArchTest,InternalCronSecurityTest,EmailServiceModeTest,KycNotificationIntegrationTest,NotificationEmailDispatchScopeIntegrationTest,SitterSuspensionIntegrationTest'` → EXIT 0，各類 0 failure / 0 error。注意：本機預設 JDK 17 會因 class file 65 直接 fork 失敗，必須指定 JDK 21。
- 前端：`npx vitest run roleRouteGuard.test.tsx components/notifications NotificationGroupsPage.test.tsx` → 4 檔 38 測試通過。

已核准、不列缺陷：前端 6 項（圓點掛在切到另一角色的按鈕、NA4 `retry:false`、全部已讀 0 未讀不停用、點已讀通知仍呼叫 NA5、偏好 / 帳號設定入口在 `/demo`、NA4 舊格式當 0）；後端 `InvalidNotificationException` → 500、NT2 400 規則、`ScriptSplitAccess`、IT 用 `FakeResendGateway` HTTP server。SD-FRONTEND-SPEC / GLOBAL §4.4 / SD-NOTIFY §9 的 testid 補文件由另一 agent 處理，不列。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-014 | AC-1.1 | `NotificationService.java:43-93`（MANDATORY、PK 讀範本、比對、INSERT）；`BookingOrchestrator.java:297` | `NotificationEnqueueIntegrationTest.java:44,60,73`；`NotificationServiceTest`（無交易） | 符合 |
| PRD-014 | AC-1.2 | `NotificationService.java:64-71,95-99`；`OrderCronItemProcessor.java:105,126`；`OrderCancelService.java:65` | `NotificationEnqueueIntegrationTest.java:108,120,138` | 符合 |
| PRD-014 | AC-1.3 | `NotificationEmailRenderer.java:39-57`；`EmailService.java:86-118`（Idempotency-Key）；`NotificationEmailDispatcher.java:199-201` | `NotificationEmailDispatchIntegrationTest.java:35`；`NotificationEmailRendererTest.java:14,22,31` | 符合（IT 測試小缺口，見 #3） |
| PRD-014 | AC-1.4 | `NotificationEmailDispatcher.java:205-278`（429/408 Retry-After、上限 1h、5xx 退避、5 次 FAILED） | `NotificationEmailDispatchIntegrationTest.java:71,103,117,130,158` | 符合 |
| PRD-014 | AC-1.5 | `NotificationEmailDispatcher.java:231-236`（409 與其他 4xx → FAILED、attempts+1、`HTTP {code}`、409 WARN） | `NotificationEmailDispatchIntegrationTest.java:192` | 符合 |
| PRD-014 | AC-1.6 | `NotificationEmailDispatcher.java:146-150`（CTE + `FOR UPDATE OF n SKIP LOCKED` + 租約）、`:271-298`（token 條件寫回）；`InternalNotifyCronController.java:18-42` | `NotificationDispatchConcurrencyIntegrationTest.java:24,56`；`InternalCronSecurityTest.java:62` | 符合 |
| PRD-014 | AC-1.7 | `NotificationEmailDispatcher.java:97-112`（範圍檢查先於寫入；orderId 雙方皆測試帳號）、`:133-141`（排程排除測試資料，NOT EXISTS 子查詢）、`:190`（D6） | `NotificationEmailDispatchScopeIntegrationTest.java:26,38,47,71` | 符合 |
| PRD-014 | AC-1.8 | `NotificationService.java:65-66`（D7）；`NotificationEmailDispatcher.java:186-188`（D8，先於 D6）；`NotificationCenterService.java:83-85,200-205` | `NotificationEnqueueIntegrationTest.java:162`；`NotificationEmailDispatchIntegrationTest.java:270`；`NotificationCenterIntegrationTest.java:112` | 符合 |
| PRD-014 | AC-2.1 | `NotificationController.java:24-72`（無 role 參數、`CurrentActor.currentRole()`）；`NotificationCenterService.java:136-138` | `NotificationCenterIntegrationTest.java:79` | 符合 |
| PRD-014 | AC-2.2 | `NotificationCenterService.java:48-88`；`KycNotifier.java:50-53`（N-40 subject = 保母、無訂單） | `NotificationCenterIntegrationTest.java:92,121` | 符合 |
| PRD-014 | AC-2.3 | `NotificationCenterService.java:92-110`（不寫已讀）；`NotificationDetailPage.tsx:122-123,158-170` | `NotificationCenterIntegrationTest.java:139` | 符合 |
| PRD-014 | AC-2.4 | `NotificationCenterService.java:139-150`（`WHERE is_read = false RETURNING`）；`resolveNotificationLink.ts:16-38`；`NotificationDetailPage.tsx:131-150` | `NotificationCenterIntegrationTest.java:167`；`resolveNotificationLink.test.ts:36-` ；`NotificationServiceTest`（linkPath 六向量） | 符合（測試小缺口，見 #5） |
| PRD-014 | AC-2.5 | `RoleRouteGuard.tsx:23-146`；`roleRouteGuardLogic.ts:19-36`；`routes.tsx:192`（RequireAuth > App > Guard > RequireRole；公開別名在外） | `roleRouteGuard.test.tsx:17-160`；E2E 待 TS-014 | 符合 |
| PRD-014 | AC-2.6 | `NotificationCenterService.java:114-124,155-160`；`BottomNav.tsx:14-57`；`badgeText.ts:5-8`；`DemoHome.tsx:266-335`（圓點） | `NotificationCenterIntegrationTest.java:183,197,207`；`NotificationBadge.test.tsx:27-55` | 符合 |
| PRD-014 | AC-2.7 | `NotificationCenterService.java:128-138`（404 → FORBIDDEN → ROLE_MISMATCH，§6.4）；類別層 `@PreAuthorize` | `NotificationSecurityIntegrationTest.java:42,58,72`（真 JWT filter chain） | 符合 |
| PRD-014 | AC-2.8 | `PageParams.of` 於 `NotificationController.java:36,43,52`；`NotificationRetentionService.java:36-59` | `NotificationCenterIntegrationTest.java:219,240`；`NotificationRetentionIntegrationTest.java:18,35,43` | 符合 |
| PRD-014 | AC-3.1 | `NotificationPreferenceService.java:33-39` | `NotificationPreferenceIntegrationTest.java:39` | 符合 |
| PRD-014 | AC-3.2 | `NotificationPreferenceService.java:43-59`（單句 upsert） | `NotificationPreferenceIntegrationTest.java:53` | 符合 |
| PRD-014 | AC-3.3 | `NotificationPreferenceValidator.java:36-42` | `NotificationPreferenceIntegrationTest.java:68` | 符合 |
| PRD-014 | AC-3.4 | `PaymentReviewService.java:168-169`（mandatory=true）；`PreferencesPage.tsx:26`（文案） | `NotificationEnqueueIntegrationTest.java:147` | 符合 |
| PRD-014 | AC-3.5 | NC1 不讀偏好（`NotificationEmailDispatcher.java:165-203`） | `NotificationPreferenceIntegrationTest.java:83` | 符合 |
| PRD-014 | AC-3.6 | `NotificationPreferenceService.java:33-35`（以 user_id 為鍵） | `NotificationPreferenceIntegrationTest.java:97` | 符合 |
| PRD-014 | AC-3.7 | `NotificationPreferenceValidator.java:19-44`；類別層 `@PreAuthorize`（`NotificationPreferenceController.java:22`） | `NotificationPreferenceIntegrationTest.java:108`；`NotificationSecurityIntegrationTest.java:42` | 符合 |
| PRD-014 | AC-3.8 | `V20261212_10__notify_expand.sql:68-75`（P1–P3）；`db/pending/V20261212_20__notify_contract.sql.next:34-37` | `NotificationMigrationIntegrationTest.java:117,255` | 符合 |

AC 符合：24 / 24（其中 AC-1.3、AC-2.4 有低嚴重度測試缺口）。

## 特別檢查項結果

| 項目 | 結論 | 證據 |
|------|------|------|
| §7.1 N-01~N-47 enqueue 改新簽名 | 全部改完；`new NotificationCommand(` 呼叫點只剩 9 處，皆帶 subjectUserId、category。舊 `createNotification` / `sendNotification` / `NotificationListener` / `MediaExpiryWarningEvent` 在 main 中 0 引用 | `OrderNotifier.java:44-49`（subject = 訂單另一方、ORDER_AFFAIR）；`FulfillNotifier.java:57-61`；`KycNotifier.java:50-58`；`CareNoteService.java:283`；`CareMediaService.java:138`；`ReferralService.java:143,149`；`TrustCircleService.java:84,105`；`MediaExpiryWarningBatchProcessor.java:30` |
| N-28 mandatory | 程式 true、範本 true | `AdminOrderService.java:321`；`V20261212_10__notify_expand.sql` 種子 `SUPPLEMENT_VOIDED_BY_ADMIN ... true`；`NotificationTemplateSeedTest` 斷言 |
| mandatory 清單一致 | 59 列種子的 mandatory 集合 = §7.3（N-03、N-10、N-11、N-12、N-14、N-28、N-35~N-39、N-41），呼叫端與範本不符會拋 `NotificationTemplateMismatchException` | `NotificationService.java:57-59` |
| 租約 / SKIP LOCKED | CTE 帶舊 token 判斷租約過期，`FOR UPDATE OF n SKIP LOCKED`；過期 = 一次逾時（`LEASE_EXPIRED`、本輪不寄） | `NotificationEmailDispatcher.java:146-150,168-171` |
| Resend 交易外 | 協調者無 `@Transactional`，搶單與寫回皆自動提交單句；`deliver` 在兩者之間 | `NotificationEmailDispatcher.java:40,78-94,200` |
| 重試分類 | 429 / 408 暫時（Retry-After 整數秒或 HTTP-date、負值 / 無法解析 → 退避、上限 `PT1H`）；429 本輪停止；409 與其他 4xx → FAILED；5xx / 逾時 / 網路 → 退避 `2^attempts` 分鐘；第 5 次 → FAILED；`email_last_error` 只存分類字串 | `NotificationEmailDispatcher.java:205-278` |
| 節流 / 預算 | 兩次呼叫開始時間 ≥ `min-interval`；每次呼叫前檢查剩餘預算 ≥ 請求逾時 + 間隔；`finally` 釋放本輪剩餘租約 | `NotificationEmailDispatcher.java:313-339,90-92` |
| SKIPPED_ACCOUNT_CLOSED | enqueue（D7）與 NC1 寄送前重驗（D8，先於 D6）皆有 | `NotificationService.java:65-66`；`NotificationEmailDispatcher.java:186-193` |
| 範圍參數只限測試帳號 | NC1 `recipientUserId` / `orderId`（雙方）、NC2 `recipientUserId`、NT1 / NT2（收件者與對象）/ NT3 皆以 `isTestAccount` 檢查，不符 404 且先於寫入 | `NotificationEmailDispatcher.java:97-112`；`NotificationRetentionService.java:37-39`；`NotifyTestDataService.java:49,119-122,155-158` |
| internal secret | 路徑在 `/api/internal/**`，由 `InternalSecretFilter` 處理；NC1 / NC2 無 / 錯 secret / 只帶 JWT 皆 403 且資料不變 | `InternalCronSecurityTest.java:62-78` |
| NA5 判定順序 | 404 → 403 FORBIDDEN（user_id 不符，不看角色）→ 403 ROLE_MISMATCH；他人 SITTER 通知以 OWNER token 回 FORBIDDEN，不洩漏收件角色 | `NotificationCenterService.java:128-138`；`NotificationSecurityIntegrationTest.java:58-84` |
| 遷移 `_10` | 只加表 / 欄 / 索引、放寬 CHECK；R1–R3、P1–P3 正確；59 列種子（E'' 換行） | `V20261212_10__notify_expand.sql:44-75` |
| `_20` 不被載入 | 位於 `db/pending/*.sql.next`，Flyway 預設只掃 `classpath:db/migration`（`application-local.yml:19` 亦同）；IT 以 ScriptUtils 讀 pending 檔執行 | `NotificationMigrationIntegrationTest.java:36` |
| NA1 無 N+1 | 通知表固定 4 句（群組頁、總數、DISTINCT ON 最新、平台）+ 名稱 1 次批次呼叫 + 註銷 1 次批次呼叫；與群組數無關。SITTER 模式 6 句、OWNER 模式 7 句（`sitterDisplayNames` 內部 2 句），確認無 N+1 | `NotificationCenterService.java:51-80,187-207`；`NotificationCenterIntegrationTest.java:254-263`（3 群組與 25 群組次數相同） |
| 前端 BR-25 守衛 | RequireAuth > App > RoleRouteGuard > RequireRole；只判 `/owner/`、`/sitter/`；ADMIN、無前綴、NA4 失敗 / 無 profile 不提示；載入中不渲染目標頁；取消導 `/{role}/notifications`；不呼叫 NA5 | `routes.tsx:192`；`roleRouteGuardLogic.ts:24-36`；`RoleRouteGuard.tsx:41-134` |
| `getSafeRedirectTarget` + `matchRoutes` | 舊路徑相容 → safe redirect → matchRoutes（葉節點須有 path）；已知路由由 `createRoutesFromElements(appRouteElements)` 產生 | `resolveNotificationLink.ts:16-38`；`routes.tsx:284-287` |
| 移除舊鈴鐺 / `?role=` | `frontend/src` 內 `header-bell`、`?role=`、`NotificationsPage` 0 引用；`/notifications` 改轉址 | `AppHeader.tsx`（-305 行）；`routes.tsx:149-152,276` |

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 高（阻擋 /ship） | 漏做 | `frontend/e2e/journeys/helpers.ts:1762,2112,2126`；`journeys/service-execution-and-completion.spec.ts:910-911`（J3-15，CI 必跑）；`journeys/sitter-kyc.spec.ts:1348-1349`；`ui-layout-contrast.spec.ts:864`；`notification-links.spec.ts`（全檔）；`support/mockSession.ts:85`；`seed-auto-login-scope.spec.ts:230` | §10.4「受本 SD 影響、必須改寫的 E2E」：helpers 改打 NT1、`linkUrl`→`linkPath`、`roleTarget`→`recipientRole`；`/notifications` 與 `{role}-notifications-item-*` 改新路由與 `notification-item-*`；mock 改 NA4 新格式與 NA1 | 7 個檔案在 diff 中完全未動。`GET /api/notifications` 已不映射（`NotificationSecurityIntegrationTest.java:88`），`awaitNotification` / `listMyNotifications` 等會 404，連帶 booking-to-payment、order-modification-negotiation、service-execution-and-completion、sitter-kyc、trust-gating-boundary 五條 journey 全壞 | 若排在 /e2e-write 處理也可，但必須在 /ship 前完成；helpers 改用 NT1 一處即可救回 5 條 journey 的呼叫方 |
| 2 | 中 | 文件落後 | `docs/sd/SD-ORDER.md:1914`（N-28 仍為 ✗）；`docs/sd/SD-TRUST.md:878`（仍寫 `field=body`）；SD-FULFILL 無 U-1~U-3 痕跡；`README.md:90`（NC2 排程表、無 NC1 列） | §13.3 O-1~O-8（O-1~O-4、O-7 須與 SD-NOTIFY 同批發布）、§13.4 U-1~U-3、§13.5 T-1~T-4、§8.4 N-D8 | 程式已照新契約改（`AdminOrderService.java:321` mandatory=true、`KycNotifier.java:50` 帶 sitterId、`NotificationTestSupport.java:37` `emailPreferences.{類別}`），但三份 SD 與 README 未同步（不在另一 agent 處理範圍內） | 補 SD-ORDER §7.2 / §2.3.3 / §8.1 C11 / §10.4、SD-FULFILL §7.2、SD-TRUST §7.2 / §10.2 / §14、README 排程表（核准後修訂，狀態不動） |
| 3 | 低 | 測試不足 | `NotificationEmailDispatchIntegrationTest.java:37` | §1.1 AC-1.3 測試欄（審查 R2-S9）：CR / LF 放在名稱**中間**（例 img 字串 + CR / LF + `B`），放尾端會被 `NotificationParams` strip 掉，驗不到主旨淨化 | IT 名稱為 `"<img src=x onerror=alert(1)>\r\n"`（尾端），strip 後 CR / LF 已不存在，`doesNotContain("\r")` 必過；中間 CR / LF 只在單元測 `NotificationEmailRendererTest.java:22` 驗到 | IT 改為 `"<img src=x onerror=alert(1)>\r\nB"` 並斷言主旨含 `> B` |
| 4 | 低 | 測試不足 | `backend/src/test/java/com/petsitter/architecture/NotifyArchTest.java:39,48,70` | §2.4.3 / §10.2：`NotificationQueryForTest` 只准 `interfaces/controller/**/test` 與 test-data Service 依賴（ArchUnit） | 只有 repository 依賴、save、listener 三條規則；`NotificationQueryForTest` 無限制規則（現有使用者 `KycTestDataService.java:40`、`OrderTestDataService.java:40` 合規，但無防線） | 加一條 ArchRule：依賴 `NotificationQueryForTest` 的類別只能是 `*TestData*` / test controller 套件 |
| 5 | 低 | 測試不足 | `frontend/src/components/notifications/resolveNotificationLink.test.ts:10-30` | §9.2 (3)：以 `matchRoutes` 比對 `routes.tsx` 的已知路由 | 測試用手寫的路由子集，不是 `routes.tsx` 實際表；之後若 routes 加入 `*` catch-all 或 `/:x/:y` 類路由，`/%09/evil.example` 會被誤判為已知頁而測試照綠 | `routes.tsx` 匯出 `getKnownRoutes()`，測試對真實表跑六向量 |
| 6 | 低 | 測試不足 | `NotificationCenterIntegrationTest.java:254-277` | §6.3 NA1：SITTER 看飼主群組 6 句、OWNER 看保母群組 7 句，次數與群組數無關 | 只以 SITTER 模式（`ownerDisplayNames`）斷言；OWNER 模式走 `sitterDisplayNames`（`NotificationCenterService.java:191-192`）沒有次數斷言。程式碼為單次批次呼叫，判斷無 N+1，只是沒測到 | 補 OWNER token、3 與 25 個保母群組的同一斷言 |
| 7 | 低 | 設計問題 | `NotificationEmailDispatcher.java:186,190` | §4.3 只定義「已註銷 → D8」「測試網域 → D6」；§2.4.1 enqueue 對帳號不存在拋 `IllegalStateException` | NC1 把 `findSummaries` 查無帳號視為已註銷（`SKIPPED_ACCOUNT_CLOSED`）、Email 為 null 視為 `SUPPRESSED_TEST`；SD 未定義這兩種情況（防禦性處理，實務上 FK 與 NOT NULL 應使其不發生） | 由 sd-architect 在 §4.3 補一句定義（建議維持現行行為），不需要改程式 |

分類統計：偏離設計 0、漏做 1、多做 0、測試不足 4、全域違反 0、設計問題 1、文件落後 1。

阻擋問題：#1（現有 E2E 未改，CI journey 會壞，必須在 /ship 前處理）。#2 不擋合併，但依 SD §13.3 的「同批發布」要求，建議 /ship 前補齊。

## 其他觀察（非缺陷）

- 安全：身分一律 `TokenContext.getUserId()`、角色一律 `CurrentActor.currentRole()`；NA2 的路徑 `subjectUserId` 只當篩選條件、查詢恆加 `user_id = token`（`NotificationCenterService.java:170-176`）；對任意 UUID 回 200 空列表，不洩漏帳號是否存在。log 只記 type / id / 例外類別，不記參數值與回應 body（`NotificationService.java:48`、`NotificationTemplateRenderer.java:45-46`、`EmailService.java:93`）。
- 資料：TIMESTAMPTZ / `OffsetDateTime`、注入 `Clock`；diff 內無 `LocalDateTime.now()`。`notifications` 未加 `@Version`，實體 `@Immutable`、所有更新為條件式 UPDATE（符合 §3.2 決策 3）。
- 交易：`CareMediaService.deleteMedia` 改為交易內刪列 + 稽核 + enqueue，提交後才刪 GCS、失敗記 ERROR 帶 objectKey（`CareMediaService.java:119-134`，符合決策 20 / M-2）；`CareNoteService` / `CareMediaService` 的 try-catch 吞例外已移除。
- `PaymentReviewService.java:168` 對 `ADMIN_ADJUSTMENT` 呼叫 `proofLabel` 會拋例外，但該用途在 `currentSubmission`（`:179`）已先回 409，實際到不了，不列缺陷。
