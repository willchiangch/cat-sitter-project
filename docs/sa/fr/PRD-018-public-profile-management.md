# PRD-018: 保母公開檔案與標籤管理

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-05-09 |
| 歸屬 SD | SD-SUPPLY（見 `docs/sd/00-SD-PLAN.md` §0；公開檔案、敏感詞庫表歸 SD-SUPPLY） |
| 測試情境 | TS-018 |
| 相依 PRD | PRD-005（預約頁可預約判斷 §4.1，本卡的公開 / 隱藏是其輸入，對外呈現共用其判斷）；PRD-017（保母認證狀態與停權）；PRD-001（全域黑 / 白名單的設定）；PRD-012（訂閱狀態與等級）；PRD-019（我的最愛顯示保母狀態）；PRD-020（ADMIN 敏感詞後台入口）；PRD-000（帳號註銷） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（角色、`ROLE_MISMATCH`）、§1.2（公開檔案匿名可讀、該 sitter 可寫）、§2.1（黑名單 PRO+、白名單 ULTIMATE）、§2.2（訂閱逾期 / 停權 → 公開檔案設定 403 `SUBSCRIPTION_LOCKED`，CQ-19）、§3.6（稽核、版本 CQ-35、外部 I/O）、§3.7（錯誤碼、判斷順序 CQ-70、模組狀態類 409 CQ-83、`STORAGE_UNAVAILABLE`）；`docs/sa/nfr/03-SECURITY.md`（NFR-003）SEC-AZ-1、SEC-AZ-2、SEC-AZ-5.3、SEC-FILE-1、SEC-FILE-3、SEC-FILE-4.4、SEC-WEB-6、SEC-INPUT-2、SEC-INPUT-5、SEC-AUDIT-1、SEC-AUDIT-2、CQ-17、CQ-27；SD-GLOBAL-SPEC §2.7（空白與字數）；SD-ORDER E31 |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。
> 本卡範圍：保母編輯公開檔案（顯示名稱、頭像、自介、標籤、服務區域）與公開 / 隱藏設定；公開檔案的對外讀取（與預約頁共用 PRD-005 §4.1 判斷）；敏感詞規則與 ADMIN 詞庫維護（PRD-020 只提供後台入口）。
> AC 內以「情境 n」分隔的每個情境各自有完整的 Given / When / Then，TS 以「AC-x.y-情境 n」逐列對應。

---

## 1. 背景與目的

飼主透過保母的公開預約頁決定是否預約；頁首的大頭貼、名稱、服務區域與自介是建立信任的第一眼資訊（frontend-spec §A-5、§共用視圖 3）。本卡定義保母如何編輯這些資料、如何以「公開 / 隱藏」決定是否接受新預約，以及公開檔案的對外讀取規則（與 PRD-005 預約頁一致，不揭露封鎖）。另外以敏感詞庫攔截涉及獸醫法 / 特寵法的用語，降低保母踩到法規紅線的風險。

## 2. 使用者故事

- **US-1** 身為保母，我希望上傳大頭貼、設定顯示名稱與自介，讓飼主認識我。
- **US-2** 身為保母，我希望設定專長標籤與服務的縣市行政區，讓飼主快速判斷是否適合。
- **US-3** 身為保母，我希望切換「公開 / 隱藏」，在休假時不接新預約，且不影響進行中的訂單。
- **US-4** 身為保母，我希望預覽飼主看到的預約頁。
- **US-5** 身為飼主，我希望在預約頁看到保母的完整介紹；過長的介紹可以收合。
- **US-6** 身為 ADMIN，我希望維護敏感詞庫，讓含違規用語的檔案無法儲存。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 讀取保母公開檔案 | ✓（套 BR-9 判斷） | ✓（本人 → `SELF`；他人依 token 身分套判斷，與 PRD-005 E31 相同，不看角色） | ✓（依 token 身分套判斷，同 E31） | ✓（套判斷） | 無；黑名單只在保母 PRO / ULTIMATE 生效、白名單只在 ULTIMATE 生效（BR-10） |
| 讀取自己的檔案（編輯用） | ✗ 403 `ROLE_MISMATCH` | 本人（保母 profile 不存在 → 404） | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無；鎖定 / 停權仍可讀 |
| 編輯檔案、上傳頭像、切換公開 / 隱藏 | ✗ 403 `ROLE_MISMATCH` | 本人（保母 profile 不存在 → 404） | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 四級相同；訂閱逾期鎖定或 ADMIN 停權 → 403 `SUBSCRIPTION_LOCKED`（BR-7） |
| 敏感詞庫查詢 / 新增 / 刪除 | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✓ | ✗ 401 | 無 |

- 寫入端點以 token 定位本人的檔案，body 與 query 不收 `sitterId`；多送時被忽略（NFR-003 SEC-INPUT-2.3），因此不存在「改他人檔案」的路徑。
- 讀取公開檔案以路徑 `sitterId` 為操作對象（匿名白名單，NFR-003 SEC-AZ-2）；該 id 不存在、帳號已註銷、或帳號只有 OWNER profile → 404 `NOT_FOUND`。
- 錯誤判斷順序依 baseline §3.7（CQ-70）：401 → 403 `ROLE_MISMATCH` → 404 → 400 `VALIDATION_FAILED` → 模組狀態類 409（CQ-83）→ 422 業務規則（敏感詞、頭像格式 / 大小、檔案未完成）→ 403 `SUBSCRIPTION_LOCKED` → 外部呼叫 503 `STORAGE_UNAVAILABLE`。

## 4. 主流程

### 4.1 編輯檔案

1. 保母進入「設定 > 公開檔案編輯」，前端讀取自己的檔案：顯示名稱、頭像網址、自介、標籤、服務區域、公開 / 隱藏。
2. 保母填寫：顯示名稱（必填，不一定是真實姓名）、自介（多行，`autoResize`，旁註「建議 100–500 字」不擋）、標籤（自行輸入，每個一列）、服務區域（從內建縣市 → 行政區下拉選單複選）。
3. 按儲存，前端以整筆覆寫送出四個欄位（BR-5）。
4. 後端依序：欄位必填與上限（BR-1 ~ BR-4）→ 400；敏感詞（BR-13）→ 422 `PROFILE_FORBIDDEN_KEYWORD`；鎖定 / 停權（BR-7）→ 403 `SUBSCRIPTION_LOCKED`。任一不符整筆不儲存。
5. 通過後儲存：文字只去頭尾空白（SD-GLOBAL-SPEC §2.7），其餘內容原樣保存；標籤與服務區域整組取代。回 200 與儲存後的檔案。

### 4.2 頭像

1. 保母選擇圖片（前端限 JPG / PNG ≤ 2 MB），以 multipart 上傳。
2. 後端以 magic bytes 判定格式與大小（BR-6），檢查鎖定 / 停權（BR-7），通過後**先於交易**寫入公開 bucket（NFR-003 CQ-17），物件 `Content-Type` 與副檔名由伺服器決定；再於交易內更新頭像參照。交易失敗 → 刪除剛上傳的物件。
3. 已有頭像時上傳即「更換」：新頭像參照的交易提交後，刪除舊頭像物件；刪除失敗交孤兒清除排程，不影響回應（BR-20）。
4. 頭像選填；未設定時頁面顯示預設頭像。不提供「移除頭像」，只能更換（BR-20）。

### 4.3 公開 / 隱藏

1. 新保母的檔案預設「隱藏」，顯示名稱為空（BR-8）。保母端在隱藏時顯示提示「您的預約頁目前為隱藏」（`sitter-profile-hidden-hint`）。
2. 保母在編輯頁切換公開 / 隱藏（`sitter-profile-visibility-toggle`）。顯示名稱尚未儲存過時切到公開 → 422 `PROFILE_INCOMPLETE`（BR-8）。
3. 隱藏只影響新預約（PRD-005 `UNAVAILABLE`）；保母既有訂單的報價、核款、行程、日誌、變更照常（BR-11）。
4. 保母可按「預覽客戶預約畫面」開啟自己的預約頁（`SELF`，BR-9）。

### 4.4 對外讀取（預約頁頁首）

1. 公開檔案頁即預約頁頁首（BR-9）。任何人開啟保母預約網址，前端讀取公開檔案（與 E31 booking-context 同一判斷）。
2. 判斷順序：保母不存在 / 已註銷 / 帳號無 SITTER profile → 404 `NOT_FOUND`；之後依 PRD-005 §4.1 取 `bookability`：`SELF` → `NOT_VERIFIED` → `UNAVAILABLE` → `PAUSED` → `BOOKABLE`。
3. `SELF`、`PAUSED`、`BOOKABLE` → 200，回完整檔案（顯示名稱、頭像網址、自介、標籤、服務區域）與 `bookability`。
4. `NOT_VERIFIED`、`UNAVAILABLE` → 200，只回 `sitterId` 與 `bookability`，不回任何檔案內容；`UNAVAILABLE` 的三種成因（隱藏、全域黑名單、全域白名單外）回應完全相同（不含 traceId / timestamp）。提示文案與方案顯示依 PRD-005 §4.1。
5. 自介超過 SD-FRONTEND-SPEC 規定的行數時收合，顯示「顯示更多」/「隱藏內容」切換（BR-12）。

### 4.5 ADMIN 敏感詞庫

1. ADMIN 於後台「敏感詞庫管理」（入口屬 PRD-020）查詢詞庫：可關鍵字搜尋，分頁預設 20、上限 100。
2. **新增**：輸入詞，去頭尾空白後 1–20 字；正規化（BR-13）後為空 → 400；正規化後與既有詞相同 → 409 `FORBIDDEN_KEYWORD_DUPLICATE`；成功寫入並寫稽核，下一個儲存請求即生效（不快取）。
3. **刪除**：不存在 → 404；成功刪除並寫稽核。
4. 不提供「修改」：要改詞就刪除後重新新增（BR-15）。

## 5. 狀態轉移

本卡只有公開 / 隱藏設定（`PUBLIC` / `HIDDEN`），不屬 baseline 狀態機。

| # | 從 | 到 | 觸發者 | 前置條件 | 不符時錯誤碼 |
|---|----|----|-------|---------|-------------|
| V1 | （新保母） | `HIDDEN` | 系統（保母 profile 建立時） | — | — |
| V2 | `HIDDEN` | `PUBLIC` | SITTER 本人 | 顯示名稱已儲存；未鎖定、未停權 | 422 `PROFILE_INCOMPLETE`；403 `SUBSCRIPTION_LOCKED` |
| V3 | `PUBLIC` | `HIDDEN` | SITTER 本人 | 未鎖定、未停權 | 403 `SUBSCRIPTION_LOCKED` |

- 送出與目前相同的值（例：已 `PUBLIC` 再設 `PUBLIC`）→ 200，不視為錯誤。
- ADMIN 停權（PRD-017 T4）與解除停權（T5）**不改寫**本設定（BR-11）。
- 錯誤碼 `PROFILE_INCOMPLETE`、`PROFILE_FORBIDDEN_KEYWORD`、`FORBIDDEN_KEYWORD_DUPLICATE`、`AVATAR_FILE_TYPE_UNSUPPORTED`、`AVATAR_FILE_TOO_LARGE` 為建議名稱，SD-SUPPLY 錯誤碼表定案。

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 顯示名稱必填，去頭尾空白（SD-GLOBAL-SPEC §2.7）後 1–20 字（code point）；自介 0–1000 字（「建議 100–500 字」只作前端提示，不擋）；違反 → 400 `VALIDATION_FAILED`（payload `field`、`max`） | 使用者 2026-12-06 決定 8（暫定值，使用者已確認）；frontend-spec §A-5 |
| BR-2 | 標籤：保母自行輸入；每個去頭尾空白後 1–10 字；一次最多送 10 個（去重前計）；以 NFKC + 移除空白 + 英文轉小寫（不移除標點 / 符號，與 BR-13 敏感詞比對不同）後相同者視為重複，只保留第一個（CQ-15）；違反 → 400 `VALIDATION_FAILED`（payload `field=tags`、`index`）。不提供系統熱門標籤庫 | 使用者 2026-12-06 決定 8；原 PRD-018（每個 ≤ 10 字、最多 10 個） |
| BR-3 | 服務區域：每項為（縣市, 行政區），必須屬於 SD-SUPPLY 內建的台灣縣市行政區清單；最多 30 項（去重前計）；重複項合併；可為空（頁首不顯示區域）；不在清單或超過 → 400 `VALIDATION_FAILED`（payload `field=serviceAreas`）。不提供「方圓 X 公里」 | 使用者 2026-12-06 決定 8；frontend-spec §A-5（服務區域） |
| BR-4 | 文字只在輸入端去頭尾空白，其餘內容原樣儲存（不移除標點、不轉大小寫）；輸出端轉義 | NFR-003 SEC-WEB-6 |
| BR-5 | 編輯為整筆覆寫：請求須含顯示名稱、自介、標籤、服務區域四欄（標籤與區域可為空陣列），缺任一欄 → 400 `VALIDATION_FAILED`；`bio` 可為 `""` 或 `null`，去頭尾空白後為空者皆存 NULL（SD-GLOBAL-SPEC §2.7 選填欄位空白存 NULL）；`displayName`、`tags`、`serviceAreas` 為 `null` → 400 `VALIDATION_FAILED`；不接受客戶端 `version`，後寫者勝；實體 `@Version` 只作最後防線（衝突 → 409，碼由 SD-SUPPLY 定）。頭像與公開 / 隱藏各有獨立操作，不在整筆覆寫內 | baseline §3.6、CQ-35；NFR-003 SEC-INPUT-2.3；doc-conventions（不處理同一使用者多裝置自我併發）；使用者 2026-12-06（採審查第 1 輪 #12 建議值） |
| BR-6 | 頭像：後端以 magic bytes 判定，白名單 JPEG、PNG，不採信客戶端 `Content-Type` 與檔名；物件 `Content-Type` 與物件鍵副檔名由伺服器依判定格式設定；≤ 2,097,152 bytes；不符 → 422 `AVATAR_FILE_TYPE_UNSUPPORTED` / `AVATAR_FILE_TOO_LARGE`，不留 GCS 物件、頭像不變；multipart 單檔 > 20 MB 或請求 > 21 MB → 400 `VALIDATION_FAILED`；物件寫入公開 bucket（唯一的公開檔案類型）；GCS 失敗 → 503 `STORAGE_UNAVAILABLE`、頭像不變 | NFR-003 SEC-FILE-1、SEC-FILE-3、SEC-FILE-4.4、CQ-17；原 PRD-018（JPG / PNG ≤ 2 MB）；使用者 2026-12-06（採審查第 1 輪 #10 建議值） |
| BR-7 | 保母訂閱逾期鎖定或被 ADMIN 停權（PRD-017 `SUSPENDED`）時，編輯檔案、上傳頭像、切換公開 / 隱藏（含切到隱藏）一律 403 `SUBSCRIPTION_LOCKED`（判斷順序第 13 步），資料不變；讀取自己的檔案照常。KYC `UNVERIFIED` / `PENDING_REVIEW` / `REJECTED` 不影響編輯 | baseline §2.2（字面：公開檔案設定一律 403）；NFR-003 SEC-AZ-5.3；使用者 2026-12-06 決定 1、10 |
| BR-8 | 新保母的公開 / 隱藏預設為隱藏；顯示名稱尚未儲存過（為空）時切到公開 → 422 `PROFILE_INCOMPLETE`（payload `field=displayName`），保母須先儲存檔案再自行切換 | 使用者 2026-12-06 決定 10（採審查第 1 輪 CQ-8 建議值：首次儲存檔案後由保母自行切換公開） |
| BR-9 | 公開檔案頁即預約頁頁首；公開檔案讀取與 SD-ORDER E31 共用 PRD-005 §4.1 的判斷與順序（`SELF` → `NOT_VERIFIED` → `UNAVAILABLE` → `PAUSED` → `BOOKABLE`），同一檢視者、同一時刻兩者的 `bookability` 必須相同。`SELF` / `PAUSED` / `BOOKABLE` 回完整檔案；`NOT_VERIFIED` / `UNAVAILABLE` 不回任何檔案內容（顯示名稱、頭像、自介、標籤、區域皆不回）；`UNAVAILABLE` 三種成因回應完全相同。不存在 / 已註銷 → 404 `NOT_FOUND`，先於 `SELF`。回應不含 `isOpen`、`gated`，不再以「保母休息中」代替顯示名稱。**例外（只限保母清單）**：PRD-019 保母清單卡片對四種 `bookability`（含 `NOT_VERIFIED`、`UNAVAILABLE`）都回顯示名稱（DN-1）與頭像；自介、標籤、服務區域仍不回；已註銷保母不回名稱與頭像（PRD-019 BR-7、BR-10）。已知取捨（使用者接受）：取得隱藏保母 `sitterId` 的飼主可從保母清單讀到其顯示名稱與頭像；本例外不改變公開檔案讀取與 E31 的回應 | PRD-005 §4.1、BR-7、BR-11、EX-5、EX-15（Approved）；使用者 2026-12-06 決定 2、3；PRD-000 AC-8（註銷 404）；例外：PRD-019 BR-7、BR-10、CQ-3、CQ-8（使用者 2026-12-24 決定，PRD-019 2026-12-24 核准） |
| BR-10 | 隱藏、全域黑名單（保母當下 PRO / ULTIMATE 才生效）、全域白名單外（保母當下 ULTIMATE 才生效，匿名也算不在名單內）一律對外呈現 `UNAVAILABLE`，文案「保母目前不開放預約」，不揭露是否被封鎖；等級以當下訂閱即時查詢 | PRD-005 BR-6、BR-7、EX-5；baseline §2.1、§2.2；使用者 2026-12-06 決定 1 |
| BR-11 | 隱藏只擋新預約，不影響保母既有訂單的報價、核款、行程、日誌與變更；停權與解除停權不改寫公開 / 隱藏設定 | baseline CQ-19（只擋新生意的範圍）；使用者 2026-12-06 決定 1；PRD-017 BR-4 |
| BR-12 | 預約頁的保母自介過長時以 Text Clamp 收合，「顯示更多」/「隱藏內容」切換；收合 5 行、切換鈕 testid 為 `{testid}-toggle`（SD-FRONTEND-SPEC §2.10，2026-12-10 補，X-7 已解決） | frontend-spec 全域規範 5、§共用視圖 3 |
| BR-13 | 敏感詞比對：對輸入與詞庫做同一正規化 —— Unicode NFKC → 移除所有空白字元（SD-GLOBAL-SPEC §2.7 定義）、Unicode 標點 / 符號、格式字元（Cf，如零寬空白）與組合用字元（Mn，如變體選擇符）→ 英文轉小寫；正規化後為空的詞庫詞不參與比對 —— 後做子字串比對；正規化結果只用於比對，不改寫儲存值。檢查欄位：顯示名稱、自介、每個標籤；服務區域來自選單不檢查。命中 → 422 `PROFILE_FORBIDDEN_KEYWORD`（payload `field`、標籤另帶 `index`、`keyword` = 詞庫中的原詞），整筆不儲存；多詞命中時回哪一個由 SD-SUPPLY 定（只回一個）。畫面在該欄位顯示「內容含有禁止輸入之文字：{keyword}」。子字串比對、不做語意判斷，誤判（例：詞庫「住宿」擋下「不提供住宿」）接受 | 使用者 2026-12-06 決定 7；原 PRD-018（命中提示命中字） |
| BR-14 | 敏感詞不追溯：新增詞後既有檔案不下架、不改寫；保母下一次儲存時四個文字欄全部重驗（含未改動的欄位），命中即擋 | 使用者 2026-12-06 決定 7 |
| BR-15 | 敏感詞庫規則與 ADMIN API 由本卡定義、詞庫表歸 SD-SUPPLY；PRD-020 只提供後台入口並引用本卡。新增：去頭尾空白後 1–20 字，正規化後為空 → 400 `VALIDATION_FAILED`，正規化後與既有詞相同 → 409 `FORBIDDEN_KEYWORD_DUPLICATE`；刪除：不存在 → 404；查詢：關鍵字搜尋，`size` 預設 20、上限 100，超過 → 400；不提供修改（刪除後新增）。新增 / 刪除後下一個儲存請求即生效，不快取 | 使用者 2026-12-06 決定 7（含採審查第 1 輪 #7 建議值）；NFR-003 SEC-INPUT-5、CQ-27 |
| BR-16 | 稽核：敏感詞新增、刪除各寫一筆（操作者、時間 UTC、動作碼、詞 id、詞），與異動同交易（`MANDATORY`），append-only；主交易回滾 → 稽核 0 列。檔案編輯、頭像更換、公開 / 隱藏切換是否屬 SEC-AUDIT-2「個資修改」而需稽核，見 CQ-16（未決前 SD 不得自行決定） | NFR-003 SEC-AUDIT-1、SEC-AUDIT-2（設定異動）；審查第 2 輪 #8 |
| BR-17 | 頭像屬公開資料：保母轉隱藏或被判 `UNAVAILABLE` 後，已知頭像網址仍可匿名讀取，接受；隱藏不刪除、不改名頭像物件 | NFR-003 CQ-17；使用者 2026-12-06（採審查第 1 輪 #19 建議值） |
| BR-18 | 移除「開放預約」開關（`isOpen`）：保母是否接受新預約只由本卡公開 / 隱藏決定；公開檔案回應不帶 `isOpen`，預約按鈕狀態只看 `bookability` | 使用者 2026-12-06 決定 2 |
| BR-19 | 對外（含 PRD-019 保母清單）可見的保母狀態只有對該檢視者的 `bookability` 結果；`UNAVAILABLE` 一律顯示「不開放預約」，不區分隱藏或封鎖。保母清單卡片顯示名稱與頭像的例外見 BR-9，該例外不揭露 `UNAVAILABLE` 成因（三種成因的卡片欄位與文案相同，PRD-019 BR-5） | PRD-005 EX-5；使用者 2026-12-06（採審查第 1 輪 #20 建議值）；PRD-019 BR-5、BR-8（2026-12-24 核准） |
| BR-20 | 更換頭像：新頭像物件上傳且頭像參照更新的交易提交後，刪除舊頭像物件；刪除失敗不影響回應（200），交 baseline §3.6 孤兒清除排程。不提供「移除頭像」（回到預設頭像），只能以新圖更換；鎖定 / 停權時更換同樣 403（BR-7） | 使用者 2026-12-06 決定（CQ-13）；baseline §3.6 外部 I/O、孤兒清除 |

## 7. 例外處理

> 「使用者看到」欄為建議文案；錯誤碼對應的畫面文案由 SD-SUPPLY §9.5 定案（模組錯誤碼文案由各模組 SD §9 定義，SD-FRONTEND-SPEC §2.11 只放共通碼；2026-12-10 核准後小修）。CQ-14 所列文案已由使用者 2026-12-06 決定採用。

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫寫入 / 讀自己檔案 / 敏感詞端點 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | OWNER / ADMIN 呼叫保母編輯端點；SITTER / OWNER 呼叫敏感詞端點 | 拒絕，不改資料 | 403 `ROLE_MISMATCH` | 「請切換至保母身分」/「無權限」 |
| EX-3 | 改他人檔案（BOLA） | 不適用：寫入端點只依 token 定位本人，body / query 的 `sitterId` 被忽略（§3） | — | — |
| EX-4 | token 為 SITTER 但保母 profile 不存在 | 拒絕，不自動建立 | 404 `NOT_FOUND` | 「找不到保母資料」 |
| EX-5 | 讀取不存在、已註銷或只有 OWNER profile 的帳號的公開檔案 | 拒絕 | 404 `NOT_FOUND` | 「找不到此保母」 |
| EX-6 | 欄位超過上限、缺欄位、區域不在清單、標籤超過 10 個 | 整筆不儲存 | 400 `VALIDATION_FAILED`（payload `field`） | 欄位旁錯誤訊息 |
| EX-7 | 文字含敏感詞 | 整筆不儲存 | 422 `PROFILE_FORBIDDEN_KEYWORD`（payload `field`、`keyword`） | 「內容含有禁止輸入之文字：{keyword}」 |
| EX-8 | 訂閱逾期鎖定或 ADMIN 停權時編輯、上傳頭像、切換公開 / 隱藏（SaaS 方案不足的一種） | 拒絕，資料不變 | 403 `SUBSCRIPTION_LOCKED` | 「帳號目前無法變更公開檔案」 |
| EX-9 | 顯示名稱未設定就切公開 | 拒絕 | 422 `PROFILE_INCOMPLETE` | 「請先填寫顯示名稱並儲存」 |
| EX-10 | 頭像非 JPEG / PNG（含 HTML、SVG 偽裝）或 > 2,097,152 bytes | 不留物件、頭像不變 | 422 `AVATAR_FILE_TYPE_UNSUPPORTED` / `AVATAR_FILE_TOO_LARGE` | 「僅支援 JPG / PNG」/「圖片不可超過 2 MB」 |
| EX-11 | 頭像 multipart > 20 MB / 21 MB | 拒絕 | 400 `VALIDATION_FAILED` | 「圖片不可超過 2 MB」 |
| EX-12 | 頭像上傳 GCS 失敗，或上傳後交易失敗 | 頭像不變；交易失敗時刪除剛上傳的物件（失敗交孤兒清除） | 503 `STORAGE_UNAVAILABLE` / 500 `INTERNAL_ERROR` | 「檔案服務暫時無法使用，請稍後再試」 |
| EX-13 | 樂觀鎖 / 畫面過期 | 不適用畫面過期檢查：只有本人可寫，ADMIN 不改檔案；同人多裝置依已定案決策不處理，後寫者勝；`@Version` 衝突（最後防線）回 409 | 409（碼由 SD-SUPPLY 定） | 「資料已變更，請重新載入」 |
| EX-14 | 重複送出 | 不適用冪等鍵：整筆覆寫與切換的重送結果相同；頭像重送視為再次更換，產生同內容的新物件，前一個物件依 BR-20 刪除，最終只留一個頭像物件 | 200 | 正常 |
| EX-15 | 狀態不允許的轉移 | 不適用：公開 / 隱藏任一方向皆可（鎖定見 EX-8，未完成見 EX-9）；設成相同值回 200 | — | — |
| EX-16 | ADMIN 新增的詞正規化後與既有詞相同 | 拒絕，不新增 | 409 `FORBIDDEN_KEYWORD_DUPLICATE` | 「此敏感詞已存在」 |
| EX-17 | ADMIN 刪除不存在的詞 | 拒絕 | 404 `NOT_FOUND` | 「找不到此敏感詞」 |
| EX-18 | ADMIN 新增詞為空白、正規化後為空、> 20 字；查詢 `size` > 100 | 拒絕 | 400 `VALIDATION_FAILED` | 欄位旁錯誤訊息 |
| EX-19 | Resend 失敗 | 不適用：本卡不發通知 | — | — |

## 8. 驗收標準（AC）

### 子模組 1：檔案編輯

- [ ] **AC-1.1 (整筆覆寫)**：情境 1：Given 保母已有標籤「老貓照護」「餵藥」與區域（臺北市, 大安區），When 送出顯示名稱「 小明保母 」、自介「你好，我是小明。」、標籤 [「怕生貓」]、區域 [（新北市, 板橋區）]，Then 200，重新讀取顯示名稱為「小明保母」（只去頭尾空白）、自介原樣、標籤只剩「怕生貓」、區域只剩（新北市, 板橋區）。情境 2：Given 同上，When 請求缺 `serviceAreas` 欄位，或 `displayName` / `tags` / `serviceAreas` 任一為 `null`，Then 400 `VALIDATION_FAILED`（`field` 為該欄位），資料不變。情境 3：Given 保母自介非空，When `bio` 送 `null` 或 `""`（其他欄合法），Then 200，自介儲存為 NULL、公開檔案不顯示自介。情境 4：Given 保母 S1、S2，When S1 的 body 多帶 S2 的 `sitterId`，Then 200，只改到 S1 的檔案，S2 不變。對應：BR-4、BR-5、§3
- [ ] **AC-1.2 (欄位上限)**：情境 1：When 顯示名稱空白或 21 字，Then 400（`field=displayName`）；20 字 → 200。情境 2：When 自介 1001 字，Then 400（`field=bio`）；1000 字 → 200。情境 3：When 任一標籤 11 字或送 11 個標籤，Then 400（`field=tags`）；10 個各 10 字 → 200。情境 4：When 標籤 [「老貓照護」, 「老貓 照護」]，Then 200，儲存後只有「老貓照護」1 個。When 標籤 [「🐱」, 「🐶」, 「C++」, 「C」]，Then 200，儲存後 4 個都保留（去重不移除標點 / 符號，CQ-15）。情境 5：When 區域含（臺北市, 不存在區）或送 31 項，Then 400（`field=serviceAreas`）；30 項或空陣列 → 200；When 送 [（臺北市, 大安區）, （臺北市, 大安區）]，Then 200，儲存後只剩 1 項。對應：BR-1、BR-2、BR-3、EX-6
- [ ] **AC-1.3 (頭像檢查)**：情境 1：When 上傳 2,097,152 bytes 的 JPEG，Then 200，物件位於公開 bucket、`Content-Type=image/jpeg`；When 2,097,153 bytes，Then 422 `AVATAR_FILE_TOO_LARGE`、頭像不變。情境 2：When 內容為 HTML、宣告 `image/jpeg`、檔名 `a.jpg`，Then 422 `AVATAR_FILE_TYPE_UNSUPPORTED`，無新 GCS 物件。情境 3：When PNG 內容宣告 `image/jpeg`，Then 200，物件 `Content-Type=image/png`、副檔名 `.png`。情境 4：When 單檔 20 MB + 1 byte，Then 400 `VALIDATION_FAILED`。對應：BR-6、EX-10、EX-11
- [ ] **AC-1.4 (頭像 GCS 失敗)**：Given 注入 GCS 上傳失敗，When 上傳合法 JPEG，Then 503 `STORAGE_UNAVAILABLE`，頭像參照不變；Given 注入「上傳後交易失敗」，Then 500 `INTERNAL_ERROR`、頭像不變、剛上傳的物件已刪除（或孤兒清除後不存在）。對應：BR-6、EX-12
- [ ] **AC-1.5 (鎖定 / 停權)**：情境 1：Given 保母訂閱已逾期鎖定、檔案為公開，When 編輯檔案、上傳頭像、切換為隱藏，Then 三者皆 403 `SUBSCRIPTION_LOCKED`，資料與公開設定不變；When 讀取自己的檔案，Then 200。情境 2：Given 保母被 ADMIN 停權（PRD-017 `SUSPENDED`），Then 結果同情境 1。情境 3：Given 保母 KYC `PENDING_REVIEW`，When 編輯檔案，Then 200。對應：BR-7、EX-8
- [ ] **AC-1.6 (權限)**：When 以 OWNER 或 ADMIN token 呼叫編輯、上傳頭像、切換、讀自己檔案，Then 403 `ROLE_MISMATCH`；When 無 token，Then 401 `UNAUTHENTICATED`；Given token 為 SITTER 但無保母 profile，Then 404 `NOT_FOUND`，資料庫未新增 profile。對應：§3、EX-1、EX-2、EX-4
- [ ] **AC-1.7 (預設隱藏與切換)**：情境 1：Given 剛建立的保母 profile，Then 公開設定為隱藏、保母端顯示 `sitter-profile-hidden-hint`「您的預約頁目前為隱藏」；When 未儲存顯示名稱就切公開，Then 422 `PROFILE_INCOMPLETE`（`field=displayName`）。情境 2：Given 已儲存顯示名稱且 KYC `VERIFIED`、FREE、訂閱有效、本月 0 張 `CONFIRMED`、無全域白名單，When 切公開，Then 200，匿名讀公開檔案 `bookability=BOOKABLE`；When 再切隱藏，Then 200、`bookability=UNAVAILABLE`。情境 3：Given 隱藏中的保母有一張 `PENDING` 訂單，When 保母依 PRD-006 對該訂單報價（其他前置條件皆符合），Then 回 PRD-006 的報價成功回應、訂單轉 `PENDING_PAYMENT`，不因隱藏回任何 403。對應：V1–V3、BR-8、BR-11、EX-9
- [ ] **AC-1.8 (更換頭像)**：情境 1：Given 保母已有頭像物件 A1，When 上傳合法 PNG，Then 200，頭像參照指向新物件 A2、公開檔案回 A2 網址；A1 已不存在（或於孤兒清除排程執行後不存在）；該保母頭像前綴下只剩 A2。情境 2：Given 同上且注入「刪除 A1 失敗」，When 上傳合法 JPEG，Then 仍 200、頭像參照指向新物件；孤兒清除排程執行後 A1 不存在。（「不提供移除頭像」由 SD-SUPPLY 審查核對 API 清單，見 §9.1 X-8。）對應：BR-20、EX-14

### 子模組 2：對外呈現

- [ ] **AC-2.1 (完整檔案：BOOKABLE 與 PAUSED)**：情境 1：Given 保母 `VERIFIED`、公開、FREE、訂閱有效、本月 0 張 `CONFIRMED`、無全域白名單，When 匿名讀取公開檔案，Then 200、`bookability=BOOKABLE`，含顯示名稱、頭像網址、自介、標籤、服務區域，回應不含 `isOpen`、`gated` 欄位。情境 2：Given 同一保母被 ADMIN 停權（設定仍公開），When 匿名讀取，Then 200、`bookability=PAUSED`、回完整檔案；預約頁畫面依 PRD-005 AC-1.6 情境 3（方案可見、送出停用、「保母目前暫停接受新預約」）。對應：BR-9、BR-18
- [ ] **AC-2.2 (NOT_VERIFIED 不回內容)**：Given 保母 KYC `PENDING_REVIEW`、公開、已設定顯示名稱與自介，When 匿名讀取，Then 200、`bookability=NOT_VERIFIED`，回應不含顯示名稱、頭像、自介、標籤、服務區域，也不含「保母休息中」字樣；預約頁文案依 PRD-005 AC-1.2。對應：BR-9
- [ ] **AC-2.3 (UNAVAILABLE 三成因相同)**：情境 1：Given 保母 A 為 `VERIFIED`、隱藏，When 飼主 Y 讀取，Then 200、`bookability=UNAVAILABLE`、不含檔案內容。情境 2：Given PRO 保母 B 公開、全域黑名單含飼主 X，When X 讀取，Then 回應欄位與值（`sitterId` 除外）與情境 1 完全相同。情境 3：Given ULTIMATE 保母 C 設全域白名單 = 飼主 X，When 匿名讀取，Then 同情境 1。情境 4：Given B 降為 BASIC（訂閱有效、本月 0 張 `CONFIRMED`、`VERIFIED`、公開），When X 讀取，Then `bookability=BOOKABLE`、回完整檔案。對應：BR-9、BR-10、EX-5（PRD-005）
- [ ] **AC-2.4 (本人預覽)**：Given 保母本人的檔案為隱藏、KYC `PENDING_REVIEW`、訂閱已鎖定，When 本人（不論 `currentRole`）讀取自己的公開檔案，Then 200、`bookability=SELF`、回完整檔案；按「預覽客戶預約畫面」開啟的預約頁顯示「這是您自己的預約頁，無法預約」。對應：BR-9
- [ ] **AC-2.5 (404)**：When 讀取不存在的 `sitterId`、已註銷保母的 `sitterId`、只有 OWNER profile 的帳號 id，Then 皆 404 `NOT_FOUND`。對應：BR-9、EX-5
- [ ] **AC-2.6 (與 E31 一致)**：Given 五組資料分別使呼叫者得到 `SELF`、`NOT_VERIFIED`、`UNAVAILABLE`、`PAUSED`、`BOOKABLE`，When 同一呼叫者在同一時刻分別呼叫公開檔案與 E31 booking-context，Then 兩者 `bookability` 相同。對應：BR-9
- [ ] **AC-2.7 (自介收合)**：Given 保母自介超過 SD-FRONTEND-SPEC 規定的收合行數，When 飼主開啟預約頁，Then 自介收合並顯示「顯示更多」；點擊後完整展開並顯示「隱藏內容」；未超過行數時不顯示切換。對應：BR-12

### 子模組 3：敏感詞

- [ ] **AC-3.1 (正規化防繞過)**：Given 詞庫含「皮下」「inject」，When 自介分別為「可以做皮 下注射」「皮-下」「ＩＮＪＥＣＴ」，Then 各回 422 `PROFILE_FORBIDDEN_KEYWORD`（`field=bio`，`keyword` 分別為「皮下」「皮下」「inject」），檔案所有欄位不變；畫面該欄位顯示「內容含有禁止輸入之文字：皮下」。對應：BR-13、EX-7
- [ ] **AC-3.2 (檢查欄位與不改寫內容)**：When 顯示名稱含「皮下」，Then 422（`field=displayName`）；When 第 3 個標籤為「皮下護理」，Then 422（`field=tags`、`index=2`）；When 只有服務區域（來自選單）而文字欄皆無命中，Then 200；When 自介「Hello，World！」不含敏感詞，Then 200 且儲存值仍為「Hello，World！」（未被正規化）。對應：BR-4、BR-13
- [ ] **AC-3.3 (子字串誤判接受)**：Given 詞庫含「住宿」，When 自介為「不提供住宿服務」，Then 422 `PROFILE_FORBIDDEN_KEYWORD`（`keyword=住宿`）。對應：BR-13
- [ ] **AC-3.4 (不追溯、全欄位重驗)**：Given 保母自介已含「注射」且已儲存，When ADMIN 新增「注射」，Then 該保母公開檔案仍顯示原自介；When 保母只修改顯示名稱並儲存（自介未改），Then 422（`field=bio`、`keyword=注射`），顯示名稱未更新。對應：BR-14
- [ ] **AC-3.5 (ADMIN 新增)**：When ADMIN 新增「 注射 」，Then 201，詞為「注射」，稽核 1 列；緊接著保母儲存含「注射」的自介 → 422。When 新增空白、「 - - 」（正規化後為空）或 21 字，Then 400 `VALIDATION_FAILED`。Given 已有「皮下」，When 新增「皮 下」或「皮-下」，Then 409 `FORBIDDEN_KEYWORD_DUPLICATE`，詞庫不變。對應：BR-15、BR-16、EX-16、EX-18
- [ ] **AC-3.6 (ADMIN 刪除與查詢)**：When ADMIN 刪除既有詞，Then 成功、稽核 1 列，保母下一次儲存含該詞的內容 → 200；When 刪除不存在的 id，Then 404 `NOT_FOUND`；When 以「皮」搜尋，Then 只回含「皮」的詞；When `size=101`，Then 400 `VALIDATION_FAILED`。（「不提供修改」不以 HTTP 斷言驗收，改由 SD-SUPPLY 審查核對 API 清單不含敏感詞 PUT / PATCH，見 §9.1 X-8。）對應：BR-15、EX-17、EX-18
- [ ] **AC-3.7 (敏感詞端點權限)**：When 以 SITTER 或 OWNER token 呼叫查詢 / 新增 / 刪除，Then 403 `ROLE_MISMATCH`；When 無 token，Then 401 `UNAUTHENTICATED`。對應：§3、EX-1、EX-2
- [ ] **AC-3.8 (稽核同交易)**：Given 注入「新增敏感詞交易於寫稽核後失敗」，When ADMIN 新增，Then 500，詞庫無此詞、稽核 0 列。對應：BR-16

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 保母公開檔案（顯示名稱、頭像物件鍵、自介、公開 / 隱藏，預設隱藏）；保母標籤（保母、文字、順序）；服務區域（保母、縣市、行政區，值來自內建清單）；敏感詞庫（詞、建立者、建立時間）；敏感詞稽核。全部歸 SD-SUPPLY。移除 `isOpen` 欄位與相關回應欄位 |
| 畫面 | 保母「設定 > 公開檔案編輯」（顯示名稱、頭像、自介、標籤、服務區域、公開 / 隱藏切換、隱藏提示、預覽客戶預約畫面）；預約頁頁首（PRD-005 頁面，本卡定義內容與自介收合）；ADMIN「敏感詞庫管理」（入口屬 PRD-020） |
| API | 保母：讀自己檔案、整筆覆寫、上傳 / 更換頭像、切換公開 / 隱藏（皆無 `sitterId` 參數；無「移除頭像」）。公開：依 `sitterId` 讀公開檔案（匿名可，與 E31 同判斷）。ADMIN：敏感詞查詢、新增、刪除（無 PUT / PATCH 修改端點） |
| 對外介面 | 提供 SD-ORDER E31「公開 / 隱藏」查詢；讀取 SD-TRUST 認證狀態、SD-BILLING 等級與鎖定、SD-IDENTITY 門禁名單 |
| 通知 | 無 |
| 排程 | 無專屬排程（更換頭像時舊物件刪除失敗、上傳後交易失敗的頭像孤兒檔，沿用 baseline §3.6 孤兒清除排程） |

### 9.1 跨卡衝突與後續（本卡不改他卡，待各卡修訂時處理）

| # | 文件 | 衝突 / 待辦 | 依本卡應改為 |
|---|------|-----------|-------------|
| X-1 | PRD-019（Draft）BR、AC-3 | 我的最愛顯示「休息中 / 隱藏中」灰色標示，會揭露隱藏與黑名單的差異 | 依 BR-19：只顯示對該飼主的 `bookability`，`UNAVAILABLE` 一律「不開放預約」。**已解除（2026-12-24）**：PRD-019 改寫後 BR-5 / BR-8 改用 `bookability` 四值，刪除「休息中 / 隱藏中」，2026-12-24 核准；卡片名稱與頭像例外回寫於 BR-9 |
| X-2 | PRD-020（Draft）D、C.4 | 敏感詞 CRUD（含編輯）重複定義；「強制隱藏（PRD-018）」 | 只留後台入口並引用本卡 BR-15（無編輯）；ADMIN 強制隱藏本次不做，若要做須為與保母設定分開的 ADMIN 旗標，另立需求。**已解除（2026-12-24）**：PRD-020 改寫後 §4.1 只留敏感詞入口、BR-18 不做強制隱藏，2026-12-24 核准 |
| X-3 | PRD-001（Draft）「接單資格卡控」、「全域封鎖」 | 只寫 `VERIFIED` 才顯示、黑名單不依等級；等級名 Premium | 引用 PRD-005 / 本卡 BR-9、BR-10；等級名改 ULTIMATE |
| X-4 | PRD-017 | 停權後公開檔案轉 Hidden（舊稿） | 已於 PRD-017 2026-12-06 改寫：停權不改寫公開設定（PRD-017 BR-4） |
| X-5 | TS-JOURNEY-05 測試 1 步驟 2、測試 2 步驟 1–3 與前置依賴備註；TS-JOURNEY-01 步驟 6、Then 敘述與備註「雙重卡控獨立驗證」；TS-001 | 斷言 `gated=true` / `gated=false`、`displayName="保母休息中"`、`isOpen`；以 `PUT /api/sitter/kyc/open` 開啟接單當前置 | 未認證 → `NOT_VERIFIED` 不回內容；停權 → `PAUSED` 回完整檔案；已認證且公開 → `BOOKABLE` 回完整檔案；刪除 `PUT /api/sitter/kyc/open` 步驟與 `isOpen` 斷言，前置改為設定公開（同 PRD-017 §9.1 X-5、X-5a、X-5b） |
| X-6 | TS-018 | 依舊 AC-1 ~ AC-7；斷言「保母休息中」、`isVisible` | 本卡核准後依 AC-1.1 ~ AC-3.8 重寫 |
| X-7 | SD-FRONTEND-SPEC | 無 Text Clamp 規則（收合行數、「顯示更多」/「隱藏內容」testid），BR-12 / AC-2.7 的 Given 無法定值 | SD-FRONTEND-SPEC 補 Text Clamp 共用規則：收合行數（撰寫者建議 5 行，由 SD 定案）、切換按鈕 testid、未超過行數不顯示切換；補齊前 TS 不得自訂行數；**已解決（2026-12-10，SD-FRONTEND-SPEC §2.10：5 行、`{testid}-toggle`）**|
| X-8 | SD-SUPPLY（SD 審查核對項） | PRD 不以 HTTP 斷言驗收「不存在的端點」 | SD-SUPPLY API 清單不得含敏感詞 PUT / PATCH（BR-15）與「移除頭像」（BR-20）端點；`/sd-review` 時逐項核對 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 公開檔案頁與預約頁是否同一頁、由誰判斷 | 同一頁；共用 PRD-005 §4.1；`NOT_VERIFIED` / `UNAVAILABLE` 不回內容，`SELF` / `PAUSED` / `BOOKABLE` 回完整檔案 | 已決（使用者 2026-12-06 決定 3）→ BR-9、子模組 2 |
| CQ-2 | 敏感詞命中是否顯示命中的詞 | 顯示：422 `PROFILE_FORBIDDEN_KEYWORD`，payload `field`、`keyword` | 已決（使用者 2026-12-06 決定 7）→ BR-13、AC-3.1 |
| CQ-3 | 敏感詞正規化方式 | NFKC → 移除所有空白與標點 / 符號 → 不分大小寫，子字串比對；只用於比對 | 已決（使用者 2026-12-06 決定 7）→ BR-13、AC-3.1、AC-3.2 |
| CQ-4 | 新增敏感詞後既有檔案 | 不追溯；下次儲存全欄位重驗 | 已決（使用者 2026-12-06 決定 7）→ BR-14、AC-3.4 |
| CQ-5 | 欄位上限 | 顯示名稱 1–20、自介 0–1000、標籤每個 1–10 最多 10 個 | 已決（使用者 2026-12-06 決定 8，暫定值已確認）→ BR-1、BR-2、AC-1.2 |
| CQ-6 | 熱門標籤庫 | 不做 | 已決（使用者 2026-12-06 決定 8）→ BR-2 |
| CQ-7 | 服務區域來源、上限、方圓距離 | 內建清單、最多 30、可為空；不做距離 | 已決（使用者 2026-12-06 決定 8）→ BR-3、AC-1.2 |
| CQ-8 | 新保母預設公開狀態 | 隱藏；儲存檔案後自行切公開 | 已決（使用者 2026-12-06 決定 10）→ BR-8、AC-1.7 |
| CQ-9 | 鎖定 / 停權期間能否切到隱藏 | 依 baseline 字面一律 403 | 已決（使用者 2026-12-06 決定 10）→ BR-7、AC-1.5 |
| CQ-10 | 敏感詞子流程保留與歸屬 | 保留；規則與 API 歸本卡，表歸 SD-SUPPLY，PRD-020 只留入口 | 已決（使用者 2026-12-06 決定 7）→ BR-15、§9.1 X-2 |
| CQ-11 | `isOpen` 是否保留 | 移除 | 已決（使用者 2026-12-06 決定 2）→ BR-18 |
| CQ-12 | 敏感詞「修改」功能 | 不做，刪除後新增 | 已決（使用者 2026-12-06 決定 7）→ BR-15、AC-3.6 |
| CQ-13 | 更換頭像時舊物件如何處理？可否移除頭像回到預設？ | 新頭像交易提交後刪除舊物件，刪除失敗交孤兒清除；不提供「移除頭像」，只能更換 | 已決（使用者 2026-12-06 決定）→ BR-20、§4.2、EX-14、AC-1.8 |
| CQ-14 | 撰寫者建議文案：隱藏提示「您的預約頁目前為隱藏」、鎖定時「帳號目前無法變更公開檔案」、`PROFILE_INCOMPLETE`「請先填寫顯示名稱並儲存」、敏感詞重複「此敏感詞已存在」 | 採 §4、§7 所列文案 | 已決（使用者 2026-12-06 決定，照撰寫文案採用）→ §4.3、§7、AC-1.7 |
| CQ-15 | 標籤去重是否沿用敏感詞的強正規化（BR-13，移除所有標點 / 符號）？會讓純 emoji 標籤（「🐱」「🐶」）正規化後皆為空而互相視為重複、「C++」與「C」合併 | 去重只用 NFKC + 移除空白 + 英文轉小寫（不移除標點 / 符號）；敏感詞比對維持 BR-13。AC-1.2 情境 4 兩種答案結果相同；採建議值時另補 emoji 標籤不被合併的斷言 | 已決（使用者 2026-12-07 決定，採建議值；BR-2 去重改為 NFKC + 移除空白 + 英文轉小寫，不移除標點 / 符號；敏感詞比對維持 BR-13） |
| CQ-16 | 保母檔案編輯（顯示名稱、自介、標籤、區域）、頭像更換、公開 / 隱藏切換是否寫稽核？NFR-003 SEC-AUDIT-2 覆蓋「個資修改」，本卡未表態 | 不寫稽核：公開檔案是保母自願公開的展示資料，非帳號個資（帳號個資修改屬 PRD-000）；公開 / 隱藏不屬身分 / 權限類 | 已決（使用者 2026-12-07 決定，採建議值：不寫稽核） |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | 核准後回寫，狀態 Approved → In Review（BR-9 新增對外回應欄位的例外，屬規格內容變更）：BR-9 補「保母清單卡片四種 `bookability` 皆回顯示名稱與頭像，自介 / 標籤 / 區域仍不回，已註銷除外」與使用者接受的取捨；BR-19「我的最愛」改「保母清單」並註明例外不揭露 `UNAVAILABLE` 成因；§9.1 X-1、X-2 標註已解除。AC 數不變 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫；`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1、R2-4；PRD-019 §9.2、PRD-020 §9.2 |
| 2026-12-10 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10：§7 錯誤碼畫面文案的定案處由「SD-FRONTEND-SPEC 錯誤碼對照表」改為「SD-SUPPLY §9.5」（SD-FRONTEND-SPEC 不維護全站錯誤碼對照表，只放共通碼） | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10（SD-SUPPLY R-5(3)） |
| 2026-12-07 | 核准後小修（狀態維持 Approved）：BR-13 正規化補移除 Cf 與 Mn、正規化後為空的詞不參與比對；§3 SITTER / ADMIN 讀他人公開檔案改為依 token 身分套判斷（同 E31） | 使用者 2026-12-07 決定（SD-SUPPLY 審查第 1 輪） |
| 2026-12-07 | 核准後小修（狀態維持 Approved）：AC-1.2 情境 4 補 CQ-15 決定所需的「emoji 與 C++ / C 標籤不被合併」斷言 | 使用者 2026-12-07 決定 CQ-15 時已同意補此斷言 |
| 2026-12-07 | 狀態改 Approved；CQ-15（標籤去重不移除標點 / 符號）、CQ-16（公開檔案異動不寫稽核）採建議值；BR-2 去重規則已依 CQ-15 改寫 | 使用者核准 |
| 2026-12-06 | 依審查第 2 輪修正：#1 AC-3.6 刪除 405 `METHOD_NOT_ALLOWED` 斷言，「無 PUT / PATCH」改為 SD-SUPPLY 審查核對項（§9 API、§9.1 X-8）；建議 #3 §9.1 新增 X-7（SD-FRONTEND-SPEC 缺 Text Clamp 規則），BR-12 註明；#4 BR-5 明訂 `bio` 可 `""` / `null`（存 NULL），其他三欄 `null` → 400，AC-1.1 補情境；#5 AC-1.1、AC-1.2 加情境標記；#6 `BOOKABLE` 斷言 Given 補齊（AC-1.7 情境 2、AC-2.1 情境 1、AC-2.3 情境 4）；#7 §9.1 X-5 擴充 TS-JOURNEY-01、TS-001；#8 稽核範圍列 CQ-16；#9 §7 註明錯誤文案由 SD-FRONTEND-SPEC 錯誤碼對照表定案；#2 標籤去重正規化列 CQ-15（BR-2 暫不變）。寫回使用者 2026-12-06 決定：CQ-13（更換頭像後刪舊物件、失敗交孤兒清除、不提供移除頭像；新增 BR-20、AC-1.8，§4.2、EX-14 同步）、CQ-14（採撰寫文案）。AC 22 → 23 條（8 / 7 / 8）。狀態維持 Draft | `docs/reviews/PRD-018-public-profile-management.review.md` 第 2 輪；使用者 2026-12-06 決定 |
| 2026-12-06 | 依範本全文重寫，逐項處理審查第 1 輪：#1 表頭改歸屬 SD-SUPPLY、補相依 PRD 與引用基準、§3 權限、§5 公開 / 隱藏轉移、BR 編號與出處、EX 錯誤碼、AC 子模組、待釐清，章節順序正規化；#2 對外呈現改為共用 PRD-005 §4.1 判斷（BR-9、BR-10），刪除「休息中」文案，補 `NOT_VERIFIED`、`PAUSED`、`SELF` 與判斷順序；#3 刪除「停權強制轉 Hidden」，改停權不改寫設定（BR-11）；#4 鎖定 / 停權 403 `SUBSCRIPTION_LOCKED`（BR-7、AC-1.5）；#5 #6 敏感詞正規化、檢查欄位含標籤、422 `PROFILE_FORBIDDEN_KEYWORD` 帶命中字、誤判接受（BR-13）；#7 詞庫規則與 ADMIN API 歸本卡、無修改、重複 409、稽核（BR-15、BR-16）；#8 欄位上限（BR-1、BR-2），熱門標籤庫不做；#9 服務區域內建清單、上限 30，刪除方圓距離（BR-3）；#10 頭像 magic bytes、公開 bucket、GCS 失敗（BR-6、AC-1.3、AC-1.4）；#11 權限表與 404 規則；#12 整筆覆寫、不收客戶端 version（BR-5）；#13 AC 全改 Given / When / Then，切 3 子模組；#14 移除 `isOpen`（BR-18）；#15 預設隱藏（BR-8）；#16 隱藏只擋新預約（BR-11）；#17 刪除「搜尋優化」；#18 不追溯、全欄位重驗（BR-14）；#19 頭像公開接受（BR-17）；#20 對外狀態只看 `bookability`（BR-19，PRD-019 列跨卡）；#21 自介 Text Clamp（BR-12、AC-2.7）。寫回 CQ-1~12 為已決；新增 CQ-13、CQ-14（Open）；跨卡衝突列 §9.1。AC 7 → 22 條（7 / 7 / 8）。狀態維持 Draft | `docs/reviews/PRD-018-public-profile-management.review.md` 第 1 輪；使用者 2026-12-06 決定 1–10 |
| 2026-05-09 | 建立 | — |
