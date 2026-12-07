# TS-018: 保母公開檔案與標籤管理

| 項目 | 內容 |
|------|------|
| 狀態 | Draft |
| 對應 PRD | PRD-018（Approved 2026-12-07，含 84aef6d AC-1.2 情境 4 核准後小修）；前置 / 交叉驗證另用到 PRD-005（§4.1 可預約判斷、E31）、PRD-006（報價，AC-1.7 情境 3）、PRD-017（停權 T4 / T5）、PRD-000（帳號註銷，AC-2.5） |
| 對應 SD | SD-SUPPLY（**尚未撰寫**：公開檔案 / 敏感詞 API 路徑、欄位名、錯誤碼定案、畫面 testid 一律以 §0 代號表示，標「待 SD-SUPPLY 定」）；SD-ORDER E1、E2、E6、E31、§6.1（null 欄位不輸出）、§9.1 `/booking/:sitterId` testid、§10.4（`provision-account`、`sitter-setup`、cleanup） |
| 類型 | 旅程（打真後端，§2.1–§2.3、§3）：權限、鎖定、判斷順序、公開 / 隱藏轉移、與 E31 一致性、敏感詞即時生效都要真後端；模組（mock，§2.4）：真後端造不出的回應（503 / 500 / 409 `@Version`）與 Text Clamp |
| 自動化路徑 | 旅程 `frontend/e2e/journeys/public-profile-edit.spec.ts`（§2.1、§3 PE-E01~E05）；`frontend/e2e/journeys/public-profile-view.spec.ts`（§2.2、§3 PV-E01）；`frontend/e2e/journeys/forbidden-keywords.spec.ts`（§2.3）；模組 `frontend/e2e/public-profile.spec.ts`（§2.4，須 `assertNoUnmockedApi`） |
| 自動化狀態 | ⬜ 未自動化 |

> TS 只依 PRD 與 SD 撰寫，**不得參考程式碼**——照程式寫出的 TS 只會把 bug 驗證成規格。
> PRD-018 卡首規定以「AC-x.y-情境 n」逐列對應，本 TS 的 AC 欄照此寫法；AC 無情境分隔者寫 `AC-x.y`。
> 取代舊版 TS-018（依舊 AC-1~AC-7，斷言「保母休息中」、`isVisible`、`isOpen`，PRD-018 §9.1 X-6）。

---

## 0. 共用約定

### 0.1 端點代號（路徑待 SD-SUPPLY 定，SD-ORDER 已定者照寫）

| 代號 | 業務名稱（PRD-018 §9 API） | 呼叫者 | 出處 |
|------|--------------------------|-------|------|
| `EP-SELF` | 保母讀自己的檔案（編輯用） | SITTER 本人 | PRD-018 §3；路徑待 SD-SUPPLY 定 |
| `EP-SAVE` | 整筆覆寫檔案（`displayName`、`bio`、`tags`、`serviceAreas` 四欄） | SITTER 本人 | BR-5；路徑待 SD-SUPPLY 定 |
| `EP-AVATAR` | 上傳 / 更換頭像（multipart 單檔） | SITTER 本人 | §4.2；路徑與 multipart 欄名待 SD-SUPPLY 定 |
| `EP-VIS` | 切換公開 / 隱藏（值 `PUBLIC` / `HIDDEN`） | SITTER 本人 | §5；路徑與欄名待 SD-SUPPLY 定 |
| `EP-PUBLIC` | 依 `sitterId` 讀公開檔案（匿名可） | 任何人 | BR-9；路徑待 SD-SUPPLY 定 |
| `EP-KW-LIST` | 敏感詞查詢（關鍵字、`size` 預設 20 上限 100） | ADMIN | BR-15；路徑與查詢參數名待 SD-SUPPLY 定 |
| `EP-KW-ADD` | 敏感詞新增 | ADMIN | BR-15；路徑待 SD-SUPPLY 定；成功 201（AC-3.5） |
| `EP-KW-DEL` | 敏感詞刪除（以詞 id） | ADMIN | BR-15；路徑與成功狀態碼待 SD-SUPPLY 定，下文寫「2xx」 |
| E31 | `GET /api/sitters/{sitterId}/booking-context` | 任何人 | SD-ORDER E31 |
| E1 / E2 / E6 | 建單 / 訂單詳情 / 報價 | OWNER / 雙方 / SITTER | SD-ORDER |

### 0.2 欄位與比對規則

| 項目 | 約定 |
|------|------|
| 檔案欄位 | `displayName`、`bio`、`tags`、`serviceAreas`（BR-5 已命名）；頭像網址欄與公開設定欄的欄名待 SD-SUPPLY 定，下文稱「avatar 欄」「visibility 欄」（值 `PUBLIC` / `HIDDEN`）；服務區域項目寫成（縣市, 行政區），鍵名待定 |
| null 欄位 | 值為 null 的欄位不輸出（SD-GLOBAL-SPEC §2.6 / SD-ORDER §6.1）；斷言「= null」一律寫成「欄位不存在」 |
| 「檔案不變」查法 | 步驟前後各以本人 token 呼叫 `EP-SELF`，`displayName`、`bio`、`tags`（含順序）、`serviceAreas`、avatar 欄、visibility 欄完全相同 |
| 「不含檔案內容」 | `EP-PUBLIC` 回應中 `displayName`、avatar 欄、`bio`、`tags`、`serviceAreas` 皆不存在；也不含 `isOpen`、`gated`；原始 body 字串不含「保母休息中」、也不含該保母已儲存的顯示名稱與自介文字 |
| 「回應一致」 | 比對 `EP-PUBLIC` body 全部鍵與值，排除 `sitterId`、`traceId`、`timestamp`（PRD-018 §4.4 步驟 4、AC-2.3 情境 2） |
| 字數 | 一律以 Unicode code point 計（BR-1）；`中×n` = n 個「中」字；`前後空白` = 前後各 2 個半形空白 |
| 日期 | `D+n` = 今天 + n 天，「今天」取 E31 `serverTime` 換算 Asia/Taipei（同 TS-005 §0） |
| 敏感詞後綴 `{k}` | 敏感詞庫為全站共用，E2E 打正式站。為不擋到真實保母，E2E 新增的詞一律為「AC 範例詞 + `{k}`」，`{k}` = 每次執行產生的 6 個小寫英文字母（例 `皮下qwerty`）；全形版本 `{K全}` = `{k}` 轉全形大寫（例 `ＱＷＥＲＴＹ`）。AC 的原詞（「皮下」「inject」「住宿」「注射」）由後端整合測試照字面驗證（§4）。spec 的 `afterAll` 以 `EP-KW-DEL` 刪除本次新增的詞 |
| 標準檔案 | `EP-SAVE` body：`displayName`「測試保母」、`bio`「標準自介」、`tags` [「老貓照護」]、`serviceAreas` [（臺北市, 大安區）]。「標準檔案 + X」= 只把 X 換掉、其餘照標準檔案 |
| 頭像物件查法 | (a) 匿名 `GET` avatar 欄網址（不帶任何標頭）→ 看狀態碼與回應 `Content-Type`；(b) 「頭像物件清單」= 測試支援端點列出該保母頭像前綴下所有物件（物件鍵、`Content-Type`、大小），**待後端補**（§5-2）。公開物件可能被 Google 邊緣快取，「物件已不存在」只用 (b) 斷言，不用 (a) |
| 稽核查法 | 「敏感詞稽核查詢」= 測試支援端點依詞 id 列出稽核列（操作者、時間、動作碼、詞 id、詞），**待後端補**（§5-2）；動作碼值待 SD-SUPPLY 定，下文寫「新增」「刪除」 |

### 0.3 畫面代號

| 代號 | 畫面元素 | testid |
|------|---------|--------|
| `R-EDIT` | 路由：保母「設定 > 公開檔案編輯」 | 路由待 SD-SUPPLY 定 |
| `R-ADMIN-KW` | 路由：ADMIN「敏感詞庫管理」（入口屬 PRD-020） | 路由待 SD-SUPPLY 定 |
| `/booking/{sitterId}` | 預約頁（= 公開檔案頁，BR-9） | SD-ORDER §9.1 |
| — | 隱藏提示 | `sitter-profile-hidden-hint`（PRD-018 §4.3） |
| — | 公開 / 隱藏切換 | `sitter-profile-visibility-toggle`（PRD-018 §4.3） |
| `T-name`、`T-bio`、`T-bio-hint` | 顯示名稱輸入、自介輸入、「建議 100–500 字」旁註 | 待 SD-SUPPLY 定 |
| `T-tag-input`、`T-tag-add`、`T-tag-{n}`、`T-tag-remove-{n}` | 標籤輸入、新增鈕、第 n 個標籤、移除第 n 個 | 待 SD-SUPPLY 定 |
| `T-area-city`、`T-area-district`、`T-area-add`、`T-area-{n}`、`T-area-remove-{n}` | 縣市 / 行政區下拉、新增、第 n 項、移除 | 待 SD-SUPPLY 定 |
| `T-avatar-input`、`T-avatar-img` | 頭像檔案選擇、目前頭像 | 待 SD-SUPPLY 定 |
| `T-save`、`T-preview` | 儲存、「預覽客戶預約畫面」 | 待 SD-SUPPLY 定 |
| `T-error-{field}`、`T-page-error` | 欄位旁錯誤訊息、頁面層錯誤訊息 | 待 SD-SUPPLY 定 |
| `H-name`、`H-avatar`、`H-bio`、`H-tags`、`H-areas` | 預約頁頁首：顯示名稱、頭像、自介、標籤、服務區域 | 待 SD-SUPPLY 定（或補進 SD-ORDER §9.1 `/booking/:sitterId`） |
| `H-bio-toggle` | 自介「顯示更多」/「隱藏內容」切換 | 待 SD-FRONTEND-SPEC Text Clamp 規則（PRD-018 §9.1 X-7） |
| — | 預約頁不開放訊息、方案卡、送出鈕 | `public-booking-unavailable-message`、`public-booking-plan-card-{planId}`、`public-booking-btn-submit`（SD-ORDER §9.1） |
| `K-search-input`、`K-search-btn`、`K-add-input`、`K-add-btn`、`K-row-{id}`、`K-delete-{id}`、`K-error` | 敏感詞管理：搜尋、新增、列、刪除、錯誤訊息 | 待 SD-SUPPLY 定 |

## 1. 前置資料

> 不寫死 UUID。每支 spec 自己 provision（同名代號在不同 spec 各自建立），可獨立重跑。帳號 email 為 `{代號}-{runId}@e2e-journey.test`，以 SD-ORDER §10.4 `provision-account`（`roles[]`、`sitterProfile`）建立後走真實登入取 token；`sitter-setup` 為 upsert（只覆寫出現欄位）。檔案內容一律以真實 `EP-SAVE` / `EP-AVATAR` / `EP-VIS` 建立，不以 `sitter-setup.profileVisible` 繞過 `PROFILE_INCOMPLETE`；只有「改 KYC / 等級 / 訂閱 / 門禁 / 停權」用 `sitter-setup`。
> 「已備檔」= 呼叫者以本人 token 做 `EP-SAVE`（標準檔案或該列指定內容）→ 200；「已公開」= 再 `EP-VIS PUBLIC` → 200。兩者都必須在鎖定 / 停權之前完成。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `S-new` | SITTER | `provision-account`（`roles=[SITTER]`），不呼叫 `sitter-setup`、不備檔 | 新保母：`HIDDEN`、顯示名稱未儲存、KYC `UNVERIFIED` |
| `S-newlock` | SITTER | 同 `S-new`，另 `sitter-setup`：`subscriptionExpiresAt=D-1` | 新保母且鎖定 |
| `S-edit` | SITTER | `sitter-setup`：`tier=FREE`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`；已備檔（`displayName`「小明」、`bio`「初始自介」、`tags` [「老貓照護」, 「餵藥」]、`serviceAreas` [（臺北市, 大安區）]）、已公開 | 可預約 |
| `S-other` | SITTER | 同 `S-edit`，`displayName`「另一位保母」 | BOLA 對照 |
| `S-pending` | SITTER | 同 `S-edit` 但 `kycStatus=PENDING_REVIEW`，只備檔不公開 | 審核中 |
| `S-av` | SITTER | 同 `S-edit`，無頭像 | — |
| `S-av2` | SITTER | 同 `S-edit`，另 `EP-AVATAR` 上傳 `jpg500` → 200（物件 A1，網址 U1） | 已有頭像 |
| `S-lock` | SITTER | 同 `S-av2`（已備檔、已公開、有頭像），之後 `sitter-setup`：`subscriptionExpiresAt=D-1` | 訂閱逾期鎖定、公開 |
| `S-susp` | SITTER | 同 `S-av2`，之後 `sitter-setup`：`suspended=true` | ADMIN 停權、公開 |
| `S-vis` | SITTER | `sitter-setup`：`tier=FREE`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`、`gatekeeper.globalWhitelist=[]`；不備檔 | 隱藏、顯示名稱未儲存、本月 0 張 `CONFIRMED` |
| `S-ho` | SITTER | 同 `S-edit`，另 `sitter-setup`：`payoutAccount` 四欄、`plans` = P1（單價 500、CAT） | 已公開、可報價 |
| `S-bk` | SITTER | 同 `S-ho`；已備檔（`displayName`「公開保母」、`bio`「第一行」換行「第二行」、`tags` [「老貓照護」, 「餵藥」]、`serviceAreas` [（臺北市, 大安區）, （新北市, 板橋區）]）、`EP-AVATAR` `jpg500`、已公開 | `BOOKABLE` |
| `S-bk2` | SITTER | 同 `S-bk`（`displayName`「停權保母」） | 之後以 PRD-017 停權 |
| `S-kyc` | SITTER | 同 `S-bk`，`kycStatus=PENDING_REVIEW`，`displayName`「待審保母」、`bio`「待審自介內容」，已公開 | `NOT_VERIFIED` |
| `S-hidden` | SITTER | 同 `S-bk`，`displayName`「隱藏保母」，只備檔不公開 | `UNAVAILABLE`（隱藏） |
| `S-black` | SITTER | 同 `S-bk`，`tier=PRO`、`gatekeeper.globalBlacklist=[owner-X]`，`displayName`「黑名單保母」 | PRO 黑名單生效 |
| `S-gwl` | SITTER | 同 `S-bk`，`tier=ULTIMATE`、`gatekeeper.globalWhitelist=[owner-X]`，`displayName`「白名單保母」 | ULTIMATE 白名單生效 |
| `U` | OWNER + SITTER | `provision-account`（`roles=[OWNER, SITTER]`）；`sitter-setup`：`tier=FREE`、`kycStatus=PENDING_REVIEW`、`subscriptionExpiresAt=D+30`、`plans` = P1；以 SITTER token 備檔（`displayName`「雙角色保母」），不公開；之後 `sitter-setup`：`subscriptionExpiresAt=D-1`；以既有角色切換分別取得 `currentRole=OWNER` / `SITTER` 的 token | 隱藏、審核中、鎖定 |
| `S-noprof` | SITTER | `provision-account`（`roles=[SITTER]`、`sitterProfile=false`） | 有 SITTER 角色無保母 profile |
| `S-del` | SITTER | 同 `S-edit`（已公開），之後以 PRD-000 帳號註銷流程註銷（端點屬 SD-IDENTITY，待定，§5-2） | 已註銷 |
| `O-only` | OWNER | `provision-account`（`roles=[OWNER]`） | 只有 OWNER profile |
| `S-kw`、`S-kw2` | SITTER | 同 `S-edit`；`S-kw2` 的 `bio` =「可協助注射{k}相關諮詢」（在 KW-01 新增「注射{k}」**之前**備檔） | 已公開 |
| `owner-X`、`owner-Y`、`owner-H` | OWNER | `owner-setup`：各 1 隻貓 | — |
| `admin` | ADMIN | `provision-account`（`roles=[ADMIN]`） | — |

### 1.2 測試檔案（fixture，由 e2e-author 放在 `frontend/e2e/fixtures/public-profile/`）

| 代號 | 內容 |
|------|------|
| `jpg500`、`png300` | 約 500 KB 合法 JPEG、約 300 KB 合法 PNG |
| `jpg2097152`、`jpg2097153` | 恰 2,097,152 / 2,097,153 bytes 的合法 JPEG（尾端填充） |
| `html-as-jpg` | 內容為 HTML 文字，檔名 `a.jpg`，上傳時宣告 `Content-Type: image/jpeg` |
| `svg-as-png` | 內容為 SVG（含 script 元素），檔名 `b.png`，宣告 `image/png` |
| `webp300` | 合法 WebP（不在白名單） |
| `png-as-jpg` | `png300` 的內容，檔名 `c.jpg`，宣告 `image/jpeg` |
| `big20m1` | 20,971,521 bytes（20 × 1,048,576 + 1）的合法 JPEG |
| `jpg3m`、`gif100` | 約 3 MB JPEG、約 100 KB GIF（只用於前端攔截） |
| `xss-text` | 含 script 標籤、帶 onerror 屬性的 img 標籤、以及 `javascript:` 連結的字串（總長 ≤ 200 字） |

清除：`cleanup-e2e-journeys`（SD-ORDER §10.4「Cleanup 跨模組範圍」含 SD-SUPPLY 公開檔案、保母頭像）；本 TS 新增的敏感詞、敏感詞稽核、被更換的舊頭像物件是否清得掉見 §5-2。

## 2. 測試步驟

### 2.1 子模組 1：檔案編輯（`journeys/public-profile-edit.spec.ts`，前綴 `PE-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PE-01 | AC-1.7-情境 1 | S-new | 登入後開啟 `R-EDIT` | `sitter-profile-hidden-hint` 顯示「您的預約頁目前為隱藏」；`T-name` 為空；`sitter-profile-visibility-toggle` 為隱藏 | `EP-SELF` → 200、visibility 欄 = `HIDDEN`、`displayName` 不存在、avatar 欄不存在 | 截圖 + API JSON |
| PE-02 | AC-1.7-情境 1、EX-9 | S-new | 不填任何欄位，點 `sitter-profile-visibility-toggle` 切公開 | 顯示「請先填寫顯示名稱並儲存」；切換鈕回到隱藏；`sitter-profile-hidden-hint` 仍在 | 頁面發出的 `EP-VIS PUBLIC` → 422 `PROFILE_INCOMPLETE`、`payload.field=displayName`；`EP-SELF` visibility 欄仍 `HIDDEN` | 截圖 + API JSON |
| PE-03 | AC-1.1-情境 1 | S-edit | 開啟 `R-EDIT`；`T-name` 改為「 小明保母 」（前後各 1 空白）、`T-bio` 改為「你好，我是小明。」、以 `T-tag-remove-{n}` 移除兩個標籤後新增「怕生貓」、移除（臺北市, 大安區）後以 `T-area-city` / `T-area-district` / `T-area-add` 新增（新北市, 板橋區）；點 `T-save` | 儲存成功；重新整理後 `T-name`=「小明保母」、`T-bio`=「你好，我是小明。」、只有 1 個標籤「怕生貓」、只有 1 項區域（新北市, 板橋區）；`T-bio-hint` 顯示「建議 100–500 字」 | 頁面發出的 `EP-SAVE` 恰 1 次，body 含四欄、不含 `sitterId`、`version`；回應 200；`EP-SELF`：`displayName`=「小明保母」、`bio`=「你好，我是小明。」、`tags`=[「怕生貓」]、`serviceAreas`=[（新北市, 板橋區）] | 截圖 + API JSON |
| PE-04 | AC-1.1-情境 2、BR-5、EX-6 | S-edit | 以標準檔案為基準，各送一次 `EP-SAVE`：(a) 拿掉 `serviceAreas` 鍵；(b) 拿掉 `bio` 鍵；(c) `displayName=null`；(d) `tags=null`；(e) `serviceAreas=null` | — | 五次皆 400 `VALIDATION_FAILED`，`payload.field` 依序 = `serviceAreas`、`bio`、`displayName`、`tags`、`serviceAreas`；檔案不變 | API JSON |
| PE-05 | AC-1.1-情境 3、BR-5 | S-edit | 依序 `EP-SAVE`：標準檔案 + `bio=null`；標準檔案（還原）；標準檔案 + `bio=""`；標準檔案 + `bio`=「   」（只有空白） | 最後開啟 `/booking/{S-edit}`：`H-name` =「測試保母」，不出現 `H-bio` | 四次皆 200；第 1、3、4 次後 `EP-SELF` 與匿名 `EP-PUBLIC` 的 `bio` 皆不存在；第 2 次後 `bio`=「標準自介」 | 截圖 + API JSON |
| PE-06 | AC-1.1-情境 4、EX-3 | S-edit、S-other | 記錄 `S-other` 的 `EP-SELF`；`S-edit` 以自己的 token 送 `EP-SAVE`（標準檔案 + `displayName`「改名測試」），body 另帶 `sitterId`=S-other、URL 另帶 query `sitterId=S-other` | — | 200；`S-edit` 的 `EP-SELF` `displayName`=「改名測試」；`S-other` 的 `EP-SELF` 與記錄完全相同 | API JSON |
| PE-07 | AC-1.2-情境 1、EX-6 | S-edit | `EP-SAVE` 標準檔案 + `displayName` 分別為：(a) `""`；(b)「   」；(c) `中×21` | — | 三次皆 400 `VALIDATION_FAILED`、`payload.field=displayName`，(c) `payload.max=20`；檔案不變 | API JSON |
| PE-08 | AC-1.2-情境 1、BR-1 | S-edit | `EP-SAVE` 標準檔案 + `displayName` = `前後空白` + `中×20` | — | 200；`EP-SELF` `displayName` = `中×20`（長度 20，無前後空白） | API JSON |
| PE-09 | AC-1.2-情境 1、EX-6 | S-edit | 開啟 `R-EDIT`，`T-name` 輸入 `中×21`，點 `T-save` | `T-error-displayName` 出現（文案依 SD-FRONTEND-SPEC 錯誤碼對照表）；重新整理後 `T-name` 為前一次儲存值 | 若頁面有送出 `EP-SAVE` 則為 400 `field=displayName`；檔案不變 | 截圖 + API JSON |
| PE-10 | AC-1.2-情境 2、BR-1 | S-edit | `EP-SAVE` 標準檔案 + `bio` = `中×1001`；再送 `bio` = `中×1000` | — | 第一次 400 `VALIDATION_FAILED`、`field=bio`、`max=1000`、檔案不變；第二次 200、`EP-SELF` `bio` 長度 1000 | API JSON |
| PE-11 | AC-1.1、BR-1 | S-edit | 開啟 `R-EDIT`，`T-bio` 輸入 50 字（少於建議值）後點 `T-save` | `T-bio-hint` 仍顯示「建議 100–500 字」；儲存成功、無錯誤訊息（旁註不擋） | `EP-SAVE` 200 | 截圖 + API JSON |
| PE-12 | AC-1.2-情境 3、EX-6 | S-edit | `EP-SAVE` 標準檔案 + `tags` 分別為：(a) 4 個，第 4 個 = `中×11`；(b) 11 個互不相同各 2 字；(c) 11 個，其中第 10、11 個相同（去重後 10 個）；(d) [「老貓照護」, 「   」] | — | (a) 400 `VALIDATION_FAILED`、`field=tags`、`payload.index=3`；(b)(c) 400 `field=tags`（上限依去重前計數）；(d) 400 `field=tags`、`index=1`；四次後檔案不變 | API JSON |
| PE-13 | AC-1.2-情境 3 | S-edit | `EP-SAVE` 標準檔案 + `tags` = 10 個互不相同、各 10 字（例 `甲×10`、`乙×10`…） | — | 200；`EP-SELF` `tags` 長度 10、順序與送出相同 | API JSON |
| PE-14 | AC-1.2-情境 4、BR-2 | S-edit | `EP-SAVE` 標準檔案 + `tags` 分別為：(a) [「老貓照護」, 「老貓 照護」]；(b) [「Cat」, 「cat」, 「ＣＡＴ」] | — | 兩次皆 200；(a) 後 `tags`=[「老貓照護」]；(b) 後 `tags`=[「Cat」]（保留第一個、原樣儲存不轉小寫） | API JSON |
| PE-15 | AC-1.2-情境 4、CQ-15 | S-edit | `EP-SAVE` 標準檔案 + `tags` = [「🐱」, 「🐶」, 「C++」, 「C」] | 開啟 `/booking/{S-edit}`：`H-tags` 依序顯示 4 個標籤 | 200；`EP-SELF` `tags` = [「🐱」, 「🐶」, 「C++」, 「C」]（4 個都保留，順序不變） | 截圖 + API JSON |
| PE-16 | AC-1.2-情境 5、EX-6 | S-edit | `EP-SAVE` 標準檔案 + `serviceAreas` 分別為：(a) [（臺北市, 不存在區）]；(b) 31 個互不相同的合法項目；(c) 31 項，其中 2 項相同（去重後 30） | — | 三次皆 400 `VALIDATION_FAILED`、`field=serviceAreas`；檔案不變 | API JSON |
| PE-17 | AC-1.2-情境 5、BR-3 | S-edit | `EP-SAVE` 標準檔案 + `serviceAreas` 依序為：(a) 30 個互不相同的合法項目（取自 SD-SUPPLY 內建清單，§5-2）；(b) `[]`；(c) [（臺北市, 大安區）, （臺北市, 大安區）] | (b) 後開啟 `/booking/{S-edit}`：不出現 `H-areas` | 三次皆 200；`EP-SELF` `serviceAreas` 長度依序 30、0、1 | 截圖 + API JSON |
| PE-18 | AC-1.3-情境 1 | S-av | 開啟 `R-EDIT`，以 `T-avatar-input` 選 `jpg2097152` | `T-avatar-img` 顯示新頭像 | 頁面發出的 `EP-AVATAR` → 200；`EP-SELF` avatar 欄 = U1（有值）；匿名 `GET` U1 → 200、`Content-Type: image/jpeg`、大小 2,097,152；頭像物件清單恰 1 個（`Content-Type=image/jpeg`，物件鍵副檔名 `.jpg` 或 `.jpeg`） | 截圖 + API JSON |
| PE-19 | AC-1.3-情境 1、EX-10 | S-av | `EP-AVATAR` 上傳 `jpg2097153` | — | 422 `AVATAR_FILE_TOO_LARGE`；avatar 欄仍 U1；頭像物件清單與 PE-18 相同 | API JSON |
| PE-20 | AC-1.3-情境 2、EX-10 | S-av | `EP-AVATAR` 依序上傳 `html-as-jpg`、`svg-as-png`、`webp300` | — | 三次皆 422 `AVATAR_FILE_TYPE_UNSUPPORTED`；avatar 欄仍 U1；頭像物件清單與 PE-18 相同（無新物件） | API JSON |
| PE-21 | AC-1.3-情境 3、BR-6 | S-av | `EP-AVATAR` 上傳 `png-as-jpg`（檔名 `c.jpg`、宣告 `image/jpeg`） | — | 200；avatar 欄 = U2（≠ U1），U2 路徑以 `.png` 結尾；匿名 `GET` U2 → 200、`Content-Type: image/png`；頭像物件清單中 U2 的物件 `Content-Type=image/png` | API JSON |
| PE-22 | AC-1.3-情境 4、EX-11 | S-av | `EP-AVATAR` 上傳 `big20m1` | — | 400 `VALIDATION_FAILED`；avatar 欄仍 U2 | API JSON |
| PE-23 | AC-1.3、EX-10（前端攔截，§4.2 步驟 1） | S-av | 開啟 `R-EDIT`，以 `T-avatar-input` 分別選 `jpg3m`、`gif100` | 分別顯示「圖片不可超過 2 MB」、「僅支援 JPG / PNG」；`T-avatar-img` 不變 | 兩次皆無 `EP-AVATAR` 請求發出 | 截圖 + 請求紀錄 |
| PE-24 | AC-1.8-情境 1、BR-20 | S-av2 | 記錄 avatar 欄 U1；`EP-AVATAR` 上傳 `png300` | 開啟 `/booking/{S-av2}`：`H-avatar` 的圖片來源 = U2 | 200；`EP-SELF` avatar 欄 = U2（≠ U1）；匿名 `EP-PUBLIC` avatar 欄 = U2；每 5 秒查一次頭像物件清單、最多 30 秒，直到只剩 U2 對應的 1 個物件（逾時未清 → 標記失敗並附清單，孤兒排程路徑由後端測試覆蓋，§4） | 截圖 + API JSON |
| PE-25 | AC-1.8-情境 1、EX-14 | S-av2 | 以 `jpg500` 連續送 `EP-AVATAR` 兩次（第二次在第一次回應後立即送出） | — | 兩次皆 200、avatar 欄分別為 U3、U4 且 U3 ≠ U4；最終 `EP-SELF` avatar 欄 = U4；依 PE-24 的輪詢規則，頭像物件清單最終只剩 U4 對應的 1 個物件 | API JSON |
| PE-26 | AC-1.5-情境 1、EX-8 | S-lock | 開啟 `R-EDIT`，`T-name` 改為「鎖定改名」，點 `T-save` | 顯示「帳號目前無法變更公開檔案」；重新整理後 `T-name` 仍為原值 | 頁面發出的 `EP-SAVE` → 403 `SUBSCRIPTION_LOCKED`；檔案不變 | 截圖 + API JSON |
| PE-27 | AC-1.5-情境 1、EX-8 | S-lock | 記錄頭像物件清單；`EP-AVATAR` 上傳 `jpg500`；`EP-VIS HIDDEN`；最後 `EP-SELF` | — | `EP-AVATAR`、`EP-VIS` 皆 403 `SUBSCRIPTION_LOCKED`；`EP-SELF` → 200、visibility 欄仍 `PUBLIC`、avatar 欄仍 U1；檔案不變；頭像物件清單與記錄相同（未寫入 GCS） | API JSON |
| PE-28 | AC-1.5-情境 1、BR-7 | S-lock | 在 `R-EDIT` 點 `sitter-profile-visibility-toggle` 切隱藏 | 顯示「帳號目前無法變更公開檔案」；切換鈕回到公開 | `EP-VIS HIDDEN` → 403 `SUBSCRIPTION_LOCKED` | 截圖 + API JSON |
| PE-29 | AC-1.5-情境 2、EX-8 | S-susp | 依序 `EP-SAVE`（標準檔案 + `displayName`「停權改名」）、`EP-AVATAR`（`jpg500`）、`EP-VIS HIDDEN`、`EP-SELF` | — | 前三者皆 403 `SUBSCRIPTION_LOCKED`；`EP-SELF` 200、visibility 欄仍 `PUBLIC`；檔案不變；頭像物件清單不變 | API JSON |
| PE-30 | AC-1.5-情境 3、BR-7 | S-pending | 依序 `EP-SAVE`（標準檔案 + `displayName`「審核中改名」）、`EP-AVATAR`（`jpg500`）、`EP-VIS PUBLIC` | — | 三者皆 200；`EP-SELF` `displayName`=「審核中改名」、visibility 欄 `PUBLIC`；匿名 `EP-PUBLIC` → `bookability=NOT_VERIFIED`（KYC 不影響編輯，但對外不開放） | API JSON |
| PE-31 | AC-1.6、EX-2 | owner-X、admin | 兩個 token 各呼叫 `EP-SELF`、`EP-SAVE`（標準檔案）、`EP-AVATAR`（`jpg500`）、`EP-VIS PUBLIC` | — | 8 次皆 403 `ROLE_MISMATCH` | API JSON |
| PE-32 | AC-1.6、EX-2 | U（OWNER） | 以 `currentRole=OWNER` 的 token 呼叫同 PE-31 四個端點 | — | 4 次皆 403 `ROLE_MISMATCH`；以 U 的 SITTER token 查 `EP-SELF`，檔案不變 | API JSON |
| PE-33 | AC-1.6、EX-1 | 匿名 | 不帶 `Authorization` 呼叫同 PE-31 四個端點 | — | 4 次皆 401 `UNAUTHENTICATED` | API JSON |
| PE-34 | AC-1.6、EX-4 | S-noprof | 依序呼叫 `EP-SELF`、`EP-SAVE`（標準檔案）、`EP-VIS PUBLIC`、`EP-AVATAR`（`jpg500`），最後再呼叫一次 `EP-SELF` | — | 5 次皆 404 `NOT_FOUND`（最後一次證明未自動建立 profile）；匿名 `EP-PUBLIC`（`sitterId`=S-noprof 的 userId）→ 404 `NOT_FOUND` | API JSON |
| PE-35 | AC-1.7-情境 2、V2、BR-8 | S-vis | 開啟 `R-EDIT`，`T-name` 填「阿香」並點 `T-save`；再點 `sitter-profile-visibility-toggle` 切公開 | 儲存後提示仍在；切公開後 `sitter-profile-hidden-hint` 消失 | `EP-SAVE` 200；`EP-VIS PUBLIC` 200；`EP-SELF` visibility 欄 `PUBLIC`；匿名 `EP-PUBLIC` → 200、`bookability=BOOKABLE`、`displayName`=「阿香」 | 截圖 + API JSON |
| PE-36 | AC-1.7-情境 2、V3 | S-vis | 點 `sitter-profile-visibility-toggle` 切隱藏 | `sitter-profile-hidden-hint` 再次顯示「您的預約頁目前為隱藏」 | `EP-VIS HIDDEN` 200；匿名 `EP-PUBLIC` → 200、`bookability=UNAVAILABLE`、不含檔案內容 | 截圖 + API JSON |
| PE-37 | §5（設成相同值）、EX-15 | S-vis | `EP-VIS HIDDEN` 再送一次；接著 `EP-VIS PUBLIC` 連送兩次 | — | 三次皆 200；visibility 欄依序 `HIDDEN`、`PUBLIC`、`PUBLIC` | API JSON |
| PE-38 | AC-1.7-情境 3 前置 | owner-H、S-ho | `owner-H` 以 E1 對 `S-ho` 標準請求建單（P1、`D+4`、每日 1 次、貓 1 隻）；`S-ho` 再 `EP-VIS HIDDEN` | — | E1 201、`status=PENDING`；`EP-VIS` 200 | API JSON |
| PE-39 | AC-1.7-情境 3、BR-11 | S-ho | 對該訂單 E6 `POST /api/orders/{orderId}/quote` 原價報價（`expectedAmount` = `baseAmount`） | — | E6 回 PRD-006 / SD-ORDER E6 的成功回應（非 403）；`S-ho` 的 E2 `status=PENDING_PAYMENT` | API JSON |
| PE-40 | BR-11、AC-1.7-情境 2 | owner-X | 對 `S-ho` 以標準請求打 E1；並呼叫 E31 | — | E1 403 `SITTER_NOT_BOOKABLE`、`payload.reason=UNAVAILABLE`；E31 `bookability=UNAVAILABLE`（隱藏只擋新預約） | API JSON |

### 2.2 子模組 2：對外呈現（`journeys/public-profile-view.spec.ts`，前綴 `PV-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PV-01 | AC-2.1-情境 1、BR-18 | 匿名 | 不帶 token 呼叫 `EP-PUBLIC`（`S-bk`） | — | 200、`bookability=BOOKABLE`、`sitterId`=S-bk；`displayName`、avatar 欄、`bio`、`tags`（含順序）、`serviceAreas` 與 `S-bk` 的 `EP-SELF` 相同；`isOpen`、`gated` 鍵不存在 | API JSON |
| PV-02 | AC-2.1-情境 1 | 匿名 | 開啟 `/booking/{S-bk}` | `H-name`=「公開保母」、`H-avatar` 圖片來源 = avatar 欄網址、`H-bio` 顯示兩行文字、`H-tags` 顯示「老貓照護」「餵藥」、`H-areas` 顯示兩項區域；出現 `public-booking-plan-card-{P1}`；無 `public-booking-unavailable-message`；頁面不含「保母休息中」 | E31 `bookability=BOOKABLE` | 截圖 + API JSON |
| PV-03 | AC-2.1-情境 2、BR-11、§5 | admin、S-bk2 | admin 以 PRD-017 T4 停權 `S-bk2`（SD-TRUST 端點待定；未定前以 `sitter-setup suspended=true` 代替並在證據註明）；`S-bk2` 呼叫 `EP-SELF` | — | `EP-SELF` 200、visibility 欄仍 `PUBLIC`（停權不改寫設定） | API JSON |
| PV-04 | AC-2.1-情境 2 | 匿名 | 呼叫 `EP-PUBLIC`（`S-bk2`）；開啟 `/booking/{S-bk2}` | 頁首完整顯示（`H-name`=「停權保母」等）；方案卡可見；`public-booking-btn-submit` disabled；`public-booking-unavailable-message`=「保母目前暫停接受新預約」（PRD-005 AC-1.6 情境 3） | `EP-PUBLIC` 200、`bookability=PAUSED`、含完整檔案五欄；E31 `PAUSED` | 截圖 + API JSON |
| PV-05 | §5、BR-11 | admin、S-bk2 | admin 以 PRD-017 T5 解除停權（同 PV-03 的替代規則：`suspended=false`、`kycStatus=VERIFIED`）；匿名呼叫 `EP-PUBLIC` | — | `S-bk2` `EP-SELF` visibility 欄仍 `PUBLIC`；匿名 `EP-PUBLIC` `bookability=BOOKABLE` | API JSON |
| PV-06 | AC-2.1、BR-9 | 匿名 | 呼叫 `EP-PUBLIC`（`S-lock`，訂閱逾期鎖定、公開） | — | 200、`bookability=PAUSED`、含完整檔案五欄（與停權回應同值域，不揭露原因） | API JSON |
| PV-07 | AC-2.2、BR-9 | 匿名、owner-X | 兩者各呼叫 `EP-PUBLIC`（`S-kyc`）；owner-X 開啟 `/booking/{S-kyc}` | `public-booking-unavailable-message`=「此保母尚未完成實名認證，暫不開放預約」；不出現 `H-name`、`H-avatar`、`H-bio`、`H-tags`、`H-areas`；頁面文字不含「待審保母」「待審自介內容」「保母休息中」；方案卡數量 0 | 兩次皆 200、`bookability=NOT_VERIFIED`、不含檔案內容；兩次回應一致 | 截圖 + API JSON |
| PV-08 | AC-2.3-情境 1、BR-10 | owner-Y | 呼叫 `EP-PUBLIC`（`S-hidden`），保存為 R-hidden；開啟 `/booking/{S-hidden}` | `public-booking-unavailable-message`=「保母目前不開放預約」；不出現頁首五欄、方案卡數量 0；頁面文字不含「隱藏保母」 | 200、`bookability=UNAVAILABLE`、不含檔案內容 | 截圖 + API JSON |
| PV-09 | AC-2.3-情境 2、BR-10 | owner-X | 呼叫 `EP-PUBLIC`（`S-black`），保存為 R-black；開啟 `/booking/{S-black}` | 與 PV-08 相同文案、不出現頁首五欄 | 200、`UNAVAILABLE`；R-black 與 R-hidden 回應一致（§0.2） | 截圖 + API JSON |
| PV-10 | AC-2.3-情境 2 對照 | owner-Y | 呼叫 `EP-PUBLIC`（`S-black`，owner-Y 不在黑名單） | — | 200、`bookability=BOOKABLE`、含完整檔案 | API JSON |
| PV-11 | AC-2.3-情境 3、BR-10 | 匿名 | 呼叫 `EP-PUBLIC`（`S-gwl`），保存為 R-gwl；開啟 `/booking/{S-gwl}` | 與 PV-08 相同文案 | 200、`UNAVAILABLE`；R-gwl 與 R-hidden 回應一致 | 截圖 + API JSON |
| PV-12 | AC-2.3-情境 3 對照 | owner-X | 呼叫 `EP-PUBLIC`（`S-gwl`，owner-X 在白名單內） | — | 200、`bookability=BOOKABLE`、含完整檔案 | API JSON |
| PV-13 | AC-2.3-情境 4、BR-10 | owner-X | `sitter-setup` 把 `S-black` 改 `tier=BASIC`（名單保留）；owner-X 呼叫 `EP-PUBLIC`（`S-black`）並開啟頁面 | 頁首完整顯示「黑名單保母」；方案卡可見 | 200、`bookability=BOOKABLE`、含完整檔案 | 截圖 + API JSON |
| PV-14 | BR-10 | 匿名 | `sitter-setup` 把 `S-gwl` 改 `tier=PRO`（名單保留）；匿名呼叫 `EP-PUBLIC`（`S-gwl`） | — | 200、`bookability=BOOKABLE`（白名單只在 ULTIMATE 生效） | API JSON |
| PV-15 | AC-2.4、BR-9 | U | 分別以 `currentRole=OWNER`、`currentRole=SITTER` 的 token 呼叫 `EP-PUBLIC`（`U`） | — | 兩次皆 200、`bookability=SELF`、含完整檔案（`displayName`=「雙角色保母」） | API JSON |
| PV-16 | AC-2.4、US-4 | U（SITTER） | 以 SITTER 身分開啟 `R-EDIT`，點 `T-preview` | 開啟 `/booking/{U}`（同頁或新分頁）：頁首完整顯示「雙角色保母」；`public-booking-unavailable-message`=「這是您自己的預約頁，無法預約」；`public-booking-btn-submit` disabled | E31（U 的 token）`bookability=SELF` | 截圖 + API JSON |
| PV-17 | AC-2.5、EX-5 | 匿名、owner-X | 兩者各以 `EP-PUBLIC` 讀取：(a) 隨機產生的 UUID；(b) `S-del` 的 userId；(c) `O-only` 的 userId | — | 6 次皆 404 `NOT_FOUND` | API JSON |
| PV-18 | AC-2.5、EX-5 | 匿名 | 開啟 `/booking/{隨機 UUID}` 與 `/booking/{S-del}` | 皆顯示「找不到此保母」 | — | 截圖 |
| PV-19 | AC-2.6、BR-9 | 多人 | 對下列五組，同一呼叫者連續呼叫 `EP-PUBLIC` 與 E31（間隔不插入其他寫入）：U（OWNER）→ U；owner-X → `S-kyc`；owner-X → `S-hidden`；owner-X → `S-lock`；owner-X → `S-bk` | — | 每組兩個回應的 `bookability` 相同，且依序 = `SELF`、`NOT_VERIFIED`、`UNAVAILABLE`、`PAUSED`、`BOOKABLE` | API JSON |
| PV-20 | BR-17 | S-bk、匿名 | 記錄 `S-bk` avatar 欄網址 Ua；`S-bk` `EP-VIS HIDDEN`；匿名 `GET` Ua | — | `EP-VIS` 200；`GET` Ua → 200（已知頭像網址仍可讀，接受）；匿名 `EP-PUBLIC` 不含 avatar 欄 | API JSON |
| PV-21 | BR-4、SEC-WEB-6 | S-edit、匿名 | `S-edit` `EP-SAVE`：標準檔案 + `bio` = `xss-text`、`tags` = [「a&b」]；匿名開啟 `/booking/{S-edit}` | `H-bio` 以純文字原樣顯示 `xss-text` 內容；未出現任何對話框（監聽 `dialog` 事件 0 次）；頁面 DOM 中 `H-bio` 內無 script / img 子元素 | `EP-SAVE` 200；`EP-SELF` `bio` 與送出字串逐字相同 | 截圖 + API JSON |

### 2.3 子模組 3：敏感詞（`journeys/forbidden-keywords.spec.ts`，前綴 `KW-`）

> 本 spec 的詞皆帶 `{k}`（§0.2）。`afterAll`：admin 以 `EP-KW-LIST`（關鍵字 `{k}`）找出本次所有詞並逐一 `EP-KW-DEL`。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KW-01 | AC-3.5、BR-16 | admin | 開啟 `R-ADMIN-KW`，`K-add-input` 填「 注射{k} 」（前後各 1 空白），點 `K-add-btn` | 清單出現「注射{k}」（無前後空白） | 頁面發出的 `EP-KW-ADD` → 201、詞 =「注射{k}」、回應含詞 id；敏感詞稽核查詢（該 id）恰 1 列：操作者 = admin、動作「新增」、詞 =「注射{k}」、時間為 UTC | 截圖 + API JSON |
| KW-02 | AC-3.5 | S-kw | KW-01 完成後立即 `EP-SAVE`：標準檔案 + `bio`=「提供注射{k}服務」 | — | 422 `PROFILE_FORBIDDEN_KEYWORD`、`payload.field=bio`、`payload.keyword`=「注射{k}」（新增後下一個請求即生效）；檔案不變 | API JSON |
| KW-03 | AC-3.4、BR-14 | 匿名 | 呼叫 `EP-PUBLIC`（`S-kw2`，KW-01 前已存「可協助注射{k}相關諮詢」）；開啟 `/booking/{S-kw2}` | `H-bio` 仍顯示「可協助注射{k}相關諮詢」 | 200、`bookability=BOOKABLE`、`bio`=「可協助注射{k}相關諮詢」（不追溯、不下架） | 截圖 + API JSON |
| KW-04 | AC-3.4、BR-14、BR-13 | S-kw2 | 開啟 `R-EDIT`，只把 `T-name` 改為「改名後」（自介不動），點 `T-save` | `T-error-bio` 顯示「內容含有禁止輸入之文字：注射{k}」；重新整理後 `T-name` 仍為原名 | 頁面發出的 `EP-SAVE` → 422、`field=bio`、`keyword`=「注射{k}」；檔案不變 | 截圖 + API JSON |
| KW-05 | AC-3.5、EX-18 | admin | `EP-KW-ADD` 依序送：(a) `""`；(b)「   」；(c)「 - - 」；(d) `中×15` + `{k}`（21 字） | — | 四次皆 400 `VALIDATION_FAILED`；`EP-KW-LIST`（關鍵字 `{k}`）結果與送出前相同 | API JSON |
| KW-06 | AC-3.5、BR-15 | admin | `EP-KW-ADD` 送 `中×14` + `{k}`（20 字） | — | 201；稽核 1 列 | API JSON |
| KW-07 | AC-3.5 前置、BR-16 | admin | `EP-KW-ADD` 依序新增「皮下{k}」「inject{k}」「住宿{k}」 | — | 三次皆 201；各自稽核恰 1 列 | API JSON |
| KW-08 | AC-3.5、EX-16 | admin | 在 `R-ADMIN-KW` 新增「皮 下{k}」 | `K-error` 顯示「此敏感詞已存在」；清單不變 | `EP-KW-ADD` → 409 `FORBIDDEN_KEYWORD_DUPLICATE` | 截圖 + API JSON |
| KW-09 | AC-3.5、EX-16 | admin | `EP-KW-ADD` 依序送「皮-下{k}」、「ＩＮＪＥＣＴ{K全}」 | — | 兩次皆 409 `FORBIDDEN_KEYWORD_DUPLICATE`；`EP-KW-LIST`（關鍵字 `{k}`）筆數與 KW-07 後相同 | API JSON |
| KW-10 | AC-3.1、EX-7 | S-kw | 開啟 `R-EDIT`，`T-bio` 填「可以做皮 下{k}注射」，點 `T-save` | `T-error-bio` 顯示「內容含有禁止輸入之文字：皮下{k}」；輸入內容保留在欄位內 | `EP-SAVE` → 422 `PROFILE_FORBIDDEN_KEYWORD`、`field=bio`、`keyword`=「皮下{k}」；檔案不變 | 截圖 + API JSON |
| KW-11 | AC-3.1、BR-13 | S-kw | `EP-SAVE` 標準檔案 + `bio` 依序為：(a)「皮-下{k}」；(b)「ＩＮＪＥＣＴ{K全}」；(c)「INJECT」+ `{k}` 轉大寫 | — | (a) 422、`keyword`=「皮下{k}」；(b)(c) 422、`keyword`=「inject{k}」；三次 `field=bio`；檔案不變 | API JSON |
| KW-12 | AC-3.2、BR-13 | S-kw | `EP-SAVE` 標準檔案 + 依序：(a) `displayName`=「皮下{k}保母」；(b) `tags`=[「老貓照護」, 「餵藥」, 「皮下{k}護理」] | — | (a) 422、`field=displayName`、`keyword`=「皮下{k}」；(b) 422、`field=tags`、`payload.index=2`、`keyword`=「皮下{k}」；檔案不變 | API JSON |
| KW-13 | AC-3.2、BR-4、BR-13 | S-kw | `EP-SAVE` 標準檔案 + `serviceAreas`=[（新北市, 板橋區）]、`bio`=「Hello，World！」 | — | 200；`EP-SELF` `bio` 逐字 =「Hello，World！」（全形標點與大小寫未被改寫）、`serviceAreas`=[（新北市, 板橋區）] | API JSON |
| KW-14 | AC-3.3、BR-13 | S-kw | `EP-SAVE` 標準檔案 + `bio`=「不提供住宿{k}服務」 | — | 422、`field=bio`、`keyword`=「住宿{k}」（子字串誤判接受） | API JSON |
| KW-15 | BR-13（多詞命中） | S-kw | `EP-SAVE` 標準檔案 + `bio`=「皮下{k}與住宿{k}」 | — | 422、`payload.keyword` 為單一字串，值 ∈ {「皮下{k}」, 「住宿{k}」}（取哪一個由 SD-SUPPLY 定） | API JSON |
| KW-16 | AC-3.6、BR-15 | admin | 在 `R-ADMIN-KW` 以 `K-search-input` 填「皮」、點 `K-search-btn` | 清單每列皆含「皮」；含「皮下{k}」；不含「注射{k}」 | `EP-KW-LIST`（關鍵字「皮」）→ 200；每筆詞都含「皮」；含「皮下{k}」；未帶 `size` 時每頁筆數上限 20 | 截圖 + API JSON |
| KW-17 | AC-3.6、EX-18 | admin | `EP-KW-LIST` 分別帶 `size=100`、`size=101` | — | `size=100` → 200；`size=101` → 400 `VALIDATION_FAILED` | API JSON |
| KW-18 | AC-3.6、BR-16 | admin | 在 `R-ADMIN-KW` 點「皮下{k}」列的 `K-delete-{id}` 並確認 | 該列消失 | `EP-KW-DEL` → 2xx；敏感詞稽核查詢（該 id）新增 1 列：操作者 = admin、動作「刪除」、詞 =「皮下{k}」；`EP-KW-LIST`（關鍵字「皮下{k}」）0 筆 | 截圖 + API JSON |
| KW-19 | AC-3.6、BR-15 | S-kw | KW-18 完成後立即 `EP-SAVE` 標準檔案 + `bio`=「可以做皮下{k}」 | — | 200（刪除後下一個請求即生效）；`EP-SELF` `bio`=「可以做皮下{k}」 | API JSON |
| KW-20 | AC-3.6、EX-17 | admin | `EP-KW-DEL` 依序：(a) 隨機產生的 UUID；(b) KW-18 已刪除的 id | — | 兩次皆 404 `NOT_FOUND` | API JSON |
| KW-21 | AC-3.7、EX-2 | S-kw、owner-X | 兩個 token 各呼叫 `EP-KW-LIST`、`EP-KW-ADD`（「越權{k}」）、`EP-KW-DEL`（「住宿{k}」的 id） | — | 6 次皆 403 `ROLE_MISMATCH`；`EP-KW-LIST`（admin，關鍵字「越權{k}」）0 筆；「住宿{k}」仍存在 | API JSON |
| KW-22 | AC-3.7、EX-1 | 匿名 | 不帶 token 呼叫同 KW-21 三個端點 | — | 3 次皆 401 `UNAUTHENTICATED` | API JSON |

### 2.4 模組（mock）：真後端造不出的回應與 Text Clamp（`public-profile.spec.ts`，前綴 `PM-`）

> `mockDemoSession(page, 'SITTER')`（PM-01~PM-07）或 `mockSessionApis(page)` 匿名（PM-08~PM-09）；`EP-SELF` 回 `S-edit` 形狀的檔案、`EP-PUBLIC` / E31 回 `BOOKABLE`；`afterEach` 呼叫 `assertNoUnmockedApi`（SD-FRONTEND-SPEC §4.1）。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PM-01 | AC-1.4、EX-12 | sitter | mock `EP-AVATAR` 回 503 `STORAGE_UNAVAILABLE`；以 `T-avatar-input` 選 `jpg500` | 顯示「檔案服務暫時無法使用，請稍後再試」；`T-avatar-img` 仍為原頭像 | `EP-AVATAR` 恰 1 次 | 截圖 + 請求紀錄 |
| PM-02 | AC-1.4、EX-12 | sitter | mock `EP-AVATAR` 回 500 `INTERNAL_ERROR` | 顯示 EX-12 文案或 SD-FRONTEND-SPEC 錯誤碼對照表的 500 文案；`T-avatar-img` 不變 | — | 截圖 |
| PM-03 | AC-1.3、EX-10 | sitter | mock `EP-AVATAR` 依序回 422 `AVATAR_FILE_TYPE_UNSUPPORTED`、422 `AVATAR_FILE_TOO_LARGE`（上傳合法 `jpg500` 讓前端放行） | 依序顯示「僅支援 JPG / PNG」、「圖片不可超過 2 MB」 | — | 截圖 ×2 |
| PM-04 | EX-13 | sitter | mock `EP-SAVE` 回 409（碼待 SD-SUPPLY 定）；點 `T-save` | 顯示「資料已變更，請重新載入」 | — | 截圖 |
| PM-05 | AC-1.2、EX-6 | sitter | mock `EP-SAVE` 依序回 400 `VALIDATION_FAILED` `field=tags`、`index=3`；`field=serviceAreas` | 第一次錯誤訊息出現在第 4 個標籤旁（`T-error-tags` 指向 `T-tag-3`）；第二次出現在 `T-error-serviceAreas` | — | 截圖 ×2 |
| PM-06 | EX-2、EX-4 | sitter | mock `EP-SAVE` 回 403 `ROLE_MISMATCH`；另一 test mock `EP-SELF` 回 404 `NOT_FOUND` 後開啟 `R-EDIT` | 依序顯示「請切換至保母身分」、「找不到保母資料」 | — | 截圖 ×2 |
| PM-07 | AC-3.2、EX-7 | sitter | mock `EP-SAVE` 回 422 `PROFILE_FORBIDDEN_KEYWORD`、`field=tags`、`index=1`、`keyword`=「皮下」 | 第 2 個標籤旁顯示「內容含有禁止輸入之文字：皮下」 | — | 截圖 |
| PM-08 | AC-2.7、BR-12 | 匿名 | mock `EP-PUBLIC` / E31 `BOOKABLE`，`bio` = N + 1 行（N = SD-FRONTEND-SPEC 收合行數，**待 X-7 補**）；開啟 `/booking/{sitterId}`；點 `H-bio-toggle`；再點一次 | 初始自介收合只顯示 N 行、`H-bio-toggle`=「顯示更多」；點擊後完整 N + 1 行、切換文字「隱藏內容」；再點回收合 | — | 截圖 ×3 |
| PM-09 | AC-2.7、BR-12 | 匿名 | 同 PM-08，`bio` = 恰 N 行 | 完整顯示，不出現 `H-bio-toggle` | — | 截圖 |

### 2.5 AC 追溯

| AC | 步驟 |
|----|------|
| AC-1.1 | 情境 1：PE-03、PE-11、PE-E05；情境 2：PE-04；情境 3：PE-05；情境 4：PE-06 |
| AC-1.2 | 情境 1：PE-07、PE-08、PE-09、PE-E02；情境 2：PE-10；情境 3：PE-12、PE-13；情境 4：PE-14、PE-15；情境 5：PE-16、PE-17；PM-05 |
| AC-1.3 | 情境 1：PE-18、PE-19；情境 2：PE-20；情境 3：PE-21；情境 4：PE-22；前端攔截 PE-23；PM-03 |
| AC-1.4 | PM-01、PM-02（畫面）；後端整合測試（§4） |
| AC-1.5 | 情境 1：PE-26、PE-27、PE-28；情境 2：PE-29；情境 3：PE-30；判斷順序 PE-E01 |
| AC-1.6 | PE-31、PE-32、PE-33、PE-34、PE-E03、PE-E04；PM-06 |
| AC-1.7 | 情境 1：PE-01、PE-02、PE-E01(d)；情境 2：PE-35、PE-36、PE-37；情境 3：PE-38、PE-39、PE-40 |
| AC-1.8 | 情境 1：PE-24、PE-25；情境 2：後端整合測試（§4） |
| AC-2.1 | 情境 1：PV-01、PV-02；情境 2：PV-03、PV-04、PV-05；PV-06 |
| AC-2.2 | PV-07 |
| AC-2.3 | 情境 1：PV-08；情境 2：PV-09、PV-10、PV-E01；情境 3：PV-11、PV-12；情境 4：PV-13；PV-14 |
| AC-2.4 | PV-15、PV-16 |
| AC-2.5 | PV-17、PV-18、PE-34 |
| AC-2.6 | PV-19 |
| AC-2.7 | PM-08、PM-09（待 SD-FRONTEND-SPEC X-7） |
| AC-3.1 | KW-10、KW-11；字面原詞見 §4 |
| AC-3.2 | KW-12、KW-13；PM-07 |
| AC-3.3 | KW-14 |
| AC-3.4 | KW-03、KW-04 |
| AC-3.5 | KW-01、KW-02、KW-05、KW-06、KW-07、KW-08、KW-09 |
| AC-3.6 | KW-16、KW-17、KW-18、KW-19、KW-20 |
| AC-3.7 | KW-21、KW-22 |
| AC-3.8 | 後端整合測試（§4） |

## 3. 權限與例外

> 已併入 §2 的 EX：EX-1（PE-33、KW-22）、EX-2（PE-31、PE-32、KW-21、PM-06）、EX-3（PE-06）、EX-4（PE-34、PM-06）、EX-5（PV-17、PV-18）、EX-6（PE-04、PE-07、PE-09、PE-12、PE-16、PM-05）、EX-7（KW-02、KW-04、KW-10~KW-15、PM-07）、EX-8（PE-26~PE-29）、EX-9（PE-02）、EX-10（PE-19、PE-20、PE-23、PM-03）、EX-11（PE-22）、EX-12（PM-01、PM-02）、EX-13（PM-04）、EX-14（PE-25）、EX-15（PE-37）、EX-16（KW-08、KW-09）、EX-17（KW-20）、EX-18（KW-05、KW-17）。EX-19 不適用（本卡不發通知）。
> 本節驗證 PRD-018 §3 的錯誤判斷順序（baseline §3.7 CQ-70）與 BR-5 的覆寫範圍，皆打真後端。PE-E01~E05 在 `journeys/public-profile-edit.spec.ts`（PE-E01 於 PE-27 之後執行，`S-lock` 已鎖定；該 spec 另需 `admin` 帳號新增 / 刪除「順序{k}」）；PV-E01 在 `journeys/public-profile-view.spec.ts`。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| PE-E01 | AC-1.5、AC-1.7、§3 判斷順序 | (a) `S-lock` 送 `EP-SAVE` 標準檔案 + `displayName` = `中×21`；(b) `S-lock` 送 `EP-SAVE` 標準檔案 + `bio` 含 `S-lock` 所在 spec 事先由 admin 新增的「順序{k}」；(c) `S-lock` 送 `EP-AVATAR` `html-as-jpg`；(d) `S-newlock`（顯示名稱未儲存、已鎖定）送 `EP-VIS PUBLIC` | (a) 400 `VALIDATION_FAILED`；(b) 422 `PROFILE_FORBIDDEN_KEYWORD`；(c) 422 `AVATAR_FILE_TYPE_UNSUPPORTED`；(d) 422 `PROFILE_INCOMPLETE`（400 / 422 皆先於 403 `SUBSCRIPTION_LOCKED`）；四次後檔案不變。「順序{k}」於 spec `afterAll` 刪除 |
| PE-E02 | AC-1.2、§3 判斷順序 | `S-edit` 送 `EP-SAVE`：`displayName` = `中×21`、`bio` 含 PE-E01 的「順序{k}」 | 400 `VALIDATION_FAILED`、`field=displayName`（400 先於 422 敏感詞） |
| PE-E03 | AC-1.6、§3 判斷順序 | `S-noprof` 送 `EP-SAVE`：`displayName=null` | 404 `NOT_FOUND`（404 先於 400） |
| PE-E04 | AC-1.6、§3 判斷順序 | owner-X 送 `EP-SAVE`：`displayName=null` | 403 `ROLE_MISMATCH`（先於 400） |
| PE-E05 | BR-5（頭像 / 公開不在整筆覆寫內）、BR-8 | 於 PE-02 之後，`S-new`（隱藏、無頭像）送 `EP-SAVE`：標準檔案，另在 body 多帶 visibility 欄 = `PUBLIC` 與 avatar 欄 = 外部網址 | 200（多送欄位被忽略，SD-SUPPLY 確認前以 §5-5 為準）；`EP-SELF` `displayName`=「測試保母」、visibility 欄仍 `HIDDEN`（儲存不自動公開）、avatar 欄不存在 |
| PV-E01 | BR-9、BR-10（檢視者取自 token） | 在 `journeys/public-profile-view.spec.ts`、PV-13 降級**之前**執行：owner-X（在 PRO 保母 `S-black` 全域黑名單內）以自己的 token 呼叫 `EP-PUBLIC`（`S-black`），URL 另帶 query `viewerId=owner-Y` | 200、`bookability=UNAVAILABLE`、不含檔案內容（query 被忽略） |

## 4. 不在 E2E 覆蓋的項目

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.4（GCS 上傳失敗 → 503、頭像不變；上傳後交易失敗 → 500、剛上傳物件已刪除或孤兒清除後不存在）、EX-12 | 正式站無法注入 GCS / 交易故障；E2E 只驗畫面文案（PM-01、PM-02） | 後端整合測試（GCS mock、交易失敗注入；類別名待 SD-SUPPLY §10 定），`@DisplayName` 以「PRD-018 AC-1.4」開頭 |
| AC-1.8-情境 2（刪除舊物件失敗仍 200，孤兒清除後 A1 不存在） | 需注入刪除失敗並觸發孤兒清除排程 | 後端整合測試；孤兒排程本身依 baseline §3.6 由其測試覆蓋 |
| AC-1.8-情境 1 的「孤兒清除排程執行後不存在」分支 | E2E 只輪詢 30 秒（PE-24）；排程時間推移無法在正式站控制 | 後端整合測試 |
| AC-1.3 / BR-6「multipart 請求總大小 > 21 MB → 400」 | 單檔 > 20 MB 已由 PE-22 驗；「單檔 ≤ 20 MB 但請求 > 21 MB」需多 part 構造，且正式站前置代理大小上限可能先擋 | 後端整合測試 |
| AC-3.1、AC-3.3、AC-3.4、AC-3.5、AC-3.6 的**字面原詞**（「皮下」「inject」「住宿」「注射」、「皮 下」「皮-下」「ＩＮＪＥＣＴ」） | 正式站共用詞庫，E2E 改用帶 `{k}` 的詞（§0.2）以免擋到真實保母 | 後端整合測試照 PRD 字面逐案驗證 |
| AC-3.8（新增敏感詞交易於寫稽核後失敗 → 500、詞庫無此詞、稽核 0 列）、BR-16 append-only | 需注入交易失敗；append-only 需嘗試更新 / 刪除稽核列 | 後端整合測試 |
| EX-13（`@Version` 衝突 → 409） | 只有本人可寫且同人多裝置不處理，正式站無法穩定製造；E2E 只驗畫面（PM-04） | 後端整合測試 |
| AC-1.8 / BR-20「不提供移除頭像」、AC-3.6 / BR-15「不提供修改敏感詞」 | PRD 明定不以 HTTP 斷言驗收不存在的端點 | `/sd-review` 核對 SD-SUPPLY API 清單（PRD-018 §9.1 X-8） |
| BR-15「不快取」在多個 Cloud Run 實例間成立 | KW-02、KW-19 只能打到當下路由到的實例，無法保證跨實例 | 後端整合測試 + SD-SUPPLY 審查（不得有記憶體快取） |
| BR-19 / PRD-019 我的最愛只顯示 `bookability` | 屬 PRD-019 畫面，PRD-018 §9.1 X-1 待 PRD-019 修訂 | TS-019 |
| AC-2.7 收合行數與 testid | SD-FRONTEND-SPEC 尚無 Text Clamp 規則（X-7）；PM-08、PM-09 於補齊前不得執行（標 skip 並註明 X-7） | SD-FRONTEND-SPEC 補規則後由 e2e-author 實作 |

## 5. 已知限制 / 待補

1. **SD-SUPPLY 尚未撰寫**：§0.1 的 `EP-*` 路徑、查詢 / multipart 欄名、avatar 欄與 visibility 欄欄名、服務區域項目鍵名、`EP-KW-DEL` 成功狀態碼、`EP-SAVE` `@Version` 衝突的 409 碼、`PROFILE_INCOMPLETE` 等 5 個建議錯誤碼的定案名稱（PRD-018 §5 末），以及 §0.3 所有標「待 SD-SUPPLY 定」的路由與 testid，SD-SUPPLY 核准後回填本 TS。舊 SD-018（`docs/sd/SD-018-public-profile-management.md`）的 testid（如 `sitter-profile-input-bio`、`sitter-profile-btn-save`）與現行 PRD 的 `sitter-profile-visibility-toggle` 命名不一致，本 TS 未採用，由 SD-SUPPLY 決定是否沿用。
2. **需要後端配合的測試支援**（建議併入 SD-SUPPLY §10「TS 需要的後端支援」，皆在 `/api/internal/test-data/**`、`X-Internal-Secret`、只接受 `@e2e-journey.test`）：
   - (a) **頭像物件清單**：依保母 userId 列出頭像前綴下所有 GCS 物件（物件鍵、`Content-Type`、大小）——PE-18~PE-29 的「無新物件」「只剩 A2」靠它。
   - (b) **敏感詞稽核查詢**：依詞 id 列出稽核列（操作者、時間、動作碼、詞 id、詞）——KW-01、KW-06、KW-07、KW-18。
   - (c) **cleanup 擴充**：刪除 `@e2e-journey.test` ADMIN 建立的敏感詞與其稽核列；刪除測試保母頭像前綴下**所有**物件（現行 SD-ORDER §10.4 只收 `profiles.avatar_url` 指向的當前頭像，更換殘留的舊物件與孤兒會漏）。
   - (d) **`provision-account` 新保母語意確認**：`roles=[SITTER]` 建立的保母 profile 須為 `HIDDEN` 且公開顯示名稱未儲存（`provision-account.displayName` 不得寫進公開檔案的顯示名稱），否則 PE-01、PE-02、PE-E01(d) 無法成立。
   - (e) **`sitter-setup.profileVisible` 與 BR-8**：本 TS 不使用它設公開；SD-SUPPLY 需決定是否保留（若保留，應在顯示名稱未儲存時拒絕，避免造出「公開但無名稱」的資料）。
   - (f) **已註銷帳號**（`S-del`）：走 PRD-000 註銷真實流程（SD-IDENTITY 端點待定）或由 `provision-account` 提供註銷選項，待 SD-IDENTITY 決定。
   - (g) **服務區域內建清單**：PE-16、PE-17 需取 30 個合法（縣市, 行政區）；清單由 SD-SUPPLY 定義，需確認前端 / spec 取得方式（共用常數檔或查詢 API）與縣市寫法（「臺」/「台」）。
3. **PRD-017 停權 / 解除停權的 ADMIN 端點**（PV-03、PV-05）屬 SD-TRUST，尚未定；暫以 `sitter-setup suspended` 代替，SD-TRUST 定案後改用真實端點（才能真正驗證「停權不改寫公開設定」）。
4. **敏感詞污染正式站**：E2E 以 `{k}` 後綴降低影響，但新增到 `afterAll` 刪除之間仍為全站生效；若 spec 中途失敗，殘留詞由 (2c) cleanup 清除。已決（使用者 2026-12-07）：接受在正式站新增帶 `{k}` 後綴的測試詞；正式上線後若評估有風險，改為只在後端整合測試驗證。
5. **`EP-SAVE` 多送未知欄位（PE-E05）**：NFR-003 SEC-INPUT-2.3 只明定多送 `sitterId` 被忽略；多送 visibility / avatar 欄時回 200（忽略）或 400 未定，建議預設 200 忽略，待 SD-SUPPLY 定。
6. **PV-E01** 為安全迴歸，PRD 未直接定義 query 帶檢視者 id 的行為，依 BR-9「同一檢視者」與 baseline §1.2「身分取自 token」驗證。
7. **公開頭像邊緣快取**：舊頭像網址刪除後匿名 `GET` 仍可能命中快取回 200，故「物件不存在」只用 (2a) 斷言；PV-20 斷言「仍可讀」不受快取影響。

## 6. 本測試發現並修復的真實 bug

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|

> 舊版 TS-018 記錄的兩筆版面 bug（2026-10-26 fix-batch14：公開檔案設定頁 390px 頭像壓扁 / 新增鈕溢出；敏感詞管理「搜尋」斷行）保留在 git 歷史，迴歸測試仍在 `ui-layout-contrast.spec.ts`「N5」；本版重寫後的頁面若重建，該兩項由 e2e-author 確認仍適用。

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-07 | 依 Approved 的 PRD-018（23 條 AC，含 84aef6d AC-1.2 情境 4 emoji / C++ 斷言）全文重寫：改用新範本；三支旅程 spec（前綴 `PE-` / `PV-` / `KW-`）+ 一支 mock spec（`PM-`）；對外讀取共用 PRD-005 §4.1 / SD-ORDER E31 的五種 `bookability`，刪除「保母休息中」、`isVisible`、`isOpen`、`gated` 斷言；SD-SUPPLY 未撰寫，端點與 testid 以代號表示並列 §5；敏感詞 E2E 以 `{k}` 後綴避免污染正式站。狀態 Draft | PRD-018 §9.1 X-6；PRD-018 核准 |
