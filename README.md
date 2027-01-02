# Cat Sitter PWA (Core Engine)

這是貓保姆預約系統的 Monorepo 專案，包含 PWA 前端與 Java Spring Boot 後端核心引擎。

## 🚀 技術棧 (Tech Stack)

### 後端 (Backend)
- **Framework**: Spring Boot 4.0.6 (Java 21)
- **Database**: PostgreSQL 16（本地開發用 Docker；正式環境為 Supabase Postgres, ap-southeast-2）
- **Migration**: Flyway 11.x
- **ORM**: Hibernate 7.x (Jakarta Persistence 3.2)
- **Auth**: Spring Security 7 + Nimbus JOSE+JWT 10.11.1 (Stateless JWT, HS256 only)
- **Monitoring**: Spring Boot Actuator (健康檢查曝露限制 /actuator/health)
- **OpenAPI**: Springdoc OpenAPI / Swagger UI (`/swagger-ui.html`、`/v3/api-docs` 僅非 prod profile 匿名開放，正式環境需驗證)

### 前端 (Frontend)
- **Framework**: React 19 + Vite 8 + react-router (正式路由，`RequireAuth` 登入守衛)
- **Design System**: Stitch "The Intuitive Concierge" (Editorial Aesthetic)
- **Style**: Vanilla CSS + CSS Variables (No-Line Philosophy)
- **PWA**: vite-plugin-pwa（`virtual:pwa-register` 手動註冊，偵測新版本自動 reload）
- **Testing**: Playwright (E2E) + TS Strict Mode Enabled

---

## 📂 專案結構

```text
.
  ├── backend/            # Java Spring Boot 核心引擎
  │   ├── src/main/java   # 業務邏輯 (Domain Model, Service, API)
  │   └── src/main/resources/db/migration # Flyway SQL 遷移腳本
  ├── frontend/           # React PWA 前端專案 (已部署正式環境)
  ├── docs/               # 專案文件、系統設計 (SD) 與系統分析 (SA)
  ├── .agent/brain/       # AI 助理開發進度持久化目錄 (task.md, walkthrough.md)
  ├── docker-compose.yml  # 本地 PostgreSQL 16 環境設定
  └── README.md           # 專案說明文件
```

---

## 📊 核心引擎開發狀態 (Module Status)

| 模組 | SD 設計 | 實作狀態 | 測試狀態 | 備註 |
| :--- | :---: | :---: | :---: | :--- |
| **SD-000 身分驗證** | ✅ | 前後端 ✅ | ✅ TS-000 | JWT 無狀態認證與 RBAC 權限控管、登入 5 次失敗鎖定 10 分鐘 (429)、忘記密碼/重設密碼流程 (Resend 寄信)、Email OTP 註冊驗證（10 分鐘效期/60 秒重寄冷卻/5 次錯誤鎖定）、帳號註銷 (軟刪除，未結案訂單卡控 + 信任圈/我的最愛自動清除 + 公開頁 404)、Google 第三方登入 (GIS ID Token 驗證，既有 Email 自動綁定 + 新 Email 選角色建立帳號)、生物辨識登入 (WebAuthn/FIDO2，Yubico 官方函式庫，一人可綁多裝置)、登出所有裝置 |
| **SD-001 角色切換與預約門禁** | ✅ | 前後端 ✅ | ✅ TS-001 | 支援角色雙向切換（懶加載 Profile）、SaaS 階梯式門禁卡控（Free鎖定、Pro黑名單、Ultimate無限制）、黑白名單互斥防禦與免填問卷卡控，已完成前後端聯調 |
| **SD-002 毛孩資料與注意事項管理** | ✅ | 前後端 ✅ | ✅ TS-002 | 支援 8 大物種選單、雙欄管理版面、醫療/個性/環境備註共同編輯與防重複點選、JPA 樂觀鎖衝突 (409) 提示與進行中服務刪除卡控 |
| **SD-003 服務方案** | ✅ | Backend ✅ | ✅ TS-003 | 支援自訂任務 SOP、SaaS 四級日期區間控制、適用寵物類型涵蓋 8 種（與 PRD-002 同步） |
| **SD-004 事前問卷設定** | ✅ | 前後端 ✅ | ✅ TS-004 | 保母自訂單選/多選/文字題目（上限 20 題），飼主預約時動態渲染填答，答案以 questionText 快照寫入訂單，題目異動不影響歷史訂單 |
| **SD-005 預約申請** | ✅ | 前後端 ✅ | 🟡 TS-005 (4/5) | 多項目複合式排程矩陣（系統不做容量控管，同一張單接單 / 報價以訂單列鎖防重複轉出）、Zero-Trust 價格校驗、動態問卷必填驗證 |
| **SD-006 報價快照** | ✅ | Backend ✅ | ✅ TS-006 | 支援 SaaS Gating 與零信任校驗 |
| **SD-007 線下付款憑證** | ✅ | 前後端 ✅ | ✅ TS-007 | 支援 AES-256-GCM 銀行帳戶加密儲存、BOLA 橫向越權防護、限額與檔案格式校驗、退回重填與非同步事件通知，E2E 綠燈通過；2027-01-01 SD-ORDER M41 收緊收款帳號快照（付款方 / 收款方只在 `UNPAID` / `SUBMITTED` 可讀，ADMIN 不限狀態）已實作並部署（run 53138413566），TS-007 / TS-020 正式站驗收 ACCEPT（2027-01-02） |
| **SD-008 服務執行與 Check-in** | ✅ | 前後端 ✅ | ✅ TS-008 | 支援選填 `Idempotency-Key`、異步事件防幽靈通知、訂單 `CONFIRMED -> IN_PROGRESS` 狀態機流轉、大按鈕單手防呆控制、E2E 綠燈通過 |
| **SD-009 訂單結案** | ✅ | 前後端 ✅ | ✅ TS-009 | 支援 72hr 殭屍清理與 48hr 自動結案，前端結案與爭議提報已與後端對接、管理員爭議調解二次密碼驗證 (403)、保母帳務總覽（月份篩選+總營收）；2027-01-01 SD-ORDER M41 服務期間統一取有效行程首末日（無有效行程退回原預約日期，`ServicePeriodResolver`），三頁加服務期間 testid，已實作並部署（run 53138413566），TS-009 / TS-007 / TS-020 正式站驗收 ACCEPT（2027-01-02） |
| **SD-010 信任圈與轉介** | ✅ | 前後端 ✅ | ✅ TS-010 | 保母間雙向同意制信任圈、婉拒訂單時轉介信任圈成員（黑名單前置過濾）、跨角色通知；2026-12-25 SD-TRUST P10-0 暫時收緊：轉介必帶 `orderId`、推薦語 ≤ 200 字、同訂單只轉介一次、候選需有已婉拒訂單（舊 SD-010 已 Superseded，細部設計歸 SD-TRUST 下一輪） |
| **SD-016 訂單變更** | ✅ | 前後端 ✅ | ✅ TS-016 | 支援加減價差額試算（系統不做容量控管），前端雙向變更與線下退款確認已與後端對接、保母報價/拒絕機制、`ModificationRequest` 狀態機、Zero-Trust 確認金額校驗 |
| **SD-021 照護記事與媒體庫** | ✅ | 前後端 ✅ | ✅ TS-021 | 支援 Recreate-on-Save、Append-Only 模板套用、409 冪等防重送、GCS 失敗補償機制與 IDOR 雙重角色放行，前端照護管理與照片牆已與後端對接 |
| **SD-022 行程照護日誌** | ✅ | 前後端 ✅ | ✅ TS-022 | PRD-022 已 Approved，Pure Lazy 逾期判定、SaaS 四級媒體配額、合約保護快照。已完成前後端聯調，防呆、版本衝突樂觀鎖及檔案檢核實裝。 |
| **SD-017 保母實名認證 (KYC)** | ✅ | 前後端 ✅ | ✅ TS-017 | KYC 狀態機 (UNVERIFIED→PENDING_REVIEW→VERIFIED/REJECTED/SUSPENDED)、GCS Signed URL 10min TTL、Partial Unique Index 防並發重送、BookingService 雙重卡控 (isOpen + VERIFIED)、@Version 樂觀鎖、AFTER_COMMIT 非同步事件通知；前端：保母 5 狀態分支上傳表單 + Admin 待審清單/審查詳情/停權工具；未實名保母公開頁與預約比照停權一律模糊化/攔截 |
| **SD-019 我的最愛保母** | ✅ | 前後端 ✅ | ✅ TS-019 | 飼主收藏保母（上限 50 位）、公開預約頁愛心 toggle、保母休息中/隱藏中狀態連動顯示、單向隱私（不通知保母） |
| **SD-020 內部信用指標管理** | Superseded | 前後端 ✅ | ✅ TS-020 已依新 PRD-020 重寫（Approved，81 步），E2E 已於正式站驗收通過（2026-12-27，run 52074955438）；2026-12-27 M39（PRD-020 AC-3.6 調解結束變更「平台調解結束」）已實作，TS-020 補 AR-09 ~ AR-21（共 94 步），2026-12-28 正式站驗收通過（run 52135533181）；2026-12-29 M40（PRD-020 AC-3.7 調解結束差額加註「（未執行）」、PRD-007 AC-1.2 退款帳號提示依角色）已實作並部署（run 52561173640），TS-007 / TS-020 / TS-023 / TS-JOURNEY-04 回寫步驟 2027-01-01 正式站驗收 ACCEPT_WITH_GAPS（TS-023 SA-06 API 欄未覆蓋） | 舊版：管理後台增減保母信用點數（Idempotency-Key + 稽核日誌）。2026-12-24 起 PRD-020 改為 ADMIN 後台（待辦、訂單唯讀、作廢、調解）歸 SD-ORDER，2026-12-25 M35 實作（`/admin/*` 共用導覽、待辦已處理分頁、調解確認框與調解結果）；信用指標改由 SD-TRUST P29（PRD-029） |
| **SD-014 訊息中心與通知偏好** | ✅ | 前後端 ✅ | ✅ TS-014 | 支援未讀 Badge、下拉選單、分頁通知中心、iOS風格通知偏好（ACCOUNT_AUTH卡控）及保母端置頂 KYC Banner，E2E 綠燈通過；**已由 SD-NOTIFY 取代**（SD-014 已 Superseded 2026-12-12） |
| **SD-NOTIFY 通知中心、Email 投遞與通知偏好** | Approved 2026-12-12 | 前後端 ✅，已部署（2026-12-17，main `308194d`）；contract `V20261212_20` 已於第二次發布上線（2026-12-19） | ✅ TS-014（正式站 E2E 455 passed，驗收 ACCEPT_WITH_GAPS） | outbox Email 投遞重寫（搶單 / 退避 / 節流）、`notification_templates` 範本表、依對象兩層彙整通知中心、底部導覽未讀徽章、BR-25 角色前綴路由守衛、偏好只留 Email；expand `V20261212_10` 隨第一次發布，contract `V20261212_20` 於 2026-12-19 第二次發布上線；2026-12-25 `V20261224_10`（`ORDER_MEDIATED` 帶結果、`TRUST_CIRCLE_INVITED` 改正式）與 `REFERRAL` 偏好開放（與 SD-ORDER M35 同批） |
| **SD-018 保母公開檔案管理** | ✅ | 前後端 ✅ | ✅ TS-018 | 5 級 Gating 隱私卡控、Optional JWT 匿名讀取、GCS 事務外上傳 Cache-Busting、@Version 樂觀鎖、敏感詞過濾 TOCTOU 防禦，E2E 綠燈通過 |
| **Admin Subscription API** | — | 前後端 ✅ | — | 管理員手動覆寫保母 SaaS 方案等級與到期日（Close Beta 早鳥/補償用），`ADMIN_SUBSCRIPTION_SET` 審計日誌，無需獨立 SD |
| **SD-015 線上支付與金流整合** | 🟡 Designing | — | — | 設計第三方金流、Webhooks 簽章驗證、代收代付撥款紀錄（T+3）與高精度整數運算 |
| **SD-013 多媒體生命週期** | ✅ Implemented & COMPLIANT | 前後端 ✅ | ✅ TS-013 | 設計 GCP Cloud Scheduler + Internal API 相容 Cloud Run 物理清理、SaaS 方案升級追溯展延與前端 per-media 逾期佔位盒 |
| **SD-FRONTEND-SPEC**| ✅ | Frontend ✅ | ✅ E2E | 預約精靈重構為方案導向 (Plan-Oriented) 流程，支援卡片選擇與日期互斥，完成 2-Step E2E 驗證 |


---

## 🌐 正式環境部署 (Production Deployment)

前後端分離部署，由 GitHub Actions (`.github/workflows/deploy.yml`) 執行；2026-11-21 起改為手動觸發（`gh workflow run deploy.yml --ref main`），push main 不再自動部署：

1. **後端測試閘門**：`mvn test` 全部通過才會繼續 build（擋在 Docker build 之前）。
2. **後端**：Docker image 建置後推送至 GCP Artifact Registry，部署至 **Cloud Run**（`asia-east1`，純 API，`--allow-unauthenticated`，機敏設定透過 GCP Secret Manager `--set-secrets` 注入）。
3. **前端**：靜態資源建置後部署至 **Firebase Hosting**（`wd-pet-sitter.web.app`），`/api/**` 透過 `run` rewrite 同源代理至 Cloud Run，避免 CORS。
4. **資料庫**：正式環境使用 **Supabase Postgres**（`ap-southeast-2`），透過 Transaction Pooler（應用查詢）與 Session Pooler（Flyway migration）連線。
5. **E2E 驗證**：對正式部署網址執行 Playwright 全量 E2E，跑完後（`if: always()`）呼叫內部端點軟刪除種子帳號測試訂單，避免持久化資料庫累積測試髒資料。

### PR 檢查 (CI)
PR 與 push main 由 `.github/workflows/ci.yml` 執行建置與測試閘門（後端 `mvn test`；前端 lint、build、Vitest、E2E 型別 / 證據檢查、mock E2E；Actions SHA 釘選檢查），依賴漏洞掃描另由 `.github/workflows/security-scan.yml`。不部署、不需 secret。

### 排程任務 (Cloud Scheduler)
`min-instances: 0` 的 Cloud Run 無法使用 Spring `@Scheduled`，內部 Cron 端點（`/api/internal/cron/**`，`X-Internal-Secret` 保護）改由 **GCP Cloud Scheduler**（`asia-east1`）主動觸發：

| Job | 端點 | 頻率 (UTC) |
| :--- | :--- | :--- |
| `cat-sitter-orders-auto-complete` | `orders/auto-complete` | 每小時 |
| `cat-sitter-media-expiry-warning` | `media/expiry-warning` | 每日 02:00 |
| `cat-sitter-media-cleanup` | `media/cleanup` | 每日 03:00 |
| `cat-sitter-notifications-cleanup` | `notifications/cleanup`（SD-NOTIFY NC2，刪除建立滿 90 天的通知） | 每日 04:00；正式上線恢復時改為 `11 2 * * *` Asia/Taipei（SD-NOTIFY §8.4 N-D3） |
| `notification-email-dispatch` | `notifications/email-dispatch`（SD-NOTIFY NC1，Email 投遞與重試） | 每 5 分鐘（`4-59/5 * * * *`）；**啟用中**，不在下方暫停清單 |

> **⚠️ 目前狀態為 `PAUSED`**：除 `notification-email-dispatch` 外的 4 個 Job 已建立但手動暫停，尚未正式對外營運前不會自動執行。正式上線時需逐一恢復：
> ```bash
> for job in cat-sitter-orders-auto-complete cat-sitter-media-expiry-warning cat-sitter-media-cleanup cat-sitter-notifications-cleanup; do
>   gcloud scheduler jobs resume "$job" --project=wd-pet-sitter --location=asia-east1
> done
> ```
> 查詢目前狀態：`gcloud scheduler jobs list --project=wd-pet-sitter --location=asia-east1`

## 🧪 正式站手動測試

> ⚠️ 本 repo 為 public，以下帳密會公開曝露，僅供 Close Beta 階段內部測試使用。正式對外營運前務必更換 `admin@test.com` 的密碼（全系統唯一一組管理員帳號，見下方）。

正式站：**https://wd-pet-sitter.web.app**

> 未登入時直接開受保護頁面（例如 `/booking/{sitterId}`、`/owner/orders/{orderId}`）會導到 `/login?redirect=…`，登入後回原頁。Demo 角色切換（背景以種子帳號登入）只在從 `/` 或 `/demo` 進入時啟動；公開頁與登入/註冊頁永遠不會自動登入（規則見 SD-001「UX 設計」）。

### 測試帳號

| 角色 | Email | 密碼 | 備註 |
| :--- | :--- | :--- | :--- |
| 管理員 | `admin@test.com` | `password` | 全系統唯一固定種子帳號 |
| 飼主（免 OTP） | `journey-manual-owner-1@e2e-journey.test` | `ManualTest-2026!` | 走 `/api/internal/test-data/provision-account` 建立，無 KYC/方案前置狀態 |
| 保母（免 OTP） | `journey-manual-sitter-1@e2e-journey.test` | `ManualTest-2026!` | 同上，尚未做 KYC/開通接單 |

`@e2e-journey.test` 網域的帳號可隨時用 `POST /api/internal/cron/test-data/cleanup-e2e-journeys`（帶 `X-Internal-Secret`）連同其他測試資料一併硬刪除。真正的 Email OTP 註冊流程（`/register`）目前只能用 `entersoal@gmail.com` 收信測試——Resend 帳號仍是測試模式，寄給其他信箱一律無聲失敗（見 `docs/sd/SD-000-authentication-authorization.md`）。

### 標準流程網址清單

**一、保母上架**
1. `/register`（或用上表保母帳號登入）
2. `/sitter/kyc` — 上傳證件正反面 + 自拍，送出審核
3. `/login` 用 admin 帳號 → `/admin/kyc` — 審核通過
4. `/sitter/profile-settings` — 開啟接單、填公開檔案
5. `/sitter/plans` — 建立服務方案
6. `/sitter/{sitterId}/profile`（無痕視窗開，驗證匿名公開頁；公開頁不會再在背景用種子帳號登入）

**二、飼主下單到付款**
7. `/pets` — 建立寵物資料
8. `/booking/{sitterId}` — 選方案/日期，送出預約
9. `/sitter/orders`（保母，「評估中」分頁）— 接受或報價
10. `/owner/orders/{orderId}`（飼主）— 上傳付款憑證
11. `/sitter/orders`（保母，「進行中」分頁）— 核對入帳
12. `/care-notes/manage/{sitterId}/{ownerId}`（保母）與 `/care-notes/view/{sitterId}/{ownerId}`（飼主）

**三、服務執行到結案**
13. `/sitter/orders` → 進行中分頁點行程連結 — Check-in、寫日誌、上傳照片、Check-out、送出報告
14. `/owner/orders/{orderId}` → 點行程連結 — 查看日誌
15. `/owner/orders/{orderId}` — 確認結案

**四（選測）：訂單變更協商**
16. `/owner/orders/{orderId}` — 申請訂單變更
17. `/sitter/orders/{orderId}/quote` — 保母報價/拒絕
18. `/owner/orders/{orderId}/modification-confirm` — 飼主確認差額/確認退款

對應的自動化版本見 `frontend/e2e/journeys/*.spec.ts` 與 `docs/test-scenario/TS-JOURNEY-01~05`。

---

## 🛠️ 本地開發環境啟動

### 1. 啟動資料庫 (Docker)
確保已安裝 Docker 並啟動 PostgreSQL 16：
```bash
docker-compose up -d
```

### 2. 啟動後端服務
進入 `backend` 目錄並使用 Maven 啟動：
```bash
cd backend
export JAVA_HOME=<path_to_java_21>
mvn spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=local"
```
*後端啟動後會自動執行 Flyway 遷移，初始化 Schema。*

### 3. 執行後端測試
執行全部或特定模組的單元與整合測試（整合測試使用 Testcontainers 自動啟動 PostgreSQL 進行驗證）：
```bash
cd backend
# 執行全部測試
mvn test -Dmaven.compiler.release=17

# 執行 SD-021 照護記事與媒體庫測試
mvn test -Dmaven.compiler.release=17 -Dtest=CareNoteServiceTest,CareMediaServiceTest,CareNoteControllerTest,CareMediaControllerTest
```

### 4. 啟動與建置前端服務
進入 `frontend` 目錄並啟動開發伺服器或進行編譯：
```bash
cd frontend
# 安裝依賴
npm install

# 啟動開發伺服器 (Vite)
npm run dev

# 生產環境打包與 TypeScript 嚴格編譯檢查
npm run build
```

### 5. 開發進度追蹤
本專案使用 AI 助理協同開發，詳細進度與待辦事項請參考：
- [最新進度總結](.agent/brain/walkthrough.md)
- [待辦清單 (Task List)](.agent/brain/task.md)



---

## 📜 開發規範
- 時區統一使用 `UTC`。
- 金額統一使用 `INT` (最小單位，如分) 儲存，嚴禁使用 Float/Double。
- 遵循 `BaseEntity` 規範，包含 `UUID` 主鍵與自動審計欄位 (`created_at`, `updated_at`, `version`)。
