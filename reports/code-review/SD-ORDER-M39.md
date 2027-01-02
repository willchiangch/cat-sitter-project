# 實作審查：SD-ORDER M39 調解結束變更 endedReason（2026-12-27，BASE 53f3284 → HEAD 53f3284 + 未 commit 工作區）

結論：符合設計（無阻擋問題；有 1 項測試不足、2 項文件落後，皆非阻擋）

範圍：`git diff 53f3284`（15 檔）＋ untracked 4 檔（`ModificationEndedReason.java`、`domain/model/order/ModificationEndedReasonTest.java`、`OrderSections.test.tsx`、`ModificationDetailPage.test.tsx`），branch `feature/sd-order-m39-mediation-ended-reason`。

驗證：
- 後端 `mvn -q test -Dtest=OrderDetailMediationIntegrationTest,ModificationEndedReasonTest,OrderAggregateArchTest`：9 + 16 + 8 = 33 tests，0 failure / 0 error（surefire XML 確認）。未跑全量後端。
- 前端 `npx vitest run`：32 files / 293 tests 全過；`tsc --noEmit` 無錯。
- `docs/api/openapi.json` 語意 diff：只新增 `ModificationSummary.properties.endedReason` 與 `Detail.properties.endedReason`（`type: string`），無其他變動。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-020 | AC-3.6 E19（OWNER / SITTER / ADMIN token）M1 `REJECTED` + `ADMIN_MEDIATED` | `ModificationRequest.java:119`、`ModificationQueryService.java:81,88` | `OrderDetailMediationIntegrationTest.java:261`（三種 token 迴圈，另斷言 `allowedActions=[]`、無 `rejectReason`） | 符合 |
| PRD-020 | AC-3.6 E18 M1 | `ModificationQueryService.java:58` | `OrderDetailMediationIntegrationTest.java:261`（OWNER / SITTER / ADMIN） | 符合 |
| PRD-020 | AC-3.6 E27 `modifications[]` M1 | 同 `summaries()`（E27 共用，`ModificationQueryService.java:58`） | `OrderDetailMediationIntegrationTest.java:261`（並斷言 E27 列與 E18 列全等） | 符合 |
| PRD-020 | AC-3.6 三方變更歷史「平台調解結束」+ 說明 | `OrderSections.tsx:178-193`（OWNER / SITTER 共用）、`AdminOrderPage.tsx:359-374`；文字 `statusLabels.ts:179-205` | `OrderSections.test.tsx:69`、`AdminOrderPage.test.tsx:564` | 符合 |
| PRD-020 | AC-3.6「非紅字拒絕樣式」（CQ-15 / CQ-58：`data-tone`、`data-ended-reason`） | `statusTone.ts:75`、`StatusChip.tsx:26-29` | `OrderSections.test.tsx:69,80`、`AdminOrderPage.test.tsx:564,575`、`ModificationDetailPage.test.tsx:92,109` | 符合 |
| PRD-020 | AC-3.6 ADMIN 頁 M0 / M1 列不可點 | `AdminOrderPage.tsx:345-350`（`div`，無 `role` / `href`） | `AdminOrderPage.test.tsx:585`（tagName、role、href、列內 `a[href]`=0） | 符合 |
| PRD-020 | AC-3.6 協商頁 M1 狀態 + 說明 + 無動作按鈕 | `ModificationDetailPage.tsx:243-255`；按鈕依 `allowedActions`（後端 `ModificationQueryService.java:110-115` 對 COMPLETED / CANCELLED 回 `[]`） | `ModificationDetailPage.test.tsx:92`（OWNER / SITTER） | 符合；測試不足（見 #1） |
| PRD-020 | AC-3.6 對照 M0：E18 / E19 / E27 不輸出 `endedReason` | `ModificationRequest.java:119`（`agreed_at` null → null，non-null 不輸出） | `OrderDetailMediationIntegrationTest.java:261`（`has("endedReason")` 為 false，非只看值） | 符合 |
| PRD-020 | AC-3.6 對照 M0：三方列 / 協商頁「已拒絕」、無說明 | 同上前端位置 | `OrderSections.test.tsx:80`、`AdminOrderPage.test.tsx:575`、`ModificationDetailPage.test.tsx:109` | 符合 |
| PRD-020 | AC-3.6 O17 M2：E19（OWNER）+ 飼主列 | 同上 | `OrderDetailMediationIntegrationTest.java:306`（E19 / E18 / E27）；畫面同 `OrderSections.test.tsx:69` | 符合 |

AC-3.6 斷言 10 / 10 符合。

## 規格逐項核對

| 項目 | SD 出處 | 程式 | 結果 |
|------|---------|------|------|
| 推導式 `REJECTED ∧ agreed_at ≠ null`，單一來源、回傳列舉 | §3.3 | `ModificationRequest.java:119`、`ModificationEndedReason.java`；Service 只呼叫 `m.endedReason()`（`ModificationQueryService.java:88-91`），無另寫條件；前端只比對 API 欄位 | 符合 |
| 真值表單元測試（8 狀態 × agreed_at 有 / 無） | §10.3 | `ModificationEndedReasonTest`（`@EnumSource` 兩組，16 case） | 符合 |
| 對照案：E21 拒絕 QUOTED、`AWAITING_SUPPLEMENT → EXPIRED`（C6）、`SETTLED` 不輸出；SYSTEM 列（T9）經 E29 → `ADMIN_MEDIATED` | §10.3 | `OrderDetailMediationIntegrationTest.java:321`（三組皆以 SQL 確認 `agreed_at` 狀態再斷言鍵不存在）、`:351`（SYSTEM 列 + 其來源 EXPIRED 列對照） | 符合 |
| E18 / E19 / E27 null 不輸出 | §6.3、§11.4 CQ-18 | DTO 無 `@JsonInclude(ALWAYS)`，沿用全域 non-null；測試以 `has()` 斷言 | 符合 |
| `endedReason=ADMIN_MEDIATED` 時 `allowedActions=[]`、`rejectReason` 不輸出 | §6.3 E19 | 測試 `:261`、`:306`、`:351` 皆斷言 | 符合 |
| testid `modification-history-status-{id}`、`modification-history-mediated-note-{id}`、`modification-detail-status`（補屬性）、`modification-detail-mediated-note`（`role="status"`） | §9.3 | `OrderSections.tsx:181,188`、`AdminOrderPage.tsx:362,369`、`ModificationDetailPage.tsx:247,252` | 符合 |
| 列內子元素不得用 `modification-history-item-` 前綴 | §9.3 R5-B1 | 全部子元素 testid 皆為 `modification-history-status-` / `-mediated-note-` | 符合（`OrderSections.test.tsx:99`、`AdminOrderPage.test.tsx:585` 以前綴選擇器計數 = 列數） |
| `StatusChip` 一律輸出 `data-tone`；`dataAttrs` 通用 prop，無領域專屬 prop | CQ-58、SD-FRONTEND-SPEC §6.4 | `StatusChip.tsx:10,26,29`；`{...dataAttrs}` 在固定屬性之前展開，不能覆寫 `data-testid` / `data-status` / `data-tone` | 符合 |
| 文字 / 色調函式只放 `statusLabels.ts` / `statusTone.ts`，三頁不得各自判斷 | §9.2、SD-FRONTEND-SPEC §6.4 | 三頁皆呼叫 `modificationDisplayLabel` / `modificationTone` / `modificationChipDataAttrs` / `isMediatedModification`；全前端已無直接 `modificationStatusLabel` 呼叫點（除 `statusLabels.ts:195` 內部） | 符合 |
| ArchUnit：`setAgreedAt` 只能由 `ModificationService` 呼叫（必做） | M39、§10.3 | `OrderAggregateArchTest.java:92`；目前 main 唯一呼叫點 `ModificationService.java:315`，T9 走 builder `OrderCronItemProcessor.java:233` | 符合 |
| openapi 重匯出（`ModificationSummary` 8 → 9 欄、`Detail` 加欄） | M39 | 語意 diff 僅兩處新增 | 符合 |
| 不改狀態機 / E29 寫入 / 無遷移 / 無 order_logs / 通知 | M39 | `AdminOrderService` 未在 diff；無 migration 檔 | 符合 |

## 指定判斷：協商頁調解結束 + 帶 payment（已 VOID 退款）時 PaymentSection 是否出現動作按鈕

結論：不會出現任何改變狀態的動作按鈕，不違反 AC-3.6。理由（逐條讀碼）：

1. E29 把該訂單所有 open payment 轉 `VOID`：`AdminOrderService.java:284-290`（`p.isOpen()` → `voidPayment`），所以 M1 / M2 / SYSTEM 列的退款 payment 調解後一定是 `VOID`。`ADMIN_ADJUSTMENT` 只帶 `source_payment_id`，不帶 `modification_request_id`，不會被協商頁 `filter`（`ModificationDetailPage.tsx:430`）選進來。
2. PaymentBlock 按鈕全由 E10 `allowedActions` 決定：`PaymentViews.java:64-79`，`UPLOAD` 需 `UNPAID`、`VERIFY` / `REJECT` 需 `SUBMITTED`；`VOID` 一律空陣列 → `proof-submit-btn`（`PaymentSection.tsx:347`）、`btn-verify-payment` / `btn-reject-payment`（`:358`）都不渲染。
3. 退款爭議連結 `payment-refund-dispute-link`：`ModificationDetailPage.tsx:431-435` 對 OWNER 且訂單非 `DISPUTED`（調解後是 COMPLETED / CANCELLED）會傳 `refundDisputeHref`，但 `PaymentSection.tsx:384-386` 另要求 `status === 'UNPAID' || actions.includes('VERIFY')`，`VOID` 兩者皆不成立 → 不渲染。
4. `adminCanVoid` 協商頁未傳；且限 `INITIAL` + `SUBMITTED`。
5. 「款項爭議」區塊：`allowedActions` 不含 `PAYMENT_DISPUTE`，`disputeAvailableAt` 只在 payment `SUBMITTED` 時有值（`OrderDetailService.java:374-381`），`VOID` → null → 不渲染。
6. 殘留的 `Button`：`SubmissionHistory` 每筆憑證的「檢視憑證」（`PaymentSection.tsx:59-66`，M1 在 AC-2.1 流程中保母有上傳退款憑證，所以會出現，並標「已作廢」，`PaymentQueryService.java:63`）與頁尾「返回訂單」（`ModificationDetailPage.tsx:501`）。兩者都是唯讀 / 導覽，不改任何狀態；PRD-016 終態唯讀明細本來就有，視為非「動作按鈕」。若使用者要求字面上「零 button」，屬設計待釐清，不是實作偏離。

但前端測試沒覆蓋這條路徑（見問題 #1）。

## 實作者回報差異判斷

| 差異 | 判斷 | 理由 |
|------|------|------|
| DTO `endedReason` 用 `String` | 不偏離 | SD §6.3 契約是 JSON 字串值 `"ADMIN_MEDIATED"`；§3.3 只要求「衍生方法回傳列舉」，已在 domain 層做到（`ModificationRequest.java:119`）。同 DTO 的 `type` / `status` / `initiatedBy` 也都是 `String`，一致。副作用：openapi 只有 `type: string`、沒有 `enum`（資訊，非問題）。 |
| 前端多 `isMediatedModification`、`modificationChipDataAttrs` | 不偏離、不算多做 | 兩者都放在 `statusLabels.ts`，正是 SD §9.2 / SD-FRONTEND-SPEC §6.4「判斷只放 statusLabels / statusTone，三頁不得各自判斷」的落實；沒有新行為、新 API、新欄位。`statusTone.ts` 新 import `statusLabels.ts`，`statusLabels.ts` 不反向 import，無循環。 |
| ArchUnit 多一條反向「ModificationService 必須呼叫 setAgreedAt」 | 不偏離、不算多做 | 只是測試，防止 setter 改名 / 移除後主規則永遠空轉通過，強化 SD 要求的不變式檢查；無產品行為。注意：日後若 E23 改用其他方式寫 `agreed_at`（例如改 builder 或 domain method），這條會紅，需同步改規則，屬預期。 |

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 低 | 測試不足 | `frontend/src/pages/shared/ModificationDetailPage.test.tsx:92-107` | §10.3「調解結束無動作按鈕」；AC-3.6「無任何動作按鈕」 | fixture `modOf` 沒有 `payment`，`PaymentSection` 整段不渲染，等於沒測 AC-2.1 實際情境（M1 帶已 VOID 退款 + 已作廢憑證）；斷言只涵蓋 `[data-testid^="modification-btn-"]` 與 `payment-dispute-btn-submit`，沒涵蓋 `btn-verify-payment`、`btn-reject-payment`、`proof-submit-btn`、`payment-refund-dispute-link`、`payment-dispute-available-at` | 補一個 case：`modOf({ endedReason: 'ADMIN_MEDIATED', payment: { direction: 'REFUND', status: 'VOID', ... } })`，mock `usePaymentsQuery` 回 `status: 'VOID'`、`allowedActions: []`，並 mock `useSubmissionsQuery` 回一筆 SUBMITTED；OWNER 角色下斷言上列 5 個 testid 皆為 null |
| 2 | 低 | 文件落後 | `docs/sd/SD-ORDER.md:2300-2303`（§9.3 四列） | M38 慣例：實作後把「待實作」改「已實作」（`SD-ORDER.md:2313-2316`） | 四列仍標「待實作，M39」 / 「屬性待補，M39」 | 改為「已實作，M39」；同時 §1 AC 對應表 `SD-ORDER.md:282` 可補前端測試檔名（現只寫「前端元件測試（§10.3）」，可接受） |
| 3 | 低 | 文件落後（非開發 agent 範圍） | PRD-020 §9 影響表 `PRD-020-admin-dashboard.md:250-253` | PRD-016 §4.6、PRD-024 §4.5、TS-020 §2.6、TS-JOURNEY-04（選擇性）需回寫 `endedReason` / 「平台調解結束」 | `grep` 四份皆無「平台調解結束」 | PRD-016 / PRD-024 由主流程回寫（需使用者核准）；TS-020 走 `/ts`。不擋本 PR 程式合併，但 `/e2e-write` 前 TS-020 必須先補 |

資訊（不列問題）：
- ArchUnit 只守 setter；`ModificationRequest.builder().agreedAt(...)` 目前只在 `OrderCronItemProcessor.java:233`（T9），SD §3.3 已明文接受 T9 走 builder。日後若有人在別處 builder 造出 `REJECTED + agreedAt` 的列，規則抓不到，仍由整合測試對照案把關。
- `OrderDetailMediationIntegrationTest.endedReasonO17` 用 `awaitingRefund()`（減少 1 筆行程），AC 敘述為「減少 V3、V4」；推導只看 `status` / `agreed_at`，與減少筆數無關，API 層等價，畫面層由 TS-020 驗。
- `StatusChip` 全站一律多輸出 `data-tone`，純新增屬性，不影響既有 E2E 選擇器。

## 統計

- AC-3.6 斷言：10 / 10 符合
- 偏離設計 0、多做 0、設計問題 0、測試不足 1、全域違反 0、文件落後 2
- 阻擋問題：無
