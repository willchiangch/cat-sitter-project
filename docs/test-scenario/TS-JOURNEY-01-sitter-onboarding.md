# TS-JOURNEY-01: 保母上架全流程 (Sitter Onboarding)

| 項目 | 內容 |
| :--- | :--- |
| **對應需求** | PRD-000/SD-000（帳號）、PRD-017/SD-TRUST（KYC，Approved 2026-12-10）、PRD-003/SD-003（服務方案）、PRD-018/SD-SUPPLY（保母公開檔案，Approved 2026-12-10）；預約頁 `/booking/{sitterId}` 屬 SD-ORDER §9.1 |
| **測試類型** | ✅ 跨模組整合測試（真後端、真資料庫，非 mock） |
| **優先級** | P0（保母上架是平台供給端的起點，任一環節斷裂則後續 Journey 皆無法進行） |
| **自動化狀態** | ✅ 已自動化（2026-12-10 依本版整支重寫；待 e2e-runner 對正式站執行） |
| **自動化路徑** | `frontend/e2e/journeys/sitter-onboarding.spec.ts` |

---

## 一、測試邏輯定義 (Given / When / Then)

* **Given**：一個全新的、從未存在過的保母帳號（email 網域 `@e2e-journey.test`）。
* **When**：依序完成註冊（略過 OTP，見架構備註）→ 切換為保母角色 → 提交 KYC → 管理員審核通過 → 填寫公開檔案並設為公開 → 上架多個服務方案。
* **Then**：任何人（包含未登入的訪客）打開這個保母的預約頁 `/booking/{sitterId}`（= 公開檔案頁，PRD-018 BR-9），都能看到真實的保母資料與已上架的方案清單，且公開檔案 API 回 `bookability=BOOKABLE`。

**架構備註**：本測試略過 Email OTP 驗證環節（OTP 本身由人工測試覆蓋），改用 `/api/internal/test-data/provision-account` 直接建立「等同已通過 OTP 驗證」的帳號，之後仍走真實的 `/api/auth/login` 取得 token。KYC 認證狀態存於 SD-TRUST `kyc_standings`（無列 = `UNVERIFIED`）；公開檔案存於 SD-SUPPLY `sitter_public_profiles`（無列 = `HIDDEN`）。已不存在「開啟接單」（`isOpen`）這一步，也不再有 `gated` 欄位（PRD-017 BR-22、PRD-018 §9.1 X-5）。

---

## 二、測試步驟與多維度驗證

| 步驟 | 操作 (When) | 業務預期結果 (Then - Functional) | 技術校驗 |
| :--- | :--- | :--- | :--- |
| 1 | API：`provision-account` 建立帳號 + 真實 `/api/auth/login` | 登入成功取得 accessToken | 帳號 email 網域為 `@e2e-journey.test` |
| 2 | API：`POST /api/auth/switch-role {targetRole:"SITTER"}` | 切換為保母角色成功 | 後端 lazy 建立 SITTER profile（KYC 狀態不建列，無列即 `UNVERIFIED`，SD-TRUST 決策 3）；此路徑全專案目前唯一測試覆蓋點。於步驟 3 開啟 `/sitter/kyc` 時攔截頁面自己發出的 `GET /api/sitter/kyc/me`（K2）回應斷言 `kycStatus=UNVERIFIED`、`latestRecord` 鍵不存在，並攔截 `AppHeader` 發出的 `GET /api/sitter/kyc/summary`（K9）斷言 `kycStatus=UNVERIFIED`；再斷言 `sitter-kyc-status-badge` 為「未認證」（徽章在 API 回來前可能有預設呈現，所以必須先等真實回應）；兩個回應以 apiStep 留 JSON 證據「A-02 送出前 KYC 狀態」（驗收 S3） |
| 3 | UI：`/sitter/kyc` 於 `sitter-kyc-input-id-card-front` 選證件正面、`sitter-kyc-input-selfie` 選自拍照片，點 `sitter-kyc-btn-submit` | `sitter-kyc-status-badge` 顯示「審核中」，頂部 `sitter-kyc-banner` 同步為「資料審核中，審核結果將以通知告知」、不含「尚未完成」（U3） | 頁面發出的 `POST /api/sitter/kyc/submissions`（K1）201、`kycStatus=PENDING_REVIEW`；送出成功後頁面重抓的 K2 與 K9 回應皆 `kycStatus=PENDING_REVIEW`，以 apiStep 留 JSON 證據「A-02 送出後 KYC 狀態」（驗收 S3）。上傳檔案經前端重新編碼，本步驟不比對檔案 bytes |
| 4 | API：admin 呼叫 `GET /api/admin/kyc/pending`（K3） | 清單中可撈到剛提交的紀錄 | `content[]` 中有一筆 `sitterId` = 該保母，記下其 `recordId` |
| 5 | UI：admin 於 `/admin/kyc` 點 `admin-kyc-pending-row-{sitterId}` 進入 `/admin/kyc/sitters/{sitterId}`，點 `admin-kyc-sitter-btn-approve` | 詳情頁 `admin-kyc-sitter-status-badge` 由「審核中」變為「已認證」 | 頁面發出的 `POST /api/admin/kyc/records/{recordId}/approve`（K5）200、`kycStatus=VERIFIED`；截圖前先等 `admin-kyc-sitter-btn-approve` 出現（詳情 API K4 回來才算進入詳情頁）；`admin-kyc-sitter-image-id-card-front` / `admin-kyc-sitter-image-selfie` 已載入（`naturalWidth>0`）、寬度 > 250px 且右緣不超出 `<main>`（U1）；核准後 `admin-kyc-sitter-btn-approve` 不再顯示（`VERIFIED` 時動作區只有停權，U2） |
| 6.5 | API：`PUT /api/sitter/profile`（SP2）送 `displayName` / `bio` / `tags` / `serviceAreas` 四鍵（例：`serviceAreas=[{city:"臺北市",district:"大安區"}]`），再 `PUT /api/sitter/profile/visibility`（SP4）`{visibility:"PUBLIC"}` | 公開檔案資料寫入成功並設為公開 | SP2 200；SP4 200；`GET /api/sitter/profile`（SP1）`displayName` 為非空字串（公開顯示名稱獨立於帳號名稱，未儲存時 SP4 `PUBLIC` 會回 422 `PROFILE_INCOMPLETE`）、`visibility=PUBLIC`。SP2 不接受 `isVisible`（未知欄位忽略），公開 / 隱藏只能經 SP4 |
| 7 | UI：`/sitter/plans` 建立 2 個服務方案，寵物類型與價格都不同：`CAT`/$600、`DOG`/$900 | 方案表單沒有每日容量欄位（`sitter-plan-input-capacity` 數量為 0，系統不做容量控管）；方案清單顯示新建立的方案，各自卡片只顯示自己的寵物類型標籤（🐱 貓咪 / 🐶 狗狗）；價格區塊 `sitter-plan-price-*` 右緣不超出卡片（U7） | 每筆方案 `isActive=true`（於步驟 8 的匿名 plans API 斷言）；**注意**：`openModal(null)` 新增方案時 `applicablePetTypes` 預設已勾選 `CAT`，CAT 方案不用再點，非 CAT 方案要先點 `CAT` 取消再點目標類型 |
| 8 | UI：以全新、未登入的瀏覽器 context 打開 `/booking/{sitterId}` | `public-booking-sitter-name` = 步驟 6.5 的顯示名稱；`public-booking-sitter-tag-{n}` 依序顯示步驟 6.5 的標籤；兩張 `public-booking-plan-card-{planId}` 各自顯示 `$ 600` / `$ 900`（全站金額統一 `formatMoney`）；無 `public-booking-unavailable-message`；頁面不含「保母休息中」 | 匿名頁面全程 0 次 `POST /api/auth/login`、頁面發出的 SP5 / E31 不帶 `Authorization`、`localStorage` 無 token（`expectStillAnonymous`，C1）；以同一個匿名 context 的 request（不帶 token）查：`GET /api/sitters/{sitterId}/profile`（SP5）`bookability=BOOKABLE`、`displayName` 等於步驟 6.5 的值、回應無 `isOpen` / `gated` 鍵；`GET /api/sitters/{sitterId}/booking-context`（E31）`bookability=BOOKABLE`；`GET /api/sitters/{sitterId}/plans` 包含步驟 7 兩筆方案，各自 `isActive=true`、`price` 與 `applicablePetTypes` 與建立時一致；`defaultTasks` 依寵物類型：CAT 含「清理砂盆」，DOG 含「散步遛狗」且**不含**「清理砂盆」（U6） |

> 原步驟 6（`PUT /api/sitter/kyc/open {isOpen:true}`）已刪除：該端點已移除（SD-TRUST §6.2，帶有效 token 回 404），PRD-017 BR-22 / X-5a 不再有「開啟接單」狀態；核准後是否可被預約只由 `bookability` 判斷。

---

## 三、邊界條件 / 例外場景

* **switch-role 冪等性**：同一帳號對同一 `targetRole` 重複呼叫 `switch-role` 不應重複建立 `Profile`（唯一索引 `uidx_profiles_user_type` 保護），本測試不重複呼叫，但值得在未來補一條專門的負向測試。
* **KYC 未過不能被預約**：若略過步驟 5，SP5 與 E31 皆為 `bookability=NOT_VERIFIED`、預約頁不顯示頁首與方案（TS-017 KY-16、TS-JOURNEY-05 J5-03 覆蓋），本 journey 不重複測。
* **公開需要先儲存顯示名稱**：步驟 6.5 若先送 SP4 `PUBLIC`，回 422 `PROFILE_INCOMPLETE`（TS-018 PE-02 覆蓋）。

---

## 四、附註 / 復原步驟

* **資料清理**：本測試建立的帳號、KYC 紀錄與稽核、公開檔案、服務方案皆落在 `@e2e-journey.test` 網域，由 CI 跑完後呼叫 `POST /api/internal/cron/test-data/cleanup-e2e-journeys` 統一硬刪除（含 `kyc/{sitterId}/` 下的 KYC 證件物件，SD-TRUST §6.4；含 `avatars/{sitterId}/` 頭像前綴，SD-SUPPLY §10.2）。
* **環境相依**：本測試打正式站（`BASE_URL=https://wd-pet-sitter.web.app`），需要 CI 環境變數 `INTERNAL_CRON_SECRET` 與正式環境的 `X-Internal-Secret` 一致，才能呼叫 `provision-account`。
* **共用種子帳號**：步驟 4-5 的管理員操作沿用既有 `admin@test.com` 種子帳號（密碼 `password`），未使用 `@e2e-journey.test` 網域——因為系統只有這唯一固定的管理員帳號，不需要、也不應該每次動態建立。

---

## 五、本測試發現並修復的真實 bug

**管理員審核詳情頁看不到證件照（2026-10，驗收證據 / Backlog 第 3 批 U1）**：`AdminKycDetail` 用 `gridTemplateColumns: '400px 1fr'` 兩欄排版，但 `AppShell` 是 390px 行動版寬度（`--max-width-mobile`）、外層又疊了 1.5rem 內距，左欄 400px 就超出可用寬度，右欄的證件照/自拍整個被 `AppShell` 的 `overflow:hidden` 裁掉，步驟 5 的截圖只看得到基本資料。管理員看不到照片就無從比對。修法：改成單欄（基本資料 → 媒體預覽 → 審核決策），照片各佔整列寬度，移除重複的左右內距。迴歸：步驟 5 斷言照片寬度與邊界；mock `e2e/admin-kyc-detail.spec.ts`。
**核准後徽章在導回清單前仍是 PENDING（2026-10，驗收 P3 / Backlog 第 3 批 U2）**：`AdminKycDetail` 核准/駁回成功後只顯示成功訊息、1.5 秒後導回清單，詳情資料沒有更新，這段時間徽章仍是「待審核 (PENDING)」、按鈕也還能再按，看起來像沒生效。修法：成功後直接把本頁的 `kycStatus` 更新為 `APPROVED`/`REJECTED`（後端已提交，不需重抓），並鎖住審核按鈕。迴歸：步驟 5 斷言成功訊息出現時徽章為「已通過」；mock `e2e/admin-kyc-detail.spec.ts` U2（另斷言按鈕 disabled、review 只送一次）。
**KYC 送出後頂部橫幅仍顯示「尚未完成認證」（2026-10，驗收 P4 / Backlog 第 3 批 U3）**：`AppHeader` 的 KYC 橫幅自己在換頁時打 `GET /api/sitter/kyc/status`，`/sitter/kyc` 頁面另外打一次；送出 KYC 後停在同一頁，頁面徽章已是「審核中」，橫幅仍是送出前的「⚠️ 您尚未完成保母實名認證」。另外 Header 的 `catch` 一律當 `UNVERIFIED`，API 失敗也會掛這條橫幅。修法：兩邊共用 React Query `['kyc','status']`（`useKyc.ts`），頁面取得新狀態即寫回快取；取不到狀態不顯示橫幅（SD-014 §6.1）。迴歸：步驟 3 斷言橫幅；mock `e2e/sitter-kyc-banner.spec.ts`（修前 2/2 失敗，訊息即「Received: ⚠️ 您尚未完成保母實名認證…」）。
**狗狗方案的預設 SOP 有「清理砂盆」（2026-10，驗收 N1 / Backlog 第 3 批 U6）**：`SitterPlans.openModal(null)` 不論勾哪種寵物，預設任務都寫死「基本餵食 / 清理砂盆 / 更換新鮮水」，步驟 7 建立的 DOG 方案公開出去也帶著「清理砂盆」。修法：`src/components/plans/defaultTasks.ts` 依寵物類型給模板（多選取聯集），新增方案時勾選寵物會跟著換，保母手動改過任務後不再覆蓋（SD-003 §前端）。迴歸：步驟 8 API 斷言；mock `e2e/plan-default-tasks.spec.ts`。
**方案卡價格溢出卡片右邊界（2026-10，驗收 N2 / Backlog 第 3 批 U7）**：步驟 7 的方案名稱帶時間戳（`Journey方案A-常態照護-1792780917874`），長串英數無法斷行；卡片頂部左欄沒有 `min-width:0`，右側價格又是 `flex-shrink:0`，結果「$ 600 / 60 分鐘」被擠出卡片右緣。修法：左欄 `flex:1; min-width:0`、名稱 `overflow-wrap:anywhere`，價格與時長改上下兩行（SD-003 §0.2）。迴歸：步驟 7 斷言價格右緣；mock `e2e/sitter-plan-card-layout.spec.ts`（修前右緣 801px > 卡片 787px）。

> 以上為重建前紀錄（舊 testid、舊端點 `GET /api/sitter/kyc/status`），保留供回歸參考；新版以步驟表為準。

---

## 六、變更紀錄

| 日期 | 變更 | 原因 |
| :--- | :--- | :--- |
| 2026-12-10 | 自動化：`sitter-onboarding.spec.ts` 依本版整支重寫（已無 `/api/sitter/kyc/status`、`/kyc/open`、`GET /api/sitter/profile/{id}`）；步驟 1 以 `sitterProfile=false` provision，步驟 2 以 KT1 `profileExists` 驗 lazy 建立 | /e2e-write |
| 2026-12-10 | 依 Approved SD-TRUST §14 與 SD-SUPPLY §11.3 R-8c 修訂：步驟 2–3 的 `GET /api/sitter/kyc/status` 改為 K2 `GET /api/sitter/kyc/me` 與 K9 `GET /api/sitter/kyc/summary`、送出改 K1 `POST /api/sitter/kyc/submissions`、橫幅文案改 PRD-017 BR-14「資料審核中，審核結果將以通知告知」、KYC 頁 testid 改定案名；刪除步驟 6 `PUT /api/sitter/kyc/open`；步驟 6.5 改為 SP2（四鍵、不含 visibility）+ SP4 `PUT /api/sitter/profile/visibility {visibility:PUBLIC}`；步驟 8 改開 `/booking/{sitterId}`，以 SP5 `GET /api/sitters/{sitterId}/profile` 斷言 `bookability=BOOKABLE` 與 `displayName`，刪除 `GET /api/sitter/profile/{sitterId}` 與 `gated=false` 斷言；步驟 4–5 依 SD-TRUST §9.1 改用 `/admin/kyc/sitters/{sitterId}`、`admin-kyc-sitter-*` testid 與 K5（舊 `admin-kyc-detail-*` 與「1.5 秒導回清單」不再適用）；刪除 `isOpen` / `gated` 相關敘述與「雙重卡控」舊模型備註；新增本變更紀錄節 | SD-TRUST、SD-SUPPLY 核准（使用者 2026-12-10） |
