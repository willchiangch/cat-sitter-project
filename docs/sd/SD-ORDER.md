# SD-ORDER: 訂單交易設計文件

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 核准 | 2027-01-01 依 PRD-009 BR-27（服務期間取有效行程、無有效行程退回原預約首末日）與 PRD-007 BR-2（當事人收款帳號快照限 `UNPAID` / `SUBMITTED`）修訂（M41），Approved → In Review，審查第 8 輪修訂後使用者 2027-01-01「核准 SD-ORDER」再核准。前次：2026-12-28 依 PRD-007 §4.1 / BR-2 / AC-1.2（退款帳號提示依角色與 payment 條件）與 PRD-020 §4.6 第 3 點 / BR-19 / AC-3.7（調解結束變更差額加註「（未執行）」）修訂（M40），退回 In Review，審查第 6、7 輪修訂後使用者 2026-12-29「核准 SD-ORDER」再核准。前次：2026-12-27 依 PRD-020 BR-19 / AC-3.6（調解結束變更 `endedReason`，M39）退回 In Review，審查第 5 輪修訂後使用者 2026-12-27「核准 SD-ORDER，ArchUnit 要做」再核准（CQ-58 採 SD 設計；M39 ArchUnit 規則改為必做）。前次：2026-12-26 依 TS-020 §5 Q-4 ~ Q-7 補登 testid（§9.3、§9.4、M38），使用者 2026-12-26「核准 PRD-020、SD-ORDER、TS-020」；同日 AT-02 待辦列訂單編號改前 8 碼，使用者 2026-12-26「核准 SD-ORDER、TS-020」再核准。前次核准：使用者，2026-11-22（與 SD-FULFILL 同批再核准；先前核准與退回紀錄見 §13）。2026-12-20 核准後修訂（熟客名單（保母登錄）免填 `SITTER_LISTED`，依 PRD-001 §9.3 X-4；PRD-001 / 005 / 006 與 baseline 2026-12-19 同批核准）；使用者 2026-12-20 核准。2026-12-20 R1 實作審查追加門禁 NULL 列兩處修正（M34），使用者 2026-12-20 再核准。2026-12-25 PRD-020 併入（M35）使用者核准；同日調解退款排序修訂（M37）使用者「核准 SD-ORDER」再核准 |
| 建立日期 | 2026-11-22 |
| 涵蓋 PRD | PRD-005、PRD-006、PRD-007、PRD-016、PRD-023、PRD-024、PRD-026、PRD-027（全部 Approved 2026-11-22；PRD-005、PRD-006 於 2026-12-19 核准後修訂再核准（熟客名單（保母登錄））；PRD-007 於 2026-12-28 修訂 §4.1 / BR-2 / AC-1.2（退款帳號提示）再核准，2027-01-01 修訂 BR-2 / AC-1.1 / AC-2.3 / AC-2.6 / AC-2.7（當事人收款帳號快照限 `UNPAID` / `SUBMITTED`）再核准；PRD-009（歸 SD-FULFILL，本 SD 承擔其 API 與後端測試，§1.9）於 2027-01-01 新增 BR-27（服務期間）再核准；對應表見 `00-SD-PLAN.md` §0）；PRD-020（Approved 2026-12-27（2026-12-24 核准後因 §4.6 / AC-2.3「已匯出退款補登」回寫退回，2026-12-25 重新核准；2026-12-26 AC 前提修訂再核准；2026-12-27 新增 BR-19 / AC-3.6 再核准；2026-12-28 新增 AC-3.7、擴充 BR-19 再核准）；ADMIN 後台導覽、待辦清單、訂單唯讀頁、O16 作廢畫面、O15 / O17 調解與調解結果呈現，歸屬依 PRD-020 CQ-11；API 原本即屬本 SD，§1.10） |
| 擁有的 Table | `orders`、`order_items`、`order_item_pets`、`order_answers`、`order_plan_snapshots`、`order_snapshots`、`payments`、`payment_submissions`、`modification_requests`、`order_logs`、`admin_tasks`（只有本 SD 能寫；其他 SD 走本 SD 的 Service）。`idempotency_records` 改由 SD-GLOBAL-SPEC §2.4 擁有（共用冪等機制，DDL 仍在本遷移第 12 段建立） |
| 依賴的 SD | **同一次發布**（CQ-21 已決，清單見 §8.4）：SD-FULFILL（`VisitCommandService` / `VisitQueryService`，`visits` 建立 / 取消 / 關閉、行程狀態查詢）、SD-NOTIFY（`enqueue()`、投遞欄位遷移、C11 job）、SD-CARE / SD-IDENTITY / SD-TRUST 各一個查詢方法。其他：SD-SUPPLY（方案、問卷題目、公開狀態、我的最愛、收款帳號 `PayoutAccountQuery`）；SD-NOTIFY（`NotificationService.enqueue()`、Email 投遞排程）；SD-TRUST（KYC / 停權狀態）；SD-BILLING（訂閱等級與鎖定即時查詢）；SD-IDENTITY（門禁名單 `GatekeeperQuery`、熟客名單（保母登錄）查詢 `RegularListQuery`，後者 2026-12-20 新增，§2.4.2、§8.5）；SD-CARE（毛孩存在 / 歸屬 / 邏輯刪除） |
| 遵守 | `SD-GLOBAL-SPEC.md`（§2.3、§4.2 依其註記以 baseline 為準）、`SD-FRONTEND-SPEC.md`、`docs/sa/00-DOMAIN-BASELINE.md` 第 2 版 |
| 取代 | SD-005、SD-006、SD-007（付款憑證與訂單詳情部分）、SD-016；本 SD 核准後由使用者將上述改 `Superseded` |

> 共用概念（角色、SaaS 額度、訂單主狀態 O1–O17、付款 / 變更子流程、時間起算點、錯誤碼與判斷順序）一律引用 DOMAIN-BASELINE（下稱 baseline），本文件不重新定義。
> 禁止貼實作程式碼；類別只寫名稱與一句責任。DDL 為契約的一部分，照寫。

---

## 1. AC 對應實作

> 9 張 PRD 共 **179 條 AC**（PRD-005 24、PRD-006 20、PRD-007 24、PRD-016 24、PRD-023 22、PRD-024 16、PRD-026 8、PRD-027 18；PRD-020 23，2026-12-24 併入、2026-12-27 新增 AC-3.6、2026-12-28 新增 AC-3.7，§1.10）。API 欄以 §2.3 端點代號（E*、C*）與路徑表示，request / response 與錯誤碼見 §6。「訂單鎖」= §3.6.1 `OrderLockService.lockForTransition`（`FOR NO KEY UPDATE` + `lock_timeout 3s`）；「排程鎖」= `tryLockForCron`（`SKIP LOCKED`）；「三段式」= §3.6.2 冪等流程。測試欄的整合測試類別為新建測試（§10.3），`@DisplayName` 以 `PRD-NNN AC-x.y` 開頭。

### 1.1 PRD-005 公開預約頁與送出預約

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-005 | AC-1.1 匿名瀏覽與登入送單 | E31 `GET /api/sitters/{sitterId}/booking-context`（匿名可）；E1 `POST /api/orders` 無 token → 401 | — | 無 | `BookingContextIntegrationTest`；TS-005 |
| PRD-005 | AC-1.2 KYC 未通過 | E31 `bookability=NOT_VERIFIED`；E1 403 `SITTER_NOT_BOOKABLE`（`reason=NOT_VERIFIED`） | 讀 SD-TRUST KYC | 無 | `BookingIntegrationTest`、`BookingContextIntegrationTest` |
| PRD-005 | AC-1.3 隱藏與全域黑名單同文案 | E31 `bookability=UNAVAILABLE`；E1 403 `SITTER_NOT_BOOKABLE`（`reason=UNAVAILABLE`，回應欄位一致） | 讀 SD-SUPPLY 公開狀態、SD-IDENTITY 門禁、SD-BILLING 等級 | 無 | `BookingIntegrationTest`、`BookingContextIntegrationTest` |
| PRD-005 | AC-1.4 方案黑 / 白名單依等級生效 | E31 方案清單依門禁與當下等級過濾；E1 422 `PLAN_NOT_BOOKABLE` | 同上 | 無 | `BookingContextIntegrationTest`、`BookingIntegrationTest` |
| PRD-005 | AC-1.5 全域白名單 | E31 / E1 同 AC-1.3 | 同上 | 無 | `BookingIntegrationTest`、`BookingContextIntegrationTest` |
| PRD-005 | AC-1.6 訂閱鎖定與 ADMIN 停權 | E31 `bookability=PAUSED`；E1 403 `SUBSCRIPTION_LOCKED`（判斷順序第 13 步） | 讀 SD-BILLING / SD-TRUST | 無 | `BookingIntegrationTest`、`BookingContextIntegrationTest` |
| PRD-005 | AC-1.7 每月接單上限 | E31 `bookability=PAUSED`（不揭露原因）；E1 422 `MONTHLY_QUOTA_REACHED` | `orders.confirmed_at`（`ix_orders_sitter_confirmed`，Asia/Taipei 自然月） | 無（不做容量鎖，送單不佔額度） | `BookingIntegrationTest`、`BookingContextIntegrationTest` |
| PRD-005 | AC-1.8 角色不符與預約自己 | E31 `bookability=SELF`；E1 403 `ROLE_MISMATCH` / 422 `SELF_BOOKING_NOT_ALLOWED` | — | 無 | `BookingIntegrationTest`、`BookingContextIntegrationTest`、`OrderIdentitySecurityTest` |
| PRD-005 | AC-2.1 日期群組組合與試算 | 前端試算；E1 後端重算 `base_amount` | `orders.base_amount`、`order_items` | 交易 B | `BookingIntegrationTest`；TS-005 |
| PRD-005 | AC-2.2 日期上下限 | E1 422 `INVALID_VISIT_DATE`（payload 日期）；畫面日期停用 | `order_items.service_dates` | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-2.3 方案可預約區間依等級生效 | E1 422 `INVALID_VISIT_DATE` | 讀 SD-SUPPLY 方案區間、SD-BILLING 等級 | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-2.4 毛孩預設全選與種類提示 | 畫面（讀 SD-CARE 毛孩清單） | — | — | TS-005 |
| PRD-005 | AC-2.5 毛孩綁定檢核 | E1 400 `field=petIds` / 403 / 404，判斷順序 403 先於 400 | `order_item_pets` | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-2.6 格式與數量上限 | E1 400 `VALIDATION_FAILED` | `ck_order_items_daily_count`、`ck_order_items_dates` | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-2.7 同日不阻擋 | E1 201 | 無檔期查詢 | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-2.8 方案不可預約 | E1 422 `PLAN_NOT_BOOKABLE`（不存在 / 他人 / 下架 / 門禁回應一致） | 讀 SD-SUPPLY | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-3.1 建立訂單、行程與毛孩綁定 | E1 201（Given 不在熟客名單（保母登錄）：`RegularListQuery.isListed` = false → `NO_ACTIVE_QUESTIONS`，§3.4） | `orders`（`PENDING`、`questionnaire_*`）、`order_items`、`order_item_pets`、`visits`（經 SD-FULFILL）、`order_logs` `ORDER_CREATED` | 三段式（無 I/O），交易 B 單一交易 | `BookingIntegrationTest` |
| PRD-005 | AC-3.2 評估期限：一般單與緊急單 | E1 回 `reviewExpiresAt` | `orders.review_expires_at`、`orders.first_service_date` | 交易 B | `BookingIntegrationTest`（注入 `Clock`） |
| PRD-005 | AC-3.3 後端重算、畫面過期與金額上限 | E1 409 `PRICE_CHANGED`（`baseAmount`）/ 400 `field=baseAmount` | `ck_orders_base_amount` | 無 | `BookingIntegrationTest` |
| PRD-005 | AC-3.4 冪等重送 | E1 `Idempotency-Key` 回放 / 422 / 409 / 400 | `idempotency_records` | 三段式認領短交易 | `BookingIdempotencyIntegrationTest` |
| PRD-005 | AC-3.5 新客戶填寫問卷；熟客與無題目免填 | 情境 1：E1 201 `questionnaireStatus=COMPLETED`、`questionnaire_exempt_reason` NULL；情境 2–4：E1 `NOT_REQUIRED` + `REGULAR_OWNER` / `NO_ACTIVE_QUESTIONS`（熟客且無題目 → `REGULAR_OWNER`），免填時送來的答案忽略（§3.4） | `order_answers`（題目文字、題型、答案快照）；`orders.questionnaire_exempt_reason`（`ix_orders_owner_sitter_completed`） | 交易 B | `BookingQuestionnaireIntegrationTest` |
| PRD-005 | AC-3.6 問卷畫面過期與格式 | E1 409 `QUESTIONNAIRE_CHANGED` / 400 `questionId` | `order_answers` | 無 | `BookingQuestionnaireIntegrationTest` |
| PRD-005 | AC-3.7 熟客名單（保母登錄）免填 | O1 / E31 經 SD-IDENTITY `RegularListQuery.isListed(sitterId, ownerId)`（§2.4.2）判斷；E1 `NOT_REQUIRED` + `SITTER_LISTED`、不寫答案快照；E31 `questionnaire.exemptReason=SITTER_LISTED`、E2 `questionnaireExemptReason=SITTER_LISTED`（飼主本人可見，PRD-001 CQ-25）；優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`；送單當下判定、既有訂單不回改；情境 4 黑名單仍擋（E31 `UNAVAILABLE`、E1 403 `SITTER_NOT_BOOKABLE`，熟客名單不參與門禁）。**本條在 PRD-001 BR-30 同一次發布後驗收**（§8.5）；舊 `NO_QUESTIONNAIRE` 遷移不在本條，歸 SD-IDENTITY 遷移整合測試 | `orders.questionnaire_exempt_reason`（`ck_orders_questionnaire` 加 `SITTER_LISTED`，`V20261220_10`，§5.1.1b）；熟客名單表歸 SD-IDENTITY（本 SD 不讀表） | 無（唯讀查詢，交易 B 內 `SUPPORTS`） | `BookingQuestionnaireIntegrationTest`、`BookingContextIntegrationTest`；TS-005（X-6） |
| PRD-005 | AC-3.8 送單附帶：我的最愛與通知 | E1；`NotificationService.enqueue()`；commit 後由協調者呼叫 SD-SUPPLY `FavoriteSitterService.addIfAbsent` | `notifications`（SD-NOTIFY） | enqueue 同交易；我的最愛 commit 後獨立短交易 | `BookingSideEffectIntegrationTest` |

- **NFR-003 CQ-43 新增規則（2026-11-22）**：同一飼主對同一保母同時 `PENDING` 的訂單上限 3 張，超過 E1 422 `PENDING_ORDER_LIMIT_REACHED`（§6.3 E1、§6.5 #37、§11.4）；不加鎖（使用者 2026-11-22 決定，同人併發可能短暫超過，PRD-005 BR-26）；測試 `BookingIntegrationTest`；對應 PRD-005 AC-2.7 情境 2–6。

### 1.2 PRD-006 保母訂單評估與報價

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-006 | AC-1.1 評估頁內容 | E5 `GET /api/orders/{orderId}/evaluation` | `order_items`、`order_item_pets`、毛孩（SD-CARE，含已刪除） | 唯讀 | `EvaluationQueryIntegrationTest` |
| PRD-006 | AC-1.2 問卷答案快照 | E5 | `order_answers` | 唯讀 | `EvaluationQueryIntegrationTest` |
| PRD-006 | AC-1.3 免填顯示與熟客標記 | E5 `questionnaire.exemptReason`（`REGULAR_OWNER` / `SITTER_LISTED` / `NO_ACTIVE_QUESTIONS`，讀 O1 寫入值、不重算；移出名單後仍為 `SITTER_LISTED`）、`isRegularOwner`（即時查，只依 `COMPLETED` 訂單，與熟客名單無關）；畫面 `sitter-order-eval-questionnaire-exempt-label` 三種文案（§9.1） | `orders.questionnaire_exempt_reason`、`ix_orders_owner_sitter_completed` | 唯讀 | `EvaluationQueryIntegrationTest`；TS-006（X-7） |
| PRD-006 | AC-1.4 評估頁越權 | E5 401 / 403 / 404 | — | 唯讀 | `OrderIdentitySecurityTest` |
| PRD-006 | AC-1.5 報價預檢提示 | E5 `precheck`（`subscriptionLocked`、`quotaReached`、`payoutAccountMissing`） | `orders.confirmed_at`；SD-SUPPLY `PayoutAccountQuery.isConfigured` | 唯讀 | `EvaluationQueryIntegrationTest` |
| PRD-006 | AC-2.1 原價接單 | E6 `POST /api/orders/{orderId}/quote` | `orders` 金額欄、`quoted_at`、`payments`（INITIAL）、`order_logs` `ORDER_QUOTED`、`notifications` | 訂單鎖；三段式（無 I/O） | `QuoteIntegrationTest` |
| PRD-006 | AC-2.2 PRO 手動調價 | E6（`PlanPolicy` 於第 13 步判斷） | `orders.surcharge_amount`、`discount_amount`、`pricing_notes` | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-2.3 報價快照 | E6 | `order_plan_snapshots`、`order_snapshots` | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-2.4 首次收款建立與期限—一般單 | E6 | `payments`（`due_at`、`escalate_at`、`remind_at`、`payee_account_snapshot`） | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-2.5 首次收款期限—緊急單 | E6；報價通知併付款提醒（不可關閉） | `payments.remind_at = null` | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-2.6 重複送出與跨角色併發 | E6 回放；E6 vs E8 | `idempotency_records` | 訂單鎖序列化；`ORDER_BUSY` | `QuoteConcurrencyIntegrationTest` |
| PRD-006 | AC-2.7 報價後不可編輯 | E6 409 `ORDER_STATE_CONFLICT`；畫面唯讀 | — | 訂單鎖 | `QuoteIntegrationTest`；TS-006 |
| PRD-006 | AC-3.1 報價越權 | E6 403 / 404 | — | 鎖前檢查 | `OrderIdentitySecurityTest` |
| PRD-006 | AC-3.2 方案不足調價 | E6 403 `PLAN_REQUIRED` | — | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-3.3 金額與欄位驗證 | E6 422 `INVALID_QUOTE_AMOUNT` / 400 | `ck_orders_quote_parts` | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-3.4 評估期限與首個行程日 | E6 409 `DEADLINE_PASSED`（`REVIEW_EXPIRES_AT`）/ `FIRST_VISIT_DATE_PASSED` | `orders.review_expires_at`、`first_service_date` | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-3.5 月接單額度 | E6 422 `MONTHLY_QUOTA_REACHED` | `orders.confirmed_at` | 訂單鎖（只鎖本單，不鎖額度） | `QuoteIntegrationTest` |
| PRD-006 | AC-3.6 訂閱鎖定 | E6 403 `SUBSCRIPTION_LOCKED`；E5 200 | — | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-3.7 畫面金額過期 | E6 409 `PRICE_CHANGED`（`baseAmount`、`totalAmount`） | — | 訂單鎖 | `QuoteIntegrationTest` |
| PRD-006 | AC-3.8 未設定收款帳號 | E6 422 `PAYOUT_ACCOUNT_REQUIRED`；成功時快照 | `payments.payee_account_snapshot` | 訂單鎖 | `QuoteIntegrationTest` |

### 1.3 PRD-007 線下付款憑證上傳與核對

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-007 | AC-1.1 CHARGE 付款頁與帳號快照可見範圍 | E10 `GET /api/orders/{orderId}/payments`：`accountSnapshot` 依（`direction`, `status`, 檢視者角色）決定（§6.3 E10「快照可見規則」，2027-01-01，M41）——當事人只在 CHARGE `UNPAID` / `SUBMITTED` 非 null，`VERIFIED` / `VOID`（O6 / O7 / O8 / O16、補款逾時 T8、E29 調解作廢 `SUBMITTED` 補款）為 null；畫面三處付款區塊（訂單詳情、協商頁、ADMIN 訂單頁）共用 `PaymentSection`，`payment-account-snapshot` 只在 `accountSnapshot` 非 null 時渲染（現況已是，不改） | `payments.payee_account_snapshot`（條件成立才解密）、`payments.status` | 唯讀 | `PaymentQueryIntegrationTest`（補 M41 案例，§10.3）；TS-007、TS-020 AR-24 / AR-25 |
| PRD-007 | AC-1.2 REFUND 付款頁、退款帳號提示與 ADMIN_ADJUSTMENT | E10（`direction`、`purpose`、`status`、REFUND `accountSnapshot` 一律 null）；E11 / E14 409 `PAYMENT_STATE_CONFLICT`；畫面：三處付款區塊（飼主 / 保母訂單詳情、協商頁、ADMIN 訂單頁）共用 `PaymentSection`，`payment-block-{paymentId}` 內 `payment-refund-account-hint` 依（`purpose`, `status`, 檢視者角色）顯示，規則見 §9.2「退款帳號提示」（2026-12-28，M40）；檢視者角色由呼叫頁以 `viewerRole` 傳入（E2 `role` / ADMIN 頁固定 `ADMIN`，§11.4） | `payments.method`、`purpose`、`status`（不新增欄位、不需遷移） | 唯讀 / 訂單鎖 | `PaymentSubmissionIntegrationTest`；前端 `refundAccountHint.test.ts`、`PaymentSection.test.tsx`（新，§10.3）；TS-007 P-05、TS-020 AR-15 / AR-18（畫面） |
| PRD-007 | AC-1.3 讀取與上傳越權 | E10 / E11 401 / 403 / 404（payment 不屬路徑訂單 → 404） | — | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-007 | AC-1.4 上傳成功 | E11 `POST /api/orders/{orderId}/payments/{paymentId}/submissions`（multipart） | `payment_submissions`、`payments.status`、`order_logs` `PAYMENT_PROOF_SUBMITTED` | 三段式（GCS 交易外） | `PaymentSubmissionIntegrationTest` |
| PRD-007 | AC-1.5 欄位與檔案驗證 | E11 400 / 422 `PROOF_FILE_TYPE_UNSUPPORTED` / `PROOF_FILE_TOO_LARGE` | `ck_submissions_*` | GCS 前完成 | `PaymentSubmissionIntegrationTest` |
| PRD-007 | AC-1.6 冪等 | E11 回放不重傳 GCS | `idempotency_records`（物件鍵由 record id 決定） | 三段式 | `PaymentSubmissionIdempotencyIntegrationTest` |
| PRD-007 | AC-1.7 狀態與期限不允許 | E11 409（`receivedAt` 判斷期限） | `payments.due_at` | 預檢 + 訂單鎖重驗 | `PaymentSubmissionIntegrationTest` |
| PRD-007 | AC-1.8 GCS 失敗與跨角色競爭 | E11 503 `STORAGE_UNAVAILABLE`；E11 vs E9 | — | 訂單鎖；失敗刪物件 | `PaymentSubmissionConcurrencyIntegrationTest` |
| PRD-007 | AC-2.1 首次付款確認 → 訂單成立 | E14 `POST .../payments/{paymentId}/verify` | `payments`、`payment_submissions`、`orders.confirmed_at`、`admin_tasks` RESOLVED | 訂單鎖 | `PaymentReviewIntegrationTest` |
| PRD-007 | AC-2.2 補款 / 退款確認 | E14（連動 PRD-023 T7 / T10） | `modification_requests.status` | 訂單鎖 | `PaymentReviewIntegrationTest` |
| PRD-007 | AC-2.3 駁回、重新上傳與逾期確認框 | E15 `POST .../payments/{paymentId}/reject`；畫面確認框；駁回後 payment 回 `UNPAID`，E10 對飼主 `accountSnapshot` 恢復非 null（M41） | `payment_submissions.reject_reason` | 訂單鎖 | `PaymentReviewIntegrationTest`（補：駁回後 E10 飼主快照非 null）；TS-007 |
| PRD-007 | AC-2.4 退款不可駁回 | E15 403 先於 409（判斷順序） | — | 鎖前 | `PaymentReviewIntegrationTest` |
| PRD-007 | AC-2.5 確認 / 駁回權限 | E14 / E15 401 / 403（當事人錯角色 G4a → `ROLE_MISMATCH`） | — | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-007 | AC-2.6 狀態不允許、過期畫面與冪等 | E14 `submissionId` 比對；回放；訂單 `DISPUTED` 時 `SUBMITTED` CHARGE 對當事人 E10 `accountSnapshot` 仍非 null（快照判斷不看訂單主狀態，M41） | `idempotency_records` | 訂單鎖 | `PaymentReviewIntegrationTest`；`PaymentQueryIntegrationTest`（`DISPUTED` 案例，M41） |
| PRD-007 | AC-2.7 憑證檢視與簽名網址 | E12 `GET .../submissions`、E13 `GET .../submissions/{submissionId}/proof-url`（TTL 5 分）；可讀範圍 ADMIN 的 E10 / E27 `accountSnapshot` 不論 payment 狀態（含待辦 `RESOLVED` 後 `VERIFIED`、O16 後 `VOID`）皆四欄位，同筆對當事人為 null（M41） | `payment_submissions.proof_object_key` | 唯讀 | `PaymentQueryIntegrationTest`；`AdminOrderQueryIntegrationTest`（E27 `VERIFIED` / `VOID` 快照，M41） |
| PRD-007 | AC-2.8 通知失敗不回滾 | E14；outbox | `notifications`（SD-NOTIFY） | enqueue 同交易 | `PaymentReviewIntegrationTest` |
| PRD-007 | AC-3.1 期限顯示與緊急單 | E10 `dueAt`、`escalateAt` | `payments.due_at`、`escalate_at` | 唯讀 | `QuoteIntegrationTest` |
| PRD-007 | AC-3.2 付款提醒 | C2 `POST /api/internal/cron/payments/reminder` | `payments.remind_at`、`reminded_at` | 排程鎖 | `PaymentCronIntegrationTest` |
| PRD-007 | AC-3.3 逾期取消 O8 | C3 `POST /api/internal/cron/payments/initial-expiry` | `orders`、`payments`、`visits`、`order_logs` | 排程鎖 | `PaymentCronIntegrationTest` |
| PRD-007 | AC-3.4 SUBMITTED 不逾期；逾期後駁回 | C3 略過 `SUBMITTED`；E15 | — | 排程鎖 / 訂單鎖 | `PaymentCronIntegrationTest` |
| PRD-007 | AC-3.5 待核對升級 | C4 `POST /api/internal/cron/payments/escalation` | `admin_tasks`、`payments.escalated_at` | 排程鎖 | `PaymentCronIntegrationTest` |
| PRD-007 | AC-3.6 ADMIN 作廢並取消 O16 | E16 `POST /api/admin/orders/{orderId}/payments/{paymentId}/void` | `orders`、`payments`、`admin_tasks` | 訂單鎖 | `AdminVoidIntegrationTest` |
| PRD-007 | AC-3.7 ADMIN 限制 | E16 / E10 403 `FORBIDDEN` | `admin_tasks`（OPEN 判斷） | 鎖前授權 | `AdminVoidIntegrationTest` |
| PRD-007 | AC-3.8 保母確認 / 駁回 vs ADMIN 作廢競爭 | E14 / E15 vs E16 | — | 訂單鎖 | `AdminVoidConcurrencyIntegrationTest` |

### 1.4 PRD-016 訂單變更：發起、報價與協商期限

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-016 | AC-1.1 飼主發起 CHANGE | E17 `POST /api/orders/{orderId}/modifications`（OWNER → `REQUESTED`） | `modification_requests.requested_content`、`expires_at` | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.2 飼主發起 CANCEL_ALL 與原因 | E17 | `modification_requests.type`、`reason` | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.3 保母發起即報價 | E17（SITTER → `QUOTED`） | `quoted_content`、`system_amount`、`new_total_amount`、`quoted_net_paid`、`quoted_diff` | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.4 不可發起 | E17 409 `ORDER_STATE_CONFLICT` / `MODIFICATION_NOT_ALLOWED` | — | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.5 同時只能一筆未結束變更 | E17 409 `MODIFICATION_IN_PROGRESS` | `ux_modreq_open_per_order` | 訂單鎖 + partial unique | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.6 減少目標與空內容 | E17 409 `VISIT_ALREADY_STARTED` / 400 / 422 `MODIFICATION_EMPTY` | 讀 SD-FULFILL 行程狀態 | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-1.7 越權與角色 | E17 / E20 403 / 404（當事人錯角色 G4a → `ROLE_MISMATCH`） | — | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-016 | AC-1.8 新增行程的毛孩、數量與方案 | E17 400 / 422 `PLAN_NOT_IN_ORDER` | `order_plan_snapshots`、`order_item_pets` | 訂單鎖 | `ModificationInitiateIntegrationTest` |
| PRD-016 | AC-2.1 FREE / BASIC 系統計價 | E20 `POST .../modifications/{modificationId}/quote` | `system_amount`、`new_total_amount`、`expires_at` 重設 | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.2 FREE / BASIC 不可自訂 | E20 403 `PLAN_REQUIRED`（第 13 步，晚於 422） | — | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.3 PRO 自訂並附原因 | E20 | `surcharge_amount`、`discount_amount`、`adjustment_reason` | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.4 計價範圍含 DONE 與 CLOSED_BY_SYSTEM | E20 | `order_plan_snapshots.unit_price` × 有效行程 | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.5 新增日期下限與方案區間 | E17 / E20 422 `INVALID_VISIT_DATE`（`reason=PLAN_NOT_IN_RANGE`） | — | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.6 保母拒絕 | E21 `POST .../modifications/{modificationId}/reject`（SITTER，`REQUESTED`） | `reject_reason`、`ended_at` | 訂單鎖 | `ModificationLifecycleIntegrationTest` |
| PRD-016 | AC-2.7 金額與原因上限 | E20 400 | `ck_modreq_amounts` | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-2.8 方案以報價當下判斷；鎖定依 FREE 計價 | E20（`PlanPolicy.modificationPricing`） | — | 訂單鎖 | `ModificationQuoteIntegrationTest` |
| PRD-016 | AC-3.1 飼主撤回 | E22 `POST .../modifications/{modificationId}/withdraw` | `ended_at` | 訂單鎖 | `ModificationLifecycleIntegrationTest` |
| PRD-016 | AC-3.2 撤回權限與不可撤回狀態 | E22 403（非發起者，含 SYSTEM）/ 409 | `initiated_by` | 訂單鎖 | `ModificationLifecycleIntegrationTest` |
| PRD-016 | AC-3.3 逾時排程 | C5 `POST /api/internal/cron/modifications/expiry` | `ix_modreq_expiry` | 排程鎖 | `ModificationCronIntegrationTest` |
| PRD-016 | AC-3.4 期限以時間判斷 | E20 / E21 / E22 409 `DEADLINE_PASSED`（`MODIFICATION_EXPIRES_AT`） | `expires_at` | 訂單鎖 | `ModificationLifecycleIntegrationTest` |
| PRD-016 | AC-3.5 協商頁可執行動作與歷史 | E18 `GET /api/orders/{orderId}/modifications`（`created_at` 倒序，含 `allowedActions`）；畫面 | — | 唯讀 | `ModificationIntegrationTest`（2026-12-27 更正：原寫不存在的 `ModificationQueryIntegrationTest`，實際測試在 `ModificationIntegrationTest`）；TS-016 |
| PRD-016 | AC-3.6 跨角色併發 | E22 vs E20 | — | 訂單鎖序列化 | `ModificationIntegrationTest` |
| PRD-016 | AC-3.7 發起與報價冪等 | E17 / E20 回放 | `idempotency_records` | 三段式 | `ModificationIdempotencyIntegrationTest` |
| PRD-016 | AC-3.8 寄信失敗不影響轉移 | E17；outbox | `notifications` | enqueue 同交易 | `ModificationInitiateIntegrationTest` |

- 變更金額試算 E32（發起前，對應 E17 輸入）/ E33（報價前，對應 E20 輸入）不新增 AC：它讓 AC-1.3、AC-2.1、AC-2.3、AC-2.4 在畫面上顯示的新總額與差額由伺服器以送出時同一條計價路徑算出（使用者 2026-11-22 決定，§6.3 E32 / E33）；測試 `ModificationPreviewIntegrationTest`（§10.3）。

### 1.5 PRD-023 訂單變更：飼主回應、補款、退款與結清

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-023 | AC-1.1 無差額立即生效 | E23 `POST .../modifications/{modificationId}/accept` | `modification_requests`（`SETTLED`）、`orders.total_amount`、`completion_basis_at`、`order_items`（MODIFICATION）、`visits`（經 SD-FULFILL） | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-1.2 差額 > 0 建立補款；同意不重驗方案 | E23 | `payments`（`SUPPLEMENT`、`due_at`、快照） | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-1.3 差額 < 0 建立退款 | E23 | `payments`（`MODIFICATION_REFUND`）、`agreed_net_paid`、`agreed_diff` | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-1.4 減少目標已開始 | E23 409 `VISIT_ALREADY_STARTED` | — | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-1.5 同意的跨角色併發、O9 不觸發 | E23 vs SD-FULFILL 開始行程 / E22 | — | 訂單鎖序列化 | `ModificationIntegrationTest` |
| PRD-023 | AC-1.6 飼主拒絕 | E21（OWNER，`QUOTED`） | `ended_at` | 訂單鎖 | `ModificationLifecycleIntegrationTest` |
| PRD-023 | AC-1.7 越權、狀態與期限 | E23 403 / 409 | — | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-1.8 同意冪等 | E23 回放；換 key 409 | `ux_payments_per_modreq` | 三段式 | `ModificationIdempotencyIntegrationTest` |
| PRD-023 | AC-2.1 補款確認即生效 | E14（SUPPLEMENT → T7） | `orders.total_amount`、`order_items`、`visits` | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-2.2 首次付款不被覆寫 | E10 | `payments` 分列、`payment_submissions` | 唯讀 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-2.3 新增日期已過不擋同意、仍建立 | E23 / E14 | `visits`（日期已過仍 `PENDING`） | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-2.4 補款逾時重算並建系統退款 | C6 `POST /api/internal/cron/modifications/supplement-expiry` | `payments` VOID、`modification_requests`（EXPIRED + SYSTEM 新列）、`orders.total_amount` | 排程鎖；先結束舊列再建新列 | `SupplementExpiryIntegrationTest` |
| PRD-023 | AC-2.5 純新增逾時不退款 | C6 | 同上 | 排程鎖 | `SupplementExpiryIntegrationTest` |
| PRD-023 | AC-2.6 重算下限 0 | C6 | `orders.total_amount` | 排程鎖 | `SupplementExpiryIntegrationTest` |
| PRD-023 | AC-2.7 SUBMITTED 不逾時；駁回與逾期上傳 | C6 略過；E15；E11 409 `DEADLINE_PASSED` | — | 排程鎖 / 訂單鎖 | `SupplementExpiryIntegrationTest` |
| PRD-023 | AC-2.8 先前已有 SETTLED 變更時只扣本次取消 | C6 | `modification_requests.quoted_content`（本次減少目標） | 排程鎖 | `SupplementExpiryIntegrationTest` |
| PRD-023 | AC-3.1 退款確認即結清 | E14（MODIFICATION_REFUND → T10） | `orders.total_amount` | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-3.2 退款前不可確認、退款無逾時 | E14 409；無排程 | — | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-3.3 CONFIRMED 整筆取消結清 → O10 | E14 → O10 | `orders`（`cancel_reason_code=MODIFICATION`）、`order_logs` `ORDER_CANCELLED_BY_MODIFICATION` | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-3.4 無差額的整筆取消立即 O10 | E23 → O10 | 同上 | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-3.5 IN_PROGRESS 整筆取消照常結案 | E14 | `orders.status` 不變、`completion_basis_at` | 訂單鎖 | `ModificationSettlementIntegrationTest` |
| PRD-023 | AC-3.6 系統退款變更 | E22 403；E11 / E14 | `modification_requests.initiated_by=SYSTEM` | 訂單鎖 | `SupplementExpiryIntegrationTest` |

### 1.6 PRD-024 訂單變更：款項爭議與協商期間限制

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-024 | AC-1.1 飼主於等待退款時申報 | E24 `POST /api/orders/{orderId}/payment-disputes` | `orders`（`DISPUTED`、`disputed_at`）、`admin_tasks`（`MODIFICATION_PAYMENT_DISPUTE`）、`order_logs`（含說明） | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.2 保母於 CONFIRMED 訂單申報 | E24 | 同上 | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.3 補款待核對滿 72h | E24 409 `PAYMENT_STATE_CONFLICT`（`disputeAvailableAt`） | `payment_submissions.submitted_at` | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.4 不符申報條件 | E24 409 | — | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.5 越權 | E24 403 / 404 | — | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-024 | AC-1.6 併發與冪等 | E24 | `ux_admin_tasks_open`、`idempotency_records` | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.7 申報與確認款項併發 | E24 vs E14 | — | 訂單鎖序列化 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-1.8 爭議說明 | E24 400 | `order_logs.payload.description` | 訂單鎖 | `PaymentDisputeIntegrationTest` |
| PRD-024 | AC-2.1 DISPUTED 凍結 | E11 / E14 / E15 / E17 / E20–E23 → 409 `ORDER_STATE_CONFLICT`（撤回由發起者呼叫；非發起者先得 403） | — | 訂單鎖 | `DisputeFreezeIntegrationTest` |
| PRD-024 | AC-2.2 爭議期間行程照常 | SD-FULFILL 開始行程 → `OrderLifecycleService.onVisitLeftPending`（無主狀態變化） | — | 訂單鎖（由 SD-FULFILL 取得） | `DisputeFreezeIntegrationTest` |
| PRD-024 | AC-2.3 調解結果：UNPAID 退款 | E29 `POST /api/admin/orders/{orderId}/mediation`（O15 / O17） | `modification_requests` REJECTED、`payments` VOID、`admin_tasks` RESOLVED | 訂單鎖 | `MediationIntegrationTest` |
| PRD-024 | AC-2.4 調解結果：SUBMITTED 退款與補款 | E29（每筆 `SUBMITTED` 退款必填 `exported`） | `payments`（`ADMIN_ADJUSTMENT`、`source_payment_id`） | 訂單鎖 | `MediationIntegrationTest` |
| PRD-024 | AC-2.5 ADMIN 唯讀範圍 | E27 `GET /api/admin/orders/{orderId}` | `admin_tasks`（曾有任何待辦） | 唯讀 | `AdminOrderQueryIntegrationTest` |
| PRD-024 | AC-2.6 協商期間不可結案、不自動結案 | E25 `POST /api/orders/{orderId}/complete`、E26 `POST /api/orders/{orderId}/service-disputes` → 409 `MODIFICATION_IN_PROGRESS`；C8 候選排除 | `ux_modreq_open_per_order` | 訂單鎖 / 排程鎖 | `CompletionIntegrationTest` |
| PRD-024 | AC-2.7 結案基準只看 SETTLED 變更 | `CompletionBasisCalculator`；C8 | `orders.completion_basis_at` | 與觸發轉移同交易 | `CompletionBasisIntegrationTest` |
| PRD-024 | AC-2.8 訂閱鎖定 / 停權不擋 | E17 / E20 / E21 / E22 / E14 / E11 / E24 不檢查 `SUBSCRIPTION_LOCKED` | — | 訂單鎖 | `SubscriptionLockedOrderIntegrationTest` |

### 1.7 PRD-026 飼主撤回預約

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-026 | AC-1.1 評估中撤回 | E8 `POST /api/orders/{orderId}/withdraw` | `orders`（`cancelled_by=OWNER`、`cancel_reason`）、`visits`、`order_logs` `ORDER_WITHDRAWN` | 訂單鎖 | `OrderWithdrawIntegrationTest` |
| PRD-026 | AC-1.2 報價後付款前撤回 | E8（O6） | `payments` VOID | 訂單鎖 | `OrderWithdrawIntegrationTest` |
| PRD-026 | AC-1.3 已上傳憑證不可撤回 | E8 409 `PAYMENT_ALREADY_SUBMITTED`；畫面 | — | 訂單鎖 | `OrderWithdrawIntegrationTest` |
| PRD-026 | AC-1.4 付款後與終態不可撤回 | E8 409 `ORDER_STATE_CONFLICT` | — | 訂單鎖 | `OrderWithdrawIntegrationTest` |
| PRD-026 | AC-1.5 期限已過仍可撤回 | E8（不檢查期限）；C1 / C3 鎖後重驗略過 | — | 訂單鎖 / 排程鎖 | `OrderWithdrawIntegrationTest` |
| PRD-026 | AC-1.6 越權與角色 | E8 403 / 404 | — | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-026 | AC-1.7 畫面過期與跨角色併發 | E8 `expectedStatus` 比對；E8 vs E7 | — | 訂單鎖 | `OrderWithdrawConcurrencyIntegrationTest` |
| PRD-026 | AC-1.8 重複送出與格式 | E8 回放 / 400 | `idempotency_records` | 三段式 | `OrderWithdrawIntegrationTest` |

### 1.8 PRD-027 保母婉拒、評估逾期與付款前保母取消

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-027 | AC-1.1 婉拒成功 | E7 `POST /api/orders/{orderId}/decline` | `orders`（`cancelled_by=SITTER`、`cancel_reason_code=SITTER_DECLINED`）、`visits`、`order_logs` `ORDER_REJECTED` | 訂單鎖 | `SitterDeclineIntegrationTest` |
| PRD-027 | AC-1.2 婉拒確認框與原因 | 畫面；E7 400 `field=reason` | — | 鎖前 | `SitterDeclineIntegrationTest`；TS-027 |
| PRD-027 | AC-1.3 婉拒被拒 | E7 409 / 403 / 404 / 400 | — | 訂單鎖 | `SitterDeclineIntegrationTest` |
| PRD-027 | AC-1.4 婉拒併發與重送 | E7 vs E8；回放 | — | 訂單鎖 | `SitterDeclineIntegrationTest` |
| PRD-027 | AC-1.5 轉介入口 | 畫面；PRD-010 依賴 `OrderQueryService.isDeclinedBySitter` | `order_logs` `ORDER_REJECTED` | 唯讀 | TS-027 |
| PRD-027 | AC-1.6 鎖定或額度已滿仍可婉拒 | E7 不檢查鎖定 / 額度 | — | 訂單鎖 | `SitterDeclineIntegrationTest` |
| PRD-027 | AC-1.7 期限後仍可婉拒 | E7（不檢查 `review_expires_at`）；C1 略過 | — | 訂單鎖 / 排程鎖 | `SitterDeclineIntegrationTest` |
| PRD-027 | AC-2.1 逾期取消 | C1 `POST /api/internal/cron/orders/review-expiry` | `orders`（`REVIEW_EXPIRED`）、`visits`、`order_logs` `ORDER_REVIEW_EXPIRED` | 排程鎖 | `ReviewExpiryCronIntegrationTest` |
| PRD-027 | AC-2.2 到期邊界 | C1 `review_expires_at <= :now` | `ix_orders_review_expiry` | 排程鎖 | `ReviewExpiryCronIntegrationTest` |
| PRD-027 | AC-2.3 重驗與略過 | C1 回 `processed` / `skipped` / `failed` | — | 逐筆獨立交易 | `ReviewExpiryCronIntegrationTest` |
| PRD-027 | AC-2.4 重跑冪等與端點身分 | C1；非 `X-Internal-Secret` → 403 `FORBIDDEN` | — | — | `InternalCronSecurityTest` |
| PRD-027 | AC-3.1 取消成功 | E9 `POST /api/orders/{orderId}/sitter-cancel` | `orders`（`SITTER_CANCELLED`）、`payments` VOID、`visits`、`order_logs` `ORDER_CANCELLED_BY_SITTER` | 訂單鎖 | `SitterCancelIntegrationTest` |
| PRD-027 | AC-3.2 已上傳憑證不可取消 | E9 409 `PAYMENT_ALREADY_SUBMITTED` | — | 訂單鎖 | `SitterCancelIntegrationTest` |
| PRD-027 | AC-3.3 狀態不允許 | E9 409 `ORDER_STATE_CONFLICT` | — | 訂單鎖 | `SitterCancelIntegrationTest` |
| PRD-027 | AC-3.4 越權與原因 | E9 403 / 400 | — | 鎖前 | `SitterCancelIntegrationTest` |
| PRD-027 | AC-3.5 跨角色併發 | E9 vs E11 | — | 訂單鎖；上傳失敗刪物件 | `PaymentSubmissionConcurrencyIntegrationTest` |
| PRD-027 | AC-3.6 重送與鎖定 | E9 回放；鎖定不擋 | `idempotency_records` | 三段式 | `SitterCancelIntegrationTest` |
| PRD-027 | AC-3.7 付款期限後仍可取消 | E9（不檢查 `due_at`）；C3 略過 | — | 訂單鎖 / 排程鎖 | `SitterCancelIntegrationTest` |

### 1.9 PRD-009 後端測試對應（AC 本體與畫面歸 SD-FULFILL §1.4；E2 / E3 / E4 / E25 / E26 / E27 / E30 / C8 由本 SD 擁有，後端測試由本 SD 承擔）

> 不計入本 SD 的 179 條。畫面互動（AC-1.7 等）由 TS-009 驗證；行程端 `careLog.submitted` / `deadlineAt` 由 SD-FULFILL `OrderVisitListIntegrationTest` 驗證。

| PRD | AC | 本 SD 端點 | 後端測試類別 |
|-----|----|-----------|-------------|
| PRD-009 | AC-1.1 確認結案成功與通知 | E25 | `CompletionIntegrationTest` |
| PRD-009 | AC-1.2 行程或日誌未完成 | E25、E2 `completionHint` | `CompletionIntegrationTest`、`OrderDetailCompletionHintIntegrationTest` |
| PRD-009 | AC-1.3 變更進行中，錯誤先後 | E25、E2 `completionHint` | `CompletionIntegrationTest`、`OrderDetailCompletionHintIntegrationTest` |
| PRD-009 | AC-1.4 狀態不允許與終態不可改 | E25 | `CompletionIntegrationTest` |
| PRD-009 | AC-1.5 越權與缺 key | E25 | `CompletionIntegrationTest`、`OrderIdentitySecurityTest` |
| PRD-009 | AC-1.6 冪等與併發 | E25 vs C8 | `CompletionIntegrationTest`、`CompletionBasisIntegrationTest` |
| PRD-009 | AC-1.7 結案後畫面與服務期間 | E2 `firstServiceDate` / `lastServiceDate`（BR-27 口徑，§6.3「服務期間口徑」，M41）；畫面 `owner-order-detail-service-period`、`sitter-order-detail-service-period`（§9.3） | `ServicePeriodIntegrationTest`（新，原首日行程變更取消 → 首日為下一個有效行程日）；畫面 TS-009（其餘後端欄位由 `OrderDetailCompletionHintIntegrationTest` 涵蓋） |
| PRD-009 | AC-1.8 行程清單顯示範圍與無有效行程 | E2 `visits[]`；E2 無有效行程時 `firstServiceDate` / `lastServiceDate` = 原預約首末日（不為 null，M41） | `OrderDetailCompletionHintIntegrationTest`；`ServicePeriodIntegrationTest`（新，全部取消 → 原預約首末日）；SD-FULFILL `OrderVisitListIntegrationTest` |
| PRD-009 | AC-2.1 自動結案時間點與通知 | C8 | `CompletionBasisIntegrationTest` |
| PRD-009 | AC-2.2 自動結案不看日誌，逾期提示 | C8、E2 `completionHint=CARE_LOG_EXPIRED` | `CompletionBasisIntegrationTest`、`OrderDetailCompletionHintIntegrationTest` |
| PRD-009 | AC-2.3 自動結案略過的訂單 | C8 | `CompletionBasisIntegrationTest` |
| PRD-009 | AC-2.4 排程計數、失敗隔離、重跑與身分 | C8 | `CompletionBasisIntegrationTest`、`InternalCronSecurityTest` |
| PRD-009 | AC-2.5 回報問題成功與通知 | E26 | `CompletionIntegrationTest` |
| PRD-009 | AC-2.6 爭議視窗邊界與併發 | E26 vs C8 | `CompletionIntegrationTest`、`CompletionBasisIntegrationTest` |
| PRD-009 | AC-2.7 回報問題前置條件不符 | E26 | `CompletionIntegrationTest` |
| PRD-009 | AC-2.8 說明驗證、越權與冪等 | E26 | `CompletionIntegrationTest` |
| PRD-009 | AC-3.1 收入 = 已收淨額 | E30（`orders[].firstServiceDate` / `lastServiceDate` 依 BR-27，M41） | `SitterLedgerIntegrationTest`；`ServicePeriodIntegrationTest`（新，E30：A 類首日變更取消、B 類 O10 全取消） |
| PRD-009 | AC-3.2 月份歸屬邊界 | E30 | `SitterLedgerIntegrationTest` |
| PRD-009 | AC-3.3 非終態不計，終態後才計入 | E30 | `SitterLedgerIntegrationTest` |
| PRD-009 | AC-3.4 位置、預設月份與空狀態 | E30 `serverMonth` | `SitterLedgerIntegrationTest` |
| PRD-009 | AC-3.5 權限、方案與鎖定 | E30 | `SitterLedgerIntegrationTest` |
| PRD-009 | AC-3.6 飼主訂單分頁歸屬、載入更多與列表服務期間 | E3；E3 / E4 `tab=ACTIVE` 服務期間（BR-27，M41） | `OrderHistoryIntegrationTest`；`ServicePeriodIntegrationTest`（新，E3 / E4 `ACTIVE` 首日變更取消） |
| PRD-009 | AC-3.7 飼主歷史卡片、篩選與空狀態 | E3 `status` / `month`；E3 `tab=HISTORY` 服務期間（`CANCELLED` 全取消 → 原預約首末日，M41） | `OrderHistoryIntegrationTest`；`ServicePeriodIntegrationTest`（新，E3 `HISTORY`） |
| PRD-009 | AC-3.8 修改單、淨額 0、排序與訂單編號 | E30 | `SitterLedgerIntegrationTest` |

### 1.10 PRD-020 ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解（2026-12-24 併入）

> PRD-020 只定義畫面、操作流程與可觀察結果；轉移的後端規則沿用 PRD-007（O16）、PRD-024（O15 / O17）既有對應列，本表只列 PRD-020 新增或改變的部分。「畫面」測試由 TS-020 驗證，後端欄位由右欄類別驗證。
> **TS-020 尚未依 PRD-020 重寫**（現行檔仍是舊版「內部信用指標」）：`/ts` 重寫 TS-020 時若需要本節以外的 testid 或 `/api/internal/test-data` provision 參數（例：`DISPUTED` + `SUBMITTED` 退款、`IN_PROGRESS` 行程、兩個 ADMIN 帳號、FREE + 鎖定保母），以本 SD 核准後修訂處理；目前 §10.4 的 provision（`roles[]` 含 `ADMIN`、`inspect` 含 `adminTasks` 與通知 `emailStatus`）推定足夠（審查第 3 輪 O-1）。

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-020 | AC-1.1 導覽與角色 | 畫面：ADMIN 登入後導向 `/admin/tasks`（SD-FRONTEND-SPEC §2.13）；`/admin/*` 共用導覽 `admin-nav-*`（§9.1）；OWNER / SITTER 不渲染 | — | — | TS-020（畫面）；`frontend/src/components/admin/AdminNav.test.tsx`（§10.3 前端元件測試） |
| PRD-020 | AC-1.2 ADMIN 端點越權 | E16、E27、E28、E29：OWNER / SITTER → G3 403 `ROLE_MISMATCH`；無 token → G1 401 | 不變 | 鎖前 | `OrderIdentitySecurityTest` |
| PRD-020 | AC-1.3 待辦清單 | E28 `status=OPEN` / `RESOLVED`、`created_at` 由舊到新、`resolution`；`size` > 50 → 400 `field=size`、`max=50` | `admin_tasks`（`OPEN` 走 `ix_admin_tasks_open_list`；`RESOLVED` 不另建索引，§11.4） | 唯讀 | `AdminTaskListIntegrationTest`（新） |
| PRD-020 | AC-1.4 訂單唯讀頁內容 | E27（含 `payments[].accountSnapshot`、`modifications`、`adminTasks[]`、`logs[]` 正序、`allowedActions`）；畫面依 `allowedActions` 顯示 `admin-mediation-btn-submit` / `btn-admin-void` | — | 唯讀 | `AdminOrderQueryIntegrationTest` |
| PRD-020 | AC-1.5 唯讀範圍與寫入不擴大 | E27 `AdminOrderAccessPolicy`；E29 對範圍外 → G5 403、範圍內非 `DISPUTED` → 409 `ORDER_STATE_CONFLICT`（`currentStatus`）；不存在 → 404 | `admin_tasks`（曾有任何待辦） | 鎖前（403 / 404）；訂單鎖（409） | `AdminOrderQueryIntegrationTest` |
| PRD-020 | AC-1.6 O16 作廢畫面 | E16；畫面 `btn-admin-void`、`admin-void-input-reason`（1–200）、`admin-void-btn-confirm` | 同 PRD-007 AC-3.6 | 訂單鎖 | `AdminVoidIntegrationTest`（後端依 PRD-007 AC-3.6）；TS-020（畫面） |
| PRD-020 | AC-1.7 O16 舊畫面與競爭 | E16 403 `FORBIDDEN`（取鎖前待辦已關閉）/ 409 `PAYMENT_STATE_CONFLICT`（鎖後重驗）；兩位 ADMIN 同時作廢只 1 筆 log、每方 1 則通知 | `order_logs`、`notifications` | 鎖前授權 + 訂單鎖 | `AdminVoidConcurrencyIntegrationTest`（新增兩位 ADMIN 案例） |
| PRD-020 | AC-1.8 方案與鎖定不影響 ADMIN | E16、E29 不呼叫 `PlanPolicy` | — | 訂單鎖 | `SubscriptionLockedOrderIntegrationTest`（新增 E16 / E29 案例：FREE + 鎖定、停權） |
| PRD-020 | AC-2.1 O15 登記調解退款 | E29（頂層 `basis`、`adjustment.amount`）；畫面確認框 `admin-mediation-confirm-dialog`（預估結果依 E27 `visits[]`，§9.2） | `payments`（`ADMIN_ADJUSTMENT`、`adjustment_basis = basis`）、`visits`、`admin_tasks`、`order_logs` `ORDER_MEDIATED` | 訂單鎖 | `MediationIntegrationTest`；TS-020（確認框） |
| PRD-020 | AC-2.2 O17 無已提供服務 | E29 → `CANCELLED`（`cancelled_by=ADMIN`、`ADMIN_MEDIATED`）；未填調解退款不建 `ADMIN_ADJUSTMENT` | `orders`、`modification_requests` REJECTED、`payments` VOID | 訂單鎖 | `MediationIntegrationTest` |
| PRD-020 | AC-2.3 SUBMITTED 退款標示與上限連動 | E29 400 `field=refundDecisions`（`paymentIds`）→ 422 `INVALID_ADJUSTMENT_AMOUNT`（`maxAmount` = 已收淨額 − 本次自動補登） | `payments`（`source_payment_id`） | 訂單鎖 | `MediationIntegrationTest` |
| PRD-020 | AC-2.4 有進行中行程不可調解 | E29 409 `VISITS_NOT_FINISHED`（`visitIds`） | 不變 | 訂單鎖 | `MediationIntegrationTest` |
| PRD-020 | AC-2.5 欄位驗證 | E29 G6：`basis` strip 後 1–500 code point（含 U+3000）、`adjustment.amount` 1–999,999 整數 | 不變 | 鎖前 | `MediationIntegrationTest` |
| PRD-020 | AC-2.6 兩位 ADMIN 同時調解 | E29 鎖後 409 `ORDER_STATE_CONFLICT`（`currentStatus`） | `order_logs` 1 筆 | 訂單鎖序列化 | `MediationConcurrencyIntegrationTest`（新） |
| PRD-020 | AC-2.7 冪等 | E29 `@Idempotent`：同 key 同內容回放；不同內容 422 `IDEMPOTENCY_KEY_REUSED`；缺 key 400 `field=Idempotency-Key` | `idempotency_records` | 三段式 | `MediationIntegrationTest`（§10.2 冪等共通必測） |
| PRD-020 | AC-2.8 與保母開始行程競爭 | E29 vs SD-FULFILL 開始行程（經 `OrderLockService`） | — | 訂單鎖序列化 | `MediationConcurrencyIntegrationTest`（新） |
| PRD-020 | AC-3.1 ORDER_MEDIATED 通知 | `enqueue(ORDER_MEDIATED)` 雙方、`ORDER_AFFAIR`、`mandatory=false`、參數 `outcomeLabel`（§7.2）；範本 SD-NOTIFY §7.3 | `notifications`（SD-NOTIFY） | 同交易 | `MediationIntegrationTest` |
| PRD-020 | AC-3.2 調解作廢補款通知不可關閉 | `enqueue(SUPPLEMENT_VOIDED_BY_ADMIN)` 雙方、`mandatory=true` | `notifications` | 同交易 | `MediationIntegrationTest` |
| PRD-020 | AC-3.3 飼主 / 保母看到調解結果 | E2 `mediation`（§6.3）；畫面 `owner-order-detail-mediation-result`、`sitter-order-detail-mediation-result` | 讀 `order_logs` `ORDER_MEDIATED`、`payments`（`ADMIN_ADJUSTMENT`） | 唯讀 | `OrderDetailMediationIntegrationTest`（新）；TS-020（畫面） |
| PRD-020 | AC-3.4 O17 取消結果與 ADMIN 頁 | E2 / E27 `mediation`、`cancellation.reasonCode=ADMIN_MEDIATED`；畫面「平台調解後取消」、`admin-order-mediation-result` | 同上 | 唯讀 | `OrderDetailMediationIntegrationTest`（新）；TS-020（畫面） |
| PRD-020 | AC-3.5 通知寫入失敗整筆回滾 | E29；`enqueue` 例外 → 500 `INTERNAL_ERROR`、整筆回滾（§7.3） | 全部不變 | 同交易 | `MediationIntegrationTest`（以 `@MockitoSpyBean NotificationService` 注入例外） |
| PRD-020 | AC-3.6 調解結束的變更不顯示「已拒絕」 | E18、E19（OWNER / SITTER / ADMIN token）、E27 `modifications[]` 衍生欄位 `endedReason=ADMIN_MEDIATED`（判斷式 §3.3「`endedReason` 推導」；一般 `REJECTED` 不輸出）；畫面：三方 `modification-history-item-{modificationId}` 與飼主 / 保母協商頁 `modification-detail-status` 狀態文字「平台調解結束」、`data-ended-reason="ADMIN_MEDIATED"`、`data-tone="neutral"`，說明 `modification-history-mediated-note-{modificationId}` / `modification-detail-mediated-note`；ADMIN 變更歷史列不可點（§9.1、§9.3） | `modification_requests`（讀 `status`、`agreed_at`；不加欄位、不需遷移） | 唯讀 | `OrderDetailMediationIntegrationTest`（extends `AdminMediationTestBase`，新增 PRD-020 AC-3.6 案例，§10.3）；前端元件測試（§10.3）；TS-020（畫面） |
| PRD-020 | AC-3.7 調解結束變更的差額加註「未執行」 | E19 不新增欄位（`newTotalAmount`、`netPaid`、`diff` 為議定值，調解前後相同）；畫面：飼主 / 保母協商頁 `modification-detail-diff` 的差額文字在 `isMediatedModification(status, endedReason)` 且 `diff ≠ 0` 時加「（未執行）」（「應退款 $ 500（未執行）」「應補款 $ 500（未執行）」），`diff = 0`「無差額」不加；一般 `REJECTED`、`SETTLED` 與其他狀態不變；不依退款是否已匯出分流；變更精靈 / 報價表單試算（`ModificationPreviewAmounts`）不受影響（§9.2「協商頁差額加註」，M40） | 不變（讀 `modification_requests` 既有欄位；無遷移） | 唯讀 | 前端 `modificationDraft.test.ts`（補）、`ModificationDetailPage.test.tsx`（補）（§10.3）；後端 `OrderDetailMediationIntegrationTest` 新增獨立 `@Test`（`@DisplayName` 以 `PRD-020 AC-3.7` 開頭）：M1（差額 −500，`AWAITING_REFUND`；調解時 `refundDecisions` 該筆退款 `exported=true`，同 AC-3.6 `endedReasonO15`，E29 等額補登 `ADMIN_ADJUSTMENT`、訂單實際已收淨額變 1000，E19 `netPaid` 仍為 1500）與 MS（差額 +500，`AWAITING_SUPPLEMENT`）調解前後 E19 `newTotalAmount` / `netPaid` / `diff` 相同（§10.3）；TS-020（畫面，AC-3.7 新步驟） |

---

## 2. 模組邊界

### 2.1 負責

- **訂單聚合**：`orders` 與其子實體（預約群組、毛孩綁定、問卷答案快照、報價快照、payments、submissions、變更請求、稽核、ADMIN 待辦）的全部寫入。
- **O1–O17 全部主狀態轉移的 API 與排程**（`00-SD-PLAN.md` §0），含 O9（由 SD-FULFILL 開始行程或殭屍清理觸發，經本 SD 鎖入口）、O11–O13（PRD-009 畫面呼叫）、O15 / O17（PRD-020 畫面呼叫）。
- **付款子流程**（baseline §3.3）：首次收款、補款、變更退款、調解退款；線下憑證上傳 / 核對；期限、提醒、逾期、升級；收款帳號**快照**的加密存放與讀取。
- **變更子流程**（baseline §3.4）：發起、報價、拒絕、撤回、同意、逾時、補款逾時重算（baseline CQ-53）、系統退款變更。
- **訂單層共用機制**（baseline §3.6）：訂單鎖入口、冪等、`order_logs`、`admin_tasks`、付款憑證 GCS 物件與孤兒檔清除。
- **預約可行性**：公開預約頁的可預約判斷彙整（E31，彙整 SD-TRUST / SD-SUPPLY / SD-IDENTITY / SD-BILLING 的查詢結果與本 SD 的月額度計數）。
- **衍生值**：已收淨額、當月 `CONFIRMED` 計數、熟客判斷、`completion_basis_at`、保母帳務總覽（由 payments 加總，baseline §4）。

### 2.2 不負責

| 項目 | 歸屬 | 本 SD 的關係 |
|------|------|-------------|
| 收款帳號的設定 / 修改 / 通知（PRD-025） | SD-SUPPLY | 只呼叫 `PayoutAccountQuery`（§2.3.2），快照存在本 SD 的 `payments` |
| 行程（`visits`）的狀態機、開始 / 完成 / 照護日誌、`IN_PROGRESS` 逾時出口（baseline §6） | SD-FULFILL | 本 SD 透過 SD-FULFILL 的 Service 建立 / 取消 / 關閉行程；SD-FULFILL 改行程前必須先取本 SD 的訂單鎖 |
| 通知內容範本、偏好、Email 投遞與重試 | SD-NOTIFY | 本 SD 在轉移交易內呼叫 `enqueue()`，並決定是否為不可關閉類別 |
| 方案、問卷題目 CRUD、公開檔案、我的最愛 | SD-SUPPLY | 唯讀查詢；我的最愛於 commit 後呼叫 `addIfAbsent` |
| 訂閱等級、到期、鎖定通知（CQ-19 通知受影響飼主） | SD-BILLING | 唯讀查詢 `SubscriptionQuery`；`subscriptions.monthly_order_count` 本 SD 不讀寫 |
| KYC 與 ADMIN 停權 | SD-TRUST | 唯讀查詢 |
| 門禁名單（黑 / 白名單）與熟客名單（保母登錄）的設定、Email 正規化、上限、舊 `NO_QUESTIONNAIRE` 規則遷移（PRD-001 BR-12~31） | SD-IDENTITY | 唯讀查詢 `GatekeeperQuery`、`RegularListQuery`（§2.4.2）；不讀 `gatekeeper_rules` 與熟客名單表（PRD-001 BR-28） |
| 轉介（PRD-010） | SD-TRUST | 提供 `isDeclinedBySitter` 查詢 |
| 媒體保留期限的計算與展延規則（PRD-013） | SD-CARE | 本 SD 擁有 `order_snapshots` 的媒體欄位並提供讀取 / 展延方法 |
| PRD-009 結案畫面、PRD-020 ADMIN 後台畫面 | PRD-009 / PRD-020 對應 SD | 畫面呼叫本 SD 端點（§2.3.4） |

### 2.3 對外提供

#### 2.3.1 給 SD-FULFILL：行程鎖入口與 O9 / 結案基準

| Service | 方法（責任） | 交易要求 |
|---------|-------------|---------|
| `OrderLockService` | `lockForTransition(orderId)`：`SET LOCAL lock_timeout = '3s'` 後以 `FOR NO KEY UPDATE` 鎖訂單列；該 `Order` 若已在 persistence context 中則 `refresh`，回傳一律為鎖後的值；逾時 / 死結拋 `OrderBusyException`（409 `ORDER_BUSY` + `Retry-After: 1`）；不存在拋 `OrderException(NOT_FOUND)` | `MANDATORY`（呼叫端必須已在交易中） |
| `OrderLockService` | `tryLockForCron(orderId)`：`FOR NO KEY UPDATE SKIP LOCKED`，鎖不到回空（排程計入 `skipped`） | `MANDATORY` |
| `OrderLifecycleService` | `onVisitLeftPending(order, visitId, cause)`：`cause ∈ {STARTED, CLOSED_BY_SYSTEM}`；訂單為 `CONFIRMED` 時同交易執行 O9 並寫 `order_logs`；`DISPUTED` / `IN_PROGRESS` 不變（CQ-28、baseline CQ-56、baseline CQ-57） | `MANDATORY`，須已持有訂單鎖 |
| `OrderLifecycleService` | `onVisitFinished(order)`：行程轉 `DONE` / `CLOSED_BY_SYSTEM` 後重算 `completion_basis_at`（§3.1.3） | `MANDATORY`，須已持有訂單鎖 |
| `OrderQueryService` | `getParticipants(orderId)`、`hasAnyOrderBetween(sitterId, ownerId)`、`getMediaQuota(orderId)`（快照額度與保留天數） | 唯讀 |
| `OrderLogWriter` | `write(LockedOrder order, String actionType, Actor actor, Map payload)`：寫一列 `order_logs`（`operator_role` / `operator_user_id`）。SD-FULFILL 用它在同一交易內寫行程類 action（`VISIT_STARTED`、`VISIT_COMPLETED`、`VISIT_AUTO_COMPLETED`、`VISIT_RENAMED` 等，action 名稱與 payload 由 SD-FULFILL 定義）；本 SD 的 action 見 §3.6.3 | `MANDATORY`，須已持有訂單鎖 |

`VisitCommandService` / `VisitQueryService` 是 **SD-FULFILL 的介面**，由 SD-FULFILL 實作、與本 SD 同一次發布（CQ-21 已決）；本 SD 只定義呼叫契約（§2.4.2）。寫入方法皆 `MANDATORY`，只能在已持有訂單鎖的交易內呼叫。

**鎖順序（所有模組適用，§3.6.1）**：任何交易一律先鎖 `orders` 列，之後才能讀寫 visits / payments / submissions / 變更列。SD-FULFILL 開始 / 結束行程時，只能以不加鎖的查詢由 `visitId` 取得 `orderId`，呼叫 `lockForTransition` 後必須重讀 visit 再判斷狀態；不得先以 `FOR UPDATE` 鎖 visit 列（與 E23 先鎖訂單再改行程的方向相反，會死結）。

#### 2.3.2 給 SD-SUPPLY：收款帳號查詢依賴（本 SD 呼叫，SD-SUPPLY 實作）

| 介面 | 方法 | 規則 |
|------|------|------|
| `PayoutAccountQuery` | `isConfigured(sitterId)` | O2 前置檢查（CQ-63）與 E5 預檢 |
| `PayoutAccountQuery` | `getSnapshot(sitterId)` | 單次讀取同一筆紀錄的四欄（銀行代碼、分行、帳號、戶名），不取鎖（PRD-025 BR-12）；本 SD 收到明文後立即以 `PayoutSnapshotCipher` 加密寫入 `payments.payee_account_snapshot`（AAD 綁定該 payment 列，§8.2），不落 log |

#### 2.3.3 給 SD-NOTIFY：`NotificationService.enqueue()` 依賴（本 SD 呼叫，SD-NOTIFY 實作）

- 簽名見 §2.4.2：`enqueue(NotificationCommand)`，欄位與建構檢查以 SD-NOTIFY §2.4.1 為準（2026-12-15 回寫）：收件者 userId、收件角色、對象 `subjectUserId`（訂單類 = 訂單另一方）、通知類型代碼（§7.2）、`category`（訂單類一律 `ORDER_AFFAIR`）、是否不可關閉（`mandatory`，必須等於範本列的值，不符拋例外）、`relatedOrderId`、連結、範本參數 `NotificationParams`。
- 傳播 `MANDATORY`：必須在本 SD 的轉移交易內呼叫；轉移回滾則通知一併回滾。
- `mandatory=true` 的類別（baseline §3.6、CQ-73）：付款提醒（含併入報價通知的提醒）、付款逾期取消（O8）、憑證駁回、ADMIN 作廢（O16）、ADMIN 調解作廢補款（O15 / O17 的 `SUPPLEMENT_VOIDED_BY_ADMIN`，SD-NOTIFY §13.3 O-4）。其餘依 PRD-014 偏好，由 SD-NOTIFY 判斷是否排 Email。
- Email 寄送、Resend `Idempotency-Key = notification.id`、最多 5 次指數退避、4xx 直接失敗：全歸 SD-NOTIFY 排程（§8.1 C11 只列依賴）。

#### 2.3.4 給 PRD-009 / PRD-020 畫面（及其他畫面）呼叫的端點清單

> 端點代號供 §1、§3、§8 引用；request / response / 錯誤碼完整契約見 §6。

| 代號 | Method | Path | 角色 | 轉移 / 用途 | 呼叫畫面 |
|------|--------|------|------|------------|---------|
| E1 | POST | `/api/orders` | OWNER | O1 | PRD-005 預約頁 |
| E2 | GET | `/api/orders/{orderId}` | OWNER / SITTER | 訂單詳情（含 payments、變更摘要、可執行動作） | 雙方訂單詳情 |
| E3 | GET | `/api/orders/owner` | OWNER | 列表（分頁、依 baseline §3.1 分頁籤） | 飼主訂單列表 |
| E4 | GET | `/api/orders/sitter` | SITTER | 列表 | 保母訂單列表 |
| E5 | GET | `/api/orders/{orderId}/evaluation` | SITTER | 評估頁 | PRD-006 |
| E6 | POST | `/api/orders/{orderId}/quote` | SITTER | O2 | PRD-006 |
| E7 | POST | `/api/orders/{orderId}/decline` | SITTER | O3（SITTER） | PRD-027 |
| E8 | POST | `/api/orders/{orderId}/withdraw` | OWNER | O3（OWNER）/ O6 | PRD-026 |
| E9 | POST | `/api/orders/{orderId}/sitter-cancel` | SITTER | O7 | PRD-027 |
| E10 | GET | `/api/orders/{orderId}/payments` | OWNER / SITTER / ADMIN（可讀範圍） | 付款頁 | PRD-007、PRD-020 |
| E11 | POST | `/api/orders/{orderId}/payments/{paymentId}/submissions` | OWNER / SITTER（付款方） | P1 | PRD-007 |
| E12 | GET | `/api/orders/{orderId}/payments/{paymentId}/submissions` | OWNER / SITTER / ADMIN | submission 歷史 | PRD-007、PRD-020 |
| E13 | GET | `/api/orders/{orderId}/payments/{paymentId}/submissions/{submissionId}/proof-url` | OWNER / SITTER / ADMIN | 憑證簽名網址 | PRD-007、PRD-020 |
| E14 | POST | `/api/orders/{orderId}/payments/{paymentId}/verify` | SITTER / OWNER（收款方） | P2（連動 O5、T7、T10、O10） | PRD-007、PRD-023 |
| E15 | POST | `/api/orders/{orderId}/payments/{paymentId}/reject` | OWNER / SITTER | P3；只有 CHARGE 收款方（SITTER）能駁回，其餘當事人 403 `FORBIDDEN`（PRD-007 AC-2.4） | PRD-007 |
| E16 | POST | `/api/admin/orders/{orderId}/payments/{paymentId}/void` | ADMIN | O16 | PRD-020 |
| E17 | POST | `/api/orders/{orderId}/modifications` | OWNER / SITTER | 變更 T1（OWNER）/ T2（SITTER） | PRD-016 |
| E18 | GET | `/api/orders/{orderId}/modifications` | OWNER / SITTER / ADMIN | 變更歷史（`created_at` 倒序） | PRD-016、PRD-020 |
| E19 | GET | `/api/orders/{orderId}/modifications/{modificationId}` | OWNER / SITTER / ADMIN | 協商頁；ADMIN 無畫面，只供 API 讀取（PRD-020 CQ-16） | PRD-016、PRD-023、PRD-020 |
| E20 | POST | `/api/orders/{orderId}/modifications/{modificationId}/quote` | SITTER | 變更 T3 | PRD-016 |
| E21 | POST | `/api/orders/{orderId}/modifications/{modificationId}/reject` | OWNER / SITTER | PRD-016 T4（SITTER 拒絕 `REQUESTED`）、PRD-023 T4（OWNER 拒絕 `QUOTED`）；SITTER 拒絕 `QUOTED` → 409 `MODIFICATION_STATE_CONFLICT`（CQ-41 已決） | PRD-016、PRD-023 |
| E22 | POST | `/api/orders/{orderId}/modifications/{modificationId}/withdraw` | 發起者 | PRD-016 T5 | PRD-016 |
| E23 | POST | `/api/orders/{orderId}/modifications/{modificationId}/accept` | OWNER | PRD-023 T1–T3（連動 O10） | PRD-023 |
| E24 | POST | `/api/orders/{orderId}/payment-disputes` | OWNER / SITTER | O14 | PRD-024 |
| E25 | POST | `/api/orders/{orderId}/complete` | OWNER | O11 | PRD-009 |
| E26 | POST | `/api/orders/{orderId}/service-disputes` | OWNER | O13 | PRD-009 |
| E27 | GET | `/api/admin/orders/{orderId}` | ADMIN | 唯讀詳情（可讀範圍：`DISPUTED` 或曾有任何待辦） | PRD-020 |
| E28 | GET | `/api/admin/tasks` | ADMIN | 待辦列表（`status=OPEN` 預設 / `RESOLVED`，分頁；PRD-020 BR-3 兩個分頁） | PRD-020 |
| E29 | POST | `/api/admin/orders/{orderId}/mediation` | ADMIN | O15 / O17（終態由系統依行程判斷，baseline CQ-57） | PRD-020 |
| E30 | GET | `/api/orders/sitter/ledger` | SITTER | 帳務總覽（payments 加總） | PRD-009 |
| E31 | GET | `/api/sitters/{sitterId}/booking-context` | 匿名 / 任一角色 | 可預約判斷、門禁過濾後方案、問卷是否需填與題目 | PRD-005 |
| E32 | POST | `/api/orders/{orderId}/modifications/preview` | OWNER / SITTER（當事人） | 發起變更前的金額試算（唯讀，輸入同 E17） | PRD-016 變更精靈 |
| E33 | POST | `/api/orders/{orderId}/modifications/{modificationId}/quote/preview` | SITTER | 變更報價前的金額試算（唯讀，輸入同 E20） | PRD-016 協商頁報價表單 |

#### 2.3.5 其他 SD 可用的查詢

| Service | 方法 | 使用者 |
|---------|------|--------|
| `OrderQueryService` | `getOrderContexts(orderIds)`：批次唯讀訂單脈絡（雙方顯示名稱、`adminReadable`、群組排序、毛孩、O2 報價快照方案名稱），簽名見 §2.4.1 | SD-FULFILL（行程名稱、儀表板卡片、ADMIN 可讀範圍；SD-FULFILL CQ-1） |
| `OrderQueryService` | `isDeclinedBySitter(orderId, sitterId)`：訂單 `CANCELLED`、`cancelled_by=SITTER`、有 `ORDER_REJECTED` log（PRD-027 BR-3） | SD-TRUST 轉介 |
| `OrderQueryService` | `hasDeclinedOrderOf(sitterId, ownerId)`（2026-12-24 新增，SD-TRUST P10-0 暫時收緊）：是否存在 `sitter_id = sitterId`、`owner_id = ownerId`、`CANCELLED`、`cancelled_by=SITTER` 且有 `ORDER_REJECTED` log 的訂單（判斷與 `isDeclinedBySitter` 同義，只是以雙方而非訂單 id 查） | SD-TRUST（現行 `referral-candidates?ownerId=` 的授權檢查；P10-4 上線改以 `orderId` 後刪除） |
| `OrderQueryService` | `isRegularOwner(ownerId, sitterId)`、`countConfirmedInMonth(sitterId, yearMonthTaipei)` | SD-SUPPLY（公開頁） |
| `OrderQueryService` | `getNetPaid(orderId)` | SD-BILLING（未來撥款） |
| `OrderSnapshotService` | `extendMediaRetention(orderId, days)`：PRD-013 升級展延（規則由 SD-CARE 判斷，本 SD 只寫值） | SD-CARE |
| `OrderQueryService` | `hasActiveOrder(userId)`（非 `COMPLETED` / `CANCELLED`） | SD-IDENTITY（註銷） |
| `OrderQueryService` | `hasActiveOrderWithPet(petId)`（`order_item_pets` → `order_items` → 未結案 `orders`） | SD-CARE（毛孩刪除） |
| `OrderQueryService` | `hasActiveOrderBetween(sitterId, ownerId)` | SD-CARE（毛孩資料可讀判斷 `isAuthorizedSitter`） |
| `OrderSnapshotService` | `extendMediaRetentionForSitter(sitterId, newRetentionDays)`：保母升級時展延其所有已結案、媒體未刪除訂單的快照 | SD-CARE（PRD-013） |
| `OrderSnapshotService` | `markMediaExpiryWarned(orderId)`：單欄 UPDATE `orders.media_expiry_warned`，不鎖訂單、不改其他欄位 | SD-CARE（媒體到期提醒） |
| `OrderQueryService` | `findOwnerIdsWithUnfinishedOrders(sitterId)`：該保母主狀態非 `COMPLETED` / `CANCELLED` 的訂單之相異 `owner_id`（含 `PENDING`），單次 `SELECT DISTINCT owner_id`（2026-12-10 核准後修訂，SD-TRUST §2.4、CQ-1） | SD-TRUST（T4 停權通知飼主收件者） |
| `SitterBookabilityQuery` | `evaluate(sitterId, viewerId)`：E31 的可預約判斷（包裝 `BookingRules.evaluate` + `PlanPolicy.status`），不含 404 判斷；E31 與 SD-SUPPLY SP5 共用同一實作，保證同一呼叫者同時刻兩端點的 `bookability` 一致（2026-12-10 核准後修訂，SD-SUPPLY §2.4.2、R-1） | SD-SUPPLY（SP5 `GET /api/sitters/{sitterId}/profile`） |

### 2.4 跨模組介面簽名

> 只寫契約（方法、參數、回傳、交易傳播、例外）；型別名稱為介面的一部分，實作以 repo 為準。`MANDATORY` = 呼叫端必須已在交易中，否則拋 `IllegalTransactionStateException`（程式錯誤，500）。

#### 2.4.1 本 SD 實作、其他 SD 呼叫

| 介面 / 方法 | 參數 | 回傳 | 傳播 | 例外 |
|------------|------|------|------|------|
| `OrderLockService.lockForTransition` | `UUID orderId` | `LockedOrder`（唯讀檢視：`orderId`、`status`、`ownerId`、`sitterId`；不暴露 Entity，其他模組無法直接改訂單） | `MANDATORY` | `OrderException(NOT_FOUND)`；`OrderBusyException`（`lock_timeout` 3s 逾時，SQLSTATE 55P03） |
| `OrderLockService.tryLockForCron` | `UUID orderId` | `Optional<LockedOrder>`（`SKIP LOCKED` 鎖不到或不存在 → 空） | `MANDATORY` | 無 |
| `OrderLifecycleService.onVisitLeftPending` | `LockedOrder order`、`UUID visitId`、`VisitExitCause cause`（`STARTED` / `CLOSED_BY_SYSTEM`）、`Actor actor`（`role`、`userId`，SYSTEM 時 `userId=null`） | `OrderStatus`（呼叫後的主狀態） | `MANDATORY`；`order` 必須是同一交易內由 `OrderLockService` 發出的檢視，否則拋 `OrderLockNotHeldException`（程式錯誤，500；不用 `IllegalStateException`，因全域對映為 409） | 無業務例外（主狀態非 `CONFIRMED` 時不轉移） |
| `OrderLifecycleService.onVisitFinished` | `LockedOrder order` | 無 | 同上 | 無 |
| `OrderQueryService.getOrderContexts` | `Set<UUID> orderIds`（單次最多 200 筆，超過拋 `IllegalArgumentException`） | `Map<UUID, OrderContextView>`（不存在的 id 不出現在 map）：`orderId`、`status`、`createdAt`、`ownerId`、`sitterId`、`ownerDisplayName`、`sitterDisplayName`（讀當下顯示名稱，不快照）、`adminReadable`（與 E27 共用 `AdminOrderAccessPolicy`：`DISPUTED` 或曾有任何 `admin_tasks`，不論狀態）、`items[]`（`orderItemId`、`planId`、`source`、`sortIndex`：BOOKING 依 `group_index`，MODIFICATION 依 `created_at` 接在其後）、`petsByItem`（`orderItemId → [petId, name, deleted]`）、`planTitles`（`order_plan_snapshots` 的 `planId → plan_title`；報價前為空 map） | `SUPPORTS`（唯讀）；固定查詢次數（orders、order_items、order_item_pets + 毛孩、order_plan_snapshots、admin_tasks（任何狀態）各一次，不 N+1） | 無 |
| `OrderQueryService.getParticipants` | `UUID orderId` | `OrderParticipants`（`ownerId`、`sitterId`、`status`） | `SUPPORTS`（唯讀） | `OrderException(NOT_FOUND)` |
| `OrderQueryService.hasAnyOrderBetween` | `UUID sitterId`、`UUID ownerId` | `boolean`（任何狀態） | `SUPPORTS` | 無 |
| `OrderQueryService.hasActiveOrder` | `UUID userId` | `boolean`（非 `COMPLETED` / `CANCELLED`） | `SUPPORTS` | 無 |
| `OrderQueryService.isDeclinedBySitter` | `UUID orderId`、`UUID sitterId` | `boolean` | `SUPPORTS` | 無 |
| `OrderQueryService.hasDeclinedOrderOf` | `UUID sitterId`、`UUID ownerId` | `boolean` | `SUPPORTS`；單次 `EXISTS`（`orders` 走既有 `ix_orders_owner_list (owner_id, status, created_at)`，再以 `ix_order_logs_action` 確認 `ORDER_REJECTED`），不 N+1 | 無 |
| `OrderQueryService.isRegularOwner` | `UUID ownerId`、`UUID sitterId` | `boolean` | `SUPPORTS` | 無 |
| `OrderQueryService.countConfirmedInMonth` | `UUID sitterId`、`YearMonth monthTaipei` | `int` | `SUPPORTS` | 無 |
| `OrderQueryService.getNetPaid` | `UUID orderId` | `int` | `SUPPORTS` | `OrderException(NOT_FOUND)` |
| `OrderQueryService.getMediaQuota` | `UUID orderId` | `Optional<MediaQuotaSnapshot>`（`planTier`、`maxPhotos`、`maxVideos`、`mediaRetentionDays`；報價前為空） | `SUPPORTS` | 無 |
| `OrderLogWriter.write` | `LockedOrder order`、`String actionType`、`Actor actor`、`Map<String, Object> payload` | `UUID` log id | `MANDATORY`；`order` 必須是同一交易內由 `OrderLockService` 發出的檢視，否則 `OrderLockNotHeldException` | 無業務例外；DB 例外使主交易回滾 |
| `OrderSnapshotService.extendMediaRetention` | `UUID orderId`、`int newRetentionDays`（-1 = 永久） | 無 | `REQUIRED` | `OrderException(NOT_FOUND)`；只延長不縮短，較短值忽略 |
| `OrderSnapshotService.extendMediaRetentionForSitter` | `UUID sitterId`、`int newRetentionDays` | `int` 受影響訂單數 | `REQUIRED` | 無；規則同上 |
| `OrderSnapshotService.markMediaExpiryWarned` | `UUID orderId` | 無 | `REQUIRED`（單欄 UPDATE） | 無 |
| `OrderQueryService.hasActiveOrderWithPet` | `UUID petId` | `boolean` | `SUPPORTS` | 無 |
| `OrderQueryService.hasActiveOrderBetween` | `UUID sitterId`、`UUID ownerId` | `boolean`（非 `COMPLETED` / `CANCELLED`） | `SUPPORTS` | 無 |
| `OrderQueryService.findOwnerIdsWithUnfinishedOrders` | `UUID sitterId` | `Set<UUID>`（該保母主狀態非 `COMPLETED` / `CANCELLED` 的訂單之相異 `owner_id`，含 `PENDING`；無則空集合） | `SUPPORTS`（唯讀）；單次 `SELECT DISTINCT owner_id`（走 `orders` 的保母索引），不逐筆查 | 無 |
| `SitterBookabilityQuery.evaluate` | `UUID sitterId`、`UUID viewerId`（匿名 null） | `Bookability`（`SELF` / `NOT_VERIFIED` / `UNAVAILABLE` / `PAUSED` / `BOOKABLE`）= `BookingRules.evaluate(sitterId, viewerId, PlanPolicy.status(sitterId)).bookability()`；判斷順序同 E31（§6.3） | `SUPPORTS`（唯讀、不取鎖） | 無；**不含 404**（呼叫端先以 `PublicProfileQuery.sitterExists` 判斷）。E31 改為呼叫本介面取得 `bookability`，不另寫一份判斷 |

- **`SitterBookabilityQuery` 批次版（待設計（/sd 下一輪），2026-12-24 PRD-019 / 010 核准回寫）**：PRD-019 保母清單（每位飼主 ≤ 50 位，PRD-019 BR-1、§9 效能）與 PRD-010 轉介候選（夥伴 ≤ 50 位，PRD-010 BR-7、§9 效能）都要對一位 viewer 計算多位保母的 `bookability`。本 SD 目前只有單筆 `evaluate`，其內部 `GatekeeperQuery.evaluate`、`SitterStandingQuery.get`、`SubscriptionQuery.current`、月額度計數皆為單筆查詢，50 位逐筆呼叫約 50 × 5 次查詢，超出 Cloud Run 小連線池（Hikari ≤ 2）下單一請求可接受的查詢量。批次版（暫名 `evaluateAll(Collection<UUID> sitterIds, UUID viewerId)` → `Map<UUID, Bookability>`，上限 50，語意與判斷順序必須與單筆版完全相同、不含 404）由 SD-SUPPLY（PRD-019 增補）與 SD-TRUST（PRD-010 併入）下一輪提出需求，本 SD 屆時以修訂加入，並一併要求依賴介面的批次版（`GatekeeperQuery`、`SubscriptionQuery`、月額度計數；`SitterStandingQuery.getAll` 已有）。在批次版核准前，**新程式**不得自行組合判斷（PRD-019 BR-5、PRD-010 BR-11 要求與預約頁同一判斷）；已部署的兩份近似判斷（SD-SUPPLY §2.5 轉介四條件、§8.4 保母清單只看 `findVisibleIds`）在 `evaluateAll` 上線前保留，但不得擴充（審查第 3 輪 O-10、跨 SD Z4）。依賴介面批次版的提供者（下一輪本 SD 修訂時寫入介面表）：`GatekeeperQuery` 批次版 → SD-IDENTITY（未撰寫前以 Transitional 實作放在本 SD `application/port/transitional`，比照 `TransitionalRegularListQuery`）；`SubscriptionQuery` 批次版 → SD-BILLING（未撰寫前同上，Transitional 放本 SD）；月額度計數 → 本 SD；`SitterStandingQuery.getAll` → SD-TRUST（已有）。三方待辦登記於 `00-SD-PLAN.md` §0 跨 SD 待辦。

#### 2.4.2 其他 SD 實作、本 SD 呼叫

| 實作 SD | 介面 / 方法 | 參數 | 回傳 | 傳播 | 例外 |
|--------|------------|------|------|------|------|
| SD-FULFILL | `VisitCommandService.createVisits` | `LockedOrder order`、`List<VisitSpec> specs`（`orderItemId`、`planId`、`planTitle`、`serviceDate`、`sequenceInDay` 1–3） | `List<UUID>` 新行程 id（狀態 `PENDING`）；`planTitle` 寫入 `visits.booking_plan_title`；不寫 `scheduled_at`（SD-FULFILL 刪除該欄，CQ-23 由 SD-FULFILL 決定） | `MANDATORY` | 無業務例外 |
| SD-FULFILL | `VisitCommandService.cancelPendingVisits` | `LockedOrder order`、`OffsetDateTime now` | `List<UUID>` 被取消的行程 | `MANDATORY` | 無 |
| SD-FULFILL | `VisitCommandService.cancelVisits` | `LockedOrder order`、`Set<UUID> visitIds`、`OffsetDateTime now` | 無 | `MANDATORY` | `VisitNotPendingException(Set<UUID> visitIds)`：任一非 `PENDING`，整批不改；本 SD 轉為 409 `VISIT_ALREADY_STARTED`（payload `visitIds`） |
| SD-FULFILL | `VisitCommandService.closeZombieVisits` | `LockedOrder order`、`OffsetDateTime now`、`Duration zombieAfter` | `List<UUID>` 被關閉的行程（`CLOSED_BY_SYSTEM`，寫 `closed_at`）；**殭屍關閉通知由 SD-FULFILL 在本方法內同交易 `enqueue()`**（每方 1 則，列出本批日期；類型代碼由 SD-FULFILL 定義，PRD-008 BR-11），本 SD 不發送 | `MANDATORY` | 無 |
| SD-FULFILL | `VisitQueryService.listVisits` | `UUID orderId` | `List<VisitView>`（`visitId`、`orderItemId`、`planId`、`serviceDate`、`status`、`completedAt`（對應 `visits.completed_at`）、`closedAt`、`careLogSubmitted`） | `SUPPORTS` | 無 |
| SD-FULFILL | `VisitQueryService.effectiveServiceDateRanges` | `Collection<UUID> orderIds` | `Map<UUID, ServiceDateRange>`（`first`、`last` = 各訂單有效行程（`status ≠ CANCELLED`）的首末日；無有效行程的訂單不在 Map 內）；一次 `GROUP BY` 查詢，不逐筆呼叫 `listVisits`。**只供本 SD `ServicePeriodResolver` 呼叫**（E3 / E4 / E30 批次；以 `OrderAggregateArchTest` 強制，§10.3，R8-5），無有效行程時的 fallback（原預約首末日，PRD-009 BR-27）由 `ServicePeriodResolver` 以本 SD 的 `order_items` 補，不放進 SD-FULFILL（`order_items` 屬本 SD；2027-01-01，M41） | `SUPPORTS` | 無 |
| SD-FULFILL | `VisitQueryService.findOrderIdsWithZombieVisits` | `LocalDate maxServiceDate`（= `(now − VISIT_ZOMBIE_HOURS)` 換算 Asia/Taipei 的日期）、`Set<OrderStatus> orderStatuses`（本 SD 傳 `CONFIRMED` / `IN_PROGRESS` / `DISPUTED`）、`int limit`、`CronScope scope`（帶 `orderId` 時只查該訂單；自動觸發時排除 owner / sitter 為 `@e2e-journey.test` 的訂單；定義見 SD-FULFILL §2.3.3） | `List<UUID>` 訂單 id；實作以**唯讀 JOIN `orders`** 過濾狀態，這是「排程候選唯讀 JOIN」的表擁有權例外（CQ-22 已決），寫入仍走 Service | `SUPPORTS` | 無 |
| SD-SUPPLY | `PayoutAccountQuery.isConfigured` | `UUID sitterId` | `boolean` | `SUPPORTS` | 無 |
| SD-SUPPLY | `PayoutAccountQuery.getSnapshot` | `UUID sitterId` | `Optional<PayoutAccountSnapshot>`（`bankCode`、`branch`、`accountNumber`、`accountName`；單次讀同一筆紀錄；`toString` 遮罩） | `SUPPORTS`，不取鎖 | 無 |
| SD-SUPPLY | `ServicePlanQuery.findForBooking` | `UUID sitterId`、`Set<UUID> planIds` | `List<PlanView>`（`planId`、`sitterId`、`title`、`unitPrice`、`active`、`deleted`、`bookableFrom`、`bookableTo`、`petTypes`） | `SUPPORTS` | 無 |
| SD-SUPPLY | `SitterQuestionQuery.listActive` | `UUID sitterId` | `List<QuestionView>`（`questionId`、`text`、`type`、`options`、`required`、`sortOrder`） | `SUPPORTS` | 無 |
| SD-SUPPLY | `PublicProfileQuery.sitterExists` | `UUID sitterId` | `boolean`（委派 SD-IDENTITY `SitterAccountQuery.isActiveSitter`：帳號存在、未註銷、有 SITTER profile） | `SUPPORTS` | 無（E1 / E31 據此回 404） |
| SD-SUPPLY | `PublicProfileQuery.isVisible` | `UUID sitterId` | `boolean`（`sitter_public_profiles` 有列且 `visibility='PUBLIC'`；無列 → false） | `SUPPORTS` | 無 |
| SD-SUPPLY | `PublicProfileQuery.findDisplayName` / `findDisplayNames` | `UUID sitterId` / `Set<UUID>`（≤ 200） | `Optional<String>` / `Map<UUID, String>`：只回公開檔案顯示名稱（不含帳號名稱退回；需完整退回者用 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`，SD-SUPPLY DN-1） | `SUPPORTS` | 超過 200 拋 `IllegalStateException`（程式錯誤 → 500） |
| SD-SUPPLY | `PublicProfileQuery.findVisibleIds` | `Set<UUID>`（≤ 200） | `Set<UUID>`（其中 `PUBLIC` 者；一次查詢） | `SUPPORTS` | 同上 |
| SD-SUPPLY | `PublicProfileQuery.findCards` | `Set<UUID>`（≤ 200） | `Map<UUID, ProfileCard>`（`displayName`、`avatarUrl`，皆可缺；一次查詢） | `SUPPORTS` | 同上 |
| SD-SUPPLY | `FavoriteSitterService.addIfAbsent` | `UUID ownerId`、`UUID sitterId` | `boolean`（是否新增；已存在或已達 50 位上限回 false） | `REQUIRED`（由本 SD 協調者在主交易 commit 後另開短交易呼叫） | 任何例外由本 SD 吞掉只記 log |
| SD-NOTIFY | `NotificationService.enqueue` | `NotificationCommand`（SD-NOTIFY §2.4.1：`recipientUserId`、`recipientRole` OWNER / SITTER、`subjectUserId`（訂單另一方）、`type`（§7.2 類型代碼）、`category`（`ORDER_AFFAIR`）、`mandatory`、`relatedOrderId`（供 §10.4 `inspect` 依訂單查詢；非空時 `subjectUserId` 必須非空）、`linkPath`、`params`（`NotificationParams`）） | `UUID` notification id | `MANDATORY` | 無業務例外；DB 例外使主交易回滾 |
| SD-BILLING | `SubscriptionQuery.current` | `UUID sitterId` | `SubscriptionStatus`（`tier`、`locked`：訂閱逾期或停權）；過渡實作 `TransitionalSubscriptionQuery` 的停權來源改為 `SitterStandingQuery.get(sitterId).suspended()`（不再讀 `profiles.kyc_status`，SD-TRUST §8.5 M6） | `SUPPORTS` | 無 |
| SD-TRUST | `SitterStandingQuery.get` | `UUID sitterId` | `SitterStanding`：`kycStatus`（五值原值 `UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED` / `SUSPENDED`）、`suspended`（= `kycStatus == SUSPENDED`）、方法 `kycPassed()`（= `VERIFIED` 或 `SUSPENDED`）；`kyc_standings` 無列 → `UNVERIFIED`。語意以 SD-TRUST §2.3.1 為準 | `SUPPORTS` | 無 |
| SD-IDENTITY | `GatekeeperQuery.evaluate` | `UUID sitterId`、`UUID viewerId`（匿名為 null）、`PlanTier tier` | `GatekeeperResult`（`globallyBlocked`、`hiddenPlanIds`）；名單依 PRD-005 BR-6 / BR-7 只在對應等級生效。SD-IDENTITY 把門禁改存正規化 Email（PRD-001 BR-14、BR-31）後**簽名不變**：實作內以 `viewerId` 取帳號**當下**正規化 Email 比對（PRD-001 BR-14），本 SD 不傳 Email；回傳語意不變 | `SUPPORTS` | 無 |
| SD-IDENTITY | `RegularListQuery.isListed`（2026-12-20 新增；**待 SD-IDENTITY 實作**，介面由本 SD 提出，SD-IDENTITY 撰寫時可改名但須保留語意。介面放 `application/port/RegularListQuery`（比照 `GatekeeperQuery`）；SD-IDENTITY 正式實作放在自己的套件並實作此 port，本 SD 只依賴 port） | `UUID sitterId`、`UUID ownerUserId`（皆非 null；本 SD 只在呼叫者為 OWNER token 時呼叫） | `boolean`：`ownerUserId` 帳號**當下**的正規化 Email（PRD-001 BR-14，與 PRD-000 同一正規化函式）在 `sitterId` 的熟客名單（保母登錄）上 → true；帳號不存在、已註銷、無 Email → false。不看保母方案等級、鎖定、停權、門禁（PRD-001 BR-22、BR-25）。對帳號 Email 套用與 PRD-000 / SD-GLOBAL-SPEC §2.7 同一個正規化函式後，比對名單的 `target_email`（走名單的 `(sitter_id, target_email)` 唯一索引）；**不假設 `users.email` 已正規化**（現有 migration 無 `lower(email)` 唯一索引），實際做法（SQL `lower(trim())` 或先回填正規化）由 SD-IDENTITY 決定。不回傳 Email、不寫任何資料 | `SUPPORTS`（readOnly） | 無業務例外；DB 例外照常往外拋使主交易回滾（500） |
| SD-CARE | `PetQuery.findForBooking` | `Set<UUID> petIds` | `List<PetView>`（`petId`、`ownerId`、`deleted`、`type`） | `SUPPORTS` | 無 |

- **`ServicePeriodResolver`（本 SD，`application/service/order`；2027-01-01 新增，M41）**：E2 / E3 / E4 / E27 / E30 的 `firstServiceDate` / `lastServiceDate` 唯一計算處（PRD-009 BR-27；規則見 §6.3「服務期間口徑」）。兩個方法：(a) 單筆：輸入該訂單的 `Order`、已讀出的有效行程（`VisitView` 過濾 `effective`）與已讀出的 `order_items`，不另查 DB（E2 / E27 的 `build` 已有這兩份資料）；(b) 批次：輸入一頁 / 一個月的 `Order` 集合（E30 選做：先排除已收淨額 0 的 `CANCELLED`（不列出者）再送 resolver，省去這些訂單的 BOOKING 補查；不影響正確性與 SQL 條數，R8-8），先呼叫 `VisitQueryService.effectiveServiceDateRanges`（1 次查詢），只對不在 Map 內的訂單以 `OrderItemRepository.findByOrderIdInAndSource(ids, BOOKING)`（新增的衍生查詢，1 次；缺者為空集合時不查）補原預約首末日，回 `Map<UUID, ServiceDateRange>`，每筆必有值。E3 / E4 的 `cards` 不再為服務期間讀全部 `order_items`（現況 `findByOrderIdIn` 只為 `lastServiceDate` fallback 使用，改由 resolver 只讀缺者的 BOOKING 列），整頁 SQL 數仍為常數。
- `PlanPolicy`（本 SD，`application/service/order`）：包裝 `SubscriptionQuery`，提供 `requireAdjustmentAllowed(sitterId)`（FREE / BASIC 或鎖定 → `OrderException(PLAN_REQUIRED)`）、`modificationPricingMode(sitterId)`（`SYSTEM_ONLY` / `CUSTOM_ALLOWED`）、`requireNotLocked(sitterId)`（→ `SUBSCRIPTION_LOCKED`）、`quotaLimit(sitterId)`。只在判斷順序第 13 步（或業務規則步驟中需要的位置）由 Service 呼叫。
- **`RegularListQuery` 過渡實作與上線閘門（PRD-001 BR-30、CQ-27）**：SD-IDENTITY 實作上線前，本 SD 註冊過渡實作 `TransitionalRegularListQuery`（`application/port/transitional`），**一律回 false**（不在名單），不讀任何表；因此本 SD 的免填修改可早於 SD-IDENTITY 部署，`SITTER_LISTED` 在那之前不會被寫入、E31 / E2 / E5 不會出現該值。SD-IDENTITY 以正式實作取代過渡 bean（刪除過渡類別，不並存兩個 bean），且正式實作、熟客名單 API、PRD-001 BR-29 遷移在同一次部署上線；免填效果自該次部署起生效。不使用設定開關（§11.4）。
- `BookingRules`（本 SD）讀 KYC 一律用 `SitterStanding.kycPassed()`（原過渡版 `verified()` 改名，語意相同：`VERIFIED` 或 `SUSPENDED`）判斷 `NOT_VERIFIED`、用 `suspended()` 判斷停權；**不得**比對字串 `"VERIFIED"`（五值語意下會把停權保母誤判為未認證，SD-TRUST §2.3.1）。

---

## 3. 狀態機

### 3.1 訂單主狀態（O1–O17）

權威定義在 baseline §3.1–§3.2；本節只補「由哪個端點 / 排程觸發、取什麼鎖、不符時由哪個例外拋出」。

```mermaid
stateDiagram-v2
    direction LR
    [*] --> PENDING: O1 E1
    PENDING --> PENDING_PAYMENT: O2 E6
    PENDING --> CANCELLED: O3 E7 / E8、O4 C1
    PENDING_PAYMENT --> CONFIRMED: O5 E14
    PENDING_PAYMENT --> CANCELLED: O6 E8、O7 E9、O8 C3、O16 E16
    CONFIRMED --> IN_PROGRESS: O9 SD-FULFILL 開始行程 / C7
    CONFIRMED --> CANCELLED: O10 隨 E14 / E23 / C6
    CONFIRMED --> DISPUTED: O14 E24
    IN_PROGRESS --> COMPLETED: O11 E25、O12 C8
    IN_PROGRESS --> DISPUTED: O13 E26、O14 E24
    DISPUTED --> COMPLETED: O15 E29
    DISPUTED --> CANCELLED: O17 E29
    COMPLETED --> [*]
    CANCELLED --> [*]
```

#### 3.1.1 轉移表

例外類別（`application/exception/`）：`OrderException`（帶 `OrderErrorCode`，`GlobalExceptionHandler` 依 code 對映 HTTP 狀態與 payload）、`OrderBusyException`（409 `ORDER_BUSY` + `Retry-After: 1`）、`IdempotencyException`（422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS`）、`StorageUnavailableException`（503 `STORAGE_UNAVAILABLE`）。角色不符由 `@PreAuthorize` 擋下後 `GlobalExceptionHandler` 回 403 `ROLE_MISMATCH`；非當事人由 Service 拋 `OrderException(FORBIDDEN)` → 403 `FORBIDDEN`（§6.1）。下表「不符時」只列狀態 / 業務類錯誤碼，401 / 403 / 404 / 400 / 冪等類各端點共通，依 baseline §3.7 判斷順序。

| # | 轉移 | 觸發 | 鎖 | 同交易附帶 | 不符時（依判斷順序） |
|---|------|------|----|-----------|---------------------|
| O1 | → `PENDING` | E1（OWNER） | 無訂單業務鎖（新建；不做容量 / 檔期鎖）；冪等認領防重；交易 B 計數同一對的 `PENDING`（NFR-003 CQ-43，不加鎖，§11.4）；新訂單 flush 後對自己這列取鎖，只為取得 `createVisits` 要求的 `LockedOrder`（他人不可見，無競爭） | 建 `order_items`、`order_item_pets`、`order_answers`（需填時）；SD-FULFILL `createVisits`；`review_expires_at`、`first_service_date`；`ORDER_CREATED`；enqueue 保母「新預約申請」；commit 後我的最愛 | 422 `SELF_BOOKING_NOT_ALLOWED` → 403 `SITTER_NOT_BOOKABLE` → 422 `MONTHLY_QUOTA_REACHED` → 422 `PENDING_ORDER_LIMIT_REACHED`（NFR-003 CQ-43、PRD-005 BR-26）→ 422 `PLAN_NOT_BOOKABLE` → 422 `INVALID_VISIT_DATE` → 409 `QUESTIONNAIRE_CHANGED` / 400（問卷長度）→ 400（`baseAmount` 上限）→ 409 `PRICE_CHANGED` → 403 `SUBSCRIPTION_LOCKED`（PRD-005 §4.4 步驟 3.8–3.9） |
| O2 | `PENDING → PENDING_PAYMENT` | E6（SITTER） | 訂單鎖 | 寫金額欄與 `quoted_at`；`order_plan_snapshots`、`order_snapshots`；建 INITIAL payment（`due_at`、`escalate_at`、`remind_at`、加密快照）；`ORDER_QUOTED`；enqueue 飼主報價通知（`quoted_at ≥ 首日 − 48h` 時併提醒、`mandatory`） | 409 `ORDER_STATE_CONFLICT` → 409 `DEADLINE_PASSED`（`REVIEW_EXPIRES_AT`）→ 409 `FIRST_VISIT_DATE_PASSED` → 422 `MONTHLY_QUOTA_REACHED` → 422 `PAYOUT_ACCOUNT_REQUIRED` → 409 `PRICE_CHANGED` → 422 `INVALID_QUOTE_AMOUNT` / 400 `totalAmount` → 403 `PLAN_REQUIRED` → 403 `SUBSCRIPTION_LOCKED`（PRD-006 §4.3） |
| O3 | `PENDING → CANCELLED` | E7（SITTER，原因必填）/ E8（OWNER，原因選填） | 訂單鎖 | 取消共同附帶動作（§3.1.2）；`ORDER_REJECTED` / `ORDER_WITHDRAWN`；enqueue 雙方 | 409 `ORDER_STATE_CONFLICT`（E8 另含 `expectedStatus` 不符）；不檢查 `review_expires_at`（CQ-61） |
| O4 | `PENDING → CANCELLED` | C1（SYSTEM） | 排程鎖 | 取消共同附帶動作；`cancel_reason_code=REVIEW_EXPIRED`；`ORDER_REVIEW_EXPIRED`；enqueue 雙方 | 鎖後重驗不符 → 略過（`skipped`） |
| O5 | `PENDING_PAYMENT → CONFIRMED` | E14（SITTER 確認 INITIAL） | 訂單鎖 | P2 / S2；`confirmed_at`（即月額度 +1）；OPEN 的 `INITIAL_PAYMENT_UNVERIFIED` 待辦 → RESOLVED（`SITTER_VERIFIED`）；`PAYMENT_VERIFIED`；enqueue 雙方「訂單啟動成功」；不檢查日期 | 409 `ORDER_STATE_CONFLICT`（`DISPUTED` 不會發生於此狀態，保留防線）→ 409 `PAYMENT_STATE_CONFLICT`（非 `SUBMITTED` / `submissionId` 不符 / `ADMIN_ADJUSTMENT`） |
| O6 | `PENDING_PAYMENT → CANCELLED` | E8（OWNER） | 訂單鎖 | 取消共同附帶動作（INITIAL `UNPAID → VOID`）；`ORDER_WITHDRAWN` | 409 `ORDER_STATE_CONFLICT` → 409 `PAYMENT_ALREADY_SUBMITTED`；不檢查 `due_at` |
| O7 | `PENDING_PAYMENT → CANCELLED` | E9（SITTER，原因必填） | 訂單鎖 | 同 O6；`ORDER_CANCELLED_BY_SITTER` | 同 O6 |
| O8 | `PENDING_PAYMENT → CANCELLED` | C3（SYSTEM） | 排程鎖 | 取消共同附帶動作；`cancel_reason_code=PAYMENT_EXPIRED`；`PAYMENT_EXPIRED`；enqueue 雙方（`mandatory`） | 重驗（`UNPAID` 且 `now ≥ due_at`）不符 → 略過 |
| O16 | `PENDING_PAYMENT → CANCELLED` | E16（ADMIN，原因 1–200 字） | 鎖前授權（payment 為 INITIAL 且有 OPEN 待辦，否則 403 `FORBIDDEN`）；訂單鎖後重驗 | payment `SUBMITTED → VOID`（submission 維持 `SUBMITTED`）；取消共同附帶動作；待辦 RESOLVED（`ADMIN_VOIDED`）；`PAYMENT_VOIDED_BY_ADMIN`；enqueue 雙方（`mandatory`） | 403 `FORBIDDEN`（鎖前）→ 409 `PAYMENT_STATE_CONFLICT`（鎖後重驗失敗） |
| O9 | `CONFIRMED → IN_PROGRESS` | SD-FULFILL 開始行程 / C7 殭屍清理 → `onVisitLeftPending` | 訂單鎖（由 SD-FULFILL 或 C7 取得） | `ORDER_STARTED`（payload 帶觸發行程與 cause）；因變更而 `CANCELLED` 不觸發 | 不適用（訂單非 `CONFIRMED` 時只更新行程） |
| O10 | `CONFIRMED → CANCELLED` | 隨 E23（差額 0）/ E14（T7、T10）/ C6（補款逾時且不需系統退款） | 沿用觸發者已持有的訂單鎖 | 取消共同附帶動作；`cancelled_by=SYSTEM`、`cancel_reason_code=MODIFICATION`；另寫一列 `ORDER_CANCELLED_BY_MODIFICATION`（payload `modificationId`、`initiatedBy`）；enqueue 雙方 | 不適用（條件不成立即維持 `CONFIRMED`） |
| O11 | `IN_PROGRESS → COMPLETED` | E25（OWNER） | 訂單鎖 | `completed_by=OWNER`、`completed_at`；`ORDER_COMPLETED` | 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_IN_PROGRESS` → 409 `VISITS_NOT_FINISHED`（CQ-6 已決） |
| O12 | `IN_PROGRESS → COMPLETED` | C8（SYSTEM） | 排程鎖 | `completed_by=SYSTEM`；`ORDER_COMPLETED` | 重驗不符 → 略過 |
| O13 | `IN_PROGRESS → DISPUTED` | E26（OWNER） | 訂單鎖 | `disputed_at`；建 `SERVICE_DISPUTE` 待辦（CQ-5 已決）；`SERVICE_DISPUTE_OPENED` | 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_IN_PROGRESS` → 409 `VISITS_NOT_FINISHED` → 409 `DEADLINE_PASSED`（`deadline=DISPUTE_WINDOW_ENDS_AT`） |
| O14 | `CONFIRMED` / `IN_PROGRESS → DISPUTED` | E24（OWNER / SITTER，說明 1–500 字） | 訂單鎖 | `disputed_at`；建 `MODIFICATION_PAYMENT_DISPUTE` 待辦（`payment_id` = 退款或補款 payment）；`PAYMENT_DISPUTE_OPENED`（payload 含說明）；enqueue 另一方；不通知 ADMIN | 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_STATE_CONFLICT`（無 `AWAITING_*`）→ 409 `PAYMENT_STATE_CONFLICT`（補款非 `SUBMITTED`；未滿 72h 帶 `disputeAvailableAt`） |
| O15 | `DISPUTED → COMPLETED` | E29（ADMIN） | 訂單鎖 | 剩餘 `PENDING` 行程取消；未結束變更 → `REJECTED` + `ended_at`；`UNPAID` payment → `VOID`；`SUBMITTED` 退款依 `exported` → `VOID`（+ 等額 `ADMIN_ADJUSTMENT`）；`SUBMITTED` 補款 → `VOID`；可登記一筆手動 `ADMIN_ADJUSTMENT`（≤ 已收淨額，附依據）；所有 OPEN 待辦 RESOLVED（`ADMIN_MEDIATED`）；`completed_by=ADMIN`；`ORDER_MEDIATED` | 409 `ORDER_STATE_CONFLICT` → 409 `VISITS_NOT_FINISHED`（有 `IN_PROGRESS` 行程，CQ-7 已決）→ 400（`SUBMITTED` 退款未標 `exported`）→ 422 `INVALID_ADJUSTMENT_AMOUNT`（CQ-7 已決） |
| O17 | `DISPUTED → CANCELLED` | E29（ADMIN） | 訂單鎖 | 同 O15；`cancelled_by=ADMIN`、`cancel_reason_code=ADMIN_MEDIATED` | 同 O15 |

- **O15 / O17 的終態由系統判斷**（baseline O15 / O17、baseline CQ-57）：有任何 `DONE` / `CLOSED_BY_SYSTEM` 行程 → O15，否則 O17；E29 不收「要結成哪個狀態」的參數。
- **期限以時間判斷**（CQ-46）：需要期限的操作在鎖後以 `now`（注入的 `Clock`）比對；上傳憑證以伺服器收到請求的 `receivedAt` 比對（PRD-007 BR-12）。取消類操作（O3、O6、O7）不檢查期限（CQ-61）。
- **`DISPUTED` 凍結**（CQ-48）：所有 payment / 變更的使用者端點在判斷順序第 8 步回 409 `ORDER_STATE_CONFLICT`；排程候選查詢排除 `DISPUTED`，鎖後重驗亦排除（防線）。

#### 3.1.2 取消的共同附帶動作（baseline §3.2、CQ-65）

`OrderCancellationApplier.apply(order, cancelledBy, reasonCode, reason)`（`MANDATORY`，須持有訂單鎖）：

1. 訂單 → `CANCELLED`，寫 `cancelled_by`、`cancelled_at`、`cancel_reason_code`、`cancel_reason`。
2. 該訂單所有 `UNPAID` / `SUBMITTED` payment → `VOID`（`void_reason_code` 記取消來源）；submission 不改（PRD-007 BR-24）。
3. 呼叫 SD-FULFILL `cancelPendingVisits(orderId)`。
4. 不寫 `order_logs`（由呼叫端的轉移寫一列，payload `transitions[]` 列出上述附帶轉移）。

#### 3.1.3 `completion_basis_at` 維護

- 定義引用 baseline §5（CQ-17、CQ-40、CQ-69）。`CompletionBasisCalculator` 依有效行程與最後一筆 `SETTLED` 變更的 `ended_at` 計算。
- **儲存時點**：任何有效行程仍為 `PENDING` / `IN_PROGRESS` 時存 `NULL`（基準尚未成立）；全部有效行程皆 `DONE` / `CLOSED_BY_SYSTEM` 時存計算值。理由：O12 / O13 前置條件本來就要求行程全部結束，`NULL` 讓 C8 的部分索引只掃成立的訂單。
- **重算觸發**（與觸發轉移同交易）：行程轉 `DONE` / `CLOSED_BY_SYSTEM`（`onVisitFinished`）、行程因變更或調解轉 `CANCELLED`、變更 `SETTLED`（含新增行程使基準回到 `NULL`）。拒絕 / 撤回 / 逾時的變更不觸發重算。

### 3.2 付款（`payments`）與憑證（`payment_submissions`）

權威定義在 baseline §3.3；PRD-007 §5 的 P1–P5 / S1–S3。

```mermaid
stateDiagram-v2
    direction LR
    [*] --> UNPAID: O2 / E23 / C6 建立
    [*] --> VERIFIED: E29 建立 ADMIN_ADJUSTMENT
    UNPAID --> SUBMITTED: P1 E11
    SUBMITTED --> VERIFIED: P2 E14
    SUBMITTED --> UNPAID: P3 E15
    UNPAID --> VOID: P4 C3 / C6、取消共同附帶動作、E29
    SUBMITTED --> VOID: P5 E16、E29
    VERIFIED --> [*]
    VOID --> [*]
```

| # | 轉移 | 觸發 | 鎖 | 附帶 | 不符時 |
|---|------|------|----|------|-------|
| 建立 INITIAL | → `UNPAID` | O2（E6） | 訂單鎖 | `due_at`、`escalate_at`、`remind_at`、加密快照 | 由 O2 決定 |
| 建立 SUPPLEMENT | → `UNPAID` | E23 差額 > 0 | 訂單鎖 | `due_at = now + MODIFICATION_TIMEOUT_HOURS`、加密快照 | 由 E23 決定 |
| 建立 MODIFICATION_REFUND | → `UNPAID` | E23 差額 < 0 / C6 系統退款 | 訂單鎖 / 排程鎖 | `due_at = null`、無快照 | 由觸發者決定 |
| 建立 ADMIN_ADJUSTMENT | → `VERIFIED` | E29（手動一筆 / `exported` 補登） | 訂單鎖 | `adjustment_basis`；補登者帶 `source_payment_id` | 由 E29 決定 |
| P1 | `UNPAID → SUBMITTED` | E11（付款方） | 三段式：預檢不取鎖 → GCS → 訂單鎖重驗 | S1 建 submission；`PAYMENT_PROOF_SUBMITTED`；enqueue 收款方 | 403 `FORBIDDEN`（方向）→ 400 → 冪等 → 409 `ORDER_STATE_CONFLICT`（`DISPUTED`）→ 409 `PAYMENT_STATE_CONFLICT`（非 `UNPAID`、`ADMIN_ADJUSTMENT`、鎖後已 `VOID`）→ 409 `DEADLINE_PASSED`（`PAYMENT_DUE_AT`，`receivedAt ≥ due_at`）→ 422 `PROOF_FILE_TYPE_UNSUPPORTED` / `PROOF_FILE_TOO_LARGE`；GCS 失敗 503 `STORAGE_UNAVAILABLE` |
| P2 | `SUBMITTED → VERIFIED` | E14（收款方） | 訂單鎖 | S2；依 `purpose`：INITIAL → O5；SUPPLEMENT → 變更 T7 `SETTLED`；MODIFICATION_REFUND → 變更 T10 `SETTLED`；`SETTLED` 後檢查 O10；`PAYMENT_VERIFIED` | 403 `FORBIDDEN`（方向；ADMIN → `ROLE_MISMATCH`）→ 409 `ORDER_STATE_CONFLICT` → 409 `PAYMENT_STATE_CONFLICT` |
| P3 | `SUBMITTED → UNPAID` | E15（CHARGE 收款方，原因 1–200 字） | 訂單鎖 | S3；OPEN 的 INITIAL 待辦 → RESOLVED（`SITTER_REJECTED`）；`PAYMENT_REJECTED`；enqueue 付款方（`mandatory`）；不給寬限 | 403 `FORBIDDEN`（REFUND 不可駁回，先於凍結）→ 400 → 409 `ORDER_STATE_CONFLICT` → 409 `PAYMENT_STATE_CONFLICT` |
| P4 | `UNPAID → VOID` | C3（INITIAL）/ C6（SUPPLEMENT）/ 取消共同附帶動作 / E29 | 排程鎖 / 訂單鎖 | `voided_at`、`void_reason_code` | 排程重驗不符 → 略過 |
| P5 | `SUBMITTED → VOID` | E16（O16，INITIAL）/ E29（O15 / O17） | 訂單鎖 | submission 維持 `SUBMITTED`（畫面標「已作廢」） | 見 O16 / O15 |
| A1 | 待辦 → `OPEN` | C4（`now ≥ escalate_at` 且 INITIAL `SUBMITTED`） | 排程鎖 | `escalated_at`；`PAYMENT_ESCALATED`；enqueue 雙方 | `ux_admin_tasks_open` 保證不重建；重驗不符略過 |

- submission 狀態：`SUBMITTED` / `ACCEPTED` / `REJECTED`；同一 payment 同時最多一筆 `SUBMITTED`（`ux_submissions_open`）。
- `method=ADMIN_ADJUSTMENT` 的 payment 對任何當事人寫入一律 409 `PAYMENT_STATE_CONFLICT`（狀態檢查先於方向檢查，PRD-007 §3）。
- `ONLINE`（SD-BILLING）同實體，金流回呼 `UNPAID → VERIFIED`，不在本階段範圍。

### 3.3 變更請求（`modification_requests`）

權威定義在 baseline §3.4；PRD-016 T1–T6、PRD-023 T1–T11、PRD-024 T2。

```mermaid
stateDiagram-v2
    direction LR
    [*] --> REQUESTED: E17 OWNER
    [*] --> QUOTED: E17 SITTER
    [*] --> AWAITING_REFUND: C6 SYSTEM
    REQUESTED --> QUOTED: E20
    REQUESTED --> REJECTED: E21 SITTER
    QUOTED --> REJECTED: E21 OWNER
    REQUESTED --> WITHDRAWN: E22
    QUOTED --> WITHDRAWN: E22
    REQUESTED --> EXPIRED: C5
    QUOTED --> EXPIRED: C5
    QUOTED --> SETTLED: E23 差額 0
    QUOTED --> AWAITING_SUPPLEMENT: E23 差額大於 0
    QUOTED --> AWAITING_REFUND: E23 差額小於 0
    AWAITING_SUPPLEMENT --> SETTLED: E14 補款確認
    AWAITING_SUPPLEMENT --> EXPIRED: C6
    AWAITING_REFUND --> SETTLED: E14 退款確認
    AWAITING_SUPPLEMENT --> REJECTED: E29
    AWAITING_REFUND --> REJECTED: E29
    SETTLED --> [*]
    REJECTED --> [*]
    WITHDRAWN --> [*]
    EXPIRED --> [*]
```

| # | 轉移 | 觸發 | 鎖 | 附帶 | 不符時（依 PRD-016 BR-28） |
|---|------|------|----|------|---------------------------|
| T1 | → `REQUESTED` | E17（OWNER） | 訂單鎖 | `expires_at = now + 72h`；`MODIFICATION_REQUESTED`；enqueue SITTER | 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_IN_PROGRESS` → `MODIFICATION_NOT_ALLOWED` → 409 `VISIT_ALREADY_STARTED` → 422 `INVALID_VISIT_DATE` / `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` |
| T2 | → `QUOTED` | E17（SITTER） | 訂單鎖 | 計價（`PlanPolicy.modificationPricing`，鎖定時依 FREE）；`quoted_net_paid`、`quoted_diff`；`MODIFICATION_PROPOSED`；enqueue OWNER | 同 T1；422 `INVALID_MODIFICATION_AMOUNT`；403 `PLAN_REQUIRED` |
| T3 | `REQUESTED → QUOTED` | E20（SITTER） | 訂單鎖 | `expires_at` 重設；`MODIFICATION_QUOTED`；enqueue OWNER | 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT` → `DEADLINE_PASSED`（`MODIFICATION_EXPIRES_AT`）→ `VISIT_ALREADY_STARTED` → 422 `INVALID_VISIT_DATE` / `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` / `INVALID_MODIFICATION_AMOUNT` → 403 `PLAN_REQUIRED` |
| T4（SITTER） | `REQUESTED → REJECTED` | E21（SITTER，原因 1–200 字） | 訂單鎖 | `ended_at`、`reject_reason`；`MODIFICATION_REJECTED`；enqueue OWNER（含原因） | 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT`（含 SITTER 對 `QUOTED` 呼叫）→ `DEADLINE_PASSED` |
| T4（OWNER） | `QUOTED → REJECTED` | E21（OWNER） | 訂單鎖 | `ended_at`；`MODIFICATION_REJECTED`；enqueue SITTER | 同上 |
| T5 | `REQUESTED` / `QUOTED → WITHDRAWN` | E22（發起者） | 訂單鎖 | `ended_at`；`MODIFICATION_WITHDRAWN`；enqueue 對方 | 403 `FORBIDDEN`（非發起者，含 `initiated_by=SYSTEM`，CQ-1 已決）→ 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT` → `DEADLINE_PASSED` |
| T6 | `REQUESTED` / `QUOTED → EXPIRED` | C5 | 排程鎖 | `ended_at`；`MODIFICATION_EXPIRED`；enqueue 雙方 | 重驗不符 → 略過 |
| 同意 | `QUOTED → SETTLED / AWAITING_SUPPLEMENT / AWAITING_REFUND` | E23（OWNER） | 訂單鎖 | 減少目標 → SD-FULFILL `cancelVisits`（不觸發 O9）；重算已收淨額寫 `agreed_net_paid` / `agreed_diff`；差額 0 → `SETTLED`（建 MODIFICATION `order_items` 與行程、`total_amount = new_total_amount`、重算 `completion_basis_at`、檢查 O10）；> 0 → 建 SUPPLEMENT payment；< 0 → 建 MODIFICATION_REFUND payment；`MODIFICATION_ACCEPTED`；不重驗方案 | 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT` → `DEADLINE_PASSED` → `VISIT_ALREADY_STARTED`（整筆不生效） |
| T7 | `AWAITING_SUPPLEMENT → SETTLED` | E14（SUPPLEMENT 確認） | 訂單鎖 | 建新增行程（日期已過仍建）、`total_amount`、`ended_at`、重算基準、檢查 O10 | 見 P2 |
| T8 | `AWAITING_SUPPLEMENT → EXPIRED` | C6 | 排程鎖 | payment VOID；`total_amount = max(0, total_amount − Σ 本變更減少目標的快照單價)`；需要時 T9；不需退款時檢查 O10；`SUPPLEMENT_EXPIRED` | 重驗（payment 仍 `UNPAID` 且 `now ≥ due_at`）不符 → 略過 |
| T9 | → `AWAITING_REFUND`（SYSTEM） | 隨 T8 | 同 T8 | 先結束舊列並 flush，再建新列（避開 `ux_modreq_open_per_order`、`ux_payments_open_per_order`）與退款 payment。SYSTEM 列欄位（PRD-023 BR-9，全部必填以免撞 `ck_modreq_*`）：`type=CHANGE`、`initiated_by=SYSTEM`、`initiated_by_user_id=NULL`、`source_modification_id`=逾時的變更、`reason`=「補款逾期自動退款」、`requested_content=NULL`、`quoted_content`=空內容（無減少 / 新增）、`system_amount = new_total_amount` = 重算後 `total_amount`、`surcharge_amount = discount_amount = 0`、`adjustment_reason=NULL`、`quoted_net_paid = agreed_net_paid` = 建立當下已收淨額、`quoted_diff = agreed_diff = new_total_amount − 已收淨額`（< 0）、`quoted_at = agreed_at` = 建立時間、`expires_at=NULL`、`status=AWAITING_REFUND`；退款 payment `amount = −agreed_diff` | — |
| T10 | `AWAITING_REFUND → SETTLED` | E14（MODIFICATION_REFUND 確認） | 訂單鎖 | 一般變更：建新增行程、`total_amount`；SYSTEM 變更：不改 `total_amount`；`ended_at`；檢查 O10 | 見 P2 |
| 調解 | `AWAITING_* → REJECTED` | E29 | 訂單鎖 | `ended_at`；不推遲基準；不寫 `reject_reason`；讀取端衍生 `endedReason=ADMIN_MEDIATED`（下方「`endedReason` 推導」，PRD-020 BR-19） | 見 O15 |

- **`endedReason` 推導（2026-12-27，PRD-020 §4.6 第 3 點、BR-19）**：狀態機不變，`REJECTED` 不拆新狀態、不加資料表欄位、無遷移。
  - 定義：`endedReason = ADMIN_MEDIATED` 若且唯若 `status = REJECTED` 且 `agreed_at IS NOT NULL`；其他情況為 null（依 §6.1 不輸出，PRD-020 CQ-18）。單一來源：`ModificationRequest` 的唯讀衍生方法（回傳列舉 `ModificationEndedReason`，目前只有 `ADMIN_MEDIATED`），E18 / E19 / E27 組 DTO 時呼叫；Service、Controller、前端不得另寫條件。只讀已載入的欄位，無額外查詢。
  - 等價於 PRD「`REJECTED` 且曾進入 `AWAITING_*`」的理由（依現況程式驗證）：(1) `agreed_at` 只有兩個寫入點——E23 同意（`ModificationService.accept`，同一交易內 `QUOTED` → `SETTLED` / `AWAITING_SUPPLEMENT` / `AWAITING_REFUND`；任一檢查失敗整筆回滾，不會留下有 `agreed_at` 的 `QUOTED`）與 T9 SYSTEM 列建立（`OrderCronItemProcessor`，建立即 `AWAITING_REFUND`，`quoted_at = agreed_at` = 建立時間，見上表 T9）；狀態機沒有回到 `REQUESTED` / `QUOTED` 的轉移，故 `REQUESTED` / `QUOTED` 列的 `agreed_at` 必為 null。(2) 寫入 `REJECTED` 只有兩條路徑——E21（T4，前態只能是 `REQUESTED` / `QUOTED`，`agreed_at` 為 null）與 E29（`AdminOrderService.mediate`）。(3) E29 雖以 `OPEN_STATUSES`（含 `REQUESTED` / `QUOTED`）查詢，但只對 `DISPUTED` 訂單執行，而 `DISPUTED` 訂單的未結束變更只可能是 `AWAITING_*`：O14 要求有 `AWAITING_*`、O13 要求無未結束變更（`MODIFICATION_IN_PROGRESS`）、`DISPUTED` 時 E17 回 `ORDER_STATE_CONFLICT`，且 `ux_modreq_open_per_order` 保證至多一筆。結論：`REJECTED` ∧ `agreed_at` 非 null ⇔ 經 E29 從 `AWAITING_*` 結束；`QUOTED → REJECTED`（飼主拒絕）不可能有 `agreed_at`。
  - `initiated_by = SYSTEM` 不列入條件：SYSTEM 列建立時即寫 `agreed_at`（T9；`OrderCronItemProcessor` `.agreedAt(now)`），條件冗餘；寫進去會讓人誤以為 SYSTEM 列沒有 `agreed_at`。
  - 不以 `order_logs` 判斷（捨棄理由見 §11.4）。
  - 無舊資料例外：`V20261122_01` 已清空 `modification_requests`（同遷移第 0 段 TRUNCATE，baseline CQ-36），現存每一列皆由重建後程式寫入，上述論證適用全部資料。
  - **守住推導的不變式**：`AWAITING_* → REJECTED` 只允許 E29；`agreed_at` 只在離開 `QUOTED`（E23）或建立 SYSTEM 列（T9）時寫入。日後若新增會把 `agreed_at` 非 null 的列改成 `REJECTED` 的轉移（例：非 ADMIN 的拒絕退款），必須同一次修訂本推導（改加 `ended_reason` 欄位），並由 `OrderDetailMediationIntegrationTest` 的對照案（E21 拒絕的 `REJECTED`、`AWAITING_SUPPLEMENT → EXPIRED` 皆不輸出）把關。
- **內容儲存**：OWNER 期望內容存 `requested_content`，SITTER 報價內容存 `quoted_content`（JSONB，結構：減少的行程 id 陣列 + 新增項目陣列〔日期、方案、每日次數、毛孩 id〕）；鎖內以 SD-FULFILL 行程狀態驗證減少目標。
- **計價**：`system_amount = Σ(新內容有效行程的 order_plan_snapshots.unit_price)`；PRO / ULTIMATE 未鎖定可加減（`PlanPolicy`），新總額 0–999,999。
- **有效行程**（PRD-016 BR-12、baseline §3.1 / §3.4）：本訂單非 `CANCELLED` 且不在減少目標內的行程（含 `DONE`、`CLOSED_BY_SYSTEM`、`IN_PROGRESS`、保留的 `PENDING`）+ 新增行程（單價 × 每日次數）。實作以 `VisitView.effective()`（`status != CANCELLED`）判斷，`CLOSED_BY_SYSTEM` 計價。
- **計價與檢查單一來源**（使用者 2026-11-22 決定）：E17 / E20 / E32 / E33 / C6（`removedAmount`）共用 `ModificationPlanner`。`ModificationPlanner.price(content, ctx)` 回傳明細（保留行程逐列單價、新增項目逐列小計）與 `system_amount`，`systemAmount()` 只是取其合計；E17 / E20 在鎖內、E32 / E33 在唯讀交易內呼叫**同一個**檢查序列方法（`ModificationEvaluator.evaluateInitiate` / `evaluateQuote`：G6 伺服器資料檢查 → 409 → 422 → 403 → 計價 → 已收淨額），不得在試算端點另寫公式或檢查；前端不得自行加總單價。

### 3.4 事前問卷（只有 O1 寫入）

| 情境（O1 當下後端判斷，baseline §3.5） | `orders.questionnaire_status` | `orders.questionnaire_exempt_reason` | `order_answers` |
|------|------|------|------|
| 熟客（`ix_orders_owner_sitter_completed` 有列；與下兩列任一同時成立亦此列） | `NOT_REQUIRED` | `REGULAR_OWNER` | 不寫（送來的答案忽略） |
| 非熟客，飼主帳號當下的正規化 Email 在該保母的熟客名單（保母登錄）上（`RegularListQuery.isListed` = true；與無題目同時成立亦此列） | `NOT_REQUIRED` | `SITTER_LISTED` | 不寫（送來的答案忽略） |
| 保母沒有啟用中題目 | `NOT_REQUIRED` | `NO_ACTIVE_QUESTIONS` | 不寫 |
| 其他 | `COMPLETED` | `NULL` | 每題一列：送單當下題目文字、題型、答案（非必填未答存 JSON `null`） |

- **判斷順序與短路**（優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`，baseline §3.5、PRD-005 BR-13、PRD-001 CQ-22）：`BookingRules.questionnaire(ownerId, sitterId)` 依序 (1) `OrderQueryService.isRegularOwner` → true 即回 `REGULAR_OWNER`，不呼叫名單查詢；(2) `RegularListQuery.isListed` → true 即回 `SITTER_LISTED`；(3) `SitterQuestionQuery.listActive` 為空 → `NO_ACTIVE_QUESTIONS`；(4) 其他需填。前兩步成立時不必讀題目（E31 不回 `questions`；E1 不驗答案）。E1 與 E31 共用此方法，兩者結果以各自呼叫當下為準。
- **送單當下判定**（PRD-005 BR-13、PRD-001 CQ-20）：O1 寫入後不再改；名單之後的新增 / 刪除不回頭改既有訂單（含 `PENDING`）的 `questionnaire_status`、`questionnaire_exempt_reason`、`order_answers`。開頁（E31）與送單（E1）之間名單變動：被移出名單 → E1 判定需填、答案缺必填題 → 409 `QUESTIONNAIRE_CHANGED`（payload 帶目前題目，PRD-005 BR-24、EX-25）；前端依 §9.2「409 `QUESTIONNAIRE_CHANGED` 的處理」以 payload 渲染問卷並視為需填（現況前端做不到，§8.4.2 M34）；被加入名單 → E1 判定 `SITTER_LISTED`，送來的答案忽略。不新增錯誤碼。
- **與名單異動同時發生**：名單只在交易 B 讀一次、不加鎖；同時發生的名單新增 / 刪除，以交易 B 讀到的結果為「送單當下」，不重試、不檢查（兩種結果都符合 PRD-001 CQ-20）。實作不得為此加鎖。
- **開頁時在名單上、送單前被移出，且保母當下啟用題目全為非必填**（Q1，已決（使用者 2026-12-20））：依 PRD-005 BR-24 沒有必填題缺答，E1 回 201、`questionnaire_status = COMPLETED`、`questionnaire_exempt_reason = NULL`、答案快照為全部空答案，屬預期行為，不回 409、不改 PRD-005 BR-24。原本 `NO_ACTIVE_QUESTIONS`、開頁後保母新增非必填題的情況同此。
- 熟客名單只決定免填，不參與門禁：E1 判斷順序中 403 `SITTER_NOT_BOOKABLE` 先於問卷判斷，黑名單上的飼主即使在熟客名單上仍被擋（PRD-001 BR-25、PRD-005 AC-3.7 情境 4）。
- O1 之後無任何轉移；`ck_orders_questionnaire` 保證組合合法（§5.1.1 第 1 段，2026-12-20 由 §5.1.1b 加入 `SITTER_LISTED`）。
- 判斷所需的題目定義於 O1 交易內向 SD-SUPPLY 讀取一次，驗證（PRD-005 BR-22、BR-24）與快照使用同一份資料。

### 3.5 ADMIN 待辦（`admin_tasks`）

```mermaid
stateDiagram-v2
    direction LR
    [*] --> OPEN: C4 / E24 / E26
    OPEN --> RESOLVED: E14 / E15 / E16 / E29
    RESOLVED --> [*]
```

| type | 建立 | 關閉（`resolution`） |
|------|------|---------------------|
| `INITIAL_PAYMENT_UNVERIFIED` | C4（A1） | E14 O5（`SITTER_VERIFIED`）；E15 駁回（`SITTER_REJECTED`）；E16 O16（`ADMIN_VOIDED`） |
| `MODIFICATION_PAYMENT_DISPUTE` | E24（O14） | E29（`ADMIN_MEDIATED`） |
| `SERVICE_DISPUTE` | E26（O13，CQ-5 已決） | E29（`ADMIN_MEDIATED`） |

建立與關閉都與觸發轉移同交易（baseline CQ-55）；`(type, order_id) WHERE status='OPEN'` 唯一。ADMIN **唯讀**範圍 = 訂單 `DISPUTED`，或該訂單**曾有任何** `admin_tasks`（不論 OPEN / RESOLVED）（使用者決定 2026-11-22，放寬 baseline §1.2 CQ-18 的「有 OPEN 待辦」，需回寫 baseline）；判斷由 `AdminOrderAccessPolicy` 統一提供給讀取端點 E10、E12、E13、E18、E19、E27，以及 `getOrderContexts` 的 `adminReadable`（SD-FULFILL 的 ADMIN 讀取用同一結果）。**寫入仍限縮**：E16 要求該訂單有 OPEN 的 `INITIAL_PAYMENT_UNVERIFIED` 待辦，E29 要求訂單 `DISPUTED`（各自檢查，不因唯讀範圍放寬而改變）。

- **`planTitles` 以 `planId` 為鍵的前提**：`order_plan_snapshots` 的 PK 是 `(order_id, plan_id)`，同一訂單同一方案只有一個報價快照名稱；變更新增的行程只能選訂單快照內的方案（422 `PLAN_NOT_IN_ORDER`），所以報價後任何行程的 `planId` 都在 map 內；報價前 map 為空，呼叫端改用 `visits.booking_plan_title`。

### 3.6 共用機制落地

#### 3.6.1 訂單鎖入口

| 項目 | 規則 |
|------|------|
| 實作 | `OrderLockService`（§2.3.1）。以 native SQL 執行 `SET LOCAL lock_timeout = '3s'` 與 `SELECT ... FROM orders WHERE id = :id FOR NO KEY UPDATE`，不依賴 JPA `PESSIMISTIC_WRITE` 產生的 SQL |
| 為何 `FOR NO KEY UPDATE` | 子表（payments、submissions、modification_requests、order_logs、visits）INSERT 時的 FK 檢查取 `FOR KEY SHARE`，與之相容，不會因鎖父列而互等 |
| 逾時 / 死結 | `lock_timeout` 對整個交易有效，鎖訂單後的語句也可能逾時；SQLSTATE `55P03`（lock_not_available）與 `40P01`（deadlock_detected），以及 Spring 轉換後的 `CannotAcquireLockException` / `PessimisticLockingFailureException` / `DeadlockLoserDataAccessException`，無論在 `OrderLockService` 內或交易後續語句拋出，一律對映 409 `ORDER_BUSY` + `Retry-After: 1`，冪等紀錄刪除（可重試，baseline §3.6） |
| 鎖後新鮮度 | 鎖成功後若該 `Order` 已受管（例：SD-FULFILL 先讀 visit，`Visit.order` 預設 EAGER 載入），`lockForTransition` 對其 `refresh`；重驗一律用鎖後的值 |
| 鎖順序 | 任何交易先鎖 `orders` 列，之後才讀寫 visits / payments / submissions / 變更 / 待辦列；取得 `orderId` 只能用不加鎖的查詢；鎖後重讀子列再判斷（§2.3.1） |
| 強制 | ArchUnit 測試 `OrderAggregateArchTest`：只有 `application/service/order/**` 可依賴訂單聚合的 Repository（`OrderRepository`、`PaymentRepository`、`PaymentSubmissionRepository`、`ModificationRequestRepository`、`OrderLogRepository`、`AdminTaskRepository` 等）；`IdempotencyRecordRepository` 只准共用冪等套件（`application/common/idempotency/**`）依賴，任何模組都可依賴 `IdempotencyService` 與 `@Idempotent`（SD-GLOBAL-SPEC §2.4）；`VisitCommandService` 的寫入方法只能由 order 套件與 SD-FULFILL 自身（已取鎖後）呼叫 |
| 範圍 | 所有改變訂單主狀態、payment、submission、變更、行程狀態的操作；SD-FULFILL 開始 / 完成行程也必須先呼叫 |
| 排程 | `tryLockForCron` 用 `SKIP LOCKED`，鎖不到計入 `skipped`，不等待 |
| `@Version` | `orders`、`payments`、`payment_submissions`、`modification_requests`、`admin_tasks` 保留 `version` 欄與 `@Version` 作最後防線；不接受客戶端 version；畫面過期以關鍵值比對（`expectedAmount`、`expectedStatus`、`submissionId`，CQ-35）。觸發時回 409 `ORDER_BUSY` + `Retry-After: 1`（baseline §3.7、CQ-2 已決） |
| Transaction Pooler | `SET LOCAL`、`FOR NO KEY UPDATE`、`pg_advisory_xact_lock` 在交易內可用；不使用 session 級 `SET` / `pg_advisory_lock` |
| 不做 | 容量 / 檔期鎖、月額度鎖（月額度只在 O5 隱含 +1，O1 / O2 只讀計數，baseline §2.2） |

#### 3.6.2 冪等（三段式）

**機制本身屬 SD-GLOBAL-SPEC §2.4**（共用套件 `application/common/idempotency`：`@Idempotent`、`IdempotencyBodyCachingFilter`、`IdempotencyInterceptor`、`IdempotencyService`），本節描述本 SD 的使用方式。冪等端點以 controller 方法上的 `@Idempotent` 宣告（不再維護寫死的端點清單）；本 SD 標註者：E1、E6–E9、E11、E14–E17、E20–E26、E29。`IdempotencyService`：`claim`（自行開短交易，傳播 `NEVER`：呼叫端不得已在交易中）、`complete`（`MANDATORY`，在呼叫端的業務交易內執行；**不要求持有訂單鎖**，只比對 `claim_token`）、`fail`（自行開短交易，`NEVER`）。範圍 = （token 使用者, HTTP method + 路由樣板, key），存在 `idempotency_records`（§5.1）。

| 段 | 交易 | 內容 | 佔連線 |
|----|------|------|-------|
| 0 回放查詢 | 唯讀 | `IdempotencyBodyCachingFilter` 在 handler mapping 之前執行、看不到 `@Idempotent`，以 `Content-Length` 判斷，**絕不讀超過上限的串流**：(a) 帶 `Idempotency-Key`、Content-Type 為 JSON、且 `Content-Length` 存在且 ≤ 64 KB → 讀成 byte[] 並包成可重讀 wrapper；(b) `Content-Length` > 64 KB → 不讀、不包裝，只設 request attribute `idempotency.bodyTooLarge`；(c) 無 `Content-Length`（chunked）→ 最多讀 64 KB + 1 位元組，未超過則照 (a)，超過則以「已讀前綴 + 剩餘原串流」的 wrapper 交回（非冪等 handler 仍拿到完整 body）並設同一 attribute。`IdempotencyInterceptor` 確認 handler 有 `@Idempotent` 後：有 `bodyTooLarge` → 400 `VALIDATION_FAILED`；Content-Type 既不是 JSON 也不是 multipart → 400 `VALIDATION_FAILED`，不讀 body；multipart 由 `MultipartFile` 重讀。未帶 header 的請求完全不經處理（SD-GLOBAL-SPEC §2.4）。`IdempotencyInterceptor`（handler 已解析路由樣板、`@PreAuthorize` 之前）計算 hash、以範圍查紀錄：`COMPLETED`、未過期、`request_hash` 相同 → 直接回放第一次的狀態碼與 body（判斷順序第 2 步）。其餘情況不在此回錯 | 1，毫秒級 |
| 1 認領 | 短交易 A | 角色 / 404 / 403 / 400 檢查通過後：產生新的 `claim_token`（UUID），`INSERT ... status='PROCESSING', claim_token=:mine, locked_until=now+30s, expires_at=now+24h ON CONFLICT (user_id, scope, idempotency_key) DO UPDATE ... WHERE 舊列已過期`；衝突時讀既有列：hash 不同 → 422 `IDEMPOTENCY_KEY_REUSED`；`PROCESSING` 且 `locked_until > now` → 409 `IDEMPOTENCY_IN_PROGRESS`；`PROCESSING` 且已過 `locked_until` → 條件式 UPDATE 接手（`SET claim_token=:mine, locked_until=now+30s WHERE id=:id AND status='PROCESSING' AND locked_until <= now`，只有一個請求能接手；**每次認領或接手都換新 token**） | 1，毫秒級 |
| 2 交易外 I/O | 無交易 | 只有 E11：GCS 上傳（物件鍵由認領紀錄 id 決定，`doesNotExist` precondition；接手的重試遇到已存在物件視為已上傳，內容由相同 hash 保證一致） | 0 |
| 3 鎖定寫入 | 交易 B | 訂單鎖 → 重驗狀態 → 業務寫入 → `order_logs` → `enqueue()` → `UPDATE idempotency_records SET status='COMPLETED', response_status, response_body, locked_until=NULL WHERE id=:id AND status='PROCESSING' AND claim_token=:mine`（0 列 → 回滾，表示已被接手，回 409 `IDEMPOTENCY_IN_PROGRESS`）→ commit | 1 |
| 失敗 | 短交易 C | 所有 UPDATE / DELETE 一律加 `WHERE id=:id AND status='PROCESSING' AND claim_token=:mine`，影響 0 列（已被接手或已完成）就不動任何東西。可記錄的業務錯誤（409 / 422，但不含 `ORDER_BUSY`、`IDEMPOTENCY_IN_PROGRESS`）→ 紀錄改 `COMPLETED` 並存錯誤回應；5xx、`ORDER_BUSY`、`STORAGE_UNAVAILABLE` → 刪除紀錄（允許同 key 重試）；409 `IDEMPOTENCY_IN_PROGRESS`（被接手）→ 不記錄、不刪除。commit 結果不明（連線在 commit 時中斷）時同樣只執行帶 token 的 DELETE：若交易 B 其實已提交，紀錄已是 `COMPLETED`，帶 `status='PROCESSING'` 條件的 DELETE 影響 0 列，同 key 重試會回放而不會重做。E11 只有在交易 C 確認「本請求仍持有 token」且 `NOT EXISTS (SELECT 1 FROM payment_submissions WHERE proof_object_key = :key)` 後才刪物件；任一不成立就留給 C10 | 1，毫秒級 |

- **request hash**：SHA-256（路由樣板 + 已解析的路徑變數 + 正規化後的 JSON body；multipart = 各欄位值（依欄位名排序）+ 檔案 SHA-256）。路徑變數必須入 hash，否則同一把 key 用在兩張訂單會互相回放。
- **JSON 正規化**：解析成樹 → 物件 key 依 Unicode 碼位排序 → 數字以十進位字串表示（整數不帶小數點；`1` 與 `1.0` 不同，後者本來就會被 400 擋下）→ 字串保持原樣（不 trim）→ 輸出無空白的緊湊格式；空 body 視為 `{}`。
- **回應 body** 不含簽名網址等時效性資料（E11 回應只含 submission id 與狀態）。
- 段 0 與段 1 分開的理由：判斷順序要求回放在 403 `ROLE_MISMATCH` 之前、`IDEMPOTENCY_KEY_REUSED` 在 400 之後（baseline §3.7）。
- 段 1 獨立成短交易的理由：各端點流程一致（E11 必須在 GCS 上傳前認領）；`ORDER_BUSY` 或 5xx 時交易 B 回滾，仍能在交易 C 以 token 刪紀錄讓客戶端重試；同 key 並行請求在認領時立即得到 409，不必等到取訂單鎖。代價是多一次短交易往返。
- 每個請求同一時間只佔 1 條連線；不使用 `REQUIRES_NEW` 巢狀交易（避免抽樣缺陷 #3）。

```mermaid
sequenceDiagram
    participant FE as 前端
    participant INT as IdempotencyInterceptor
    participant SVC as PaymentSubmissionService
    participant GCS as GCS
    participant DB as PostgreSQL
    FE->>INT: POST submissions（JWT, Idempotency-Key, multipart）
    INT->>DB: 唯讀查 idempotency_records
    alt COMPLETED 且同 hash
        INT-->>FE: 回放第一次結果
    end
    INT->>SVC: 通過（@PreAuthorize 角色）
    SVC->>DB: 唯讀檢查 404 / 403 方向 / 400 欄位
    Note over SVC,DB: 交易 A
    SVC->>DB: INSERT PROCESSING ON CONFLICT（422 / 409 / 接手）
    Note over SVC,DB: commit A
    SVC->>DB: 唯讀預檢 DISPUTED / payment UNPAID / receivedAt 小於 due_at / 檔案
    SVC->>GCS: 上傳私有物件（交易外）
    alt GCS 失敗
        SVC->>DB: 交易 C 刪除紀錄
        SVC-->>FE: 503 STORAGE_UNAVAILABLE
    end
    Note over SVC,DB: 交易 B
    SVC->>DB: SET LOCAL lock_timeout 3s
    SVC->>DB: SELECT orders FOR NO KEY UPDATE
    SVC->>DB: 重驗；INSERT submission；UPDATE payment
    SVC->>DB: INSERT order_logs；enqueue notifications
    SVC->>DB: UPDATE idempotency_records COMPLETED
    Note over SVC,DB: commit B
    SVC-->>FE: 201
    alt 交易 B 失敗
        SVC->>DB: 交易 C（帶 claim_token）記錄錯誤或刪除紀錄
        opt 仍持有 token 且無 submission 引用此物件
            SVC->>GCS: best-effort 刪除物件（否則交給 C10）
        end
    end
```

#### 3.6.3 `order_logs`（同交易稽核）

| 項目 | 規則 |
|------|------|
| 寫入者 | `OrderLogWriter`，傳播 `MANDATORY`，與狀態變更同交易；不得使用 `REQUIRES_NEW`（抽樣缺陷 #2）。舊 `AuditLogService.writeOrderLog` 不再用於訂單。對外提供給 SD-FULFILL 寫行程類 action（§2.3.1、§2.4.1） |
| 粒度 | **一個操作一列**；同一操作造成的附帶轉移（payment VOID、行程取消、待辦關閉、O5 等）列在該列 payload 的 `transitions[]`（PRD-026 §5、PRD-007 AC-2.1 的「一筆紀錄」）。例外（另寫一列）：O10 **一律**另寫一列 `ORDER_CANCELLED_BY_MODIFICATION`（PRD-023 AC-3.3 要求該列帶 `modificationId` / `initiatedBy`，不論觸發者是 OWNER、SITTER 或 C6 的 SYSTEM）；O9 由 C7 觸發時另寫 `ORDER_STARTED`（SYSTEM） |
| 欄位 | `order_id`、`action_type`、`operator_role`（OWNER / SITTER / ADMIN / SYSTEM）、`operator_user_id`（SYSTEM 為 NULL）、`payload`（JSONB）、`created_at` |
| payload 共通 | `transitions[]`（`entity`、`id`、`from`、`to`）、`idempotencyKey`（有則記）；各 action 的專屬欄位見 §7.1 |
| action_type | `ORDER_CREATED`、`ORDER_QUOTED`、`ORDER_REJECTED`、`ORDER_WITHDRAWN`、`ORDER_REVIEW_EXPIRED`、`ORDER_CANCELLED_BY_SITTER`、`PAYMENT_PROOF_SUBMITTED`、`PAYMENT_VERIFIED`、`PAYMENT_REJECTED`、`PAYMENT_EXPIRED`、`PAYMENT_ESCALATED`、`PAYMENT_VOIDED_BY_ADMIN`、`MODIFICATION_REQUESTED`、`MODIFICATION_PROPOSED`、`MODIFICATION_QUOTED`、`MODIFICATION_REJECTED`、`MODIFICATION_WITHDRAWN`、`MODIFICATION_EXPIRED`、`MODIFICATION_ACCEPTED`、`SUPPLEMENT_EXPIRED`、`ORDER_CANCELLED_BY_MODIFICATION`、`ORDER_STARTED`、`VISITS_CLOSED_BY_SYSTEM`、`ORDER_COMPLETED`、`SERVICE_DISPUTE_OPENED`、`PAYMENT_DISPUTE_OPENED`、`ORDER_MEDIATED` |
| 不寫 | 付款提醒（只寫 `reminded_at`，不是轉移）；排程重驗不符而略過者 |
| 失敗語意 | 主交易回滾 → log 一併不存在（整合測試必測） |

#### 3.6.4 Outbox（`notifications`，歸 SD-NOTIFY）

- 轉移交易內呼叫 `NotificationService.enqueue()`（§2.3.3）；本 SD 不直接呼叫 Resend、不註冊 `AFTER_COMMIT` 寄信 listener。
- Email 失敗的補送由 SD-NOTIFY 排程負責；狀態轉移已提交，不回滾（各 PRD「Resend 失敗」例外）。
- 唯一在主交易外的寫入副作用：O1 後的我的最愛 `addIfAbsent`（PRD-005 BR-14），由非交易的協調者在交易 B commit 後另開短交易呼叫（不用 `AFTER_COMMIT` listener，§4.1），失敗只記 log，不重試。

#### 3.6.5 `admin_tasks`

見 §3.5；DDL 見 §5.1。ADMIN 列表 E28 只讀此表（依 `created_at` 由舊到新；`status=OPEN` 走 `ix_admin_tasks_open_list`，`status=RESOLVED` 不另建索引，§11.4）。

#### 3.6.6 GCS 上傳、簽名網址與孤兒檔清除

| 項目 | 規則 |
|------|------|
| 物件鍵 | `payment-proofs/{yyyy-MM-dd}/{orderId}/{paymentId}/{idempotencyRecordId}.{ext}`（日期 = 上傳時 UTC 日期；CHARGE 與 REFUND 共用此前綴，不再寫 `refund-proofs/`） |
| 前綴與 lifecycle | `payment-proofs/` 永久保存，必須排除於任何 GCS lifecycle 規則（SD-GLOBAL-SPEC §4.1）；2026-11-22 唯讀確認 `cat-sitter-media-bucket` 目前沒有任何 lifecycle 規則 |
| 存取 | 私有物件（`uploadPrivate`）；E13 每次授權後產生 V4 簽名網址，TTL 5 分鐘（`app.order.proof-url-ttl=PT5M`），不寫入 DB 與冪等回放 body。簽名 GET 另簽入 `response-content-type={payment_submissions.proof_content_type}`（上傳時以 magic bytes 判定的格式）與 `response-content-disposition=inline`（2026-11-22，NFR-003 U-7、SEC-FILE-3），GCS 回應型別固定為判定格式、不受物件 metadata 影響；呼叫 `MediaStorageService.generateSignedUrl(objectKey, ttl, contentType)`（與 SD-FULFILL §8.2 同一擴充） |
| 檔案驗證 | GCS 前完成：恰好 1 檔、≤ 5 MB（`app.order.proof-max-bytes=5242880`）、以檔頭 magic bytes 判定 JPEG / PNG / WebP（不信任 `Content-Type`）；同時計算 SHA-256 供 hash 與 `proof_sha256` |
| 失敗 | 上傳失敗 → 503 `STORAGE_UNAVAILABLE`、刪冪等紀錄；交易 B 失敗 → 交易 C 確認仍持有 `claim_token` 且無 submission 引用該物件鍵後才 best-effort 刪除，否則（或刪不掉）由 C10 清除 |
| C10 權限 | Cloud Run runner SA（`cat-sitter-runner`）需 `storage.objects.list` 與 `storage.objects.delete`（`payment-proofs/` 前綴）；§8.3 D9 驗證 |
| Mock | 沿用現有 `MediaStorageService` 介面：`@Profile("local")` → `LocalMediaStorageServiceImpl`，其他 profile → GCS 實作；整合測試以 local 實作替身 |
| 孤兒檔清除 | C10（§8.1） |

---

## 4. 流程

> 所有寫入端點共通前段（§3.6.2）：`JwtAuthenticationFilter`（401）→ `IdempotencyInterceptor`（回放）→ `@PreAuthorize`（403 `ROLE_MISMATCH`）。下圖從 Service 開始畫；每張圖標出交易邊界，外部 I/O（GCS）一律在交易外。上傳憑證（E11）的三段式見 §3.6.2。

### 4.1 O1 送出預約（E1）

```mermaid
sequenceDiagram
    participant FE as 前端
    participant ORC as BookingOrchestrator
    participant EXT as 其他模組 Query
    participant FUL as SD-FULFILL
    participant NOT as SD-NOTIFY
    participant SUP as SD-SUPPLY Favorite
    participant DB as PostgreSQL
    FE->>ORC: POST /api/orders（JWT OWNER, Idempotency-Key）
    Note over ORC,DB: 交易 A（短）
    ORC->>EXT: 保母存在？毛孩存在 / 歸屬（404 / 403）
    ORC->>ORC: 格式與數量檢查（400，含缺 key）
    ORC->>DB: INSERT idempotency_records PROCESSING（422 / 409）
    Note over ORC,DB: commit A
    Note over ORC,DB: 交易 B
    ORC->>EXT: KYC / 公開 / 門禁 / 等級 / 方案（唯讀）
    ORC->>DB: COUNT 同一對 PENDING（上限 3，CQ-43，不加鎖）
    ORC->>DB: COUNT confirmed_at 當月（月額度，不鎖）
    Note over ORC,EXT: 以下三步於 E1 判斷順序的問卷步驟（INVALID_VISIT_DATE 之後）才讀取，前面早退的請求不呼叫
    ORC->>DB: 熟客？（isRegularOwner，是則跳過下兩步）
    ORC->>EXT: RegularListQuery.isListed（SD-IDENTITY；過渡實作恆 false）
    ORC->>EXT: 題目 listActive（只在前兩步皆否時）
    ORC->>ORC: 業務規則依序（422 / 403 / 409 / 400），最後 SUBSCRIPTION_LOCKED
    ORC->>DB: INSERT orders、order_items、order_item_pets、order_answers
    ORC->>FUL: createVisits（MANDATORY）
    ORC->>DB: INSERT order_logs ORDER_CREATED
    ORC->>NOT: enqueue 保母 NEW_BOOKING_REQUEST
    ORC->>DB: UPDATE idempotency_records COMPLETED（201 body）
    Note over ORC,DB: commit B
    ORC->>SUP: addIfAbsent（另開短交易，失敗只記 log）
    ORC-->>FE: 201 orderId、baseAmount、reviewExpiresAt
    alt 交易 B 拋 409 / 422 業務錯誤
        Note over ORC,DB: 交易 C：紀錄改 COMPLETED 並存錯誤回應
        ORC-->>FE: 409 / 422
    end
```

- 免填判斷（熟客 → 熟客名單（保母登錄）→ 無題目）的位置與短路規則見 §3.4，讀取時點在 §6.3 E1 判斷順序的問卷步驟（`INVALID_VISIT_DATE` 之後、`QUESTIONNAIRE_CHANGED` 之前；現況 `BookingOrchestrator` 已是此順序）；三個查詢都是交易 B 內的唯讀 `SUPPORTS` 呼叫，不取鎖、不增加連線（同一條交易連線）。
- 我的最愛不在 `AFTER_COMMIT` listener 內做：afterCommit 階段主交易的連線尚未釋放，listener 再開交易會同時佔 2 條連線（抽樣缺陷 #3）。改由非交易的協調者在交易 B 返回後依序呼叫。

### 4.2 O2 報價（E6）

```mermaid
sequenceDiagram
    participant FE as 前端
    participant SVC as QuoteService
    participant EXT as 其他模組 Query
    participant NOT as SD-NOTIFY
    participant DB as PostgreSQL
    FE->>SVC: POST /quote（JWT SITTER, Idempotency-Key, expectedAmount, 調整）
    Note over SVC,DB: 交易 A（短）
    SVC->>DB: 讀訂單（404）、sitter 比對（403）
    SVC->>SVC: 欄位檢查（400）
    SVC->>DB: 認領冪等紀錄（422 / 409）
    Note over SVC,DB: commit A
    Note over SVC,DB: 交易 B
    SVC->>DB: SET LOCAL lock_timeout 3s；SELECT orders FOR NO KEY UPDATE（逾時 ORDER_BUSY）
    SVC->>SVC: PENDING？（409）now 小於 review_expires_at？（409 DEADLINE_PASSED）
    SVC->>SVC: 首日 ≥ 今天（409）；月額度（422）
    SVC->>EXT: PayoutAccountQuery.isConfigured（422）
    SVC->>EXT: 方案當下單價重算（409 PRICE_CHANGED、422 / 400 金額）
    SVC->>EXT: PlanPolicy（403 PLAN_REQUIRED / SUBSCRIPTION_LOCKED）
    SVC->>EXT: PayoutAccountQuery.getSnapshot
    SVC->>DB: UPDATE orders 金額、quoted_at、status
    SVC->>DB: INSERT order_plan_snapshots、order_snapshots
    SVC->>DB: INSERT payments INITIAL（due_at、escalate_at、remind_at、加密快照）
    SVC->>DB: INSERT order_logs ORDER_QUOTED
    SVC->>NOT: enqueue 飼主 QUOTE_SENT（已過提醒點時 mandatory）
    SVC->>DB: 冪等紀錄 COMPLETED
    Note over SVC,DB: commit B
    SVC-->>FE: 200
```

### 4.3 E23 飼主同意變更（三分支）

```mermaid
sequenceDiagram
    participant FE as 前端
    participant SVC as ModificationSettlementService
    participant FUL as SD-FULFILL
    participant SUP as PayoutAccountQuery
    participant NOT as SD-NOTIFY
    participant DB as PostgreSQL
    FE->>SVC: POST /modifications/{id}/accept（JWT OWNER, Idempotency-Key）
    Note over SVC,DB: 交易 A：404 / 403 / 400 / 認領
    Note over SVC,DB: 交易 B
    SVC->>DB: 鎖訂單 FOR NO KEY UPDATE
    SVC->>SVC: 訂單 CONFIRMED / IN_PROGRESS？變更 QUOTED？now 小於 expires_at？
    SVC->>FUL: cancelVisits（減少目標；非 PENDING → VISIT_ALREADY_STARTED 整筆回滾）
    SVC->>DB: 重算已收淨額；寫 agreed_net_paid、agreed_diff、agreed_at
    alt 差額 = 0
        SVC->>DB: 變更 SETTLED、ended_at；INSERT order_items MODIFICATION
        SVC->>FUL: createVisits（新增行程）
        SVC->>DB: orders.total_amount = new_total；重算 completion_basis_at
        opt CONFIRMED 且無有效行程
            SVC->>DB: O10 取消共同附帶動作；另寫 ORDER_CANCELLED_BY_MODIFICATION
        end
    else 差額大於 0
        SVC->>SUP: getSnapshot
        SVC->>DB: 變更 AWAITING_SUPPLEMENT；INSERT payments SUPPLEMENT（due_at = now + 72h）
    else 差額小於 0
        SVC->>DB: 變更 AWAITING_REFUND；INSERT payments MODIFICATION_REFUND
    end
    SVC->>DB: INSERT order_logs MODIFICATION_ACCEPTED
    SVC->>NOT: enqueue（分支文案見 §7.2）
    SVC->>DB: 冪等紀錄 COMPLETED
    Note over SVC,DB: commit B
    SVC-->>FE: 200
```

### 4.4 C6 補款逾時（T8 / T9 / O10）

```mermaid
sequenceDiagram
    participant SCH as Cloud Scheduler
    participant JOB as SupplementExpiryJob
    participant ITEM as SupplementExpiryItemProcessor
    participant NOT as SD-NOTIFY
    participant DB as PostgreSQL
    SCH->>JOB: POST /api/internal/cron/modifications/supplement-expiry（X-Internal-Secret）
    JOB->>DB: 唯讀候選 payments SUPPLEMENT UNPAID due_at ≤ now LIMIT 200
    loop 每筆（時間預算 50s 內）
        Note over ITEM,DB: 每筆獨立交易
        ITEM->>DB: SELECT orders FOR NO KEY UPDATE SKIP LOCKED（鎖不到 → skipped）
        ITEM->>ITEM: 重驗 payment UNPAID、變更 AWAITING_SUPPLEMENT、訂單非 DISPUTED、now ≥ due_at
        ITEM->>DB: payment VOID；變更 EXPIRED、ended_at；flush
        ITEM->>DB: total_amount = max(0, total − Σ 本變更減少目標快照單價)
        alt 已收淨額 大於 新 total_amount
            ITEM->>DB: INSERT 變更 SYSTEM AWAITING_REFUND（source_modification_id）
            ITEM->>DB: INSERT payments MODIFICATION_REFUND UNPAID
        else 不需退款
            opt CONFIRMED 且無有效行程
                ITEM->>DB: O10；另寫 ORDER_CANCELLED_BY_MODIFICATION
            end
        end
        ITEM->>DB: INSERT order_logs SUPPLEMENT_EXPIRED
        ITEM->>NOT: enqueue 雙方 SUPPLEMENT_EXPIRED；需退款時 SITTER SYSTEM_REFUND_REQUIRED
        Note over ITEM,DB: commit（失敗整筆回滾 → failed）
    end
    JOB-->>SCH: 200 processed / skipped / failed
```

### 4.5 E29 ADMIN 調解（O15 / O17）

```mermaid
sequenceDiagram
    participant FE as ADMIN 後台
    participant SVC as MediationService
    participant FUL as SD-FULFILL
    participant NOT as SD-NOTIFY
    participant DB as PostgreSQL
    FE->>SVC: POST /api/admin/orders/{id}/mediation（JWT ADMIN, Idempotency-Key）
    Note over SVC,DB: 交易 A：404；可讀範圍（403）；欄位（400：basis、adjustment.amount、refundDecisions 格式）；認領
    Note over SVC,DB: 交易 B
    SVC->>DB: 鎖訂單 FOR NO KEY UPDATE
    SVC->>SVC: DISPUTED？（409）
    SVC->>FUL: listVisits；有 IN_PROGRESS → 409 VISITS_NOT_FINISHED
    SVC->>SVC: 每筆 SUBMITTED 退款都有 exported？（400）
    SVC->>SVC: 手動調解金額 ≤ 已收淨額 − 本次自動補登（422 INVALID_ADJUSTMENT_AMOUNT）
    SVC->>FUL: cancelPendingVisits
    SVC->>DB: 未結束變更 REJECTED、ended_at
    SVC->>DB: UNPAID / SUBMITTED payment VOID；flush
    SVC->>DB: exported=true 的退款：INSERT ADMIN_ADJUSTMENT VERIFIED（source_payment_id）
    SVC->>DB: 手動調解：INSERT ADMIN_ADJUSTMENT VERIFIED（adjustment_basis = 頂層 basis）
    SVC->>DB: 有 DONE / CLOSED_BY_SYSTEM 行程 → COMPLETED（completed_by=ADMIN），否則 CANCELLED（ADMIN_MEDIATED）
    SVC->>DB: 所有 OPEN admin_tasks → RESOLVED ADMIN_MEDIATED
    SVC->>DB: INSERT order_logs ORDER_MEDIATED（payload 含 basis 全文）
    SVC->>NOT: enqueue 雙方 ORDER_MEDIATED（outcomeLabel 已結案 / 已取消）；作廢 SUBMITTED 補款時另發 SUPPLEMENT_VOIDED_BY_ADMIN
    SVC->>DB: 冪等紀錄 COMPLETED
    Note over SVC,DB: commit B
    SVC-->>FE: 200
```

- 畫面在呼叫 E29 前先顯示確認框 `admin-mediation-confirm-dialog`（PRD-020 BR-7、CQ-13）：預估結果只依同一次 E27 回應的 `visits[]` 計算（任一 `DONE` / `CLOSED_BY_SYSTEM` →「結案」，否則「取消」），不另呼叫 API；按確認才產生 `Idempotency-Key` 並送出。終態仍由交易 B 依鎖後行程判斷，畫面以 E29 回應 `status` 為準（§9.2）。
- **`ADMIN_ADJUSTMENT` 的 `verifiedAt` 與 `createdAt`（2027-01-01 補註，使用者決定維持現況、不改程式，M41）**：交易 B 開頭取一次 `Clock` 作為本次調解的生效時間 `now`，同交易的行程取消（`cancelled_at`）、payment `VOID`（`voided_at`）、變更 `ended_at` 與補登 / 手動 `ADMIN_ADJUSTMENT` 的 `verified_at` 都寫這同一個 `now`；`created_at` 由 `AuditedEntity` 的 `@CreatedDate` 在 `save()`（`persist` 觸發 `AuditingEntityListener` 的 `@PrePersist`）當下另取 `Clock`，不是 flush 時（R8-7），因此 `verifiedAt` 可能早於 `createdAt`（差距 = 交易內 `now` 到該筆 `save()` 的耗時，正式站觀察約 1 秒，M40 驗收「另外發現」），屬預期，不是資料錯誤。`mediation.adjustments[]` 排序依 `created_at`（§6.3 E2、M37）、`mediatedAt` 取訂單終態時間，都不受影響；TS / E2E 不得斷言 `verifiedAt ≥ createdAt`。

---

## 5. 資料模型

### 5.1 遷移

- 檔名：`V20261122_01__order_rebuild.sql`（現有最大版號 `V20261025_01`）。既有遷移檔一律不改。
- **一支到位、允許破壞性變更**（使用者決定 2026-11-22）：本專案未上線，baseline CQ-36 交易資料全清，不做雙階段部署。部署策略為「後端與前端連續部署，接受短暫空窗」（§11 技術決策 2）：新 revision 啟動跑 Flyway 後，仍在服務的舊 revision 與舊前端呼叫訂單 API 會失敗，直到切換完成。
- 順序：清空 → DROP 舊索引 / 舊欄位 → 加新欄位（表已空，直接 NOT NULL）→ 建新表 → CHECK / partial unique / 索引。
- 表內所有時間 `TIMESTAMPTZ`、所有金額 `INT`（TWD）。
- 舊 `idempotency_keys` 不動（KYC、照護記事 / 媒體、照護日誌仍使用，§11 技術決策 1）；C9 同時清除其過期列（§8.1）。
- 同時清空 `profiles.bank_account_info`（SD-SUPPLY 的表；全為以 repo 內公開預設金鑰加密的測試資料，換新金鑰後無法解密）。部署後測試保母重新設定收款帳號，不寫重新加密程式（CQ-20 已決）。
- 遷移第一行設 `lock_timeout = '10s'`：舊 revision 仍持有交易時，`TRUNCATE` / `ALTER` 不會無限等待；逾時則遷移失敗、新 revision 啟動失敗，舊 revision 照常服務，修正後重新部署。遷移一旦成功即不可回滾（forward fix only），舊 revision 不可再接流量（§8.3 D6）。

#### 5.1.1 `V20261122_01__order_rebuild.sql`

```sql
SET LOCAL lock_timeout = '10s';   -- Flyway 每支遷移在單一交易內執行；必須用 LOCAL，否則 commit 後設定留在連線上被連線池重用

-- ============================================================
-- 0. 清空交易資料（baseline CQ-36）。明列所有表、不用 CASCADE：
--    若有遺漏的 FK 參照表，TRUNCATE 直接失敗，不會靜默連帶清空。
--    referral_logs 以 FK 參照 orders，一併清空（CQ-3 已決）。
-- ============================================================
TRUNCATE TABLE service_report_media, visit_service_reports, visits,
               referral_logs, modification_requests, order_logs,
               order_snapshots, orders;
DELETE FROM notifications WHERE category IN ('ORDER_AFFAIR', 'SERVICE_RECORD');   -- CQ-3 已決
UPDATE profiles SET bank_account_info = NULL WHERE bank_account_info IS NOT NULL;   -- CQ-20 已決：舊密文以公開預設金鑰加密，直接清空

-- ============================================================
-- 1. orders：DROP 舊欄位（相依的 idx_orders_payment_idempotency、idempotency_key UNIQUE 隨欄位刪除）
-- ============================================================
ALTER TABLE orders
    DROP COLUMN items, DROP COLUMN adjustment_amount, DROP COLUMN adjustment_reason,
    DROP COLUMN paid_at, DROP COLUMN payout_at, DROP COLUMN waiting_for_owner_action,
    DROP COLUMN is_disputed, DROP COLUMN idempotency_key, DROP COLUMN plan_id,
    DROP COLUMN payment_proof_url, DROP COLUMN payment_proof_last_five,
    DROP COLUMN disclaimer_agreed, DROP COLUMN disclaimer_agreed_at,
    DROP COLUMN payment_idempotency_key, DROP COLUMN questionnaire_answers,
    DROP COLUMN is_deleted,   -- 訂單不做軟刪除，新查詢不過濾；E2E 清理為硬刪除（§10.4）
    DROP COLUMN created_by, DROP COLUMN updated_by;   -- 操作者記在 order_logs；不用 @CreatedBy（SD-GLOBAL-SPEC §2.5）

ALTER TABLE orders
    ADD COLUMN base_amount                 INT NOT NULL,
    ADD COLUMN surcharge_amount            INT,
    ADD COLUMN discount_amount             INT,
    ADD COLUMN pricing_notes               VARCHAR(200),
    ADD COLUMN quoted_at                   TIMESTAMPTZ,
    ADD COLUMN confirmed_at                TIMESTAMPTZ,      -- O5；月接單額度計數依據
    ADD COLUMN review_expires_at           TIMESTAMPTZ NOT NULL,
    ADD COLUMN first_service_date          DATE NOT NULL,    -- 首日（Asia/Taipei 日期），O1 寫入後不變
    ADD COLUMN questionnaire_status        VARCHAR(16) NOT NULL,
    ADD COLUMN questionnaire_exempt_reason VARCHAR(24),
    ADD COLUMN cancelled_at                TIMESTAMPTZ,
    ADD COLUMN cancel_reason_code          VARCHAR(24),
    ADD COLUMN cancel_reason               VARCHAR(200),
    ADD COLUMN completed_by                VARCHAR(8),
    ADD COLUMN completion_basis_at         TIMESTAMPTZ,
    ADD COLUMN disputed_at                 TIMESTAMPTZ;
ALTER TABLE orders ALTER COLUMN total_amount DROP NOT NULL,   -- 報價前為 NULL
                   ALTER COLUMN total_amount DROP DEFAULT;

ALTER TABLE orders
    ADD CONSTRAINT ck_orders_status CHECK (status IN
        ('PENDING','PENDING_PAYMENT','CONFIRMED','IN_PROGRESS','DISPUTED','COMPLETED','CANCELLED')),
    ADD CONSTRAINT ck_orders_base_amount CHECK (base_amount BETWEEN 0 AND 999999),
    ADD CONSTRAINT ck_orders_quote CHECK ((quoted_at IS NULL) = (total_amount IS NULL)),
    ADD CONSTRAINT ck_orders_total CHECK (total_amount IS NULL OR total_amount BETWEEN 0 AND 999999),
    ADD CONSTRAINT ck_orders_quote_parts CHECK (quoted_at IS NULL OR
        (surcharge_amount IS NOT NULL AND discount_amount IS NOT NULL
         AND surcharge_amount BETWEEN 0 AND 999999 AND discount_amount BETWEEN 0 AND 999999)),
    ADD CONSTRAINT ck_orders_pricing_notes CHECK (
        COALESCE(surcharge_amount, 0) + COALESCE(discount_amount, 0) = 0 OR pricing_notes IS NOT NULL),
    -- 2026-12-20：由 V20261220_10 擴張加入 'SITTER_LISTED'（§5.1.1b）；已上線遷移檔本身不改
    ADD CONSTRAINT ck_orders_questionnaire CHECK (
        (questionnaire_status = 'COMPLETED' AND questionnaire_exempt_reason IS NULL)
     OR (questionnaire_status = 'NOT_REQUIRED' AND questionnaire_exempt_reason IN ('REGULAR_OWNER','NO_ACTIVE_QUESTIONS'))),
    ADD CONSTRAINT ck_orders_cancelled CHECK (
        (status = 'CANCELLED') = (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL AND cancel_reason_code IS NOT NULL)),
    ADD CONSTRAINT ck_orders_cancelled_by CHECK (cancelled_by IS NULL OR cancelled_by IN ('OWNER','SITTER','SYSTEM','ADMIN')),
    ADD CONSTRAINT ck_orders_cancel_code CHECK (cancel_reason_code IS NULL OR cancel_reason_code IN
        ('OWNER_WITHDRAWN','SITTER_DECLINED','REVIEW_EXPIRED','SITTER_CANCELLED','PAYMENT_EXPIRED',
         'ADMIN_VOIDED','MODIFICATION','ADMIN_MEDIATED')),
    ADD CONSTRAINT ck_orders_completed CHECK (
        (status = 'COMPLETED') = (completed_at IS NOT NULL AND completed_by IS NOT NULL)),
    ADD CONSTRAINT ck_orders_completed_by CHECK (completed_by IS NULL OR completed_by IN ('OWNER','SYSTEM','ADMIN')),
    ADD CONSTRAINT ck_orders_confirmed CHECK (
        status NOT IN ('CONFIRMED','IN_PROGRESS','DISPUTED','COMPLETED') OR confirmed_at IS NOT NULL),
    ADD CONSTRAINT ck_orders_disputed CHECK (status <> 'DISPUTED' OR disputed_at IS NOT NULL);

-- O4 候選
CREATE INDEX ix_orders_review_expiry ON orders (review_expires_at) WHERE status = 'PENDING';
-- O12 候選（completion_basis_at 只在行程全部結束後非 NULL，§3.1.3）
CREATE INDEX ix_orders_auto_complete ON orders (completion_basis_at)
    WHERE status = 'IN_PROGRESS' AND completion_basis_at IS NOT NULL;
-- 月額度：保母當月進入 CONFIRMED 的筆數（取消不返還，confirmed_at 保留）
CREATE INDEX ix_orders_sitter_confirmed ON orders (sitter_id, confirmed_at) WHERE confirmed_at IS NOT NULL;
-- 熟客判斷
CREATE INDEX ix_orders_owner_sitter_completed ON orders (owner_id, sitter_id) WHERE status = 'COMPLETED';
-- 列表（雙方依狀態分頁、建立時間倒序）
CREATE INDEX ix_orders_owner_list  ON orders (owner_id, status, created_at DESC);
CREATE INDEX ix_orders_sitter_list ON orders (sitter_id, status, created_at DESC);
-- 帳務總覽（終態時間歸屬月份，CQ-8 已決）
CREATE INDEX ix_orders_sitter_terminal ON orders (sitter_id, COALESCE(completed_at, cancelled_at))
    WHERE status IN ('COMPLETED','CANCELLED');
-- 飼主歷史訂單（依終態時間排序 / 月份篩選，PRD-009 BR-23）
CREATE INDEX ix_orders_owner_terminal ON orders (owner_id, COALESCE(completed_at, cancelled_at))
    WHERE status IN ('COMPLETED','CANCELLED');

-- ============================================================
-- 2. modification_requests：DROP 舊欄位與舊索引，加新欄位（order_items、payments 會參照本表，先改）
-- ============================================================
DROP INDEX uk_active_modification;
DROP INDEX idx_mod_req_supplement_idempotency;
ALTER TABLE modification_requests
    DROP COLUMN previous_status, DROP COLUMN refund_proof_url, DROP COLUMN supplement_proof_key,
    DROP COLUMN supplement_proof_last_five, DROP COLUMN supplement_idempotency_key,
    DROP COLUMN supplement_submitted_at, DROP COLUMN supplement_verified_at,
    DROP COLUMN dates, DROP COLUMN payload, DROP COLUMN diff_amount, DROP COLUMN requested_by;
ALTER TABLE modification_requests ALTER COLUMN status DROP DEFAULT;
ALTER TABLE modification_requests DROP COLUMN is_deleted,   -- 變更不做軟刪除
                                  DROP COLUMN created_by, DROP COLUMN updated_by;   -- 發起者改記 initiated_by_user_id（SD-GLOBAL-SPEC §2.5）
ALTER TABLE modification_requests
    ADD COLUMN type                   VARCHAR(16) NOT NULL,
    ADD COLUMN initiated_by           VARCHAR(8)  NOT NULL,
    ADD COLUMN initiated_by_user_id   UUID REFERENCES users(id),
    ADD COLUMN reason                 VARCHAR(200) NOT NULL,
    ADD COLUMN requested_content      JSONB,       -- OWNER 期望內容
    ADD COLUMN quoted_content         JSONB,       -- SITTER 報價內容
    ADD COLUMN system_amount          INT,
    ADD COLUMN surcharge_amount       INT,
    ADD COLUMN discount_amount        INT,
    ADD COLUMN adjustment_reason      VARCHAR(200),
    -- new_total_amount 已存在（V20260717_01）
    ADD COLUMN quoted_net_paid        INT,
    ADD COLUMN quoted_diff            INT,
    ADD COLUMN agreed_net_paid        INT,
    ADD COLUMN agreed_diff            INT,
    ADD COLUMN quoted_at              TIMESTAMPTZ,
    ADD COLUMN agreed_at              TIMESTAMPTZ,
    ADD COLUMN expires_at             TIMESTAMPTZ,
    ADD COLUMN ended_at               TIMESTAMPTZ,
    ADD COLUMN reject_reason          VARCHAR(200),
    ADD COLUMN source_modification_id UUID REFERENCES modification_requests(id);
ALTER TABLE modification_requests
    ADD CONSTRAINT ck_modreq_status CHECK (status IN ('REQUESTED','QUOTED','AWAITING_SUPPLEMENT',
        'AWAITING_REFUND','SETTLED','REJECTED','WITHDRAWN','EXPIRED')),
    ADD CONSTRAINT ck_modreq_type CHECK (type IN ('CHANGE','CANCEL_ALL')),
    ADD CONSTRAINT ck_modreq_initiated_by CHECK (initiated_by IN ('OWNER','SITTER','SYSTEM')),
    ADD CONSTRAINT ck_modreq_system_user CHECK ((initiated_by = 'SYSTEM') = (initiated_by_user_id IS NULL)),
    ADD CONSTRAINT ck_modreq_system_source CHECK ((initiated_by = 'SYSTEM') = (source_modification_id IS NOT NULL)),
    ADD CONSTRAINT ck_modreq_expires CHECK (status NOT IN ('REQUESTED','QUOTED') OR expires_at IS NOT NULL),
    ADD CONSTRAINT ck_modreq_ended CHECK (
        (status IN ('SETTLED','REJECTED','WITHDRAWN','EXPIRED')) = (ended_at IS NOT NULL)),
    ADD CONSTRAINT ck_modreq_quoted CHECK (
        status = 'REQUESTED'
        OR (initiated_by = 'OWNER' AND status IN ('REJECTED','WITHDRAWN','EXPIRED'))
        OR new_total_amount IS NOT NULL),   -- 進入 QUOTED 之後必有新總額
    ADD CONSTRAINT ck_modreq_amounts CHECK (
        (new_total_amount IS NULL OR new_total_amount BETWEEN 0 AND 999999)
        AND (surcharge_amount IS NULL OR surcharge_amount BETWEEN 0 AND 999999)
        AND (discount_amount IS NULL OR discount_amount BETWEEN 0 AND 999999)
        AND (system_amount IS NULL OR system_amount >= 0)),
    ADD CONSTRAINT ck_modreq_adjustment_reason CHECK (
        COALESCE(surcharge_amount, 0) + COALESCE(discount_amount, 0) = 0 OR adjustment_reason IS NOT NULL);
-- 同訂單最多一筆未結束變更（baseline §3.4 可發起時機）
CREATE UNIQUE INDEX ux_modreq_open_per_order ON modification_requests (order_id)
    WHERE status IN ('REQUESTED', 'QUOTED', 'AWAITING_SUPPLEMENT', 'AWAITING_REFUND');
-- C5 候選
CREATE INDEX ix_modreq_expiry ON modification_requests (expires_at) WHERE status IN ('REQUESTED', 'QUOTED');
-- 歷史列表（created_at 倒序）
CREATE INDEX ix_modreq_order ON modification_requests (order_id, created_at DESC);

-- ============================================================
-- 3. order_items：預約群組（BOOKING）與變更新增項目（MODIFICATION），建立後不改
-- ============================================================
CREATE TABLE order_items (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id                UUID NOT NULL REFERENCES orders(id),
    source                  VARCHAR(16) NOT NULL,
    group_index             SMALLINT,              -- BOOKING 的群組序（0 起）
    modification_request_id UUID REFERENCES modification_requests(id),
    plan_id                 UUID NOT NULL REFERENCES service_plans(id),
    service_dates           DATE[] NOT NULL,       -- Asia/Taipei 日期
    daily_count             SMALLINT NOT NULL,
    booked_unit_price       INT NOT NULL,          -- 送單時單價，只用於 base_amount；報價後以 order_plan_snapshots 為準
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_order_items_source CHECK (
        (source = 'BOOKING' AND group_index IS NOT NULL AND modification_request_id IS NULL)
     OR (source = 'MODIFICATION' AND group_index IS NULL AND modification_request_id IS NOT NULL)),
    CONSTRAINT ck_order_items_daily_count CHECK (daily_count BETWEEN 1 AND 3),
    CONSTRAINT ck_order_items_dates CHECK (cardinality(service_dates) BETWEEN 1 AND 60),
    CONSTRAINT ck_order_items_price CHECK (booked_unit_price BETWEEN 0 AND 999999)
);
CREATE INDEX ix_order_items_order ON order_items (order_id);
CREATE UNIQUE INDEX ux_order_items_group ON order_items (order_id, group_index) WHERE source = 'BOOKING';

-- ============================================================
-- 4. order_item_pets：群組 × 毛孩綁定（CQ-60）
-- ============================================================
CREATE TABLE order_item_pets (
    order_item_id UUID NOT NULL REFERENCES order_items(id),
    pet_id        UUID NOT NULL REFERENCES pets(id),   -- 毛孩為邏輯刪除，FK 不受影響
    PRIMARY KEY (order_item_id, pet_id)
);

-- ============================================================
-- 5. order_answers：問卷答案快照（O1 寫入後不變）
-- ============================================================
CREATE TABLE order_answers (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id      UUID NOT NULL REFERENCES orders(id),
    question_id   UUID NOT NULL,          -- 不設 FK：題目可被保母刪除，快照獨立（PRD-005 BR-19）
    sort_order    SMALLINT NOT NULL,
    question_text VARCHAR(200) NOT NULL,
    question_type VARCHAR(16) NOT NULL,   -- 沿用 sitter_questions 的題型值
    answer        JSONB NOT NULL,         -- 選擇題存選項文字陣列；簡答 / 詳答存字串；未答存 JSON null（Jackson 3 null 節點，非 SQL NULL）
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_order_answers_question UNIQUE (order_id, question_id)
);

-- ============================================================
-- 6. order_plan_snapshots：報價時各方案單價與名稱快照（CQ-20）
-- ============================================================
CREATE TABLE order_plan_snapshots (
    order_id       UUID NOT NULL REFERENCES orders(id),
    plan_id        UUID NOT NULL REFERENCES service_plans(id),
    plan_title     VARCHAR(255) NOT NULL,
    unit_price     INT NOT NULL,
    snapshotted_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (order_id, plan_id),
    CONSTRAINT ck_order_plan_snapshots_price CHECK (unit_price BETWEEN 0 AND 999999)
);

-- ============================================================
-- 7. order_snapshots：只留訂單層媒體額度快照（plan_tier、max_photos、max_videos、
--    media_retention_days，-1 = 永久，沿用 SD-CARE 語意）
-- ============================================================
ALTER TABLE order_snapshots
    DROP COLUMN snapshot_original_total, DROP COLUMN adjustment_amount, DROP COLUMN snapshot_data,
    DROP COLUMN max_video_seconds, DROP COLUMN snapshot_unit_price, DROP COLUMN snapshot_plan_title,
    DROP COLUMN is_deleted, DROP COLUMN created_by, DROP COLUMN updated_by;   -- 保留 version（展延保留期限會改寫）

-- ============================================================
-- 8. payments
-- ============================================================
CREATE TABLE payments (
    id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id                   UUID NOT NULL REFERENCES orders(id),
    modification_request_id    UUID REFERENCES modification_requests(id),
    source_payment_id          UUID REFERENCES payments(id),  -- ADMIN_ADJUSTMENT 補登被作廢的已匯出退款
    direction                  VARCHAR(8)  NOT NULL,
    purpose                    VARCHAR(24) NOT NULL,
    method                     VARCHAR(24) NOT NULL,
    amount                     INT NOT NULL,
    status                     VARCHAR(16) NOT NULL,
    due_at                     TIMESTAMPTZ,
    remind_at                  TIMESTAMPTZ,   -- 首日 − 48h；報價時已過提醒點則 NULL（隨報價通知提醒）
    reminded_at                TIMESTAMPTZ,
    escalate_at                TIMESTAMPTZ,
    escalated_at               TIMESTAMPTZ,
    payee_account_snapshot     TEXT,          -- AES-256-GCM 密文（四欄 JSON；AAD = 'payments:{id}:payee_account_snapshot'，§8.2），CHARGE + OFFLINE_TRANSFER 必填
    payee_account_key_version  SMALLINT,
    adjustment_basis           VARCHAR(500),  -- ADMIN_ADJUSTMENT 依據
    verified_at                TIMESTAMPTZ,
    verified_by                UUID REFERENCES users(id),
    voided_at                  TIMESTAMPTZ,
    voided_by                  UUID REFERENCES users(id),
    void_reason_code           VARCHAR(24),
    void_reason                VARCHAR(200),
    created_by                 UUID REFERENCES users(id),
    version                    INT NOT NULL DEFAULT 0,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_payments_amount    CHECK (amount BETWEEN 1 AND 999999),
    CONSTRAINT ck_payments_status    CHECK (status IN ('UNPAID', 'SUBMITTED', 'VERIFIED', 'VOID')),
    CONSTRAINT ck_payments_direction CHECK (
        (direction = 'CHARGE' AND purpose IN ('INITIAL', 'SUPPLEMENT'))
     OR (direction = 'REFUND' AND purpose IN ('MODIFICATION_REFUND', 'ADMIN_ADJUSTMENT'))),
    CONSTRAINT ck_payments_method    CHECK (
        method IN ('OFFLINE_TRANSFER', 'ONLINE', 'ADMIN_ADJUSTMENT')
        AND (purpose = 'ADMIN_ADJUSTMENT') = (method = 'ADMIN_ADJUSTMENT')),
    CONSTRAINT ck_payments_adjustment CHECK (
        method <> 'ADMIN_ADJUSTMENT' OR (status = 'VERIFIED' AND adjustment_basis IS NOT NULL)),
    CONSTRAINT ck_payments_due       CHECK ((purpose IN ('INITIAL', 'SUPPLEMENT')) = (due_at IS NOT NULL)),
    CONSTRAINT ck_payments_escalate  CHECK ((purpose = 'INITIAL') = (escalate_at IS NOT NULL)),
    CONSTRAINT ck_payments_remind    CHECK (remind_at IS NULL OR purpose = 'INITIAL'),
    CONSTRAINT ck_payments_modreq    CHECK (
        (purpose IN ('SUPPLEMENT', 'MODIFICATION_REFUND')) = (modification_request_id IS NOT NULL)),
    CONSTRAINT ck_payments_source    CHECK (source_payment_id IS NULL OR purpose = 'ADMIN_ADJUSTMENT'),
    CONSTRAINT ck_payments_snapshot  CHECK (
        (direction = 'CHARGE' AND method = 'OFFLINE_TRANSFER') = (payee_account_snapshot IS NOT NULL)),
    CONSTRAINT ck_payments_snapshot_key CHECK (
        (payee_account_snapshot IS NULL) = (payee_account_key_version IS NULL)),
    CONSTRAINT ck_payments_verified  CHECK ((status = 'VERIFIED') = (verified_at IS NOT NULL)),
    CONSTRAINT ck_payments_voided    CHECK ((status = 'VOID') = (voided_at IS NOT NULL))
);
-- 同訂單同時最多一筆未結 payment：首次付款只在 PENDING_PAYMENT、補款 / 退款只在變更期間，
-- 而變更同時只有一筆且只能在 CONFIRMED 後發起；也涵蓋「每筆變更同時一筆」
CREATE UNIQUE INDEX ux_payments_open_per_order ON payments (order_id) WHERE status IN ('UNPAID', 'SUBMITTED');
-- 每張訂單一生最多一筆首次付款（訂單取消不重開）
CREATE UNIQUE INDEX ux_payments_initial ON payments (order_id) WHERE purpose = 'INITIAL';
-- 每筆變更一生最多一筆差額 payment（系統退款是新的變更列，不衝突）
CREATE UNIQUE INDEX ux_payments_per_modreq ON payments (modification_request_id)
    WHERE modification_request_id IS NOT NULL;
-- 調解時手動登記的 ADMIN_ADJUSTMENT 每單一筆（baseline O15）
CREATE UNIQUE INDEX ux_payments_adjustment_manual ON payments (order_id)
    WHERE purpose = 'ADMIN_ADJUSTMENT' AND source_payment_id IS NULL;
-- 每筆被作廢的已匯出退款最多補登一筆（PRD-024 BR-14）
CREATE UNIQUE INDEX ux_payments_adjustment_source ON payments (source_payment_id) WHERE source_payment_id IS NOT NULL;
-- C3 / C6 候選（due_at 只存在於 INITIAL / SUPPLEMENT）
CREATE INDEX ix_payments_due ON payments (due_at) WHERE status = 'UNPAID';
-- C2 候選
CREATE INDEX ix_payments_remind ON payments (remind_at) WHERE status = 'UNPAID' AND reminded_at IS NULL;
-- C4 候選
CREATE INDEX ix_payments_escalate ON payments (escalate_at) WHERE status = 'SUBMITTED' AND escalated_at IS NULL;
CREATE INDEX ix_payments_order ON payments (order_id, created_at);

-- ============================================================
-- 9. payment_submissions：每次上傳一列，駁回不清空
-- ============================================================
CREATE TABLE payment_submissions (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id           UUID NOT NULL REFERENCES payments(id),
    submitted_by         UUID NOT NULL REFERENCES users(id),
    last_five            CHAR(5) NOT NULL,
    disclaimer_agreed_at TIMESTAMPTZ NOT NULL,
    proof_object_key     VARCHAR(512) NOT NULL,
    proof_sha256         CHAR(64) NOT NULL,
    proof_content_type   VARCHAR(16) NOT NULL,
    proof_size_bytes     INT NOT NULL,
    status               VARCHAR(16) NOT NULL,
    reject_reason        VARCHAR(200),
    reviewed_by          UUID REFERENCES users(id),
    reviewed_at          TIMESTAMPTZ,
    submitted_at         TIMESTAMPTZ NOT NULL,   -- O14「目前這筆 submission 上傳時間」起算點（CQ-64）
    version              INT NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_submissions_object_key UNIQUE (proof_object_key),
    CONSTRAINT ck_submissions_last_five    CHECK (last_five ~ '^[0-9]{5}$'),
    CONSTRAINT ck_submissions_content_type CHECK (proof_content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_submissions_size         CHECK (proof_size_bytes BETWEEN 1 AND 5242880),
    CONSTRAINT ck_submissions_status       CHECK (status IN ('SUBMITTED', 'ACCEPTED', 'REJECTED')),
    CONSTRAINT ck_submissions_reject       CHECK ((status = 'REJECTED') = (reject_reason IS NOT NULL)),
    CONSTRAINT ck_submissions_reviewed     CHECK ((status = 'SUBMITTED') = (reviewed_at IS NULL))
);
-- 同一 payment 同時最多一筆待核對（baseline §3.3）
CREATE UNIQUE INDEX ux_submissions_open ON payment_submissions (payment_id) WHERE status = 'SUBMITTED';
CREATE INDEX ix_submissions_payment ON payment_submissions (payment_id, submitted_at);

-- ============================================================
-- 10. order_logs：以 operator_role + operator_user_id 取代 operator_id
-- ============================================================
ALTER TABLE order_logs DROP COLUMN operator_id;
ALTER TABLE order_logs ADD COLUMN operator_role    VARCHAR(8) NOT NULL,
                       ADD COLUMN operator_user_id UUID;
ALTER TABLE order_logs ADD CONSTRAINT ck_order_logs_role
    CHECK (operator_role IN ('OWNER','SITTER','ADMIN','SYSTEM'));
CREATE INDEX ix_order_logs_order ON order_logs (order_id, created_at);
-- PRD-010 轉介前置條件查詢（ORDER_REJECTED）
CREATE INDEX ix_order_logs_action ON order_logs (order_id, action_type);

-- ============================================================
-- 11. admin_tasks（baseline §3.6、baseline CQ-55）
-- ============================================================
CREATE TABLE admin_tasks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type           VARCHAR(40) NOT NULL,
    order_id       UUID NOT NULL REFERENCES orders(id),
    payment_id     UUID REFERENCES payments(id),
    status         VARCHAR(16) NOT NULL,
    opened_by      UUID REFERENCES users(id),   -- SYSTEM 建立為 NULL
    opened_by_role VARCHAR(8) NOT NULL,
    resolution     VARCHAR(24),
    resolved_by    UUID REFERENCES users(id),
    resolved_at    TIMESTAMPTZ,
    version        INT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_admin_tasks_type   CHECK (type IN ('INITIAL_PAYMENT_UNVERIFIED', 'MODIFICATION_PAYMENT_DISPUTE', 'SERVICE_DISPUTE')),
    CONSTRAINT ck_admin_tasks_status CHECK (status IN ('OPEN', 'RESOLVED')),
    CONSTRAINT ck_admin_tasks_role   CHECK (opened_by_role IN ('OWNER', 'SITTER', 'SYSTEM')),
    CONSTRAINT ck_admin_tasks_resolution CHECK (
        resolution IS NULL OR resolution IN ('SITTER_VERIFIED', 'SITTER_REJECTED', 'ADMIN_VOIDED', 'ADMIN_MEDIATED')),
    CONSTRAINT ck_admin_tasks_resolved CHECK ((status = 'RESOLVED') = (resolution IS NOT NULL AND resolved_at IS NOT NULL)),
    CONSTRAINT ck_admin_tasks_payment  CHECK (type = 'SERVICE_DISPUTE' OR payment_id IS NOT NULL)
);
CREATE UNIQUE INDEX ux_admin_tasks_open ON admin_tasks (type, order_id) WHERE status = 'OPEN';
CREATE INDEX ix_admin_tasks_open_list ON admin_tasks (created_at) WHERE status = 'OPEN';
CREATE INDEX ix_admin_tasks_order ON admin_tasks (order_id);  -- ADMIN 唯讀範圍判斷（曾有任何待辦即可讀，不限 OPEN）

-- ============================================================
-- 12. idempotency_records（§3.6.2；擁有者 SD-GLOBAL-SPEC §2.4，DDL 隨本遷移建立）
-- ============================================================
CREATE TABLE idempotency_records (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL,
    scope           VARCHAR(160) NOT NULL,   -- HTTP method + 路由樣板
    idempotency_key VARCHAR(128) NOT NULL,
    request_hash    CHAR(64) NOT NULL,
    status          VARCHAR(16) NOT NULL,
    claim_token     UUID NOT NULL,           -- 每次認領 / 接手換新值；交易 B / C 的寫入都比對（§3.6.2）
    locked_until    TIMESTAMPTZ,
    response_status SMALLINT,
    response_body   JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ NOT NULL,
    CONSTRAINT ux_idempotency_scope UNIQUE (user_id, scope, idempotency_key),
    CONSTRAINT ck_idempotency_status    CHECK (status IN ('PROCESSING', 'COMPLETED')),
    CONSTRAINT ck_idempotency_lock      CHECK ((status = 'PROCESSING') = (locked_until IS NOT NULL)),
    CONSTRAINT ck_idempotency_response  CHECK ((status = 'COMPLETED') = (response_status IS NOT NULL))
);
CREATE INDEX ix_idempotency_expires ON idempotency_records (expires_at);

-- ============================================================
-- 13–16. visits、visit_service_reports、service_report_media、visit_checklist_items、
--        care_log_media_uploads：見 SD-FULFILL §5.1 第 13–16 段（同一支檔案，接在本段之後）。
--        finished_at → completed_at 更名、service_date / order_item_id / closed_at、
--        ix_visits_order_status / ix_visits_zombie 只在 SD-FULFILL 段落建立一次（CQ-3）。
-- ============================================================
```

#### 5.1.1a `V20261122_02__notification_outbox.sql`（過渡版，SD-NOTIFY 撰寫時接手）

`notifications` 加 `type`、`mandatory`、`related_order_id`、`email_status`（`PENDING` / `SENT` / `SKIPPED_PREFERENCE` / `FAILED` / `NOT_APPLICABLE` / `SUPPRESSED_TEST`）、`email_attempts`、`email_next_attempt_at`、`email_last_error` 與兩個索引，供 §2.3.3 `enqueue()`、§7.2 與 C11 使用。DDL 以 repo 遷移檔為準。**2026-12-15**：`notifications`、`notification_templates`、`notification_preferences` 的正式定義、expand / contract 遷移與 `email_status` 定案值域改以 SD-NOTIFY §3.2、§5 為準（SD-NOTIFY §13.3 O-6）。

#### 5.1.1b `V20261220_10__order_sitter_listed_expand.sql`（2026-12-20 核准後修訂，熟客名單（保母登錄））

- **版號**：大於 repo 目前最大 `V20261212_40`；SD-IDENTITY 的熟客名單建表、門禁改存 Email（PRD-001 BR-31）與 BR-29 遷移版號必須大於本檔（Flyway 不開 out-of-order）。
- **內容**：只擴張 `orders.ck_orders_questionnaire` 的免填原因列舉，加入 `SITTER_LISTED`；欄位型別 `VARCHAR(24)` 足夠（13 字元），不改欄位、不動資料、不建索引。約束名維持 `ck_orders_questionnaire`（`QuestionnaireExemptReason` 與 §5.1.2 的約束名引用不變）。

```sql
SET LOCAL lock_timeout = '10s';

ALTER TABLE orders
    DROP CONSTRAINT ck_orders_questionnaire,
    ADD CONSTRAINT ck_orders_questionnaire CHECK (
        (questionnaire_status = 'COMPLETED' AND questionnaire_exempt_reason IS NULL)
     OR (questionnaire_status = 'NOT_REQUIRED'
         AND questionnaire_exempt_reason IN ('REGULAR_OWNER','SITTER_LISTED','NO_ACTIVE_QUESTIONS')));
```

- **交易與鎖**：Flyway 單一交易；`DROP` + `ADD` 在同一個 `ALTER TABLE` 內，期間取 `orders` 的 `ACCESS EXCLUSIVE` 並全表驗證新約束（既有列只有 `REGULAR_OWNER` / `NO_ACTIVE_QUESTIONS` / NULL，必然通過）。未上線、`orders` 列數極少，驗證時間可忽略；`lock_timeout 10s` 保證舊 revision 持有長交易時遷移失敗而不是無限等待，失敗時新 revision 啟動失敗、舊 revision 照常服務，可直接重新部署（遷移未生效，無需回滾）。等待 `ACCESS EXCLUSIVE` 期間，舊 revision 後續對 `orders` 的讀寫會排在此鎖請求之後，最多延遲 `lock_timeout`（10 秒）；以目前流量可接受。用 `SET LOCAL`（§5.1 第 1 段規則，使用者 2026-11-22 決定），避免設定在 commit 後留在連線上被連線池重用。
- **expand-only，與前一版程式相容**：舊程式（`QuestionnaireExemptReason` 只有兩值）只寫 `REGULAR_OWNER` / `NO_ACTIVE_QUESTIONS` / NULL，新約束是舊約束的超集，舊程式的寫入照常通過；舊程式讀取不受影響，因為過渡期間沒有任何列含 `SITTER_LISTED`（`TransitionalRegularListQuery` 恆 false，§2.4.2）。沒有對應的 contract 遷移（加列舉值不需收縮）。
- **回滾邊界**：本檔與加入 `SITTER_LISTED` 列舉的程式同一次部署。SD-IDENTITY 正式實作上線、開始寫入 `SITTER_LISTED` 之後，後端不得再退回不認得 `SITTER_LISTED` 的版本（Hibernate `@Enumerated(STRING)` 讀到未知值會拋例外 → E2 / E4 / E5 500）；只能 forward fix。因此本 SD 的修改**先於** SD-IDENTITY 的熟客名單發布至少一次部署（§8.5，已決（使用者 2026-12-20）），讓「認得新值的版本」成為 SD-IDENTITY 發布時的前一版。

#### 5.1.2 約束與索引理由摘要

| 約束 / 索引 | 保護的規則 | 出處 |
|------------|-----------|------|
| `ux_modreq_open_per_order` | 同訂單同時最多一筆未結束變更；作為 409 `MODIFICATION_IN_PROGRESS` 的最後防線 | baseline §3.4 |
| `ux_payments_open_per_order` | 同訂單同時最多一筆 `UNPAID` / `SUBMITTED` payment | baseline §3.3、§3.4 |
| `ux_payments_initial` / `ux_payments_per_modreq` | 首次付款一單一筆；每筆變更一筆差額 payment，冪等失效時重複建立會撞約束 | PRD-006 AC-2.6、PRD-023 AC-1.8 |
| `ux_payments_adjustment_manual` / `_source` | 手動調解退款一單一筆；每筆被作廢的已匯出退款補登一筆（評審稿只有每單一筆，與 PRD-024 BR-14 自動補登衝突，故拆兩條） | baseline O15、PRD-024 BR-14 |
| `ck_payments_direction` / `_method` / `_due` / `_escalate` / `_modreq` / `_snapshot` | payment 欄位組合合法（方向 × 用途 × 方式、期限、快照） | baseline §3.3 |
| `ux_submissions_open` | 同 payment 同時一筆待核對 | baseline §3.3 |
| `ux_admin_tasks_open` | `(type, order_id)` OPEN 唯一，C4 重跑不重建、O14 雙方同時申報只成功一筆 | baseline §3.6、PRD-024 AC-1.6 |
| `ux_idempotency_scope` | 冪等範圍唯一；認領以 `ON CONFLICT` 取代先查再寫（抽樣缺陷 #5 的競態） | baseline §3.6 |
| `idempotency_records.claim_token` | 每次認領 / 接手換新值；交易 B / C 的寫入比對 token，被接手的原請求無法完成或刪除紀錄，也不會刪掉已提交 submission 的物件 | §3.6.2 |
| `ck_orders_quote_parts`（含 `IS NOT NULL`） | 報價後加價 / 折扣不得為 NULL（`BETWEEN` 遇 NULL 視為通過） | PRD-006 BR-5 |
| `ck_payments_snapshot_key` | 快照密文與金鑰版本同時存在 | CQ-72 |
| `ck_orders_questionnaire` | 問卷狀態與免填原因組合（免填原因三值 `REGULAR_OWNER` / `SITTER_LISTED` / `NO_ACTIVE_QUESTIONS`，`SITTER_LISTED` 由 `V20261220_10` 加入） | baseline §3.5、CQ-67；PRD-001 CQ-22 |
| `ck_orders_cancelled` / `_completed` / `_confirmed` / `_disputed` | 終態與時間欄位一致 | baseline §3.1 |
| `ck_modreq_*` | 變更狀態、發起者、SYSTEM 列必有來源變更、終態必有 `ended_at` | baseline §3.4、PRD-023 BR-9、BR-15 |
| 「退款合計 ≤ 已收淨額」、`total_amount ≥ 1`（報價時） | 無法以 CHECK 表達（跨列 / 只在特定時點），於訂單鎖內由 Service 檢查 | baseline §4、CQ-26、baseline CQ-53 |
| `ix_*`（部分索引） | 每支排程的候選查詢與月額度、熟客、列表、帳務查詢 | §8.1 |

- **`orders.first_service_date` 與原預約日期（2027-01-01 註明用途，M41；不改欄位、不需遷移）**：此欄 = O1 送單時所有群組日期的最早日（`BookingOrchestrator`），寫入後不變，用途只有兩個：(1) baseline §5「首日」期限計算（`review_expires_at`、`due_at`、`escalate_at`）；(2) 訂單無有效行程時服務期間 fallback 的首日。**有有效行程時不得用於服務期間顯示**（PRD-009 BR-27）。原預約末日不另存欄位，由 `order_items.source = 'BOOKING'` 各列 `service_dates` 的最大值推導：`service_dates` 為 `updatable = false`，BOOKING 列在 O1 後不再被改寫或刪除（變更減少行程只取消 `visits`，新增行程另建 `source = 'MODIFICATION'` 列），因此 BOOKING 列的首末日恆等於原預約首末日，且 BOOKING 最早日 = `first_service_date`。
- **Hibernate flush 順序**：同一交易「先把舊列改成終態、再建新列」時（T8 → T9、O15 作廢後建 `ADMIN_ADJUSTMENT` 前），必須在 UPDATE 後明確 flush 再 INSERT；Hibernate 預設 INSERT 先於 UPDATE，會撞 partial unique。整合測試必測。
### 5.2 ER

```mermaid
erDiagram
    ORDERS ||--|{ ORDER_ITEMS : "groups"
    ORDER_ITEMS ||--|{ ORDER_ITEM_PETS : "binds"
    ORDER_ITEM_PETS }o--|| PETS : "pet (SD-CARE)"
    ORDER_ITEMS }o--|| SERVICE_PLANS : "plan (SD-SUPPLY)"
    ORDERS ||--o{ ORDER_ANSWERS : "questionnaire snapshot"
    ORDERS ||--o{ ORDER_PLAN_SNAPSHOTS : "quote price snapshot"
    ORDERS ||--o| ORDER_SNAPSHOTS : "media quota snapshot"
    ORDERS ||--o{ VISITS : "visits (SD-FULFILL)"
    ORDER_ITEMS ||--o{ VISITS : "expands to"
    ORDERS ||--o{ PAYMENTS : "charges and refunds"
    PAYMENTS ||--o{ PAYMENT_SUBMISSIONS : "proof uploads"
    PAYMENTS |o--o| PAYMENTS : "adjustment source"
    ORDERS ||--o{ MODIFICATION_REQUESTS : "modifications"
    MODIFICATION_REQUESTS ||--o| PAYMENTS : "supplement or refund"
    MODIFICATION_REQUESTS ||--o{ ORDER_ITEMS : "added items"
    MODIFICATION_REQUESTS |o--o| MODIFICATION_REQUESTS : "system refund source"
    ORDERS ||--o{ ORDER_LOGS : "audit"
    ORDERS ||--o{ ADMIN_TASKS : "admin tasks"
    ADMIN_TASKS }o--o| PAYMENTS : "about"
    ORDERS ||--o{ NOTIFICATIONS : "outbox (SD-NOTIFY, link only)"
```

### 5.3 刪除 / 改名總表

| 表 | 刪除 | 新增 / 取代 |
|----|-----------------|------------|
| `orders` | `items`、`adjustment_amount`、`adjustment_reason`、`paid_at`、`payout_at`、`waiting_for_owner_action`、`is_disputed`、`idempotency_key`、`plan_id`、`payment_proof_url`、`payment_proof_last_five`、`disclaimer_agreed`、`disclaimer_agreed_at`、`payment_idempotency_key`、`questionnaire_answers`、`is_deleted`、`created_by`、`updated_by` | `base_amount`、`surcharge_amount`、`discount_amount`、`pricing_notes`、`quoted_at`、`confirmed_at`（取代 `paid_at`）、`review_expires_at`、`first_service_date`、`questionnaire_status`、`questionnaire_exempt_reason`、`cancelled_at`、`cancel_reason_code`、`cancel_reason`、`completed_by`、`completion_basis_at`、`disputed_at`；保留 `total_amount`（改可 NULL）、`cancelled_by`、`completed_at`、`media_expiry_warned`（SD-CARE 使用，搬遷另議） |
| `order_snapshots` | `snapshot_original_total`、`adjustment_amount`、`snapshot_data`、`max_video_seconds`、`snapshot_unit_price`、`snapshot_plan_title`、`is_deleted`、`created_by`、`updated_by` | 單價與方案名稱移到 `order_plan_snapshots` |
| `modification_requests` | `previous_status`、`refund_proof_url`、`supplement_*`（5 欄）、`dates`、`payload`、`diff_amount`、`requested_by`、`is_deleted`、`created_by`、`updated_by`；索引 `uk_active_modification`、`idx_mod_req_supplement_idempotency` | §5.1.1 第 2 段新欄位；憑證移到 `payment_submissions` |
| `order_logs` | `operator_id`（VARCHAR） | `operator_role`、`operator_user_id` |
| 新表 | — | `order_items`、`order_item_pets`、`order_answers`、`order_plan_snapshots`、`payments`、`payment_submissions`、`admin_tasks`、`idempotency_records` |
| 不動 | `idempotency_keys`（KYC、照護記事 / 媒體、照護日誌仍使用；改寫後由各自 SD 移除依賴，§11） | — |

---

## 6. API 契約

### 6.1 共通規則

| 項目 | 規則 |
|------|------|
| 身分 | 一律取自 token（`TokenContext.getUserId()`）；body / query 不收代表呼叫者的 `ownerId` / `sitterId`。E1 的 `sitterId` 與 E31 路徑的 `sitterId` 是「操作對象」（SD-GLOBAL-SPEC §3.4 允許的例外） |
| 角色 | `@PreAuthorize("hasRole(...)")` 標在 Controller；被拒時 Spring Security 拋 `AuthorizationDeniedException`（`AccessDeniedException` 子類），**全域** `GlobalExceptionHandler` 對映 403 `ROLE_MISMATCH`（CQ-42 已決：baseline §3.7 本為跨模組規則；其他模組 `@PreAuthorize` 被拒也改回 `ROLE_MISMATCH`，受影響測試列 §8.4）。歸屬不符由 Service 拋 `OrderException(FORBIDDEN)` → 403 `FORBIDDEN`；其他模組自行拋的一般 `AccessDeniedException` 仍對映 403 `FORBIDDEN`。混合角色端點另有 G4a（當事人錯角色）見下表 |
| 方案 | 不用 `@RequirePlan`；`PlanPolicy` 由 Service 在判斷順序第 13 步呼叫（§11 技術決策 5） |
| 欄位驗證 | Request DTO **不掛** `@Valid`、`Idempotency-Key` 以 `@RequestHeader(required = false)` 讀取：Bean Validation 與必填 header 會在進入方法前回 400，早於 404 / 403，違反判斷順序。改由 `OrderRequestValidator` 在第 6 步檢查並拋 `OrderException(VALIDATION_FAILED)`。為讓格式錯誤也能延後到第 6 步，訂單 DTO 型別規則：金額欄宣告為 `BigDecimal`，validator 要求為整數（`stripTrailingZeros().scale() <= 0` 且 JSON 字面值不含小數點；`100.5`、`100.0` 都 400）與範圍；enum 語意欄（`type`、`expectedStatus`）宣告為 `String`；body 內的 UUID 欄宣告為 `String`；`@RequestPart` / `@RequestParam` 一律 `required = false`。另全域設定 `spring.jackson.deserialization.accept-float-as-int=false`（其他模組的整數欄同樣拒絕小數，受影響測試列 §8.4）。無法延後、只能在進入方法前回 400 `VALIDATION_FAILED` 的情況（可接受，早於 404 / 403）：JSON 無法解析、路徑 UUID 格式錯（`MethodArgumentTypeMismatchException`）、非 multipart 卻打上傳端點、body 超過 64 KB |
| 伺服器資料相依的 400 | 需讀訂單快照或目前行程才能判斷的上限（E17 / E20 的新總額 > 999,999、同方案同日合計 > 3、變更後日期總數 > 60）依 PRD-016 BR-28 放在 G6（鎖外讀值），取鎖後**重驗一次**，不符仍回 400；E1 / E6 的 `baseAmount` / `totalAmount` 上限依 baseline §3.7 註記放在第 12 步 |
| null 欄位 | `spring.jackson.default-property-inclusion: non-null`：回應中值為 null 的欄位**不輸出**（含冪等回放 body）；本文件標 `\| null` 的欄位前端以「缺欄位」視為 null |
| 冪等 | 標註 `@Idempotent` 的端點必帶 `Idempotency-Key`（1–128 個可見 ASCII 字元），見 §6.2「冪等」欄；機制屬 SD-GLOBAL-SPEC §2.4，三段式見 §3.6.2 |
| 時間 / 金額 | ISO-8601（UTC，`Z` 結尾）；日期 `YYYY-MM-DD`（Asia/Taipei）；金額為整數 TWD（畫面與通知格式見 SD-FRONTEND-SPEC §6.4.1） |
| 去頭尾空白 | 本文件所有「去前後空白」「去頭尾空白」一律指 SD-GLOBAL-SPEC §2.7（等同 Java `String.strip()`，含 U+3000 全形空白、U+00A0）；字數以 strip 後的 Unicode code point 計；儲存 strip 後的值 |
| 分頁 | `page`（0 起）、`size`（預設 20，上限 50）；回應 `{ "content": [], "page", "size", "totalElements" }` |
| 錯誤回應 | `{ "code": "<錯誤碼>", "message": "<中文訊息>", "payload": { ... }, "traceId", "timestamp" }`，**全域採用**（CQ-42 已決，含 `authenticationEntryPoint` / `accessDeniedHandler`，§8.3 D7）；`payload` 欄位見 §6.5；比對「回應一致」時不含 `traceId` / `timestamp`（PRD-005 EX-5） |
| `ORDER_BUSY` | 另帶標頭 `Retry-After: 1` |
| multipart 上限 | 全域容器上限 `spring.servlet.multipart.max-file-size=20MB`、`max-request-size=21MB`、`server.tomcat.max-swallow-size=21MB`（Spring 預設單檔 1 MB 會讓 5 MB 憑證進不了 E11）；**5 MB 上限由 E11 自行檢查**回 422 `PROOF_FILE_TOO_LARGE`（CQ-42 已決）。超過 20 MB 的請求由全域 `MaxUploadSizeExceededException` 回 400 `VALIDATION_FAILED`（只發生在繞過前端直接呼叫，早於 404 / 403，可接受）。其他模組的上傳端點需自行檢查各自上限（列 §8.4） |

**判斷順序代號**（baseline §3.7；G4a 為 CQ-40 補充的混合角色步驟；以下各端點只寫 G6 之後的專屬檢查）：

| 代號 | 檢查 | 拋出位置 |
|------|------|---------|
| G1 | 401 `UNAUTHENTICATED` | 未帶 / 無效 token 打 `authenticated()` 路徑：`ExceptionTranslationFilter` → `authenticationEntryPoint`（改寫為 §6.1 格式，§8.3 D7）；permitAll 路徑上呼叫 `TokenContext.getUserId()` → `GlobalExceptionHandler` |
| G2 | 冪等回放 | `IdempotencyInterceptor` |
| G3 | 403 `ROLE_MISMATCH` | `@PreAuthorize` |
| G4 | 404 `NOT_FOUND`（訂單、路徑子資源；子資源不屬路徑訂單也是 404） | Service，`OrderException(NOT_FOUND)` |
| G4a | 403 `ROLE_MISMATCH`：token `userId` 是此訂單的 owner 或 sitter，但 `currentRole` 不是其在此訂單的當事人角色（例：該單保母以 OWNER token 呼叫 E14、E17）（CQ-40 已決） | Service，`OrderException(ROLE_MISMATCH)`；只在允許 OWNER 與 SITTER 兩種角色的端點（E2、E10–E15、E17–E19、E21、E22、E24、E32）需要，單一角色端點已由 G3 擋下 |
| G5 | 403 `FORBIDDEN`（非當事人；ADMIN 不在可讀範圍；當事人且角色正確但非此動作的操作方，例：保母以 SITTER 上傳 CHARGE、飼主確認 CHARGE） | Service，`OrderException(FORBIDDEN)` |
| G6 | 400 `VALIDATION_FAILED`（含缺 `Idempotency-Key`） | `OrderRequestValidator` |
| G7 | 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` | `IdempotencyService.claim`，`IdempotencyException` |
| L | 取訂單鎖；逾時 409 `ORDER_BUSY` | `OrderLockService`，`OrderBusyException` |

### 6.2 總表

| 代號 | Method | Path | `@PreAuthorize` | 方案 | 歸屬檢查 | 冪等 |
|------|--------|------|----------------|------|---------|------|
| E1 | POST | `/api/orders` | OWNER | 第 13 步 `SUBSCRIPTION_LOCKED` | 毛孩 `ownerId == token` | 必填 |
| E2 | GET | `/api/orders/{orderId}` | OWNER, SITTER | — | `order.owner == token`（OWNER）/ `order.sitter == token`（SITTER） | — |
| E3 | GET | `/api/orders/owner` | OWNER | — | 只查 `owner_id = token` | — |
| E4 | GET | `/api/orders/sitter` | SITTER | — | 只查 `sitter_id = token` | — |
| E5 | GET | `/api/orders/{orderId}/evaluation` | SITTER | 讀取不擋 | `order.sitter == token` | — |
| E6 | POST | `/api/orders/{orderId}/quote` | SITTER | 第 13 步 `PLAN_REQUIRED` / `SUBSCRIPTION_LOCKED` | `order.sitter == token` | 必填 |
| E7 | POST | `/api/orders/{orderId}/decline` | SITTER | 不擋 | `order.sitter == token` | 必填 |
| E8 | POST | `/api/orders/{orderId}/withdraw` | OWNER | 不擋 | `order.owner == token` | 必填 |
| E9 | POST | `/api/orders/{orderId}/sitter-cancel` | SITTER | 不擋 | `order.sitter == token` | 必填 |
| E10 | GET | `/api/orders/{orderId}/payments` | OWNER, SITTER, ADMIN | — | 當事人；ADMIN 依 `AdminOrderAccessPolicy` | — |
| E11 | POST | `/api/orders/{orderId}/payments/{paymentId}/submissions` | OWNER, SITTER | 不擋 | 當事人且為該 payment 付款方 | 必填（multipart hash） |
| E12 | GET | `/api/orders/{orderId}/payments/{paymentId}/submissions` | OWNER, SITTER, ADMIN | — | 同 E10 | — |
| E13 | GET | `/api/orders/{orderId}/payments/{paymentId}/submissions/{submissionId}/proof-url` | OWNER, SITTER, ADMIN | — | 同 E10 | — |
| E14 | POST | `/api/orders/{orderId}/payments/{paymentId}/verify` | OWNER, SITTER | 不擋 | 當事人且為該 payment 收款方 | 必填 |
| E15 | POST | `/api/orders/{orderId}/payments/{paymentId}/reject` | OWNER, SITTER | 不擋 | 當事人；僅 CHARGE 的收款方（SITTER） | 必填 |
| E16 | POST | `/api/admin/orders/{orderId}/payments/{paymentId}/void` | ADMIN | — | payment 為 INITIAL 且該訂單有 OPEN `INITIAL_PAYMENT_UNVERIFIED` 待辦 | 必填 |
| E17 | POST | `/api/orders/{orderId}/modifications` | OWNER, SITTER | SITTER 第 13 步 `PLAN_REQUIRED`（鎖定依 FREE） | 當事人 | 必填 |
| E18 | GET | `/api/orders/{orderId}/modifications` | OWNER, SITTER, ADMIN | — | 同 E10 | — |
| E19 | GET | `/api/orders/{orderId}/modifications/{modificationId}` | OWNER, SITTER, ADMIN | — | 同 E10 | — |
| E20 | POST | `/api/orders/{orderId}/modifications/{modificationId}/quote` | SITTER | 第 13 步 `PLAN_REQUIRED` | `order.sitter == token` | 必填 |
| E21 | POST | `/api/orders/{orderId}/modifications/{modificationId}/reject` | OWNER, SITTER | 不擋 | 當事人 | 必填 |
| E22 | POST | `/api/orders/{orderId}/modifications/{modificationId}/withdraw` | OWNER, SITTER | 不擋 | 當事人且為發起者 | 必填 |
| E23 | POST | `/api/orders/{orderId}/modifications/{modificationId}/accept` | OWNER | 不重驗 | `order.owner == token` | 必填 |
| E24 | POST | `/api/orders/{orderId}/payment-disputes` | OWNER, SITTER | 不擋 | 當事人 | 必填 |
| E25 | POST | `/api/orders/{orderId}/complete` | OWNER | — | `order.owner == token` | 必填 |
| E26 | POST | `/api/orders/{orderId}/service-disputes` | OWNER | — | `order.owner == token` | 必填 |
| E27 | GET | `/api/admin/orders/{orderId}` | ADMIN | — | `AdminOrderAccessPolicy` | — |
| E28 | GET | `/api/admin/tasks` | ADMIN | — | — | — |
| E29 | POST | `/api/admin/orders/{orderId}/mediation` | ADMIN | — | 訂單 `DISPUTED`（可讀範圍） | 必填 |
| E30 | GET | `/api/orders/sitter/ledger` | SITTER | — | 只查 `sitter_id = token` | — |
| E31 | GET | `/api/sitters/{sitterId}/booking-context` | 匿名可（Optional JWT） | — | — | — |
| E32 | POST | `/api/orders/{orderId}/modifications/preview` | OWNER, SITTER | SITTER 第 13 步 `PLAN_REQUIRED`（同 E17） | 當事人（同 E17） | 不適用（唯讀，不掛 `@Idempotent`） |
| E33 | POST | `/api/orders/{orderId}/modifications/{modificationId}/quote/preview` | SITTER | 第 13 步 `PLAN_REQUIRED`（同 E20） | `order.sitter == token` | 不適用（唯讀，不掛 `@Idempotent`） |
| C1–C10 | POST | `/api/internal/cron/...`（§8.1） | `ROLE_INTERNAL`（`InternalSecretFilter`） | — | — | 不適用（以重驗保證可重跑） |

共 **33 支使用者端點 + 10 支排程端點**（E32 / E33 為 2026-11-22 新增的唯讀試算端點）。

- 混合角色端點的歸屬檢查一律：非當事人 → `FORBIDDEN`；當事人但 `currentRole` 不是其當事人角色 → `ROLE_MISMATCH`（G4a）；當事人且角色正確但方向 / 操作方不符 → `FORBIDDEN`（G5）。

### 6.3 端點契約

> 各端點的「錯誤」欄依判斷順序列 G6 之後的專屬項；G1–G7 依 §6.1 適用於所有寫入端點（GET 只有 G1、G3、G4、G5 與查詢參數 400）。錯誤碼 payload 見 §6.5。

**服務期間口徑（E2 / E3 / E4 / E27 / E30 共用；PRD-009 BR-27；2027-01-01，M41）**

五個端點的 `firstServiceDate` / `lastServiceDate`（`YYYY-MM-DD`，Asia/Taipei 日期）一律由 `ServicePeriodResolver`（§2.4.2）依下列順序計算，依讀取當下的行程狀態，不快照：

| 情況 | `firstServiceDate` | `lastServiceDate` |
|------|-------------------|-------------------|
| 有有效行程（`visits.status ≠ CANCELLED`；`PENDING`、`IN_PROGRESS`、`DONE`、`CLOSED_BY_SYSTEM` 都算，baseline §3.1） | 有效行程最早的 `service_date` | 有效行程最晚的 `service_date` |
| 無有效行程（例：服務開始前取消、O10 整筆取消、O17 調解取消，取消的共同附帶動作已把 `PENDING` 行程全部取消） | 原預約首日 = `order_items.source = 'BOOKING'` 各列 `service_dates` 最早日（= `orders.first_service_date`，§5.1.2） | 原預約末日 = BOOKING 列 `service_dates` 最晚日 |
| 資料異常：無有效行程且無 BOOKING 列（正式流程不會發生；只見於測試直接造資料） | `orders.first_service_date`（`NOT NULL`） | 同首日 |

- 兩個欄位**永不為 null**；前端「—」只是防呆（SD-FRONTEND-SPEC §6.4.2），不是業務情境。
- 不得以「含 `CANCELLED` 的全部行程取 MIN / MAX」代替 fallback，也不得把 `source = 'MODIFICATION'` 的日期算進原預約（PRD-009 BR-27 反例：O1 行程 12-10 ~ 12-12，變更 `SETTLED` 新增 12-13，之後 O10 整筆取消 → `2026-12-10` / `2026-12-12`）。
- 有有效行程時不讀 `orders.first_service_date`（原首日行程被變更取消後，首日改為下一個有效行程日）。
- 本口徑只管服務期間顯示；baseline §5「首日」與依其寫入的期限欄位不變。
- 取代現況三處各自的 fallback（E2 首日讀 `first_service_date`、無有效行程時末日 null；E3 / E4 首日讀 `first_service_date`、末日退回全部群組日期最大值；E30 無有效行程時首末皆 `first_service_date`），§8.4.2 M41。

#### E1 `POST /api/orders`（O1）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `sitterId` | UUID | ✓ | 預約對象 |
| `groups[]` | array | ✓ | 1–10 組（PRD-005 BR-18） |
| `groups[].planId` | UUID | ✓ | |
| `groups[].dates[]` | date[] | ✓ | 1 筆以上；全部群組日期合計 ≤ 60；同方案同日只能出現在一組 |
| `groups[].dailyCount` | int | ✓ | 1–3 |
| `groups[].petIds[]` | UUID[] | ✓ | ≥ 1（payload `groupIndex`） |
| `answers[]` | array | | 每題 `questionId` + `value`（字串或字串陣列）；同一 `questionId` 不得重複 |
| `expectedAmount` | int | ✓ | 畫面試算值 |

Response 201：`{ "orderId", "status": "PENDING", "baseAmount", "reviewExpiresAt", "questionnaireStatus" }`

錯誤（G4 起）：404 保母不存在 → 404 任一毛孩不存在或已刪除 → 403 毛孩非本人 → 400（`Idempotency-Key`、群組 / 日期 / `petIds` 空、`dailyCount`、群組數、日期總數、同方案同日、`questionId` 重複、日期格式）→ G7 → 422 `SELF_BOOKING_NOT_ALLOWED` → 403 `SITTER_NOT_BOOKABLE`（`reason` = `NOT_VERIFIED` / `UNAVAILABLE`）→ 422 `MONTHLY_QUOTA_REACHED` → 422 `PENDING_ORDER_LIMIT_REACHED`（`limit`）→ 422 `PLAN_NOT_BOOKABLE` → 422 `INVALID_VISIT_DATE`（`dates`、`reason`）→ 409 `QUESTIONNAIRE_CHANGED`（`questions`）→ 400 答案長度（`questionId`）→ 400 `field=baseAmount`、`max=999999` → 409 `PRICE_CHANGED`（`baseAmount`）→ 403 `SUBSCRIPTION_LOCKED`。不取訂單鎖（新建）。

**同時 `PENDING` 上限（2026-11-22，NFR-003 CQ-43、PRD-005 BR-26）**：交易 B 中、`MONTHLY_QUOTA_REACHED` 判斷之後（PRD-005 §4.4 步驟 3.8.3），計數（不加鎖；同一飼主多裝置並行送單可能短暫超過 3 張，依使用者 2026-11-22 決定不處理） `orders WHERE owner_id = :token AND sitter_id = :sitterId AND status = 'PENDING'`（走 `ix_orders_owner_list`，不需新索引）；計數 ≥ `app.order.owner-pending-per-sitter-max`（3）→ `OrderException(PENDING_ORDER_LIMIT_REACHED)` → 422，payload `{ "limit": 3 }`，冪等紀錄存錯誤回應（同 key 重送回放 422，前端重新送單須換新 key）。只計 `PENDING`；`PENDING_PAYMENT` 之後不計。不同飼主之間互不影響，與已定案的「不做接單容量控管」無關（這是飼主端濫用防護）。判斷位置已依 PRD-005 BR-26 回修。

#### E2 `GET /api/orders/{orderId}`

Response 200：`{ "orderId", "status", "role": "OWNER|SITTER", "counterpart": { "userId", "displayName" }, "firstServiceDate", "lastServiceDate", "reviewExpiresAt", "baseAmount", "quote": { "original": { "baseAmount", "surchargeAmount", "discountAmount", "pricingNotes", "totalAmount", "quotedAt" }, "adjustments": [ { "modificationId", "kind", "type", "effectiveAt", "removedVisitDates", "addedItems": [ { "date", "planTitle", "dailyCount" } ], "totalBefore", "totalAfter", "amountChange" } ], "totalAmount", "quotedAt" } | null, "sitterTier", "modificationPricingMode", "groups": [ { "orderItemId", "source", "planId", "planTitle", "unitPrice", "bookableFrom", "bookableTo", "dates", "dailyCount", "pets": [ { "petId", "name", "type", "deleted" } ] } ], "visits": [ { "visitId", "serviceDate", "planId", "status", "completedAt", "careLogSubmitted" } ], "questionnaireStatus", "questionnaireExemptReason", "payments": [ 摘要同 E10 但不含帳號快照 ], "openModification": { "modificationId", "status", "initiatedBy" } | null, "cancellation": { "cancelledBy", "reasonCode", "reason", "cancelledAt" } | null, "mediation": { "outcome": "COMPLETED|CANCELLED", "mediatedAt", "basis", "adjustments": [ { "paymentId", "amount", "source": "MANUAL|EXPORTED_REFUND" } ] } | null, "completedAt", "disputeWindowEndsAt", "netPaid", "serverTime", "completionHint": { "code", "autoCompleteAt" } | null, "allowedActions": [ "WITHDRAW", "DECLINE", "QUOTE", "SITTER_CANCEL", "REQUEST_MODIFICATION", "COMPLETE", "REPORT_SERVICE_ISSUE", "PAYMENT_DISPUTE" ] }`

- **報價明細三段**（使用者決定 2026-11-22，畫面 `owner-order-detail-quote-breakdown` 雙方共用）：`quote.original` = O2 當下的 `base_amount` / `surcharge_amount` / `discount_amount` / `pricing_notes`，原總額 = `base + surcharge − discount`（O2 後這三欄不再改，不需新欄位）；`quote.adjustments[]` 依 `effectiveAt` 正序列出每一筆改變總額的事件：`kind=SETTLED`（一般變更 `SETTLED`，`totalAfter = new_total_amount`，`effectiveAt = ended_at`）與 `kind=SUPPLEMENT_EXPIRED`（補款逾時重算，`totalBefore` / `totalAfter` 取自該筆 `SUPPLEMENT_EXPIRED` log 的 `totalAmountBefore` / `totalAmountAfter`）；`initiated_by=SYSTEM` 的退款變更 `SETTLED` 不改總額，不列入；`amountChange = 0` 的事件（例：純新增變更的補款逾時）不列入；`totalBefore` 為前一列 `totalAfter`（第一列為原總額），`amountChange = totalAfter − totalBefore`；`removedVisitDates` / `addedItems` 取自該變更的 `quoted_content`（`SUPPLEMENT_EXPIRED` 列只有被取消行程的日期）。
- `quote.totalAmount` 為**目前生效**的 `orders.total_amount`（報價後；變更 `SETTLED` 或補款逾時重算後即為新值），必等於最後一列 `totalAfter`（無調整時等於原總額）；`groups[].unitPrice`：報價後取 `order_plan_snapshots.unit_price`，報價前取送單時的 `order_items.booked_unit_price`。
- 變更精靈資料：`groups[].bookableFrom` / `bookableTo` 為該方案目前的可預約區間，只在保母當下 PRO / ULTIMATE 且未鎖定時回傳（否則 null，表示常態開放，PRD-016 BR-14），**雙方都回傳**（飼主在精靈新增行程需要；與 E31 公開預約頁對飼主揭露區間一致，只給日期不給等級）；`sitterTier`（FREE / BASIC / PRO / ULTIMATE）與 `modificationPricingMode`（`SYSTEM_ONLY` / `CUSTOM_ALLOWED`，鎖定時一律 `SYSTEM_ONLY`）**只在 SITTER 呼叫時回傳**，供 E17 / E20 是否顯示加價 / 折扣欄；OWNER 不回傳（不揭露保母訂閱狀態，PRD-005 BR-23）。精靈所需資料一律由 E2 提供，不另設 E17 context 端點。
- `cancellation.reasonCode` 列舉（與 §5.1.1 `ck_orders_cancel_code` 一致）：`OWNER_WITHDRAWN`（O3 撤回 / O6）、`SITTER_DECLINED`（O3 婉拒）、`REVIEW_EXPIRED`（O4）、`SITTER_CANCELLED`（O7）、`PAYMENT_EXPIRED`（O8）、`ADMIN_VOIDED`（O16）、`MODIFICATION`（O10）、`ADMIN_MEDIATED`（O17）。
- `questionnaireStatus`（`NOT_REQUIRED` / `COMPLETED`）、`questionnaireExemptReason`（`REGULAR_OWNER` / `SITTER_LISTED` / `NO_ACTIVE_QUESTIONS`；`COMPLETED` 時為 null 不輸出）：讀 O1 寫入值，不重算；OWNER 與 SITTER 都回傳。`SITTER_LISTED` 照實回給飼主本人（PRD-001 CQ-25：熟客名單只對第三人不揭露）；回應不含名單本身的任何資訊（Email、項目 id、加入時間）。前端遇未知值不得退回任何既有文案（§9.2）。
- `counterpart.displayName`：OWNER 呼叫時為保母名稱，SITTER 呼叫時為飼主顯示稱呼。`firstServiceDate` / `lastServiceDate` 依上方「服務期間口徑」（有效行程首末；無有效行程為原預約首末日；不為 null；2027-01-01，M41）；`visits[]` 只列有效行程；有有效行程時與服務期間取自同一份資料（首末 = `visits[]` 最早 / 最晚 `serviceDate`），無有效行程時 `visits[]` 為空、服務期間改取 BOOKING 原預約首末日（R8-8）。
- `disputeWindowEndsAt` = `completion_basis_at + 48h`（飼主端「可回報問題至」、保母端「預計自動結案時間」，兩者同一時間點）；只在訂單 `IN_PROGRESS`、所有有效行程已結束且無未結束變更時回傳，否則為 null（不輸出）（PRD-009 BR-21）。
- `visits[].careLogSubmitted`：行程日誌是否已送出，取自 SD-FULFILL `VisitView.careLogSubmitted`（PRD-009 BR-24、§4.1）。
- `serverTime`：產生本回應時注入 `Clock` 的時間（ISO-8601）。`completionHint`、`allowedActions`、`disputeWindowEndsAt` 全部以這同一個時間點、同一次讀取的資料計算，畫面不得自行以瀏覽器時間或 HTTP `Date` 標頭判斷（SD-FULFILL CQ-10）。
- `completionHint`（只對 OWNER、訂單 `IN_PROGRESS` 時回傳；PRD-009 §4.1 依序取第一個成立者）：(i) 有未結束變更 → `MODIFICATION_IN_PROGRESS`；(ii) 有效行程有 `PENDING` / `IN_PROGRESS` → `VISITS_NOT_FINISHED`；(iii) 有效行程皆已結束、有 `DONE` 行程日誌未送出且 `serverTime ≥ completed_at + CARE_LOG_EDIT_HOURS` → `CARE_LOG_EXPIRED`（帶 `autoCompleteAt` = `completion_basis_at + AUTO_COMPLETE_HOURS`）；(iv) 有 `DONE` 行程日誌未送出但仍在編輯期 → `CARE_LOG_PENDING`；(v) 以上皆不成立 → `null`，且 `allowedActions` 含 `COMPLETE`。日誌送出狀態與期限取自 SD-FULFILL `VisitQueryService.listVisits`。
- **`mediation`（2026-12-24，PRD-020 §4.6、BR-15）**：只在訂單經 O15 / O17 結束時回傳（判定 = 有一筆 `order_logs.action_type = 'ORDER_MEDIATED'`；每單至多一筆，因 E29 只在 `DISPUTED` 可執行且執行後即終態），否則為 null 不輸出。OWNER、SITTER（E2）與 ADMIN（E27）回傳內容相同。`outcome` = 該 log payload `outcome`；`mediatedAt` = O15 取 `orders.completed_at`（= `AdminOrderService` 的 `now`）、O17 取 `orders.cancelled_at`（`OrderCancellationApplier` 另取一次 `Clock` 寫入）；兩者都是訂單終態時間，畫面上調解時間與結案 / 取消時間一致。**不取** log `created_at`：`OrderLogWriter.write` 也另呼叫一次 `Clock`，與終態時間相差數毫秒（審查第 3 輪 O-4、第 4 輪 R4-2，程式已查證）；`basis` = 該 log payload `basis`（strip 後全文，1–500 字）；`adjustments[]` = 本訂單 `purpose = 'ADMIN_ADJUSTMENT'` 的 payments，依 `created_at` 正序；同一 `created_at` 時 `EXPORTED_REFUND` 在前、`MANUAL` 在後（`created_at` 由 `AuditedEntity` 的 `@CreatedDate` 取注入的 `Clock` 寫入，不走 DB `DEFAULT now()`；E29 同一交易寫入的多筆可能同一時間（固定 / 粗粒度 Clock），只靠 `id`（UUID）排序時順序隨機；補登先列、手動調解退款列在最後，與 E29 處理順序一致）；再相同依 `id` 正序（以 UUID 字串比較，等同 PostgreSQL uuid 的無號序；Java `UUID.compareTo` 為有號比較，不用）（2026-12-25 決定，M37），`source` = `source_payment_id IS NULL` → `MANUAL`（手動調解退款，每單至多一筆，`ux_payments_adjustment_manual`），非 null → `EXPORTED_REFUND`（已匯出退款的等額補登）；沒有則為空陣列（畫面顯示「無調解退款」）。資料來源全部是既有欄位（§11.4「調解結果的資料來源」），不需遷移；判定與讀取只在可能是調解結案時才查：`status = COMPLETED` 且 `completed_by = ADMIN`，或 `status = CANCELLED` 且 `cancel_reason_code = ADMIN_MEDIATED`；符合時多 1 次 `order_logs` 查詢（`order_id` + `action_type`，走既有 `ix_order_logs_action`），其他訂單（含所有非終態）不查（審查第 3 輪 O-6）。payments 沿用 E2 既有那次查詢。2026-12-24 之前已調解的訂單：舊程式一律寫入 `basis` 鍵，未手動調整時值為 JSON `null`，因此退回條件為「payload `basis` **缺鍵或為 null**」（審查第 3 輪 O-5，程式已查證）：`basis` 退回該筆 `MANUAL` payment 的 `adjustment_basis`，仍無則不輸出（前端顯示「（未記錄）」，CQ-54）。O17 的 `cancellation.reasonCode = ADMIN_MEDIATED` 照常回傳，畫面取消結果顯示「平台調解後取消」（PRD-020 §4.6 第 2 點）。
- `allowedActions` 只是畫面提示，由同一套前置條件計算；後端每個寫入端點仍各自檢查。錯誤：G1、G3（ADMIN → `ROLE_MISMATCH`，ADMIN 走 E27）、G4、G5。

#### E3 `GET /api/orders/owner`、E4 `GET /api/orders/sitter`

Query：`tab` = `EVALUATING`（`PENDING`、`PENDING_PAYMENT`）/ `ACTIVE`（`CONFIRMED`、`IN_PROGRESS`、`DISPUTED`）/ `HISTORY`（`COMPLETED`、`CANCELLED`），對應 baseline §3.1；`page`、`size`（預設 20，前端「載入更多」）。`tab=HISTORY` 另可帶：`status`（`COMPLETED` / `CANCELLED`，選填）、`month`（`YYYY-MM`，依終態時間 `completed_at` / `cancelled_at` 的 Asia/Taipei 自然月，選填；預設不篩月份）（PRD-009 BR-23）。

Response 200（分頁）：`{ "content", "page", "size", "totalElements", "serverMonth" }`；`content[]` = `{ "orderId", "status", "counterpartName", "firstServiceDate", "lastServiceDate", "baseAmount", "totalAmount", "hasOpenModification", "initialPaymentStatus", "createdAt", "terminalAt", "netPaid" }`。`firstServiceDate` / `lastServiceDate` 依本節開頭「服務期間口徑」（所有 `tab` 相同；整頁以 `ServicePeriodResolver` 批次計算，2027-01-01，M41）。`serverMonth`（`YYYY-MM`）= 注入 `Clock` 換算 Asia/Taipei 的當下月份，語意同 E30，所有 `tab` 都回傳。`terminalAt` = `completed_at` 或 `cancelled_at`、`netPaid` = 已收淨額，只在 `tab=HISTORY` 回傳。排序：`EVALUATING` / `ACTIVE` 依 `created_at` 倒序；`HISTORY` 依 `terminalAt` 新到舊（索引 `ix_orders_owner_terminal` / `ix_orders_sitter_terminal`）。`content` 為空時前端顯示 PRD-009 定義的空狀態。錯誤：G1、G3、400（`tab` / `status` / `month` / 分頁參數）。

#### E5 `GET /api/orders/{orderId}/evaluation`

Response 200：`{ "orderId", "status", "reviewExpiresAt", "baseAmount", "owner": { "displayName" }, "isRegularOwner", "groups": [ 同 E2，含毛孩與 deleted ], "questionnaire": { "status", "exemptReason", "answers": [ { "questionId", "questionText", "questionType", "answer" } ] }, "precheck": { "subscriptionLocked", "quotaReached", "payoutAccountMissing", "reviewExpired", "planAllowsAdjustment" }, "serverTime" }`

- `questionnaire.status` / `questionnaire.exemptReason` 值域同 E2（`exemptReason` 三值，`COMPLETED` 時不輸出），讀 O1 寫入值；飼主之後被移出熟客名單，仍回 `SITTER_LISTED`（PRD-006 BR-2）。`isRegularOwner` 即時查 `ix_orders_owner_sitter_completed`（只依 `COMPLETED` 訂單），與熟客名單無關：`SITTER_LISTED` 的飼主若無 `COMPLETED` 訂單則為 false（PRD-006 BR-3、PRD-001 CQ-26）。本端點不呼叫 `RegularListQuery`。
- `questionnaire.answers`：讀 `order_answers`（依 `sort_order`）；`NOT_REQUIRED`（三種免填原因皆同）時 O1 不寫答案，固定回空陣列 `[]`（欄位仍輸出，不為 null）。

錯誤：G1、G3、G4、G5。`precheck` 只供畫面停用按鈕（PRD-006 AC-1.5），報價時仍強制檢查；`reviewExpired` = `serverTime ≥ review_expires_at`，與其他預檢以同一個注入 `Clock` 時間點計算。`subscriptionLocked` / `quotaReached` / `payoutAccountMissing` 任一為 true 時，畫面三顆報價按鈕（原價接單、調整價格、送出報價）**全部停用**，優先於 PRD-006 AC-3.2 的「FREE / BASIC 調價鈕可點並顯示升級提示」（使用者決定 2026-11-22，PRD-006 選 A）；`quotaReached` 時預檢提示附升級入口（§9.1）。

#### E6 `POST /api/orders/{orderId}/quote`（O2）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `expectedAmount` | int | ✓ | 畫面上的原始試算 |
| `surchargeAmount` | int | | 0–999,999，預設 0 |
| `discountAmount` | int | | 0–999,999，預設 0 |
| `pricingNotes` | string | 調整 > 0 時必填 | 去前後空白 1–200 字 |

Response 200：`{ "orderId", "status": "PENDING_PAYMENT", "baseAmount", "surchargeAmount", "discountAmount", "totalAmount", "quotedAt", "payment": { "paymentId", "amount", "dueAt", "escalateAt" } }`

錯誤：G6（`expectedAmount` 缺、調整範圍、原因）→ G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `DEADLINE_PASSED`（`REVIEW_EXPIRES_AT`）→ 409 `FIRST_VISIT_DATE_PASSED` → 422 `MONTHLY_QUOTA_REACHED` → 422 `PAYOUT_ACCOUNT_REQUIRED` → 409 `PRICE_CHANGED`（`baseAmount`、`totalAmount`）→ 422 `INVALID_QUOTE_AMOUNT` / 400 `field=totalAmount` → 403 `PLAN_REQUIRED`（帶調整且 FREE / BASIC）→ 403 `SUBSCRIPTION_LOCKED`。

#### E7 `POST /api/orders/{orderId}/decline`（O3 SITTER）

Request：`reason` string 必填，以 `String.strip()`（SD-GLOBAL-SPEC §2.7）去頭尾空白後以 Unicode code point 計 1–200 字，存 strip 後的值。Response 200：`{ "orderId", "status": "CANCELLED", "cancelledBy": "SITTER" }`

錯誤：G6（`reason`）→ G7 → L（逾時 409 `ORDER_BUSY`）→ 409 `ORDER_STATE_CONFLICT`（非 `PENDING`）。不檢查期限、鎖定、額度。

#### E8 `POST /api/orders/{orderId}/withdraw`（O3 OWNER / O6）

Request：`expectedStatus`（必填；缺少或不是七種主狀態之一 → 400 `VALIDATION_FAILED`，`field=expectedStatus`；是合法主狀態但不是 `PENDING` / `PENDING_PAYMENT` → 進入狀態檢查回 409 `ORDER_STATE_CONFLICT`）；`reason`（選填，`String.strip()` 後 ≤ 200 code point，strip 後為空 → null，存 strip 後的值）。Response 200：`{ "orderId", "status": "CANCELLED", "cancelledBy": "OWNER" }`

錯誤：G6（`expectedStatus`、`reason`）→ G7 → L → 409 `ORDER_STATE_CONFLICT`（非 `PENDING` / `PENDING_PAYMENT`，或 ≠ `expectedStatus`）→ 409 `PAYMENT_ALREADY_SUBMITTED`。不檢查期限。

#### E9 `POST /api/orders/{orderId}/sitter-cancel`（O7）

Request：`reason` 必填，`String.strip()` 後以 code point 計 1–200 字，存 strip 後的值。Response 200：`{ "orderId", "status": "CANCELLED", "cancelledBy": "SITTER" }`

錯誤：G6 → G7 → L（逾時 409 `ORDER_BUSY`）→ 409 `ORDER_STATE_CONFLICT`（非 `PENDING_PAYMENT`）→ 409 `PAYMENT_ALREADY_SUBMITTED`。

#### E10 `GET /api/orders/{orderId}/payments`

Response 200：`[ { "paymentId", "direction", "purpose", "method", "amount", "status", "dueAt", "escalateAt", "accountSnapshot": { "bankCode", "branch", "accountNumber", "accountName" } | null, "currentSubmissionId", "createdAt", "verifiedAt", "voidedAt", "allowedActions": [ "UPLOAD", "VERIFY", "REJECT" ] } ]`，`created_at` 由舊到新。

- **快照可見規則**（2027-01-01 修訂，PRD-007 BR-2、§4.1、baseline §1.2 CQ-86；M41）：`accountSnapshot` 只在下列條件成立時解密回傳，其餘一律 null——依 §6.1「null 不輸出」，回應中**該欄位不存在**（不是 JSON `null`）。測試斷言方式（R8-3，供 `/ts`、`/e2e-write`、`/dev` 引用）：E2E / TS 用 `expect(p).not.toHaveProperty('accountSnapshot')`，後端用 `JsonNode.has("accountSnapshot") == false`；不得用 `toBeNull()`（實際值為 `undefined`，會失敗）或 `JsonNode.get(...)` 比對 `NullNode`。本節表內「null」皆指此意。判斷在後端（`PaymentViews`），不只前端隱藏；只看 payment `direction`、`status` 與檢視者角色（E10 取自 token 經 `PaymentQueryService.readerRole`、E27 固定 `ADMIN`），不看訂單主狀態（訂單 `DISPUTED` 期間 `UNPAID` / `SUBMITTED` 的 CHARGE 照樣回傳）：

| 檢視者 | CHARGE `UNPAID` / `SUBMITTED` | CHARGE `VERIFIED` / `VOID` | REFUND（任何狀態，含 `ADMIN_ADJUSTMENT`） |
|-------|------------------------------|---------------------------|------------------------------------------|
| 付款方、收款方（OWNER / SITTER 當事人） | 四欄位 | null（例：INITIAL 已核對、O6 / O7 / O8 / O16 作廢、補款逾時 T8、E29 調解作廢 `SUBMITTED` 補款） | null |
| 可讀範圍 ADMIN（`AdminOrderAccessPolicy`） | 四欄位 | 四欄位（含待辦 `RESOLVED`、訂單結案 / 取消後；使用者 2026-11-22 確認不遮蔽） | null |

  駁回使 payment `SUBMITTED → UNPAID` 後當事人恢復取得快照（付款方需依快照重匯，PRD-007 AC-2.3）。條件不成立時不呼叫 `PayoutSnapshotCipher.decrypt`（不解密、不落 log）。E2 `payments` 摘要一律不含快照（不變）。舉證改以 submission 歷史（後五碼、憑證圖片，永久可讀）與 ADMIN 可讀快照為準（PRD-007 CQ-19）。REFUND 一律 null（平台不存飼主帳號，PRD-007 BR-2）。退款帳號提示文案不由 E10 回傳，由前端依本回應的 `purpose`、`status` 與檢視者角色衍生（2026-12-28，PRD-007 §4.1、CQ-17；規則見 §9.2「退款帳號提示」，M40）：只在 `purpose=MODIFICATION_REFUND` 且 `status` 為 `UNPAID` / `SUBMITTED` 時，SITTER 顯示「退款帳號請與飼主自行聯繫」、OWNER 顯示「請將退款帳號提供給保母」，ADMIN 不顯示；`ADMIN_ADJUSTMENT`、`VERIFIED`、`VOID` 任何角色不顯示。E10 回應不變。
- 錯誤：G1、G3、G4、G5（ADMIN 不在可讀範圍 → 403）。

#### E11 `POST /api/orders/{orderId}/payments/{paymentId}/submissions`（P1，multipart）

| part | 型別 | 必填 | 規則 |
|------|------|------|------|
| `disclaimerAgreed` | boolean | ✓ | 必須 `true` |
| `lastFive` | string | ✓ | `^[0-9]{5}$` |
| `file` | file | ✓ | 恰好 1 個；JPEG / PNG / WebP（magic bytes）；≤ 5 MB |

Response 201：`{ "submissionId", "paymentId", "paymentStatus": "SUBMITTED", "submittedAt" }`（不含簽名網址）

錯誤：G4a → G5（非當事人；非付款方，例：保母上傳 CHARGE。payment 為 `ADMIN_ADJUSTMENT` 時 G5 跳過方向檢查；G6、G7 照常；預檢第一步回 409 `PAYMENT_STATE_CONFLICT`，PRD-007 §3）→ G6（免責、後五碼、檔案數）→ G7 → 預檢（不取鎖）：409 `ORDER_STATE_CONFLICT`（`DISPUTED`）→ 409 `PAYMENT_STATE_CONFLICT`（非 `UNPAID`、`ADMIN_ADJUSTMENT`）→ 409 `DEADLINE_PASSED`（`PAYMENT_DUE_AT`，`receivedAt ≥ due_at`）→ 422 `PROOF_FILE_TYPE_UNSUPPORTED` / `PROOF_FILE_TOO_LARGE`（5 MB 由 E11 自行檢查）→ GCS 失敗 503 `STORAGE_UNAVAILABLE` → L → 鎖後重驗失敗 409 `ORDER_STATE_CONFLICT` / `PAYMENT_STATE_CONFLICT`（期限仍以 `receivedAt` 判斷）。

#### E12 `GET .../submissions`

Response 200：`[ { "submissionId", "status", "lastFive", "submittedAt", "disclaimerAgreedAt", "reviewedAt", "verifiedAt", "rejectReason", "voided" } ]`（`reviewedAt` = 確認或駁回時間；`verifiedAt` 只在 `ACCEPTED` 時回傳，= `reviewedAt`），`submitted_at` 倒序；`voided` = payment `VOID` 且 submission 仍 `SUBMITTED`（PRD-007 BR-24）。錯誤：G1、G3、G4（submission / payment 不屬路徑訂單 → 404）、G5。

#### E13 `GET .../submissions/{submissionId}/proof-url`

Response 200：`{ "url", "expiresAt" }`（V4 簽名網址，TTL 5 分鐘，每次重新產生；含 `response-content-type` 與 `response-content-disposition=inline`，§3.6.6）。錯誤：G1、G3、G4、G5；簽名失敗 503 `STORAGE_UNAVAILABLE`。

#### E14 `POST .../payments/{paymentId}/verify`（P2）

Request：`submissionId` UUID 必填。Response 200：`{ "paymentId", "paymentStatus": "VERIFIED", "orderStatus", "modification": { "modificationId", "status" } | null }`

錯誤：G4a → G5（非收款方；保母確認退款、飼主確認 CHARGE；`ADMIN_ADJUSTMENT` 跳過方向檢查，G6、G7 照常後回 409）→ G6 → G7 → L → 409 `ORDER_STATE_CONFLICT`（`DISPUTED`）→ 409 `PAYMENT_STATE_CONFLICT`（非 `SUBMITTED`、`submissionId` 非目前那筆、`ADMIN_ADJUSTMENT`）。不檢查日期、方案、鎖定。

#### E15 `POST .../payments/{paymentId}/reject`（P3）

Request：`submissionId` 必填；`reason` 必填 1–200 字。Response 200：`{ "paymentId", "paymentStatus": "UNPAID", "submissionId", "submissionStatus": "REJECTED" }`

錯誤：G4a → G5（REFUND 不可駁回、非收款方；先於凍結檢查）→ G6 → G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `PAYMENT_STATE_CONFLICT`（非 `SUBMITTED`、`submissionId` 非目前那筆、`ADMIN_ADJUSTMENT`）。例外：`ADMIN_ADJUSTMENT`（方向為 REFUND）跳過 G5 方向檢查，G6、G7 照常後回 409 `PAYMENT_STATE_CONFLICT`（PRD-007 §3 權限表、本文件 §3.2「對任何當事人寫入一律 409」）；PRD-007 AC-2.4「403 先於 409」只適用 `MODIFICATION_REFUND`。

#### E16 `POST /api/admin/orders/{orderId}/payments/{paymentId}/void`（O16）

Request：`reason` 必填 1–200 字。Response 200：`{ "orderId", "status": "CANCELLED", "cancelledBy": "ADMIN", "paymentStatus": "VOID" }`

錯誤：G4 → G5（payment 非 INITIAL、待辦非 OPEN；取鎖前）→ G6 → G7 → L → 409 `PAYMENT_STATE_CONFLICT`（鎖後 payment 非 `SUBMITTED` 或待辦已非 OPEN）。

#### E17 `POST /api/orders/{orderId}/modifications`（T1 OWNER / T2 SITTER）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `type` | `CHANGE` / `CANCEL_ALL` | ✓ | |
| `reason` | string | ✓ | 1–200 字 |
| `removeVisitIds[]` | UUID[] | | `CHANGE` 用；必須屬本訂單（否則 400） |
| `addItems[]` | array | | `CHANGE` 用；每筆 `date`、`planId`、`dailyCount` 1–3、`petIds[]` ≥ 1 且在本訂單毛孩範圍 |
| `surchargeAmount` / `discountAmount` / `adjustmentReason` | int / int / string | | 只有 SITTER 適用（OWNER 送出時忽略）；0–999,999；任一 > 0 時原因 1–200 字 |

Response 201：`{ "modificationId", "status": "REQUESTED|QUOTED", "initiatedBy", "expiresAt", "systemAmount", "newTotalAmount", "netPaid", "diff" }`（OWNER 發起時金額欄為 null）

錯誤：G6（含同方案同日合計 > 3、變更後日期總數 > 60、加減範圍、新總額 > 999,999）→ G7 → L → 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_IN_PROGRESS` → `MODIFICATION_NOT_ALLOWED` → 409 `VISIT_ALREADY_STARTED`（`visitIds`）→ 422 `INVALID_VISIT_DATE`（`reason=PLAN_NOT_IN_RANGE` 時表方案區間）/ `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` / `INVALID_MODIFICATION_AMOUNT` → 403 `PLAN_REQUIRED`（SITTER 帶加減且 FREE / BASIC / 鎖定）。

#### E18 `GET /api/orders/{orderId}/modifications`

Response 200：`[ { "modificationId", "type", "status", "initiatedBy", "reason", "newTotalAmount", "createdAt", "endedAt", "endedReason": "ADMIN_MEDIATED" | null } ]`，`created_at` 倒序；無變更回 `[]`。錯誤：G1、G3、G4、G5。

- `endedReason`（2026-12-27，PRD-020 BR-19）：衍生欄位，判斷式見 §3.3「`endedReason` 推導」；只有 `status=REJECTED` 且經 E29 結束的變更為 `ADMIN_MEDIATED`，其他一律 null 不輸出（§6.1；PRD-020 CQ-18）。OWNER、SITTER、ADMIN 回傳相同。新增欄位為純擴張：舊前端忽略未知欄位，部署順序先後端再前端（舊後端搭新前端時欄位缺少 → 顯示「已拒絕」，即現況）。

#### E19 `GET /api/orders/{orderId}/modifications/{modificationId}`

Response 200：`{ "modificationId", "type", "status", "initiatedBy", "reason", "requestedContent", "quotedContent", "systemAmount", "surchargeAmount", "discountAmount", "adjustmentReason", "newTotalAmount", "netPaid", "diff", "expiresAt", "endedAt", "rejectReason", "sourceModificationId", "endedReason": "ADMIN_MEDIATED" | null, "payment": { "paymentId", "direction", "purpose", "amount", "status", "dueAt" } | null, "disputeAvailableAt", "allowedActions": [ "QUOTE", "REJECT", "WITHDRAW", "ACCEPT", "PAYMENT_DISPUTE" ] }`

- `netPaid` / `diff`：`QUOTED` 前為報價時值，同意後為 `agreed_*`；`allowedActions` 依 PRD-016 §4.6 表與 `now ≥ expires_at`（全部隱藏）計算。錯誤：G1、G3、G4、G5。
- `requestedContent` / `quotedContent`：`{ "removeVisitIds", "removeVisits": [ { "visitId", "serviceDate", "planId", "planTitle" } ], "addItems": [ { "date", "planId", "dailyCount", "petIds" } ] }`。`removeVisits` 依 `removeVisitIds` 順序，以該單**全部**行程（含 `CANCELLED`）解析，`planTitle` 取 `order_plan_snapshots`；解析不到的 id 不列。理由：同意後減少目標即 `CANCELLED`，E2 `visits[]` 只列有效行程，前端不能再靠 E2 對照；協商頁顯示「{serviceDate} {planTitle}」，不得退回顯示 visitId（TS-JOURNEY-04 J4-16）。
- `endedReason`（2026-12-27，PRD-020 BR-19）：規則同 E18；OWNER、SITTER、ADMIN token 皆回傳（PRD-020 CQ-16：ADMIN 無協商頁畫面，但 API 可讀且回相同值）。`endedReason=ADMIN_MEDIATED` 時 `allowedActions` 必為 `[]`（終態），`rejectReason` 不輸出（E29 不寫）。`newTotalAmount` / `netPaid` / `diff` 仍為 `agreed_*`（E29 不改），協商頁差額的「（未執行）」加註由前端依 `status` + `endedReason` + `diff` 衍生（2026-12-28，PRD-020 BR-19、AC-3.7；§9.2「協商頁差額加註」），E19 不新增欄位。

#### E20 `POST .../modifications/{modificationId}/quote`（T3）

Request：同 E17 的 `removeVisitIds`、`addItems`、`surchargeAmount`、`discountAmount`、`adjustmentReason`（`CANCEL_ALL` 忽略 `removeVisitIds`，固定為當下所有 `PENDING` 行程）。Response 200：`{ "modificationId", "status": "QUOTED", "systemAmount", "newTotalAmount", "netPaid", "diff", "expiresAt" }`

錯誤：G6 → G7 → L → 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT` → `DEADLINE_PASSED`（`MODIFICATION_EXPIRES_AT`）→ `VISIT_ALREADY_STARTED` → 422 `INVALID_VISIT_DATE` / `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` / `INVALID_MODIFICATION_AMOUNT` → 403 `PLAN_REQUIRED`。

#### E21 `POST .../modifications/{modificationId}/reject`

Request：`reason`（SITTER 必填 1–200 字；OWNER 不需要，送出則忽略）。Response 200：`{ "modificationId", "status": "REJECTED", "endedAt" }`

錯誤：G4a → G6 → G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_STATE_CONFLICT`（SITTER 只能拒絕 `REQUESTED`，OWNER 只能拒絕 `QUOTED`）→ 409 `DEADLINE_PASSED`。

- SITTER 對 OWNER 發起的 `QUOTED` 呼叫 → 409 `MODIFICATION_STATE_CONFLICT`（PRD-016 AC-2.6，CQ-41 已決）。PRD-023 §3 / EX-2 的「SITTER 呼叫 → `ROLE_MISMATCH`」只適用同意端點 E23（單一角色，由 G3 擋下），由主流程回寫 PRD-023。

#### E22 `POST .../modifications/{modificationId}/withdraw`（T5）

Request：無 body。Response 200：`{ "modificationId", "status": "WITHDRAWN", "endedAt" }`

錯誤：G4a → G5（非發起者，含 `initiated_by=SYSTEM`；CQ-1 已決）→ G6（缺 key）→ G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_STATE_CONFLICT`（`AWAITING_*`、終態）→ 409 `DEADLINE_PASSED`。

#### E23 `POST .../modifications/{modificationId}/accept`

Request：無 body。Response 200：`{ "modificationId", "status": "SETTLED|AWAITING_SUPPLEMENT|AWAITING_REFUND", "netPaid", "diff", "payment": { "paymentId", "direction", "purpose", "amount", "dueAt" } | null, "orderStatus", "totalAmount" }`

錯誤：G6 → G7 → L → 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT` → `DEADLINE_PASSED` → `VISIT_ALREADY_STARTED`（整筆不生效）。不重驗方案與新增日期（PRD-023 BR-1、BR-12）。

- 差額 > 0 建補款時 `PayoutAccountQuery.getSnapshot` 回空：收款帳號不可刪除（PRD-025 BR-6）且 O2 時已存在，回空代表資料異常 → 拋 `PayoutAccountMissingException`（500、告警、整筆回滾、冪等紀錄刪除），不定義為業務錯誤。

#### E24 `POST /api/orders/{orderId}/payment-disputes`（O14）

Request：`description` 必填 1–500 字；不接受附件。Response 200：`{ "orderId", "status": "DISPUTED", "adminTaskId" }`

錯誤：G6 → G7 → L → 409 `ORDER_STATE_CONFLICT`（非 `CONFIRMED` / `IN_PROGRESS`）→ 409 `MODIFICATION_STATE_CONFLICT`（無 `AWAITING_*`）→ 409 `PAYMENT_STATE_CONFLICT`（補款 `UNPAID`；或 `SUBMITTED` 未滿 72h，payload `disputeAvailableAt`）。

#### E25 `POST /api/orders/{orderId}/complete`（O11）

Request：無 body。Response 200：`{ "orderId", "status": "COMPLETED", "completedAt" }`

錯誤：G6（缺 key）→ G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_IN_PROGRESS` → 409 `VISITS_NOT_FINISHED`（有效行程非全為 `DONE`〔日誌已送出〕/ `CLOSED_BY_SYSTEM`）（CQ-6 已決）。

#### E26 `POST /api/orders/{orderId}/service-disputes`（O13）

Request：`description` 必填，去除頭尾空白後以 Unicode code point 計 1–500 字（只有空白 → 400）、不附圖；`order_logs` payload 存去空白後的值（CQ-5 已決；PRD-009 CQ-13、CQ-17）。Response 200：`{ "orderId", "status": "DISPUTED", "adminTaskId" }`

錯誤：G6 → G7 → L → 409 `ORDER_STATE_CONFLICT` → 409 `MODIFICATION_IN_PROGRESS` → 409 `VISITS_NOT_FINISHED`（行程條件同 O12）→ 409 `DEADLINE_PASSED`（`deadline=DISPUTE_WINDOW_ENDS_AT`、`deadlineAt = completion_basis_at + 48h`）。

#### E27 `GET /api/admin/orders/{orderId}`

Response 200：E2 的全部欄位（`role`=`ADMIN`、`allowedActions` 只含 `VOID_INITIAL_PAYMENT` / `MEDIATE`；`mediation` 規則同 E2，O15 / O17 訂單才回傳）＋ `payments`（含 `accountSnapshot`：CHARGE 不論 payment 狀態皆四欄位，規則見 E10「快照可見規則」ADMIN 列）＋ `modifications`（同 E18，含 `endedReason`）＋ `adminTasks[]`（`taskId`、`type`、`status`、`resolution`、`createdAt`）＋ `logs[]`（`actionType`、`operatorRole`、`operatorUserId`、`payload`、`createdAt`，時間正序）。錯誤：G1、G3、G4、G5（非 `DISPUTED` 且從未有任何待辦）。

#### E28 `GET /api/admin/tasks`

Query：`status`（`OPEN` 預設 / `RESOLVED`；其他值 → 400 `field=status`）、`type`（選填，`INITIAL_PAYMENT_UNVERIFIED` / `MODIFICATION_PAYMENT_DISPUTE` / `SERVICE_DISPUTE`；其他值 → 400 `field=type`）、`page`、`size`（預設 20、上限 50；超過 → 400 `field=size`、payload `max=50`，PRD-020 EX-17）。Response 200（分頁）：`content[]` = `{ "taskId", "type", "orderId", "paymentId", "status", "resolution", "createdAt", "resolvedAt" }`；`resolution`（`SITTER_VERIFIED` / `SITTER_REJECTED` / `ADMIN_VOIDED` / `ADMIN_MEDIATED`）與 `resolvedAt` 只在 `RESOLVED` 時輸出。兩種 `status` 都依 `created_at`、`id` 由舊到新（PRD-020 BR-3）。`RESOLVED` 列出的訂單都在 ADMIN 唯讀範圍內（曾有待辦，`AdminOrderAccessPolicy`），點選後 E27 必為 200。錯誤：G1、G3、400（以上參數）。

#### E29 `POST /api/admin/orders/{orderId}/mediation`（O15 / O17）

| 欄位 | 型別 | 必填 | 規則 |
|------|------|------|------|
| `basis` | string | ✓ | 調解依據（2026-12-24 起頂層必填，PRD-020 BR-9、CQ-4）：去頭尾空白（GLOBAL §2.7）後 1–500 code point；只有空白、缺欄或超過 → 400 `field=basis`。存 strip 後的值；寫入 `ORDER_MEDIATED` log payload `basis`，有手動調解退款時同值寫入該筆 `payments.adjustment_basis` |
| `refundDecisions[]` | array | 有 `SUBMITTED` 退款時必填 | 每筆 `paymentId`（UUID 字串）+ `exported` boolean；格式錯、`exported` 缺漏、同一 `paymentId` 重複 → G6 400 `field=refundDecisions`。必須涵蓋所有 `SUBMITTED` 退款：缺漏者於鎖後判斷 → 400 `field=refundDecisions`、payload `paymentIds`（未標示的 id，PRD-020 EX-10）；列出非本訂單 `SUBMITTED` 退款的 id 一律忽略（不影響結果，避免以舊畫面送出時因該筆已變狀態而失敗） |
| `adjustment` | object | | 調解退款（選填；不送或 null = 不登記）：只有 `amount`，整數 1–999,999（型別規則依 §6.1；0、負數、小數、超過 → 400 `field=adjustment.amount`）。`adjustment.basis` 自 2026-12-24 起不再是契約欄位（依據一律用頂層 `basis`） |

- **過渡相容（滾動部署，先後端再前端）**：舊前端只在勾選手動調整時送 `adjustment.basis`、不送頂層 `basis`。新後端在頂層 `basis` 缺欄（不是空字串）且 `adjustment.basis` 有值時，以 `adjustment.basis` 當作 `basis`（套同一驗證）；兩者都有時以頂層為準。舊前端未填調解金額的送出會因缺 `basis` 得 400，屬 PRD-020 BR-9 新規則（前端部署後即消失）。新前端上線後的下一次後端發布移除此退回（§8.4.2 新增 M35）。**反向相容（後端退版）**：M36 之前，新前端在有填調解退款金額時另送 `adjustment.basis = basis`（後端以頂層為準、不影響結果），讓後端退回舊版時仍可受理；M36 時前後端一起移除（審查第 3 輪 O-9）。

Response 200：`{ "orderId", "status": "COMPLETED|CANCELLED", "adjustmentPaymentIds": [] }`（`adjustmentPaymentIds` 依建立順序：先自動補登、後手動）。畫面成功後重抓 E27，以 `mediation` 渲染結果區塊（PRD-020 §4.5 第 4 點）。

錯誤（PRD-020 §7 EX-1~EX-19 對應）：G1 401（EX-1）→ G2 冪等回放（EX-15）→ G3 403 `ROLE_MISMATCH`（EX-2）→ G4 404（EX-4）→ G5 403 `FORBIDDEN`（範圍外，EX-3；先於欄位驗證與狀態檢查）→ G6 400 `VALIDATION_FAILED`（`Idempotency-Key`、`basis`、`adjustment.amount`、`refundDecisions` 格式；EX-11）→ G7 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS`（EX-16）→ L 409 `ORDER_BUSY`（EX-14）→ 409 `ORDER_STATE_CONFLICT`（非 `DISPUTED`，`currentStatus`；EX-8）→ 409 `VISITS_NOT_FINISHED`（有 `IN_PROGRESS` 行程，`visitIds`；EX-9、EX-13）→ 400 `VALIDATION_FAILED`（`field=refundDecisions`、`paymentIds`；EX-10）→ 422 `INVALID_ADJUSTMENT_AMOUNT`（手動金額 > 已收淨額 − 本次自動補登，`maxAmount`；EX-12）→ 500 `INTERNAL_ERROR`（outbox 寫入失敗整筆回滾；EX-19）。全部由 `OrderException`（`OrderErrorCode`）/ `IdempotencyException` / `OrderBusyException` 拋出，經 §6.4 `OrderExceptionHandler` 對映。終態由系統依行程判斷（baseline CQ-57），不收參數。不呼叫 `PlanPolicy`（PRD-020 EX-21）。

#### E30 `GET /api/orders/sitter/ledger`

Query：`month`（`YYYY-MM`，Asia/Taipei，必填）。Response 200：`{ "month", "serverMonth", "totalIncome", "orders": [ { "orderId", "status", "ownerDisplayName", "firstServiceDate", "lastServiceDate", "terminalAt", "netPaid" } ] }`；收入 = 該月進入 `COMPLETED` / `CANCELLED` 的訂單的已收淨額（baseline §4、CQ-8 已決），由 payments 加總，不讀 `total_amount`。`orders[]` 排除已收淨額 0 的 `CANCELLED`（不影響 `totalIncome`），依 `terminalAt` 新到舊；不分頁，一次回傳該月全部；無資料時 `totalIncome = 0`、`orders = []`（PRD-009 BR-22）。`serverMonth` = 注入 `Clock` 換算 Asia/Taipei 的當下月份；前端首次進頁以瀏覽器月份呼叫，若與 `serverMonth` 不同則以 `serverMonth` 重新查詢一次並設為預設值（SD-FULFILL CQ-10、PRD-009 AC-3.4）。`orders[].firstServiceDate` / `lastServiceDate` 依本節開頭「服務期間口徑」（首末有效行程日；無有效行程的 `CANCELLED`（例：PRD-009 §4.5 計算例 B）為原預約首末日，不再回首末皆 `first_service_date`；2027-01-01，M41）。錯誤：G1、G3、400（`month` 缺漏或格式錯）。

#### E31 `GET /api/sitters/{sitterId}/booking-context`

Response 200：`{ "sitterId", "bookability": "BOOKABLE|SELF|NOT_VERIFIED|UNAVAILABLE|PAUSED", "plans": [ { "planId", "title", "unitPrice", "petTypes", "bookableFrom", "bookableTo" } ], "questionnaire": { "required", "exemptReason", "questions": [ { "questionId", "text", "type", "options", "required", "sortOrder" } ] } | null, "serverTime" }`

- `serverTime`（注入 `Clock`）供前端計算日期選擇器的今天 / 今天 + 365 天與 `review_expires_at` 試算（Asia/Taipei），不以瀏覽器時間判斷。
- 判斷順序同 PRD-005 §4.1：`SELF` → `NOT_VERIFIED`（不回方案）→ `UNAVAILABLE`（隱藏、全域黑名單、全域白名單不在名單；不回方案，三者回應相同）→ `PAUSED`（月額度已滿、訂閱鎖定、停權共用一值，不揭露原因）→ `BOOKABLE`。
- `plans` 依門禁與當下等級過濾；`bookableFrom` / `bookableTo` 只在 PRO / ULTIMATE 且未鎖定時回傳，否則 null。
- `questionnaire` 只在 token 為 OWNER 時回傳。免填判斷與 E1 共用 §3.4 `BookingRules.questionnaire`（同一優先序）：熟客 → `required=false`、`exemptReason=REGULAR_OWNER`；在熟客名單（保母登錄）→ `required=false`、`exemptReason=SITTER_LISTED`（照實回給飼主本人，PRD-001 CQ-25）；無啟用題目 → `required=false`、`exemptReason=NO_ACTIVE_QUESTIONS`；其他 → `required=true`、`exemptReason` 不輸出、`questions` 為啟用題目。免填時 `questions` 為空陣列。E31 的結果只供畫面；是否需填以 E1 送單當下判斷為準（§3.4）。匿名或 SITTER token 不呼叫 `RegularListQuery`。
- `bookability` 由 `SitterBookabilityQuery.evaluate(sitterId, viewerId)`（§2.4.1）產生，SD-SUPPLY SP5 呼叫同一實作；檢視者 = token `userId`，不論 `currentRole`。
- 錯誤：404 保母不存在（`PublicProfileQuery.sitterExists` 為 false：帳號不存在、已註銷或無 SITTER profile）。

#### E32 `POST /api/orders/{orderId}/modifications/preview`、E33 `POST /api/orders/{orderId}/modifications/{modificationId}/quote/preview`（變更金額試算，唯讀）

> 使用者 2026-11-22 決定：變更精靈（E17 前）與保母報價表單（E20 前）的新總額、差額一律由伺服器試算，前端不自行加總快照單價。兩支共用同一個 Service 方法與回應型別，差別只在輸入對應 E17 或 E20。

**誰能呼叫**

| 端點 | `@PreAuthorize` | 歸屬 | 對應的送出端點 |
|------|----------------|------|---------------|
| E32 | `hasAnyRole('OWNER','SITTER')` | 當事人；G4a 當事人錯角色 → 403 `ROLE_MISMATCH`；非當事人 → 403 `FORBIDDEN`（與 E17 相同） | E17（OWNER 試算 = 系統價；SITTER 試算含加減） |
| E33 | `hasRole('SITTER')` | `order.sitter == token`，否則 403 `FORBIDDEN`；`modificationId` 不屬路徑訂單 → 404（與 E20 相同） | E20 |

ADMIN 不可呼叫（G3 → 403 `ROLE_MISMATCH`）。

**Request**

- E32：body 與 E17 完全相同（`type`、`reason`、`removeVisitIds[]`、`addItems[]`、`surchargeAmount`、`discountAmount`、`adjustmentReason`），以同一個 DTO `ModificationRequests.Initiate` 解析；OWNER 送加減欄位同 E17 一律忽略。
- E33：body 與 E20 完全相同（`ModificationRequests.Quote`）；`type` 取自該變更列，`CANCEL_ALL` 忽略 `removeVisitIds`，減少目標固定為當下所有 `PENDING` 行程（同 E20）。
- 不需要、也不讀 `Idempotency-Key`（帶了也忽略，不寫 `idempotency_records`）。
- **不驗證的欄位**（唯一與送出不同處，使用者 2026-11-22 決定 CQ-51）：只有 **OWNER 呼叫 E32（飼主改單）** 時 `reason` 不檢查必填與長度、也不回傳；SITTER 呼叫 E32 / E33 時 `reason`、`adjustmentReason` 照 E17 / E20 規則檢查（錯誤碼與欄位相同）。理由見 §11.4「試算端點的文字欄位」。

**Response 200**

| 欄位 | 型別 | 說明 |
|------|------|------|
| `type` | `CHANGE` / `CANCEL_ALL` | E32 取 request；E33 取變更列 |
| `removeVisitIds` | UUID[] | 實際減少目標（`CANCEL_ALL` = 當下所有 `PENDING` 行程，依 `serviceDate`、`visitId` 升冪） |
| `breakdown.kept[]` | array | 變更後保留的有效行程，每列 `visitId`、`planId`、`serviceDate`、`status`（`PENDING` / `IN_PROGRESS` / `DONE` / `CLOSED_BY_SYSTEM`）、`unitPrice`（`order_plan_snapshots.unit_price`）；依 `serviceDate`、`visitId` 升冪 |
| `breakdown.added[]` | array | 新增項目，每列 `index`（對應 request `addItems` 索引）、`date`、`planId`、`dailyCount`、`unitPrice`、`subtotal`（= `unitPrice × dailyCount`） |
| `systemAmount` | int | Σ `kept[].unitPrice` + Σ `added[].subtotal`（由 `ModificationPlanner.price` 一次算出，明細與合計同源） |
| `surchargeAmount` / `discountAmount` | int | SITTER 為 request 值（未帶 = 0）；OWNER 固定 0 |
| `newTotalAmount` | int | `systemAmount + surchargeAmount − discountAmount`；OWNER 試算 = `systemAmount`（保母報價時 PRO / ULTIMATE 未鎖定可能再加減） |
| `currentTotalAmount` | int | 試算當下 `orders.total_amount` |
| `netPaid` | int | 試算當下已收淨額（baseline §4，與 E17 / E20 寫入 `quoted_net_paid` 同一個 `OrderAggregateSupport.netPaid`） |
| `diff` | int | `newTotalAmount − netPaid`（> 0 應補款、< 0 應退款） |
| `pricingMode` | `SYSTEM_ONLY` / `CUSTOM_ALLOWED` | 只在 SITTER 呼叫時回傳（`PlanPolicy.adjustmentAllowed`，鎖定 / 停權 = `SYSTEM_ONLY`）；OWNER 不回，避免揭露保母方案等級 |
| `computedAt` | ISO-8601 | 注入 `Clock` 的試算時間 |

- 不變式：同一份輸入、同一份資料狀態下，E32 回的 `systemAmount` / `newTotalAmount` / `netPaid` / `diff` 必須等於 E17（SITTER）回應與寫入 `modification_requests` 的 `system_amount` / `new_total_amount` / `quoted_net_paid` / `quoted_diff`；E33 對 E20 亦同；OWNER 的 E32 `systemAmount` 等於保母對該 `REQUESTED` 變更以相同內容、不加減呼叫 E20 的 `system_amount`。

**判斷順序與錯誤**（與送出端點相同，但沒有 G2 冪等回放、G7 冪等認領、L 訂單鎖，因此**不會**回 `ORDER_BUSY`、`IDEMPOTENCY_*`）

- E32：G1 → G3 → G4 → G4a → G5 → G6（`type`、`removeVisitIds` 格式與歸屬、`addItems` 欄位、毛孩範圍、同方案同日合計 > 3、日期總數 > 60；SITTER 另含加減範圍 0–999,999、新總額 > 999,999）→ 409 `ORDER_STATE_CONFLICT`（非 `CONFIRMED` / `IN_PROGRESS`，含 `DISPUTED`）→ 409 `MODIFICATION_IN_PROGRESS` → 409 `MODIFICATION_NOT_ALLOWED`（無 `PENDING` 行程）→ 409 `VISIT_ALREADY_STARTED`（`visitIds`）→ 422 `INVALID_VISIT_DATE`（`reason=DATE_OUT_OF_RANGE` / `PLAN_NOT_IN_RANGE`）/ `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` /（SITTER）`INVALID_MODIFICATION_AMOUNT` →（SITTER 帶加減且 FREE / BASIC / 鎖定）403 `PLAN_REQUIRED`。
- E33：G1 → G3 → G4（訂單、變更）→ G5 → G6（同 E20）→ 409 `ORDER_STATE_CONFLICT` → `MODIFICATION_STATE_CONFLICT`（非 `REQUESTED`）→ `DEADLINE_PASSED`（`MODIFICATION_EXPIRES_AT`）→ `VISIT_ALREADY_STARTED` → 422 `INVALID_VISIT_DATE` / `MODIFICATION_EMPTY` / `PLAN_NOT_IN_ORDER` / `INVALID_MODIFICATION_AMOUNT` → 403 `PLAN_REQUIRED`。
- 拋出：全部為 `application/exception/OrderException`（`OrderErrorCode` 同 E17 / E20），由 `OrderExceptionHandler` 依 §6.5 對映；角色由 `@PreAuthorize` 拋 `AuthorizationDeniedException` → 全域 `GlobalExceptionHandler` 403 `ROLE_MISMATCH`。無新錯誤碼、無新例外類別。
- 429 `RATE_LIMITED`：照 SD-GLOBAL-SPEC §2.8 一般限流（`U:{userId}` 每分鐘 300 次），不另設上限；前端依 §9.2 防抖。
- 非冪等 body 上限依 SD-GLOBAL-SPEC §2.8（1 MB）。

**交易、鎖與副作用**

- 整支在一個 `@Transactional(readOnly = true)`（`OrderCommandSupport.readOnly`）內：讀訂單、`VisitQueryService.listVisits`、群組與毛孩、方案快照、方案區間（`ServicePlanQuery.findForBooking`）、未結束變更存在與否、已收淨額、`PlanPolicy.status`；固定查詢次數、不依行程數 N+1；每請求 1 條連線（Hikari ≤ 2）。
- **不取訂單鎖**：結果只供畫面顯示，正確性由送出端點在鎖內重驗與重算保證；取鎖會與真正的寫入搶 `lock_timeout` 3 秒、使送出端點更容易 `ORDER_BUSY`，而精靈在內容變動時會反覆呼叫。READ COMMITTED 下多條查詢可能看到不同時間點的資料，可接受（同上理由）。
- 無副作用：不寫 `modification_requests`、`order_logs`、`notifications`、`idempotency_records`，不改 `orders.version`；不呼叫 `VisitCommandService`。
- 送出時若資料已變（例：行程剛被開始、付款剛確認），送出端點回的值為準（或回 409 / 422），前端以送出回應覆蓋試算值，不比對、不提示差異。

#### C1–C10 排程端點

| 項目 | 契約 |
|------|------|
| Request | `POST`，無 body；標頭 `X-Internal-Secret`；可選 query `orderId`（UUID）：只處理該訂單，且該訂單的 owner 或 sitter 必須是 `@e2e-journey.test` 帳號，否則 404 `NOT_FOUND`、不處理任何資料（使用者決定 2026-11-22） |
| 自動觸發（無 `orderId`） | 候選查詢排除 owner 或 sitter 為 `@e2e-journey.test` 的訂單（以 `users.email` 網域判斷，唯讀 JOIN `users`，屬排程候選唯讀 JOIN 例外），避免 Cloud Scheduler 推進 E2E 正在操作的訂單 |
| Response 200 | `{ "job": "<端點名>", "processed": int, "skipped": int, "failed": int, "startedAt", "finishedAt" }`；帶 `orderId` 時計數只算該訂單；計數一律以訂單為單位（C7 同批關閉同一訂單多個行程仍計 `processed=1`）；C9 / C10 不接受 `orderId`，帶了 → 400） |
| 驗證失敗 | 標頭缺漏或不符 → 403 `FORBIDDEN`（`InternalSecretFilter` 直接回錯誤回應，不處理任何資料；比對用常數時間比較；不得 log 標頭值） |
| 一般使用者 token | 同上 403（`/api/internal/**` 只認 `ROLE_INTERNAL`） |

### 6.4 例外類別與 `GlobalExceptionHandler` 對映

**全域 `GlobalExceptionHandler`**（套所有模組；CQ-42 已決）：

| 例外 | 對映 |
|------|------|
| `AuthorizationDeniedException`（`@PreAuthorize`） | 403 `ROLE_MISMATCH` |
| `AccessDeniedException`（其他） | 403 `FORBIDDEN`（未登入時 401 `UNAUTHENTICATED`） |
| `AuthenticationCredentialsNotFoundException` | 401 `UNAUTHENTICATED`（沿用 GLOBAL §3.4） |
| `HttpMessageNotReadableException`、`MethodArgumentTypeMismatchException`、`MissingServletRequestPartException`、`MissingServletRequestParameterException`、`HttpMediaTypeNotSupportedException`、`MultipartException`、`MaxUploadSizeExceededException` | 400 `VALIDATION_FAILED`（§6.1 格式） |
| 未處理例外（含 `OrderLockNotHeldException`、`PayoutAccountMissingException`） | 500 `INTERNAL_ERROR`（§6.1 格式，不含堆疊） |

**訂單專屬 `OrderExceptionHandler`**（`@RestControllerAdvice(basePackageClasses = 訂單 controller 套件)` + `@Order(Ordered.HIGHEST_PRECEDENCE)`，只套 E1–E33；其他模組維持現行對映）：

| 例外（`application/exception/`） | 帶的資料 | 對映 |
|------|---------|------|
| `OrderException` | `OrderErrorCode code`、`Map payload` | 依 `code` 對映 HTTP 狀態（§6.5）；body 依 §6.1 格式 |
| `OrderBusyException` | — | 409 `ORDER_BUSY` + `Retry-After: 1` |
| `IdempotencyException` | `REUSED` / `IN_PROGRESS` | 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` |
| `StorageUnavailableException` | — | 503 `STORAGE_UNAVAILABLE` |
| `VisitNotPendingException`（SD-FULFILL 拋，本 SD 轉換） | `visitIds` | 由本 SD 包成 `OrderException(VISIT_ALREADY_STARTED)` |
| `ObjectOptimisticLockingFailureException`（`@Version`） | — | 409 `ORDER_BUSY` + `Retry-After: 1`（baseline §3.7、CQ-2 已決） |
| `PessimisticLockingFailureException`、`CannotAcquireLockException`、`DeadlockLoserDataAccessException`（SQLSTATE 55P03 / 40P01，不論在 `OrderLockService` 內或交易後續語句拋出） | — | 409 `ORDER_BUSY` + `Retry-After: 1`；冪等紀錄刪除 |
| `DataIntegrityViolationException` | SQLSTATE、約束名 | 只有 SQLSTATE **23505**（unique violation，partial unique 被撞，屬防線）才對映 409：`ux_modreq_open_per_order` → `MODIFICATION_IN_PROGRESS`；`ux_admin_tasks_open` → `ORDER_STATE_CONFLICT`；其他 23505 → `ORDER_BUSY`（可重試，重試時重驗會回正確錯誤）。其餘（23514 CHECK、23502 NOT NULL、23503 FK 等確定性錯誤）→ 500 `INTERNAL_ERROR` 並記 ERROR log，冪等紀錄刪除（SD-GLOBAL-SPEC §2.6）。全域 handler 中舊的 `idx_orders_payment_idempotency` 等對映移除 |

### 6.5 錯誤碼總表（本 SD 使用，共 38 項）

| # | HTTP | code | 來源 | payload | 使用端點 |
|---|------|------|------|---------|---------|
| 1 | 400 | `VALIDATION_FAILED` | baseline | `field`；依情境 `groupIndex` / `questionId` / `max` / `paymentIds` | 全部寫入端點、查詢參數 |
| 2 | 401 | `UNAUTHENTICATED` | baseline | — | 全部（E31 除外） |
| 3 | 403 | `FORBIDDEN` | baseline | — | 全部（E31 除外）；C1–C10 驗證失敗 |
| 4 | 403 | `ROLE_MISMATCH` | baseline | — | 全部（E31 除外）；混合角色端點另於 G4a 判斷當事人錯角色 |
| 5 | 403 | `SUBSCRIPTION_LOCKED` | baseline | — | E1、E6 |
| 6 | 403 | `PLAN_REQUIRED` | baseline | — | E6、E17、E20 |
| 7 | 404 | `NOT_FOUND` | baseline | — | 全部 |
| 8 | 409 | `ORDER_STATE_CONFLICT` | baseline | `currentStatus` | E6–E9、E11、E14–E17、E20–E26、E29 |
| 9 | 409 | `PAYMENT_STATE_CONFLICT` | baseline | `currentStatus`；O14 未滿 72h 帶 `disputeAvailableAt` | E11、E14–E16、E24 |
| 10 | 409 | `MODIFICATION_IN_PROGRESS` | baseline | — | E17、E25、E26 |
| 11 | 409 | `MODIFICATION_STATE_CONFLICT` | baseline | `currentStatus` | E20–E24 |
| 12 | 409 | `MODIFICATION_NOT_ALLOWED` | baseline | — | E17 |
| 13 | 409 | `VISITS_NOT_FINISHED` | baseline | `visitIds` | E25、E26、E29 |
| 14 | 409 | `VISIT_ALREADY_STARTED` | baseline | `visitIds` | E17、E20、E23 |
| 15 | 409 | `PAYMENT_ALREADY_SUBMITTED` | baseline | — | E8、E9 |
| 16 | 409 | `DEADLINE_PASSED` | baseline | `deadline`（`REVIEW_EXPIRES_AT` / `PAYMENT_DUE_AT` / `MODIFICATION_EXPIRES_AT` / `DISPUTE_WINDOW_ENDS_AT`）、`deadlineAt` | E6、E11、E20–E23、E26 |
| 17 | 409 | `FIRST_VISIT_DATE_PASSED` | baseline | — | E6 |
| 18 | 409 | `PRICE_CHANGED` | baseline | E1 `baseAmount`；E6 `baseAmount`、`totalAmount` | E1、E6 |
| 19 | 409 | `ORDER_BUSY` | baseline | —（標頭 `Retry-After: 1`） | 所有取訂單鎖的端點 |
| 20 | 409 | `IDEMPOTENCY_IN_PROGRESS` | baseline | — | 所有冪等端點 |
| 21 | 422 | `IDEMPOTENCY_KEY_REUSED` | baseline | — | 所有冪等端點 |
| 22 | 422 | `SELF_BOOKING_NOT_ALLOWED` | baseline | — | E1 |
| 23 | 422 | `MONTHLY_QUOTA_REACHED` | baseline | — | E1、E6 |
| 24 | 422 | `INVALID_QUOTE_AMOUNT` | baseline | — | E6 |
| 25 | 422 | `INVALID_VISIT_DATE` | baseline | `dates`；`reason`：超出今天 ~ 今天 + 365 天 `DATE_OUT_OF_RANGE`、方案區間外 `PLAN_NOT_IN_RANGE` | E1、E17、E20 |
| 26 | 422 | `PAYOUT_ACCOUNT_REQUIRED` | baseline | — | E6 |
| 27 | 403 | `SITTER_NOT_BOOKABLE` | 模組（PRD-005） | `reason` = `NOT_VERIFIED` / `UNAVAILABLE` | E1 |
| 28 | 422 | `PLAN_NOT_BOOKABLE` | 模組（PRD-005） | — | E1 |
| 29 | 409 | `QUESTIONNAIRE_CHANGED` | 模組（PRD-005）：送出的答案與送單當下的問卷不符（含題目沒改、直接呼叫 API 缺答） | `questions[]`（`questionId`、`text`、`type`、`options`、`required`、`sortOrder`，與 E31 一致） | E1 |
| 30 | 422 | `PROOF_FILE_TYPE_UNSUPPORTED` | 模組（PRD-007） | — | E11 |
| 31 | 422 | `PROOF_FILE_TOO_LARGE` | 模組（PRD-007） | `maxBytes` | E11 |
| 32 | 503 | `STORAGE_UNAVAILABLE` | baseline（第 3 版 CQ-83 提升為跨模組碼） | — | E11、E13 |
| 33 | 422 | `MODIFICATION_EMPTY` | 模組（PRD-016） | — | E17、E20 |
| 34 | 422 | `PLAN_NOT_IN_ORDER` | 模組（PRD-016） | `planId` | E17、E20 |
| 35 | 422 | `INVALID_MODIFICATION_AMOUNT` | 模組（PRD-016） | — | E17、E20 |
| 36 | 422 | `INVALID_ADJUSTMENT_AMOUNT` | 模組（本 SD CQ-7） | `maxAmount` | E29 |
| 37 | 422 | `PENDING_ORDER_LIMIT_REACHED` | 模組（NFR-003 CQ-43、PRD-005 BR-26）：同一飼主對同一保母已有 3 張 `PENDING` 訂單 | `limit` | E1 |
| 38 | 500 | `INTERNAL_ERROR` | 全域（§6.4，未處理例外的統一格式；非業務碼） | — | 全部 |

- 冪等回放只記錄 2xx 與 409 / 422 業務錯誤；`ORDER_BUSY`、`IDEMPOTENCY_IN_PROGRESS`、5xx 不記錄（baseline §3.6）。

---

## 7. 副作用

> 所有副作用與觸發轉移同一交易（`order_logs` 用 `OrderLogWriter`、通知用 `enqueue()`，皆 `MANDATORY`）。交易回滾 → log 與通知一併不存在。Email 寄送失敗不影響轉移，由 SD-NOTIFY 排程重試最多 5 次（4xx 直接失敗）。唯一在交易外的副作用：O1 後的我的最愛（§4.1）與 E11 失敗時刪 GCS 物件。

### 7.1 `order_logs` action 與 payload

共通 payload：`transitions[]`（`entity` = `ORDER` / `PAYMENT` / `SUBMISSION` / `MODIFICATION` / `VISIT` / `ADMIN_TASK`，`id`，`from`，`to`）、`idempotencyKey`（有則記）。下表只列專屬欄位。

| action_type | 觸發 | operator_role | 專屬 payload |
|-------------|------|---------------|-------------|
| `ORDER_CREATED` | O1（E1） | OWNER | `baseAmount`、`groupCount`、`visitCount`、`questionnaireStatus`、`questionnaireExemptReason`（`REGULAR_OWNER` / `SITTER_LISTED` / `NO_ACTIVE_QUESTIONS` / null，與 `orders` 寫入值相同；`SITTER_LISTED` 為爭議時「送單當下在熟客名單上」的唯一憑證，名單本身不保留歷史）、`reviewExpiresAt`。不記飼主 Email 或名單項目 id（SD-GLOBAL-SPEC §2.9、§4.3） |
| `ORDER_QUOTED` | O2（E6） | SITTER | `baseAmount`、`surchargeAmount`、`discountAmount`、`totalAmount`、`pricingNotes`、`paymentId`、`dueAt`、`escalateAt`、`reminderMerged`（是否併入付款提醒） |
| `ORDER_REJECTED` | O3（E7） | SITTER | `reason` |
| `ORDER_WITHDRAWN` | O3 / O6（E8） | OWNER | `fromStatus`、`reason`（可為 null） |
| `ORDER_REVIEW_EXPIRED` | O4（C1） | SYSTEM | `reviewExpiresAt` |
| `ORDER_CANCELLED_BY_SITTER` | O7（E9） | SITTER | `reason`、`paymentId` |
| `PAYMENT_PROOF_SUBMITTED` | P1（E11） | 付款方 | `paymentId`、`purpose`、`submissionId`、`lastFive`、`receivedAt` |
| `PAYMENT_VERIFIED` | P2（E14） | 收款方 | `paymentId`、`purpose`、`submissionId`、`amount`；INITIAL 另帶 `confirmedAt`；SUPPLEMENT / REFUND 另帶 `modificationId`、`newTotalAmount` |
| `PAYMENT_REJECTED` | P3（E15） | SITTER | `paymentId`、`purpose`、`submissionId`、`reason`、`afterDueAt`（是否已過 `due_at`） |
| `PAYMENT_EXPIRED` | O8（C3） | SYSTEM | `paymentId`、`dueAt` |
| `PAYMENT_ESCALATED` | A1（C4） | SYSTEM | `paymentId`、`adminTaskId`、`escalateAt` |
| `PAYMENT_VOIDED_BY_ADMIN` | O16（E16） | ADMIN | `paymentId`、`submissionId`、`reason`、`adminTaskId` |
| `MODIFICATION_REQUESTED` | T1（E17） | OWNER | `modificationId`、`type`、`reason`、`requestedContent`、`expiresAt` |
| `MODIFICATION_PROPOSED` | T2（E17） | SITTER | `modificationId`、`type`、`reason`、`quotedContent`、`systemAmount`、`surchargeAmount`、`discountAmount`、`adjustmentReason`、`newTotalAmount`、`netPaid`、`diff`、`pricingMode`、`expiresAt` |
| `MODIFICATION_QUOTED` | T3（E20） | SITTER | 同 `MODIFICATION_PROPOSED`（不含 `reason`） |
| `MODIFICATION_REJECTED` | T4（E21） | SITTER / OWNER | `modificationId`、`reason`（SITTER） |
| `MODIFICATION_WITHDRAWN` | T5（E22） | 發起者 | `modificationId`、`fromStatus` |
| `MODIFICATION_EXPIRED` | T6（C5） | SYSTEM | `modificationId`、`fromStatus`、`expiresAt` |
| `MODIFICATION_ACCEPTED` | E23 | OWNER | `modificationId`、`branch`（`SETTLED` / `AWAITING_SUPPLEMENT` / `AWAITING_REFUND`）、`agreedNetPaid`、`agreedDiff`、`cancelledVisitIds`、`createdVisitIds`、`paymentId`、`newTotalAmount` |
| `SUPPLEMENT_EXPIRED` | T8（C6） | SYSTEM | `modificationId`、`paymentId`、`totalAmountBefore`、`totalAmountAfter`、`systemRefundModificationId`、`systemRefundPaymentId`、`refundAmount` |
| `ORDER_CANCELLED_BY_MODIFICATION` | O10 | SYSTEM | `modificationId`、`initiatedBy`（該變更的發起者，PRD-023 AC-3.3） |
| `ORDER_STARTED` | O9 | SITTER（開始行程）/ SYSTEM（C7） | `visitId`、`cause` |
| `VISITS_CLOSED_BY_SYSTEM` | C7 | SYSTEM | `visitIds`、`completionBasisAt`（殭屍關閉的通知由 SD-FULFILL `closeZombieVisits` 發送，本 SD 不負責） |
| `ORDER_COMPLETED` | O11（E25）/ O12（C8） | OWNER / SYSTEM | `completedBy`、`completionBasisAt` |
| `SERVICE_DISPUTE_OPENED` | O13（E26） | OWNER | `description`、`adminTaskId` |
| `PAYMENT_DISPUTE_OPENED` | O14（E24） | OWNER / SITTER | `description`、`modificationId`、`paymentId`、`adminTaskId` |
| `ORDER_MEDIATED` | O15 / O17（E29） | ADMIN | `outcome`（`COMPLETED` / `CANCELLED`）、`refundDecisions[]`（`paymentId`、`exported`）、`adjustmentPaymentIds`、`adjustmentAmount`（手動調解退款金額；未登記為 null）、`basis`（2026-12-24 起必有，頂層 `basis` strip 後全文；E2 / E27 `mediation.basis` 的來源）、`rejectedModificationIds`、`cancelledVisitIds`、`resolvedAdminTaskIds` |

### 7.2 通知（`NotificationService.enqueue()`）

金額格式：通知內文與畫面一律依 SD-FRONTEND-SPEC §6.4.1（`$ 1,800`，千分位、`$` 後一個空格），PRD 字面的「NT$」以此格式輸出（使用者決定 2026-11-22）。

管道規則：**站內一律寫入；Email 依收件人 PRD-014「訂單事務」偏好**（由 SD-NOTIFY 判斷）。`mandatory=true` 即 baseline CQ-73 不可關閉類別，Email 不受偏好影響。冪等回放、排程重跑、被略過的轉移不產生通知。類型代碼由本 SD 定義；**範本（標題、內容、參數鍵與必填 / 可空）見 SD-NOTIFY §7.3**（2026-12-15，O-5），下表「文案」欄只記 PRD 出處，標「範本由 SD-NOTIFY 擬定」者文案亦以 SD-NOTIFY §7.3 為準。

參數規則（2026-12-15，SD-NOTIFY §13.3 O-3，`OrderNotifier` 與各呼叫者已照改）：

- 參數一律以 `NotificationParams` 傳型別值，由 SD-NOTIFY 格式化：金額 `NotificationParams.money(int)`、時間 `OffsetDateTime`、日期 `LocalDate`；不再預先格式化成字串，不再傳範本未引用的 `orderId`。
- `NEW_BOOKING_REQUEST`、`BOOKING_DECLINED_SELF` 帶 `ownerName`，值可為 null（範本退回「飼主」）。
- `PAYMENT_PROOF_SUBMITTED`、`PAYMENT_REJECTED` 帶 `proofLabel`（付款 / 補款 / 退款，依 payment `purpose`）。
- `MODIFICATION_WITHDRAWN` 帶 `initiatorLabel`（飼主 / 保母），取代 `initiatedBy`。
- `PAYMENT_REMINDER` 帶 `dueAt`、`amount`；`PAYMENT_EXPIRED` 帶 `dueAt`；`MODIFICATION_ACCEPTED_SUPPLEMENT` / `SUPPLEMENT_REQUIRED` 帶 `amount`、`dueAt`。
- 對象 `subjectUserId`：收件 OWNER → `order.sitterId`，收件 SITTER → `order.ownerId`（`OrderNotifier.send` 集中補，O-2）。

| 觸發 | type | 收件者 | mandatory | 文案出處 |
|------|------|--------|-----------|---------|
| O1 | `NEW_BOOKING_REQUEST` | SITTER | ✗ | 「新預約申請」（PRD-005 §4.4、BR-16） |
| O2 | `QUOTE_SENT` | OWNER | ✗ | 「保母已報價 $ {total}，請於 {due_at} 前完成付款」（PRD-006 BR-11；金額格式依 SD-FRONTEND-SPEC §6.4.1） |
| O2（`quoted_at ≥ 首日 − 48h`） | `QUOTE_SENT_WITH_PAYMENT_REMINDER` | OWNER | ✓ | 同上並附付款提醒（PRD-006 BR-11、AC-2.5） |
| O3 SITTER | `BOOKING_DECLINED` / `BOOKING_DECLINED_SELF` | OWNER / SITTER | ✗ | 「預約已婉拒」（含原因）/「您已婉拒 {飼主顯示名稱} 的預約」（PRD-027 BR-2） |
| O3 OWNER、O6 | `BOOKING_WITHDRAWN` / `BOOKING_WITHDRAWN_SELF` | SITTER / OWNER | ✗ | 「飼主已撤回預約（{首個行程日期}）」（有原因附「原因：…」）/「您已撤回預約」（PRD-026 BR-6） |
| O4 | `REVIEW_EXPIRED_OWNER` / `REVIEW_EXPIRED_SITTER` | OWNER / SITTER | ✗ | 「保母未於期限內回覆，預約已自動取消」/「預約已逾期自動取消」（PRD-027 BR-2） |
| O7 | `SITTER_CANCELLED` / `SITTER_CANCELLED_SELF` | OWNER / SITTER | ✗ | 「保母已取消訂單」（含原因）/「您已取消訂單」（PRD-027 BR-2） |
| P1 | `PAYMENT_PROOF_SUBMITTED` | 收款方 | ✗ | 範本由 SD-NOTIFY 擬定（PRD-007 §9） |
| P2 INITIAL（O5） | `ORDER_ACTIVATED` | 雙方 | ✗ | 「訂單啟動成功」（PRD-007 BR-9） |
| P2 SUPPLEMENT（T7） | `SUPPLEMENT_VERIFIED` | 雙方 | ✗ | 「補款已確認，變更已生效」（PRD-023 §4.3） |
| P2 MODIFICATION_REFUND（T10） | `REFUND_VERIFIED` | 雙方 | ✗ | 「退款已確認，變更已完成」（PRD-023 §4.4） |
| P3 | `PAYMENT_REJECTED` | 付款方 | ✓ | 含駁回原因（PRD-007 §4.2、BR-26） |
| C2 | `PAYMENT_REMINDER` | OWNER | ✓ | 範本由 SD-NOTIFY 擬定（PRD-007 BR-13） |
| O8 | `PAYMENT_EXPIRED` | 雙方 | ✓ | 範本由 SD-NOTIFY 擬定（PRD-007 BR-26） |
| A1 | `PAYMENT_ESCALATED` | 雙方 | ✗ | 範本由 SD-NOTIFY 擬定（PRD-007 BR-15） |
| O16 | `PAYMENT_VOIDED_BY_ADMIN` | 雙方 | ✓ | 「平台已作廢此筆付款，款項請由雙方自行處理」（PRD-007 §4.4） |
| T1 | `MODIFICATION_REQUESTED` | SITTER | ✗ | 「飼主提出訂單變更」（PRD-016 AC-1.1） |
| T2 | `MODIFICATION_PROPOSED` | OWNER | ✗ | 範本由 SD-NOTIFY 擬定（PRD-016 §4.2） |
| T3 | `MODIFICATION_QUOTED` | OWNER | ✗ | 「保母已回覆變更報價」（PRD-016 AC-2.1） |
| T4 SITTER | `MODIFICATION_REJECTED_BY_SITTER` | OWNER | ✗ | 含拒絕原因（PRD-016 §4.3、AC-2.6） |
| T4 OWNER | `MODIFICATION_REJECTED_BY_OWNER` | SITTER | ✗ | 「飼主已拒絕變更」（PRD-023 AC-1.6） |
| T5 | `MODIFICATION_WITHDRAWN` | 對方 | ✗ | 飼主撤回：「飼主已撤回變更請求」（PRD-016 AC-3.1）；保母撤回：範本由 SD-NOTIFY 擬定 |
| T6 | `MODIFICATION_EXPIRED` | 雙方 | ✗ | 「變更請求已逾期」（PRD-016 AC-3.3） |
| E23 差額 0 | `MODIFICATION_SETTLED` | 雙方 | ✗ | 「變更已生效」（PRD-023 AC-1.1） |
| E23 差額 > 0 | `MODIFICATION_ACCEPTED_SUPPLEMENT` / `SUPPLEMENT_REQUIRED` | SITTER / OWNER | ✗ | OWNER：含補款金額 $ X 與「請於 YYYY-MM-DD HH:mm 前完成」（PRD-023 §4.1、BR-20）；SITTER：範本由 SD-NOTIFY 擬定 |
| E23 差額 < 0 | `REFUND_REQUIRED` | SITTER | ✗ | 「請退還 $ X 並上傳退款憑證」（PRD-023 AC-1.3） |
| T8 | `SUPPLEMENT_EXPIRED` | 雙方 | ✗ | 「補款逾期，新增行程未生效」（PRD-023 §4.3） |
| T9 | `SYSTEM_REFUND_REQUIRED` | SITTER | ✗ | 「請退還 $ X」（PRD-023 §4.3） |
| O10 | `ORDER_CANCELLED_BY_MODIFICATION` | 雙方 | ✗ | 「訂單已取消」（PRD-023 §4.5） |
| O14 | `PAYMENT_DISPUTE_OPENED` | 另一方 | ✗ | 「訂單已進入爭議處理」（PRD-024 §4.1）；ADMIN 不通知 |
| O13 | `SERVICE_DISPUTE_OPENED` | SITTER | ✗ | 「飼主回報服務問題，訂單進入爭議處理」（PRD-009 BR-20、baseline CQ-82）；ADMIN 不通知（CQ-9 已決） |
| O15 / O17 | `ORDER_MEDIATED` | 雙方 | ✗ | 「平台已完成此訂單的調解，結果：{已結案 / 已取消}」（PRD-020 BR-13、CQ-10）；參數 `outcomeLabel`（O15「已結案」、O17「已取消」，由 `OrderNotifier` 依 E29 終態給值，一律傳）；類別 `ORDER_AFFAIR`、Email 依偏好；範本 SD-NOTIFY §7.3（2026-12-24 改 `ACTIVE`） |
| O15 / O17 作廢 `SUBMITTED` 補款 | `SUPPLEMENT_VOIDED_BY_ADMIN` | 雙方 | ✓（2026-12-15 改不可關閉，PRD-014 BR-4、baseline CQ-73；SD-NOTIFY §13.3 O-4） | 「此筆補款由雙方自行處理」（PRD-024 BR-15） |
| O11 | `ORDER_COMPLETED_BY_OWNER` | SITTER | ✗ | 「飼主已確認結案」（PRD-009 BR-20、baseline CQ-82） |
| O12 | `ORDER_AUTO_COMPLETED` | OWNER、SITTER（各一則） | ✗ | 「訂單已自動結案」（PRD-009 BR-20、baseline CQ-82） |
| O9 | 不通知 | — | — | baseline 未要求 |
| C7 殭屍關閉 | 由 SD-FULFILL `closeZombieVisits` 發送 | — | — | 本 SD 不負責（PRD-008 BR-11） |

- 連結：OWNER 收件 `/owner/orders/{orderId}`，SITTER 收件 `/sitter/orders/{orderId}`；變更類加 `/orders/{orderId}/modifications/{modificationId}`。
- 通知內容不得含收款帳號完整值（只在付款頁顯示）。

### 7.3 失敗處理

| 情境 | 處理 |
|------|------|
| Resend 失敗 | 轉移已提交；SD-NOTIFY 排程重試 5 次後標記失敗 |
| GCS 上傳失敗 | 503，刪冪等紀錄，payment 不變 |
| 交易 B 失敗（E11） | 交易 C 帶 `claim_token` 確認仍持有、且 `payment_submissions` 無引用該物件鍵才刪；否則或刪不掉由 C10 清除（避免接手情境刪掉已提交 submission 的憑證） |
| 我的最愛加入失敗 | 只記 log（含 `orderId`），訂單不受影響，不重試 |
| 排程單筆失敗 | 該筆回滾、記含 id 的錯誤 log、計 `failed`，下一輪重試 |

---

## 8. 排程與外部服務

### 8.1 排程

共通規則（baseline §3.6、§5）：

| 項目 | 規則 |
|------|------|
| 觸發 | Cloud Scheduler → `POST /api/internal/cron/*`，標頭 `X-Internal-Secret`；不符 → 403 `FORBIDDEN`、不處理任何資料（PRD-027 EX-20；現行 `InternalSecretFilter` 回 401，依 §8.3 D3 修改） |
| 頻率 | 狀態類每 15 分鐘（baseline §5）；清除類每日 |
| 候選 | 唯讀查詢、`LIMIT 200`、以注入 `Clock` 的 `:now` 比對（不用 DB `now()`，方便測試注入時間）；自動觸發時排除 owner 或 sitter 為 `@e2e-journey.test` 的訂單，帶 `orderId` 時只處理該測試訂單（§6.3 C1–C10，使用者決定 2026-11-22） |
| 逐筆 | 協調者本身不開交易；每筆呼叫另一個 bean 的 `@Transactional`（`REQUIRED`）方法 → `tryLockForCron` → 鎖不到計 `skipped` → 鎖後重驗條件（含訂單非 `DISPUTED` 防線）→ 不符計 `skipped`、不寫 log、不發通知 → 符合則轉移 + `order_logs` + `enqueue` → commit 計 `processed`；例外 → 該筆回滾、記含 id 的錯誤 log、計 `failed`，繼續下一筆 |
| 時間預算 | 單次請求處理至候選清空或 50 秒為止（`app.order.cron.time-budget=PT50S`），剩餘留待下一輪；條件仍成立的列下一輪會再被查出 |
| 回應 | 200，body `processed`、`skipped`、`failed` |
| 重跑 | 冪等：終態列不再被候選查出；重驗擋掉已處理者 |
| 連線 | 一次只佔 1 條連線（候選查詢結束後才開始逐筆） |

| 代號 | 端點 | 頻率 | 候選查詢（唯讀） | 逐筆處理（獨立交易，鎖後重驗） | 冪等 / 重跑 | 索引 |
|------|------|------|-----------------|------------------------------|-----------|------|
| C1 | `/api/internal/cron/orders/review-expiry` | 15 分 | `orders WHERE status='PENDING' AND review_expires_at <= :now` | 重驗仍 `PENDING` 且到期 → O4：取消共同附帶動作、`cancel_reason_code=REVIEW_EXPIRED`、原因「保母未於期限內回覆」、`ORDER_REVIEW_EXPIRED`、enqueue 雙方 | 已取消者不再被查出；撤回 / 婉拒先到者重驗略過 | `ix_orders_review_expiry` |
| C2 | `/api/internal/cron/payments/reminder` | 15 分 | `payments WHERE status='UNPAID' AND purpose='INITIAL' AND remind_at <= :now AND reminded_at IS NULL AND due_at > :now` | 重驗同條件 → 寫 `reminded_at`、enqueue OWNER 付款提醒（`mandatory`）；不寫 `order_logs` | `reminded_at` 與通知同交易，重跑不重發；`SUBMITTED` / 已過 `due_at` 不發 | `ix_payments_remind` |
| C3 | `/api/internal/cron/payments/initial-expiry` | 15 分 | `payments WHERE status='UNPAID' AND purpose='INITIAL' AND due_at <= :now` | 重驗 payment 仍 `UNPAID`、訂單仍 `PENDING_PAYMENT` → O8：取消共同附帶動作（payment VOID）、`PAYMENT_EXPIRED`、enqueue 雙方（`mandatory`） | 已 VOID 不再被查出；上傳先到者重驗為 `SUBMITTED` 略過 | `ix_payments_due` |
| C4 | `/api/internal/cron/payments/escalation` | 15 分 | `payments WHERE status='SUBMITTED' AND purpose='INITIAL' AND escalate_at <= :now AND escalated_at IS NULL` | 重驗仍 `SUBMITTED` → 建 `INITIAL_PAYMENT_UNVERIFIED` 待辦、寫 `escalated_at`、`PAYMENT_ESCALATED`、enqueue 雙方 | `escalated_at` + `ux_admin_tasks_open` | `ix_payments_escalate` |
| C5 | `/api/internal/cron/modifications/expiry` | 15 分 | `modification_requests WHERE status IN ('REQUESTED','QUOTED') AND expires_at <= :now` | 鎖訂單後重驗變更仍 `REQUESTED` / `QUOTED` 且到期 → `EXPIRED`、`ended_at`、`MODIFICATION_EXPIRED`、enqueue 雙方 | 終態不再被查出 | `ix_modreq_expiry` |
| C6 | `/api/internal/cron/modifications/supplement-expiry` | 15 分 | `payments WHERE status='UNPAID' AND purpose='SUPPLEMENT' AND due_at <= :now` | 重驗補款仍 `UNPAID`、變更仍 `AWAITING_SUPPLEMENT` → T8：payment VOID、變更 `EXPIRED` + `ended_at` → flush → `total_amount = max(0, total_amount − Σ 本變更 quoted_content 減少目標的快照單價)` → 已收淨額 > 新 `total_amount` 時 T9 建 SYSTEM 變更（`AWAITING_REFUND`、`source_modification_id`）與退款 payment；否則檢查 O10 → `SUPPLEMENT_EXPIRED`（O10 另一列）→ enqueue | 整筆同交易，失敗整筆回滾（PRD-023 EX-18）；`SUBMITTED` 不被查出 | `ix_payments_due` |
| C7 | `/api/internal/cron/visits/zombie` | 15 分 | 經 SD-FULFILL `VisitQueryService.findOrderIdsWithZombieVisits(maxServiceDate, {CONFIRMED, IN_PROGRESS, DISPUTED}, 200, cronScope)`（`cronScope` 由 C7 的 `orderId` 參數建立）：`visits.status='PENDING' AND service_date <= :maxServiceDate`，**唯讀 JOIN `orders`** 只取上述三種狀態（不含 `PENDING_PAYMENT`，baseline CQ-56；JOIN 為排程候選的表擁有權例外，CQ-22 已決），依訂單分組 | 每張訂單一交易：排程鎖 → SD-FULFILL `closeZombieVisits(lockedOrder, now, VISIT_ZOMBIE_HOURS)`（簽名同 §2.4.2）→ `onVisitLeftPending`（`CONFIRMED` 則 O9，另寫 `ORDER_STARTED` 列）→ `onVisitFinished` 重算基準 → `VISITS_CLOSED_BY_SYSTEM`（payload 行程 id） | 已關閉者不再被查出 | `ix_visits_zombie` |
| C8 | `/api/internal/cron/orders/auto-complete` | 15 分 | `orders WHERE status='IN_PROGRESS' AND completion_basis_at <= :threshold AND NOT EXISTS 未結束變更`（`:threshold = now − AUTO_COMPLETE_HOURS`，在 Java 端計算，讓 `ix_orders_auto_complete` 可做範圍掃描） | 重驗：有效行程全為 `DONE` / `CLOSED_BY_SYSTEM`（不看日誌，CQ-40）、無未結束變更、基準時間條件 → O12：`completed_by=SYSTEM`、`completed_at`、`ORDER_COMPLETED` | 已完成者不再被查出 | `ix_orders_auto_complete`、`ux_modreq_open_per_order` |
| C9 | `/api/internal/cron/idempotency/cleanup` | 每日 | 分批 `DELETE FROM idempotency_records WHERE id IN (SELECT id ... WHERE expires_at < :now LIMIT 5000)`；同一支也分批清舊表 `idempotency_keys WHERE created_at < :now − 24h`（舊 `CleanIdempotencyKeysJob` 在 prod 從未執行），直到舊表移除 | 每批一個短交易，直到 0 列或時間預算用完；不鎖訂單 | 刪除天然冪等 | `ix_idempotency_expires` |
| C10 | `/api/internal/cron/storage/payment-proof-orphans` | 每日 | 列出 `payment-proofs/{d}/` 前綴（d = 今天往前 1–7 天，UTC），取建立時間 > 24h 的物件 | 物件鍵不在 `payment_submissions.proof_object_key`、且對應的 `idempotency_records` 不是 `PROCESSING` → 刪除；GCS 刪除失敗記 log 下次再試；不開 DB 寫入交易 | 只刪無引用物件；重跑天然冪等 | `ux_submissions_object_key` |
| C11 | `/api/internal/cron/notifications/email-dispatch`（= SD-NOTIFY NC1，契約見 SD-NOTIFY §4.3、§6.5；2026-12-15 回寫：可選 `?orderId=` 時訂單**雙方皆須**為 `@e2e-journey.test` 帳號，否則 404；可選 `?recipientUserId=` 限測試帳號、不符 404，兩者同帶取交集；由 `InternalNotifyCronController` 提供） | 5 分 | 歸 SD-NOTIFY（CQ-52），本 SD 只依賴其存在 | — | — | — |

- 舊排程處置：`CleanIdempotencyKeysJob` 刪除（`@EnableScheduling` 只標在 `@Profile("local")` 的 `LocalCronSimulator`，prod 從未執行），其工作併入 C9；`LocalCronSimulator` 改為依序呼叫 C1–C10（§8.4）。
- 行程 `IN_PROGRESS` 逾時出口（baseline §6）歸 SD-FULFILL，與本 SD 同一次發布（§8.4）。
- Cloud Scheduler job 建立（10 支）與 Secret 注入見 §8.3。

### 8.2 外部服務與設定

| 服務 | 用途 | Mock 開關 | 失敗處理 | 設定 / Secret |
|------|------|----------|---------|--------------|
| GCS | 付款 / 退款憑證私有物件、V4 簽名網址 | `@Profile("local")` → `LocalMediaStorageServiceImpl` | 上傳失敗 503 `STORAGE_UNAVAILABLE`（不記冪等，可重試）；交易失敗時僅在仍持有 `claim_token` 且無 submission 引用時刪物件，其餘交 C10；簽名失敗 503 | `gcp.storage.bucket-name`；Cloud Run 以 attached service account 簽名 |
| Resend | Email | SD-NOTIFY 負責 | SD-NOTIFY 排程重試 5 次 | SD-NOTIFY |
| 收款帳號加密 | 快照加解密（AES-256-GCM，每次隨機 96-bit IV；**AAD = UTF-8 字串 `payments:{payments.id}:payee_account_snapshot`**，2026-11-22 依 NFR-003 U-8、CQ-48 新增）。`PayoutSnapshotCipher.encrypt(snapshot, paymentId)` / `decrypt(ciphertext, keyVersion, paymentId)`；payment 的 UUID 由 Service 在加密前產生（不依賴 DB `DEFAULT gen_random_uuid()`），INSERT 時寫入同一值。不需遷移（AAD 由既有欄位組成）、`payee_account_key_version` 維持 1；既有無 AAD 的密文只存在 local / 測試 DB（`V20261122_01` 尚未部署 prod），以 test-data cleanup 重建，不寫「無 AAD 也接受」的相容分支（相容分支等於保留可被搬移的舊格式） | 無（本地以本地金鑰） | 金鑰缺失 → 應用程式啟動失敗；解密失敗（含密文被搬到別列使 AAD 不符、竄改任一位元組）→ 500 `INTERNAL_ERROR` 並記 ERROR log，不回傳部分欄位 | `APP_CRYPTO_KEY`：**不得有預設值**（移除 `application.yml` 現有預設，CQ-72、抽樣缺陷 #1）；`deploy.yml` 以 `--set-secrets` 自 Secret Manager 注入 |
| Cloud Scheduler | 觸發 C1–C10 | local 用 `LocalCronSimulator` | 單次失敗由下一輪補（條件以時間判斷） | `INTERNAL_CRON_SECRET`：prod 不得有預設值（現行 `application.yml` 有 `local-secret-123` 預設，需改為只在 local profile 提供） |

| 參數（`app.order.*`，皆可由環境變數覆寫） | 值 | 出處 |
|------|----|------|
| `urgent-window-hours` | 2 | baseline §5 |
| `payment-reminder-lead-hours` | 48 | baseline §5 |
| `modification-timeout-hours` | 72 | baseline §5 |
| `visit-zombie-hours` | 72 | baseline §5 |
| `auto-complete-hours` / `dispute-window-hours` | 48 / 48 | baseline §5 |
| `care-log-edit-hours` | 24（讀 SD-FULFILL 設定，不重複定義） | baseline §5 |
| `idempotency-ttl-hours` / `idempotency-lock-seconds` | 24 / 30 | baseline §3.6、§5 |
| `lock-timeout` | 3s | baseline §3.6 |
| `proof-max-bytes` / `proof-url-ttl` | 5242880 / PT5M | PRD-007 BR-5、BR-17 |
| `cron.batch-size` / `cron.time-budget` | 200 / PT50S | 技術決策 §11 |
| `max-amount` | 999999 | baseline §4、CQ-74 |
| `owner-pending-per-sitter-max` | 3 | NFR-003 CQ-43（PRD-005 待回寫） |

### 8.3 部署清單（只列，不在本文件執行）

| # | 項目 | 內容 | 驗證 |
|---|------|------|------|
| D1 | `APP_CRYPTO_KEY` | 移除 `application.yml` 的預設值（`${APP_CRYPTO_KEY}`，無 `:` 後備值）；Secret Manager 建立 `APP_CRYPTO_KEY`；`deploy.yml` 的 `--set-secrets` 加 `APP_CRYPTO_KEY=APP_CRYPTO_KEY:latest`；local profile 在 `application-local.yml` 提供本機用金鑰（該檔被 `.gitignore`）；**測試用金鑰放 `backend/src/test/resources/config/application.yml`**（只在測試 classpath，不進 prod image；放 `config/` 子目錄是為了只覆蓋同名屬性，放 classpath 根目錄會整份取代主程式 `application.yml`），讓 CI checkout 後 `mvn test` 不因 placeholder 無法解析而失敗。遷移同時清空 `profiles.bank_account_info`（CQ-20），部署後通知測試保母重設收款帳號 | prod 缺值時應用程式啟動失敗；`gcloud run services describe` 的 env 清單出現 `APP_CRYPTO_KEY`（只看名稱）；CI `mvn test` 綠燈 |
| D2 | `INTERNAL_CRON_SECRET` | 移除 `application.yml` 的 `local-secret-123` 預設值，只在 `application-local.yml` 與 `backend/src/test/resources/config/application.yml`（測試值）提供；prod 由現有 `--set-secrets` 注入；`deploy.yml` 的 E2E 步驟已用 secret | prod 缺值時啟動失敗；CI `mvn test` 綠燈 |
| D3 | `InternalSecretFilter` | 驗證失敗回 403 `FORBIDDEN`（§6.5 格式），不再回 401；移除 debug log 中的 header 值，失敗只記路徑；改用常數時間比較 | `InternalCronSecurityTest`：缺 / 錯 secret、一般使用者 token → 403，且 log 不含 secret |
| D4 | multipart 上限 | 全域 `spring.servlet.multipart.max-file-size=20MB`、`max-request-size=21MB`、`server.tomcat.max-swallow-size=21MB`；E11 自行檢查 5 MB（§6.1）；其他模組上傳端點須各自檢查上限（§8.4 影響清單） | E11 傳 5.5 MB → 422 `PROOF_FILE_TOO_LARGE`；KYC / 照護媒體上傳既有上限測試仍通過 |
| D5 | Cloud Scheduler | 建立下表 10 支 job 與 SD-NOTIFY 的 C11（`notification-email-dispatch`，`4-59/5 * * * *`，同發布；SD-NOTIFY 撰寫時沿用此分鐘）：HTTP POST 到 `https://{Cloud Run 網址}{path}`、標頭 `X-Internal-Secret`（值取 Secret Manager）、時區 `Asia/Taipei`、`attempt-deadline` 60s、重試 0 次（下一輪自然補） | 每支手動觸發一次回 200 與計數 |
| D6 | 部署順序 | 後端（含 `V20261122_01` 與 SD-NOTIFY 投遞欄位遷移，後者版號須早於或與 `V20261122_01` 同批）→ 前端，連續執行；接受短暫空窗（§11 技術決策 2）。遷移成功即不可回滾：失敗只能修正後重新部署（forward fix），遷移成功後舊 revision 不可再接流量 | 部署後 E2E journey 全綠 |
| D7 | `SecurityConfig` | (1) `GET /api/sitters/*/booking-context` 加入 `permitAll`（Optional JWT，帶 token 時仍解析身分）；(2) `authenticationEntryPoint` 改寫成 §6.1 格式 `401 {code: UNAUTHENTICATED}`；(3) `accessDeniedHandler`（含 `/api/internal/**` 的 `hasRole("INTERNAL")` 拒絕）改寫成 §6.1 格式 `403 {code: FORBIDDEN}`，不再回空 body。entryPoint / handler 為全域，影響其他模組的 401 / 403 斷言（§8.4） | 匿名 E31 → 200；無 token 打 E2 → 401 `UNAUTHENTICATED` §6.1 格式；一般 token 打 C1 → 403 §6.1 格式 |
| D8 | Hikari（prod） | `application-prod.yml` 明寫 `minimum-idle: 1`、`connection-timeout: 5000`（`maximum-pool-size: 3` 不變）：pool 滿時 5 秒內快速失敗，不排隊 30 秒；訂單鎖最多等 3 秒，總時間仍在 5 秒內 | 壓測或手動並行 4 個請求時第 4 個在 5 秒內回錯，不卡 30 秒 |
| D9 | GCS 權限 | 確認 Cloud Run runner SA（`cat-sitter-runner`）在 `cat-sitter-media-bucket` 有 `storage.objects.list` / `storage.objects.delete`（C10）與 `iam.serviceAccounts.signBlob`（V4 簽名）；只檢查不改 lifecycle | C10 手動觸發一次成功 |
| D10 | Jackson | 全域 `spring.jackson.deserialization.accept-float-as-int=false` | E6 加價 `100.5` → 400 |

| Job 名稱 | Path | Cron（Asia/Taipei） |
|---------|------|--------------------|
| `order-review-expiry` | `/api/internal/cron/orders/review-expiry` | `0-59/15 * * * *`（:00 / :15 / :30 / :45） |
| `payment-reminder` | `/api/internal/cron/payments/reminder` | `1-59/15 * * * *` |
| `payment-initial-expiry` | `/api/internal/cron/payments/initial-expiry` | `2-59/15 * * * *` |
| `payment-escalation` | `/api/internal/cron/payments/escalation` | `3-59/15 * * * *` |
| `modification-expiry` | `/api/internal/cron/modifications/expiry` | `5-59/15 * * * *` |
| `modification-supplement-expiry` | `/api/internal/cron/modifications/supplement-expiry` | `6-59/15 * * * *` |
| `visit-zombie` | `/api/internal/cron/visits/zombie` | `8-59/15 * * * *` |
| `order-auto-complete` | `/api/internal/cron/orders/auto-complete` | `10-59/15 * * * *`（取代現行同路徑 job 的排程設定） |
| `idempotency-cleanup` | `/api/internal/cron/idempotency/cleanup` | `12 3 * * *` |
| `payment-proof-orphans` | `/api/internal/cron/storage/payment-proof-orphans` | `13 4 * * *` |
| `cat-sitter-notifications-cleanup`（現有，SD-NOTIFY NC2；原記為 `notification-cleanup`，名稱以 README 為準） | `/api/internal/cron/notifications/cleanup` | `11 2 * * *`；正式站**維持 PAUSED 到正式上線前**，恢復時才改此 cron（SD-NOTIFY §8.3、§8.4 N-D3，CQ-15） |
| `media-cleanup`（現有，PRD-013） | `/api/internal/cron/media/cleanup` | `26 3 * * *`（同上） |
| `media-expiry-warning`（現有，PRD-013；協調者依 M32 改寫） | `/api/internal/cron/media/expiry-warning` | `28 1 * * *`（同上） |
| `test-data-cleanup-e2e-journeys`（現有，測試） | `/api/internal/cron/test-data/cleanup-e2e-journeys` | `41 5 * * *`（同上） |
| `test-data-cleanup-seed-orders`（現有，測試） | `/api/internal/cron/test-data/cleanup-seed-orders` | **刪除 job**（端點依 §8.4.3 刪除，避免排程打到 404） |
| `kyc-file-retention`（SD-TRUST KC1，2026-12-10 登記） | `/api/internal/cron/kyc/file-retention` | `42 3 * * *`（03:42；建立歸 SD-TRUST T-D2） |
| `kyc-orphan-cleanup`（SD-TRUST KC2，2026-12-10 登記） | `/api/internal/cron/storage/kyc-orphans` | `43 4 * * *`（04:43；建立歸 SD-TRUST T-D2） |
| `avatar-orphans`（SD-SUPPLY SC1，2026-12-10 登記；名稱同回應 `job`） | `/api/internal/cron/storage/avatar-orphans` | `58 4 * * *`（04:58；建立歸 SD-SUPPLY SD-5） |

部署前以 `gcloud scheduler jobs list --location=<region>` **唯讀**核對實際 job 清單與現行頻率，表外的 job 一律補排進空檔分鐘；建立 / 修改 / 刪除 job 須使用者當次同意。

**排程錯開與連線預算**（SD-FULFILL 資料審查 #6）：每支排程各佔不同分鐘，與 SD-FULFILL FC1 `7-59/15`（:07 / :22 / :37 / :52）、FC2 `27 * * * *` 及 C11 `4-59/5`（個位數 4 / 9）都不重疊。分鐘佔用：C1 0、C2 1、C3 2、C4 3、C11 4 / 9、C5 5、C6 6、FC1 7、C7 8、C8 10，各再 +15 / +30 / +45；FC2 27；每日 job 落在空檔（11–13、26、28、41–43、56–58 分）：notification-cleanup 02:11、media-expiry-warning 01:28、C9 03:12、media-cleanup 03:26、C10 04:13、test-data-cleanup-e2e-journeys 05:41；2026-12-10 登記 SD-TRUST KC1 03:42、KC2 04:43（41–43 區間，當小時無其他每日 job）與 SD-SUPPLY SC1 04:58（56–58 區間，時間預算 45 秒，在 04:59 的 C11 開始前結束）。本表是全站排程分鐘佔用的唯一登記處，其他模組新增排程須先登記於此。每支排程的時間預算 50 秒（§8.1，SD-FULFILL / SD-NOTIFY 與現有排程須採同一上限，自 controller 開始處理起算），在下一分鐘的排程開始前結束，因此實例已暖機時任何時刻最多只有 1 支排程佔用 1 條連線；prod pool 3 條中至少保留 2 條給使用者請求，配合 D8 `connection-timeout: 5000` 不會排隊。Cloud Scheduler 若延遲或重試造成重疊，排程協調者逐筆處理仍只用 1 條連線，最壞同時 2 支排程佔 2 條、使用者請求剩 1 條。**冷啟動（推測性）**：`min-instances: 0` 時冷啟動估計多 10–30 秒（未實測），預算自 controller 開始才起算，所以一支排程從 Scheduler 觸發到結束最長約 80 秒，可能與下一分鐘的排程重疊 → 最壞仍是 2 支排程各佔 1 條、使用者剩 1 條；冷啟動期間尚無使用者連線，實際影響更小。上線後以 Cloud Logging 的排程耗時核對，若常態超過 60 秒再調整預算或分鐘間隔。

### 8.4 同發布範圍與過渡改寫清單（CQ-21 已決：ORDER + FULFILL 一起實作、一起發布）

> SD-ORDER 核准後**不單獨實作**。接著重寫 PRD-008 / 009 / 022 與 SD-FULFILL，兩者同一次發布；同一次發布改寫下列所有未重建模組的呼叫點。行號為 2026-11-22 現況，實作時以 repo 為準。

#### 8.4.1 同發布的依賴

| 提供方 | 必須交付 | 本 SD 使用處 |
|--------|---------|-------------|
| SD-FULFILL | `VisitCommandService`（`createVisits`、`cancelPendingVisits`、`cancelVisits`、`closeZombieVisits`）、`VisitQueryService`（`listVisits`、`findOrderIdsWithZombieVisits`），契約見 §2.4.2；`FulfillTestInspectionQuery.inspect(orderId)`（§10.4 `inspect` 的行程 / 日誌區塊，內容由 SD-FULFILL 定義）；FC1 / FC2 同樣支援可選 `orderId` 並在自動觸發時跳過測試帳號；開始 / 結束行程改經 `OrderLockService`；`IN_PROGRESS` 行程逾時出口（baseline §6）；E2E 用的行程狀態造資料端點（§10.4） | O1、E23、T7、T10、C6、C7、E29、O9、`completion_basis_at` |
| SD-NOTIFY（**已由 SD-NOTIFY 正式定義並實作，2026-12-15**：`enqueue` 契約見 SD-NOTIFY §2.4.1、`NotificationQueryForTest` 見 §2.4.3、C11 = NC1 見 §4.3 / §6.5、投遞欄位與 `email_status` 值域見 §3.2 / §5；以下為原始需求紀錄） | `NotificationService.enqueue(NotificationCommand)`（`MANDATORY`，含 `relatedOrderId`）；`NotificationQueryForTest.findByRelatedOrderId(orderId)`（§10.4 `inspect` 用：`type`、收件者、`mandatory`、Email 投遞狀態）；C11 同樣支援可選 `orderId` 並在自動觸發時跳過測試帳號（§6.3 C1–C10 規則），另支援可選 `recipientUserId`（限 `@e2e-journey.test`，不符 404；與 `orderId` 取交集；SD-TRUST KYC 通知無訂單，2026-12-10 修訂）；收件者為 `@e2e-journey.test` 帳號時 C11 不呼叫 Resend，`emailStatus` 記 `SUPPRESSED_TEST`（代表依偏好本應寄出，供 TS 斷言；避免 Resend 測試模式拒收與額度消耗）；`notifications` 投遞欄位遷移（`email_status`、`email_attempts`、`email_next_attempt_at`、`email_last_error`，版號早於或與 `V20261122_01` 同批）；C11 排程端點與 Cloud Scheduler job；§7.2 類型代碼的範本 | 所有轉移 |
| SD-CARE | `PetQuery.findForBooking(Set<UUID>)` | E1 毛孩檢查 |
| SD-IDENTITY | `GatekeeperQuery.evaluate(sitterId, viewerId, tier)` | E1、E31 門禁 |
| SD-IDENTITY（2026-12-20 新增，**非**本表的 ORDER + FULFILL 同發布範圍；發布規則見 §8.5） | `RegularListQuery.isListed(sitterId, ownerUserId)` 正式實作（取代本 SD 的 `TransitionalRegularListQuery`） | E1、E31 免填判斷（§3.4） |
| SD-TRUST | `SitterStandingQuery.get(sitterId)`（五值 `kycStatus`、`suspended`、`kycPassed()`，SD-TRUST §2.3.1；SD-TRUST 已重建，正式實作 `SitterStandingQueryImpl` 取代 `TransitionalSitterStandingQuery`） | E1、E31 KYC / 停權；`TransitionalSubscriptionQuery` 停權來源 |
| SD-SUPPLY（公開檔案部分已重建：`PublicProfileQueryImpl` 六個方法，§2.4.2；其餘未重建，過渡實作） | `PayoutAccountQuery`、`ServicePlanQuery.findForBooking`、`SitterQuestionQuery.listActive`、`FavoriteSitterService.addIfAbsent`：在現有 `PaymentService`（收款帳號部分）/ `ServicePlanService` / `SitterQuestionService` / `SitterPublicProfileService` / `FavoriteSitterService` 上新增介面方法，SD-SUPPLY 重建時接手 | E1、E5、E6、E23、E31 |
| SD-BILLING（未重建，過渡實作） | `SubscriptionQuery.current(sitterId)`：包裝現有訂閱查詢 | `PlanPolicy` |

#### 8.4.2 舊呼叫點改寫

| # | 檔案:行（現況） | 現況 | 處置（改呼叫的介面） |
|---|----------------|------|--------------------|
| M1 | `VisitReportService.java:518`、`:522`、`:524` | 開始行程直接 `visit.setStatus("IN_PROGRESS")`、`order.setStatus("IN_PROGRESS")` 並 save，不經鎖 | SD-FULFILL 改寫：不加鎖讀 visit 取 `orderId` → `OrderLockService.lockForTransition` → 重讀 visit → 改行程 → `OrderLifecycleService.onVisitLeftPending(STARTED)` |
| M2 | `VisitReportService.java:563`、`:565` | 結束行程直接設 `DONE` | 取鎖 → 改行程 → `OrderLifecycleService.onVisitFinished` |
| M3 | `VisitReportService.java:138、243、266、279、332、378、526、567` | `AuditLogService.writeOrderLog`（`REQUIRES_NEW`，寫已刪除的 `operator_id`） | 改用 `OrderLogWriter`（`MANDATORY`，`operator_role` / `operator_user_id`）；行程類 action 由 SD-FULFILL 定義 |
| M4 | `AuditLogService.writeOrderLog` | `REQUIRES_NEW` 寫 `order_logs` | 刪除方法；`writeLog` / `writeUserActionLog` 不屬訂單，保留 |
| M5 | `CompletionService.java:44`、`:47` | 殭屍行程 → `CLOSED_BY_SYSTEM` | 刪除，由 C7 取代 |
| M6 | `CompletionService.java:78、113、170、219` | 自動結案 / 結案 / 爭議 | 刪除，由 C8 / E25 / E26 取代；整個類別刪除 |
| M7 | `InternalCronController` `/orders/auto-complete` | 呼叫 `completionService.triggerAutoCompletion` | 改接 C8；新增 C1–C7、C9、C10 端點 |
| M8 | `ConfirmOrderService.java:46`、`:47`、`:62` | → `PENDING_PAYMENT`、寫快照 | 刪除類別（E6） |
| M9 | `EvaluationService.java:95–154` | 報價 / 婉拒、行程取消 | 刪除類別（E6 / E7） |
| M10 | `OwnerCancellationService.java:98–105` | 撤回、行程取消 | 刪除類別（E8） |
| M11 | `PaymentService.java:130、137、146、192、197、198、242、250、259` 與 3 處 `writeOrderLog` | 舊付款流程 | 刪除付款部分（E11 / E14 / E15）；收款帳號設定部分保留並包成 `PayoutAccountQuery`（SD-SUPPLY 過渡），`SitterProfileController` 依賴不變 |
| M12 | `ModificationService.java:75–387` | 舊變更狀態機（`MODIFYING` / `REFUND_VERIFY`） | 刪除類別（E17–E23、C5、C6） |
| M13 | `SupplementPaymentResolver.java`、`PaymentProofAccessService.java`、`PaymentProofAclMigrationService.java` | 舊補款 / 憑證網址 / ACL 遷移 | 刪除類別（E13）；`InternalMaintenanceController` 的 ACL 遷移端點一併刪除 |
| M14 | `BookingService.java:131`、`:139`、`:150` | 建訂單與 `Visit.builder` | 刪除類別（E1；行程經 `createVisits`） |
| M15 | `MediaExpiryWarningBatchProcessor.java:36` | `orderRepository.saveAndFlush(order)` 寫 `media_expiry_warned`（整列 UPDATE、不鎖） | 改呼叫 `OrderSnapshotService.markMediaExpiryWarned(orderId)`（單欄 UPDATE） |
| M16 | `MediaRetentionServiceImpl.java:89`、`:100` | `findActiveSnapshotsForUpgrade` + `orderSnapshotRepository.save` | 改呼叫 `OrderSnapshotService.extendMediaRetentionForSitter` |
| M17 | `MediaRetentionServiceImpl` / `VisitReportService:463–471` 讀 `order_snapshots` | 直接讀快照 | 改呼叫 `OrderQueryService.getMediaQuota` |
| M18 | `PetService.java:124`、`:250` | `findByOwnerIdAndStatusNotIn` 再讀已刪除的 `order.getItems()` | 改呼叫 `hasActiveOrderWithPet` / `hasActiveOrderBetween` |
| M19 | `AuthService.java:379` | `existsActiveOrderForParty` | 改呼叫 `OrderQueryService.hasActiveOrder` |
| M20 | `CareRelationshipGuard.java:43` | `existsOrderBetween`（過濾已刪除的 `is_deleted`） | 改呼叫 `hasAnyOrderBetween` |
| M21 | `ReferralService.java:70` | `orderRepository.findById` | 改呼叫 `getParticipants` / `isDeclinedBySitter`（PRD-027 BR-3） |
| M22 | `NotificationListener.java:46、68、90、117、141`（`@Async` + `AFTER_COMMIT`，讀 `orderRepository`） | 訂單事件通知 | 刪除訂單相關 handler 與 `PaymentVerifiedEvent`、`PaymentProofSubmittedEvent`、`OrderCancelledByOwnerEvent` 等事件類別；改由各轉移交易內 `enqueue()` |
| M23 | `GatekeeperService` 的 `NO_QUESTIONNAIRE` 規則判斷；`TransitionalGatekeeperQuery` 註解「`NO_QUESTIONNAIRE` 規則無效果」 | ULTIMATE 永久免填（已無效果） | 本 SD 不讀、不依賴 `NO_QUESTIONNAIRE`：送單免填只看熟客、`RegularListQuery`、無題目（§3.4）。殘留的舊 `NO_QUESTIONNAIRE` 資料**不再「保留無效果」**：由 SD-IDENTITY 依 PRD-001 BR-29 遷移成熟客名單（保母登錄）項目後刪除原規則（與熟客名單 API、`RegularListQuery` 正式實作同一次發布，PRD-001 BR-30）；門禁 API 自該次起拒絕 `ruleType=NO_QUESTIONNAIRE`（400，PRD-001 BR-12）。遷移前殘留列不參與門禁評估（PRD-001 BR-12），`TransitionalGatekeeperQuery` 現況已只看 `BLACK` / `WHITE`，不需改。遷移與其整合測試歸 SD-IDENTITY（2026-12-20 改寫，原為「資料保留但無效果」，與 PRD-001 BR-29 矛盾） |
| M24 | `TestDataCleanupService`、`OrderRepository.softDeleteByPartyEmails` | 軟刪除訂單 | 改用 §10.4 的硬刪除清單；刪除 repository 方法 |
| M25 | `E2eJourneyDataCleanupService.java:54–60` | 只刪 order_logs / order_snapshots / visits / orders | 依 §10.4 順序擴充 |
| M26 | `OrderRepository.java:28–30` `findByIdForUpdate`（`PESSIMISTIC_WRITE`）、`:51` `existsByPaymentIdempotencyKey`、`existsActiveOrderForParty`、`existsOrderBetween`、`findByOwnerIdAndStatusNotIn`、`softDeleteByPartyEmails`；`ModificationRequestRepository.java:14` `existsBySupplementIdempotencyKey`；`VisitRepository.java:16` `findByStatusAndScheduledAtBefore`；`OrderSnapshotRepository.findActiveSnapshotsForUpgrade`；`OrderRepository.java:32–35` `findOrdersReadyForAutoComplete`（JPQL 用 `v.order`、`scheduledAt`，SD-FULFILL 刪欄後啟動即失敗；與 M6 同發布刪除） | 舊鎖、舊冪等、跨模組查詢 | 刪除；訂單聚合 Repository 只准 order 套件依賴（`OrderAggregateArchTest`） |
| M27 | `infrastructure/cron/LocalCronSimulator.java:28`、`:37` | 呼叫舊 `triggerAutoCompletion`；`CleanIdempotencyKeysJob` 只在 local 執行 | 改為依序呼叫 C1–C10；刪除 `CleanIdempotencyKeysJob`（併入 C9） |
| M28 | `IdempotencyService.checkAndConsume`（KYC、照護記事 / 媒體、照護日誌使用） | 舊冪等（重複回 409） | **照護日誌**隨 SD-FULFILL 同發布改用共用 `idempotency_records`（`@Idempotent`）；KYC、照護記事 / 媒體本次不改、維持舊表，各自 SD 重建時改用；舊方法改名為 `LegacyIdempotencyService` 以免與共用 `IdempotencyService` 撞名 |
| M29 | `OrderController`、`OrderQueryServiceImpl`、`OrderDetailResponseDto`、`OrderSummaryDto`、`ModificationRequestDetailDto`、舊 `Order` / `ModificationRequest` entity 欄位 | 舊 API 與 DTO | 依 §6 重寫；舊 entity 欄位隨 §5.1 移除 |
| M30 | 前端 `OwnerOrderDetail`、`OrderEvalView`、`PublicBookingPage`、`SitterOrders`、`OwnerOrders`、`SitterModificationQuote`、`OwnerModificationConfirm`、`OrderModificationWizard`、`AdminResolvePanel`、`statusLabels`、`StatusBadge`、`modificationPhase`、`orderApi` 與 mock E2E fixture | 舊狀態、舊路徑、`{ error }` 格式 | 依 §9 重寫；錯誤一律經 `getApiError`（§9.2） |
| M31 | `domain/model/BaseEntity`（`id`、`@Version version`、`created_at`、`@CreatedBy created_by`、`updated_at`、`@LastModifiedBy updated_by`、`is_deleted`）與 `RequestAuditorAware` | 本 SD 刪除 `orders` / `modification_requests` / `order_snapshots` 的 `is_deleted`、`created_by`、`updated_by`，新表不含這些欄位；沿用 `BaseEntity` 會讓 local `ddl-auto: validate` 失敗、prod 執行期 SQL 錯誤 | 依 SD-GLOBAL-SPEC §2.5：訂單聚合實體改繼承 `AuditedEntity`（`id`、`created_at`、`updated_at`）或 `VersionedEntity`（再加 `@Version version`）；需要建立者的欄位（`payments.created_by`、`admin_tasks.opened_by`、`modification_requests.initiated_by_user_id`、`payment_submissions.submitted_by`）由 Service 明確寫入（SYSTEM 寫 NULL），不掛 `@CreatedBy`；舊 `BaseEntity` 保留給未重建模組。版本欄：`orders`、`payments`、`payment_submissions`、`modification_requests`、`admin_tasks`、`order_snapshots` 用 `VersionedEntity`；`order_items`、`order_item_pets`、`order_answers`、`order_plan_snapshots`、`order_logs`、`idempotency_records` 不繼承任何基底（不可變列或自管欄位） |
| M32 | `OrderRepository.java:69–85` `findOrdersPendingMediaExpiryWarning`（native SQL 讀 `service_report_media.is_deleted`，SD-FULFILL 刪該欄後每次排程 SQL 失敗；且是本 SD Repository 直讀 SD-FULFILL 的表） | PRD-013 媒體到期提醒候選 | 拆成兩步：本 SD 新增 `OrderQueryService.findCompletedOrdersPendingMediaExpiryWarning(OffsetDateTime from, OffsetDateTime to, int limit)`（只讀 `orders` / `order_snapshots`：`COMPLETED`、`media_expiry_warned=false`、`completed_at + media_retention_days` 落在提醒視窗）；是否仍有未清除媒體改呼叫 SD-FULFILL `CareLogMediaRetentionPort.hasUnpurgedMedia(Set<UUID> orderIds)`；協調者為 `MediaExpiryWarningBatchProcessor`（SD-CARE 範圍，同發布改寫；歸屬與 SD-FULFILL F-M22 協調，本列只負責 `orders` 部分） |
| M33 | `e2e/journeys/order-modification-negotiation.spec.ts`、`e2e/journeys/trust-gating-boundary.spec.ts` | 讀舊訂單 / 變更 / 付款 API 與狀態 | **本 SD 認領訂單相關步驟**（送單、報價、付款、變更協商、結案的 API 呼叫與斷言）依 §6 改寫；行程相關步驟（F1 回應形狀、`scheduledAt`、`/api/visits/{id}/start`）由 SD-FULFILL F-M25 改寫；同一支 spec 兩邊同一次 PR 修改 |
| M34 | `QuestionnaireExemptReason`（只有 `REGULAR_OWNER`、`NO_ACTIVE_QUESTIONS`）；`BookingRules.questionnaire`（熟客 → 無題目兩段）；前端 `SitterOrderDetail.tsx` 免填標籤（`REGULAR_OWNER` 以外一律顯示「免填：保母無題目」） | 無 `SITTER_LISTED` | 2026-12-20 核准後修訂：列舉加 `SITTER_LISTED`；`BookingRules.questionnaire` 依 §3.4 改三段短路，注入 `RegularListQuery`；新增 `TransitionalRegularListQuery`（恆 false，§2.4.2）；遷移 `V20261220_10`（§5.1.1b）；前端標籤改為三值明確對映（§9.2），未知值不得落入「保母無題目」。另含（審查 I1、I2）：`PublicBookingPage.tsx` 收到 409 `QUESTIONNAIRE_CHANGED` 時以 `payload.questions` 渲染問卷並視為需填（現況 `questionnaireRequired` 只看 E31 `required`，收到 409 後問卷仍不渲染、再送仍 409，§9.2）；`TransitionalGatekeeperQuery` 先濾掉 `target_user_id IS NULL` 的列再判斷：黑名單比對、白名單比對與「是否啟用白名單模式」的判定都排除 NULL 列（現況 `Objects.equals(r.getTargetUserId(), viewerId)` 遇 NULL 列對匿名訪客成立，且任何 NULL 白名單列都會開啟白名單模式；R2 後可能誤判，§8.5）；（2026-12-20 R1 實作審查追加，使用者決定）同理修正非過渡的兩處：`GatekeeperController` 門禁規則列表排除 `target_user_id` 為 NULL 的列（R1 不解讀也不顯示，避免保母誤刪 R2 規則；`toDto` 另防 NULL 不查帳號；現況 `findById(null)` 拋例外 → 列表 500），`GatekeeperService.isBlocked` 判定白名單模式（全域 / 方案）前先濾掉 NULL 列（現況影響 `ServicePlanService` 方案過濾與 `ReferralService` 推薦，與 E31 結果不一致）。測試 `GatekeeperNullTargetIntegrationTest`（門禁規則列表含 NULL 列回 200 且不列出 NULL 列、公開方案列表與推薦不因 NULL 白名單列被過濾）。與 R1 同次發布，可早於 SD-IDENTITY 部署（§8.5） |
| M35 | `ModificationRequests.Mediation` / `Adjustment`、`AdminOrderService.parse` / `mediate`、`OrderDetailResponse`（E2 / E27）、`AdminOrderController.tasks` 與 `ModificationResponses.AdminTaskItem`（E28）、`OrderNotifier`（`ORDER_MEDIATED`）；前端 `AdminOrderPage.tsx`、`AdminTasksPage.tsx`、`OwnerOrderDetail`、`SitterOrderDetail`、`/admin/*` 共用版面（2026-12-24，PRD-020） | 依據只在 `adjustment.basis`（勾選手動調整才必填）；E2 / E27 無調解結果；E28 只用 `OPEN`、無 `resolution`；`ORDER_MEDIATED` 傳 `NotificationParams.empty()`；畫面無確認框、無已處理分頁、無調解結果區塊、無 ADMIN 導覽 | 依 §6.3 E29（頂層 `basis` 必填、`adjustment` 只留 `amount`、過渡退回 `adjustment.basis`）、E2 / E27 `mediation`、E28 `status=RESOLVED` 與 `resolution` / `resolvedAt`；`ORDER_MEDIATED` 帶 `outcomeLabel`（§7.2）；前端依 §9.1 / §9.2 / §9.4。與 SD-NOTIFY `V20261224_10` 同一次發布（範本以可空區段寫 `outcomeLabel`，兩者先後不會出錯，SD-NOTIFY §5.4）；但 **AC-3.1 的文案「結果：已結案 / 已取消」以 `V20261224_10` 已部署為前提**：SD-NOTIFY 未核准時 M35 可以先發布，TS-020 AC-3.1 延到範本上線後驗收（審查第 3 輪 O-2）。**`/admin/sitters` 過渡路由**（使用者決定 2026-12-24，Q-4、跨 SD Z3）：M35 前端上線時新增 `/admin/sitters` → `Navigate replace` 至現有 `/admin/trust-scores`，讓 `admin-nav-sitters` 不落空白頁；SD-TRUST P29-6 上線時反轉為 `/admin/trust-scores` → `/admin/sitters`（SD-FRONTEND-SPEC §2.13）。ADMIN 訂單頁行程 / 日誌區塊依 §9.1（Q-3） |
| M36 | `AdminOrderService.parse` 的 `adjustment.basis` 退回（M35 過渡） | 為相容舊前端而保留 | 新前端部署並驗收後的下一次後端發布刪除；之後 `adjustment.basis` 視為未知欄位忽略，缺頂層 `basis` 一律 400 |
| M37 | `OrderDetailService` 組 `mediation.adjustments[]` 的排序（M35 依 `paymentRows` 既有順序，同一 `created_at` 時落到 UUID） | 同一次 E29 的多筆 `ADMIN_ADJUSTMENT` 可能同一 `created_at`（`@CreatedDate` 取 `Clock`），畫面順序不固定 | 改為 `created_at` → `EXPORTED_REFUND` 先於 `MANUAL` → `id`（§6.3 E2）；只改後端排序與測試，前端不改 |
| M38 | 前端 `AdminTasksPage.tsx`（上一頁 / 下一頁按鈕與頁碼無 testid）、`AdminOrderPage.tsx`（E27 錯誤的 `QueryErrorBlock` 與 E29 錯誤的 `ErrorText` 無 testid）、`components/orders/PaymentSection.tsx`（區塊錯誤 `<p role="alert">` 無 testid）（2026-12-26，TS-020 Q-5、Q-7） | 元素與行為已依 §9.1 / §9.4 實作，只缺 testid | 補上 §9.3 標「待實作」的 `admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator`、`admin-order-error`、`admin-mediation-error`、`payment-action-error`；只加屬性，不改行為、文案、版面，不涉後端與遷移。由 `/e2e-write TS-020` 時一併實作（同一 PR 補對應 unit test 斷言）。**2026-12-26 已實作**（`AdminTasksPage.test.tsx`、`AdminOrderPage.test.tsx` 補斷言） |
| M39 | 後端 `ModificationRequest`（無衍生方法）、`ModificationSummary`（E18 / E27）、`ModificationResponses.Detail`（E19）、`ModificationQueryService.summaries` / `detail`；前端 `api/orderApi.ts` `ModificationSummary` / 變更詳情型別、`components/ui/statusLabels.ts`、`components/ui/statusTone.ts`、`components/ui/StatusChip.tsx`、`components/orders/OrderSections.tsx` `ModificationHistory`、`pages/admin/AdminOrderPage.tsx`（變更紀錄區）、`pages/shared/ModificationDetailPage.tsx`（2026-12-27，PRD-020 BR-19、AC-3.6） | E29 結束的變更與一般拒絕同為 `REJECTED`，三方皆顯示紅字「已拒絕」（`SUB_STATUS_TONE.REJECTED = danger`）；回應無 `endedReason`；歷史列狀態 chip 無 testid；`StatusChip` 不輸出色調屬性 | **後端**：新增列舉 `ModificationEndedReason`（`ADMIN_MEDIATED`）與 `ModificationRequest` 唯讀衍生方法（§3.3「`endedReason` 推導」，`status=REJECTED` 且 `agreed_at` 非 null）；`ModificationSummary`、`Detail` 加 `endedReason`（null 不輸出）；`summaries` / `detail` 呼叫衍生方法填值。不改狀態機、不改 E29 寫入、不新增 `order_logs` action / 通知、無遷移。**前端**：型別加可選 `endedReason`；`statusLabels.ts` 新增依（`status`, `endedReason`）取變更狀態文字的函式（`REJECTED` + `ADMIN_MEDIATED` →「平台調解結束」，其餘沿用 `modificationStatusLabel`）；`statusTone.ts` 同理（`ADMIN_MEDIATED` → `neutral`，一般 `REJECTED` 仍 `danger`）；`StatusChip` 新增通用選填 prop `dataAttrs`（`data-*` 名稱 → 值，原樣輸出為屬性；不加任何變更領域專屬 prop，審查第 5 輪 R5-5），並一律輸出 `data-tone=<tone>`；三處變更狀態改用新函式，調解結束時以 `dataAttrs` 帶 `data-ended-reason="ADMIN_MEDIATED"`，歷史列 chip 加 `modification-history-status-{modificationId}`；`endedReason=ADMIN_MEDIATED` 時歷史列與協商頁顯示說明文字（§9.2、§9.3 testid）；ADMIN 變更紀錄列維持 `div`（不可點）。`docs/api/openapi.json` 重新匯出（`ModificationSummary` 由 8 欄增為 9 欄、`Detail` 加 `endedReason`）。**必做**（使用者決定 2026-12-27）：`architecture/OrderAggregateArchTest` 加 ArchUnit 規則「`ModificationRequest.setAgreedAt` 只能由 `ModificationService` 呼叫」（T9 以 builder 建列，不經 setter），把 §3.3 不變式從紀律改為建置期檢查；不做時不變式由 `OrderDetailMediationIntegrationTest` 對照案把關（審查第 5 輪 R5-6）。**測試**：後端 `OrderDetailMediationIntegrationTest`（extends `AdminMediationTestBase`）新增 PRD-020 AC-3.6 案例（§10.3）；前端元件測試 `OrderSections.test.tsx`（新）、`ModificationDetailPage.test.tsx`（新）、`AdminOrderPage.test.tsx`（補）（§10.3）；TS-020 依 PRD-020 AC-3.6 補步驟（`/ts`，不在本 SD 範圍）。部署：純擴張，先後端再前端。E2E 相容：新 testid 刻意不用 `modification-history-item-` 前綴（§9.3），已核對以前綴選擇器數列的兩支既有 spec——`frontend/e2e/order-modification-initiate.spec.ts:1539`（MW-16 `toHaveCount(5)` + id 陣列）、`frontend/e2e/journeys/order-modification-negotiation.spec.ts:1630`（J4-20 `toHaveCount(2)` + testid 陣列）——計數與陣列不受影響，不需修改（審查第 5 輪 R5-B1） |
| M40 | 前端 `components/orders/PaymentSection.tsx`（第 341–345 行退款文案；`PaymentSection` / `PaymentBlock` props）、呼叫端 `pages/client/OwnerOrderDetail.tsx:349`、`pages/sitter/SitterOrderDetail.tsx:541`、`pages/shared/ModificationDetailPage.tsx:426`、`pages/admin/AdminOrderPage.tsx:331`；`components/orders/modificationDraft.ts` `diffText`、`pages/shared/ModificationDetailPage.tsx:292`（差額列）、`components/ui/statusLabels.ts`（調解結束文案常數）；`pages/admin/AdminOrderPage.tsx:315–317`（服務期間，CQ-59 已決）、新增共用格式函式 `utils/servicePeriod.ts`（2026-12-28，PRD-007 §4.1 / BR-2 / AC-1.2、PRD-020 BR-19 / AC-3.7） | 退款文案對所有 `direction=REFUND` 無條件顯示「退款帳號請與飼主自行聯繫」（含 `ADMIN_ADJUSTMENT` 調解退款、`VERIFIED`、`VOID`），飼主與 ADMIN 也看得到，元素無 testid；`PaymentSection` 不知道檢視者角色；協商頁差額一律 `diffText(mod.diff)`，調解結束的變更仍「應退款 $ 500」；ADMIN 服務期間一律「{first} ~ {last}」，同一天顯示兩次（其他四處同一天只顯示一個日期） | **退款帳號提示**：新增純函式模組 `components/orders/refundAccountHint.ts`，對外一個函式「（payment 的 `purpose`、`status`，檢視者角色 `OWNER` / `SITTER` / `ADMIN`）→ 文案或 null」，真值表依 §9.2「退款帳號提示」（只看 `purpose` + `status` + 角色，不看 `direction`、`method`、訂單狀態）；`PaymentSection` 新增**必填** prop `viewerRole`（`OWNER` / `SITTER` / `ADMIN`），傳給每個 `PaymentBlock`；原無條件段落改為函式回傳非 null 時才渲染，元素帶 `data-testid="payment-refund-account-hint"`（位於 `payment-block-{paymentId}` 內，樣式沿用 `muted`，§9.3）。四個呼叫端：`OwnerOrderDetail`、`SitterOrderDetail`、`ModificationDetailPage` 傳該頁 E2 回應的 `detail.role`；`AdminOrderPage` 傳 `ADMIN`（§11.4「檢視者角色來源」）。不改 `usePaymentsQuery`、E10 呼叫與 `refundDisputeHref` / `adminCanVoid` 行為。**協商頁差額加註**：`statusLabels.ts` 新增常數 `MODIFICATION_NOT_EXECUTED_SUFFIX`「（未執行）」（與 `MODIFICATION_MEDIATED_NOTE` 同處）；`modificationDraft.ts` 新增協商頁專用函式 `modificationDetailDiffText(diff, status, endedReason)`：先取 `diffText(diff)`，`isMediatedModification(status, endedReason)` 且 `diff` 已定義且 ≠ 0 時接上該常數；`ModificationDetailPage` 差額列改用此函式。`diffText` 本身不改，變更精靈 / 報價表單試算 `ModificationPreviewAmounts` 維持原文字（PRD-020 CQ-21 只用在協商頁）。不加 `modification-detail-new-total` / `modification-detail-net-paid`（§11.4）。**服務期間**（CQ-59 已決，使用者 2026-12-28）：新增共用格式函式 `utils/servicePeriod.ts`「（first, last）→ 同一天或 last 缺 → 只顯示 first；否則『first ~ last』；first 缺 →『—』」，`AdminOrderPage` 改用（必做；規則見 SD-FRONTEND-SPEC §6.4.2）；`OwnerOrderDetail` / `SitterOrderDetail` / `OrderListPage` / `SitterLedger` 的同邏輯內聯寫法可一併改用（選做；實作時四處已全部改用，2026-12-29）。**範圍**：純前端；不改後端、API、`docs/api/openapi.json`、遷移、`order_logs`、通知；部署只有前端（Firebase Hosting），與任何後端版本相容。**E2E 部署順序（審查第 6 輪 R6-6）**：TS-007 / TS-020 / TS-023 / TS-JOURNEY-04 依本次回寫新增的步驟（飼主句、ADMIN 0、`VOID` 0、「（未執行）」、服務期間單日期）在 M40 前端部署前跑正式站必失敗；`/e2e-write` 產出的 spec 須與 M40 同一個 PR，或在 M40 部署後才合併 / 觸發 `deploy.yml`，不得先於 M40 上線。**測試**：前端 `refundAccountHint.test.ts`（新，真值表）、`PaymentSection.test.tsx`（新）、`modificationDraft.test.ts`（補）、`ModificationDetailPage.test.tsx`（補）、`AdminOrderPage.test.tsx`（補，含服務期間）、`servicePeriod.test.ts`（新）（§10.3）。**E2E 相容**：既有斷言「退款帳號請與飼主自行聯繫」的三處——`frontend/e2e/offline-payment.spec.ts:266`（P-05）、`frontend/e2e/order-modification-settlement.spec.ts:529`（SA-06）、`frontend/e2e/journeys/order-modification-negotiation.spec.ts:1388`（J4-18）——皆為保母視角、退款 `UNPAID`，新規則下仍顯示，不需修改；既有 `modification-detail-diff` 斷言皆為 `toContainText` 且對象不是調解結束的變更，不受影響；`frontend/e2e/journeys/admin-dashboard.spec.ts`（TS-020）目前未斷言差額文字、退款提示與服務期間，不受影響。TS 回寫（TS-007 P-05、TS-023 SA-06、TS-JOURNEY-04 J4-18、TS-020 AR-15 / AR-18 與新步驟）由 `/ts` 處理，不在本 SD 範圍；回寫時「不顯示」類斷言一律先斷言 `payment-block-{paymentId}` 可見，飼主視角 `VOID` / `ADMIN_ADJUSTMENT` 斷言放在協商頁或 O17（`CANCELLED`）訂單（O15 結案訂單飼主頁不渲染付款區塊，§9.2 E2E 斷言前提）；TS 不需新增 `/api/internal/test-data` provision（`MODIFICATION_REFUND` `VOID` 由真實 E29 流程產生，TS-007 用 mock） |
| M41 | **後端**：`application/service/order/OrderDetailService.java:141`（`last` 只取有效行程最大值、無有效行程 null）、`:159`（首日傳 `order.getFirstServiceDate()`）、`:463`（`cards` 只為 fallback 讀全部 `order_items`）、`:474–476`（首日傳 `o.getFirstServiceDate()`）、`:483–488`（`lastServiceDate` fallback 全部群組日期最大值、再退回首日）；`SitterLedgerService.java:53`、`:64–65`（無有效行程首末皆 `first_service_date`）；`AdminOrderService.java:131`（E27 重用 `OrderDetailService.build`，隨 E2 修正，不另改）；`PaymentViews.java:53`（`includeSnapshot && CHARGE` 即解密）與類別註解 `:26`；`domain/repository/order/OrderItemRepository.java`（無依 `source` 篩選的批次查詢）。**前端**：`pages/client/OwnerOrderDetail.tsx:287`、`pages/sitter/SitterOrderDetail.tsx:418`、`pages/admin/AdminOrderPage.tsx:316` 的「服務期間」`KV` 無 testid；`components/orders/PaymentSection.tsx:340` 快照渲染條件（2027-01-01，PRD-009 BR-27 / AC-1.7 / AC-1.8 / AC-3.1 / AC-3.6 / AC-3.7、PRD-007 BR-2 / AC-1.1 / AC-2.3 / AC-2.6 / AC-2.7） | E2 首日一律 `first_service_date`，第一天行程被變更取消後仍顯示原首日；無有效行程時 E2 末日 null（畫面只顯示首日）、E3 / E4 末日退回含 MODIFICATION 的全部群組最大日、E30 首末皆首日，三處不一；CHARGE 快照不看 payment 狀態，`VOID` 的補款仍對飼主回保母完整帳號；三頁服務期間只能以標籤文字定位 | **服務期間**：新增 `ServicePeriodResolver`（§2.4.2，規則 §6.3「服務期間口徑」）；`OrderDetailService.build`（E2 / E27）改以單筆方法取首末（用既有 `items` 與 `effective`，不增查詢）；`cards`（E3 / E4）與 `SitterLedgerService.ledger`（E30）改以批次方法取首末，刪除 `lastServiceDate` 靜態方法與 `cards` 內只為 fallback 的 `findByOrderIdIn`；`OrderItemRepository` 新增 `findByOrderIdInAndSource(Collection<UUID>, OrderItemSource)`；`OrderCard` / `LedgerOrder` / `OrderDetailResponse` 欄位不變（型別 `LocalDate`，改為恆非 null）。不改 `VisitQueryService`（SD-FULFILL 合約不變，只補註記）。**收款帳號快照**：`PaymentViews.list` 解密條件改為 `includeSnapshot && direction == CHARGE && payee_account_snapshot 非 null && (viewer == ADMIN \|\| status ∈ {UNPAID, SUBMITTED})`（§6.3 E10「快照可見規則」），類別註解同步；呼叫端 `PaymentQueryService.list`（E10，`includeSnapshot=true`、viewer = `readerRole`）與 `OrderDetailService.build`（E2 `false` / E27 `true` + `ADMIN`）不改簽名。**前端**：三處 `KV` 加 `testId`：`owner-order-detail-service-period`、`sitter-order-detail-service-period`、`admin-order-service-period`（`KV` 已支援 `testId` prop，testid 落在值的 `span`，文字 = `formatServicePeriod` 輸出）；`PaymentSection.tsx:340` 已是 `direction === 'CHARGE' && accountSnapshot` 才渲染 `payment-account-snapshot`，確認不改；`utils/servicePeriod.ts` 註解引用改 PRD-009 BR-27（「—」只是防呆）。**範圍**：無遷移、無 `docs/api/openapi.json` 結構變更（欄位與型別不變；`accountSnapshot` 本來就是選填（非 required，§6.1 null 不輸出；不加 `nullable`，加了會改 openapi 結構），只補 description）、無 `order_logs` / 通知變更。**部署相容**：後端先部署即生效，舊前端直接受益（舊前端已只在非 null 時渲染快照、`formatServicePeriod` 已處理兩欄）；前端只加 testid，與任何後端版本相容。**E2E 部署順序**：TS-009 / TS-007 / TS-020 依本次回寫新增的服務期間 testid 斷言與「當事人 `VERIFIED` / `VOID` 快照 0」斷言，須在 M41 前後端都部署後才可對正式站跑（比照 M40 R6-6）。**測試**：§10.3 `ServicePeriodIntegrationTest`（新）、`PaymentQueryIntegrationTest`（補）、`PaymentReviewIntegrationTest`（補）、`AdminOrderQueryIntegrationTest`（補）、`OrderAggregateArchTest`（補，**必做**：`effectiveServiceDateRanges` 只能由 `ServicePeriodResolver` 呼叫，R8-5）；前端 `OwnerOrderDetail` / `SitterOrderDetail` / `AdminOrderPage` 元件測試補 testid 斷言。**mock 對齊（R8-4）**：當事人視角 CHARGE `VERIFIED` / `VOID` mock 不帶快照、ADMIN 保留，清單見 §10.3 前端元件測試「mock 盤點」；`PaymentSection.test.tsx` 歸 `/dev`，`frontend/e2e/**`（`payment-dispute.spec.ts`、`offline-payment.spec.ts`、`support/orderFixtures.ts`）歸 `/e2e-write` |

#### 8.4.3 刪除或改語意的 API

| 端點（現況） | 處置 |
|-------------|------|
| `POST /api/orders/booking` | 刪除 → E1 `POST /api/orders` |
| `POST /api/orders/{id}/confirm`、`/reject`、`/cancel` | 刪除 → E6 / E7 / E8 / E9 |
| `POST /api/orders/{id}/payment-proof`、`GET .../payment-proof/signed-url`、`POST /{id}/verify-payment`、`/{id}/reject-payment` | 刪除 → E11 / E13 / E14 / E15 |
| `POST /api/orders/{id}/modify`、`GET /{id}/modification`、`POST /{id}/modification/quote` / `reject` / `confirm` / `refund-proof` / `refund-confirm`、`GET .../refund-proof/signed-url` | 刪除 → E17–E23、E11 / E13 / E14 |
| `POST /api/orders/{id}/dispute`、`/{id}/admin-resolve` | 刪除 → E24 / E26 / E29 |
| `POST /api/orders/{id}/quote`、`/{id}/complete`、`GET /api/orders/sitter/ledger`、`GET /api/orders/{id}`、`GET /api/orders/owner`、`/sitter` | 同路徑、request / response 改為 §6.3 |
| `GET /api/orders/{orderId}/visits` | 歸 SD-FULFILL，本次隨 SD-FULFILL 重寫 |
| `POST /api/internal/cron/test-data/cleanup-seed-orders`、`POST /api/internal/maintenance/payment-proofs/revoke-public-acl` | 刪除（M13、M24） |

#### 8.4.4 全域變更影響的其他模組測試（CQ-42 已決）

| 變更 | 受影響 |
|------|--------|
| `@PreAuthorize` 被拒 → 403 `ROLE_MISMATCH`（原 `FORBIDDEN`）；錯誤格式改為 `{code, message, payload}` | 所有模組的 403 斷言與讀 `error` 欄位的測試（KYC、照護、毛孩、信任圈、通知、方案、問卷、公開頁、ADMIN）及前端 mock fixture |
| `authenticationEntryPoint` → 401 `UNAUTHENTICATED` §6.1 格式（原 `{"error":"UNAUTHORIZED"}`） | 所有 401 斷言；`TokenContextTest` 類測試 |
| `accept-float-as-int=false` | 其他模組以 JSON 小數送整數欄的測試 |
| multipart 全域上限 20 MB | `SitterKycController`、`CareMediaController`、`VisitReportController`（媒體）、`PetController`（大頭照）須確認各自已檢查檔案大小上限，否則補檢查與測試 |

### 8.5 熟客名單（保母登錄）免填的發布順序（2026-12-20 核准後修訂，PRD-001 BR-30、CQ-27）

PRD-001 BR-30：熟客名單區塊、熟客名單 API、BR-29 遷移，與本 SD 的免填修改**同一次發布上線**。本 SD 把「免填修改」拆成「休眠的程式與 schema」與「生效」兩件事：生效點由 SD-IDENTITY 決定，本 SD 的修改可提早部署。

| 階段 | 部署內容 | 對外行為 |
|------|---------|---------|
| R1（本 SD，可單獨部署；至少比 R2 早一次部署，已決（使用者 2026-12-20）） | `V20261220_10`（§5.1.1b）；`QuestionnaireExemptReason` 加 `SITTER_LISTED`；`BookingRules` 三段短路；`RegularListQuery` 介面 + `TransitionalRegularListQuery`（恆 false）；`TransitionalGatekeeperQuery` 排除 `target_user_id IS NULL` 的列（黑 / 白名單比對與白名單模式判定），`GatekeeperService.isBlocked` 白名單模式判定與 `GatekeeperController.toDto` 同樣容忍 NULL 列（M34）；前端免填標籤三值對映（含「免填：熟客名單」）與預約頁 409 `QUESTIONNAIRE_CHANGED` 處理（§9.2）；`OrderAggregateArchTest` 新規則（§10.3） | 與修訂前相同：`RegularListQuery` 恆 false，`SITTER_LISTED` 不會被寫入或回傳；熟客名單區塊不渲染、熟客名單 API 不存在（404） |
| R2（SD-IDENTITY，同一次部署） | 熟客名單表與 API、BR-29 遷移（舊 `NO_QUESTIONNAIRE` → 熟客名單後刪除）、`RegularListQuery` 正式實作（刪除過渡類別）、門禁頁 `sitter-gatekeeper-regular` 區塊 | 免填 `SITTER_LISTED` 自此生效；PRD-005 AC-3.7、PRD-006 AC-1.3 情境 4 自此驗收 |

- R1 至少比 R2 早一次部署（已決（使用者 2026-12-20），§11.4）：合併為同一次部署雖符合 BR-30，但滾動切換期間舊 revision 可能讀到新 revision 寫入的 `SITTER_LISTED` 而 500（§5.1.1b 回滾邊界），且 R2 出問題時無「認得新值」的版本可退回。
- **R2 之前不得讓免填提前生效**：R1 的 `TransitionalRegularListQuery` 不讀任何表；不得改為讀 `gatekeeper_rules` 的 `NO_QUESTIONNAIRE` 列或任何設定開關。測試以 `@MockitoSpyBean RegularListQuery`（包住真的 `TransitionalRegularListQuery`）依 (sitterId, ownerId) 以 `doReturn(true)` 模擬（§10.3），不改過渡實作。
- **R2 對 `gatekeeper_rules` 只能擴張（對 SD-IDENTITY 的約束，審查 I2）**：R1 的 `TransitionalGatekeeperQuery` 讀 `gatekeeper_rules.target_user_id`；R2 滾動切換期間仍在服務的 R1 instance、以及 R2 出問題退回 R1 時，都必須照常讀取。因此 R2 對該表只能新增欄位（例 `target_email`）、放寬約束與寫入新資料，**不得刪除或改名 `target_user_id`、不得改其型別**；只有 Email 的新規則若讓 `target_user_id` 為 NULL：R1 已修正為判斷前先濾掉 `target_user_id IS NULL` 的列（§8.4.2 M34），這些列不參與黑名單比對、白名單比對，也不會開啟白名單模式，因此 R1 上 R2 新增的 Email-only 規則確實不生效（切換期間或退回 R1 時暫時失效），不會誤判匿名或登入訪客。若要 R1 也能判斷，由 SD-IDENTITY 在可解析到帳號時同時寫入帳號 id，做法由 SD-IDENTITY 決定。刪除 / 改 `target_user_id`（contract）至少晚 R2 一次部署。若 SD-IDENTITY 選擇 PRD-001 BR-31（門禁改存 Email）不與 R2 同批，同樣適用本條。
- R2 的部署順序依 SD-GLOBAL-SPEC（後端含 Flyway → 前端）；前端熟客名單區塊與後端 API 的渲染條件由 SD-IDENTITY 定（PRD-001 BR-30「之前前端不渲染」）。
- E2E cleanup（§10.4「Cleanup 跨模組範圍」）：R2 起 SD-IDENTITY 的清除方法須包含測試保母的熟客名單項目。

---

## 9. 前端

### 9.1 路由

> 沿用現有路由檔 `frontend/src/routes.tsx` 的路徑；新增者標「新」。testid 優先採各 PRD §9 已定義的名稱（PRD-016 / 023 / 024 已由主流程補定義，CQ-10 已決）；PRD 未定義、TS 撰寫回饋需要的補充名稱見 §9.3（命名依 SD-FRONTEND-SPEC §4）。

| 路由 | 角色 | 呼叫端點 | 載入 | 空 | 錯誤 | 無權限 | 主要 testid（出處） |
|------|------|---------|------|----|------|-------|-------------------|
| `/booking/:sitterId`（本頁即保母公開檔案頁，PRD-018 BR-9；舊 `/sitter/:sitterId/profile` 以 React Router `Navigate`（`replace`）轉址至此，不再有獨立公開頁） | 匿名 / 任一角色（送單限 OWNER） | E31、SP5（SD-SUPPLY `GET /api/sitters/{sitterId}/profile`，與 E31 並行）、E1 | 頁首骨架（SP5）、方案區骨架（E31） | 無方案：`public-booking-unavailable-message` 顯示 E31 對應文案；頁首自介 / 標籤 / 區域缺 → 該區塊不渲染，無頭像 → 預設頭像 | 404「找不到此保母」；送出錯誤依 §6.5 對應 PRD-005 §7 文案；**送出收到 403 `SUBSCRIPTION_LOCKED`**：保留已選方案、日期、毛孩與問卷答案，重抓 E31 與 SP5，依新的 `bookability=PAUSED` 顯示「保母目前暫停接受新預約」並停用送出（TS-JOURNEY-05 Q-6，使用者 2026-12-07 決定） | 非 OWNER 角色送單：「請切換為飼主身分後再預約」；未登入送單導向登入並保留內容；未登入時方案區上方顯示提示「送出前需先登入，登入後會回到此頁並保留已選內容」（`public-booking-login-hint`，使用者 2026-11-22 同意）；保母公開檔案頁「立即預約」對匿名訪客直接導向本頁，不再先導註冊（使用者 2026-11-22 同意；2026-12-10 起公開檔案即本頁，舊路由只轉址） | `public-booking-unavailable-message`、`public-booking-login-hint`、`public-booking-plan-card-{planId}`、`public-booking-group-{index}`、`public-booking-group-{index}-pet-checkbox-{petId}`、`public-booking-no-pet-message`、`public-booking-pet-type-warning`、`public-booking-estimate-amount`、`public-booking-amount-limit-message`、`public-booking-question-{questionId}`、`public-booking-question-{questionId}-error`（超過字數「最多 N 字」並停用送出，SD-FRONTEND-SPEC §2.9）、`public-booking-review-expires-at`、`public-booking-urgent-hint`、`public-booking-btn-submit`（PRD-005 §9）；頁首 `public-booking-sitter-name`、`public-booking-sitter-avatar`（預設頭像帶 `data-default="true"`）、`public-booking-sitter-bio`、`public-booking-sitter-bio-toggle`、`public-booking-sitter-tags`、`public-booking-sitter-tag-{n}`、`public-booking-sitter-areas`、`public-booking-sitter-area-{n}`（文字「{city}{district}」）（SD-SUPPLY §9.3） |
| `/owner/orders` | OWNER | E3 | 列表骨架 | 評估中 / 進行中分頁「尚無訂單」；歷史分頁（`owner-orders-history-empty`）未套用篩選且無資料 →「尚無歷史訂單」、套用篩選後無結果 →「沒有符合條件的訂單」；每批 20 筆，`owner-orders-history-btn-load-more` 載入下一批（PRD-009 BR-23） | 重試按鈕 | 角色不符導向角色切換 | `owner-orders-tab-evaluating`、`owner-orders-tab-active`、`owner-orders-tab-history`（PRD-009）、`owner-order-card-{orderId}`、`owner-orders-history-filter-status`、`owner-orders-history-select-month`、`owner-orders-history-btn-load-more`、`owner-orders-history-empty`（PRD-009）；分頁名稱見 §9.3（原：沿用現有列表 testid，SD-FRONTEND-SPEC §4 範例格式） |
| `/owner/orders/:orderId` | OWNER | E2、E10、E12、E13、E8、E11、E14、E25、E26 | 詳情骨架 | 尚無 payment 時不顯示付款區塊（PRD-007 AC-1.1） | 404「找不到此訂單」；`ORDER_BUSY` 自動重試一次後「系統忙碌，請稍後再試」 | 403「無權限操作此訂單」 | 服務期間 `owner-order-detail-service-period`（PRD-009 BR-27、CQ-18，§9.3，M41）；`owner-order-detail-quote-breakdown`（PRD-006）；`owner-order-detail-btn-withdraw`、`owner-order-withdraw-input-reason`、`owner-order-withdraw-btn-confirm`、`owner-order-detail-withdraw-blocked-message`（PRD-026）；`owner-order-detail-cancel-result`（PRD-027）；`payment-amount`、`payment-account-snapshot`、`payment-due-at`、`proof-disclaimer-checkbox`、`proof-last5-input`、`proof-file-input`、`proof-submit-btn`、`submission-history`、`btn-verify-payment`（退款確認）（PRD-007）；退款帳號提示 `payment-refund-account-hint`（`viewerRole` = E2 `role`，OWNER 文案「請將退款帳號提供給保母」，§9.2、§9.3；2026-12-28）；現況：訂單 `COMPLETED` 時不渲染付款區塊（`OwnerOrderDetail.tsx:347–348`，PRD-009 AC-1.7、TS-JOURNEY-03 J3-24；保母頁 `SitterOrderDetail.tsx:539` 無此條件，`COMPLETED` 仍渲染）；`owner-order-detail-mediation-result`（O15 / O17，§9.2，PRD-020 AC-3.3）；頁面不得出現 `order-total-amount` |
| `/sitter/orders` | SITTER | E4 | 列表骨架 | 各分頁「尚無訂單」 | 重試 | 角色不符導向角色切換 | `sitter-orders-tab-evaluating`、`sitter-orders-tab-active`、`sitter-orders-tab-history`、`sitter-order-card-{orderId}`（§9.3） |
| `/sitter/orders/:orderId`（新；`/sitter/eval/:orderId` 轉址至此；O2 報價成功後留在本頁，以 E6 回應立即重新渲染為「待付款」狀態，並使 E2 / E4 列表 query 失效重抓，不整頁 reload） | SITTER | E2、E5、E6、E7、E9、E10、E12–E15 | 詳情骨架 | 同上 | 同上 | 同上 | 服務期間 `sitter-order-detail-service-period`（PRD-009 BR-27、CQ-18，§9.3，M41）；`sitter-order-eval-review-expires-at`、`sitter-order-eval-pet-{petId}`、`sitter-order-eval-pet-deleted-label-{petId}`、`sitter-order-eval-regular-badge`、`sitter-order-eval-questionnaire-answers`、`sitter-order-eval-questionnaire-exempt-label`、`sitter-order-eval-precheck-banner`、`sitter-order-eval-btn-quote-original`、`sitter-order-eval-btn-quote-adjust`、`sitter-order-eval-input-surcharge`、`sitter-order-eval-input-discount`、`sitter-order-eval-input-pricing-notes`、`sitter-order-eval-btn-quote-submit`（PRD-006）；`sitter-order-eval-btn-decline`、`sitter-order-decline-input-reason`、`sitter-order-decline-btn-quick-reason-{n}`、`sitter-order-decline-btn-confirm`、`sitter-order-decline-btn-referral`、`sitter-order-detail-btn-cancel`、`sitter-order-cancel-input-reason`、`sitter-order-cancel-btn-quick-reason-{n}`、`sitter-order-cancel-btn-confirm`、`sitter-order-cancel-blocked-message`（PRD-027）；`btn-verify-payment`、`btn-reject-payment`、`reject-reason-input`、`submission-history`、`payment-amount`、`payment-account-snapshot`（CHARGE 且 E10 `accountSnapshot` 存在時渲染，§9.2「收款帳號快照」，M41；現況 `SitterOrderDetail.tsx:539` 沿用 `PaymentSection`），退款上傳用 `proof-disclaimer-checkbox`、`proof-last5-input`、`proof-file-input`、`proof-submit-btn`（PRD-007 AC-1.2）；退款帳號提示 `payment-refund-account-hint`（`viewerRole` = E2 `role`，SITTER 文案「退款帳號請與飼主自行聯繫」，§9.2、§9.3；2026-12-28）；`sitter-order-detail-mediation-result`（O15 / O17，§9.2，PRD-020 AC-3.3） |
| `/orders/:orderId/modify` | OWNER / SITTER | E2、E32（試算）、E17 | 骨架；試算中金額區顯示「計算中…」並停用送出 | 無 `PENDING` 行程時不顯示入口（PRD-016 §9） | 依 §6.5 對應 PRD-016 §7 文案；E32 回 400 / 409 / 422 / 403 時金額區隱藏數字、顯示同一錯誤文案並停用送出 | 403 | `order-modify-type-{type}`、`order-modify-visit-checkbox-{visitId}`、`order-modify-add-item-{index}`、`order-modify-input-reason`、`order-modify-btn-submit`（PRD-016） |
| `/orders/:orderId/modifications/:modificationId`（新；取代 `/sitter/orders/:orderId/quote`、`/owner/orders/:orderId/modification-confirm`） | OWNER / SITTER | E19、E33（SITTER 報價表單試算）、E20–E24、E10、E11、E14 | 骨架 | — | 逾期：隱藏動作、顯示「此變更請求已逾期」 | 403 | 狀態 `modification-detail-status`（已存在，2026-12-27 列入，PRD-020 CQ-15；帶 `data-status`、`data-tone`，`endedReason=ADMIN_MEDIATED` 時另帶 `data-ended-reason="ADMIN_MEDIATED"`、文字「平台調解結束」並顯示 `modification-detail-mediated-note`，§9.2）、`modification-detail-diff`（金額卡；差額文字在調解結束且差額 ≠ 0 時加「（未執行）」，§9.2「協商頁差額加註」，PRD-020 AC-3.7，2026-12-28）、`modification-detail-expires-at`、`modification-detail-result-message`（`SETTLED`：退款方向「變更已完成」，其餘「變更已生效」）、`modification-btn-quote`、`modification-btn-reject`、`modification-input-reject-reason`、`modification-btn-withdraw`（PRD-016）；`modification-btn-accept`（PRD-023）；`modification-btn-payment-dispute`、`payment-dispute-input-description`、`payment-dispute-btn-submit`、`payment-dispute-available-at`（PRD-024）；補款 / 退款區塊（E19 有 `payment` 時渲染，標題依 `payment.direction`「退款」/「補款」）：沿用 `PaymentSection`，以 E10 回應過濾 `paymentId = E19 payment.paymentId`，**只列該變更的 payment**（不列訂單其他 payment；現況實作，2026-12-28 補登，PRD-007 §4.1 第 1 點）；`viewerRole` = 該頁 E2 `role`，退款帳號提示 `payment-refund-account-hint` 規則與訂單詳情相同（§9.2）；沿用 `payment-amount`、`payment-account-snapshot`、`payment-due-at`、`proof-disclaimer-checkbox`、`proof-last5-input`、`proof-file-input`、`proof-submit-btn`、`submission-history`、`btn-verify-payment`、`btn-reject-payment`、`reject-reason-input`（PRD-007、PRD-023 §9） |
| 變更歷史（訂單詳情內區塊） | OWNER / SITTER | E18 | 骨架 | 「尚無變更紀錄」（PRD-016 §4.6） | 重試 | — | `modification-history-item-{modificationId}`（可點，進協商頁）、`modification-history-empty`（PRD-016）；列內狀態 `modification-history-status-{modificationId}`、調解結束說明 `modification-history-mediated-note-{modificationId}`（2026-12-27，PRD-020 BR-19、CQ-15，§9.2、§9.3） |
| `/sitter/ledger`（保母「收款」分頁，PRD-009 BR-22） | SITTER | E30 | 骨架 | 總收入 $ 0 並顯示「本月沒有已結束的訂單」（`sitter-ledger-empty`） | 重試 | 角色不符 | `sitter-ledger-select-month`、`sitter-ledger-total-income`、`sitter-ledger-item-{orderId}`、`sitter-ledger-empty`（PRD-009） |
| `/admin/*` 共用版面（2026-12-24，PRD-020 §4.1、BR-1；桌機優先，不要求手機版面） | ADMIN | 無（各頁自行呼叫） | — | — | — | OWNER / SITTER 不渲染任何 `admin-nav-*`；直接開任一 `/admin/*` 由 `RequireRole` 導回該角色首頁（現況 `/demo`），無「無權限」頁（§12 CQ-53 已決） | 導覽 `admin-nav-tasks`「待辦」→ `/admin/tasks`、`admin-nav-kyc`「實名認證審核」→ `/admin/kyc`、`admin-nav-forbidden-keywords`「敏感詞庫」→ `/admin/forbidden-keywords`、`admin-nav-subscription`「訂閱開通」→ `/admin/subscription`、`admin-nav-sitters`「保母管理」→ `/admin/sitters`（PRD-020 AC-1.1）。後三者頁面屬 SD-SUPPLY / SD-BILLING / SD-TRUST，本 SD 只提供入口；`/admin/sitters` 未實作前導覽仍顯示，連到 SD-FRONTEND-SPEC §2.13 定義的路由 |
| `/admin/tasks`（ADMIN 登入後預設頁，SD-FRONTEND-SPEC §2.13） | ADMIN | E28（`status=OPEN` / `RESOLVED`，`size=20`，上一頁 / 下一頁沿用 E28 `page`，2026-12-26 依實作定案，§9.3） | 列表骨架 | 待處理分頁「目前沒有待辦」、已處理分頁「目前沒有已處理的待辦」，兩者皆 `admin-tasks-empty`（PRD-020 BR-3） | 重試按鈕 | 同上 | `admin-tasks-tab-open`（預設）、`admin-tasks-tab-resolved`、`admin-task-item-{taskId}`（整列可點，導向 `/admin/orders/{orderId}`；顯示類型「首次付款待核對 / 款項爭議 / 服務爭議」、訂單編號「訂單 {`orderId` 前 8 碼大寫}」（全站短編號慣例，同 `/admin/orders/:orderId` 訂單編號與保母帳本；完整 `orderId` 由整列導向的 URL 帶出）、建立時間 Asia/Taipei `YYYY-MM-DD HH:mm`；已處理分頁另顯示 `resolution`「保母已確認 / 保母已駁回 / 平台已作廢 / 平台已調解」）、`admin-tasks-empty`（PRD-020 §4.2、§9）；翻頁 `admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator`（§9.3） |
| `/admin/orders/:orderId`（新；取代 `/admin/resolve/:orderId`） | ADMIN | E27、E10、E12、E13、E16、E29；照護日誌連到既有頁 `/orders/:orderId/visits/:visitId/care-log`（SD-FULFILL F13，ADMIN 依 `adminReadable` 可讀） | 骨架 | 各區塊無資料時不渲染該區（無 payment、無變更、無待辦） | 404「找不到此訂單」；寫入錯誤依 §9.4；E13 503 只影響圖片位置「憑證圖片暫時無法載入，請稍後再試」（PRD-020 EX-18） | 403「無權限檢視此訂單」（回應不含訂單資料，畫面不渲染任何訂單區塊；403 / 404 / 其他載入錯誤皆顯示於 `admin-order-error`，不渲染 `admin-order-detail`，§9.3） | 容器 `admin-order-detail`；頁首狀態 `order-status-badge`（§9.3）；頁首服務期間 `admin-order-service-period`（PRD-009 BR-27、CQ-18，§9.3，M41）；唯讀區沿用 `owner-order-detail-quote-breakdown` 內的報價明細 testid（§9.3）、`payment-account-snapshot`、`submission-history`（PRD-007）；付款區塊 `PaymentSection` 以 `viewerRole=ADMIN` 渲染，`payment-refund-account-hint` 一律不渲染（PRD-007 §4.1，§9.2；2026-12-28）；頁首「服務期間」依 SD-FRONTEND-SPEC §6.4.2（同一天只顯示一個日期，CQ-59 已決，M40）；`modification-history-item-{modificationId}`（PRD-016；資料取 E27 `modifications[]`，不另呼叫 E18；**不可點**：渲染為非連結容器，不含任何 `a[href]` 連結元素、無點擊處理、無 `role="link"` / `role="button"`，ADMIN 無協商頁（PRD-020 §4.6 第 3 點、CQ-16）；列內狀態 `modification-history-status-{modificationId}` 與調解結束說明 `modification-history-mediated-note-{modificationId}` 規則同飼主 / 保母，§9.2）；行程區塊（使用者決定 2026-12-24，Q-3）：以 E27 `visits[]` 唯讀列出（不另呼叫 SD-FULFILL F1，無開始 / 結束 / 命名 / 編輯元素），每列 `admin-order-visit-{visitId}`（日期、方案、狀態），`careLogSubmitted = true` 時顯示連結 `admin-order-visit-{visitId}-care-log-link`「查看照護日誌」→ `/orders/:orderId/visits/:visitId/care-log`，不在 ADMIN 頁內嵌日誌內容；待辦列 `admin-order-task-{taskId}`（類型、狀態、處理結果、建立時間）；稽核紀錄容器 `admin-order-logs`，每列 `admin-order-log-{index}`（`index` 為時間正序的 0 起序號，審查第 3 輪 O-8；需回寫 PRD-020 §9，主流程處理）；寫入入口只依 E27 `allowedActions`（PRD-020 BR-5）：`VOID_INITIAL_PAYMENT` → `btn-admin-void`、`admin-void-input-reason`（strip 後 1–200，否則確認鈕停用）、`admin-void-btn-confirm`；`MEDIATE` → 調解區 `admin-mediation-refund-{paymentId}-exported`、`admin-mediation-refund-{paymentId}-not-exported`（每筆 `SUBMITTED` 退款必選）、`admin-mediation-input-amount`（選填 1–999,999 整數）、`admin-mediation-input-basis`（必填 strip 後 1–500）、`admin-mediation-btn-submit`（全部必選與依據合格才啟用）、確認框 `admin-mediation-confirm-dialog`、`admin-mediation-confirm-dialog-btn-confirm`、`admin-mediation-confirm-dialog-btn-cancel`（§9.2）；都不含 → 不渲染任何寫入按鈕，也不渲染任何「確認收款」按鈕（PRD-020 BR-6）；O15 / O17 訂單顯示 `admin-order-mediation-result`（§9.2）（PRD-020 §9） |

### 9.2 共通行為

- `ORDER_BUSY`：以相同 `Idempotency-Key` 自動重試一次（依 `Retry-After`），仍失敗才提示。
- `IDEMPOTENCY_IN_PROGRESS`：同 key 自動重試，不提示（PRD-005 EX-13）。
- `Idempotency-Key` 由前端在使用者按下送出時產生（UUID），同一次送出的重試沿用同一把；使用者修改內容後重新送出產生新 key。
- 錯誤一律經 `frontend/src/api/` 新增的共用 `getApiError(e)` 解析（回 `code ?? error`、`message`、`payload` 型別），訂單頁不得自行讀 `data.error` / `data.message`；mock E2E fixture 一併改為 §6.1 格式。錯誤碼一律讀回應的 `code`；`DEADLINE_PASSED` 依 `deadline` 選文案；`ORDER_STATE_CONFLICT` 依 `currentStatus` 選文案（PRD-026 EX-5、PRD-027 EX-7）。
- 時間顯示一律 Asia/Taipei `YYYY-MM-DD HH:mm`；金額顯示依 SD-FRONTEND-SPEC §6.4.1。
- 付款頁只顯示 `amount`，不顯示訂單總額（PRD-007 BR-1）。
- 金額一律依 SD-FRONTEND-SPEC §6.4.1 格式（`$ 1,800`），PRD 字面的「NT$」與「3,000」都以此格式顯示（使用者決定 2026-11-22）。
- 「今天」、日期選擇器範圍、期限與預檢一律以後端回傳的 `serverTime`（E2 / E5 / E31）或 `serverMonth`（E3 / E4 / E30）為準。歷史分頁的月份篩選選單列出 E3 / E4 回應 `serverMonth` 起往前 12 個月（含當月），不以瀏覽器時間計算。
- 文字欄位去頭尾空白一律依 SD-GLOBAL-SPEC §2.7（等同 Java `String.strip()`，含 U+3000、U+00A0），前端計數與後端一致。
- 回應中值為 null 的欄位不輸出（§6.1），前端型別以可選欄位表示。
- **409 `QUESTIONNAIRE_CHANGED` 的處理（預約頁 `/booking/:sitterId`，2026-12-20 審查 I1）**：E1 回 409 `QUESTIONNAIRE_CHANGED` 時，前端以 `payload.questions` 渲染問卷並**一律視為需填**，不論 E31 回的 `questionnaire.required`；保留仍有效的答案（題目仍在、選項仍有效），顯示 PRD-005 EX-25 文案「保母的問卷已更新，請確認後再送出」；不自動重送，使用者補答後重新送出（新 `Idempotency-Key`）時請求帶 `answers`。可同時 invalidate E31 query，但問卷顯示不得只依重抓的 E31（重抓時名單可能又變）。涵蓋：開頁時在熟客名單上、送單前被移出；開頁時 `NO_ACTIVE_QUESTIONS`、送單前保母新增必填題。
- **免填標籤文案（評估頁 `sitter-order-eval-questionnaire-exempt-label`，PRD-006 §4.2 步驟 3、BR-2；2026-12-20 核准後修訂）**：依 E5 `questionnaire.exemptReason` 明確對映三值：`REGULAR_OWNER` →「免填：熟客」、`SITTER_LISTED` →「免填：熟客名單」（PRD-001 CQ-26）、`NO_ACTIVE_QUESTIONS` →「免填：保母無題目」。不得以「非 `REGULAR_OWNER` 即無題目」的二分寫法（現況 `SitterOrderDetail.tsx`，§8.4.2 M34）；未知值只顯示「免填」並 `console.warn`。熟客標記 `sitter-order-eval-regular-badge` 只依 E5 `isRegularOwner`（只看 `COMPLETED` 訂單），`SITTER_LISTED` 的訂單不因此顯示「熟客」（PRD-006 BR-3）。預約頁（`/booking/:sitterId`）依 E31 `questionnaire.required=false` 不渲染問卷，不顯示免填原因文案（PRD-005 未定義飼主端文案；§12 CQ-52 已決）。
- **預約頁頁首（`/booking/:sitterId`，2026-12-10 核准後修訂，SD-SUPPLY R-2）**：頁首**只依 SP5 回應的 `bookability`** 渲染，方案區 / 送出區**只依 E31**；兩請求並行，可能跨越一次狀態變更，各自依自己的回應，不互相推導。`bookability` 為 `NOT_VERIFIED` / `UNAVAILABLE` 時不渲染任何 `public-booking-sitter-*`。自介以共用 Text Clamp 收合（SD-FRONTEND-SPEC Text Clamp 規則：5 行，切換鈕 `public-booking-sitter-bio-toggle`「顯示更多」/「隱藏內容」，未超過 5 行不顯示切換；細節見 SD-SUPPLY §9.4）；文字一律以 React 文字節點輸出（SEC-WEB-6），自介 `white-space: pre-wrap`、`overflow-wrap: anywhere`。頁首其餘規則見 SD-SUPPLY §9.2。
- **送出遇 403 `SUBSCRIPTION_LOCKED`**（保母在瀏覽期間被停權或訂閱鎖定）：不清除使用者已選內容；重抓 E31 與 SP5，頁面依新回應重新渲染（`PAUSED` 時方案區顯示「保母目前暫停接受新預約」、送出鈕停用）；不自動重送。
- **變更金額一律取伺服器試算**（使用者 2026-11-22 決定）：變更精靈（E17 前）呼叫 E32、協商頁保母報價表單（E20 前）呼叫 E33，畫面上的系統計價、新總額、差額與「新總額不可小於 0 / 超過上限」提示全部取自試算回應或其錯誤碼；前端**不得**以 E2 `visits[]` 加總快照單價（移除現行 `estimateSystemAmount`）。觸發時機：減少目標、新增項目、加減金額任一變動後防抖 400 ms 呼叫一次，只採用最後一次請求的回應（較早的回應晚到則丟棄）；OWNER 的 `reason` 變動不觸發；SITTER 的 `reason` / `adjustmentReason` 變動也要觸發（保母試算會驗證文字欄位，未填時金額區顯示該欄錯誤）。CQ-50：OWNER 精靈金額標「預估新總額 $ X（以保母報價為準）」，差額同樣標「預估」；SITTER 不加「預估」。試算回應前與試算失敗時送出鈕停用；送出成功後以 E17 / E20 回應的金額為準。OWNER 精靈的新總額旁標示為系統計價（文案見 §12 待釐清）。
- **調解確認框（`/admin/orders/:orderId`，PRD-020 §4.5 第 2 點、BR-7）**：按 `admin-mediation-btn-submit` 只開 `admin-mediation-confirm-dialog`，不呼叫 E29。內文「依目前行程，送出後訂單將結案」或「…將取消」：依畫面上這次 E27 回應的 `visits[]` 計算，有任一 `DONE` / `CLOSED_BY_SYSTEM` → 結案，否則取消；有填調解退款時另一行「調解退款 $ {amount}」（SD-FRONTEND-SPEC §6.4.1）。`-btn-confirm` 才產生 `Idempotency-Key` 並送 E29；`-btn-cancel` 關閉、不送出、保留已填內容。提示只是預估，成功後以 E29 回應 `status` 與重抓的 E27 為準。
- **調解結果區塊（PRD-020 §4.6、BR-15）**：E2 / E27 回 `mediation` 時渲染（`owner-order-detail-mediation-result`、`sitter-order-detail-mediation-result`、`admin-order-mediation-result`，三處內容相同）：標題「平台調解結果」；結果 `outcome=COMPLETED`「已結案」/ `CANCELLED`「已取消」；調解時間 `mediatedAt`（Asia/Taipei `YYYY-MM-DD HH:mm`）；`adjustments[]` 每筆一行金額（`$ 1,800`；`source=EXPORTED_REFUND` 的行一律在金額後附固定文字「（已匯出退款補登）」，`MANUAL` 不附；使用者決定 2026-12-24，Q-2，PRD-020 §4.6 由主流程回寫），空陣列顯示「無調解退款」；依據 `basis` 全文（React 文字節點、`white-space: pre-wrap`）；`basis` 不輸出時顯示「（未記錄）」（CQ-54）。O17 另在取消結果處顯示「平台調解後取消」（`cancellation.reasonCode=ADMIN_MEDIATED`，沿用 `owner-order-detail-cancel-result`）。區塊內無任何操作按鈕；O11 / O12 結案的訂單不渲染此區塊（`mediation` 不輸出）。
- **調解結束的變更（2026-12-27，PRD-020 §4.6 第 3 點、BR-19；CQ-15、CQ-17）**：變更歷史列（`/owner/orders/:orderId`、`/sitter/orders/:orderId`、`/admin/orders/:orderId`）與協商頁唯讀明細（`/orders/:orderId/modifications/:modificationId`，OWNER / SITTER）依回應的（`status`, `endedReason`）決定狀態呈現：
  - `status=REJECTED` 且 `endedReason=ADMIN_MEDIATED`：狀態文字「平台調解結束」；色調 `neutral`（不是一般 `REJECTED` 的 `danger` 紅字）；狀態元素帶 `data-status="REJECTED"`、`data-ended-reason="ADMIN_MEDIATED"`、`data-tone="neutral"`；狀態下方顯示說明「已取消的行程維持取消，款項以平台調解結果為準」（`modification-history-mediated-note-{modificationId}` / `modification-detail-mediated-note`），一律同一句，不依變更內容（減少 / 新增 / SYSTEM 退款）分流；協商頁無任何動作按鈕（`allowedActions=[]`）。
  - 其他 `REJECTED`（無 `endedReason`）：「已拒絕」、`data-tone="danger"`，不帶 `data-ended-reason`，不渲染說明元素。
  - 狀態文字與色調一律經 `statusLabels.ts` / `statusTone.ts` 的同一組函式取得（SD-FRONTEND-SPEC §6.4），三個頁面不得各自判斷。
  - E2E 斷言方式（CQ-15）：文字 `toHaveText('平台調解結束')`；樣式以屬性斷言 `data-ended-reason="ADMIN_MEDIATED"` 與 `data-tone="neutral"`（對照組 `data-tone="danger"`），不斷言 computed color；ADMIN 列不可點以「列內 `a[href]` 數量為 0 且列本身不是 `a`」斷言。
- **協商頁差額加註（2026-12-28，PRD-020 §4.6 第 3 點、BR-19、AC-3.7；PRD-020 CQ-19 ~ CQ-21）**：飼主 / 保母協商頁（`/orders/:orderId/modifications/:modificationId`）「金額」卡 `modification-detail-diff` 的「差額」列：
  - `status=REJECTED` 且 `endedReason=ADMIN_MEDIATED`（同上方「調解結束的變更」判斷，經 `isMediatedModification`）且 E19 `diff ≠ 0`：差額文字後接「（未執行）」（全形括號，與金額之間不加空白）：`diff > 0`「應補款 $ X（未執行）」、`diff < 0`「應退款 $ X（未執行）」，X 為 `|diff|`，金額格式依 SD-FRONTEND-SPEC §6.4.1。
  - `diff = 0`「無差額」不加註（CQ-19）；`diff` 缺值顯示「—」不加註。
  - 不依退款是否已匯出（調解時是否自動補登 `ADMIN_ADJUSTMENT`）分流，一律「（未執行）」（CQ-20）。
  - 同卡「新總額」「已收淨額」「系統計算新總額」「加價」「折扣」與差額數字照 E19 議定值顯示，不改為調解後金額。
  - 只用在協商頁金額卡（CQ-21）：變更歷史列不顯示差額；變更精靈 / 報價表單的試算差額（`order-modify-preview-diff`、`modification-quote-preview-diff`）與通知內文不受影響；ADMIN 無協商頁。
  - 其他狀態與一般 `REJECTED` 的差額文字不變。E2E 以 `modification-detail-diff` 卡內文字斷言（`toContainText('應退款 $ 500（未執行）')`；對照組 `not.toContainText('（未執行）')`），不另加金額列 testid（§11.4）。
- **退款帳號提示（2026-12-28，PRD-007 §4.1 第 1 點、BR-2、AC-1.2；PRD-007 CQ-17、CQ-18）**：付款區塊出現在四個位置（`/owner/orders/:orderId`、`/sitter/orders/:orderId`、協商頁補款 / 退款區塊、`/admin/orders/:orderId`；PRD-007 §4.1 第 1 點稱「三處」是把飼主 / 保母訂單詳情算作一處），全部共用 `PaymentSection`，同一個判斷函式（M40 `refundAccountHint`），各頁不得自行判斷。每筆 payment 依（`purpose`, `status`, 檢視者角色）決定 `payment-block-{paymentId}` 內是否渲染 `payment-refund-account-hint`：

  | `purpose` | payment `status` | SITTER（退款付款方） | OWNER（退款收款方） | ADMIN |
  |-----------|------------------|---------------------|--------------------|-------|
  | `MODIFICATION_REFUND` | `UNPAID`、`SUBMITTED` | 「退款帳號請與飼主自行聯繫」 | 「請將退款帳號提供給保母」 | 不渲染 |
  | `MODIFICATION_REFUND` | `VERIFIED`、`VOID` | 不渲染 | 不渲染 | 不渲染 |
  | `ADMIN_ADJUSTMENT`（調解退款，建立即 `VERIFIED`） | 任何 | 不渲染 | 不渲染 | 不渲染 |
  | `INITIAL`、`SUPPLEMENT`（CHARGE） | 任何 | 不渲染 | 不渲染 | 不渲染 |

  - 判斷只看 `purpose` + `status` + 檢視者角色；不另看 `direction`、`method` 或訂單狀態（訂單 `DISPUTED` 期間 `UNPAID` / `SUBMITTED` 退款照常顯示；凍結期間上傳仍由 E11 409 擋下，PRD-007 AC-1.7）。未知 `purpose` / `status` / 角色一律不渲染。
  - 檢視者角色：飼主 / 保母頁取該頁 E2 回應的 `role`（後端依 token 與訂單當事人關係計算，SD-GLOBAL-SPEC §3.4），ADMIN 頁固定 `ADMIN`（E27 只接受 ADMIN token，頁面能渲染付款區塊即代表 token 角色為 ADMIN）；不讀 `RoleContext.currentRole`、不解 JWT（§11.4）。
  - 只顯示文案，不提供帳號輸入、複製或聯絡入口（CQ-18）。REFUND 一律不顯示任何帳號（`payment-account-snapshot` 只在 CHARGE 渲染，不變）。
  - testid 每個 `payment-block-{paymentId}` 內 0 或 1 個；兩句共用同一 testid，E2E 以文字區分角色。
  - **E2E 斷言前提（審查第 6 輪 R6-2）**：數 `payment-refund-account-hint` 為 0 之前，必須先斷言該筆 `payment-block-{paymentId}` 可見，否則區塊沒渲染也會通過。飼主訂單詳情在訂單 `COMPLETED` 時不渲染付款區塊（§9.1），O15 調解結案的訂單即為 `COMPLETED`，因此飼主視角的 `VOID` 退款與 `ADMIN_ADJUSTMENT` 調解退款「不顯示」斷言須在協商頁（`/orders/:orderId/modifications/:modificationId`，只列該變更 payment，`ADMIN_ADJUSTMENT` 不在此頁）或 O17（`CANCELLED`）訂單的飼主訂單詳情上做；保母訂單詳情與 ADMIN 訂單頁不受此限。
- **收款帳號快照（2027-01-01，PRD-007 §4.1、BR-2；M41）**：四個付款區塊位置共用 `PaymentSection`，`payment-account-snapshot` 只在 `direction=CHARGE` 且 E10 `accountSnapshot` 非 null 時渲染（現況 `PaymentSection.tsx:340`，不改）；是否非 null 完全由後端依 §6.3 E10「快照可見規則」決定，前端**不得**再依 `status` 或角色自行判斷或補顯示（單一判斷點）。結果：當事人看 CHARGE `VERIFIED` / `VOID` 的 `payment-block-{paymentId}` 內 `payment-account-snapshot` 數量 0，ADMIN 頁不論狀態皆顯示。API 層斷言「當事人 null」一律以欄位不存在判定（E2E `not.toHaveProperty('accountSnapshot')`、後端 `has("accountSnapshot") == false`，不用 `toBeNull()`；§6.3 E10，R8-3）。E2E 斷言前提同上：數 0 之前先斷言該筆 `payment-block-{paymentId}` 可見；飼主視角的 `VOID` 補款斷言放在協商頁（O15 / O17 後訂單頁可能不渲染付款區塊）。
- **ADMIN 頁面格式**：時間一律 Asia/Taipei `YYYY-MM-DD HH:mm`、金額 `$ 1,800`（PRD-020 BR-17）。E16 / E29 的 `ORDER_BUSY` 以同 key 自動重試一次、`IDEMPOTENCY_IN_PROGRESS` 同 key 自動重試不提示（同上方共通規則，PRD-020 EX-14、EX-16）。

### 9.3 本 SD 補定的 testid（PRD 未定義，TS 撰寫回饋，使用者 2026-11-22 同意）

| 畫面 / 元件 | testid | 說明 |
|------------|--------|------|
| 訂單詳情變更入口 | `owner-order-detail-btn-modify`、`sitter-order-detail-btn-modify` | 「申請變更」（OWNER）/「提出變更」（SITTER），依 E2 `allowedActions` 含 `REQUEST_MODIFICATION` 顯示；整筆取消在精靈內選 `order-modify-type-CANCEL_ALL` |
| 訂單分頁 | `owner-orders-tab-evaluating`、`owner-orders-tab-active`、`sitter-orders-tab-evaluating`、`sitter-orders-tab-active`、`sitter-orders-tab-history`、`sitter-order-card-{orderId}` | 飼主歷史分頁沿用 PRD-009 `owner-orders-tab-history` |
| 單筆 payment 區塊容器 | `payment-block-{paymentId}` | 多筆 payment 並存時定位；PRD-007 的 `payment-amount` 等元件位於此容器內 |
| 駁回送出 | `reject-submit-btn` | 搭配 PRD-007 `reject-reason-input` |
| ADMIN 共用導覽容器（2026-12-25，M35 實作回饋） | `admin-nav` | 內含 `admin-nav-*`；OWNER / SITTER 不渲染 |
| ADMIN 調解退款金額錯誤（2026-12-25，M35 實作回饋） | `admin-mediation-input-amount-error` | 金額非 1–999,999 整數時欄位下方錯誤 |
| ADMIN 調解確認框內容（2026-12-25，M35 實作回饋） | `admin-mediation-confirm-dialog-outcome`、`admin-mediation-confirm-dialog-amount` | 預估結果（結案 / 取消）、有填調解退款時「調解退款 $ X」 |
| 逾期駁回確認框 | `reject-overdue-dialog`、`reject-overdue-dialog-btn-confirm`、`reject-overdue-dialog-btn-cancel` | PRD-007 BR-22 兩種文案共用 |
| ADMIN 作廢 | `admin-void-input-reason`、`admin-void-btn-confirm` | 搭配 PRD-007 `btn-admin-void`；2026-12-24 起 PRD-020 §9 已正式定義同名 testid |
| ADMIN 待辦列表項 | `admin-task-item-{taskId}` | E28 每列；2026-12-24 起 PRD-020 §9 已正式定義（另含分頁與空狀態 testid，見 §9.1） |
| 退款帳號提示（2026-12-28，PRD-007 §9.1；已實作，M40） | `payment-refund-account-hint` | 位於 `payment-block-{paymentId}` 內；SITTER「退款帳號請與飼主自行聯繫」/ OWNER「請將退款帳號提供給保母」共用；只在 `purpose=MODIFICATION_REFUND` 且 `status` 為 `UNPAID` / `SUBMITTED`、檢視者為 SITTER / OWNER 時渲染（數量 1），其他情況（含 ADMIN、`ADMIN_ADJUSTMENT`、`VERIFIED`、`VOID`、CHARGE）數量 0（§9.2「退款帳號提示」）。跨角色共用元件，不加角色前綴（SD-FRONTEND-SPEC §4 例外，同 `payment-action-error`） |
| 退款頁爭議入口 | `payment-refund-dispute-link` | PRD-007 §4.2「如有異議，請申報款項爭議」，導向協商頁 `modification-btn-payment-dispute` |
| submission 歷史單筆 | `submission-history-item-{submissionId}`、`submission-history-image-{submissionId}` | 位於 PRD-007 `submission-history` 內 |
| 變更報價調整輸入 | `modification-input-surcharge`、`modification-input-discount`、`modification-input-adjustment-reason` | E17（SITTER）/ E20；FREE / BASIC 或鎖定時停用 |
| 新增項目子元件 | `order-modify-add-item-{index}-date`、`order-modify-add-item-{index}-plan`、`order-modify-add-item-{index}-daily-count`、`order-modify-add-item-{index}-pet-checkbox-{petId}` | 位於 PRD-016 `order-modify-add-item-{index}` 內 |
| 進行中變更入口 | `owner-order-detail-btn-open-modification`、`sitter-order-detail-btn-open-modification` | E2 `openModification` 非 null 時顯示，進協商頁 `/orders/:orderId/modifications/:modificationId` |
| 變更歷史單筆 | 沿用 PRD-016 `modification-history-item-{modificationId}` | 飼主 / 保母訂單頁**可點**，進同一協商頁的唯讀明細（終態只顯示結果，PRD-016 §4.6）；ADMIN 訂單頁**不可點**（非連結容器，2026-12-27，PRD-020 CQ-16，§9.1） |
| 變更歷史單筆狀態（2026-12-27，PRD-020 CQ-15；已實作，M39） | `modification-history-status-{modificationId}` | 刻意不以 `modification-history-item-` 為前綴：現有 E2E 以前綴選擇器 `[data-testid^="modification-history-item-"]` 數列（審查第 5 輪 R5-B1），列內子元素不得再用此前綴；位於該列內的 `StatusChip`；帶 `data-status`、`data-tone`，調解結束另帶 `data-ended-reason="ADMIN_MEDIATED"`（§9.2）；三方共用 |
| 變更歷史調解結束說明（2026-12-27，PRD-020 CQ-15；已實作，M39） | `modification-history-mediated-note-{modificationId}` | 只在 `endedReason=ADMIN_MEDIATED` 時渲染，文字「已取消的行程維持取消，款項以平台調解結果為準」；三方共用 |
| 協商頁狀態（2026-12-27，PRD-020 CQ-15；已存在，屬性已補，M39） | `modification-detail-status` | 頁首 `StatusChip`；已有 `data-status`，M39 補 `data-tone`、`data-ended-reason` |
| 協商頁調解結束說明（2026-12-27，PRD-020 CQ-15；已實作，M39） | `modification-detail-mediated-note` | 只在 `endedReason=ADMIN_MEDIATED` 時渲染，文字同上；`role="status"` |
| 變更精靈新增一列 | `order-modify-btn-add-item` | 新增一個 `order-modify-add-item-{index}` |
| 變更精靈試算結果 | `order-modify-preview-system-amount`、`order-modify-preview-new-total`、`order-modify-preview-diff`、`order-modify-preview-loading`、`order-modify-preview-error` | 取自 E32；`-loading` 於請求中顯示，`-error` 顯示試算錯誤碼文案（使用者 2026-11-22 決定新增試算） |
| 協商頁變更內容 | `modification-detail-requested-content`、`modification-detail-quoted-content`；減少清單 `modification-detail-requested-content-removed`、`modification-detail-quoted-content-removed` | 「期望內容」/「報價內容」；減少清單文字「減少：{serviceDate} {planTitle}」以「、」分隔，取 E19 `removeVisits`，再退回 E2 `visits[]` / `groups[]`，都解析不到顯示「已移除的行程」 |
| 報價表單試算結果 | `modification-quote-preview-system-amount`、`modification-quote-preview-new-total`、`modification-quote-preview-diff`、`modification-quote-preview-loading`、`modification-quote-preview-error` | 取自 E33，位於協商頁 `modification-btn-quote` 所在表單 |
| 報價明細三段 | `order-detail-quote-original-total`、`order-detail-quote-modification-{modificationId}`、`order-detail-quote-current-total` | 位於 PRD-006 `owner-order-detail-quote-breakdown` 內（雙方頁面共用）；`SUPPLEMENT_EXPIRED` 列以來源變更的 `modificationId` 為鍵 |
| 報價預檢升級入口 | `sitter-order-eval-precheck-upgrade-link` | `precheck.quotaReached` 時出現在 PRD-006 `sitter-order-eval-precheck-banner` 內（PRD-006 選 A） |
| 飼主取消結果標題 | 沿用 PRD-027 `owner-order-detail-cancel-result` | O3 婉拒「保母已婉拒此預約」（PRD-027）；O4 / O7 標題文案見 §12 CQ-24 |
| 保母取消結果（2026-12-26，TS-020 Q-6；已存在） | `sitter-order-detail-cancel-result` | 比照飼主 `owner-order-detail-cancel-result`；`status=CANCELLED` 且 E2 有 `cancellation` 時渲染，標題為取消原因代碼的對應文案（O17 `reasonCode=ADMIN_MEDIATED` →「平台調解後取消」，§9.2），有 `reason` 時另一行「原因：…」 |
| 訂單狀態徽章（2026-12-26，TS-020 Q-4；已存在） | `order-status-badge`（帶 `data-status=<狀態碼>`） | 共用元件 `StatusBadge`（SD-FRONTEND-SPEC §6.4），`/admin/orders/:orderId` 頁首、飼主 / 保母訂單詳情頁首各一個，同頁唯一；文案依 `statusLabels`（例 `CANCELLED`「已取消」、`CONFIRMED`「已確認」）。行程、付款、憑證狀態另用 `StatusChip`，不使用此 testid |
| ADMIN 待辦翻頁（2026-12-26，TS-020 Q-5；已實作，M38） | `admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator` | 實作為上一頁 / 下一頁（非載入更多），比照 `/admin/kyc` 的 `admin-kyc-pending-btn-prev-page` / `-next-page`；`page=0` 時上一頁停用、`page + 1 >= ceil(totalElements / size)` 時下一頁停用；`-page-indicator` 文字「{page+1} / {totalPages}」；切換分頁回第 1 頁；清單為空時整列不渲染（只顯示 `admin-tasks-empty`） |
| ADMIN 訂單頁載入錯誤（2026-12-26，TS-020 Q-7；已實作，M38） | `admin-order-error` | E27 失敗（403「無權限檢視此訂單」、404「找不到此訂單」、其他錯誤含重試鈕；403 / 404 無重試鈕）時渲染於頁面容器內；此時**不渲染** `admin-order-detail` 與任何訂單區塊 |
| ADMIN 調解送出錯誤（2026-12-26，TS-020 Q-7；已實作，M38） | `admin-mediation-error` | E29 錯誤（§9.4 E29 列與 E16 / E29 共用列）顯示處；位於 `admin-order-detail` 內、調解區塊之外，調解區塊因重抓而消失時仍保留 |
| 付款區塊操作錯誤（2026-12-26，TS-020 Q-7；已實作，M38） | `payment-action-error` | 位於 `payment-block-{paymentId}` 內，該 payment 的確認 / 駁回 / ADMIN 作廢（E14 / E15 / E16）錯誤共用；ADMIN 作廢錯誤（§9.4 E16 列）在 403 / 409 重抓 E27 後仍留在該區塊。跨角色共用元件，不加角色前綴（SD-FRONTEND-SPEC §4 例外） |
| 訂單服務期間（2027-01-01，PRD-009 BR-27、CQ-18；2027-01-01 已實作，M41） | `owner-order-detail-service-period`、`sitter-order-detail-service-period`、`admin-order-service-period` | 飼主 / 保母訂單詳情與 ADMIN 訂單頁頁首「服務期間」列的值元素（`KV` 的值 `span`，不含標籤文字）；文字 = `formatServicePeriod(firstServiceDate, lastServiceDate)`（SD-FRONTEND-SPEC §6.4.2：同日或末日缺只顯示首日、不同日「{首日} ~ {末日}」）；所有訂單狀態皆渲染，每頁唯一。訂單列表卡、飼主歷史卡、保母收款列不另加 testid，沿用容器 `owner-order-card-{orderId}`、`sitter-order-card-{orderId}`、`sitter-ledger-item-{orderId}` 內文字（PRD-009 CQ-18） |

- PRD-006 選 A（使用者 2026-11-22）：`precheck` 任一不過（鎖定 / 額度滿 / 無收款帳號）時 `sitter-order-eval-btn-quote-original`、`sitter-order-eval-btn-quote-adjust`、`sitter-order-eval-btn-quote-submit` 全部停用，優先於 PRD-006 AC-3.2。
- 以上補充名稱需由主流程回寫對應 PRD §9（PRD-006 / 007 / 009 / 016 / 027），回寫前以本表為準。

### 9.4 ADMIN 寫入錯誤文案（PRD-020 §7；2026-12-24）

| 端點 | 錯誤碼 | 文案（E16 顯示於該 payment 的 `payment-block-{paymentId}` 內 `payment-action-error`；E29 顯示於 `admin-mediation-error`；皆在 `admin-order-detail` 內，§9.3） | 後續 |
|------|--------|-----------------------------------|------|
| E16 | 403 `FORBIDDEN`（待辦已關閉） | 「此待辦已處理，無法作廢」 | 重抓 E27 |
| E16 | 409 `PAYMENT_STATE_CONFLICT` | 「此訂單目前不可作廢」 | 重抓 E27 |
| E16 | 400 `VALIDATION_FAILED`（`field=reason`） | 欄位下方錯誤訊息（前端已在 strip 後 0 或 > 200 字時停用確認鈕，只在繞過前端時出現；文案沿用 PRD-007 原因欄） | 不重抓 |
| E29 | 409 `ORDER_STATE_CONFLICT` | 「此訂單已不在爭議處理中，請重新整理」 | 重抓 E27 |
| E29 | 409 `VISITS_NOT_FINISHED` | 「仍有進行中的行程，請待行程結束後再調解」 | 不重抓 |
| E29 | 400 `VALIDATION_FAILED`（`field=refundDecisions`，帶 `paymentIds`） | 「請標示每筆已上傳的退款是否已實際匯出」 | 重抓 E27 付款區 |
| E29 | 400 `VALIDATION_FAILED`（`field=basis`） | 「請填寫調解依據（最多 500 字）」 | 不重抓 |
| E29 | 400 `VALIDATION_FAILED`（`field=adjustment.amount`） | 「調解退款須為 1 至 999,999 的整數」 | 不重抓 |
| E29 | 422 `INVALID_ADJUSTMENT_AMOUNT` | 「調解退款不得超過 $ {maxAmount}」 | 不重抓 |
| E16 / E29 | 403 `FORBIDDEN`（範圍外） | 「無權限檢視此訂單」 | 不重抓 |
| E16 / E29 | 422 `IDEMPOTENCY_KEY_REUSED` | 「請重新送出」（下次送出產生新 key） | 不重抓 |
| E16 / E29 | 409 `ORDER_BUSY`（自動重試後仍失敗） | 「系統忙碌，請稍後再試」 | 不重抓 |
| E16 / E29 | 500 `INTERNAL_ERROR` | 「系統錯誤，請稍後再試」 | 不重抓 |

---

## 10. 測試設計

### 10.1 測試基礎設施（所有整合測試共用）

| 項目 | 規則 |
|------|------|
| 資料庫 | Testcontainers PostgreSQL（與 prod 同大版本），跑真 Flyway；不用 H2（`FOR NO KEY UPDATE`、`SKIP LOCKED`、partial unique、`DATE[]` 都要真 PostgreSQL） |
| 身分 | 真 JWT + 真 `SecurityConfig` filter chain（`MockMvc` 帶 Bearer token），不用 `@WithMockUser` |
| 時間 | 測試替換 `Clock` bean 為可設定時間的實作；所有期限案例以固定時間驗證邊界（剛好等於期限、差 1 秒） |
| 併發 | 兩條執行緒以 `CountDownLatch` 同時起跑、各自獨立交易真打 API；斷言恰一方成功、另一方得預期錯誤碼、`order_logs` 只有成功那筆 |
| 鎖逾時 | 測試執行緒先以獨立連線開交易鎖住訂單列超過 3 秒，再呼叫 API，斷言 409 `ORDER_BUSY` + `Retry-After: 1` 且資料不變 |
| 交易失敗 | 以測試替身讓交易 B 在寫完 `order_logs` 後拋例外，斷言主資料、`order_logs`、`notifications` 都不存在 |
| GCS | `LocalMediaStorageServiceImpl` + 可注入失敗的測試替身（上傳失敗、刪除失敗） |
| 通知 | 真 `NotificationService.enqueue()`，斷言 `notifications` 列數、`mandatory`、收件者；Resend 以 mock 驗證不在本 SD 交易內呼叫 |
| `@DisplayName` | 以 `PRD-NNN AC-x.y` 開頭 |

### 10.2 冪等共通必測（每支冪等端點至少一個代表案例，§1 已標）

同 key 同內容 → 回放相同狀態碼與 body、資料列數不變、通知不重複；同 key 不同內容 → 422；第一次處理中 → 409 `IDEMPOTENCY_IN_PROGRESS`；`locked_until` 過期後同 key → 接手成功；缺 key → 400 `field=Idempotency-Key`；換 key 重做已完成動作 → 依當下狀態 409；業務錯誤 409 / 422 被記錄並回放；`ORDER_BUSY` 不記錄、同 key 重試可成功；同 key 用在兩張訂單（路徑變數不同）→ 422；JSON key 順序不同、多空白 → 視為同內容回放；**接手後原請求完成**（原請求交易 B 的完成 UPDATE 因 `claim_token` 不符影響 0 列 → 回滾、回 409 `IDEMPOTENCY_IN_PROGRESS`，資料只有接手者那一份）；**commit 後出錯**（交易 B 已提交但回應前拋例外 → 交易 C 的帶 token DELETE 影響 0 列，同 key 重試回放，不重建訂單）；E11 接手情境：原請求已建 submission、接手者重驗 409 → 不刪物件，物件仍可經 E13 取得。

### 10.3 整合測試類別

| 類別 | 涵蓋 AC | 必測情境 |
|------|---------|---------|
| `OrderIdentitySecurityTest` | PRD-020 AC-1.2；PRD-005 AC-1.8；PRD-006 AC-1.4、AC-3.1；PRD-007 AC-1.3、AC-2.5；PRD-016 AC-1.7；PRD-024 AC-1.5；PRD-026 AC-1.6 | 每支 E 端點：未登入 401、錯角色 403 `ROLE_MISMATCH`、他人 403 `FORBIDDEN`、不存在 404、子資源不屬路徑訂單 404、混合角色端點「當事人用錯角色」→ 403 `ROLE_MISMATCH`（G4a，例：該單保母以 OWNER token 呼叫 E14 / E17）、當事人角色正確但方向不符 → 403 `FORBIDDEN`、本人成功（多帶亂填的身分欄位被忽略） |
| `InternalCronSecurityTest` | PRD-027 AC-2.4 | C1–C10 缺 / 錯 secret、一般使用者 token → 403；log 不含 secret |
| `BookingContextIntegrationTest` | PRD-005 AC-1.1–1.8、AC-3.7 | 匿名 / OWNER / SITTER 檢視；五種 `bookability`；門禁依等級過濾；`UNAVAILABLE` 三情境回應相同；OWNER 在熟客名單（mock `RegularListQuery` true）→ `questionnaire.required=false`、`exemptReason=SITTER_LISTED`、`questions` 空陣列；熟客優先 `REGULAR_OWNER`；匿名與 SITTER token 不呼叫 `isListed`；（2026-12-20 第 2 輪 N3）R1 過渡門禁：ULTIMATE 保母另有 `target_user_id` 為 NULL 的全域黑名單與全域白名單規則各一筆（原生 SQL 造資料，模擬 R2 的 Email-only 規則；R1 schema 的 `target_user_id` 為 `NOT NULL`（V20260527_01），測試內先 `ALTER TABLE gatekeeper_rules ALTER COLUMN target_user_id DROP NOT NULL` 造資料、finally 刪列並還原約束。R2 寫入 Email-only 規則前須有放寬此約束的遷移，屬 §8.5 允許的擴張），匿名與登入飼主的 E31 `bookability` 仍為 `BOOKABLE`、方案清單不被過濾（白名單模式不啟用） |
| `BookingIntegrationTest` | PRD-005 AC-1.2–1.8、AC-2.1–2.3、AC-2.5–2.8、AC-3.1–3.3 | 業務規則逐條與先後順序；毛孩 403 先於 400；訂單、群組、毛孩綁定、行程、`ORDER_CREATED` 一次建立；`review_expires_at` 一般 / 緊急單；`PRICE_CHANGED`；金額上限邊界 999,999；同一飼主對同一保母第 4 張 `PENDING` → 422 `PENDING_ORDER_LIMIT_REACHED`（`limit=3`）、其中 1 張轉 `PENDING_PAYMENT` / `CANCELLED` 後可再送、不同保母或不同飼主不受影響、判斷晚於 `MONTHLY_QUOTA_REACHED`（NFR-003 CQ-43；不測同人並行）；AC-1.7 情境 4 的 5 張 `PENDING` 測試資料須來自不同飼主 |
| `BookingIdempotencyIntegrationTest` | PRD-005 AC-3.4 | §10.2 全部 |
| `BookingQuestionnaireIntegrationTest` | PRD-005 AC-3.5–3.7 | 快照內容；`QUESTIONNAIRE_CHANGED` 各情境；字數邊界；熟客 / 無題目 / 熟客且無題目 → `REGULAR_OWNER`（AC-3.5 情境 2–4）。**熟客名單（保母登錄，AC-3.7；2026-12-20 改寫，取代原「舊 `NO_QUESTIONNAIRE` 規則無效」）**，R1 階段以 `@MockitoSpyBean RegularListQuery`（包住真的過渡實作，未設定時走恆 false，案例 (7) 因此可在同一類別驗證）依 (sitterId, ownerId) 回 true / false：(1) 在名單、有啟用題目、請求帶答案 → 201、`NOT_REQUIRED` + `SITTER_LISTED`、`order_answers` 0 列、`ORDER_CREATED` payload `questionnaireExemptReason=SITTER_LISTED`；(2) 優先序：在名單且有 `COMPLETED` 訂單 → `REGULAR_OWNER` 且 `isListed` 未被呼叫；在名單且無啟用題目 → `SITTER_LISTED`；(3) 送單當下判定：先送需填訂單 A，mock 改 true 後 A 的三欄與答案不變、新單 `SITTER_LISTED`，再改 false 後新單需填；(4) 開頁時在名單、送單時被移出且未帶答案 → 409 `QUESTIONNAIRE_CHANGED`；(5) 全域黑名單（PRO）且在名單 → 403 `SITTER_NOT_BOOKABLE`（`reason=UNAVAILABLE`）、無新訂單；(6) 只有 `CANCELLED` 訂單且在名單 → `SITTER_LISTED`；(7) 過渡實作：不 mock 時 `TransitionalRegularListQuery` 恆 false，即使 `gatekeeper_rules` 有該保母對該飼主的 `NO_QUESTIONNAIRE` 列，結果仍為需填或 `NO_ACTIVE_QUESTIONS`（BR-30 生效前不得提前免填）；(8) DB 約束：原生 SQL 寫入 `NOT_REQUIRED` + `SITTER_LISTED` 成功、`COMPLETED` + `SITTER_LISTED` 與 `NOT_REQUIRED` + 其他字串被 `ck_orders_questionnaire` 拒絕。R2 後 SD-IDENTITY 正式實作的「先加入、後以不同大小寫註冊」與 BR-29 遷移案例由 SD-IDENTITY 整合測試與 TS-005（X-6）承擔，本類別不讀 SD-IDENTITY 的表 |
| `BookingSideEffectIntegrationTest` | PRD-005 AC-3.8 | 通知與偏好；我的最愛自動加入、已存在、50 位上限略過；加入失敗不回滾訂單 |
| `EvaluationQueryIntegrationTest` | PRD-006 AC-1.1–1.3、AC-1.5 | 已刪除毛孩標示；答案快照不受題目修改影響；熟客標記即時判定；預檢三種；`SITTER_LISTED` 訂單（直接造資料）→ E5 `exemptReason=SITTER_LISTED`、無 `COMPLETED` 訂單時 `isRegularOwner=false`，E5 不呼叫 `RegularListQuery`（名單變動不影響回應）；E2 對飼主本人回 `questionnaireExemptReason=SITTER_LISTED` |
| `QuoteIntegrationTest` | PRD-006 AC-2.1–2.5、AC-2.7、AC-3.2–3.8；PRD-007 AC-3.1 | 金額欄、快照、INITIAL payment 期限三欄、加密快照非明文且可解回四欄、同一明文加密兩次密文不同、把 A 列密文以 SQL 複製到 B 列後讀 B 列 → 500 `INTERNAL_ERROR`（AAD 不符，NFR-003 CQ-48）；報價通知是否併提醒；錯誤先後（`FIRST_VISIT_DATE_PASSED` 在 `DEADLINE_PASSED` 之後、`PLAN_REQUIRED` 最後） |
| `QuoteConcurrencyIntegrationTest` | PRD-006 AC-2.6 | 報價 vs 撤回兩執行緒；鎖逾時；冪等；`@Version` 衝突（測試替身繞過訂單鎖直接造版本不符）→ 409 `ORDER_BUSY` + `Retry-After: 1`、冪等紀錄刪除（PRD-006 EX-22，CQ-2） |
| `PaymentQueryIntegrationTest` | PRD-007 AC-1.1、AC-2.6（快照部分）、AC-2.7 | 快照可讀者；REFUND 無帳號；簽名網址 5 分鐘；ADMIN 可讀範圍；回應不含簽名網址於冪等 body。**M41 快照可見規則（2027-01-01，`@DisplayName` 以 `PRD-007 AC-1.1` / `AC-2.6` / `AC-2.7` 開頭）**：飼主與保母 E10 —— INITIAL `UNPAID`、`SUBMITTED` 非 null（四欄位）；`VERIFIED`（E14 後）null；O16 作廢 `VOID`、O8 逾期 `VOID`、補款逾時 T8 `VOID`、E29 調解作廢 `SUBMITTED` 補款 `VOID` 皆 null（`amount`、`status`、`currentSubmissionId` 照常）；訂單 `DISPUTED` 且 `SUBMITTED` 補款 → 非 null；同一批 `VERIFIED` / `VOID` 以可讀範圍 ADMIN 呼叫 E10 → 四欄位；快照為 null 的案例以 `@MockitoSpyBean PayoutSnapshotCipher` 依 `paymentId` 參數逐筆斷言：`verify(cipher, never()).decrypt(any(), anyShort(), eq(該筆 paymentId))`；不得寫成 `never()).decrypt(any(), anyShort(), any())` 或整體呼叫次數（同一次 E10 內 `UNPAID` / `SUBMITTED` 補款合法解密，會誤紅或隨案例組合漂移）（R8-2）。「null」一律以欄位不存在判定（`has("accountSnapshot") == false`，R8-3） |
| `PaymentSubmissionIntegrationTest` | PRD-007 AC-1.2、AC-1.4、AC-1.5、AC-1.7 | 欄位 / magic bytes / 5 MB 邊界；`receivedAt` 判斷期限（進交易時已過仍成功）；`SUBMITTED` 且過期回 `PAYMENT_STATE_CONFLICT`；`ADMIN_ADJUSTMENT` 409；驗證失敗時 GCS 無物件 |
| `PaymentSubmissionIdempotencyIntegrationTest` | PRD-007 AC-1.6 | §10.2；回放不重傳 GCS；崩潰後接手遇到既有物件 |
| `PaymentSubmissionConcurrencyIntegrationTest` | PRD-007 AC-1.8；PRD-027 AC-3.5 | 上傳 vs 保母取消兩執行緒；取消先時物件被刪、無 submission；GCS 失敗 503 後同 key 重試成功 |
| `PaymentReviewIntegrationTest` | PRD-007 AC-2.1–2.6、AC-2.8 | O5 + 月額度計數 + 待辦關閉；補款 / 退款確認連動；駁回保留歷史；退款不可駁回 403 先於 409；`submissionId` 過期；Resend 失敗不回滾；（M41，`PRD-007 AC-2.3`）駁回後 payment `UNPAID`，飼主 E10 `accountSnapshot` 恢復非 null、E14 核對後同筆對雙方 null |
| `PaymentCronIntegrationTest` | PRD-007 AC-3.2–3.5 | C2 條件（`SUBMITTED`、已過 `due_at`、緊急單不發）與重跑不重發；C3 O8 + 取消共同附帶動作；C3 略過 `SUBMITTED`；C4 建待辦、重跑不重建、保母先確認則不建 |
| `AdminVoidIntegrationTest` | PRD-007 AC-3.6、AC-3.7 | O16 全部附帶；待辦非 OPEN / 非 INITIAL → 403（不取鎖）；submission 維持 `SUBMITTED`、`voided=true` |
| `AdminVoidConcurrencyIntegrationTest` | PRD-007 AC-3.8；PRD-020 AC-1.7 | 確認 / 駁回 vs 作廢兩執行緒；不會同時有 `CONFIRMED` 與 `CANCELLED` 的 log；（2026-12-24）兩位 ADMIN 同時作廢拆兩個可重現案例：(1) 依序呼叫（ADMIN-1 完成後 ADMIN-2 才送）→ ADMIN-2 403 `FORBIDDEN`；(2) 以 `@MockitoSpyBean OrderLockService` 在 ADMIN-2 通過授權檢查後、取鎖前以 `CountDownLatch` 停住，讓 ADMIN-1 先完成 → ADMIN-2 409 `PAYMENT_STATE_CONFLICT`。兩案例都斷言作廢 log 1 筆、每方 `PAYMENT_VOIDED_BY_ADMIN` 1 則（審查第 3 輪 O-7） |
| `AdminTaskListIntegrationTest`（新，2026-12-24） | PRD-020 AC-1.3 | E28 `status=OPEN` / `RESOLVED` 各自只含該狀態、`created_at` 由舊到新（同時間依 `id`）、`RESOLVED` 帶 `resolution` / `resolvedAt`、`OPEN` 不輸出兩欄；`size=101` → 400 `field=size`、`max=50`；`status=FOO` / `type=FOO` → 400；`RESOLVED` 列出的訂單 E27 皆 200 |
| `MediationConcurrencyIntegrationTest`（新，2026-12-24） | PRD-020 AC-2.6、AC-2.8 | 兩位 ADMIN 同時調解（不同 key）：後到者 409 `ORDER_STATE_CONFLICT`（`currentStatus`），只 1 筆 `ORDER_MEDIATED` log 與先到者的 `ADMIN_ADJUSTMENT`；保母開始行程 vs 調解兩執行緒，依鎖先後各得 PRD-020 AC-2.8 的結果 |
| `OrderDetailMediationIntegrationTest`（新，2026-12-24；extends `AdminMediationTestBase`） | PRD-020 AC-3.3、AC-3.4、AC-3.6、AC-3.7 | E2（OWNER / SITTER）與 E27 對 O15 / O17 回相同 `mediation`：`outcome`、`basis` 全文、`adjustments[]` 順序與 `source`（`MANUAL` / `EXPORTED_REFUND`；同一 `created_at` 的 1 筆 `MANUAL` + 2 筆 `EXPORTED_REFUND` 斷言補登在前、`MANUAL` 最後，以刻意讓 `MANUAL` 的 UUID 較小的資料造出，M37）、無調解退款為空陣列；O11 / O12 結案與非終態訂單不輸出 `mediation`；舊資料案例以 payload `"basis": null` 造資料（比照舊程式實際寫法，不用缺鍵），退回 `MANUAL.adjustment_basis`、兩者皆無不輸出 `basis`；另加缺鍵案例；`mediatedAt` 等於 `completed_at` / `cancelled_at`（不是 log `created_at`）；非調解結案的終態訂單不查 `order_logs`（以 SQL 計數斷言）；（2026-12-27，PRD-020 AC-3.6，`@DisplayName` 以 `PRD-020 AC-3.6` 開頭，fixture 沿用 `AdminMediationTestBase` 的 AC-2.1 / AC-2.2 前置）同一訂單 M0（保母 E21 拒絕）+ M1（減少 V3，E23 同意進 `AWAITING_REFUND`，依 PRD-020 AC-2.1 前置經 O14 進 `DISPUTED`，再 E29 調解 O15）：E18、E27 `modifications[]`、E19（OWNER / SITTER / ADMIN token 各一次）的 M1 皆 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`、`allowedActions=[]`，M0 回應 JSON 不含 `endedReason` 鍵；另一筆 O17 訂單（M2 經調解 `AWAITING_REFUND` → `REJECTED`）E19（OWNER）`endedReason=ADMIN_MEDIATED`；對照：飼主 E21 拒絕 `QUOTED`、`AWAITING_SUPPLEMENT → EXPIRED`（C6）、`SETTLED` 皆不含 `endedReason`；SYSTEM 退款列（T9）經 E29 結束亦為 `ADMIN_MEDIATED`。另以單元測試覆蓋衍生方法真值表（8 種狀態 × `agreed_at` 有 / 無） |
| `ModificationInitiateIntegrationTest` | PRD-016 AC-1.1–1.6、AC-1.8、AC-3.8 | OWNER `REQUESTED` / SITTER `QUOTED`；不可發起四種錯誤先後；毛孩範圍、數量上限；`PLAN_NOT_IN_ORDER` |
| `ModificationQuoteIntegrationTest` | PRD-016 AC-2.1–2.5、AC-2.7、AC-2.8 | 計價範圍含 `DONE` / `CLOSED_BY_SYSTEM`；FREE / BASIC / 鎖定依系統計算；PRO 加減；`INVALID_VISIT_DATE` 先於 `PLAN_REQUIRED`；方案區間依報價當下等級 |
| `ModificationLifecycleIntegrationTest` | PRD-016 AC-2.6、AC-3.1、AC-3.2、AC-3.4；PRD-023 AC-1.6 | 拒絕（雙方各自可拒絕的狀態）、撤回權限（SYSTEM 變更 403）、期限以時間判斷、`ended_at` |
| `ModificationCronIntegrationTest` | PRD-016 AC-3.3 | C5：同批 3 筆其中 1 筆處理拋例外 → 該筆回滾計 `failed`、其他照常、下一輪重試（PRD-016 EX-20）；`REQUESTED` / `QUOTED` 到期轉 `EXPIRED`、`ended_at`、SYSTEM log 與雙方通知；鎖後已是終態則略過、不重複 log；訂單 `DISPUTED` 略過 |
| `ModificationPreviewIntegrationTest` | PRD-016 AC-1.3、AC-2.1、AC-2.3、AC-2.4（試算支援，§6.3 E32 / E33） | (1) **試算 = 送出**：訂單 V1 `DONE`、V2 `CLOSED_BY_SYSTEM`、V3 `PENDING`（單價各 500），同一份輸入先打 E32（SITTER，`CHANGE`：減少 V3、新增 1 筆 2 次、PRO 加價 100）再打 E17，斷言 E32 的 `systemAmount` / `newTotalAmount` / `netPaid` / `diff` 等於 E17 回應與 DB `system_amount` / `new_total_amount` / `quoted_net_paid` / `quoted_diff`，且 `breakdown.kept` 含 V2（`CLOSED_BY_SYSTEM`）、Σ 明細 = `systemAmount`；(2) 同 (1) 換 E33 / E20，含 PRD-016 AC-2.4 資料（`CANCEL_ALL`、BASIC → 新總額 1000、差額 −500）與全 `PENDING` 的 `CANCEL_ALL`（新總額 0）；(3) OWNER 打 E32 → E17 建 `REQUESTED` → 保母以相同內容不加減打 E20，E32 `systemAmount` = DB `system_amount`，OWNER 回應無 `pricingMode`；(4) **錯誤一致**：參數化表逐列對 E32 與 E17（及 E33 與 E20）送相同非法輸入（每日次數 4、同日合計 4、日期 61 個、訂單外毛孩、不屬本訂單的行程、方案不在快照、新增日期 = 今天、空 `CHANGE`、減少 `DONE` 行程、FREE 帶加價、加減後 < 0、新總額 1,000,000、`DISPUTED` 訂單、已有未結束變更、E33 對 `QUOTED` / 已逾期變更），斷言 HTTP 狀態、`code`、`payload` 相同；(5) **無副作用**：E32 / E33 成功與失敗後 `modification_requests`、`order_logs`、`notifications`、`idempotency_records` 列數不變、`orders.version` 不變；不帶 `Idempotency-Key` → 200；(6) **不取鎖**：另一交易以 `FOR NO KEY UPDATE` 持有訂單列時呼叫 E32，1 秒內回 200（不回 `ORDER_BUSY`）；(7) 鎖定保母 E32 → `pricingMode=SYSTEM_ONLY`、帶加價 → 403 `PLAN_REQUIRED`；(8) OWNER 呼叫 E32 時 `reason` 缺漏仍 200；SITTER 呼叫 E32 / E33 缺 `reason` / `adjustmentReason` 與 E17 / E20 同錯誤（併入參數化錯誤表，§11.4、CQ-51）；(9) 身分案例併入 `OrderIdentitySecurityTest`（E32 G4a、E33 非本單保母 403、變更不屬訂單 404、ADMIN 403 `ROLE_MISMATCH`）；(10) AU：`OrderAggregateArchTest` 加規則：試算 Service 不得依賴 `OrderLockService`、`IdempotencyService`、`OrderLogWriter`、`OrderNotifier`、`VisitCommandService` 與任何 Repository 的寫入方法 |
| `ModificationIntegrationTest` | PRD-016 AC-3.5、AC-3.6；PRD-023 AC-1.5 | （PRD-016 AC-3.5，2026-12-27 由不存在的 `ModificationQueryIntegrationTest` 列併入）歷史倒序、空清單、`allowedActions` 依 §4.6 表與逾期；E19 `removeVisits` 在同意後（目標 `CANCELLED`）仍回日期與方案名稱（雙方）；撤回 vs 報價（撤回先 → 報價 409 `MODIFICATION_STATE_CONFLICT`；報價先 → 報價 200、之後撤回 `QUOTED` 照常 200；兩種順序最終皆 `WITHDRAWN`，PRD-016 AC-3.6 2026-11-22 小修）；保母開始行程 vs 送出含該行程為減少目標的變更（E17 / E20）兩執行緒：開始先 → 變更 409 `VISIT_ALREADY_STARTED`，變更先 → 開始照常（變更未同意前行程仍 `PENDING`）（PRD-016 EX-13 第二種）；同意 vs 開始行程（O9 不因變更取消觸發）；同意 vs 撤回 |
| `ModificationIdempotencyIntegrationTest` | PRD-016 AC-3.7；PRD-023 AC-1.8 | §10.2；換 key 再同意不重建 payment（`ux_payments_per_modreq`） |
| `ModificationSettlementIntegrationTest` | PRD-023 AC-1.1–1.4、AC-1.7、AC-2.1–2.3、AC-3.1–3.5 | 三分支；同意時重算已收淨額；`VISIT_ALREADY_STARTED` 整筆回滾；新增日期已過仍建立；O10 與其獨立 log；`IN_PROGRESS` 整筆取消不轉 `CANCELLED`；`completion_basis_at` 重算 |
| `SupplementExpiryIntegrationTest` | PRD-023 AC-2.4–2.8、AC-3.6 | C6 vs 保母確認補款兩執行緒：確認先 → C6 鎖後重驗 payment 非 `UNPAID` 略過；C6 先 → 確認得 409 `PAYMENT_STATE_CONFLICT`（PRD-023 EX-9）；重算與下限 0；只扣本次取消；T9 系統退款列欄位逐一斷言（`type=CHANGE`、`reason`、`new_total_amount`、`system_amount`、`quoted_*` / `agreed_*`、`initiated_by_user_id=NULL`、`source_modification_id`）；flush 順序不撞 partial unique；`SUBMITTED` 不逾時；駁回後下一輪逾時；單筆失敗整筆回滾 |
| `PaymentDisputeIntegrationTest` | PRD-024 AC-1.1–1.4、AC-1.6–1.8 | 兩種申報條件；72h 自目前 submission 起算與駁回重傳重算；`disputeAvailableAt`；雙方同時申報只一筆待辦；申報 vs 確認併發 |
| `DisputeFreezeIntegrationTest` | PRD-024 AC-2.1、AC-2.2 | 所有 payment / 變更端點 409 `ORDER_STATE_CONFLICT`（撤回由發起者呼叫；另一例非發起者撤回 → 403 `FORBIDDEN`）（發起不回 `MODIFICATION_IN_PROGRESS`）；行程照常開始、主狀態不變 |
| `MediationIntegrationTest` | PRD-024 AC-2.3、AC-2.4；PRD-020 AC-2.1–2.5、AC-2.7、AC-3.1、AC-3.2、AC-3.5 | `UNPAID` 退款作廢；`SUBMITTED` 退款已匯出 / 未匯出；未標示 400 且整筆不生效；補款作廢不登記金額；終態由行程判斷；`INVALID_ADJUSTMENT_AMOUNT`（`maxAmount`）；（2026-12-24）頂層 `basis` 必填、strip 後 1–500 code point 邊界（500 通過、501 / 只有 U+3000 → 400 `field=basis`）、`adjustment.amount` 0 / 1,000,000 / 小數 → 400；過渡：只帶 `adjustment.basis` 時當作 `basis`、兩者並存以頂層為準；`ORDER_MEDIATED` 通知雙方各 1 則且 `outcomeLabel` 依終態、Email 依偏好；作廢 `SUBMITTED` 補款另發 `SUPPLEMENT_VOIDED_BY_ADMIN`（`mandatory`）；`enqueue` 拋例外 → 500 且訂單、行程、payment、待辦、log、通知全部不變；冪等回放回應相同、不重複建立 `ADMIN_ADJUSTMENT` / log / 通知 |
| `AdminOrderQueryIntegrationTest` | PRD-024 AC-2.5；PRD-020 AC-1.4、AC-1.5；PRD-007 AC-2.7（E27 快照，M41） | 可讀範圍：`DISPUTED`、有 OPEN 待辦、只有 RESOLVED 待辦（放寬後仍可讀）→ 200，從未有待辦 → 403；寫入端點 E16 / E29 不因唯讀放寬而可用；回應含快照與 log；（M41）待辦 `RESOLVED` 且 INITIAL `VERIFIED`、O16 後 INITIAL `VOID` 的訂單 E27 `payments[].accountSnapshot` 仍為四欄位 |
| `CompletionIntegrationTest` | PRD-024 AC-2.6；PRD-009 AC-1.1–1.6、AC-2.5–2.8 | E25（O11）/ E26（O13）全部錯誤先後、冪等（同 key 換訂單 → 422）、併發（O11 vs C8、O13 vs C8 視窗邊界，鎖後時間判斷）、說明去空白與 code point 計數；O11 / O13 遇未結束變更 409；錯誤先後（CQ-6）；C8 排除有未結束變更的訂單；O11 通知 SITTER、O12 通知雙方、O13 通知 SITTER（站內必寫、Email 依偏好；回放與重跑不重複） |
| `CompletionBasisIntegrationTest` | PRD-024 AC-2.7；PRD-009 AC-1.6、AC-2.1–2.4、AC-2.6 | C8 / O12：時間點、不看日誌、略過條件、計數 / 失敗隔離 / 重跑 / 403、通知雙方；`DONE` = `completed_at + 24h`、`CLOSED_BY_SYSTEM` = 關閉時間、只有 `SETTLED` 推遲；行程未全結束為 NULL；O13 視窗 `DISPUTE_WINDOW_ENDS_AT` 邊界 |
| `SubscriptionLockedOrderIntegrationTest` | PRD-024 AC-2.8；PRD-020 AC-1.8 | 鎖定保母的發起 / 報價 / 拒絕 / 撤回 / 確認 / 上傳退款 / 申報皆不回 `SUBSCRIPTION_LOCKED`；（2026-12-24）FREE 且訂閱鎖定、停權保母的訂單，ADMIN E16 / E29 皆 200 且結果與 ULTIMATE 相同 |
| `OrderWithdrawIntegrationTest` | PRD-026 AC-1.1–1.5、AC-1.8 | O3 / O6、`expectedStatus`、原因空白存 null、期限後仍可撤回、排程後到略過 |
| `OrderWithdrawConcurrencyIntegrationTest` | PRD-026 AC-1.7 | 撤回 vs 報價、撤回 vs 婉拒；`cancelledBy` 為先到者；訂單列被持有 > 3 秒 → 409 `ORDER_BUSY` + `Retry-After: 1`（AC-1.7 情境 3） |
| `SitterDeclineIntegrationTest` | PRD-027 AC-1.1–1.4、AC-1.6、AC-1.7 | 訂單列被持有 > 3 秒 → 409 `ORDER_BUSY` + `Retry-After: 1`；原因含 U+3000 / U+00A0 的 strip 邊界；原因規則；鎖定 / 額度滿仍可婉拒；期限後仍可、C1 後到略過；`ORDER_REJECTED` 供轉介判斷 |
| `ReviewExpiryCronIntegrationTest` | PRD-027 AC-2.1–2.3 | 候選訂單被另一交易持有 → `SKIP LOCKED` 鎖不到計 `skipped`、下一輪處理；邊界（等於到期時間即處理）；重驗略過計 `skipped`；單筆例外計 `failed` 不影響其他筆；重跑時已取消者不再出現、`processed=0`（PRD-027 AC-2.4 情境 1） |
| `SitterCancelIntegrationTest` | PRD-027 AC-3.1–3.4、AC-3.6、AC-3.7 | 訂單列被持有 > 3 秒 → 409 `ORDER_BUSY` + `Retry-After: 1`；O7 + payment VOID；`PAYMENT_ALREADY_SUBMITTED`；駁回後可取消；期限後仍可、C3 後到略過 |
| `OrderLockServiceTest` | 共用（§3.6.1） | `lock_timeout` 3s → `OrderBusyException`；`SKIP LOCKED` 回空；`MANDATORY` 無交易時拋例外 |
| `OrderLogWriterTest` | 共用（§3.6.3） | 主交易回滾後 log 不存在；`transitions[]` 內容 |
| `OrphanProofSweepIntegrationTest` | 共用（C10） | 只刪無引用、> 24h、非 `PROCESSING` 的物件 |
| `OrderHistoryIntegrationTest` | PRD-009 AC-3.6、AC-3.7 | E3 `tab=HISTORY`：`status` / `month`（終態時間 Asia/Taipei 月）篩選、`terminalAt` 新到舊排序、每批 20 筆分頁、`netPaid` / `lastServiceDate`、空結果；評估中 / 進行中分頁歸屬；E3 / E4 `serverMonth`（注入 `Clock`，台北跨月邊界） |
| `SitterLedgerIntegrationTest` | PRD-009 AC-3.1–3.5、AC-3.8 | E30：收入 = 已收淨額（計算例含 PRD-009 J / K / L）、月份邊界、非終態不計、淨額 0 的 `CANCELLED` 不列但 `COMPLETED` 列、排序、`serverMonth`（注入 `Clock`）、空狀態 `totalIncome = 0` / `orders = []`、`month` 缺漏或格式錯 400、權限 |
| `OrderDetailCompletionHintIntegrationTest` | PRD-009 AC-1.2、AC-1.3、AC-1.8、AC-2.2 | E2 `completionHint` i–v 各一例（含 iii 的 `autoCompleteAt`）、`serverTime` 與 `allowedActions` / `disputeWindowEndsAt` 為同一時間點同次計算（邊界：`serverTime = completed_at + 24h` 剛好轉 iii、`allowedActions` 同時無 `COMPLETE`）、`visits[].careLogSubmitted` |
| `ServicePeriodIntegrationTest`（新，2027-01-01，M41） | PRD-009 AC-1.7、AC-1.8、AC-3.1、AC-3.6、AC-3.7（服務期間部分；`@DisplayName` 以 `PRD-009 AC-x.y` 開頭） | §6.3「服務期間口徑」，E2、E3、E4、E27、E30 **各一組**、每組三案例：(a) 原首日行程經變更（PRD-016 減少，`SETTLED`）`CANCELLED` → `firstServiceDate` = 下一個有效行程日、`lastServiceDate` = 最晚有效行程日（不出現原首日）；(b) 行程全部 `CANCELLED`（O3 撤回 / O10 整筆取消）→ 首末 = BOOKING 首末日，兩欄皆非 null；(c) 反例：O1 行程 D1 ~ D3、變更 `SETTLED` 新增 D4（`source=MODIFICATION`）後 O10 整筆取消 → 首末 = D1 / D3（不是 D4）。E3 用 `tab=ACTIVE`（a）與 `tab=HISTORY`（b、c），E4 用 `tab=ACTIVE`（a）與 `tab=HISTORY`（b、c），E27 以可讀範圍 ADMIN（該單先建待辦）；E30 的 (b)(c) 需已收淨額 > 0（例：O10 有取消費）才會列出。另：E3 / E30 批次版 SQL 數（沿用 `OrderHistoryIntegrationTest.lastServiceDateBatched` 的計數法）分兩種頁面組成各測一次，不得混比：(i) 比較的兩頁（size=1 與 size=2）**都只含有有效行程的訂單** → 兩者條數相等，BOOKING 補查不觸發（E30 與 M41 前現況相同；E3 / E4 比 M41 前少 1 條，因 M41 刪除 `cards` 只為 fallback 的 `findByOrderIdIn`，2027-01-01 實作回寫）；(ii) 比較的兩頁**都含至少一筆無有效行程的訂單**（例：size=1 只含 1 筆缺者、size=2 含 2 筆缺者）→ 兩者條數相等，且恰為 (i) 的條數 + 1（BOOKING 補查 1 條，不隨缺者筆數成長）。E2 / E27 不因 resolver 增加查詢（與 M41 前條數相同）（審查第 8 輪 R8-1） |
| `InternalTestDataIntegrationTest` | 共用（§10.4） | `inspect` 只對測試帳號訂單回應、其他 404；回應含 `order_logs` / 通知 / 待辦 / payment 時間欄 / `completion_basis_at` / `totalAmount`；C1–C10 帶 `orderId` 只處理該訂單、計數只算該訂單、非測試訂單 404；自動觸發跳過測試帳號訂單；`sitter-setup` 重複呼叫覆寫；cleanup 後各表無殘留 |
| `OrderAggregateArchTest` | 共用（§3.6.1 強制）；PRD-001 BR-28；PRD-009 BR-27（M41） | ArchUnit：（2027-01-01，M41 必做，R8-5）`VisitQueryService.effectiveServiceDateRanges` 只能被 `ServicePeriodResolver` 呼叫（`methods().that().haveName("effectiveServiceDateRanges")` 的呼叫端限該類別；SD-FULFILL 自身實作類別與測試碼除外）；訂單聚合 Repository 只被 `application/service/order/**` 依賴；`IdempotencyRecordRepository` 只被共用冪等套件依賴；`VisitCommandService` 寫入方法的呼叫者限制；（2026-12-20）`application.service.order..` 不得依賴 SD-IDENTITY 的門禁 / 熟客名單 Repository 與實體（`GatekeeperRuleRepository`、`GatekeeperRule`、R2 的熟客名單 Repository / 實體），只能經 `application.port.GatekeeperQuery` / `RegularListQuery`；`application.port.transitional..` 除外 |；`ModificationRequest.setAgreedAt` 只能由 `ModificationService` 呼叫、builder `agreedAt(...)` 只能由 `OrderCronItemProcessor` / `ModificationService` 呼叫，並各有反向防空轉檢查（M39，2026-12-27，守 §3.3 `endedReason` 推導不變式）
| `E2eJourneyCleanupIntegrationTest` | 共用（§10.4） | 建好全套訂單資料（含 SYSTEM 變更、`ADMIN_ADJUSTMENT`、待辦、submission、檢核項、日誌與媒體上傳槽位）與跨模組資料後跑 cleanup，斷言不違反 FK、除保留帳號外所有表 0 列（逐表）、收集到的 GCS 物件鍵全部於 commit 後經 `deleteMedia` 刪除 |
| `InternalTestDataErrorFormatIntegrationTest` | 共用（§10.4） | test-data 端點與帶 `orderId` 的排程非 2xx 皆為 §2.6 格式（`code` / `message` / `payload.field` / `traceId`，無框架預設欄位）：403 `FORBIDDEN`、404 `NOT_FOUND`、400 `VALIDATION_FAILED` |
| `LockFreshnessIntegrationTest` | 共用（§3.6.1） | 先載入 `Order`（經 `Visit.order`）再 `lockForTransition`，斷言回傳為鎖後的值；後續語句 55P03 / 40P01 對映 `ORDER_BUSY` 並刪除冪等紀錄 |

共 **54 個測試類別**（2026-12-24 PRD-020 併入新增 `AdminTaskListIntegrationTest`、`MediationConcurrencyIntegrationTest`、`OrderDetailMediationIntegrationTest`；2026-12-27 刪除不存在的 `ModificationQueryIntegrationTest` 列，併入 `ModificationIntegrationTest`，54 → 53；2027-01-01 新增 `ServicePeriodIntegrationTest`，53 → 54，M41）（其中 `OrderLockServiceTest`、`OrderLogWriterTest`、`OrphanProofSweepIntegrationTest`、`OrderAggregateArchTest`、`E2eJourneyCleanupIntegrationTest`、`LockFreshnessIntegrationTest`、`InternalTestDataIntegrationTest`、`InternalTestDataErrorFormatIntegrationTest` 8 個驗證共用機制，不直接對應 AC）。C7 殭屍清理的測試歸 SD-FULFILL `CloseZombieVisitsIntegrationTest`。PRD-009 的 AC 本體在 SD-FULFILL §1.4，後端測試對應見本 SD §1.9。前端互動類 AC（PRD-005 AC-2.4、PRD-006 AC-2.7 畫面部分、PRD-007 AC-2.3 確認框、PRD-016 AC-3.5 畫面、PRD-027 AC-1.2 / AC-1.5）另由 TS-005 / 006 / 007 / 016 / 027 的 E2E 驗證。

- 上表類別名稱可為既有測試類別內同名 `@DisplayName` 的 `@Nested`（例：`PaymentIntegrationTest`、`DisputeAndAdminIntegrationTest`；M41 前既有慣例），類別數計算不變（2027-01-01 實作回寫）。
- **前端元件測試（2027-01-01，PRD-009 AC-1.7、AC-1.8、CQ-18；不計入上列後端類別數；M41）**：`frontend/src/pages/client/OwnerOrderDetail.test.tsx`、`frontend/src/pages/sitter/SitterOrderDetail.test.tsx`（皆補）、`frontend/src/pages/admin/AdminOrderPage.test.tsx`（補）：E2 / E27 `firstServiceDate = "2026-11-21"`、`lastServiceDate = "2026-11-23"` → 各自 `*-service-period` 文字「2026-11-21 ~ 2026-11-23」；同日 → 單一日期；訂單 `CANCELLED` 時仍渲染。`PaymentSection.test.tsx`（補）：E10 CHARGE `VERIFIED` 回應不含 `accountSnapshot` 鍵（主案例，同 R8-3；另選測 `accountSnapshot: null` 防呆，前端型別為選填 `accountSnapshot?:`、不加 `| null`）→ 該 block 內 `payment-account-snapshot` 數量 0（後端契約的前端對照；判斷不在前端）；既有 mock `INITIAL`（`VERIFIED` 且帶 `accountSnapshot`，`PaymentSection.test.tsx:59–72`）與新契約不符，`viewerRole` 為 OWNER / SITTER 的案例改用 `accountSnapshot` 缺值版本，ADMIN 保留。**mock 盤點（R8-4）**：當事人視角（OWNER / SITTER 頁）的 CHARGE `VERIFIED` / `VOID` mock 一律不帶 `accountSnapshot`（刪除該鍵），ADMIN 視角 mock 保留；不會讓現有測試變紅（前端只看非 null），但 mock 必須符合新契約，避免日後依 mock 寫出「`VERIFIED` 仍見快照」的斷言。清單（全 repo `frontend/e2e` 與元件測試盤點，2027-01-01）：`frontend/e2e/payment-dispute.spec.ts:57–63`（`initial` `VERIFIED` 帶 `ACCOUNT`，用於飼主 / 保母頁）；`frontend/e2e/offline-payment.spec.ts` 的 `initial()`（`:123` 預設帶 `ACCOUNT_X`）被覆寫為 `status: 'VERIFIED'` / `VOID` 的呼叫處（`:202`、`:231`、`:500`、`:502`、`:641`、`:680`、`:821`、`:828`、`:899`、`:906`，逐處判斷視角，ADMIN 頁保留）；`frontend/e2e/support/orderFixtures.ts:223` `buildPayment` 預設帶快照（改為覆寫成 `VERIFIED` / `VOID` 時由呼叫端明確移除，或 fixture 依 `status` 預設不帶；擇一，由 `/e2e-write` 決定）；`frontend/src/components/orders/PaymentSection.test.tsx:59–72`（上句）。分工：`PaymentSection.test.tsx` 由 `/dev`（M41 前端）處理；`frontend/e2e/**` 由 `/e2e-write` 處理（PRD-007 §9.1）。
- **前端單元 / 元件測試（2026-12-28，PRD-007 AC-1.2、PRD-020 AC-3.7；不計入上列後端類別數；M40）**：
  - `frontend/src/components/orders/refundAccountHint.test.ts`（新，純函式真值表）：`purpose` ∈ {`MODIFICATION_REFUND`, `ADMIN_ADJUSTMENT`, `INITIAL`, `SUPPLEMENT`} × `status` ∈ {`UNPAID`, `SUBMITTED`, `VERIFIED`, `VOID`} × 角色 ∈ {`SITTER`, `OWNER`, `ADMIN`} 共 48 組逐一比對 §9.2 表：只有 `MODIFICATION_REFUND` × {`UNPAID`, `SUBMITTED`} × `SITTER` 回「退款帳號請與飼主自行聯繫」、× `OWNER` 回「請將退款帳號提供給保母」（4 組），其餘 44 組回 null；另測未知 `purpose` / `status` 回 null。
  - `frontend/src/components/orders/PaymentSection.test.tsx`（新；mock `usePaymentsQuery` / `useSubmissionsQuery`，寫法同 `PublicBookingPage.test.tsx`）：同一份 E10 回應含 `MODIFICATION_REFUND` `UNPAID`、`MODIFICATION_REFUND` `VOID`、`ADMIN_ADJUSTMENT` `VERIFIED`、`INITIAL` `VERIFIED` 四筆，分別以 `viewerRole` = `SITTER` / `OWNER` / `ADMIN` 渲染：`payment-block-{UNPAID 退款}` 內 `payment-refund-account-hint` 數量 SITTER 1（文字為保母句、不含飼主句）、OWNER 1（文字為飼主句、不含保母句）、ADMIN 0；其他三個 block 三種角色皆 0；`filter` 只留一筆時只渲染該 block（協商頁行為）；REFUND block 內 `payment-account-snapshot` 數量 0。
  - `frontend/src/components/orders/modificationDraft.test.ts`（補）：協商頁差額函式 `REJECTED` + `ADMIN_MEDIATED` × `diff` ∈ {−500, +500, 0, 缺值} →「應退款 $ 500（未執行）」/「應補款 $ 500（未執行）」/「無差額」/「—」；`REJECTED` 無 `endedReason`、`SETTLED`、`AWAITING_REFUND` 搭 −500 → 不含「（未執行）」；`diffText` 本身對 −500 仍回「應退款 $ 500」（試算元件不受影響）。
  - `frontend/src/pages/shared/ModificationDetailPage.test.tsx`（補）：E19 `REJECTED` + `ADMIN_MEDIATED`、`diff=-500`、`newTotalAmount=1000`、`netPaid=1500` → `modification-detail-diff` 含「應退款 $ 500（未執行）」「$ 1,000」「$ 1,500」；對照組 (a) `REJECTED` 無 `endedReason`（飼主拒絕）`diff=-500`、(b) `AWAITING_REFUND`（調解前）`diff=-500`、(c) `SETTLED` `diff=-500` → 含「應退款 $ 500」且不含「（未執行）」；E19 `payment` 為 `MODIFICATION_REFUND` `VOID` 時退款區塊 `payment-refund-account-hint` 數量 0（E2 `role` 分別為 OWNER / SITTER）；`UNPAID` 時依 E2 `role` 各顯示對應句（驗證呼叫端確實傳 `detail.role`）。
  - `frontend/src/pages/admin/AdminOrderPage.test.tsx`（補）：E10 含 `MODIFICATION_REFUND` `UNPAID` 與 `VOID` 兩筆 → 兩個 block 內 `payment-refund-account-hint` 皆 0；服務期間（CQ-59）：`firstServiceDate = lastServiceDate` 只顯示一個日期（不含「~」）、不同日顯示「first ~ last」；另 `frontend/src/utils/servicePeriod.test.ts`（新）：同日、不同日、`last` 缺、`first` 缺 →「—」四案例。
  - `OwnerOrderDetail.test.tsx` / `SitterOrderDetail.test.tsx`：不另補（呼叫端只多傳 `detail.role`，由上列 `ModificationDetailPage` 案例與 E2E 覆蓋）。
  - **後端**：無程式變更。`OrderDetailMediationIntegrationTest`（extends `AdminMediationTestBase`）新增**獨立** `@Test`，`@DisplayName` 以 `PRD-020 AC-3.7` 開頭（不併入 AC-3.6 案例，追溯規則要求 AC 對應可辨識的測試）：同時驗兩種變更——M1（減少行程，議定差額 −500，`AWAITING_REFUND`，退款 `SUBMITTED`；E29 帶 `refundDecisions` 該筆 `exported=true`，資料造法同 AC-3.6 案例 `endedReasonO15`，調解時等額補登一筆 `ADMIN_ADJUSTMENT` 500，訂單實際已收淨額由 1500 變 1000，斷言 E19 `netPaid` 仍為 1500（`agreed_net_paid`），以鎖住「E19 讀議定值、不即時加總 payments」）與 MS（純新增，議定差額 +500，補款 `SUBMITTED`，`AWAITING_SUPPLEMENT`）——各自在 E29 調解前、後以 OWNER / SITTER token 呼叫 E19，`newTotalAmount`、`netPaid`、`diff` 前後相同，調解後 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`；鎖住「E29 不改 `agreed_*`」的前提。
- **前端元件測試（2026-12-27，PRD-020 AC-3.6；不計入上列後端類別數；M39）**：`frontend/src/components/orders/OrderSections.test.tsx`（新；`ModificationHistory`：`REJECTED` + `ADMIN_MEDIATED` →「平台調解結束」、`data-tone="neutral"`、`data-ended-reason`、說明元素存在；一般 `REJECTED` →「已拒絕」、`data-tone="danger"`、無說明；列為連結）；`frontend/src/pages/shared/ModificationDetailPage.test.tsx`（新；`modification-detail-status` 兩種情境、`modification-detail-mediated-note` 有 / 無、調解結束無動作按鈕）；`frontend/src/pages/admin/AdminOrderPage.test.tsx`（補；變更紀錄列同上兩種情境；不可點：列元素 `tagName !== 'A'`、無 `role` 屬性、無 `href`、列內 `a[href]` 數量為 0）。
- **前端元件測試（2026-12-24，PRD-020；不計入上列後端類別數）**：`frontend/src/components/admin/AdminNav.test.tsx`（ADMIN 角色渲染 5 個 `admin-nav-*` 與目標路由、OWNER / SITTER 不渲染）；`frontend/src/pages/admin/AdminOrderPage.test.tsx`（`allowedActions` 決定寫入入口；調解確認框預估結果：有 `DONE` → 結案、只有 `PENDING` / `CANCELLED` → 取消；按取消不呼叫 E29；調解結果區塊「無調解退款」）。寫法同下列 `PublicBookingPage.test.tsx`。
- **前端元件測試（2026-12-20，審查 I1；不計入上列後端類別數）**：`frontend/src/pages/client/PublicBookingPage.test.tsx`（vitest + `react-dom/client` + `act`，沿用既有元件測試寫法，專案未安裝 Testing Library；mock API）：(1) E31 回 `required=false`（`exemptReason=SITTER_LISTED`）、E1 回 409 `QUESTIONNAIRE_CHANGED`（payload 含必填 Q1）→ 出現 `public-booking-question-{Q1}`、送出鈕在 Q1 未答時停用；補答後送出的請求 body 含 `answers`，且使用新的 `Idempotency-Key`；(2) E31 回 `required=false`（`exemptReason=NO_ACTIVE_QUESTIONS`）、E1 回 409（保母新增必填題）→ 同 (1)；(3) 收到 409 後未自動重送（E1 只被呼叫 1 次直到使用者再按送出）。另 `SitterOrderDetail` 免填標籤三值與未知值（§9.2）放在 `frontend/src/pages/sitter/SitterOrderDetail.test.tsx`（兩頁 mock 的 `hooks/useOrders` 互相衝突，不併檔）。

- **`DISPUTED` 訂單**：E2 不回 `disputeWindowEndsAt`（只在 `IN_PROGRESS` 且條件成立時回傳），TS 需要爭議視窗時以 `inspect` 的 `completionBasisAt` + 48h 計算。

### 10.4 TS 需要的後端支援

> 全部端點在 `/api/internal/test-data/**`（`X-Internal-Secret`），只接受 `@e2e-journey.test` 帳號（訂單則要求 owner 或 sitter 為該網域，否則 404）；透過各模組 Service 寫入（不直寫他模組表）。提供方屬同一次發布的模組（§8.4.1），未重建模組以過渡方法實作。
> 錯誤回應一律為 SD-GLOBAL-SPEC §2.6 格式（`code`、`message`、`payload`、`traceId`），只用共用碼、不新增錯誤碼：secret 缺漏 / 不符或 provision 非測試網域 → 403 `FORBIDDEN`；`userId` / 訂單 / 行程不存在或非測試帳號 → 404 `NOT_FOUND`；欄位缺漏或不合法（含 `email` 已存在、陣列項目缺 `key`、`tier` 不在方案等級內、寫入違反 DB 約束時 `field=body`）→ 400 `VALIDATION_FAILED`（`payload.field`）。帶 `orderId` 的排程觸發同此格式。`InternalTestDataErrorFormatIntegrationTest` 守護。

| 項目 | 契約 | 提供方 |
|------|------|--------|
| 帳號 provision（擴充） | `POST /provision-account`：`email`、`password`、`displayName`、`roles[]`（`OWNER` / `SITTER` / `ADMIN`；可同時 `OWNER` + `SITTER` 的雙角色帳號，登入後以既有角色切換取得不同 `currentRole` 的 token）、`sitterProfile`（`true` 預設；`false` 建立「有 SITTER 角色但無保母 profile」的帳號）。回應 `userId`。2026-12-10 修訂：**不寫** `profiles.kyc_status`、不建 `kyc_standings` 列（無列 = `UNVERIFIED`，SD-TRUST §6.4）；**不建** `sitter_public_profiles` 列、不寫任何公開顯示名稱（`displayName` 只進帳號名稱 `users.full_name`）→ 新保母天然為 `HIDDEN` 且公開名稱未儲存（SD-SUPPLY §10.2） | SD-IDENTITY（過渡方法） |
| 保母設定（upsert） | `POST /sitter-setup`：同一 `userId` 重複呼叫時**覆寫**請求中出現的欄位，未出現者不變；陣列（`plans[]`、`questions[]` 等）依 `key` 逐項 upsert：已存在的 `key` 只覆寫該項出現的欄位，新 `key` 新建，請求未列出的既有項目不變（停用用 `active=false`，不以省略刪除）。欄位：`tier`、`subscriptionExpiresAt`、`suspended`、`kycStatus`（`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED`）——兩者改呼叫 SD-TRUST `KycTestSupport.setStanding` 寫 `kyc_standings`（不寫 `profiles.kyc_status`、不建 KYC 紀錄、不寫稽核、不發通知）：`suspended=true` → `SUSPENDED`、原因固定「E2E 測試停權」，與 `kycStatus` 同送時以 `suspended` 為準；`suspended=false` 且未帶 `kycStatus` → `VERIFIED`（SD-TRUST §6.4，2026-12-10 修訂）、`profileVisible`（改呼叫 SD-SUPPLY `PublicProfileTestSupport.forceVisibility`：`true` 時公開名稱未儲存者先以 `publicDisplayName` 或帳號名稱 strip 後前 20 字補上（皆空則「測試保母」）再設 `PUBLIC`，不會產生「公開但無名稱」；`false` 設 `HIDDEN`；SD-SUPPLY §10.2，2026-12-10 修訂）、`publicDisplayName`（新選填：直接寫公開顯示名稱，不做敏感詞檢查，測試資料用）、`payoutAccount`（四欄；要清除收款帳號改帶 `clearPayoutAccount: true`）、`plans[]`（`key`、標題、單價、適用寵物、可預約區間、`active`、`defaultTasks`（字串陣列，可含空白或超過上限的字串，供 PRD-028 截斷測試））、`questions[]`（`key`、題型、選項、必填、啟用）、`gatekeeper`（全域黑 / 白名單、各方案黑 / 白名單）、`emailPreferences`（類別 → Email 開 / 關；2026-12-15 起改呼叫 SD-NOTIFY `NotificationTestSupport.setEmailPreferences(userId, map)`：可寫五類（含隱藏類別）；`ACCOUNT_AUTH=false` 或未知類別 → 整筆 rollback、400 `VALIDATION_FAILED` `field=emailPreferences.{類別}`，取代原 DB 約束觸發的 `field=body`，SD-NOTIFY §6.6）、`trustCirclePartnerIds[]`（PRD-010）。回應：`{ "plans": [ { "key", "planId" } ], "questions": [ { "key", "questionId" } ] }`（以請求的 `key` 對應） | SD-SUPPLY / BILLING / TRUST / IDENTITY / NOTIFY 過渡方法 |
| 飼主設定（upsert） | `POST /owner-setup`：`userId`、`pets[]`（`key`、名稱、種類、`deleted`）、`favoriteSitterIds[]`、`favoriteFillerCount`（自動建立占位保母帳號填入我的最愛，用於滿 50 位情境，避免真實 provision 50 位）、`emailPreferences`（規則同 `sitter-setup`，經 `NotificationTestSupport.setEmailPreferences`）。回應：`{ "pets": [ { "key", "petId" } ], "fillerSitterIds": [] }` | SD-CARE / SUPPLY / NOTIFY |
| 唯讀檢查（新） | `GET /orders/{orderId}/inspect`：回 `{ "orderId", "status", "totalAmount", "completionBasisAt", "orderLogs": [ { "actionType", "operatorRole", "operatorUserId", "payload", "createdAt" } ], "notifications": [ SD-NOTIFY §2.4.3 `findByRelatedOrderId` 每列欄位："notificationId", "type", "category", "recipientUserId", "recipientRole", "subjectUserId", "mandatory", "emailStatus", "emailAttempts", "isRead", "linkPath", "createdAt" ], "adminTasks": [ { "taskId", "type", "status", "resolution", "createdAt", "resolvedAt" } ], "payments": [ { "paymentId", "direction", "purpose", "amount", "status", "remindAt", "remindedAt", "escalateAt", "escalatedAt", "verifiedAt", "voidedAt" } ], "fulfill": { ... } }`。`notifications` 經 SD-NOTIFY `NotificationQueryForTest.findByRelatedOrderId`；`fulfill` 區塊經 SD-FULFILL `FulfillTestInspectionQuery.inspect(orderId)`（`visits`、`careLogs`、`media`、`checklistItems`、`uploads`，欄位由 SD-FULFILL §2.3.3、§10.2 定義；`visits[]` 至少含 `visitId`、`serviceDate`、`planId`、`status`，已與 SD-FULFILL 作者對齊）。唯讀、不取鎖；不寫 log。`emailStatus` 值域以 SD-NOTIFY §3.2 定案值為準（2026-12-15）：`PENDING`、`SENT`、`SKIPPED_PREFERENCE`、`SKIPPED_ACCOUNT_CLOSED`、`FAILED`、`SUPPRESSED_TEST`；`NOT_APPLICABLE` 在 SD-NOTIFY contract 遷移後消失 | SD-ORDER（掛點）、SD-NOTIFY、SD-FULFILL |
| 時間平移 | `POST /orders/{orderId}/shift-time`：`target` = `REVIEW_EXPIRES_AT` / `PAYMENT_DUE_AT` / `ESCALATE_AT` / `REMIND_AT` / `MODIFICATION_EXPIRES_AT` / `SUBMISSION_AT` / `COMPLETION_BASIS_AT`；`paymentId`（`PAYMENT_DUE_AT` / `ESCALATE_AT` / `REMIND_AT` 必填）、`submissionId`（`SUBMISSION_AT` 必填）、`modificationId`（`MODIFICATION_EXPIRES_AT` 必填）；`minutes`（負值 = 提前）。取訂單鎖；寫 `order_logs` `TEST_TIME_SHIFTED`（不列入 §3.6.3 業務 action） | SD-ORDER |
| 行程狀態造資料 / 行程時間平移 | 見 SD-FULFILL FT1（`force-status`）、FT2（`shift-time`）（§6.3） | SD-FULFILL（同發布） |
| 排程觸發 | 直接呼叫 C1–C10（帶 `X-Internal-Secret`），以 `?orderId=` 只處理測試訂單（§6.3）；C11、FC1、FC2 同規則 | SD-ORDER / SD-NOTIFY / SD-FULFILL |
| Cleanup 擴充 | `E2eJourneyDataCleanupService` 分三段：(1) 唯讀收集要刪的 GCS 物件鍵（`payment_submissions.proof_object_key`、`service_report_media.object_key`、`care_log_media_uploads.object_key`；跨模組另含 KYC 證件 / 自拍（2026-12-10 起由 SD-TRUST `KycTestSupport.purgeForUsers` 收集與刪除，見下列）、毛孩頭像、保母頭像（2026-12-10 起由 SD-SUPPLY `PublicProfileTestSupport.cleanup` 刪公開 bucket `avatars/{sitterId}/` 整個前綴，不再讀 `profiles.avatar_url`）、照護媒體庫 `care_media.media_url`），經 `MediaStorageService.deleteMedia`；(2) 單一 DB 交易依 FK 順序硬刪除：`payment_submissions` → `admin_tasks`（參照 payments）→ `payments`（先刪帶 `source_payment_id` 的列）→ `service_report_media` → `care_log_media_uploads` → `visit_service_reports` → `visit_checklist_items` → `visits`（日誌段順序依 SD-FULFILL §10.2）→ `order_item_pets` → `order_items` → `modification_requests`（先刪 `initiated_by=SYSTEM` 的列）→ `order_answers` → `order_plan_snapshots` → `order_snapshots` → `order_logs` → `referral_logs` → `notifications`（`related_order_id` 屬測試訂單者，含寄給非測試帳號的通知；無 FK）→ `orders` → `idempotency_records`（`user_id`）；(3) commit 後在交易外逐一刪除 (1) 的 GCS 物件，失敗只記 log（測試資料殘檔不影響功能）。以上 DB 刪除全部必須在現有的 `service_plans`、`pets` 刪除步驟**之前**（`order_items`、`order_item_pets`、`order_plan_snapshots` 以 FK 參照這兩張表）。新增任何參照訂單的表時必須同步加入；`E2eJourneyCleanupIntegrationTest` 守護 | SD-ORDER |
| Cleanup 跨模組範圍 | `cleanup-e2e-journeys` 依序呼叫各模組提供的清除方法（皆以 `@e2e-journey.test` 帳號為範圍、硬刪除）：SD-SUPPLY（方案、方案門禁、問卷題目、我的最愛、收款帳號與其稽核紀錄、公開檔案；2026-12-10 起公開檔案部分為 `PublicProfileTestSupport.cleanup(sitterIds, testAdminIds)`：同一 DB 交易依序刪 `sitter_profile_tags` / `sitter_profile_service_areas` → `sitter_public_profiles` → 測試 ADMIN 建立的 `forbidden_keyword_audits` → `forbidden_keywords`（append-only 稽核以專用 JdbcTemplate 刪，只限 cleanup），commit 後交易外刪 GCS `avatars/{sitterId}/` 前綴，SD-SUPPLY §10.2）、SD-IDENTITY（全域門禁名單、熟客名單（保母登錄）項目（§8.5 R2 起）、帳號、角色、refresh token、密碼重設 token、WebAuthn 憑證與挑戰、未完成註冊的 OTP（以 email 網域比對）、操作紀錄 `log_user_action`）、SD-TRUST（KYC、信任圈；2026-12-10 起 KYC 部分為 `KycTestSupport.purgeForUsers`：唯讀收集 `kyc_records` 物件鍵 → 交易內依序硬刪 `kyc_audit_logs` → `kyc_standings` → `kyc_records`（原生 SQL 繞過 append-only Repository）→ commit 後交易外刪物件並以 `kyc/{sitterId}/` 前綴補刪孤兒；同交易把非測試保母列上指向測試帳號的 `kyc_records.reviewed_by`、`kyc_standings.suspended_by` 設 NULL，若有指向測試帳號的非測試保母 `kyc_audit_logs` 列則該測試帳號跳過刪除並記 ERROR，SD-TRUST §6.4）、SD-NOTIFY（通知、通知偏好、Email 投遞紀錄；2026-12-15 起為 `NotificationTestSupport.purgeForUsers(userIds)`：同一交易刪 `notifications`（`user_id` 或 `subject_user_id` 屬測試帳號）與 `notification_preferences`，SD-NOTIFY §6.6）、SD-CARE（毛孩、毛孩編輯紀錄、照護記事與模板、照護媒體庫、舊照護操作紀錄 `care_logs`（`ON DELETE SET NULL`，須明刪）、舊冪等表 `idempotency_keys`）、SD-BILLING（訂閱）。順序：訂單（上一列）→ 我的最愛 / 信任圈 / 通知 → 方案與題目 → 毛孩 → KYC 與公開檔案 / 敏感詞（皆 FK 到 `users`，必須在刪 `profiles` / `users` **之前**）→ 帳號。各模組未重建前由 `E2eJourneyDataCleanupService` 以過渡 SQL 執行並在 §8.4 M25 登記 | 各模組提供清除方法 |
| Cleanup 跨模組直接刪表（2026-12-24，跨 SD Z6） | 現況 `E2eJourneyDataCleanupService` 直接 `DELETE FROM favorite_sitters / referral_logs / trust_relationships`；擁有權已移至 SD-SUPPLY / SD-TRUST，待其提供 `FavoriteTestSupport.cleanup`、`TrustTestSupport.cleanup`（SD-SUPPLY §2.6 F-8、SD-TRUST §2.6 P10-9）後改呼叫，屆時刪除直接 SQL | SD-SUPPLY / SD-TRUST（下一輪） |
| 熟客名單（保母登錄）造資料（2026-12-20，審查 S3） | 一律以保母 token 呼叫 SD-IDENTITY 的熟客名單 API 建立（R2 起，§8.5），`sitter-setup` **不新增**名單參數；`provision-account` 的 `email` 必須經與 PRD-000 相同的正規化函式（PRD-005 AC-3.7 情境 1「加入時未註冊、之後以不同大小寫註冊」依賴此點） | SD-IDENTITY（名單 API）、本 SD（`provision-account`） |
| `TestDataCleanupService`（soft delete） | 不再處理訂單相關表（訂單已無 `is_deleted`）；改呼叫上列硬刪除邏輯的同一份清單；刪除 `OrderRepository.softDeleteByPartyEmails` | SD-ORDER |

---

## 11. 技術決策

### 11.1 抽樣缺陷（`reports/rereview/00-sample-SD-007.md`）的避開方式

| 缺陷 | 新設計怎麼避開 | 捨棄方案與理由 |
|------|--------------|---------------|
| #1 AES 金鑰有 repo 內預設值、正式站未注入 | `APP_CRYPTO_KEY` 移除預設值，缺值啟動失敗；`deploy.yml` 以 Secret Manager 注入、測試金鑰只放 test resources（§8.3 D1）；**既有以公開預設金鑰加密的 `profiles.bank_account_info` 在遷移中清空**，測試保母重設（CQ-20 已決）；快照與即時帳號同一金鑰管理，密文帶 `payee_account_key_version` 供日後輪替 | 保留預設值但正式站覆寫：只要漏設一次就以公開金鑰加密，且無從察覺 |
| #2 `order_logs` 用 `REQUIRES_NEW`，主交易失敗仍留下假紀錄 | `OrderLogWriter` 傳播 `MANDATORY`，與狀態變更同交易；整合測試驗證回滾後無 log；`VisitReportService` 等舊呼叫點同發布改寫、`AuditLogService.writeOrderLog` 刪除（§8.4 M3、M4） | 交易後補寫（AFTER_COMMIT）：commit 與寫 log 之間崩潰會漏稽核 |
| #3 同一請求佔 2 條連線 | 每請求同一時間 1 條：不用 `REQUIRES_NEW`；冪等三段為依序的短交易；排程協調者不開交易、逐筆另起交易；我的最愛由協調者在 commit 後呼叫，不用 `AFTER_COMMIT` listener | 調大 Hikari pool：Supabase Transaction Pooler 連線數有限，且掩蓋設計問題 |
| #4 GCS 上傳在 DB 交易內 | 三段式第 2 段：上傳在交易外、先於交易 B；失敗刪物件 + C10 兜底 | 交易內上傳：上傳期間佔連線、持有訂單鎖，其他當事人被 `ORDER_BUSY` |
| #5 冪等回 409 而非回放；先查再寫有競態 | `idempotency_records` 存 hash 與回應，同 key 同內容回放；認領用 `INSERT ... ON CONFLICT`；處理中 `locked_until` 30 秒可接手；`claim_token` 讓被接手的原請求無法完成、刪紀錄或刪物件 | 只存 key 回 409：網路重試的客戶端看到錯誤 |
| #6 verify / reject 不加鎖、各 Service 鎖策略不一 | 單一入口 `OrderLockService`，所有改訂單 / payment / 變更 / 行程的操作（含 SD-FULFILL）都經它；鎖後 refresh 與「先鎖 orders」的鎖順序規則；`OrderAggregateArchTest` 強制；`VisitReportService` 繞過鎖的路徑同發布改寫（§8.4 M1）；`orders` 等實體保留 `@Version` 防線 | 各 Service 自行 `findByIdForUpdate`：容易漏鎖、鎖子列而非父列會讓跨實體轉移互相看不到 |
| #12 無錯誤碼表與 AC 對應表、貼實作程式碼 | §1 列 156 條 AC（2026-12-24 併入 PRD-020 後 177 條，2026-12-27 加 PRD-020 AC-3.6 後 178 條，2026-12-28 加 PRD-020 AC-3.7 後 179 條）；§6.5 錯誤碼總表 38 項；§3 / §6.3 每個轉移與端點列錯誤碼與例外類別；全文不貼 Entity / Converter / Listener | — |
| #13 一份 SD 混付款憑證、收款帳號設定、訂單詳情端點 | 收款帳號設定歸 SD-SUPPLY（PRD-025），本 SD 只依賴 `PayoutAccountQuery`；訂單詳情是訂單聚合的一部分，與付款同屬本 SD | — |

### 11.2 使用者決策（2026-11-22 全部採用建議）

| # | 決策 | 選擇（已採用） | 捨棄方案與理由 |
|---|------|--------------|---------------|
| 1 | 冪等表 | 新表 `idempotency_records`，機制與表擁有權移到 SD-GLOBAL-SPEC §2.4（共用套件、`@Idempotent` 宣告，SD-FULFILL CQ-2）；舊 `idempotency_keys` 保留給 KYC、照護記事 / 媒體，待各 SD 改寫後移除（照護日誌隨 SD-FULFILL 改用新表） | 原地改 `idempotency_keys` 的 PK 與欄位：牽動 4 個未重建模組，舊程式以 `(key, user_id)` 查詢可能查到多列 |
| 2 | 部署與舊 API 路徑 | 遷移一支到位（破壞性）；不保留 `/booking`、`/payment-proof`、`/modify`、`/admin-resolve` 等舊路徑；後端與前端連續部署，接受短暫空窗 | 雙階段 expand / contract 或保留舊路徑轉接：未上線、交易資料全清，舊狀態機（`PAID`、`MODIFYING`）語意已不存在，轉接層等於重寫一次舊邏輯 |
| 3 | `visits` 新欄位的遷移歸屬 | 同一支 `V20261122_01`，但 `visits` 與日誌表的 DDL 只寫在 SD-FULFILL §5.1 第 13–16 段；本 SD §5.1.1 第 13 段改為指向（SD-FULFILL CQ-3） | 等 SD-FULFILL 完成再加：O1、C7、變更計價都要 `service_date` / `order_item_id`，無法先行實作 |
| 4 | SD-NOTIFY outbox 的先後 | `NotificationService.enqueue()`（`MANDATORY`）與 `notifications` 的 Email 投遞欄位隨 SD-ORDER 同一次發布交付（SD-NOTIFY 先寫這一小段設計） | 過渡期沿用現行 `createNotification` + AFTER_COMMIT 寄信：Email 失敗無補送，違反各 PRD「Resend 失敗由排程重試 5 次」的 AC |
| 5 | 方案判斷位置 | `PlanPolicy`（讀 SD-BILLING 即時等級）由 Service 在判斷順序第 13 步呼叫；不使用 `@RequirePlan`。**此為對 SD-GLOBAL-SPEC §3.1 的刻意偏離；SD-ORDER 核准後由主流程回寫 GLOBAL §3.1**（本 SD 不改 GLOBAL） | `@RequirePlan` 在 Controller 進入前攔截，會讓 403 `PLAN_REQUIRED` 早於 404 / 409 / 422，違反 baseline §3.7；且報價只有「帶調整」時才需 PRO、變更計價在鎖定時改依 FREE，屬條件式判斷 |

### 11.3 SD-ORDER 核准後由主流程回寫 SD-GLOBAL-SPEC 的項目（本 SD 不改 GLOBAL）

| GLOBAL 段落 | 回寫內容 |
|------------|---------|
| §2.3 併發控制 | 改為 baseline §3.6 版本：鎖父訂單 `FOR NO KEY UPDATE` + `lock_timeout 3s`、先鎖 orders 的鎖順序、`@Version` 衝突回 `ORDER_BUSY`、55P03 / 40P01 → `ORDER_BUSY` |
| §3.1 SaaS Gating | 條件式 / 需依判斷順序的方案檢查改由 Service 呼叫 `PlanPolicy`（技術決策 5） |
| §3.4 身分與歸屬 | 歸屬不符可拋模組例外對映 403 `FORBIDDEN`；`@PreAuthorize` 拒絕 → `ROLE_MISMATCH`；混合角色端點的 G4a（當事人錯角色 → `ROLE_MISMATCH`，CQ-40）；`authenticationEntryPoint` → 401 `UNAUTHENTICATED` |
| §4.1 GCS | `payment-proofs/{日期}/{orderId}/{paymentId}/{recordId}` 路徑、不再寫 `refund-proofs/`；runner SA 權限 |
| §4.2 快照 | 快照時點為報價時，單價存 `order_plan_snapshots`、媒體額度存 `order_snapshots` |
| §2.6 錯誤回應與例外對映 | **已寫入（2026-11-22）**：格式、全域 / 模組 advice 分工、23505 才可對映 409、其餘 500、`accept-float-as-int=false`、DTO 不掛 `@Valid` 的時機規則 |
| §2.5 實體基底 | **已寫入（2026-11-22）**：`AuditedEntity` / `VersionedEntity`、不做軟刪除、建立者由 Service 明確寫入、系統建立資料不由 `RequestAuditorAware` 填 `created_by` |
| §2.4 冪等 | **已寫入（2026-11-22）**：共用套件、`@Idempotent`、表擁有權、三段式、`claim_token`、body caching filter 辨識方式與 JSON 正規化 |
| 新增「排程候選唯讀 JOIN」 | 排程候選查詢可唯讀 JOIN 他模組的表（CQ-22），寫入仍走擁有者 Service |

### 11.4 其他技術決策

| 決策 | 選擇 | 捨棄方案與理由 |
|------|------|---------------|
| 清空方式 | `TRUNCATE` 明列所有表、不加 `CASCADE` | `TRUNCATE orders CASCADE`：會靜默清掉任何新增的 FK 參照表 |
| 調解結果的資料來源（2026-12-24，PRD-020 §4.6） | E2 / E27 `mediation` 由既有資料組成：`order_logs` 的 `ORDER_MEDIATED`（`outcome`、`basis`）+ `orders.completed_at` / `cancelled_at`（`mediatedAt`，§6.3 E2；不取 log `created_at`）+ `payments` 的 `ADMIN_ADJUSTMENT`；不新增欄位、不需遷移 | 在 `orders` 新增 `mediated_at` / `mediation_basis`：需新遷移與回填、與 log 重複存一份；log 為 append-only、與轉移同交易寫入，已是唯一可信來源。代價：E2 多 1 次以 `ix_order_logs_action` 為索引的單列查詢 |
| E28 `RESOLVED` 分頁的索引（2026-12-24） | 不新增索引；`RESOLVED` 依 `created_at` 排序走全表排序 | 新增 `ix_admin_tasks_resolved_list (created_at) WHERE status = 'RESOLVED'`：`admin_tasks` 只在付款逾時升級與爭議時產生，MVP 量級（推測：數百列內）排序成本可忽略；量級超過約 1 萬列時再以新遷移補索引 |
| E29 依據欄位（2026-12-24，PRD-020 BR-9） | 頂層 `basis` 必填；`adjustment` 只留 `amount`；過渡期接受 `adjustment.basis` 當作 `basis`（M35 / M36） | 不留過渡：舊前端在滾動部署空窗期所有含調解金額的送出都 400；ADMIN 操作量小，但無代價可避免 |
| 鎖 SQL | native `SET LOCAL lock_timeout` + `FOR NO KEY UPDATE`；SQLSTATE 55P03 / 40P01 → `ORDER_BUSY` | JPA `PESSIMISTIC_WRITE`：產生的鎖模式依 dialect 版本而異，可能變成 `FOR UPDATE`，與子表 FK 的 `FOR KEY SHARE` 互斥 |
| `@Version` 衝突 | 409 `ORDER_BUSY` + `Retry-After: 1`（baseline §3.7，CQ-2 已決） | 409 `ORDER_STATE_CONFLICT`：防線觸發時狀態未必改變，回狀態錯誤會誤導前端 |
| 角色不符與非當事人分開對映 | `@PreAuthorize` 拒絕（`AuthorizationDeniedException`）→ `ROLE_MISMATCH`；歸屬不符由 Service 拋 `OrderException(FORBIDDEN)` | 兩者都用 `AccessDeniedException`：`GlobalExceptionHandler` 無法分辨，PRD 的 AC 要求兩種碼 |
| 欄位驗證時點 | DTO 不掛 `@Valid`，`OrderRequestValidator` 在第 6 步驗證；`Idempotency-Key` header 非必填宣告 | Bean Validation：在進入方法前回 400，早於 404 / 403，違反判斷順序（PRD-005 AC-2.5 情境 4 會失敗） |
| 錯誤回應格式 | `{ code, message, payload, traceId, timestamp }`，全域採用（CQ-42 已決）；訂單專屬對映放獨立 advice | 沿用現有 `{ error, message }`：沒有 payload 欄位，`currentStatus`、`deadline` 等共通欄位無處可放 |
| 金額欄型別 | DTO 用 `BigDecimal` + validator 判整數；全域 `accept-float-as-int=false` | `int` / `Integer`：Jackson 預設把 `100.5` 截成 100，PRD-006 AC-3.3 會誤過 |
| 冪等 body 讀取 | `IdempotencyBodyCachingFilter` 先讀成 byte[]（≤ 64 KB）再包可重讀 wrapper；JSON 正規化（key 排序、緊湊格式） | `ContentCachingRequestWrapper`：讀過才快取，攔截器讀完後 `@RequestBody` 拿到空串流 |
| 冪等接手保護 | `claim_token`，所有完成 / 失敗寫入比對 token | 只比對 `status='PROCESSING'`：接手只改 `locked_until`，原請求仍能完成或刪紀錄，E11 會刪掉已提交 submission 的物件 |
| C7 候選 | SD-FULFILL 唯讀 JOIN `orders` 過濾狀態（排程候選的表擁有權例外，CQ-22 已決） | 先取行程再由本 SD 過濾：`PENDING_PAYMENT` 長期滯留的單會佔滿 `LIMIT 200`，真正的殭屍單排不到 |
| 收款帳號快照儲存 | 四欄 JSON 整體以 AES-256-GCM 加密成單一欄 `payee_account_snapshot` | 四欄各自加密：可能分次讀寫組出不一致的帳號（PRD-025 BR-12），且欄位多一倍 |
| 快照密文綁定所在列（2026-11-22，NFR-003 U-8、CQ-48） | AES-GCM AAD = UTF-8 字串 `payments:{payments.id}:payee_account_snapshot`；加密與解密都帶同一 AAD | 不帶 AAD：有 DB 寫入權者可把 A 列密文複製到 B 列（例：把自己的收款帳號換到他人的 payment），解密照樣成功；AAD 放 `order_id`：同一訂單多筆 payment 之間仍可互搬 |
| 同時 `PENDING` 上限的併發（2026-11-22，NFR-003 CQ-43） | 不加鎖，單純計數 | advisory lock（飼主 + 保母）：可保證不超過，但與已定案的「同人多裝置自我併發不處理」衝突，使用者 2026-11-22 決定不加；鎖保母或訂單列：等同容量鎖 |
| 報價單價快照 | 新表 `order_plan_snapshots`（每訂單每方案一列）；`order_snapshots` 只留訂單層媒體額度 | 沿用 `order_snapshots.snapshot_unit_price` 單一欄：多方案訂單無法表示 |
| 預約群組與變更新增 | 同一張 `order_items`（`source = BOOKING / MODIFICATION`），行程以 `order_item_id` 回指，毛孩綁定一律在 `order_item_pets` | 變更新增的毛孩綁定掛在行程上：評估頁與變更計價要合併兩種來源 |
| 變更內容儲存 | `requested_content` / `quoted_content` JSONB；減少目標於鎖內以 SD-FULFILL 行程狀態驗證 | 子表 `modification_request_visits`：內容只在協商期間讀寫、無獨立查詢需求，子表只增加 join 與 flush 順序問題 |
| 稽核粒度 | 一個操作一列，附帶轉移列在 `transitions[]`；O10 一律另寫一列、C7 觸發的 O9 另寫一列 | 每個實體轉移一列：一次同意變更會產生 5–8 列，ADMIN 判讀困難；PRD-026 / PRD-007 AC 也以「一筆紀錄」驗收 |
| 付款提醒時點 | O2 建立 payment 時預先算 `remind_at`（報價時已過提醒點則 NULL），C2 只比對 `remind_at` | C2 每次 join 訂單首日即時計算：查詢無法用部分索引；`remind_at` 是排程時點而非「已提醒」標記，不違反 PRD-006 BR-11 |
| 月額度計數 | 由 `orders.confirmed_at` 即時計數（Asia/Taipei 自然月） | `subscriptions.monthly_order_count` 計數器：需要跨訂單鎖、月初歸零排程，且取消不返還的語意靠 `confirmed_at` 保留就自然成立 |
| `completion_basis_at` | 儲存欄位，行程未全部結束時為 NULL（§3.1.3） | 查詢時即時計算：C8 無法用索引，且 O13 視窗判斷要重複同一段計算 |
| 時間來源 | 注入 `Clock`，所有 `now` 由 `OffsetDateTime.now(clock)` 取得；排程以 `:now` 參數查詢 | `LocalDateTime.now()` / DB `now()`：時區錯誤、整合測試無法注入時間 |
| 憑證物件鍵 | `payment-proofs/{UTC 日期}/{orderId}/{paymentId}/{idempotencyRecordId}.{ext}`；CHARGE / REFUND 共用前綴 | 舊 `payment-proofs/{date}/{orderId}_{uuid}` + `refund-proofs/`：重試會重複上傳；兩個前綴讓 lifecycle 排除與孤兒掃描都要寫兩次 |
| 檔案格式驗證 | 檔頭 magic bytes | 信任 multipart `Content-Type`：可被任意偽造 |
| ADMIN 讀取端點 | 付款 / 變更讀取端點（E10、E12、E13、E18、E19）同時允許 ADMIN，以 `AdminOrderAccessPolicy` 限制範圍；寫入端點 ADMIN 一律 `ROLE_MISMATCH` | 另開一套 `/api/admin/...` 讀取端點：重複 DTO 與授權邏輯 |
| 排程協調 | 協調者不開交易，逐筆呼叫另一 bean 的 `REQUIRED` 交易方法 | 協調者開交易再對每筆 `REQUIRES_NEW`：同時佔 2 條連線（抽樣缺陷 #3） |
| 冪等回放查詢位置 | `IdempotencyInterceptor`（handler mapping 之後、method security 之前） | 放在 Service：`@PreAuthorize` 已先擋，違反「回放先於 `ROLE_MISMATCH`」 |
| 可預約狀態不揭露 | E31 以單一值 `PAUSED` 表示月額度已滿 / 訂閱鎖定 / 停權 | 分開回傳：前端拿得到保母的訂閱與額度狀況，違反 PRD-005 BR-23 |
| Hikari | 設計保證每請求 1 條連線；prod `maximum-pool-size: 3` 不變，明寫 `minimum-idle: 1`、`connection-timeout: 5000`（§8.3 D8） | 維持繼承的 `minimum-idle: 2`、timeout 30s：pool 滿時請求排隊 30 秒才失敗 |
| 遷移鎖等待 | 遷移第一行 `SET LOCAL lock_timeout = '10s'`；失敗只能 forward fix | 不設：舊 revision 持有交易時 `TRUNCATE` / `ALTER` 無限等待，啟動逾時 |
| 訂單軟刪除 | DROP `orders.is_deleted`、`modification_requests.is_deleted` | 保留恆為 false：語意不明，舊查詢的過濾條件會被誤以為有效 |
| 發布範圍 | ORDER + FULFILL 同一次發布，未重建模組的呼叫點同次改寫（CQ-21 已決，§8.4） | 本 SD 先行實作 FULFILL 介面的最小版：等於先寫一份 SD-FULFILL 再被重寫 |
| 調解結束變更的判斷來源（2026-12-27，PRD-020 BR-19） | `status = REJECTED` 且 `agreed_at IS NOT NULL`，以 `ModificationRequest` 衍生方法單一來源（§3.3「`endedReason` 推導」） | (a) 讀 `order_logs` 找該變更 `AWAITING_* → REJECTED` 的 transition：E18 / E27 每筆都要查 JSONB payload，不是 N+1 就是一支專用批次查詢，且把讀取規則綁在 log payload 結構上（payload 是稽核格式，不是查詢契約）；(b) 新增 `ended_reason` 欄位：使用者已決定不加欄位 / 遷移，且現有狀態與欄位已足以唯一判斷；(c) `REJECTED` 且 `ended_at` 等於訂單 `completed_at` / `cancelled_at`：依賴兩個時間值相等，`Clock` 取值時點一改就壞；(d) 再加 `OR initiated_by = SYSTEM`：SYSTEM 列本來就有 `agreed_at`，條件冗餘 |
| `endedReason` 非調解時的序列化（2026-12-27，PRD-020 CQ-18） | null 不輸出（沿用 §6.1 全域 `default-property-inclusion: non-null`） | 一律輸出 `"endedReason": null`：需對單一欄位加 `@JsonInclude(ALWAYS)`，與全站「缺欄位 = null」慣例不一致，前端型別也要特例 |
| 「非紅字拒絕樣式」的可觀察方式與 testid（2026-12-27，PRD-020 CQ-15） | `StatusChip` 一律輸出 `data-tone=<tone>`，調解結束由通用 `dataAttrs` 另輸出 `data-ended-reason="ADMIN_MEDIATED"`；E2E 斷言兩個屬性，不斷言顏色（§9.2）。歷史列子元素 testid 用 `modification-history-status-{modificationId}`、`modification-history-mediated-note-{modificationId}`，不以列 testid 為前綴（審查第 5 輪 R5-B1：PRD 建議名 `modification-history-item-{id}-*` 會讓現有前綴選擇器的列計數加倍）；`StatusChip` 不加 `endedReason` 專屬 prop（R5-5：通用元件不帶領域欄位） | (a) 只用 `data-ended-reason`（PRD 建議）：只能證明前端收到欄位，無法證明色調映射改了——`statusTone.ts` 漏改時仍會紅字而測試綠燈；(b) 斷言 computed `color` / `background-color`：綁死色碼，調色盤一改就全紅，且 neutral / danger 色碼屬設計系統細節（SD-FRONTEND-SPEC §6.5） |
| 變更金額試算的端點形態（2026-11-22，使用者決定新增試算） | 兩支唯讀端點 E32（對應 E17）/ E33（對應 E20），與送出端點共用 `ModificationEvaluator` 檢查序列與 `ModificationPlanner.price` | (a) E17 / E20 加 `?dryRun=true`：`@Idempotent` 攔截器會要求並認領 key、走 G7 / L，唯讀與寫入混在同一 handler，漏一個分支就會寫入或發通知；(b) 單一試算端點、`modificationId` 放 body：body UUID 在 G6 才驗證，但變更不屬訂單的 404 屬 G4，違反判斷順序；(c) 前端自行加總（現況）：與伺服器公式（每日次數、方案快照、鎖定依 FREE、已收淨額）會分歧，使用者已否決 |
| 試算端點不取訂單鎖 | 唯讀交易、不鎖；送出端點鎖內重驗重算為準 | 取訂單鎖：精靈反覆呼叫會與真正寫入搶 `lock_timeout` 3 秒，送出端點更容易 `ORDER_BUSY`，且結果在放鎖後立即可能過時，鎖不帶來正確性；`REPEATABLE READ` 唯讀交易：可得一致快照，但結果本來就只是顯示用，多一個隔離等級設定不值得 |
| 試算端點的文字欄位（使用者 2026-11-22 決定，§12 CQ-51） | OWNER 呼叫 E32（飼主改單）時 `reason` 不驗證、不回傳；SITTER 呼叫 E32 / E33 時 `reason`、`adjustmentReason` 與送出端點同樣驗證（保母表單原因與金額同畫面填寫）；其餘欄位所有角色皆與送出端點錯誤完全相同 | 全部不驗證；或全部驗證（飼主得先填原因才看到金額） |
| 熟客名單免填的上線閘門（已決（使用者 2026-12-20）） | 過渡 bean：`TransitionalRegularListQuery` 恆 false，SD-IDENTITY 以正式實作取代（刪除過渡類別）；生效點 = SD-IDENTITY 正式實作部署（§2.4.2、§8.5） | (a) 設定開關 `app.regular-list.enabled`（同時控制 SD-IDENTITY API 404 與本 SD 查詢）：開關切換在 prod 屬 Cloud Run 環境變數變更，須另經使用者同意，且留下開 / 關兩條路徑的測試矩陣與上線後的死碼；(b) 過渡期讀 `gatekeeper_rules` 的 `NO_QUESTIONNAIRE` 列當名單：讓免填在 BR-30 前提前生效，違反 PRD-001 BR-30 / CQ-27，且該表即將改存 Email（BR-31） |
| `RegularListQuery` 參數（2026-12-20） | 傳 `ownerUserId`，由 SD-IDENTITY 取帳號當下 Email、正規化、比對 | 本 SD 先查 Email 再傳 Email：Email 正規化與「帳號已註銷視為不在名單」的規則會散落兩個模組（PRD-001 BR-14、BR-28 要求共用同一正規化），且本 SD 需多一個查詢 |
| `ck_orders_questionnaire` 擴張方式（2026-12-20） | 同名 `DROP` + `ADD` 於同一 `ALTER TABLE`、單一交易、`lock_timeout 10s`（§5.1.1b） | (a) 新名 `ADD ... NOT VALID` + 另一交易 `VALIDATE` 再刪舊約束：為大表設計，`orders` 未上線列數極少，多一支遷移與約束改名的成本不值得；(b) 改成免填原因 lookup table + FK：只有三值、由程式列舉控制，增加 JOIN 與遷移成本 |
| 熟客名單免填的發布拆分（已決（使用者 2026-12-20）） | R1（本 SD 休眠修改）先於 R2（SD-IDENTITY 熟客名單）至少一次部署（§8.5） | R1 與 R2 同一次部署：符合 BR-30，但 Cloud Run 切流量期間舊 revision（`QuestionnaireExemptReason` 不含 `SITTER_LISTED`）讀到新寫入的 `SITTER_LISTED` 會 500，且 R2 出問題時無法退回到「認得新值」的版本 |
| 退款帳號提示的檢視者角色來源（2026-12-28，M40；已決（使用者 2026-12-28 採建議）） | `PaymentSection` 新增**必填** prop `viewerRole`；飼主 / 保母訂單詳情與協商頁傳該頁 E2 回應的 `role`（後端依 token 與訂單當事人計算），ADMIN 頁傳 `ADMIN`（E27 只對 ADMIN token 成功）；判斷抽成純函式供真值表測試；不改 API | (a) 元件內讀 `RoleContext.currentRole`：來自 localStorage 與 demo 角色切換，可能與當下 token 不一致（多分頁切角色），且讓共用元件依賴全域狀態、難測；(b) E10 回傳 `viewerRole` 或 `refundAccountHint`：要改 API、openapi 與後端測試，換來的資訊前端已有（E2 `role`），違反「優先不改 API」；(c) 以 E10 `allowedActions` 推斷（含 `UPLOAD` → 付款方、含 `VERIFY` → 收款方）：`SUBMITTED` 時保母無動作、`UNPAID` 時飼主無動作，推不出角色；(d) 選填 prop 預設不顯示：漏傳的呼叫端會靜默不顯示文案，必填讓編譯期擋下 |
| 協商頁差額加註的實作位置（2026-12-28，M40） | `modificationDraft.ts` 新增協商頁專用函式（組合 `diffText` 與 `isMediatedModification`），只有 `ModificationDetailPage` 呼叫；「（未執行）」常數放 `statusLabels.ts` 與其他調解結束文案同處 | (a) 直接改 `diffText` 加參數：`ModificationPreviewAmounts`（試算）也用 `diffText`，加選填參數易被誤傳，PRD-020 CQ-21 限協商頁；(b) 後端 E19 回 `diffLabel` 或 `diffExecuted`：PRD-020 BR-19 明定 API 不加欄位 |
| 協商頁金額卡是否補 `modification-detail-new-total` / `modification-detail-net-paid`（2026-12-28，PRD-020 §9.2 選擇性；已決（使用者 2026-12-28 採建議）） | 不補；AC-3.7 以 `modification-detail-diff` 卡內 `toContainText` 斷言差額、新總額、已收淨額，數值另由 E19 回應斷言 | 補兩個 testid：卡內每列都是 `KV`，唯一需要精確比對的是差額文字（加註與否），新總額 / 已收淨額只需「與調解前相同」，卡內文字與 E19 數值已足；若之後需要逐列精確斷言，再一次補齊金額卡全部列（含系統計算新總額、加價、折扣、差額），不只補兩列 |
| 服務期間 fallback 的實作位置與資料來源（2027-01-01，PRD-009 BR-27 交由 SD 決定；M41） | 本 SD 新增 `ServicePeriodResolver`，有效行程首末取自 SD-FULFILL（單筆用 E2 已讀的 `listVisits`、批次用 `effectiveServiceDateRanges`），原預約首末取自本 SD `order_items.source='BOOKING'` 的 `service_dates`；批次只對 Map 缺的訂單補查一次 | (a) 放進 SD-FULFILL `VisitQueryService`（例：Map 對無有效行程者改回全部行程 MIN / MAX）：`visits` 無 source 概念，含 `CANCELLED` 的全部行程會把 MODIFICATION 新增日算進去，違反 BR-27 反例，且讓 SD-FULFILL 承擔訂單語意；(b) 新增 `orders.last_service_date` 欄並於 O1 寫入：要遷移與回填、兩欄與 `order_items` 重複，BOOKING 列本來就不可變，可直接推導（PRD-009 審查第 2 輪：不需新增欄位）；(c) 四個端點各自實作：就是現況三處不一致的成因 |
| 服務期間資料異常的退回值（2027-01-01，M41） | 無有效行程且無 BOOKING 列時首末皆 `orders.first_service_date`（`NOT NULL`），API 永不 null | 回 null 讓前端顯示「—」：PRD-009 BR-27 要求 API 不為 null；正式流程每張訂單 O1 必有 BOOKING 列，此分支只在測試直接造資料時出現，退回首日可讓既有 `lastServiceDateBatched` 測試資料（無群組的訂單）維持原斷言 |
| 收款帳號快照可見規則的判斷位置（2027-01-01，PRD-007 BR-2；M41） | 後端 `PaymentViews.list` 單一判斷（`viewer == ADMIN` 或 payment `UNPAID` / `SUBMITTED`），不成立時不解密；前端維持「非 null 才渲染」 | (a) 只在前端依 `status` 隱藏：PRD-007 BR-2 明定 API 對當事人回 null，且完整帳號仍會出現在回應與瀏覽器開發工具；(b) 在 `PaymentQueryService` / `OrderDetailService` 各自判斷：E10 與 E27 兩條路徑會各寫一次規則；(c) 讓 E27 也套當事人規則：違反 ADMIN 不論狀態可讀（CQ-66、使用者 2026-11-22） |

### 11.5 B 階段實作決定（使用者 2026-11-22 核准）

| 項目 | 決定 | 理由 |
|------|------|------|
| JSONB 欄位寫入 | `order_answers.answer`、`modification_requests` 兩個內容欄、`order_logs.payload` 以專案 Jackson 3 序列化成文字，寫入 `?::jsonb`、讀出 `::text`；未答存 JSON null | Hibernate 7.2 內建 JSON mapper 只支援 Jackson 2，且 record 讀回失敗 |
| 鎖逾時轉換 | 55P03 若被 Spring 包成 `UncategorizedSQLException`，依 SQLSTATE 轉 `OrderBusyException` | 確保 GLOBAL §2.6 的 `ORDER_BUSY` 對映不漏 |
| E3 / E4 `tab` | 必填，缺少或不合法 → 400 `VALIDATION_FAILED` | SD 未定預設值 |
| E2 `visits[]` | 只列有效行程，不含 `CANCELLED`；被變更取消的行程從變更歷史（E18）查看 | 詳情頁聚焦待執行內容 |
| `sitter-setup` 細節 | gatekeeper 為 `globalBlacklist` / `globalWhitelist` / `plans[{planKey, blacklist, whitelist}]` 整組覆寫；清除收款帳號用 `clearPayoutAccount=true`；陣列項目 id 由 (userId, key) 推導固定 UUID | record 無法區分 JSON null 與未帶欄位；upsert 需穩定 id |
| `provision-account` 角色 | `users.role` 單欄：`roles[]` 含 ADMIN 存 ADMIN，否則存第一個；雙角色待 SD-IDENTITY | 現行 schema 限制 |
| M16 方案升級展延 | 只改保留天數，不改訂單快照的 `plan_tier` | 快照保持下單當時的值 |

---

## 12. 待釐清事項

| CQ | 問題 | 決定 | 狀態 |
|----|------|------|------|
| CQ-1 | PRD-023 BR-21 與同卡 EX-15、AC-3.6 矛盾（撤回 SYSTEM 變更的錯誤碼） | 403 `FORBIDDEN`（baseline CQ-76）；PRD-023 BR-21 已由主流程修正（commit 2f20426）；寫入 §3.3 T5、§6.3 E22 | 已決（使用者 2026-11-22） |
| CQ-2 | `@Version` 衝突的錯誤碼（PRD-006 EX-22 vs PRD-007 EX-24） | 409 `ORDER_BUSY` + `Retry-After: 1`；baseline §3.7 與 PRD-006 EX-22 已修正；寫入 §3.6.1、§6.4 | 已決（使用者 2026-11-22） |
| CQ-3 | 清空交易資料的連帶範圍 | 一併清空 `referral_logs`；刪除 `category IN ('ORDER_AFFAIR','SERVICE_RECORD')` 的通知；寫入 §5.1.1 第 0 段 | 已決（使用者 2026-11-22） |
| CQ-4 | 既有 GCS 物件成為無引用檔 | 不主動刪除舊物件；C10 只掃最近 7 天的日期前綴；寫入 §8.1 C10 | 已決（使用者 2026-11-22） |
| CQ-5 | O13 的待辦類型、說明長度、視窗已過錯誤碼 | `admin_tasks.type=SERVICE_DISPUTE`；說明 1–500 字、不附圖；視窗已過 409 `DEADLINE_PASSED`（`deadline=DISPUTE_WINDOW_ENDS_AT`）；寫入 §3.1.1、§3.5、§6.3 E26 | 已決（使用者 2026-11-22） |
| CQ-6 | O11 / O13 同時有未結束變更與行程未結束時的錯誤碼先後 | 先 `MODIFICATION_IN_PROGRESS`，再 `VISITS_NOT_FINISHED`；寫入 §6.3 E25、E26 | 已決（使用者 2026-11-22） |
| CQ-7 | E29 調解的 request 與錯誤碼 | 有 `IN_PROGRESS` 行程 → 409 `VISITS_NOT_FINISHED`；手動 `ADMIN_ADJUSTMENT` > 已收淨額（扣除本次自動補登後）→ 422 `INVALID_ADJUSTMENT_AMOUNT`；依據 1–500 字；終態由系統判斷；寫入 §6.3 E29、§6.5 | 已決（使用者 2026-11-22） |
| CQ-8 | 帳務總覽收入的月份歸屬 | 依 `completed_at` / `cancelled_at`（Asia/Taipei 自然月）；寫入 §6.3 E30、`ix_orders_sitter_terminal` | 已決（使用者 2026-11-22） |
| CQ-9 | O13 是否通知 ADMIN | 不通知，只出現在待辦清單；寫入 §7.2 | 已決（使用者 2026-11-22） |
| CQ-10 | PRD-016 / 023 / 024 §9 沒有 testid | 主流程已補進三張 PRD §9（commit 97868af）；§9.1 改用 PRD 名稱 | 已決（使用者 2026-11-22） |
| CQ-20 | 既有 `profiles.bank_account_info` 以公開預設金鑰加密，換金鑰後解不開 | 遷移直接清空（測試資料），部署後測試保母重設；不寫重新加密程式；寫入 §5.1、§8.3 D1、§11.1 #1 | 已決（使用者 2026-11-22） |
| CQ-21 | SD-FULFILL 介面不存在、未重建模組依賴舊 schema，發布方式 | B：SD-ORDER 核准後不單獨實作；重寫 PRD-008 / 009 / 022 與 SD-FULFILL 後，ORDER + FULFILL 一起實作、一起發布，同次改寫所有未重建模組呼叫點；寫入表頭、§2.3.1、§8.4 | 已決（使用者 2026-11-22） |
| CQ-22 | C7 候選如何排除 `PENDING_PAYMENT` 等非目標訂單 | `findOrderIdsWithZombieVisits(maxServiceDate, orderStatuses, limit)` 由 SD-FULFILL 以唯讀 JOIN `orders` 過濾，只查 `CONFIRMED` / `IN_PROGRESS` / `DISPUTED`；明訂為排程候選查詢的表擁有權例外；寫入 §2.4.2、§8.1 C7、§11.3 | 已決（使用者 2026-11-22） |
| CQ-23 | `visits.scheduled_at`、`snapshot_plan_title` 在新設計中怎麼處理 | 由 SD-FULFILL 決定（其 CQ-3）：同發布刪除 `scheduled_at`、`snapshot_plan_title` 更名 `booking_plan_title`；`createVisits` 只寫 `booking_plan_title`；DDL 見 SD-FULFILL §5.1；本 SD §5.1.1 第 13 段只留指向 | 已決（使用者 2026-11-22） |
| CQ-40 | 混合角色端點中「當事人錯角色」在哪一步回 `ROLE_MISMATCH` | G4（404）之後、G5 之前新增 G4a：當事人錯角色 → 403 `ROLE_MISMATCH`；非當事人 → 403 `FORBIDDEN`；寫入 §6.1、§6.2、§6.3、§10.3 | 已決（使用者 2026-11-22） |
| CQ-41 | SITTER 拒絕 OWNER 發起的 `QUOTED`（E21）用哪個碼 | 409 `MODIFICATION_STATE_CONFLICT`（PRD-016 AC-2.6）；PRD-023 §3 / EX-2 的 `ROLE_MISMATCH` 限縮到同意端點 E23，由主流程回寫 PRD-023；寫入 §2.3.4、§6.3 E21 | 已決（使用者 2026-11-22） |
| CQ-24 | PRD-027 只定 O3 婉拒的飼主結果標題「保母已婉拒此預約」，O4（評估逾期）、O7（付款前保母取消）在 `owner-order-detail-cancel-result` 的標題未定（TS-027 §5 #10） | 建議：O7「保母已取消此訂單」、O4「保母未於期限內回覆，預約已自動取消」（與 §7.2 通知文案同語意）；確認後由主流程回寫 PRD-027 | 已決（使用者 2026-11-22，採建議；PRD-027 同步回寫） |
| CQ-25 | E31 是否預先顯示「同時 `PENDING` 已達上限」（NFR-003 CQ-43） | 不在 E31 增加狀態；送單 422 時顯示 PRD-005 文案「您已有 3 筆預約等待此保母回覆，請待保母回覆後再送出」並保留表單內容 | 已決（使用者 2026-11-22） |
| CQ-42 | 新例外對映與錯誤格式的生效範圍 | `ROLE_MISMATCH`、401 `UNAUTHENTICATED`、§6.1 錯誤格式全域採用（受影響的其他模組測試列 §8.3 D7、§8.4.4）；`ORDER_BUSY`、`PROOF_FILE_TOO_LARGE`、`STORAGE_UNAVAILABLE`、約束名對映只套訂單 controller 的獨立 advice；5 MB 上限由 E11 自行檢查；寫入 §6.1、§6.4 | 已決（使用者 2026-11-22） |
| CQ-50 | 變更精靈（OWNER）顯示 E32 試算的新總額時的標示文案：OWNER 的試算只有系統計價，PRO / ULTIMATE 未鎖定的保母報價時可能再加減；PRD-016 未定（編號跳過 43–49，避免與 NFR-003 / baseline 同號 CQ 混淆） | 「預估新總額 $ X（以保母報價為準）」；差額以同樣方式標「預估」；SITTER 精靈與報價表單不加「預估」 | 已決（使用者 2026-11-22 同意建議值） |
| CQ-51 | 試算端點是否連 `reason` / `adjustmentReason` 一併驗證（使用者指示「驗證錯誤與送出相同」） | 不驗證文字欄位，其餘完全相同（§11.4、§6.3 E32 / E33）；若要求字面一致，改為驗證並由前端在原因未填前不呼叫試算 | 已決（使用者 2026-11-22）：飼主改單（OWNER 呼叫 E32）不驗證 `reason`；SITTER 呼叫 E32 / E33 照送出端點驗證 `reason` / `adjustmentReason` |
| CQ-52 | 預約頁（`/booking/:sitterId`）對熟客名單（保母登錄）上的飼主，是否顯示免填說明（例「您無需填寫事前問卷」）？PRD-005 AC-3.7 只要求不顯示問卷、E31 回 `SITTER_LISTED`，未定義飼主端文案；熟客（`REGULAR_OWNER`）現況也不顯示說明（2026-12-20 新增） | 不顯示任何說明，三種免填一致只隱藏問卷區（§9.2）；日後若要顯示，由 PRD-005 定文案與 testid 後再改 | 已決（使用者 2026-12-20） |
| CQ-53 | （2026-12-24，PRD-020 EX-2 vs SD-TRUST / SD-SUPPLY §9.1）OWNER / SITTER 直接開 `/admin/*`：PRD-020 EX-2 原寫「顯示『無權限』」；SD-TRUST、SD-SUPPLY 依使用者 2026-12-10 決定「非 ADMIN 直接開啟沿用 `RequireRole` 導回」 | 所有 `/admin/*` 路由一律以 `RequireRole` 把 OWNER / SITTER 導回該角色首頁（現況 `/demo`），不提供「無權限」頁、不新增 testid；API 層 403 `ROLE_MISMATCH` 不變。PRD-020 EX-2 由主流程回寫 | 已決（使用者決定 2026-12-24）→ §9.1 `/admin/*` 共用版面列 |
| CQ-54 | （2026-12-24）2026-12-24 之前已調解、log payload 無 `basis` 的訂單，調解結果區塊的依據 | 退回該筆手動 `ADMIN_ADJUSTMENT` 的 `adjustment_basis`；仍無則 `basis` 不輸出、畫面顯示「（未記錄）」 | 已決（使用者決定 2026-12-24）→ §6.3 E2 `mediation`、§9.2 |
| CQ-55 | （審查第 3 輪 Q-2）調解結果區塊中已匯出退款的等額補登是否標示 | 一律在金額後顯示固定文字「（已匯出退款補登）」，`MANUAL` 不標；PRD-020 §4.6 由主流程回寫 | 已決（使用者決定 2026-12-24）→ §9.2 |
| CQ-56 | （審查第 3 輪 Q-3）ADMIN 訂單頁的行程與照護日誌怎麼呈現 | 以 E27 `visits[]` 唯讀列出行程；`careLogSubmitted = true` 連到既有 F13 頁 `/orders/:orderId/visits/:visitId/care-log`（ADMIN 可讀），不內嵌日誌；SD-FULFILL §9.1 `/admin/orders/:orderId` 列同步改引用本 SD | 已決（使用者決定 2026-12-24）→ §9.1 |
| CQ-57 | （審查第 3 輪 Q-4、跨 SD Z3）`/admin/sitters`（SD-TRUST P29-6）上線前導覽指向不存在的路由 | 過渡期 `/admin/sitters` → `Navigate replace` 至 `/admin/trust-scores`；P29-6 上線時反轉；登記於 M35 與 SD-FRONTEND-SPEC §2.13 | 已決（使用者決定 2026-12-24）→ §8.4.2 M35 |
| CQ-58 | （2026-12-27，PRD-020 CQ-15、CQ-18 交由 SD 決定）調解結束變更的 testid、「非紅字樣式」斷言方式、非調解時 `endedReason` 的序列化 | testid：`modification-detail-status`（已存在，列入 §9.1）、`modification-history-status-{modificationId}`、`modification-history-mediated-note-{modificationId}`（不用 PRD 建議的 `modification-history-item-{id}-*` 前綴，§11.4）、`modification-detail-mediated-note`；樣式以 `data-ended-reason="ADMIN_MEDIATED"` + `data-tone="neutral"` 屬性斷言（較 PRD 建議多 `data-tone`，理由 §11.4）；非調解不輸出（§6.1）。2026-12-28 補（PRD-020 AC-3.7、§9.2 回寫列）：協商頁 `modification-detail-diff` 金額卡在同條件且差額 ≠ 0 時差額文字加「（未執行）」，「無差額」不加，前端依 `endedReason` 衍生、E18 / E19 / E27 不加欄位（§9.2「協商頁差額加註」）；不補 `modification-detail-new-total` / `modification-detail-net-paid`，AC-3.7 以卡內文字斷言（§11.4） | 已決（使用者 2026-12-27 核准本 SD 時確認 testid 與斷言方式）；2026-12-28 差額加註依 PRD-020 BR-19（使用者決定 2026-12-28），testid 不補為 SD 決定，待使用者核准本 SD 時確認 → §9.1、§9.2、§9.3、§11.4 |
| CQ-59 | （2026-12-28，TS-020 驗收 `.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 2 點；同點 ADMIN 頁只列有效行程已由使用者 2026-12-28 決定維持規格、結案）ADMIN 訂單頁「服務期間」在首末有效行程同一天時顯示「2026-12-31 ~ 2026-12-31」，飼主 / 保母訂單詳情、訂單列表、保母收款分頁同一天只顯示「2026-12-31」。PRD-020 §4.3 第 2 點只寫「服務期間」，SD-FRONTEND-SPEC 無服務期間格式規則，四處同一天單日期的寫法屬現況實作 | 建議：同一天（或 `lastServiceDate` 缺）只顯示 `firstServiceDate`，不同日「{first} ~ {last}」，`firstServiceDate` 缺顯示「—」；ADMIN 頁對齊（M40「服務期間」項，`AdminOrderPage.tsx:315–317`），規則寫入 SD-FRONTEND-SPEC §6.4.2「服務期間顯示」；純前端顯示、不改 API。不採的話維持現況（ADMIN 頁一律兩個日期） | 已決（使用者 2026-12-28：同一天只顯示一個日期，採建議）→ SD-FRONTEND-SPEC §6.4.2、§9.1 ADMIN 頁列、M40、§10.3 |

依賴（同一次發布，§8.4.1）：SD-FULFILL（visit 介面、開始 / 結束行程經鎖、`IN_PROGRESS` 逾時出口、行程造資料端點）、SD-NOTIFY（`enqueue()`、投遞欄位遷移、C11）、SD-CARE / IDENTITY / TRUST 各一個查詢方法、SD-SUPPLY / BILLING 的過渡查詢方法。非同發布：SD-BILLING 重寫時移除 `subscriptions.monthly_order_count`；PRD-009（O11–O13 文案與畫面）與 PRD-020（ADMIN 待辦 / 調解畫面）改寫時對齊 §6.3 E25–E30；PRD-023 §3 / EX-2 依 CQ-41 回寫。

---

## 13. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2027-01-01 | §9.1 `/sitter/orders/:orderId` 補列 `payment-account-snapshot`（現況已由 `PaymentSection` 渲染，文件漏列；狀態維持 Approved，實作細節） | TS-007 / TS-020 回寫時 ts-writer 指出（PRD-007 AC-1.1 保母 SUBMITTED 可見）；使用者 2027-01-01 同意 |
| 2027-01-01 | M41 實作回寫（狀態維持 Approved，實作細節）：§10.3 E3 / E4 SQL 條數 (i) 比 M41 前少 1 條（E30 相同）；M41 列 `accountSnapshot` 改「本來就是選填」；§10.3 前端測試主案例改「回應不含 `accountSnapshot` 鍵」、null 為防呆選測；§9.3 服務期間 testid 標已實作；§10.3 所列 Payment / AdminOrderQuery / SitterLedger 測試類別可為既有類別內同名 `@DisplayName` 的 `@Nested` | `reports/code-review/SD-ORDER-M41.md` #1、#2、#3、#4、#5 |
| 2027-01-01 | 狀態 In Review → Approved（M41） | 使用者 2027-01-01「核准 SD-ORDER」 |
| 2027-01-01 | 依 `docs/reviews/SD-ORDER.review.md` 第 8 輪修正 R8-1 ~ R8-8（狀態維持 In Review）：R8-1 §10.3 `ServicePeriodIntegrationTest` SQL 數分「全頁有有效行程（相等、同現況）」與「頁內含缺者（相等、恰 +1）」兩種組成；R8-2 不解密斷言改以 `eq(paymentId)` 逐筆 `never()`；R8-3 §6.3 E10、§9.2、§10.3 註明無權限時欄位不存在，斷言用 `not.toHaveProperty('accountSnapshot')` / `has("accountSnapshot") == false`，不用 `toBeNull()`；R8-4 M41 與 §10.3 補 mock 盤點清單與分工；R8-5 `OrderAggregateArchTest` 新增「`effectiveServiceDateRanges` 只能由 `ServicePeriodResolver` 呼叫」（M41 必做）；R8-6 見 SD-FULFILL §13；R8-7 §4.5 `@CreatedDate` 取值時點更正為 `save()`（`@PrePersist`）；R8-8 E2 `visits[]` 措辭限有有效行程時，§2.4.2 E30 先濾淨額 0 `CANCELLED` 再送 resolver（選做） | 審查第 8 輪；使用者 2027-01-01 同意依審查修正 |
| 2027-01-01 | 服務期間口徑與收款帳號快照可見範圍（狀態 Approved → In Review，API 契約語意變更；無資料表、遷移變更）：依 PRD-009 BR-27 / AC-1.7 / AC-1.8 / AC-3.1 / AC-3.6 / AC-3.7 / CQ-18 / CQ-19 與 PRD-007 BR-2 / §4.1 / §4.3 / AC-1.1 / AC-2.3 / AC-2.6 / AC-2.7 / CQ-19（皆 2027-01-01 再核准）、baseline §1.2 CQ-86。表頭狀態、核准與涵蓋 PRD 註記；§1.3 PRD-007 AC-1.1 / 2.3 / 2.6 / 2.7 列、§1.9 PRD-009 AC-1.7 / 1.8 / 3.1 / 3.6 / 3.7 列與標題（補 E4、E27）；§2.4.2 `effectiveServiceDateRanges` 註明只供 `ServicePeriodResolver`、fallback 由本 SD 以 BOOKING `order_items` 補，新增 `ServicePeriodResolver` 說明；§4.5 補註 E29 `ADMIN_ADJUSTMENT` 的 `verifiedAt`（交易 `now`）可能早於 `createdAt`（使用者決定維持、不改程式）；§5.1.2 註明 `orders.first_service_date` 用途（期限計算與 fallback 首日）與 BOOKING 列不可變；§6.3 新增「服務期間口徑」（E2 / E3 / E4 / E27 / E30 同一口徑、不為 null、反例），E2 / E3 / E30 引用；E10 新增「快照可見規則」表（當事人限 CHARGE `UNPAID` / `SUBMITTED`，ADMIN 不論狀態），E27 引用；§8.4.2 新增 M41（後端 `OrderDetailService`、`SitterLedgerService`、`PaymentViews`、`OrderItemRepository`；前端三頁 testid；無遷移）；§9.1 三條路由補服務期間 testid；§9.2 新增「收款帳號快照」；§9.3 新增 `owner-order-detail-service-period`、`sitter-order-detail-service-period`、`admin-order-service-period`；§10.3 新增 `ServicePeriodIntegrationTest`（53 → 54 類別），`PaymentQueryIntegrationTest` / `PaymentReviewIntegrationTest` / `AdminOrderQueryIntegrationTest` 補案例，前端元件測試補；§11.4 新增三項技術決策。AC 數不變（本 SD 179 條；PRD-009 24 條對應於 §1.9 不計入）。無新增待釐清事項 | PRD-009、PRD-007、DOMAIN-BASELINE 使用者 2027-01-01 核准（M40 正式站驗收 `.e2e-runs/20270101-0955/acceptance.md`「另外發現」第 2、3 點）；E29 `verifiedAt` 使用者決定 2027-01-01 |
| 2026-12-29 | 狀態 In Review → Approved（M40） | 使用者 2026-12-29「核准 SD-ORDER」 |
| 2026-12-28 | 依審查第 6 輪修正（狀態維持 In Review）：R6-1 §1.10 AC-3.7 列與 §10.3 改為 `OrderDetailMediationIntegrationTest` 新增獨立 `@Test`（`PRD-020 AC-3.7`），同時驗 M1（−500）與 MS（+500）調解前後 E19 `newTotalAmount` / `netPaid` / `diff` 相同；R6-2 §9.1 飼主列補現況「`COMPLETED` 不渲染付款區塊」（`OwnerOrderDetail.tsx:347–348`，PRD-009 AC-1.7），§9.2 補 E2E 斷言前提（先斷言 `payment-block-{id}` 可見；飼主視角 `VOID` / `ADMIN_ADJUSTMENT` 斷言改在協商頁或 O17 訂單）；R6-3 §9.2「三處」改為四個位置並說明與 PRD 用語的對應；R6-4 SD-FRONTEND-SPEC §6.4.2 更正「其他四處行為相同」（列表 / 收款分頁 `firstServiceDate` 缺值輸出空白，改用共用函式會變「—」，建議接受）；R6-5 SD-FRONTEND-SPEC §4 例外表補登同一區塊內既有 testid；R6-6 M40 補 E2E 部署順序。2026-12-29 依審查第 7 輪補（狀態維持 In Review）：R7-1 §1.10 AC-3.7 列與 §10.3 M1 案例寫明 E29 `refundDecisions exported=true`（同 `endedReasonO15`），補登 `ADMIN_ADJUSTMENT` 後實際淨額 1000、斷言 E19 `netPaid` 仍 1500；R7-2 §10.3 測試類別表 `OrderDetailMediationIntegrationTest` 列 AC 欄補 PRD-020 AC-3.7；R7-3 依使用者決定不修 | `docs/reviews/SD-ORDER.review.md` 第 6 輪、第 7 輪；使用者 2026-12-28 同意依第 6 輪修正、2026-12-29 同意依第 7 輪修 R7-1 / R7-2 |
| 2026-12-28 | 退款帳號提示與調解結束差額加註（狀態 Approved → In Review，畫面規格變更；無 API、資料表、遷移變更）：依 PRD-007 §4.1 第 1 點 / BR-2 / AC-1.2（2026-12-28 再核准）與 PRD-020 §4.6 第 3 點 / BR-19 / AC-3.7（2026-12-28 再核准）。表頭狀態與涵蓋 PRD 註記；§1 AC 178 → 179（PRD-020 22 → 23），§1.3 AC-1.2 列改寫（三處付款區塊、`payment-refund-account-hint`、`viewerRole`），§1.10 新增 AC-3.7 列，§1.9 註與 §11.1 檢查表計數同步；§6.3 E10 移除無條件文案「退款帳號請與飼主自行聯繫」，改為依（`purpose`, `status`, 檢視者角色）由前端衍生；E19 註明差額加註由前端衍生、`agreed_*` 調解不改；§8.4.2 新增 M40（純前端：`PaymentSection` 必填 `viewerRole`、`refundAccountHint` 純函式、協商頁差額函式；含 ADMIN 服務期間對齊（CQ-59 已決））；§9.1 飼主 / 保母訂單詳情、協商頁、ADMIN 訂單頁四列補退款提示，協商頁列補登「補款 / 退款區塊只列該變更的 payment」（現況實作）與金額卡加註；§9.2 新增「協商頁差額加註」「退款帳號提示」（含真值表）兩段；§9.3 新增 `payment-refund-account-hint`；§10.3 新增前端測試（真值表 48 組、`PaymentSection` / `ModificationDetailPage` / `AdminOrderPage` 元件測試）與後端一個斷言；§11.4 新增 3 項技術決策（角色來源、加註實作位置、不補金額列 testid）；§12 CQ-58 補 2026-12-28、新增 CQ-59（ADMIN 服務期間格式；同日使用者決定同一天只顯示一個日期，已決，M40 必做）。SD-FRONTEND-SPEC §4、§6.4.1、§6.4.2（新）同步。同日使用者決定（狀態維持 In Review）：`viewerRole` 必填 prop、不補金額列 testid、CQ-59 同一天只顯示一個日期，§11.4 / §12 標使用者決定。TS 回寫（TS-007 P-05、TS-023 SA-06、TS-JOURNEY-04 J4-18、TS-020 AR-15 / AR-18 與 AC-3.7 新步驟）交 `/ts` | PRD-007 §9.1、PRD-020 §9.2 SD-ORDER 回寫列（使用者決定 2026-12-28）；TS-020 正式站驗收 `.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 2 ~ 4 點；審查紀錄 `docs/reviews/PRD-007-offline-payment.review.md` 第 2 ~ 3 輪、`docs/reviews/PRD-020-admin-dashboard.review.md` 第 4 ~ 5 輪、`docs/reviews/_prd-cross-check.md` 第 3 ~ 4 輪 |
| 2026-12-27 | 狀態 In Review → Approved；M39 ArchUnit 規則（`setAgreedAt` 只能由 `ModificationService` 呼叫）由選做改必做；CQ-58（testid 改名、`data-tone`、`dataAttrs`）採 SD 設計 | 使用者 2026-12-27「核准 SD-ORDER，ArchUnit 要做」 |
| 2026-12-27 | 調解結束變更顯示（狀態 Approved → In Review，API 契約與畫面規格變更；依審查第 5 輪修訂）：依 PRD-020 §4.6 第 3 點、BR-19、AC-3.6（2026-12-27 再核准）。表頭涵蓋 PRD 註記 PRD-020 再核准；§1 AC 177 → 178（PRD-020 21 → 22），§1.10 新增 AC-3.6 列；§2.3.4 E19 列加 PRD-020（ADMIN 只供 API）；§3.3 調解列與新增「`endedReason` 推導」（`REJECTED` 且 `agreed_at` 非 null，含依現況程式的等價性論證與不變式；狀態機不變、無遷移）；§6.3 E18 / E19 / E27 `modifications[]` 新增 `endedReason`（`ADMIN_MEDIATED` 或不輸出）；§8.4.2 新增 M39；§9.1 協商頁列入 `modification-detail-status`、變更歷史列與 ADMIN 頁列（ADMIN 列不可點）；§9.2 新增調解結束變更呈現規則與 E2E 斷言方式；§9.3 新增 4 列 testid、「變更歷史單筆」列補 ADMIN 不可點；§10.3 `ModificationQueryIntegrationTest` 補 AC-3.6 案例、新增前端元件測試；§11.4 新增 3 項技術決策（判斷來源、null 序列化、樣式斷言）；§12 新增 CQ-58（PRD-020 CQ-15 / CQ-18 由 SD 決定）。同日依審查第 5 輪修訂（狀態維持 In Review）：R5-B1 歷史列子元素 testid 改 `modification-history-status-{id}`、`modification-history-mediated-note-{id}`（不共用列前綴），M39 補既有兩支前綴計數 spec 已核對不受影響；R5-1 AC-3.6 測試改指定 `OrderDetailMediationIntegrationTest`（extends `AdminMediationTestBase`），§1.4 第 132 行與 §10.3 不存在的 `ModificationQueryIntegrationTest` 更正為 `ModificationIntegrationTest`（§10.3 類別數 54 → 53）；R5-2 §3.3「舊資料」改為 `V20261122_01` 已 TRUNCATE、無舊列；R5-3 §1.9 註與 §11 檢查表 177 → 178；R5-4 `AdminOrderPage.test.tsx` 補列本身非 `a`、無 `role`；R5-5 `StatusChip` 改通用 `dataAttrs` prop；R5-6 M39 補重新匯出 `docs/api/openapi.json`、ArchUnit 限制 `setAgreedAt` 呼叫者列為選做 | PRD-020 §9.2 SD-ORDER 回寫兩列（使用者決定 2026-12-27，CQ-16 / CQ-17）；TS-020 驗收 `.e2e-runs/20261227-1753/acceptance.md`「另外發現」第 1 點 |
| 2026-12-26 | 狀態 In Review → Approved（AT-02 訂單編號顯示） | 使用者 2026-12-26「核准 SD-ORDER、TS-020」 |
| 2026-12-26 | AT-02 訂單編號顯示（狀態 Approved → In Review）：§9.1 `/admin/tasks` 待辦列由「`orderId`」改為「訂單 {`orderId` 前 8 碼大寫}」，與現行實作及全站短編號慣例一致，完整 `orderId` 由整列導向 URL 驗（TS-020 AT-03 / AT-05）；§8.4.2 M38、§9.3 六個 testid 標已實作（實作回寫） | `/e2e-write TS-020` 發現 SD 與實作不符；使用者 2026-12-26 決定改文件配合畫面 |
| 2026-12-26 | 狀態 In Review → Approved | 使用者 2026-12-26「核准 PRD-020、SD-ORDER、TS-020」 |
| 2026-12-26 | testid 補登（狀態 Approved → In Review）：§9.3 新增 6 列。已存在（照實際程式登記）：`order-status-badge`（Q-4）、`sitter-order-detail-cancel-result`（Q-6）；待實作：`admin-tasks-btn-prev-page`、`admin-tasks-btn-next-page`、`admin-tasks-page-indicator`（Q-5，實際為上一頁 / 下一頁）、`admin-order-error`、`admin-mediation-error`、`payment-action-error`（Q-7）。§9.4 表頭改寫錯誤顯示元素（原「`admin-order-detail` 內錯誤區」）；明定 E27 403 / 404 不渲染 `admin-order-detail`。§8.4.2 新增 M38（只加 testid，由 `/e2e-write TS-020` 一併實作）。無 API、遷移、行為變更 | 依據 TS-020 §5 Q-4 ~ Q-7；使用者 2026-12-26 決定「照建議回寫 SD-ORDER §9.3」 |
| 2026-12-25 | 狀態 In Review → Approved（調解退款排序 M37） | 使用者 2026-12-25「核准 SD-ORDER」 |
| 2026-12-25 | 調解退款排序（狀態 Approved → In Review）：§6.3 E2 / E27 `mediation.adjustments[]` 排序改為 `created_at` → 同時間 `EXPORTED_REFUND` 先於 `MANUAL` → `id`，修正同一次 E29 寫入的多筆共用 `created_at` 時順序取決於 UUID 而不固定；§8.4.2 新增 M37；§10.3 `OrderDetailMediationIntegrationTest` 補同時間排序案例。無契約欄位變更、無遷移、前端不改。實作：`Payment` 已由 `AuditedEntity` 映射 `created_at`，只在 `OrderDetailService` 對 adjustments 副本套 Comparator，`payments` 查詢與 E2 `payments[]` 順序不變；`created_at` 實為 `@CreatedDate` + `Clock`（更正原「DB `DEFAULT now()`」描述）、`id` 以字串比較（無號序） | PR #50 `/code-review` 發現；使用者 2026-12-25「部署完再處理調解退款排序」 |
| 2026-12-25 | M35 實作同步（實作細節回寫，非設計變更，狀態維持 Approved）：表頭 PRD-020 標籤改 Approved 2026-12-25；§11.4「調解結果的資料來源」`mediatedAt` 改為取 `completed_at` / `cancelled_at`，與 §6.3 E2（R4-2）一致；§9.3 補 4 個實作 testid | `reports/code-review/SD-ORDER-M35.md` |
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | 審查第 4 輪修正（狀態維持 In Review）：R4-B1 表頭 PRD-020 改 In Review（待重新核准，本 SD 在其後核准）；R4-1 `OrderDetailMediationIntegrationTest` 刪除自相矛盾的「`mediatedAt` = log `created_at`」；R4-2 E2 `mediation` 的 O17 時間來源改為 `OrderCancellationApplier` 寫入的 `cancelled_at`；R4-3 / Z13 內文指 baseline 的 CQ-53~57 引用加「baseline」前綴（9 處），本 SD §12 不重新編號 | `docs/reviews/SD-ORDER.review.md` 第 4 輪；`_sd-cross-check.md` Z11、Z13 |
| 2026-12-24 | 審查第 3 輪修正（狀態維持 In Review）：O-1 §1.10 註明 TS-020 未重寫與核准後修訂處理；O-2 M35 註明 AC-3.1 以 SD-NOTIFY `V20261224_10` 已部署為前提；O-3 / Q-3（CQ-56）§9.1 ADMIN 訂單頁行程以 E27 `visits[]` 唯讀列出、已送出日誌連 F13 頁，新增 `admin-order-visit-*`；O-4 `mediatedAt` 改取 `completed_at` / `cancelled_at`（log `created_at` 另取一次 `Clock`，不等值）；O-5 舊資料退回條件改「缺鍵或為 null」、測試以 `"basis": null` 造資料；O-6 只在調解結案的終態才查 `order_logs`；O-7 `AdminVoidConcurrencyIntegrationTest` 拆兩個可重現案例；O-8 補 `admin-order-task-{taskId}`、`admin-order-logs`、`admin-order-log-{index}`；O-9 M36 前新前端另送 `adjustment.basis` 以支援後端退版；O-10 / Z4 §2.4.1 註明既有過渡判斷保留不擴充、依賴批次版提供者；O-11 / Q-2（CQ-55）補登列固定「（已匯出退款補登）」；Q-4 / Z3（CQ-57）`/admin/sitters` 過渡轉址登記於 M35；§2.3.5 / §2.4.1 新增 `OrderQueryService.hasDeclinedOrderOf`（SD-TRUST P10-0 暫時收緊用）。本 SD 所有 CQ 皆已決 | `docs/reviews/SD-ORDER.review.md` 第 3 輪；`_sd-cross-check.md` Z3、Z4、Z10；使用者決定 2026-12-24 |
| 2026-12-24 | 使用者決定（狀態維持 In Review）：CQ-53 已決（所有 `/admin/*` 以 `RequireRole` 導回角色首頁，無「無權限」頁；§9.1 同步）；CQ-54 已決（舊資料依據退回 `adjustment_basis`，仍無顯示「（未記錄）」；§9.2 同步） | 使用者決定 2026-12-24 |
| 2026-12-24 | PRD-020 併入（狀態 Approved → In Review）：表頭涵蓋 PRD 加 PRD-020；§1 AC 177 條、新增 §1.10（PRD-020 21 條）；§2.3.4 E28 兩種 `status`；§2.4.1 新增 `SitterBookabilityQuery` 批次版待設計註記（PRD-019 / PRD-010 需求，下一輪 SD-SUPPLY / SD-TRUST 提出）；§4.5 序列圖與確認框說明；§6.3 E2 / E27 新增 `mediation`（`outcome`、`mediatedAt`、`basis`、`adjustments[]` 含 `source`）、E28 `status=RESOLVED`、`resolution`、`resolvedAt`、`size` 上限 400、E29 頂層 `basis` 必填、`adjustment` 只留 `amount`、錯誤碼依 PRD-020 EX-1~EX-21 完整列出、過渡接受 `adjustment.basis`；§7.1 `ORDER_MEDIATED` payload `basis` 必有；§7.2 `ORDER_MEDIATED` 文案與參數 `outcomeLabel`；§8.4.2 新增 M35 / M36；§9.1 新增 `/admin/*` 共用導覽列、改寫 `/admin/tasks`（兩分頁、兩種空狀態、ADMIN 預設頁）與 `/admin/orders/:orderId`（PRD-020 §9 全部 testid），飼主 / 保母訂單頁加調解結果區塊；§9.2 確認框與調解結果區塊規則；新增 §9.4 ADMIN 寫入錯誤文案；§10.3 新增 3 個測試類別（共 54）與前端元件測試；§11.4 新增 3 項技術決策；§12 新增 CQ-53（非 ADMIN 開 `/admin/*`）、CQ-54（舊資料依據）。無新表、無新錯誤碼；新遷移只有 SD-NOTIFY `V20261224_10`（範本） | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫（`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1；PRD-020 §9.2） |
| 2026-12-20 | 狀態改為 Approved（R1 實作審查追加門禁 NULL 列兩處修正） | 使用者 2026-12-20「核准 SD-ORDER」 |
| 2026-12-20 | R1 實作審查追加（狀態 Approved → In Review）：`/code-review` 發現 R1 宣稱可容忍 R2 的 Email-only 門禁列，但非過渡的 `GatekeeperController.toDto`（NULL → 500）與 `GatekeeperService.isBlocked`（NULL 白名單列開啟白名單模式，方案列表 / 推薦與 E31 不一致）未處理；併入 M34 與 §8.5 R1 列 | 使用者 2026-12-20 決定併進 R1；`reports/code-review/SD-ORDER-R1.md` |
| 2026-12-20 | R1 實作回寫（實作細節，本列本身不改狀態；狀態變更見上一列）：§6.3 E5 `questionnaire.answers` 免填時固定回 `[]`（修訂前程式已是此行為、前端已依此處理，屬補寫既有行為而非契約變更，故不退回 In Review）；§8.5、§10.3 測試替身改 `@MockitoSpyBean`；§10.3 N3 註明測試內暫時放寬 `target_user_id NOT NULL`；前端元件測試改用 `react-dom/client` + `act`、`SitterOrderDetail.test.tsx` 另開檔 | `reports/code-review/SD-ORDER-R1.md` |
| 2026-12-20 | 狀態改為 Approved（熟客名單（保母登錄）核准後修訂，審查 2 輪，SD-ERD 同批） | 使用者 2026-12-20「核准 SD-ORDER」 |
| 2026-12-20 | 審查第 2 輪修正（狀態維持 In Review）：N1 §5.1.1b 改回 `SET LOCAL lock_timeout`（§5.1 規則、使用者 2026-11-22 決定），刪除「與 2026-12 之後遷移檔一致」，§11.4「遷移鎖等待」改 `SET LOCAL`，更正第 1 輪 S7 紀錄；N2 `TransitionalGatekeeperQuery` 改為先濾掉 `target_user_id IS NULL` 的列（黑 / 白名單比對與白名單模式判定），R2 的 Email-only 規則在 R1 上不生效（§8.5、M34）；N3 `BookingContextIntegrationTest` 補 NULL 黑 / 白名單列案例 | `docs/reviews/SD-ORDER.review.md` 第 2 輪 |
| 2026-12-20 | 審查第 1 輪修正（狀態維持 In Review）：I1 §9.2 新增預約頁 409 `QUESTIONNAIRE_CHANGED` 處理（以 `payload.questions` 渲染、一律視為需填），§3.4 改引用，§10.3 新增前端元件測試 `PublicBookingPage.test.tsx`，M34 列入 `PublicBookingPage.tsx`；I2 R1 修正 `TransitionalGatekeeperQuery` 的 NULL 比對（M34；第 2 輪 N2 改為排除 `target_user_id IS NULL` 的列），§8.5 新增 R2 對 `gatekeeper_rules` 只能擴張、`target_user_id` 刪改至少晚 R2 一次部署；S1 `OrderAggregateArchTest` 新增不得依賴 SD-IDENTITY 名單 Repository / 實體的規則；S2 `RegularListQuery` 介面套件 `application/port`、比對不假設 `users.email` 已正規化；S3 §10.4 熟客名單造資料方式；S4 SD-ERD 變更紀錄措辭；S5 §3.4 名單異動同時發生的處理；S6 §4.1 序列圖免填查詢移到問卷步驟；S7 §5.1.1b 補鎖等待影響（S7 (1) 改 `SET lock_timeout` 的建議已由審查者於第 2 輪撤回，依 §5.1 與使用者 2026-11-22 決定維持 `SET LOCAL`，見下一列 N1）；Q1 §3.4 補「被移出名單且題目全為非必填 → 201 `COMPLETED`、答案全空，屬預期」（已決） | `docs/reviews/SD-ORDER.review.md` 第 1 輪；Q1 使用者 2026-12-20 決定 |
| 2026-12-20 | 核准後修訂：熟客名單（保母登錄）免填 `SITTER_LISTED`（依 PRD-001 §9.3 X-4）。狀態 Approved → In Review。表頭（狀態、涵蓋 PRD 註記、依賴 SD-IDENTITY `RegularListQuery`）；§1 AC 對應 PRD-005 AC-3.1 / 3.5 / 3.7（依 PRD-005 2026-12-19 重新分配後的內容）、PRD-006 AC-1.3；§2.2 新增門禁 / 熟客名單歸 SD-IDENTITY；§2.4.2 `GatekeeperQuery` 註明改存 Email 後簽名不變、新增 `RegularListQuery.isListed`（待 SD-IDENTITY 實作）與過渡實作恆 false；§3.4 三種免填、優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`、短路、送單當下判定、開頁與送單間名單變動、名單不參與門禁；§4.1 序列圖；§5.1.1 註記、新增 §5.1.1b `V20261220_10__order_sitter_listed_expand.sql`（`ck_orders_questionnaire` 加 `SITTER_LISTED`，expand-only）、§5.1.2；§6.3 E2 / E5 / E31 `exemptReason` 值域與揭露（PRD-001 CQ-25）；§7.1 `ORDER_CREATED` payload；§8.4.1 新增 SD-IDENTITY 列；§8.4.2 M23 改寫（舊 `NO_QUESTIONNAIRE` 由 PRD-001 BR-29 遷移後刪除，不再「保留無效果」）、新增 M34；新增 §8.5 發布順序（R1 / R2，PRD-001 BR-30）；§9.2 評估頁免填標籤三值對映（「免填：熟客名單」）、熟客標記仍只依 `COMPLETED`；§10.3 `BookingQuestionnaireIntegrationTest` / `BookingContextIntegrationTest` / `EvaluationQueryIntegrationTest` 改寫、§10.4 cleanup 範圍；§11.4 新增 4 項技術決策（生效控制採過渡 bean、R1 先於 R2 部署，皆已決（使用者 2026-12-20））；§12 新增 CQ-52（已決（使用者 2026-12-20）：預約頁不顯示免填說明）。AC 總數不變（156） | PRD-001 §9.3 X-4；PRD-001 / PRD-005 / PRD-006 與 baseline 2026-12-19 同批核准（使用者 2026-12-19） |
| 2026-12-15 | 核准後實作細節回寫（狀態維持 Approved），落實 SD-NOTIFY §13.3 O-1 ~ O-8：§2.3.3 / §2.4.2 `NotificationCommand` 改引用 SD-NOTIFY §2.4.1（加 `subjectUserId`、`category`、`NotificationParams`），`mandatory` 清單補 ADMIN 調解作廢補款（O-1）；§7.2 補參數規則與 `subjectUserId` 由 `OrderNotifier` 集中補（O-2、O-3），範本改引用 SD-NOTIFY §7.3（O-5），`SUPPLEMENT_VOIDED_BY_ADMIN` 改不可關閉 ✓（O-4，程式 `AdminOrderService` 已傳 `true`）；§5.1.1a 改引用 SD-NOTIFY §3.2 / §5、§8.1 C11 改引用 NC1 並寫明 `?orderId=` 雙方皆須為測試帳號、§8.3 D5 通知清理 job 名稱改 `cat-sitter-notifications-cleanup` 並維持 PAUSED（O-6）；§8.4.1 SD-NOTIFY 列註明已正式定義，§10.4 `inspect.notifications` 欄位改 SD-NOTIFY §2.4.3、`emailStatus` 值域改 §3.2、`emailPreferences` 改經 `NotificationTestSupport`（400 `field=emailPreferences.{類別}`）、cleanup 改 `NotificationTestSupport.purgeForUsers`（O-7）；C11 已由 `InternalNotifyCronController` 提供、`InternalOrderCronController` 無 C11 方法（O-8，本文件無需改字） | SD-NOTIFY 同批文件回寫（實作審查 `reports/code-review/SD-NOTIFY-impl-review.md` #2） |
| 2026-12-11 | 實作回饋（狀態維持 Approved）：§10.4 `sitter-setup.emailPreferences` 說明改為可帶任意類別，`ACCOUNT_AUTH=false` 違反 `chk_pref_account_auth_locked` 回 400 `field=body`；DB 約束違反時後端 WARN log 印 SQLSTATE 與約束名（不印資料值） | 正式站 E2E `sitter-setup` 400 查因（TS-017 §6） |
| 2026-12-10 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10：§2.3.5、§2.4.1 新增 `SitterBookabilityQuery.evaluate`（E31 與 SD-SUPPLY SP5 共用、不含 404）與 `OrderQueryService.findOwnerIdsWithUnfinishedOrders`（SD-TRUST T4）；§2.4.2 `PublicProfileQuery` 正式列六個方法（`sitterExists` 委派 `SitterAccountQuery.isActiveSitter`）、`SitterStandingQuery` 改五值 `kycStatus` 與 `kycPassed()`（`verified()` 改名）、`TransitionalSubscriptionQuery` 停權來源改 `SitterStandingQuery.suspended()`；E31 改經 `SitterBookabilityQuery`；§8.1 / §8.4.1 C11 補可選 `?recipientUserId=`；§8.3 D5 分鐘表登記 KC1 03:42、KC2 04:43、SC1 04:58；§9.1 / §9.2 `/booking/:sitterId` 即公開檔案頁（舊 `/sitter/:sitterId/profile` 轉址）、頁首呼叫 SP5 與 `public-booking-sitter-*` testid、自介 Text Clamp、送出 403 `SUBSCRIPTION_LOCKED` 保留已選內容並重抓 E31 / SP5；§10.4 `provision-account` 不寫 `kyc_status`、不建公開檔案列，`sitter-setup` 的 `kycStatus` / `suspended` 改寫 `kyc_standings`、`profileVisible` 新語意與 `publicDisplayName`，cleanup 擴充 KYC 與公開檔案並排在刪 `users` 之前 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10（SD-TRUST §14 SD-ORDER 列、SD-SUPPLY R-1、R-2、R-4、R-13） |
| 2026-12-05 | 實作回饋（狀態維持 Approved）：§9.1 / §9.3 補 `public-booking-question-{questionId}-error`、`modification-detail-result-message`（TS-JOURNEY-04 J4-11 / J4-20） | E2E 重寫回饋 |
| 2026-12-05 | 使用者同意之核准後修訂（狀態維持 Approved）：§10.4 測試支援端點錯誤回應改為 §2.6 格式（只用 `FORBIDDEN` / `NOT_FOUND` / `VALIDATION_FAILED`，原 provision / setup 以框架例外回非標準錯誤體）；Cleanup 補清 `notifications`（`related_order_id`）、帳號附屬（密碼重設、WebAuthn、OTP、操作紀錄）、照護舊表（`care_logs`、`care_media` 物件、`idempotency_keys`、毛孩編輯紀錄）與保母頭像物件；`E2eJourneyCleanupIntegrationTest` 改為逐表零殘留 | 使用者 2026-12-05 同意（E2E 測試支援錯誤格式、cleanup 覆蓋率） |
| 2026-12-05 | 使用者同意之核准後修訂（狀態維持 Approved）：E2E 共用層回饋，文件對齊實作：§10.4 `sitter-setup` 的 `suspended` 與 `kycStatus` 優先序、清除收款帳號用 `clearPayoutAccount` | 使用者 2026-12-05 同意 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：§9.1 `/booking/:sitterId` 新增匿名登入提示 `public-booking-login-hint`；公開檔案頁「立即預約」匿名直達預約頁 | 使用者 2026-11-22 同意 |
| 2026-11-22 | 實作回饋（狀態維持 Approved）：§10.3 `ModificationPreviewIntegrationTest` (8) 對齊 CQ-51；E17 鎖內檢查順序統一為 G6 伺服器資料檢查 → 409（與 §6.3 一致） | 後端實作 1b7ae75 |
| 2026-11-22 | 使用者決定（狀態維持 Approved）：CQ-50 採建議文案；CQ-51 飼主改單試算不驗證 `reason`，保母試算照送出端點驗證文字欄位（§11.4） | 使用者 2026-11-22 決定 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：新增唯讀變更金額試算端點 E32 `POST /api/orders/{orderId}/modifications/preview`（輸入同 E17，OWNER / SITTER 當事人）與 E33 `POST /api/orders/{orderId}/modifications/{modificationId}/quote/preview`（輸入同 E20，SITTER），與送出端點共用 `ModificationEvaluator` 檢查序列與 `ModificationPlanner.price` 計價（§3.3、§2.3.4、§6.1 G4a、§6.2、§6.3、§6.4 範圍 E1–E33）；不取鎖、不冪等、無副作用、一般限流；確認 PRD-016 BR-12 / AC-2.4 有效行程含 `CLOSED_BY_SYSTEM`（實作 `VisitView.effective()`），試算沿用；§9.1 / §9.2 變更精靈與報價表單改呼叫試算、前端不再自行加總，§9.3 新增試算 testid；§10.3 新增 `ModificationPreviewIntegrationTest`（50 類）；§11.4 三項技術決策；§12 新增 CQ-50、CQ-51（Open）。AC 數不變 | 使用者 2026-11-22 決定 |
| 2026-11-22 | 同步 PRD-016 AC-3.6 核准後小修（狀態維持 Approved）：§10.3 撤回 vs 報價改為依鎖先後——撤回先 → 報價 409；報價先 → 撤回 `QUOTED` 照常成功；最終皆 `WITHDRAWN`（原「恰一方成功」有誤） | 使用者 2026-11-22 決定 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：CQ-43 待評估上限改為不加鎖（移除 advisory lock，§3.1 O1、§4.1、§6.3 E1、§6.5 #19、§11.4、§10.3），判斷位置在 `MONTHLY_QUOTA_REACHED` 之後；CQ-25 已決 | 使用者 2026-11-22 決定 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：§3.6.6 / E13 憑證簽名 GET 加 `response-content-type`（= `proof_content_type`）與 `response-content-disposition=inline`（U-7）；§8.2、§2.3.2、§5.1.1 註解、§11.4 收款帳號快照 AES-GCM AAD = `payments:{id}:payee_account_snapshot`，payment UUID 加密前由 Service 產生，不需遷移（U-8、CQ-48）；同一飼主對同一保母同時 `PENDING` 上限 3 張：E1 判斷順序在 `SITTER_NOT_BOOKABLE` 後、`MONTHLY_QUOTA_REACHED` 前，新模組碼 422 `PENDING_ORDER_LIMIT_REACHED`（§6.5 #37，總表 38 項）、交易 B 以 `pg_advisory_xact_lock`（飼主 + 保母）序列化、設定 `owner-pending-per-sitter-max`、`BookingIntegrationTest` 補案例、新增 CQ-25（U-13、CQ-43；PRD-005 由另一流程回寫） | NFR-003 核准回寫，使用者 2026-11-22 同意 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：新增 §11.5 B 階段實作決定（JSONB 寫法、55P03 轉換、`tab` 必填、E2 不列取消行程、sitter-setup / provision-account 細節、M16 不改 plan_tier） | B 階段實作回饋，使用者 2026-11-22 核准 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：新增 §5.1.1a 通知外寄過渡遷移 `V20261122_02`；D1 / D2 測試設定改放 `src/test/resources/config/application.yml`；`INVALID_VISIT_DATE` 補 `reason=DATE_OUT_OF_RANGE`；未答問卷存 JSON null 註明；O1 對新訂單自取鎖以取得 `LockedOrder` | B 階段實作回饋，使用者 2026-11-22 核准 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：§5.1 遷移第 0 行改 `SET LOCAL lock_timeout` | A 階段實作回饋，使用者 2026-11-22 核准 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：E10 註明 ADMIN 在待辦結案後仍可讀 `accountSnapshot`，不遮蔽 | 使用者 2026-11-22 確認 |
| 2026-11-22 | 狀態改 Approved | 使用者核准 |
| 2026-11-22 | 建立第一階段：§1 AC 對應（156 條）、§2 模組邊界、§3 狀態機與共用機制、§5 資料模型、§8 排程與外部服務、§11 技術決策、§12 待釐清 | 全面重建第 2 步（baseline 第 2 版與 8 張訂單 PRD 核准後） |
| 2026-11-22 | 第二階段：§2.4 跨模組介面簽名、§4 序列圖、§6 API 契約（31 + 10 端點、錯誤碼總表 36 項）、§7 副作用、§8.3 部署清單、§9 前端、§10 測試設計；遷移合併為單一 `V20261122_01__order_rebuild.sql`（破壞性，不做雙階段）；CQ-1~9 已決、技術決策 1–5 已採用；新增 CQ-10；狀態改 In Review | 使用者 2026-11-22 決定（全部採建議、遷移併成一支） |
| 2026-11-22 | 第 1 輪審查修正（`docs/reviews/SD-ORDER.data.review.md` 19 項、`SD-ORDER.api.review.md` 20 項，全數處理）。資料面：#1 冪等 `claim_token` 與 E11 刪物件條件（§3.6.2、§5.1.1、§3.6.6、§7.3）；#2 發布範圍 → 新增 §8.4 同發布範圍與過渡改寫清單；#3 鎖後 refresh、先鎖 orders 的鎖順序、55P03 / 40P01 → `ORDER_BUSY`（§2.3.1、§3.6.1、§6.4）；#4 C7 候選唯讀 JOIN orders（§2.4.2、§8.1）；#5 `scheduled_at DROP NOT NULL`、`VisitSpec.planTitle`、`completedAt`↔`finished_at`；#6 測試金鑰放 test resources（§8.3 D1、D2）；#7 遷移清空 `profiles.bank_account_info`；#8 cleanup FK 順序（§10.4）；#9 SYSTEM 變更列欄位（§3.3 T9）；#10 C11 job 與 SD-NOTIFY 遷移（§8.3 D5、D6）；#11 新增 4 個查詢方法（§2.3.5、§2.4.1）；#12 `ck_orders_quote_parts` 處理 NULL、`ck_payments_snapshot_key`；#13 C8 改 `:threshold`；#14 Hikari（D8）；#15 遷移 `lock_timeout 10s` 與 forward fix；#16 DROP `is_deleted`；#17 C9 兼清舊 `idempotency_keys`；#18 `OrderAggregateArchTest`；#19 E31 permitAll、runner SA 權限（D7、D9）。API 面：B1 G4a 當事人錯角色 → `ROLE_MISMATCH`；I1 `SecurityConfig` 三項（D7）、G1 拋出位置；I2 全域 / 訂單專屬 advice 拆分、程式錯誤改自訂例外；I3 body caching filter 與 JSON 正規化；I4 DTO 型別規則、`accept-float-as-int=false`、進方法前 400 的對映；I5 E15 角色統一；I6 §9.1 改用 PRD testid、補保母退款上傳 testid；I7 E21 註記；I8 provision 擴充（`sitter-setup` / `owner-setup` / `shift-time` / 行程造資料）；S1 null 欄位不輸出；S2 `getApiError`；S3 E11 措辭；S4 / S5 測試補強；S6 `sortOrder`；S7 補款快照為空 → 500；S8 刪除 / 改語意 API 表（§8.4.3）；S9 `max-swallow-size`；S10 伺服器資料相依 400 鎖內重驗；S11 O10 一律另寫一列。CQ-20~23、CQ-40~42 依使用者決定（CQ-21 = B，其餘採建議）改已決；新增 §11.3 GLOBAL 回寫清單；錯誤碼總表 37 項、測試類別 46 個；狀態改回 In Review | 第 1 輪審查（Needs Clarification）與使用者 2026-11-22 決定 |
| 2026-11-22 | 使用者同意之核准後修訂 2026-11-22（狀態維持 Approved）：E26 `description` 去頭尾空白後以 code point 計字數、存去空白值（PRD-009 CQ-13、CQ-17）；§7.2 O11 `ORDER_COMPLETED_BY_OWNER`、O12 `ORDER_AUTO_COMPLETED` 改為通知，O13 文案出處改 PRD-009 BR-20，通知管道統一「站內必寫、Email 依偏好」；E2 補 `lastServiceDate`、`disputeWindowEndsAt`、`visits[].completedAt` / `careLogSubmitted`；E3 歷史分頁補 `status` / `month` 篩選、終態時間排序、`lastServiceDate` / `terminalAt` / `netPaid`，新增 `ix_orders_owner_terminal`；E30 補 `ownerDisplayName`、服務期間、排除淨額 0 的取消單、排序、不分頁、空狀態；§9.1 帳務路由對齊 PRD-009；殭屍關閉通知註明由 SD-FULFILL `closeZombieVisits` 發送；`OrderLogWriter` 列為對外提供；`visits.finished_at` 更名 `completed_at`；`STORAGE_UNAVAILABLE` 來源改 baseline CQ-83；`LockedOrder` 不變 | PRD-008 / 009 / 022 / 028 審查與 baseline 第 3 版（CQ-78~83） |
| 2026-11-22 | 配合 SD-FULFILL 第 1 輪審查同批修訂（狀態依使用者決定退回 In Review）：新增 `OrderQueryService.getOrderContexts`（§2.3.5、§2.4.1，`adminReadable` 與 E27 共用 `AdminOrderAccessPolicy`、`planTitles` 以 `planId` 為鍵的前提寫於 §3.5）；冪等機制與 `idempotency_records` 擁有權移至 SD-GLOBAL-SPEC §2.4（`@Idempotent` 宣告、body caching filter 以 header 辨識、`complete` 不要求訂單鎖、ArchUnit 調整、M28 改寫）；§5.1.1 第 13 段改指向 SD-FULFILL §5.1 第 13–16 段，`createVisits` 改寫 `booking_plan_title`、不寫 `scheduled_at`，C7 `closeZombieVisits` 簽名與 §2.4.2 一致；遷移刪除 `orders` / `modification_requests` / `order_snapshots` 的 `created_by`、`updated_by`（與 `is_deleted`），M31 `BaseEntity` 改寫；§10.4 cleanup 補日誌表與 GCS 物件（交易外刪除）、`plans[].defaultTasks`、行程造資料改指 SD-FULFILL FT1 / FT2；E2 新增 `serverTime`、`completionHint`，E30 新增 `serverMonth`；§6.4 只有 SQLSTATE 23505 對映 409，其餘 500；D5 排程錯開分鐘並說明連線預算；§8.4 補 M26 `findOrdersReadyForAutoComplete`、M32 `findOrdersPendingMediaExpiryWarning`、M33 兩支 journey spec 認領；§9.1 `/owner/orders` 歷史空狀態依 PRD-009 BR-23；SD-GLOBAL-SPEC 新增 §2.4 冪等、§2.5 實體基底、§2.6 錯誤回應與例外對映 | SD-FULFILL §12 CQ-1~4、CQ-10，`SD-FULFILL.data.review.md` 跨 SD 衝突 1–7、`SD-FULFILL.api.review.md` I3、I4、I6 |
| 2026-11-22 | 配合 SD-FULFILL 第 2 輪審查修訂（狀態維持 In Review）：新增 §1.9 PRD-009 後端測試對應（24 條）；§10.3 新增 `OrderHistoryIntegrationTest`、`SitterLedgerIntegrationTest`、`OrderDetailCompletionHintIntegrationTest`，`CompletionIntegrationTest` / `CompletionBasisIntegrationTest` 擴及 PRD-009，刪除 `ZombieVisitCronIntegrationTest`（歸 SD-FULFILL `CloseZombieVisitsIntegrationTest`），類別數 48；§8.3 D5 分鐘表補現有 5 支排程（`cleanup-seed-orders` 刪 job）、FC2 改 27 分、連線預算納入冷啟動（推測性）與 `gcloud scheduler jobs list` 唯讀核對；§5.3 補 `created_by` / `updated_by`；表頭「核准」列改為尚未核准；SD-GLOBAL-SPEC §2.4 補 body caching filter 不讀壞串流的規則 | `SD-FULFILL.api.review.md` 第 2 輪 B2、I13、S14b 殘留矛盾；`SD-FULFILL.data.review.md` 第 2 輪 N3、S1、S3、S5 |
| 2026-11-22 | 使用者核准（與 SD-FULFILL 同批再核准）：狀態 In Review → Approved | 使用者 2026-11-22 |
| 2026-11-22 | 使用者同意之核准後修訂：TS 撰寫回饋（狀態維持 Approved）。新增唯讀測試端點 `GET /api/internal/test-data/orders/{orderId}/inspect`（掛 SD-NOTIFY `NotificationQueryForTest`、SD-FULFILL `FulfillTestInspectionQuery`；`NotificationCommand` 加 `relatedOrderId`）；C1–C10 加可選 `orderId`、自動觸發跳過測試帳號，C7 改用 `findOrderIdsWithZombieVisits(..., CronScope, limit)`；金額格式統一 SD-FRONTEND-SPEC §6.4.1（通知內文同）；PRD-006 選 A（預檢不過三顆報價鈕全停用、額度滿附升級入口）；去頭尾空白統一 `String.strip()`（GLOBAL §2.7）；§10.4 provision-account 多角色 / ADMIN / 無 profile / displayName，sitter-setup / owner-setup upsert 並回傳 id，加 `emailPreferences`、`trustCirclePartnerIds`、`favoriteFillerCount`，cleanup 跨模組範圍；契約：E2 目前 `totalAmount` 與快照單價、E10 / E12 `verifiedAt`、E5 / E31 `serverTime`、E5 `reviewExpired`、E7 / E9 strip、E8 `expectedStatus` 400 / 409 分界；§10.3 補 PRD-006 EX-22、E7 / E9 `ORDER_BUSY`、C1 skipped、PRD-016 EX-13 第二種、EX-20、PRD-023 EX-9，修 `BookingContextIntegrationTest` 涵蓋，新增 `InternalTestDataIntegrationTest`（類別數 49）；新增 §9.3 補定 testid；新增 CQ-24 | TS-005 / 006 / 007 / 009 / 016 / 023 / 024 / 026 / 027 §5 回饋；使用者 2026-11-22 決定 |
| 2026-11-22 | TS 更新回饋小修（狀態維持 Approved）：排程計數以訂單為單位；sitter-setup 陣列依 key 逐項 upsert | TS-006 §5、TS-008 §5 L-13 |
| 2026-11-22 | TS 更新回饋小修（狀態維持 Approved）：inspect `emailStatus` 列舉定義 | TS-009 / TS-022 §5 |
| 2026-11-22 | 使用者同意之核准後修訂：journey TS 回饋（狀態維持 Approved）。E2 報價明細三段（`quote.original`、`quote.adjustments[]`、`quote.totalAmount`）與 testid；ADMIN 唯讀範圍放寬為「`DISPUTED` 或曾有任何待辦」（`AdminOrderAccessPolicy`、`adminReadable`、E27、`ix_admin_tasks_order` 改全索引），寫入仍限 OPEN 待辦 / `DISPUTED`；§9.3 補進行中變更入口、`order-modify-btn-add-item`、變更歷史可點；E2 列出 `cancellation.reasonCode` 列舉、`groups[].bookableFrom` / `bookableTo`、SITTER 限定 `sitterTier` / `modificationPricingMode`；§9.1 O2 後就地重新渲染；inspect `payments[]` 補 `direction` / `purpose` / `amount`、`fulfill.visits` 含 `serviceDate` / `planId`、`emailStatus` 加 `SUPPRESSED_TEST`（C11 對測試收件者不呼叫 Resend）；§10 註明 `DISPUTED` 時以 inspect 計算爭議視窗 | TS-JOURNEY-02 / 03 / 04 §5；使用者 2026-11-22 決定 A、B |
| 2026-11-22 | TS 同步回饋小修（狀態維持 Approved）：報價明細 `amountChange = 0` 的事件不列；`groups[].bookableFrom/To` 雙方都回（等級欄位仍只回 SITTER） | TS-016 MQ-14、TS-023 SS-06 |
| 2026-11-22 | 實作審查回饋（狀態維持 Approved）：E15 註明 `ADMIN_ADJUSTMENT` 跳過 G5 方向檢查、回 409 `PAYMENT_STATE_CONFLICT`，PRD-007 AC-2.4「403 先於 409」範圍限 `MODIFICATION_REFUND` | `docs/reviews/IMPL-ORDER-FULFILL.review.md` #2 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：E3 / E4 回應新增 `serverMonth`（注入 `Clock`、Asia/Taipei、`YYYY-MM`，語意同 E30）；§9.2 歷史分頁月份篩選改為自 `serverMonth` 往前 12 個月 | `docs/reviews/IMPL-ORDER-FULFILL.review.md` #10；使用者 2026-11-22 決定 |
| 2026-11-22 | 實作審查回饋（狀態維持 Approved）：§2.4.2 新增 `VisitQueryService.effectiveServiceDateRanges` 批次查詢，E3 / E4 `lastServiceDate` 與 E30 服務期間改整頁一次查詢，消除逐筆 `listVisits` 的 N+1；回應語意不變 | code review（E3 / E4 N+1） |
| 2026-12-18 | E2E 驗收回饋（狀態維持 Approved）：E19 `requestedContent` / `quotedContent` 新增 `removeVisits[]`（`visitId`、`serviceDate`、`planId`、`planTitle`，含已取消行程），修正同意後協商頁「報價內容」顯示 visitId 前綴；§9.3 補協商頁變更內容 testid | `.e2e-runs/20261217-round2/acceptance.md` O1（TS-JOURNEY-04 J4-16） |
