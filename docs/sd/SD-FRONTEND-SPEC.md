# SD-FRONTEND-SPEC: 前端架構與實作規範 (WhiskerWatch PWA)

## 1. 架構定位與技術選型

本前端為雙角色 (Sitter/Client) PWA，對應後端 Spring Boot 4.1.3 API。
採取 Mobile-first 設計，並遵循 `SD-GLOBAL-SPEC` 容器化與資源控制標準。

### 1.1 核心技術棧
| 類別 | 技術 | 規範與限制 |
|:---|:---|:---|
| 框架 | **Vite + React 19 (SPA)** | Build 產出 `frontend/dist`，由 Firebase Hosting 提供（`/api/**` rewrite 到 Cloud Run，SD-GLOBAL-SPEC §1.2），不使用 SSR。 |
| 語言 | **TypeScript** | 嚴格模式開啟。 |
| 樣式 | **Vanilla CSS (CSS Variables)** | 禁止使用 Tailwind。採雙主題 (Amber/Blue) 動態切換。 |
| 伺服器狀態 | **React Query (TanStack)** | 唯一負責管理所有從 API 取得的非同步資料與 Cache。 |
| UI 狀態 | **Context API** | 僅管理純前端狀態（如：角色切換、Modal 開關），禁止將 API 回傳結果存入 Context。 |
| HTTP 客戶端 | **Axios** | 需封裝攔截器，處理 Auth 重試邏輯。 |
| PWA 支援 | **vite-plugin-pwa** | 需配置 Service Worker 處理離線快取（如：媒體庫暫存）。 |
| 測試 | **Playwright** (E2E)；**Vitest** (Unit) | E2E 測試放置於 `frontend/e2e/` 與原始碼同倉管理。 |
| 代碼風格 | **ESLint + Prettier** | 單引號、無尾隨逗號，遵循後端統一排版精神。 |

---

## 2. 實戰防雷機制 (關鍵基礎設施)

在開始任何業務畫面開發前，必須落實以下三大基礎設施配置，以避免後續嚴重的架構痛點：

### 2.1 Axios 攔截器的「併發刷新 (Concurrency) 風暴」防禦
- **場景**：SPA 載入時，多個 Component 同時發出 API 請求（如：撈使用者資訊、撈訂單、撈通知）。若 Token 過期，會同時收到多個 401 Unauthorized 回應。
- **風險**：若無併發控制，前端會同時發送多個 Refresh Token 請求，導致後端判定異常（Token 劫持或重複使用）而全面報錯，造成使用者被強制登出。
- **實作規範 (`src/api/axiosClient.ts`)**：
  - 必須實作 **Request Queue (請求佇列)** 與 **`isRefreshing` 鎖定狀態**。
  - 當第一個 401 發生時，將 `isRefreshing` 設為 true，暫停後續攔截。
  - 將後續遇到 401 的請求封裝成 Promise 存入 Queue 中。
  - 待 Refresh API 成功取得新 Token 後，統一更新 Header 並依次 Resolve 釋放 Queue 中的請求重試。
  - **Refresh 失敗時只清「還是自己那顆」的 token（2026-10 backlog G2）**與 **session 失效一律導去登入（2026-10-24，驗收 N16）**：以 localStorage `refreshToken` 為前提的舊規則，隨 §2.1.1 改為 cookie 後**作廢**，由 §2.1.1 取代；`SESSION_EXPIRED_EVENT`、`RequireAuth` 導向 `/login?redirect=<目前路徑>`、`QueryClient` 對 401 不重試的行為保留。迴歸 `e2e/axios-refresh-cross-tab.spec.ts` 依 §2.1.1 改寫。

#### 2.1.1 token 存放與換發（2026-11-22，NFR-003 U-12、SEC-AUTH-4、CQ-3、CQ-5）
> 實作狀態（2026-12-05）：本節待 SD-IDENTITY 後端完成後實作；目前前端仍以 localStorage 存 token，E2E 的 mock session 維持 refresh 回 401，cookie 化時一併改為 `authHint` + refresh 200。

- **存放**：refresh token 只存在 `__session` cookie（`HttpOnly; Secure; SameSite=Strict; Path=/`，host-only，由後端 `Set-Cookie` 下發；名稱必須是 `__session`，Firebase Hosting 轉發 Cloud Run 時只保留這個 cookie）。access token **只放記憶體**（`src/api/tokenStore.ts` 的模組變數，供 axios 攔截器與 `AuthContext` 讀取）。**禁止**把 access / refresh token 寫入 `localStorage`、`sessionStorage`、IndexedDB 或非 httpOnly cookie；登入、換發回應 body 不含 refresh token。現況寫 localStorage 的位置（NFR-003 G-6：`axiosClient.ts`、`LoginPage.tsx`、`RoleContext.tsx`、`manualRoleSwitch.ts`、`RequireAuth.tsx`、`useCurrentUser.ts`）全部改讀 `tokenStore` / `AuthContext`。
- **登入提示旗標**：JS 讀不到 httpOnly cookie，為避免匿名訪客每次開公開頁都打一次 refresh（白白吃掉匿名限流額度、製造 401），登入成功時寫 `localStorage.authHint = '1'`（不含任何 token 或身分資料），logout / session 失效時移除。
- **開站（bootstrap）**：`AuthContext` 初始狀態 `bootstrapping`；有 `authHint` → 呼叫一次 `POST /api/auth/refresh`（無 body，cookie 自動帶上）→ 200 取得 access token 進入 `authenticated`，401 → 移除 `authHint`、進入 `anonymous`；無 `authHint` → 直接 `anonymous`。`RequireAuth` 在 `bootstrapping` 時顯示載入狀態，不得先導去登入。
- **401 攔截**：沿用 §2.1 的 `isRefreshing` 單一飛行與 Request Queue（同一分頁內只送一次 refresh）。refresh 成功 → 更新 `tokenStore`、重試佇列；refresh 401 → 清 `tokenStore`、移除 `authHint`、`dispatchEvent(SESSION_EXPIRED_EVENT)`。不再有「比對 localStorage 那顆是否還是自己的」分支。
- **跨分頁換發**：所有分頁共用同一顆 cookie。換發以 Web Locks API `navigator.locks.request('auth-refresh', ...)` 跨分頁序列化：取得鎖後才送 refresh，後到的分頁拿到的是前一個分頁換發後的新 cookie，不會用到已輪替的舊 token。瀏覽器不支援 Web Locks 時不加鎖，靠後端 CQ-3 寬限（30 秒內同一顆舊 token 最多換發 3 次、兄弟 token 標 `SUPERSEDED`）容錯。
- **跨分頁身分變更**：分頁 B 以另一帳號登入會覆寫共用 cookie，分頁 A 下次換發會拿到**另一位使用者**的 access token。因此 refresh 成功後比對新 token 的 `userId` 與 `tokenStore` 原值，不同 → 清除 React Query 快取並整頁重新載入到該角色首頁；另以 `BroadcastChannel('auth')` 廣播 `login`（含 userId）與 `logout`，其他分頁收到 `logout` → 清記憶體 token 並導去登入，收到不同 userId 的 `login` → 同上重新載入。
- **登出**：呼叫 `POST /api/auth/logout`（後端以 `Max-Age=0` 清 cookie），不論結果都清 `tokenStore`、移除 `authHint`、廣播 `logout`。
- **請求設定**：前端經 Firebase rewrite（prod）或 Vite proxy（local）同源呼叫 API，cookie 自動帶上，axios 不需 `withCredentials`；refresh / logout 會被後端檢查 `Origin`（同源 POST 瀏覽器會自動帶）。
- **E2E**：(1) 以 Playwright `request` API 直接呼叫 `/api/auth/refresh`、`/api/auth/logout` 時**必須自行帶 `Origin: <BASE_URL 的 origin>`**（`request` 預設不帶，會被 SEC-AUTH-4.6 擋成 403）；(2) 登入後斷言 `localStorage`、`sessionStorage` 無 `accessToken` / `refreshToken` 鍵、`document.cookie` 不含 `__session`；(3) mock spec 的 `mockDemoSession` 不能再把假 token 塞進 localStorage，改為寫 `authHint` 並以 `page.route` 讓 `/api/auth/refresh` 回 200 假 access token（§4.1 的「refresh 一律 401 `E2E_MOCK_REFRESH` 並記錄」改為只在 `mockSessionApis` 匿名模式適用）。
- **上線順序**：cookie 方案與後端（SD-IDENTITY）同一次發布；不得以「token 在 localStorage + CSP 只是 Report-Only」上線（CQ-22，§2.6）。

- **登入後的角色（`localStorage.userRole`）以回應 `role` 為準（2026-10-25，fix-batch12 J5）**：`/auth/login`、`/auth/google`、`/auth/register/verify-otp`、WebAuthn 登入成功後一律呼叫 `src/contexts/loginRole.ts` 的 `applyLoginRole(data)`：先用回應的 `role`（`OWNER`/`CLIENT`→`client`、`SITTER`→`sitter`、`ADMIN`→`admin`），沒有可辨識的值才退回 JWT `role` claim（`decodeTokenRole`），**兩者都解不出就移除 `userRole`**，不得沿用。過去只看 JWT claim、解不出時不動 `userRole`，而 session 失效時攔截器只清 token、不清 `userRole`，下一位登入者就沿用上一位的角色。迴歸：`e2e/login-role-resolution.spec.ts`（保母登入 → session 失效 → 飼主以不可解碼 token 登入，舊版仍顯示「貓咪保母」）。

### 2.2 Vite PWA 快取策略限制 (Service Worker)
- **場景**：PWA Service Worker 預設行為可能過度快取網路請求。
- **風險**：如果把 `/api/*` 的回應也快取下來，會造成「資料不一致幽靈」。例如：使用者已點擊結案，但重整畫面後因讀取 SW Cache 卻依然顯示 `IN_PROGRESS`。
- **實作規範 (`vite.config.ts`)**：
  - 在配置 `vite-plugin-pwa` 時，必須在 `workbox` 選項中明確定義：**僅快取靜態資源 (HTML/CSS/JS/Fonts/Images)**。
  - **絕對不快取 `/api/` 結尾的網路請求**。API 的快取與失效管理 (Invalidation) 全權交由 React Query 負責。
  - **現行做法（2026-10-24 確認）**：`navigateFallbackDenylist: [/^\/api/]` 讓 `/api` 開頭的整頁導覽不回 precache 的 `index.html`；fetch/XHR 則**刻意不寫 `runtimeCaching`**——SW 沒有任何 route 命中 `/api` 時不會 `respondWith`，請求直接由瀏覽器走網路，不經 SW、不進任何 cache。過去的 `{ urlPattern: /^\/api\/.*$/, handler: 'NetworkOnly' }` 因 Workbox 的 RegExp route 是拿完整 href（`https://…`）比對而永遠不會命中，屬無效規則，已移除（實測新舊 build 的 `/api` 回應 `fromServiceWorker` 皆為 false，行為不變）。
  - **不要讓 SW 接手 `/api`**（例如改成 `({ url }) => url.pathname.startsWith('/api/')`）：除了沒有產品上的好處，SW 代發的請求 Playwright `page.route` 攔不到，E2E 的 API mock 會全部失效。E2E 已在 `playwright.config.ts` 全域 `serviceWorkers: 'block'`（E2E 不驗 SW/PWA 行為），正式 build 的 SW 導覽 precache 會讓攔 document 的 mock 失效（`.e2e-runs/20261024-1939` F1）。
  - **PWA smoke（2026-10-24，驗收弱化稽核建議）**：全域 `serviceWorkers: 'block'` 讓其他 spec 都不經過 Workbox，部署後 SW 回舊 `index.html`、引用的 hash chunk 已不在伺服器上（Firebase SPA rewrite 對缺檔回 200 + `index.html`，瀏覽器拿 HTML 當 JS → 白畫面）這類問題原本抓不到。`e2e/pwa-smoke.spec.ts` 以 `test.use({ serviceWorkers: 'allow' })` 開公開的 `/login`（不需要任何業務 API mock，也不用 `mockDemoSession`）：SW 註冊並啟用 → reload 後導覽 `fromServiceWorker()` 為 true、頁面被接管 → SW 回的 `index.html` 引用的每個 JS / CSS 以 `page.request`（不經 SW）取回須 200 且 Content-Type 為 JS / CSS、內容不是 HTML → **SW 實際 precache 的每個項目**（`caches` 中 `workbox-precache-*` 的 keys，去掉 `__WB_REVISION__`；涵蓋路由 lazy chunk，index.html 引用的檔案必須都在清單內）以 `page.request` 取回須 200、除 `index.html` 外內容不是 HTML → **深連結** `/register?redirect=…` 導覽與 reload 都由 SW 回應（NavigationRoute）、頁面正常渲染 → 頁面發出的 `/api` 請求 `fromServiceWorker()` 為 false。SW 狀態（`active`/`controlled`/`scriptURL`）與各次導覽的 `fromServiceWorker` 都寫進 apiStep JSON 當證據（2026-10-25，驗收 A2）。目前 build 沒有 lazy route，precache 只有 index.html、2 個 JS、1 個 CSS、manifest；之後拆 chunk 會自動納入。SW 只在正式 build 註冊，`playwright.config.ts` 只在有 `BASE_URL`（CI 正式站、本機 `vite preview` 時 `BASE_URL=http://localhost:4173`）才納入。注意：目前 workbox 沒有 `clientsClaim`，首次載入的頁面不會被 SW 接管，下一次導覽才會。

### 2.3 雙主題與設計標記 (Design Tokens)
- **場景**：系統具備保母 (Amber 琥珀色) 與飼主 (Blue 藍色) 雙主題。
- **風險**：若在 Component 內寫死顏色或使用 ad-hoc 的邊框樣式，會破壞整體設計的一致性。
- **實作規範 (`src/styles/global.css`)**：
  - 利用 CSS Variables 綁定 `data-theme` 屬性。
  - 核心顏色映射：
    - **Sitter Theme**: `--color-primary` 映射至 Amber (#765600)。
    - **Client Theme**: `--color-primary` 映射至 Blue (#005e9f)。
  - 介面分層則共用語義化變數：
    - `var(--color-surface)`: 基座底層 (#f6f7f5)。
    - `var(--color-surface-low)`: 次要區塊或分段。
    - `var(--color-surface-lowest)`: 互動卡片或容器 (純白)。
  - **`--color-primary-container` 底上的文字一律用 `--color-on-primary-container`（2026-10-24，驗收 N18）**：sitter `#5c4300`（對 `#ffbf00` 5.6:1）、client `#00528c`（對 `#b3d4ff` 5.3:1）、admin `#334155`。過去直接用 `--color-primary`：sitter `#765600` 對 `#ffbf00` 只有 4.1:1、client 4.44:1，都未達 AA。適用：日誌頁「暫存草稿」、「已送出 / 已完工 (已送出)」徽章、訂單列表選中分頁、爭議類別選中鈕、門禁設定範圍鈕與鎖頭圖示、預約頁保母頭像佔位。迴歸：`e2e/ui-layout-contrast.spec.ts` N18（保母「暫存草稿」、飼主訂單列表選中分頁，舊版兩支紅；2026-12-05 起訂單列表預設選中分頁為「評估中」，分頁為評估中 / 進行中 / 歷史，SD-ORDER §9.2）。2026-11-22 起日誌編輯移到服務執行面板 `/sitter/orders/:orderId/visits/:visitId`（SD-FULFILL §9.1，取代 `/visit-reports/manage/:visitId`），N18 的「暫存草稿」斷言隨 SD-FULFILL 同發布改以新面板為對象。

---
  - **Admin Theme**（2026-10-24，驗收 N7）：`--color-primary` #334155、漸層 `#1e293b → #475569`、`--color-on-primary` #f8fafc（對漸層兩端皆 ≥ 4.5:1）。`RoleContext` 一直會設 `data-theme="admin"`，過去 CSS 沒有這組變數，管理員畫面所有 `.btn-primary` 都是無底色的純文字。

### 2.4 390px 殼內的版面與按鈕規則（2026-10-24，驗收 N1~N6 / backlog 第 6 批 G5）
AppShell 內容區只有 390 − 48 = 342px，`<main>` 自己 `overflow:auto`。驗收截圖的溢出全部同源：**flex / grid 子項預設 `min-width:auto`（grid `1fr` 的下限是 min-content）**，遇到沒有斷點的長字串（Journey 時間戳名稱、Email）、不換行的按鈕列、`<input>` 預設寬度或寫死的多欄格線時，子項拒絕縮小、把整欄撐寬，真機上整頁可以左右滑，截圖則畫到殼外。規則：
  - 會放動態長字串的 flex 子項加 `minWidth: 0`（文字本身 `overflowWrap: 'anywhere'`），旁邊的圖示 / 按鈕 / 徽章 `flexShrink: 0`（徽章另加 `whiteSpace: 'nowrap'`，否則會被擠成一字一行）。
  - grid 欄寬用 `minmax(0, 1fr)`，不要用 `1fr`；行動版不要寫死多欄（`/admin/kyc` 的 `'1fr 320px'`）。多欄表格改堆疊清單。
  - 標題 + 按鈕列一律 `flexWrap: 'wrap'`。
  - 不在全域對 `<main>` 下 `overflow-wrap: anywhere`：會降低所有 flex 子項的 min-content，實測頁首 Logo「WhiskerWatch」被從字中間斷成「WhiskerWa / tch」，副作用比收益大，改在需要的元素上個別設定。
  - `.btn-primary` 的底色是 `background` 簡寫的漸層；要做次要按鈕時必須用 `background:` 覆蓋，只寫 `backgroundColor` 蓋不掉 `background-image`（驗收 N6：灰字疊藍漸層，對比度不到 4.5:1）。
  - `.btn-primary:disabled` 為 `opacity .45 + grayscale + not-allowed`（驗收 N2）；非 `.btn-primary` 的按鈕停用時自行給相同視覺。
  - **`Button` 元件（`src/components/ui/Button.tsx`）的基底 `.btn`（2026-10-26 fix-batch13 K4）**：元件一直輸出 `className="btn …"`，但 `global.css` 從未定義 `.btn`，沒同時帶 `btn-primary` 的 Button 只剩 inline 底色，其餘是瀏覽器原生樣式（2px outset 黑框、直角、13.33px 系統字），例如撤單後評估頁「返回訂單列表」（驗收 BC-04 11）。現定義 `.btn:not(.btn-primary)`：無框、膠囊 `9999px`、`--font-display` 600、15px、`0.75rem 1.5rem`、inline-flex 置中、按下縮放；帶 `btn-primary` 的 Button 完全沿用 `.btn-primary`（`:not` 排除，畫面不變）。影響範圍：評估頁返回 / 婉拒面板、管理端關鍵字搜尋與分頁、保母個人檔案「新增標籤 / 區域」、預約頁「上一步」與取消新增方案。迴歸：`ui-layout-contrast.spec.ts` K4（舊版 `border-style: outset`，紅）。
  - **`Button` 的 inline 樣式合併（2026-10-26 fix-batch13 K6）**：過去 `<button style={算好的 style} {...props}>`，呼叫方只要傳 `style`（例如 `flex: 1`、`padding`）就整個取代 variant 的底色 / 文字色 / 框線、`fullWidth`、停用透明度；再加上 `secondary` 用未定義的 `var(--color-text)`、`danger-outline` 用未定義的 `var(--color-danger)`，婉拒面板「確定拒絕」是沒有框的普通字、「取消」是原生灰框（驗收 BR-01 02）。現改為合併順序 variant → `fullWidth` → 停用 → 呼叫方 `style`（呼叫方優先）；`secondary` 字色 `--color-on-surface`（對 `#f3f4f6` 約 12:1），`danger-outline` 白底 + `--color-error` 字與 1px 框（6.8:1）。帶 `btn-primary` 的 Button 不疊 variant 與停用 inline 樣式，外觀仍由 `.btn-primary` 決定。附帶影響：預約頁「最後確認」「取消新增方案」的 `fullWidth` 過去被 style 蓋掉，現在生效為整列寬。表單欄位一律要有 `<label htmlFor>`（婉拒原因欄過去只有 placeholder）。迴歸：`ui-layout-contrast.spec.ts` K6（框線 / 字色 / 圓角 / 對比 / `getByLabel`，舊版紅）。
  - **原生 `<button>` 盤點與統一處理（2026-10-26 fix-batch14 L2，驗收 20261026-1517 截圖新問題 1、2、4）**：以「`<button>` 沒有 `className`、或 class 未定義」為條件全專案盤點 97 顆（94 顆沒有 `className` + 3 顆 `className="btn-secondary"`；腳本逐一取出開啟標籤，檢查 inline `style` 是否同時重設 `border` 與 `background`）。結論：
    - **呈現瀏覽器原生外觀的 8 顆改用 `Button`**：`AdminKycDetail`「返回待審清單」（`className="btn-secondary"`，但 `.btn-secondary` 從未定義；→ `secondary`、`nowrap`、testid `admin-kyc-detail-back-btn`）、`PetManager` 新增表單「取消」與照護備註「取消」（同樣是未定義的 `btn-secondary`；→ `secondary`，testid `btn-cancel-add-pet` / `btn-cancel-edit-notes`）、`SitterQuestionManager` 題目列 ↑ / ↓ / 停用 / 編輯 / 刪除（完全沒有底色與框線重設；→ `secondary`，刪除為 `danger-outline`）。全專案已無 `btn-secondary` 引用。
    - **`SitterLedger`「← 上個月」「下個月 →」**：原生 `<button>` 已自帶底色框線，但左右各 1rem 內距、月份欄 `minWidth: 90px`，390px 殼內斷成兩行（驗收 ui 80df3 01）。改 `Button secondary`、`padding 0.5rem 0.875rem`、`whiteSpace: nowrap`、`flexShrink: 0`，列間距 0.75rem、月份 `nowrap`。
    - **其餘 87 顆**是刻意以 inline 完整重設外觀的圖示鈕 / 分頁籤 / 行內文字鈕 / 有色實心鈕（`AppHeader`、`PublicBookingPage` 日曆、`VisitReportManager` 等），不改元件，但它們共同的原生殘留是**字型**：`<button>` 的 UA 樣式不繼承字型（13.33px 系統字）。`global.css` 新增 `button { font-family: inherit; }`，`.btn` / `.btn-primary` / inline `fontFamily` 仍優先。
    - **保母訂單卡行程列**：「10/27/2026（待執行）」與「打卡 / 回報」同列，卡片內只剩約 130px，斷成「待執 / 行）」（驗收 B 27、C 02、D1 21）。改為日期（600 粗）在上、狀態（0.75rem、`--color-on-surface-variant`）在下兩行，各自 `nowrap`，列 `gap: 0.5rem`；狀態不再加全形括號（testid `sitter-order-visit-label` / `-date` / `-status`）。飼主詳情頁行程列維持原格式。
    - 迴歸：`ui-layout-contrast.spec.ts` 的 L2 六支（2026-12-05 起：保母訂單卡行程列移到保母訂單詳情，L2 改量詳情頁行程列日期與狀態不斷行；帳務月份列量 390px 同一列不換行）（`layout.ts` 新增 `textLineCount` / `expectSingleLine` / `buttonLookOf` / `expectProjectButton`：class 含 `btn`、膠囊圓角、Plus Jakarta Sans、secondary 底色無框或 danger-outline 紅框紅字；文字 Range 行框數 = 1；舊版六支皆紅）。
  - **`<input>` 與按鈕同列時，`<input>` 一律 `minWidth: 0`、按鈕 `whiteSpace: nowrap` + `flexShrink: 0`（2026-10-26 fix-batch14 N5）**：`<input>` 有固有寬度（約 20 字元），`flex: 1` 不會讓它小於這個寬度，K4 讓按鈕吃到 `.btn` 基底後，390px 下旁邊的按鈕被擠成「新 / 增」「搜 / 尋」，三個元素並排時按鈕直接被推出卡片（保母公開檔案「服務行政區」右緣超出約 140px）。三個以上元素並排改 `flexWrap: wrap`。表格表頭 `nowrap`。N5 補截圖的四頁：預約頁「返回上頁（取消新增方案）」（fullWidth、無問題）、保母公開檔案設定（頭像 66×96 橢圓、新增鈕斷行、區域列溢出、開關被擠窄，已修）、管理端敏感詞管理（搜尋鈕斷行、表頭逐字斷行，已修）、管理端訂閱方案管理（查詢 / 覆寫鈕，無問題）。迴歸：`ui-layout-contrast.spec.ts` N5 四支。
  - 卡片角落用 `position:absolute` 疊放的按鈕（例如照護記事本條目的「移除」），旁邊欄位靠 `paddingRight` 讓位時，欄位所在的 flex 子項要 `minWidth: 0`、`<input>` 要 `width: '100%'`，否則 input 預設固有寬度撐破欄位、壓進讓出的空間（2026-10-24 驗收附帶觀察：「移除」疊在標題輸入框右上角 1.5px）。
  - 窄卡片內不要再並排「排序鈕欄 + 輸入欄 + 角落按鈕讓位」：照護記事本條目過去三者並排，390px 下內容欄只剩約 130px，長內容被斷成「…17929437438 / 77」（2026-10-26 驗收 B-08 27 / fix-batch13 K8）。改為排序鈕與「移除」放在條目上方一列（`sitter-carenote-item-toolbar`），`<input>` / `<textarea>` `width: '100%'` 吃滿條目寬度（約 211px）。
  - 固定尺寸的圓形頭像 / 圖示放在 flex 列裡一律 `flexShrink: 0`，旁邊文字欄 `flex: 1; minWidth: 0`：保母訂單卡日期換兩行時，頭像過去被壓成 36×48 的橢圓（2026-10-26 驗收 D1 18、21 / fix-batch13 K7）。迴歸：`ui-layout-contrast.spec.ts` K7。2026-12-05 起重建後的訂單卡不再顯示頭像（SD-ORDER §9.2），K7 改量「長飼主名稱換行時狀態徽章仍單行、留在卡片內」；本條通則仍適用其他含頭像的 flex 列（如預約頁保母卡）。
  - 置中標題夾在左右圖示鈕之間（例如預約日曆「2026 年 10 月」）：標題 `whiteSpace: 'nowrap'`、兩側鈕 `flexShrink: 0`。日曆卡在 390px 下約 200px 寬，過去標題斷成「2026年10 / 月」（驗收 B-04 09 / fix-batch13 K8）。迴歸：`ui-layout-contrast.spec.ts` K8 兩支（舊版紅）。
  - 切換鈕的「未選中」狀態不要用 `opacity` 表示：半透明會讓文字與底色一起淡化，`/demo` 管理員主題未選中的切換鈕實際對比度只有 2.84:1。改用白底（`--color-surface-lowest`）+ `--color-primary` 字 + 主色細框，選中的維持 `.btn-primary` 實色漸層，並以 `aria-pressed` 標示目前角色。
  - **頁面容器左右內距統一（2026-10-24，驗收 N17）**：頁面最外層容器一律 `padding: PAGE_PADDING`（`src/components/layout/pageLayout.ts`，`'2rem 1.5rem'`），加上 `<main>` 的 1.5rem，內容左右各內縮 48px（約 294px 寬）。不要為了讓內容變寬而拿掉頁面容器的左右內距：KYC 審核詳情（`1.5rem 0`）與照護記事本管理頁（`1rem 0`）過去這樣做，換頁時左右邊界跳動 24px。需要更寬的區塊（例如 KYC 證件照）改縮小該卡片自身內距。迴歸：`layout.ts` 的 `expectStandardPageInset`（N17 方案設定頁對照、N4 記事本管理頁、`admin-kyc-detail.spec.ts` U1、N17 記事本檢視 / 帳號設定 / 通知中心）。2026-10-25 驗收 A5：飼主記事本檢視（`1rem 0`）、帳號設定與通知中心（`1.5rem 0`）同樣漏改，已改用 `PAGE_PADDING`。同日以量測（全部 mock spec 每張截圖量 `pageContentInset`）確認：已載入狀態仍不是 48px 的有 `/demo`（24，Demo 入口頁置中排版）、`/sitter/gatekeeper`（24，`1rem 0`）、`/preferences`（24），`/sitter/kyc` 左右 48 但上下 0；各頁「載入中 / 錯誤」佔位（`padding: 2rem` 等）為 56 或 72px。這幾項尚未處理（fix-batch12 另外發現）。
  - 迴歸：`e2e/ui-layout-contrast.spec.ts`（`e2e/support/layout.ts` 的 `expectNoHorizontalOverflow` / `expectInside` / `expectNoOverlap` / `contrastOf` / `gradientContrastOf` / `effectiveGradientContrastOf`（把元素與祖先的 opacity 混色算進對比度））。
  - 已知未修（設計系統層，待設計決策）：sitter / client 主題的 `.btn-primary` 漸層亮端與 `--color-on-primary` 對比度不足（sitter `#fff1db` 對 `#ffbf00` 約 1.45:1、client `#edf3ff` 對 `#b3d4ff` 約 1.4:1），影響全站主要按鈕，不在個別頁面修補。


### 2.5 站內導頁（開放重導防護，2026-11-22，NFR-003 SEC-WEB-5）
- 由網址參數（`/login?redirect=`、`/register?redirect=`）或 API 回應決定的導頁目標，一律經 `src/utils/safeRedirect.ts` 的 `getSafeRedirectTarget(raw, fallback)`：須以 `/` 開頭、**第二字元不是 `/` 也不是 `\`**、不含控制字元（U+0000–U+001F、U+007F）與空白，且 `new URL(target, location.origin).origin === location.origin`；任一不符 → 回 `fallback`（該角色首頁）。輸入值以 `URLSearchParams.get` 取得（已解碼一次，`%2F%2Fevil.example` 會變成 `//evil.example` 而被擋），之後不再自行 `decodeURIComponent`。
- 取代現況 `LoginPage.tsx` / `RegisterPage.tsx` 的 `/^\/(?!\/)/`（`/\evil.example` 會通過，瀏覽器把 `\` 視為 `/`，NFR-003 G-9）；全站不得另寫導頁判斷。
- 測試：Vitest `safeRedirect.test.ts` 與 E2E 以 `//evil.example`、`/\evil.example`、`https://evil.example`、`javascript:alert(1)`、`/%09/evil.example`、`%2F%2Fevil.example` 為 `redirect`，登入後 URL 的 origin 仍為站內；合法的 `/sitter/orders?tab=x` 照常導回。
- **API 回應決定的任意站內導頁須再比對已知路由（2026-12-15，SD-NOTIFY §9.2、§13.2 F-5，BR-17）**：目標由 API 回應決定、可能指向任意站內路徑的導頁（目前只有通知點擊，`components/notifications/resolveNotificationLink.ts`），在 `getSafeRedirectTarget` 之後必須再以 React Router `matchRoutes` 比對 `routes.tsx` 的已知路由，最後一個命中節點須帶 `path`（只命中 pathless layout route 不算），不匹配 → fallback（通知為 `/{role}/notifications`）。`/%09/evil.example` 這類通過 `getSafeRedirectTarget` 但不是站內頁的值在此被擋。已知路由來源：`routes.tsx` 把路由表抽成常數 `appRouteElements`，`AppRoutes` 以 `<Routes>{appRouteElements}</Routes>` 渲染，另以 `createRoutesFromElements(appRouteElements)` 轉成 `RouteObject[]`（`getKnownRoutes()` 延遲建立並快取），由頁面傳入 `resolveNotificationLink`，避免該模組反向 import `routes.tsx` 造成循環依賴。測試：Vitest `resolveNotificationLink.test.ts`。

### 2.6 前端頁面資安標頭與 CSP（Firebase Hosting，2026-11-22，NFR-003 SEC-WEB-2、CQ-21 ~ 23）
- **由 `firebase.json` 的 `hosting.headers` 下發**（Spring 只管 API 回應，SD-GLOBAL-SPEC §3.5）。套用前端所有路徑（首頁、SPA 深層路徑、`/assets/*.js`、`/sw.js`、manifest）：

| 標頭 | 值 |
|------|----|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; font-src 'self'; img-src 'self' data: blob: https://storage.googleapis.com https://*.googleusercontent.com; media-src 'self' blob: https://storage.googleapis.com; connect-src 'self' https://storage.googleapis.com https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; worker-src 'self'; manifest-src 'self'` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `DENY` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

- **CSP 相依的前端約束**：`script-src` 不允許 `'unsafe-inline'` / `'unsafe-eval'`，故 `index.html` 不得有 inline script、不得用 `eval` / `new Function`；PWA 註冊維持 `injectRegister: false` + 程式內 `virtual:pwa-register`（不注入 inline script）。`style-src` 保留 `'unsafe-inline'` 以容許 React `style` 屬性。`connect-src` 含 `storage.googleapis.com` 供照護日誌直傳 PUT（SD-FULFILL §4.4）。`Permissions-Policy camera=()` 只封鎖 `getUserMedia`，不影響 `<input type="file" accept="image/*" capture>` 叫起系統相機（推測，實作時以 iOS Safari / Android Chrome 實測確認）。
- **字型自行託管**（CQ-21）：移除 `src/styles/global.css` 第 1 行對 `fonts.googleapis.com` 的 `@import`；Plus Jakarta Sans（400 / 600 / 700）、Manrope（400 / 500 / 600）的 woff2 放 `frontend/public/fonts/`，以 `@font-face`（`font-display: swap`）宣告；§6.3 字體規範不變。
- **`/api/**` 不疊加前端標頭**：經 rewrite 的 API 回應只能帶 Spring 那組。Firebase 的 `headers` 是否套到 rewrite 回應未查證（推測會）；先以 preview channel 部署後 `curl -sI https://{site}/api/sitters/{id}/plans` 確認，若被套用則以 Firebase glob 排除 `/api/**`（可行寫法於 preview channel 驗證後寫回本節；Firebase 的 `regex` 為 RE2，不支援負向前瞻）。
- **上線方式**（CQ-22）：先以 `Content-Security-Policy-Report-Only` 部署 7 天（E2E 監聽違規），**Report-Only 期必須在正式上線日前結束並改為強制**；不建 report 收集端點。
- **驗收**：(1) CI：Vitest `firebaseHeaders.test.ts` 解析根目錄 `firebase.json`，缺任一標頭、CSP 含 `'unsafe-inline'` / `'unsafe-eval'` 於 `script-src`、缺 `frame-ancestors 'none'` / `object-src 'none'` / `base-uri 'self'` 即失敗；(2) E2E 黃金路徑（登入、預約、上傳憑證、看日誌媒體、Google 登入、WebAuthn）以 `page.on('console')` 與注入的 `securitypolicyviolation` 監聽器計數，違規數 = 0；(3) MAN：`curl -sI` 首頁、任一深層路徑、`/assets/*.js` 皆帶上表標頭。
- **使用者內容**（SEC-WEB-6、SEC-FILE-5）：禁止 `dangerouslySetInnerHTML` / `innerHTML` 呈現使用者內容（ESLint `react/no-danger` = error）；憑證與媒體只以後端提供的簽名網址放進 `img` / `video`，使用者輸入的網址不做成可點擊連結、不放入 `src`。

### 2.7 照片上傳前重新編碼（移除 EXIF，2026-11-22，NFR-003 SEC-FILE-5.3、CQ-19）
- **所有照片上傳**（付款 / 退款憑證、照護日誌照片、KYC、保母 / 毛孩頭像、照護媒體）上傳前一律在前端以 canvas 重繪後輸出新檔，藉此移除 EXIF（含 GPS）。共用純函式 `src/utils/imageReencode.ts`：先以 `createImageBitmap(file, { imageOrientation: 'from-image' })` 套用 EXIF 方向（否則重繪後直拍照片會轉 90 度），再 `canvas.toBlob`。
- **輸出格式**：模組 SD 有指定者依模組（SD-FULFILL §9.3 日誌照片：長邊 2048 px、WebP、品質 0.9 → 0.5；**保母頭像**（SD-SUPPLY §9.2，使用者 2026-12-07 決定，2026-12-10 回寫）：不論原檔 JPEG / PNG 一律輸出 **JPEG 品質 0.9、長邊 ≤ 1024 px**，透明區域以白底填滿後再編碼，下一句「維持原格式」對頭像不適用）；未指定者維持原格式（JPEG / WebP 品質 0.92，PNG 無損重繪，避免轉帳截圖文字被有損壓縮糊掉）。重新編碼後超過模組上限 → 顯示該模組的「檔案過大」文案，不送出。
- **長邊上限**（2026-12-05）：所有照片重繪時長邊一律 ≤ 4096 px、維持比例、不放大（iOS Safari canvas 面積上限約 16.7M px，24MP 原圖直接重繪會空白或失敗）；模組指定較小者取 min(指定, 4096)，日誌照片維持 2048。
- 需要宣告雜湊或大小的流程（照護日誌 F16 的 `sha256` / `sizeBytes`）一律以**重新編碼後**的 bytes 計算。後端不解析 EXIF；影片 metadata MVP 不處理。
- 測試：Vitest 以帶 GPS EXIF 的測試圖驗證輸出檔不含 `Exif` APP1 區段、方向已套用。

### 2.8 密碼規則即時提示（2026-11-22，NFR-003 SEC-AUTH-11、CQ-39）
- 註冊、重設密碼、改密碼三處共用 `src/utils/passwordRules.ts` 與元件 `PasswordRuleHint`：長度 8–64 個字元（以 code point 計，`[...pwd].length`）且 UTF-8 ≤ 72 bytes（`new TextEncoder().encode(pwd).length`），與後端同一規則；不強制字元類型。
- 輸入時即時顯示兩條規則的達成狀態：`auth-password-rule-length`「8–64 個字元」、`auth-password-rule-bytes`「長度上限以位元組計（全中文約 24 字）」；未達成時送出鈕停用。後端回 400 `VALIDATION_FAILED`（`field=password`，payload `minLength` / `maxLength` / `maxBytes`）時以同一元件標示，不顯示後端原始訊息。

### 2.9 輸入上限與格式錯誤（不截斷，2026-12-05 使用者決定）
- **不截斷輸入**：文字欄位一律不在 `onChange` 截斷，也不用 `maxLength`。輸入超過上限（strip 後 code point 數，SD-GLOBAL-SPEC §2.7）或格式不符時，**欄位下方立即**顯示欄位錯誤（`.field-error`、`role="alert"`），同時停用該表單的送出鈕，不送出任何請求。字數計數器同樣以 strip 後長度計。
- **必填留空**：依各 TS 列：有的直接停用送出（例如婉拒原因，TS-027 QR-02），協商頁拒絕原因（MQ-17）、款項爭議說明（PD-16）為留空即在欄位下方顯示必填錯誤並停用送出（使用者 2026-12-05 決定 C）。
- **共用實作**：`components/orders/common.tsx` 的 `CountedTextArea` 不截斷，超過 `max` 時顯示 `overLimitMessage`（預設「最多 {max} 字」），另可由呼叫方傳 `error` 顯示自訂欄位錯誤；呼叫方以 `utils/text.ts` 的 `isWithinLimit` / `isValidRequiredText` 停用送出。照護日誌照片 / 影片在**選檔當下**即做格式、大小、時長、額度檢查，不合格立即顯示錯誤並停用上傳（TS-022 CL-40、CL-60c）。
- **適用（2026-12-05 起）**：協商頁拒絕原因（MQ-17）、檢核項名稱 1–50 字與 20 項上限（K-25、K-31）、報價調整原因（QM-06）、報價總額下限（Q-51）、款項爭議說明（PD-16）、婉拒 / 付款前取消原因「原因最多 200 字」（QR-02）、撤回原因「最多 200 字」（WD-09）、行程名稱 20 字（V-85）、照護日誌媒體（CL-40、CL-60c）。
- **例外**：PRD / TS 明定以 code point 截斷的欄位（照護日誌文字 1000 字 TS-022 CL-05、媒體說明 100 字）維持截斷，待 TS 調整後再改。

### 2.10 長文字收合 Text Clamp（2026-12-10，PRD-018 BR-12 / AC-2.7、SD-SUPPLY §9.4）
- **適用**：唯讀顯示的長文字（第一個使用者：預約頁保母自介 `public-booking-sitter-bio`）；輸入欄位不適用。
- **共用元件**：`components/ui/ClampedText`，props `text`、`lines`（預設 **5**）、`testid`；模組不得自訂其他收合行數，除非該模組 SD 明載理由。
- **收合行數**：以目前寬度的實際渲染行數計，含 `\n` 換行與自動折行；文字容器 `white-space: pre-wrap`、`overflow-wrap: anywhere`。
- **量測**：套 `-webkit-line-clamp: {lines}` 後量測 `scrollHeight > clientHeight + 1` 才顯示切換；以 `ResizeObserver` 於寬度變化時重算。**恰好 `lines` 行或更少 → 不顯示切換**。
- **切換鈕**：testid `{testid}-toggle`；收合時文案「顯示更多」、展開時「隱藏內容」；`aria-expanded` 與狀態同步。
- **測試分工**：Vitest（jsdom 無版面計算，`scrollHeight` / `clientHeight` 恆為 0）以 stub 兩值驗「溢出 → 顯示切換、未溢出 → 不顯示」、`aria-expanded` 與兩段文案；實際行數只在真瀏覽器 E2E 驗（例 TS-018 PM-08 / PM-09），測試文字每行須短於最窄 viewport 一行寬，避免自動折行使行數漂移。

### 2.11 錯誤碼文案的歸屬（2026-12-10，SD-TRUST §9.2、SD-SUPPLY §9.5）
- **模組錯誤碼**（各 PRD §7 例外表、各模組 SD §6 錯誤碼總表定義的碼，例 `KYC_FILE_TOO_LARGE`、`PROFILE_FORBIDDEN_KEYWORD`）的畫面文案與顯示位置，**由各模組 SD §9 定案**（例：SD-TRUST §9.2、SD-SUPPLY §9.5、SD-ORDER §9.1 / §9.2 依 PRD 文案）；PRD §7「使用者看到」欄為建議文案，模組 SD 定案後以 SD 為準。
- **本文件只放共通碼的共通行為**：例 401 `UNAUTHENTICATED`（§2.1 換發 / 導向登入）、429 `RATE_LIMITED`（依 `Retry-After`）、`ORDER_BUSY` / `IDEMPOTENCY_IN_PROGRESS` 的自動重試規則（SD-ORDER §9.2）、輸入上限錯誤（§2.9）。同一共通碼在不同頁面的文案差異（例 `NOT_FOUND`「找不到此保母」/「找不到保母資料」）仍由各模組 SD §9 定。
- 本文件不維護全站錯誤碼對照表；PRD 提及「SD-FRONTEND-SPEC 錯誤碼對照表」者，一律改讀對應模組 SD §9。

### 2.12 角色前綴路由守衛（2026-12-15，PRD-014 BR-25；規格出處 SD-NOTIFY §9.4、§13.2 F-2）

雙角色帳號以目前角色開啟另一角色前綴的網址（Email 深連結、書籤、分享、手動輸入一律相同）時，先詢問是否切換，不直接被 `RequireRole` 導走。

| 項目 | 規則 |
|------|------|
| 實作 | `components/auth/RoleRouteGuard.tsx`（畫面與切換動作）+ `components/auth/roleRouteGuardLogic.ts`（純函式 `needsRoleCheck`、`decideRoleRoute`，供 Vitest 共用）；路由角色判定 `components/notifications/notificationRoutes.ts` 的 `roleOfPrefixedPath` |
| 掛載位置 | `routes.tsx` 中 `RequireAuth` > `App` > `RoleRouteGuard`（pathless layout route）> 各 `RequireRole`；即所有登入後路由都經過守衛、所有 `RequireRole` 都在守衛之內 |
| 適用範圍 | 依 pathname 只判定 `/owner/*`（路由角色 OWNER，前端角色 `client`）與 `/sitter/*`（SITTER）。無角色前綴的路由（`/orders/...`、`/pets`、`/preferences`、`/demo`、`/care-notes/...`、`/visit-reports/...` 等）不判定、不提示（AC-2.5 情境 4、SD-NOTIFY CQ-11）。公開別名 `/sitter/:sitterId/profile` 與 `/booking/*` 在 `RequireAuth` 外，不經過守衛（SD-NOTIFY CQ-8） |
| 判定 | 路由角色 = 目前角色 → 放行；目前角色 ADMIN → 放行（不提示、不呼叫 NA4，交給 `RequireRole`）；否則讀 NA4 `otherRoleAvailable`（與底部導覽徽章同一個 React Query key，去重）：載入中 → 顯示 `role-switch-guard-loading`「載入中…」，不渲染目標頁；NA4 失敗或 `false` → 放行，交給 `RequireRole`（現況導 `/demo`）；`true` → 顯示對話框 |
| NA4 不重試 | `useUnreadCountQuery` 設 `retry: false`，NA4 失敗時守衛立即放行，不因全域 5xx 重試（1 + 2 + 4 秒）卡在載入中約 7 秒；徽章靠下一輪 60 秒輪詢補回（SD-NOTIFY §9.3） |
| 對話框 | `role-switch-prompt`（`role="dialog"`）；文字 `role-switch-prompt-message`「此頁面屬於{飼主 / 保母}身分，是否切換？」；`role-switch-prompt-btn-confirm`「切換」→ `RoleContext.setRole`（manual 模式 `POST /api/auth/switch-role`，與 `/demo` 角色切換同一套）成功後以原 URL（含 search、hash）`replace` 導向；切換中兩鈕停用、確認鈕顯示「切換中…」 |
| 切換失敗 | 視同取消：`replace` 導向 `/{目前角色}/notifications`，以 location state 帶錯誤訊息，守衛在頁面上方顯示 `role-switch-error`（`RoleSwitchError` 的訊息，其他錯誤為「切換身分失敗，請稍後再試」） |
| 取消 | `role-switch-prompt-btn-cancel`「取消」→ 不切換、`replace` 導向 `/{目前角色}/notifications` |
| 不做 | 不判定來源；不自動切換（baseline §1.1）；不觸發動態建立 profile（只在 `otherRoleAvailable = true` 時提示）；不呼叫 NA5（不標已讀，BR-14） |
| 測試 | Vitest `components/auth/roleRouteGuard.test.tsx`（判定表：同角色、異角色有 profile、異角色無 profile、ADMIN、無前綴、NA4 載入中 / 失敗、確認、取消、切換失敗）；E2E 見 TS-014 |

### 2.13 登入後預設頁與 2026-12-24 新增路由（PRD-019 / 010 / 020 / 029 核准回寫）

| 項目 | 規則 |
|------|------|
| 登入後預設頁 | 登入成功（含 WebAuthn）後，有合法 `redirect`（§2.5 `getSafeRedirectTarget`）時導向該目標；否則依 §2.1 解出的角色：**ADMIN → `/admin/tasks`**（PRD-020 §4.1、BR-3、CQ-14）；OWNER / SITTER 維持現況 `/` → `/demo`（底部導覽其餘項目定義後再改，§3 `BottomNav`） |
| `/` 對已登入 ADMIN | `Navigate` `replace` 至 `/admin/tasks`（不經 `/demo`） |
| `/admin/*` 導覽 | ADMIN 角色才渲染（SD-ORDER §9.1 `admin-nav-*`）；ADMIN 不渲染 `BottomNav`（§3 既有規則）。OWNER / SITTER 直接開任一 `/admin/*` 一律由 `RequireRole` 導回該角色首頁（現況 `/demo`），無「無權限」頁（SD-ORDER §12 CQ-53，使用者決定 2026-12-24） |
| §2.12 角色前綴守衛 | 新增的 `/owner/sitters`、`/owner/referrals/:referralId` 屬 `/owner/*`，自動套用守衛（雙角色帳號以 SITTER 開啟時先出現切換提示）；`/admin/*` 不判定（目前角色 ADMIN 放行） |

新增 / 變更路由（頁面規格以「規格出處」SD 為準；標「待設計」者該 SD 尚未完成細部設計，路由與轉址先在此登記）：

| 路由 | 角色 | 說明 | 規格出處 |
|------|------|------|---------|
| `/admin/tasks` | ADMIN | ADMIN 登入後預設頁；「待處理 / 已處理」兩分頁 | SD-ORDER §9.1（PRD-020） |
| `/admin/orders/:orderId` | ADMIN | 訂單唯讀、O16 作廢、O15 / O17 調解 | SD-ORDER §9.1（PRD-020） |
| `/admin/sitters` | ADMIN | 保母管理清單與內部信用指標（新）。**過渡**（使用者決定 2026-12-24，SD-ORDER CQ-57、跨 SD Z3）：P29-6 上線前，SD-ORDER M35 前端上線時先登記 `/admin/sitters` → `Navigate replace` 至 `/admin/trust-scores`（避免 `admin-nav-sitters` 落空白頁，`routes.tsx` 無 catch-all）；P29-6 上線時反轉為下一列 | SD-TRUST §2.6 P29-6（PRD-029，待設計）；SD-ORDER §8.4.2 M35 |
| `/admin/trust-scores` | ADMIN | P29-6 上線前為現行頁面（`/admin/sitters` 過渡轉址的目標）；P29-6 上線同一次部署改為 `Navigate` `replace` 至 `/admin/sitters`（PRD-029 §4.1） | SD-TRUST §2.6 P29-6 |
| `/admin/subscription`（支援 `?sitterId=`） | ADMIN | 訂閱人工開通；無參數時以 Email 搜尋選保母 | SD-BILLING（PRD-012 主流程 D.1，PRD-012 仍 Draft，待核准後設計） |
| `/owner/sitters` | OWNER | 飼主「保母」分頁（保母清單，新）。入口：PRD-019 §4.4 為底部導覽「保母」`nav-bottom-sitters`，但 §3 `BottomNav` 其餘 4 項仍待定 → 定義前暫放 `/demo` 的 `btn-go-owner-sitters`（比照 `btn-go-preferences`，跨 SD Z8） | SD-SUPPLY §2.6 F-6（PRD-019，待設計） |
| `/owner/favorites` | OWNER | 舊路由；建議 `Navigate` `replace` 至 `/owner/sitters`，**去留以 SD-SUPPLY 下一輪決定為準**（本列只登記） | SD-SUPPLY §2.6 F-6 |
| `/owner/referrals/:referralId` | OWNER | 唯讀轉介明細（新；轉介站內通知連結目標，SD-NOTIFY §13.10 N-1 需 `matchRoutes` 找得到，§2.5；必須與 N-1 同一次發布或更早出現在 `routes.tsx`，跨 SD Z8） | SD-TRUST §2.6 P10-5（PRD-010 BR-24，待設計） |
| `/sitter/referral/:ownerId`（現行，`routes.tsx:207`） | SITTER | 婉拒後轉介頁，路徑帶飼主 id；建議 P10-4 改為 `/sitter/orders/:orderId/referral`、舊路由轉址 `/sitter/orders`（待 SD-TRUST 下一輪確認）。P10-0 後不帶 `?orderId=` 進入（例：`/demo` 入口）會得到候選 403、送出 400 | SD-TRUST §2.6 P10-8、§2.6.1 |

## 3. 目錄與元件架構

```text
frontend/
├── e2e/                         # Playwright 測試腳本 (與 UI 綁定)
├── src/
│   ├── api/
│   │   └── axiosClient.ts       # 實作 401 Queue 與 Refresh 邏輯
│   ├── components/
│   │   ├── auth/                # RequireAuth, RequireRole, RoleRouteGuard + roleRouteGuardLogic（BR-25 守衛，§2.12）
│   │   ├── layout/              # AppShell（footer 槽放 BottomNav）, AppHeader（無通知鈴鐺）, BottomNav, PublicPageShell
│   │   ├── notifications/       # NotificationBadge, notificationRoutes, resolveNotificationLink（§2.5）
│   │   ├── modals/              # BottomSheet (共用骨架), PetFormModal 等
│   │   └── ui/                  # Button, Card, StatusBadge (Design System 元件)
│   ├── contexts/
│   │   ├── RoleContext.tsx      # 管理 currentRole UI 狀態與 data-theme
│   │   └── AuthContext.tsx      # 管理登入狀態
│   ├── pages/
│   │   ├── sitter/              # 保母專屬畫面
│   │   ├── client/              # 飼主專屬畫面
│   │   └── shared/              # 共用畫面 (PetProfile, Booking Wizard, NotificationGroupsPage, NotificationDetailPage, PreferencesPage)
│   ├── hooks/                   # React Query custom hooks (如 useOrders, usePets, useNotifications)
│   └── routes.tsx               # 路由表常數 appRouteElements；另以 createRoutesFromElements 產生已知路由供 matchRoutes（§2.5）
```

- **通知鈴鐺已移除（2026-12-15，SD-NOTIFY §9.1）**：`AppHeader` 不再有鈴鐺與下拉（舊 `{role}-header-bell*`），舊平鋪 `NotificationsPage` 與 `{role}-notifications-*` testid 一併移除；通知入口改為底部導覽「通知」與通知中心兩層頁（`NotificationGroupsPage` 第一層、`NotificationDetailPage` 第二層，路由 `/sitter/notifications[/:subjectKey]`、`/owner/notifications[/:subjectKey]`，規格見 SD-NOTIFY §9）。

**全站底部導覽 `BottomNav`（2026-11-22 使用者決定，SD-FULFILL CQ-12；2026-12-15 依 SD-NOTIFY CQ-6 部分實作）**：BR §2.1 / §2.2 定義保母五項（行程、訂單、收款、通知、我的）、飼主五項（行程、訂單、保母、通知、我的）。

| 項目 | 現況（`components/layout/BottomNav.tsx`） |
|------|-----------------------------------------|
| 掛載 | `App.tsx` 把 `BottomNav` 放進 `AppShell` 的 `footer` 槽，掛在所有登入後頁面（殼底部固定，不隨內容捲動）；`PublicPageShell`（`/booking/*`）只在有 session 時掛 |
| 項目 | **只有「通知」一項**（SD-NOTIFY CQ-6 退路）：`nav-bottom-notifications`，`NavLink` 連 `/{目前角色}/notifications`（`client` → `/owner/notifications`），作用中時文字為 `--color-primary`；徽章 `nav-bottom-notifications-badge` 為目前角色未讀數（NA4，0 不渲染、≥ 100 顯示「99+」，SD-NOTIFY §9.3） |
| ADMIN | 不渲染整條導覽、不呼叫 NA4 |
| 其餘 4 項 | **待定**：行程、訂單、收款 / 保母、我的的路由對應與 testid（`nav-bottom-{item}`）尚未定義，定義後再實作。「我的」頁未定義前，通知偏好與帳號設定入口暫放 `/demo`（`btn-go-preferences`、`btn-go-account-settings`）、角色切換入口暫為 `/demo` 的 `btn-role-switch-sitter` / `btn-role-toggle`（SD-NOTIFY §9.1、§9.3） |

---

## 4. E2E 測試與 data-testid 命名規範

為了確保 Playwright 測試腳本的強健性與可讀性，所有具備互動邏輯的 UI 元素，皆須掛載 `data-testid`。

**命名格式：`[role]-[screen]-[element/action]`**

| 類別 | 範例 | 說明 |
|:---|:---|:---|
| Tab 切換 | `data-testid="sitter-orders-tab-evaluating"` | 保母端訂單管理，點擊「評估中」分頁 |
| 互動按鈕 | `data-testid="sitter-order-eval-btn-confirm"` | 保母端報價頁面，點擊「確認發送報價」|
| 表單輸入 | `data-testid="sitter-order-eval-input-add-fee"` | 保母端報價頁面，輸入加價金額 |
| 列表卡片 | `data-testid="sitter-order-card-{orderId}"` | 列表中的個別訂單卡片 (動態 ID) |
| 共用模態框 | `data-testid="modal-plan-selection-overlay"` | 點擊外部關閉方案選擇 Modal |
| 全域元件 | `data-testid="btn-role-toggle"` | 右上角角色切換按鈕 |

**不加角色前綴的登記例外（2026-12-15，SD-NOTIFY §9.1、§13.2 F-3）**：兩種角色共用同一元件或屬全站元件者不加 `[role]-` 前綴，PRD-014 AC 已指定的名稱照用。

| 類別 | testid | 出處 |
|------|--------|------|
| 全域元件：底部導覽 | `nav-bottom-*`（現有 `nav-bottom-notifications`、`nav-bottom-notifications-badge`） | §3 BottomNav、SD-NOTIFY §9.3 |
| 跨角色共用頁：通知中心 | `notification-*`（`notification-groups-*`、`notification-group-{key}-*`、`notification-detail-*`、`notification-item-{id}-*`） | SD-NOTIFY §9.1 |
| 跨角色共用頁：通知偏好 | `preferences-*` | SD-NOTIFY §9.1 |
| 全域元件：角色前綴路由守衛 | `role-switch-prompt`、`role-switch-prompt-*`、`role-switch-guard-loading`、`role-switch-error` | §2.12 |
| 全域元件：角色切換入口未讀圓點 | `btn-role-toggle-unread-dot` | SD-NOTIFY §9.3 |
| 跨角色共用元件：付款區塊（2026-12-28 補登） | `payment-block-{paymentId}` 與其內 `payment-*`（含 `payment-amount`、`payment-status`、`payment-due-at`、`payment-account-snapshot`、`payment-action-error`、`payment-refund-dispute-link`、`payment-refund-account-hint`）；同一區塊內其他既有 testid 一併登記（既有漏登，2026-12-28 補，審查第 6 輪 R6-5）：`submission-history`、`submission-history-item-{submissionId}`、`submission-history-image-{submissionId}`、`proof-disclaimer-checkbox`、`proof-last5-input`、`proof-file-input`、`proof-submit-btn`、`btn-verify-payment`、`btn-reject-payment`、`reject-reason-input`、`reject-submit-btn`、`reject-overdue-dialog`（及 `-btn-confirm` / `-btn-cancel`）、`btn-admin-void`、`admin-void-input-reason`、`admin-void-btn-confirm` | SD-ORDER §9.3；PRD-007 §9 |

**開發紀律**：在開發或修改 Component UI 的同時，必須同步檢視並維護對應的 `e2e/` 腳本，避免因 UI 重構導致測試大面積損壞。

### 4.0 證據出口（`e2e/support/evidence.ts`）的回傳值（2026-10-26，fix-batch14 N4）

`step(label, page, fn)` 的 `fn` 若回傳非 `undefined` 的值（量到的對比度、computed style、`boundingBox` 等），在該步驟截圖之後以 `NN-<label>-回傳值.json`（manifest `kind: "data"`）附進報告，遮蔽規則與 `apiStep()` 相同（`token|password|secret|authorization` key 的非空值 → `***`、null 保留、字串內 JWT 遮蔽）；回傳值本身原樣交還呼叫方。回傳 Locator / Page 等類別實例或無法轉成 JSON 時不附 JSON，改附一個 `.txt` 說明並在 manifest 記 `note.unserializable`。過去 `step()` 丟掉回傳值，`ui-layout-contrast` K9 / K10 的 `return { ratio }` 從未進報告（驗收 20261026-1517 N4）。選擇改 `step()` 而不是把這些測試改用 `apiStep()`：量測都依賴頁面狀態，需要 `step()` 的截圖與失敗截圖；`apiStep()` 沒有截圖。K4 / K6 / K9 / K10 / L2 的量測步驟一律回傳整組量測值（`ContrastResult` 含 color / backgroundColor / backgroundImage / ratio；按鈕外觀含 class / 字型 / 圓角 / 框線）。自我測試：`e2e/evidence-step-result.spec.ts`。`npm run e2e:lint` 規則不需調整（仍禁止 journey 直接 `testInfo.attach` / `test.step`）。

**附件名稱的 bytes 上限（2027-01-01，e2e-cycle 20270101-0929 F1 / F2）**：`record()` 落地的 `evidence/NN-<label>.<ext>` 檔名規則不變（label 非法字元換 `_`、截 80 個 UTF-16 code unit，最多約 248 bytes）；但 `info.attach()` 的名稱過去帶全文 label，Playwright 複製到 `attachments/` 的檔名 = `sanitizeForFilePath(name)` + `-` + sha1 40 碼 + 副檔名，sanitize 不截斷、中文一字 3 bytes，超過 255 bytes（ext4 / APFS 單一檔名上限）就 `ENAMETOOLONG`，該步驟證據沒進 manifest、後續步驟不跑（TS-020 AR-24 回傳值 260 bytes、AR-26 291 bytes）。現在 attach 名稱以 `truncateUtf8(name, ATTACH_NAME_MAX_BYTES = 200)` 依 UTF-8 bytes 截斷（逐 code point、不切壞 surrogate pair、結尾 `…`），`attachments/` 檔名最多 246 bytes；涵蓋 `FAIL-`、`-回傳值`、對話框與 idx ≥ 100。manifest 的 `label` 仍是全文，驗收 agent 只讀 manifest，比對不受影響；只有 HTML report 中超過 200 bytes 的附件顯示名稱以 `…` 結尾。不改成縮短 label：長 label 來自 TS 步驟原文，逐支改只會等下一支新 label 再撞。`step()` 失敗時的 FAIL 截圖若本身失敗，仍不蓋掉原錯誤，但改 `console.warn` 留痕（過去整個吞掉，FAIL 截圖遺失無跡可查）。自我測試：`e2e/evidence-attach-name.spec.ts`（300 bytes 中文 label 走 apiStep / step 含回傳值 / FAIL 路徑，斷言 `attachments/` 檔名 ≤ 255 bytes、manifest label 全文）。

### 4.1 mock E2E 的隔離規範（2026-10，驗收 N9 / backlog 第 6 批）

CI 的 mock spec 是對**正式站**跑的（`BASE_URL` = Firebase Hosting，`/api/**` 轉 Cloud Run）。漏 mock 的 API 過去會帶假 token 打到正式後端：401 → `/api/auth/refresh` 401/400 → token 被清 → 截圖停在錯誤畫面，斷言卻只看 URL 所以照樣綠（驗收 R1/R3），每次 CI 還在正式站製造假 401/400 噪音。規範：

- 以假 token 進站的 mock spec 一律用 `e2e/support/mockSession.ts` 的 `mockDemoSession(page, role)`；要自己控制登入流程（例如從匿名開始數 login 次數）的用 `mockSessionApis(page)`。
- 兩者都會在 **context 層**註冊 `/api/` catch-all：沒被任何 `page.route` 接手的請求一律回 **501 `E2E_UNMOCKED_API`** 並記錄，不會送到任何後端（`page.route` 永遠優先於 `context.route`，與註冊順序無關）。`/api/auth/refresh` 也攔下回 401 `E2E_MOCK_REFRESH` 並記錄；要測 refresh 行為的 spec 自行 `page.route` 覆蓋。（2026-11-22：access token 改只放記憶體後，每次載入都要換發，`mockDemoSession` 改為讓 refresh 回 200 假 access token，見 §2.1.1 E2E 第 (3) 點；本規則只留給 `mockSessionApis` 匿名模式。）
- spec 必須 `test.afterEach(({ page }) => assertNoUnmockedApi(page))`，有任何漏 mock 或走到 refresh 就紅。`npm run e2e:lint` 會擋「用了 mockDemoSession / mockSessionApis 卻沒呼叫 assertNoUnmockedApi」的 spec。
- 導頁後的落地頁也要 mock（例如 `mockOrderDetail()`、`mockOrderList()`（`frontend/e2e/support/mockApi.ts`）），並在截圖前斷言業務內容（如 `order-status-badge`）已渲染，不能只斷言 URL。
- 尚未改用 mockSession 的舊 spec（不在上述機制內）見 `.e2e-runs/20261024-backlog/fix-batch6.md`「另外發現」。
- **證據 JSON 的遮蔽（`e2e/support/evidence.ts` 的 `apiStep`，2026-10-25 驗收 A6）**：key 符合 `token|password|secret|authorization` 的值遞迴遮成 `"***"`，但 `null` / `undefined` / 空字串原樣保留，讓「token 已清成 null」看得出來（過去整個 `tokens` 物件被遮成 `"***"`）；巢狀物件 / 陣列裡每個非空葉值都遮，不會因為內層 key 不敏感而漏出。key 不敏感的字串中夾帶 JWT 形狀（`eyJ….….…`）的片段也遮成 `eyJ***`（例如 `authHeaders: ['Bearer eyJ…']`）；mock 的假 token 不是 JWT 形狀，保留可讀。
- **錯誤訊息與證據的敏感標頭遮蔽（2026-12-17，e2e-cycle 20261217 安全警示）**：Playwright `APIRequestContext` 逾時 / 失敗的錯誤訊息 call log 會逐行列出送出的標頭（`- X-Internal-Secret: <值>`、`- Authorization: Bearer <JWT>`），曾原文寫進 `results.json`、HTML report、`error-context.md` 與 apiStep 的 FAIL json。規則集中在 `e2e/support/redact.ts`：依標頭名稱（`X-Internal-Secret` / `Authorization` / `Proxy-Authorization` / `Cookie` / `Set-Cookie`）遮值，只認兩種格式：call log 標頭行（行首 `- Name: value`，行首含 JSON 字串裡跳脫的 `\n`，值到行尾 / 引號 / 反斜線為止）與 JSON 標頭鍵（`"Name": "value"`）；一般文字中的「Cookie: …」「authorization=…」（例如通知內文）不遮，自檢含反例（2026-12-18 acceptance O5），並把環境變數 `INTERNAL_CRON_SECRET` 的實際值出現處一律遮成 `***`。套用點：`step()` / `apiStep()` 失敗時錯誤離開步驟前就地遮蔽 message / stack（Playwright 之後序列化進報告的就是遮過的版本）、`record()` 落地的所有文字 / JSON 證據、`journeys/helpers.ts` 的 `send()`、`sendWithInfraRetry()` 與直接帶內部標頭的 inspect 類 GET（`withRedactedErrors`）。自檢：`scripts/check-e2e-redact.mjs`（`npm run e2e:lint` 的一部分）。已知限制：`trace: 'on'` 的 `trace.zip` 網路紀錄仍含完整請求標頭（Playwright 無遮蔽選項），CI 的 Playwright report / trace artifact 必須視同含 secret。

---

## 5. 開發分階路線 (Implementation Roadmap)

本專案採分階段漸進交付，各階段均須通過對應的 E2E 測試驗證：

- **Phase 0: 基礎建設**：完成 Vite 專案初始化、CSS Theme 配置、Axios 併發鎖、PWA Service Worker 避坑設定。
- **Phase 1: 保母核心 P0**：完成訂單管理 (SitterOrders) 與評估報價 (OrderEvalView)。
- **Phase 2: 飼主核心 P0**：完成訂單追蹤 (ClientOrders) 與預約精靈 (PublicBookingPage 3-Step Wizard)。
- **Phase 3: 保母功能 P1**：完成首頁 (Dashboard)、任務面板 (ActiveService) 與設定頁。
- **Phase 4: 飼主功能 P1**：完成首頁、名單管理與共用毛孩護照。
- **Phase 5: 邊緣功能 P2**：完成通知系統與收款明細。
- **ADMIN 後台（PRD-020 BR-1、CQ-9，2026-12-24）**：在本 PWA 內以 `/admin/*` 路由提供，桌機優先、不要求手機版版面（例外於 §2.4 的 390px 殼規則：`/admin/*` 版面以桌機寬度設計，行動版只需不破版）；不另建 SPA、不用 Retool。導覽與頁面規格見 SD-ORDER §9.1（導覽、待辦、訂單唯讀）、SD-TRUST（實名認證、保母管理）、SD-SUPPLY（敏感詞）、SD-BILLING（訂閱開通）；登入後預設頁見 §2.13。

---

## 6. UI/UX 設計系統與核心原則 (Design System)

本專案遵循 Stitch 所定義之 **"The Intuitive Concierge" (直覺管家)** 設計風格，強調高品質、社論感 (Editorial) 的 PWA 體驗。

### 6.1 創意指針 (Creative North Star)
介面不應像一個冰冷的工具庫，而應像一份精緻的個性化服務誌。透過**大面積留白**、**非對稱佈局**與**層次化深度模型**，營造呼吸感與信任感。

### 6.2 核心設計規範 (The Golden Rules)
1.  **無框線原則 (The No-Line Rule)**：
    *   嚴禁使用 1px 實線邊框進行區塊分割。
    *   改用背景色偏移 (Background Shifts) 來界定範圍，例如：在 `surface` 背景上疊加 `surface-container-low` 區塊。
2.  **層次堆疊模型 (Layered Depth)**：
    *   將 UI 視為一系列實體分層。底層為 `#f6f7f5`，互動卡片為純白。
    *   **環境光發光 (Ambient Glow)**：不使用重陰影，改用極淡的擴散發光 (`0 8px 24px rgba(45, 47, 46, 0.04)`)。
3.  **玻璃擬態與漸層 (Glass & Gradient)**：
    *   **Signature CTA**: 必須使用 45 度線性漸層，從 `primary` 渡至 `primary-container`。
    *   **浮動面板**: 導航欄與 Bottom Sheets 應具備 `backdrop-blur: 12px` 玻璃效果。
4.  **非對稱美學 (Asymmetry)**：
    *   標題與功能按鈕應保持顯著的水平 gap，避免對稱排版帶來的廉價感。

### 6.3 字體規範 (Typography)
*   **Display & Headlines**: `Plus Jakarta Sans` - 用於品牌時刻與大標題，展現權威與親和力。
*   **Body & Labels**: `Manrope` - 高功能性無襯線字體，優化長時間閱讀保母日誌的清晰度。
*   **字型來源**（2026-11-22，NFR-003 CQ-21）：自行託管於 `frontend/public/fonts/`，不從 Google Fonts 載入（§2.6）。

### 6.4 狀態顯示文字（中文對照表，2026-10）
畫面上任何狀態碼都不得直接顯示英文，一律經由 `src/components/ui/statusLabels.ts` 轉換；新增狀態碼時只改這個檔案。查無對照時顯示「未知狀態」。訂單徽章元件 `StatusBadge`（`data-testid="order-status-badge"`、`data-status=<狀態碼>`）只負責顏色。子流程徽章 `StatusChip` 輸出 `data-status=<狀態碼>` 與 `data-tone=<statusTone>`（2026-12-27 起，供 E2E 以屬性斷言色調、不斷言色碼），有衍生顯示時經通用選填 prop `dataAttrs`（`data-*` → 值）另帶對應屬性（例：變更 `data-ended-reason`；`StatusChip` 不加任何領域專屬 prop）；依（狀態碼, 衍生欄位）取文字與色調的函式也只放 `statusLabels.ts` / `statusTone.ts`。

| 類別 | 狀態碼 → 顯示文字 |
| :--- | :--- |
| 訂單 `orders.status` | `PENDING` 待評估、`PENDING_PAYMENT` 待付款、`CONFIRMED` 已確認、`IN_PROGRESS` 服務進行中、`DISPUTED` 爭議處理中、`COMPLETED` 已結案、`CANCELLED` 已取消（baseline §3.1 七個主狀態；2026-11-22 刪除已廢止的 `PAID`、`MODIFYING`、`REFUND_VERIFY`，baseline CQ-1） |
| 付款 `payments.status` | `UNPAID` 待付款、`SUBMITTED` 待核對、`VERIFIED` 已確認、`VOID` 已作廢（baseline §3.3） |
| 憑證 `payment_submissions.status` | `SUBMITTED` 待核對、`ACCEPTED` 已確認、`REJECTED` 已駁回（baseline §3.3） |
| 變更 `modification_requests.status` | `REQUESTED` 待保母報價、`QUOTED` 待飼主回應、`AWAITING_SUPPLEMENT` 待補款、`AWAITING_REFUND` 待退款、`SETTLED` 已生效、`REJECTED` 已拒絕、`WITHDRAWN` 已撤回、`EXPIRED` 已逾期（baseline §3.4）；衍生顯示（2026-12-27，PRD-020 BR-19）：`REJECTED` 且回應 `endedReason=ADMIN_MEDIATED` 顯示「平台調解結束」、色調 `neutral`（不是新狀態碼，`data-status` 仍為 `REJECTED`；判斷與說明文字見 SD-ORDER §9.2），其餘 `REJECTED` 仍「已拒絕」、`danger` |
| 照護日誌 `visit_service_reports.status` | `DRAFT` 草稿、`SUBMITTED` 已送出；逾期為衍生「已逾期，未送出」（PRD-022） |
| 行程 `visits.status` | `PENDING` 待執行、`IN_PROGRESS` 執行中、`DONE` 已完工、`CLOSED_BY_SYSTEM` 系統結案、`CANCELLED` 已取消（2026-11-22 移除舊值 `CONFIRMED`，baseline §6）；`DONE` 且完成來源 `SYSTEM` 時另加註「系統自動結束」（PRD-008 BR-17、SD-FULFILL） |
| 保母認證 `kyc_standings.kyc_status`（2026-12-10 起；原 `profiles.kyc_status` 由 SD-TRUST 遷出並刪除） | `UNVERIFIED` 未認證、`PENDING_REVIEW` 審核中、`VERIFIED` 已認證、`REJECTED` 未通過、`SUSPENDED` 已停權 |
| KYC 申請 `kyc_records.status`（管理端） | `PENDING` 待審核、`APPROVED` 已通過、`REJECTED` 未通過 |

2026-10 前 `StatusBadge` 只認 6 種訂單狀態，其餘（`IN_PROGRESS` 等）直接顯示英文碼；行程清單、評估頁「非待評估」提示直接印 `visit.status`/`order.status`；KYC 徽章是「待審核 (PENDING)」中英混雜（驗收 P6 / Backlog 第 3 批 U5）。子流程狀態（付款、憑證、變更、照護日誌）的顯示文字經使用者 2026-11-22 確認；PRD 畫面另有字面時以 PRD 為準並回寫本表。迴歸：`e2e/order-status-labels.spec.ts`（原 10 種訂單狀態逐一比對，2026-11-22 起改為 7 種主狀態、行程清單不得出現 `（[A-Z_]+）`）、Journey C 步驟 8。

### 6.4.1 金額顯示（2026-10-24，驗收 N15）
PRD 文字中的「NT$ 2,900」等寫法一律以本節 `formatMoney` 格式（`$ 2,900`）呈現，不另加 `NT` 前綴（使用者 2026-11-22 決定，PRD-009 帳務 / 歷史畫面適用；SD-FULFILL §9.2）。

畫面上所有金額一律經由 `src/utils/money.ts` 的 `formatMoney(amount)` 輸出 `$ 1,200`（負數 `-$ 600`：負號在幣別符號前，2026-10-26 fix-batch13 起；過去是 `$ -600`，與 TS-JOURNEY-04 寫的 `-$600` 不一致。選負號在前是因為 en-US 慣例與 `Intl.NumberFormat('en-US', {style:'currency'})` 都是 `-$600.00`，`$ -600` 讀起來像「幣別後接負數」。迴歸：`order-modification.spec.ts` 飼主確認頁差額整段 `-$ 600 (負值為退款)` + code point `[-, $, U+00A0]`、Journey D 退款 5-6），不得在頁面自己寫 `$ {x.toLocaleString()}` 或直接印 `$ {plan.price}`。千分位固定 `en-US`，不跟瀏覽器語系（無參數 `toLocaleString()` 在 de-DE 會是 `1.200`）。過去方案卡（`SitterPlans`）、預約頁方案價格是沒有千分位的 `$ 1200`，公開頁是 `NT$ 600`，其餘頁面 `$ 1,200`。迴歸：`e2e/service-plans.spec.ts` 新增方案卡斷言 `$ 1,200`；Journey A 步驟 8 公開頁斷言 `$ 600` / `$ 900`。

`$` 與數字之間是不斷行空白 U+00A0（`MONEY_SEPARATOR`，2026-10-25 fix-batch12 U2）：一般空白在窄欄會斷成「$ / 1,200」（驗收截圖 D1 08/11/12、D2 14 的「總額: $ / 1,200」「應補款 $ / 600」）。E2E 的 `toHaveText('$ 1,200')` 會把 U+00A0 正規化成空白，既有斷言不受影響；要驗分隔字元請比對 code point。迴歸：`ui-layout-contrast.spec.ts` U2（1px 寬容器內仍為 1 行）。

**差額文案（2026-12-28 補登）**：變更差額一律經 `components/orders/modificationDraft.ts` 取得：`diff > 0`「應補款 $ X」、`diff < 0`「應退款 $ X」（X 為 `|diff|`）、`diff = 0`「無差額」，不顯示負號（現況實作，PRD-016 §4.3）。調解結束的變更（`status=REJECTED` 且 `endedReason=ADMIN_MEDIATED`）在飼主 / 保母**協商頁金額卡**（`modification-detail-diff`）的前兩者後加「（未執行）」（全形括號、不加空白，例「應退款 $ 500（未執行）」）；「無差額」不加；變更精靈 / 報價表單試算差額不加（PRD-020 BR-19、AC-3.7；規則與判斷函式見 SD-ORDER §9.2「協商頁差額加註」、M40）。

### 6.4.2 服務期間顯示（2026-12-28，SD-ORDER CQ-59，使用者決定）
畫面上的「服務期間」一律經 `src/utils/servicePeriod.ts` 輸出：`lastServiceDate` 缺或與 `firstServiceDate` 同一天 → 只顯示 `firstServiceDate`（例「2026-12-31」）；不同日 →「{first} ~ {last}」（`~` 前後各一個半形空白）；`firstServiceDate` 缺 →「—」。日期為 API 回傳的 `YYYY-MM-DD`，不做時區換算。適用飼主 / 保母訂單詳情、訂單列表、保母收款分頁、ADMIN 訂單頁；過去 ADMIN 訂單頁一律顯示「{first} ~ {last}」（同日顯示兩次，TS-020 驗收 `.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 2 點），由 SD-ORDER M40 對齊。M40 實作時（2026-12-29）飼主 / 保母訂單詳情、訂單列表、保母收款分頁、ADMIN 訂單頁五處全部改用 `formatServicePeriod(first, last)`，頁面不得再自行內聯組字串。改用前飼主 / 保母訂單詳情的內聯寫法與本規則相同；訂單列表與保母收款分頁在 `firstServiceDate` 缺值時輸出空白，改用後變「—」。

**首末日的資料口徑（2027-01-01，PRD-009 BR-27，SD-ORDER §6.3「服務期間口徑」、M41）**：API（E2 / E3 / E4 / E27 / E30）的 `firstServiceDate` / `lastServiceDate` 一律為有效行程首末日；訂單無有效行程（例：服務開始前取消、O10 整筆取消、O17 調解取消）時為原預約首末日；兩欄皆不為 null。因此「—」不是業務情境，只在資料異常（`firstServiceDate` 缺）時由 `formatServicePeriod` 防呆輸出；頁面不得為取消單或任何狀態自行改顯示「—」或改用其他日期來源。詳情頁與 ADMIN 訂單頁的服務期間值元素 testid 為 `owner-order-detail-service-period`、`sitter-order-detail-service-period`、`admin-order-service-period`（SD-ORDER §9.3）。

### 6.5 按鈕對比度（WCAG AA，2026-10）
- 文字對背景對比度至少 4.5:1（一般文字）。
- `.btn-primary` 的底色是 `background: var(--color-primary-gradient)`（`background-image`）。要做次要/破壞性按鈕時，**必須用 `background` 簡寫覆蓋**，只寫 `backgroundColor` 蓋不掉漸層。
- 破壞性次要按鈕（例如保母核對面板「駁回憑證」）：白底 `--color-surface-lowest`、文字與框線 `--color-error`（#b02500 對 #ffffff 約 6.8:1）。
- 2026-10 前「駁回憑證」只設 `backgroundColor`，實際呈現金色漸層底配灰棕字（驗收 N3 / Backlog 第 3 批 U8）。迴歸：`e2e/payment-reject-button-contrast.spec.ts`（以 computed style 計算對比度）。
- **狀態徽章 / 成功訊息 / 空狀態文字（2026-10-25，驗收截圖新問題 8 / fix-batch12 U7）**：狀態色一律用 `src/components/ui/statusTone.ts` 的 `STATUS_TONE_STYLE`（info / success / warning / danger 為實色淺底 + 深色字，皆 ≥ 6.4:1；neutral 為 `--color-surface-high` + `--color-on-surface-variant`），成功訊息文字 `SUCCESS_TEXT_COLOR #047857`（白底 5.5、淺綠底 `SUCCESS_CONTAINER_COLOR` 5.2）。不要用 `rgba(…, 0.2)` 底配 `#60a5fa` / `#34d399` / `#fbbf24` / `#10b981` 這類深色主題用的淺色字，也不要用 `#9ca3af` 當說明文字（白底 2.5）。量測（舊值）：KYC 審核中 `#60a5fa` 疊淺藍底約 2.0、已認證 1.6、被駁回 1.4、已停權 2.1；成功訊息 `#10b981` 白底 2.5 / 淺綠底 2.3；「目前沒有相關訂單」`#9ca3af` 對 `#f6f7f5` 2.36。已修：保母 KYC 頁與管理端 KYC 詳情徽章、日誌回報頁 / 保母 KYC / 管理端 KYC 詳情與清單的成功訊息、保母與飼主訂單列表空狀態與載入中。迴歸：`ui-layout-contrast.spec.ts` U7、`admin-kyc-detail.spec.ts` U2、`service-execution.spec.ts` Check-in 步驟（皆以 computed style 量測，舊版紅）。其餘頁面的 `#9ca3af`、`#ef4444` 錯誤字等已於 fix-batch13 K10 全面替換（見下一條）。
- **全站低對比色替換（2026-10-26 fix-batch13 K10，fix-batch12 另外發現 #3 / #4）**：以 WCAG 公式量測舊值後一律替換，不再使用下列色碼當文字 / 白字底色：
  | 舊值 | 用途 | 舊對比 | 新值 | 新對比 |
  | :--- | :--- | :--- | :--- | :--- |
  | `#ef4444` | 錯誤字、破壞性按鈕底（白字） | 白底 3.76、`--color-surface` 3.5 | `var(--color-error)` #b02500 | 6.75 / 6.28 |
  | `#dc2626` | 錯誤字、必填星號 | `--color-surface` 4.49 | `var(--color-error)` | 6.28 |
  | `#9ca3af` | 載入中 / 空狀態 | 白底 2.54、`--color-surface` 2.36 | `var(--color-on-surface-variant)` #5a5c5b | 6.74 / 6.27 |
  | `#16a34a` | 成功字、結案橫幅（`#dcfce7` 底）、白名單徽章（`#ecfdf3` 底） | 3.3 / 3.0 / 3.12 | `#047857`（`SUCCESS_TEXT_COLOR`） | 5.48 / 4.99 / 5.2 |
  | `#10b981` | 成功字、白字按鈕底 / toast | 2.54 | `#047857` | 5.48 |
  | `#d97706` on `#fef3c7` | 爭議橫幅、日誌「執行中」徽章、影像到期提醒 | 2.86 | `#92400e` | 6.37 |
  | `#ea580c` on `#ffedd5` | 日誌「待送出日誌」徽章 | 3.11 | `#9a3412` | 6.38 |
  | `#fbbf24` / `#f87171` | KYC 被駁回 / 已停權說明標題（10% 淡底） | 1.54 / 2.42 | `#92400e` / `#991b1b` | 6.56 / 7.28 |
  例外：預約頁收藏愛心 `#dc2626`（圖示，非文字，WCAG 1.4.11 只要求 3:1）。`Button` 元件的 `var(--color-text)` / `var(--color-danger)` 未定義問題已於 K6 修正。迴歸：`ui-layout-contrast.spec.ts` K10（KYC 駁回 / 停權標題、爭議 / 結案橫幅、付款表單錯誤字、帳務空狀態、日誌「執行中」徽章，皆 computed style 量測；舊版橫幅 2.86 / 3.0、徽章 2.86，紅）。
- **資訊橫幅（2026-10-26 fix-batch13 K5）**：非按鈕的狀態說明（飼主詳情「您已取消此預約 / 保母已婉拒此預約」、保母歷史訂單「飼主已取消預約」）一律用 `statusTone.ts` 的 `INFO_BANNER_STYLE`（白底、細框、左側 4px `--color-on-surface-variant` 色條、靠左、`cursor: default`）+ `role="status"`，不要用 `--color-surface-high` 灰底膠囊（與停用按鈕同色）。過去保母端 `SitterOrders` 只有飼主端修了（U3），保母端仍是灰底（驗收 BC 09）。迴歸：`owner-cancel-booking.spec.ts` 保母端案（白底、左色條 4px、對比 ≥ 4.5，舊版紅）。
- **實心狀態色按鈕（2026-10-26 fix-batch13 K9）**：白字不要配 Tailwind 500 階（`#ef4444` 3.76:1、`#10b981` 2.54:1）。紅底用 `--color-error` + `--color-on-error`（6.7:1），綠底用 `#047857`（`SUCCESS_TEXT_COLOR`，白字 5.48:1）。管理端 KYC 停權工具「執行停權」「解除停權」過去即為前者（驗收 A-04 08、11）。迴歸：`ui-layout-contrast.spec.ts` K9（舊版 3.76，紅）。
- 破壞性主要按鈕（實心紅底，例如帳號設定「確認註銷」）：`background: var(--color-error)` + `color: var(--color-on-error)`（`#ffffff`，約 6.7:1）。`--color-on-error` 在 2026-10-25 前未定義，`color` 失效改繼承父層深色字，呈現深紅底配深色字（對比 2:1，驗收截圖新問題 2 / fix-batch12 U1）。迴歸：`ui-layout-contrast.spec.ts` U1。

---

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2027-01-01 | 規格補充（隨 SD-ORDER 2027-01-01 修訂 M41 送審，本文件無狀態欄，生效以使用者核准 SD-ORDER 為準）：§6.4.2 刪除「實務上只影響異常資料」，改為 PRD-009 BR-27 口徑（有效行程首末、無有效行程為原預約首末日、API 不為 null，「—」只用於資料異常）；登記三個服務期間 testid | PRD-009 §9.1 SD-FRONTEND-SPEC 列（2027-01-01 再核准）；SD-ORDER M41 |
| 2026-12-28 | 規格補充（隨 SD-ORDER 2026-12-28 修訂 M40 送審，本文件無狀態欄，生效以使用者核准 SD-ORDER 為準）：§6.4.1 新增「差額文案」段（現況三種文字補登；調解結束變更在協商頁金額卡加「（未執行）」，「無差額」與試算不加）；§4 不加角色前綴例外表補「付款區塊」列（`payment-block-{paymentId}` 與其內 `payment-*`，含新 testid `payment-refund-account-hint`；`payment-action-error` 原在 SD-ORDER §9.3 引用本節例外但未登記，一併補登）；新增 §6.4.2 服務期間顯示（同一天只顯示一個日期，使用者決定 2026-12-28，SD-ORDER CQ-59）。同日依 SD-ORDER 審查第 6 輪：R6-4 §6.4.2 更正列表 / 收款分頁缺值行為差異；R6-5 §4 付款區塊列補登既有 testid | PRD-020 §9.2 SD-FRONTEND-SPEC 回寫列（BR-19，使用者決定 2026-12-28）；PRD-007 §9.1 testid 列；SD-ORDER §9.2、§9.3 |
| 2026-12-27 | §6.4 規格補充（隨 SD-ORDER 2026-12-27 修訂送審，本文件無狀態欄，生效以使用者核准 SD-ORDER 為準）：變更狀態列補 `REJECTED` + `endedReason=ADMIN_MEDIATED` 衍生顯示「平台調解結束」（`neutral`，非新狀態碼）；`StatusChip` 一律輸出 `data-tone`、新增通用 `dataAttrs` prop（依 SD-ORDER 審查第 5 輪 R5-5），衍生顯示屬性與（狀態, 衍生欄位）取文字 / 色調函式歸 `statusLabels.ts` / `statusTone.ts` | PRD-020 §9.2 SD-FRONTEND-SPEC 回寫列（BR-19，使用者決定 2026-12-27）；SD-ORDER §9.2、§11.4（CQ-58） |
| 2026-12-24 | 審查回寫：§2.13 `/admin/sitters` 過渡轉址至 `/admin/trust-scores`（P29-6 上線時反轉，SD-ORDER CQ-57）、`/admin/trust-scores` 列改寫；`/owner/sitters` 入口暫放 `/demo`（`btn-go-owner-sitters`）；`/owner/favorites` 去留以 SD-SUPPLY 為準；`/owner/referrals/:referralId` 須與 SD-NOTIFY N-1 同批；新增 `/sitter/referral/:ownerId` 列（P10-0 影響、P10-4 建議新路由） | 使用者決定 2026-12-24；`_sd-cross-check.md` Z3、Z8 |
| 2026-12-24 | §5 第 273 行刪除「Admin Dashboard 延後至 Phase 6 獨立實作」，改為 ADMIN 後台在 PWA 內以 `/admin/*` 提供、桌機優先（PRD-020 BR-1、CQ-9）；新增 §2.13 登入後預設頁（ADMIN → `/admin/tasks`）與新增路由表（`/admin/sitters`、`/admin/trust-scores` 轉址、`/admin/subscription?sitterId=`、`/owner/sitters`、`/owner/favorites` 轉址建議、`/owner/referrals/:referralId`）。屬規格變更（本文件無狀態欄）。使用者 2026-12-24 接受此規則變更；同日決定非 ADMIN 直接開 `/admin/*` 一律 `RequireRole` 導回角色首頁（SD-ORDER CQ-53），§2.13 同步 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫（`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.2） |
| 2026-12-18 | §4 敏感標頭遮蔽限縮格式：只遮 call log 標頭行（`- Name: value`）與 JSON 標頭鍵，不再遮一般文字的 `Name:` / `Name=`；`check-e2e-redact.mjs` 補業務文字反例。測試工具實作細節，狀態維持 Approved | `.e2e-runs/20261217-round2/acceptance.md` O5 |
| 2026-12-17 | §4 證據規範補「錯誤訊息與證據的敏感標頭遮蔽」（`e2e/support/redact.ts`、`check-e2e-redact.mjs`）。測試工具實作細節，狀態維持 Approved | e2e-cycle 20261217 安全警示：NF-21 call log 洩漏 `X-Internal-Secret` |
| 2026-12-15 | 核准後實作細節回寫（狀態維持 Approved），落實 SD-NOTIFY §13.2 F-1 ~ F-5：§2.5 新增「API 回應決定的導頁須再以 `matchRoutes` 比對已知路由」與 `routes.tsx` 抽常數 `appRouteElements` + `createRoutesFromElements`（F-5）；新增 §2.12 角色前綴路由守衛（`RoleRouteGuard` + `roleRouteGuardLogic`，掛在 `RequireAuth` > `App` 下、所有 `RequireRole` 之外，只判定 `/owner/*`、`/sitter/*`；NA4 `retry: false`）（F-2）；§3 目錄新增 `components/auth`、`components/notifications`、通知與偏好頁、`routes.tsx`，註明 `AppHeader` 鈴鐺移除（F-4）；§3 BottomNav 由待辦改為現況表：依 SD-NOTIFY CQ-6 只放「通知」一項，其餘 4 項待定，偏好 / 帳號設定 / 角色切換入口暫放 `/demo`（F-1）；§4 登記不加角色前綴的 testid 例外（F-3） | SD-NOTIFY 實作回寫，使用者已同意的前端決定 |
| 2026-12-10 | 實作審查回饋（狀態維持 Approved），使用者 2026-12-10 決定：§6.4 KYC `REJECTED` 標籤改「未通過」（對齊 PRD-017 BR-14、SD-TRUST §9.2） | docs/reviews/IMPL-TRUST-SUPPLY.review.md |
| 2026-12-10 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10：§2.7 保母頭像一律輸出 JPEG 品質 0.9、長邊 ≤ 1024 px、透明區白底（不適用「維持原格式」）；新增 §2.10 Text Clamp 共用規則（`ClampedText`、預設 5 行、`{testid}-toggle`「顯示更多」/「隱藏內容」、量測方式、恰好 5 行不顯示切換、Vitest stub 與 E2E 分工）；新增 §2.11 錯誤碼文案歸屬（模組錯誤碼文案由各模組 SD §9 定義，本文件只放共通碼）；§6.4 保母認證狀態來源欄改 `kyc_standings.kyc_status` | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10（SD-SUPPLY R-5、SD-TRUST §14 SD-FRONTEND-SPEC 列；PRD-018 §9.1 X-7） |
| 2026-12-06 | 文件對齊實作（狀態不變）：§2.4 K7（訂單卡已無頭像，改量徽章單行）、L2（行程列移到保母訂單詳情、帳務月份列）、N18（訂單列表分頁改為評估中 / 進行中 / 歷史）的迴歸描述更新，對應 `ui-layout-contrast.spec.ts`（bd3bbf0） | E2E 重寫回饋 |
| 2026-12-05 | 使用者同意之核准後修訂（狀態維持 Approved）：新增 §2.9 輸入上限與格式錯誤（不截斷輸入、欄位下方立即顯示錯誤並停用送出、不送請求；`CountedTextArea` 不截斷、`isWithinLimit`；照護日誌媒體選檔即檢查） | 使用者 2026-12-05 決定（全站輸入規則） |
| 2026-12-05 | 使用者同意之核准後修訂（狀態維持 Approved）：E2E 共用層回饋，文件對齊實作：§2.1.1 標註實作狀態（cookie 化待 SD-IDENTITY）；§4.1 mock 函式改名 | 使用者 2026-12-05 同意 |
| 2026-12-06 | 依賴升級（狀態不變）：§1 後端版本 Spring Boot 4.0.6 → 4.1.3 | 後端升級 Boot 4.1.3 |
| 2026-12-05 | 使用者同意之核准後修訂（狀態維持 Approved）：§2.7 照片重新編碼長邊一律上限 4096 px（`MAX_CANVAS_LONG_EDGE`，min(模組指定, 4096)），涵蓋付款 / 退款憑證、KYC、頭像、毛孩照片、照護媒體 | iOS Safari canvas 面積上限約 16.7M px，24MP 照片重繪空白或失敗；使用者同意 |
| 2026-11-22 | 使用者同意之核准後修訂（狀態維持 Approved）：§1.1 部署改 Firebase Hosting、移除表格內 HTML 標籤；§2.1 舊 localStorage refresh 規則作廢，新增 §2.1.1 refresh 改 `__session` httpOnly cookie、access token 只放記憶體、`authHint` 旗標、Web Locks 跨分頁換發與 CQ-3 寬限、跨分頁身分變更、E2E 直接呼叫 refresh / logout 須帶 `Origin`（U-12）；新增 §2.5 站內導頁擋 `//` 與 `/\`（SEC-WEB-5）、§2.6 Firebase Hosting 下發 CSP 與資安標頭、字型自行託管、Report-Only 上線方式（SEC-WEB-2、CQ-21 ~ 23）、§2.7 照片重新編碼移除 EXIF（CQ-19）、§2.8 密碼規則即時提示（SEC-AUTH-11）；§4.1 mock refresh 規則配合調整；§6.3 字型來源 | NFR-003 核准回寫，使用者 2026-11-22 同意 |
