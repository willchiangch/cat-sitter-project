# PRD-029: 保母管理清單與內部信用指標

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-12-24 |
| 歸屬 SD | SD-TRUST（`docs/sd/00-SD-PLAN.md` §0「信用分數待併入」；本卡核准後 00-SD-PLAN 改列 PRD-029） |
| 測試情境 | TS-029 |
| 相依 PRD | PRD-020（ADMIN 後台導覽入口「保母管理」）；PRD-017（KYC 狀態、停權狀態與 `/admin/kyc/sitters/:sitterId` 頁，本卡只顯示與連結）；PRD-012（訂閱開通頁，本卡只連結）；PRD-005 / PRD-018（可預約判斷 `bookability`、公開檔案，本卡不影響）；PRD-000 主流程 G（ADMIN 帳號）；PRD-001（保母 profile） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（ADMIN 權限含「信用分數」，CQ-8）、§1.2（資源歸屬：本人 / 他人 / 不存在）、§3.6（冪等）、§3.7（錯誤碼與判斷順序） |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。
> 本卡由 PRD-020 主流程 E 拆出（使用者決定 2026-12-24，PRD-020 CQ-1、CQ-6），並承接 SD-TRUST CQ-6「PRD-020 改寫時把保母管理入口由 sitterId 查詢改為 Email 搜尋 / 保母清單」。

---

## 1. 背景與目的

平台需要一個只給 ADMIN 看的保母內部信用指標，記錄營運人員對保母行為的獎懲（例如協助緊急轉介、爭議判賠、線下交易違規），作為是否停權等人工判斷的參考。指標不公開、不自動觸發任何處置。ADMIN 目前只能輸入 sitterId 找保母（SD-TRUST CQ-6 過渡入口），本卡同時提供以 Email 搜尋的保母管理清單，作為認證 / 停權頁與訂閱開通頁的共同入口。

## 2. 使用者故事

- **US-1** 身為 ADMIN，我希望在保母清單看到每位保母的認證狀態、停權狀態、信用指標與高風險標示，並以 Email 搜尋，以便找到要處理的保母。
- **US-2** 身為 ADMIN，我希望對保母的信用指標加減點數並寫下原因，以便留下可追查的獎懲紀錄。
- **US-3** 身為保母或飼主，我不會在任何畫面或 API 回應看到信用指標。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 檢視保母管理清單（含信用指標、高風險標示） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH`（含查本人） | ✓ 帳號未註銷的全部保母 | ✗ 401 | 無 |
| 調整信用指標 | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ 帳號未註銷的任一保母 profile；不存在保母 profile 或帳號已註銷 → 404 | ✗ 401 | 無 |
| 在任何非 ADMIN 回應中看到信用指標 | ✗ | ✗（含本人） | — | ✗ | — |

- **方案限制**：信用指標與保母方案無關，FREE / BASIC / PRO / ULTIMATE 一律相同；保母訂閱鎖定或被停權時照常可檢視與調整。
- 只有保母 profile 有信用指標；飼主 profile 沒有。

## 4. 主流程

### 4.1 保母管理清單

1. ADMIN 從後台導覽「保母管理」（PRD-020 §4.1）進入 `/admin/sitters`（取代現行 `/admin/trust-scores`，舊路由轉址至此）。
2. 系統列出帳號未註銷（PRD-000 軟刪除）的所有保母 profile，已註銷帳號的保母不列出、也沒有任何畫面入口（CQ-7）。每列顯示：姓名（帳號姓名，不用公開名稱）、Email、KYC 狀態、是否停權、信用指標、高風險標示（指標 < 60 時顯示「高風險」）。KYC 欄依 PRD-017 BR-14 徽章用語顯示五個值：`UNVERIFIED`「未認證」、`PENDING_REVIEW`「審核中」、`REJECTED`「未通過」、`VERIFIED`「已認證」、`SUSPENDED`「已停權」；停權欄 = `kyc_status` 是否為 `SUSPENDED`（PRD-017 §5，停權即該狀態），顯示「是 / 否」。依信用指標由低到高排序，同分依 Email 字母序（CQ-6）；分頁依 SD-GLOBAL-SPEC（`size` 預設 20，超過上限 → 400 `VALIDATION_FAILED`）。
3. ADMIN 可輸入 Email 搜尋，部分比對、不分大小寫（CQ-6）；輸入先去頭尾空白（SD-GLOBAL-SPEC §2.7），去空白後為空則等同不搜尋、列出全部；`%`、`_` 等萬用字元一律視為字面字元。Email 屬 SD-IDENTITY 擁有的帳號資料，搜尋經 SD-IDENTITY 提供的查詢介面（由 SD-TRUST 設計）。無結果顯示「沒有符合條件的保母」。
4. 每列提供兩個連結：「認證與停權」→ `/admin/kyc/sitters/{sitterId}`（PRD-017）；「訂閱」→ `/admin/subscription?sitterId={sitterId}`（頁面行為屬 PRD-012 主流程 D.1）。

### 4.2 調整信用指標

1. ADMIN 在清單某列按「調整指標」，輸入增減值（非 0 整數，正數加、負數減）與原因（去頭尾空白後 1–200 字），帶 `Idempotency-Key` 送出。
2. 系統鎖定該保母的指標，檢查調整後值 ≥ 0（低於 0 → 422 `TRUST_SCORE_BELOW_MIN`，CQ-1），同一交易：更新指標、寫一筆稽核（操作者、保母、增減值、調整前值、調整後值、原因、時間 UTC）。
3. 回應含調整前值與調整後值；清單該列即時更新，跨越 60 時高風險標示隨之出現或消失。
4. 不通知保母（指標不公開，BR-6）。不觸發任何自動處置（BR-5）。

### 4.3 調整歷史

1. ADMIN 在清單某列按「調整歷史」（`admin-sitters-row-{sitterId}-btn-history`），系統列出該保母的全部調整稽核，新到舊（CQ-4），分頁依 SD-GLOBAL-SPEC。
2. 每筆顯示：時間（Asia/Taipei `YYYY-MM-DD HH:mm`）、操作者（ADMIN 的 Email；系統遷移顯示「系統」）、增減值、調整前值、調整後值、原因。唯讀，沒有修改或刪除入口。
3. 沒有紀錄時顯示「尚無調整紀錄」。

### 4.4 既有資料遷移

1. 上線遷移時，把指標 < 0 的保母改為 0，每位寫一筆稽核：操作者 `SYSTEM`、增減值 = 0 − 原值、調整前值 = 原值、調整後值 0、原因「下限 0 遷移」（CQ-5）。指標 ≥ 0 的保母不變、不寫稽核。
2. 遷移可重跑：第二次執行時已沒有 < 0 的資料，不再新增稽核。

## 5. 狀態轉移

無（信用指標是數值，不是狀態機；高風險是依數值即時判斷的顯示標示，不儲存狀態）。

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 信用指標為整數，屬保母 profile；新建保母 profile 時為 100 | 使用者決定 2026-12-24（PRD-020 CQ-6）；baseline §1.1（CQ-8） |
| BR-2 | 指標下限 0、無上限；調整後值 < 0 時拒絕：422 `TRUST_SCORE_BELOW_MIN`（payload `currentScore`），指標與稽核不變，不自動截到 0 | 使用者決定 2026-12-24（PRD-020 CQ-6；本卡 CQ-1） |
| BR-3 | 每次調整的增減值為非 0 整數，絕對值 1–100；原因必填，去頭尾空白（SD-GLOBAL-SPEC §2.7）後 1–200 字 | 使用者決定 2026-12-24（PRD-020 CQ-6；本卡 CQ-2） |
| BR-4 | 指標 < 60 在保母管理清單標示「高風險」；= 60 不標示 | 使用者決定 2026-12-24（PRD-020 CQ-6，「低於 60」） |
| BR-5 | 指標與高風險標示不觸發任何自動動作：不影響可預約判斷（PRD-005 §4.1、PRD-018 BR-19 `bookability`）、KYC 狀態與停權（PRD-017）、公開 / 隱藏（PRD-018）、訂閱（PRD-012）、轉介候選（PRD-010）。是否停權由 ADMIN 依 PRD-017 人工執行 | 使用者決定 2026-12-24（PRD-020 CQ-6）；PRD-017 BR-9（不撤銷認證）、PRD-018 X-2（不做強制隱藏） |
| BR-6 | 指標只出現在 ADMIN 端點與畫面；OWNER、SITTER（含保母本人）與匿名的任何 API 回應與畫面都不含此值；調整不發任何通知 | 使用者決定 2026-12-24（PRD-020 CQ-6，「飼主與保母不可見」） |
| BR-7 | 每次調整寫一筆稽核：操作者 userId、保母 id、增減值、調整前值、調整後值、原因、時間（UTC）；與指標更新同一交易（`MANDATORY`），append-only，沒有修改或刪除稽核的 API | 使用者決定 2026-12-24（PRD-020 CQ-6，「異動寫稽核」）；NFR-003 SEC-AUDIT-1、SEC-AUDIT-2、SEC-AUDIT-3 |
| BR-8 | 調整必帶 `Idempotency-Key`；同 key 同內容重送回放第一次結果，不重複加減、不重複寫稽核 | baseline §3.6、CQ-51；SD-GLOBAL-SPEC §2.4 |
| BR-9 | 兩位 ADMIN 同時調整同一保母：以保母指標列鎖序列化，兩次調整依序生效，結果 = 原值 + 兩次增減值；兩筆稽核的前後值首尾相接；不要求畫面帶目前值比對 | 使用者決定 2026-12-24（本卡 CQ-3）；doc-conventions「只處理跨角色或會造成資料錯誤的競爭」 |
| BR-10 | 畫面時間一律 Asia/Taipei；保母管理清單是 SD-TRUST CQ-6 過渡入口（`/admin/kyc` 的 sitterId 查詢框）的正式取代 | SD-TRUST CQ-6（使用者 2026-12-07） |
| BR-11 | 保母管理清單依信用指標由低到高、同分依 Email 字母序；Email 搜尋為部分比對、不分大小寫；姓名欄顯示帳號姓名，不用公開名稱 | 使用者決定 2026-12-24（本卡 CQ-6） |
| BR-12 | ADMIN 可檢視每位保母的調整歷史（全部稽核列），新到舊、分頁，唯讀；OWNER / SITTER 不可讀 | 使用者決定 2026-12-24（本卡 CQ-4）；BR-6 |
| BR-13 | 上線遷移把 < 0 的指標改為 0，每位寫一筆 `SYSTEM` 稽核（原因「下限 0 遷移」）；遷移可重跑，不重複寫稽核 | 使用者決定 2026-12-24（本卡 CQ-5）；NFR-003 SEC-AUDIT-2（系統操作者為 `SYSTEM`） |
| BR-14 | 帳號已註銷（PRD-000 軟刪除）的保母：不出現在保母管理清單與搜尋結果；調整其指標 → 404 `NOT_FOUND`；調整歷史 API 也回 404。其稽核列保留不刪（append-only），但畫面沒有任何入口 | 使用者決定 2026-12-24（本卡 CQ-7）；NFR-003 SEC-AUDIT-3；跨卡檢查第 2 輪 R2-3（對齊 PRD-019 BR-10） |
| BR-15 | 保母管理清單的 KYC 欄依 PRD-017 BR-14 徽章用語；停權欄由 `kyc_status = SUSPENDED` 推得，不另存狀態 | PRD-017 §5、BR-14 |

## 7. 例外處理

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫清單或調整 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | OWNER / SITTER token 呼叫清單、調整或調整歷史（含保母查自己、帶他人 sitterId，BOLA） | 拒絕，不改資料、不回指標 | 403 `ROLE_MISMATCH` | 不顯示 ADMIN 導覽 |
| EX-3 | 調整或讀調整歷史的對象不存在保母 profile（帳號不存在、只有飼主 profile，或帳號已註銷） | 拒絕，不改資料；已註銷保母的既有稽核保留 | 404 `NOT_FOUND` | 「找不到此保母」 |
| EX-4 | 增減值為 0、非整數、缺漏或超過單次上限；原因空白 / 只有空白 / > 200 字；缺 `Idempotency-Key` | 拒絕，指標與稽核不變 | 400 `VALIDATION_FAILED` | 欄位下方錯誤訊息 |
| EX-5 | 調整後值 < 0 | 拒絕，指標與稽核不變（BR-2） | 422 `TRUST_SCORE_BELOW_MIN`（payload `currentScore`） | 「調整後指標不可低於 0（目前 {currentScore}）」 |
| EX-6 | 重複送出（同 key 同內容） | 回放第一次結果 | 與第一次相同（200） | 同第一次 |
| EX-7 | 同 key 不同內容；同 key 處理中 | 拒絕 | 422 `IDEMPOTENCY_KEY_REUSED`；409 `IDEMPOTENCY_IN_PROGRESS` | 「請重新送出」 |
| EX-8 | 兩位 ADMIN 同時調整 | 依序生效（BR-9）；鎖等待逾時則拒絕、可重試 | 200；逾時 409 + `Retry-After: 1`（碼名由 SD-TRUST 定；`ORDER_BUSY` 只用於訂單鎖） | 逾時：前端以同一把 `Idempotency-Key` 自動重試一次（同 SD-FRONTEND-SPEC 第 160 行），仍失敗才顯示「系統忙碌，請稍後再試」 |
| EX-9 | 稽核寫入失敗 | 整筆回滾，指標不變 | 500 `INTERNAL_ERROR` | 「系統錯誤，請稍後再試」 |
| EX-10 | 清單 `size` 超過上限 | 拒絕 | 400 `VALIDATION_FAILED`（`field=size`、`max`） | 不適用（前端固定 20） |
| EX-11 | 方案不足 / 訂閱鎖定 | 不適用：ADMIN 操作不受保母方案影響 | — | — |
| EX-12 | 外部服務失敗（GCS / Resend） | 不適用：本卡不上傳檔案、不寄信 | — | — |
| EX-13 | 狀態不允許的轉移 | 不適用：本卡無狀態機（§5）；被停權或未認證的保母照常可調整 | — | — |

## 8. 驗收標準（AC）

### 子模組 1：保母管理清單、調整歷史與資料遷移

- [ ] **AC-1.1 (清單內容)**：Given 保母 S1（指標 100、`kyc_status=VERIFIED`）、S2（指標 59、`UNVERIFIED`）、S3（指標 60、`SUSPENDED`）、S7（指標 30、帳號已註銷），飼主 O1（無保母 profile），When ADMIN 開啟 `/admin/sitters`，Then 出現 `admin-sitters-row-{S1}`、`admin-sitters-row-{S2}`、`admin-sitters-row-{S3}`，不出現 O1 與 S7；KYC 欄分別為「已認證」「未認證」「已停權」，停權欄分別為「否」「否」「是」；`admin-sitters-row-{sitterId}-trust-score` 分別為 100、59、60；排列順序為 S2、S3、S1；姓名欄為帳號姓名。When 以 S7 的 Email 搜尋，Then 顯示 `admin-sitters-empty`。對應：§4.1、BR-1、BR-11、BR-14、BR-15
- [ ] **AC-1.2 (高風險標示邊界)**：Given AC-1.1 的資料，Then 只有 S2 列有 `admin-sitters-row-{S2}-high-risk`「高風險」，S3（60）與 S1 沒有。對應：BR-4
- [ ] **AC-1.3 (Email 搜尋)**：Given S1 的 Email 為 `alice.sitter@example.com`，When ADMIN 在 `admin-sitters-input-email` 輸入「ALICE」並按 `admin-sitters-btn-search`，Then 只列出 S1（部分比對、不分大小寫）；When 輸入「nobody@example.com」，Then 顯示 `admin-sitters-empty`「沒有符合條件的保母」；When 輸入「%」（無任何 Email 含字面「%」），Then 顯示 `admin-sitters-empty`，不列出全部保母；When 只輸入空白，Then 列出全部保母。對應：§4.1、BR-11
- [ ] **AC-1.4 (入口連結)**：When ADMIN 在 S1 列按 `admin-sitters-row-{S1}-link-kyc`，Then 導向 `/admin/kyc/sitters/{S1}`（PRD-017 頁）；按 `admin-sitters-row-{S1}-link-subscription`，Then 導向 `/admin/subscription?sitterId={S1}`（頁面內容由 PRD-012 主流程 D 驗收，本卡不斷言）；When 開啟舊路由 `/admin/trust-scores`，Then 轉址至 `/admin/sitters`。對應：§4.1、BR-10
- [ ] **AC-1.5 (清單權限與分頁)**：When 以 OWNER token 或 SITTER token（含 S1 本人）呼叫保母管理清單 API，Then 403 `ROLE_MISMATCH`，回應不含任何指標；When 無 token，Then 401 `UNAUTHENTICATED`；When ADMIN 以 `size=101` 呼叫，Then 400 `VALIDATION_FAILED`；Given 25 位保母，When ADMIN 開第 1 頁，Then 20 列，第 2 頁 5 列。對應：§3、EX-1、EX-2、EX-10
- [ ] **AC-1.6 (調整歷史)**：Given S1 依序於 2026-12-20T02:00:00Z 被 ADMIN-A 以 +5（「協助緊急轉介」，100 → 105）、2026-12-21T02:00:00Z 被 ADMIN-B 以 −30（「爭議判賠」，105 → 75）調整，When ADMIN 按 `admin-sitters-row-{S1}-btn-history`，Then 依序顯示第 1 筆「2026-12-21 10:00、ADMIN-B 的 Email、−30、105 → 75、爭議判賠」、第 2 筆「2026-12-20 10:00、ADMIN-A 的 Email、+5、100 → 105、協助緊急轉介」，畫面沒有編輯或刪除按鈕；Given S3 從未調整，Then 顯示「尚無調整紀錄」；When 以 OWNER 或 SITTER token（含 S1 本人）呼叫調整歷史 API，Then 403 `ROLE_MISMATCH`。對應：§4.3、BR-12、EX-2
- [ ] **AC-1.7 (負值遷移)**：Given 上線前 S4 指標 −15、S5 指標 0、S6 指標 80，When 執行遷移，Then S4 為 0，S4 的調整歷史新增 1 筆（操作者「系統」、增減 +15、−15 → 0、原因「下限 0 遷移」）；S5、S6 不變、無新稽核；When 再執行一次遷移，Then 全部不變、稽核不新增。對應：§4.4、BR-13

### 子模組 2：調整信用指標

- [ ] **AC-2.1 (加減成功與稽核)**：Given S1 指標 100，When ADMIN-A 以增減值 +5、原因「協助緊急轉介」送出，Then 200，回應調整前 100、調整後 105，`admin-sitters-row-{S1}-trust-score` 顯示 105；稽核新增 1 列（操作者 ADMIN-A、保母 S1、增減 +5、前 100、後 105、原因「協助緊急轉介」、UTC 時間）。When 再以 −30、原因「爭議判賠」送出，Then 調整後 75，稽核再新增 1 列（前 105、後 75）。對應：§4.2、BR-3、BR-7
- [ ] **AC-2.2 (下限 0)**：Given S2 指標 59，When ADMIN 以 −59 送出，Then 200、調整後 0；When 再以 −1 送出，Then 422 `TRUST_SCORE_BELOW_MIN`（payload `currentScore=0`）、畫面「調整後指標不可低於 0（目前 0）」，指標仍 0、稽核不新增。對應：BR-2、EX-5
- [ ] **AC-2.3 (欄位驗證)**：Given S1 指標 105，When 增減值為 0、1.5、空白、101 或 −101（單次上限絕對值 100），Then 400 `VALIDATION_FAILED`；When 原因空白、只有全形空白或 201 字，Then 400 `VALIDATION_FAILED`；When 不帶 `Idempotency-Key`，Then 400 `VALIDATION_FAILED`（`field=Idempotency-Key`）；以上指標仍 105、稽核不新增。When 增減值 +100、原因恰 200 字，Then 200、調整後 205（無上限）。對應：BR-2、BR-3、EX-4
- [ ] **AC-2.4 (跨越門檻不觸發自動動作)**：Given S1 指標 61、KYC `VERIFIED`、公開中、未停權、PRO 方案，飼主 O1 可預約 S1（E31 `bookability=BOOKABLE`），When ADMIN 以 −2 調整，Then S1 指標 59、清單出現 `admin-sitters-row-{S1}-high-risk`；O1 再查 E31 仍為 `BOOKABLE`；S1 的 KYC 狀態、停權狀態、公開狀態、訂閱等級與到期日皆不變；S1 與 O1 皆無新通知。When 再以 +1 調整為 60，Then 高風險標示消失。對應：BR-4、BR-5、BR-6
- [ ] **AC-2.5 (前台不可見)**：Given S1 指標 59，When 匿名呼叫 S1 公開檔案（SD-SUPPLY SP5）與預約頁資料（E31）、S1 以 SITTER token 讀本人公開檔案編輯資料與訂單詳情、O1 以 OWNER token 讀與 S1 的訂單詳情（E2），Then 所有回應都不含信用指標欄位或高風險欄位，畫面也不顯示「信用」「高風險」字樣。對應：BR-6
- [ ] **AC-2.6 (兩位 ADMIN 同時調整)**：Given S1 指標 100，When ADMIN-A 以 +5、ADMIN-B 以 −3 同時送出，Then 兩者皆 200，S1 最終指標 102；稽核恰 2 列，依提交順序其前後值首尾相接（例：100 → 105、105 → 102，或 100 → 97、97 → 102）。對應：BR-9、EX-8
- [ ] **AC-2.7 (冪等)**：Given S1 指標 100，When ADMIN 以同一把 key、相同內容（+5、「協助緊急轉介」）送出兩次，Then 兩次皆 200 且回應相同，指標 105、稽核 1 列；When 同 key 改為 +6 再送，Then 422 `IDEMPOTENCY_KEY_REUSED`，指標仍 105。對應：BR-8、EX-6、EX-7
- [ ] **AC-2.8 (權限、對象不存在與同交易)**：When OWNER 或 SITTER token 呼叫調整（S1 以自己的 id 加分），Then 403 `ROLE_MISMATCH`、指標不變；When ADMIN 對 O1（只有飼主 profile）、不存在的 id 或已註銷的 S7 調整，Then 404 `NOT_FOUND`，S7 的既有稽核列仍在、筆數不變；When ADMIN 讀 S7 的調整歷史，Then 404 `NOT_FOUND`；Given 注入「寫稽核後交易失敗」，When ADMIN 對 S1 以 +5 調整，Then 500，S1 指標不變、稽核 0 列新增。對應：§3、BR-7、BR-14、EX-2、EX-3、EX-9

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 既有 `profiles.trust_score`（INT，預設 100，歸 SD-TRUST，SD-TRUST §8.5 M12）；新增下限 0 約束；信用指標稽核（每次調整一列，append-only，表名由 SD-TRUST 定；現況以單一字串寫入通用 audit log `ADMIN_TRUST_SCORE_ADJUST`） |
| API | 由 SD-TRUST 設計：保母管理清單（分頁、Email 搜尋經 SD-IDENTITY 查詢介面、萬用字元視為字面值、排除已註銷帳號，回傳 KYC / 停權 / 指標 / 高風險）、調整指標（`Idempotency-Key`，回傳前後值）、調整歷史（分頁，新到舊）；上線遷移（< 0 改 0 並寫 `SYSTEM` 稽核）。現況 `GET /api/admin/sitters/trust-scores`（不分頁、無搜尋）與 `POST /api/admin/sitters/{sitterId}/trust-score/adjust`（無下限、無列鎖、舊冪等服務、回應不含前後值）由 SD-TRUST 重新設計取代 |
| 畫面 | ADMIN：`/admin/sitters`（取代 `/admin/trust-scores`）：`admin-sitters-input-email`、`admin-sitters-btn-search`、`admin-sitters-empty`、`admin-sitters-row-{sitterId}`、`admin-sitters-row-{sitterId}-trust-score`、`admin-sitters-row-{sitterId}-high-risk`、`admin-sitters-row-{sitterId}-link-kyc`、`admin-sitters-row-{sitterId}-link-subscription`、`admin-sitters-row-{sitterId}-btn-adjust`、`admin-sitters-row-{sitterId}-btn-history`；調整歷史 `admin-trust-history-item-{auditId}`、`admin-trust-history-empty`；調整對話框 `admin-trust-adjust-input-delta`、`admin-trust-adjust-input-reason`、`admin-trust-adjust-btn-submit`（取代現行 `trust-row-*`、`trust-adjust-*`） |
| 通知 | 無（BR-6） |
| 排程 | 無 |

### 9.1 需回寫的文件（本次不修改，核准後由主流程處理）

| 文件 | 位置 | 回寫內容 |
|------|------|---------|
| 00-SD-PLAN | §0 SD-TRUST 列 | 涵蓋 PRD 加 PRD-029；「信用分數待 PRD-010 / 020 併入」改為 PRD-029 |
| SD-TRUST（Approved） | §1 範圍外表（信用分數、保母管理清單列）、CQ-6、§8.5 M2 / M12、§9.1 `/admin/kyc` sitterId 查詢框 | 改為「PRD-029」；CQ-6 過渡入口由 `/admin/sitters` 取代；設計清單 / 調整 API、下限約束、稽核表、列鎖 |
| SD-TRUST（Approved） | 表頭第 7 行「涵蓋 PRD」、「擁有的 Table」 | 移除 PRD-020（已歸 SD-ORDER）；改列 PRD-010、PRD-029，擁有的 Table 加信用指標稽核 |
| SD-IDENTITY（未撰寫） | 對外查詢介面 | 提供依 Email 部分比對（不分大小寫、萬用字元字面化、排除已註銷）查保母帳號的介面，供 SD-TRUST 保母管理清單使用 |
| PRD-017（Approved） | §4.4 步驟 1 | 「於保母管理（PRD-020 入口）以 `sitterId` 查詢」改為「於保母管理清單（PRD-029）以 Email 搜尋」 |
| PRD-001（Approved） | 引言「內部信用指標歸 PRD-020」、§9.1 第 265 行、G-6 | 改為 PRD-029 |
| 程式註解 | `LegacyTrustScoreService`、`AdminTrustScoreController`、`AdminKycList` 的「PRD-020 主流程 E」 | 實作時改為 PRD-029 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 調整後低於下限 0 時，拒絕還是自動截到 0？（使用者只定「下限 0」） | 拒絕：422 `TRUST_SCORE_BELOW_MIN`（payload `currentScore`），指標與稽核不變。理由：截斷會讓稽核的增減值與實際變化不符 | 已決（使用者決定 2026-12-24）：採建議 → §4.2、BR-2、EX-5、AC-2.2 |
| CQ-2 | 單次增減幅度是否設上限？（無上限時誤輸入 10000 也會成功） | 單次增減值絕對值 1–100；超過 → 400 `VALIDATION_FAILED`。理由：與初始值 100 同一量級，要大幅調整可分次 | 已決（使用者決定 2026-12-24）：採建議 → BR-3、EX-4、AC-2.3 |
| CQ-3 | 兩位 ADMIN 同時調整時，是否要求畫面帶目前值比對（不符 → 409 要求重新整理）？ | 不比對：增減值依序累加（BR-9），每筆稽核有前後值可追查。理由：增減語意本身不會遺失更新 | 已決（使用者決定 2026-12-24）：採建議 → BR-9、AC-2.6 |
| CQ-4 | 是否在後台顯示某位保母的調整歷史？ | 顯示：保母列展開後列出時間（Asia/Taipei）、操作者、增減值、前後值、原因，新到舊，分頁依 SD-GLOBAL-SPEC；唯讀 | 已決（使用者決定 2026-12-24）：採建議 → §4.3、BR-12、AC-1.6 |
| CQ-5 | 既有資料：現行調整端點沒有下限，可能已有 < 0 的指標 | 上線遷移時把 < 0 的值改為 0，並為每筆寫一列稽核（操作者 `SYSTEM`、原因「下限 0 遷移」）；未上線、無真實使用者，影響僅測試資料 | 已決（使用者決定 2026-12-24）：採建議 → §4.4、BR-13、AC-1.7 |
| CQ-6 | 保母管理清單的排序、搜尋與姓名欄 | 依信用指標由低到高，同分依 Email 字母序；Email 搜尋為部分比對、不分大小寫；姓名顯示帳號姓名（現況 `fullName`），不用公開名稱 | 已決（使用者決定 2026-12-24）：採建議 → §4.1、BR-11、AC-1.1、AC-1.3 |
| CQ-7 | 已註銷帳號的保母在保母管理清單、調整指標、調整歷史要怎麼處理？（審查第 1 輪 #2） | 清單不列；調整 → 404 `NOT_FOUND`「找不到此保母」；歷史稽核保留不刪，但無畫面入口 | 已決（使用者決定 2026-12-24）：採建議 → §3、§4.1、BR-14、EX-3、AC-1.1、AC-2.8 |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-12-24 | 建立：自 PRD-020 主流程 E 拆出，承接 SD-TRUST CQ-6 保母管理入口；2 個子模組（保母管理清單 5 條、調整信用指標 8 條，共 13 條 AC，BR 10 條）；CQ-1~6 待使用者回答；狀態 In Review | 使用者決定 2026-12-24（PRD-020 CQ-1、CQ-6）；PRD-020 審查第 1 輪 #1、#10；跨卡檢查 C-6 |
| 2026-12-24 | CQ-1~6 依建議定案並寫入正文：低於 0 拒絕（BR-2，AC-2.2 去掉「預設」字樣）；單次絕對值 ≤ 100（BR-3、AC-2.3 補 −101）；依序累加不比對（BR-9）；新增 §4.3 調整歷史（BR-12、AC-1.6）；新增 §4.4 負值遷移（BR-13、AC-1.7）；清單排序 / 搜尋 / 姓名欄（BR-11）；子模組 1 改名「保母管理清單、調整歷史與資料遷移」，AC 5 → 7，總計 15 條，BR 13 條；§9 補 API 與 testid。狀態維持 In Review | 使用者決定 2026-12-24 |
| 2026-12-24 | 依審查第 1 輪修正：#1 訂閱連結改為 `/admin/subscription?sitterId={sitterId}`，AC-1.4 只斷言 URL；#2 新增 CQ-7（已決）與 BR-14，清單排除已註銷帳號、調整與歷史 → 404、稽核保留無入口（§3、§4.1、EX-3、AC-1.1、AC-2.8）；#3 EX-8 鎖逾時改為 409 + `Retry-After: 1`、前端自動重試一次；#4 KYC 欄五值用語、停權欄 = `SUSPENDED`（BR-15、AC-1.1 補期望值）；#5 §9.1 補 PRD-017 §4.4 步驟 1 與 SD-TRUST 表頭回寫；#6 Email 搜尋經 SD-IDENTITY 介面、去空白、萬用字元字面化（§4.1、§9、AC-1.3、§9.1 SD-IDENTITY 列）。AC 數不變（7 / 8），BR 13 → 15。狀態維持 In Review | 審查第 1 輪（`docs/reviews/PRD-029-sitter-trust-score.review.md`）；跨卡檢查第 2 輪 R2-3、R2-5、R2-8；使用者決定 2026-12-24（CQ-7） |
| 2026-12-24 | 狀態 In Review → Approved | 使用者 2026-12-24「核准 PRD-019、PRD-010、PRD-020、PRD-029」 |
