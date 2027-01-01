# 審查：PRD-007（第 1 輪，2026-11-21）

結論：需釐清

範圍：`docs/sa/fr/PRD-007-offline-payment.md`（In Review，3 子模組 × 8 AC = 24 條）。基準：`docs/sa/00-DOMAIN-BASELINE.md` 第 2 版（§7 CQ-1~67 視為已決）；抽樣 `reports/rereview/00-sample-SD-007.md`。相關卡只核對引用：PRD-006 / 016 / 023 / 024 / 025 / 026 / 027、PRD-014。

## 抽樣缺陷回顧

| 抽樣 # | 是否解決 | 說明 |
|--------|---------|------|
| #9 AC 不可觀察、缺錯誤碼 / 越權 / 格式 / 免責 / 冪等 / 通知失敗 / 補款 | 大致解決 | 24 條 G/W/T，錯誤碼、testid、狀態值齊全；殘留：401 與 ADMIN 上傳 / 駁回、SITTER 確認退款等越權格沒有 AC（#9），SUPPLEMENT 確認框沒有 AC（#4） |
| #10 壓縮 vs 拒絕；逾期未付 | 已解決 | BR-5 不壓縮、超過 422；O8 取代「未來擴充」 |
| #11 帳號無快照、可被盜改 | 部分解決 | 快照與「改帳號不影響既有 payment」已寫（BR-2、AC-1.1）；但快照本身是否加密未寫（#6），盜改偵測的盲點見 PRD-025 審查 |

| 缺陷模式 | 結果 |
|---------|------|
| P1 AC 不可觀察 | 殘留少量：AC-1.1「畫面不出現訂單總額」對 INITIAL 不可判定（`amount` = `total_amount`，數字相同）（#14） |
| P2 例外表沒錯誤碼 | 通過 |
| P3 跨模組流程只寫在下游 | 內容已上收，但引用仍指向拆卡前的 PRD-005 / 006 / 016（#1） |
| P4 前後矛盾並存 | 有：BR-22 兩種文案 vs EX-28 一種；§4.2-3.3 對 SUPPLEMENT 也說「由 O8 取消」；`DEADLINE_PASSED` payload 與 PRD-023 不一致（#3、#4） |
| P5 快照 / 竄改 | 快照加密未寫（#6）；付款提醒「已提醒」標記無人寫入，緊急單會被重複提醒（#7） |

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 重要 | 表頭「相依 PRD」、§1、§4.2-2、§4.2-4、§5 末段、BR-22、BR-23、AC-2.2、EX-18 | 引用的還是拆卡前的歸屬：O6 寫 PRD-005（實際 PRD-026）、O7 寫 PRD-006（實際 PRD-027）、補款 / 退款建立與結清寫 PRD-016（實際 PRD-023）、O14 寫 PRD-016（實際 PRD-024）、BR-23「PRD-016 同意變更時的通知」（同意在 PRD-023 BR-20）、EX-18「`PAYMENT_ALREADY_SUBMITTED`（PRD-006）」（實際 PRD-027 BR-6）。TS / SD 會依此追溯到錯的卡 | 表頭改為 PRD-006（O2）、PRD-026（O6）、PRD-027（O7）、PRD-023（補款 / 退款建立與結清）、PRD-024（O14、DISPUTED 凍結）；內文逐處替換 |
| 2 | 重要 | §4.1-4 步驟順序 | 「呼叫者為付款方」的檢查放在 GCS 上傳**之後**的交易內（步驟 3）。結果：任何登入者（BOLA）或方向不符的當事人都能讓系統先寫 GCS 物件再被 403 擋下；非當事人送不合格檔案拿到 422 而不是 403；payment 已 `VOID` / 已過 `due_at` 也會先上傳。冪等檢查在流程中的位置也沒寫 | 步驟改為：冪等查詢 → 授權（當事人、方向、角色）與狀態 / 期限預檢（不取鎖）→ 欄位與檔案驗證 → GCS 上傳 → 交易內重驗。並在 §3 寫明錯誤判斷順序（見 #5） |
| 3 | 重要 | §4.4-4、EX-12、AC-1.7 vs PRD-023 EX-13 / AC-2.7、PRD-016 BR-15、PRD-006 BR-9 | 同一個上傳端點（PRD-007 擁有）對 SUPPLEMENT 逾期：PRD-007 寫 payload `deadline=due_at`（AC-1.7 讀起來是「值 = `due_at`」），PRD-023 寫 `deadline=PAYMENT_DUE_AT`（期限名稱，符合 baseline §3.2「payload 帶期限名稱」）。PRD-006 又用小寫 `review_expires_at`。E2E 必有一方失敗 | PRD-007 改為 `deadline=PAYMENT_DUE_AT`，另帶 `deadlineAt`（ISO-8601 值）供畫面顯示；AC-1.7 改斷言 `deadline = "PAYMENT_DUE_AT"` 且 `deadlineAt = 2026-11-23T16:00:00Z`。PRD-006 的命名風格另通知 prd-writer 對齊 |
| 4 | 重要 | EX-28、§4.2-3.3、BR-22 | BR-22 已分 INITIAL / SUPPLEMENT 兩種確認框文案，但 EX-28 只寫 INITIAL 文案；§4.2-3.3「由 O8 排程取消」對 SUPPLEMENT 不成立（O8 只處理 INITIAL，補款逾時是 PRD-023 T8）；SUPPLEMENT 確認框沒有任何 AC。另外 SUPPLEMENT 文案「駁回後此次變更將失效」與 baseline §3.4 / PRD-023 4.3-3 不符：補款逾時時減少的行程**維持取消**、總額重算、可能產生系統退款，並非整個變更失效（見 CQ-14） | EX-28 改為兩種文案並分別寫後果；§4.2-3.3 改為「INITIAL 由 O8 取消；SUPPLEMENT 由 PRD-023 補款逾時處理」；在子模組 2 的既有 AC（例 AC-2.3）補一個 SUPPLEMENT 逾期駁回的確認框斷言 |
| 5 | 重要 | §3、§5 P1–P3、EX-9 / EX-11 / EX-12 | 多個錯誤同時成立時沒有判斷順序，AC 結果不唯一：例 payment `SUBMITTED` 且已過 `due_at` 時上傳 → `PAYMENT_STATE_CONFLICT` 還是 `DEADLINE_PASSED`？訂單 `DISPUTED` 時飼主駁回退款 → 403 還是 409？O8 已取消後上傳 → EX-9（`PAYMENT_STATE_CONFLICT`）還是 EX-12（`DEADLINE_PASSED`）？ | 在 §3 末加一條判斷順序：401 → 403 `ROLE_MISMATCH` → 404 → 403 `FORBIDDEN`（非當事人 / 方向不符 / O16 待辦已關閉）→ 400 / 422（欄位、檔案）→ 409 `ORDER_STATE_CONFLICT` → 409 `PAYMENT_STATE_CONFLICT` → 409 `DEADLINE_PASSED`。依此修 EX-9（「含訂單已取消」維持 `PAYMENT_STATE_CONFLICT`）並在 AC-1.7 補「`SUBMITTED` 且已過期限 → `PAYMENT_STATE_CONFLICT`」 |
| 6 | 重要 | BR-2、§9 資料 | 收款帳號快照存在 `payments`（SD-ORDER），但沒寫快照要加密。NFR-03「敏感個資加密」：「銀行帳號在儲存層必須 AES-256 加密、金鑰與業務資料隔離」；PRD-025 只加密即時帳號，快照若存明文等於繞過（抽樣 #1 / #11 同類風險） | BR-2 補「快照的帳號欄位依 NFR-03 加密存放，與 PRD-025 同一金鑰管理方式」；§9 資料欄註明 |
| 7 | 重要 | §4.4-2、BR-13、AC-3.2；PRD-006 BR-11 | 排程條件是「`now ≥ 首日 − 48h` 且 `UNPAID` 且尚未提醒」，但「已提醒」標記只由排程自己寫；PRD-006 O2 隨報價附提醒時**沒有**寫這個標記。緊急單報價後第一次排程仍會符合條件 → 重複提醒，AC-3.2「緊急單排程不另發」不會通過 | 二擇一並在兩卡一致：(a) 排程條件改為「`quoted_at < 首日 − 48h`」才處理；(b) O2 附提醒時同交易寫入已提醒標記（PRD-006 補一句）。建議 (a)，不需改 PRD-006 |
| 8 | 重要 | §3 角色表 | 方向 × 角色 × 動作仍有空格：(1) `method=ADMIN_ADJUSTMENT` 的 payment 被呼叫上傳 / 確認 / 駁回 → 403 還是 409 未定義；(2) ADMIN 對 `SUPPLEMENT` / `MODIFICATION_REFUND` 呼叫 O16 作廢端點的回應未定義；(3)「駁回 `MODIFICATION_REFUND`」ADMIN 欄只寫 ✗ 沒有碼 | (1) 對 `ADMIN_ADJUSTMENT` 的寫入一律 409 `PAYMENT_STATE_CONFLICT`（已 `VERIFIED`），不判方向；(2) 非 INITIAL → 403 `FORBIDDEN`（無對應 OPEN 待辦）；(3) 補 403 `ROLE_MISMATCH` |
| 9 | 重要 | 子模組 1、2 AC | 越權格沒有 AC：匿名 401（全卡沒有一條）；ADMIN 上傳 → `ROLE_MISMATCH`；SITTER 確認 / 駁回退款 → `FORBIDDEN`；OWNER 駁回 CHARGE → `FORBIDDEN`；ADMIN 駁回 → `ROLE_MISMATCH` | 併入 AC-1.3（上傳類：匿名、ADMIN）與 AC-2.5（確認 / 駁回類：OWNER 駁回 CHARGE、SITTER 確認退款、ADMIN 駁回），不增 AC 數 |
| 10 | 重要 | §4.1-4-3、BR-12、EX-12 | 上傳的 `now < due_at` 在「GCS 上傳後、取得訂單鎖時」判斷。飼主 23:59:58 按送出、5 MB 上傳 3 秒 → 進交易時已過期限被 409，使用者看到的是「我在期限前送出卻被拒」。時間基準未定義（見 CQ-15） | 依 CQ-15 決定後寫入 BR-12，AC-1.7 補邊界值（`due_at − 1 秒` 收到請求、進交易時已過 `due_at` 的結果） |
| 11 | 建議 | EX-18、AC-3.8 | 併發清單缺：保母駁回 vs ADMIN 作廢（EX-25 有文字，AC-3.8 只測確認）；O8 排程 vs 保母駁回 / 飼主上傳；升級排程（A1）vs 保母確認 / 駁回。排程端都依 §3.6 鎖後重驗，但未寫出預期結果 | EX 加一列「排程 vs 使用者」：排程鎖後重驗失敗即跳過、不寫 log；AC-3.8 補駁回分支（ADMIN 後到 → 409 `PAYMENT_STATE_CONFLICT`、payment `UNPAID`、待辦 `RESOLVED`） |
| 12 | 建議 | §4.4-2 | 提醒條件沒有 `now < due_at`；排程停擺超過 24h 後恢復會在期限後才寄「請付款」提醒 | 條件補 `now < due_at` |
| 13 | 建議 | §4.1、§4.3 | 空狀態與多筆 payment 未定義：報價前（無 payment）付款區塊顯示什麼；submission 為 0 筆時歷史區顯示什麼；同一訂單同時有 INITIAL（`VERIFIED`）+ SUPPLEMENT / REFUND 時列表排序與哪一筆顯示上傳表單 | §4.1 補：付款區塊依 `created_at` 列出所有 payment，只有 `UNPAID` 且呼叫者為付款方的那筆顯示上傳表單；無 payment 不顯示區塊；歷史為空顯示「尚未上傳憑證」 |
| 14 | 建議 | AC-1.1、AC-2.7 | AC-1.1「畫面不出現訂單總額或差額公式」對 INITIAL 不可判定（數字相同），應改為不出現「訂單總額」標籤；快照範例 `812-0001-…` 的「0001」與 PRD-025 分行為文字（例「台北分行」）不符；AC-2.7 把 testid `payment-account-snapshot` 當 API 回應欄位 | AC-1.1 改斷言「無 `order-total-amount` 元素」並把分行改「台北分行」；AC-2.7 改為「回應含 `accountSnapshot`，畫面 `payment-account-snapshot` 唯讀」 |
| 15 | 建議 | AC-1.2、AC-1.5、AC-2.6、AC-2.7、AC-3.4、AC-3.7 | 單條 AC 塞 4–6 個情境（AC-1.2 同時驗退款頁、上傳表單、API 400 與 `ADMIN_ADJUSTMENT`）。三個子模組都已 8 條，再拆會超過 3 子模組 | 不強制拆；TS 撰寫時每個 Given 拆成獨立步驟並標同一 AC 編號。若之後要再加 AC，先把 ADMIN 作廢（AC-3.6–3.8）與 ADMIN 讀取（AC-2.7 後半）拆成新卡 |
| 16 | 建議 | BR-20 | 「服務執行在 `CONFIRMED` 或 `IN_PROGRESS` 開放」屬 PRD-008，本卡沒有 AC 覆蓋，留著會變成無人驗收的規則 | 刪除或改為「見 PRD-008」 |
| 17 | 建議 | 表頭「引用基準」 | 「§3.1（`PENDING_PAYMENT` / `DISPUTED` 凍結）」——baseline 只有 `DISPUTED` 凍結 | 改為「§3.1（`PENDING_PAYMENT` 定義、`DISPUTED` 凍結）」 |
| 18 | 建議 | §4.3 | payment 與 submission 的 ID 屬於另一張訂單時（`/orders/A/payments/{B 的 payment}`）回 404 還是 403 未寫 | 以路徑上的訂單為準，payment / submission 不屬於該訂單 → 404 `NOT_FOUND` |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-14 | SUPPLEMENT 逾期後駁回的確認框文案「駁回後此次變更將失效」與實際後果不符（減少的行程維持取消、總額重算、可能產生系統退款，baseline §3.4 / CQ-53）。文案要改嗎？ | 「已過補款期限，駁回後新增的行程將不會生效（已減少的行程維持取消）」 |
| CQ-15 | 上傳憑證的期限判斷用哪個時間：伺服器收到請求的時間，還是取得訂單鎖時的時間？（大檔上傳數秒，期限前送出可能被判逾期） | 以伺服器收到請求的時間判斷；但進交易時 payment 已被 O8 作廢則仍 409 `PAYMENT_STATE_CONFLICT` |
| CQ-16 | 付款相關通知（上傳、確認、駁回、付款提醒、逾期取消、升級、作廢）是否受 PRD-014 使用者通知偏好影響？本卡 AC 都假設 Email 一定排入 | 付款期限、逾期取消、駁回、作廢列為不可關閉的關鍵通知；其餘（上傳、確認）依 PRD-014「訂單事務」偏好 |

---

# 審查：PRD-007（第 2 輪，2026-12-28）

結論：可核准

> 受審範圍：2026-12-28 修訂（未 commit）：§4.1 第 1 點 REFUND 子項、BR-2 末段、AC-1.2、CQ-17 / CQ-18（已決）、變更紀錄 2026-12-28 兩列。其他 AC 不重審。
> AC 數：8 / 8 / 8 = 24（不變）。阻擋 0、重要 0、建議 7；新增 CQ 0。
> 對照：`.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 3 點；baseline §3.3 第 146、151、174–178 行、CQ-54；PRD-023 §4.1（第 58 行建 `MODIFICATION_REFUND`）、第 76 行與 T9（系統退款同為 `MODIFICATION_REFUND`）、T11 / BR-13；PRD-024 T1、BR-14；PRD-020 §4.5 第 3 點、T5、T6；SD-ORDER 第 1638 行（E10 `accountSnapshot`）、第 2294 行；`PaymentSection.tsx` 第 341–345 行；`ModificationDetailPage.tsx` 第 425–430 行；`AdminOrderPage.tsx` 第 331 行；既有 spec `offline-payment.spec.ts:266`、`order-modification-settlement.spec.ts:529`、`journeys/order-modification-negotiation.spec.ts:1388`。

## 本輪檢查結果

- **出處**：角色分流與文案來自使用者 2026-12-28「依角色分文案」；`UNPAID` / `SUBMITTED` 範圍來自 CQ-17；不做輸入入口來自 CQ-18。與 baseline CQ-54「退款帳號由雙方自行溝通、不建飼主帳號欄位」一致。沒有自創需求。
- **狀態可達性**（AC-1.2 各 Given）：
  - `UNPAID`：PRD-023 AC-1.3 同意差額 < 0 時建立。
  - `SUBMITTED`：保母上傳（AC-1.4 同流程）。
  - `VERIFIED`：AC-2.2 飼主「確認收到退款」。
  - `VOID`：只能經 O15 / O17 調解（PRD-020 §4.5 第 3 點：`UNPAID` → `VOID`；`SUBMITTED` 退款不論已匯出或未匯出都 `VOID`）。baseline 第 178 行限定只有 ADMIN 能把 `SUBMITTED` 改 `VOID`。PRD-023 T11 / BR-13 的「未結束 payment → VOID」發生在變更已結束之後，那時不會還有未結束的退款。結論：能造出來，但要走 PRD-024 / PRD-020 的流程。
  - `ADMIN_ADJUSTMENT`：只由調解建立（PRD-020 T6），baseline 第 151 行 `purpose=ADMIN_ADJUSTMENT`，建立時就是 `VERIFIED`。
  - 系統退款（PRD-023 T9，`initiatedBy=SYSTEM`）也是 `purpose=MODIFICATION_REFUND`，`UNPAID` 時保母、飼主會照角色看到提示。這符合「保母要退款」的事實，沒有矛盾。
- **權限**：ADMIN 看不到提示，與 §3「檢視 REFUND 付款頁：ADMIN 可讀訂單範圍內」不衝突，只少一句文案。
- **既有測試相容**：三支既有 spec 都只驗「保母 + `MODIFICATION_REFUND` + `UNPAID` 會出現保母那句」，新規則下仍通過。沒有任何 spec 斷言飼主看得到保母那句，所以不會有測試壞掉，只需要補新步驟。
- **與 SD 衝突**：SD-ORDER 第 1638 行「REFUND 一律 null，畫面顯示『退款帳號請與飼主自行聯繫』」是無條件、單一文案，與新規則衝突。變更紀錄已列出 SD-ORDER E10 的回寫，但沒有指到這一行（見 #4）。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §4.1 第 1 點；AC-1.2「退款頁」 | §4.1 只寫「訂單詳情的付款區塊」，AC-1.2 / AC-2.4 用「退款頁」，兩者都沒定義位置。實際上 `PaymentSection` 出現在三處：飼主 / 保母訂單頁、協商頁（`ModificationDetailPage.tsx:426`，只列該變更的 payment）、ADMIN 訂單頁（`AdminOrderPage.tsx:331`）。驗收第 3 點的截圖 dd235 14 就是協商頁；TS-JOURNEY-04 J4-18 也寫「協商頁或訂單頁」 | §4.1 第 1 點補一句：付款區塊出現的每一處（飼主 / 保母訂單頁、協商頁、ADMIN 訂單唯讀頁）都用同一規則。AC-1.2 的 Given 改成「訂單頁或協商頁的 `payment-block-{paymentId}`」 |
| 2 | 建議 | AC-1.2 | 「文案不出現」是負向文字斷言，沒限定容器也沒有 testid。ADMIN 頁、訂單頁上還有別的區塊，斷言範圍不清楚 | 斷言範圍限定在 `payment-block-{paymentId}` 內。請 SD 補 testid，例如 `payment-refund-account-hint`：兩句共用，`UNPAID` / `SUBMITTED` 時數量為 1、其他情況為 0，再用文字區分角色 |
| 3 | 建議 | AC-1.2 `VOID` 情境 | `MODIFICATION_REFUND` 只會經 O15 / O17 變成 `VOID`（見上方可達性），AC 沒寫來源。TS-007 P-05 用 mock（`offline-payment.spec.ts:246 mockOrderApis`），可以直接造；真實後端只有 TS-020 能走到：AR-15 / AR-18 的 M1 協商頁就是 `VOID` 退款卡 | AC-1.2 的 `VOID` 句加註「（經 PRD-020 O15 / O17 作廢）」。回寫清單加 TS-020 AR-15 / AR-18：補斷言退款卡內兩句文案的數量都是 0 |
| 4 | 建議 | 變更紀錄 2026-12-28 第二列（回寫清單） | (a) TS-007 P-05 只列「補 OWNER / ADMIN / VOID / ADMIN_ADJUSTMENT」，漏了 CQ-17 定案後新增的 `SUBMITTED`（仍顯示）與 `VERIFIED`（不顯示）；(b) 沒指到 SD-ORDER 第 1638 行那句無條件文案；(c) 漏 TS-020（見 #3）；(d) 該列寫「只在 MODIFICATION_REFUND 且非 VOID 顯示」，已被同日第一列（CQ-17）取代，讀的人容易誤會 | 比照 PRD-020 §9.2 加一小節「需回寫的文件」彙整：SD-ORDER §6.3 E10（第 1638 行）與 §9.1 文案、AC 對應表；`PaymentSection.tsx:341–345`；TS-007 P-05（OWNER / ADMIN / `SUBMITTED` / `VERIFIED` / `VOID` / `ADMIN_ADJUSTMENT`）；TS-023 SA-06；TS-JOURNEY-04 J4-18；TS-020 AR-15 / AR-18。第二列句尾補「（`VERIFIED` 範圍見同日 CQ-17 列）」 |
| 5 | 建議 | §4.1 REFUND 子項第 4 點 | 「`method=ADMIN_ADJUSTMENT` 的 REFUND」：baseline 中調解退款是 `purpose=ADMIN_ADJUSTMENT`，已被「`purpose=MODIFICATION_REFUND`」排除，而且建立時就是 `VERIFIED`。這點是重複的，不影響結果，但實作者可能改用 `method` 判斷，寫出兩套條件 | 改寫成說明句：「調解退款（`purpose=ADMIN_ADJUSTMENT`，`method=ADMIN_ADJUSTMENT`）不符上述條件，故不顯示」，讓判斷只看 `purpose` + `status` |
| 6 | 建議 | §4.1 REFUND 子項「依檢視者角色」 | 沒寫角色從哪來。ADMIN 頁、協商頁、訂單頁共用同一元件，E10 回應沒有「檢視者角色」欄位 | 交 SD：依目前 token 角色（SD-GLOBAL-SPEC「身分取自 token」）決定。非 OWNER / SITTER（即 ADMIN）一律不顯示 |
| 7 | 建議 | §4.1 REFUND 子項 | 訂單 `DISPUTED` 且退款 `UNPAID` 時仍會顯示「請將退款帳號提供給保母」，但這時保母上傳會被 409 `ORDER_STATE_CONFLICT`（AC-1.7），款項改由調解處理。規則只看 `purpose` 與 payment 狀態，結果明確、可測，只是凍結期間這句略顯多餘 | 不需修改。若要依訂單狀態隱藏，需使用者另外決定（本輪不列 CQ） |

## 待使用者回答

無（CQ-17、CQ-18 已決）。

---

# 審查：PRD-007（第 3 輪，2026-12-28）

結論：可核准

> 受審範圍：依第 2 輪 #1–#7 的修正（未 commit）：§4.1 第 1 點（三處套用、REFUND 子項 5 小點）、AC-1.2、新增 §9.1、變更紀錄 2026-12-28 三列。其他 AC 不重審。
> AC 數：8 / 8 / 8 = 24（不變）。阻擋 0、重要 0、建議 3；新增 CQ 0。
> 對照：PRD-020 §4.6 第 3 點、§9.2 TS-020 列（第 258 行）、AC-3.7；PRD-023 BR-17、§9 畫面列；PRD-016 §9 testid；baseline CQ-54；SD-ORDER 第 1638 行（E10）、第 2247 行（§9.1 協商頁列）；`PaymentSection.tsx:343`；`ModificationDetailPage.tsx` 第 283–293 行；既有 spec `offline-payment.spec.ts:266`、`order-modification-settlement.spec.ts:529`、`journeys/order-modification-negotiation.spec.ts:1388`；`00-PRD-PLAN.md` 第 62 行。

## 第 2 輪問題處理狀態

| 第 2 輪 # | 狀態 | 依據 |
|----------|------|------|
| 1 | 已解決 | §4.1 第 1 點列出三處（飼主 / 保母訂單詳情、協商頁、ADMIN 訂單唯讀頁）且規則一致；AC-1.2 Given 改「訂單頁或協商頁」，並寫明三處結果相同 |
| 2 | 已解決 | AC-1.2 開頭限定 `payment-block-{paymentId}`；§9.1 SD-ORDER testid 列補 `payment-refund-account-hint`（數量 1 / 0） |
| 3 | 已解決 | §4.1 第 5 小點、AC-1.2 `VOID` 句寫明只經 PRD-020 O15 / O17 產生；TS-007 mock、真實後端由 TS-020 AR-15 / AR-18 驗；§9.1 列 TS-020 |
| 4 | 已解決 | 新增 §9.1：SD-ORDER 第 1638 行、§9 文案、testid、AC 對應表、`PaymentSection.tsx`、TS-007 P-05（含 `SUBMITTED` / `VERIFIED`）、TS-023 SA-06、TS-JOURNEY-04 J4-18、TS-020；舊列加註「以 §9.1 為準」 |
| 5 | 已解決 | 第 4 小點改為說明句，判斷只看 `purpose` + `status` + 角色，「不另以 `method` 判斷」 |
| 6 | 已解決 | 角色取自目前 token（SD-GLOBAL-SPEC），實作位置交 SD-ORDER |
| 7 | 已解決 | 第 6 小點明寫 `DISPUTED` 期間仍依規則顯示 |

## 本輪檢查結果

- **出處**：修正都來自第 2 輪建議與使用者 2026-12-28 決定，沒有新增需求。
- **與 PRD-020 一致**：PRD-020 AC-3.7 的 M1 協商頁調解前（`DISPUTED`、退款 `UNPAID`）依本卡第 6 小點兩方仍各見提示；調解後退款 `VOID`，提示數量 0。PRD-020 §9.2 TS-020 列與本卡 §9.1 TS-020 列要求相同（措辭差異見 PRD-020 第 5 輪 #1）。
- **既有測試相容**：三支既有 spec 只斷言保母 + `UNPAID` 的那句，新規則下照樣通過。
- **SD 衝突**：SD-ORDER 第 1638 行仍是無條件文案，§9.1 第 1 列已指到該行，核准後回寫即可，不算 PRD 內矛盾。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §4.1 第 1 點「協商頁的補款 / 退款區塊（只列該變更的 payment，PRD-023）」 | 「只列該變更的 payment」的出處標 PRD-023，但 PRD-023 沒有這條規則（BR-17、§9 畫面列都沒寫）。SD-ORDER §9.1 協商頁列（第 2247 行）也只寫「補款 / 退款區塊沿用 testid」，沒寫篩選範圍。目前只有實作（`ModificationDetailPage.tsx` 依變更篩 payment）這樣做。TS 若依 PRD 追溯，在 PRD-023 會找不到依據 | 出處改為「現況實作；SD-ORDER §9.1 協商頁列」。§9.1 加一列：SD-ORDER §9.1 協商頁列補「補款 / 退款區塊只列該變更的 payment」 |
| 2 | 建議 | `00-PRD-PLAN.md` 第 62–63 行 | PRD-020 條目（第 88 行）記了每次退回 / 再核准的歷程，PRD-007 條目完全沒有狀態歷程，看不出它在 2026-12-28 從 Approved 退回 In Review | 第 62 行補「（Approved 2026-11-22；2026-12-28 退款帳號提示依角色與 payment 狀態顯示，退回 In Review，待重新核准）」 |
| 3 | 建議 | AC-1.2 `VOID` 句「保母、飼主、ADMIN 皆不出現」 | 真實後端的 `VOID` 只由 TS-020 AR-15 / AR-18 驗，而那兩步都在協商頁（只有 OWNER / SITTER）。ADMIN 訂單頁的 `VOID` 退款卡只有 TS-007 的 mock 驗到。ADMIN 不論狀態都不顯示提示，所以風險很低 | 不需改 PRD。可在 §9.1 TS-020 列加「可選：AC-3.6 的 ADMIN 訂單頁步驟順帶斷言 M1 `VOID` 退款卡 `payment-refund-account-hint` 數量 0」 |

## 待使用者回答

無。

---

# 審查：PRD-007（第 4 輪，2027-01-01）

結論：需修正

> 受審範圍：2027-01-01 兩次修訂（未 commit）：表頭「核准」欄、US-1、§3 CHARGE 付款頁列、§4.1 CHARGE 子項（4 小點）、§4.3、BR-2、AC-1.1、AC-2.7、§9.1 標題與「（2027-01-01）」六列、CQ-19、CQ-20、變更紀錄兩列、`00-PRD-PLAN.md` 第 62 行。其他 AC 不重審。
> AC 數：8 / 8 / 8 = 24（不變）。阻擋 0、重要 2、建議 4；新增 CQ 0。
> 對照：`.e2e-runs/20270101-0955/acceptance.md`「另外發現」第 3 點（AR-24 / AR-25 `MS` 協商頁的 `VOID` 補款仍顯示帳號）；BASELINE §1.2 第 41 行、§3.3 第 156 行；SD-ORDER E10（第 1637–1639 行）、E11 / E14 / E15 / E23 回應（都不含快照）、E27（第 1756 行）；PRD-020 §3 第 36 行、§4.3 第 72 行、AC-1.4、作廢 `SUBMITTED` 補款（第 99、149、225 行）；PRD-023 §3 第 40 行、AC-1.2；PRD-024 §3 第 35 行、BR-10、AC-2.5；TS-006 Q-26、TS-007 P-02 / P-03 / PV-34 / PS-22、TS-020 AR-24 / AR-25、TS-023 SA-03 / SA-04 / SA-06、TS-024 PF-09、TS-025 PA-07 / PA-22–24、TS-JOURNEY-02 J2-10 / J2-54、TS-JOURNEY-04 J4-09 / J4-16 / J4-18；`frontend/e2e/payment-dispute.spec.ts` 第 57–63 行。

## 出處與可測試性

- **出處**：當事人只在 `UNPAID` / `SUBMITTED` 看得到快照、`VERIFIED` / `VOID` 回 null、ADMIN 不限狀態，都對得上使用者 2027-01-01 的決定；US-1 改寫（CQ-19）、PRD-023 / PRD-024 下次修訂再改引用（CQ-20）也都有使用者決定。沒有自創需求。
- **可測試性**：AC-1.1 同時寫了畫面（`payment-block-{paymentId}` 內 `payment-account-snapshot` 數量 0）和 API（E10 `accountSnapshot = null`，`amount`、狀態、submission 照常回傳），兩邊對得上；AC-2.7 補了 ADMIN 在 `VERIFIED` 和 O16 `VOID` 時仍然拿得到四個欄位，對照組完整。
- **寫入端點不會洩漏快照**：E11 / E14 / E15 / E23 的回應本來就不含 `accountSnapshot`，冪等回放的 body 也就不會帶出舊快照；E2 的 `payments` 摘要也不含。所以只改 E10 / E27 的讀取判斷就夠了，§9.1 的範圍是對的。
- **既有 TS 盤點**（§9.1 最後一列寫「待 /trace 盤點」）：上面列的 TS 步驟裡，當事人斷言快照的都是 `UNPAID` / `SUBMITTED`（TS-025 PA-24 是 `SUBMITTED`）；斷言 `VERIFIED` / `VOID` 還看得到快照的都是 ADMIN（PV-34、PV-35、PS-22、PF-09），新規則下不用改。也就是說沒有 TS 步驟會因這次修訂而失敗。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 重要 | §4.1 CHARGE 第 1 小點的 `VOID` 舉例、AC-1.1 第 3 個 Given、§9.1「SD-ORDER AC 對應實作表、§10 測試」列與 TS 列 | 觸發這次修訂的是驗收第 3 點：TS-020 AR-24 / AR-25 的 `MS` **協商頁**上，經 PRD-020 O15 / O17 **調解作廢**的 `SUPPLEMENT` 補款還顯示帳號。但本卡列的 `VOID` 來源只有「O6 / O7 / O8 / O16、補款逾時 T8」，沒有調解作廢 `SUBMITTED` 補款（PRD-020 第 99、149、225 行）；AC-1.1 只寫「開啟訂單頁」，沒有協商頁；§9.1 的後端測試列只寫「O16、O8、補款逾時」，TS 列也沒有 TS-020 AR-24 / AR-25。規則本身只看狀態，所以邏輯上已經涵蓋，但這個實際出錯的頁面和路徑，沒有一條 AC 或回寫項會驗到。如果前端協商頁用的是另一套渲染判斷（§4.1 要求三處共用），這個 bug 會留著 | §4.1 的 `VOID` 舉例補「PRD-020 O15 / O17 調解作廢 `SUBMITTED` 補款」；AC-1.1 第 3 個 Given 補「或 `SUPPLEMENT` payment 經調解作廢 `VOID`」，When 改成「飼主或保母開啟訂單頁或協商頁」；§9.1 後端測試列補「調解作廢 `VOID`」；TS 列加 TS-020 AR-24 / AR-25：飼主、保母在 `MS` 協商頁的補款 `payment-block-{paymentId}` 內 `payment-account-snapshot` 數量 0、E10 該筆 `accountSnapshot = null` |
| 2 | 重要 | BR-2、§3 CHARGE 付款頁列 vs BASELINE §1.2 第 41 行 | BASELINE §1.2 是資源可讀範圍的唯一定義，寫的是「該 payment 的付款方可讀快照（CQ-23）；ADMIN 於可讀訂單範圍內唯讀快照（CQ-66）」，沒有狀態條件。本卡現在把當事人限定在 `UNPAID` / `SUBMITTED`，等於在 PRD 裡改了 baseline 的共用規則，違反本卡前言「共用概念只能引用 DOMAIN-BASELINE，要改就改 baseline」。之後寫 SD 的人如果照 baseline，會寫出跟本卡不一樣的東西。（「收款方」不在 baseline 裡是之前就有的落差，這次可以一起補。） | §9.1 加一列：BASELINE §1.2「保母收款帳號」列改為「該 payment 的付款方與收款方在 payment `UNPAID` / `SUBMITTED` 時可讀快照（CQ-23；2027-01-01 限狀態，PRD-007 BR-2）；ADMIN 於可讀訂單範圍內唯讀快照，不論狀態（CQ-66）」，並在 baseline 變更紀錄記一筆。改 baseline 要使用者同意；這個規則使用者已經決定了，只是同步文字 |
| 3 | 建議 | §4.1 CHARGE 第 3、4 小點；AC-1.1、AC-2.3、AC-2.6 | §4.1 寫了兩條新的可觀察行為，但沒有 AC 對應：(a) 駁回讓 payment 回到 `UNPAID` 後，快照會重新顯示（付款方要照著重匯）；(b) 訂單 `DISPUTED` 期間，`SUBMITTED` 的 CHARGE（例：PRD-020 待調解的 `SUBMITTED` 補款）還是顯示快照。TS 依 AC 追溯時不會寫這兩步。(b) 特別容易寫錯：前端如果依訂單狀態隱藏，就會違反「判斷不看訂單主狀態」 | AC-2.3 在「飼主再上傳」之前補「飼主付款頁 `payment-account-snapshot` 顯示快照四個值、E10 `accountSnapshot` 非 null」；AC-2.6 的 `DISPUTED` Given 補「`SUBMITTED` 補款的 `payment-account-snapshot` 對飼主、保母仍可見」。兩個都是既有 AC 加子句，AC 數不變 |
| 4 | 建議 | §9.1（2027-01-01）TS 列 | 依上面的盤點，既有 TS 沒有當事人在 `VERIFIED` / `VOID` 時斷言快照的步驟，「待 /trace 盤點」可以結案。另外 mock spec `frontend/e2e/payment-dispute.spec.ts` 第 57–63 行的 `VERIFIED` INITIAL mock 還帶著 `accountSnapshot`。新合約下當事人拿到的一定是 null，這個 mock 如果用在飼主 / 保母頁（未逐一查證），就跟合約不一致；前端改成「非 null 才渲染」之後畫面會顯示帳號，但那不是真實後端的行為，截圖會誤導審閱的人 | 該列改成「既有 TS 盤點無需改（2027-01-01 審查第 4 輪）」；另加一列：`payment-dispute.spec.ts` 當事人視角的 `VERIFIED` CHARGE mock 拿掉 `accountSnapshot`（ADMIN 視角的 mock 保留） |
| 5 | 建議 | §8 前言「多情境 AC（例 …）」 | AC-1.1 這次變成 4 個 Given（`UNPAID`、`SUBMITTED`、`VERIFIED` / `VOID`、`PENDING`），卻不在例子清單裡 | 清單加 AC-1.1 |
| 6 | 建議 | US-1 括號 | 使用者故事裡放了規則文字（「收款帳號快照付款完成或作廢後僅 ADMIN 可讀，BR-2、CQ-19」），跟 BR-2 重複；以後 BR-2 改了，US-1 也要跟著改 | 括號縮成「（舉證依據見 BR-2、BR-6、BR-17）」。不影響 AC |

## 檢查過、沒有問題的項目

- **角色與越權**：OWNER / SITTER 用 token 角色判斷是付款方還是收款方，非當事人照樣 403 `FORBIDDEN`；ADMIN 在可讀範圍外照樣 403（EX-26）。快照規則只決定回不回欄位，不改授權順序。
- **狀態機**：沒改 P1–P5 / S1–S3 / O5 / O8 / O16。`UNPAID → SUBMITTED → VERIFIED`、`SUBMITTED → UNPAID`（駁回）、`UNPAID → VOID`（O8 / O6 / O7 / T8）、`SUBMITTED → VOID`（O16 / 調解）每個狀態都能對應到「顯示 / 不顯示」，沒有漏掉的狀態。
- **與 PRD-020 一致**：PRD-020 §3 第 36 行、§4.3 第 72 行、AC-1.4（`DISPUTED`、INITIAL `VERIFIED`，ADMIN 看得到 `payment-account-snapshot`）跟「ADMIN 不限狀態」一致。
- **與 PRD-023 / PRD-024 一致**：PRD-023 AC-1.2（補款 `UNPAID` 含快照）、PRD-024 AC-2.5（ADMIN 看補款快照）在新規則下都成立；§3 字面差異已由 CQ-20 決定下次修訂時改，目前沒有會失敗的 AC。
- **`00-PRD-PLAN.md` 第 62 行**：有記 2027-01-01 退回 In Review，跟表頭「核准」欄一致。
- **全域規則**：「身分取自 token」有寫（§4.1 第 3 小點）；沒有金額或時間規則的變動。

## 待使用者回答

無。#2 是把使用者已決定的規則同步到 baseline，不是新問題；只是改 baseline 要使用者同意。

---

# 審查：PRD-007（第 5 輪，2027-01-01）

結論：可核准

> 受審範圍：依第 4 輪 #1–#6 的修正（未 commit）：US-1、§4.1 CHARGE 第 1 小點、§8 前言、AC-1.1、AC-2.3、AC-2.6、§9.1（2027-01-01）各列、變更紀錄第 334 行；連同 BASELINE §1.2 第 41 行（另見 baseline 第 4 輪）。其他 AC 不重審。
> AC 數：8 / 8 / 8 = 24（不變）。阻擋 0、重要 0、建議 1；新增 CQ 0。

## 第 4 輪問題處理狀態

| 第 4 輪 # | 狀態 | 依據 |
|----------|------|------|
| 1（重要，調解作廢 / 協商頁） | 已解決 | §4.1 第 71 行的 `VOID` 舉例補了「PRD-020 O15 / O17 調解作廢 `SUBMITTED` 補款」，並寫明三處同一判斷；AC-1.1 第 3 個 Given 補了調解作廢的 `SUPPLEMENT`，When 改成「訂單頁或協商頁（該補款所屬變更）」；§9.1 後端測試列補了調解作廢；新增 TS-020 AR-24 / AR-25 列（`MS` 協商頁補款 block 內 `payment-account-snapshot` 數量 0、E10 null）。觸發案例現在有 AC、有回寫項、有 E2E 步驟 |
| 2（重要，baseline） | 已解決 | BASELINE §1.2 第 41 行已同步（使用者 2027-01-01 同意，baseline 退回 In Review），§9.1 第 303 行新增 baseline 列。內容見 baseline 第 4 輪，結論可核准 |
| 3（駁回 / `DISPUTED`） | 已解決 | AC-2.3 在駁回後、再上傳前補了「飼主付款頁 `payment-account-snapshot` 四個值、E10 非 null」；AC-2.6 的 `DISPUTED` Given 補了「`SUBMITTED` CHARGE 對飼主、保母仍顯示、E10 非 null」；兩條的「對應」都加了 BR-2。兩個 Given 都造得出來：AC-2.3 用一般 CHARGE；AC-2.6 可以沿用 TS-024 PD-07 / PF-09 的 `DISPUTED` + `SUBMITTED` 補款 |
| 4（盤點 / mock） | 已解決 | §9.1 第 301 行盤點結案（無需改）；第 302 行新增 `payment-dispute.spec.ts` 第 57–63 行 mock 修正列，ADMIN 視角保留 |
| 5（多情境清單） | 已解決 | §8 第 233 行補了 AC-1.1、AC-2.3 |
| 6（US-1） | 已解決 | 第 24 行縮成「舉證依據見 BR-2、BR-6、BR-17」 |

## 本輪檢查結果

- **可測性**：新增的三個子句都同時有畫面（`payment-block-{paymentId}` 內 testid 數量 / 內容）和 API（E10 `accountSnapshot` null / 非 null），兩邊對得上。
- **與 baseline 一致**：BR-2、§3 第 34 行、§4.1、§4.3 和新 baseline §1.2 用語一致（付款方、收款方、`UNPAID` / `SUBMITTED`、ADMIN 不限）。
- **SD 衝突**：SD-ORDER E10 第 1639 行還是舊規則，已列在 §9.1 第 295 行，核准後回寫，不算 PRD 內的矛盾。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §9.1 第 281 行前言 vs 第 303 行 DOMAIN-BASELINE 列 | 前言說「本卡未直接修改下列文件；待本卡再核准後依序回寫」，但 baseline 列寫「已同步」，兩句互相矛盾 | 前言補「（DOMAIN-BASELINE 列除外，已於 2027-01-01 同步）」 |

## 待使用者回答

無。
