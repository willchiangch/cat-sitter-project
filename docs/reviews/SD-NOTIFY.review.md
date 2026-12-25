# SD-NOTIFY 審查紀錄

> 受審：`docs/sd/SD-NOTIFY.md`（Draft，2026-12-12，未 commit，分支 `docs/prd-014-notify`；CQ-1~11 已由使用者 2026-12-12 決定）。
> 基準：PRD-014（Approved 2026-12-12，24 條 AC、BR-1~26、EX-1~24、D1~D8、§4.4 N-01~N-47）、`docs/sa/00-DOMAIN-BASELINE.md`（§1.1、§1.2、§3.6、§3.7 含 2026-12-12 補充、CQ-33 / 52 / 73）、SD-GLOBAL-SPEC（§2.5、§2.6、§2.8、§3.4、§3.6、§3.7、§4.3、§4.4）、SD-FRONTEND-SPEC（§2.5、§3、§4）、SD-ERD（含本次未 commit 的 §2.9）、SD-ORDER（Approved：§7.2、§8.1、§8.3 D5、§10.4、CQ-22）、SD-FULFILL §7.2、SD-TRUST / SD-SUPPLY（Approved，含本次改號修訂）。
> 唯讀查證：`db/migration`（最大 `V20261207_20`；`notifications` / `notification_preferences` DDL 見 `V20260614_01`、`V20260719_04`、`V20261122_02`）、`db/pending/V20261212_30__supply_public_profile_contract.sql.next`、`git diff`（`Profile.java`、`kyc_standings_resync.sql`、`SupplyMigrationIntegrationTest`、SD-TRUST / SD-SUPPLY / SD-ERD / 00-SD-PLAN）、`NotificationService.enqueue`、`NotificationCommand`、`NotificationTemplates`、`NotificationEmailDispatcher`、`OrderNotifier`、`FulfillNotifier`、`KycNotifier`、`OrderCancelService`、`AdminOrderService`、`CareNoteService`、`CareMediaService`、`TransitionalUserDisplayQuery`、`TransitionalAccountQuery`、`frontend/src/routes.tsx`、`utils/safeRedirect.ts`、`resolveNotificationLink.ts`、`frontend/e2e/**`、`docs/api/openapi.json`。Resend 的冪等與速率行為未能線上查證（gemini CLI 未設定認證），相關條目標「推測性」。
> 已定案、不列為問題：doc-conventions 的三項產品決策；CQ-1~11 的使用者決定（CQ-1 只檢查「設定值能否達成文件自己宣稱的行為」）；CQ-4 改號；已上線 `V20261207_10` / `_20` 檔內舊版號註解不改（Flyway checksum）。

---

## 第 1 輪（2026-12-12）

### 結論

**需修正**：1 項阻擋、10 項重要、13 項建議；4 題待使用者回答。表頭狀態改 `Needs Clarification`，待釐清事項新增 CQ-12~CQ-15。

- **AC 追溯**：以 `^- \[.\] \*\*AC-` 點數 PRD-014 共 24 條（8 / 8 / 8），§1 逐條比對 **24 / 24 皆有列**，無缺號、重號或 PRD 沒有的 AC。抽查 AC-1.1、1.3、1.4、1.6、1.7、2.4、2.5、2.7、2.8、3.8 的 API / 資料 / 鎖 / 測試欄，引用的既有測試類別（`NotificationEmailDispatchScopeIntegrationTest`、`SitterSuspensionIntegrationTest`、`InternalCronSecurityTest`、`NotificationListTypeIntegrationTest` 等）都存在；不真實處有兩項：AC-2.4 情境 2 的 `/%09/evil.example` 向量照設計不會停在通知中心（I4），AC-1.1 情境 2 的 `TransactionTestHook` 不存在於 repo（S2）。
- **BR / EX / D / 事件**：BR-1~26、EX-1~24、D1~D8 在 §1.4 都有落點；BR-7「路徑參數做 URL 編碼」沒有具體落點（S6）。§7.1 涵蓋 N-01~N-47 全部 47 個編號，N-42 / 43 / 45 不建範本的理由成立。
- **CQ-73 一致性**：§7.1 ✓ 欄與 §7.3 種子的 `mandatory` 完全等於 baseline CQ-73 清單（N-03、10、11、12、14、28、35、36、37、38、39、41）；N-06、N-40 可關閉，**N-28 為不可關閉**，§13 O-4 有列。現行 `AdminOrderService.java:320` 仍傳 `false`，加上 `enqueue` 步驟 2 的範本比對，O-4 必須同一次發布，否則 ADMIN 調解作廢補款會 500（寫入跨 SD 檢查）。
- **範本種子 59 列**：第 1 組 40 個 type 與 SD-ORDER §7.2 逐一相符（無多無少），第 2 組 4 個與 SD-FULFILL、第 3 組 5 個與 SD-TRUST §7.2 / `KycNotifier` 相符，40 + 4 + 5 + 2 + 8 = 59 正確。參數名與現行呼叫端的落差（`initiatedBy` → `initiatorLabel`、`NEW_BOOKING_REQUEST` 缺 `ownerName`、金額 `Integer`、預先格式化的時間字串、`visits` 為 `List<Map>`）都列在 §13 O-3 / U-1（U-1 漏 `visits`，S10）。真正的問題是必填參數可為 null（B1）。
- **錯誤碼與判斷順序**：§6.4 NA5 的 401 → 403 `ROLE_MISMATCH`（端點層）→ 404 → 403 `FORBIDDEN` → 403 `ROLE_MISMATCH`（資源層）與 PRD BR-11、baseline §3.7 2026-12-12 補充一致；AC-2.7「他人 SITTER 通知以 OWNER token → `FORBIDDEN`」成立。
- **API 格式**：成功回應直接 JSON、錯誤依 GLOBAL §2.6、null 不輸出、`PageParams` 上限 100 與 400 `field` / `max`，皆符合。新路徑與 `openapi.json` 既有 `/api/notifications/{id}/read`、`/read-all` 不衝突；`GET /api/notifications` 移除並在 N-D1 接受空窗。
- **併發**：搶單、租約、token 比對寫回、交易外呼叫 Resend、時間預算釋放租約的骨架正確；`enqueue` `MANDATORY` 與移除舊呼叫點 try-catch 的理由成立（參與式交易內拋出 RuntimeException 會把全域交易標成 rollback-only，吞掉後 commit 拋 `UnexpectedRollbackException`）。已讀（NA5 / NA6）與投遞（NC1）兩個寫入者只改各自欄位、皆為條件式 UPDATE，PostgreSQL 列鎖序列化且 READ COMMITTED 會對最新版本重評 WHERE，不會互相覆蓋；NC2 刪除與兩者的交錯由 0 列處理涵蓋（EX-24）。問題在 429 短 `Retry-After` 的同輪重搶（I1）、Resend 409 分類（I2）、搶單子查詢鎖到他表（I3）。
- **遷移**：`V20261212_10` / `_20` / `_30` / `_40` 改號在 SD-TRUST、SD-SUPPLY、SD-ERD、pending 檔名與檔頭、`SupplyMigrationIntegrationTest`、`Profile.java`、`kyc_standings_resync.sql` 皆已同步；Grep 舊號 `V20261207_21` / `_30` 只剩已上線檔註解（不改，合理）與變更紀錄 / 審查歷史。三支 contract 無欄位相依的論證成立。expand 相容舊 revision（只加欄、放寬 CHECK、舊 `@Version` 不受新程式影響）。問題在 contract 檔放置位置未定（I6）與 contract 新約束的可驗證性（I7）。
- **安全**：身分取 token、NA2 路徑 `subjectUserId` 只當篩選並回 200 空列表、ADMIN 403 `ROLE_MISMATCH`、internal secret、測試網域抑制、prod 缺 key 啟動失敗、主旨去控制字元（含 U+2028 / 2029）、Email 連結以設定值組站內網址、HTML 轉義只在 Email 層做一次（jmustache 關閉轉義、前端純文字渲染）——分工清楚。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋 | §7.2 第 766–767 行；§12 CQ-1 第 1064 行；§2.4.1 第 164 行（null = 未提供）；§7.3 第 781、785、838、858 行；現況 `OrderNotifier.send`（`removeIf(Objects::isNull)`）、`OrderCancelService.java:64–68`、`TransitionalUserDisplayQuery.ownerDisplayNames`、`users.full_name` 可為 NULL（`V1__init_core_engine.sql:12`） | 兩個缺陷疊在一起，會讓核心轉移因「名稱為空」這種外觀問題整筆 500 回滾。(1) **必填參數其實可為 null**：`BOOKING_DECLINED_SELF`（標題與內容）、`NEW_BOOKING_REQUEST` 用 `{{ownerName}}`，值來自 `ownerDisplayNames`，而 `users.full_name` 可為 NULL（本 SD CQ-10 也承認「飼主帳號名稱為空」會發生），`OrderNotifier` 把 null 移除 → `{{ownerName}}` 缺值 → `NotificationRenderException` → O1 送出預約 / O3 婉拒 500。`TRUST_CIRCLE_*`、`REFERRAL_*` 的名稱參數同理。(2) **CQ-1 的 `strictSections` 與本文件的可空區段互相矛盾**：jmustache 的 `strictSections(true)` 會讓「區段引用不存在的變數」直接拋例外；§7.3 的 `{{#reason}}`（`BOOKING_DECLINED`、`BOOKING_WITHDRAWN`、`SITTER_CANCELLED`）、`{{#sitterName}}` / `{{^sitterName}}`（`SITTER_SUSPENDED_OWNER`，SD-TRUST CQ-4 明定可為 null）、`{{#message}}` 在值為 null 時都會拋例外——K7 停權在保母無名稱時整筆 500。§7.2 第 767 行「區段內的參數只在區段成立時要求」只有在 `strictSections(false)` 才成立。另外 jmustache 預設把空字串視為真值，`reason = ""` 會輸出「，原因：」（現況程式以 `isBlank` 擋掉） | (1) CQ-1 的設定改寫為：`escapeHTML(false)`、`strictSections(false)`、`emptyStringIsFalse(true)`、不設 `defaultValue` / `nullValue`（`{{name}}` 缺值仍拋例外）；§7.2「缺參數」列補這三個設定與理由。(2) 凡值可能為 null 的名稱參數一律改成區段寫法並給退回字樣，例：`您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約`（退回字樣見待回答 Q1）；§7.3「參數」欄逐列標「必填 / 可空」，必填者在觸發端保證非 null（例 `reason` 對 `MODIFICATION_REJECTED_BY_SITTER` 為必填，由 PRD 驗證保證）。(3) `NotificationTemplateSeedTest` 補「每個可空參數以缺值渲染成功」與「空字串區段不輸出」兩組案例；`NotificationEnqueueIntegrationTest` 補「飼主 `full_name` 為 NULL 時 O3 婉拒 200」 |
| I1 | 重要 | §4.3 第 311、315、317 行；§8.2 | 429 的 `Retry-After` 若是短秒數（Resend 回 429 時通常只給 1 秒等級，推測性），`next = now + 1s`；寫回時清掉租約，下一批搶單的候選條件 `email_next_attempt_at <= now` 很快又成立，**同一輪 NC1 內會立刻重搶同一列**。Resend 的速率限制是帳號層級，繼續寄其他列只會再收 429；結果是一輪之內 5 次嘗試被吃光 → `FAILED`，正是 PRD CQ-18「429 直接失敗會讓付款提醒等不可關閉通知整批遺失」要避免的情況。另外 `Retry-After` 沒有上限，極大值會把重試推出 Resend 冪等鍵的 24 小時保存期（推測性），失去 BR-23 的「最多一封」保證 | (1) 收到 429 時**本輪停止寄送**：寫回該列後釋放本批其餘租約並結束迴圈（帳號層級限流，繼續只會浪費 attempts）。(2) 候選條件加「本輪已處理過的 id 不再選入」（協調者記憶體集合即可），避免同輪重搶。(3) `Retry-After` 設上限（待回答 Q2，建議 1 小時），使 5 次重試的總跨度遠小於 24 小時。(4) `NotificationEmailDispatchIntegrationTest` 補「429 + `Retry-After: 1` → 本輪 Resend 只被呼叫 1 次、attempts = 1」 |
| I2 | 重要 | §4.3 第 315 行「其他 4xx → FAILED」；§11 決策 2；§7.4 | 依賴 Resend `Idempotency-Key` 擋重寄，但沒處理 Resend 對冪等鍵本身回的 409（推測性，依 Resend 文件印象：同鍵不同內容回 409 `invalid_idempotent_request`、同鍵處理中回 409 `concurrent_idempotent_requests`）。這兩種都會落入「其他 4xx → FAILED、不重試」。實際會遇到的情境：(a) 第一次發布時，舊 dispatcher 曾以 `<p>content</p>` 與同一個 `notification.id` 嘗試過、得到 5xx / 逾時的列，新 dispatcher 以新版 HTML 重試 → 內容不同 → 409 → `FAILED`，若舊那次其實逾時未送出，這封就永久遺失；(b) 重試之間收件者改 Email、`app.frontend-base-url` 或版型變更，同樣 409；(c) 本端 10 秒逾時但 Resend 仍在處理，租約到期後的重試撞上「處理中」 | §4.3 結果分類補一列 Resend 409：`concurrent_idempotent_requests` → 視為暫時錯誤（attempts + 1、指數退避）；`invalid_idempotent_request` → `FAILED`、`email_last_error = "IDEMPOTENCY_MISMATCH"`，並記 WARN。§11 決策 2 補「冪等鍵只在 Resend 保存期（24 小時）內、且請求內容相同時有效；版型與收件者 Email 在重試間變動會使冪等失效」。N-D1 補一句：第一次發布前把 `PENDING` 且 `email_attempts > 0` 的列數記下（唯讀查詢），預期為 0 或極少 |
| I3 | 重要 | §4.3 第 288、311 行；§3.2 第 228 行 | 搶單語句寫成 `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT chunk)`，而候選條件在排程模式要「唯讀 JOIN `users` / `orders`」排除測試資料（現況 `NotificationEmailDispatcher` 就是 `FROM notifications n JOIN users u`）。PostgreSQL 的 `FOR UPDATE` 不加 `OF` 時會鎖住 FROM 子句裡**所有表**的對應列：搶單會對 `users`、`orders` 列取 `FOR UPDATE`，與 SD-ORDER 的 `FOR NO KEY UPDATE` 訂單鎖互斥，也與任何插入 FK 指向該使用者的交易（`FOR KEY SHARE`）互斥；SKIP LOCKED 會因此跳過不相干的列，或在不加 SKIP 的路徑上造成等待。「唯讀 JOIN」的語意在 SQL 上沒有被保證 | §4.3 搶單列寫死 `FOR UPDATE OF n SKIP LOCKED`，排除測試資料改用 `NOT EXISTS (SELECT 1 FROM users ...)` / `NOT EXISTS (SELECT 1 FROM orders ...)` 子查詢（子查詢內的表不會被鎖）；`NotificationDispatchConcurrencyIntegrationTest` 補「搶單期間另一交易持有該訂單 `FOR NO KEY UPDATE`，搶單不被阻塞且仍搶到該通知」 |
| I4 | 重要 | §9.2 第 947 行；§13 F-5 第 1096 行；§10.2 `resolveNotificationLink.test.ts`；PRD-014 AC-2.4 情境 2 | AC-2.4 情境 2 要求六個向量「頁面 origin 不變並停留在目前角色通知中心」。前五個（`//evil.example`、`/\evil.example`、`https://…`、`javascript:`、`%2F%2Fevil.example`）會被 `getSafeRedirectTarget` 擋下；但 `/%09/evil.example` 以 `/` 開頭、第二字元是 `%`、不含字面控制字元、同 origin，**會通過** `isSafeRedirect`（見 `frontend/src/utils/safeRedirect.ts`），前端導向 `/%09/evil.example`。`routes.tsx` 沒有 catch-all，畫面會是空白頁，不是通知中心，AC 不成立。後端 `enqueue` 的 `linkPath` 檢查同樣放行這個值 | 通知點擊的導向在 `getSafeRedirectTarget` 之後再加一道「必須匹配 `routes.tsx` 的已知路由」（React Router `matchRoutes`），不匹配 → 導 `/{role}/notifications`；舊路徑相容（`/client/orders`）保留在比對前。§9.2「點擊單則」列與 F-5 同步改寫，`resolveNotificationLink.test.ts` 的六個向量逐一斷言回傳 fallback。後端可另以 S6 的字元白名單擋掉 `%` |
| I5 | 重要 | §10.3 第 1008 行；§6.5 NC2；§8.4 N-D3 第 915 行；`.claude/rules/project-workflow.md` 規則 4（E2E 對正式站執行） | E2E 計畫在 AC-2.8 情境 3 以 NT3 平移後**呼叫 NC2**。NC2 不接受任何範圍參數（帶 `orderId` → 400），呼叫即刪除整個正式站所有建立滿 90 天的通知。E2E 在正式站執行，等於每次跑 TS-014 都手動恢復了 NC2——與 N-D3 推薦 (a)「維持 PAUSED、恢復即刪除 2026-09 中旬以前的正式站通知」直接矛盾，而且這是不可逆刪除 | 二擇一（待回答 Q3）：(a) 建議：NC2 加可選 `?recipientUserId=`（限測試帳號、不符 404，與 NC1 同規則；帶參數時只刪該收件者的過期列），E2E 一律帶參數；§6.5、§4.5、`InternalCronSecurityTest` 同步；(b) AC-2.8 情境 3 只由 `NotificationRetentionIntegrationTest` 覆蓋，TS-014 標「後端整合測試覆蓋」，NT3 刪除 |
| I6 | 重要 | §5.0 第 347 行；§5.2 第 445 行；§8.4 N-D1 / N-D2；§1.3 AC-3.8 測試欄；§10.2 `NotificationMigrationIntegrationTest` | 文件只說「第一次發布只有 expand」，沒有規定 contract `V20261212_20__notify_contract.sql` 在第一次發布時放在哪裡。SD-SUPPLY 的 contract 明確放在 `db/pending/*.sql.next`，本 SD 沒寫；實作者若照檔名直接放進 `db/migration`，第一次發布就會執行 contract：`ck_notifications_role` 擋下舊 revision 寫的 `ALL` / `CLIENT`、`DROP COLUMN version` 讓舊 revision 的 `@Version` 實體寫入失敗，滾動部署期間所有會 `enqueue` 的轉移都 500。另外 AC-3.8 測試寫「跑完全部遷移」，在 contract 還不在 Flyway 路徑時做不到 | §5.2 標題補「檔案暫放 `db/pending/V20261212_20__notify_contract.sql.next`，第二次發布時移回 `db/migration` 並去掉 `.next`」，N-D2 同步列三個檔案的移動；`NotificationMigrationIntegrationTest` 比照 `SupplyMigrationIntegrationTest`：Flyway 跑到 `V20261212_10` → 模擬舊程式寫入 → `ScriptUtils` 執行 pending contract → 斷言 |
| I7 | 重要 | §5.1.1 R2 第 428 行、R5 第 431 行、R4 第 430 行；§5.2 約束；§8.4 N-D2 第 914 行 | contract 新增的約束有幾種舊資料會讓遷移失敗（Flyway 失敗 → 第二次發布的新 revision 起不來，連帶 SD-SUPPLY / SD-TRUST contract 也卡住）：(1) R2 以 `role_target` 推導對象，若某列 `role_target` 與收件者在訂單中的實際身分不符（舊程式 `ALL` 經 R1 一律改成 `OWNER`，但收件者可能是保母），對象會被填成收件者自己 → 違反 `ck_notifications_subject_not_self`；(2) R5 只修 `is_read = true AND read_at IS NULL`，反向的 `is_read = false AND read_at IS NOT NULL` 同樣違反 `ck_notifications_read`；(3) `link_url SET NOT NULL` 對 `type` 非 NULL 但 `link_url` 為 NULL 的列沒有處理；(4) `ck_notifications_role` 對 `OWNER` / `SITTER` / `ALL` / `CLIENT` 以外的值沒有處理 | (1) R2 改以收件者判定：`CASE WHEN n.user_id = o.owner_id THEN o.sitter_id WHEN n.user_id = o.sitter_id THEN o.owner_id END`，並加 `AND n.subject_user_id IS NULL`（重跑不覆蓋新程式寫入的值）；收件者不是訂單任一方的列併入 R4 刪除。(2) R5 補反向：`UPDATE ... SET read_at = NULL WHERE NOT is_read AND read_at IS NOT NULL`。(3)(4) N-D2 加一份**唯讀預檢 SQL**（部署前由使用者執行）：分別計數違反 `ck_notifications_role`、`subject_for_order`、`subject_not_self`、`read`、`link_url IS NULL`、`type IS NULL` 的列，非 0 先處理再部署。`NotificationMigrationIntegrationTest` 補這幾種舊資料樣本 |
| I8 | 重要 | §13.6 M-2 第 1134 行；§2.4.1 第 161 行；`CareMediaService.deleteMedia`（`CareMediaService.java:104–127`） | 移除 try-catch 的理由成立，但 `deleteMedia` 的順序是「刪 DB 列 → 寫稽核 → **刪 GCS 物件** → 發通知」。改成 `enqueue` 且不吞例外後，`enqueue` 失敗（範本缺、參數錯）會讓 DB 刪除回滾、但 GCS 物件已刪，留下指向不存在物件的媒體列，不可逆。`uploadMedia` 的外層 catch 會補刪 GCS，沒有這個問題 | M-2 補一句：`deleteMedia` 的 `enqueue` 移到 `mediaStorageService.deleteMedia` 之前（或 GCS 刪除改到交易提交後）；M-1 的 `CareNoteService` 沒有外部 I/O，不受影響 |
| I9 | 重要 | §10.4 第 1026 行起「受本 SD 影響、必須改寫的 E2E」 | 盤點漏兩處，改版後 CI 會紅：(1) `frontend/e2e/journeys/service-execution-and-completion.spec.ts:910–911` `ownerPage.goto('/notifications')` 後點 `client-notifications-item-{id}`（journey C，CI 必跑）；(2) `frontend/e2e/seed-auto-login-scope.spec.ts:230` mock `unread-count` 舊格式。另 `frontend/src/pages/DemoHome.tsx:161` 連到 `/notifications`（由舊路由轉址涵蓋，可不改，但宜列出） | 表格補這三列與處置（journey C 改 `goto('/owner/notifications/{sitterId}')` + `notification-item-{id}`；mock 改 NA4 新格式） |
| I10 | 重要 | §8.4 N-D0 第 912 行、N-D7 第 919 行；§5.0 第 353–354 行 | 第二次發布是三支 contract 同批，但 N-D0 備份與 N-D7 不可逆清單只涵蓋本 SD 與 `profiles`、`kyc_records`：SD-SUPPLY contract 會 `DROP TABLE sitter_tags`、`sitter_service_areas` 並刪 `profiles` 四欄，SD-TRUST contract 刪 `kyc_records` 舊欄與 `profiles.is_open` / `kyc_status`，都不在備份清單。同批發布由本 SD 主導（§5.0），清單應完整 | N-D0 第二次發布的備份表補 `sitter_tags`、`sitter_service_areas`（並註明 `profiles` 需含被刪的 6 欄）；N-D7 補「第二次發布另含 SD-SUPPLY §5.2、SD-TRUST §5.3 的不可逆操作，見各自部署清單」並列出那兩份清單編號 |
| S1 | 建議 | §7.3 第 826–827 行 | `VISIT_CLOSED_BY_SYSTEM_*` 範本內的「（逐行）」是說明文字，若照抄進種子會被輸出；區段之間的換行字元與尾端換行也沒寫，jmustache 迭代不會自動加分隔 | 改寫成實際種子字串（例：`{{#visits}}{{serviceDate}} {{name}} 未於期限內開始，已由系統關閉\n{{/visits}}`），並規定渲染後 strip 尾端換行 |
| S2 | 建議 | §1.1 AC-1.1 第 28 行 | `TransactionTestHook` 在 repo 不存在；O1 中 `enqueue` 是最後幾個呼叫之一，「`enqueue` 之後拋例外」的注入點沒定義 | 寫明作法，例：`@MockitoSpyBean` 包 `BookingOrchestrator` 在 `enqueue` 之後呼叫的協作者（或 `OrderLogWriter`）使其拋例外；或新增 test-only `@Component` 並寫入 §10.2 |
| S3 | 建議 | §5.1 第 414 行 | 引用「§13 O-9」，§13.3 只到 O-8 | 改為「§13 M-9、O-7」 |
| S4 | 建議 | §3.2 第 231 行；§4.2 第 269 行 | 「JPA 實體只用於 INSERT 與讀取」沒有機制保證；NA5 若先以實體讀入、再下原生 UPDATE，回應從實體取 `read_at` 會是舊值 | `Notification` 實體標 Hibernate `@Immutable`（禁止 dirty-checking 產生整列 UPDATE）；NA5 用 `UPDATE ... RETURNING read_at` 取值 |
| S5 | 建議 | §5.1.1 R3 第 429 行 | `payload -> 'notificationIds' ? id::text` 的 `?` 運算子在部分 JDBC 路徑會被當成參數占位符；R2 / R3 也沒寫「只填 NULL」 | R3 改 `payload -> 'notificationIds' @> to_jsonb(n.id::text)`；R2 / R3 加 `AND n.subject_user_id IS NULL` |
| S6 | 建議 | §2.4.1 第 159 行；§4.4 第 329 行；PRD-014 BR-7 | BR-7「路徑參數做 URL 編碼」沒有落點；`linkPath` 只擋控制字元與空白，`%`、`"`、`<`、非 ASCII 都放行 | 既然所有觸發端的路徑參數都是 UUID，`enqueue` 改用字元白名單（例 `^/[A-Za-z0-9/_.-]{0,254}$`，需要 query 時另訂），BR-7 落點寫「路徑參數限 UUID，無需編碼，白名單保證」 |
| S7 | 建議 | §4.4 第 328 行 | 「固定版型」只寫內文與連結；若實作時在 HTML 加上標題（常見寫法），標題也必須轉義，文件沒有限制 | 寫明版型輸出的每個動態字串（標題若出現、內文、`href`）都經轉義，或明定 HTML 不含標題 |
| S8 | 建議 | §13.2 F-3 第 1094 行；§13.1 | F-3 漏登記 `preferences-*`（跨角色共用頁）與 `role-switch-guard-loading`；NA2 路徑的 `subjectUserId` 是「操作對象」參數，未登記到 GLOBAL §3.4「允許的例外」（AU 白名單依它） | F-3 補兩項；§13.1 新增 G-6：GLOBAL §3.4 允許的例外加「通知群組篩選 `/api/notifications/groups/{subjectUserId}/items`（查詢恆加 `user_id = token`）」 |
| S9 | 建議 | §2.4.2 第 171 行；§6.3 NA1 (5) | 對象名稱依「目前模式」選 `ownerDisplayNames` / `sitterDisplayNames`。過渡事件 `TRUST_CIRCLE_*`、`REFERRAL_RECEIVED` 是 SITTER 收件、對象為保母，會走 `ownerDisplayNames`（只回 `users.full_name`，不經 SD-SUPPLY DN-1 公開名稱） | 名稱查詢改為：對象有 SITTER profile → `sitterDisplayNames`，否則 `ownerDisplayNames`；或兩者都查、保母名稱優先。過渡事件少，也可在 §7.1 註明「PRD-010 核准前接受」 |
| S10 | 建議 | §13.4 U-1 第 1115 行；§13.3 O-3 | U-1 漏 `visits` 由 `List<Map>` 改為 `List<NotificationParams>`；現行 `OrderNotifier` / `FulfillNotifier` 一律塞入 `orderId`、`visitId` 字串參數，範本都沒引用 | U-1 補 `visits`；O-3 / U-1 註明不再傳未使用的 `orderId` / `visitId`（`NotificationParams` 可選擇拒絕範本未引用的鍵，提早抓到拼錯的參數名） |
| S11 | 建議 | §4.3 第 312 行；§7.4 | 只有實際寫回結果才 +1 attempts；若某列每次都讓程序崩潰（例：超長內容 OOM），租約到期後會被無限重搶，attempts 永遠不增加 | 重搶「租約已過期」的列時記 WARN（含 id 與重搶次數，可用 `email_last_error = 'LEASE_EXPIRED'` 標記），第 2 次起直接 `FAILED`；或至少列為已知風險 |
| S12 | 建議 | §10.3；表頭 | 流程上 TS-014 應先依 Approved PRD-014 撰寫，再寫 SD；目前 `docs/test-scenario/TS-014-notification-center.md` 仍是舊版（指向舊 SD-014），本 SD 的 testid 與 NT 端點沒有 TS 可對 | 本 SD 核准前或同時完成 TS-014 重寫，回頭核對 §9.1 testid 與 §10.3 |
| S13 | 建議 | §6.6 NT2 第 691 行；§10.3 AC-2.8 情境 1 | 造 25 個群組需要 25 個不同的測試帳號（`subject_user_id` 有 FK，且 NT2 要求對象為測試帳號），E2E 要先 provision 25 次 | AC-2.8 情境 1 的 25 群組改由 `NotificationCenterIntegrationTest` 覆蓋，E2E 只驗 2–3 個群組的排序與換頁；或 NT2 支援 `subjectUserIds[]` 並由 test-data 一次建帳號 |

### 跨 SD 衝突

詳見 `docs/reviews/_sd-cross-check.md`「SD-NOTIFY 第 1 輪（2026-12-12）」段。重點：

1. SD-ORDER §7.2 N-28 `SUPPLEMENT_VOIDED_BY_ADMIN` 仍為 ✗（`AdminOrderService.java:320` 傳 `false`）；`enqueue` 步驟 2 會拋例外，O-4 必須與本 SD 同一次發布。
2. `NotificationParams` 拒收裸 `Integer` 與 null 必填參數：SD-ORDER / FULFILL / TRUST 每個呼叫點都要同批改（O-3、U-1、T-1），漏一個就是該轉移 500。
3. SD-TRUST §14 測試資料 `emailPreferences` 400 `field=body` → `emailPreferences.ACCOUNT_AUTH`（T-4、TS-017）；SD-TRUST CQ-2 仍 Open（T-2）。
4. 共用 Resend 帳號速率：NC1 以 0.6 秒間隔用掉約 1.67 req/s，SD-IDENTITY 的 OTP / 忘記密碼同步寄信可能撞 429（推測性）。

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q1 | 範本中的對方名稱（飼主 / 保母顯示名稱）查不到時，Email 主旨與站內內容要顯示什麼？目前 PRD-027 BR-2「您已婉拒 {飼主顯示名稱} 的預約」沒寫退回字樣，名稱為空會讓婉拒整筆失敗（B1） | 退回「飼主」/「保母」（與現行程式 `getOrDefault("ownerName", "飼主")` 相同），例：「您已婉拒飼主的預約」；`SITTER_SUSPENDED_OWNER` 維持 SD-TRUST CQ-4 的「您預約的保母」 |
| Q2 | Resend 回 429 並帶 `Retry-After` 時，下次嘗試時間要不要設上限？不設上限時極大值可能超過 Resend 冪等鍵的 24 小時保存期 | 上限 1 小時（超過以 1 小時計）；另外收到 429 時本輪停止寄送（I1，技術處理，不改 PRD 行為） |
| Q3 | AC-2.8 情境 3（90 天清理）的 E2E 會在正式站呼叫通知清理排程，一呼叫就刪掉正式站全部滿 90 天的通知。要 (a) 讓清理排程可限定測試收件者、E2E 只刪測試資料，還是 (b) 這個情境只做後端整合測試？ | (a)：清理排程加可選 `?recipientUserId=`（限測試帳號，不符 404），E2E 一律帶參數 |
| Q4 | 正式站的通知清理排程目前 PAUSED（§8.4 N-D3），何時恢復？恢復後會立即刪除建立滿 90 天的通知 | 維持 PAUSED 到正式上線前再恢復（cron `11 2 * * *` Asia/Taipei） |

---

## 第 2 輪（2026-12-12）

> 受審：`docs/sd/SD-NOTIFY.md`（In Review，第 1 輪修訂後，1200 行，未 commit）。CQ-12~15 已由使用者 2026-12-12 決定（採第 1 輪建議預設值），不再列為問題。
> 唯讀查證：同第 1 輪；另核對 SD-ORDER E15 / E21 的原因必填規則（`SD-ORDER.md` 第 526、571、1586、1628 行）、SD-TRUST §5.3 / §8.4、SD-SUPPLY §8.2 / §8.3 是否存在、`git status`（SD-TRUST / SD-SUPPLY / SD-ERD 本輪沒有新變更）、測試中直寫 `notifications` 的位置（`E2eJourneyCleanupIntegrationTest.java:68`、`NotificationEmailDispatchScopeIntegrationTest.java:52`）。Resend 的 409 / 速率行為仍未能線上查證。

### 結論

**需修正**：0 項阻擋、2 項重要、9 項建議；1 題待使用者回答。表頭狀態改回 `Needs Clarification`，§12 補 CQ-16。

- 第 1 輪 B1、I1、I3~I10 全部實質解決；S1~S8、S10、S11、S13 已處理。S9 與 S12 的不處理理由可以接受。
- 剩下兩項重要問題都是**本輪修訂引入的、沒有出處的投遞規則**，和 Approved 的 PRD-014 D5 / BR-5、baseline CQ-52 衝突：(1) Resend 409 改成「暫時錯誤、重試 5 次」；(2) 租約連續兩次過期直接 `FAILED`。兩者都可以改回符合 PRD 的寫法，不一定要改上游（R2-I1、R2-I2）。
- AC 24 / 24 仍完整，AC-2.4 的測試欄已改成「六個向量逐一回 fallback、含 `/%09/evil.example`」，AC-1.1 情境 2 改用 `@MockitoSpyBean` 注入，兩項都真實可行。

### 第 1 輪問題處理狀況

| # | 處理 | 驗證結果 |
|---|------|---------|
| B1 | §7.2 jmustache 設定 `escapeHTML(false)` / `strictSections(false)` / `emptyStringIsFalse(true)`、不設 `defaultValue` / `nullValue`；§2.4.1 `NotificationParams` strip 後空白視為未提供；§7.3 每列標必填 / 可空；名稱退回「飼主」/「保母」（CQ-12）；CQ-1 改寫；`NotificationTemplateSeedTest`、`NotificationEnqueueIntegrationTest` 補案例 | **已解決**。逐列比對 §7.3 59 列：所有區段外 `{{x}}` 都標「必填」，所有可空參數都包在 `{{#x}}` / `{{^x}}` 內，沒有不一致。必填的依據查證屬實：`PAYMENT_REJECTED.reason`（E15 1–200 必填）、`MODIFICATION_REJECTED_BY_SITTER.reason`（E21 SITTER 必填）、`KYC_REJECTED.rejectReason`、`SITTER_SUSPENDED.suspendReason`。`SITTER_SUSPENDED_OWNER` 維持「您預約的保母」，K7 無名稱不再 500。殘留：O-3 措辭（R2-S2）、清單換行字面值（R2-S3） |
| I1 | §4.3 429 本輪停止並釋放租約、同輪不重選已處理 id、`Retry-After` 上限 1 小時；§8.2 加 `retry-after-cap`、`stop-on-429`；決策 19 | **已解決**。退避計數：429 / 408 每次 +1，等於 5 → `FAILED`，與 D4 / D5 一致；`Retry-After: 1` 時下一次最早在下一輪（5 分鐘後），每輪最多為 1 列耗掉 1 次 |
| I2 | §4.3 / §7.4 Resend 409 視為暫時錯誤、5 次後 `FAILED`；決策 2 補冪等限制、不換前綴；N-D1 加唯讀計數 | **引入新問題**（R2-I1）：與 PRD D5 / BR-5 衝突。決策 2「不換冪等鍵前綴，因 BR-5 明定 key = 通知 id」本身合理、有出處 |
| I3 | 搶單 `FOR UPDATE OF n SKIP LOCKED`、測試資料排除改 `NOT EXISTS`；決策 17；併發 IT 補訂單鎖情境 | **已解決** |
| I4 | §9.2 點擊流程加 `matchRoutes`；F-5；決策 18；AC-2.4 測試欄；`enqueue` 白名單 | **已解決**。殘留：§10.2「前端 Vitest」列仍寫舊描述（R2-S4） |
| I5 | NC2 `?recipientUserId=`（CQ-14）；§4.5、§6.5、§10.3、`NotificationRetentionIntegrationTest` | **已解決** |
| I6 | §5.2 寫明 contract 第一次發布放 `db/pending/*.sql.next`、N-D2 列出檔案移動；遷移 IT 以 `ScriptUtils` 執行 pending | **已解決**。跨 SD 殘留：SD-TRUST §5.3 沒寫同樣的放置規則（見跨 SD 檢查） |
| I7 | R2 改以收件者判定並只填 NULL、R4 擴大、R5 雙向、新增 R6（`link_url`）/ R7（`role_target` 異常值）、N-D2 唯讀預檢、遷移 IT 補樣本 | **已解決**。逐條檢查可重跑性：R1 / R5 / R6 / R7 皆為冪等 UPDATE / DELETE；R2 / R3 加 `subject_user_id IS NULL`，重跑不覆蓋；R4 只刪仍違約者。contract 順序（R1→R3→R4→R7→刪 `type IS NULL`→加約束）下，六個新約束都可驗證。預檢只有文字描述（R2-S6） |
| I8 | M-2：`deleteMedia` 交易內刪 DB、稽核、`enqueue`，提交後交易外刪 GCS；失敗只記 WARN；決策 20 | **大致解決**。失敗模式：提交後刪 GCS 失敗或程序在提交與刪除之間結束 → `care_media/` 留下孤兒物件。這和現況相同（現行程式 GCS 刪除失敗也不回滾 DB），所以不是退步；但 `care_media/` 排除在 lifecycle 之外，孤兒會永久留存，而且只記 WARN 沒有物件鍵可追。此外這個順序和 GLOBAL §4.3「刪除類先在交易外完成 I/O，再開交易寫狀態」相反，文件沒有註明是刻意偏離（R2-S5） |
| I9 | §10.4 補 journey C、`seed-auto-login-scope`、`DemoHome` 三列 | **已解決**（行號核對正確） |
| I10 | N-D0 補 `sitter_tags`、`sitter_service_areas`、`profiles` 六欄、`kyc_records`；N-D7 補兩份 contract 並指向 SD-SUPPLY §8.2 / §8.3、SD-TRUST §8.4 | **已解決**（引用的章節都存在） |
| S1 | 清單範本改寫成實際字串並 strip 尾端換行 | 已處理；殘留 R2-S3 |
| S2 | `@MockitoSpyBean NotificationService` + `doAnswer` | 已處理，可行（例外在真實 `enqueue` 之後、同一交易內拋出） |
| S3 | O-9 → M-9、O-7 | 已處理 |
| S4 | 實體 `@Immutable`、NA5 `RETURNING read_at` | 已處理 |
| S5 | R3 改 `@>`、R2 / R3 只填 NULL | 已處理 |
| S6 | `linkPath` 字元白名單、BR-7 落點 | 已處理 |
| S7 | HTML 不輸出標題、所有動態字串轉義 | 已處理 |
| S8 | F-3 補 `preferences-*`、`role-switch-guard-loading`；G-6 | 已處理 |
| S9 | 不處理，理由寫在 §7.1 表後 | **可接受**：只影響 PRD-010 未核准的過渡事件，名稱仍可辨識，PRD-010 併入時改 |
| S10 | U-1 補 `visits`；不再傳未引用參數；未引用鍵只記 WARN | 已處理 |
| S11 | 租約過期記 `LEASE_EXPIRED`、連續第 2 次直接 `FAILED` | **引入新問題**（R2-I2） |
| S12 | 不處理，理由寫在 §13.8（TS 由 ts-skill 撰寫） | **可接受**：TS 撰寫不屬 SD 修訂範圍；§13.8 已寫「本 SD 核准前或同時完成」，`/e2e-write` 前必須有 Approved TS-014，屬流程控管 |
| S13 | 25 群組改由 IT 覆蓋，E2E 只造 3 個對象 | 已處理 |

### 決策 2、17~20 審視

| 決策 | 判斷 |
|------|------|
| 2 不換冪等鍵前綴 | 合理，有出處（PRD BR-5「`Idempotency-Key = 通知 id`」）。但同一段把 409 定為暫時錯誤，同樣違反 BR-5，前後標準不一致（R2-I1） |
| 17 `FOR UPDATE OF n` | 純技術選擇，正確，出處為第 1 輪 I3 |
| 18 已知路由比對 | 必要，為了滿足 PRD AC-2.4；F-5 已列入 SD-FRONTEND-SPEC 修訂 |
| 19 429 本輪停止 + 上限 1 小時 | 出處為 CQ-13（使用者決定）；不改 PRD 的可觀察行為 |
| 20 提交後刪 GCS | 方向正確（避免壞列）。缺兩點：註明偏離 GLOBAL §4.3 刪除類順序的理由；孤兒物件的追蹤方式（R2-S5） |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R2-I1 | 重要 | §4.3 第 316 行（結果分類 409）；§7.4；§11 決策 2 第 1061 行；PRD-014 D5、BR-5；baseline §3.6、CQ-52 | 本輪把 Resend 409 改成「暫時錯誤：attempts + 1、指數退避、5 次後 `FAILED`」。Approved 的 PRD-014 D5 寫「429 / 408 以外的 4xx → 失敗」，BR-5 寫「其他 4xx 直接失敗不重試」，baseline CQ-52 也只有 429 / 408 例外。這是 SD 自行擴充上游規則，沒有出處（第 1 輪 I2 的建議本身也有同樣問題，屬審查失誤）。實際效益也有限：409 若是「同鍵不同內容」，重試 5 次結果都一樣，只會延後約 30 分鐘才 `FAILED`；若是「同鍵處理中」，代表前一次已送進 Resend，信多半已寄出 | 二擇一（待回答 Q5 / CQ-16）：(a) **建議**：遵守 PRD，409 → `FAILED`、attempts + 1，`email_last_error = HTTP 409`，記 WARN（含 id），附註「409 多半代表前一次請求已被 Resend 受理，`FAILED` 不代表沒寄出」；§4.3、§7.4、決策 2、`NotificationEmailDispatchIntegrationTest` 同步。(b) 維持暫時錯誤：須先修訂 baseline CQ-52 與 PRD-014 BR-5 / D5（使用者決定），本 SD 才能引用 |
| R2-I2 | 重要 | §3.2 第 233 行；§4.3 搶單列；`NotificationEmailDispatchIntegrationTest`「第 2 次過期 → `FAILED`」 | 「租約連續第 2 次過期 → 直接 `FAILED`、attempts 不變」是新增的轉入 `FAILED` 路徑，不在 PRD D5（只有「其他 4xx」或「第 5 次仍失敗」）。後果：部署或縮容使執行個體在寄送中被終止兩次，一則不可關閉通知（例：付款提醒）就會在**沒有用完 5 次嘗試**的情況下永久失敗，正是 CQ-18 想避免的遺失。第 1 輪 S11 只要求「防止無限重搶」，不需要新的失敗條件 | 把租約過期視為一次「逾時」：重搶時 attempts + 1、`email_last_error = LEASE_EXPIRED`、依指數退避排下次時間（不在本輪處理），等於 5 → `FAILED`。這樣完全落在 D4 / D5「逾時 → 重試，第 5 次仍失敗 → 失敗」之內，也能阻止無限重搶（最多 5 次）。§3.2、§4.3、測試列同步 |
| R2-S1 | 建議 | §4.3 `email_last_error` 第 317 行 | 本輪新增的 `LEASE_EXPIRED`（及若採 R2-I1 (a) 的 `HTTP 409`）沒有列進分類字串清單 | 清單補 `LEASE_EXPIRED` |
| R2-S2 | 建議 | §13.3 O-3 第 1132 行 | 仍寫「`NEW_BOOKING_REQUEST` 必帶 `ownerName`」，與 §7.3「`ownerName` 可空」措辭衝突，實作者可能把它當成非空檢查 | 改為「必傳 `ownerName` 鍵，值可為 null（範本退回『飼主』）」 |
| R2-S3 | 建議 | §7.3 第 836–837 行（`VISIT_CLOSED_BY_SYSTEM_*`） | 範本寫成 `...關閉\n{{/visits}}`。種子是 Flyway SQL 的 INSERT，標準字串常值 `'...\n...'` 裡的 `\n` 是反斜線加 n 兩個字元，不是換行；照抄會在通知裡出現字面「\n」 | 註明種子以 `E'...\n...'` 或 `chr(10)` 寫入；`NotificationTemplateSeedTest` 斷言渲染結果含真正的換行、不含反斜線 |
| R2-S4 | 建議 | §10.2「前端 Vitest」第 1014 行 | 仍寫 `resolveNotificationLink.test.ts`「改為只做 `getSafeRedirectTarget` + 舊路徑相容」，與 §1.2 AC-2.4、§9.2 的 `matchRoutes` 比對不一致 | 改為「舊路徑相容 → `getSafeRedirectTarget` → `matchRoutes`；六個向量逐一回 fallback」 |
| R2-S5 | 建議 | §13.6 M-2 第 1162 行；§11 決策 20 第 1079 行；GLOBAL §4.3 | (1) 提交後刪 GCS 與 GLOBAL §4.3「刪除類先在交易外完成 I/O，成功後才開交易寫狀態」相反，文件沒有註明是刻意偏離（GLOBAL 的寫法以「保留列 + `purged` 標記」為前提，這裡是刪列，不適用）。(2) 孤兒物件只記 WARN；`care_media/` 不受 lifecycle 管理，孤兒會永久留存，程序在提交與刪除之間結束時連 log 都沒有 | (1) 決策 20 補一句偏離理由。(2) 刪除失敗改記 ERROR 並帶 `objectKey`（GLOBAL §2.9 允許記物件鍵）；§13 新增一列給 SD-CARE 重建時補「照護媒體孤兒物件清除」（比照 SD-ORDER C10、SD-TRUST KC2），本次列為已知缺口 |
| R2-S6 | 建議 | §8.4 N-D2 (1) | 預檢只有文字描述，「R2 後仍無法推導對象的列」這類條件要自己重寫 R2 的邏輯，部署當下手寫容易錯 | 預檢 SQL 寫成檔案 `backend/src/main/resources/db/ops/notify_contract_preflight.sql`（只有 `SELECT count(*)`，比照 `kyc_standings_resync.sql`），`NotificationMigrationIntegrationTest` 對同一份檔案執行並斷言各計數 |
| R2-S7 | 建議 | §13.3 第 1126–1130 行 | O 表的表頭和第一列之間插了一段引用（`> 本節 O-1 ~ O-4 ...`），Markdown 表格會斷掉，O-1~O-8 不會以表格呈現 | 把引用段移到表頭之前 |
| R2-S8 | 建議 | §10.2；`E2eJourneyCleanupIntegrationTest.java:68`、`NotificationEmailDispatchScopeIntegrationTest.java:52` | contract 後 `type` NOT NULL、`role_target` 與 `email_status` 沒有預設值；現有測試以原生 SQL 插入通知時沒帶這些欄位，第二次發布後會失敗 | §10.2「刪除 / 改寫」列補這兩個測試類別（改用 `enqueue` 或補齊欄位） |
| R2-S9 | 建議 | §1.1 AC-1.3；§2.4.1 `NotificationParams` strip | `NotificationParams` 會把字串頭尾空白（含 CR / LF）strip 掉，AC-1.3 的名稱 `<img ...>\r\n` 進入標題前 CR / LF 已被移除，整合測試無法驗證主旨淨化本身 | AC-1.3 的整合測試把 CR / LF 放在名稱中間（例 `A\r\nB`）；主旨淨化另由 `NotificationEmailRendererTest` 單元測試覆蓋（已有） |

### 跨 SD 衝突（第 2 輪）

見 `docs/reviews/_sd-cross-check.md`「SD-NOTIFY 第 2 輪」段。SD-TRUST、SD-SUPPLY、SD-ERD 本輪沒有變更，和修訂後的 SD-NOTIFY 一致；新發現兩項：R2-I1 與 baseline CQ-52 / PRD-014 BR-5 衝突；SD-TRUST §5.3 沒有寫 contract 檔放置規則。

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q5 / CQ-16 | Resend 對 Email 寄送請求回 409 時（多半表示同一則通知的前一次請求已被受理或內容不同），要依 PRD-014 / baseline 直接判失敗，還是當作暫時錯誤重試？後者需要修訂 baseline CQ-52 與 PRD-014 BR-5 / D5 | 依 PRD 直接判失敗（attempts + 1、記 WARN），不改上游文件 |

---

## 第 3 輪（2026-12-12）

> 受審：`docs/sd/SD-NOTIFY.md`（In Review，第 2 輪修訂後，未 commit）與新增的 `backend/src/main/resources/db/ops/notify_contract_precheck.sql`（c1–c9，未執行過）。CQ-16 已由使用者 2026-12-12 決定（409 直接判失敗），不再列為問題。
> 唯讀查證：預檢 SQL 逐行比對 §5.1.1 R1–R7、§5.1.2 P1–P3、§5.2 contract DDL 與現有 schema（`V20260614_01`、`V20261122_02`）；SD-TRUST §5.3 新增段與變更紀錄（`git diff`）。預檢 SQL 沒有實際執行，語法判斷依 PostgreSQL 規則人工檢查。

### 結論

**需修正**：0 項阻擋、1 項重要、6 項建議；沒有待使用者回答的問題。表頭狀態改回 `Needs Clarification`（審查 agent 可設定的狀態；本輪無新 CQ）。

- 第 2 輪 R2-I1、R2-I2、R2-S1–S9、跨 SD Y2 / Y3 全部實質解決。
- 409 → `FAILED` 與「租約過期算一次逾時」在 §3.2、§4.3、§7.4、決策 2、§10.2、AC 對照表、N-D1、CQ-16 之間**一致**，也都落在 PRD D4 / D5 之內。殘留兩處措辭（R3-S5、R3-S6）。
- 剩下一項重要問題：預檢只是部分涵蓋。contract 有兩個會讓遷移失敗的條件沒有回填規則；其中一個沒有計數，另一個有計數但被說成「contract 會處理」（R3-I1）。

### 第 2 輪問題處理狀況

| # | 處理 | 驗證結果 |
|---|------|---------|
| R2-I1 | 409 依 PRD D5 / BR-5 直接 `FAILED`、attempts + 1、`HTTP 409`、WARN；§4.3、§7.4、決策 2、N-D1、§10.2、AC-1.4 列、CQ-16 同步 | **已解決**，各處一致。殘留：409 測試寫在 AC-1.4 列，應屬 AC-1.5「其他 4xx」（R3-S6） |
| R2-I2 | 租約過期 = 一次逾時：attempts + 1、`LEASE_EXPIRED`、退避、本輪不寄、滿 5 次 `FAILED` | **已解決**：每次崩潰恰好消耗 1 次（崩潰那次沒有寫回，不會重複計數），最多 5 次，不新增 PRD 沒有的失敗路徑。殘留：實作說明「`RETURNING` 帶回舊的 `email_claim_token`」不成立（R3-S4）；§7.4 舊列措辭（R3-S5） |
| R2-S1 | 分類字串補 `LEASE_EXPIRED`、`HTTP 409` | 已解決 |
| R2-S2 | O-3 改「必傳 `ownerName` 鍵，值可為 null」 | 已解決 |
| R2-S3 | 種子以 `E'...\n...'` 或 `chr(10)` 寫入換行 | 已解決 |
| R2-S4 | Vitest 描述改為「舊路徑相容 → `getSafeRedirectTarget` → `matchRoutes`」 | 已解決 |
| R2-S5 | 決策 20 註明刻意偏離 GLOBAL §4.3 及理由；刪除失敗記 ERROR 帶 `objectKey`；§13.8 C-1 SD-CARE 孤兒清除待辦 | 已解決。失敗模式（提交後刪除失敗、程序中途結束）已明列為已知缺口，可接受 |
| R2-S6 | 預檢寫成 `db/ops/notify_contract_precheck.sql`，遷移 IT 執行同一份 | 已做，但涵蓋不完整（R3-I1）；執行時機沒寫清楚（R3-S1） |
| R2-S7 | §13.3 引用段移到表格前 | 已解決 |
| R2-S8 | 兩個原生 SQL 插入的測試列入改寫 | 已解決 |
| R2-S9 | AC-1.3 的 CR / LF 放在名稱中間 | 已解決 |
| Y2 | SD-TRUST §5.3 補放置規則，變更紀錄記「核准後措辭修訂」 | 已解決（SD-TRUST 第 414 行、第 994 行） |
| Y3 | 決策 20、§13.8 C-1 | 已解決 |

### 預檢 SQL 檢查（`notify_contract_precheck.sql`）

**語法**：9 個 `SELECT` 以 `UNION ALL` 串接，最後 `ORDER BY check_name` 作用於整個聯集，且第一個分支有 `check_name` 別名，合法；字串常值在 UNION 中會解析為 `text`；分支之間的 `--` 註解不影響解析。人工判斷可執行（未實跑）。

**唯讀**：全部是 `SELECT count(*)`，沒有 DML / DDL / 函式副作用，可重跑。

**執行時機**：c4、c7 引用 expand 才新增的 `subject_user_id`。在目前正式站（expand 前的 schema）執行會報 `column "subject_user_id" does not exist`。報錯本身無害，但檔頭只寫「部署前」，SD 的 §5.2、N-D2 也沒寫明「expand 已套用、contract 尚未套用」（R3-S1）。

**逐項對應 contract**：

| 檢查 | 對應 contract 規則 | 結論 |
|------|-------------------|------|
| c1 `role_target` 異常值 | R7 改寫或刪除 | 對應正確 |
| c2 關聯訂單不存在 | R4 刪除 | 對應正確 |
| c3 收件者非訂單一方 | R4 刪除 | 對應正確 |
| c4 對象 = 收件者 | **沒有任何 R 規則處理**；R2 只填 NULL，R4 只刪「收件者非訂單一方 / 訂單不存在 / 對象仍 NULL」 | 非 0 時 `ck_notifications_subject_not_self` 會讓 contract **失敗**，但檔頭與 N-D2 都說「contract 內 R4–R7 會處理、非 0 不代表遷移會失敗」（R3-I1） |
| c5 已讀旗標不一致 | R5 | 對應正確 |
| c6 有類型無連結 | R6 | 對應正確 |
| c7 R2 後仍無對象 | R4 刪除 | 語意正確；與 c2 有重疊（訂單不存在且對象為 NULL 的列兩邊都算），檔頭「c7 與 c2 的總和」會重複計數（R3-S3） |
| c8 `type IS NULL` | 刪除 | 對應正確 |
| c9 舊 dispatcher 嘗試過的待寄送列 | 與 contract 無關，屬 N-D1 參考 | 可接受（見下方超出指示改動） |
| （缺）`email_status = 'NOT_APPLICABLE' AND type IS NOT NULL` | contract 重建 `ck_notifications_email_status` 時移除 `NOT_APPLICABLE`，只靠「刪除 `type IS NULL`」清掉舊列 | 有類型、狀態卻是 `NOT_APPLICABLE` 的列（例：以原生 SQL 插入、未帶 `email_status` 的資料，欄位預設值就是 `NOT_APPLICABLE`）會讓 contract **失敗**，預檢沒有計數，也沒有回填規則（R3-I1） |
| （缺）R1 `ALL` / `CLIENT` 改寫、P1 / P2 偏好改寫 | contract 第一段會再執行 | 檔頭說「每列代表 contract 第一段將改寫或刪除的筆數」，實際沒有涵蓋這幾項（R3-S3） |

### 超出指示的四項改動

| 改動 | 判斷 |
|------|------|
| c9（預檢檔內的 N-D1 參考計數） | 可接受。只用既有欄位，標「參考」，不影響其他計數；放在 contract 預檢裡有點錯位，但無害 |
| N-D1 補述（非 0 時由使用者決定是否等舊 dispatcher 寄完） | 可接受。把 CQ-16 的副作用（舊列重試撞 409 → `FAILED`）交給使用者在部署當下判斷，合理 |
| §13.8 C-2（第 5 組過渡範本待 PRD-021 / 013 重新定義） | 可接受。與 §7.3 第 5 組 `TRANSITIONAL` 一致；正確排除了屬 PRD-010 的信任圈 / 轉介範本 |
| §7.4「租約過期」列 | 內容正確、與 §3.2 一致；但同表既有的「NC1 程序崩潰 / 逾時」列仍寫「下一輪重新搶單、以冪等鍵擋重寄」，和新列語意重疊、易誤讀成下一輪會立刻重寄（R3-S5） |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R3-I1 | 重要 | §5.1.1 R 規則表、§5.2 contract 第 0 段與 `ck_notifications_subject_not_self` / `ck_notifications_email_status`；`notify_contract_precheck.sql` 檔頭第 5–6 行、c4；§8.4 N-D2 (1)「contract 內 R4–R7 會處理這些列」 | 第 2 輪 I7 的目標是讓 contract 不會因舊資料失敗，但還有兩個失敗條件沒有處理：(1) **對象 = 收件者**（c4）：沒有回填規則，非 0 時 `ck_notifications_subject_not_self` 會失敗，而檔頭與 N-D2 說的是「非 0 不代表遷移會失敗、R4–R7 會處理」，會讓執行預檢的人誤判可以部署；(2) **有類型但 `email_status = 'NOT_APPLICABLE'`**：預檢沒有計數，contract 移除 `NOT_APPLICABLE` 值時會失敗。兩者正式站預期都是 0（新程式的 `NotificationCommand` 擋 `subjectUserId == recipientUserId`，`enqueue` 一律寫明確狀態），但預檢就是為了「非預期」而存在；而且 contract 一失敗會連帶卡住 SD-SUPPLY / SD-TRUST 兩支 contract | 二擇一（不需使用者決定）：(a) 補回填規則：R8「`subject_user_id = user_id` → 設為 NULL」，有關聯訂單者再交給 R2 / R4；R9「`type IS NOT NULL AND email_status = 'NOT_APPLICABLE'` → 改為 `SKIPPED_PREFERENCE`（或刪除）」；預檢補 c10 計數 R9；`NotificationMigrationIntegrationTest` 補兩種樣本。(b) 不補規則：預檢檔頭與 N-D2 把 c4 與新增的 c10 標為「**非 0 → contract 會失敗，必須先處理再部署**」，其餘才是「只為知道規模」。建議 (a) |
| R3-S1 | 建議 | 預檢檔頭第 1–3 行；§5.2 第 451 行；§8.4 N-D2 (1) | 沒寫明執行時機。c4、c7 引用 expand 才有的 `subject_user_id`，在 expand 前執行會直接報欄位不存在 | 檔頭與 N-D2 寫明「在 expand `V20261212_10` 已套用（第一次發布完成）、contract 尚未套用時執行；第一次發布前執行會因 `subject_user_id` 不存在而報錯」。檔頭可加一句前置檢查：`SELECT 1 FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = 'subject_user_id'` |
| R3-S2 | 建議 | 預檢檔第 2–3 行 | 「唯讀」只靠內容保證，沒有執行層保護；誤把寫入語句貼進同一份檔案或以讀寫連線執行時沒有攔阻 | 檔案開頭加 `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;`（或以 `BEGIN READ ONLY; ... ROLLBACK;` 包住），任何寫入都會被資料庫拒絕 |
| R3-S3 | 建議 | 預檢檔頭第 5–6 行 | (1) 「每列代表 contract 第一段將改寫或刪除的筆數」不完整：R1（`ALL` / `CLIENT` → `OWNER`）、P1（刪偏好軟刪列）、P2（隱藏類別重設為開啟）沒有計數；(2) 「c7 與 c2 的總和」會重複計算，兩者在「訂單不存在且對象為 NULL」的列上重疊 | (1) 補 c11 `role_target IN ('ALL','CLIENT')`、c12 偏好 `is_deleted`、c13 隱藏類別 `enable_email = false`，或把檔頭改成「列出會刪除或可能失敗的項目」；(2) 改為另算一個 R4 實際會刪的列數（三個條件取聯集、去重），或刪掉「總和」的說法 |
| R3-S4 | 建議 | §3.2 第 233 行末「實作：…`RETURNING` 帶回舊的 `email_claim_token` 是否非空」 | PostgreSQL `UPDATE ... RETURNING` 回傳的是更新**後**的值，此時 token 已被換成 `:mine`，拿不到舊值 | 改寫為以 CTE 先選出候選並帶出舊值，例：`WITH c AS (SELECT id, email_claim_token AS old_token FROM notifications n WHERE … FOR UPDATE OF n SKIP LOCKED LIMIT :chunk) UPDATE notifications t SET … FROM c WHERE t.id = c.id RETURNING t.id, c.old_token IS NOT NULL AS lease_expired` |
| R3-S5 | 建議 | §7.4 第 885 行「NC1 程序崩潰 / 逾時」列 | 新增的「租約過期」列（第 883 行）已定義崩潰後的處理：算一次逾時、退避、本輪不寄。舊列仍寫「租約到期後下一輪重新搶單；Resend 以同一 `Idempotency-Key` 擋重寄」，容易被讀成「下一輪立即重寄」 | 兩列合併，或舊列改為「租約到期後由下一輪記為一次逾時（見上一列），之後依退避重寄；重寄時以同一 `Idempotency-Key` 擋重複」 |
| R3-S6 | 建議 | §1.1 AC-1.4 列（第 31 行）、AC-1.5 列（第 32 行） | 409 → `FAILED` 的測試寫在 AC-1.4（暫時失敗重試），但依 CQ-16，409 屬 AC-1.5「其他 4xx 直接失敗」 | 409 案例移到 AC-1.5 列（和 422、403 並列：`FAILED`、attempts 1、再跑 0 次） |

### 跨 SD 衝突（第 3 輪）

沒有新發現。SD-TRUST §5.3 的放置規則與 SD-NOTIFY §5.2、SD-SUPPLY §5.2 做法一致，SD-TRUST 變更紀錄已記錄；SD-SUPPLY、SD-ERD 本輪沒有變更，仍一致。`_sd-cross-check.md` 不追加。

### 待使用者回答

無。

---

## 第 4 輪（2026-12-12，最終確認）

> 範圍：只看第 3 輪修訂的變更，以及它們對全文一致性的影響。變更位置：§3.2 第 233 行、§4.3 搶單列（第 313 行）、§5.1.1 R8 / R9（第 436–437 行）、§5.2 第 0 段順序（第 460–461 行）與預檢說明（第 453 行）、§7.4 合併列、§1.1 AC-1.5 列（第 32 行）、§8.4 N-D2、§10.2 `NotificationMigrationIntegrationTest`、`backend/src/main/resources/db/ops/notify_contract_precheck.sql`（c0–c14）。預檢 SQL 仍未實際執行，語法依 PostgreSQL 規則人工檢查。

### 結論

**可核准**：0 項阻擋、0 項重要、2 項建議，沒有待使用者回答的問題。依規定審查 agent 不寫 Approved，表頭狀態維持 `In Review`，註明本輪結論「可核准」，等使用者核准。

### 第 3 輪問題處理狀況

| # | 處理 | 驗證結果 |
|---|------|---------|
| R3-I1 | 新增 R8（對象 = 收件者 → 設 NULL，排在 R2 前）、R9（有類型但 `NOT_APPLICABLE` → `SKIPPED_PREFERENCE`，排在刪除 `type IS NULL` 之後）；§5.2 第 0 段寫明完整順序；預檢補 c10；遷移 IT 補兩種樣本、連跑兩次驗可重跑 | **已解決**。逐一核對 contract 新增的約束：`ck_notifications_role` 由 R1 / R7 處理、`subject_for_order` 由 R2 / R4、`subject_not_self` 由 R8（之後 R2 重填或 R4 刪除）、`read` 由 R5、`email_status` 由刪 `type IS NULL` 加 R9、`type NOT NULL` 由刪除、`link_url NOT NULL` 由 R6 加刪除、偏好 `ck_pref_account_auth_locked` 有舊約束保證。每個失敗條件都有對應規則，預檢檔頭「非 0 不會讓 contract 失敗」現在成立 |
| R3-S1 | 預檢檔頭、§5.2、N-D2 寫明「expand 已套用、contract 尚未套用」；c0 檢查 `flyway_schema_history`（`20261212.10` 已成功、`20261212.20` 未套用）與 `subject_user_id` 欄位 | 已解決。Flyway 以 `V20261212_10` 存版號 `20261212.10`，比對字串正確；c0 是獨立語句，在 expand 前執行時會先印出 c0，再於 c04 報錯，`ON_ERROR_STOP` 結束後連線關閉、交易回滾，無副作用 |
| R3-S2 | `BEGIN READ ONLY; ... ROLLBACK;` | 已解決 |
| R3-S3 | 補 c11（R1）、c12（P1）、c13（P2）；c7 加入「對象 = 收件者」；新增 c14 為 R4 去重後的刪除數 | 已解決。c14 的條件「有關聯訂單，且不存在『訂單存在、收件者是其中一方』」等於 R4 三個條件的聯集：R2 會替「訂單存在、收件者是一方」的列補上對象，所以「R2 後仍無對象」必然落在前兩個條件內。c7 ⊆ c14。殘留小重疊：c13 也會算到 c12 的軟刪列（P1 先刪、P2 才改），只影響規模估計 |
| R3-S4 | 搶單改為 `WITH c AS (SELECT n.id, n.email_claim_token AS old_token FROM notifications n WHERE … ORDER BY … LIMIT :chunk FOR UPDATE OF n SKIP LOCKED) UPDATE notifications t SET … FROM c WHERE t.id = c.id RETURNING …, (c.old_token IS NOT NULL) AS lease_expired` | **已解決，語法與語意正確**。PostgreSQL 的子句順序 `ORDER BY → LIMIT → FOR UPDATE OF n SKIP LOCKED` 合法；修改資料的 CTE 只評估一次，鎖住的列在同一語句內被 UPDATE；`FOR UPDATE OF n SKIP LOCKED` 仍在，候選的測試資料排除仍是 `NOT EXISTS` 子查詢，不會鎖到 `users` / `orders`。`old_token IS NOT NULL` 等於「租約過期」成立：預算用完與 429 釋放都把 token 清成 NULL，租約未過期的列不會被選入。§3.2 與 §4.3 寫法一致 |
| R3-S5 | §7.4 合併為「NC1 程序崩潰 / 逾時（租約過期）」一列 | 已解決，與 §3.2 一致 |
| R3-S6 | 409 測試移到 AC-1.5（與 422、403 並列） | 已解決；AC-1.4 列已不含 409 |

### 本輪重點檢查

**R8 / R9 順序與可重跑**：第 0 段順序 `R1 → R8 → R2 → R3 → P1 → P2 → R4 → R5 → R6 → R7 → 刪除 type IS NULL → R9 → 加約束`。
- R8 在 R2 前，所以「對象 = 自己」的訂單類列會先清空，再由 R2 依收件者重填；非訂單類（例 `SITTER_SUSPENDED_OWNER`）清空後由 R3 依稽核紀錄重填，沒有稽核紀錄的就落入平台通知，不違反任何約束。
- R4 在 R2 後，R9 在刪除 `type IS NULL` 之後，順序正確。
- 每條規則執行後，其條件都不再成立（R8 設 NULL、R9 改狀態、R4 / R7 刪除或正規化），所以連跑兩次結果相同。唯一的小瑕疵是 R6 / R7 的先後（R4-S1）。

**R9 改寫成 `SKIPPED_PREFERENCE` 的理由**：**可接受**。
- 刪除會讓使用者看得到的站內通知消失，違反 BR-2「站內一律寫入」。
- `NOT_APPLICABLE` 與 `SKIPPED_PREFERENCE` 都是「不寄送」的終態，改寫不會觸發 NC1 補寄。
- 語意不精確只出現在內部查詢（inspect / NT1），而且預期 0 列。

**預檢 SQL**：
- 語法：`BEGIN READ ONLY;` → c0 獨立 `SELECT` → c01–c14 的 `UNION ALL` 加 `ORDER BY check_name`（排序鍵取第一個分支的別名，合法）→ `ROLLBACK;`。字串常值在 UNION 中解析為 text；所有被比較的欄位都是 NOT NULL，`NOT IN` 不受 NULL 影響。
- 對應：c01 → R7、c02 / c03 / c07 / c14 → R4、c04 → R8、c05 → R5、c06 → R6、c08 → 刪除、c10 → R9、c11 → R1、c12 → P1、c13 → P2，與檔頭說明及 N-D2 一致；c09 為 N-D1 參考。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R4-S1 | 建議 | §5.2 第 460 行第 0 段順序；§5.1.1 R6 / R7 | R6 依 `role_target` 決定退回連結，卻排在 R7（正規化大小寫）之前。若有 `role_target = 'sitter'` 且無連結的列，R6 會填成 `/owner/notifications`，R7 再把角色改為 `SITTER`，結果連結指向錯的角色。預期 0 列，不影響遷移成敗 | 順序改為 `… R5 → R7 → R6 …`（R6 的「R1 之後執行」註記改為「R1、R7 之後」） |
| R4-S2 | 建議 | §10.2 `NotificationMigrationIntegrationTest`「以獨立連線執行同一份預檢檔並斷言各計數」 | 若照 I6 的做法用 Spring `ScriptUtils` 執行，`SELECT` 的結果集會被丟掉，拿不到計數可斷言 | 寫明作法：以 `ScriptUtils.splitSqlScript` 拆出語句，略過 `BEGIN` / `ROLLBACK`，在 `TransactionTemplate`（`readOnly = true`）內以 `JdbcTemplate.queryForList` 逐句執行並斷言；或在 Testcontainers 容器內以 `psql -f` 執行並解析輸出 |

### 跨 SD

本輪沒有新發現；變更只在 SD-NOTIFY 與其預檢檔內。`_sd-cross-check.md` 不追加。

### 待使用者回答

無。待核准時請使用者一併確認 CQ-7 的 14 則擬定文案（§7.3 標「擬」者，CQ-7 已約定於 SD 核准時確認）。

---

## 第 5 輪（2026-12-24，PRD-010 / 014 / 020 回寫）

> 受審：`docs/sd/SD-NOTIFY.md`（In Review），分支 `docs/prd-019-020-010-rewrite`，HEAD `fd763ce`，範圍 = `git diff cf0b38f..HEAD -- docs/sd/SD-NOTIFY.md`（表頭、§1.3 AC-3.1 / 3.7 / 3.8、§1.4 BR-18、§5.4、§6.3 NA7 / NA8、§7.1 N-44 / N-47 / 過渡列 / PRD-012 列、§7.3、§9.1 `/preferences`、§12 CQ-7 / CQ-17、§13.10）。
> 基準：PRD-020（Approved）；PRD-014（**In Review**，2026-12-24 起回寫中：BR-18 開放 `REFERRAL`、AC-3.1 / 3.7 / 3.8、BR-26、CQ-27、CQ-28 修訂、§4.4 A 表 N-44 / N-47 / N-48、B 表 N-49）；PRD-010（**In Review**，BR-13 轉介 Email 改成單一連結）；baseline（Approved）。
> 使用者已決、不列為問題：CQ-17（不補救已部署的 `REFERRAL` 重設）；N-1（Email 版型不改、單一「前往查看」連結）；N-4（等 PRD-012）；CQ-7 的擬定文案留到核准時確認。
> 唯讀查證：`db/migration` 最大版號 `V20261220_10`，`V20261224_10` 接在其後，沒有其他 SD 使用 `V2026122x` 版號；Flyway 未設 `outOfOrder`。`V20261212_20__notify_contract.sql:87–96`：偏好表只有 `ck_pref_account_auth_locked`，沒有限制 category 值域，開放 `REFERRAL` 不需要遷移。`NotificationService.java:95–99`：`emailEnabled` 對任何類別都讀偏好列（無列為 true），所以 NA8 寫入 `REFERRAL` 後新舊程式都會照偏好執行。`NotificationPreferenceValidator.java`：現況只接受 `ORDER_AFFAIR` / `ACCOUNT_AUTH`。`NotificationTemplateRenderer.java:39、87`：未引用的鍵只記 WARN。範本沒有快取（每次查 DB）。`PreferencesPage.tsx:151`：以 `category in CATEGORY_META` 過濾，舊前端收到 `REFERRAL` 不會渲染。`notification_templates.lifecycle` 只用於盤點，不影響執行（§3 第 415 行）。`TS-014-notification-center.md:257` NP-01 斷言「只有兩個開關」。

### 結論

**需釐清**：1 項阻擋（上游未核准）、2 項重要、4 項建議、1 項待使用者回答。

- 設計本身正確：`V20261224_10` 只有兩句以主鍵定位的 `UPDATE`，可重跑。滾動部署四種組合（新舊程式 × 新舊範本、新舊前端 × NA7 三類）都已驗證不會拋例外。偏好開放 `REFERRAL` 不需要遷移，`enqueue` 也不需要修改。N-2 的停用順序（先停發、確認舊 revision 無流量後再刪範本列）正確，避免 `NotificationTemplateMissingException` → 500。
- 追溯：PRD-014 AC 24 / 24 仍在 §1.3；本輪受影響的 AC-3.1、3.7、3.8 都有更新測試。PRD-020 BR-13 對到 §7.3 `ORDER_MEDIATED`，測試三個案例。
- 表格儲存格內沒有 HTML 標籤。

### 依上游核准狀態（硬性規則 2）

| 本 SD 內容 | 依據 | 上游狀態 | 判定 |
|-----------|------|---------|------|
| `ORDER_MEDIATED` 範本改字面、`ACTIVE`（§5.4、§7.3） | PRD-020 BR-13 | Approved | 可核准 |
| `REFERRAL` 偏好開放（N-3：NA7 三類、NA8 接受、`preferences-toggle-referral-email` / `preferences-referral-note`） | PRD-014 BR-18、AC-3.1、AC-3.7、CQ-27 | **In Review** | 內容是使用者 2026-12-24 的決定（CQ-27），但 PRD 文字尚未核准 |
| CQ-17、§1.3 AC-3.8 測試維持已部署行為 | PRD-014 BR-26、AC-3.8、CQ-28 修訂 | **In Review** | 同上（使用者決定，PRD 已改寫對齊、未核准） |
| `TRUST_CIRCLE_INVITED` 改 `ACTIVE`；`TRUST_CIRCLE_ACCEPTED` / `REFERRAL_RECEIVED` 停用；N-1 | PRD-010 BR-13、BR-14；PRD-014 N-44 / N-48 | **In Review**（PRD-010 核准後因 BR-13 退回） | 同上；N-1 只有決定，實作在 SD-TRUST |

結論：依賴的內容都來自使用者決定，設計不需要等上游再修改，但**依硬性規則 2，本 SD 不能早於 PRD-014、PRD-010 回到 Approved 之前核准**。這是核准順序的問題，不是設計缺陷。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋（核准前提） | 表頭第 7 行「PRD-014（Approved 2026-12-12…）」「PRD-010（…Approved 2026-12-24…）」 | 兩張 PRD 目前都是 In Review，表頭寫 Approved 是錯的，會讓核准者以為上游已定案。硬性規則 2 要求 SD 依 Approved PRD | (1) 表頭改成實際狀態，例如「PRD-014（In Review，2026-12-24 回寫 BR-18 / BR-26 / AC-3.1 / 3.7 / 3.8，前次 Approved 2026-12-12）」「PRD-010（In Review，BR-13 轉介 Email）」。(2) 等 PRD-014、PRD-010 由使用者核准後，再核准本 SD（Q-1） |
| N5-1 | 重要 | §7.1 第 733 行標題「N-01 ~ N-47」；第 782、787 行 | PRD-014 §4.4 現在有 A 表 N-48（`TRUST_CIRCLE_INVITED`）與 B 表 N-49（ADMIN 人工設定訂閱），但 §7.1 仍把 `TRUST_CIRCLE_INVITED` 放在「（無編號，過渡）」列，ADMIN 訂閱通知也是無編號。以 PRD 編號追溯時對不到 | 標題改「N-01 ~ N-49」；把 `TRUST_CIRCLE_INVITED` 拆成獨立的 N-48 列（SITTER、REFERRAL、非 mandatory、對象 = 邀請者、SD-TRUST）；PRD-012 列標 N-49。過渡列只保留照護三型與 `TRUST_CIRCLE_ACCEPTED` |
| N5-2 | 重要 | §9.1 `/preferences` 列；§13.10 N-3；`TS-014:257` NP-01 | TS-014（Approved 2026-12-15）NP-01 斷言「只有兩個開關」。N-3 的前端上線後，這支 E2E 會失敗；AC-3.7 的新斷言（關閉 `REFERRAL` 後收到 N-48 → `SKIPPED_PREFERENCE`）在 TS-014 也沒有情境 | §13.9 / §13.10 新增一列：TS-014 NP-01 改三個開關與說明文字、補 AC-3.7 `REFERRAL` 情境，與 N-3 前端同批（由 `/ts` 處理） |
| N5-3 | 建議 | §1.3 第 61 行 AC-3.8「PRD-014 AC-3.8 改為 P 的 `REFERRAL` Email 仍為關閉（CQ-28）…落差見…」；§13.10 第 1240 行 N-3「PRD-014 CQ-28 / BR-26 要保留舊 `REFERRAL` Email 值」 | PRD-014 已在 `fd763ce` 改成依已部署行為（BR-26：`REFERRAL` 重設為開啟、不補救），所以「落差」已經不存在，這兩段描述過時 | 改成「與 PRD-014 AC-3.8（2026-12-24 修訂）一致：P 的 `REFERRAL` 為開啟」，刪掉落差說明 |
| N5-4 | 建議 | 第 783 行 N-44「`REFERRAL_RECOMMENDED`（OWNER）**正式**」；§7.3 第 5 組 | 範本列仍是 `TRANSITIONAL`（§5.4 只改 `ORDER_MEDIATED` 與 `TRUST_CIRCLE_INVITED`），程式也仍是每位被推薦保母 1 則、連結 `/booking/{id}`，標「正式」與 `lifecycle` 不一致。`TRUST_CIRCLE_INVITED` 同理：改成 `ACTIVE` 時，PRD-010 BR-13「只對可投遞的邀請」還沒實作 | N-44 改成「事件正式（PRD 已定）、範本與程式待 SD-TRUST，`lifecycle` 維持 `TRANSITIONAL`」；`TRUST_CIRCLE_INVITED` 註明「`ACTIVE` 只代表文案定案，觸發條件依 SD-TRUST 改寫」 |
| N5-5 | 建議 | §5.4 第 519 行 | 沒有提到遷移檔第一行 `SET lock_timeout`（§5.0 通則與既有遷移的寫法）。兩列 `UPDATE` 只會與 `FOR UPDATE` 衝突，風險很低，但寫明可以避免實作者漏掉 | 補「檔頭依 §5.0 `SET lock_timeout = '10s'`」 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | SD-NOTIFY 依賴的 PRD-014、PRD-010 仍是 In Review。核准順序怎麼排？ | 先核准 PRD-014、PRD-010，再核准 SD-NOTIFY，可以與 SD-ORDER 同一則訊息，但 PRD 寫在前面。不拆出 `ORDER_MEDIATED` 先核准：拆開要多一次文件往返，而且 SD-ORDER M35 本來就同一次發布 |

### 跨 SD

- **SD-ORDER M35**：AC-3.1 文案以 `V20261224_10` 已部署為前提（SD-ORDER 第 3 輪 O-2）。
- **SD-TRUST（下一輪）**：N-1 範本參數清單化與 `linkPath = /owner/referrals/{referralId}`、N-2 停發與刪列、N-48 只對可投遞邀請；在 SD-TRUST 改寫前，現況 `ReferralService.java:149–156` 仍發 `REFERRAL_RECEIVED`，且每位被推薦保母發 1 則。
- **TS-014**：NP-01 與 AC-3.7 `REFERRAL` 情境（N5-2）。
- **SD-BILLING**：N-49 範本由 SD-BILLING 以新遷移加入（等 PRD-012）。

---

## 第 6 輪（2026-12-24，delta 複審 `bb095f3..a680dd7`）

> 範圍：只看 a680dd7 對 SD-NOTIFY 的變動（表頭第 7 行、§1.3 AC-3.8、§5.4、§7.1 N-44 / N-48 / N-49、§13.10 N-3 / N-5）。

### 結論

**需修正（只剩上游狀態）**：第 5 輪 B1、N5-1~N5-5 全部處理；新發現 1 項同類的上游狀態錯誤。PRD-014 AC 24 / 24 維持。依硬性規則 2，仍須等 PRD-014、PRD-010、PRD-020 重新核准。

### 第 5 輪項目核對

| # | 結果 | 位置 |
|---|------|------|
| B1 | 已解決（PRD-014 / PRD-010 改 In Review 並寫核准前提） | SD-NOTIFY.md:7 |
| N5-1 | 已解決（標題 N-01~N-49、N-48 獨立列、N-49 標號） | SD-NOTIFY.md:733、:782、:787 |
| N5-2 | 已解決（§13.10 N-5，待 `/ts`） | SD-NOTIFY.md:1243 |
| N5-3 | 已解決 | SD-NOTIFY.md:61、:1241 |
| N5-4 | 已解決 | SD-NOTIFY.md:783、:787 |
| N5-5 | 已解決 | SD-NOTIFY.md:521 |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| N6-1 | 阻擋（流程，同 B1） | SD-NOTIFY.md:7「PRD-020（`ORDER_MEDIATED`，Approved 2026-12-24）」 | PRD-020 已在 1eb377f 退回 In Review。`ORDER_MEDIATED` 範本（§5.4、§7.3）是本 SD 唯一依 PRD-020 的內容，第 5 輪判定「可核准」的那一列不再成立 | 改為 In Review；核准前提改成「PRD-014、PRD-010、PRD-020 重新核准後」；00-SD-PLAN.md:15、:20 同步 |
