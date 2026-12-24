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

---

## PRD-019 / 010 / 020 / 029 回寫（2026-12-24）

> 受審：`git diff cf0b38f..HEAD -- docs/sd/`（HEAD fd763ce）。對照：SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST（皆 In Review）、SD-ERD、00-SD-PLAN、SD-GLOBAL-SPEC §3.4、SD-FRONTEND-SPEC §2.13 / §3 / §5，以及現行程式（唯讀）。各 SD 的細節見 `SD-SUPPLY.review.md`、`SD-TRUST.review.md` 第 3 輪。SD-ORDER / SD-NOTIFY 本輪只看跨 SD 介面，沒有逐條審查。

### 核對通過

| 項目 | 結果 |
|------|------|
| Table 歸屬 | `favorite_sitters` → SD-SUPPLY；`trust_relationships`、`referral_logs`、信用指標稽核表、`profiles.trust_score` 寫入 → SD-TRUST；`profiles` 表本身 → SD-IDENTITY。00-SD-PLAN 第 12、14 行、SD-ERD §2.3 / §2.4、兩份 SD 表頭三方一致，沒有同一張表出現在兩列 |
| API 歸屬 | PRD-020 的 API 本來就在 SD-ORDER（E27–E29）；`/admin/kyc*` 屬 SD-TRUST，`/admin/forbidden-keywords` 屬 SD-SUPPLY，`/admin/sitters`（新）屬 SD-TRUST，`/admin/subscription` 屬 SD-BILLING。SD-ORDER §9.1 第 2233 行的導覽目標與 SD-FRONTEND-SPEC §2.13 路由表一致。新路由沒有和 `openapi.json` 既有路徑衝突（`/api/admin/sitters/trust-scores` 由 P29-5 取代，下一輪定新路徑時要再核對一次） |
| 可預約判斷單一來源 | 設計層面成立：SD-ORDER §2.4.1 第 429 行定義 `evaluateAll` 為唯一批次入口，「批次版核准前呼叫端不得自行組合判斷」；SD-SUPPLY §2.2 / F-2、SD-TRUST P10-4 都只引用它；SD-SUPPLY §2.5 舊的四條件已降為過渡紀錄，不再是定義 |
| 訂單狀態機 | PRD-010 BR-10 的前置條件（`CANCELLED`、`cancelledBy=SITTER`、`ORDER_REJECTED` log）= SD-ORDER `OrderQueryService.isDeclinedBySitter`（第 387、415 行）= PRD-027 BR-3。轉介不改訂單狀態，O1–O17 的擁有者不變（00-SD-PLAN 第 19 行） |
| 通知事件歸屬 | `REFERRAL_RECOMMENDED`（N-44）、`TRUST_CIRCLE_INVITED` / `_ACCEPTED`、`REFERRAL_RECEIVED` 的觸發方都是 SD-TRUST（SD-NOTIFY 第 783、787 行，SD-TRUST P10-6）。N-1（清單參數、`/owner/referrals/{referralId}`、Email 單一「前往查看」）與 PRD-010 BR-13 最新版一致。N-2 的順序（先停止 `enqueue`，再刪範本列）在兩份 SD 都寫成「待 SD-TRUST 下一輪」。`V20261224_10` 只改 `TRUST_CIRCLE_INVITED` 的 `lifecycle`，不影響現行程式 |
| Flyway 版號 | 已套用的最大版號是 `V20261220_10`；本輪只有 SD-NOTIFY `V20261224_10` 一支新遷移，SD-SUPPLY / SD-TRUST 沒有新遷移，沒有撞號 |
| GLOBAL §3.4 / FRONTEND §2.13 | 與 PRD-010 BR-10 / BR-20、PRD-020 BR-1 / BR-3 / CQ-14、SD-ORDER CQ-53 一致；`/admin/*` 不套 §2.12 的守衛，改由 `RequireRole` 導回，與 SD-SUPPLY §9 第 676 行、SD-TRUST §9.1 的既有寫法一致 |

### 衝突與落差

| # | 涉及 | 問題 | 處理 |
|---|------|------|------|
| Z1 | 00-SD-PLAN:12、:14；SD-TRUST:7；SD-SUPPLY:7；SD-NOTIFY:7；PRD-010 / 018 / 014 表頭 | 上游 PRD 的狀態寫錯：PRD-010（BR-13 Email 單一連結）、PRD-018（BR-9 保母清單例外）、PRD-014（CQ-28 等）都已在 2026-12-24 退回 In Review，但四份 SD 和 00-SD-PLAN 仍寫「Approved 2026-12-24」或「Approved 2026-12-07」。PRD 端也有過時的表頭：PRD-010「目前 SD-TRUST 只涵蓋 PRD-017，本卡核准後併入」、PRD-020「00-SD-PLAN §0 仍列 SD-TRUST，待回寫」（已回寫） | SD-SUPPLY B1、SD-TRUST B1。使用者重新核准 PRD-010 / 018 / 014 之後，SD 才能核准；PRD 表頭由主流程修正 |
| Z2 | 00-SD-PLAN:9、:12；SD-TRUST:11 | 舊 SD-020 的取代者寫錯：SD-020 只涵蓋 PRD-020 主流程 E（信用指標，現為 PRD-029 → SD-TRUST），但被列在 SD-ORDER 的取代欄 | SD-TRUST I2 |
| Z3 | SD-ORDER:2233（`admin-nav-sitters` → `/admin/sitters`）、M35；SD-TRUST P29-6；SD-FRONTEND-SPEC §2.13；`routes.tsx`（沒有 `/admin/sitters`） | 發布耦合：PRD-020 AC-1.1 要求導覽連到 `/admin/sitters`，但這個頁面要等 SD-TRUST 下一輪 P29-6 才會有。SD-ORDER M35 如果先上線，導覽會連到不存在的路由（目前只有 `/admin/trust-scores`） | 二選一：(1) SD-ORDER M35 的導覽與 SD-TRUST P29-6 同一次發布；(2) 建議：M35 上線時 FRONTEND-SPEC 先登記暫時路由 `/admin/sitters` → `Navigate replace` 到 `/admin/trust-scores`，P29-6 上線時反轉。PRD-020 AC-1.1 只驗目標 URL，兩種都能通過。需寫進 SD-ORDER §8.4.2 M35 與 FRONTEND §2.13 |
| Z4 | SD-ORDER:429（不得自行組合）；SD-SUPPLY §2.5、§8.4；`ReferralService`、`FavoriteSitterService` | 已部署的程式仍有兩份「可預約」近似判斷：轉介的四條件（漏了月額度、門禁且白名單誤用 PRO）、保母清單只看 `findVisibleIds`。SD-ORDER 寫「不得自行組合」，SD-SUPPLY 寫「過渡維持」，兩者字面互相衝突。另外 `evaluateAll` 要求的依賴批次版（`GatekeeperQuery` 屬 SD-IDENTITY、`SubscriptionQuery` 屬 SD-BILLING，兩份都未撰寫）沒有指定由誰提供 | SD-ORDER 第 429 行補一句「既有過渡實作（SD-SUPPLY §2.5、§8.4）在 `evaluateAll` 上線前保留，不得擴充」；`evaluateAll` 的依賴批次版在 SD-ORDER 下一輪修訂中指定提供者（SD-IDENTITY 未撰寫前，用 Transitional 實作放在 SD-ORDER） |
| Z5 | 鎖策略：SD-SUPPLY F-4；SD-TRUST P10-2、P29-2；SD-ORDER baseline §3.6 鎖；GLOBAL §2.3 | (a) 錯誤碼：PRD-029 EX-8 規定非訂單鎖不用 `ORDER_BUSY`，但 SD-TRUST（KYC）和 SD-SUPPLY 已用 `ORDER_BUSY` 處理非訂單的鎖 / 版本衝突，全站「鎖忙碌」碼將出現兩套（SD-TRUST Q-2）。(b) SD-SUPPLY F-4 的 `owner_id` advisory lock 和 SD-TRUST P10-2 的「兩位保母」鎖都需要在 `AdvisoryLockKeys`（SD-SUPPLY §8.4 建立）登記命名空間；P10-2 的取鎖順序（例：依 UUID 排序）要明寫。(c) P29-2 對 `profiles` 列 `FOR UPDATE`，和 `Profile` 的 JPA `@Version` 全欄位更新相互作用（SD-TRUST I4）。(d) F-4 處理的是同一使用者的自我併發，依定案可以不做（SD-SUPPLY S2） | 各 SD 第 3 輪對應項目；`AdvisoryLockKeys` 改由 SD-GLOBAL-SPEC §2.3 擁有登記表，比照 §2.4 冪等 |
| Z6 | 跨模組直接寫表：`AuthService.java:413-414`（SD-IDENTITY）、`E2eJourneyDataCleanupService.java:103-109`（SD-ORDER §10.4） | 新擁有者（SD-SUPPLY、SD-TRUST）之外的程式直接寫 `favorite_sitters`、`trust_relationships`、`referral_logs`。其中 `softDeleteByPartyId` 的語意和 PRD-019 BR-10（保母註銷保留卡片）、PRD-010 BR-23（T7 / T8 / T9）都相反，而且軟刪除列會繼續占用全表唯一鍵 | SD-SUPPLY I2、SD-TRUST I3：註銷改呼叫兩個 SD 的掛勾（與 `KycAccountLifecycle.onAccountClosed`、`purgeOnAccountDeletion` 同一處）；cleanup 改呼叫兩個 SD 的 TestSupport |
| Z7 | SD-GLOBAL-SPEC:127；舊 SD-010（Approved）；`ReferralService`；`TrustCircleController` | 已部署的行為違反剛收緊的 GLOBAL §3.4，但和仍為 Approved 的舊 SD-010 一致，而且沒有時程。它是可以被濫用的通道（任意保母可以對任意飼主送出附任意文字的通知 / Email；可以探測夥伴的黑名單） | SD-TRUST B2 / Q-1（建議現在只改後端先收緊） |
| Z8 | SD-FRONTEND-SPEC §2.13、§3 `BottomNav` | (a) 舊路由 `/sitter/referral/:ownerId` 沒有登記去留；(b) `/owner/sitters` 依 PRD-019 §4.4 是底部導覽「保母」分頁，但 BottomNav 其餘 4 項仍待定，F-6 沒寫入口；(c) `/owner/referrals/:referralId` 必須在 SD-NOTIFY N-1 上線前出現在 `routes.tsx`（`NotificationListenerLinkTest`），兩者都歸 SD-TRUST 下一輪，同一次發布即可 | SD-TRUST S3、SD-SUPPLY S3 |
| Z9 | 舊 SD-010 / SD-019 / SD-020（表頭仍是 **Approved**） | 內容和 2026-12-24 的 PRD 相反（主動分享 `ownerId`、軟刪除與「服務中 / 休息中」、主流程 E 沒有下限），但在新設計核准前無法改為 Superseded，開發時可能被誤當成依據 | 待回答 Q-B（建議先在表頭加註「需求已由 PRD-0xx 取代，只作現況參考」，狀態由使用者決定） |
| Z10 | TS | TS-010（2026-07）、TS-019（2026-10）都是舊版，TS-029 不存在；依 project-workflow，下一輪 /sd 之前要先 /ts | 兩份 SD 第 3 輪 I4 / S2 |

---

## 修正複審（2026-12-24，`bb095f3..a680dd7`）

> 範圍：10ffd77（舊 SD-010 / 019 / 020 改 Superseded）、1eb377f（PRD-020 §4.6 退回 In Review、docs/sa 狀態文字）、a680dd7（四份 SD 修正與 GLOBAL / FRONTEND / ERD / FULFILL / 00-SD-PLAN 回寫）。各 SD 細節見 SD-ORDER 第 4 輪、SD-NOTIFY 第 6 輪、SD-SUPPLY 第 4 輪、SD-TRUST 第 4 輪。

### Z1–Z10 核對

| # | 結果 | 說明 |
|---|------|------|
| Z1 | 部分 | SD 端的 PRD-010 / 014 / 018 狀態已改正（SD-TRUST:5–7、SD-SUPPLY:5–7、SD-NOTIFY:7、00-SD-PLAN:12–15）。**新落差**見 Z11。PRD 端仍過時（主流程處理）：PRD-010:7「目前 SD-TRUST 只涵蓋 PRD-017，本卡核准後併入」；PRD-020:7、:221「00-SD-PLAN §0 仍列 SD-TRUST，待回寫」與 00-PRD-PLAN.md:88「00-SD-PLAN 待回寫」（00-SD-PLAN:9 早已改歸 SD-ORDER） |
| Z2 | 已解決 | 00-SD-PLAN:9 刪 SD-020、:12 加入；SD-TRUST:11 |
| Z3 | 已解決 | SD-ORDER M35（:2177）、SD-FRONTEND-SPEC §2.13、SD-TRUST P29-6 三處一致 |
| Z4 | 已解決 | SD-ORDER:432；00-SD-PLAN 跨 SD 待辦 |
| Z5 | 部分 | (a) `TRUST_SCORE_BUSY` 已決；(b) GLOBAL §2.3 登記表已建，但有三處不一致，見 Z12；(c) 見 SD-TRUST T4-2；(d) 已解決（F-4 不做） |
| Z6 | 已解決（登記） | SD-TRUST M27 / P10-9 / P10-10、SD-SUPPLY F-8 / F-9 / §8.4、SD-ORDER §10.4 cleanup 列、SD-ERD §2.4、00-SD-PLAN 待辦；實作在下一輪 |
| Z7 | 已解決 | SD-TRUST §2.6.1 P10-0、GLOBAL §3.4 註記同步；測試缺口見 SD-TRUST T4-1 |
| Z8 | 已解決 | SD-FRONTEND-SPEC §2.13 新增 `/sitter/referral/:ownerId` 列、`/owner/sitters` 入口、`/owner/referrals/:referralId` 同批註記 |
| Z9 | 已解決 | SD-010 / 019 / 020 表頭 Superseded（使用者 2026-12-24） |
| Z10 | 已解決（登記） | SD-TRUST:128、SD-SUPPLY:121、00-SD-PLAN:20；TS 尚未撰寫 |

### 新衝突與落差

| # | 涉及 | 問題 | 處理 |
|---|------|------|------|
| Z11 | PRD-020（In Review，1eb377f）；SD-ORDER.md:8；SD-NOTIFY.md:7；00-SD-PLAN.md:9、:20；SD-GLOBAL-SPEC.md:136 | PRD-020 已退回 In Review，但 SD-ORDER、SD-NOTIFY 表頭與 00-SD-PLAN:9 仍寫「Approved 2026-12-24」，00-SD-PLAN:20 的核准順序漏了 PRD-020。GLOBAL §3.4（:136）也還寫「PRD-010（Approved 2026-12-24）」 | SD-ORDER R4-B1、SD-NOTIFY N6-1。核准順序改為：PRD-010、014、018、020 重新核准 → SD-ORDER / NOTIFY / SUPPLY / TRUST |
| Z12 | SD-GLOBAL-SPEC.md:39、:41；`CareNoteService.java:125`、`CareMediaService.java:61`；`AdvisoryLockService.java:31` | (a) 第 39 行「直接呼叫 `pg_advisory_xact_lock(lockId)`」（單一 bigint）與第 41 行「一律 `(namespace, key)`」相互矛盾。(b) 登記表寫「所有」advisory lock 都要登記，但既有的 `CareNoteService`、`CareMediaService` 用單一 bigint 版（`Math.abs(hashCode)`，經 `AdvisoryLockRepository`）沒有列入。PostgreSQL 的單鍵與雙鍵空間不重疊，所以和 7001 / 7002 不會撞，但表格不完整。(c) 「UUID 以字典序取鎖」與實際的鎖鍵（`UUID.hashCode()`）不一致，見 SD-TRUST T4-7 | 第 39 行改為「新程式一律用 `(namespace, key)` 雙參數版」；登記表加一列「舊單鍵 bigint（SD-CARE 未重建：`CareNoteService`、`CareMediaService`），重建時改用命名空間」；取鎖順序改為「依實際的 int key」 |
| Z13 | SD-ORDER 內文 CQ 引用 vs baseline CQ | SD-ORDER 自己的 §12 CQ-53~57 與 baseline CQ-53~57 編號相同，內文未加前綴的引用有歧義（例：SD-ORDER:517「CQ-57」原本指 baseline 爭議期間行程，現在 §12 CQ-57 是 `/admin/sitters` 轉址）。跨 SD 引用都寫成「SD-ORDER CQ-57」，所以沒有歧義 | SD-ORDER R4-3：內文指 baseline 的引用加前綴，不重新編號 |

### 核對通過

- 編號：SD-TRUST M27 / M28、P10-9 / P10-10、P29-8、CQ-18；SD-SUPPLY F-8 / F-9、CQ-11 / 12；SD-NOTIFY N-5、N-48 / N-49；SD-ORDER CQ-55~57 在各自文件內都只出現一次（除 Z13 的 baseline 歧義）。
- 路由：FRONTEND §2.13 的 `/admin/sitters` ⇄ `/admin/trust-scores` 過渡與反轉、`/sitter/referral/:ownerId`、`/owner/sitters`、`/owner/favorites`、`/owner/referrals/:referralId` 與 SD-ORDER M35、SD-TRUST P10-8 / P29-6、SD-SUPPLY F-6、SD-NOTIFY N-1 一致；沒有新增後端路徑，`openapi.json` 不受影響（P10-0 不改路徑）。
- `hasDeclinedOrderOf`：SD-ORDER §2.3.5 / §2.4.1 與 SD-TRUST §2.6.1、§14 的簽名與刪除時點一致。
- Flyway：本批沒有新遷移；最大版號仍是 `V20261220_10`，SD-NOTIFY `V20261224_10` 不撞號。
- SD-ERD §2.4 `FAVORITE_SITTER` / `TRUST_CIRCLE` 補述與 SD-SUPPLY CQ-11、SD-TRUST M27 / CQ-18 一致。
