# TS-018: 保母公開檔案與標籤管理

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 對應 PRD | PRD-018（Approved 2026-12-07，含 84aef6d AC-1.2 情境 4 核准後小修、2026-12-07 BR-13 Cf / Mn 與 §3 檢視者依 token 的核准後小修）；前置 / 交叉驗證另用到 PRD-005（§4.1 可預約判斷、E31）、PRD-006（報價，AC-1.7 情境 3）、PRD-017（停權 T4 / T5）、PRD-000（帳號註銷，AC-2.5） |
| 對應 SD | SD-SUPPLY（Approved 2026-12-10：SP1–SP6、SK1–SK3、SC1、ST1–ST2、§9 testid、§10.3 代號對照、§10.4 待補回覆）；SD-TRUST（Approved 2026-12-10：K7、K8 停權 / 解除、KT3 帳號註銷、K9 保母端橫幅）；SD-ORDER E1、E2、E6、E31、§6.1（null 欄位不輸出）、§9.1 `/booking/:sitterId` testid、§10.4（`provision-account`、`sitter-setup`、cleanup） |
| 類型 | 旅程（打真後端，§2.1–§2.3、§3）：權限、鎖定、判斷順序、公開 / 隱藏轉移、與 E31 一致性、敏感詞即時生效都要真後端；模組（mock，§2.4）：真後端造不出的回應（503 / 500 / 409 `ORDER_BUSY`）與 Text Clamp |
| 自動化路徑 | 旅程 `frontend/e2e/journeys/public-profile-edit.spec.ts`（§2.1、§3 PE-E01~E05）；`frontend/e2e/journeys/public-profile-view.spec.ts`（§2.2、§3 PV-E01）；`frontend/e2e/journeys/forbidden-keywords.spec.ts`（§2.3）；模組 `frontend/e2e/public-profile.spec.ts`（§2.4，須 `assertNoUnmockedApi`）；fixture 於執行時產生（`frontend/e2e/support/imageFixtures.ts` `profileFixture`），不放 `frontend/e2e/fixtures/public-profile/` |
| 自動化狀態 | ✅ 已自動化（2026-12-10；mock spec 本機綠燈，三支旅程 spec 待 e2e-runner 對正式站執行） |

> TS 只依 PRD 與 SD 撰寫，**不得參考程式碼**——照程式寫出的 TS 只會把 bug 驗證成規格。
> PRD-018 卡首規定以「AC-x.y-情境 n」逐列對應，本 TS 的 AC 欄照此寫法；AC 無情境分隔者寫 `AC-x.y`。
> 取代舊版 TS-018（依舊 AC-1~AC-7，斷言「保母休息中」、`isVisible`、`isOpen`，PRD-018 §9.1 X-6）。
> 2026-12-10 起，原佔位代號（`EP-*`、`R-*`、`T-*`、`H-*`、`K-*`）已依 SD-SUPPLY §10.3 換成定案路徑 / testid；舊代號對照見 §5.1。`SP*`、`SK*`、`ST*`、`SC1` 為 SD-SUPPLY 的正式端點代號（與 SD-ORDER 的 E31 同一用法）。

---

## 0. 共用約定

### 0.1 端點（SD-SUPPLY §6.2 定案）

| 代號 | 定案路徑 | 呼叫者 | 備註 |
|------|---------|-------|------|
| `SP1` | `GET /api/sitter/profile` | SITTER 本人 | 回 `sitterId`、`visibility`、`displayName`、`avatarUrl`、`bio`、`tags`、`serviceAreas`；無列時 `{ sitterId, visibility: HIDDEN, tags: [], serviceAreas: [] }`；讀取不建列 |
| `SP2` | `PUT /api/sitter/profile` | SITTER 本人 | body 四鍵 `displayName`、`bio`、`tags`、`serviceAreas`（整筆覆寫）；未知欄位忽略回 200；成功回應同 SP1 |
| `SP3` | `POST /api/sitter/profile/avatar` | SITTER 本人 | multipart part `file`；成功回應同 SP1 |
| `SP4` | `PUT /api/sitter/profile/visibility` | SITTER 本人 | body `visibility`（`PUBLIC` / `HIDDEN`）；成功回應同 SP1 |
| `SP5` | `GET /api/sitters/{sitterId}/profile` | 任何人（匿名可） | 完整（`SELF` / `PAUSED` / `BOOKABLE`）：`sitterId`、`bookability`、`displayName`、`avatarUrl`、`bio`、`tags`、`serviceAreas`；受限（`NOT_VERIFIED` / `UNAVAILABLE`）：**只有** `sitterId`、`bookability` 兩鍵；永不輸出 `isOpen`、`gated`、`visibility`、`kycStatus`、`suspended`；檢視者依 token `userId`（不看 `currentRole`） |
| `SP6` | `GET /api/service-areas` | 已登入任一角色 | `{ version, cities: [ { city, districts[] } ] }`；縣市正式寫法「臺」 |
| `SK1` | `GET /api/admin/forbidden-keywords?q=&page=&size=` | ADMIN | `q` 原詞不分大小寫子字串、不正規化；`size` 預設 20、上限 100；回 `content[].keywordId` / `keyword` / `createdAt`、`page`、`size`、`totalElements` |
| `SK2` | `POST /api/admin/forbidden-keywords` | ADMIN | body `keyword`；201 `{ keywordId, keyword, createdAt }`；409 payload `existingKeywordId`、`existingKeyword` |
| `SK3` | `DELETE /api/admin/forbidden-keywords/{keywordId}` | ADMIN | **204** 無 body；不存在 404 |
| `K7`、`K8` | `POST /api/admin/kyc/sitters/{sitterId}/suspend`（`suspendReason`）、`.../unsuspend`（`unsuspendReason`） | ADMIN | SD-TRUST §6.3 |
| `KT3` | `POST /api/internal/test-data/accounts/{userId}/close` | 內部（`X-Internal-Secret`） | SD-IDENTITY 擁有，SD-TRUST 本次發布過渡實作；204 |
| `ST1` | `GET /api/internal/test-data/sitters/{sitterId}/avatar-objects` | 內部 | `{ objects: [ { objectKey, contentType, sizeBytes, createdAt } ] }`（`avatars/{sitterId}/` 下全部物件，含未被參照者）；非測試帳號 404 |
| `ST2` | `GET /api/internal/test-data/forbidden-keywords/{keywordId}/audits` | 內部 | `{ audits: [ { action, operatorUserId, keywordId, keyword, createdAt } ] }`（`createdAt` 升冪）；操作者非測試帳號 404 |
| `SC1` | `POST /api/internal/cron/storage/avatar-orphans?sitterId=` | 內部 | 頭像孤兒清除；寬限期 1 小時（E2E 不依賴，§4） |
| E31 | `GET /api/sitters/{sitterId}/booking-context` | 任何人 | SD-ORDER E31 |
| E1 / E2 / E6 | 建單 / 訂單詳情 / 報價 | OWNER / 雙方 / SITTER | SD-ORDER |

### 0.2 欄位與比對規則

| 項目 | 約定 |
|------|------|
| 檔案欄位 | `displayName`、`bio`、`tags`、`serviceAreas`、`avatarUrl`、`visibility`（值 `PUBLIC` / `HIDDEN`）；服務區域項目 `{ "city", "district" }`，下文寫成（縣市, 行政區） |
| null 欄位 | 值為 null 的欄位不輸出（SD-GLOBAL-SPEC §2.6 / SD-SUPPLY §6.1）；斷言「= null」一律寫成「欄位不存在」；`tags`、`serviceAreas` 在完整檔案中一律輸出陣列（可為 `[]`） |
| 「檔案不變」查法 | 步驟前後各以本人 token 呼叫 `SP1`，`displayName`、`bio`、`tags`（含順序）、`serviceAreas`、`avatarUrl`、`visibility` 完全相同 |
| 「不含檔案內容」 | `SP5` 回應鍵集合恰為 {`sitterId`, `bookability`}；原始 body 字串不含「保母休息中」、也不含該保母已儲存的顯示名稱與自介文字 |
| 「回應一致」 | 比對 `SP5` body 全部鍵與值，排除 `sitterId`、`traceId`、`timestamp`（PRD-018 §4.4 步驟 4、AC-2.3 情境 2） |
| 字數 | 一律以 Unicode code point 計（BR-1）；`中×n` = n 個「中」字；`前後空白` = 前後各 2 個半形空白 |
| 不可見字元記法 | `{U+200B}`（零寬空格，Cf）、`{U+034F}`（組合用字形連接符，Mn）表示在該位置插入該 code point |
| 日期 | `D+n` = 今天 + n 天，「今天」取 E31 `serverTime` 換算 Asia/Taipei（同 TS-005 §0） |
| 敏感詞後綴 `{k}` | 敏感詞庫為全站共用，E2E 打正式站。為不擋到真實保母，E2E 新增的詞一律為「AC 範例詞 + `{k}`」，`{k}` = 每次執行產生的 6 個小寫英文字母（例 `皮下qwerty`）；全形版本 `{K全}` = `{k}` 轉全形大寫（例 `ＱＷＥＲＴＹ`）。AC 的原詞（「皮下」「inject」「住宿」「注射」）由後端整合測試照字面驗證（§4）。spec 的 `afterAll` 以 `SK3` 刪除本次新增的詞 |
| 標準檔案 | `SP2` body：`displayName`「測試保母」、`bio`「標準自介」、`tags` [「老貓照護」]、`serviceAreas` [（臺北市, 大安區）]。「標準檔案 + X」= 只把 X 換掉、其餘照標準檔案 |
| 頭像物件查法 | (a) 匿名 `GET` `avatarUrl`（不帶任何標頭）→ 看狀態碼與回應 `Content-Type`；(b) `ST1` 列出該保母 `avatars/{sitterId}/` 下所有物件。公開物件可能被 Google 邊緣快取（`max-age=3600`），「物件已不存在」只用 (b) 斷言，不用 (a)（SD-SUPPLY §10.4 #7） |
| 稽核查法 | `ST2`（依 `keywordId`）；`action` 新增 `FORBIDDEN_KEYWORD_ADDED`、刪除 `FORBIDDEN_KEYWORD_DELETED` |
| 頭像上傳方式 | 前端一律把選取的檔案重新編碼為 JPEG（品質 0.9、長邊 ≤ 1024 px，SD-SUPPLY §9.2），UI 上傳的 bytes ≠ fixture。大小邊界與格式判定一律以 API 直送 fixture 驗（SD-SUPPLY R-8）；UI 上傳只斷言成功與送出的 part `Content-Type: image/jpeg` |

### 0.3 畫面（SD-SUPPLY §9.1、§9.3 定案）

| 畫面 | 路由 | testid |
|------|------|--------|
| 保母公開檔案編輯 | `/sitter/profile-settings` | `sitter-profile-input-display-name`、`sitter-profile-input-bio`、`sitter-profile-bio-hint`；`sitter-profile-input-tag`、`sitter-profile-btn-add-tag`、`sitter-profile-tag-{n}`、`sitter-profile-btn-remove-tag-{n}`；`sitter-profile-input-city`、`sitter-profile-input-district`、`sitter-profile-btn-add-area`、`sitter-profile-area-{n}`、`sitter-profile-btn-remove-area-{n}`（`n` 0 起）；`sitter-profile-input-avatar`、`sitter-profile-avatar-img`；`sitter-profile-btn-save`、`sitter-profile-btn-preview`；`sitter-profile-error-{field}`（`displayName`、`bio`、`tags`、`serviceAreas`、`avatar`；`tags` / `serviceAreas` 帶 `index` 時渲染在 `sitter-profile-tag-{index}` / `sitter-profile-area-{index}` 列內）、`sitter-profile-page-error`；`sitter-profile-hidden-hint`、`sitter-profile-visibility-toggle` |
| 預約頁（= 公開檔案頁，BR-9） | `/booking/{sitterId}`（舊 `/sitter/{sitterId}/profile` 以 `replace` 轉址至此） | 頁首 `public-booking-sitter-name`、`public-booking-sitter-avatar`、`public-booking-sitter-bio`、`public-booking-sitter-bio-toggle`、`public-booking-sitter-tags`、`public-booking-sitter-tag-{n}`、`public-booking-sitter-areas`、`public-booking-sitter-area-{n}`；SD-ORDER §9.1 的 `public-booking-unavailable-message`、`public-booking-plan-card-{planId}`、`public-booking-btn-submit` |
| ADMIN 敏感詞庫管理（入口屬 PRD-020） | `/admin/forbidden-keywords` | `admin-keyword-input-search`、`admin-keyword-btn-search`、`admin-keyword-input-add`、`admin-keyword-btn-add`、`admin-keyword-row-{keywordId}`、`admin-keyword-btn-delete-{keywordId}`、`admin-keyword-dialog-delete-confirm`、`admin-keyword-error`、`admin-keyword-empty`、`admin-keyword-btn-prev`、`admin-keyword-btn-next`、`admin-keyword-page-label` |

**畫面觀察規則**

| 項目 | 規則 |
|------|------|
| 公開 / 隱藏切換鈕狀態 | `sitter-profile-visibility-toggle`（`role="switch"`）的 `data-visibility`（`PUBLIC` / `HIDDEN`）與 `aria-checked`（`"true"` = 公開、`"false"` = 隱藏），值永遠是伺服器確認後的值；請求中 `aria-busy="true"` 且 disabled |
| 預約頁頁首 | 只依 SP5 `bookability` 渲染；`NOT_VERIFIED` / `UNAVAILABLE` 時不渲染任何 `public-booking-sitter-*` |
| 預設頭像 | 無頭像時 `public-booking-sitter-avatar` 帶 `data-default="true"`；有頭像時無此屬性且圖片來源 = `avatarUrl` |
| 區域文字 | `public-booking-sitter-area-{n}` 文字固定「{city}{district}」（例「臺北市大安區」，中間無空白） |
| 自介收合 | Text Clamp 5 行（SD-SUPPLY §9.4）：超過 5 行才出現 `public-booking-sitter-bio-toggle`（收合「顯示更多」、展開「隱藏內容」、`aria-expanded` 同步） |
| 輸入上限（前端） | 顯示名稱 > 20、自介 > 1000、標籤 > 10 字或 > 10 個、區域 > 30 項時欄位下方立即顯示錯誤並停用 `sitter-profile-btn-save`，不送出 |
| 保母端頁面 | 保母端每頁 `AppHeader` 會呼叫 SD-TRUST `K9`（`GET /api/sitter/kyc/summary`）；mock spec 須一併 mock |

**錯誤碼文案**（SD-SUPPLY §9.5 定案）：400 `displayName` 空白「請輸入顯示名稱」、超長「最多 20 字」；`bio`「最多 1000 字」；`tags` 帶 `index`「標籤最多 10 字」/「標籤不可空白」、無 `index`「最多 10 個標籤」；`serviceAreas` 帶 `index`「請重新選擇服務區域」、無「最多 30 個服務區域」；SP3 400 / `AVATAR_FILE_TOO_LARGE`「圖片不可超過 2 MB」；`AVATAR_FILE_TYPE_UNSUPPORTED`「僅支援 JPG / PNG」；403 `ROLE_MISMATCH`「請切換至保母身分」；403 `SUBSCRIPTION_LOCKED`「帳號目前無法變更公開檔案」；404（SP1–SP4）「找不到保母資料」；404（SP5）「找不到此保母」；409 `ORDER_BUSY`「資料已變更，請重新載入」；409 `FORBIDDEN_KEYWORD_DUPLICATE`「此敏感詞已存在」（附既有詞）；422 `PROFILE_FORBIDDEN_KEYWORD`「內容含有禁止輸入之文字：{keyword}」；422 `PROFILE_INCOMPLETE`「請先填寫顯示名稱並儲存」；SP3 503 / 500「檔案服務暫時無法使用，請稍後再試」。

## 1. 前置資料

> 不寫死 UUID。每支 spec 自己 provision（同名代號在不同 spec 各自建立），可獨立重跑。帳號 email 為 `{代號}-{runId}@e2e-journey.test`，以 SD-ORDER §10.4 `provision-account`（`roles[]`、`sitterProfile`）建立後走真實登入取 token；`provision-account` 對 SITTER **不建**公開檔案列、不寫公開顯示名稱（SD-SUPPLY §10.2），所以新保母天然為 `HIDDEN` 且名稱未儲存。`sitter-setup` 為 upsert（只覆寫出現欄位）。檔案內容一律以真實 `SP2` / `SP3` / `SP4` 建立，**不使用** `sitter-setup.profileVisible`（該欄保留但會自動補名稱，SD-SUPPLY D-9）；只有「改 KYC / 等級 / 訂閱 / 門禁 / 停權」用 `sitter-setup`。
> 「已備檔」= 呼叫者以本人 token 做 `SP2`（標準檔案或該列指定內容）→ 200；「已公開」= 再 `SP4 PUBLIC` → 200。兩者都必須在鎖定 / 停權之前完成。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `S-new` | SITTER | `provision-account`（`roles=[SITTER]`），不呼叫 `sitter-setup`、不備檔 | 新保母：`HIDDEN`、顯示名稱未儲存、KYC `UNVERIFIED` |
| `S-newlock` | SITTER | 同 `S-new`，另 `sitter-setup`：`subscriptionExpiresAt=D-1` | 新保母且鎖定 |
| `S-edit` | SITTER | `sitter-setup`：`tier=FREE`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`；已備檔（`displayName`「小明」、`bio`「初始自介」、`tags` [「老貓照護」, 「餵藥」]、`serviceAreas` [（臺北市, 大安區）]）、已公開 | 可預約 |
| `S-other` | SITTER | 同 `S-edit`，`displayName`「另一位保母」 | BOLA 對照 |
| `S-pending` | SITTER | 同 `S-edit` 但 `kycStatus=PENDING_REVIEW`，只備檔不公開 | 審核中 |
| `S-av` | SITTER | 同 `S-edit`，無頭像 | — |
| `S-av2` | SITTER | 同 `S-edit`，另以 API `SP3` 上傳 `jpg500` → 200（物件 A1，網址 U1） | 已有頭像 |
| `S-lock` | SITTER | 同 `S-av2`（已備檔、已公開、有頭像），之後 `sitter-setup`：`subscriptionExpiresAt=D-1` | 訂閱逾期鎖定、公開 |
| `S-susp` | SITTER | 同 `S-av2`，之後 `sitter-setup`：`suspended=true` | ADMIN 停權、公開 |
| `S-vis` | SITTER | `sitter-setup`：`tier=FREE`、`kycStatus=VERIFIED`、`subscriptionExpiresAt=D+30`、`gatekeeper.globalWhitelist=[]`；不備檔 | 隱藏、顯示名稱未儲存、本月 0 張 `CONFIRMED` |
| `S-ho` | SITTER | 同 `S-edit`，另 `sitter-setup`：`payoutAccount` 四欄、`plans` = P1（單價 500、CAT） | 已公開、可報價 |
| `S-bk` | SITTER | 同 `S-ho`；已備檔（`displayName`「公開保母」、`bio`「第一行」換行「第二行」、`tags` [「老貓照護」, 「餵藥」]、`serviceAreas` [（臺北市, 大安區）, （新北市, 板橋區）]）、API `SP3` `jpg500`、已公開 | `BOOKABLE` |
| `S-bk2` | SITTER | 同 `S-bk`（`displayName`「停權保母」；`kycStatus=VERIFIED` 由 `sitter-setup` 設定，無 KYC 紀錄亦可停權，SD-TRUST §3.3） | 之後以 PRD-017 停權（真實 `K7`） |
| `S-kyc` | SITTER | 同 `S-bk`，`kycStatus=PENDING_REVIEW`（`sitter-setup` 仍接受，SD-TRUST 決策 13），`displayName`「待審保母」、`bio`「待審自介內容」，已公開 | `NOT_VERIFIED` |
| `S-hidden` | SITTER | 同 `S-bk`，`displayName`「隱藏保母」，只備檔不公開 | `UNAVAILABLE`（隱藏） |
| `S-black` | SITTER | 同 `S-bk`，`tier=PRO`、`gatekeeper.globalBlacklist=[owner-X]`，`displayName`「黑名單保母」 | PRO 黑名單生效 |
| `S-gwl` | SITTER | 同 `S-bk`，`tier=ULTIMATE`、`gatekeeper.globalWhitelist=[owner-X]`，`displayName`「白名單保母」 | ULTIMATE 白名單生效 |
| `U` | OWNER + SITTER | `provision-account`（`roles=[OWNER, SITTER]`）；`sitter-setup`：`tier=FREE`、`kycStatus=PENDING_REVIEW`、`subscriptionExpiresAt=D+30`、`plans` = P1；以 SITTER token 備檔（`displayName`「雙角色保母」），不公開；之後 `sitter-setup`：`subscriptionExpiresAt=D-1`；以 `POST /api/auth/switch-role`（`targetRole=CLIENT` / `SITTER`；後端不收 `OWNER`）分別取得飼主 / 保母身分的 token | 隱藏、審核中、鎖定 |
| `S-noprof` | SITTER | `provision-account`（`roles=[SITTER]`、`sitterProfile=false`） | 有 SITTER 角色無保母 profile |
| `S-del` | SITTER | 同 `S-edit`（已公開），之後 `KT3` 註銷（無未結束訂單） | 已註銷 |
| `O-only` | OWNER | `provision-account`（`roles=[OWNER]`） | 只有 OWNER profile |
| `S-kw`、`S-kw2` | SITTER | 同 `S-edit`；`S-kw2` 的 `bio` =「可協助注射{k}相關諮詢」（在 KW-01 新增「注射{k}」**之前**備檔） | 已公開 |
| `owner-X`、`owner-Y`、`owner-H` | OWNER | `owner-setup`：各 1 隻貓 | — |
| `admin` | ADMIN | `provision-account`（`roles=[ADMIN]`） | — |

### 1.2 測試檔案（fixture，由 e2e-author 放在 `frontend/e2e/fixtures/public-profile/`）

| 代號 | 內容 |
|------|------|
| `jpg500`、`png300` | 約 500 KB 合法 JPEG、約 300 KB 合法 PNG |
| `jpg2097152`、`jpg2097153` | 恰 2,097,152 / 2,097,153 bytes 的合法 JPEG（尾端填充；只用於 API 直送） |
| `html-as-jpg` | 內容為 HTML 文字，檔名 `a.jpg`，上傳時宣告 `Content-Type: image/jpeg` |
| `svg-as-png` | 內容為 SVG（含 script 元素），檔名 `b.png`，宣告 `image/png` |
| `webp300` | 合法 WebP（不在白名單） |
| `png-as-jpg` | `png300` 的內容，檔名 `c.jpg`，宣告 `image/jpeg` |
| `big20m1` | 20,971,521 bytes（20 × 1,048,576 + 1）的合法 JPEG |
| `jpg3m`、`gif100` | 約 3 MB JPEG、約 100 KB GIF（只用於前端攔截：原檔 > 2,097,152 bytes / 非 JPG・PNG 時前端不送出） |
| `xss-text` | 含 script 標籤、帶 onerror 屬性的 img 標籤、以及 `javascript:` 連結的字串（總長 ≤ 200 字） |

清除：`cleanup-e2e-journeys`（SD-SUPPLY §10.2）刪除測試保母的 `sitter_profile_tags`、`sitter_profile_service_areas`、`sitter_public_profiles`、GCS `avatars/{sitterId}/` **整個前綴**（含被更換的舊物件與孤兒），以及測試 ADMIN 建立的 `forbidden_keywords` 與其 `forbidden_keyword_audits`。

## 2. 測試步驟

### 2.1 子模組 1：檔案編輯（`journeys/public-profile-edit.spec.ts`，前綴 `PE-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PE-01 | AC-1.7-情境 1 | S-new | 登入後開啟 `/sitter/profile-settings` | `sitter-profile-hidden-hint` 顯示「您的預約頁目前為隱藏」；`sitter-profile-input-display-name` 為空；`sitter-profile-visibility-toggle` `data-visibility="HIDDEN"`、`aria-checked="false"` | 頁面發出的 `SP1` → 200、`visibility=HIDDEN`、`displayName` / `avatarUrl` / `bio` 不存在、`tags=[]`、`serviceAreas=[]` | 截圖 + API JSON |
| PE-02 | AC-1.7-情境 1、EX-9 | S-new | 不填任何欄位，點 `sitter-profile-visibility-toggle` 切公開 | `sitter-profile-page-error`「請先填寫顯示名稱並儲存」；切換鈕回到 `data-visibility="HIDDEN"`、`aria-checked="false"`；`sitter-profile-hidden-hint` 仍在 | 頁面發出的 `SP4`（`visibility=PUBLIC`）→ 422 `PROFILE_INCOMPLETE`、`payload.field=displayName`；`SP1` `visibility` 仍 `HIDDEN` | 截圖 + API JSON |
| PE-03 | AC-1.1-情境 1 | S-edit | 開啟 `/sitter/profile-settings`；`sitter-profile-input-display-name` 改為「 小明保母 」（前後各 1 空白）、`sitter-profile-input-bio` 改為「你好，我是小明。」、以 `sitter-profile-btn-remove-tag-{n}` 移除兩個標籤後以 `sitter-profile-input-tag` + `sitter-profile-btn-add-tag` 新增「怕生貓」、以 `sitter-profile-btn-remove-area-0` 移除（臺北市, 大安區）後於 `sitter-profile-input-city` 選「新北市」、`sitter-profile-input-district` 選「板橋區」、點 `sitter-profile-btn-add-area`；點 `sitter-profile-btn-save` | 儲存成功；重新整理後 `sitter-profile-input-display-name`=「小明保母」、`sitter-profile-input-bio`=「你好，我是小明。」、只有 `sitter-profile-tag-0`「怕生貓」、只有 `sitter-profile-area-0`（含「新北市」「板橋區」）；`sitter-profile-bio-hint` 顯示「建議 100–500 字」 | 頁面發出的 `SP2` 恰 1 次，body 恰含四鍵、不含 `sitterId`、`version`；回應 200；`SP1`：`displayName`=「小明保母」、`bio`=「你好，我是小明。」、`tags`=[「怕生貓」]、`serviceAreas`=[（新北市, 板橋區）] | 截圖 + API JSON |
| PE-04 | AC-1.1-情境 2、BR-5、EX-6 | S-edit | 以標準檔案為基準，各送一次 `SP2`：(a) 拿掉 `serviceAreas` 鍵；(b) 拿掉 `bio` 鍵；(c) `displayName=null`；(d) `tags=null`；(e) `serviceAreas=null` | — | 五次皆 400 `VALIDATION_FAILED`，`payload.field` 依序 = `serviceAreas`、`bio`、`displayName`、`tags`、`serviceAreas`；檔案不變 | API JSON |
| PE-05 | AC-1.1-情境 3、BR-5 | S-edit | 依序 `SP2`：標準檔案 + `bio=null`；標準檔案（還原）；標準檔案 + `bio=""`；標準檔案 + `bio`=「   」（只有空白） | 最後開啟 `/booking/{S-edit}`：`public-booking-sitter-name` =「測試保母」，不出現 `public-booking-sitter-bio` | 四次皆 200；第 1、3、4 次後 `SP1` 與匿名 `SP5` 的 `bio` 皆不存在；第 2 次後 `bio`=「標準自介」 | 截圖 + API JSON |
| PE-06 | AC-1.1-情境 4、EX-3 | S-edit、S-other | 記錄 `S-other` 的 `SP1`；`S-edit` 以自己的 token 送 `SP2`（標準檔案 + `displayName`「改名測試」），body 另帶 `sitterId`=S-other、URL 另帶 query `sitterId=S-other` | — | 200；`S-edit` 的 `SP1` `displayName`=「改名測試」；`S-other` 的 `SP1` 與記錄完全相同 | API JSON |
| PE-07 | AC-1.2-情境 1、EX-6 | S-edit | `SP2` 標準檔案 + `displayName` 分別為：(a) `""`；(b)「   」；(c) `中×21` | — | 三次皆 400 `VALIDATION_FAILED`、`payload.field=displayName`，(c) `payload.max=20`；檔案不變 | API JSON |
| PE-08 | AC-1.2-情境 1、BR-1 | S-edit | `SP2` 標準檔案 + `displayName` = `前後空白` + `中×20` | — | 200；`SP1` `displayName` = `中×20`（長度 20，無前後空白） | API JSON |
| PE-09 | AC-1.2-情境 1、EX-6（前端即時檢查） | S-edit | 開啟 `/sitter/profile-settings`，`sitter-profile-input-display-name` 輸入 `中×21` | `sitter-profile-error-displayName`「最多 20 字」立即出現；`sitter-profile-btn-save` disabled；重新整理後欄位為前一次儲存值 | 頁面未發出 `SP2`；檔案不變（伺服器端 400 由 PE-07 驗） | 截圖 + 請求紀錄 |
| PE-10 | AC-1.2-情境 2、BR-1 | S-edit | `SP2` 標準檔案 + `bio` = `中×1001`；再送 `bio` = `中×1000` | — | 第一次 400 `VALIDATION_FAILED`、`field=bio`、`max=1000`、檔案不變；第二次 200、`SP1` `bio` 長度 1000 | API JSON |
| PE-11 | AC-1.1、BR-1 | S-edit | 開啟 `/sitter/profile-settings`，`sitter-profile-input-bio` 輸入 50 字（少於建議值）後點 `sitter-profile-btn-save` | `sitter-profile-bio-hint` 仍顯示「建議 100–500 字」；儲存成功、無錯誤訊息（旁註不擋） | `SP2` 200 | 截圖 + API JSON |
| PE-12 | AC-1.2-情境 3、EX-6 | S-edit | `SP2` 標準檔案 + `tags` 分別為：(a) 4 個，第 4 個 = `中×11`；(b) 11 個互不相同各 2 字；(c) 11 個，其中第 10、11 個相同（去重後 10 個）；(d) [「老貓照護」, 「   」] | — | (a) 400 `VALIDATION_FAILED`、`field=tags`、`payload.index=3`、`max=10`；(b)(c) 400 `field=tags`、`max=10`、無 `index`（上限依去重前計數）；(d) 400 `field=tags`、`index=1`；四次後檔案不變 | API JSON |
| PE-13 | AC-1.2-情境 3 | S-edit | `SP2` 標準檔案 + `tags` = 10 個互不相同、各 10 字（例 `甲×10`、`乙×10`…） | — | 200；`SP1` `tags` 長度 10、順序與送出相同 | API JSON |
| PE-14 | AC-1.2-情境 4、BR-2 | S-edit | `SP2` 標準檔案 + `tags` 分別為：(a) [「老貓照護」, 「老貓 照護」]；(b) [「Cat」, 「cat」, 「ＣＡＴ」]；(c) [「老貓照護」, 「老貓{U+200B}照護」] | — | 三次皆 200；(a) 後 `tags`=[「老貓照護」]；(b) 後 `tags`=[「Cat」]（保留第一個、原樣儲存不轉小寫）；(c) 後 `tags` 長度 2（標籤去重**不**移除 Cf，SD-SUPPLY `TagDedupKey`、U-7） | API JSON |
| PE-15 | AC-1.2-情境 4、CQ-15 | S-edit | `SP2` 標準檔案 + `tags` = [「🐱」, 「🐶」, 「C++」, 「C」] | 開啟 `/booking/{S-edit}`：`public-booking-sitter-tag-0`~`-3` 依序顯示 4 個標籤 | 200；`SP1` `tags` = [「🐱」, 「🐶」, 「C++」, 「C」]（4 個都保留，順序不變） | 截圖 + API JSON |
| PE-16 | AC-1.2-情境 5、EX-6 | S-edit | `SP2` 標準檔案 + `serviceAreas` 分別為：(a) [（臺北市, 不存在區）]；(b) 31 個互不相同的合法項目；(c) 31 項，其中 2 項相同（去重後 30）；(d) [（台北市, 大安區）]（「台」別名） | — | 四次皆 400 `VALIDATION_FAILED`、`field=serviceAreas`：(a)(d) `index=0`；(b)(c) `max=30`、無 `index`；檔案不變 | API JSON |
| PE-17 | AC-1.2-情境 5、BR-3 | S-edit | 以 `SP6` 取清單；`SP2` 標準檔案 + `serviceAreas` 依序為：(a) 從 `SP6` 取 30 個互不相同的合法項目；(b) `[]`；(c) [（臺北市, 大安區）, （臺北市, 大安區）] | (b) 後開啟 `/booking/{S-edit}`：不出現 `public-booking-sitter-areas` | 三次皆 200；`SP1` `serviceAreas` 長度依序 30、0、1 | 截圖 + API JSON |
| PE-18 | AC-1.3-情境 1 | S-av | (1) 開啟 `/sitter/profile-settings`，以 `sitter-profile-input-avatar` 選 `jpg500`；(2) 以 API `SP3` 直送 `jpg2097152`（part `file`） | (1) 後 `sitter-profile-avatar-img` 圖片來源 = 回應 `avatarUrl` | (1) 攔截頁面發出的 `SP3`：`file` part `Content-Type: image/jpeg`、bytes 以 JPEG magic bytes 開頭；回應 200、`avatarUrl` 以 `.jpg` 結尾（只斷言成功，不比對 fixture 大小）。(2) 200、`avatarUrl` = U1（≠ (1) 的網址）；`SP1` `avatarUrl` = U1；匿名 `GET` U1 → 200、`Content-Type: image/jpeg`；`ST1` 依 PE-24 的輪詢規則直到恰 1 個物件：`objectKey` 以 `.jpg` 結尾、`contentType=image/jpeg`、`sizeBytes=2097152`（邊界只以 API 驗，SD-SUPPLY R-8） | 截圖 + API JSON |
| PE-19 | AC-1.3-情境 1、EX-10 | S-av | API `SP3` 上傳 `jpg2097153` | — | 422 `AVATAR_FILE_TOO_LARGE`、`payload.maxBytes=2097152`；`avatarUrl` 仍 U1；`ST1` 與 PE-18 結束時相同 | API JSON |
| PE-20 | AC-1.3-情境 2、EX-10 | S-av | API `SP3` 依序上傳 `html-as-jpg`、`svg-as-png`、`webp300` | — | 三次皆 422 `AVATAR_FILE_TYPE_UNSUPPORTED`；`avatarUrl` 仍 U1；`ST1` 與 PE-18 結束時相同（無新物件） | API JSON |
| PE-21 | AC-1.3-情境 3、BR-6 | S-av | API `SP3` 上傳 `png-as-jpg`（檔名 `c.jpg`、宣告 `image/jpeg`） | — | 200；`avatarUrl` = U2（≠ U1），U2 以 `.png` 結尾；匿名 `GET` U2 → 200、`Content-Type: image/png`；`ST1` 中 U2 的物件 `contentType=image/png` | API JSON |
| PE-22 | AC-1.3-情境 4、EX-11 | S-av | API `SP3` 上傳 `big20m1` | — | 400 `VALIDATION_FAILED`；`avatarUrl` 仍 U2 | API JSON |
| PE-23 | AC-1.3、EX-10（前端攔截，§4.2 步驟 1） | S-av | 開啟 `/sitter/profile-settings`，以 `sitter-profile-input-avatar` 分別選 `jpg3m`、`gif100` | `sitter-profile-error-avatar` 分別顯示「圖片不可超過 2 MB」、「僅支援 JPG / PNG」；`sitter-profile-avatar-img` 不變 | 兩次皆無 `SP3` 請求發出 | 截圖 + 請求紀錄 |
| PE-24 | AC-1.8-情境 1、BR-20 | S-av2 | 記錄 `avatarUrl` U1；API `SP3` 上傳 `png300` | 開啟 `/booking/{S-av2}`：`public-booking-sitter-avatar` 圖片來源 = U2、無 `data-default` 屬性 | 200；`SP1` `avatarUrl` = U2（≠ U1）；匿名 `SP5` `avatarUrl` = U2；每 5 秒查一次 `ST1`、最多 30 秒，直到只剩 U2 對應的 1 個物件（逾時未清 → 標記失敗並附清單，孤兒排程路徑由後端測試覆蓋，§4） | 截圖 + API JSON |
| PE-25 | AC-1.8-情境 1、EX-14 | S-av2 | 以 `jpg500` 連續送 API `SP3` 兩次（第二次在第一次回應後立即送出） | — | 兩次皆 200、`avatarUrl` 分別為 U3、U4 且 U3 ≠ U4；最終 `SP1` `avatarUrl` = U4；依 PE-24 的輪詢規則，`ST1` 最終只剩 U4 對應的 1 個物件 | API JSON |
| PE-26 | AC-1.5-情境 1、EX-8 | S-lock | 開啟 `/sitter/profile-settings`，`sitter-profile-input-display-name` 改為「鎖定改名」，點 `sitter-profile-btn-save` | `sitter-profile-page-error`「帳號目前無法變更公開檔案」；重新整理後欄位仍為原值 | 頁面發出的 `SP2` → 403 `SUBSCRIPTION_LOCKED`（不自動重試）；檔案不變 | 截圖 + API JSON |
| PE-27 | AC-1.5-情境 1、EX-8 | S-lock | 記錄 `ST1`；API `SP3` 上傳 `jpg500`；`SP4 HIDDEN`；最後 `SP1` | — | `SP3`、`SP4` 皆 403 `SUBSCRIPTION_LOCKED`；`SP1` → 200、`visibility` 仍 `PUBLIC`、`avatarUrl` 仍 U1；檔案不變；`ST1` 與記錄相同（未寫入 GCS） | API JSON |
| PE-28 | AC-1.5-情境 1、BR-7 | S-lock | 在 `/sitter/profile-settings` 點 `sitter-profile-visibility-toggle` 切隱藏 | `sitter-profile-page-error`「帳號目前無法變更公開檔案」；切換鈕回到 `data-visibility="PUBLIC"`、`aria-checked="true"` | `SP4`（`visibility=HIDDEN`）→ 403 `SUBSCRIPTION_LOCKED` | 截圖 + API JSON |
| PE-29 | AC-1.5-情境 2、EX-8 | S-susp | 依序 `SP2`（標準檔案 + `displayName`「停權改名」）、API `SP3`（`jpg500`）、`SP4 HIDDEN`、`SP1` | — | 前三者皆 403 `SUBSCRIPTION_LOCKED`；`SP1` 200、`visibility` 仍 `PUBLIC`；檔案不變；`ST1` 不變 | API JSON |
| PE-30 | AC-1.5-情境 3、BR-7 | S-pending | 依序 `SP2`（標準檔案 + `displayName`「審核中改名」）、API `SP3`（`jpg500`）、`SP4 PUBLIC` | — | 三者皆 200；`SP1` `displayName`=「審核中改名」、`visibility` `PUBLIC`；匿名 `SP5` → `bookability=NOT_VERIFIED`、不含檔案內容（KYC 不影響編輯，但對外不開放） | API JSON |
| PE-31 | AC-1.6、EX-2 | owner-X、admin | 兩個 token 各呼叫 `SP1`、`SP2`（標準檔案）、`SP3`（`jpg500`）、`SP4 PUBLIC` | — | 8 次皆 403 `ROLE_MISMATCH` | API JSON |
| PE-32 | AC-1.6、EX-2 | U（OWNER） | 以 `currentRole=OWNER` 的 token 呼叫同 PE-31 四個端點 | — | 4 次皆 403 `ROLE_MISMATCH`；以 U 的 SITTER token 查 `SP1`，檔案不變 | API JSON |
| PE-33 | AC-1.6、EX-1 | 匿名 | 不帶 `Authorization` 呼叫同 PE-31 四個端點 | — | 4 次皆 401 `UNAUTHENTICATED` | API JSON |
| PE-34 | AC-1.6、EX-4 | S-noprof | 依序呼叫 `SP1`、`SP2`（標準檔案）、`SP4 PUBLIC`、`SP3`（`jpg500`），最後再呼叫一次 `SP1` | — | 5 次皆 404 `NOT_FOUND`（最後一次證明未自動建立 profile）；匿名 `SP5`（`sitterId`=S-noprof 的 userId）→ 404 `NOT_FOUND` | API JSON |
| PE-35 | AC-1.7-情境 2、V2、BR-8 | S-vis | 開啟 `/sitter/profile-settings`，`sitter-profile-input-display-name` 填「阿香」並點 `sitter-profile-btn-save`；再點 `sitter-profile-visibility-toggle` 切公開 | 儲存後 `sitter-profile-hidden-hint` 仍在；切公開後提示消失、切換鈕 `data-visibility="PUBLIC"`、`aria-checked="true"` | 頁面發出的 `SP2` 200；`SP4`（`PUBLIC`）200；`SP1` `visibility` `PUBLIC`；匿名 `SP5` → 200、`bookability=BOOKABLE`、`displayName`=「阿香」 | 截圖 + API JSON |
| PE-36 | AC-1.7-情境 2、V3 | S-vis | 點 `sitter-profile-visibility-toggle` 切隱藏 | `sitter-profile-hidden-hint` 再次顯示「您的預約頁目前為隱藏」；切換鈕 `data-visibility="HIDDEN"`、`aria-checked="false"` | `SP4`（`HIDDEN`）200；匿名 `SP5` → 200、`bookability=UNAVAILABLE`、不含檔案內容 | 截圖 + API JSON |
| PE-37 | §5（設成相同值）、EX-15 | S-vis | `SP4 HIDDEN` 再送一次；接著 `SP4 PUBLIC` 連送兩次 | — | 三次皆 200；`visibility` 依序 `HIDDEN`、`PUBLIC`、`PUBLIC` | API JSON |
| PE-38 | AC-1.7-情境 3 前置 | owner-H、S-ho | `owner-H` 以 E1 對 `S-ho` 標準請求建單（P1、`D+4`、每日 1 次、貓 1 隻）；`S-ho` 再 `SP4 HIDDEN` | — | E1 201、`status=PENDING`；`SP4` 200 | API JSON |
| PE-39 | AC-1.7-情境 3、BR-11 | S-ho | 對該訂單 E6 `POST /api/orders/{orderId}/quote` 原價報價（`expectedAmount` = `baseAmount`） | — | E6 回 PRD-006 / SD-ORDER E6 的成功回應（非 403）；`S-ho` 的 E2 `status=PENDING_PAYMENT` | API JSON |
| PE-40 | BR-11、AC-1.7-情境 2 | owner-X | 對 `S-ho` 以標準請求打 E1；並呼叫 E31 | — | E1 403 `SITTER_NOT_BOOKABLE`、`payload.reason=UNAVAILABLE`；E31 `bookability=UNAVAILABLE`（隱藏只擋新預約） | API JSON |

### 2.2 子模組 2：對外呈現（`journeys/public-profile-view.spec.ts`，前綴 `PV-`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PV-01 | AC-2.1-情境 1、BR-18 | 匿名 | 不帶 token 呼叫 `SP5`（`S-bk`） | — | 200、`bookability=BOOKABLE`、`sitterId`=S-bk；`displayName`、`avatarUrl`、`bio`、`tags`（含順序）、`serviceAreas` 與 `S-bk` 的 `SP1` 相同；`isOpen`、`gated`、`visibility`、`kycStatus`、`suspended` 鍵不存在 | API JSON |
| PV-02 | AC-2.1-情境 1 | 匿名 | 開啟 `/booking/{S-bk}` | `public-booking-sitter-name`=「公開保母」；`public-booking-sitter-avatar` 圖片來源 = `avatarUrl`、無 `data-default`；`public-booking-sitter-bio` 顯示兩行文字；`public-booking-sitter-tag-0`「老貓照護」、`-tag-1`「餵藥」；`public-booking-sitter-area-0`「臺北市大安區」、`-area-1`「新北市板橋區」；出現 `public-booking-plan-card-{P1}`；無 `public-booking-unavailable-message`；頁面不含「保母休息中」 | E31 `bookability=BOOKABLE` | 截圖 + API JSON |
| PV-03 | AC-2.1-情境 2、BR-11、§5 | admin、S-bk2 | admin 以 `K7` 停權 `S-bk2`（`suspendReason`「測試停權」）；`S-bk2` 呼叫 `SP1` | — | `K7` 200、`kycStatus=SUSPENDED`；`SP1` 200、`visibility` 仍 `PUBLIC`（停權不改寫設定） | API JSON |
| PV-04 | AC-2.1-情境 2 | 匿名 | 呼叫 `SP5`（`S-bk2`）；開啟 `/booking/{S-bk2}` | 頁首完整顯示（`public-booking-sitter-name`=「停權保母」等）；方案卡可見；`public-booking-btn-submit` disabled；`public-booking-unavailable-message`=「保母目前暫停接受新預約」（PRD-005 AC-1.6 情境 3） | `SP5` 200、`bookability=PAUSED`、含完整檔案五欄；E31 `PAUSED` | 截圖 + API JSON |
| PV-05 | §5、BR-11 | admin、S-bk2 | admin 以 `K8` 解除停權 `S-bk2`（`unsuspendReason`「測試解除」）；匿名呼叫 `SP5` | — | `K8` 200、`kycStatus=VERIFIED`；`S-bk2` `SP1` `visibility` 仍 `PUBLIC`；匿名 `SP5` `bookability=BOOKABLE` | API JSON |
| PV-06 | AC-2.1、BR-9 | 匿名 | 呼叫 `SP5`（`S-lock`，訂閱逾期鎖定、公開） | — | 200、`bookability=PAUSED`、含完整檔案五欄（與停權回應同值域，不揭露原因） | API JSON |
| PV-07 | AC-2.2、BR-9 | 匿名、owner-X | 兩者各呼叫 `SP5`（`S-kyc`）；owner-X 開啟 `/booking/{S-kyc}` | `public-booking-unavailable-message`=「此保母尚未完成實名認證，暫不開放預約」；不出現任何 `public-booking-sitter-*`；頁面文字不含「待審保母」「待審自介內容」「保母休息中」；方案卡數量 0 | 兩次皆 200、`bookability=NOT_VERIFIED`、不含檔案內容（鍵恰為 `sitterId`、`bookability`）；兩次回應一致 | 截圖 + API JSON |
| PV-08 | AC-2.3-情境 1、BR-10 | owner-Y | 呼叫 `SP5`（`S-hidden`），保存為 R-hidden；開啟 `/booking/{S-hidden}` | `public-booking-unavailable-message`=「保母目前不開放預約」；不出現任何 `public-booking-sitter-*`、方案卡數量 0；頁面文字不含「隱藏保母」 | 200、`bookability=UNAVAILABLE`、不含檔案內容 | 截圖 + API JSON |
| PV-09 | AC-2.3-情境 2、BR-10 | owner-X | 呼叫 `SP5`（`S-black`），保存為 R-black；開啟 `/booking/{S-black}` | 與 PV-08 相同文案、不出現任何 `public-booking-sitter-*` | 200、`UNAVAILABLE`；R-black 與 R-hidden 回應一致（§0.2） | 截圖 + API JSON |
| PV-10 | AC-2.3-情境 2 對照 | owner-Y | 呼叫 `SP5`（`S-black`，owner-Y 不在黑名單） | — | 200、`bookability=BOOKABLE`、含完整檔案 | API JSON |
| PV-11 | AC-2.3-情境 3、BR-10 | 匿名 | 呼叫 `SP5`（`S-gwl`），保存為 R-gwl；開啟 `/booking/{S-gwl}` | 與 PV-08 相同文案 | 200、`UNAVAILABLE`；R-gwl 與 R-hidden 回應一致 | 截圖 + API JSON |
| PV-12 | AC-2.3-情境 3 對照 | owner-X | 呼叫 `SP5`（`S-gwl`，owner-X 在白名單內） | — | 200、`bookability=BOOKABLE`、含完整檔案 | API JSON |
| PV-13 | AC-2.3-情境 4、BR-10 | owner-X | `sitter-setup` 把 `S-black` 改 `tier=BASIC`（名單保留）；owner-X 呼叫 `SP5`（`S-black`）並開啟頁面 | 頁首完整顯示「黑名單保母」；方案卡可見 | 200、`bookability=BOOKABLE`、含完整檔案 | 截圖 + API JSON |
| PV-14 | BR-10 | 匿名 | `sitter-setup` 把 `S-gwl` 改 `tier=PRO`（名單保留）；匿名呼叫 `SP5`（`S-gwl`） | — | 200、`bookability=BOOKABLE`（白名單只在 ULTIMATE 生效） | API JSON |
| PV-15 | AC-2.4、BR-9 | U | 分別以 `currentRole=OWNER`、`currentRole=SITTER` 的 token 呼叫 `SP5`（`U`） | — | 兩次皆 200、`bookability=SELF`、含完整檔案（`displayName`=「雙角色保母」）（檢視者依 token `userId`，不看角色，SD-SUPPLY U-9） | API JSON |
| PV-16 | AC-2.4、US-4 | U（SITTER） | 以 SITTER 身分開啟 `/sitter/profile-settings`，點 `sitter-profile-btn-preview` | 同分頁導向 `/booking/{U}`：頁首完整顯示「雙角色保母」；`public-booking-unavailable-message`=「這是您自己的預約頁，無法預約」；`public-booking-btn-submit` disabled | E31（U 的 token）`bookability=SELF`；頁面發出的 `SP5` `bookability=SELF` | 截圖 + API JSON |
| PV-17 | AC-2.5、EX-5 | 匿名、owner-X | 兩者各以 `SP5` 讀取：(a) 隨機產生的 UUID；(b) `S-del` 的 userId；(c) `O-only` 的 userId | — | 6 次皆 404 `NOT_FOUND` | API JSON |
| PV-18 | AC-2.5、EX-5 | 匿名 | 開啟 `/booking/{隨機 UUID}` 與 `/booking/{S-del}`；另開舊路由 `/sitter/{S-bk}/profile` | 前兩者皆顯示「找不到此保母」；舊路由被轉址為 `/booking/{S-bk}`（URL 斷言） | — | 截圖 |
| PV-19 | AC-2.6、BR-9 | 多人 | 對下列五組，同一呼叫者連續呼叫 `SP5` 與 E31（間隔不插入其他寫入）：U（OWNER）→ U；owner-X → `S-kyc`；owner-X → `S-hidden`；owner-X → `S-lock`；owner-X → `S-bk` | — | 每組兩個回應的 `bookability` 相同，且依序 = `SELF`、`NOT_VERIFIED`、`UNAVAILABLE`、`PAUSED`、`BOOKABLE` | API JSON |
| PV-20 | BR-17 | S-bk、匿名 | 記錄 `S-bk` `avatarUrl` Ua；`S-bk` `SP4 HIDDEN`；匿名 `GET` Ua | — | `SP4` 200；`GET` Ua → 200（已知頭像網址仍可讀，接受）；匿名 `SP5` 不含 `avatarUrl`（鍵恰為 `sitterId`、`bookability`） | API JSON |
| PV-21 | BR-4、SEC-WEB-6 | S-edit、匿名 | `S-edit` `SP2`：標準檔案 + `bio` = `xss-text`、`tags` = [「a&b」]；匿名開啟 `/booking/{S-edit}` | `public-booking-sitter-bio` 以純文字原樣顯示 `xss-text` 內容；`public-booking-sitter-tag-0` 文字「a&b」；未出現任何對話框（監聽 `dialog` 事件 0 次）；`public-booking-sitter-bio` 內無 script / img 子元素 | `SP2` 200；`SP1` `bio` 與送出字串逐字相同 | 截圖 + API JSON |

### 2.3 子模組 3：敏感詞（`journeys/forbidden-keywords.spec.ts`，前綴 `KW-`）

> 本 spec 的詞皆帶 `{k}`（§0.2）。`afterAll`：admin 以 `SK1`（`q={k}`）找出本次所有詞並逐一 `SK3`。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KW-01 | AC-3.5、BR-16 | admin | 開啟 `/admin/forbidden-keywords`，`admin-keyword-input-add` 填「 注射{k} 」（前後各 1 空白），點 `admin-keyword-btn-add` | 清單出現 `admin-keyword-row-{keywordId}`，文字「注射{k}」（無前後空白） | 頁面發出的 `SK2` → 201、`keyword`=「注射{k}」、有 `keywordId`、`createdAt`；`ST2`（該 `keywordId`）恰 1 列：`operatorUserId` = admin、`action=FORBIDDEN_KEYWORD_ADDED`、`keyword`=「注射{k}」、`createdAt` 為 UTC | 截圖 + API JSON |
| KW-02 | AC-3.5 | S-kw | KW-01 完成後立即 `SP2`：標準檔案 + `bio`=「提供注射{k}服務」 | — | 422 `PROFILE_FORBIDDEN_KEYWORD`、`payload.field=bio`、`payload.keyword`=「注射{k}」（新增後下一個請求即生效）；檔案不變 | API JSON |
| KW-03 | AC-3.4、BR-14 | 匿名 | 呼叫 `SP5`（`S-kw2`，KW-01 前已存「可協助注射{k}相關諮詢」）；開啟 `/booking/{S-kw2}` | `public-booking-sitter-bio` 仍顯示「可協助注射{k}相關諮詢」 | 200、`bookability=BOOKABLE`、`bio`=「可協助注射{k}相關諮詢」（不追溯、不下架） | 截圖 + API JSON |
| KW-04 | AC-3.4、BR-14、BR-13 | S-kw2 | 開啟 `/sitter/profile-settings`，只把 `sitter-profile-input-display-name` 改為「改名後」（自介不動），點 `sitter-profile-btn-save` | `sitter-profile-error-bio` 顯示「內容含有禁止輸入之文字：注射{k}」；重新整理後顯示名稱仍為原名 | 頁面發出的 `SP2` → 422、`field=bio`、`keyword`=「注射{k}」；檔案不變 | 截圖 + API JSON |
| KW-05 | AC-3.5、EX-18 | admin | `SK2` 依序送：(a) `""`；(b)「   」；(c)「 - - 」；(d) `中×15` + `{k}`（21 字） | — | 四次皆 400 `VALIDATION_FAILED`、`field=keyword`；(c) `payload.reason=NORMALIZED_EMPTY`；(d) `max=20`；`SK1`（`q={k}`）結果與送出前相同 | API JSON |
| KW-06 | AC-3.5、BR-15 | admin | `SK2` 送 `中×14` + `{k}`（20 字） | — | 201；`ST2` 1 列 | API JSON |
| KW-07 | AC-3.5 前置、BR-16 | admin | `SK2` 依序新增「皮下{k}」「inject{k}」「住宿{k}」 | — | 三次皆 201；各自 `ST2` 恰 1 列 `FORBIDDEN_KEYWORD_ADDED` | API JSON |
| KW-08 | AC-3.5、EX-16 | admin | 在 `/admin/forbidden-keywords` 新增「皮 下{k}」 | `admin-keyword-error` 含「此敏感詞已存在」且含既有詞「皮下{k}」；清單不變 | `SK2` → 409 `FORBIDDEN_KEYWORD_DUPLICATE`、`payload.existingKeyword`=「皮下{k}」、`existingKeywordId` = KW-07 的 id | 截圖 + API JSON |
| KW-09 | AC-3.5、EX-16 | admin | `SK2` 依序送「皮-下{k}」、「ＩＮＪＥＣＴ{K全}」 | — | 兩次皆 409 `FORBIDDEN_KEYWORD_DUPLICATE`，`existingKeyword` 依序「皮下{k}」「inject{k}」；`SK1`（`q={k}`）`totalElements` 與 KW-07 後相同 | API JSON |
| KW-10 | AC-3.1、EX-7 | S-kw | 開啟 `/sitter/profile-settings`，`sitter-profile-input-bio` 填「可以做皮 下{k}注射」，點 `sitter-profile-btn-save` | `sitter-profile-error-bio` 顯示「內容含有禁止輸入之文字：皮下{k}」；輸入內容保留在欄位內 | `SP2` → 422 `PROFILE_FORBIDDEN_KEYWORD`、`field=bio`、`keyword`=「皮下{k}」；檔案不變 | 截圖 + API JSON |
| KW-11 | AC-3.1、BR-13 | S-kw | `SP2` 標準檔案 + `bio` 依序為：(a)「皮-下{k}」；(b)「ＩＮＪＥＣＴ{K全}」；(c)「INJECT」+ `{k}` 轉大寫；(d)「皮{U+200B}下{k}」（Cf 繞過）；(e)「皮{U+034F}下{k}」（Mn 繞過） | — | (a)(d)(e) 422、`keyword`=「皮下{k}」；(b)(c) 422、`keyword`=「inject{k}」；五次 `field=bio`；檔案不變（Cf / Mn 移除依 PRD-018 BR-13 2026-12-07 小修、SD-SUPPLY U-5 / U-6） | API JSON |
| KW-12 | AC-3.2、BR-13 | S-kw | `SP2` 標準檔案 + 依序：(a) `displayName`=「皮下{k}保母」；(b) `tags`=[「老貓照護」, 「餵藥」, 「皮下{k}護理」] | — | (a) 422、`field=displayName`、`keyword`=「皮下{k}」；(b) 422、`field=tags`、`payload.index=2`、`keyword`=「皮下{k}」；檔案不變 | API JSON |
| KW-13 | AC-3.2、BR-4、BR-13 | S-kw | `SP2` 標準檔案 + `serviceAreas`=[（新北市, 板橋區）]、`bio`=「Hello，World！」 | — | 200；`SP1` `bio` 逐字 =「Hello，World！」（全形標點與大小寫未被改寫）、`serviceAreas`=[（新北市, 板橋區）] | API JSON |
| KW-14 | AC-3.3、BR-13 | S-kw | `SP2` 標準檔案 + `bio`=「不提供住宿{k}服務」 | — | 422、`field=bio`、`keyword`=「住宿{k}」（子字串誤判接受） | API JSON |
| KW-15 | BR-13（多詞命中） | S-kw | `SP2` 標準檔案 + `bio`=「皮下{k}與住宿{k}」 | — | 422、`payload.keyword`=「皮下{k}」（欄位順序 → 命中位置最前 → 較長詞 → 字典序，SD-SUPPLY §6.3） | API JSON |
| KW-16 | AC-3.6、BR-15 | admin | 在 `/admin/forbidden-keywords` 以 `admin-keyword-input-search` 填「皮」、點 `admin-keyword-btn-search` | 清單每列皆含「皮」；含「皮下{k}」的列；不含「注射{k}」的列 | `SK1`（`q=皮`）→ 200；每筆 `keyword` 都含「皮」；含「皮下{k}」；未帶 `size` 時 `size=20`、`content` 筆數 ≤ 20 | 截圖 + API JSON |
| KW-17 | AC-3.6、EX-18 | admin | `SK1` 分別帶 `size=100`、`size=101` | — | `size=100` → 200；`size=101` → 400 `VALIDATION_FAILED`、`field=size`、`max=100` | API JSON |
| KW-18 | AC-3.6、BR-16 | admin | 在 `/admin/forbidden-keywords` 點「皮下{k}」列的 `admin-keyword-btn-delete-{keywordId}`，於 `admin-keyword-dialog-delete-confirm` 確認 | `admin-keyword-row-{keywordId}` 消失 | 頁面發出的 `SK3` → 204；`ST2`（該 id）新增 1 列：`operatorUserId` = admin、`action=FORBIDDEN_KEYWORD_DELETED`、`keyword`=「皮下{k}」；`SK1`（`q=皮下{k}`）0 筆 | 截圖 + API JSON |
| KW-19 | AC-3.6、BR-15 | S-kw | KW-18 完成後立即 `SP2` 標準檔案 + `bio`=「可以做皮下{k}」 | — | 200（刪除後下一個請求即生效）；`SP1` `bio`=「可以做皮下{k}」 | API JSON |
| KW-20 | AC-3.6、EX-17 | admin | `SK3` 依序：(a) 隨機產生的 UUID；(b) KW-18 已刪除的 id | — | 兩次皆 404 `NOT_FOUND` | API JSON |
| KW-21 | AC-3.7、EX-2 | S-kw、owner-X | 兩個 token 各呼叫 `SK1`、`SK2`（「越權{k}」）、`SK3`（「住宿{k}」的 id） | — | 6 次皆 403 `ROLE_MISMATCH`；admin `SK1`（`q=越權{k}`）0 筆；「住宿{k}」仍存在 | API JSON |
| KW-22 | AC-3.7、EX-1 | 匿名 | 不帶 token 呼叫同 KW-21 三個端點 | — | 3 次皆 401 `UNAUTHENTICATED` | API JSON |

### 2.4 模組（mock）：真後端造不出的回應與 Text Clamp（`public-profile.spec.ts`，前綴 `PM-`）

> PM-01~PM-07：`mockDemoSession(page, 'SITTER')`，mock `SP1`（`S-edit` 形狀、`visibility=PUBLIC`、有 `avatarUrl`）、`SP6`、SD-TRUST `K9`（`kycStatus=VERIFIED`，`AppHeader` 每頁呼叫）。PM-08~PM-09：`mockSessionApis(page)` 匿名，mock `SP5` 與 E31 皆 `BOOKABLE`。`afterEach` 呼叫 `assertNoUnmockedApi`（SD-FRONTEND-SPEC §4.1）。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| PM-01 | AC-1.4、EX-12 | sitter | mock `SP3` 回 503 `STORAGE_UNAVAILABLE`；以 `sitter-profile-input-avatar` 選 `jpg500` | `sitter-profile-error-avatar`「檔案服務暫時無法使用，請稍後再試」；`sitter-profile-avatar-img` 仍為原頭像 | `SP3` 恰 1 次 | 截圖 + 請求紀錄 |
| PM-02 | AC-1.4、EX-12 | sitter | mock `SP3` 回 500 `INTERNAL_ERROR`；選 `jpg500` | `sitter-profile-error-avatar`「檔案服務暫時無法使用，請稍後再試」；`sitter-profile-avatar-img` 不變 | — | 截圖 |
| PM-03 | AC-1.3、EX-10 | sitter | mock `SP3` 依序回 422 `AVATAR_FILE_TYPE_UNSUPPORTED`、422 `AVATAR_FILE_TOO_LARGE`（上傳合法 `jpg500` 讓前端放行） | `sitter-profile-error-avatar` 依序「僅支援 JPG / PNG」、「圖片不可超過 2 MB」 | — | 截圖 ×2 |
| PM-04 | EX-13 | sitter | mock `SP2` **持續**回 409 `ORDER_BUSY`（`Retry-After: 1`，攔截不限次數）；點 `sitter-profile-btn-save` | `sitter-profile-page-error`「資料已變更，請重新載入」 | `SP2` 恰 2 次（前端依 `Retry-After` 自動重試一次），兩次 body 相同 | 截圖 + 請求紀錄 |
| PM-05 | AC-1.2、EX-6 | sitter | mock `SP2` 依序回 400 `VALIDATION_FAILED`：`field=tags`、`index=3`、`max=10`；`field=serviceAreas`、`max=30`（無 `index`）。頁面先備好 4 個標籤 | 第一次 `sitter-profile-error-tags`「標籤最多 10 字」渲染在 `sitter-profile-tag-3` 列內；第二次 `sitter-profile-error-serviceAreas`「最多 30 個服務區域」 | — | 截圖 ×2 |
| PM-06 | EX-2、EX-4 | sitter | mock `SP2` 回 403 `ROLE_MISMATCH` 後點儲存；另一 test mock `SP1` 回 404 `NOT_FOUND` 後開啟 `/sitter/profile-settings` | `sitter-profile-page-error` 依序「請切換至保母身分」、「找不到保母資料」 | — | 截圖 ×2 |
| PM-07 | AC-3.2、EX-7 | sitter | mock `SP2` 回 422 `PROFILE_FORBIDDEN_KEYWORD`、`field=tags`、`index=1`、`keyword`=「皮下」 | `sitter-profile-error-tags`「內容含有禁止輸入之文字：皮下」渲染在 `sitter-profile-tag-1` 列內 | — | 截圖 |
| PM-08 | AC-2.7、BR-12 | 匿名 | mock `SP5` / E31 `BOOKABLE`，`bio` = 6 行（以 `\n` 分隔，每行 ≤ 8 個全形字，確保最窄 viewport 不自動折行，例「第一行貓咪」~「第六行貓咪」）；開啟 `/booking/{sitterId}`；點 `public-booking-sitter-bio-toggle`；再點一次 | 初始 `public-booking-sitter-bio` 只顯示前 5 行、`public-booking-sitter-bio-toggle`「顯示更多」、`aria-expanded="false"`；點擊後完整 6 行、切換文字「隱藏內容」、`aria-expanded="true"`；再點回收合 | — | 截圖 ×3 |
| PM-09 | AC-2.7、BR-12 | 匿名 | 同 PM-08，`bio` = 恰 5 行（每行 ≤ 8 個全形字） | 完整顯示 5 行，不出現 `public-booking-sitter-bio-toggle` | — | 截圖 |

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
| AC-2.7 | PM-08、PM-09 |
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
> 本節驗證 PRD-018 §3 的錯誤判斷順序（baseline §3.7 CQ-70；SD-SUPPLY §6.1 S1–S8）與 BR-5 的覆寫範圍，皆打真後端。PE-E01~E05 在 `journeys/public-profile-edit.spec.ts`（PE-E01 於 PE-27 之後執行，`S-lock` 已鎖定；該 spec 另需 `admin` 帳號新增 / 刪除「順序{k}」）；PV-E01 在 `journeys/public-profile-view.spec.ts`。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| PE-E01 | AC-1.5、AC-1.7、§3 判斷順序 | (a) `S-lock` 送 `SP2` 標準檔案 + `displayName` = `中×21`；(b) `S-lock` 送 `SP2` 標準檔案 + `bio` 含 `S-lock` 所在 spec 事先由 admin 新增的「順序{k}」；(c) `S-lock` 送 API `SP3` `html-as-jpg`；(d) `S-newlock`（顯示名稱未儲存、已鎖定）送 `SP4 PUBLIC` | (a) 400 `VALIDATION_FAILED`；(b) 422 `PROFILE_FORBIDDEN_KEYWORD`；(c) 422 `AVATAR_FILE_TYPE_UNSUPPORTED`；(d) 422 `PROFILE_INCOMPLETE`（400 / 422 皆先於 403 `SUBSCRIPTION_LOCKED`）；四次後檔案不變。「順序{k}」於 spec `afterAll` 刪除 |
| PE-E02 | AC-1.2、§3 判斷順序 | `S-edit` 送 `SP2`：`displayName` = `中×21`、`bio` 含 PE-E01 的「順序{k}」 | 400 `VALIDATION_FAILED`、`field=displayName`（400 先於 422 敏感詞） |
| PE-E03 | AC-1.6、§3 判斷順序 | `S-noprof` 送 `SP2`：`displayName=null` | 404 `NOT_FOUND`（404 先於 400） |
| PE-E04 | AC-1.6、§3 判斷順序 | owner-X 送 `SP2`：`displayName=null` | 403 `ROLE_MISMATCH`（先於 400） |
| PE-E05 | BR-5（頭像 / 公開不在整筆覆寫內）、BR-8 | 於 PE-02 之後，`S-new`（隱藏、無頭像）送 `SP2`：標準檔案，另在 body 多帶 `visibility=PUBLIC` 與 `avatarUrl` = 外部網址 | 200（未知 / 非本端點欄位忽略，SD-SUPPLY §6.1）；`SP1` `displayName`=「測試保母」、`visibility` 仍 `HIDDEN`（儲存不自動公開）、`avatarUrl` 不存在 |
| PV-E01 | BR-9、BR-10（檢視者取自 token） | 在 `journeys/public-profile-view.spec.ts`、PV-13 降級**之前**執行：owner-X（在 PRO 保母 `S-black` 全域黑名單內）以自己的 token 呼叫 `SP5`（`S-black`），URL 另帶 query `viewerId=owner-Y` | 200、`bookability=UNAVAILABLE`、不含檔案內容（query 被忽略） |

## 4. 不在 E2E 覆蓋的項目

> 類別名依 SD-SUPPLY §10.1；`@DisplayName` 以「PRD-018 AC-x.y」開頭。

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.4（GCS 上傳失敗 → 503、頭像不變；上傳後交易失敗 → 500、剛上傳物件已刪除或孤兒清除後不存在）、EX-12 | 正式站無法注入 GCS / 交易故障；E2E 只驗畫面文案（PM-01、PM-02） | `SitterAvatarIntegrationTest` |
| AC-1.8-情境 2（刪除舊物件失敗仍 200，孤兒清除後 A1 不存在） | 需注入刪除失敗並觸發孤兒清除排程 | `SitterAvatarIntegrationTest`、`AvatarOrphanCleanupIntegrationTest` |
| AC-1.8-情境 1 的「孤兒清除排程執行後不存在」分支 | E2E 只輪詢 30 秒（PE-24）；SC1 寬限期 1 小時，正式站無法推移 | `AvatarOrphanCleanupIntegrationTest` |
| AC-1.3 / BR-6「multipart 請求總大小 > 21 MB → 400」 | 單檔 > 20 MB 已由 PE-22 驗；「單檔 ≤ 20 MB 但請求 > 21 MB」需多 part 構造，且正式站前置代理大小上限可能先擋 | `SitterAvatarIntegrationTest`（兩個 part 各 11 MB） |
| AC-1.3 頭像 2,097,152 / 2,097,153 邊界的 UI 路徑 | 前端必重編碼為 JPEG，UI 上傳 bytes ≠ 原檔，邊界只能以 API 驗（PE-18、PE-19 已以 API 驗） | `SitterAvatarIntegrationTest` |
| AC-3.1、AC-3.3、AC-3.4、AC-3.5、AC-3.6 的**字面原詞**（「皮下」「inject」「住宿」「注射」、「皮 下」「皮-下」「ＩＮＪＥＣＴ」）與 Cf / Mn 繞過（「皮{U+200B}下」「皮{U+034F}下」） | 正式站共用詞庫，E2E 改用帶 `{k}` 的詞（§0.2）以免擋到真實保母 | `ForbiddenKeywordMatchIntegrationTest`、`ForbiddenKeywordAdminIntegrationTest`、`KeywordNormalizerTest` |
| 正規化後為空的既有詞（「🔞」「!!!」「{U+200B}」）不得讓所有儲存 422 | 需直接寫 DB 造詞，正式站不可 | `ForbiddenKeywordMatchIntegrationTest` |
| AC-3.8（新增敏感詞交易於寫稽核後失敗 → 500、詞庫無此詞、稽核 0 列）、BR-16 append-only | 需注入交易失敗；append-only 需嘗試更新 / 刪除稽核列 | `ForbiddenKeywordAdminIntegrationTest` |
| EX-13（`@Version` / 列鎖逾時 → 409 `ORDER_BUSY`）、併發 SP2 標籤不混合 | 只有本人可寫且同人多裝置不處理，正式站無法穩定製造；E2E 只驗畫面（PM-04） | `PublicProfileEditIntegrationTest` |
| AC-1.8 / BR-20「不提供移除頭像」、AC-3.6 / BR-15「不提供修改敏感詞」 | PRD 明定不以 HTTP 斷言驗收不存在的端點 | `/sd-review` 核對 SD-SUPPLY §6.2「刻意不存在的端點」（PRD-018 §9.1 X-8） |
| BR-15「不快取」在多個 Cloud Run 實例間成立 | KW-02、KW-19 只能打到當下路由到的實例，無法保證跨實例 | `ForbiddenKeywordMatchIntegrationTest`（無快取）+ SD-SUPPLY §10.4（無記憶體快取） |
| BR-19 / PRD-019 我的最愛只顯示 `bookability` | 屬 PRD-019 畫面，PRD-018 §9.1 X-1 待 PRD-019 修訂 | TS-019；過渡由 `ReferralCandidateIntegrationTest`、`FavoriteSitterIntegrationTest` |
| AC-2.7 Text Clamp 元件邏輯（溢出判斷、`aria-expanded`、兩段文案） | jsdom 無版面計算；實際行數由 PM-08、PM-09 在真瀏覽器驗 | Vitest `ClampedText`（stub `scrollHeight` / `clientHeight`，SD-SUPPLY §9.4） |

## 5. 已知限制 / 待補

1. **SD-SUPPLY 已核准（2026-12-10）**：§0 的路徑、欄名、錯誤碼、testid 皆已回填（SD-SUPPLY §10.3）。原 §5-1 待補項目全數結案，舊代號對照見 §5.1。
2. **後端測試支援**（SD-SUPPLY §10.2、§10.4，已決）：(a) 頭像物件清單 = `ST1`；(b) 敏感詞稽核查詢 = `ST2`；(c) cleanup 刪整個 `avatars/{sitterId}/` 前綴與測試 ADMIN 的詞、稽核；(d) `provision-account` 對 SITTER 不建公開檔案列、不寫公開名稱 → 新保母 `HIDDEN`、名稱未儲存；(e) `sitter-setup.profileVisible` 保留，`true` 時自動補名稱（D-9），本 TS 不使用；(f) 已註銷帳號以 `KT3`（SD-IDENTITY 擁有、SD-TRUST 過渡實作）造出；(g) 服務區域清單由 `SP6` 取得，正式寫法「臺」，「台」別名 400（PE-16 (d)）。
3. **PRD-017 停權 / 解除停權**（PV-03、PV-05）：已改用真實 `K7` / `K8`（SD-TRUST）；`S-susp` 仍以 `sitter-setup suspended=true` 造出（只驗編輯 403，不驗設定是否被改寫）。
4. **敏感詞污染正式站**：E2E 以 `{k}` 後綴降低影響，但新增到 `afterAll` 刪除之間仍為全站生效；若 spec 中途失敗，殘留詞由 cleanup 清除（2(c)）。已決（使用者 2026-12-07）：接受在正式站新增帶 `{k}` 後綴的測試詞；正式上線後若評估有風險，改為只在後端整合測試驗證。
5. **`SP2` 多送未知欄位（PE-E05）**：已決，200 忽略（SD-SUPPLY §6.1、§10.4 #5）。
6. **PV-E01** 為安全迴歸，PRD 未直接定義 query 帶檢視者 id 的行為，依 BR-9「同一檢視者」與 baseline §1.2「身分取自 token」驗證；SD-SUPPLY `PublicProfileViewIntegrationTest` 亦驗「query `viewerId` 被忽略」。
7. **公開頭像邊緣快取**：舊頭像網址刪除後匿名 `GET` 仍可能命中快取回 200（物件 `max-age=3600`），故「物件不存在」只用 `ST1` 斷言；PV-20 斷言「仍可讀」不受快取影響。
8. **前端即時檢查改變 PE-09 語意**：SD-SUPPLY §9.2 規定超過上限時停用儲存、不送出，PE-09 改斷言「無 `SP2` 請求」；伺服器端 400 由 PE-07 驗。
9. **預約頁 testid 回寫 SD-ORDER**：`public-booking-sitter-*` 與頁首依 SP5 渲染屬 SD-SUPPLY R-2 對 SD-ORDER §9.1 的核准後修訂；SD-ORDER 修訂前以 SD-SUPPLY §9.3 為準。

### 5.1 舊代號 → 定案對照（SD-SUPPLY §10.3）

| 舊代號 | 定案 |
|--------|------|
| `EP-SELF`、`EP-SAVE`、`EP-AVATAR`、`EP-VIS`、`EP-PUBLIC` | `SP1`、`SP2`、`SP3`、`SP4`、`SP5`（路徑見 §0.1） |
| `EP-KW-LIST`、`EP-KW-ADD`、`EP-KW-DEL` | `SK1`、`SK2`、`SK3`（刪除成功 204） |
| avatar 欄 / visibility 欄 / 區域鍵 / 詞 id | `avatarUrl` / `visibility` / `{ city, district }` / `keywordId` |
| 頭像物件清單 / 敏感詞稽核查詢 | `ST1` / `ST2` |
| 稽核動作「新增」/「刪除」 | `FORBIDDEN_KEYWORD_ADDED` / `FORBIDDEN_KEYWORD_DELETED` |
| `EP-SAVE` `@Version` 409 碼 | `ORDER_BUSY`（`Retry-After: 1`） |
| 5 個建議錯誤碼 | `PROFILE_INCOMPLETE`、`PROFILE_FORBIDDEN_KEYWORD`、`FORBIDDEN_KEYWORD_DUPLICATE`、`AVATAR_FILE_TYPE_UNSUPPORTED`、`AVATAR_FILE_TOO_LARGE`（照建議名） |
| `R-EDIT`、`R-ADMIN-KW` | `/sitter/profile-settings`、`/admin/forbidden-keywords` |
| `T-name`、`T-bio`、`T-bio-hint` | `sitter-profile-input-display-name`、`sitter-profile-input-bio`、`sitter-profile-bio-hint` |
| `T-tag-input`、`T-tag-add`、`T-tag-{n}`、`T-tag-remove-{n}` | `sitter-profile-input-tag`、`sitter-profile-btn-add-tag`、`sitter-profile-tag-{n}`、`sitter-profile-btn-remove-tag-{n}` |
| `T-area-city`、`T-area-district`、`T-area-add`、`T-area-{n}`、`T-area-remove-{n}` | `sitter-profile-input-city`、`sitter-profile-input-district`、`sitter-profile-btn-add-area`、`sitter-profile-area-{n}`、`sitter-profile-btn-remove-area-{n}` |
| `T-avatar-input`、`T-avatar-img` | `sitter-profile-input-avatar`、`sitter-profile-avatar-img` |
| `T-save`、`T-preview` | `sitter-profile-btn-save`、`sitter-profile-btn-preview` |
| `T-error-{field}`、`T-page-error` | `sitter-profile-error-{field}`（另有 `avatar`）、`sitter-profile-page-error` |
| `H-name`、`H-avatar`、`H-bio`、`H-tags`、`H-areas` | `public-booking-sitter-name`、`public-booking-sitter-avatar`、`public-booking-sitter-bio`、`public-booking-sitter-tags`（`-tag-{n}`）、`public-booking-sitter-areas`（`-area-{n}`） |
| `H-bio-toggle` | `public-booking-sitter-bio-toggle`；N = 5 |
| `K-search-input`、`K-search-btn`、`K-add-input`、`K-add-btn` | `admin-keyword-input-search`、`admin-keyword-btn-search`、`admin-keyword-input-add`、`admin-keyword-btn-add` |
| `K-row-{id}`、`K-delete-{id}`、`K-error` | `admin-keyword-row-{keywordId}`、`admin-keyword-btn-delete-{keywordId}`（確認框 `admin-keyword-dialog-delete-confirm`）、`admin-keyword-error` |
| KW-15 多詞命中 | 「皮下{k}」（SD-SUPPLY §10.4） |

## 6. 本測試發現並修復的真實 bug

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|

> 2026-12-11 正式站首跑（deploy run 48577800184）失敗均為測試端 bug，非產品 bug，不列入上表：PE-31 ~ PE-34、PE-E03 / PE-E04、PV-01 / PV-02、PV-06 ~ PV-20、PV-E01 的前置 `provisionDualRoleU` 以 `targetRole=OWNER` 呼叫 switch-role 得 400（後端只收 `CLIENT` / `SITTER`），helper 改傳 `CLIENT`。 PE-18 (1) 解析頁面送出的 SP3 原文得不到 `file` part：另 `trackRawRequests` 原以 `page.on('request')` 讀 `postDataBuffer()`，Chromium 對含 File / Blob 的 FormData 不帶 body（回 null），改以 `page.route` 攔截讀 body 後 `fallback()`。

> 舊版 TS-018 記錄的兩筆版面 bug（2026-10-26 fix-batch14：公開檔案設定頁 390px 頭像壓扁 / 新增鈕溢出；敏感詞管理「搜尋」斷行）保留在 git 歷史，迴歸測試仍在 `ui-layout-contrast.spec.ts`「N5」；本版重寫後的頁面若重建，該兩項由 e2e-author 確認仍適用。

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-11 | §6 補 PE-18 原文擷取的測試端 bug 說明（`trackRawRequests` 改 `page.route`）。狀態維持 Approved | 正式站 E2E PE-18 解析不到 file part |
| 2026-12-11 | §1.1 `U` 註明 switch-role 用 `targetRole=CLIENT` / `SITTER`；§6 補正式站首跑的測試端 bug 說明。狀態維持 Approved | 正式站 E2E 失敗修正（e2e helper `switchRole` 傳錯 `OWNER`） |
| 2026-12-10 | 狀態改 Approved | 使用者核准 |
| 2026-12-10 | 依 Approved SD-SUPPLY §10.3 / §10.4 / §11.3 R-8 與 SD-TRUST 回填：`EP-*`、`R-*`、`T-*`、`H-*`、`K-*` 全數換成定案路徑 / testid（舊代號對照 §5.1）；PE-18 改為 UI 上傳 `jpg500` 只斷言成功與 `image/jpeg`、API 直送 `jpg2097152` 以 `ST1` 斷言大小；PE-01 / 02 / 28 / 35 / 36 切換鈕改以 `data-visibility` / `aria-checked` 斷言；PE-09 改為前端即時檢查不送出；PE-14 補 Cf 標籤不去重、PE-16 補「台」別名 400；KW-05 補 `NORMALIZED_EMPTY`、KW-08 / 09 補 409 payload、KW-11 補 Cf / Mn 繞過案例、KW-15 定為「皮下{k}」、KW-18 SK3 204；PV-02 區域文字「{city}{district}」、PV-03 / 05 改用真實 `K7` / `K8`、PV-16 同分頁、PV-17 / 18 以 `KT3` 造註銷帳號並驗舊路由轉址；PM-04 mock 持續 409 `ORDER_BUSY` 並斷言恰 2 次請求；PM-08 / 09 N = 5、每行 ≤ 8 個全形字；PM-01~07 加 mock `SP6`、`K9`；§4 填 SD-SUPPLY §10.1 類別名；§5 待補項目標已決。狀態維持 Draft | SD-SUPPLY、SD-TRUST 核准（使用者 2026-12-10） |
| 2026-12-07 | 依 Approved 的 PRD-018（23 條 AC，含 84aef6d AC-1.2 情境 4 emoji / C++ 斷言）全文重寫：改用新範本；三支旅程 spec（前綴 `PE-` / `PV-` / `KW-`）+ 一支 mock spec（`PM-`）；對外讀取共用 PRD-005 §4.1 / SD-ORDER E31 的五種 `bookability`，刪除「保母休息中」、`isVisible`、`isOpen`、`gated` 斷言；SD-SUPPLY 未撰寫，端點與 testid 以代號表示並列 §5；敏感詞 E2E 以 `{k}` 後綴避免污染正式站。狀態 Draft | PRD-018 §9.1 X-6；PRD-018 核准 |
