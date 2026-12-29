# 實作審查：SD-ORDER M40（2026-12-29，BASE eb78d5d → HEAD eb78d5d + 未 commit 工作區）

結論：符合設計（無阻擋問題；1 項文件落後建議與 commit 一起補）

範圍：`git diff eb78d5d`（13 檔）+ untracked 5 檔（`refundAccountHint.ts` / `.test.ts`、`PaymentSection.test.tsx`、`utils/servicePeriod.ts` / `.test.ts`）。純前端 + 1 支後端整合測試；無後端主程式、API、openapi、遷移、`order_logs`、通知變更（符合 M40「範圍」）。

驗證（實際執行）：
- `npx vitest run`：35 files / 367 tests 全過
- `tsc --noEmit -p tsconfig.app.json`、`-p tsconfig.test.json`：0 error（`viewerRole` 必填，四個呼叫端皆有傳，編譯期擋漏傳）
- `eslint`（變更檔）：0 problem
- `JAVA_HOME=jdk21 mvn -q test -Dtest=OrderDetailMediationIntegrationTest`：10 tests, 0 failures（預設 JDK 17 會因 class file 65 失敗，屬環境，非程式問題）

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-007 | AC-1.2 退款帳號提示：SITTER 句（UNPAID / SUBMITTED） | `frontend/src/components/orders/refundAccountHint.ts:14-23`；`PaymentSection.tsx:268`、`:352-356`（`data-testid="payment-refund-account-hint"`，`muted`，位於 block 內） | `refundAccountHint.test.ts:21-31`（48 組真值表 + 只 4 組非 null）；`PaymentSection.test.tsx:117-144` | 符合 |
| PRD-007 | AC-1.2 OWNER 句「請將退款帳號提供給保母」且不出現保母句 | 同上；呼叫端 `OwnerOrderDetail.tsx:350`、`ModificationDetailPage.tsx:429` 傳 `detail.role` | `PaymentSection.test.tsx:126`（互斥斷言）；`ModificationDetailPage.test.tsx:262-277`（依 E2 role 驗呼叫端真的傳 `detail.role`） | 符合 |
| PRD-007 | AC-1.2 ADMIN 兩句皆不出現 | `AdminOrderPage.tsx:335` `viewerRole="ADMIN"`；`refundAccountHint.ts:22` | `PaymentSection.test.tsx:115`、`:127-131`；`AdminOrderPage.test.tsx:602-628`（UNPAID + VOID 兩 block 先斷言存在再數 0，另斷言全頁無兩句） | 符合 |
| PRD-007 | AC-1.2 VERIFIED / VOID / ADMIN_ADJUSTMENT / CHARGE 三角色皆不顯示 | `refundAccountHint.ts:7`、`:19`（只看 purpose + status，不看 direction / method） | 真值表 44 組 null；`PaymentSection.test.tsx:132-136`；`ModificationDetailPage.test.tsx:242-257`（OWNER / SITTER × VOID，先斷言 block 存在） | 符合 |
| PRD-007 | AC-1.2 REFUND 不顯示帳號 | 既有 `accountSnapshot` 只 CHARGE 渲染（未改） | `PaymentSection.test.tsx:137-142` | 符合 |
| PRD-007 | AC-1.2 其餘（上傳表單、400 / 409）| 未變更，既有 | `PaymentSubmissionIntegrationTest`（既有，未重審） | 不在 M40 範圍 |
| PRD-020 | AC-3.7 M1 調解後「應退款 $ 500（未執行）」、新總額 / 已收淨額為議定值 | `modificationDraft.ts:70-79`；`statusLabels.ts:188`；`ModificationDetailPage.tsx:292` | `modificationDraft.test.ts`（−500 / +500 / 0 / 缺值）；`ModificationDetailPage.test.tsx:208-216`（含 `$ 1,000`、`$ 1,500`） | 符合 |
| PRD-020 | AC-3.7 MS「應補款 $ 500（未執行）」 | 同上 | `modificationDraft.test.ts`（+500） | 符合 |
| PRD-020 | AC-3.7 對照組：調解前 AWAITING_REFUND、一般 REJECTED、SETTLED 不加註 | `modificationDraft.ts:76`（經 `isMediatedModification`，非 `status === 'REJECTED'`） | `modificationDraft.test.ts`（含 `SETTLED` + `ADMIN_MEDIATED` 也不加，較 SD 嚴）；`ModificationDetailPage.test.tsx:218-230` | 符合 |
| PRD-020 | AC-3.7「無差額」不加、試算不受影響 | `diffText` 未改；`ModificationPreviewAmounts.tsx:44`、`:57` 仍用 `diffText` | `modificationDraft.test.ts`（`f(0)`、`diffText` 自身） | 符合 |
| PRD-020 | AC-3.7 E19 `newTotalAmount` / `netPaid` / `diff` 調解前後相同（OWNER / SITTER） | 後端無變更（讀 `agreed_*`） | `OrderDetailMediationIntegrationTest.java:409` `mediatedDiffUnchanged`（獨立 `@Test`，`@DisplayName` 以 `PRD-020 AC-3.7` 開頭；M1 exported=true、ADMIN_ADJUSTMENT 500、實際淨額 1000 但 E19 netPaid 1500；MS +500 → O17 CANCELLED；兩 token 結果相等） | 符合 |
| CQ-59 | ADMIN 服務期間同日只顯示一日期 | `utils/servicePeriod.ts:5-12`；`AdminOrderPage.tsx:317` | `servicePeriod.test.ts`（4 案例）；`AdminOrderPage.test.tsx:638-648` | 符合 |

AC 符合：PRD-007 AC-1.2（M40 範圍內子情境）1/1、PRD-020 AC-3.7 1/1、CQ-59 1/1 → 3/3。

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 中（非阻擋，建議同 PR 補） | 文件落後 | `docs/sd/SD-ORDER.md:2317` §9.3 | 「退款帳號提示（2026-12-28，PRD-007 §9.1；待實作，M40）」 | 已實作（`PaymentSection.tsx:353`） | 改「已實作，M40」；M39 前例（commit 6fb8f43 同一 feat commit 把 §9.3「待實作，M39」改「已實作，M39」） |
| 2 | 低 | 文件落後 | `docs/sd/SD-FRONTEND-SPEC.md:352` §6.4.2 | 描述四處「既有內聯寫法」、`OrderListPage.tsx:42` / `SitterLedger.tsx:106` 缺值輸出空白、「改用共用函式為選做」 | 四處皆已改用 `formatServicePeriod`（`OwnerOrderDetail.tsx:288`、`SitterOrderDetail.tsx:419`、`OrderListPage.tsx:43`、`SitterLedger.tsx:108`），缺首日一律「—」 | 把該段現況描述改為「五處皆已改用（M40）」，刪除行號與空白行為敘述；§6.4.2 已寫「建議接受」，行為變更本身不需另決 |
| 3 | 低 | 文件落後（可選） | `docs/sd/SD-ORDER.md:2194` M40 列、`:2569` §11.4 | 協商頁差額函式與「（未執行）」常數未命名（refundAccountHint 有命名） | `modificationDetailDiffText`（`modificationDraft.ts:70`）、`MODIFICATION_NOT_EXECUTED_SUFFIX`（`statusLabels.ts:188`） | 建議順手寫回 M40 列「新增協商頁專用函式 `modificationDetailDiffText`」與常數名，與 `refundAccountHint` 對稱、方便 /trace 與後續 grep；E2E 不依賴名稱，不寫也不影響正確性 |
| 4 | 低 | 全域違反（程式品質） | `frontend/src/components/orders/modificationDraft.ts:1-6`、`:9` | — | 同一模組 `../../api/orderApi` 兩個 `import type`（新增 `ModificationEndedReason` 另起一行） | 併入第 1 行的 `import type { ... }`；eslint 未設 `no-duplicate-imports` 所以沒擋 |
| 5 | 資訊 | 多做（已預期） | `OrderListPage.tsx:43`、`SitterLedger.tsx:108` | §6.4.2 選做，缺值由空白變「—」建議接受 | 已改 | 依 §6.4.2 建議接受；無單元測試覆蓋這兩頁的缺值顯示，但 `servicePeriod.test.ts` 已鎖函式，可接受 |
| 6 | 資訊 | 測試不足（輕微） | `OrderDetailMediationIntegrationTest.java:409-437` | MS「補款 SUBMITTED、AWAITING_SUPPLEMENT」 | 調解前未直接斷言 MS `status=AWAITING_SUPPLEMENT`（由 helper `awaitingSupplement()` 保證；`AdminMediationTestBase.java:80`） | 可選：調解前補一行 `e19(...).get("status") == AWAITING_SUPPLEMENT`，M1 同理；不影響 AC 判定 |

其他檢查（無問題）：
- 判斷集中：`refundAccountHint` 為唯一判斷點，四個 `PaymentSection` 呼叫端（`AdminOrderPage.tsx:332`、`ModificationDetailPage.tsx:426`、`SitterOrderDetail.tsx:539`、`OwnerOrderDetail.tsx:347`）皆只傳 `viewerRole`，未在頁面另寫判斷；原 `direction === 'REFUND'` 無條件段落已移除，src 內保母句只剩常數一處。
- 角色來源：用 E2 `detail.role`（`orderApi.ts:278` 型別 `'OWNER' | 'SITTER' | 'ADMIN'`），未讀 `RoleContext`、未解 JWT（§11.4）。
- `diff` 缺值：後端 `default-property-inclusion: non-null`（`application.yml:28`），不會出現 `null` 繞過 `diff !== undefined` 檢查。
- testid：`payment-refund-account-hint` 無角色前綴，符合 SD-FRONTEND-SPEC §4 付款區塊例外；未新增 `modification-detail-new-total` / `-net-paid`（§11.4 決定不加）。
- 前端規範：無新按鈕 / 表單，提示沿用 `muted`；無新樣式值。
- 文件同步：PRD-007 / PRD-020 / SD-ORDER / SD-FRONTEND-SPEC 已於 eb78d5d 先行核准；TS 回寫屬 /ts 範圍。E2E 部署順序約束（M40 R6-6：新 TS 步驟 spec 不得先於 M40 前端上線）請 /ship 時留意。
