# PRD-001: 角色切換與預約門禁名單

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 核准 | 使用者，2026-12-19（與 baseline、PRD-005、PRD-006 同批） |
| 建立日期 | 2026-05-09（2026-12-19 依審查第 1~3 輪改寫） |
| 歸屬 SD | SD-IDENTITY（`docs/sd/00-SD-PLAN.md` §0；`gatekeeper_rules` 與熟客名單（保母登錄）歸 SD-IDENTITY，使用者 2026-12-19 決定。舊版 SD-001 僅作參考） |
| 測試情境 | TS-001 |
| 相依 PRD | PRD-000（註冊時依所選角色建立 profile、Email 正規化、登入）；PRD-005（門禁名單在預約頁的生效規則 BR-6、BR-7、§4.1、AC-1.3~1.5；送單時的問卷免填判斷 §4.3、BR-13，熟客名單（保母登錄）的免填效果由 PRD-005 §4.3、BR-13、BR-20、AC-3.7 定義，該修訂（§9.3 X-2）In Review、與本卡同批核准）；PRD-014（角色前綴路由守衛 BR-25、角色切換入口圓點 BR-15 / `otherRoleHasUnread`）；PRD-017（保母 profile 初始認證狀態、認證不擋切換 BR-15）；PRD-018（新保母 profile 預設隱藏 AC-1.7、對外不揭露封鎖 BR-10）；PRD-012（訂閱等級與 ADMIN 開通）；PRD-003（方案存在、下架、刪除）；PRD-006（評估頁免填顯示 BR-2、AC-1.3，§9.3 X-3 修訂 In Review、與本卡同批核准）；PRD-010（轉介候選改以 `bookability` 過濾、不另需本卡介面，PRD-010 BR-11，2026-12-24 核准，§9.1） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1 角色（一帳號雙 profile、同時一個角色、ADMIN 不能切換取得、`ROLE_MISMATCH`、OWNER 用詞）、§1.2 資源歸屬（他人 403、不存在 404）、§2.1 方案矩陣（黑名單 PRO+、白名單 ULTIMATE）、§2.2 方案規則（即時查詢、訂閱逾期 / 停權）、§3.5 事前問卷（CQ-59 依 §9.3 X-1 修訂，In Review、與本卡同批核准）、§3.7 錯誤碼與判斷順序、§6 熟客（定義不擴大，CQ-26）與熟客名單（保母登錄）；`docs/sa/nfr/03-SECURITY.md`（NFR-003）SEC-AUTH-3、SEC-AUTH-4、SEC-AZ-1~5、SEC-INPUT-3、SEC-INPUT-5、CQ-4、CQ-46；`docs/sd/SD-FRONTEND-SPEC.md` §2.3（雙主題）、§2.12（角色前綴路由守衛）、§4（testid）；`docs/sd/SD-NOTIFY.md` NA4（`otherRoleAvailable`）；`docs/sd/SD-GLOBAL-SPEC.md` §2.7（去空白）、§2.9（log 遮蔽） |

> 本卡範圍：(1) 同一帳號在 OWNER / SITTER 間切換，以及切到尚無 profile 的角色時建立 profile；(2) 保母設定預約門禁名單（黑名單 / 白名單）；(3) 保母維護「熟客名單（保母登錄）」，下稱「登錄名單」。
> 名詞：baseline §6 的「熟客」仍是「與該保母有過 `COMPLETED` 訂單的飼主」（CQ-26，不擴大）；「登錄名單」是保母以 Email 主動登錄的名單，兩者不同。
> 名單在預約頁與送單時的**效果**（門禁過濾、問卷免填）由 PRD-005 定義；本卡只負責名單的設定、保留、列表，以及提供給 SD-ORDER 的查詢介面。
> 不在本卡：飼主地址（無需求出處，不做，CQ-10）；飼主資料（顯示名稱）編輯歸 PRD-000；內部信用指標歸 PRD-029（2026-12-24 自 PRD-020 拆出）；KYC 狀態、停權與可預約判斷歸 PRD-017 / PRD-018 / PRD-005；線上訂閱歸 PRD-012 / SD-BILLING。

---

## 1. 背景與目的

本系統是雙邊平台，同一帳號可同時擁有飼主（OWNER）與保母（SITTER）兩個 profile，但同一時間只以一個角色操作（baseline §1.1、BR §1.2）。本卡定義角色切換的入口、建立第二個 profile 的方式、切換後 token 與畫面的行為，讓 SD-IDENTITY 可以定出切換 API。另外，PRO 以上保母可用黑名單排除特定客人、ULTIMATE 保母可用白名單只接指定名單上的客人（SAAS「預約門禁」）；保母也可先登錄舊客戶，讓對方送單時免填問卷（使用者 2026-12-19 決定）。本卡定義這些名單怎麼新增、刪除、保留與列出。

## 2. 使用者故事

- **US-1** 身為同時是飼主與保母的使用者，我希望一鍵切換身分，以便在同一個 App 處理接單與送單。
- **US-2** 身為目前只有一種身分的使用者，我希望能開通另一種身分，但不要因為誤點就多出一個空的身分。
- **US-3** 身為 PRO 保母，我希望把特定客人（以 Email）加入黑名單，讓對方看不到我的預約頁或特定方案。
- **US-4** 身為 ULTIMATE 保母，我希望設定白名單，讓只有名單內的客人能預約（例：過年只接老客人），即使對方還沒註冊也能先加入。
- **US-5** 身為降級後的保母，我希望看得到、也刪得掉以前設定的名單，以免重新升級時突然生效。
- **US-6** 身為保母（任何等級），我希望先登錄 LINE 上的老客戶，讓他們第一次在平台送單時不用再填問卷。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 切換角色（目標 OWNER / SITTER） | ✓（本人帳號） | ✓（本人帳號） | ✗ 403 `ROLE_MISMATCH` | ✗ 401 `UNAUTHENTICATED` | 無；不受 KYC、停權、訂閱鎖定影響（PRD-017 BR-15） |
| 切換角色（目標 ADMIN） | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | — |
| 列出本人門禁名單 | ✗ 403 `ROLE_MISMATCH` | ✓ 本人 | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 不限等級（BR-17） |
| 新增門禁規則 | ✗ 403 `ROLE_MISMATCH` | ✓ 本人 | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 黑名單 PRO / ULTIMATE；白名單 ULTIMATE；不足 → 403 `PLAN_REQUIRED` |
| 刪除門禁規則 | ✗ 403 `ROLE_MISMATCH` | ✓ 本人規則；他人 → 403 `FORBIDDEN`；不存在 → 404 | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 不檢查等級（BR-17） |
| 列出 / 新增 / 刪除本人登錄名單 | ✗ 403 `ROLE_MISMATCH` | ✓ 本人；刪除他人 → 403 `FORBIDDEN`；不存在 → 404 | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無（FREE 也可用，BR-22） |

- 呼叫者身分一律取自 token；body 帶的 `sitterId` 等身分欄位被忽略（NFR-003 SEC-AZ-1、SEC-INPUT-2）。
- 名單內容（Email 清單）只有該保母本人可讀。
- **黑白名單**：對任何人（含被列入者本人）都不揭露是否在名單內（PRD-005 §3、PRD-018 BR-10）。
- **登錄名單**：不向第三人揭露；名單上的飼主本人可從「送單時免填問卷」以及預約頁 / 訂單回應的免填原因 `SITTER_LISTED` 得知自己在名單上（CQ-25）。

## 4. 主流程

### 4.1 角色切換（從切換入口）

1. 已登入、目前角色為 OWNER 或 SITTER 的使用者，在全站 `AppHeader` 右上角的角色切換入口（`btn-role-toggle`，BR-3）看到「切換為保母」或「切換為飼主」。入口一律顯示，不論帳號是否已有另一角色的 profile。ADMIN 不顯示入口。
2. 帳號**已有**目標角色 profile → 前端直接呼叫切換 API。
3. 帳號**沒有**目標角色 profile → 先顯示確認框 `role-create-prompt`，文字 `role-create-prompt-message`「您尚未開通{保母 / 飼主}身分，是否建立？」：
   - 按 `role-create-prompt-btn-cancel`「取消」→ 不呼叫任何 API，角色與畫面不變。
   - 按 `role-create-prompt-btn-confirm`「建立並切換」→ 呼叫切換 API。
4. 後端在同一交易內：目標 profile 不存在則建立（新 SITTER profile 的初始狀態見 BR-5）；簽發目標角色的新 access token 與 refresh token；前一組 refresh token 標記 `SUPERSEDED`（BR-7）。
5. 前端改用新 token（存放方式依 NFR-003 SEC-AUTH-4），清除前一角色的頁面快取，`<html data-theme>` 改為目標主題（BR-8），導向目標角色首頁（BR-6）。
6. 切換失敗（5xx、網路錯誤）→ 後續請求仍使用原 token、角色、主題、目前頁面不變，顯示 `role-switch-error`「切換身分失敗，請稍後再試」（EX-8）。

### 4.2 角色切換（從角色前綴路由守衛）

1. 依 PRD-014 BR-25 與 SD-FRONTEND-SPEC §2.12：使用者開啟與目前角色不同前綴的路由（`/owner/*`、`/sitter/*`），且帳號擁有該角色 profile → 出現 `role-switch-prompt`；確認後走 4.1 步驟 4，成功後導向**原路由**（不是目標角色首頁）。
2. 帳號沒有該角色 profile → 守衛不提示、**不建立 profile**，交給該路由的 `RequireRole` 處理（BR-6）。
3. 經守衛確認後切換失敗（5xx、網路錯誤）→ 視同取消：依 SD-FRONTEND-SPEC §2.12，以 `replace` 導向目前角色的通知中心（`/{目前角色}/notifications`），再顯示 `role-switch-error`；角色與 token 不變（EX-8a）。

### 4.3 登入與換發

1. 登入（密碼、Google、WebAuthn）一律以註冊時所選角色簽發 token，不記憶上次使用的角色（BR-9）。
2. access token 過期時，前端以 refresh token 換發；換發後角色等於該 refresh token 簽發時的角色，不回到註冊角色（BR-7）。

### 4.4 門禁名單設定（SITTER）

1. 保母開啟 `/sitter/gatekeeper`（頁面標題 `sitter-gatekeeper-title`「預約名單」）。系統即時查詢保母當下訂閱等級（baseline §2.2）。
2. 門禁區塊依等級顯示（BR-13）：
   - FREE / BASIC：新增區塊換成鎖定區塊 `sitter-gatekeeper-locked`，顯示功能說明與 `gatekeeper-contact-admin`「請聯繫平台管理員開通」；下方仍列出保留的規則（可刪除，BR-17）。
   - PRO：類型選單 `sitter-gatekeeper-select-rule-type` 只有「黑名單」。
   - ULTIMATE：類型選單有「黑名單」「白名單」。
   - 任何等級的類型選單都沒有「免填問卷」選項（BR-12）。
3. 保母輸入對象 Email（`sitter-gatekeeper-input-email`），選擇範圍「全部方案」（`sitter-gatekeeper-btn-scope-global`）或「指定方案」（`sitter-gatekeeper-btn-scope-plan` + `sitter-gatekeeper-select-plan`，列出本人全部方案，含已下架者），按 `sitter-gatekeeper-btn-add`。一次新增一筆（BR-15）。
4. 後端依 BR-21 判斷順序檢查；通過 → 存正規化後的 Email，回 201 與該規則；列表新增一列 `sitter-gatekeeper-rule-{ruleId}`。
5. 列表顯示全部規則（不分頁，依建立時間新到舊）：Email、類型（黑名單 / 白名單）、範圍（「全部方案」或方案名稱，已下架方案加註「（已下架）」）；依當下等級不生效的規則顯示 `sitter-gatekeeper-rule-{ruleId}-inactive`「未生效（目前方案不支援）」（BR-17）。
6. 按 `sitter-gatekeeper-rule-{ruleId}-btn-delete` → 刪除，回 200，該列消失。
7. 新增或刪除不寄任何通知（BR-19）。

### 4.5 熟客名單（保母登錄）設定（SITTER）

1. 保母在 `/sitter/gatekeeper` 頁的登錄名單區塊 `sitter-gatekeeper-regular`（不受 FREE / BASIC 鎖定區塊遮蔽，BR-27）看到說明「名單上的飼主送出預約時免填事前問卷」與目前名單。
2. 輸入 Email（`sitter-gatekeeper-regular-input-email`），按 `sitter-gatekeeper-regular-btn-add`。後端依 BR-23 檢查；通過 → 201；列表新增一列 `sitter-gatekeeper-regular-item-{entryId}`。
3. 按 `sitter-gatekeeper-regular-item-{entryId}-btn-delete` → 刪除，回 200。
4. 被加入或移除的人不收到任何通知（BR-26）。
5. 名單在送單時的效果（免填問卷、免填原因 `SITTER_LISTED`）由 PRD-005 定義（BR-24）；本卡只提供查詢介面（BR-28）。
6. 上線順序：本區塊與 API 必須和 SD-ORDER 的免填判斷同一次發布（BR-30）。

## 5. 狀態轉移

無。角色切換改變的是 token 的角色，不是實體狀態；新 profile 的初始狀態見 BR-5（KYC 狀態機屬 PRD-017）。門禁規則與登錄名單只有新增與刪除，沒有狀態。

## 6. 業務規則

### 6.1 角色切換與 profile 建立

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 角色值只有 `OWNER`、`SITTER`（程式與文件不用 `CLIENT`）。切換成功後 token 角色 = 目標角色，userId 不變。ADMIN 不能透過切換取得：目標為 ADMIN → 403 `ROLE_MISMATCH`；以 ADMIN token 呼叫切換 → 403 `ROLE_MISMATCH`（端點只接受 OWNER / SITTER token）。目標值不在 {`OWNER`, `SITTER`, `ADMIN`} → 400 `VALIDATION_FAILED`（`field=targetRole`）。系統不會自動切換角色。目標 = 目前角色 → 200，照常換發新 token（前一組 refresh token `SUPERSEDED`），前端不送此請求。舊值 `CLIENT` 的過渡（request 是否暫時接受、`Profile.type` 遷移）由 SD-IDENTITY 決定（§9.2 G-1） | baseline §1.1、§3.7；NFR-003 SEC-AZ-4.1、CQ-46；PRD-000 第 74 行；審查第 1 輪 I1、B6；CQ-13（使用者 2026-12-19） |
| BR-2 | 一個帳號最多一個 OWNER profile 與一個 SITTER profile。註冊（含 Google 首次登入）時依所選角色建立該 profile（PRD-000）；另一角色的 profile 只能由本卡 BR-4 建立。`profiles` 的 table 歸屬見 §9.1 | baseline §1.1；PRD-000；SD-001 2026-09 修復 |
| BR-3 | 角色切換入口（`btn-role-toggle`）放在全站 `AppHeader` 右上角，所有 OWNER / SITTER 登入後頁面都看得到；對目前角色為 OWNER 或 SITTER 的帳號一律顯示，文字依目前角色為「切換為保母」或「切換為飼主」；ADMIN 不顯示。另一角色有未讀通知（`otherRoleHasUnread = true`）時入口顯示圓點 `btn-role-toggle-unread-dot`（PRD-014 BR-15）。「我的」頁定義後可再加第二個入口，testid 另定 | CQ-2、CQ-11（使用者 2026-12-19）；PRD-014 BR-11、BR-15；SD-FRONTEND-SPEC §4 |
| BR-4 | 切換到沒有 profile 的角色：前端先顯示確認框，確認後才呼叫切換 API；後端在同一交易內建立 profile 並簽發新 token。同一帳號同時送出多次建立，最後只有一筆該角色 profile，每次請求都回 200（會造成重複資料的競爭，須處理） | CQ-2（使用者 2026-12-19）；SD-001 技術決策 3 |
| BR-5 | 新建 SITTER profile 的初始狀態：KYC `UNVERIFIED`（PRD-017 §5）、公開檔案隱藏（PRD-018 AC-1.7）、訂閱等級視為 FREE（無訂閱資料）；不會因此通知 ADMIN 或任何人。新建 OWNER profile 無額外資料。建立後下一次 NA4 查詢的 `otherRoleAvailable = true`（資料來源為 SD-IDENTITY 的 `AccountRoleQuery`，SD-IDENTITY 須取代目前的 `TransitionalAccountRoleQuery`，§9.1） | CQ-2（使用者 2026-12-19）；PRD-017 §5；PRD-018 AC-1.7；SD-NOTIFY NA4；SD-FRONTEND-SPEC §2.12 |
| BR-6 | PRD-014 BR-25 的路由守衛只在帳號已有該角色 profile 時提示切換，**不建立 profile**；經守衛確認的切換成功後導向原路由（含 query、hash）。從切換入口切換則導向目標角色的「行程」首頁（BR §2.1 / §2.2）；該路由定義前導向 `/owner/notifications` 或 `/sitter/notifications`（與 PRD-014 BR-25 取消時的導向一致） | CQ-2、CQ-12（使用者 2026-12-19）；PRD-014 BR-25；SD-FRONTEND-SPEC §2.12 |
| BR-7 | 每次切換簽發新的 access 與 refresh token，前一組 refresh token 標記 `SUPERSEDED`，再使用 → 401；前一組 access token **不會立即失效**，在其有效期（15 分鐘）內仍可用、且帶切換前的角色。之後以 refresh 換發，角色維持切換後的角色。token 的存放位置依 NFR-003 SEC-AUTH-4，本卡不規定 | NFR-003 SEC-AUTH-3.4、SEC-AUTH-4、CQ-4；SD-001 技術決策 2；baseline §1.1；審查第 1 輪 S6 |
| BR-8 | 切換後畫面：`<html>` 的 `data-theme` 為 `sitter`（SITTER，Amber）或 `client`（OWNER，Blue）；底部導覽 `nav-bottom-notifications` 連到 `/sitter/notifications` 或 `/owner/notifications`；前一角色的頁面資料快取清除。`data-theme` 值是前端主題識別字，是否改名由 SD-FRONTEND-SPEC 決定 | SD-FRONTEND-SPEC §2.3、§3 BottomNav；SD-001 UX 設計 |
| BR-9 | 登出後重新登入，一律進入註冊時所選的角色，不記憶上次使用的角色 | CQ-3（使用者 2026-12-19） |
| BR-10 | 正式登入的使用者切換時一律對自己的帳號呼叫切換 API，不得改以 Demo 種子帳號登入（切換過程 `POST /api/auth/login` 呼叫 0 次）。Demo 模式（種子帳號 session）的行為不在本卡範圍 | SD-001 D3（2026-10 修復）；審查第 1 輪 S5 |
| BR-11 | 切換不受 KYC 狀態、ADMIN 停權、訂閱鎖定影響。保母端 KYC 橫幅、停權顯示與預約頁可預約判斷以 PRD-017 / PRD-018 / PRD-005 §4.1 為準，本卡不定義 | PRD-017 BR-2、BR-15；PRD-018 BR-9；審查第 1 輪 I4 |

### 6.2 門禁名單

> BR-31 為審查第 3 輪新增，置於本節表末（編號沿用，不重排以免改動引用；BR-22~30 在 §6.3）。

| # | 規則 | 出處 |
|---|------|------|
| BR-12 | 門禁規則類型只有「黑名單」`BLACK`、「白名單」`WHITE`；範圍只有「全部方案」`GLOBAL`、「指定方案」`PLAN`（必帶本人的 `planId`；`GLOBAL` 不得帶 `planId`）。其他類型（含舊值 `NO_QUESTIONNAIRE`）→ 400 `VALIDATION_FAILED`（`field=ruleType`），門禁區塊不得提供「免填問卷」類型。免填問卷改由登錄名單（§6.3）處理。BR-29 遷移完成前，資料表中殘留的舊 `NO_QUESTIONNAIRE` 資料列不出現在門禁列表、不計入 BR-15 上限、不參與 BR-16 的衝突與重複判定、不參與門禁評估（門禁改寫與 BR-30 是否同一次發布由 SD-IDENTITY 決定，本句兩種情況都適用） | baseline §3.5、CQ-59（2026-12-19 修訂）；PRD-005 BR-20；使用者 2026-12-19 追加決定；審查第 1 輪 B1、第 3 輪 R3-S2 |
| BR-13 | 新增規則時依保母**當下**訂閱等級（即時查詢，不看 token）：PRO 可新增黑名單；ULTIMATE 可新增黑名單、白名單；FREE / BASIC 新增任何規則、PRO 新增白名單 → 403 `PLAN_REQUIRED`。保母自助升級已關閉，畫面引導「請聯繫平台管理員開通」（由 ADMIN 開通，PRD-012；線上訂閱待 PRD-012 / SD-BILLING） | baseline §2.1、§2.2；NFR-003 SEC-AZ-5.2；SD-001 API §3 |
| BR-14 | 兩種名單都以 Email 識別。儲存與比對前正規化：依 SD-GLOBAL-SPEC §2.7 去頭尾空白後轉小寫（與 PRD-000 Email 正規化同一函式）。**不檢查該 Email 是否有帳號**，合法輸入一律 201，回應不因帳號存在與否而不同（防帳號列舉）；可先加入尚未註冊的人。比對以帳號**當下**的正規化 Email 為準：對方更換 Email 即脫離名單；已註銷帳號的 Email 依 PRD-000 冷卻期後被重新註冊時，新帳號沿用該 Email 在各保母名單上的身分（名單綁 Email、不綁帳號的結果）。Email 欄位名一律 `targetEmail`；長度上限 254 字元（去空白後計），格式錯誤、空白或超過 → 400 `VALIDATION_FAILED`（`field=targetEmail`）。保母把自己帳號的 Email 加入任一名單 → 422 `GATEKEEPER_INVALID_TARGET`（「不能把自己加入名單」） | CQ-1、CQ-14、CQ-15（使用者 2026-12-19）；PRD-000 資料規則「Email 正規化」、第 110 行冷卻期；NFR-003 SEC-INPUT-3.3。254 的出處是 CQ-15，PRD-000 尚無此上限（§9.1） |
| BR-15 | 一次新增一筆，不提供批次新增。每位保母門禁規則上限 **100 條**（各範圍、各類型合計），已達 100 條再新增 → 422 `GATEKEEPER_LIMIT_REACHED`（payload `limit=100`）。列表不分頁，一次回傳全部 | CQ-6（使用者 2026-12-19）；NFR-003 SEC-INPUT-5 |
| BR-16 | 衝突與重複：同一範圍（同為 `GLOBAL`，或同一 `planId`）、同一 Email 同時有黑名單與白名單 → 409 `GATEKEEPER_RULE_CONFLICT`（payload 帶既有規則 `ruleId`、`ruleType`），不新增；完全相同的規則（類型、範圍、`planId`、Email 皆同）再次新增 → 200 回既有規則、不新增、不計入上限；不同範圍可並存（例：全域黑名單 + 方案白名單），實際效果依 PRD-005 BR-7（全域黑名單優先顯示「保母目前不開放預約」） | CQ-9（使用者 2026-12-19）；PRD-005 BR-7 |
| BR-17 | 降級前留下的規則一律保留。列表一律回傳全部規則，每條附 `effective`（布林）：黑名單在當下等級為 PRO / ULTIMATE 時為 true，白名單在當下等級為 ULTIMATE 時為 true，其餘 false（與 PRD-005 BR-6 同一判斷）。刪除不檢查等級；只有新增檢查等級（BR-13）。FREE / BASIC 的鎖定畫面下方仍列出保留的規則並可刪除。`effective=false` 的列顯示「未生效（目前方案不支援）」 | CQ-5（使用者 2026-12-19）；PRD-005 BR-6；審查第 1 輪 B2 |
| BR-18 | 訂閱鎖定（逾期未續訂）或 ADMIN 停權期間，門禁名單照樣可新增、刪除，不回 `SUBSCRIPTION_LOCKED`；等級檢查仍依 BR-13 | CQ-4（使用者 2026-12-19）；baseline §2.2（鎖定清單不含門禁） |
| BR-19 | 名單只影響**新的預約**（PRD-005 預約頁與 O1）；不影響既有訂單（含 `PENDING`）的評估、報價、付款、行程，也不影響變更協商（PRD-016 新增行程不檢查門禁）。新增、刪除都不通知被加入者，也不通知其他人 | CQ-7（使用者 2026-12-19）；PRD-018 BR-10 |
| BR-20 | 方案範圍：`planId` 不存在 → 404 `NOT_FOUND`；屬於其他保母 → 403 `FORBIDDEN`。方案白名單只在本頁設定，PRD-003 方案編輯頁只顯示「此方案有門禁」標記並連到本頁。方案下架時規則保留（重新上架後依等級恢復效果）；已下架的方案也可新增方案範圍規則（方案選單列出含已下架的全部本人方案，標「（已下架）」）；方案刪除時一併刪除該方案的規則（跨模組做法見 §9.1 SD-SUPPLY） | CQ-8、CQ-17（使用者 2026-12-19）；baseline §1.2 |
| BR-21 | 門禁名單新增的錯誤判斷順序（baseline §3.7）：401 → 403 `ROLE_MISMATCH` → 404 → 403 `FORBIDDEN` → 400 → 完全相同規則已存在（200，不寫入，即使當下等級不足或已達上限）→ 409 `GATEKEEPER_RULE_CONFLICT`（模組狀態類 409，緊接第 9 步）→ 422 `GATEKEEPER_INVALID_TARGET` → 422 `GATEKEEPER_LIMIT_REACHED`（同屬第 12 步，`INVALID_TARGET` 先）→ 403 `PLAN_REQUIRED`（第 13 步） | baseline §3.7；CQ-16（使用者 2026-12-19）；審查第 2 輪 R2-S4 |
| BR-31 | 既有黑白名單資料遷移（由「目標帳號 id」改存正規化 Email，BR-14）：每條既有 `BLACK` / `WHITE` 規則以目標帳號**目前**的 Email 正規化後建立，類型、範圍、`planId` 不變；遷移後完全相同的規則合併為一條（BR-16）。邊界：(1) 遷移後某保母超過 100 條 → 全部遷移，不受 BR-15 上限限制；超過的保母只能刪除、不能新增，直到低於 100 條（CQ-28 (1)）。(2) 目標帳號已註銷（`DELETED`，PRD-000 軟刪除保留 Email）：**黑名單**以該註銷帳號最後一個 Email 遷移、繼續封鎖（該 Email 冷卻期後被重新註冊時，新帳號仍在黑名單上，與 BR-14 一致）；**白名單**略過不遷移（CQ-28 (2)）。(3) 目標為保母本人，或遷移所得 Email 等於保母本人當下的 Email → 略過（CQ-28 (3)、BR-14）。(4) 遷移後同一範圍、同一 Email 同時出現黑名單與白名單（只會發生在註銷帳號的 Email 已被他人重新註冊時）→ 保留黑名單、略過白名單，計入遷移紀錄的略過筆數（CQ-29）。略過與合併筆數寫進遷移紀錄。遷移由 SD-IDENTITY 執行，與門禁改存 Email 同一次發布。**驗收**：一次性資料遷移，E2E 造不出遷移前資料，不列 AC，由 SD-IDENTITY 遷移整合測試承擔；必測案例：已註冊目標以目前 Email 遷移、類型 / 範圍 / `planId` 不變；完全相同規則合併；(1) 超過 100 條全部遷移且之後新增回 422、刪到低於 100 後可新增；(2) 註銷帳號的黑名單以最後 Email 遷移、白名單略過；(3) 本人與 Email 等於本人者略過；(4) 黑白衝突保留黑名單；略過與合併筆數寫進遷移紀錄 | CQ-28、CQ-29（使用者 2026-12-19）；黑名單例外為使用者 2026-12-19 決定；PRD-000 資料規則「帳號軟刪除」「身分唯一性」；審查第 3 輪 R3-S3、第 4 輪 R4-S1 |

### 6.3 熟客名單（保母登錄）

| # | 規則 | 出處 |
|---|------|------|
| BR-22 | 保母可維護一份登錄名單，**不限方案等級**（FREE 也可用）；訂閱鎖定或 ADMIN 停權期間照樣可新增、刪除，不回 `SUBSCRIPTION_LOCKED`、也不回 `PLAN_REQUIRED` | 使用者 2026-12-19 追加決定；比照 CQ-4 |
| BR-23 | 登錄名單以 Email 識別，規則同 BR-14（正規化、不檢查帳號是否存在、合法輸入一律 201、`field=targetEmail`、上限 254 字元、加自己 422 `GATEKEEPER_INVALID_TARGET`）；同一 Email 重複新增 → 200 回既有項目、不新增；一次新增一筆；列表不分頁。錯誤判斷順序比照 BR-21（沒有 409 與 403 `PLAN_REQUIRED`）：401 → 403 `ROLE_MISMATCH` → 404 → 403 `FORBIDDEN` → 400 → 重複（200）→ 422 `GATEKEEPER_INVALID_TARGET` → 422 `REGULAR_LIST_LIMIT_REACHED`。兩張名單錯誤碼前綴不同（`GATEKEEPER_*` / `REGULAR_LIST_*`），由 SD-IDENTITY 錯誤碼表註明 | 使用者 2026-12-19 追加決定；CQ-1、CQ-19；審查第 2 輪 R2-S4 |
| BR-24 | 登錄名單在送單時的效果（免填問卷、免填原因 `SITTER_LISTED`、與 `REGULAR_OWNER` / `NO_ACTIVE_QUESTIONS` 的優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`、只影響新預約）由 PRD-005 定義（§9.3 X-2 承接原 AC-3.4 / 3.5）。本卡只提供以（保母、飼主帳號）查詢該飼主當下的正規化 Email 是否在該保母登錄名單上的介面（BR-28） | 使用者 2026-12-19 追加決定；CQ-20、CQ-22（使用者 2026-12-19）；審查第 2 輪 R2-B1 |
| BR-25 | 登錄名單與黑白名單彼此獨立：在登錄名單不代表在白名單；在黑名單（或不在生效中的白名單）的人仍依 PRD-005 §4.1 被擋，登錄名單不解除封鎖；同一 Email 同時在黑名單與登錄名單不衝突、不回 409。登錄名單上限另計，每位保母最多 100 筆，超過 → 422 `REGULAR_LIST_LIMIT_REACHED`（payload `limit=100`），不與門禁 100 條共用 | CQ-18、CQ-19（使用者 2026-12-19） |
| BR-26 | 新增、刪除登錄名單不通知任何人；揭露範圍見 §3（不向第三人揭露，名單上的飼主本人可得知） | 比照 CQ-7；CQ-25（使用者 2026-12-19） |
| BR-27 | 登錄名單放在 `/sitter/gatekeeper` 頁（標題 `sitter-gatekeeper-title`「預約名單」），是獨立區塊 `sitter-gatekeeper-regular`，不受 FREE / BASIC 的門禁鎖定區塊遮蔽 | CQ-23（使用者 2026-12-19）；testid 依 SD-FRONTEND-SPEC §4 `[role]-[screen]-[element]`（審查第 2 輪 R2-S3） |
| BR-28 | 登錄名單與門禁規則同歸 SD-IDENTITY（共用 Email 正規化）；SD-ORDER 於 O1、E31 透過 SD-IDENTITY 提供的查詢介面判斷，不直接讀表 | CQ-24（使用者 2026-12-19）；I13 |
| BR-29 | 舊 `NO_QUESTIONNAIRE` 門禁規則資料遷移成登錄名單：以該規則目標帳號目前的 Email 建立項目（同一保母重複者合併），遷移後刪除原規則；遷移由 SD-IDENTITY 執行，與 BR-30 同一次發布。舊規則不論範圍（`GLOBAL` 或 `PLAN`）都遷移成登錄名單項目；登錄名單沒有方案範圍，因此方案範圍的舊規則會擴大為對該保母所有方案免填（舊規則本來就沒有效果，G-5，擴大不影響既有行為）。邊界情況依 CQ-28：超過 100 筆全部遷移、之後只能刪不能增直到低於 100；目標帳號已註銷或為保母本人略過（黑名單的註銷帳號例外只適用 BR-31，不適用登錄名單）；略過筆數寫進遷移紀錄。**資料保留**：門禁改存 Email（BR-31）若早於 BR-30 發布，殘留的 `NO_QUESTIONNAIRE` 資料列須保留目標帳號 id 直到本條執行，否則無法判斷註銷與本人；或 BR-31 與 BR-30 同一次發布，由 SD-IDENTITY 擇一。**驗收**：不列 AC，由 SD-IDENTITY 遷移整合測試承擔；必測案例：已註冊目標遷移成項目、`GLOBAL` 與 `PLAN` 範圍都遷移、同一保母重複者合併、超過 100 筆全部遷移且之後新增回 422 `REGULAR_LIST_LIMIT_REACHED`、註銷帳號略過、本人略過、遷移後原規則刪除、略過筆數寫進遷移紀錄 | CQ-21、CQ-28（使用者 2026-12-19）；審查第 4 輪 R4-S1~S3 |
| BR-30 | 登錄名單區塊、登錄名單 API、BR-29 遷移，與 SD-ORDER 的免填修改（§9.3 X-4）同一次發布上線。在那之前前端不渲染 `sitter-gatekeeper-regular`，登錄名單 API 回 404 `NOT_FOUND` | CQ-27（使用者 2026-12-19） |

## 7. 例外處理

### 7.1 角色切換

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 匿名呼叫切換 API | 拒絕 | 401 `UNAUTHENTICATED`（不得是 403，NFR-003 SEC-AZ-2.2） | 導向登入 |
| EX-2 | ADMIN token 呼叫切換 | 拒絕，token 不變 | 403 `ROLE_MISMATCH` | ADMIN 畫面無切換入口 |
| EX-3 | 目標為 ADMIN | 拒絕，token 不變 | 403 `ROLE_MISMATCH` | 不適用（前端不提供此選項） |
| EX-4 | 目標值不合法（例 `FOO`、空值） | 拒絕 | 400 `VALIDATION_FAILED`（`field=targetRole`） | 不適用 |
| EX-5 | 目標 = 目前角色 | 照常換發新 token，前一組 refresh token `SUPERSEDED`（BR-1） | 200 | 前端不送此請求 |
| EX-6 | 切到沒有 profile 的角色，在確認框按取消 | 不呼叫 API，不建立 profile | — | 角色、畫面不變 |
| EX-7 | 同一帳號同時送出兩次建立同角色 profile | 只建一筆，兩次都成功 | 200 / 200 | 切換成功 |
| EX-8 | **從切換入口**切換，切換 API 5xx 或網路錯誤 | 沿用原 token；角色、主題、頁面不變 | 5xx / 無回應 | `role-switch-error`「切換身分失敗，請稍後再試」 |
| EX-8a | **經路由守衛**確認後切換，切換 API 5xx 或網路錯誤 | 沿用原 token、角色不變；視同取消，`replace` 導向 `/{目前角色}/notifications`（SD-FRONTEND-SPEC §2.12，§4.2 步驟 3） | 5xx / 無回應 | 通知中心頁，顯示 `role-switch-error` |
| EX-9 | 點擊切換時 access token 已過期 | 先以 refresh 換發（SD-FRONTEND-SPEC §2.1），再完成切換 | 200 | 切換成功 |
| EX-10 | 點擊切換時 refresh token 也失效 | 清除 session，導向 `/login?redirect=<目前路徑>` | 401 `UNAUTHENTICATED` | 登入頁 |
| EX-11 | 切換後以前一組 refresh token 換發 | 拒絕 | 401（`SUPERSEDED`，不視為重用） | 導向登入 |
| EX-12 | 以 OWNER token 呼叫保母端 API（例：門禁列表） | 拒絕，不自動切換 | 403 `ROLE_MISMATCH` | 不適用 |
| EX-13 | 只有 OWNER profile 的帳號開啟 `/sitter/*` 路由 | 守衛不提示、不建立 profile，交給 `RequireRole` | — | 被 `RequireRole` 導離（現況導 `/demo`，SD-FRONTEND-SPEC §2.12） |
| EX-14 | 樂觀鎖 / 冪等 | 不適用：切換對同一輸入天然冪等（BR-4），不收 `Idempotency-Key` | — | — |
| EX-15 | 外部服務（Resend、GCS）失敗 | 不適用：切換與建立 profile 不寄信、不存檔 | — | — |

### 7.2 門禁名單

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-16 | 匿名呼叫列表 / 新增 / 刪除 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-17 | OWNER 或 ADMIN token 呼叫 | 拒絕 | 403 `ROLE_MISMATCH` | 不適用 |
| EX-18 | 刪除其他保母的規則 | 拒絕，不改資料 | 403 `FORBIDDEN` | 不適用（列表只有本人規則） |
| EX-19 | 刪除不存在（含已刪除）的規則 | 拒絕 | 404 `NOT_FOUND` | 「此規則已不存在」，重新載入列表 |
| EX-20 | `planId` 不存在 / 屬於他人 | 拒絕 | 404 `NOT_FOUND` / 403 `FORBIDDEN` | 「找不到此方案，請重新整理」 |
| EX-21 | Email 格式錯誤、空白、超過 254 字元（BR-14） | 拒絕 | 400 `VALIDATION_FAILED`（`field=targetEmail`） | `sitter-gatekeeper-form-error`「請輸入有效的 Email」（前端先擋） |
| EX-22 | 類型不是 `BLACK` / `WHITE`（含 `NO_QUESTIONNAIRE`）；`PLAN` 未帶 `planId`；`GLOBAL` 帶 `planId` | 拒絕 | 400 `VALIDATION_FAILED`（`field=ruleType` / `planId`） | 不適用（前端不提供） |
| EX-23 | 方案不足（FREE / BASIC 新增任何規則；PRO 新增白名單） | 拒絕 | 403 `PLAN_REQUIRED` | `sitter-gatekeeper-form-error`「此為專業版 / 頂級版功能，請聯繫平台管理員開通」 |
| EX-24 | 訂閱鎖定或停權 | 照常處理（BR-18） | 依其他規則 | 同一般情況 |
| EX-25 | 同範圍同 Email 黑白衝突 | 拒絕，不新增 | 409 `GATEKEEPER_RULE_CONFLICT`（payload `ruleId`、`ruleType`） | `sitter-gatekeeper-form-error`「此 Email 在同一範圍已有{黑名單 / 白名單}規則，請先刪除再新增」 |
| EX-26 | 重複送出相同規則 | 不新增，回既有規則 | 200 | 列表不變 |
| EX-27 | 已達 100 條 | 拒絕 | 422 `GATEKEEPER_LIMIT_REACHED`（payload `limit=100`） | `sitter-gatekeeper-form-error`「門禁名單最多 100 筆，請先刪除不需要的規則」 |
| EX-28 | 加入保母自己的 Email | 拒絕，不新增（BR-14） | 422 `GATEKEEPER_INVALID_TARGET` | `sitter-gatekeeper-form-error`「不能把自己加入名單」 |
| EX-29 | 樂觀鎖 | 不適用：規則只有新增與刪除，沒有更新。同一保母多裝置同時新增衝突規則，由資料庫唯一性保證最後只存在一種（一個 201、另一個 409） | 201 / 409 | — |
| EX-30 | 外部服務（Resend、GCS）失敗 | 不適用：不寄信、不存檔（BR-19） | — | — |

### 7.3 熟客名單（保母登錄）

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-31 | 匿名；OWNER / ADMIN token | 拒絕 | 401 `UNAUTHENTICATED`；403 `ROLE_MISMATCH` | 不適用 |
| EX-32 | 刪除他人項目 / 不存在項目 | 拒絕 | 403 `FORBIDDEN` / 404 `NOT_FOUND` | 「此項目已不存在」，重新載入 |
| EX-33 | Email 格式錯誤、空白、超過 254 字元 | 拒絕 | 400 `VALIDATION_FAILED`（`field=targetEmail`） | `sitter-gatekeeper-regular-form-error`「請輸入有效的 Email」 |
| EX-34 | 重複新增 | 不新增，回既有項目 | 200 | 列表不變 |
| EX-35 | 已達 100 筆（BR-25） | 拒絕 | 422 `REGULAR_LIST_LIMIT_REACHED`（payload `limit=100`） | `sitter-gatekeeper-regular-form-error`「熟客名單最多 100 筆，請先刪除不需要的項目」 |
| EX-36 | 方案等級、訂閱鎖定、停權 | 不檢查，照常處理（BR-22） | — | — |
| EX-37 | 加入自己的 Email | 拒絕，不新增（BR-14） | 422 `GATEKEEPER_INVALID_TARGET` | `sitter-gatekeeper-regular-form-error`「不能把自己加入名單」 |
| EX-38 | 外部服務失敗；樂觀鎖 | 不適用（不寄信、不存檔；只有新增與刪除） | — | — |
| EX-39 | 尚未與 SD-ORDER 免填修改同一次發布（BR-30） | 不提供功能 | 404 `NOT_FOUND` | 頁面不出現 `sitter-gatekeeper-regular` |

## 8. 驗收標準（AC）

### 子模組 1：角色切換與 profile 建立

- [ ] **AC-1.1 (雙角色帳號從入口切換)**：Given 帳號 U 有 OWNER 與 SITTER profile、以密碼正式登入、目前角色 SITTER，When 按 `btn-role-toggle`「切換為飼主」，Then 切換 API 回 200，新 access token 的角色 claim = `OWNER`、userId 與切換前相同；`<html data-theme="client">`；`nav-bottom-notifications` 連到 `/owner/notifications`；導向 OWNER 首頁（「行程」首頁路由定義前為 `/owner/notifications`，BR-6）；`btn-role-toggle` 位於 `AppHeader` 並改顯示「切換為保母」；整個過程 `POST /api/auth/login` 呼叫 0 次。When 再按「切換為保母」，Then claim = `SITTER`、`data-theme="sitter"`。對應：BR-1、BR-3、BR-6、BR-8、BR-10
- [ ] **AC-1.2 (切換後的 token 與重新登入)**：Given U（註冊角色 SITTER）切換為 OWNER，When 以切換前的 refresh token 換發，Then 401；When 以切換前的 access token（未過期）呼叫 SITTER 端點（門禁列表），Then 200（舊 token 在有效期內仍帶 SITTER 角色）；When 以切換後的 refresh token 換發，Then 新 access token 角色 = `OWNER`。When U 登出再以密碼登入，Then 角色 = `SITTER`。對應：BR-7、BR-9、EX-11
- [ ] **AC-1.3 (只有一種 profile：確認後建立)**：Given 帳號 W 只有 OWNER profile，Then `btn-role-toggle` 顯示「切換為保母」。When 按下，Then 出現 `role-create-prompt`，`role-create-prompt-message` 為「您尚未開通保母身分，是否建立？」；When 按「取消」，Then 切換 API 呼叫 0 次、W 的 profile 仍只有 1 筆、`data-theme="client"`。When 再按入口並按「建立並切換」，Then 200、角色 = `SITTER`、W 有 1 筆 SITTER profile；保母端 `sitter-kyc-banner` 顯示「尚未完成實名認證，完成後才能接受預約」（KYC `UNVERIFIED`）；公開設定為隱藏（`sitter-profile-hidden-hint`）；訂閱等級為 FREE（門禁區塊顯示 `sitter-gatekeeper-locked`）；NA4 回 `otherRoleAvailable = true`。對應：BR-3、BR-4、BR-5、EX-6
- [ ] **AC-1.4 (建立的併發)**：Given 帳號 V 只有 SITTER profile，When 以同一 token 同時送出 2 次目標 `OWNER` 的切換，Then 兩次都 200、V 的 OWNER profile 恰 1 筆。對應：BR-4、EX-7
- [ ] **AC-1.5 (路由守衛與角色隔離)**：情境 1：Given U 有雙 profile、目前 OWNER，When 開啟 `/sitter/gatekeeper`，Then 出現 `role-switch-prompt`，確認後角色 = `SITTER` 並停在 `/sitter/gatekeeper`（守衛行為依 PRD-014 AC-2.5，本卡只驗導向原路由）。情境 2：Given W 只有 OWNER profile，When 開啟 `/sitter/gatekeeper`，Then 不出現 `role-switch-prompt`，URL 被 `RequireRole` 導離 `/sitter/gatekeeper`（現況 `/demo`），頁面不出現任何 `sitter-gatekeeper-*` 元素，W 的 profile 仍只有 1 筆。情境 3：When 以 OWNER token 呼叫門禁列表 API，Then 403 `ROLE_MISMATCH`；切換為 SITTER 後以新 token 呼叫，Then 200。對應：BR-6、EX-12、EX-13
- [ ] **AC-1.6 (切換端點的拒絕情境)**：When 匿名呼叫切換 → 401 `UNAUTHENTICATED`；When ADMIN token 呼叫（任何目標）→ 403 `ROLE_MISMATCH`，且 ADMIN 畫面不存在 `btn-role-toggle`；When U 以目標 `ADMIN` 呼叫 → 403 `ROLE_MISMATCH`、token 角色不變；When 目標為 `FOO` → 400 `VALIDATION_FAILED`（`field=targetRole`）；When 目標 = 目前角色 → 200、換發新 token（角色不變），以前一組 refresh token 換發 → 401。以上情境都不新增 profile。對應：BR-1、EX-1~EX-5
- [ ] **AC-1.7 (切換失敗與 token 過期)**：情境 1：Given U 目前為 SITTER、停在 `/sitter/gatekeeper`，切換 API 回 500，When U 按 `btn-role-toggle`，Then 出現 `role-switch-error`「切換身分失敗，請稍後再試」；`data-theme="sitter"`、URL 不變；之後頁面送出的下一個 API 請求所帶 access token 的角色 claim 仍為 `SITTER`，以它呼叫門禁列表回 200（不斷言 token 存放位置，依 NFR-003 SEC-AUTH-4）。情境 2：Given U 的 access token 已過期、refresh 有效，When 按切換，Then 先換發再完成切換，角色 = 目標。情境 3：Given access 與 refresh 都失效，When 按切換，Then 導向 `/login?redirect=<目前路徑>`。對應：BR-7、EX-8~EX-10

### 子模組 2：門禁名單設定

- [ ] **AC-2.1 (依等級顯示與新增權限)**：Given 保母分別為 FREE、BASIC，When 開啟 `/sitter/gatekeeper`，Then 出現 `sitter-gatekeeper-locked` 與 `gatekeeper-contact-admin`「請聯繫平台管理員開通」，不出現 `sitter-gatekeeper-btn-add`；When 直接呼叫新增黑名單，Then 403 `PLAN_REQUIRED`、無新規則。Given PRO，Then `sitter-gatekeeper-select-rule-type` 只有「黑名單」；When 呼叫新增白名單，Then 403 `PLAN_REQUIRED`。Given ULTIMATE，Then 選項為「黑名單」「白名單」。任何等級的選項都不含「免填問卷」。對應：BR-12、BR-13、EX-23
- [ ] **AC-2.2 (新增黑名單與不揭露帳號存在)**：Given PRO 保母 S、已註冊飼主 X（Email `x@example.com`）有一張 S 的 `PENDING` 訂單，When S 以 `  X@Example.COM ` 新增全部方案黑名單，Then 201、規則 Email = `x@example.com`、`effective = true`，列表出現 `sitter-gatekeeper-rule-{ruleId}`（Email、「黑名單」、「全部方案」）；X 的那張訂單仍為 `PENDING`、X 與 S 的通知數不變。When S 新增未註冊的 `new@example.com`，Then 201，回應欄位與上一筆相同（只有值不同），不出現「查無此帳號」。對應：BR-14、BR-19、EX-21
- [ ] **AC-2.3 (白名單與方案範圍)**：情境 1：Given ULTIMATE 保母 S 有方案 P1、P2，When 依序新增全域白名單 A、P1 白名單 B、P2 黑名單 C，Then 皆 201，列表 3 列，範圍分別顯示「全部方案」「P1 名稱」「P2 名稱」。情境 2：When 以其他保母的 `planId` 新增 → 403 `FORBIDDEN`；以不存在的 `planId` → 404 `NOT_FOUND`；`PLAN` 不帶 `planId` → 400 `VALIDATION_FAILED`（`field=planId`）。情境 3：When S 將 P1 下架，Then B 的規則仍在列表、範圍加註「（已下架）」；When S 刪除 P2，Then C 的規則不在列表（前提：PRD-003 已定義方案刪除操作；在那之前本情境不驗）。對應：BR-12、BR-20、EX-20、EX-22
- [ ] **AC-2.4 (衝突與重複)**：Given ULTIMATE 保母 S 已有全域黑名單 X，When 新增全域白名單 X，Then 409 `GATEKEEPER_RULE_CONFLICT`、payload `ruleId` = 該黑名單規則、`ruleType = BLACK`，`sitter-gatekeeper-form-error` 顯示「此 Email 在同一範圍已有黑名單規則，請先刪除再新增」，規則數不變。When 再次新增全域黑名單 X，Then 200、回同一 `ruleId`、規則數不變。When 新增 P1 白名單 X，Then 201（跨範圍可並存）。對應：BR-16、BR-21、EX-25、EX-26
- [ ] **AC-2.5 (刪除與越權)**：Given 保母 S 有規則 R1，保母 T 有規則 R2，When S 刪除 R1，Then 200、列表無 R1；When S 刪除 R2，Then 403 `FORBIDDEN`、R2 仍在；When S 再刪 R1，Then 404 `NOT_FOUND`。When OWNER token、ADMIN token 呼叫列表 / 新增 / 刪除，Then 403 `ROLE_MISMATCH`；匿名 → 401 `UNAUTHENTICATED`。對應：§3、EX-16~EX-19
- [ ] **AC-2.6 (輸入驗證)**：When 新增 Email 為 `abc`、空字串、只有空白、255 字元，Then 400 `VALIDATION_FAILED`（`field=targetEmail`），畫面 `sitter-gatekeeper-form-error`「請輸入有效的 Email」；When `ruleType = NO_QUESTIONNAIRE`，Then 400 `VALIDATION_FAILED`（`field=ruleType`）；When 保母加入自己帳號的 Email（大小寫不同亦同），Then 422 `GATEKEEPER_INVALID_TARGET`，`sitter-gatekeeper-form-error`「不能把自己加入名單」。以上皆無新規則；254 字元的合法 Email 則 201。對應：BR-12、BR-14、EX-21、EX-22、EX-28
- [ ] **AC-2.7 (降級與鎖定下的名單)**：情境 1：Given ULTIMATE 保母 S 有全域黑名單 X、P1 白名單 Y，When ADMIN 把 S 改為 PRO，Then 列表仍回 2 條，X 那條 `effective = true`，Y 那條 `effective = false` 並顯示 `sitter-gatekeeper-rule-{ruleId}-inactive`「未生效（目前方案不支援）」；When S 刪除 Y 那條，Then 200。情境 2：Given ADMIN 把 S 改為 BASIC，Then `sitter-gatekeeper-locked` 下方仍列出 X 那條（`effective = false`）且可刪除（200）。情境 3：Given S 為 ULTIMATE 但訂閱已逾期（鎖定），When 新增白名單、刪除規則，Then 201 / 200，不回 `SUBSCRIPTION_LOCKED`。預約頁的實際效果由 PRD-005 AC-1.3~1.5 驗證，本卡不重驗。對應：BR-17、BR-18、EX-24
- [ ] **AC-2.8 (上限)**：Given PRO 保母 S 已有 100 條規則，When 新增第 101 條，Then 422 `GATEKEEPER_LIMIT_REACHED`（`limit = 100`），`sitter-gatekeeper-form-error`「門禁名單最多 100 筆，請先刪除不需要的規則」；When 新增與既有完全相同的規則，Then 200（不計入上限）；When 刪除 1 條後再新增，Then 201。列表 API 一次回傳全部 100 條，不帶分頁參數。對應：BR-15、BR-16、BR-21、EX-27

### 子模組 3：熟客名單（保母登錄）設定

> 以下 AC 在 BR-30 的同一次發布後驗收。送單時的免填效果（原 AC-3.4、AC-3.5）已移至 PRD-005 AC-3.7（§9.3 X-2）。

- [ ] **AC-3.1 (新增與列表，不限等級)**：Given FREE 保母 S，When 開啟 `/sitter/gatekeeper`，Then `sitter-gatekeeper-title` 為「預約名單」，同時出現 `sitter-gatekeeper-locked` 與未被遮蔽的 `sitter-gatekeeper-regular`；When 在登錄名單以 `  Old@Example.com ` 新增，Then 201、項目 Email = `old@example.com`，列表出現 `sitter-gatekeeper-regular-item-{entryId}`；When 新增未註冊的 `line-friend@example.com`，Then 201，回應欄位與上一筆相同。When 再次新增 `old@example.com`，Then 200、回同一 `entryId`、項目數不變。被加入者的通知數不變。對應：BR-22、BR-23、BR-26、BR-27、EX-34
- [ ] **AC-3.2 (刪除與越權)**：Given S 有項目 E1、保母 T 有項目 E2，When S 刪除 E1 → 200、列表無 E1；刪除 E2 → 403 `FORBIDDEN`；再刪 E1 → 404 `NOT_FOUND`。When OWNER / ADMIN token 呼叫列表、新增、刪除 → 403 `ROLE_MISMATCH`；匿名 → 401 `UNAUTHENTICATED`。對應：§3、EX-31、EX-32
- [ ] **AC-3.3 (輸入驗證與加入自己)**：When 新增 `abc`、空字串、255 字元的 Email → 400 `VALIDATION_FAILED`（`field=targetEmail`），`sitter-gatekeeper-regular-form-error`「請輸入有效的 Email」；When 加入自己帳號的 Email（大小寫不同亦同）→ 422 `GATEKEEPER_INVALID_TARGET`，`sitter-gatekeeper-regular-form-error`「不能把自己加入名單」。以上皆無新項目。對應：BR-14、BR-23、EX-33、EX-37
- [ ] **AC-3.4 (上限，與門禁上限分開)**：情境 1：Given S 已有 100 筆登錄名單、門禁規則 0 條，When 新增第 101 筆，Then 422 `REGULAR_LIST_LIMIT_REACHED`（`limit = 100`），`sitter-gatekeeper-regular-form-error`「熟客名單最多 100 筆，請先刪除不需要的項目」；When 新增已在名單上的 Email，Then 200（重複判定先於上限）；When 以自己的 Email 新增，Then 422 `GATEKEEPER_INVALID_TARGET`（先於上限）。情境 2：Given PRO 保母 S2 已有 100 條門禁規則、登錄名單 0 筆，When 新增登錄名單，Then 201。對應：BR-23、BR-25、EX-35
- [ ] **AC-3.5 (與黑名單並存、鎖定不擋)**：情境 1：Given PRO 保母 S 的全域黑名單已有 `x@example.com`，When 把同一 Email 加入登錄名單，Then 201（不回 409），黑名單規則仍在。情境 2：Given S 訂閱逾期（鎖定）或被 ADMIN 停權，When 新增、刪除登錄名單，Then 201 / 200，不回 `SUBSCRIPTION_LOCKED`、`PLAN_REQUIRED`。對應：BR-22、BR-25、EX-36

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | profile（帳號 × 角色，最多各一筆；table 歸屬見 §9.1）；門禁規則（保母、類型 `BLACK` / `WHITE`、範圍 `GLOBAL` / `PLAN`、方案、正規化 Email、建立時間），由「目標帳號 id」改為「Email」（既有資料遷移依 BR-31）；登錄名單（保母、正規化 Email、建立時間，新實體）；refresh token 的角色（既有）。門禁規則與登錄名單歸 SD-IDENTITY（BR-28）。舊 `NO_QUESTIONNAIRE` 規則遷移成登錄名單（BR-29）。不再定義信用指標欄位（歸 PRD-029） |
| 介面 | SD-IDENTITY 對外提供：門禁評估（SD-ORDER 既有依賴 `GatekeeperQuery.evaluate`）、登錄名單查詢（新增，BR-24、BR-28）、`AccountRoleQuery.profileRoles`（取代 `TransitionalAccountRoleQuery`，BR-5）。轉介候選過濾不需本卡另提供介面：PRD-010 BR-11（2026-12-24 核准）改以 SD-ORDER `SitterBookabilityQuery.evaluate` 的 `bookability = BOOKABLE` 過濾，門禁效果經門禁評估間接套用；現行 `gatekeeperService.isBlocked` 可於 SD-TRUST / SD-IDENTITY 改寫時退役（PRD-010 G-1） |
| 畫面 | 角色切換入口 `btn-role-toggle`（OWNER / SITTER，全站 `AppHeader` 右上角）；建立確認框 `role-create-prompt*`；切換錯誤 `role-switch-error`；`/sitter/gatekeeper`（SITTER，`sitter-gatekeeper-title`「預約名單」）含門禁區塊與登錄名單區塊 `sitter-gatekeeper-regular` |
| 通知 | 無。理由：通知被加入者等於揭露封鎖（PRD-018 BR-10）；切換與建立 profile 是本人操作 |
| 排程 | 無 |
| 發布 | 登錄名單與 SD-ORDER 免填修改同一次發布（BR-30）；黑白名單資料遷移與門禁改存 Email 同一次發布（BR-31）。核准與修訂順序見 §9.3：本卡與 X-1、X-2、X-3 同批核准，X-4~X-7 在其上游核准後修訂，全部在 BR-30 的發布前完成 |
| 稽核 | 建立 profile、新增 / 刪除門禁規則與登錄名單寫操作紀錄（沿用 SD-001 `log_user_action`，格式由 SD-IDENTITY 定）；log 中的 Email 依 SD-GLOBAL-SPEC §2.9 遮蔽 |

### 9.1 跨卡影響（只記錄，不改其他文件）

| 卡 / 文件 | 位置 | 影響 | 建議 |
|----|------|------|------|
| PRD-003（Draft） | 第 44 行、AC-4「方案綁定白名單」 | CQ-8 決定方案白名單只在本卡設定；AC-2.3 情境 3 依賴方案刪除操作 | PRD-003 重寫時改為只顯示「此方案有門禁」標記並連到 `/sitter/gatekeeper`；定義方案刪除（軟刪或硬刪），刪除時該方案規則一併刪除（BR-20） |
| SD-SUPPLY（Approved） | 方案刪除 | 方案歸 SD-SUPPLY、規則歸 SD-IDENTITY，「刪除方案一併刪規則」跨模組 | SD-SUPPLY 刪除方案時呼叫 SD-IDENTITY 清除該方案規則；或由 SD-IDENTITY 列表 / 評估時略過不存在的方案並由清理作業刪除。由 SD-IDENTITY / SD-SUPPLY 擇一 |
| SD-SUPPLY（Approved） | 第 114 行轉介過濾依賴 `gatekeeperService.isBlocked`（依帳號、不看等級）；同行把白名單寫成「PRO 門禁」 | 門禁改以 Email 比對後，SD-IDENTITY 若不保留等價介面，轉介過濾會失效；等級判斷與 baseline §2.1（白名單 ULTIMATE）不一致 | ~~SD-SUPPLY 改寫時改用 SD-IDENTITY 提供的轉介黑名單過濾介面~~。**2026-12-24 改寫**：PRD-010 核准後轉介候選歸 SD-TRUST，條件改為 `bookability = BOOKABLE`（PRD-010 BR-11），不再需要轉介專用介面；SD-SUPPLY 仍須把「白名單（PRO 門禁）」更正為 ULTIMATE、移除轉介過濾段落（PRD-010 §9.2） |
| `profiles` 歸屬（00-SD-PLAN §0） | SD-IDENTITY「擁有的 Table」 | BR-2 / BR-4 建立 `profiles` 資料列，SD-NOTIFY 也假設 SD-IDENTITY 提供 profile 查詢，但 `profiles` 未列入 SD-IDENTITY；`profiles.bank_account_info` 為 SD-SUPPLY 使用（NFR-003 SEC-DATA-1） | 待辦：`profiles` 的歸屬（或拆表）由 SD-IDENTITY / SD-SUPPLY 撰寫時決定並更新 00-SD-PLAN |
| SD-NOTIFY（Approved） | NA4 `otherRoleAvailable`；`TransitionalAccountRoleQuery` | 資料來源應為 SD-IDENTITY `AccountRoleQuery.profileRoles` | SD-IDENTITY 實作 `AccountRoleQuery` 並取代過渡實作 |
| SD-FRONTEND-SPEC | §4 testid 例外表；§3 第 214 行 | `role-create-prompt*`、`gatekeeper-contact-admin` 不帶角色前綴（`btn-role-toggle` 已登記於 §4 全域元件，不需再登記）；入口位置仍寫「暫在 `/demo`」 | §4 例外表登記 `role-create-prompt*`、`gatekeeper-contact-admin` 兩者；§3 改為入口在 `AppHeader` 右上角（BR-3） |
| PRD-010（Draft） | 第 42 行「黑名單前置過濾」；BR §5「信任圈是私人白名單」 | 轉介過濾須跟 PRD-005 BR-6 一樣只在 PRO+ 生效（現況 `isBlocked` 不看等級）；被轉介保母設全域白名單時飼主會看到 `UNAVAILABLE`；「白名單」撞名 | 重寫時引用 PRD-005 BR-6 / BR-7；信任圈不再稱「白名單」；比對改用 Email（BR-14）。**已解除（2026-12-24）**：PRD-010 改寫後 BR-11 以 `bookability` 過濾（黑名單 PRO+、白名單 ULTIMATE 經 PRD-005 §4.1 套用）、§1 不用「白名單」一詞，2026-12-24 核准 |
| PRD-012（Draft） | 方案表；第 68 行「降級強制下架」 | 與 PRD-005 BR-6 / 本卡 BR-17 衝突（名單保留、方案照常可見） | 重寫時刪除強制下架，引用 PRD-005 BR-6 |
| PRD-019（Draft） | 相依「PRD-001 角色檔案」 | 保母基本資料屬 PRD-018，不屬本卡 | 改為相依 PRD-018 |
| PRD-020（Draft） | §E 內部信用指標 | 本卡不再定義信用指標（I5） | 信用指標欄位名、初始值與出處由 PRD-020 定義。**已解除（2026-12-24）**：信用指標自 PRD-020 拆出為 PRD-029（2026-12-24 核准），由 PRD-029 定義 |
| PRD-000（Draft） | 第 74、110 行；註冊 Email 規則 | 切到 ADMIN → 403 已由本卡 BR-1 承接；Email 冷卻期後重新註冊沿用名單身分（BR-14）；註冊 Email 沒有長度上限 | PRD-000 補「註冊 Email 上限 254 字元」（與本卡 CQ-15 一致）；若日後新增「更換 Email」，註明會使該帳號脫離所有保母的門禁與登錄名單 |
| PRD-014（In Review，2026-12-24 起） | BR-25、§9.2 第 335 行 | 本卡已確認：守衛不建立 profile、確認後導向原路由（BR-6）；入口 testid `btn-role-toggle` | 不需改；§9.2 該列可於下次修訂時標「已由 PRD-001 承接」 |
| TS-001 / TS-005（待辦） | 白名單「先加入未註冊 Email、對方註冊後生效」 | US-4 的核心路徑：本卡 AC-2.2 只驗未註冊 Email 回 201，PRD-005 AC-1.5 用已註冊帳號；若實作在新增時把 Email 解析成帳號 id，現有 AC 都會通過但 US-4 不成立（熟客名單這一半已由 PRD-005 AC-3.7 情境 1 驗，審查第 4 輪 R4-S4） | TS-001 / TS-005 撰寫時，或 PRD-005 下次修訂時，補一個情境：ULTIMATE 保母全域白名單加入未註冊的 `w@example.com`，該 Email 註冊後開啟預約頁看得到方案、送單 201 |
| PRD-017（Approved）/ PRD-018（In Review，2026-12-24 起） | PRD-017 X-2、PRD-018 X-3 | 本卡已刪除「僅 `VERIFIED` 才顯示」與 Premium 用詞 | 不需改 |

### 9.2 現況落差（2026-12-19 程式碼，只作證據，交 SD-IDENTITY）

| # | 現況 | 本卡要求 |
|---|------|---------|
| G-1 | 切換 API `targetRole` 只接受 `CLIENT`（傳 `OWNER` 回 400）；`Profile.type` 存 `CLIENT`；token claim 已改為 `OWNER`（2026-12-17） | 角色值只有 `OWNER` / `SITTER`（BR-1）；`CLIENT` 過渡別名與 `Profile.type` 遷移由 SD-IDENTITY 決定 |
| G-2 | 後端切到無 profile 的角色時直接建立；前端無確認框；入口只在 `/demo`（`btn-role-switch-sitter` / `btn-role-toggle`） | 確認框（BR-4）；入口移到全站 `AppHeader` 右上角（BR-3） |
| G-3 | 門禁規則存 `target_user_id`；查無 Email 回 404「查無此 Email 帳號」（可列舉帳號） | 存正規化 Email、不查帳號、一律 201（BR-14）；既有 `BLACK` / `WHITE` 資料遷移依 BR-31 |
| G-4 | 互斥衝突回 400，撞唯一索引回 409；重複新增撞索引 | 409 `GATEKEEPER_RULE_CONFLICT`；重複 200（BR-16） |
| G-5 | `rule_type` 仍有 `NO_QUESTIONNAIRE`；`GatekeeperSettings.tsx:531` 仍顯示該選項（ULTIMATE 可選，無任何效果） | 移除選項；API 拒絕（BR-12）；舊資料遷移成登錄名單後刪除（BR-29，邊界依 CQ-28） |
| G-6 | `profiles.trust_score`（SD-001 決策 5） | 不屬本卡，交 PRD-029 / SD-TRUST（2026-12-24 由 PRD-020 改） |
| G-7 | 無規則上限；列表無 `effective` | 上限 100（BR-15）；`effective`（BR-17） |
| G-8 | testid `input-target-email`、`btn-scope-global`、`btn-scope-plan`、`select-plan`、`select-rule-type`、`gatekeeper-rule-row` 不符 SD-FRONTEND-SPEC §4 命名 | 改為 `sitter-gatekeeper-*`（§4.4）；`gatekeeper-contact-admin` 沿用並登記例外（§9.1）。既有 E2E 需同步 |
| G-9 | 無登錄名單 | 新增（§4.5、§6.3），依 BR-30 發布 |

### 9.3 需要修訂的已 Approved 文件（登錄名單決定，使用者 2026-12-19）

> **核准與修訂順序**（使用者 2026-12-19 決定；審查第 3 輪 R3-I1）：
> 1. 本卡與 X-1（baseline）、X-2（PRD-005）、X-3（PRD-006）**同一批**核准。三份修訂稿已於 2026-12-19 完成，狀態皆退回 `In Review`，變更紀錄註明「待與 PRD-001 同批核准」。只核准其中一部分會讓 Approved 文件之間互相矛盾（本卡 US-6、§4.5、BR-12、BR-24、BR-29 與 baseline §3.5 / CQ-59、PRD-005 BR-20、PRD-006 §4.2 / BR-1 / CQ-2）。
> 2. X-4（SD-ORDER）、X-5（SD-ERD）在 X-2 核准後修訂（下游只能依 Approved 上游）。
> 3. X-6（TS-005）、X-7（TS-006）在 X-2、X-3 核准後修訂。
> 4. X-4~X-7 都必須在 BR-30 的發布前完成。

| # | 文件 | 位置 | 需要的修訂 |
|---|------|------|-----------|
| X-1 | `docs/sa/00-DOMAIN-BASELINE.md` | §3.5 表格與第 236 行「沒有保母自訂的永久免填名單（CQ-59）」；§3.5 第 238 行「兩種免填同時成立時記 `REGULAR_OWNER`」；§7 CQ-58（第 428 行「熟客或保母無題目 → 免填」）、CQ-59、CQ-67；§6 名詞；§2.1 方案矩陣；§2.2 鎖定清單「問卷設定」 | §3.5 新增情境「飼主當下 Email 在保母的熟客名單（保母登錄）→ `NOT_REQUIRED` + `SITTER_LISTED`」；CQ-59 改為「以熟客名單（保母登錄）取代 `NO_QUESTIONNAIRE` 門禁規則」；第 238 行改為三種免填的優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`（本卡 CQ-22）；CQ-58、CQ-67 加註第三種免填；§6「熟客」定義**不擴大**，另立名詞「熟客名單（保母登錄）」並寫明與「熟客」不同（本卡 CQ-26）；§2.1 新增一列「熟客名單（保母登錄）：四個等級都可用」；§2.2 註明「熟客名單（保母登錄）不屬於問卷設定，鎖定期間照常可用（PRD-001 BR-22）」（審查第 3 輪 R3-S5）。**修訂稿已完成（In Review）** |
| X-2 | PRD-005 | §4.3 步驟 1（免填判斷清單新增一項）與步驟 3；§4.4 建立訂單步驟；US-9；BR-13；BR-20；AC-3.7（新增登錄名單情境，並承接本卡原 AC-3.4 四個情境與 AC-3.5）；AC-3.7 情境 4（舊 `NO_QUESTIONNAIRE` 規則 → 仍要填問卷，在 BR-29 遷移後不成立，須改寫為「`ruleType=NO_QUESTIONNAIRE` 的門禁 API 輸入一律 400；舊資料已遷移成登錄名單」或刪除）；§9「現況差異」中「`NO_QUESTIONNAIRE`（要移除）」；引用基準的 CQ-59；相依 PRD 加 PRD-001 登錄名單 | BR-20 改為「免填名單改由 PRD-001 熟客名單（保母登錄）提供；舊 `NO_QUESTIONNAIRE` 規則由 PRD-001 BR-29 遷移成登錄名單；`ruleType=NO_QUESTIONNAIRE` 的 API 輸入一律 400」；揭露範圍依本卡 CQ-25（E31 照實回 `SITTER_LISTED`）。子模組 3 已有 8 條 AC，須重新分配以維持 ≤ 8 條、且單條 AC 情境不過多（審查第 3 輪 R3-S6）：修訂稿把原 AC-3.7 的熟客 / 無題目情境併入 AC-3.5，AC-3.7 改為「熟客名單（保母登錄）免填」，子模組 3 仍 8 條。**修訂稿已完成（In Review）** |
| X-3 | PRD-006 | §4 步驟 1（第 60 行「也沒有保母自訂的永久免填名單」）、§4 步驟 3、BR-1（第 99 行引用 CQ-59）、BR-2、BR-3、CQ-2（第 197 行）、§9「相容性」（第 190 行）、AC-1.3；`sitter-order-eval-questionnaire-exempt-label` | `SITTER_LISTED` 顯示「免填：熟客名單」；熟客標記 `sitter-order-eval-regular-badge` 仍只依「有過 `COMPLETED` 訂單」即時判定，登錄名單上的飼主不顯示（本卡 CQ-26）；AC-1.3 加 `SITTER_LISTED` 情境。**修訂稿已完成（In Review）** |
| X-4 | SD-ORDER | M23（第 2086 行「資料保留但無效果」，與 BR-29「遷移後刪除」矛盾）；E1 送單；§589 免填對照表；`ck_orders_questionnaire` CHECK 約束（第 982 行）；E31 `booking-context` 的 `questionnaire.exemptReason`（第 1692、1697 行）；E2 `questionnaireExemptReason`（第 1495 行）；E5（第 1516 行）；`ORDER_CREATED` log payload（第 1847 行）；§2.4 對 SD-IDENTITY 的依賴表（第 424、2055 行）；測試表 `BookingQuestionnaireIntegrationTest`「舊 `NO_QUESTIONNAIRE` 規則無效」（第 2217 行）；§9 評估頁免填標籤文案對照；§1 AC 對應（PRD-005 AC-3.5、AC-3.7 重新分配後的內容、PRD-006 AC-1.3） | O1 / E31 呼叫 SD-IDENTITY 登錄名單查詢介面；CHECK 約束與列舉加 `SITTER_LISTED`（`VARCHAR(24)` 足夠）；E31 / E2 / E5 照實回 `SITTER_LISTED`（CQ-25）；依賴表新增登錄名單查詢；M23 改為「由 SD-IDENTITY BR-29 遷移」；測試表改為驗遷移後免填；§9 文案「免填：熟客名單」 |
| X-5 | SD-ERD | 第 83 行 `questionnaire_exempt_reason` 列舉值；第 118 行 `GATEKEEPER_RULE`（仍寫 `target_client_id` / `WHITELIST`）；ER 圖 | 列舉加 `SITTER_LISTED`；`GATEKEEPER_RULE` 改為 `target_email`、`BLACK` / `WHITE`；新增熟客名單（保母登錄）實體 |
| X-6 | TS-005 | PB-86~PB-91；第 217 行（PRD-005 AC-3.7 情境 4） | 依 X-2 修訂後的 AC 對應：原 AC-3.7 情境 1~3 改對應 AC-3.5 情境 2~4；新增 AC-3.7 熟客名單（保母登錄）免填步驟（含先加入、後註冊；只有 `CANCELLED` 訂單且在名單上 → `SITTER_LISTED`）；舊 `NO_QUESTIONNAIRE` 遷移不寫 E2E 步驟，交 BR-29 的 SD-IDENTITY 遷移整合測試 |
| X-7 | TS-006 | Q-06~Q-09 | 新增 `SITTER_LISTED`「免填：熟客名單」一列，熟客標記不顯示 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 名單用什麼識別對象？查不到帳號怎麼回應？ | Email，正規化後儲存，不檢查帳號是否存在，一律 201；可先加入未註冊熟客；對方改 Email 即脫離名單 → BR-14、BR-23 | 已決（使用者 2026-12-19） |
| CQ-2 | 單一角色帳號的切換入口與 profile 建立 | 入口一律顯示；切到沒有的角色先跳確認框，確認後才建立 profile；新保母初始 KYC `UNVERIFIED`、公開檔案隱藏、方案 FREE；PRD-014 守衛不建立 profile → BR-3~BR-6 | 已決（使用者 2026-12-19） |
| CQ-3 | 重新登入進哪個角色 | 註冊時選的角色（維持現況）→ BR-9 | 已決（使用者 2026-12-19） |
| CQ-4 | 訂閱鎖定 / 停權期間門禁名單可否新增、刪除 | 照樣可以 → BR-18 | 已決（使用者 2026-12-19） |
| CQ-5 | 降級前留下的規則 | 列表一律回傳並標示是否生效；刪除不檢查等級，只有新增檢查 → BR-17 | 已決（使用者 2026-12-19） |
| CQ-6 | 上限與新增方式 | 每位保母最多 100 條，超過 422 `GATEKEEPER_LIMIT_REACHED`；一次一筆；列表不分頁 → BR-15 | 已決（使用者 2026-12-19） |
| CQ-7 | 影響範圍與通知 | 只影響新預約；不影響既有訂單與變更協商；不通知被加入者 → BR-19 | 已決（使用者 2026-12-19） |
| CQ-8 | 方案白名單設定位置；方案下架 / 刪除 | 統一在門禁頁設定，PRD-003 只顯示標記；下架保留，刪除方案一併刪除 → BR-20 | 已決（使用者 2026-12-19） |
| CQ-9 | 衝突與重複 | 同範圍黑白並存 409 `GATEKEEPER_RULE_CONFLICT`；完全相同重複新增 200 不新增；不同範圍可並存，效果依 PRD-005 BR-7 → BR-16 | 已決（使用者 2026-12-19） |
| CQ-10 | 飼主地址、飼主資料是否屬本卡；卡名 | 飼主地址無出處不做；飼主資料歸 PRD-000；卡名改「角色切換與預約門禁名單」。檔名維持 `PRD-001-role-profile.md`（改檔名須同步大量已 Approved 文件的引用，doc-conventions 未要求 slug 與標題一致） | 已決（使用者 2026-12-19） |
| CQ-11 | 角色切換入口放哪裡？（「我的」頁尚未定義，現況只在 `/demo`） | 放在全站 `AppHeader` 右上角，所有 OWNER / SITTER 登入後頁面都看得到；testid 固定 `btn-role-toggle`（PRD-014 AC-2.6 圓點依附它）。「我的」頁定義後可再加第二個入口 → BR-3 | 已決（使用者 2026-12-19） |
| CQ-12 | 從入口切換後導向哪裡？ | 導向目標角色「行程」首頁；該路由定義前暫導 `/owner/notifications` 或 `/sitter/notifications` → BR-6 | 已決（使用者 2026-12-19） |
| CQ-13 | 切換目標 = 目前角色時後端回什麼？ | 200，照常換發新 token（前一組 `SUPERSEDED`）；前端不送此請求 → BR-1、EX-5 | 已決（使用者 2026-12-19） |
| CQ-14 | 保母把自己的 Email 加入門禁或熟客名單 | 422 `GATEKEEPER_INVALID_TARGET`，文案「不能把自己加入名單」 → BR-14、EX-28、EX-37 | 已決（使用者 2026-12-19） |
| CQ-15 | Email 長度上限 | 254 字元（RFC 5321 位址上限），以 SD-GLOBAL-SPEC §2.7 去空白後計；超過 400 `VALIDATION_FAILED` → BR-14、EX-21、EX-33；PRD-000 註冊 Email 待同步（§9.1） | 已決（使用者 2026-12-19） |
| CQ-16 | 「完全相同規則 → 200」與等級、衝突、上限檢查的先後 | 重複判定放在 400 驗證之後、409 衝突之前，一律 200 不寫入 → BR-21 | 已決（使用者 2026-12-19） |
| CQ-17 | 可否對已下架方案新增方案範圍規則？ | 可以 → BR-20 | 已決（使用者 2026-12-19） |
| CQ-18 | 熟客名單與黑白名單的關係 | 彼此獨立；黑名單仍擋；不衝突、不回 409 → BR-25 | 已決（使用者 2026-12-19） |
| CQ-19 | 熟客名單上限 | 另計，每位保母最多 100 筆，超過 422 `REGULAR_LIST_LIMIT_REACHED` → BR-25、EX-35 | 已決（使用者 2026-12-19） |
| CQ-20 | 熟客名單是否影響既有 `PENDING` 訂單 | 只影響新預約；免填在送單當下判定 → BR-24（效果由 PRD-005 定義，§9.3 X-2） | 已決（使用者 2026-12-19） |
| CQ-21 | 舊 `NO_QUESTIONNAIRE` 門禁規則資料怎麼處理 | 遷移成熟客名單後刪除原規則 → BR-29 | 已決（使用者 2026-12-19） |
| CQ-22 | 免填原因優先序 | `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS` → BR-24、§9.3 X-1 / X-2 | 已決（使用者 2026-12-19） |
| CQ-23 | 熟客名單的畫面位置 | `/sitter/gatekeeper` 頁獨立區塊，不受鎖定遮蔽；頁面標題「預約名單」 → BR-27（testid 依命名規範定為 `sitter-gatekeeper-regular*`、`sitter-gatekeeper-title`） | 已決（使用者 2026-12-19） |
| CQ-24 | 熟客名單歸屬哪個 SD | SD-IDENTITY；SD-ORDER 透過查詢介面判斷 → BR-28 | 已決（使用者 2026-12-19） |
| CQ-25 | 名單上的飼主本人能否知道自己在熟客名單上（E31 / E2 是否回 `SITTER_LISTED`） | 可以知道：E31 / E2 照實回 `SITTER_LISTED`；「不揭露是否在名單內」只適用黑白名單與第三人 → §3、BR-26、§9.3 X-2 / X-4 | 已決（使用者 2026-12-19） |
| CQ-26 | 名詞與評估頁顯示 | baseline「熟客」定義不擴大；本卡名詞改「熟客名單（保母登錄）」；PRD-006 熟客標記仍只依 `COMPLETED` 訂單判定、名單上的人不顯示；評估頁免填標籤文案「免填：熟客名單」 → 本卡範圍說明、§9.3 X-1 / X-3 | 已決（使用者 2026-12-19） |
| CQ-27 | 熟客名單的上線順序 | 熟客名單區塊、API、BR-29 遷移與 SD-ORDER 免填修改同一次發布；之前前端不渲染、API 回 404 → BR-30、EX-39 | 已決（使用者 2026-12-19） |
| CQ-28 | BR-29 遷移（及 G-3 黑白名單遷移）的邊界情況：遷移後某保母超過 100 筆；目標帳號已註銷；目標就是保母本人 | (1) 全部遷移，不受上限限制；超過的保母只能刪除、不能再新增，直到低於 100 筆。(2) 目標帳號已註銷 → 略過不遷移（該 Email 冷卻期後可能被他人重新註冊，遷移會讓陌生人沿用名單身分）。(3) 目標是保母本人 → 略過（BR-14 本來就不允許）。略過筆數寫進遷移紀錄。理由：遷移不應讓保母失去既有設定，也不應把身分給到可能換人的 Email。**黑名單例外**（審查第 3 輪 R3-S3）：黑白名單遷移時，目標帳號已註銷的**黑名單**規則改以該註銷帳號最後一個 Email 遷移、繼續封鎖；白名單與登錄名單維持 (2) 略過 → BR-29、BR-31 | 已決（使用者 2026-12-19；黑名單例外使用者 2026-12-19） |
| CQ-29 | BR-31 遷移後，同一保母、同一範圍、同一 Email 同時出現黑名單與白名單（例：已註銷帳號 A 的 Email `x` 在黑名單，`x` 冷卻期後被帳號 B 重新註冊、B 在同範圍白名單；依黑名單例外兩條都會遷移成 `x`），怎麼處理？ | 保留黑名單、略過白名單，計入遷移紀錄的略過筆數。理由：違反 BR-16 的互斥，必須擇一；封鎖意圖優先（與 PRD-005 BR-7 全域黑名單優先一致），且保母可自行刪除黑名單後重加白名單；反向保留白名單會讓保母原本想封鎖的 Email 可以預約 | 已決（使用者 2026-12-19） |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-12-24 | 狀態標籤同步（狀態維持 Approved）：§9.1 PRD-014、PRD-018 列的「（Approved）」改為「（In Review）」，反映兩卡 2026-12-24 退回 In Review。純文字同步，內容不變 | 跨卡檢查 Z1 |
| 2026-12-24 | 核准後回寫（狀態維持 Approved）：表頭相依 PRD-010 說明、引言「內部信用指標歸 PRD-029」；§9「資料」信用指標改歸 PRD-029；§9「介面」刪除「轉介黑名單過濾」一項，改註明轉介以 `bookability` 過濾、`isBlocked` 可退役；§9.1 SD-SUPPLY 第 114 行列、PRD-010 列、PRD-020 列標註已解除 / 改寫；§9.2 G-6 改交 PRD-029。維持 Approved 的理由：本卡 BR、AC、使用者可見行為與門禁規則皆不變；刪除的介面原本只服務 PRD-010 轉介，其需求已由 Approved 的 PRD-010 BR-11 取代，屬跨卡同步 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫；`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1；PRD-010 §9.2、PRD-029 §9.1 |
| 2026-12-19 | 狀態改為 Approved（使用者核准，與 baseline X-1、PRD-005 X-2、PRD-006 X-3 同批）。核准後依 §9.3 順序修訂 SD-ORDER / SD-ERD（X-4 / X-5）與 TS-005 / TS-006（X-6 / X-7） | 使用者 2026-12-19「核准 PRD-001、baseline、PRD-005、PRD-006」 |
| 2026-12-19 | 依審查第 4 輪修訂（狀態維持 Draft）。R4-S1：BR-29、BR-31 寫明驗收由 SD-IDENTITY 遷移整合測試承擔、不列 AC，並列出必測案例。R4-S2：BR-29 補資料保留（門禁改存 Email 早於 BR-30 時，殘留 `NO_QUESTIONNAIRE` 資料列保留目標帳號 id 至 BR-29 執行，或兩者同一次發布，由 SD-IDENTITY 擇一）。R4-S3：BR-29 寫明 `GLOBAL` / `PLAN` 範圍的舊規則都遷移，方案範圍擴大為全方案免填。R4-S4：§9.1 新增 TS-001 / TS-005 待辦列（白名單「先加入、後註冊」情境）。R4-S5：§6.2 表前註明 BR-31 位置與編號沿用。AC 數不變（7 / 8 / 5 = 20）；Open CQ = 0 | 審查第 4 輪（`docs/reviews/PRD-001-role-profile.review.md`） |
| 2026-12-19 | CQ-29 已決（採建議預設值）：BR-31 (4) 遷移後同範圍同 Email 黑白並存 → 保留黑名單、略過白名單並計入略過筆數；Open CQ = 0。狀態維持 Draft | 使用者 2026-12-19 決定 |
| 2026-12-19 | 依審查第 3 輪修訂（狀態維持 Draft）。R3-I1：§9.3 改寫核准與修訂順序（本卡與 X-1、X-2、X-3 同批核准；X-4、X-5 在 X-2 核准後；X-6、X-7 在 X-2、X-3 核准後；都在 BR-30 發布前完成），§9「發布」同步；X-1~X-3 修訂稿已完成並退回 `In Review`，表頭相依 / 引用基準改寫。R3-S1：EX-8 限定「從切換入口」，新增 EX-8a 與 §4.2 步驟 3（經守衛切換失敗依 SD-FRONTEND-SPEC §2.12 導向通知中心）。R3-S2：BR-12 補「BR-29 遷移前殘留的 `NO_QUESTIONNAIRE` 資料不出現在列表、不計上限、不參與衝突 / 重複 / 評估」。R3-S3：新增 BR-31 黑白名單 Email 遷移規則（含黑名單註銷帳號例外，使用者 2026-12-19 決定）；BR-29 註明例外不適用登錄名單；§9 資料、§9.2 G-3 改引用 BR-31；CQ-28 註明黑名單例外；新增 CQ-29（遷移後黑白衝突，Open）。R3-S4：§9「介面」補轉介黑名單過濾，§9.1 新增 SD-SUPPLY 第 114 行一列；相依 PRD 加 PRD-010。R3-S5：X-1 補 baseline 第 238 行、CQ-58、§2.1、§2.2 四處。R3-S6：X-2 註明 PRD-005 子模組 3 的 AC 重新分配方式。R3-S7：§9.1 SD-FRONTEND-SPEC 列只登記兩個 testid。AC 數不變（7 / 8 / 5 = 20）；Open CQ = 1（CQ-29） | 審查第 3 輪（`docs/reviews/PRD-001-role-profile.review.md`）；使用者 2026-12-19 決定（同批核准、黑名單遷移例外） |
| 2026-12-19 | CQ-28 已決（採建議預設值），BR-29 寫入遷移邊界規則；Open CQ = 0。狀態維持 Draft | 使用者 2026-12-19 決定 |
| 2026-12-19 | 依審查第 2 輪修訂（狀態維持 Draft）。R2-B1：原 AC-3.4（4 個情境）、AC-3.5 移出本卡，改由 §9.3 X-2 的 PRD-005 AC-3.7 修訂承接；BR-24 改為「免填判斷由 PRD-005 定義，本卡只提供登錄名單查詢介面」；§9.3 寫明 X-1 須在本卡之前或同時核准；新增 BR-30 / EX-39 上線順序（CQ-27）。R2-I1：§9.3 補齊 SD-ORDER（E31 / E2 / E5、log payload、依賴表、M23、測試表、文案）、SD-ERD、PRD-005（§4.3 步驟 1、US-9、§9、引用基準）、PRD-006（§4 步驟 1、BR-1、CQ-2、§9、AC-1.3）、TS-005、TS-006（不帶條件）；刪除 PRD-014 列。R2-I2：X-2 改寫 `NO_QUESTIONNAIRE` 處理與 AC-3.7 情境 4。R2-I3：名詞改「熟客名單（保母登錄）」（下稱登錄名單），baseline「熟客」不擴大（CQ-26）。R2-I4：AC-1.7 改為不斷言 token 存放位置（NFR-003 SEC-AUTH-4）。R2-I5：§3 揭露範圍分開寫（CQ-25）。R2-I6：BR-30。R2-S1：子模組 3 原 AC-3.3 拆為 AC-3.3（驗證與加入自己）、AC-3.4（上限）、AC-3.5（與黑名單並存、鎖定不擋）。R2-S2：`otherRoleAvailable` 出處改 SD-NOTIFY NA4 / SD-FRONTEND-SPEC §2.12，`AccountRoleQuery` 交 SD-IDENTITY（BR-5、§9）。R2-S3：登錄名單 testid 改 `sitter-gatekeeper-regular*`、新增 `sitter-gatekeeper-title`；§9.1 新增 SD-FRONTEND-SPEC 列（例外 testid、入口位置）。R2-S4：Email 欄位統一 `targetEmail`；BR-21 / BR-23 寫明兩張名單的判斷順序（重複先於 422、`INVALID_TARGET` 先於 `LIMIT_REACHED`）。R2-S5：BR-14 補 Email 重新註冊沿用名單身分、254 出處改為 CQ-15（§9.1 PRD-000 待補）；遷移邊界列 CQ-28。R2-S6：AC-1.5 情境 2 改為可觀察的導離與元素不存在。R2-S7：§9.1 新增 SD-SUPPLY 列；AC-2.3 情境 3 註明前提。R2-S8：§9.1 新增 `profiles` 歸屬待辦。AC 數 7 / 8 / 5 = 20；CQ-25~27 已決，新增 CQ-28（Open） | 審查第 2 輪（`docs/reviews/PRD-001-role-profile.review.md`）；使用者 2026-12-19 決定（CQ-25~27） |
| 2026-12-19 | CQ-11~24 全部改為已決（採建議預設值），狀態維持 Draft。正文改為確定敘述：BR-1、BR-3、BR-6、BR-14、BR-20、BR-21、BR-24、BR-25 補定案內容；新增 BR-27~29；EX 與 AC 移除條件式寫法；§9 同步。AC 數不變（7 / 8 / 5 = 20）；Open CQ = 0 | 使用者 2026-12-19 決定（CQ-11~24 採建議預設值） |
| 2026-12-19 | 依審查第 1 輪全面改寫（狀態維持 Draft）。結構改為現行範本；卡名改「角色切換與預約門禁名單」，檔名不變。處理 B1~B7、I1~I13、S1~S6（逐項見審查紀錄第 1 輪）；新增子模組 3「熟客名單」；子模組 3 個，AC 7 / 8 / 5 = 20 條；CQ-1~10 已決，新增 CQ-11~24 | 審查第 1 輪；使用者 2026-12-19 決定（CQ-1~10、I5、I13、熟客名單追加決定） |
| 2026-05-09 | 建立 | — |
