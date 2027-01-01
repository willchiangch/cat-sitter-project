# 貓咪保母 PWA - PRD 撰寫規劃 (SA 功能性需求總表)

依據業務需求與 SaaS 四級訂閱架構，將系統拆分為以下 20 份獨立的 PRD。

---

## 🚀 迭代開發藍圖 (Implementation Roadmap)

本專案採三階段迭代開發，確保以最快速度驗證核心業務價值。

### Phase 1：核心閉環 (Minimum Viable Loop)
**目標**：建立第一個完整的服務流程，支援線下交易，完成產品價值交付。
- **開發重點**：PRD-000, 001, 018, 002, 003, 005, 006, 007, 008, 009。
- **核心價值**：保母上架 -> 飼主預約 -> 線下支付 -> 服務執行 -> 結案回報。

### Phase 2：商用擴展 (Commercial Scalability)
**目標**：建立商業獲利模式、法律防禦與異常處理機制。
- **開發重點**：PRD-017 (KYC), 015 (線上支付), 012 (SaaS 訂閱), 016 (訂單變更), 020 (管理後台), 013 (儲存管理)。
- **核心價值**：信任基礎、平台營收、例外自動化、運維工具。

### Phase 3：生態與優化 (Growth & Network Effect)
**目標**：提升使用者留存、建立引薦網絡與極致體驗。
- **開發重點**：PRD-010 (信任圈), 011 (行事曆同步), 014 (通知中心), 019 (我的最愛), 004 (自訂問卷優化)。
- **核心價值**：網路效應、生產力工具、品牌忠誠度。

---

## PRD 文件對照表 (Document Index)


## 核心設定模組 (Core)

0. **`PRD-000-auth-login.md`**: 帳號註冊與登入認證
   - 包含 Email/Google 登入、生物辨識、**帳號註銷 (軟刪除)** 與 Email 驗證碼 (OTP)。
1. **`PRD-001-role-profile.md`**: 角色切換與預約門禁名單（2026-12-19 依審查第 1~4 輪改寫，歸屬 SD-IDENTITY，Approved 2026-12-19）
   - 角色切換（OWNER / SITTER）與確認後建立第二個 profile、預約門禁黑 / 白名單（以 Email 識別）、熟客名單（保母登錄）設定（送單免填效果由 PRD-005 定義；baseline、PRD-005、PRD-006 已修訂，與本卡 2026-12-19 同批核准；與 SD-ORDER 同一次發布）。飼主地址無需求出處，不做；飼主資料歸 PRD-000。
2. **`PRD-017-sitter-kyc.md`**: 保母實名認證與資格審查 (KYC)
   - 身分證與自拍照上傳、管理員審核、接單資格解鎖 (`VERIFIED`)。
3. **`PRD-018-public-profile-management.md`**: 保母公開檔案與標籤管理（Approved 2026-12-07；2026-12-24 BR-9 補保母清單例外，退回 In Review；2026-12-25 重新核准 Approved）
   - 自我介紹、大頭貼、自訂標籤、服務區域、**公開/隱藏狀態切換與呈現邏輯**。
4. **`PRD-002-pet-management.md`**: 毛孩資料與注意事項管理
   - 多種寵物種類 (狗貓鳥鼠等) CRUD、生活習性注意事項、協作編輯紀錄。
5. **`PRD-003-service-plans.md`**: 保母服務方案設定
   - 方案 CRUD、時長、適用寵物、生效區間、**特定檔期控制 (專業版以上)**、白名單綁定。
6. **`PRD-004-questionnaire.md`**: 事前問卷設定
   - 問卷題目 CRUD、排序、對應不同服務方案之彈性調用。
7. **`PRD-019-favorite-sitters.md`**: 飼主保母清單（我的最愛）（歸 SD-SUPPLY）
   - 預約頁 ♥ / 保母代碼 / 送單自動加入、50 位上限、卡片狀態 = 該飼主的 `bookability`（不揭露隱藏或封鎖）、不通知保母。
7.1 **`PRD-021-care-notes-and-media.md`**: 保母飼主記事本與媒體庫
   - **核心記事 (6 大項分類)**、**拖拽排序與自動序號**、**記事模板 (上限 3)**、**環境說明媒體庫 (上限 20)**。

## 訂單生命週期 (Order Lifecycle)

> 2026-11-21 重建：以下訂單交易相關 PRD 依 `docs/sa/00-DOMAIN-BASELINE.md` 重寫，歸屬 SD-ORDER（收款帳號歸 SD-SUPPLY）。

8. **`PRD-005-public-booking.md`**: 公開預約頁與送出預約（O1）
   - 可預約判斷與門禁、日期群組 / 方案 / 後端試算、月接單上限、緊急單評估期限、自我預約禁止。
8.1 **`PRD-026-owner-withdraw-booking.md`**: 飼主撤回預約（付款前，O3 OWNER / O6）
9. **`PRD-006-order-evaluation.md`**: 保母評估、事前問卷與報價（O2）
   - 問卷子狀態與熟客 / 熟客名單（保母登錄）免填顯示、原價 / PRO+ 手動調價、報價時快照、建立首次收款 payment。
9.1 **`PRD-027-order-decline-expiry-cancel.md`**: 保母婉拒、評估逾期與付款前保母取消（O3 SITTER / O4 / O7）
10. **`PRD-007-offline-payment.md`**: 線下付款憑證上傳與核對（Approved 2026-11-22；2026-12-28 退款帳號提示依角色 / 狀態修訂，退回 In Review，同日再核准 Approved；2026-12-29 AC-1.2 子句歸位，退回 In Review，同日再核准 Approved；2027-01-01 收款帳號快照當事人限 `UNPAID` / `SUBMITTED`，退回 In Review，同日再核准 Approved）
    - payment / submission 共通行為、首次付款期限與提醒、待核對升級、O5 / O8 / O16。
10.1 **`PRD-025-sitter-payout-account.md`**: 保母收款帳號設定（歸 SD-SUPPLY）
11. **`PRD-008-service-execution.md`**: 行程生命週期：開始、結束、系統關閉與行程檢視（歸 SD-FULFILL）
11.1 **`PRD-028-visit-sop-checklist.md`**: 行程單日 SOP 檢核項（歸 SD-FULFILL）
12. **`PRD-009-order-completion.md`**: 結案、服務爭議與保母帳務總覽（歸 SD-FULFILL；O11–O13 API 由 SD-ORDER 提供；2027-01-01 服務期間改首末有效行程、無有效行程退回原預約首末日（BR-27），Approved → In Review，同日再核准 Approved）
13. **`PRD-016-order-modification-cancellation.md`**: 訂單變更：發起、報價與協商期限
13.2 **`PRD-023-order-modification-settlement.md`**: 訂單變更：飼主回應、補款、退款與結清（含 O10）
13.3 **`PRD-024-order-modification-dispute.md`**: 訂單變更：款項爭議（O14）與協商期間的訂單限制
13.1 **`PRD-022-care-log.md`**: 照護日誌與多媒體（歸 SD-FULFILL；結束行程後 24h 內送出、媒體額度依報價快照）

## 進階系統與平台模組 (Advanced)

14. **`PRD-010-trust-circle-referral.md`**: 信任圈與婉拒後轉介（歸 SD-TRUST；Approved 2026-12-24，同日 BR-13 / AC-3.3 轉介 Email 改單一「前往查看」連結，退回 In Review；2026-12-25 重新核准 Approved）
    - 雙向同意信任邀請（Email 邀請一律 202、每次送出皆記錄於已送出清單、註銷連帶解除）、婉拒後轉介（PRD-027 兩步驟）、候選只列對該飼主 `BOOKABLE` 的夥伴、轉介通知與推薦語。
15. **`PRD-011-calendar-sync.md`**: 行事曆自動同步模組
    - Google OAuth、實體映射、雙向同步、**異動自動通知飼主**。
16. **`PRD-012-platform-subscription.md`**: 平台 SaaS 訂閱方案與權限鎖定
    - 四級方案定義、配額計量、**降級強制下架保護**、**取消訂單配額返還**。
    - 2026-12-24 併入 PRD-020 原「人工開通 / 展期」：主流程 D（ADMIN 設定等級與到期日、原因必填、`ADMIN_SUBSCRIPTION_SET` 稽核；不做折扣碼）。其餘段落仍為舊版 Draft。
17. **`PRD-013-media-retention.md`**: 工作日誌媒體生命週期管理
    - **依訂單成交時方案快照保留檔案**、升級追溯延長、降級保護。
18. **`PRD-014-notification-center.md`**: 通知中心、Email 投遞與通知偏好（2026-12-11 全面重寫，歸屬 SD-NOTIFY，2026-12-12 Approved；2026-12-24 回寫 PRD-010 / 019 / 020 / 012 D.6 事件與 `REFERRAL` 類別，退回 In Review；2026-12-25 重新核准 Approved）
    - 通知 outbox 與 Email 排程投遞、依對象彙整的兩層通知中心、類別 × Email 偏好與不可關閉類別、已核准 PRD 的通知事件清單。
19. **`PRD-015-payment-integration.md`**: 線上支付與金流整合
    - **TWD 貨幣整數儲存 (INT)**、D+3 撥款、**退款手續費平台吸收**、銀行帳戶綁定。
20. **`PRD-020-admin-dashboard.md`**: ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解（2026-12-24 拆卡改寫，Approved 2026-12-24；同日 §4.6 / AC-2.3 補「已匯出退款補登」加註，退回 In Review，待重新核准；歸屬 SD-ORDER，使用者決定 2026-12-24，00-SD-PLAN 已回寫；2026-12-25 重新核准 Approved；2026-12-26 AC-2.1 前提修正退回 In Review，同日再核准 Approved；2026-12-27 新增 `endedReason=ADMIN_MEDIATED`「平台調解結束」顯示與 AC-3.6，退回 In Review，同日再核准 Approved；2026-12-28 調解結束變更的協商頁差額加註「（未執行）」與 AC-3.7，退回 In Review，同日再核准 Approved）
    - 後台導覽（PWA `/admin/*`）、待辦清單、訂單唯讀頁、O16 作廢畫面、O15 / O17 調解（調解依據必填、`ADMIN_ADJUSTMENT` 登記、`ORDER_MEDIATED` 通知）與調解結果呈現。KYC / 停權（PRD-017）、敏感詞（PRD-018）、訂閱開通（PRD-012 主流程 D）、保母管理與信用指標（PRD-029）只放入口。不做：警告、ADMIN 註銷他人、停權凍結訂閱、線上退刷、憑證上傳、折扣碼。
21. **`PRD-029-sitter-trust-score.md`**: 保母管理清單與內部信用指標（2026-12-24 自 PRD-020 主流程 E 拆出，Approved 2026-12-24；歸屬 SD-TRUST）
    - ADMIN 保母清單（Email 搜尋、KYC / 停權 / 指標 / 高風險，取代 SD-TRUST CQ-6 的 sitterId 過渡入口）；指標初始 100、下限 0、增減非 0、原因必填、低於 60 只標「高風險」不觸發自動動作、前台不可見、稽核同交易。
