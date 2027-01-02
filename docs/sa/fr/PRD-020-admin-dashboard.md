# PRD-020: ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-05-09（2026-12-24 依審查第 1 輪拆卡改寫） |
| 歸屬 SD | SD-ORDER（使用者決定 2026-12-24，CQ-11；`docs/sd/00-SD-PLAN.md` §0 已回寫） |
| 測試情境 | TS-020 |
| 相依 PRD | PRD-000（ADMIN 獨立帳號、只能 WebAuthn 登入，主流程 G）；PRD-007（O16 作廢的後端規則 BR-16、BR-24、BR-25、EX-25~27、EX-30，本卡只提供畫面）；PRD-008（行程狀態、`IN_PROGRESS` 行程、調解後開始行程被拒）；PRD-009（`COMPLETED` 基本畫面、CQ-14 把調解結果區塊與 O17 取消結果交本卡）；PRD-014（通知投遞、偏好、不可關閉類別）；PRD-022（照護日誌唯讀）；PRD-024（§4.5 委託本卡的調解行為、BR-10、BR-14、BR-15）；PRD-017（實名認證審核與停權，本卡只放入口）；PRD-018（敏感詞庫，本卡只放入口）；PRD-012（ADMIN 人工開通訂閱，本卡只放入口）；PRD-029（保母管理清單與內部信用指標，本卡只放入口） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（ADMIN 權限，CQ-8）、§1.2（ADMIN 唯讀範圍，CQ-18、CQ-84）、§2.2（訂閱鎖定 / 停權只擋新生意）、§3.1（`DISPUTED`、`cancelledBy`）、§3.2 O15、O16、O17、取消的共同附帶動作（CQ-65）、`DISPUTED` 凍結（CQ-48、CQ-57）；§3.3（`ADMIN_ADJUSTMENT`、`SUBMITTED` 只能由 ADMIN 作廢）；§3.4（`AWAITING_*` → `REJECTED`）；§3.6（鎖、稽核、通知、冪等、`admin_tasks`）；§3.7（錯誤碼與判斷順序）；§4（已收淨額，CQ-34） |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。
> 本卡範圍（使用者決定 2026-12-24，CQ-1）：ADMIN 後台導覽、待辦清單、訂單唯讀頁、O16 作廢畫面、O15 / O17 調解畫面與調解結果呈現。訂單狀態轉移的 API 全部屬 SD-ORDER（E16、E27、E28、E29；使用者核准 2026-11-22），本卡定義畫面、操作流程與可觀察結果。訂閱人工開通 / 展期併入 PRD-012；內部信用指標與保母管理清單另立 PRD-029；實名認證審核、停權、敏感詞只放入口並引用 PRD-017 / PRD-018，不重複規則。

---

## 1. 背景與目的

MVP 不做自動化的付款核對、退刷與爭議裁決，訂單卡住時由平台管理員（ADMIN）人工處理：首次付款長時間待核對時作廢並取消（O16），款項爭議（O14）或服務爭議（O13）時調解結案（O15 / O17）。PRD-007、PRD-024、PRD-009 已定義這些轉移的後端規則，並把 ADMIN 操作的畫面交給本卡。本卡讓 ADMIN 能從待辦清單找到需要處理的訂單、唯讀檢視全部相關資料、送出作廢或調解，並讓飼主與保母看到調解結果。

## 2. 使用者故事

- **US-1** 身為 ADMIN，我希望看到所有待處理的待辦（首次付款待核對、款項爭議、服務爭議），依建立時間由舊到新，以便先處理等最久的。
- **US-2** 身為 ADMIN，我希望唯讀檢視訂單的報價、行程、付款與憑證、變更歷史、待辦與稽核紀錄，以便判斷如何處理。
- **US-3** 身為 ADMIN，我希望在首次付款待核對的訂單上作廢付款並取消訂單，但不能代替保母確認收款。
- **US-4** 身為 ADMIN，我希望在雙方達成共識後調解結案：標示已上傳的退款是否已實際匯出、視需要登記一筆調解退款、寫下調解依據，由系統依行程決定訂單結案或取消。
- **US-5** 身為飼主或保母，我希望在訂單頁看到平台調解的結果與依據，並收到通知。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 看到 ADMIN 後台導覽 | ✗（不顯示） | ✗（不顯示） | ✓ | ✗ | 無 |
| 待辦清單（E28） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ 全部待辦 | ✗ 401 | 無 |
| 訂單唯讀頁（E27，含 E10 / E12 / E13 付款、憑證、收款帳號快照） | ✗ 403 `ROLE_MISMATCH`（走本人訂單頁 E2） | ✗ 403 `ROLE_MISMATCH`（同左） | 限可讀範圍：訂單 `DISPUTED`，或曾有任何 ADMIN 待辦（不論 OPEN / RESOLVED、不論訂單狀態）；範圍外 403 `FORBIDDEN`；不存在 404 | ✗ 401 | 無 |
| 作廢首次付款並取消訂單（O16，E16） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | 限 `purpose=INITIAL` 且有 OPEN 首次付款待核對待辦（PRD-007 BR-16） | ✗ 401 | 無 |
| 調解結案（O15 / O17，E29） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | 限可讀範圍內且訂單 `DISPUTED` | ✗ 401 | 無 |
| 檢視調解結果區塊 | 本人訂單 | 本人訂單 | 可讀範圍內 | ✗ | 無 |

- ADMIN 是獨立帳號，不能經切換角色取得（PRD-000 主流程 G、baseline §1.1）。
- **方案限制**：本卡所有 ADMIN 操作不受保母方案影響，FREE / BASIC / PRO / ULTIMATE 一律相同；保母訂閱逾期鎖定或被停權時，O16 與 O15 / O17 照常可用（屬既有訂單，baseline §2.2、CQ-19）。
- ADMIN 的唯讀範圍不擴大寫入：O16 仍限 OPEN 首次付款待核對待辦，O15 / O17 仍限 `DISPUTED`（baseline §1.2、CQ-84）。

## 4. 主流程

### 4.1 ADMIN 後台導覽與前端形式

1. ADMIN 以 WebAuthn 登入（PRD-000 主流程 G）後進入 `/admin/tasks`（CQ-14），在 PWA 內使用 `/admin/*` 路由；桌機優先，不要求手機版版面（CQ-9）。
2. 導覽列出下列入口（本卡只負責入口，各頁規則見對應 PRD）：

| 入口 | 路由 | 規則出處 |
|------|------|---------|
| 待辦 | `/admin/tasks` | 本卡 §4.2 |
| 實名認證審核（含停權 / 解除停權） | `/admin/kyc`、`/admin/kyc/sitters/:sitterId` | PRD-017 |
| 敏感詞庫 | `/admin/forbidden-keywords` | PRD-018 BR-15 |
| 訂閱開通 | `/admin/subscription` | PRD-012 主流程 D |
| 保母管理（含內部信用指標） | `/admin/sitters` | PRD-029 |

3. OWNER / SITTER 登入時不顯示上述導覽。

### 4.2 待辦清單（E28）

1. ADMIN 開啟 `/admin/tasks`，頁面有兩個分頁（CQ-12）：「待處理」`admin-tasks-tab-open`（預設，E28 `status=OPEN`）與「已處理」`admin-tasks-tab-resolved`（E28 `status=RESOLVED`）。兩個分頁都依建立時間由舊到新列出，分頁依 SD-GLOBAL-SPEC（`size` 預設 20、上限 50，超過上限 → 400 `VALIDATION_FAILED`；SD-ORDER 分頁規格）。「已處理」分頁讓 ADMIN 找到待辦已關閉、仍在唯讀範圍內的訂單（baseline CQ-84）。
2. 每列顯示：待辦類型（`INITIAL_PAYMENT_UNVERIFIED`「首次付款待核對」、`MODIFICATION_PAYMENT_DISPUTE`「款項爭議」、`SERVICE_DISPUTE`「服務爭議」）、訂單編號、建立時間（Asia/Taipei `YYYY-MM-DD HH:mm`）；「已處理」分頁另顯示處理結果（`SITTER_VERIFIED`「保母已確認」、`SITTER_REJECTED`「保母已駁回」、`ADMIN_VOIDED`「平台已作廢」、`ADMIN_MEDIATED`「平台已調解」）。點選整列進入 `/admin/orders/:orderId`。
3. 「待處理」分頁沒有資料時顯示「目前沒有待辦」，「已處理」分頁沒有資料時顯示「目前沒有已處理的待辦」，兩者都用 `admin-tasks-empty`。
4. 待辦只出現在清單，不通知 ADMIN（PRD-024 BR-4、baseline O13）。

### 4.3 訂單唯讀頁（E27）

1. ADMIN 開啟 `/admin/orders/:orderId`，系統呼叫 E27；不在可讀範圍 → 畫面「無權限檢視此訂單」；不存在 → 「找不到此訂單」。
2. 畫面唯讀顯示：訂單狀態、服務期間、取消資訊（若有）、報價明細（PRD-006 三段）、日期群組與毛孩、行程與已送出的照護日誌（PRD-008、PRD-022）、各筆 payment（金額、方向、用途、狀態，CHARGE 含收款帳號快照）、submission 歷史與憑證圖片（PRD-007）、變更歷史（PRD-016）、待辦（類型、狀態、處理結果、建立時間）、稽核紀錄（`order_logs`：動作、操作者角色、時間，時間正序）。
3. 寫入入口只依 E27 `allowedActions` 顯示：含 `VOID_INITIAL_PAYMENT` → 顯示作廢入口（4.4）；含 `MEDIATE` → 顯示調解區塊（4.5）；都不含 → 頁面沒有任何寫入按鈕。
4. 已調解結案的訂單顯示調解結果區塊（4.6）。

### 4.4 作廢首次付款並取消訂單（O16，E16）

1. ADMIN 在訂單唯讀頁按「作廢並取消訂單」（`btn-admin-void`），輸入原因（`admin-void-input-reason`，去頭尾空白後 1–200 字，PRD-007 BR-8），按確認（`admin-void-btn-confirm`），帶 `Idempotency-Key` 呼叫 E16。
2. 後端規則依 PRD-007 §4.4 步驟 8、BR-16、BR-24、BR-25；本卡不另訂。成功後頁面重新載入：訂單 `CANCELLED`、作廢入口消失、submission 標示「已作廢」。
3. ADMIN 不能確認收款：畫面不提供任何「確認收款」按鈕（baseline CQ-43）。

### 4.5 調解結案（O15 / O17，E29）

1. 訂單 `DISPUTED` 時，訂單唯讀頁顯示「平台調解」區塊：
   - 每筆 `SUBMITTED` 退款 payment 一列「退款 $ {amount} 是否已實際匯出？」，必選「已匯出 / 未匯出」（PRD-024 BR-14）；
   - 調解退款金額（選填，整數 TWD 1–999,999；空白 = 不登記）；
   - 調解依據（必填，去頭尾空白後 1–500 字；文字，不提供上傳，CQ-4）。
2. 所有 `SUBMITTED` 退款都已選擇、依據已填時才可按「完成調解」。按下後先跳出確認框 `admin-mediation-confirm-dialog`（CQ-13），顯示「依目前行程，送出後訂單將{結案 / 取消}」：畫面依 E27 行程即時計算，有任何 `DONE` / `CLOSED_BY_SYSTEM` 行程時顯示「結案」，否則顯示「取消」；有調解退款時另顯示「調解退款 $ {amount}」。按 `admin-mediation-confirm-dialog-btn-confirm` 才帶 `Idempotency-Key` 呼叫 E29；按 `admin-mediation-confirm-dialog-btn-cancel` 關閉確認框，不送出。前端不送「結成哪個狀態」，終態由系統依行程判斷（baseline CQ-57）；提示只是預估，以 E29 回應為準。
3. 系統鎖訂單列、重驗後同一交易執行 baseline O15 / O17 與 PRD-024 BR-6、BR-14、BR-15：
   - 有 `IN_PROGRESS` 行程 → 409 `VISITS_NOT_FINISHED`，整筆不生效；
   - 剩餘 `PENDING` 行程 `CANCELLED`；未結束變更（`AWAITING_SUPPLEMENT` / `AWAITING_REFUND`）→ `REJECTED` 並記錄結束時間（狀態機不變；畫面依衍生欄位 `endedReason=ADMIN_MEDIATED` 呈現為「平台調解結束」，見 4.6 第 3 點、BR-19）；`UNPAID` payment → `VOID`；
   - `SUBMITTED` 退款：已匯出 → `VOID` 並自動建立等額 `ADMIN_ADJUSTMENT` 退款（`VERIFIED`）；未匯出 → 只 `VOID`；
   - `SUBMITTED` 補款 → `VOID`，不登記金額（PRD-024 BR-15）；
   - 有填調解退款金額 → 建立一筆 `ADMIN_ADJUSTMENT` 退款（`direction=REFUND`、`method=ADMIN_ADJUSTMENT`、`VERIFIED`），金額上限 = 已收淨額 − 本次自動補登的金額；超過 → 422 `INVALID_ADJUSTMENT_AMOUNT`（payload `maxAmount`），整筆不生效；
   - 不改 `total_amount`（baseline CQ-18）；
   - 有任何 `DONE` / `CLOSED_BY_SYSTEM` 行程 → 訂單 `COMPLETED`（O15）；否則 → `CANCELLED`、`cancelledBy=ADMIN`、取消原因碼 `ADMIN_MEDIATED`（O17）；
   - 該訂單所有 OPEN 待辦 → `RESOLVED`（`resolution=ADMIN_MEDIATED`）；
   - 寫一筆 `order_logs`（`ORDER_MEDIATED`，payload 含結果、每筆退款的已匯出選擇、調解退款金額、調解依據、被取消行程、被拒絕變更、被關閉待辦）；
   - 通知雙方 `ORDER_MEDIATED`；有作廢 `SUBMITTED` 補款時另通知雙方「此筆補款由雙方自行處理」（§9 通知）。
4. 成功後頁面重新載入，調解區塊消失，顯示調解結果區塊。

### 4.6 調解結果呈現

1. 訂單經 O15 / O17 結束後，飼主訂單頁（`/owner/orders/:orderId`）、保母訂單頁（`/sitter/orders/:orderId`）與 ADMIN 訂單唯讀頁都顯示「平台調解結果」區塊，內容：
   - 結果：「已結案」（O15）或「已取消」（O17）；
   - 調解時間（Asia/Taipei `YYYY-MM-DD HH:mm`）；
   - 本次調解建立的每筆 `ADMIN_ADJUSTMENT` 退款金額（`$ 1,800` 格式；沒有則顯示「無調解退款」）；已匯出 `SUBMITTED` 退款的等額自動補登那一筆，金額後加註「（已匯出退款補登）」，例 `$ 500（已匯出退款補登）`，與 ADMIN 手動填寫的調解退款區分（使用者決定 2026-12-24，SD-ORDER Q-2）；
   - 調解依據全文。
2. O15 的訂單其餘畫面沿用 PRD-009 §4.4 `COMPLETED` 列；O17 的訂單在取消結果處顯示「平台調解後取消」，並顯示同一個調解結果區塊（PRD-009 CQ-14）。
3. 調解時被結束的變更（使用者決定 2026-12-27）：狀態仍為 `REJECTED`（baseline §3.4，不新增狀態），但減少的行程已在飼主同意時取消（baseline CQ-32），調解後維持取消，款項改由調解結果處理（`ADMIN_ADJUSTMENT`）。為避免顯示「已拒絕」與實際效果矛盾：
   - 變更摘要（E18、E27 `modifications[]`）與變更詳情（E19）回應新增衍生欄位 `endedReason`：`status=REJECTED` 且該變更曾進入 `AWAITING_SUPPLEMENT` / `AWAITING_REFUND`（即經 O15 / O17 結束）時為 `ADMIN_MEDIATED`；其他情況不輸出或為 `null`。不新增資料表欄位，判斷方式交 SD-ORDER；
   - `endedReason=ADMIN_MEDIATED` 時，變更歷史列（ADMIN 訂單唯讀頁、飼主訂單頁、保母訂單頁）與協商頁唯讀明細（飼主、保母）的狀態文字顯示「平台調解結束」，不使用「已拒絕」的紅字拒絕樣式，並附說明「已取消的行程維持取消，款項以平台調解結果為準」；說明文字一律同一句，不依變更內容（減少 / 新增）分流（CQ-17）；
   - `endedReason=ADMIN_MEDIATED` 時，飼主 / 保母協商頁唯讀明細的「金額」卡（`modification-detail-diff`）差額文字後加註「（未執行）」：「應退款 $ X（未執行）」「應補款 $ X（未執行）」；X 仍為議定差額的絕對值（PRD-016 §4.3 格式），新總額、已收淨額與差額數字保留供查核，不改為調解後金額；「無差額」不加註，只對差額不為 0 加註（CQ-19）；不依退款是否已匯出（自動補登）分流，一律「（未執行）」（CQ-20）。只改協商頁金額卡（CQ-21），變更歷史列不顯示差額、不受影響；E18、E19、E27 不新增欄位，加註由前端依 `endedReason` 衍生（使用者決定 2026-12-28）；
   - ADMIN 不新增變更詳情頁（協商頁仍只開放 OWNER / SITTER），ADMIN 只在訂單唯讀頁的變更歷史列看到上述狀態文字與說明，ADMIN 訂單唯讀頁的變更歷史列不連到協商頁（不可點、無連結）；E19 對 ADMIN token 同樣回 `endedReason`（CQ-16）；
   - 一般 `REJECTED`（保母拒絕 PRD-016 T4、飼主拒絕 PRD-023 T4）沒有 `endedReason`，仍顯示「已拒絕」。

## 5. 狀態轉移

> 完整定義見 baseline §3.2；本卡只列 ADMIN 觸發者的轉移與畫面上可觀察的前置條件。

| # | 從 | 到 | 觸發者 | 前置條件 | 不符時錯誤碼 |
|---|----|----|-------|---------|-------------|
| T1（O16） | 訂單 `PENDING_PAYMENT`；首次收款 payment `SUBMITTED` | 訂單 `CANCELLED`（`cancelledBy=ADMIN`）；payment `VOID`；待辦 `RESOLVED` | ADMIN（E16） | payment `purpose=INITIAL`；有 OPEN 首次付款待核對待辦；原因 1–200 字 | 403 `FORBIDDEN`（待辦已關閉 / 非 INITIAL，取鎖前）；409 `PAYMENT_STATE_CONFLICT`（鎖後重驗失敗）；400 `VALIDATION_FAILED` |
| T2（O15） | 訂單 `DISPUTED` | `COMPLETED` | ADMIN（E29） | 無 `IN_PROGRESS` 行程；有任何 `DONE` / `CLOSED_BY_SYSTEM` 行程；每筆 `SUBMITTED` 退款已標示；依據 1–500 字；調解退款 ≤ 已收淨額 − 本次自動補登 | 409 `ORDER_STATE_CONFLICT`（非 `DISPUTED`）；409 `VISITS_NOT_FINISHED`；400 `VALIDATION_FAILED`；422 `INVALID_ADJUSTMENT_AMOUNT` |
| T3（O17） | 訂單 `DISPUTED` | `CANCELLED`（`cancelledBy=ADMIN`、`ADMIN_MEDIATED`） | ADMIN（E29） | 無 `IN_PROGRESS` 行程；無任何 `DONE` / `CLOSED_BY_SYSTEM` 行程；其餘同 T2 | 同 T2 |
| T4（隨 T2 / T3） | 變更 `AWAITING_SUPPLEMENT` / `AWAITING_REFUND` | `REJECTED` | ADMIN | 同 T2 / T3（PRD-024 T2） | 見 T2 |
| T5（隨 T2 / T3） | payment `UNPAID` / `SUBMITTED` | `VOID` | ADMIN | 同 T2 / T3；`SUBMITTED` 退款須已標示（PRD-024 T3） | 400 `VALIDATION_FAILED`（未標示，payload `paymentIds`） |
| T6（隨 T2 / T3） | — | payment `ADMIN_ADJUSTMENT` `VERIFIED` | ADMIN | 已匯出的 `SUBMITTED` 退款（等額自動補登，PRD-024 T4）；或 ADMIN 填寫調解退款金額 | 422 `INVALID_ADJUSTMENT_AMOUNT` |
| T7（隨 T2 / T3） | 行程 `PENDING` | `CANCELLED` | ADMIN | 同 T2 / T3 | — |
| T8（隨 T1~T3） | 待辦 `OPEN` | `RESOLVED` | ADMIN | T1：`resolution=ADMIN_VOIDED`；T2 / T3：該訂單所有 OPEN 待辦，`resolution=ADMIN_MEDIATED` | — |

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | ADMIN 後台在 PWA 內以 `/admin/*` 路由提供，不另建 SPA、不用 Retool；桌機優先，不要求手機版版面 | 使用者決定 2026-12-24（CQ-9） |
| BR-2 | ADMIN 為 PRD-000 主流程 G 的獨立帳號，本卡不新建 Admin 實體；OWNER / SITTER 呼叫 `/api/admin/*` → 403 `ROLE_MISMATCH`，無 token → 401 `UNAUTHENTICATED` | PRD-000 主流程 G；baseline §1.1、§3.7 |
| BR-3 | 待辦清單資料來源為 `admin_tasks`（E28），分「待處理」（OPEN，預設）與「已處理」（RESOLVED）兩個分頁，都依建立時間由舊到新；分頁依 SD-GLOBAL-SPEC；空清單文案「目前沒有待辦」/「目前沒有已處理的待辦」；ADMIN 登入後預設進入 `/admin/tasks` | baseline §3.6、CQ-84；SD-ORDER E28、§9.1（空狀態文案）；使用者決定 2026-12-24（CQ-12、CQ-14） |
| BR-4 | ADMIN 唯讀範圍 = 訂單 `DISPUTED`，或該訂單曾有任何 ADMIN 待辦（不論 OPEN / RESOLVED、不論訂單狀態）；範圍外 403 `FORBIDDEN`。寫入不因此擴大 | baseline §1.2、CQ-18、CQ-84；PRD-024 BR-10 |
| BR-5 | 訂單唯讀頁的寫入入口只依 E27 `allowedActions`（`VOID_INITIAL_PAYMENT` / `MEDIATE`）顯示；後端每個寫入端點仍各自檢查 | SD-ORDER E27、§9.1 |
| BR-6 | O16：ADMIN 只能作廢並取消，不能確認收款；原因 1–200 字；後端規則依 PRD-007 BR-16、BR-24、BR-25 | baseline O16、CQ-43；PRD-007 BR-8、BR-16 |
| BR-7 | O15 / O17 的終態由系統依行程判斷，ADMIN 不能選擇；有 `IN_PROGRESS` 行程時不可調解。送出前以確認框提示預估結果（依畫面上的行程計算），按確認後才送出；實際結果以 E29 回應為準 | baseline O15、O17、CQ-57；SD-ORDER CQ-7；使用者決定 2026-12-24（CQ-13） |
| BR-8 | 調解不改 `total_amount`；只能登記 `ADMIN_ADJUSTMENT` 退款（建立即 `VERIFIED`，計入已收淨額），手動一筆，金額 1–999,999 整數 TWD 且 ≤ 已收淨額 − 本次已匯出退款自動補登金額 | baseline O15、§3.3、§4、CQ-18、CQ-34；PRD-024 BR-14；SD-ORDER CQ-7（使用者 2026-11-22） |
| BR-9 | 調解依據必填，去頭尾空白後 1–500 字（以 Unicode code point 計），只能是文字，不提供附件上傳；寫入 `order_logs` 並顯示在調解結果區塊。調解退款的 `ADMIN_ADJUSTMENT` 以同一段依據為其依據 | 使用者決定 2026-12-24（CQ-4）；SD-ORDER CQ-7（1–500 字） |
| BR-10 | 調解時每筆 `SUBMITTED` 退款必選「已匯出 / 未匯出」；已匯出 → 等額 `ADMIN_ADJUSTMENT` 自動補登；`SUBMITTED` 補款一律 `VOID`、不登記金額 | PRD-024 BR-14、BR-15、§4.5 |
| BR-11 | 調解同一交易：剩餘 `PENDING` 行程取消、未結束變更 `REJECTED`、未結束 payment `VOID`、所有 OPEN 待辦 `RESOLVED`、寫 `order_logs`、寫通知 outbox；任一步失敗整筆回滾 | baseline §3.2 O15 / O17、§3.6；PRD-024 BR-6 |
| BR-12 | 調解退款一律以 `method=ADMIN_ADJUSTMENT` 登記，平台不實際撥款；不做線上退刷 | 使用者決定 2026-12-24（CQ-5）；baseline §3.3 |
| BR-13 | 調解結案通知 `ORDER_MEDIATED`：收件者飼主與保母各一則；類別 `ORDER_AFFAIR`（Email 可依偏好關閉，站內一律寫入）；文案「平台已完成此訂單的調解，結果：{已結案 / 已取消}」 | 使用者決定 2026-12-24（CQ-10）；PRD-014 BR-2 |
| BR-14 | 調解作廢 `SUBMITTED` 補款時另通知雙方「此筆補款由雙方自行處理」，屬不可關閉類別；O16 作廢通知「平台已作廢此筆付款，款項請由雙方自行處理」，屬不可關閉類別 | baseline §3.6、CQ-73；PRD-024 BR-15；PRD-007 BR-26；PRD-014 N-14、N-28 |
| BR-15 | 調解結果區塊（結果、調解時間、本次 `ADMIN_ADJUSTMENT` 金額、依據）對該訂單飼主、保母與可讀範圍內 ADMIN 顯示 | PRD-009 CQ-14（使用者 2026-11-22）；使用者決定 2026-12-24（CQ-4） |
| BR-16 | E16、E29 必帶 `Idempotency-Key`，行為依 baseline §3.6；同 key 同內容重送回放第一次結果，不重複建立 `ADMIN_ADJUSTMENT` | baseline §3.6、CQ-51；SD-ORDER §5（E16、E29 標註冪等） |
| BR-17 | 時間儲存 UTC，畫面一律 Asia/Taipei `YYYY-MM-DD HH:mm`；金額顯示依 SD-FRONTEND-SPEC §6.4.1（`$ 1,800`） | SD-ORDER §9.2；使用者決定 2026-11-22 |
| BR-18 | 不在本卡、也不另建的功能：ADMIN 警告、ADMIN 註銷他人帳號與剩餘訂閱天數退款工單（CQ-3）；停權凍結訂閱倒數 / 復權延長（CQ-2，維持 PRD-017 現行：停權不動訂閱）；折扣碼 / 序號（CQ-8，推廣與補償由 PRD-012 人工展期）；ADMIN 撤銷認證（PRD-017 BR-9）；ADMIN 強制隱藏（PRD-018 X-2）；全域「System Audit Log」實體（各操作依所屬模組稽核，baseline §3.6、PRD-017、PRD-018 BR-16） | 使用者決定 2026-12-24（CQ-2、CQ-3、CQ-8）；PRD-017 BR-9、X-3；PRD-018 X-2 |
| BR-19 | O15 / O17 結束的變更狀態仍為 `REJECTED`；E18、E19、E27 `modifications[]` 另回衍生欄位 `endedReason=ADMIN_MEDIATED`（條件：`REJECTED` 且曾進入 `AWAITING_SUPPLEMENT` / `AWAITING_REFUND`），其他變更不輸出或為 `null`，不加資料表欄位；畫面在 `endedReason=ADMIN_MEDIATED` 時狀態文字顯示「平台調解結束」（非紅字拒絕樣式）並附說明「已取消的行程維持取消，款項以平台調解結果為準」（一律同一句，不依變更內容分流）；顯示位置為三方訂單頁的變更歷史列與飼主 / 保母的協商頁唯讀明細，不新增 ADMIN 變更詳情頁；一般 `REJECTED` 仍顯示「已拒絕」。同條件下飼主 / 保母協商頁「金額」卡（`modification-detail-diff`）的差額文字後加註「（未執行）」（「應退款 $ X（未執行）」「應補款 $ X（未執行）」，X 為議定差額絕對值，數字保留不改；「無差額」不加註；不依退款是否已匯出分流；只用在協商頁），由前端依 `endedReason` 衍生、API 不加欄位；其他狀態與一般 `REJECTED` 的差額文字不變 | 使用者決定 2026-12-27（CQ-16、CQ-17；TS-020 驗收 `.e2e-runs/20261227-1753/acceptance.md`「另外發現」第 1 點）；baseline §3.4、CQ-32；差額加註：使用者決定 2026-12-28（TS-020 驗收 `.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 4 點；CQ-19、CQ-20、CQ-21） |

## 7. 例外處理

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫 E16 / E27 / E28 / E29 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | OWNER / SITTER token 呼叫 E16 / E27 / E28 / E29（含帶他人訂單 id，BOLA） | 拒絕，不改資料、不回訂單內容 | 403 `ROLE_MISMATCH` | 不顯示 ADMIN 導覽；直接開任何 `/admin/*` 路由 → 全站路由守衛 `RequireRole` 轉址至該使用者目前角色的首頁，不顯示「無權限」頁（比照使用者 2026-12-10 對 `/admin/kyc` 的決定；SD-ORDER CQ-53，使用者決定 2026-12-24） |
| EX-3 | ADMIN 讀取不在可讀範圍的訂單（非 `DISPUTED` 且從未有任何待辦），或對範圍外訂單呼叫 E16 / E29 | 拒絕，不改資料、不回訂單內容 | 403 `FORBIDDEN`（E29 依 SD-ORDER G5，先於欄位驗證與狀態檢查） | 「無權限檢視此訂單」 |
| EX-4 | 訂單不存在 | 拒絕 | 404 `NOT_FOUND` | 「找不到此訂單」 |
| EX-5 | 作廢時待辦已關閉（保母已確認或駁回，ADMIN 以舊畫面送出） | 授權檢查即拒絕，不取鎖 | 403 `FORBIDDEN`（PRD-007 EX-27） | 「此待辦已處理，無法作廢」，重新載入訂單 |
| EX-6 | 作廢通過授權後，鎖定重驗時 payment 已非 `SUBMITTED` 或待辦已非 OPEN（與保母確認 / 駁回競爭） | 拒絕，不改資料 | 409 `PAYMENT_STATE_CONFLICT`（PRD-007 EX-25） | 「此訂單目前不可作廢」，重新載入訂單 |
| EX-7 | 作廢原因空白或 > 200 字；缺 `Idempotency-Key` | 拒絕 | 400 `VALIDATION_FAILED` | 欄位下方錯誤訊息 |
| EX-8 | 調解時訂單已非 `DISPUTED`（另一位 ADMIN 已調解、以舊畫面送出） | 拒絕，不改資料 | 409 `ORDER_STATE_CONFLICT`（`currentStatus`） | 「此訂單已不在爭議處理中，請重新整理」，重新載入訂單 |
| EX-9 | 調解時有 `IN_PROGRESS` 行程 | 拒絕，整筆不生效 | 409 `VISITS_NOT_FINISHED`（`visitIds`） | 「仍有進行中的行程，請待行程結束後再調解」 |
| EX-10 | 調解時未標示每筆 `SUBMITTED` 退款 | 拒絕，整筆不生效 | 400 `VALIDATION_FAILED`（payload `paymentIds`） | 「請標示每筆已上傳的退款是否已實際匯出」（PRD-024 EX-15），重新載入付款區 |
| EX-11 | 調解依據空白、只有空白或 > 500 字；調解退款金額 0、負數、非整數或 > 999,999；缺 `Idempotency-Key` | 拒絕，整筆不生效 | 400 `VALIDATION_FAILED` | 「請填寫調解依據（最多 500 字）」/「調解退款須為 1 至 999,999 的整數」 |
| EX-12 | 調解退款金額 > 已收淨額 − 本次自動補登 | 拒絕，整筆不生效 | 422 `INVALID_ADJUSTMENT_AMOUNT`（payload `maxAmount`） | 「調解退款不得超過 $ {maxAmount}」 |
| EX-13 | 跨角色競爭：保母開始行程 vs ADMIN 調解 | 訂單列鎖序列化，先取得鎖者成功 | 行程先開始：調解 409 `VISITS_NOT_FINISHED`；調解先完成：開始行程 409 `ORDER_STATE_CONFLICT`（PRD-008 EX-6） | 各自依錯誤碼顯示 |
| EX-14 | 樂觀鎖 / 鎖等待逾時 | 拒絕，不改資料，可重試 | 409 `ORDER_BUSY` + `Retry-After: 1` | 前端以同一把 key 自動重試一次，仍失敗顯示「系統忙碌，請稍後再試」（SD-ORDER §9.2） |
| EX-15 | 重複送出（同 `Idempotency-Key` 同內容） | 回放第一次的結果，不重複寫入 | 與第一次相同（例 200） | 同第一次 |
| EX-16 | 同 `Idempotency-Key` 不同內容；同 key 處理中 | 拒絕 | 422 `IDEMPOTENCY_KEY_REUSED`；409 `IDEMPOTENCY_IN_PROGRESS`（前端同 key 自動重試，不提示） | 「請重新送出」 |
| EX-17 | 待辦清單 `size` 超過上限（50） | 拒絕 | 400 `VALIDATION_FAILED`（`field=size`、`max=50`） | 不適用（前端固定 20） |
| EX-18 | 憑證圖片簽名網址產生失敗（GCS） | 只影響圖片，訂單頁其餘照常；作廢與調解不呼叫 GCS，不受影響 | 503 `STORAGE_UNAVAILABLE`（E13） | 圖片位置顯示「憑證圖片暫時無法載入，請稍後再試」 |
| EX-19 | 通知寫入 outbox 失敗（交易內） | 整筆作廢 / 調解回滾 | 500 `INTERNAL_ERROR` | 「系統錯誤，請稍後再試」 |
| EX-20 | Resend 寄信失敗 | 不影響已提交的作廢 / 調解；站內通知已寫入；Email 依 baseline §3.6 重試最多 5 次 | 不適用（非同步） | 無 |
| EX-21 | 方案不足 | 不適用：ADMIN 操作不受保母方案影響；保母鎖定 / 停權時照常 | — | — |

## 8. 驗收標準（AC）

> 範例時間以 UTC 表示，畫面以 Asia/Taipei 顯示。

### 子模組 1：後台導覽、待辦清單、訂單唯讀頁與 O16 作廢畫面

- [ ] **AC-1.1 (導覽與角色)**：When ADMIN 以 WebAuthn 登入成功，Then 進入 `/admin/tasks`。Given ADMIN 已登入，When 開啟任一 `/admin/*` 頁，Then 導覽顯示 `admin-nav-tasks`「待辦」、`admin-nav-kyc`「實名認證審核」、`admin-nav-forbidden-keywords`「敏感詞庫」、`admin-nav-subscription`「訂閱開通」、`admin-nav-sitters`「保母管理」，分別導向 `/admin/tasks`、`/admin/kyc`、`/admin/forbidden-keywords`、`/admin/subscription`、`/admin/sitters`。Given OWNER 或 SITTER 登入，Then 畫面上不存在任何 `admin-nav-*`。對應：§4.1、BR-1、BR-2
- [ ] **AC-1.2 (ADMIN 端點越權)**：When 以 OWNER token、SITTER token 分別呼叫 E27（帶該使用者本人訂單 id）、E28、E16、E29，Then 皆 403 `ROLE_MISMATCH`，回應不含訂單資料，訂單 / payment / 待辦皆不變；When 無 token 呼叫，Then 401 `UNAUTHENTICATED`。對應：§3、BR-2、EX-1、EX-2
- [ ] **AC-1.3 (待辦清單)**：Given 3 筆 OPEN 待辦：T-A `INITIAL_PAYMENT_UNVERIFIED` 建於 2026-12-01T02:00:00Z、T-B `SERVICE_DISPUTE` 建於 2026-12-02T02:00:00Z、T-C `MODIFICATION_PAYMENT_DISPUTE` 建於 2026-12-03T02:00:00Z，另 1 筆 RESOLVED 待辦 T-D，When ADMIN 開啟 `/admin/tasks`，Then 依序出現 `admin-task-item-{T-A}`、`admin-task-item-{T-B}`、`admin-task-item-{T-C}`，類型分別為「首次付款待核對」「服務爭議」「款項爭議」，T-A 建立時間顯示「2026-12-01 10:00」；T-D 不出現；點 `admin-task-item-{T-B}` 導向 `/admin/orders/{T-B 的 orderId}`。When 點 `admin-tasks-tab-resolved`，Then 只出現 `admin-task-item-{T-D}`，並顯示其處理結果（例「平台已作廢」）；點該列可開啟訂單唯讀頁（200）。Given 無 OPEN 待辦，Then「待處理」分頁顯示 `admin-tasks-empty`「目前沒有待辦」；Given 無 RESOLVED 待辦，Then「已處理」分頁顯示 `admin-tasks-empty`「目前沒有已處理的待辦」。When 以 `size=51` 呼叫 E28，Then 400 `VALIDATION_FAILED`（`field=size`、`max=50`）；`size=50` 則 200（上限 50，SD-ORDER 分頁規格）。對應：§4.2、BR-3、BR-4、EX-17
- [ ] **AC-1.4 (訂單唯讀頁內容)**：Given `DISPUTED` 訂單（O14 進入；有 CHARGE INITIAL 1500 `VERIFIED`、`AWAITING_REFUND` 變更與退款 payment `SUBMITTED` 500、1 筆 OPEN `MODIFICATION_PAYMENT_DISPUTE` 待辦），When ADMIN 開啟 `/admin/orders/:orderId`，Then 200，`admin-order-detail` 內顯示報價明細、行程、`payment-account-snapshot`（CHARGE 收款帳號快照）、`submission-history`、變更歷史、待辦列「款項爭議 / 待處理」、稽核紀錄（時間正序）；顯示 `admin-mediation-btn-submit`，不顯示 `btn-admin-void`；頁面不存在任何編輯報價、行程、變更或確認收款的按鈕。對應：§4.3、BR-4、BR-5
- [ ] **AC-1.5 (唯讀範圍與寫入不擴大)**：Given 訂單 X `COMPLETED`、其待辦皆 `RESOLVED`，When ADMIN 開啟 X，Then 200、唯讀，`admin-mediation-btn-submit` 與 `btn-admin-void` 皆不存在；When ADMIN 對 X 呼叫 E29，Then 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`）。Given 訂單 Y `CONFIRMED` 且從未有任何待辦，When ADMIN 開啟 Y，Then 403 `FORBIDDEN`、畫面「無權限檢視此訂單」，回應不含訂單資料；When ADMIN 對 Y 呼叫 E29，Then 403 `FORBIDDEN`，Y 不變。When 開啟不存在的訂單 id，Then 404、畫面「找不到此訂單」。對應：BR-4、EX-3、EX-4、EX-8
- [ ] **AC-1.6 (O16 作廢畫面)**：Given 訂單 `PENDING_PAYMENT`、首次收款 payment `SUBMITTED`、OPEN `INITIAL_PAYMENT_UNVERIFIED` 待辦，When ADMIN 開啟訂單頁，Then 顯示 `btn-admin-void`，不顯示任何「確認收款」按鈕；When 原因留空或輸入 201 字，Then `admin-void-btn-confirm` 停用；When 輸入「飼主與保母均未回應，雙方自行處理」並確認，Then E16 回 200，頁面重新載入後狀態「已取消」、`btn-admin-void` 消失、`submission-history` 該筆標示「已作廢」；後端資料變化依 PRD-007 AC-3.6。對應：T1、§4.4、BR-6、EX-7
- [ ] **AC-1.7 (O16 舊畫面與競爭)**：Given AC-1.6 的訂單頁已開啟，When 保母先確認收款（待辦 `RESOLVED`）後 ADMIN 才按確認，Then 403 `FORBIDDEN`、畫面「此待辦已處理，無法作廢」，重新載入後訂單 `CONFIRMED`、無作廢入口；Given 保母確認與 ADMIN 作廢同時送出且 ADMIN 已通過授權檢查，When 保母先取得訂單鎖，Then ADMIN 得 409 `PAYMENT_STATE_CONFLICT`、畫面「此訂單目前不可作廢」，payment 為 `VERIFIED`。Given 兩位 ADMIN 同時對同一筆作廢，When ADMIN-1 先完成，Then ADMIN-2 若尚未通過授權檢查得 403 `FORBIDDEN`（待辦已關閉，取鎖前）、已通過授權則得 409 `PAYMENT_STATE_CONFLICT`（鎖後重驗）；兩種情況訂單只有 1 筆作廢 `order_logs`、雙方各只收到 1 則作廢通知。對應：T1、EX-5、EX-6（PRD-007 EX-25、EX-27）
- [ ] **AC-1.8 (方案與鎖定不影響 ADMIN)**：Given 保母為 FREE 且訂閱已逾期鎖定（或已被停權），其訂單分別處於 AC-1.6 與 AC-2.1 的前置狀態，When ADMIN 作廢與調解，Then 分別 200，結果與保母為 ULTIMATE 時相同，不回 403 `SUBSCRIPTION_LOCKED` / `PLAN_REQUIRED`。對應：§3 方案限制、EX-21

### 子模組 2：調解結案（O15 / O17）

- [ ] **AC-2.1 (O15 登記調解退款)**：Given `DISPUTED` 訂單（O14 進入：原 3 天行程 V1–V3，V1 `DONE` 後減少 V3 的變更 `AWAITING_REFUND`、退款 payment `UNPAID` 500，飼主申報款項爭議）：CHARGE INITIAL 1500 `VERIFIED`、已收淨額 1500；行程 V1 `DONE`、V2 `PENDING`；1 筆 OPEN `MODIFICATION_PAYMENT_DISPUTE` 待辦，When ADMIN 填調解退款 500、依據「雙方同意退還第二天費用」並按 `admin-mediation-btn-submit`，Then 跳出 `admin-mediation-confirm-dialog`，顯示「依目前行程，送出後訂單將結案」與「調解退款 $ 500」，此時尚未呼叫 E29；按 `admin-mediation-confirm-dialog-btn-cancel` 則關閉、訂單仍 `DISPUTED`；When 再次送出並按 `admin-mediation-confirm-dialog-btn-confirm`，Then 200 `status=COMPLETED`；同一交易：V2 `CANCELLED`；變更 `REJECTED`、退款 payment `VOID`；新增 payment `direction=REFUND`、`method=ADMIN_ADJUSTMENT`、`amount=500`、`VERIFIED`；已收淨額 1000；`total_amount` 與調解前相同；待辦 `RESOLVED`（`ADMIN_MEDIATED`）；`order_logs` 新增 1 筆 `ORDER_MEDIATED`（payload 含 `outcome=COMPLETED`、`adjustmentAmount=500`、依據全文、`cancelledVisitIds=[V2]`）。Given O13 進入的 `DISPUTED` 訂單（O13 須所有有效行程已結束，PRD-009：V1、V2 皆 `DONE`；CHARGE 1000、已收淨額 1000；1 筆 OPEN `SERVICE_DISPUTE` 待辦），When ADMIN 填調解退款 300、依據並確認，Then 確認框顯示「…將結案」；200 `COMPLETED`；`SERVICE_DISPUTE` 待辦 `RESOLVED`（`ADMIN_MEDIATED`）；`cancelledVisitIds=[]`；新增 `ADMIN_ADJUSTMENT` 300、已收淨額 700。對應：T2、T4、T5、T6、T7、T8、BR-7、BR-8、BR-9、BR-11
- [ ] **AC-2.2 (O17 無已提供服務)**：Given `DISPUTED` 訂單（O14 於 `CONFIRMED` 時申報）：原 4 天行程 V1–V4 × 單價 500，CHARGE 2000 `VERIFIED`；減少 V3、V4 的變更 `AWAITING_REFUND`、退款 payment `UNPAID` 1000；剩餘行程 V1、V2 皆 `PENDING`、無 `DONE` / `CLOSED_BY_SYSTEM`，When ADMIN 填依據「服務未開始，雙方同意取消並全額退款」、調解退款 2000 送出，Then 確認框顯示「依目前行程，送出後訂單將取消」；按確認後 200 `status=CANCELLED`；`cancelledBy=ADMIN`、取消原因碼 `ADMIN_MEDIATED`；V1、V2 `CANCELLED`；變更 `REJECTED`、退款 payment `VOID`；新增 `ADMIN_ADJUSTMENT` 2000 `VERIFIED`；已收淨額 0。Given 另一筆同條件訂單，When 未填調解退款只填依據，Then 同樣 `CANCELLED`，無 `ADMIN_ADJUSTMENT`、已收淨額 2000。對應：T3、T6、T7、BR-7、BR-8
- [ ] **AC-2.3 (SUBMITTED 退款標示與上限連動)**：Given `DISPUTED` 訂單：已收淨額 1500、`AWAITING_REFUND` 變更、退款 payment R1 `SUBMITTED` 500、有 `DONE` 行程，When ADMIN 開啟調解區塊，Then 顯示 `admin-mediation-refund-{R1}-exported` 與 `admin-mediation-refund-{R1}-not-exported`，未選擇前 `admin-mediation-btn-submit` 停用；When 以 API 送出未含 R1 的 `refundDecisions`，Then 400 `VALIDATION_FAILED`（payload `paymentIds=[R1]`），訂單、變更、payment、待辦皆不變；When 選「已匯出」、調解退款 1001，Then 422 `INVALID_ADJUSTMENT_AMOUNT`（`maxAmount=1000`），全部不變；When 選「已匯出」、調解退款 1000，Then 200 `COMPLETED`：R1 `VOID`、新增 `ADMIN_ADJUSTMENT` 500（補登）與 1000（手動）、已收淨額 0、變更 `REJECTED`；飼主訂單頁的「平台調解結果」區塊列出「$ 500（已匯出退款補登）」與「$ 1,000」（後者無加註）。其餘 `SUBMITTED` 補款與 `UNPAID` 退款的結果依 PRD-024 AC-2.3、AC-2.4。對應：T4、T5、T6、BR-8、BR-10、EX-10、EX-12、§4.6
- [ ] **AC-2.4 (有進行中行程不可調解)**：Given `DISPUTED` 訂單有行程 V1 `IN_PROGRESS`，When ADMIN 送出調解，Then 409 `VISITS_NOT_FINISHED`（payload `visitIds=[V1]`）、畫面「仍有進行中的行程，請待行程結束後再調解」；訂單仍 `DISPUTED`，行程、變更、payment、待辦皆不變，`order_logs` 不新增。對應：BR-7、EX-9
- [ ] **AC-2.5 (欄位驗證)**：Given AC-2.1 的訂單，When 依據留空、只輸入空白（含全形空白）或 501 字，Then 前端 `admin-mediation-btn-submit` 停用；以 API 送出則 400 `VALIDATION_FAILED`；When 調解退款 0 或 1,000,000，Then 400 `VALIDATION_FAILED`；When 依據恰 500 字、調解退款 1，Then 200。每個 400 情境資料皆不變。對應：BR-8、BR-9、EX-11
- [ ] **AC-2.6 (兩位 ADMIN 同時調解)**：Given AC-2.1 的訂單同時被 ADMIN-1 與 ADMIN-2 開啟，When ADMIN-1 先送出成功（`COMPLETED`），ADMIN-2 再以舊畫面送出（調解退款 300），Then ADMIN-2 得 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`）、畫面「此訂單已不在爭議處理中，請重新整理」；訂單只有 1 筆 `ORDER_MEDIATED` log 與 ADMIN-1 登記的 `ADMIN_ADJUSTMENT`。對應：T2、EX-8
- [ ] **AC-2.7 (冪等)**：Given AC-2.1 的訂單，When ADMIN 以同一把 `Idempotency-Key` 與相同內容送出兩次，Then 兩次皆 200 且回應相同，`ADMIN_ADJUSTMENT` 只有 1 筆、`ORDER_MEDIATED` log 只有 1 筆、每方通知只有 1 則；When 同 key 改調解退款為 400 再送，Then 422 `IDEMPOTENCY_KEY_REUSED`；When 不帶 key，Then 400 `VALIDATION_FAILED`（`field=Idempotency-Key`）。對應：BR-16、EX-15、EX-16
- [ ] **AC-2.8 (與保母開始行程競爭)**：Given `DISPUTED` 訂單（O14 進入，同 AC-2.1）有行程 V1 `DONE`、V2 `PENDING`（今天為 V2 日期），When 保母開始 V2 與 ADMIN 調解同時送出且保母先取得訂單鎖，Then V2 `IN_PROGRESS`、調解 409 `VISITS_NOT_FINISHED`；When ADMIN 先取得鎖，Then 調解 200 `COMPLETED`、V2 `CANCELLED`，保母開始行程 409 `ORDER_STATE_CONFLICT`（`currentStatus=COMPLETED`）。對應：EX-13

### 子模組 3：調解結果呈現與通知

- [ ] **AC-3.1 (ORDER_MEDIATED 通知)**：Given 飼主 O 已關閉「訂單事務」Email、保母 S 開啟，When AC-2.1 調解成功，Then O 與 S 各有 1 則站內通知，類別 `ORDER_AFFAIR`，內容「平台已完成此訂單的調解，結果：已結案」；S 的 Email 為應寄送（寫入時 `PENDING`；收件者為測試網域 `@e2e-journey.test` 時，C11 處理後為 `SUPPRESSED_TEST`，PRD-014 BR-22）、O 的 Email 為不寄送（偏好，`SKIPPED_PREFERENCE`）；以「應寄 vs 偏好關閉」區分，不要求 S 停在 `PENDING`。Given AC-2.2 的 O17，Then 內容為「結果：已取消」。對應：BR-13
- [ ] **AC-3.2 (調解作廢補款通知不可關閉)**：Given `DISPUTED` 訂單有 `AWAITING_SUPPLEMENT` 變更、補款 payment `SUBMITTED` 500，雙方都已關閉「訂單事務」Email，When ADMIN 調解成功，Then 補款 payment `VOID`、無新 payment；雙方各收到 `ORDER_MEDIATED` 與「此筆補款由雙方自行處理」各 1 則站內通知；後者 Email 為應寄送（不可關閉；寫入時 `PENDING`，測試網域收件者 C11 後為 `SUPPRESSED_TEST`），前者為不寄送（偏好，`SKIPPED_PREFERENCE`）。對應：BR-10、BR-13、BR-14
- [ ] **AC-3.3 (飼主 / 保母看到調解結果)**：Given AC-2.1 調解於 2026-12-05T06:30:00Z 完成，When 飼主開啟 `/owner/orders/:orderId`、保母開啟 `/sitter/orders/:orderId`，Then 分別顯示 `owner-order-detail-mediation-result` 與 `sitter-order-detail-mediation-result`，內含結果「已結案」、調解時間「2026-12-05 14:30」、調解退款「$ 500」、依據「雙方同意退還第二天費用」；其餘依 PRD-009 §4.4 `COMPLETED` 列，不顯示任何操作按鈕。Given 經 O11 / O12 結案的訂單，Then 不存在調解結果區塊。對應：§4.6、BR-15
- [ ] **AC-3.4 (O17 取消結果與 ADMIN 頁)**：Given AC-2.2 未登記調解退款的 O17 訂單，When 飼主與保母開啟訂單頁，Then 取消結果顯示「平台調解後取消」，調解結果區塊顯示結果「已取消」、「無調解退款」與依據全文；When ADMIN 開啟 `/admin/orders/:orderId`，Then 顯示 `admin-order-mediation-result`（內容相同），無調解與作廢入口。對應：§4.6、BR-15
- [ ] **AC-3.5 (通知寫入失敗整筆回滾)**：Given 注入「寫入 `ORDER_MEDIATED` 通知後交易失敗」，When ADMIN 送出 AC-2.1 的調解，Then 500 `INTERNAL_ERROR`；訂單仍 `DISPUTED`、V2 仍 `PENDING`、無 `ADMIN_ADJUSTMENT`、待辦仍 OPEN、`order_logs` 與通知皆 0 筆新增。對應：BR-11、EX-19
- [ ] **AC-3.6 (調解結束的變更不顯示「已拒絕」)**：Given 與 AC-2.1 同條件的另一筆 `DISPUTED` 訂單（不沿用 AC-2.1 的訂單），且該訂單在減少 V3 的變更 M1 之前另有一筆變更 M0：飼主發起、保母以原因「當週無法服務」拒絕（PRD-016 AC-2.6，`REJECTED`，從未進入 `AWAITING_*`）；When ADMIN 依 AC-2.1 的步驟調解成功（`COMPLETED`；M1 `AWAITING_REFUND` → `REJECTED`，V3 仍 `CANCELLED`），Then E19（以 OWNER、SITTER、ADMIN token 分別呼叫）、E18 與 E27 `modifications[]` 的 M1 皆為 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`；When ADMIN 開啟 `/admin/orders/:orderId`、飼主開啟 `/owner/orders/:orderId`、保母開啟 `/sitter/orders/:orderId`，Then 三方變更歷史 `modification-history-item-{M1}` 的狀態文字皆為「平台調解結束」、不為「已拒絕」，並顯示說明「已取消的行程維持取消，款項以平台調解結果為準」；「非紅字拒絕樣式」的斷言方式依 SD-ORDER §9.1（CQ-15），寫 TS 前須定案；ADMIN 頁的 `modification-history-item-{M1}` 與 `modification-history-item-{M0}` 皆不可點、不含連到協商頁的連結；When 飼主與保母點 `modification-history-item-{M1}` 進入協商頁唯讀明細，Then 狀態文字「平台調解結束」並顯示同一說明，無任何動作按鈕。對照組：同一訂單的 M0 在 E18、E19、E27 皆 `status=REJECTED` 且 `endedReason` 不為 `ADMIN_MEDIATED`（不輸出或 `null`）；三方 `modification-history-item-{M0}` 與飼主 / 保母的協商頁唯讀明細皆顯示「已拒絕」，不顯示上述說明。Given AC-2.2 的 O17 訂單（減少 V3、V4 的變更 M2 經調解 `AWAITING_REFUND` → `REJECTED`），When 以 OWNER token 呼叫 E19 取 M2、飼主開啟 `/owner/orders/:orderId`，Then E19 回 `status=REJECTED`、`endedReason=ADMIN_MEDIATED`，飼主 `modification-history-item-{M2}` 顯示「平台調解結束」與說明「已取消的行程維持取消，款項以平台調解結果為準」。對應：T4、§4.6 第 3 點、BR-19
- [ ] **AC-3.7 (調解結束變更的差額加註「未執行」)**：Given AC-3.6 的訂單於調解前（M1 `AWAITING_REFUND`，議定新總額 1000、已收淨額 1500、差額 −500），When 飼主開啟 M1 協商頁，Then `modification-detail-diff` 的差額顯示「應退款 $ 500」，不含「（未執行）」；When ADMIN 依 AC-3.6 調解成功後，飼主與保母分別開啟 M1 協商頁，Then `modification-detail-diff` 的差額皆顯示「應退款 $ 500（未執行）」，同一張金額卡（`modification-detail-diff`）內新總額「$ 1,000」、已收淨額「$ 1,500」與調解前相同，E19 的 `newTotalAmount`、`netPaid`、`diff`（−500）與調解前相同。Given AC-3.2 的訂單（`AWAITING_SUPPLEMENT` 變更 MS，議定差額 +500，補款 `SUBMITTED` 500），When 調解成功後飼主與保母分別開啟 MS 協商頁，Then 差額皆顯示「應補款 $ 500（未執行）」。對照組（以下兩筆變更各用另一張訂單建立，不加入 AC-3.6 的訂單，避免改變該訂單 E18 的變更筆數）：(1) 一般 `REJECTED`：Given 保母發起並報價、差額 −500 的變更（PRD-016 AC-1.3，`QUOTED`），飼主拒絕（PRD-023 AC-1.6，`REJECTED`，無 `endedReason`），When 飼主與保母分別開啟其協商頁，Then `modification-detail-diff` 的差額顯示「應退款 $ 500」，不含「（未執行）」；(2) `SETTLED`：Given 依 PRD-023 AC-1.3 → AC-3.1 退款確認結束的變更（`SETTLED`，議定差額 −500），When 飼主開啟其協商頁，Then 差額顯示「應退款 $ 500」，不含「（未執行）」。對應：§4.6 第 3 點、BR-19

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 不新增實體。讀寫既有 SD-ORDER 擁有的 `orders`、`payments`（`ADMIN_ADJUSTMENT`）、`modification_requests`、`admin_tasks`、`order_logs`；調解依據寫入 `order_logs` payload 與 `ADMIN_ADJUSTMENT` 依據欄位。ADMIN 帳號沿用 PRD-000 主流程 G。不新建全域稽核實體 |
| API | 全部由 SD-ORDER 提供：E16（O16）、E27（ADMIN 訂單詳情）、E28（待辦清單）、E29（調解）；E10 / E12 / E13（付款、submission、憑證網址，可讀範圍 ADMIN）；E2（飼主 / 保母訂單詳情需回傳調解結果，見 §9.2 回寫）；E18、E19、E27 `modifications[]` 新增衍生欄位 `endedReason`（BR-19，見 §9.2 回寫）|
| 畫面 | ADMIN：導覽（`admin-nav-tasks`、`admin-nav-kyc`、`admin-nav-forbidden-keywords`、`admin-nav-subscription`、`admin-nav-sitters`）；`/admin/tasks`（ADMIN 登入後的預設頁；`admin-tasks-tab-open`、`admin-tasks-tab-resolved`、`admin-task-item-{taskId}`、`admin-tasks-empty`）；`/admin/orders/:orderId`（`admin-order-detail`；行程唯讀列 `admin-order-visit-{visitId}`（日期、方案、狀態），日誌已送出時顯示 `admin-order-visit-{visitId}-care-log-link`「查看照護日誌」→ `/orders/:orderId/visits/:visitId/care-log`；待辦列 `admin-order-task-{taskId}`（類型、狀態、處理結果、建立時間）；稽核紀錄容器 `admin-order-logs`、每列 `admin-order-log-{index}`（時間正序、0 起）（SD-ORDER §9.1，使用者決定 2026-12-24 Q-3）；`btn-admin-void`、`admin-void-input-reason`、`admin-void-btn-confirm`、`admin-mediation-refund-{paymentId}-exported`、`admin-mediation-refund-{paymentId}-not-exported`、`admin-mediation-input-amount`、`admin-mediation-input-basis`、`admin-mediation-btn-submit`、`admin-mediation-confirm-dialog`、`admin-mediation-confirm-dialog-btn-confirm`、`admin-mediation-confirm-dialog-btn-cancel`、`admin-order-mediation-result`）。飼主 / 保母：`/owner/orders/:orderId`（`owner-order-detail-mediation-result`）、`/sitter/orders/:orderId`（`sitter-order-detail-mediation-result`）。三方變更歷史列 `modification-history-item-{modificationId}`（PRD-016）與飼主 / 保母協商頁唯讀明細：`endedReason=ADMIN_MEDIATED` 時狀態文字「平台調解結束」與說明文字（BR-19；說明文字與協商頁狀態文字的 testid 待 SD-ORDER 定義，CQ-15）。飼主 / 保母協商頁「金額」卡 `modification-detail-diff`：`endedReason=ADMIN_MEDIATED` 時差額加註「（未執行）」（BR-19、AC-3.7）。現況差異：調解依據目前只在勾選「手動調整金額」時出現，改為一律必填；調解結束的變更目前三方皆顯示紅字「已拒絕」，改依 BR-19；調解結束的變更協商頁金額卡目前仍顯示「應退款 $ 500」未加註，改依 BR-19 |
| 通知 | O15 / O17 → 飼主、保母：`ORDER_MEDIATED`（站內 + Email，`ORDER_AFFAIR` 可關閉）；O15 / O17 作廢 `SUBMITTED` 補款 → 雙方「此筆補款由雙方自行處理」（不可關閉，PRD-014 N-28）；O16 → 雙方（不可關閉，PRD-014 N-14）。ADMIN 不收通知 |
| 排程 | 無 |

### 9.1 歸屬說明

本卡歸 SD-ORDER（使用者決定 2026-12-24，CQ-11）：拆卡後內容全部是訂單畫面，使用的 table 都屬 SD-ORDER，`/admin/tasks`、`/admin/orders/:orderId` 的路由與 testid 也已在 SD-ORDER §9.1 / §9.3 定義；SD-TRUST 不擁有任何相關 table。`00-SD-PLAN` §0 已改列 SD-ORDER（2026-12-24 回寫）。

### 9.2 需回寫的文件（本次不修改，核准後由主流程處理）

| 文件 | 位置 | 回寫內容 | 觸發 |
|------|------|---------|------|
| SD-ORDER（Approved） | §6.3 E29、§4.5 時序、§6.5 | Request 新增頂層 `basis`（必填 1–500 字）；`adjustment` 只留 `amount`（依據沿用頂層 `basis`）；缺 `basis` → 400 | BR-9（CQ-4） |
| SD-ORDER（Approved） | §6.3 E2、E27 | 新增 `mediation`：`{ outcome, mediatedAt, basis, adjustments: [ { paymentId, amount, source: MANUAL 或 EXPORTED_REFUND } ] }`，O15 / O17 訂單才回傳，OWNER / SITTER / ADMIN 皆可見 | §4.6、BR-15 |
| SD-ORDER（Approved） | §7.2 `ORDER_MEDIATED` 列、§9.1 `/admin/tasks` 與 `/admin/orders/:orderId` 列、§9.3 | 範本文案與類別依 BR-13；`/admin/tasks` 加「待處理 / 已處理」分頁、兩種空狀態文案，並設為 ADMIN 登入後預設頁；調解確認框與預估結果提示；補 §9 畫面列的 testid；移除「其餘 PRD-020 改寫時定義」 | BR-3、BR-7、BR-13、§9（CQ-12~14） |
| SD-ORDER（Approved） | §0 涵蓋 PRD、§1 AC 對應實作表 | 涵蓋 PRD 加 PRD-020（畫面與操作流程），PRD-020 全部 AC 列入 AC 對應表 | CQ-11 |
| SD-NOTIFY（Approved） | 範本種子 | `ORDER_MEDIATED` 範本（`ORDER_AFFAIR`、可關閉、文案 BR-13） | BR-13 |
| PRD-014（In Review，2026-12-24 已回寫） | §4.4 N-47、表頭相依 PRD | N-47 由「未核准卡的事件」移入事件清單：收件 OWNER、SITTER，對象 訂單另一方，類別 `ORDER_AFFAIR`，可關閉，來源 SD-ORDER | BR-13（CQ-10） |
| SD-FRONTEND-SPEC | 第 273 行 | 改為「ADMIN 後台在 PWA 內以 `/admin/*` 路由提供，桌機優先」，刪除「延後至 Phase 6 獨立實作」；登入後依角色導向的規則補「ADMIN → `/admin/tasks`」 | BR-1、BR-3（CQ-9、CQ-14） |
| 00-SD-PLAN | §0 SD-ORDER 列、SD-TRUST 列、第 19 行說明 | PRD-020 從 SD-TRUST 列移到 SD-ORDER 列（第 19 行「PRD-020 重寫後只負責畫面…呼叫 SD-ORDER 的端點」改為「PRD-020 歸 SD-ORDER」）；SD-TRUST 列的「PRD-010、020 仍 Draft」與「信用分數待 PRD-010 / 020 併入」改為 PRD-010、PRD-029；PRD-012 的人工開通歸 SD-BILLING | CQ-1、CQ-11 |
| PRD-015（Draft） | 備註 | 承接舊 PRD-020 備註「金流手續費揭露」（線上支付開啟時告知手續費率、平台零抽成） | 審查第 1 輪 #17 |
| PRD-017（Approved） | §9.1 X-3 | 註記已由 PRD-020 2026-12-24 改寫解除（停權不動訂閱定案、無撤銷認證、敏感詞只留入口） | CQ-2 |
| PRD-018（In Review，2026-12-24 已回寫） | §9.1 X-2 | 同上（入口已改為引用 BR-15、不做強制隱藏） | — |
| PRD-009、TS-009、TS-024、TS-JOURNEY-04 | 「依賴未重寫的 PRD-020」標記 | 本卡核准後解除，調解結果區塊 testid 依 §9 | PRD-024 §4.5 |
| TS-020 | 全文 | 依本卡 AC 重寫 | — |
| SD-ORDER（Approved） | §6.3 E18、E19、E27 `modifications[]`；§1 AC 對應實作表 | Response 新增 `endedReason`（`ADMIN_MEDIATED` 或不輸出 / `null`），寫明判斷方式（不加資料表欄位）；AC 對應表加 PRD-020 AC-3.6 | BR-19（使用者決定 2026-12-27） |
| SD-ORDER（Approved） | §9.1 `/orders/:orderId/modifications/:modificationId`、變更歷史、`/admin/orders/:orderId` 列 | 狀態文字「平台調解結束」、非紅字樣式、說明文字；定義協商頁狀態文字與說明文字 testid（CQ-15） | BR-19 |
| SD-FRONTEND-SPEC | §狀態文字對照表「變更 `modification_requests.status`」列（第 333 行） | 補註：`REJECTED` 且 `endedReason=ADMIN_MEDIATED` 顯示「平台調解結束」（衍生顯示，不是新狀態碼），其餘 `REJECTED` 仍「已拒絕」 | BR-19 |
| TS-020 | §2.6 | 新增 AC-3.6 步驟（含 M0 對照組） | AC-3.6 |
| PRD-016 | §4.6 終態唯讀結果列、變更歷史列表說明 | 補註「調解結束的 `REJECTED`（`endedReason=ADMIN_MEDIATED`）依 PRD-020 BR-19 顯示『平台調解結束』與說明，不顯示『已拒絕』」 | BR-19（審查第 3 輪建議 1） |
| PRD-024 | §4.5「O15 / O17 調解結案」列 | 「本卡要求的行為」補引用 PRD-020 BR-19（變更 `REJECTED` 另回 `endedReason=ADMIN_MEDIATED`，畫面顯示「平台調解結束」） | BR-19（審查第 3 輪建議 1） |
| TS-JOURNEY-04（選擇性） | 第 49 行「已拒絕」說明 | 補註調解結束的變更依 PRD-020 BR-19 顯示「平台調解結束」，一般拒絕仍「已拒絕」 | BR-19（審查第 3 輪建議 1） |
| SD-ORDER（Approved） | CQ-58；§9.1 `/orders/:orderId/modifications/:modificationId` 列（協商頁文案）；§1 AC 對應實作表 | 協商頁金額卡 `modification-detail-diff`：`endedReason=ADMIN_MEDIATED` 時差額文字加「（未執行）」（「無差額」不加），前端衍生、E18 / E19 / E27 不加欄位；AC 對應表加 PRD-020 AC-3.7；金額卡內新總額 / 已收淨額目前無個別 testid，AC-3.7 以 `modification-detail-diff` 卡內文字斷言，SD 若要個別斷言可補 `modification-detail-new-total` / `modification-detail-net-paid`（選擇性，審查第 4 輪 #3） | BR-19、AC-3.7（使用者決定 2026-12-28） |
| SD-FRONTEND-SPEC | §6.4（金額 / 差額顯示） | 差額文案「應補款 $ X」/「應退款 $ X」/「無差額」補註：變更 `endedReason=ADMIN_MEDIATED` 時前兩者加「（未執行）」 | BR-19（使用者決定 2026-12-28） |
| TS-020 | §2.6 AR-15、AR-18 期望；新增 AC-3.7 步驟 | AR-15 / AR-18 期望補「`modification-detail-diff` 差額為『應退款 $ 500（未執行）』」，並斷言 `VOID` 退款卡 `payment-block-{退款 paymentId}` 內 `payment-refund-account-hint` 數量為 0（PRD-007 AC-1.2、§9.1；SD 尚未新增該 testid 前，以容器內兩句退款帳號提示文字的數量皆為 0 斷言）；補調解前（不加註）、`AWAITING_SUPPLEMENT` 調解結束（飼主與保母皆「應補款 $ 500（未執行）」）、一般 `REJECTED` 對照組（保母報價差額 −500 → 飼主拒絕，不加註）、`SETTLED` 對照組（不加註）步驟，兩個對照組用另一張訂單，不放在 M-END（AR-12 斷言 E18 恰 2 筆）；說明欄註明 AC-3.7 | AC-3.7；審查第 4 輪 #1、#2、#4、#5 |
| PRD-016、PRD-023（選擇性） | PRD-016 §4.3 差額文案；PRD-023 §4.1 第 1 點 | 補註「調解結束的變更（`endedReason=ADMIN_MEDIATED`）差額加註『（未執行）』，依 PRD-020 BR-19」 | BR-19（使用者決定 2026-12-28） |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 本卡怎麼拆？ | PRD-020 只留後台導覽、待辦、訂單唯讀頁、O16 作廢、O15 / O17 調解；訂閱人工開通 / 展期併入 PRD-012；內部信用指標另開 PRD-029；KYC、停權、敏感詞只留入口 | 已決（使用者決定 2026-12-24）：採建議 → 表頭、§4.1、BR-18；PRD-012 主流程 D；PRD-029 |
| CQ-2 | 停權期間凍結訂閱倒數、復權後延長有效期要不要做？ | 本次不做；停權不動訂閱 | 已決（使用者決定 2026-12-24）：採建議 → BR-18 |
| CQ-3 | ADMIN 的「警告」與「註銷他人帳號（含剩餘訂閱天數退款工單）」要不要做？ | 都不做 | 已決（使用者決定 2026-12-24）：採建議 → BR-18 |
| CQ-4 | 調解時要不要上傳「協商結論憑證」？ | 不做上傳；調解依據文字 1–500 字必填，寫入 `order_logs` 並顯示於調解結果區塊 | 已決（使用者決定 2026-12-24）：採建議 → §4.5、BR-9、BR-15、AC-2.5、AC-3.3 |
| CQ-5 | 線上退刷是否在本卡範圍？ | 不在；調解退款一律 `ADMIN_ADJUSTMENT` 登記，線上付款上線時再定 | 已決（使用者決定 2026-12-24）：採建議 → BR-12 |
| CQ-6 | 內部信用指標要不要保留？規則為何？ | 保留但拆卡；初始 100、下限 0、無上限；增減非 0、原因必填 1–200 字；低於 60 標「高風險」不觸發自動動作；前台不可見；異動寫稽核 | 已決（使用者決定 2026-12-24）：採建議 → PRD-029 |
| CQ-7 | 人工開通 / 展期的規則 | 等級四選一；非 FREE 必帶到期日（Asia/Taipei 日期，≥ 今天，到期日隔天 00:00 失效）；FREE 不帶到期日；原因必填 1–200 字；立即生效；寫 `ADMIN_SUBSCRIPTION_SET` 稽核 | 已決（使用者決定 2026-12-24）：採建議 → PRD-012 主流程 D |
| CQ-8 | 是否確認 MVP 不做折扣碼？（BR §5.7.1 有寫） | 確認不做，推廣與補償由 ADMIN 人工展期 | 已決（使用者決定 2026-12-24）：採建議 → BR-18；PRD-012 主流程 D |
| CQ-9 | ADMIN 後台的前端形式 | PWA 內 `/admin/*` 路由，不用 Retool；桌機優先；SD-FRONTEND-SPEC 第 273 行同步更正 | 已決（使用者決定 2026-12-24）：採建議 → BR-1、§9.2 |
| CQ-10 | 調解結案通知 `ORDER_MEDIATED` 的對象、類別與文案 | 通知雙方；`ORDER_AFFAIR`（可關閉）；「平台已完成此訂單的調解，結果：{已結案 / 已取消}」；作廢 `SUBMITTED` 補款的通知依 baseline §3.6 不可關閉 | 已決（使用者決定 2026-12-24）：採建議 → BR-13、BR-14、AC-3.1、AC-3.2 |
| CQ-11 | 本卡歸屬 SD：00-SD-PLAN §0 列 SD-TRUST，但拆卡後內容全是訂單畫面（SD-ORDER §9.1 已定義路由與 testid，SD-TRUST 不擁有相關 table），是否改列 SD-ORDER？ | 改列 SD-ORDER（比照「SD-ORDER 擁有 O1–O17」與 SD-ORDER §9.1 已定義的 ADMIN 路由）；00-SD-PLAN §0 SD-TRUST 列移除 PRD-020、改列 PRD-029 | 已決（使用者決定 2026-12-24）：採建議 → 表頭、§9.1、§9.2 |
| CQ-12 | 待辦清單是否提供「已處理」分頁，讓 ADMIN 找到待辦已 `RESOLVED` 的訂單（baseline CQ-84 允許唯讀，但目前沒有入口）？ | 提供 `admin-tasks-tab-open`「待處理」/`admin-tasks-tab-resolved`「已處理」兩個分頁，皆依建立時間由舊到新（E28 `status` 參數已支援，不改 API） | 已決（使用者決定 2026-12-24）：採建議 → §4.2、BR-3、AC-1.3 |
| CQ-13 | 調解送出前是否提示預期結果並二次確認？終態由系統判斷，ADMIN 在畫面上看不到會結案還是取消 | 顯示「依目前行程，送出後訂單將{結案 / 取消}」（依 E27 行程即時計算，以後端結果為準）並要求確認對話框 `admin-mediation-confirm-dialog` | 已決（使用者決定 2026-12-24）：採建議 → §4.5、BR-7、AC-2.1、AC-2.2 |
| CQ-14 | ADMIN 登入後的預設頁 | `/admin/tasks` | 已決（使用者決定 2026-12-24）：採建議 → §4.1、BR-3、AC-1.1 |
| CQ-15 | 「平台調解結束」的說明文字與協商頁狀態文字 testid、「非紅字樣式」的可觀察方式，SD-ORDER §9.1 尚未定義（前端現有 `modification-detail-status` 未列在 SD） | 交 SD-ORDER 定義：協商頁狀態文字沿用 `modification-detail-status` 並列入 §9.1；說明文字列 `modification-history-item-{modificationId}-mediated-note`、協商頁 `modification-detail-mediated-note`；樣式以 `data-ended-reason="ADMIN_MEDIATED"` 屬性斷言，不斷言顏色 | 已決（SD-ORDER CQ-58，使用者 2026-12-27 核准 SD-ORDER）：歷史列狀態 `modification-history-status-{id}`、說明 `modification-history-mediated-note-{id}`（依 SD 審查 R5-B1 改名，不用 `modification-history-item-` 前綴）、協商頁 `modification-detail-status` / `modification-detail-mediated-note`；以 `data-ended-reason="ADMIN_MEDIATED"` 加 `data-tone="neutral"` 斷言，不斷言顏色 |
| CQ-16 | ADMIN 有沒有變更詳情頁？現行 `/orders/:orderId/modifications/:modificationId` 只開放 OWNER / SITTER（SD-ORDER §9.1、前端路由），ADMIN 只有訂單唯讀頁的變更歷史列；使用者決定寫「三方變更紀錄列與變更詳情頁」 | 不新增 ADMIN 詳情頁：ADMIN 只驗變更歷史列與 E19（ADMIN token）回 `endedReason`；飼主 / 保母驗列與協商頁唯讀明細（AC-3.6 依此撰寫） | 已決（使用者決定 2026-12-27）：採建議 → §4.6 第 3 點、BR-19、AC-3.6 |
| CQ-17 | 純新增（只有新增、沒有減少行程）的 `AWAITING_SUPPLEMENT` 變更被調解結束時，沒有「已取消的行程」，說明文字「已取消的行程維持取消」語意不精確 | 一律顯示同一句說明，不依變更內容分流（文案單純、前端不需判斷變更內容） | 已決（使用者決定 2026-12-27）：採建議 → §4.6 第 3 點、BR-19 |
| CQ-18 | 非調解結束的變更，`endedReason` 是不輸出還是輸出 `null`？ | 交 SD-ORDER 依全域 JSON 序列化慣例決定；AC-3.6 以「不為 `ADMIN_MEDIATED`（不輸出或 `null`）」斷言，兩者皆通過 | 已決（SD-ORDER CQ-58，使用者 2026-12-27 核准 SD-ORDER）：不輸出（全域 non-null） |
| CQ-19 | 調解結束的變更差額為「無差額」時要不要加註「（未執行）」？依 baseline §3.4 狀態機，差額 = 0 於飼主同意時直接 `SETTLED`，不會進入 `AWAITING_*`，`endedReason=ADMIN_MEDIATED` 的變更議定差額必不為 0（E19 `diff` 為議定值，SD-ORDER §6.3 E19「同意後為 `agreed_*`」，調解不改），實務上不存在 | 不加註；規則仍寫明，前端只對差額 ≠ 0 加註，避免日後狀態機變動時出現「無差額（未執行）」 | 已決（使用者決定 2026-12-28）：採建議 → §4.6 第 3 點、BR-19 |
| CQ-20 | 已匯出的 `SUBMITTED` 退款在調解時等額自動補登 `ADMIN_ADJUSTMENT`（BR-10），款項實際已退；此時協商頁仍顯示「應退款 $ 500（未執行）」，與「已退」事實不完全一致。是否依退款是否已匯出分流（例如改「（以調解退款登記）」）？ | 不分流，一律「（未執行）」：語意為「本變更流程未執行此差額」，實際款項見調解結果區塊（已匯出那筆有「（已匯出退款補登）」加註，§4.6 第 1 點）；與 CQ-17 一律同一句的取向一致 | 已決（使用者決定 2026-12-28）：採建議，一律「（未執行）」 → §4.6 第 3 點、BR-19 |
| CQ-21 | 「（未執行）」是否也套用在協商頁以外顯示差額的地方（例如通知內文、ADMIN 訂單唯讀頁）？ | 不套用：目前只有飼主 / 保母協商頁金額卡顯示差額；變更歷史列不顯示差額；ADMIN 無協商頁（CQ-16）；調解後不再發變更差額相關通知 | 已決（使用者決定 2026-12-28）：採建議，只用在協商頁 → §4.6 第 3 點、BR-19 |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-05-09 | 建立 | |
| 2026-12-24 | 依新範本全文改寫並拆卡（保留編號）：本卡只留後台導覽、待辦清單、訂單唯讀頁、O16 作廢畫面、O15 / O17 調解與調解結果呈現（3 個子模組，AC 8 / 8 / 5 共 21 條，BR 18 條）；訂閱人工開通 / 展期併入 PRD-012 主流程 D；內部信用指標另立 PRD-029；KYC、停權、敏感詞只留入口；刪除停權凍結訂閱、警告、ADMIN 註銷、線上退刷、憑證上傳、「調整最終金額 / 強制結案 → COMPLETED」、「退款 ≤ 訂單總額」、Admin / System Audit Log 實體、Retool；金流手續費揭露移交 PRD-015；表頭改「歸屬 SD」；CQ-1~10 依建議定案，新增 CQ-11~14；狀態 In Review | 審查第 1 輪 #1~#17（`docs/reviews/PRD-020-admin-dashboard.review.md`）；跨卡檢查 S-2~S-5、C-4、C-5、C-6、C-8、C-9、C-11、C-12（`docs/reviews/_prd-cross-check.md`）；使用者決定 2026-12-24 |
| 2026-12-24 | CQ-11~14 依建議定案：表頭歸屬 SD 改 SD-ORDER（§9.1、§9.2 補 00-SD-PLAN 與 SD-ORDER 涵蓋 PRD 回寫）；待辦清單加「待處理 / 已處理」分頁與兩種空狀態（§4.2、BR-3、AC-1.3）；調解送出前顯示預估結果並跳確認框（§4.5、BR-7、AC-2.1、AC-2.2）；ADMIN 登入後進入 `/admin/tasks`（§4.1、AC-1.1）；§9 畫面補 testid。AC 數不變（8 / 8 / 5），狀態維持 In Review | 使用者決定 2026-12-24 |
| 2026-12-24 | 依審查第 2 輪 3 項建議修正：#1 EX-3 涵蓋對範圍外訂單呼叫 E16 / E29 → 403 `FORBIDDEN`，AC-1.5 補 E29 對範圍外訂單 403；#2 EX-10 刪除「鎖後出現新 `SUBMITTED` 退款」括號（`DISPUTED` 凍結下不會發生）；#3 AC-1.7 補兩位 ADMIN 同時作廢（後到者 403 或 409，只有 1 筆作廢紀錄與通知）。AC 數不變，狀態維持 In Review | 審查第 2 輪（`docs/reviews/PRD-020-admin-dashboard.review.md`）；使用者決定 2026-12-24 |
| 2026-12-24 | 狀態 In Review → Approved | 使用者 2026-12-24「核准 PRD-019、PRD-010、PRD-020、PRD-029」 |
| 2026-12-24 | 核准後修訂（狀態維持 Approved）：EX-2「使用者看到」由「直接開 `/admin/*` 顯示『無權限』」改為「全站 `RequireRole` 轉址至目前角色首頁，無『無權限』頁」。維持 Approved 的理由：AC、API、錯誤碼（403 `ROLE_MISMATCH`）、狀態機皆不變，沒有 AC 斷言「無權限」頁；改的是前端路由守衛呈現，與全站既有 `RequireRole` 行為及使用者 2026-12-10 對 `/admin/kyc` 的決定對齊，屬同步實作細節 | SD-ORDER CQ-53（使用者決定 2026-12-24，SD 回寫） |
| 2026-12-24 | 核准後修訂，狀態 Approved → In Review（畫面文案變更且有 AC 斷言）：§4.6 調解結果區塊中，已匯出 `SUBMITTED` 退款的等額自動補登那筆加註「（已匯出退款補登）」，與手動調解退款區分；AC-2.3 補斷言飼主訂單頁列出「$ 500（已匯出退款補登）」與「$ 1,000」。另：§9.2 PRD-014、PRD-018 列狀態標籤改「（In Review，2026-12-24 已回寫）」（跨卡檢查 Z1）。AC 數不變 | SD-ORDER Q-2（使用者決定 2026-12-24）；跨卡檢查 Z1 |
| 2026-12-24 | 狀態維持 In Review：表頭「歸屬 SD」與 §9.1 的「00-SD-PLAN 仍列 SD-TRUST，待回寫」改為「已回寫」；§9 畫面補 SD-ORDER §9.1 定義的 testid：`admin-order-visit-{visitId}`、`admin-order-visit-{visitId}-care-log-link`、`admin-order-task-{taskId}`、`admin-order-logs`、`admin-order-log-{index}`。AC 不變 | SD delta 審查 Z11（`docs/reviews/_sd-cross-check.md`）；SD-ORDER Q-3、O-8（使用者決定 2026-12-24） |
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-26 | 狀態 Approved → In Review（AC 前提與斷言變更）：Q-2 AC-2.1 前提由「O13 進入、V2 `PENDING`」改為「O14 進入」（O13 須所有有效行程已結束，PRD-009 E26，原前提不可達），補斷言變更 `REJECTED`、退款 payment `VOID`，`total_amount` 改為「與調解前相同」，待辦改 `MODIFICATION_PAYMENT_DISPUTE`；另補 O13 入口情境（行程全 `DONE`、`SERVICE_DISPUTE` 待辦關閉、調解退款 300、已收淨額 700）；AC-2.8 註明 O14 進入；AC-3.3、AC-3.5、AC-1.8 沿用 AC-2.1 自動對齊。Q-3 AC-2.2 金額改為 4 天 × 500 = 2000、減少 V3、V4 退款 1000，斷言不變。Q-9 AC-3.1、AC-3.2 Email 狀態改以「應寄（`PENDING`，測試網域 C11 後 `SUPPRESSED_TEST`）vs 偏好關閉（`SKIPPED_PREFERENCE`）」區分。AC-1.3 / EX-17 / §4.2 `size` 上限對齊 SD-ORDER（50；`size=51` → 400 `field=size`、`max=50`，`size=50` 200）。AC 數不變（8 / 8 / 5） | TS-020 §5 Q-2、Q-3、Q-9 與 AC-1.3 size 差異；使用者決定 2026-12-26（照建議回寫） |
| 2026-12-26 | 狀態 In Review → Approved | 使用者 2026-12-26「核准 PRD-020、SD-ORDER、TS-020」 |
| 2026-12-27 | 狀態 Approved → In Review（新增 API 欄位、畫面文案與 AC）：O15 / O17 結束的變更狀態仍 `REJECTED`（狀態機、baseline 不變），E18、E19、E27 `modifications[]` 新增衍生欄位 `endedReason=ADMIN_MEDIATED`（`REJECTED` 且曾進入 `AWAITING_*`；不加資料表欄位，判斷交 SD）；三方變更歷史列與飼主 / 保母協商頁唯讀明細顯示「平台調解結束」（非紅字拒絕樣式）並附說明「已取消的行程維持取消，款項以平台調解結果為準」，一般 `REJECTED` 仍「已拒絕」。改 §4.5 第 3 點、§4.6 新增第 3 點、新增 BR-19、新增 AC-3.6（子模組 3 由 5 條增為 6 條，AC 8 / 8 / 6）、§9 API / 畫面列、§9.2 新增 SD-ORDER ×2、SD-FRONTEND-SPEC、TS-020 回寫列、新增 CQ-15~18。同日 CQ-16（不新增 ADMIN 變更詳情頁，ADMIN 只驗變更歷史列與 E19）、CQ-17（說明文字一律同一句，不依變更內容分流）依建議定案，寫回 §4.6 第 3 點與 BR-19；CQ-15、CQ-18 留給 SD；狀態維持 In Review。再依審查第 3 輪建議 1–6 修訂：§9.2 補 PRD-016 §4.6、PRD-024 §4.5、TS-JOURNEY-04（選擇性）回寫列；AC-3.6「非紅字樣式」改為斷言方式依 SD-ORDER §9.1（CQ-15）、寫 TS 前定案；AC-3.6 O17 句明寫 E19（OWNER token）與飼主變更歷史列斷言；AC-3.6 Given 改為「與 AC-2.1 同條件的另一筆訂單」，不動 AC-2.1 共用 fixture；§4.6 第 3 點補「ADMIN 訂單唯讀頁的變更歷史列不連到協商頁」，AC-3.6 加 ADMIN 的 M1 / M0 列不可點斷言；00-PRD-PLAN 第 88 行補 2026-12-26 歷程。AC 數不變（8 / 8 / 6），狀態維持 In Review | 使用者決定 2026-12-27（含 CQ-16、CQ-17）；TS-020 e2e 驗收 `.e2e-runs/20261227-1753/acceptance.md`「另外發現」第 1 點；審查第 3 輪建議 1–6（`docs/reviews/PRD-020-admin-dashboard.review.md`） |
| 2026-12-27 | 狀態 In Review → Approved | 使用者 2026-12-27「核准 PRD-020」 |
| 2026-12-27 | CQ-15、CQ-18 標已決（SD-ORDER CQ-58 定案，回寫結果；AC 語意不變，屬同步實作細節，狀態不變） | TS-020 §5 Q-11；使用者 2026-12-27 核准 SD-ORDER |
| 2026-12-28 | 狀態 Approved → In Review（畫面文案變更並新增 AC）：`endedReason=ADMIN_MEDIATED` 的變更，飼主 / 保母協商頁「金額」卡 `modification-detail-diff` 差額文字加註「（未執行）」（「應退款 $ X（未執行）」「應補款 $ X（未執行）」），數字保留（議定值，調解不改）；「無差額」不加註；一般 `REJECTED` 與其他狀態不變；API 不加欄位。改 §4.6 第 3 點（新增一點）、BR-19（擴充規則與出處）、新增 AC-3.7（子模組 3 由 6 條增為 7 條，AC 8 / 8 / 7）、§9 畫面列、§9.2 新增 SD-ORDER（CQ-58 / §9.1 協商頁文案 / AC 對應表）、SD-FRONTEND-SPEC §6.4、TS-020（AR-15 / AR-18 期望與 AC-3.7 步驟）、PRD-016 / PRD-023（選擇性）回寫列；新增 CQ-19~21。同日 CQ-19（「無差額」不加註，只對差額不為 0 加註）、CQ-20（一律「（未執行）」，不依退款是否已匯出分流）、CQ-21（只用在協商頁）依建議定案，移除 §4.6 第 3 點、BR-19 的「待確認」字樣；狀態維持 In Review | 使用者決定 2026-12-28「差額加註『未執行』（建議）」及 CQ-19~21 採建議；TS-020 正式站驗收 `.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 4 點 |
| 2026-12-28 | 依審查第 4 輪修正（狀態維持 In Review）：#1 AC-3.7 補一般 `REJECTED` 對照組（保母報價差額 −500，PRD-016 AC-1.3 → 飼主拒絕，PRD-023 AC-1.6；差額「應退款 $ 500」不含「（未執行）」）；#2 MS 補款情境改為飼主與保母分別驗；#3 新總額 / 已收淨額寫明在 `modification-detail-diff` 金額卡內，§9.2 SD-ORDER 列補選擇性 testid；#4 兩個對照組註明用另一張訂單、不加入 AC-3.6 的訂單；#5 §9.2 TS-020 列補 AR-15 / AR-18 斷言 `VOID` 退款卡內兩句退款帳號提示數量為 0（PRD-007 AC-1.2）。AC 數不變（8 / 8 / 7） | 審查第 4 輪 #1~#5（`docs/reviews/PRD-020-admin-dashboard.review.md`）；跨卡檢查第 3 輪 Y-4（`docs/reviews/_prd-cross-check.md`）；使用者同意依審查修正 2026-12-28 |
| 2026-12-28 | 依審查第 5 輪修正（狀態維持 In Review）：§9.2 TS-020 回寫列的 `VOID` 退款卡斷言改為與 PRD-007 §9.1 一致的 testid 寫法：`payment-block-{退款 paymentId}` 內 `payment-refund-account-hint` 數量 0；SD 尚未新增該 testid 前以容器內兩句提示文字數量 0 斷言。AC 不變（8 / 8 / 7） | 審查第 5 輪（`docs/reviews/PRD-020-admin-dashboard.review.md`）；跨卡檢查第 4 輪 Z-1（`docs/reviews/_prd-cross-check.md`）；使用者同意依審查修正 2026-12-28 |
| 2026-12-28 | 狀態 In Review → Approved（使用者核准「核准 PRD-020」） | 使用者 |
