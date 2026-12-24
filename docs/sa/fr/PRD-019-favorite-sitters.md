# PRD-019: 飼主保母清單（我的最愛）

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-05-09（2026-12-24 依重建範本改寫） |
| 歸屬 SD | SD-SUPPLY（`docs/sd/00-SD-PLAN.md` §0） |
| 測試情境 | TS-019 |
| 相依 PRD | PRD-018（卡片狀態只顯示 `bookability`，BR-9、BR-10、BR-19；公開名稱 / 頭像）；PRD-005（`bookability` 判斷 §4.1、BR-6、BR-7；送單自動加入 BR-14、CQ-6 依賴本卡的 50 位上限與冪等語意；預約頁 ♥ 所在頁面）；PRD-001（黑白名單不揭露 §3、BR-14 防列舉原則；熟客名單（保母登錄）與本卡無關 BR-25）；PRD-014（不通知清單 §4.4）；PRD-000（帳號註銷 → 公開檔案 404） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（角色、`ROLE_MISMATCH`、不可預約自己）、§1.2（身分取自 token、403 / 404）、§2.1（黑名單 PRO+、白名單 ULTIMATE）、§2.2（等級即時查詢、鎖定）、§3.5（問卷免填）、§3.7（錯誤碼、判斷順序）、§5（UTC 儲存、Asia/Taipei 顯示）、§6（熟客、熟客名單（保母登錄）） |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。

---

## 1. 背景與目的

飼主找到合作過或想合作的保母後，需要一個地方集中保存、下次直接回到該保母的預約頁。本卡定義飼主端「保母清單」（BR §5.5 的 `client_favorite_sitters`，舊稱「我的最愛」）：三種加入管道、移除、清單呈現。清單上每位保母的狀態只在開啟清單時計算，顯示的是**該飼主對該保母的 `bookability`**（與預約頁同一判斷），不揭露隱藏或封鎖的差別。收藏是飼主單方面行為，不通知保母。

**範圍邊界**：保母清單（收藏）≠ 熟客（有 `COMPLETED` 訂單，baseline §6）≠ 熟客名單（保母登錄，PRD-001）。在保母清單上**不影響**問卷免填（baseline §3.5）、不影響門禁（PRD-001 BR-25、PRD-005 BR-6 / BR-7）、不影響熟客判定（baseline §6）。

## 2. 使用者故事

- **US-1** 身為飼主，我希望瀏覽保母預約頁時能按 ♥ 把他加入保母清單，以便之後不必再找連結。
- **US-2** 身為飼主，我希望能貼上保母給我的預約連結或代碼把他加入清單，即使還沒下過單。
- **US-3** 身為飼主，我希望送出預約後該保母自動出現在清單上（PRD-005 BR-14）。
- **US-4** 身為飼主，我希望開啟清單時看到每位保母目前能不能預約，並能點進預約頁。
- **US-5** 身為飼主，我希望收藏行為不會通知保母，保母也查不到誰收藏了他。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 加入保母清單（♥ / 代碼） | 本人清單 | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✗ 401；預約頁 ♥ 導向登入（BR-12） | 無（飼主端不涉 SaaS；目標保母的等級只影響 `bookability`） |
| 查看保母清單 | 本人清單 | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無 |
| 移除 | 本人清單 | ✗ 403 `ROLE_MISMATCH` | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無 |
| 查詢「誰收藏了我」 | — | ✗（不提供任何端點，BR-9） | ✗（不提供） | ✗ | — |

- 清單以 token 的帳號身分界定，所有端點只操作呼叫者本人的清單，不接受客戶端傳入飼主 id；因此不存在「操作他人清單」的路徑（baseline §1.2）。
- token `currentRole` 不是 OWNER → 403 `ROLE_MISMATCH`，不自動切換（baseline §1.1）。

## 4. 主流程

### 4.1 加入：預約頁 ♥

1. 飼主在保母預約頁 `/booking/{sitterId}`（PRD-005 / PRD-018）按 ♥（`public-booking-btn-favorite`）。♥ 只在登入者為 OWNER 模式且 `bookability` ≠ `SELF`、或匿名時顯示；SITTER 模式不顯示（BR-4、BR-5、BR-13、BR-16）。
2. 系統依 BR-6 判斷順序處理：成功 → 201；已在清單 → 200（BR-3）。
3. ♥ 變為「已在保母清單」狀態（`public-booking-btn-favorite` 帶 `aria-pressed="true"`）。預約頁不提供移除，移除在保母清單頁（BR §5.5「飼主端保母列表提供移除」）。
4. 匿名訪客按 ♥ → 導向 `/login?redirect=/booking/{sitterId}`；登入回到預約頁後不自動加入，需再按一次（BR-12）。

### 4.2 加入：輸入保母代碼

1. 飼主在保母清單頁按「新增保母」（`owner-sitters-btn-add`），在 `owner-sitters-input-code` 貼上完整預約網址（`…/booking/{sitterId}`）或只貼 `sitterId`，按 `owner-sitters-btn-add-submit`。
2. 前端解析出 `sitterId`；無法解析 → 不送出，顯示 `owner-sitters-add-error`「查無此保母，請確認代碼」（與 404 同文案）。
3. 系統依 BR-6 判斷順序處理；成功 → 201、對話框關閉、卡片出現在清單最上方。
4. 不提供以 Email、帳號名稱或顯示名稱搜尋保母（BR-2）。

### 4.3 加入：送單自動加入

1. 飼主送出預約（PRD-005 O1）成功後，系統依 PRD-005 BR-14 執行冪等插入：已在清單或已達 50 位 → 略過、不提示；加入失敗不回滾訂單。本卡只提供上限與唯一性語意（BR-1、BR-3）。

### 4.4 查看清單

1. 飼主在底部導覽「保母」分頁開啟保母清單（路由由 SD-SUPPLY / SD-FRONTEND-SPEC 定，例 `/owner/sitters`）。
2. 系統一次回傳全部項目（上限 50，不分頁），依加入時間新到舊排序（BR-11）。
3. 每張卡 `owner-sitters-card-{sitterId}` 顯示顯示名稱（DN-1）、頭像、狀態文案 `owner-sitters-card-{sitterId}-status`；不顯示標籤、評價、服務區域。四種 `bookability`（含 `NOT_VERIFIED`、`UNAVAILABLE`）都顯示名稱與頭像，這是 PRD-018 BR-9 的明定例外（BR-7）。
4. 狀態 = 該飼主（檢視者）對該保母的 `bookability`，在開啟清單當下計算，與預約頁同一判斷（BR-5）；文案見 BR-8。點擊卡片 → 開啟 `/booking/{sitterId}`，由預約頁顯示對應畫面。
5. 已註銷的保母：卡片保留、不顯示名稱與頭像（改顯示預設頭像與 `owner-sitters-card-{sitterId}-removed`「帳號已移除」）、不可點擊、可移除（BR-10）。
6. 清單為空 → `owner-sitters-empty`「還沒有保母，輸入保母代碼或從預約頁加入」。

### 4.5 移除

1. 飼主在卡片按 `owner-sitters-card-{sitterId}-btn-remove`，確認後送出。
2. 系統刪除該筆（owner, sitter）→ 204；卡片消失。不通知保母（BR-9）。該保母不在本人清單（含連點、網路重送）→ 仍 204、不改資料（BR-15）。
3. 移除後可再以任一管道加入，視為新加入（加入時間為新的時間）。

## 5. 狀態轉移

無。保母清單項目只有「存在 / 不存在」，加入與移除不觸發任何訂單或保母狀態轉移；卡片上的 `bookability` 為讀取時計算的衍生值，不儲存。

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 每位飼主保母清單最多 50 位（含已註銷保母的卡片，BR-10）。手動加入時已達 50 位 → 422 `FAVORITE_LIMIT_REACHED`（payload `limit=50`），文案「保母清單最多 50 位，請先移除」；送單自動加入達上限時略過、不提示（PRD-005 BR-14） | 原 PRD-019 資料規則「數量限制」；PRD-005 BR-14、CQ-6（Approved）；審查第 1 輪 #5（使用者 2026-12-24 採建議值） |
| BR-2 | 加入管道只有三種：預約頁 ♥、輸入保母代碼、送單自動加入。保母代碼 = 保母預約連結中的 `sitterId`（可貼完整 `/booking/{sitterId}` 網址或只貼 id，由前端解析）。不提供 Email 或任何名稱搜尋；不提供訂單 `COMPLETED` 頁的收藏按鈕 | BR §5.5；PRD-005 BR-14；PRD-001 BR-14 防列舉原則；NFR-003 CQ-7；CQ-1、CQ-2（使用者 2026-12-24） |
| BR-3 | 同一飼主 × 同一保母最多一筆（唯一）。手動加入時已在清單 → 200 回既有項目，不新增、不更新加入時間、不計入上限；送單自動加入與手動加入同時發生時仍只留一筆 | BR §5.5「若尚未存在」；PRD-005 BR-14（冪等插入）；審查第 1 輪 #5（使用者 2026-12-24 採建議值） |
| BR-4 | 保母不存在、帳號沒有 SITTER profile、帳號已註銷 → 三者回應相同的 404 `NOT_FOUND`（不含 traceId / timestamp 之外的差異），文案「查無此保母，請確認代碼」。存在且有效的保母不論 `bookability`（含隱藏、黑名單、白名單外、KYC 未通過、暫停）都可加入，加入的 HTTP 狀態與回應 body 不因 `bookability` 而不同（回應只含 `sitterId`、加入時間，不含 `bookability`） | CQ-1（使用者 2026-12-24）；PRD-018 BR-9 / BR-10（不揭露）；PRD-000 AC-8（註銷 404） |
| BR-5 | 卡片狀態 = 呼叫者（飼主帳號）對該保母的 `bookability`，使用 PRD-005 §4.1 / PRD-018 BR-9 同一判斷與順序（SD-ORDER `SitterBookabilityQuery.evaluate`），同一檢視者、同一時刻與預約頁 / 公開檔案結果相同。`UNAVAILABLE` 的三種成因（隱藏、全域黑名單（保母當下 PRO / ULTIMATE）、全域白名單外（保母當下 ULTIMATE））在清單回應與畫面完全相同。狀態只在讀取清單時計算，不推送、不儲存 | PRD-018 BR-9、BR-10、BR-19（Approved）；PRD-005 §4.1、BR-6、BR-7；跨卡檢查 C-2、C-3；審查第 1 輪 #1、#12、#13 |
| BR-6 | 加入的錯誤判斷順序（baseline §3.7）：401 `UNAUTHENTICATED` → 403 `ROLE_MISMATCH` → 400 `VALIDATION_FAILED`（`sitterId` 非 UUID）→ 404 `NOT_FOUND`（BR-4）→ 422 `FAVORITE_SELF_NOT_ALLOWED`（BR-13）→ 已在清單 200（BR-3，即使已達上限）→ 422 `FAVORITE_LIMIT_REACHED`（BR-1）。不需 `Idempotency-Key`（BR-3 本身冪等） | baseline §3.7；審查第 1 輪 #5（重複先於上限，比照 PRD-001 BR-21）；`sitterId` 格式 400 先於 404 為路徑參數無法查詢的必然結果 |
| BR-7 | 卡片欄位：顯示名稱（DN-1：公開名稱優先、退回帳號名稱，依 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames` 唯一實作）、頭像、狀態文案。不含標籤、評價、服務區域。四種 `bookability` 顯示的欄位相同，`NOT_VERIFIED` / `UNAVAILABLE` 也顯示名稱與頭像：保母清單是 PRD-018 BR-9「`NOT_VERIFIED` / `UNAVAILABLE` 不回任何檔案內容」的明定例外（只限名稱與頭像；自介、標籤、服務區域仍不回）。唯一例外是已註銷保母（BR-10）。已知取捨（使用者接受）：任何取得隱藏保母 sitterId 的飼主，都能從保母清單讀到該保母的顯示名稱與頭像 | CQ-3、CQ-8（使用者 2026-12-24）；SD-SUPPLY 2026-12-10 使用者決定（卡片不含標籤）；跨卡檢查 C-10 |
| BR-8 | 狀態文案：`BOOKABLE`「可預約」；`PAUSED`「暫停接受新預約」；`NOT_VERIFIED`「尚未完成實名認證」；`UNAVAILABLE`「不開放預約」。四者卡片皆可點擊進入 `/booking/{sitterId}` | CQ-4（使用者 2026-12-24）；PRD-005 §4.1 文案對應 |
| BR-9 | 加入、移除都不通知保母（含站內與 Email），保母端沒有任何可查得收藏者或收藏數的端點 | 原 PRD-019「單向隱私規則」；PRD-005 BR-14（加入不通知保母）；PRD-014 §4.4 不通知清單 |
| BR-10 | 清單中的保母註銷後：卡片保留、不可點擊、可移除、計入 50 位上限；不顯示名稱與頭像（列表 API 該筆不回顯示名稱、頭像網址），名稱位置顯示「帳號已移除」、頭像顯示預設頭像；不計算 `bookability`。這是 BR-7「四種狀態都顯示名稱與頭像」的唯一例外 | CQ-6、CQ-11（使用者 2026-12-24）；PRD-000（註銷後個人資料不再對外公開、公開檔案 404）；PRD-018 BR-9 |
| BR-11 | 清單不分頁，一次回傳全部；依加入時間新到舊排序（加入時間 UTC 儲存）。加入時間不在卡片上顯示 | 審查第 1 輪 #11（使用者 2026-12-24 採建議值）；baseline §5 |
| BR-12 | 匿名訪客在預約頁按 ♥ → 導向 `/login?redirect=/booking/{sitterId}`；登入後回到預約頁，不自動加入 | CQ-7（使用者 2026-12-24） |
| BR-13 | 飼主不能把自己帳號的 SITTER profile 加入清單 → 422 `FAVORITE_SELF_NOT_ALLOWED`（文案「不能把自己加入保母清單」）；預約頁 `bookability=SELF` 時不顯示 ♥ | CQ-5（使用者 2026-12-24）；baseline §1.1（不可預約自己，CQ-25） |
| BR-14 | 保母清單不影響：問卷免填（baseline §3.5）、門禁（PRD-001 BR-25；PRD-005 BR-6 / BR-7）、熟客判定（baseline §6）、`bookability` 結果 | 審查第 1 輪 #10；跨卡檢查 X-4；baseline §3.5、§6 |
| BR-15 | 移除只刪除呼叫者本人清單中該保母的項目 → 204。要移除的保母不在本人清單（含從未加入、已移除、連點、網路重送、sitterId 不存在）→ 仍 204、不改資料（冪等） | BR §5.5「移除」；CQ-9（使用者 2026-12-24） |
| BR-16 | 帳號在 SITTER 模式瀏覽任何保母預約頁時不顯示 ♥；切換到 OWNER 模式後才顯示 | CQ-10（使用者 2026-12-24） |

## 7. 例外處理

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫清單 API | 拒絕 | 401 `UNAUTHENTICATED` | 前端導向登入 |
| EX-2 | 匿名在預約頁按 ♥ | 不呼叫 API，導向登入 | — | `/login?redirect=/booking/{sitterId}`；登入後 ♥ 為未加入狀態 |
| EX-3 | SITTER / ADMIN token 呼叫（越權角色） | 拒絕，不改資料 | 403 `ROLE_MISMATCH` | 「請切換為飼主身分」（前端依 PRD-014 BR-25 路由守衛處理 `/owner/*`）；預約頁在 SITTER 模式不顯示 ♥（BR-16） |
| EX-4 | 操作他人清單（BOLA） | 不適用：端點不接受飼主 id，一律操作 token 本人清單 | — | — |
| EX-5 | 代碼對應的帳號不存在 / 無 SITTER profile / 已註銷 | 不新增 | 404 `NOT_FOUND`（三者相同） | `owner-sitters-add-error`「查無此保母，請確認代碼」 |
| EX-6 | 代碼無法解析（前端）或 `sitterId` 非 UUID（後端） | 前端不送出；後端收到時拒絕 | 400 `VALIDATION_FAILED`（`field=sitterId`） | 同 EX-5 文案 |
| EX-7 | 加入自己的 SITTER profile | 不新增 | 422 `FAVORITE_SELF_NOT_ALLOWED` | 「不能把自己加入保母清單」 |
| EX-8 | 重複加入（含重複點擊、網路重送） | 不新增，回既有項目 | 200 | 同成功；卡片數不變 |
| EX-9 | 已達 50 位再手動加入 | 不新增 | 422 `FAVORITE_LIMIT_REACHED`（`limit=50`） | 「保母清單最多 50 位，請先移除」 |
| EX-10 | 送單自動加入時已達 50 位或已存在 | 略過，訂單照常建立 | 依 PRD-005（送單 201） | 無提示（PRD-005 BR-14、EX-18） |
| EX-11 | 清單中的保母隱藏 / 封鎖該飼主 / 白名單外 | 卡片顯示 `UNAVAILABLE`，三者無差異 | 200 | 「不開放預約」 |
| EX-12 | 清單中的保母註銷 | 卡片保留、不可點擊、不回名稱與頭像 | 200 | 預設頭像與「帳號已移除」，可移除 |
| EX-13 | 移除不在本人清單的保母（含重複移除） | 不改資料（冪等） | 204 | 同移除成功 |
| EX-14 | 方案不足 | 不適用：飼主端無 SaaS 方案；保母等級只影響 `bookability`（BR-5） | — | — |
| EX-15 | 樂觀鎖 / 狀態不允許的轉移 | 不適用：清單項目無可變欄位與狀態（§5）；並發加入由唯一鍵處理（BR-3） | — | — |
| EX-16 | 外部服務失敗（Resend / GCS） | 不適用：本功能不寄信、不上傳；頭像網址讀取失敗由前端顯示預設頭像 | — | 預設頭像 |

## 8. 驗收標準（AC）

### 子模組 1：加入與移除

- [ ] **AC-1.1 (預約頁 ♥ 加入、不通知保母)**：Given 飼主 O（OWNER 模式）清單為空，保母 S 的未讀通知數為 n，When O 在 `/booking/{S}` 按 `public-booking-btn-favorite`，Then API 201、♥ 帶 `aria-pressed="true"`；O 開啟保母清單出現 `owner-sitters-card-{S}`；S 的未讀通知數仍為 n、通知列表筆數不變。對應：BR-2、BR-9、§4.1
- [ ] **AC-1.2 (代碼加入：網址與 id)**：Given O 清單為空，When O 在 `owner-sitters-input-code` 貼上 `https://{host}/booking/{S1}` 送出、再貼上 `{S2}` 送出，Then 兩次皆 201，清單依序為 S2、S1；When 貼上 `abc` 送出，Then 不發出 request、顯示 `owner-sitters-add-error`「查無此保母，請確認代碼」。對應：BR-2、BR-11、EX-6
- [ ] **AC-1.3 (查無三情境相同、可加入不可預約者)**：情境 1：Given 代碼分別為不存在的 UUID、只有 OWNER profile 的帳號 id、已註銷保母 id，When O 送出，Then 三者皆 404 `NOT_FOUND`、body 除 traceId / timestamp 外相同、文案「查無此保母，請確認代碼」。情境 2：Given 保母 H 隱藏、PRO 保母 B 全域黑名單含 O 的 Email、保母 V 為 `BOOKABLE`，When O 以代碼分別加入 H、B、V，Then 三者皆 201，回應 body 欄位相同（只含 `sitterId`、加入時間，不含 `bookability`）。對應：BR-4、EX-5
- [ ] **AC-1.4 (重複與送單自動加入唯一)**：Given S 已在 O 清單（加入時間 t1），When O 以代碼再加入 S、再於 `/booking/{S}` 送出預約成功，Then 加入回 200、清單仍只有 1 張 `owner-sitters-card-{S}`、加入時間仍為 t1；Given T 不在清單，When O 對 T 送出預約成功，Then T 出現在清單最上方。對應：BR-3、§4.3
- [ ] **AC-1.5 (上限與自己)**：情境 1：Given O 清單已有 50 位（含 S），When O 以代碼加入新保母 N，Then 422 `FAVORITE_LIMIT_REACHED`、payload `limit=50`、顯示「保母清單最多 50 位，請先移除」、清單仍 50 位；When 加入 S，Then 200。情境 2：Given O 清單已有 50 位、N 不在清單，When O 對 N 送出預約，Then 訂單 201、清單仍 50 位且無 N、無任何提示。情境 3：Given 帳號 U 同時有 OWNER 與 SITTER profile，When U 以 OWNER 模式用自己的 sitterId 加入，Then 422 `FAVORITE_SELF_NOT_ALLOWED`；U 開啟自己的 `/booking/{U}` 時不顯示 `public-booking-btn-favorite`。對應：BR-1、BR-6、BR-13、EX-7、EX-9、EX-10
- [ ] **AC-1.6 (移除)**：Given S 在 O 清單、S 未讀通知數為 n，When O 按 `owner-sitters-card-{S}-btn-remove` 並確認，Then 204、`owner-sitters-card-{S}` 消失、S 未讀通知數仍為 n；When O 以 API 再移除 S 一次、移除從未加入的保母 T、移除不存在的 UUID，Then 三者皆 204、清單不變；When O 再於 `/booking/{S}` 按 ♥，Then 201、S 出現在清單最上方。對應：BR-9、BR-15、EX-13、§4.5
- [ ] **AC-1.7 (角色與匿名)**：When SITTER 模式 token、ADMIN token 呼叫加入、列表、移除，Then 皆 403 `ROLE_MISMATCH`、資料不變；When 未帶 token 呼叫，Then 401 `UNAUTHENTICATED`；Given 匿名訪客在 `/booking/{S}`，When 按 `public-booking-btn-favorite`，Then 導向 `/login?redirect=/booking/{S}`；When 以 O 登入回到預約頁，Then ♥ 為 `aria-pressed="false"`、O 的清單無 S；Given 帳號 U 同時有 OWNER 與 SITTER profile、目前為 SITTER 模式，When U 開啟 `/booking/{S}`，Then 不出現 `public-booking-btn-favorite`；When U 切換為 OWNER 模式後重新開啟，Then 出現 `public-booking-btn-favorite`。對應：§3、BR-12、BR-16、EX-1~EX-3

### 子模組 2：清單呈現

- [ ] **AC-2.1 (欄位、排序、不分頁、空狀態)**：情境 1：Given O 清單為空，When 開啟保母清單，Then 顯示 `owner-sitters-empty`「還沒有保母，輸入保母代碼或從預約頁加入」。情境 2：Given O 依序加入 S1、S2、S3，其中 S1 有公開名稱「小白保母」、S2 未設公開名稱且帳號名稱「王小明」，When 開啟清單，Then 卡片順序 S3、S2、S1；S1 顯示「小白保母」、S2 顯示「王小明」；每張卡有頭像與 `owner-sitters-card-{id}-status`，不含標籤、評價、服務區域。情境 3：Given O 清單 50 位，When 呼叫列表 API，Then 一次回 50 筆、無分頁參數。對應：BR-7、BR-11
- [ ] **AC-2.2 (四種 bookability 文案與點擊)**：Given O 清單有：V（`VERIFIED`、公開、訂閱有效、本月未達上限、無門禁）、P（被 ADMIN 停權或本月額度已滿）、K（KYC `PENDING_REVIEW`）、H（隱藏），When O 開啟清單，Then 狀態文案依序為「可預約」「暫停接受新預約」「尚未完成實名認證」「不開放預約」；四張卡（含 K、H）都顯示該保母的 DN-1 顯示名稱與已上傳的頭像，列表 API 四筆皆含顯示名稱與頭像網址、皆不含自介、標籤、服務區域；When 點擊任一張卡，Then 開啟 `/booking/{該保母}`。對應：BR-5、BR-7、BR-8
- [ ] **AC-2.3 (UNAVAILABLE 三成因相同)**：Given O 清單有 H（隱藏）、B（PRO、公開、全域黑名單含 O）、W（ULTIMATE、公開、全域白名單不含 O），When O 開啟清單，Then 三張卡的狀態皆為「不開放預約」，三張卡的 DOM 結構與 testid（`sitterId` 部分除外）相同，列表 API 三筆的欄位集合與值（`sitterId`、顯示名稱、頭像除外）相同；When B 降為 BASIC（其他條件不變）後 O 重新開啟，Then B 顯示「可預約」。對應：BR-5、EX-11
- [ ] **AC-2.4 (與預約頁同一判斷)**：Given 四組資料使 O 對 V、P、K、H 分別得到 `BOOKABLE`、`PAUSED`、`NOT_VERIFIED`、`UNAVAILABLE`，When O 在同一時刻呼叫保母清單列表與各保母的 E31 booking-context，Then 每位保母兩處的 `bookability` 相同。對應：BR-5
- [ ] **AC-2.5 (保母註銷)**：Given O 清單有 49 位與 D，When D 註銷帳號（PRD-000）後 O 開啟清單，Then `owner-sitters-card-{D}` 仍在、顯示 `owner-sitters-card-{D}-removed`「帳號已移除」與預設頭像、不顯示 D 註銷前的顯示名稱與頭像（列表 API 該筆無顯示名稱、頭像網址）、點擊不導頁；When O 以代碼加入新保母 N，Then 422 `FAVORITE_LIMIT_REACHED`；When O 移除 D 後再加入 N，Then 204、201。對應：BR-1、BR-10、EX-12
- [ ] **AC-2.6 (不影響免填與門禁)**：情境 1：Given 保母 S 有啟用中的問卷題目、O 在 S 的保母清單上但與 S 無 `COMPLETED` 訂單、不在 S 的熟客名單（保母登錄），When O 在 `/booking/{S}` 進入送單流程，Then 出現問卷步驟（PRD-005 §4.3，不免填）。情境 2：Given ULTIMATE 保母 W 設全域白名單不含 O、W 在 O 的保母清單上，When O 開啟 `/booking/{W}`，Then 顯示「保母目前不開放預約」。對應：BR-14

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 保母清單項目：飼主帳號、保母帳號、加入時間（UTC）；（飼主, 保母）唯一。沿用既有 `client_favorite_sitters`（BR §5.5），DDL 與是否補唯一鍵由 SD-SUPPLY 定 |
| API | 新增 / 改寫：加入（`sitterId`）、列表（含每筆 `bookability` 或已註銷標記、DN-1 名稱、頭像）、移除。移除現行以 Email 搜尋保母的端點與畫面（`FavoriteSitters.tsx` 的 `favorite-search-*`） |
| 畫面 | 飼主底部導覽「保母」分頁（例 `/owner/sitters`，testid `owner-sitters-*`）；預約頁 ♥ `public-booking-btn-favorite`（取代現行 `client-booking-favorite-toggle`） |
| 通知 | 無（BR-9；PRD-014 §4.4 不通知清單） |
| 排程 | 無 |
| 效能 | 開清單時對最多 50 位保母各算一次 `bookability`（含門禁、KYC、訂閱即時查詢）；批次做法由 SD-SUPPLY 定（現行 `GatekeeperQuery.evaluate` 無批次版，審查第 1 輪 #12） |

### 9.1 現況落差（只作證據，交 SD-SUPPLY）

| # | 現況 | 本卡要求 |
|---|------|---------|
| G-1 | `FavoriteSitterService` 過渡實作只看隱藏（`findVisibleIds`），不看 KYC、門禁、鎖定（SD-SUPPLY §8.4） | 改為 SD-ORDER `SitterBookabilityQuery.evaluate`（BR-5） |
| G-2 | 名稱自組 `card.displayName → sitter.getFullName()`（IMPL-TRUST-SUPPLY #5） | 改呼叫 `UserDisplayQuery.sitterDisplayNames`（BR-7） |
| G-3 | 前端以 Email / 帳號 ID 搜尋保母（`favorite-search-*`） | 刪除，改輸入代碼（BR-2） |
| G-4 | 加入上限、自己、重複的錯誤碼未定義 | BR-1、BR-3、BR-13 |

### 9.2 需要回寫的 Approved / 其他文件（只記錄，不在本次修改）

| 文件 | 位置 | 內容 |
|------|------|------|
| PRD-014（In Review，2026-12-24 已回寫） | §4.4 不通知清單 | 「加入我的最愛（PRD-005 BR-14）」補為「加入 / 移除保母清單（PRD-005 BR-14、PRD-019 BR-9）」 |
| SD-SUPPLY（Approved） | 表頭「擁有的 Table」、§1 第 67 行、§8.4 `FavoriteSitterService` | 列入保母清單表；過渡改寫改為 `bookability` + DN-1；卡片欄位依 BR-7 |
| SD-ORDER（Approved） | §2.4.2 `SitterBookabilityQuery` | 是否提供批次版（清單 50 筆）由 SD-SUPPLY 撰寫時提出 |
| PRD-018（In Review，2026-12-24 已回寫） | BR-9（亦連動 BR-19） | 補註：「`NOT_VERIFIED` / `UNAVAILABLE` 不回任何檔案內容」不適用於 PRD-019 保母清單卡片的顯示名稱與頭像（PRD-019 BR-7，使用者 2026-12-24 決定，接受取得 sitterId 者可讀到隱藏保母名稱與頭像）；已註銷保母仍不回（PRD-019 BR-10）。屬規格內容變更，依 doc-conventions 須退回 In Review |
| PRD-005（Approved） | §4.1 預約頁元素 | 預約頁新增 ♥ 元素 `public-booking-btn-favorite`（本卡定義行為）；屬同步實作細節，不改規格 |
| SD-FRONTEND-SPEC | 路由表 | 飼主「保母」分頁路由 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 手動加入的「代碼」是什麼？要不要保留 Email 搜尋？ | 代碼 = 預約連結中的 sitterId（可貼網址或 id）；不提供 Email 搜尋；不存在 / 無 SITTER profile / 已註銷三者相同 404；存在的保母不論 `bookability` 都可加入，回應不因此不同 | 已決（使用者 2026-12-24，採建議值）→ BR-2、BR-4 |
| CQ-2 | 訂單 `COMPLETED` 頁的「收藏此保母」按鈕要不要做？ | 不做，刪除 | 已決（使用者 2026-12-24，採建議值）→ BR-2 |
| CQ-3 | 卡片顯示哪些欄位？ | 顯示名稱（DN-1）、頭像、狀態文案；不含標籤、評價、服務區域；各 `bookability` 顯示欄位相同 | 已決（使用者 2026-12-24，採建議值）→ BR-7 |
| CQ-4 | 各 `bookability` 的卡片文案與可否點擊 | `BOOKABLE`「可預約」；`PAUSED`「暫停接受新預約」；`NOT_VERIFIED`「尚未完成實名認證」；`UNAVAILABLE`「不開放預約」；皆可點擊進入預約頁 | 已決（使用者 2026-12-24，採建議值）→ BR-8 |
| CQ-5 | 飼主能否把自己帳號的 SITTER profile 加入清單？ | 不能：422 `FAVORITE_SELF_NOT_ALLOWED` | 已決（使用者 2026-12-24，採建議值）→ BR-13 |
| CQ-6 | 清單中的保母註銷後怎麼呈現？ | 卡片保留、「帳號已移除」、不可點擊、可移除、計入 50 位 | 已決（使用者 2026-12-24，採建議值）→ BR-10 |
| CQ-7 | 匿名訪客在預約頁按 ♥ | 導向 `/login?redirect=/booking/{sitterId}`；登入後不自動加入 | 已決（使用者 2026-12-24，採建議值）→ BR-12 |
| CQ-8 | CQ-3 讓 `NOT_VERIFIED` / `UNAVAILABLE` 保母的卡片也顯示顯示名稱與頭像；但 PRD-018 BR-9 規定公開檔案對這兩種狀態「不回任何檔案內容（顯示名稱、頭像…）」。配合 BR-4（隱藏保母也能以代碼加入），任何拿到隱藏保母 id 的飼主都能從保母清單讀到其名稱與頭像。要不要把保母清單列為 BR-9 的明定例外？ | 列為例外，維持 CQ-3：保母清單卡片四種狀態都顯示 DN-1 名稱與頭像（飼主需要辨識卡片是誰；sitterId 為 UUID 不可猜，只能從保母給的連結取得），不顯示自介、標籤、區域；PRD-018 BR-9 補註「保母清單（PRD-019 BR-7）除外」。替代方案：`NOT_VERIFIED` / `UNAVAILABLE` 卡片只顯示預設頭像與「保母」，`UNAVAILABLE` 三成因仍相同 | 已決（使用者決定 2026-12-24）：列為 PRD-018 BR-9 的明定例外，四種狀態都顯示名稱與頭像；使用者接受「取得 sitterId 者可讀到隱藏保母的名稱與頭像」的取捨 → BR-7、AC-2.2；PRD-018 回寫見 §9.2 |
| CQ-9 | 移除不在本人清單的保母（含連點兩次移除、網路重送） | 204 冪等（不改資料），不回 404 | 已決（使用者決定 2026-12-24）→ BR-15、EX-13、AC-1.6 |
| CQ-10 | 帳號在 SITTER 模式瀏覽他人預約頁時，♥ 要不要顯示？按下會得到 403 `ROLE_MISMATCH` | 不顯示 ♥（同 `SELF` 處理）；切到 OWNER 模式後才顯示 | 已決（使用者決定 2026-12-24）→ BR-16、AC-1.7 |
| CQ-11 | 已註銷保母的卡片要不要保留顯示名稱與頭像？（CQ-6 只定「帳號已移除」；PRD-000 註銷後公開檔案 404、「確保個人資料不再對外公開」） | 不顯示：名稱改為「帳號已移除」、頭像改預設頭像，飼主仍可移除 | 已決（使用者決定 2026-12-24）：不顯示名稱與頭像，為 CQ-8 的唯一例外 → BR-10、AC-2.5 |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-05-09 | 建立 | |
| 2026-12-24 | 依重建範本全卡改寫：表頭改「歸屬 SD = SD-SUPPLY」、相依 PRD-018 / 005 / 001 / 014 / 000；卡片狀態改為該飼主的 `bookability`（四值，`UNAVAILABLE` 三成因相同），刪除「服務中 / 休息中 / 隱藏中」；加入管道改為 ♥ / 代碼 / 送單自動加入，刪除 Email 搜尋與 `COMPLETED` 頁按鈕；補權限表、錯誤碼與判斷順序、50 位上限與冪等、自己、註銷卡片、排序 / 空狀態、名詞邊界；AC 改為可觀察的 Given/When/Then。2 子模組、AC 7 + 6 = 13、BR 15；CQ-1~7 已決，新增 CQ-8~11（Open）。狀態 Needs Clarification → In Review | 審查第 1 輪 #1~#13 全部處理；使用者 2026-12-24 決定（CQ-1~7 採建議值）；跨卡檢查 2026-12-24 C-1、C-2、C-3、C-8、C-10、C-11、S-6、X-3、X-4 |
| 2026-12-24 | CQ-8~11 已決並寫入正文：BR-7 明定保母清單為 PRD-018 BR-9 的例外（四種狀態顯示名稱與頭像，記錄使用者接受的取捨）；BR-10 已註銷保母不回名稱與頭像（唯一例外）；BR-15 移除不在清單 → 204；新增 BR-16 SITTER 模式不顯示 ♥；EX-3、EX-12、EX-13 與 AC-1.6、AC-1.7、AC-2.2、AC-2.5 同步；§9.2 增列 PRD-018 BR-9 回寫。AC 數不變（7 + 6 = 13），BR 16，Open CQ = 0。狀態維持 In Review | 使用者決定 2026-12-24（CQ-8~11） |
| 2026-12-24 | 狀態 In Review → Approved | 使用者 2026-12-24「核准 PRD-019、PRD-010、PRD-020、PRD-029」 |
| 2026-12-24 | 狀態標籤同步（狀態維持 Approved）：§9.2 PRD-014、PRD-018 列的「（Approved）」改為「（In Review，2026-12-24 已回寫）」。純文字同步，內容不變 | 跨卡檢查 Z1 |
