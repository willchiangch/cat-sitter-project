# SD 跨文件一致性檢查

> 各 SD 審查時發現的跨 SD 衝突（table、API、呼叫契約、版號、測試資料），每輪追加一段。單份 SD 內的問題寫在該 SD 的 review 檔。
> 本檔於 2026-12-12 建立（先前不存在）。

---

## SD-NOTIFY 第 1 輪（2026-12-12）

> 受審：`docs/sd/SD-NOTIFY.md`（Draft）。對照：SD-ORDER、SD-FULFILL、SD-TRUST、SD-SUPPLY（皆 Approved）、SD-GLOBAL-SPEC、SD-FRONTEND-SPEC、SD-ERD、現行程式（唯讀）。詳細問題見 `docs/reviews/SD-NOTIFY.review.md`。

### 已同步（核對通過）

| 項目 | 結果 |
|------|------|
| contract 改號 `V20261212_20`（NOTIFY）→ `_30`（SUPPLY，原 `V20261207_21`）→ `_40`（TRUST，原 `V20261207_30`） | SD-TRUST §5.1 / §5.3 / T-D1 / 決策 21 / CQ-8 / CQ-9、SD-SUPPLY §5.1 / §5.2 / R-9、SD-ERD §2.3、pending 檔名與檔頭、`SupplyMigrationIntegrationTest`、`Profile.java`、`db/ops/kyc_standings_resync.sql` 皆已改；Grep 舊號只剩已上線遷移檔註解（刻意不改）與變更紀錄 |
| 三支 contract 欄位相依 | 無：NOTIFY 只寫 `notifications` / `notification_preferences`（唯讀 `orders`、`kyc_audit_logs`），SUPPLY 與 TRUST 刪 `profiles` 不同欄位，順序 `_20` → `_30` → `_40` 任意皆可執行 |
| 範本種子與觸發 SD 的 type 清單 | SD-ORDER §7.2 40 個、SD-FULFILL §7.2 4 個、SD-TRUST §7.2 5 個，與 SD-NOTIFY §7.3 一一相符 |
| `mandatory` 與 baseline CQ-73 | SD-NOTIFY §7.1 / §7.3 一致；SD-ORDER 待 O-4（下表 X1） |
| `openapi.json` 路徑 | 新 NA / NC / NT 路徑與既有端點不衝突 |

### 衝突與落差

| # | 涉及 | 問題 | 處理 |
|---|------|------|------|
| X1 | SD-ORDER §7.2；`AdminOrderService.java:320` | N-28 `SUPPLEMENT_VOIDED_BY_ADMIN` 在 SD-ORDER 與程式仍為 `mandatory = false`；SD-NOTIFY `enqueue` 步驟 2 以範本比對 `mandatory`，不一致即拋例外 → ADMIN 調解作廢補款（E29）500 | SD-NOTIFY §13 O-4 已列；必須與 SD-NOTIFY 同一次發布（第一次發布），SD-ORDER 以核准後修訂處理 |
| X2 | SD-ORDER §2.4.2 / §8.1 C11、§10.4；`NotificationEmailDispatcher` | C11 `?orderId=` 現況「任一方為測試帳號」即處理，PRD-014 BR-22 改為「雙方皆是」 | SD-NOTIFY §13 O-6 已列 |
| X3 | SD-ORDER §7.2 參數、SD-FULFILL §7.2、`OrderNotifier` / `FulfillNotifier` / `KycNotifier` / `OrderCancelService` / `ModificationService` 等呼叫點 | 新 `NotificationParams` 拒收裸 `Integer`、預先格式化的時間字串仍可收但語意改變、`List<Map>` 需改 `List<NotificationParams>`、`initiatedBy` → `initiatorLabel`、`NEW_BOOKING_REQUEST` 須帶 `ownerName`；任何漏改的呼叫點在執行期才會 500（該轉移整筆回滾）。另名稱類參數可為 null（`users.full_name` 可空），見 SD-NOTIFY 審查 B1 | SD-NOTIFY §13 O-3、U-1（漏 `visits`）、T-1；建議每個觸發 SD 的 IT 至少跑過每個 type 一次（現有 journey IT 多數已覆蓋），並以 `NotificationTemplateSeedTest` 掃描呼叫點 |
| X4 | SD-TRUST §14（測試資料）、§12 CQ-2；TS-017、TS-JOURNEY-05 | `sitter-setup.emailPreferences` 帶 `ACCOUNT_AUTH = false` 現為 400 `field=body`，SD-NOTIFY 改為 `field=emailPreferences.ACCOUNT_AUTH`；SD-TRUST CQ-2 仍 Open | SD-NOTIFY §13 T-2、T-4 已列；TS-017 同步 |
| X5 | SD-ORDER §10.4 cleanup；`E2eJourneyDataCleanupService` | expand 新增 `notifications.subject_user_id` FK → `users`；cleanup 刪 `users` 前須先刪 `subject_user_id` 屬測試帳號的通知（同一次發布） | SD-NOTIFY §13 M-9、O-7 已列（SD-NOTIFY §5.1 誤寫「§13 O-9」，審查 S3） |
| X6 | SD-GLOBAL-SPEC §3.4 | NA2 路徑參數 `subjectUserId` 是「操作對象」篩選，未登記在 §3.4「允許的例外」（AU 白名單依它） | 建議 SD-NOTIFY §13.1 新增 G-6（審查 S8） |
| X7 | SD-FRONTEND-SPEC §2.5、§3、§4 | (1) `getSafeRedirectTarget` 放行 `/%09/evil.example`，通知點擊需再比對已知路由才能滿足 PRD-014 AC-2.4（審查 I4，F-5 需改寫）；(2) BR-25 全站路由守衛與 `BottomNav` 由 SD-FRONTEND-SPEC 定義（F-1、F-2）；(3) testid 例外登記漏 `preferences-*`、`role-switch-guard-loading`（F-3） | SD-FRONTEND-SPEC 與 SD-NOTIFY 同批修訂 |
| X8 | 未重建模組（SD-CARE：`CareNoteService`、`CareMediaService`；PRD-010：`TrustCircleService`、`ReferralService`；PRD-013：`MediaExpiryWarningBatchProcessor`） | SD-NOTIFY M-1~M-5 直接改寫其他模組的類別（過渡）；`CareMediaService.deleteMedia` 改走 `enqueue` 且不吞例外後，GCS 先刪、DB 回滾會留下壞列（審查 I8） | SD-CARE / PRD-010 / PRD-013 重建時以 SD-NOTIFY §7.3 第 5 組 `TRANSITIONAL` 範本為起點重新定義 |
| X9 | SD-IDENTITY（未撰寫）`sendEmail`（OTP、忘記密碼） | 與 NC1 共用 Resend 帳號速率上限（PRD-014 R-5 預設每秒 2 次）；NC1 以 0.6 秒間隔約 1.67 req/s，同時段的 OTP 寄送可能收到 429（推測性，未實測） | SD-IDENTITY 撰寫時定義 `sendEmail` 對 429 的處理；或 NC1 `min-interval` 調為 1 秒保留餘裕（SD-NOTIFY CQ-9 可覆寫） |
| X10 | SD-ORDER §8.3 D5、README、`project-workflow.md` 規則 4（E2E 對正式站） | NC2 無範圍參數，E2E 呼叫即刪除正式站全部滿 90 天通知，與 N-D3「維持 PAUSED」相衝 | 審查 I5 / 待回答 Q3 |
| X11 | SD-SUPPLY §5.2、SD-TRUST §5.3 部署清單 | 第二次發布三支 contract 同批，但 SD-NOTIFY N-D0 備份與 N-D7 不可逆清單未涵蓋 SUPPLY 的 `DROP TABLE sitter_tags` / `sitter_service_areas` | 審查 I10 |

---

## SD-NOTIFY 第 2 輪（2026-12-12）

> 受審：`docs/sd/SD-NOTIFY.md`（In Review，第 1 輪修訂後）。SD-TRUST、SD-SUPPLY、SD-ERD 自第 1 輪後沒有新變更（`git status` 同 8 個檔案）。詳見 `docs/reviews/SD-NOTIFY.review.md` 第 2 輪。

### 第 1 輪項目追蹤

| # | 狀態 |
|---|------|
| X1（N-28 `mandatory`） | 已列 SD-NOTIFY §13.3 O-4，註明 `AdminOrderService.java:320` 同批改、第一次發布 |
| X2（C11 `orderId` 雙方） | O-6 |
| X3（`NotificationParams` 呼叫點） | O-1~O-3、U-1（補 `visits`）、T-1，註明第一次發布同批 |
| X4（`emailPreferences` 錯誤欄位） | T-2、T-4，註明同批 |
| X5（`subject_user_id` FK 與 cleanup） | M-9、O-7（S3 引用已修正） |
| X6（GLOBAL §3.4 允許的例外） | G-6 |
| X7（FRONTEND-SPEC） | F-3、F-5 已改 |
| X8（未重建模組改寫） | M-2 改為提交後刪 GCS；孤兒物件追蹤見下表 Y3 |
| X9（Resend 速率共用） | SD-NOTIFY §13.7 I-2，列為 SD-IDENTITY 待辦 |
| X10（NC2 正式站） | NC2 `?recipientUserId=`（CQ-14） |
| X11（第二次發布備份） | N-D0 / N-D7 已補 |

### 新發現

| # | 涉及 | 問題 | 處理 |
|---|------|------|------|
| Y1 | baseline §3.6 / CQ-52、PRD-014 BR-5 / D5 | SD-NOTIFY 本輪把 Resend 409 定為暫時錯誤（重試 5 次），上游只允許 429 / 408 例外 | SD-NOTIFY 審查 R2-I1；待使用者回答 Q5 / CQ-16（建議依上游判失敗，不改上游） |
| Y2 | SD-TRUST §5.3 | SD-NOTIFY §5.2 已規定 contract 在第一次發布放 `db/pending/*.sql.next`、N-D2 寫「SD-TRUST contract 屆時新建於 `db/migration`」，但 SD-TRUST §5.3 本身沒寫放置時機。若 SD-TRUST contract 在第二次發布前寫好就放進 `db/migration`，會在錯的發布執行（同 SD-NOTIFY 第 1 輪 I6） | SD-TRUST §5.3 補一句「第二次發布前不得放入 `db/migration`；提前撰寫時放 `db/pending/V20261212_40__trust_kyc_contract.sql.next`」（核准後小修，可隨 SD-NOTIFY §13.5 一併處理） |
| Y3 | SD-GLOBAL-SPEC §4.3；SD-CARE（未撰寫） | SD-NOTIFY M-2 / 決策 20 對 `CareMediaService.deleteMedia` 採「提交後刪 GCS」，與 GLOBAL §4.3 刪除類順序相反（理由成立：刪列而非保留標記）；刪除失敗留下的 `care_media/` 孤兒物件不受 lifecycle 管理、目前沒有清除排程 | SD-NOTIFY 決策 20 註明偏離理由；SD-CARE 重建時補照護媒體孤兒清除（比照 SD-ORDER C10、SD-TRUST KC2） |
