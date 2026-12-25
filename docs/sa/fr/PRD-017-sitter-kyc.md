# PRD-017: 保母實名認證與資格審查（KYC）

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-05-09 |
| 歸屬 SD | SD-TRUST（見 `docs/sd/00-SD-PLAN.md` §0） |
| 測試情境 | TS-017 |
| 相依 PRD | PRD-005（預約頁可預約判斷：KYC 未通過 → `NOT_VERIFIED`；停權 → `PAUSED` / 403 `SUBSCRIPTION_LOCKED`，本卡只提供狀態值）；PRD-006（停權時報價 403，BR-14）；PRD-018（公開 / 隱藏設定、停權時公開檔案設定 403）；PRD-001（保母 profile 建立時的初始認證狀態）；PRD-014（通知投遞與偏好）；PRD-020（ADMIN 後台入口）；PRD-007、PRD-008、PRD-022、PRD-024（停權不影響既有訂單，引用其 BR） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（ADMIN 做 KYC 審核與停權，CQ-8；`ROLE_MISMATCH`）、§1.2（KYC 證件可讀 = 本人與 ADMIN、可寫 = 本人）、§2.2（訂閱逾期 / 停權只擋新生意、通知受影響飼主，CQ-19）、§3.6（稽核、通知 outbox 與不可關閉類別 CQ-73、冪等含 multipart hash、外部 I/O、版本 CQ-35）、§3.7（錯誤碼、判斷順序 CQ-70、模組狀態類 409 位置 CQ-83、`STORAGE_UNAVAILABLE`、`RATE_LIMITED` CQ-85）；`docs/sa/nfr/03-SECURITY.md`（NFR-003）SEC-AZ-1、SEC-FILE-1 ~ FILE-4、SEC-INPUT-5、SEC-INPUT-6、SEC-AUDIT-1、SEC-AUDIT-2、CQ-18、CQ-27、X-2、§15 U-10；SD-GLOBAL-SPEC §2.7（空白與字數） |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。
> 本卡範圍：保母提交證件、ADMIN 審核（核准 / 退件）、ADMIN 停權與解除停權、證件存取安全與保存。預約頁的畫面與送單判斷屬 PRD-005，本卡只定義「保母認證狀態」的值與轉移；公開 / 隱藏屬 PRD-018。
> AC 內以「情境 n」分隔的每個情境各自有完整的 Given / When / Then，TS 以「AC-x.y-情境 n」逐列對應。

---

## 1. 背景與目的

保母到飼主家中照護，飼主需要知道對方是經過平台確認的真實個人。BR §2 把「金流 KYC」列為信任機制，frontend-spec §A-5 把「金流設定 / KYC」作為保母實名認證入口；本平台在第二階段金流商審核前，先由 ADMIN 人工審核證件（baseline §1.1 CQ-8）。本卡定義保母認證狀態機、證件的上傳與保存、ADMIN 審核與停權，以及這些狀態值交給 PRD-005 判斷可否預約的對應關係。

## 2. 使用者故事

- **US-1** 身為保母，我希望上傳身分證正面與手持身分證自拍完成實名認證，以便開始接受預約。
- **US-2** 身為保母，我希望隨時看到我的認證狀態；被退件時看到原因並重新提交。
- **US-3** 身為 ADMIN，我希望依提交先後審核待審證件，核准或附原因退件。
- **US-4** 身為 ADMIN，我希望對違規保母停權（只擋新生意）、必要時附原因解除停權。
- **US-5** 身為保母，我希望我的證件只有我與 ADMIN 看得到。
- **US-6** 身為飼主，我希望我預約的保母被停權時收到通知，並知道已報價或已成立的訂單照常進行、待評估的預約無法報價。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 提交 KYC 證件 | ✗ 403 `ROLE_MISMATCH` | 本人（保母 profile 不存在 → 404） | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無；FREE / BASIC / PRO / ULTIMATE 相同；訂閱鎖定 / 停權不擋提交本身（BR-17） |
| 查詢自己的認證狀態與最新紀錄（含證件簽名網址） | ✗ 403 `ROLE_MISMATCH` | 本人 | ✗ 403 `ROLE_MISMATCH`（ADMIN 走下列 ADMIN 端點） | ✗ 401 | 無 |
| 待審清單、查詢任一保母的認證狀態與最新紀錄（含證件簽名網址） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ | ✗ 401 | 無 |
| 核准、退件（T2、T3） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ | ✗ 401 | 無 |
| 停權、解除停權（T4、T5） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ | ✗ 401 | 無 |

- 呼叫者身分一律取自 token。保母端端點**不接受任何紀錄 id 或 sitter id 參數**，只依 token 定位本人的認證狀態與最新紀錄，因此不存在「保母讀他人證件」的路徑（BR-12，審查第 1 輪 #8 方案 (a)）。
- ADMIN 端點以 `recordId`（核准、退件）或 `sitterId`（查詢、停權、解除停權）定位；不存在 → 404 `NOT_FOUND`。
- token 為 SITTER 但保母 profile 不存在 → 404 `NOT_FOUND`，不自動建立（比照 PRD-025 §3）。
- 錯誤判斷順序依 baseline §3.7（CQ-70）：401 → 冪等回放（僅提交）→ 403 `ROLE_MISMATCH` → 404 → 400 `VALIDATION_FAILED` → 冪等衝突（僅提交）→ 409 `KYC_STATE_CONFLICT`（模組狀態類 409，緊接第 9 步之後，CQ-83）→ 422 檔案格式 / 大小（第 12 步）→ 外部呼叫 503 `STORAGE_UNAVAILABLE`。全域限流 429 `RATE_LIMITED` 先於第 1 步（CQ-85）。

## 4. 主流程

### 4.1 保母提交證件（T1）

1. 保母切到保母端時，頂部常駐狀態橫幅（`sitter-kyc-banner`）依認證狀態顯示（BR-14）；點擊進入 KYC 頁。**不阻擋**切換角色或其他設定（BR-15）。
2. KYC 頁顯示目前狀態徽章（`sitter-kyc-status-badge`）。狀態為 `UNVERIFIED` 或 `REJECTED` 時顯示上傳表單：身分證正面（`idCardFront`）、手持身分證自拍（`selfie`），兩張皆必填；`REJECTED` 時另顯示退件原因（`sitter-kyc-reject-reason`）。上傳表單上方顯示蒐集告知文案（`sitter-kyc-collection-notice`）「證件僅供平台實名審核使用，只有您與平台管理員可檢視」（BR-13，暫定待 NFR-008）。
3. 保母按送出，前端以 multipart 送出兩個檔案，並帶 `Idempotency-Key`（同一次送出的重試沿用同一把 key）。
4. 後端依 §3 判斷順序檢查：缺任一檔或缺 key → 400；狀態不是 `UNVERIFIED` / `REJECTED` → 409 `KYC_STATE_CONFLICT`；任一檔格式或大小不符 → 422（BR-8）。任一不符整筆拒絕，不上傳任何物件。
5. 檢查通過後，**先於交易**把兩張檔案上傳到私有 bucket（baseline §3.6 外部 I/O）。任一張上傳失敗 → 已上傳的物件同步刪除，刪除失敗交孤兒清除排程；回 503 `STORAGE_UNAVAILABLE`，狀態不變、不建紀錄（BR-10）。
6. 兩張都上傳成功後，同一交易內：以條件更新把保母認證狀態由 `UNVERIFIED` / `REJECTED` 改為 `PENDING_REVIEW`；建立一筆 KYC 紀錄（`PENDING`，提交時間 UTC）；若有前一筆紀錄，標記其「被取代時間」（BR-13）；寫稽核（BR-16）。條件更新 0 列（併發提交的落敗者，或步驟 4 預檢後狀態已被 ADMIN 改變）→ 交易回滾、刪除步驟 5 已上傳的兩個物件（刪除失敗交孤兒清除），回 409 `KYC_STATE_CONFLICT`（BR-10、BR-11）。其他交易失敗 → 同樣刪除兩個物件，回 500 `INTERNAL_ERROR`。
7. 回 201，body 含 `recordId`、`kycStatus=PENDING_REVIEW`、`submittedAt`（不含簽名網址，避免寫入冪等回放 body，SEC-FILE-2.5）。畫面徽章顯示「審核中」，橫幅顯示「資料審核中，審核結果將以通知告知」。

### 4.2 保母查詢狀態

1. 保母開啟 KYC 頁，前端以 token 查詢本人狀態：回 `kycStatus`、最新紀錄（`recordId`、紀錄狀態、`submittedAt`、退件時 `rejectReason`、停權時 `suspendReason`）與最新紀錄兩張證件的簽名網址（`X-Goog-Expires=300`，BR-12）。從未提交 → `kycStatus=UNVERIFIED`、最新紀錄為 null。回應不含解除停權原因（BR-6）。

### 4.3 ADMIN 審核（T2、T3）

1. ADMIN 開啟後台「實名認證審核」（入口屬 PRD-020）。清單只列 `PENDING_REVIEW` 保母的最新紀錄，依提交時間舊到新；每列顯示帳號 Email、註冊姓名、提交時間（Asia/Taipei，YYYY/MM/DD HH:mm）；分頁預設 20 筆，上限 100 筆（BR-18）。無待審時顯示「目前沒有待審核的認證申請」。
2. 點入詳情（以 `sitterId` 查詢，同 §3）：顯示目前認證狀態、帳號 Email、註冊姓名，以及**最新一筆**紀錄的提交時間、身分證正面與手持自拍（簽名網址，300 秒）；不顯示被取代的舊紀錄（BR-18）。ADMIN 以人工目視比對兩張照片與註冊姓名；本卡不蒐集身分證字號（BR-7）。
3. **核准**：同一交易內，鎖定該保母的認證狀態列後重驗「保母 `PENDING_REVIEW` 且此紀錄 `PENDING`」→ 保母 `VERIFIED`、紀錄 `APPROVED`、寫稽核、`enqueue` 通知保母（BR-11、BR-16、BR-19）。
4. **退件**：ADMIN 必填退件原因（去頭尾空白後 1–500 字，BR-5）；同一交易內同上重驗 → 保母 `REJECTED`、紀錄 `REJECTED` 並存原因、寫稽核、`enqueue` 通知保母（含原因與 KYC 頁連結）。
5. 重驗失敗（他人已處理、狀態已變）→ 409 `KYC_STATE_CONFLICT`（payload `currentStatus`），不寫任何資料。
6. ADMIN 端點（核准、退件、停權、解除停權）不收 `Idempotency-Key`；重送由狀態機擋下回 409。前端收到 409 且 `currentStatus` 已等於本次操作的目標狀態時，視為完成並重新載入，不顯示錯誤（BR-23）。

### 4.4 ADMIN 停權與解除停權（T4、T5）

1. ADMIN 於保母管理清單（PRD-029 `/admin/sitters`）以 Email 搜尋保母，經該列「認證與停權」連結進入 `/admin/kyc/sitters/{sitterId}` 查詢保母認證狀態（入口與搜尋規則屬 PRD-029 §4.1、BR-10；本卡 ADMIN 查詢 API 不變）。
2. **停權**：ADMIN 必填停權原因（1–300 字，BR-5）。同一交易內鎖定保母認證狀態列後重驗 `VERIFIED` → `SUSPENDED`、存原因、寫稽核；`enqueue` 通知保母（含原因）與該保母所有未結束訂單（主狀態不是 `COMPLETED` / `CANCELLED`，含 `PENDING`）的飼主，每位飼主一則，文案「保母 {顯示名稱} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」，不含原因（BR-19）。**不改寫**保母的公開 / 隱藏設定（BR-4）。
3. **解除停權**：ADMIN 必填解除原因（`unsuspendReason`，1–300 字，BR-6）。同一交易內重驗 `SUSPENDED` → `VERIFIED`、寫稽核（含原因）、`enqueue` 通知保母「已恢復接受新預約」（不含原因）；**不通知飼主**。不需重新審核；不改寫公開 / 隱藏設定；預約頁依 PRD-005 重新判斷。
4. 停權的對外效果由各卡依本卡狀態值判斷（BR-3），本卡不重新定義。

## 5. 狀態轉移

保母認證狀態（`kyc_status`）：`UNVERIFIED`（預設，保母 profile 建立時）、`PENDING_REVIEW`、`VERIFIED`、`REJECTED`、`SUSPENDED`。KYC 紀錄狀態：`PENDING`、`APPROVED`、`REJECTED`。

| # | 從 | 到 | 觸發者 | 前置條件 | 不符時錯誤碼 |
|---|----|----|-------|---------|-------------|
| T1 | `UNVERIFIED` / `REJECTED` | `PENDING_REVIEW` | SITTER 本人 | 兩檔皆附、格式與大小符合；新建紀錄 `PENDING` | 409 `KYC_STATE_CONFLICT`；400 `VALIDATION_FAILED`；422 `KYC_FILE_TYPE_UNSUPPORTED` / `KYC_FILE_TOO_LARGE` |
| T2 | `PENDING_REVIEW` | `VERIFIED` | ADMIN | 目標紀錄為該保母最新紀錄且 `PENDING`；紀錄 → `APPROVED` | 409 `KYC_STATE_CONFLICT` |
| T3 | `PENDING_REVIEW` | `REJECTED` | ADMIN | 同 T2；退件原因 1–500 字；紀錄 → `REJECTED` | 400 `VALIDATION_FAILED`（`field=rejectReason`）；409 `KYC_STATE_CONFLICT` |
| T4 | `VERIFIED` | `SUSPENDED` | ADMIN | 停權原因 1–300 字；紀錄狀態不變（仍 `APPROVED`） | 400 `VALIDATION_FAILED`（`field=suspendReason`）；409 `KYC_STATE_CONFLICT` |
| T5 | `SUSPENDED` | `VERIFIED` | ADMIN | 解除原因 1–300 字；紀錄狀態不變 | 400 `VALIDATION_FAILED`（`field=unsuspendReason`）；409 `KYC_STATE_CONFLICT` |

不允許的轉移（一律 409 `KYC_STATE_CONFLICT`，payload `currentStatus` = 保母目前認證狀態，不寫任何資料、不發通知）：

| 操作 | 不允許的目前狀態 |
|------|----------------|
| 提交（T1） | `PENDING_REVIEW`、`VERIFIED`、`SUSPENDED` |
| 核准 / 退件（T2、T3） | 保母不是 `PENDING_REVIEW`，或目標紀錄不是 `PENDING` |
| 停權（T4） | `UNVERIFIED`、`PENDING_REVIEW`、`REJECTED`、`SUSPENDED` |
| 解除停權（T5） | `UNVERIFIED`、`PENDING_REVIEW`、`REJECTED`、`VERIFIED` |

- 不提供 `VERIFIED` 重新提交與「撤銷認證」；違規一律用 T4 停權（BR-9）。
- 一個審核週期只有一筆 `PENDING` 紀錄；被新提交取代的舊紀錄保留審核結果（BR-13）。
- 錯誤碼 `KYC_STATE_CONFLICT`、`KYC_FILE_TYPE_UNSUPPORTED`、`KYC_FILE_TOO_LARGE` 為建議名稱，SD-TRUST 錯誤碼表定案。

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | ADMIN 負責 KYC 審核與停權；ADMIN 不能透過角色切換取得 | baseline §1.1、CQ-8 |
| BR-2 | 本卡狀態值對 PRD-005 §4.1 可預約判斷的對應：`UNVERIFIED` / `PENDING_REVIEW` / `REJECTED` → `NOT_VERIFIED`（送單 403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`）；`SUSPENDED` → `PAUSED`（方案可見、送出停用、「保母目前暫停接受新預約」、送單 403 `SUBSCRIPTION_LOCKED`）；`VERIFIED` → 由 PRD-005 其餘條件決定。判斷順序與畫面文案以 PRD-005 為準，本卡不重寫 | PRD-005 §4.1、BR-10、BR-11、BR-23、CQ-14（Approved）；SD-ORDER E31；使用者 2026-12-06 決定 1 |
| BR-3 | `SUSPENDED` 即 baseline §2.2 的「ADMIN 停權」，只擋新生意：公開頁送單 403 `SUBSCRIPTION_LOCKED`（PRD-005 BR-10）、報價 403（PRD-006 BR-14）、方案 / 問卷 / 公開檔案設定 403 `SUBSCRIPTION_LOCKED`（PRD-018）；既有訂單的核款、行程、日誌、變更照常（PRD-007 BR-10、PRD-008 BR-6、PRD-022 BR-23、PRD-024 BR-9） | baseline §2.2、CQ-19；使用者 2026-12-06 決定 1 |
| BR-4 | 停權與解除停權都不改寫保母自己的公開 / 隱藏設定（PRD-018）；解除後對外呈現依 PRD-005 重新判斷 | 使用者 2026-12-06 決定 1、4 |
| BR-5 | 退件原因必填，去頭尾空白（SD-GLOBAL-SPEC §2.7）後 1–500 字（code point）；停權原因必填 1–300 字。空白或超過 → 400 `VALIDATION_FAILED`（`field=rejectReason` / `suspendReason`）。兩者保母看得到（KYC 頁與通知），飼主看不到 | 使用者 2026-12-06 決定 5；PRD-005 BR-23（不向飼主揭露停權） |
| BR-6 | 提供解除停權（T5）：ADMIN 必填解除原因 1–300 字（空白或超過 → 400 `VALIDATION_FAILED`，`field=unsuspendReason`，欄位名為建議值，SD-TRUST 定案）；解除原因只寫入稽核，不顯示給保母（KYC 頁與查詢回應皆不含）、不顯示給飼主；通知保母，內容只有「已恢復接受新預約」；不通知飼主（含停權時收到通知的飼主）；不需重新審核 | 使用者 2026-12-06 決定 4（採審查第 1 輪 CQ-1 建議值）；使用者 2026-12-06 決定（CQ-12 不告知原因、CQ-13 不通知飼主） |
| BR-7 | 證件為兩張：身分證正面、手持身分證自拍；不蒐集身分證字號；ADMIN 以人工目視比對照片與帳號註冊姓名 | 使用者 2026-12-06 決定 9（採審查第 1 輪 CQ-6 建議值） |
| BR-8 | 後端檔案檢查：以 magic bytes 判定，白名單 JPEG、PNG，不採信客戶端 `Content-Type` 與檔名；物件 `Content-Type` 與物件鍵副檔名由伺服器依判定格式設定；單檔 ≤ 5,242,880 bytes。不符 → 422 `KYC_FILE_TYPE_UNSUPPORTED` / `KYC_FILE_TOO_LARGE`；缺任一檔 → 400 `VALIDATION_FAILED`（`field=idCardFront` / `selfie`）；multipart 單檔 > 20 MB 或整個請求 > 21 MB → 400 `VALIDATION_FAILED`。兩檔各自檢查，任一不符整筆拒絕，不留下 GCS 物件。前端同樣限制 JPG / PNG ≤ 5 MB | NFR-003 SEC-FILE-3、SEC-FILE-4.3、SEC-FILE-4.4；原 PRD-017（2026-11-22 依 NFR-003 改寫） |
| BR-9 | 不提供 `VERIFIED` 後重新提交，也不提供「撤銷認證」；違規一律停權（T4） | 使用者 2026-12-06 決定 9 |
| BR-10 | 提交的外部 I/O：上傳先於交易；任一檔上傳失敗 → 已上傳物件同步刪除，刪除失敗交孤兒清除排程，回 503 `STORAGE_UNAVAILABLE`；上傳成功後交易內條件更新 0 列（BR-11）→ 回滾並同樣刪除兩個物件，回 409 `KYC_STATE_CONFLICT`；其他交易失敗 → 同樣刪除，回 500 `INTERNAL_ERROR`。三者狀態不變、不建紀錄，且最終不留任何不屬於紀錄的證件物件 | baseline §3.6 外部 I/O、§3.7；使用者 2026-12-06（採審查第 1 輪 #10 建議值）；審查第 2 輪 #2 |
| BR-11 | 併發：提交、核准、退件、停權、解除停權皆以保母認證狀態列為單位序列化（條件更新或列鎖），在交易內重驗前置狀態；後到者重驗失敗 → 409 `KYC_STATE_CONFLICT`，不寫任何資料。不接受客戶端 `version`；實體 `@Version` 只作最後防線 | 使用者 2026-12-06 決定 4；baseline §3.6、CQ-35；審查第 1 輪 #9 |
| BR-12 | 證件存取：私有 bucket 私有物件；可讀者 = 本人與 ADMIN；每次授權後簽發 `X-Goog-Expires=300` 的簽名網址；API 回應不含未簽名網址；簽名網址不寫入 DB、不寫入冪等回放 body。保母端端點只依 token 取本人資料，不接受紀錄 id；其他保母、OWNER 無任何可讀他人證件的端點 | baseline §1.2；NFR-003 SEC-FILE-1、SEC-FILE-2.4、SEC-FILE-2.5、CQ-18、X-2；使用者 2026-12-06（採審查第 1 輪 #8 方案 (a)） |
| BR-13 | 證件保存與刪除：(a) 保母最新一筆紀錄的證件保留至帳號註銷；(b) 被新提交取代的舊紀錄，於被取代時間 + 30 天（UTC）後刪除實體檔；(c) 保母帳號註銷完成（PRD-000）後，該保母所有紀錄的實體檔一律刪除。(b)(c) 皆由每日排程處理，保留紀錄列與審核結果 / 原因。刪除程序（每筆紀錄獨立）：先刪兩個 GCS 物件，兩者都成功（物件已不存在視為成功）後才開交易，同交易寫該紀錄「檔案已刪除時間」與稽核（操作者 `SYSTEM`，BR-16）；任一物件刪除失敗 → 不寫標記、不寫稽核，下次排程重試（可重跑）。上傳頁顯示蒐集告知文案「證件僅供平台實名審核使用，只有您與平台管理員可檢視」。30 天、註銷後刪除、告知文案皆為暫定值，待 NFR-008 核准後覆核 | 使用者 2026-12-06（採審查第 1 輪 CQ-9 建議值，暫定待 NFR-008）；使用者 2026-12-06 決定（CQ-15 暫定告知文案、註銷後刪除實體檔，待 NFR-008）；NFR-003 SEC-AUDIT-1 [3]（刪除類先刪 GCS 後寫標記與稽核）、SEC-AUDIT-2（個資修改）；baseline §3.6 排程可重跑；審查第 2 輪 #4 |
| BR-14 | 保母端狀態橫幅（`sitter-kyc-banner`）與徽章（`sitter-kyc-status-badge`）文案：`UNVERIFIED`「尚未完成實名認證，完成後才能接受預約」/ 徽章「未認證」；`PENDING_REVIEW`「資料審核中，審核結果將以通知告知」/「審核中」；`REJECTED`「實名認證未通過：{退件原因}」/「未通過」；`SUSPENDED`「帳號已暫停接受新預約：{停權原因}」/「已停權」；`VERIFIED` 不顯示橫幅、徽章「已認證」。不寫審核天數 | 使用者 2026-12-06 決定 9（不寫「1-3 個工作天」、只顯示橫幅）；使用者 2026-12-06 決定（CQ-14 採撰寫者文案） |
| BR-15 | 認證狀態不阻擋切換到保母角色，也不阻擋保母設定方案、問卷、公開檔案（鎖定 / 停權另依 BR-3）；KYC 未通過時只是預約頁為 `NOT_VERIFIED` | 使用者 2026-12-06 決定 9 |
| BR-16 | 稽核：提交、核准、退件、停權、解除停權各寫一筆，與狀態變更同交易（`MANDATORY` 傳播），append-only；內容：操作者（userId）、時間（UTC）、動作碼、保母 id、紀錄 id、前後認證狀態、原因（解除停權原因只存在稽核）。證件實體檔刪除（BR-13）每筆紀錄寫一筆，操作者 `SYSTEM`，與「檔案已刪除時間」同交易，內容含紀錄 id 與刪除事由（被取代逾期 / 帳號註銷）。主交易回滾 → 稽核 0 列 | NFR-003 SEC-AUDIT-1、SEC-AUDIT-2；baseline §3.6；審查第 2 輪 #4 |
| BR-17 | SaaS 方案：四級（FREE / BASIC / PRO / ULTIMATE）行為相同。訂閱逾期鎖定的保母仍可提交 KYC（KYC 不屬 baseline §2.2 列舉的新生意操作） | baseline §2.1（無 KYC 列）、§2.2；比照 PRD-025 BR-5 |
| BR-18 | 待審清單只列 `PENDING_REVIEW` 保母的最新紀錄，依提交時間舊到新；`size` 預設 20、上限 100，超過 → 400 `VALIDATION_FAILED`。ADMIN 以 `sitterId` 查詢時只回目前認證狀態與最新一筆紀錄，不回被取代的舊紀錄（歷史另開需求） | NFR-003 SEC-INPUT-5、CQ-27；使用者 2026-12-06（採審查第 1 輪 #14 建議值）；使用者 2026-12-06 決定（CQ-17 只顯示最新一筆） |
| BR-19 | 通知（交易內 `NotificationService.enqueue()`；Email 由排程寄送，失敗依 baseline §3.6 重試，不回滾）：核准（「實名認證已通過」）、退件（含原因與 KYC 頁連結）、停權（含原因）、解除停權（只寫「已恢復接受新預約」，不含原因）→ 保母，站內 + Email，**不可關閉**（不受 PRD-014 偏好影響）。停權 → 該保母未結束訂單（主狀態非 `COMPLETED` / `CANCELLED`，含 `PENDING`）的飼主，同一飼主不論幾張只發一則，站內必寫、Email 依 PRD-014 偏好，文案「保母 {顯示名稱} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」，不含停權原因（停權期間報價 403，PRD-006 BR-14）。解除停權不通知飼主。**生效前提**：「保母本人 KYC 通知不可關閉」須與 baseline §3.6 CQ-73 不可關閉清單修訂於本卡核准時一併核准；baseline 未修訂前，SD-NOTIFY / SD-TRUST 不得依本條實作為不可關閉（§9.1 X-1） | 使用者 2026-12-06 決定 6（KYC 通知不可關閉）；使用者 2026-12-06 決定（維持不可關閉，baseline §3.6 / CQ-73 於核准時一併修訂）；baseline §2.2（通知受影響飼主）；審查第 1 輪 CQ-8 建議值（飼主通知依偏好）；使用者 2026-12-06 決定（CQ-14 採撰寫者文案、CQ-12 不告知解除原因、CQ-13 解除不通知飼主）；飼主文案依 CQ-18（採審查建議值，待使用者核准時確認）；PRD-006 BR-14 |
| BR-20 | 提交須帶 `Idempotency-Key`（缺少 → 400 `VALIDATION_FAILED`，`field=Idempotency-Key`）；request hash = 各欄位值 + 兩檔 SHA-256；同 key 同內容 → 回放第一次結果；不同內容 → 422 `IDEMPOTENCY_KEY_REUSED`；處理中 → 409 `IDEMPOTENCY_IN_PROGRESS`；5xx 不記錄、可重試 | baseline §3.6 冪等、§3.7 |
| BR-21 | 不設 KYC 專屬提交頻率上限；狀態機已限制一個審核週期只能提交一次，其餘由全域限流（SEC-INPUT-6，429 `RATE_LIMITED`）處理 | 使用者 2026-12-06 決定 9 |
| BR-22 | 移除保母「開放預約」開關（`isOpen`）：保母是否接受新預約只由 PRD-018 公開 / 隱藏決定；本卡不提供開關端點 | 使用者 2026-12-06 決定 2 |
| BR-23 | ADMIN 端點（核准、退件、停權、解除停權）不收 `Idempotency-Key`；重送由狀態機擋下，回 409 `KYC_STATE_CONFLICT`（payload `currentStatus`），不重複寫稽核、不重複發通知。前端收到 409 且 `currentStatus` 等於本次操作的目標狀態（核准 → `VERIFIED`、退件 → `REJECTED`、停權 → `SUSPENDED`、解除 → `VERIFIED`）時視為完成並重新載入，不顯示錯誤；不等於時顯示 EX-6 文案 | 使用者 2026-12-06 決定（CQ-16） |

## 7. 例外處理

> 「使用者看到」欄為撰寫者建議文案；錯誤碼對應的畫面文案由 SD-TRUST §9.2 定案（模組錯誤碼文案由各模組 SD §9 定義，SD-FRONTEND-SPEC §2.11 只放共通碼；2026-12-10 核准後小修）。AC 中逐字斷言的文案：BR-13、BR-14 與保母通知已由使用者 2026-12-06 決定（CQ-14、CQ-15）；BR-19 飼主停權通知文案依 CQ-18（採審查建議值，待使用者核准時確認）。

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫任一端點 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | OWNER / ADMIN 呼叫保母端提交或查詢；SITTER / OWNER 呼叫 ADMIN 端點 | 拒絕，不簽發網址 | 403 `ROLE_MISMATCH` | 「請切換至保母身分」/「無權限」 |
| EX-3 | 保母讀他人證件（BOLA） | 不適用：保母端端點不接受紀錄 id，只回本人資料；保母帶他人 `recordId` 呼叫 ADMIN 端點 → EX-2 | 403 `ROLE_MISMATCH` | — |
| EX-4 | token 為 SITTER 但保母 profile 不存在 | 拒絕，不自動建立 | 404 `NOT_FOUND` | 「找不到保母資料」 |
| EX-5 | ADMIN 指定的 `recordId` / `sitterId` 不存在 | 拒絕 | 404 `NOT_FOUND` | 「找不到此認證申請」 |
| EX-6 | 狀態不允許的轉移（§5 不允許表） | 不寫資料、不發通知；提交時於預檢擋下則不上傳，於交易內條件更新擋下則刪除已上傳的兩個物件（刪除失敗交孤兒清除，BR-10） | 409 `KYC_STATE_CONFLICT`（payload `currentStatus`） | 保母：「目前狀態無法提交」並重新載入；ADMIN：「此申請狀態已變更」並重新載入 |
| EX-7 | 兩位 ADMIN 同時處理同一保母（核准 vs 退件、停權 vs 解除停權） | 序列化；先到者成功，後到者重驗失敗 | 先到者 200；後到者 409 `KYC_STATE_CONFLICT` | 同 EX-6 |
| EX-8 | 提交重送（同 key 同內容） | 回放第一次結果，不建第二筆 | 201（回放，同一 `recordId`） | 同第一次 |
| EX-9 | 同 key 不同內容 / 處理中 | 拒絕 | 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` | 「請重新送出」/ 前端自動重試 |
| EX-10 | 缺任一檔、缺 key、原因空白或超長、multipart 超過 20 / 21 MB、清單 `size` > 100 | 拒絕 | 400 `VALIDATION_FAILED`（payload `field`） | 欄位旁錯誤訊息 |
| EX-11 | 檔案非 JPEG / PNG（含 HTML、SVG 偽裝）或 > 5,242,880 bytes | 整筆拒絕，不建紀錄、不留物件 | 422 `KYC_FILE_TYPE_UNSUPPORTED` / `KYC_FILE_TOO_LARGE` | 「僅支援 JPG / PNG」/「檔案不可超過 5 MB」 |
| EX-12 | GCS 上傳失敗（含第一張成功、第二張失敗） | 刪除已上傳物件（失敗交孤兒清除），狀態不變、無紀錄 | 503 `STORAGE_UNAVAILABLE` | 「檔案服務暫時無法使用，請稍後再試」 |
| EX-13 | 上傳成功但交易失敗 | 刪除已上傳物件，狀態不變、無紀錄、無稽核 | 500 `INTERNAL_ERROR` | 「系統忙碌，請稍後再試」 |
| EX-14 | 讀取時簽發網址失敗 | 回應不含網址 | 503 `STORAGE_UNAVAILABLE` | 「檔案服務暫時無法使用」 |
| EX-15 | Resend 寄送失敗 | 轉移已提交、站內通知已寫；Email 排程重試最多 5 次，4xx 直接判失敗 | 200 | 站內通知可見 |
| EX-16 | SaaS 方案不足 | 不適用：KYC 四級相同（BR-17） | — | — |
| EX-17 | 樂觀鎖 / 畫面過期 | 不接受客戶端 version；跨 ADMIN 併發以 EX-7 處理；`@Version` 衝突（最後防線）回 409，碼由 SD-TRUST 定 | 409 | 「資料已變更，請重新載入」 |
| EX-18 | 保母自我多裝置同時提交 | 依已定案決策不另處理體驗；資料正確性由 BR-11 條件更新保證，只有一筆成功 | 201 / 409 `KYC_STATE_CONFLICT` | — |
| EX-19 | 停權時通知飼主失敗（enqueue 例外） | 與停權同交易，整筆回滾 | 500 | ADMIN：「系統忙碌，請稍後再試」 |
| EX-20 | ADMIN 重複送出核准 / 退件 / 停權 / 解除停權（網路重送、連點） | 不收 `Idempotency-Key`；第二次由狀態機擋下，不重複寫稽核與通知（BR-23） | 409 `KYC_STATE_CONFLICT`（`currentStatus`） | `currentStatus` 等於目標狀態：視為完成並重新載入；否則同 EX-6 |
| EX-21 | 排程刪除證件時 GCS 刪除失敗（BR-13） | 該筆不寫「檔案已刪除時間」、不寫稽核，下次排程重試；其他筆照常 | —（排程） | — |

## 8. 驗收標準（AC）

### 子模組 1：保母提交與查看

- [ ] **AC-1.1 (提交成功與告知文案)**：情境 1：Given 保母 S1 `kycStatus=UNVERIFIED`，When 開啟 KYC 頁，Then 上傳表單上方 `sitter-kyc-collection-notice` 顯示「證件僅供平台實名審核使用，只有您與平台管理員可檢視」。情境 2：Given 同上，When 以保母 token 帶 `Idempotency-Key` 上傳 JPEG `idCardFront` 與 PNG `selfie`，Then 201，body `kycStatus=PENDING_REVIEW`、含 `recordId`、不含任何網址；資料庫新增 1 筆紀錄 `PENDING`、新增 1 筆稽核（動作 = 提交、前 `UNVERIFIED` 後 `PENDING_REVIEW`）；KYC 頁 `sitter-kyc-status-badge` 顯示「審核中」，`sitter-kyc-banner` 顯示「資料審核中，審核結果將以通知告知」，頁面不出現「工作天」字樣。對應：T1、BR-13、BR-14、BR-16
- [ ] **AC-1.2 (冪等)**：情境 1：Given AC-1.1 已成功，When 以同 key、同兩檔重送，Then 201、`recordId` 與第一次相同，紀錄總數仍為 1。情境 2：When 同 key 換另一張 `selfie`，Then 422 `IDEMPOTENCY_KEY_REUSED`。情境 3：Given 保母 `UNVERIFIED`，When 不帶 `Idempotency-Key` 提交，Then 400 `VALIDATION_FAILED`（`field=Idempotency-Key`），無新紀錄。對應：BR-20、EX-8、EX-9
- [ ] **AC-1.3 (狀態不允許提交與併發)**：情境 1：Given 保母分別為 `PENDING_REVIEW`、`VERIFIED`、`SUSPENDED`，When 以新 key 提交合法兩檔，Then 409 `KYC_STATE_CONFLICT`、`currentStatus` 等於該狀態，無新紀錄、私有 bucket 該保母前綴下無新增物件。情境 2：Given 保母 `UNVERIFIED`，When 以兩把不同 key 同時提交，Then 恰一個 201、另一個 409 `KYC_STATE_CONFLICT`，`PENDING` 紀錄恰 1 筆；落敗請求上傳的兩個物件已刪除（或孤兒清除排程執行後不存在），該保母私有 bucket 前綴下的物件數 = 2（即成功紀錄的兩張）。對應：§5 不允許表、BR-10、BR-11、EX-6、EX-18
- [ ] **AC-1.4 (退件重提)**：Given 保母 `REJECTED`，最新紀錄退件原因「照片模糊」，When 開啟 KYC 頁，Then `sitter-kyc-reject-reason` 顯示「照片模糊」、`sitter-kyc-banner` 顯示「實名認證未通過：照片模糊」、上傳表單可用；When 提交合法兩檔，Then 201、`kycStatus=PENDING_REVIEW`、新紀錄 `PENDING`，舊紀錄仍為 `REJECTED` 且帶被取代時間。對應：T1、BR-5、BR-13、BR-14
- [ ] **AC-1.5 (檔案檢查)**：情境 1：When `idCardFront` 內容為 HTML、宣告 `image/jpeg`、檔名 `a.jpg`（`selfie` 合法），Then 422 `KYC_FILE_TYPE_UNSUPPORTED`，無新紀錄、無新 GCS 物件、狀態不變。情境 2：When 上傳 5,242,881 bytes 的 JPEG，Then 422 `KYC_FILE_TOO_LARGE`；When 5,242,880 bytes，Then 201。情境 3：When PNG 內容宣告 `image/jpeg`、檔名 `a.jpg`，Then 201，物件 `Content-Type=image/png`、物件鍵副檔名 `.png`。情境 4：When 只附 `idCardFront`，Then 400 `VALIDATION_FAILED`（`field=selfie`）。情境 5：When 單檔 20 MB + 1 byte，Then 400 `VALIDATION_FAILED`。對應：BR-8、EX-10、EX-11
- [ ] **AC-1.6 (上傳失敗清除)**：情境 1：Given 注入「第二張上傳失敗」，When 提交，Then 503 `STORAGE_UNAVAILABLE`，狀態仍 `UNVERIFIED`、無新紀錄、無稽核，第一張物件已刪除（或於孤兒清除排程執行後不存在）。情境 2：Given 注入「寫紀錄時交易失敗」，When 提交，Then 500 `INTERNAL_ERROR`，狀態不變、無紀錄、稽核 0 列、兩張物件已刪除。對應：BR-10、BR-16、EX-12、EX-13
- [ ] **AC-1.7 (狀態橫幅與不擋角色)**：情境 1：Given 帳號已有 SITTER profile 且 `UNVERIFIED`，When 切換為保母角色，Then 切換成功（200），保母端顯示 `sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」，點擊進入 KYC 頁；When 保母（訂閱有效）儲存一個合法方案，Then 200，方案已儲存。情境 2：Given `SUSPENDED`（原因「多次違規」），Then 橫幅「帳號已暫停接受新預約：多次違規」、徽章「已停權」。情境 3：Given `VERIFIED`，Then 無 `sitter-kyc-banner`、徽章「已認證」。對應：BR-14、BR-15
- [ ] **AC-1.8 (提交與查詢的權限)**：When 以 OWNER token 或 ADMIN token 呼叫提交 / 查詢本人狀態，Then 403 `ROLE_MISMATCH`；When 無 token，Then 401 `UNAUTHENTICATED`；Given token 為 SITTER 但無保母 profile，Then 404 `NOT_FOUND`，資料庫未新增保母 profile；Given 保母訂閱已逾期鎖定且 `UNVERIFIED`，When 提交，Then 201。對應：§3、BR-17、EX-1、EX-2、EX-4

### 子模組 2：ADMIN 審核與停權

- [ ] **AC-2.1 (待審清單)**：Given 保母 A（`submittedAt=2026-12-01T02:00:00Z`）、B（`submittedAt=2026-12-02T01:00:00Z`）為 `PENDING_REVIEW`，C 為 `REJECTED`，When ADMIN 查清單，Then 只列 A、B，順序 A → B，畫面提交時間分別顯示「2026/12/01 10:00」「2026/12/02 09:00」（Asia/Taipei）；When `size=101`，Then 400 `VALIDATION_FAILED`；Given 無待審，Then 顯示「目前沒有待審核的認證申請」。對應：BR-18
- [ ] **AC-2.2 (核准)**：前提：baseline §3.6 CQ-73 已依 §9.1 X-1 修訂（BR-19 生效前提）。Given 保母 `PENDING_REVIEW`、公開、FREE、訂閱有效、本月 0 張 `CONFIRMED`、無全域白名單，且已在 PRD-014 關閉所有可關閉類別的 Email，When ADMIN 核准其最新紀錄，Then 200，保母 `VERIFIED`、紀錄 `APPROVED`；稽核 1 列（動作 = 核准、前 `PENDING_REVIEW` 後 `VERIFIED`、操作者 = 該 ADMIN）；保母收到「實名認證已通過」站內 1 則並排入 Email 1 封；E31 對匿名回 `bookability=BOOKABLE`（核准前為 `NOT_VERIFIED`）。對應：T2、BR-2、BR-16、BR-19
- [ ] **AC-2.3 (退件與原因)**：情境 1：When 退件原因為空白或全形空白，Then 400 `VALIDATION_FAILED`（`field=rejectReason`）；When 501 字，Then 400；保母狀態不變。情境 2：When 原因 500 字，Then 200，保母 `REJECTED`、紀錄 `REJECTED` 存該原因；保母收到站內 1 則 + Email 1 封，內容含原因與 KYC 頁連結（不受偏好影響，前提同 AC-2.2）；E31 仍為 `NOT_VERIFIED`；該保母的飼主端任何回應不含退件原因。對應：T3、BR-5、BR-19、EX-10
- [ ] **AC-2.4 (停權只擋新生意)**：Given 保母（顯示名稱「小明」）`VERIFIED`、公開，有一張 `CONFIRMED` 訂單（飼主 O1）、一張 `COMPLETED` 訂單（飼主 O2）、一張 `PENDING` 訂單（飼主 O3，O3 與該保母只有這一張），When ADMIN 以原因「多次違規」停權，Then 200，保母 `SUSPENDED`、公開 / 隱藏設定仍為公開；E31 回 `bookability=PAUSED`、方案可見；飼主送單 403 `SUBSCRIPTION_LOCKED`；保母依 PRD-008 開始 O1 訂單當日行程 → 成功、行程 `IN_PROGRESS`（PRD-008 BR-6）；保母對 O3 的訂單報價 → 403 `SUBSCRIPTION_LOCKED`、訂單維持 `PENDING`（PRD-006 BR-14）；保母收到含「多次違規」的站內 + Email；O1 與 O3 各收到站內 1 則「保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」，內容不含「多次違規」；O2 未收到。對應：T4、BR-2、BR-3、BR-4、BR-5、BR-19
- [ ] **AC-2.5 (解除停權)**：情境 1：Given 保母 `SUSPENDED`，When ADMIN 解除停權未填原因或原因 301 字，Then 400 `VALIDATION_FAILED`（`field=unsuspendReason`），保母仍 `SUSPENDED`。情境 2：Given 保母 `SUSPENDED`、公開 / 隱藏設定為隱藏，停權時飼主 O1（`CONFIRMED` 訂單）已收到停權通知，When ADMIN 以原因「申訴成立」解除，Then 200，保母 `VERIFIED`、設定仍為隱藏、E31 為 `UNAVAILABLE`；稽核 1 列且原因欄為「申訴成立」；保母收到站內 1 則 + Email 1 封，內容為「已恢復接受新預約」且不含「申訴成立」；保母查詢本人狀態的回應與 KYC 頁皆不含「申訴成立」；O1 在解除後沒有新增任何通知。情境 3：Given 保母 `SUSPENDED`、設定為公開、FREE、訂閱有效、本月 0 張 `CONFIRMED`、無全域白名單，When 解除，Then E31 對匿名為 `BOOKABLE`。對應：T5、BR-4、BR-6、BR-16、BR-19
- [ ] **AC-2.6 (不允許的轉移與重送)**：以下各情境的 409 皆不新增稽核、不發通知、狀態不變。情境 1：Given 目標紀錄已 `APPROVED` 或已被取代，When ADMIN 核准，Then 409 `KYC_STATE_CONFLICT`，`currentStatus` 為保母當下狀態。情境 2：Given 保母 `REJECTED` 且目標紀錄已 `REJECTED`（保母尚未重提），When 退件，Then 409，`currentStatus=REJECTED`。情境 3：Given 保母 `PENDING_REVIEW` 或 `SUSPENDED`，When 停權，Then 409，`currentStatus` 等於該狀態。情境 4：Given 保母 `VERIFIED`，When 解除停權，Then 409，`currentStatus=VERIFIED`。情境 5：Given ADMIN 核准成功後，When 以同一請求重送（無 `Idempotency-Key`），Then 409、`currentStatus=VERIFIED`，稽核仍 1 列、保母通知仍 1 組；ADMIN 畫面不顯示錯誤、重新載入後顯示「已認證」。對應：§5 不允許表、BR-23、EX-6、EX-20
- [ ] **AC-2.7 (ADMIN 併發)**：情境 1：Given 保母 `PENDING_REVIEW`，When ADMIN A 核准與 ADMIN B 退件同時送出，Then 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`；保母狀態與紀錄狀態一致（`VERIFIED` + `APPROVED` 或 `REJECTED` + `REJECTED`），稽核恰 1 列、保母通知恰 1 組。情境 2：Given 保母 `SUSPENDED`，When ADMIN A 與 ADMIN B 同時送出解除停權，Then 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`（`currentStatus=VERIFIED`），稽核恰 1 列、保母通知恰 1 組。對應：BR-11、EX-7
- [ ] **AC-2.8 (稽核同交易與寄信失敗)**：情境 1：Given 注入「核准交易寫稽核後失敗」，When 核准，Then 500，保母仍 `PENDING_REVIEW`、紀錄仍 `PENDING`、稽核 0 列、通知 0 列。情境 2：Given Resend 回 500，When 退件，Then 200、保母 `REJECTED`、站內通知存在、Email 投遞狀態為待寄送（退件當下不呼叫 Resend）；When C11 執行，Then Resend 被呼叫 1 次並回 500，Email 投遞狀態仍為待寄送、嘗試次數 1（PRD-014 D4），保母狀態不受影響。對應：BR-16、BR-19、EX-15、EX-19

### 子模組 3：證件存取安全

- [ ] **AC-3.1 (私有物件)**：When 以未簽名網址 `https://storage.googleapis.com/{bucket}/{objectKey}` 匿名 GET 任一 KYC 證件，Then 401 或 403，body 不含物件內容。對應：BR-12
- [ ] **AC-3.2 (本人與 ADMIN 讀取)**：Given 保母 S1 已提交，When S1 以 token 查詢本人狀態，Then 200，兩張證件網址帶 `X-Goog-Signature` 且 `X-Goog-Expires=300`；When ADMIN 以 S1 的 `sitterId` 查詢，Then 同上；資料庫與冪等紀錄中不含簽名網址。Given S1 有被取代的舊紀錄 R0 與最新紀錄 R1，When ADMIN 以 S1 的 `sitterId` 查詢，Then 回應只含 R1（不含 R0 的 `recordId`、原因與網址）。對應：BR-12、BR-18
- [ ] **AC-3.3 (資源識別：他人無路徑可讀)**：Given S1、S2 皆已提交，When S2 查詢本人狀態並在 query 多帶 `sitterId={S1}` 或 `recordId={S1 的紀錄}`，Then 200，回應只含 S2 自己的紀錄與網址（多帶參數被忽略）；When S2 以 S1 的 `sitterId` 呼叫 ADMIN 查詢、以 S1 的 `recordId` 呼叫 ADMIN 核准，Then 皆 403 `ROLE_MISMATCH`；When 以 OWNER token 呼叫保母端查詢，Then 403 `ROLE_MISMATCH`；以上拒絕回應皆不含任何網址。對應：§3、BR-12、EX-2、EX-3
- [ ] **AC-3.4 (ADMIN 端點權限與不存在)**：When 以 SITTER 或 OWNER token 呼叫待審清單、核准、退件、停權、解除停權，Then 403 `ROLE_MISMATCH`；When 無 token，Then 401；When ADMIN 帶不存在的 `recordId` 或 `sitterId`，Then 404 `NOT_FOUND`。對應：§3、EX-1、EX-2、EX-5
- [ ] **AC-3.5 (簽發失敗)**：Given 注入 GCS 簽名失敗，When 保母或 ADMIN 查詢證件，Then 503 `STORAGE_UNAVAILABLE`，回應不含任何網址。對應：EX-14
- [ ] **AC-3.6 (舊紀錄證件保存期限)**：情境 1：Given 保母的舊紀錄 R1 於 2026-11-01T00:00:00Z 被新提交取代，When 排程於 2026-11-30T23:59:59Z 執行，Then R1 物件仍在、R1「檔案已刪除時間」為空。情境 2：Given 同上，When 排程於 2026-12-01T00:00:00Z 之後執行，Then R1 兩張物件不存在、R1「檔案已刪除時間」有值、R1 紀錄列與審核結果 / 原因仍在、新增 1 列稽核（操作者 `SYSTEM`、紀錄 id = R1）；最新紀錄的物件仍在。情境 3：Given 同上且注入「R1 第二個物件刪除失敗」，When 排程執行，Then R1「檔案已刪除時間」為空、該次稽核 0 列；When 移除注入後排程再執行，Then R1 兩張物件不存在、標記有值、稽核 1 列。對應：BR-13、BR-16、EX-21
- [ ] **AC-3.7 (帳號註銷後刪除證件)**：Given 保母 S1 有最新紀錄 R2（`APPROVED`）與未逾 30 天的舊紀錄 R1，S1 依 PRD-000 完成帳號註銷，When 排程於註銷後執行，Then R1、R2 的物件皆不存在、兩者「檔案已刪除時間」皆有值、紀錄列與審核結果仍在、稽核各 1 列（操作者 `SYSTEM`、事由 = 帳號註銷）；未註銷的保母 S2 的最新紀錄物件仍在。對應：BR-13、BR-16

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 保母認證狀態（`kyc_status`，值見 §5；停權原因、停權時間）；KYC 紀錄（保母、兩個物件鍵、判定格式、紀錄狀態、提交時間 UTC、審核者、審核時間、退件原因、被取代時間、檔案已刪除時間）；稽核紀錄。歸 SD-TRUST；其他模組透過 SD-TRUST Service 讀取認證狀態。移除 `profiles.is_open` |
| 畫面 | 保母端：常駐狀態橫幅、KYC 頁（狀態徽章、退件原因、上傳表單、告知文案 `sitter-kyc-collection-notice`）。ADMIN：實名認證待審清單、詳情（只顯示最新一筆；核准 / 退件）、保母認證狀態（停權 / 解除停權）；入口屬 PRD-020 |
| API | 保母：提交（multipart + `Idempotency-Key`）、查詢本人狀態（無 id 參數）。ADMIN：待審清單、依 `sitterId` 查詢（只回最新一筆紀錄）、依 `recordId` 核准 / 退件、依 `sitterId` 停權 / 解除停權（ADMIN 端點皆不收 `Idempotency-Key`，BR-23）。移除 `PUT/GET /api/sitter/kyc/open` |
| 通知 | 核准 / 退件 / 停權 / 解除停權（不含原因）→ 保母 → 站內 + Email（不可關閉，生效前提見 BR-19）；停權 → 未結束訂單（含 `PENDING`）的飼主，每人一則 → 站內必寫、Email 依偏好；解除停權不通知飼主（BR-19） |
| 對外介面 | 提供 SD-ORDER（E31、E1、報價）、SD-SUPPLY（公開檔案設定鎖定、公開檔案對外呈現）「取得保母認證狀態」Service；`SUSPENDED` 由呼叫端視為 baseline §2.2 停權 |
| 排程 | 有：每日刪除證件實體檔（條件：「檔案已刪除時間」為空，且 被取代時間 + 30 天 ≤ now（UTC）或 保母帳號已註銷）；每筆先刪 GCS、成功後同交易寫標記與 `SYSTEM` 稽核，失敗下次重試（BR-13）；孤兒檔清除（baseline §3.6）。依 baseline §3.6 排程規則逐筆獨立、可重跑 |

### 9.1 跨卡衝突與後續（本卡不改他卡，待各卡修訂時處理）

| # | 文件 | 衝突 / 待辦 | 依本卡應改為 |
|---|------|-----------|-------------|
| X-1 | baseline §3.6 CQ-73 不可關閉清單（Approved） | 不含 KYC 通知；本卡 BR-19 與之直接衝突 | **須於本卡核准時一併核准 baseline 修訂**：CQ-73 清單補列「實名認證核准 / 退件、停權 / 解除停權（保母本人）」。baseline 未修訂前，BR-19「不可關閉」與 AC-2.2、AC-2.3 的不受偏好斷言不生效，SD-NOTIFY / SD-TRUST 不得先行實作。本卡不自行修改 baseline（使用者 2026-12-06 決定 6；使用者 2026-12-06 決定：維持不可關閉、核准時一併修訂） |
| X-2 | PRD-001（Draft）§業務規則「接單資格卡控」 | 「僅 `VERIFIED` 才能正常顯示」與 BR-2 不一致；方案名稱寫 Premium | 改引用 PRD-005 / 本卡 BR-2；等級名稱改 ULTIMATE（baseline §2.1） |
| X-3 | PRD-020（Draft）A、C.4、D | 「撤銷認證」、「停權凍結訂閱倒數 / 復權延長有效期」、「強制隱藏（PRD-018）」、敏感詞 CRUD | 刪除撤銷認證（BR-9）；強制隱藏不做；敏感詞只留後台入口、規則引用 PRD-018。「停權期間凍結訂閱倒數 / 復權延長有效期」本次不做：本卡停權不動訂閱，列為 PRD-020 改寫時的後續需求，另行決定（使用者 2026-12-06 決定）。**已解除（2026-12-24）**：PRD-020 改寫後 §4.1 只留 KYC / 敏感詞入口，BR-18 明定不做撤銷認證、強制隱藏、停權凍結訂閱倒數 / 復權延長（使用者決定 2026-12-24，PRD-020 CQ-2），2026-12-24 核准 |
| X-4 | PRD-014（Draft）通知類別 `ACCOUNT_AUTH`「帳號與安全」（2026-12-11 統一名稱，原稱「帳號認證」） | 可關閉性與文案未定 | 依 BR-19 列為不可關閉；PRD-014 2026-12-11 重寫已將 KYC 保母通知列為 `ACCOUNT_AUTH` 不可關閉（§4.4 N-37~N-39、N-41） |
| X-5 | TS-JOURNEY-05 測試 1 步驟 2、測試 2 步驟 1–3 與前置依賴備註 | 斷言 `gated=true`、`displayName="保母休息中"`、`isOpen`；以 `PUT /api/sitter/kyc/open` 開啟接單當前置；停權後與未認證共用 gating | 未認證 → `bookability=NOT_VERIFIED` 不回檔案內容；停權 → `PAUSED` 回完整檔案、方案可見；刪除 `PUT /api/sitter/kyc/open` 前置與 `isOpen` 斷言，前置改為保母設定公開（PRD-018）（使用者 2026-12-06 決定 1、2、3） |
| X-5a | TS-JOURNEY-01 步驟 6、Then 敘述與備註「雙重卡控獨立驗證」 | 步驟 6 呼叫 `PUT /api/sitter/kyc/open {isOpen:true}` 並斷言 `Profile.isOpen=true`；備註以 `gated=false` 與 `isOpen` 兩個卡控點描述 | 刪除步驟 6（端點移除，BR-22）；公開頁斷言改為 `bookability=BOOKABLE` 且回完整檔案（PRD-018 BR-9），備註改寫為「KYC `VERIFIED` + 公開設定」 |
| X-5b | TS-001 | 引用 `gated` 判斷 | 改為 `bookability`（PRD-005 §4.1、PRD-018 BR-9） |
| X-6 | TS-017 | 依舊 AC-1 ~ AC-6；斷言 `gated=true` / 「保母休息中」 | 本卡核准後依 AC-1.1 ~ AC-3.7 重寫 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 是否提供解除停權（`SUSPENDED → VERIFIED`） | 提供；ADMIN 必填原因 1–300 字、通知保母、不需重審、不改公開 / 隱藏設定 | 已決（使用者 2026-12-06 決定 4）→ T5、BR-4、BR-6、AC-2.5 |
| CQ-2 | 退件原因必填或選填 | 必填，去頭尾空白後 1–500 字，保母看得到 | 已決（使用者 2026-12-06 決定 5）→ BR-5、AC-2.3 |
| CQ-3 | 停權原因是否必填、告知誰 | 必填 1–300 字；告知保母，不告知飼主 | 已決（使用者 2026-12-06 決定 5）→ BR-5、BR-19、AC-2.4 |
| CQ-4 | 「開放預約」開關（`isOpen`）是否保留 | 移除，只由 PRD-018 公開 / 隱藏決定 | 已決（使用者 2026-12-06 決定 2）→ BR-22、§9 |
| CQ-5 | 初次切換保母端是擋住還是提示 | 不擋，只顯示狀態橫幅 | 已決（使用者 2026-12-06 決定 9）→ BR-14、BR-15、AC-1.7 |
| CQ-6 | 上傳哪些證件、是否蒐集身分證字號 | 兩張；不蒐集字號；目視比對註冊姓名 | 已決（使用者 2026-12-06 決定 9）→ BR-7 |
| CQ-7 | `VERIFIED` 能否重新提交、能否撤銷認證 | 都不提供，違規用停權 | 已決（使用者 2026-12-06 決定 9）→ BR-9、§5 |
| CQ-8 | KYC 通知管道與可否關閉 | 站內 + Email、不可關閉；受影響飼主站內必寫、Email 依偏好；baseline CQ-73 列跨卡待辦 | 已決（使用者 2026-12-06 決定 6）→ BR-19、§9.1 X-1 |
| CQ-9 | 證件保存期限 | 最新紀錄保留至註銷；被取代舊紀錄 30 天後刪實體檔、留紀錄列（暫定待 NFR-008） | 已決（使用者 2026-12-06，暫定）→ BR-13、AC-3.6 |
| CQ-10 | 審核中文案的天數 | 不寫天數 | 已決（使用者 2026-12-06 決定 9）→ BR-14 |
| CQ-11 | 每小時 5 次專屬上限 | 移除 | 已決（使用者 2026-12-06 決定 9）→ BR-21 |
| CQ-12 | 解除停權的原因是否告知保母？（決定 5 只涵蓋退件與停權原因） | 不告知；保母通知只寫「已恢復接受新預約」，原因只記稽核 | 已決（使用者 2026-12-06 決定）→ BR-6、BR-19、AC-2.5 |
| CQ-13 | 解除停權時是否通知停權時收到通知的飼主？（baseline §2.2 只要求停權時通知） | 不通知 | 已決（使用者 2026-12-06 決定）→ BR-6、BR-19、AC-2.5 |
| CQ-14 | 撰寫者建議文案：橫幅 / 徽章（BR-14）、飼主停權通知與「同一飼主多張訂單只發一則」（BR-19）、核准 / 解除通知標題 | 採 BR-14、BR-19 與 AC 中的文案 | 已決（使用者 2026-12-06 決定，照撰寫文案採用；飼主通知文案另依 CQ-18 調整）→ BR-14、BR-19 |
| CQ-15 | 上傳頁蒐集告知文案（目的、可讀者、保存期限）與帳號註銷後證件的處理 | NFR-008 核准前上傳頁顯示「證件僅供平台實名審核使用，只有您與平台管理員可檢視」；註銷後刪除該保母所有證件實體檔、保留紀錄列 | 已決，暫定（使用者 2026-12-06 決定；NFR-008 核准後覆核文案與期限）→ BR-13、AC-1.1、AC-3.7 |
| CQ-16 | ADMIN 核准 / 退件 / 停權 / 解除是否需 `Idempotency-Key` | 不需；重送由狀態機擋下回 409 `KYC_STATE_CONFLICT`（payload `currentStatus`），前端遇 `currentStatus` 已等於目標狀態時視為完成並重新載入 | 已決（使用者 2026-12-06 決定）→ BR-23、EX-20、AC-2.6 情境 5 |
| CQ-17 | ADMIN 詳情是否顯示該保母的歷史紀錄（舊退件紀錄、原因） | 本次只顯示最新一筆與目前認證狀態；歷史另開需求 | 已決（使用者 2026-12-06 決定）→ BR-18、§4.3、AC-3.2 |
| CQ-18 | 停權通知飼主時，只有 `PENDING`（尚未報價）訂單的飼主文案為何？停權期間無法報價（PRD-006 BR-14），「既有訂單照常進行」對其不成立 | 收件範圍不變（含 `PENDING`），每位飼主一則，單一文案區分兩種訂單：「保母 {顯示名稱} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」 | 已決（使用者 2026-12-07 確認，文案改「已報價或已成立的訂單照常進行」，涵蓋 `PENDING_PAYMENT` 仍可付款，PRD-007 BR-10）→ BR-19、AC-2.4 |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-12-24 | 核准後回寫（狀態維持 Approved）：§4.4 步驟 1 入口由「保母管理（PRD-020 入口）以 `sitterId` 查詢」改為「保母管理清單（PRD-029）以 Email 搜尋，經『認證與停權』連結進入 `/admin/kyc/sitters/{sitterId}`」；§9.1 X-3 標註已由 PRD-020 改寫解除。維持 Approved 的理由：只改 ADMIN 找到保母的導覽入口（屬 PRD-029），本卡狀態機、ADMIN API、BR、AC 皆不變 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫；`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1、R2-8；PRD-029 §9.1、PRD-020 §9.2 |
| 2026-12-12 | 核准後修訂，依 PRD-014 2026-12-12（狀態維持 Approved）：AC-2.8 情境 2「Email 列狀態為重試中」改用 PRD-014 投遞狀態：退件當下為待寄送、不呼叫 Resend；C11 執行時才呼叫 Resend，回 500 後仍待寄送、嘗試次數 1（PRD-014 D4）。行為與 AC 數不變 | 核准後修訂，依 PRD-014 2026-12-12（審查第 2 輪 R2-I3） |
| 2026-12-11 | 核准後修訂，依 PRD-014 2026-12-11（狀態維持 Approved）：§9.1 X-4 類別名稱「帳號認證」統一為 `ACCOUNT_AUTH`「帳號與安全」，並註明 PRD-014 已列 KYC 保母通知為不可關閉；BR-19 與 AC 不變 | 核准後修訂，依 PRD-014 2026-12-11（§9.2、CQ-13） |
| 2026-12-10 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10：§7 錯誤碼畫面文案的定案處由「SD-FRONTEND-SPEC 錯誤碼對照表」改為「SD-TRUST §9.2」（SD-FRONTEND-SPEC 不維護全站錯誤碼對照表，只放共通碼） | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10（SD-TRUST §14 PRD-017 列） |
| 2026-12-07 | 狀態改 Approved；CQ-18 文案改「已報價或已成立的訂單照常進行」；註銷後證件於下一次每日排程刪除（最長約 1 天）維持，NFR-008 核准後覆核；BR-19「不可關閉」隨 baseline §3.6 / CQ-73 同批修訂生效 | 使用者核准 |
| 2026-12-06 | 依審查第 2 輪修正：#1 停權通知飼主文案改為區分已成立 / 待評估訂單的單一文案（BR-19、§4.4），AC-2.4 補只有 `PENDING` 訂單的飼主 O3 與報價 403 斷言（CQ-18）；#2 提交交易內條件更新 0 列 → 回滾並刪除已上傳物件回 409（§4.1 步驟 6、BR-10、EX-6），AC-1.3 情境 2 補物件斷言；#3 BR-19「不可關閉」加生效前提（baseline §3.6 CQ-73 須於本卡核准時一併修訂），§9.1 X-1 改寫，AC-2.2 / AC-2.3 註明前提；#4 證件實體檔刪除改為先刪 GCS 後同交易寫標記與 `SYSTEM` 稽核、失敗下次重試（BR-13、BR-16、EX-21），AC-3.6 拆 3 情境；建議 #5 AC-1.7 改可觀察結果；#6 AC-2.1 改 UTC 輸入與顯示字串；#7 AC-2.6 拆情境；#8 ADMIN 詳情統一以 `sitterId`（§4.3、AC-3.3）；#9 AC-2.4 改引用 PRD-008 行為；#10 `BOOKABLE` 斷言 Given 補齊（AC-2.2、AC-2.5）；#11 §9.1 X-5 擴充 TS-JOURNEY-01、TS-001（X-5a、X-5b）；#12 §7 註明錯誤文案由 SD-FRONTEND-SPEC 錯誤碼對照表定案；#13 解除原因欄位改 `unsuspendReason`。寫回使用者 2026-12-06 決定：CQ-12（解除原因不告知保母，BR-6）、CQ-13（解除不通知飼主）、CQ-14（採撰寫文案）、CQ-15（暫定告知文案、註銷後刪除證件實體檔，新增 AC-3.7）、CQ-16（ADMIN 端點不收冪等鍵，新增 BR-23、EX-20、AC-2.6 情境 5）、CQ-17（ADMIN 只看最新一筆，BR-18、AC-3.2）；新增 CQ-18（採審查建議值，待核准時確認）；PRD-020「停權凍結訂閱倒數」列為後續（§9.1 X-3）。AC 22 → 23 條（8 / 8 / 7）。狀態維持 Draft | `docs/reviews/PRD-017-sitter-kyc.review.md` 第 2 輪；使用者 2026-12-06 決定 |
| 2026-12-06 | 依範本全文重寫，逐項處理審查第 1 輪：#1 表頭改歸屬 SD-TRUST、補相依 PRD 與引用基準、§3 角色權限、§5 轉移表、BR 編號與出處、EX 錯誤碼與文案、AC 子模組、待釐清；#2 `SUSPENDED` 改為 baseline §2.2 停權（E31 `PAUSED`、403 `SUBSCRIPTION_LOCKED`），KYC 未通過只含三狀態，預約頁行為引用 PRD-005（BR-2、BR-3），刪除「預約網頁立即失效」；#3 新增 T1–T5 與不允許轉移表、409 `KYC_STATE_CONFLICT`、紀錄狀態對應；#4 移除 `isOpen`（BR-22），刪除「審核期間開啟接單」例外，改狀態橫幅；#5 退件 / 停權原因必填與長度（BR-5）；#6 不蒐集身分證字號、目視比對（BR-7）；#7 §3 權限表與判斷順序；#8 保母端端點只依 token 定位，AC-3.3 改寫；#9 提交冪等（BR-20）與 ADMIN 併發序列化（BR-11、AC-2.7）；#10 部分上傳清除（BR-10、AC-1.6）；#11 通知事件 / 收件者 / 管道與受影響飼主（BR-19）；#12 稽核（BR-16、AC-2.8）；#13 AC 全改 Given / When / Then 並寫出碼、狀態、testid、文案，預約頁斷言引用 PRD-005；#14 待審清單排序與分頁（BR-18、AC-2.1）；#15 保存期限（BR-13、AC-3.6）與告知文案（CQ-15）；#16 刪除「1-3 個工作天」；#17 移除專屬提交上限（BR-21）；#18 建議碼名 `KYC_FILE_TYPE_UNSUPPORTED` / `KYC_FILE_TOO_LARGE`、缺檔 400；#19 切 3 個子模組（8 / 8 / 6）；#20 統一「保母認證狀態（`kyc_status`）」並另列紀錄狀態。寫回 CQ-1~11 為已決；新增 CQ-12~17（Open）；跨卡衝突列 §9.1。AC 6 → 22 條。狀態維持 Draft | `docs/reviews/PRD-017-sitter-kyc.review.md` 第 1 輪；使用者 2026-12-06 決定 1–10 |
| 2026-11-22 | 「個資保護」改寫：可讀者改為本人與 ADMIN（取代「僅限管理員」）、私有 bucket、300 秒簽名網址；新增「檔案檢查（後端）」：magic bytes 判斷 JPEG / PNG、≤ 5,242,880 bytes、伺服器設定 `Content-Type` 與副檔名，不符 422（SD-TRUST 模組碼）；例外表補後端檢查、multipart 上限、BOLA、GCS 失敗；AC-5 改寫為 3 個情境，新增 AC-6，AC 5 → 6 條。狀態維持 Draft | NFR-003 核准回寫（§15 U-10、X-2），使用者 2026-11-22 同意 |
| 2026-05-09 | 建立 | — |
