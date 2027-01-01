# 貓咪保母 PWA - SD 設計路徑與計畫

## 0. 模組與 PRD 對應（2026-11-21 起，重建版）

SD 改為依業務模組撰寫，一份涵蓋同一聚合 / 狀態機的多張 PRD（規則見 `.claude/skills/doc-conventions/SKILL.md`）。共用概念（角色、SaaS 額度、訂單狀態機、時間規則）的唯一定義在 `docs/sa/00-DOMAIN-BASELINE.md`。舊 `SD-NNN-*.md` 在對應模組 SD 核准前只作現況參考，核准後改 `Superseded`。

| 模組 SD | 檔案 | 涵蓋 PRD | 擁有的主要 Table | 取代舊 SD | 重建順序 | 狀態 |
|---------|------|---------|-----------------|----------|---------|------|
| SD-ORDER 訂單交易 | `SD-ORDER.md` | PRD-005、006、007、016、023、024、026、027（全部 Approved 2026-11-22；PRD-007 2027-01-01 修訂 BR-2 再核准）；PRD-020（ADMIN 後台畫面與操作流程，Approved 2026-12-28（2026-12-24 §4.6 / AC-2.3 回寫後 2026-12-25 重新核准；2026-12-27 新增 BR-19 / AC-3.6 再核准；2026-12-28 新增 AC-3.7 再核准）；PRD-020 CQ-11 自 SD-TRUST 移入） | `orders`、`order_items`、`order_item_pets`、`order_answers`、`order_plan_snapshots`、`order_snapshots`、`payments`、`payment_submissions`、`modification_requests`、`order_logs`、`admin_tasks`（`idempotency_records` 改由 SD-GLOBAL-SPEC §2.4 擁有；舊 `idempotency_keys` 暫留給尚未重建的模組）；保母帳務總覽 API（由 payments 加總） | SD-005、006、007（付款憑證與訂單詳情）、016 | 1 | Approved 2027-01-01（M41：PRD-009 BR-27 服務期間口徑統一、PRD-007 BR-2 當事人收款帳號快照限 `UNPAID` / `SUBMITTED` 回寫，同日退回 In Review，審查第 8 輪後再核准；未實作）。前次 Approved 2026-12-29（M40：PRD-007 AC-1.2 退款帳號提示依角色、PRD-020 AC-3.7 調解結束差額加註「（未執行）」回寫） |
| SD-FULFILL 服務履約 | `SD-FULFILL.md` | PRD-008、009（畫面；API 屬 SD-ORDER；PRD-009 2027-01-01 新增 BR-27 再核准）、022、028（全部 Approved 2026-11-22） | `visits`、`visit_checklist_items`、`visit_service_reports`、`service_report_media`、`care_log_media_uploads`（爭議 / 結案資料屬 SD-ORDER） | SD-008、009、022 | 2 | Approved 2026-11-22（未實作；與 SD-ORDER 同一次實作發布；2027-01-01 隨 SD-ORDER M41 同步註記 §1.4、§2.3.1，合約不變、狀態不變） |
| SD-IDENTITY 帳號身分 | `SD-IDENTITY.md` | PRD-000、001 | `users`、`refresh_tokens`、WebAuthn、OTP、`gatekeeper_rules`、熟客名單（PRD-001 BR-28，表名由 SD 決定） | SD-000、001 | 3 | 未開始 |
| SD-TRUST 信任風控 | `SD-TRUST.md` | PRD-017（Approved 2026-12-07）；PRD-010（信任圈 / 轉介，Approved 2026-12-25（BR-13 修訂後重新核准））、PRD-029（保母管理清單與內部信用指標，Approved 2026-12-24），範圍已登記、細部待下一輪 /sd；另含 P10-0 轉介 `ownerId` 通道暫時收緊（可單獨 /dev） | `kyc_standings`、`kyc_records`、`kyc_audit_logs`；`trust_relationships`、`referral_logs`（PRD-010）、信用指標稽核表與 `profiles.trust_score` 欄位（PRD-029） | SD-017；SD-010（P10）、SD-020（只涵蓋舊 PRD-020 主流程 E 信用指標，現為 PRD-029 → P29），兩者已 Superseded 2026-12-24 | 4 | Approved 2026-12-25（範圍與歸屬；PRD-010 / 029 細部待下一輪 /sd） |
| SD-CARE 照護資料 | `SD-CARE.md` | PRD-002、021、013 | `pets`、照護記事、照護媒體、媒體保存 | SD-002、021、013 | 5 | 未開始 |
| SD-SUPPLY 保母供給 | `SD-SUPPLY.md` | PRD-003、004、018（Approved 2026-12-25，BR-9 保母清單例外回寫後重新核准）、019（Approved 2026-12-24，範圍已登記、細部待下一輪 /sd）、025 | `service_plans`、問卷、公開檔案、收款帳號（自 SD-007 移入）、保母清單 `favorite_sitters` | SD-003、004、007（收款帳號設定）、018、019（SD-019 已 Superseded 2026-12-24） | 6 | Approved 2026-12-25（範圍與歸屬；PRD-019 細部待下一輪 /sd） |
| SD-NOTIFY 通知 | `SD-NOTIFY.md` | PRD-014（Approved 2026-12-25，BR-18 / BR-26 等回寫後重新核准） | `notifications`（即 outbox，含 Email 投遞欄位，baseline §3.6）、通知偏好、通知範本（PRD-014 BR-8，2026-12-11 新增） | SD-014 | 7 | Approved 2026-12-25（PRD-020 / 010 範本回寫後重新核准） |
| SD-BILLING 收費 | `SD-BILLING.md` | PRD-012（含主流程 D：ADMIN 人工開通 / 展期 / 降級，`/admin/subscription`；PRD-012 仍 Draft）、015 | `payout_records`、訂閱；線上付款為 SD-ORDER `payments` 的 `method=ONLINE`，不另建付款表 | SD-015 | 8（延後） | 未開始 |
| — | — | PRD-011 | — | — | 跳過（使用者決定） | — |

- **SD-ORDER 擁有 O1–O17 全部訂單主狀態轉移的 API 與排程**（含 O11–O13 結案 / 爭議、O15 / O17 ADMIN 調解結案）；PRD-009（結案）重寫後只負責畫面與操作流程，呼叫 SD-ORDER 的端點（使用者核准 2026-11-22）。PRD-020（ADMIN 後台：導覽、待辦、訂單唯讀、O16 作廢、O15 / O17 調解畫面）歸 SD-ORDER（使用者決定 2026-12-24，PRD-020 CQ-11）；後台其他入口各歸其 SD：實名認證 / 停權與保母管理清單 SD-TRUST（PRD-017、PRD-029）、敏感詞 SD-SUPPLY（PRD-018）、訂閱人工開通 SD-BILLING（PRD-012 主流程 D）。
- **核准順序（2026-12-24 審查；2026-12-25 使用者已依此順序一次核准）**：PRD-010、PRD-014、PRD-018、PRD-020 先由使用者重新核准，之後才可核准 SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST（硬性規則 2）。SD-SUPPLY / SD-TRUST 的核准只涵蓋範圍與歸屬：PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev（SD-TRUST P10-0 例外）；下一輪 /sd 之前先 `/ts` 重寫 TS-010、TS-019 並撰寫 TS-029、重寫 TS-020（跨 SD Z10）。
- **跨 SD 待辦（2026-12-24，審查 SD-ORDER O-10、跨 SD Z4）**：`SitterBookabilityQuery.evaluateAll`（SD-ORDER 提供，需求方 SD-SUPPLY PRD-019 F-2、SD-TRUST PRD-010 P10-4）所需依賴批次版：`GatekeeperQuery` 批次版 → SD-IDENTITY；`SubscriptionQuery` 批次版 → SD-BILLING；兩者未撰寫前以 Transitional 實作放在 SD-ORDER。另 SD-IDENTITY 待提供：`SitterAdminDirectoryQuery`（SD-TRUST P29-1）、依正規化 Email 查保母帳號（P10-3）、`SitterAccountQuery` 批次版（SD-SUPPLY F-5）、註銷時改呼叫 SD-SUPPLY / SD-TRUST 掛勾取代 `softDeleteByPartyId`（跨 SD Z6）。
- Table 名稱以重建時實際 schema 為準，本表只示意歸屬；同一 table 不得出現在兩列。
- **SD-NOTIFY 過渡契約已接手**（2026-12-15）：原 `SD-GLOBAL-SPEC.md` §4.4 通知列表過渡契約已刪除，通知 API 正式契約見 `SD-NOTIFY.md` §6。
- 重建順序理由：SD-ORDER 是所有交易資料的匯聚點，鎖、稽核、冪等、交易邊界的共通問題（`reports/rereview/00-sample-SD-007.md` #2–#6）在此一次解決，其餘模組沿用。
- 以下 §1 之後為舊版規劃，**已被 `docs/sa/00-DOMAIN-BASELINE.md` 取代**（特別是 §3 不可變性與 §4 狀態機），僅供對照，衝突時以 baseline 為準。


## 1. 設計戰略：核心向外擴散 (Heart-to-Shell)
為了極小化架構重工風險，本專案的系統設計 (SD) 並非按照 PRD 編號順序進行，而是優先攻克具備「高併發鎖定」、「複雜狀態機」與「多方資料匯聚」的核心模組。

### 為什麼先做 SD-005 (預約)？
- **資料匯聚點**：預約功能是飼主、毛孩、保母方案與日期的交集（系統不做接單容量控管，見 PRD-005「檔期與接單量」）。先定好「收據 (Order)」，才能精確定義「原料 (Master Data)」的規格。
- **風險早破**：Snapshot 機制與同一張訂單的併發狀態轉移是技術最難點，需優先驗證。（原規劃的「保母 + 日期」Advisory Lock 容量鎖已於 2026-10 依產品決策移除。）

---

## 2. SD 執行順序與開發節奏 (Cadence)

為了平衡開發效率與架構穩定性，本專案採取雙軌制：

### 節奏一：核心引擎 - 連環設計 (Core Serial Design)
- **涵蓋模組**：`005` (預約)、`006` (報價)、`009` (結案)、`016` (變更/退款)。
- **執行方式**：
  1. **一口氣設計**：連續完成這四個模組的 SD 文件，鎖定狀態機。
  2. **合併測試案例**：編寫貫穿全生命週期的 TS。
  3. **整組開發**：代碼實作一氣呵成，確保核心邏輯無縫對接。

---

## 3. 核心設計準則：預約階段不可變性 (Booking Immutability)
為了確保預約內容與金額計算的穩定性，本系統執行以下嚴格約束：
- **CONFIRMED 前 (預約中)**：
  - **禁止修改**：日期 (Dates)、方案 (Plan)、毛孩數量 (Pets)。
  - **僅允許調整**：報價金額 (Adjustment Amount) 與調整原因。
  - **變更路徑**：若飼主或保母欲修改日期/方案，必須執行 `CANCELLED` 後重新下單。
- **CONFIRMED 後 (合約成立)**：
  - 所有的變更必須進入 `MODIFYING` 狀態進行正式協商 (PRD-016)。
  - **支持雙向變更**：允許增加/減少天數或次數。
  - **補款機制**：若變更導致總額增加，訂單將回流至 `PENDING_PAYMENT` 等待支付差額。

---

## 4. 核心引擎狀態機 (Order Lifecycle State Machine)
本圖定義了訂單從「預約」到「結案/取消」的所有合法轉移路徑。所有的 SD 模組設計均必須符合此狀態轉移邏輯。

```mermaid
stateDiagram-v2
    direction TB

    [*] --> PENDING: [005] 飼主提交申請
    
    %% 預約評估階段
    PENDING --> PENDING: [006] 保母要求回填問卷
    PENDING --> PENDING_PAYMENT: [006] 保母點擊【送出報價】<br/>(接受或手動調價)
    PENDING --> CANCELLED: [005/006] 保母點擊【婉拒】<br/>或 飼主點擊【撤回】
    
    %% 支付階段
    PENDING_PAYMENT --> PAID: [007] 飼主上傳【線下憑證】
    PENDING_PAYMENT --> CONFIRMED: [015] 飼主完成【線上支付】<br/>(自動觸發快照)
    PENDING_PAYMENT --> CANCELLED: [007/015] 逾期或主動取消
    
    %% 入帳確認
    PAID --> CONFIRMED: [007] 保母點擊【確認入帳】<br/>(手動觸發快照)
    PAID --> PENDING_PAYMENT: [007] 保母點擊【憑證有誤】<br/>(退回重傳)
    
    %% 執行與變更階段
    CONFIRMED --> IN_PROGRESS: [008] 行程首日抵達
    CONFIRMED --> MODIFYING: [016] 申請變更
    CONFIRMED --> CANCELLED: [016] 預約取消
    
    IN_PROGRESS --> COMPLETED: [009] 自動結案
    IN_PROGRESS --> MODIFYING: [016] 申請變更
    IN_PROGRESS --> DISPUTED: [009] 回報爭議
    
    %% 協商分支詳解
    state MODIFYING {
        direction TB
        M_VOTE: 雙方協商中
        M_DONE: 達成共識
        M_FAIL: 協商破裂
        M_VOTE --> M_DONE
        M_VOTE --> M_FAIL
    }

    MODIFYING --> CONFIRMED: [016] 協商完成 (無差額) <br/> 直接恢復
    MODIFYING --> REFUND_VERIFY: [016] 協商完成 (需退款) <br/> 等待保母上傳線下退款憑證
    MODIFYING --> PENDING_PAYMENT: [016] 協商完成 (需補款) <br/> 等待飼主支付差額
    MODIFYING --> CANCELLED: [016] 協商破裂 或 全額退款取消

    REFUND_VERIFY --> CONFIRMED: [016] 飼主確認收到退款 <br/> 恢復預約成功
    REFUND_VERIFY --> IN_PROGRESS: [016] 飼主確認收到退款 <br/> 恢復服務中
    
    DISPUTED --> COMPLETED: [009] 調解完成
    
    COMPLETED --> [*]
    CANCELLED --> [*]
```

---

## 4. SD 執行進度清單

### [第一階段] 核心引擎設計 (連環實裝進行中)
- [x] **SD-005: 預約送單與併發控制** (✅ **Implemented**)
- [x] **SD-006: 報價審核與金額快照** (✅ **Implemented**)
- [x] **SD-000: 身分驗證與權限控管 (Auth)** (✅ **Implemented**)
- [x] **SD-009: 服務完成與帳務歸屬** (✅ **Implemented**)
- [x] **SD-016: 異常中斷與退款邏輯** (✅ **Implemented**)
- [x] **TS-Core: 訂單全生命週期測試案例** (✅ **Implemented**)

### [第二階段] 支撐實體設計 (垂直切片)
- [x] **SD-021: 保母飼主記事本與媒體庫** (✅ **Implemented**)
- [x] **SD-022: 行程照護日誌與多媒體回報** (✅ **Implemented**)
- [x] **SD-003: 服務方案管理**
- [x] **SD-002: 毛孩資料管理**
- [x] **SD-001: 帳號 Profile 與門禁設定**
...

### [第三階段] Close Beta 必要模組 (MVP Completion)

> **決策背景 (2026-05-30)**：Close Beta 階段不接線上支付 (SD-015)。
> 訂單付款走 PRD-007 線下流程；SaaS 訂閱方案由後台 Admin API 手動開通，取代 PRD-012/015 的付費流程。

**執行優先序：**

| 順序 | SD | 原因 |
|:---:|---|---|
| 1 | **SD-007** 線下付款 | ✅ **Implemented** (已完成前後端實作與 E2E 驗證) |
| 2 | **SD-008** 服務執行 | ✅ **Implemented** (已完成前後端實作與 E2E 驗證) |
| 3 | **SD-017** 保母 KYC | ✅ **Implemented** (已完成前後端實作與審核面板) |
| 4 | **SD-014** 通知中心 | ⚪ Superseded（由 SD-NOTIFY 取代，2026-12-12） |
| 5 | **SD-018** 保母公開檔案 | ✅ **Implemented & COMPLIANT** (已完成前後端實作與 E2E 驗證) |
| 6 | **Admin Subscription API** | 🟡 手動開通 beta 用戶 SaaS 方案，無需獨立 SD |


---

- [x] **SD-007: 線下付款憑證上傳與確認** (✅ **Implemented**)
  - ~~🔴 Blocking：`PENDING_PAYMENT → PAID → CONFIRMED` 路徑缺失，報價後訂單無路可走。~~ (已打通核心流程)
  - 對應 PRD：`PRD-007-offline-payment.md`（已完成 SA）
- [x] **SD-008: 服務執行與 Check-in** (✅ **Implemented**)
  - ~~🔴 Blocking：`CONFIRMED → IN_PROGRESS` 觸發機制缺失，SD-009 自動結案永遠無法啟動。~~ (已打通核心流程，完成 E2E 驗證)
  - 對應 PRD：`PRD-008-service-execution.md`（已完成 SA）
- [x] **SD-017: 保母實名認證與資格審查 (KYC)** (✅ **前後端全端 Implemented & COMPLIANT**)
  - 🟡 Close Beta 信任基礎：無身份驗證機制，飼主無法判斷保母可信度，beta 反饋嚴重失真。
  - 對應 PRD：`PRD-017-sitter-kyc.md`（已完成 SA / SD 9 輪 Review / 實作 2 輪 Audit / 全綠）
  - 後端：SUSPENDED 阻擋重提、JOIN 防 N+1、profiles @Version 樂觀鎖、Partial Unique Index、AFTER_COMMIT 通知
  - 前端：`SitterKycSubmit`（5 狀態分支 + 5MB 驗證 + Idempotency-Key）、`AdminKycList`（分頁待審 + 停權/解停工具）、`AdminKycDetail`（Promise.all 並行 Signed URL 媒體預覽 + Approve/Reject）
- [ ] **SD-014: 通知中心與訊息範本** (🟡 **舊版，待 SD-NOTIFY 取代**)
  - 2026-12-11：PRD-014 已全面重寫（兩層依對象彙整、站內必寫、範本存資料庫等），舊 SD-014 / TS-014 不再是有效規格，僅作現況參考；SD-NOTIFY 核准後 SD-014 改 `Superseded`，TS-014 依新版 PRD-014 重寫。
  - 舊版實作（現況）：未讀 Badge、下拉選單、分頁通知中心、通知偏好（ACCOUNT_AUTH 卡控）及保母端置頂 KYC Banner。
  - 對應 PRD：`PRD-014-notification-center.md`（2026-12-11 重寫，2026-12-12 Approved）；舊 [SD-014-notification-center.md](file:///Users/will_chiang/Widget_home/cat-sitter-project/docs/sd/SD-014-notification-center.md) 待 SD-NOTIFY 取代，舊 [TS-014-notification-center.md](file:///Users/will_chiang/Widget_home/cat-sitter-project/docs/test-scenario/TS-014-notification-center.md) 待依新版 PRD-014 重寫
- [x] **SD-018: 保母公開檔案與標籤管理** (✅ **前後端全端 Implemented & COMPLIANT**)
  - ✅ **已完成**：完成 [SD-018-public-profile-management.md](file:///Users/will_chiang/Widget_home/cat-sitter-project/docs/sd/SD-018-public-profile-management.md) 的全端實作，包括 GCS 事務外上傳以防 DB 連接長鎖、標籤長度 10 字硬卡控、防 TOCTOU 獨佔鎖與 E2E 測試 Toggle 狀態防污染。後端單元測試與 Playwright 測試皆順利綠燈。
  - 對應 PRD：`PRD-018-public-profile-management.md`（已完成 SA）
- [x] **Internal Admin Subscription API** (✅ **Implemented**)
  - 實作 `GET /api/admin/subscriptions/{sitterId}` 查詢 + `POST /api/admin/subscriptions/{sitterId}` 覆寫，受 `hasRole('ADMIN')` 保護，寫入 `ADMIN_SUBSCRIPTION_SET` 審計日誌。無需獨立 SD 文件。

### [第四階段] Open Beta 實作 (商用擴展進行中)
- [ ] **SD-015: 線上支付與金流整合** (🟡 **Designing**)
  - 對應 PRD：`PRD-015-payment-integration.md`
  - 任務：串接第三方金流、Webhooks 簽章驗證、代收代付撥款紀錄（T+3）與高精度整數運算。
- [ ] **SD-012: SaaS 訂閱管理與 UI** (🔴 **Pending SD-015**)
  - 現行（2026-10，fix-batch10 H1）：正式站只有管理員能開通（上方 Internal Admin Subscription API）；保母自助切換端點 `/api/sitter/gatekeeper/subscription/mock` 改為 `@Profile("!prod")`，正式站 404（2026-10-25 fix-batch12 J4 再收斂為白名單 `@Profile("local")`）；保母端移除「模擬升級」按鈕。細節見 SD-001「訂閱等級查詢與開通」。
- [x] **SD-013: 工作日誌媒體生命週期管理** (✅ **Implemented & COMPLIANT**)
  - 對應 PRD：`PRD-013-media-retention.md`
  - 任務：設計 GCS 批次物理刪除排程、SaaS 方案升級追溯展延演算法、以及前端逾期佔位盒。



---

## 3. 全域設計基準
在開始任何模組設計前，必須參考：
- [SD-GLOBAL-SPEC (技術憲法)](./SD-GLOBAL-SPEC.md)
- [SD-ERD (核心資料模型)](./SD-ERD.md)
