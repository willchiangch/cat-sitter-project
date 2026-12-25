# 實作審查：SD-ORDER §8.4.2 M35（PRD-020）＋ SD-NOTIFY §5.4 / §13.10 N-3（2026-12-25，BASE 971e283 → HEAD 971e283 + 未 commit 工作區）

結論：**需修正**（後端無阻擋問題；前端 1 項中度偏離（E13 503 文案）；其餘為低度問題、設計待釐清與文件落後）

驗證方式：逐檔讀 `git diff 971e283` 與 untracked 新檔；實跑測試（JDK 21）：
- 後端 `mvn -q test -Dtest=MediationIntegrationTest,MediationConcurrencyIntegrationTest,AdminTaskListIntegrationTest,AdminVoidConcurrencyIntegrationTest,OrderDetailMediationIntegrationTest,DisputeAndAdminIntegrationTest,OrderIdentitySecurityTest,NotificationTemplateSeedTest,NotificationMigrationIntegrationTest,NotificationPreferenceIntegrationTest` → EXIT 0（Mediation 14、MediationConcurrency 4、AdminTaskList 3、AdminVoidConcurrency 3、OrderDetailMediation 4、DisputeAndAdmin 23（含 nested）、OrderIdentitySecurity 5、NotificationTemplateSeed 4、NotificationMigration 3、NotificationPreference 8，全數 0 failure）。註：預設 JDK 17 會因 class file 65 失敗，需 JDK 21。
- 前端 `npx vitest run`（AdminNav、mediationLogic、MediationResult、AdminOrderPage、AdminTasksPage、OwnerOrderDetail、PreferencesPage、SitterOrderDetail）→ 8 檔 57 測試全過。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-020 | AC-1.1 導覽與角色 | `frontend/src/components/admin/AdminNav.tsx:13`（非 admin 回 null）、`adminNavItems.ts:2-8`（5 項字面與路由）、`routes.tsx:275-291`（`AdminLayout`、`/admin/sitters` → `/admin/trust-scores`）、`pages/auth/LoginPage.tsx:34-38,56`（ADMIN → `/admin/tasks`）、`routes.tsx:150-153`（`/` RootRedirect） | `AdminNav.test.tsx:57,70,85,100` | 測試不足（登入導頁與 `/` 轉址無單元測試） |
| PRD-020 | AC-1.2 ADMIN 端點越權 | 既有 `@PreAuthorize`（E16/E27/E28/E29） | `OrderIdentitySecurityTest`（`adminEndpointsRejectNonAdmin`：4 端點 × OWNER/SITTER → 403 ROLE_MISMATCH、無資料、DB 不變；無 token 401） | 符合 |
| PRD-020 | AC-1.3 待辦清單 | `AdminOrderService.java:152-180`（status/type 400、`PageParams` max 50、`resolution`/`resolvedAt` 只在 RESOLVED）；`AdminTasksPage.tsx:10-13,82-96` | `AdminTaskListIntegrationTest:43,87,105`；`AdminTasksPage.test.tsx:63,105` | 符合 |
| PRD-020 | AC-1.4 訂單唯讀頁內容 | `AdminOrderService.detail`（:121-149）；`AdminOrderPage.tsx:293-404` | `DisputeAndAdminIntegrationTest` `detailContent`（AdminOrderQuery nested）；`AdminOrderPage.test.tsx:167,208,216,226` | 符合 |
| PRD-020 | AC-1.5 唯讀範圍與寫入不擴大 | `AdminOrderService.mediate`（:194-202，`requireReadable` 先於欄位）、`applyMediation`（:254-257 非 DISPUTED → 409） | `DisputeAndAdminIntegrationTest` `scopeAndWrites` | 符合 |
| PRD-020 | AC-1.6 O16 作廢畫面 | `PaymentSection.tsx:439-443`（「作廢並取消訂單」，PRD-020 §4.4 字面） | 既有 `AdminVoidIntegrationTest`（nested `voidSuccess`）；`AdminOrderPage.test.tsx:177,189` | 符合 |
| PRD-020 | AC-1.7 O16 舊畫面與競爭 | `AdminOrderService.voidInitialPayment`（:83-117）；前端 `PaymentSection.tsx:272-283`（403/409 重抓）、`errorMessages.ts:192-195` | `AdminVoidConcurrencyIntegrationTest:79,90,114`（`OrderLockService` spy + latch，可重現兩種結果） | 符合 |
| PRD-020 | AC-1.8 方案與鎖定不影響 ADMIN | E16/E29 不呼叫 `PlanPolicy`（全檔無呼叫） | `DisputeAndAdminIntegrationTest` `adminWritesIgnorePlan`（SubscriptionLockedOrder nested；ULTIMATE / FREE+逾期 / SUSPENDED 結果字串相等） | 符合 |
| PRD-020 | AC-2.1 O15 登記調解退款 | `AdminOrderService.java:207-216`（頂層 basis、amount）、:302-309（`adjustment_basis = basis`）、:311-318；前端 `AdminOrderPage.tsx:56-203`、`mediationLogic.ts:11-14,42-55` | `MediationIntegrationTest` `o15WithAdjustment`；`AdminOrderPage.test.tsx:264,310` | 符合 |
| PRD-020 | AC-2.2 O17 無已提供服務 | `AdminOrderService.java:319-321` | `MediationIntegrationTest` `o17`；`AdminOrderPage.test.tsx:282` | 符合 |
| PRD-020 | AC-2.3 SUBMITTED 退款標示與上限 | `AdminOrderService.java:240-249`（鎖後判斷）、:265-271（maxAmount = netPaid − 自動補登） | `MediationIntegrationTest` `submittedRefundCap`、`refundDecisionFormat`（前後 `orderState` 全等比對） | 符合 |
| PRD-020 | AC-2.4 有進行中行程 | `AdminOrderService.java:258-263` | `MediationIntegrationTest` `visitInProgress`；`AdminOrderPage.test.tsx:371` | 符合 |
| PRD-020 | AC-2.5 欄位驗證 | `AdminOrderService.java:207-226`、`OrderRequestValidator.requiredText:65-71`（strip + code point） | `MediationIntegrationTest` `fieldValidation`（含 U+3000、emoji 501/500、100.0/100.5）、`transitionalAdjustmentBasis`；`AdminOrderPage.test.tsx:237,249` | 符合 |
| PRD-020 | AC-2.6 兩位 ADMIN 同時調解 | 訂單鎖 + 鎖後 DISPUTED 重驗（:256） | `MediationConcurrencyIntegrationTest` `secondAdminAfterFirst`、`twoAdminsRace`（真兩執行緒） | 符合 |
| PRD-020 | AC-2.7 冪等 | `support.claim` / `support.complete`（:200,:349） | `MediationIntegrationTest` `idempotency`（回放 JSON 全等、副作用各 1、改金額 422、缺 key 400） | 符合 |
| PRD-020 | AC-2.8 與保母開始行程競爭 | 同訂單鎖 | `MediationConcurrencyIntegrationTest` `startVisitVsMediationOrdered`、`startVisitVsMediationRace` | 符合 |
| PRD-020 | AC-3.1 ORDER_MEDIATED 通知 | `AdminOrderService.java:344`、`OrderNotifier.mediationParams:54-56`；範本 `V20261224_10` | `MediationIntegrationTest` `mediatedNotification`（內容字面、類別、mandatory、偏好 SKIPPED） | 符合 |
| PRD-020 | AC-3.2 補款作廢通知不可關閉 | `AdminOrderService.java:345-348` | `MediationIntegrationTest` `supplementVoided` | 符合 |
| PRD-020 | AC-3.3 飼主 / 保母看到調解結果 | `OrderDetailService.mediation:177-200`；`MediationResult.tsx`；`OwnerOrderDetail.tsx:325-331`、`SitterOrderDetail.tsx:462-468` | `OrderDetailMediationIntegrationTest` `o15Mediation`、`legacyBasisFallback`、`nonMediatedHasNoMediation`；`MediationResult.test.tsx:29,57`、`OwnerOrderDetail.test.tsx:63,96`、`SitterOrderDetail.test.tsx` | 符合 |
| PRD-020 | AC-3.4 O17 取消結果與 ADMIN 頁 | 同上；`AdminOrderPage.tsx:313-315`；`statusLabels.ts:118`（ADMIN_MEDIATED「平台調解後取消」） | `OrderDetailMediationIntegrationTest` `o17Mediation`；`OwnerOrderDetail.test.tsx:83`；`AdminOrderPage.test.tsx:394` | 符合 |
| PRD-020 | AC-3.5 通知寫入失敗整筆回滾 | 同交易 enqueue | `MediationIntegrationTest` `enqueueFailureRollsBack`（`callRealMethod` 後拋例外，證明已寫入後仍回滾；冪等紀錄刪除） | 符合 |
| SD-NOTIFY | §5.4 `V20261224_10` | `db/migration/V20261224_10__notify_templates_prd020_010.sql`（版號接續 `V20261220_10`、`SET lock_timeout`、只 UPDATE 兩列、未改舊遷移） | `NotificationMigrationIntegrationTest`（版號成功、兩列 ACTIVE、content 全文）；`NotificationTemplateSeedTest` `orderMediatedOutcomeLabel`（已結案 / 已取消 / 缺值三案） | 符合 |
| SD-NOTIFY | §6.3 NA7 / NA8 REFERRAL（N-3） | `NotificationPreferenceService.java:31,40-48,55`（三類固定順序、單次 IN 查詢）、`NotificationPreferenceValidator.java:28-30` | `NotificationPreferenceIntegrationTest`（三類順序、已存列、`SERVICE_RECORD` 400、`referralToggle` → TRUST_CIRCLE_INVITED SKIPPED_PREFERENCE / 重開 PENDING） | 符合 |
| SD-NOTIFY | §9.1 `/preferences` 信任圈與轉介 | `PreferencesPage.tsx:29-34`（label、testid、說明字面同 SD-NOTIFY:973）、:158 `Object.hasOwn` | `PreferencesPage.test.tsx:55,68,79` | 符合 |

PRD-020 AC：符合 20 / 21（AC-1.1 測試不足）；SD-NOTIFY 3 / 3。

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 中 | 偏離設計 | `frontend/src/components/orders/PaymentSection.tsx:67`（`ErrorText context="payment"`）＋ `api/errorMessages.ts:269-271` | SD-ORDER §9.1 `/admin/orders/:orderId`：E13 503 只影響圖片位置「憑證圖片暫時無法載入，請稍後再試」（PRD-020 EX-18） | 檢視憑證失敗走 `payment` 情境，`STORAGE_UNAVAILABLE` 顯示「上傳失敗，請重試」（飼主 / 保母頁同樣錯） | `ProofImage` 改用專屬情境（如 `proofView`）→「憑證圖片暫時無法載入，請稍後再試」，補 AdminOrderPage / PaymentSection 單元測試 |
| 2 | 低 | 設計問題 | SD-ORDER §6.3 E2 `mediation.adjustments[]`；`OrderDetailService.java:197` + `Payment` 無 `createdAt` 欄位（DB `DEFAULT now()`，`V20261122_01:178`） | `adjustments[]` 依 `created_at`、`id` 正序；E29 回應「先自動補登、後手動」 | 同一次調解的所有 ADMIN_ADJUSTMENT 列 `created_at` = 交易開始時間，完全相同 → E2 順序由隨機 UUID 決定，可能手動在前（實作者決定 5 屬實） | SD 改排序鍵為 `created_at, (source_payment_id IS NULL), id`（補登在前），或明寫順序不保證；改了再要求程式跟進，`OrderDetailMediationIntegrationTest.o15Mediation` 補順序斷言 |
| 3 | 低 | 設計問題 | SD-ORDER §11.4「調解結果的資料來源」列（:2461） | §11.4 寫 `order_logs` 的 `created_at`；§6.3 E2 / R4-2 寫 `mediatedAt` 取 `completed_at` / `cancelled_at` | 程式照 E2（`OrderDetailService.java:196`），測試以 +7 分鐘證明不取 log 時間 | 改 §11.4 為終態時間，程式不動（實作者決定 6 合理） |
| 4 | 低 | 設計問題 | SD-ORDER §9.4「E16 / E29 403 FORBIDDEN（範圍外）」列 | E16 403 有「待辦已關閉」與「範圍外」兩種文案 | E16 的 G5 只檢查 payment 為 INITIAL 且有 OPEN 待辦（`AdminOrderService.java:88-91`），不走 `AdminOrderAccessPolicy`，不存在「範圍外」403；前端一律「此待辦已處理，無法作廢」（`errorMessages.ts:193`） | 前端合理；SD §9.4 範圍外列改為只適用 E29 |
| 5 | 低 | 設計問題 | SD-ORDER §6.3 E29 欄位表 | 頂層 `basis` 「缺欄（不是空字串）」才退回；`adjustment` 只有 `amount` | JSON `null` 視同缺欄退回 `adjustment.basis`（`AdminOrderService.java:233-241`）；`adjustment: {}` → 400 `field=adjustment.amount` | 兩者都合理（record 無法區分缺鍵與 null，且與 E2 舊資料「缺鍵或 null」一致）；SD 補註兩句 |
| 6 | 低 | 設計問題 | SD-ORDER §9.1 稽核紀錄；PRD-020 §4.3 第 2 點「動作、操作者角色、時間」 | 未定 `actionType` 顯示文字 | 顯示英文碼 `ORDER_MEDIATED（平台）`（`AdminOrderPage.tsx:397`） | 可接受；若要中文，SD 補 actionType 對照表後再改 |
| 7 | 低 | 多做 | `AdminNav.tsx:16`、`AdminOrderPage.tsx:153,183,187` | SD §9.1 / §9.3 未列 | 自加 `admin-nav`、`admin-mediation-input-amount-error`、`admin-mediation-confirm-dialog-outcome`、`admin-mediation-confirm-dialog-amount` | 無害，建議補進 SD-ORDER §9.3（TS-020 重寫可直接用） |
| 8 | 低 | 測試不足 | `LoginPage.tsx:34-38,56`、`routes.tsx:150-153` | AC-1.1 ADMIN 登入後進 `/admin/tasks`；`/` 對 ADMIN 轉 `/admin/tasks`（SD-FRONTEND-SPEC §2.13） | 實作正確（帳密、Google、WebAuthn 都走 `applyAuthResponseAndRedirect`），無單元測試 | 補 `getRedirectTarget` / RootRedirect 測試，或留給 TS-020 E2E |
| 9 | 低 | 偏離設計（程式品質） | `backend/.../OrderNotifier.java:52-53` | — | 新增 `mediationParams` 插在 `proofLabel` 的 javadoc 下方，`proofLabel` 失去註解、`mediationParams` 有兩段 javadoc | 把「憑證用途標籤」註解移回 `proofLabel` 上方 |
| 10 | 低 | 文件落後 | `docs/sd/SD-ORDER.md:8`、`docs/sd/SD-NOTIFY.md:7` | — | 表頭涵蓋 PRD 仍寫 PRD-020 / PRD-014 / PRD-010「In Review」，實際 2026-12-25 已 Approved（PRD-020:272、PRD-014:394、SD-ORDER:2557） | 改表頭狀態 |
| 11 | 低 | 文件落後 | `docs/test-scenario/TS-008-service-execution.md:196` V-58 | SD-ORDER §9.1 Q-3 / CQ-56：ADMIN 行程改由 E27 `visits[]`、不展開檢核項 | e2e 已改（`visit-lifecycle.spec.ts`），TS 仍寫 F1 與檢核項 | `/ts` 同步 V-58 |
| 12 | 低 | 文件落後 | `docs/test-scenario/TS-014-notification-center.md:257` NP-01 | SD-NOTIFY §13.10 N-5：三個開關 | e2e 已改三個開關，TS 仍寫「只有兩個開關」 | `/ts` 同步 NP-01 並補 AC-3.7 REFERRAL 情境 |
| 13 | 低 | 文件落後 | `docs/test-scenario/TS-JOURNEY-04-order-modification-negotiation.md:125` J4-32（交辦稱 TS-024，實際在 TS-JOURNEY-04） | E29 頂層 `basis` 必填 | e2e 已改送 `{ basis }`，TS 仍寫 body `{}` | `/ts` 同步 J4-32，並結案 :162「依賴未重寫的 PRD-020」 |
| 14 | 低 | 文件落後 | TS-020 | SD-ORDER §1.10 註記 | 仍是舊版「內部信用指標」 | `/ts` 重寫（已知） |

### 實作者自行決定的判斷

| # | 決定 | 判斷 | 依據 |
|---|------|------|------|
| 後 1 | 退款涵蓋檢查移到鎖後；非 DISPUTED 缺標示回 409 | 合理（是修正） | E29 錯誤順序：L → 409 狀態 → 409 行程 → 400 refundDecisions；`AdminOrderService.java:254-264` |
| 後 2 | 頂層 basis JSON null 視同缺欄 | 合理，SD 補註（#5） | |
| 後 3 | adjustment 缺 amount → 400 `field=adjustment.amount` | 合理，SD 補註（#5） | |
| 後 4 | refundDecisions 重複 paymentId → 400 | 合理；SD E29 欄位表原本就寫「同一 paymentId 重複 → G6 400」，屬照 SD 寫，不是新規則 | `AdminOrderService.java:222-224` |
| 後 5 | adjustments[] 同時間由 UUID 決定順序 | 屬實，設計問題（#2） | |
| 後 6 | mediatedAt 照 E2 | 合理，§11.4 要改（#3） | |
| 後 7 | 非調解終態以 Hibernate statement 計數斷言不查 log | 合理；同一訂單切換 `completed_by` 前後差 1 句，有效 | `OrderDetailMediationIntegrationTest.nonMediatedHasNoMediation` |
| 後 8 | 補登列 `adjustment_basis` 維持「已匯出退款補登（作廢 {id}）」 | 合理；SD 未規定此欄內容，畫面以 `source` 加固定文字，E2 basis 退回只取 MANUAL 列（`OrderDetailService.java:189-191`），不會外洩到畫面 | |
| 後 9 | spy stub 用 `AopTestUtils` | 合理，不影響斷言（AC-3.5 測試先 `callRealMethod` 再拋，回滾驗證有效） | |
| 後 10 | openapi schema 改名 `OrderMediation`、`AdminTaskListItem` | 合理；舊檔 E27 / E28 同名 `AdminTaskItem` 撞名，只剩一份。Java 類名不變，SD M35 不用改 | `docs/api/openapi.json` |
| 前 1 | E16 403 一律「此待辦已處理，無法作廢」 | 合理（#4） | |
| 前 2 | E16 400 reason「請填寫原因（最多 200 字）」 | 合理；PRD-007 EX-6 只寫「欄位下方錯誤訊息」，沒有字面可沿用 | |
| 前 3 | 稽核 actionType 顯示英文碼 | 可接受，設計缺口（#6） | |
| 前 4 | 確認框標題「確認調解」、鈕「確認送出」 | 合理，PRD / SD 未定 | |
| 前 5 | 訂單編號前 8 碼大寫 | 合理，與 `SitterLedger.tsx:102` 及既有 e2e PS-17 一致；建議 SD 寫明 | |
| 前 6 | `/admin/*` 不放寬 390px | 合理；SD-FRONTEND-SPEC §2.13 / :296 只要求行動版不破版，導覽 `flexWrap` | |
| 前 7 | 空區塊不渲染、稽核空顯示「尚無紀錄」 | 合理，符合 §9.1「各區塊無資料時不渲染」 | |
| 前 8 | 變更紀錄讀 E27 modifications、不連結 | 合理；協商頁路由只開放 OWNER / SITTER。§9.3「歷史項可點」對 ADMIN 不適用，SD 宜註明 | |
| 前 9 | 登入導頁無單元測試 | 測試不足（#8） | |
| e2e | V-58、notification-preferences、J4-32 | **沒有弱化**。V-58 隨 CQ-56 拿掉檢核項展開，改驗日期 / 方案 / 狀態 / 無日誌連結，且把禁止元素擴大到所有 `button`（更嚴）；偏好頁 REFERRAL 從隱藏類別移出並加三開關斷言，屬規格變更；J4-32 只補必填 `basis`，斷言不變 | |

### 其他確認（無問題）

- 安全：身分取自 token（`CurrentActor.fromToken()`）；範圍外 403 先於欄位驗證（`mediate` :197-199）；回應與 log 沒有敏感資料。
- 資料：無新 schema；遷移版號接續、沒改舊檔；金額是 INT；時間用 `OffsetDateTime` / `clock.now()`，沒有 `LocalDateTime.now()`。
- 併發：E29 / E16 在訂單鎖內重驗；同交易寫 `order_logs` 與 outbox（AC-3.5 驗證回滾）。
- 前端：用專案 `Button`、CSS variables；調解送出有 `pending` 停用，防重送；冪等 key 在確認時才產生、內容變了才換（`AdminOrderPage.tsx:87-90`）；`ORDER_BUSY` / `IDEMPOTENCY_IN_PROGRESS` 由 `postIdempotent` 自動同 key 重試（`api/idempotency.ts:52`）；§9.4 文案逐條對過（`errorMessages.ts:189-217`）；依據用 React 文字節點 + `pre-wrap`。
- 相容：M35 過渡（`adjustment.basis` 退回）與 O-9 反向相容（新前端有金額時另送 `adjustment.basis`，`mediationLogic.ts:53`）都已實作並有測試。
