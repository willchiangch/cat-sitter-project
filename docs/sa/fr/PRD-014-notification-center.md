# PRD-014: 通知中心、Email 投遞與通知偏好

| 項目 | 內容 |
|------|------|
| 狀態 | Approved |
| 建立日期 | 2026-05-09（2026-12-11 全面重寫） |
| 歸屬 SD | SD-NOTIFY（見 `docs/sd/00-SD-PLAN.md` §0；取代舊 SD-014） |
| 測試情境 | TS-014 |
| 相依 PRD | 觸發來源（本卡只負責投遞、呈現與偏好，事件本身由各卡定義）：PRD-005、006、007、016、020、023、024、026、027（SD-ORDER）；PRD-008、009、022（SD-FULFILL）；PRD-010、017（SD-TRUST）；PRD-025（SD-SUPPLY）；PRD-019（不通知，§4.4）。尚未核准、核准後再併入事件清單：PRD-012（訂閱提醒、鎖定通知；ADMIN 人工設定訂閱的通知 N-49 已由 baseline §3.6 規定，見 §4.4 B 表）、PRD-013（媒體到期提醒）、PRD-021（照護記事 / 媒體庫）、PRD-000（帳號註銷）。角色切換操作：PRD-001 |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（角色、同一時間只以一個角色操作、`ROLE_MISMATCH`）、§1.2（身分取自 token；他人資源 403、不存在 404）、§2.1 / §2.2（方案矩陣無通知列；訂閱鎖定通知受影響飼主 CQ-19）、§3.2（各轉移「通知雙方 / 通知保母」）、§3.4（變更逾時通知雙方）、§3.6（通知：不可關閉類別 CQ-73、outbox = `notifications`、`enqueue()` `MANDATORY`、Email 排程搶單、Resend `Idempotency-Key`、5 次指數退避、4xx 直接失敗但 429 / 408 除外 CQ-33 / CQ-52；外部 I/O 不在交易內；排程規則）、§3.7（錯誤碼、判斷順序）、§5（UTC 儲存、Asia/Taipei 顯示）；`docs/sa/nfr/03-SECURITY.md`（NFR-003）SEC-WEB-5 [1][2][3]、SEC-WEB-6 [3] |

> 一張 PRD = 一個可獨立驗收的功能。本卡 3 個子模組：通知產生與 Email 投遞、通知中心（檢視與已讀）、通知偏好。
> 共用概念只引用 DOMAIN-BASELINE。各事件的**觸發條件、收件者、文案**屬觸發來源 PRD（§4.4 只彙整，不重新定義）；本卡定義的是所有事件共用的投遞、呈現與偏好規則。
> CQ-1~23 已由使用者 2026-12-11 決定、CQ-24~26 已由使用者 2026-12-12 決定（全部採建議預設值），引用處標「CQ-n（使用者 決定日期）」。CQ-27、CQ-28 為 2026-12-24 回寫新增，已由使用者 2026-12-24 決定。

---

## 1. 背景與目的

訂單、付款、變更、履約、KYC、收款帳號等流程都會在狀態轉移時通知當事人（§4.4 共 44 個已核准事件）。這些通知目前由各模組各自呼叫、規則分散在 8 份 SD 與過渡契約（SD-GLOBAL-SPEC §4.4、SD-TRUST CQ-2）中，舊卡（2026-05 Draft）沒有出處也沒審過。本卡統一定義：通知如何隨轉移可靠產生、Email 如何投遞與重試、使用者在保母 / 飼主兩種模式下如何依「對象」檢視通知（BR §5.8），以及哪些通知可以關閉 Email。

## 2. 使用者故事

- **US-1** 身為保母，我希望通知依「飼主」彙整，點進某位飼主就看到與他相關的所有訂單動態，以便快速處理同一位客人的事（BR §2.1、§5.8；frontend-spec 保母端 §4）。
- **US-2** 身為飼主，我希望通知依「保母」彙整，點進某位保母就看到他的報價與服務狀態（BR §2.2、§5.8；frontend-spec 飼主端 §4）。
- **US-3** 身為同時是保母與飼主的使用者，我希望切到哪個身分就只看到那個身分的通知，但另一個身分有新通知時能看到提示。
- **US-4** 身為使用者，我希望能關閉不重要通知的 Email，但付款期限、帳號安全這類關鍵通知不會因此漏掉。
- **US-5** 身為使用者，我希望 Email 寄送失敗時站內仍看得到通知，且主操作不會因寄信失敗而失敗。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 檢視通知中心（第一層 / 第二層）、未讀數 | 本人、收件角色 = OWNER 的通知 | 本人、收件角色 = SITTER 的通知 | ✗（CQ-16） | ✗ | 無（四級相同） |
| 標記單則已讀 | 本人且收件角色 = OWNER 的通知 | 本人且收件角色 = SITTER 的通知 | ✗ | ✗ | 無 |
| 全部標為已讀 | 本人、目前角色 | 本人、目前角色 | ✗ | ✗ | 無 |
| 查詢 / 修改通知偏好 | 本人（帳號層級，CQ-6） | 本人（帳號層級，CQ-6） | ✗ | ✗ | 無 |
| 產生通知（`enqueue`） | 不開放 API；由觸發模組在轉移交易內呼叫 | 同左 | 同左 | — | — |
| Email 投遞排程（C11）、通知清理排程 | 不開放；`/api/internal/cron/*` 帶 `X-Internal-Secret` | 同左 | 同左 | — | — |

- 「目前角色」= token 的 `currentRole`，不接受客戶端參數覆寫（baseline §1.1、§1.2）。
- 他人通知 → 403 `FORBIDDEN`；本人但收件角色與 token 角色不同 → 403 `ROLE_MISMATCH`（CQ-19）；不存在 → 404 `NOT_FOUND`（baseline §1.2）。

## 4. 主流程

### 4.1 通知產生與 Email 投遞

1. 觸發模組（SD-ORDER / SD-FULFILL / SD-TRUST / SD-SUPPLY）在狀態轉移交易內呼叫 `NotificationService.enqueue()`（傳播 `MANDATORY`），每位收件者一則，帶：收件者、收件角色（OWNER / SITTER）、對象使用者（可空，BR-12）、事件類型、類別、是否不可關閉、關聯訂單（可空）、站內連結路徑、範本參數（BR-1）。
2. 系統以範本渲染標題與內容，寫入一列站內通知（一律寫入，BR-2），同時決定 Email 投遞狀態：收件者已註銷 → 不寄送（已註銷）；不可關閉 → 待寄送；可關閉 → 依收件者該類別 Email 偏好（開 → 待寄送；關 → 不寄送（偏好））（BR-3、BR-24）。
3. 轉移交易提交 → 站內通知立即可見；交易回滾 → 通知一併不存在。
4. Email 投遞排程 C11（每 5 分鐘，SD-ORDER D5）以「搶單」方式取出到期的待寄送列；寄送前重驗收件者，已註銷 → 不寄送（已註銷）；測試網域 → 不寄送（測試帳號）；其餘在交易外呼叫 Resend，`Idempotency-Key = 通知 id`（BR-5）：
   - 2xx → 已寄送。
   - 429 / 408 → 嘗試次數 +1，有 `Retry-After` 依其排下次時間，否則依指數退避；第 5 次仍失敗 → 失敗。
   - 其他 4xx → 失敗，不重試。
   - 5xx / 逾時 / 網路錯誤 → 嘗試次數 +1，依指數退避排下一次；第 5 次仍失敗 → 失敗。
5. Email 投遞結果不回寫觸發模組、不影響已提交的轉移（baseline §3.6、CQ-33）。

### 4.2 通知中心

1. 使用者在目前角色的底部導覽「通知」進入第一層（BR §5.8；frontend-spec §4）：
   - 保母模式依「飼主」彙整，飼主模式依「保母」彙整；群組 = 通知的「對象使用者」（BR-12）。每個群組顯示對象顯示名稱（對象已註銷時顯示「已註銷使用者」）、群組未讀數、最新一則的標題與時間。
   - 沒有對象使用者的通知（KYC、收款帳號等）歸入「平台通知」群組，只在第 1 頁置頂（BR-13、BR-16）。
   - 對象群組依其最新通知時間由新到舊排列，分頁單位為群組（BR-16）。
2. 點群組進入第二層：該對象相關的通知由新到舊，分頁單位為通知；每則顯示標題、內容、時間（Asia/Taipei `YYYY-MM-DD HH:mm`）、未讀標示；頁首有返回按鈕（frontend-spec §4「需有返回按鈕」）。
3. 點單則 → 標為已讀，導向該則的站內連結（BR-14、BR-17）。
4. 「全部標為已讀」只作用於目前角色的通知（BR-14）。
5. 底部導覽「通知」顯示目前角色的未讀數；另一角色有未讀時，角色切換入口顯示圓點（BR-15）。
6. 以網址直接開啟目標頁（Email「前往查看」連結、書籤、分享連結）時，不標已讀（BR-14）；任何帶 `/owner/`、`/sitter/` 前綴的路由與目前角色不同時，先提示是否切換（BR-25）。

### 4.3 通知偏好

1. 使用者在「我的」進入通知偏好頁，看到「訂單事務」、「信任圈與轉介」（`REFERRAL`，下方說明「保母夥伴邀請、婉拒後的轉介推薦」）與「帳號與安全」的 Email 開關（BR-18、CQ-13、CQ-27）。
2. `ACCOUNT_AUTH`（帳號與安全）開關停用並標示無法關閉（BR-18）；「訂單事務」開關下方說明關閉後仍會寄送的不可關閉通知（BR-4）。
3. 切換開關即送出；成功後只影響之後產生的通知（BR-3）。

### 4.4 通知事件清單（彙整，定義屬觸發來源）

> 「可關閉」= 收件者能否以偏好關閉該事件的 **Email**；站內一律寫入（BR-2）。類別：`ORDER_AFFAIR` 訂單事務、`ACCOUNT_AUTH` 帳號與安全、`REFERRAL` 信任圈與轉介（CQ-27）。「對象」= BR-12 的對象使用者：訂單類為該訂單的另一方，「平台」= 無對象（歸「平台通知」群組）。文案以觸發來源 PRD 字面為準，PRD 未給字面者由 SD-NOTIFY 擬定（BR-9）。

**A. 已核准 PRD 規定的事件（44 個）**

| # | 觸發 | 觸發來源 | 收件角色 | 對象 | 類別 | 可關閉 | 擁有 SD |
|---|------|---------|---------|------|------|-------|--------|
| N-01 | 送出預約（O1）「新預約申請」 | PRD-005 BR-16 | SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-02 | 保母報價（O2），未達付款提醒點 | PRD-006 BR-11 | OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-03 | 保母報價（O2），已過付款提醒點，同則附付款提醒 | PRD-006 BR-11 | OWNER | 訂單另一方 | ORDER_AFFAIR | 不可（付款提醒） | SD-ORDER |
| N-04 | 保母婉拒（O3 SITTER） | PRD-027 BR-2 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-05 | 飼主撤回（O3 OWNER、O6） | PRD-026 BR-6 | SITTER、OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-06 | 評估逾期取消（O4） | PRD-027 BR-2、baseline O4 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可（baseline CQ-73 明列依偏好） | SD-ORDER |
| N-07 | 付款前保母取消（O7） | PRD-027 BR-2 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-08 | 上傳付款 / 補款 / 退款憑證 | PRD-007 §4.1、BR-26 | 收款方 | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-09 | 首次付款確認（O5）「訂單啟動成功」 | PRD-007 BR-9；BR §3.6 步驟 6 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-10 | 憑證駁回（含原因） | PRD-007 §4.2、BR-26 | 付款方 | 訂單另一方 | ORDER_AFFAIR | 不可（憑證駁回） | SD-ORDER |
| N-11 | 付款提醒排程 | PRD-007 BR-13；BR §3.2 | OWNER | 訂單另一方 | ORDER_AFFAIR | 不可（付款提醒） | SD-ORDER |
| N-12 | 付款逾期取消（O8） | PRD-007 BR-26；BR §3.2 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 不可（付款逾期取消） | SD-ORDER |
| N-13 | 首次付款待核對升級 | PRD-007 BR-15；baseline §3.3 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-14 | ADMIN 作廢付款並取消（O16） | PRD-007 §4.4、BR-26 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 不可（ADMIN 作廢） | SD-ORDER |
| N-15 | 飼主發起變更 | PRD-016 §4.1、AC-1.1 | SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-16 | 保母發起變更（同時報價） | PRD-016 §4.2、AC-1.3 | OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-17 | 保母回覆變更報價 | PRD-016 §4.3、AC-2.1 | OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-18 | 保母拒絕變更（含原因） | PRD-016 BR-8 | OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-19 | 發起者撤回變更 | PRD-016 §4.4、AC-3.1 | 對方 | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-20 | 變更逾時 | PRD-016 §4.5；baseline §3.4 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-21 | 飼主同意變更（差額 0 / 補款含金額與期限 / 退款） | PRD-023 §4.1、BR-20、AC-1.1、AC-1.3 | 依分支：差額 0 雙方；補款 SITTER 與 OWNER；退款 SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-22 | 飼主拒絕變更 | PRD-023 §4.2 | SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-23 | 補款確認「補款已確認，變更已生效」 | PRD-023 §4.3 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-24 | 補款逾期（含系統退款時另通知保母） | PRD-023 §4.3 | OWNER、SITTER；系統退款 SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-25 | 退款確認「退款已確認，變更已完成」 | PRD-023 §4.4 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-26 | 變更結束後無有效行程取消（O10） | PRD-023 §4.5 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-27 | 款項爭議（O14） | PRD-024 §4.1 | 另一方（ADMIN 不通知） | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-28 | ADMIN 調解作廢 `SUBMITTED` 補款 | PRD-024 BR-15 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 不可（ADMIN 調解作廢補款；CQ-14） | SD-ORDER |
| N-29 | 殭屍行程系統關閉（同訂單同批合併） | PRD-008 BR-11、BR-18 | SITTER、OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-FULFILL |
| N-30 | 行程進行中逾時由系統結束 | PRD-008 BR-12、BR-18；baseline CQ-78 | SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-FULFILL |
| N-31 | 照護日誌送出 | PRD-022 BR-17 | OWNER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-FULFILL |
| N-32 | 飼主確認結案（O11） | PRD-009 BR-20；baseline CQ-82 | SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER（文案屬 PRD-009） |
| N-33 | 系統自動結案（O12） | PRD-009 BR-20；baseline CQ-82 | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-34 | 飼主回報服務問題（O13） | PRD-009 BR-20；baseline CQ-82 | SITTER（ADMIN 不通知） | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-35 | 收款帳號首次設定 | PRD-025 BR-11 | SITTER | 平台 | ACCOUNT_AUTH（CQ-13） | 不可（收款帳號變更） | SD-SUPPLY |
| N-36 | 收款帳號變更 | PRD-025 BR-8 | SITTER | 平台 | ACCOUNT_AUTH（CQ-13） | 不可（收款帳號變更） | SD-SUPPLY |
| N-37 | KYC 核准 | PRD-017 BR-19 | SITTER | 平台 | ACCOUNT_AUTH | 不可（KYC） | SD-TRUST |
| N-38 | KYC 退件（含原因與 KYC 頁連結） | PRD-017 BR-19 | SITTER | 平台 | ACCOUNT_AUTH | 不可（KYC） | SD-TRUST |
| N-39 | 停權（含原因） | PRD-017 BR-19 | SITTER | 平台 | ACCOUNT_AUTH | 不可（KYC） | SD-TRUST |
| N-40 | 停權通知未結束訂單的飼主（每位一則） | PRD-017 BR-19；baseline §2.2 | OWNER | 該保母（關聯訂單留空，CQ-20） | ORDER_AFFAIR（使用者決定 2026-12-07，SD-TRUST CQ-3） | 可 | SD-TRUST |
| N-41 | 解除停權（不含原因） | PRD-017 BR-19 | SITTER | 平台 | ACCOUNT_AUTH | 不可（KYC） | SD-TRUST |
| N-44 | 婉拒後轉介成功（`REFERRAL_RECOMMENDED`）：一次轉介 1 則站內 + 1 封 Email，不論選幾位；內容含原保母顯示名稱、推薦語（空白時省略）、全部被推薦保母的顯示名稱（純文字）；Email 只附 1 個「前往查看」連結（BR-7 既有常數）→ `/owner/referrals/{referralId}`，預約連結只在該頁；站內連結 = `/owner/referrals/{referralId}`；不做 Push | PRD-010 BR-13、BR-24（2026-12-24 核准）；SD-NOTIFY N-1（使用者決定 2026-12-24）；CQ-9 | OWNER（訂單 owner） | 原保母 | REFERRAL | 可 | SD-TRUST |
| N-47 | ADMIN 調解結案（O15 / O17，`ORDER_MEDIATED`）「平台已完成此訂單的調解，結果：{已結案 / 已取消}」 | PRD-020 BR-13（2026-12-24 核准） | OWNER、SITTER | 訂單另一方 | ORDER_AFFAIR | 可 | SD-ORDER |
| N-48 | 收到信任邀請（`TRUST_CIRCLE_INVITED`）：只對可投遞的邀請紀錄；每次建立（含再邀請）都發；含邀請者顯示名稱，連結信任圈管理頁 | PRD-010 BR-13、BR-22（2026-12-24 核准） | SITTER（受邀者） | 邀請者保母 | REFERRAL | 可 | SD-TRUST |

**B. baseline 規定、所屬 PRD 未核准（2 個）**

| # | 觸發 | 出處 | 收件角色 | 對象 | 類別 | 可關閉 | 備註 |
|---|------|------|---------|------|------|-------|------|
| N-42 | 訂閱逾期鎖定，通知受影響訂單的飼主 | baseline §2.2（CQ-19） | OWNER | 該保母（關聯訂單留空，CQ-20） | ORDER_AFFAIR（CQ-15） | 可（CQ-15） | 觸發屬 PRD-012（Draft）/ SD-BILLING；現況未實作 |
| N-49 | ADMIN 人工設定保母訂閱等級 / 到期日「平台已將你的方案調整為 {等級}，有效至 {到期日}」；FREE 為「平台已將你的方案調整為免費方案」 | baseline §3.6、CQ-73（2026-12-24 補）；PRD-012 主流程 D.6、CQ-D1（使用者決定 2026-12-24） | SITTER | 平台 | ACCOUNT_AUTH | 不可（ADMIN 人工設定訂閱） | 觸發屬 PRD-012（Draft）/ SD-BILLING；PRD-012 核准後移入 A 表 |

**C. 需求文件提及、所屬 PRD 未核准（3 個，非本卡規格，核准後併入 A 表）**

| # | 觸發 | 出處 | 所屬 PRD | 備註 |
|---|------|------|---------|------|
| N-43 | 訂閱續訂付款提醒（Email + 系統通知） | BR §5.7.2 | PRD-012（Draft） | 類別預計 `SUBSCRIPTION_MAINTENANCE` |
| N-45 | 行事曆授權失效「排程更新失敗通知」 | BR §5.4.1 | PRD-011（跳過，使用者決定） | 不實作 |
| N-46 | 照護媒體即將刪除提醒 | 舊 PRD-014 §2「服務紀錄」；現況實作 | PRD-013（Draft） | 現況以舊 `createNotification` 寫 `SERVICE_RECORD` |

- N-44、N-47 原列於 C 表，PRD-010、PRD-020 於 2026-12-24 核准後移入 A 表（編號不變）；N-48 為 PRD-010 新增事件。
- N-49 留在 B 表：觸發卡 PRD-012 仍為 Draft；PRD-012 核准後移入 A 表（編號不變）（使用者決定 2026-12-24）。
- 不通知：開始 / 結束行程、檢核項、日誌暫存 / 上傳 / 刪除（PRD-008 BR-18、PRD-022 BR-17、PRD-028 BR-11）；公開檔案（PRD-018 §9）；KYC 提交（SD-TRUST §7.2）；ADMIN 待辦（PRD-009 BR-20、PRD-024 BR-4）；加入 / 移除保母清單（PRD-005 BR-14、PRD-019 BR-9）；信任圈的不可投遞邀請紀錄、信任邀請接受 / 拒絕 / 撤回、移除夥伴、帳號註銷的連帶解除，以及被推薦保母（PRD-010 BR-13、BR-14、BR-23）。

## 5. 狀態轉移

本卡沒有訂單 / payment / 變更 / 行程的轉移。通知本身有兩個獨立狀態：

**站內已讀**：`未讀 → 已讀`（在通知中心點擊單則或全部已讀；從 Email 開啟不算；不提供改回未讀，BR-14）。

**Email 投遞**（業務狀態；括號內為現況欄位值，值域由 SD-NOTIFY 定案；「不寄送（已註銷）」為新增值）：

```mermaid
stateDiagram-v2
    direction LR
    [*] --> 待寄送: 不可關閉或偏好開啟，且收件者未註銷
    [*] --> 不寄送_偏好: 可關閉且偏好關閉，收件者未註銷
    [*] --> 不寄送_已註銷: 收件者已註銷
    待寄送 --> 已寄送: Resend 2xx
    待寄送 --> 待寄送: 5xx / 逾時 / 429 / 408，未滿 5 次
    待寄送 --> 失敗: 其他 4xx，或第 5 次仍失敗
    待寄送 --> 不寄送_測試帳號: 收件者為 @e2e-journey.test
    待寄送 --> 不寄送_已註銷: 寄送前重驗收件者已註銷
    已寄送 --> [*]
    失敗 --> [*]
    不寄送_偏好 --> [*]
    不寄送_測試帳號 --> [*]
    不寄送_已註銷 --> [*]
```

| # | 從 | 到 | 觸發者 | 前置條件 | 不符時 |
|---|----|----|-------|---------|-------|
| D1 | — | 待寄送（`PENDING`） | 觸發模組 `enqueue` | 收件者未註銷；不可關閉，或收件者該類別 Email 偏好開啟 | — |
| D2 | — | 不寄送（偏好）（`SKIPPED_PREFERENCE`） | 觸發模組 `enqueue` | 收件者未註銷；可關閉且偏好關閉 | — |
| D3 | 待寄送 | 已寄送（`SENT`） | C11 | 到期且搶單成功；Resend 2xx | 搶單失敗 → 跳過，由取得者處理 |
| D4 | 待寄送 | 待寄送（嘗試 +1、排下次時間） | C11 | 5xx / 逾時 / 網路錯誤，或 429 / 408；嘗試 < 5。429 / 408 有 `Retry-After` 時下次時間 = 本次時間 + `Retry-After`，否則指數退避 | — |
| D5 | 待寄送 | 失敗（`FAILED`） | C11 | 429 / 408 以外的 4xx；或第 5 次仍失敗 | — |
| D6 | 待寄送 | 不寄送（測試帳號）（`SUPPRESSED_TEST`） | C11 | 收件者 Email 為 `@e2e-journey.test`；不呼叫 Resend | — |
| D7 | — | 不寄送（已註銷）（新值，SD 定名） | 觸發模組 `enqueue` | 收件者已註銷（不論偏好與是否可關閉） | — |
| D8 | 待寄送 | 不寄送（已註銷） | C11 | 寄送前重驗收件者已註銷；不呼叫 Resend | — |

## 6. 業務規則

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 通知只能由觸發模組在狀態轉移交易內呼叫 `NotificationService.enqueue()` 產生（傳播 `MANDATORY`，無交易即拋例外）；轉移回滾則通知不存在；`enqueue` 拋例外則整筆轉移回滾（500）。每位收件者一則；合併規則（例：殭屍關閉同批合併、停權每位飼主一則）由觸發來源定義 | baseline §3.6（CQ-33、CQ-52）；PRD-008 BR-11；PRD-017 BR-19、EX-19 |
| BR-2 | 站內通知一律寫入，任何偏好都不能關閉站內通知 | 使用者決定 2026-11-22（PRD-008 BR-18、PRD-009 BR-20「站內必寫，Email 依偏好」）；PRD-017 BR-19、PRD-025 BR-8（站內 + Email） |
| BR-3 | Email 是否寄送在 `enqueue` 當下決定：不可關閉事件一律排入；可關閉事件依收件者該類別的 Email 偏好，未設定時用預設值（全部開啟）；之後改偏好不影響已產生的通知 | baseline §3.6、CQ-73；CQ-6、CQ-7（使用者 2026-12-11 決定） |
| BR-4 | 不可關閉（Email 不受偏好影響）的事件**只有** baseline CQ-73 所列：付款提醒（含併入報價通知的提醒）、付款逾期取消、憑證駁回、ADMIN 作廢（O16）、ADMIN 調解作廢 `SUBMITTED` 補款（PRD-024 BR-15）、收款帳號變更（含首次設定）、給保母的 KYC 通知（核准、退件、停權、解除停權）、ADMIN 人工設定訂閱等級 / 到期日的保母通知（N-49）。其餘全部依偏好。本卡不得自行擴充，擴充須改 baseline | baseline §3.6、CQ-73（2026-12-07、2026-12-11、2026-12-24 修訂）；PRD-025 BR-11；CQ-14（使用者 2026-12-11 決定） |
| BR-5 | Email 由排程 C11 搶單寄送（同一則同一時間只有一個執行者處理）；Resend 請求帶 `Idempotency-Key = 通知 id`。結果分類：2xx 成功；5xx / 逾時 / 網路錯誤以指數退避重試；429 / 408 視為暫時錯誤，有 `Retry-After` 依其排下次時間，否則指數退避；以上重試皆計入總嘗試最多 5 次；其他 4xx 直接失敗不重試。C11 每批之間節流，請求速率不超過 Resend 帳號上限（速率參數由 SD-NOTIFY 定，以模擬 Resend 計時的後端整合測試驗證，不列 AC）。寄送結果不影響觸發的轉移。C11 現行頻率每 5 分鐘 | baseline §3.6（CQ-33、CQ-52，2026-12-11 修訂）；CQ-18（使用者 2026-12-11 決定）；SD-ORDER §8 D5（Approved 2026-11-22） |
| BR-6 | 呼叫 Resend 不得在任何持有訂單鎖或主轉移的交易內 | baseline §3.6 外部 I/O |
| BR-7 | Email 內容：主旨 = 站內標題，以純文字處理並移除控制字元（含 CR / LF）；內文 = 站內內容並附「前往查看」連結；內文中的使用者輸入（顯示名稱、原因等）輸出到 HTML 時轉義；連結 = 設定值 `app.frontend-base-url` + 站內連結路徑，路徑參數做 URL 編碼、寫入 `href` 時做屬性轉義，不取自請求的 `Host` / `X-Forwarded-Host` | NFR-003 SEC-WEB-6 [3]、SEC-WEB-5 [3]；「附連結」為 CQ-10（使用者 2026-12-11 決定）；主旨與 `href` 處理為審查第 1 輪 S4 |
| BR-8 | 通知範本（標題、內容版型）存放於資料庫，以 Flyway 種子資料寫入，MVP 無後台編輯；觸發端只傳類型代碼與參數 | BR §3.2「內容版型需於資料庫設定」、BR §5.3「信件內容版型為共用，設定在資料庫中」；CQ-12（使用者 2026-12-11 決定） |
| BR-9 | 事件類型代碼與站內連結路徑由觸發模組 SD 定義；文案以觸發來源 PRD 字面為準，PRD 未給字面者由 SD-NOTIFY 擬定並於 SD 核准時由使用者確認 | SD-ORDER §7.2、SD-FULFILL §7.2、SD-TRUST §7.2（皆 Approved） |
| BR-10 | 通知內容（站內與 Email）不得含收款帳號完整值與戶名、證件或媒體網址；收款帳號只呈現「銀行代碼 + 帳號後五碼」 | PRD-025 BR-8；SD-ORDER §7.2；SD-FULFILL §7.2 |
| BR-11 | 每則通知有收件角色（OWNER / SITTER）。通知中心列表、未讀數、全部已讀只作用於 token `currentRole` 的通知，不接受客戶端以參數指定角色。單則標記已讀的錯誤判定順序（多個同時成立時回第一個）：(1) 401 `UNAUTHENTICATED`；(2) 403 `ROLE_MISMATCH`（端點層：token 角色不是 OWNER / SITTER，例 ADMIN）；(3) 404 `NOT_FOUND`（通知不存在）；(4) 403 `FORBIDDEN`（通知不屬本人，不論其收件角色）；(5) 403 `ROLE_MISMATCH`（資源層：通知屬本人但收件角色與 token 角色不同）；皆不改資料。例外：未讀數回應另含 `otherRoleHasUnread`（布林，不回數字），由後端依 token 使用者的另一個 profile 計算；沒有另一個 profile 時固定 `false` | BR §2.1、§2.2（兩種模式各有「通知」）；baseline §1.1（同一時間只以一個角色操作、`ROLE_MISMATCH`）、§1.2（身分取自 token）、§3.7 判斷順序（資源層角色判定在擁有者判定之後，2026-12-12 補）；CQ-4、CQ-19（使用者 2026-12-11 決定）；判定順序為審查第 2 輪 R2-I2 |
| BR-12 | 通知中心兩層：第一層保母模式依飼主、飼主模式依保母彙整；第二層為該對象相關的通知，由新到舊，需有返回按鈕。群組依據 = 通知的「對象使用者」欄位，由觸發模組在 `enqueue` 時填入，不從關聯訂單推導：訂單類通知 = 該訂單的另一方；N-40 / N-42（同一飼主一則、涵蓋多張訂單）= 該保母，關聯訂單留空 | BR §5.8；frontend-spec 保母端 §4、飼主端 §4；第二層資料來源 = `notifications`（CQ-1）；CQ-20（使用者 2026-12-11 決定） |
| BR-13 | 沒有對象使用者的通知歸入「平台通知」群組，與對象群組同樣有未讀數與第二層 | CQ-2（使用者 2026-12-11 決定） |
| BR-14 | 已讀只在通知中心點擊單則或「全部標為已讀」時寫入；進入第二層不自動標；以網址直接開啟目標頁（Email 連結、書籤、分享連結）不標已讀；「全部標為已讀」只作用於目前角色；已讀不可改回未讀；重複標記結果相同 | CQ-3、CQ-23（使用者 2026-12-11 決定） |
| BR-15 | 底部導覽「通知」顯示目前角色未讀數：0 不顯示，1–99 顯示數字，≥ 100 顯示「99+」；未讀數 API 回實際數字。`otherRoleHasUnread = true` 時角色切換入口顯示圓點（不顯示數字） | CQ-4（使用者 2026-12-11 決定） |
| BR-16 | 分頁：第一層分頁單位為對象群組、第二層分頁單位為通知，兩者每頁預設 20、上限 100，超過 → 400 `VALIDATION_FAILED`。「平台通知」群組只出現在第一層第 1 頁並置頂，不佔 20 筆名額。第一層群組顯示對象名稱、未讀數、最新一則標題與時間，依最新通知時間由新到舊排序。保留期限：建立滿 90 天的通知由每日清理排程刪除，不論已讀與 Email 狀態 | SD-GLOBAL-SPEC §2.8（分頁上限）；CQ-5、CQ-22（使用者 2026-12-11 決定） |
| BR-17 | 導向只允許站內相對路徑：以 `/` 開頭、第二字元不是 `/` 或 `\`、不含控制字元與空白、與目前 origin 相同；不符 → 不導向，改導預設頁（= 目前角色的通知中心），該則仍標已讀 | NFR-003 SEC-WEB-5 [1]（「改導預設頁」，本卡定預設頁為通知中心） |
| BR-18 | 偏好粒度 = 帳號 × 類別 × Email；不提供站內開關（BR-2）。偏好頁只顯示 `ORDER_AFFAIR`「訂單事務」、`REFERRAL`「信任圈與轉介」（說明「保母夥伴邀請、婉拒後的轉介推薦」）與 `ACCOUNT_AUTH`「帳號與安全」；`ORDER_AFFAIR`、`REFERRAL` 的 Email 可開關；`ACCOUNT_AUTH` Email 恆為開啟、不可修改。`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD` 代碼保留但不顯示，透過 API 修改 → 400 `VALIDATION_FAILED`，待 PRD-012 / 013 核准後開放 | `ACCOUNT_AUTH` 鎖定：PRD-017 BR-19、PRD-025 CQ-7；CQ-6、CQ-13（使用者 2026-12-11 決定）；隱藏類別 400 為審查第 1 輪 S5（由 CQ-13「不顯示」推得）；`REFERRAL` 開放：PRD-010 BR-13、BR-22（2026-12-24 核准，CQ-13「核准後顯示」）；顯示名稱與說明：CQ-27（使用者決定 2026-12-24） |
| BR-19 | ADMIN 不是任何通知的收件者；ADMIN 呼叫通知與偏好端點 → 403 `ROLE_MISMATCH`；ADMIN 只從待辦清單得知 O13 / O14 等事件 | PRD-009 BR-20、PRD-024 BR-4、baseline O13；CQ-16（使用者 2026-12-11 決定） |
| BR-20 | SaaS 四級（FREE / BASIC / PRO / ULTIMATE）通知行為完全相同；訂閱鎖定 / 停權不影響收通知、讀通知與改偏好 | baseline §2.1（方案矩陣無通知列）、§2.2（鎖定只擋新生意）；`sass-level-program.md` 無通知條目 |
| BR-21 | 時間以 UTC 儲存；畫面、站內內容與 Email 內的時間一律 Asia/Taipei，格式 `YYYY-MM-DD HH:mm`；金額格式依 SD-FRONTEND-SPEC §6.4.1（`$ 1,800`） | baseline §5；PRD-006 BR-11；SD-ORDER §7.2 |
| BR-22 | 測試資料：收件者 Email 為 `@e2e-journey.test` 時不呼叫 Resend，投遞狀態記「不寄送（測試帳號）」；站內照常寫入。C11 可帶 `?recipientUserId=`（只處理該收件者；該使用者 Email 不是 `@e2e-journey.test` → 404）、`?orderId=`（只處理該訂單的通知；訂單的飼主與保母**都**是 `@e2e-journey.test` 帳號才處理，否則 404）；兩者同帶取交集；404 時不處理任何資料 | SD-TRUST §7.2（使用者決定 2026-12-07）；SD-ORDER §11 C11；`orderId` 定義為審查第 1 輪 I4 |
| BR-23 | 觸發端的冪等回放、409 重送、排程重跑、被略過的轉移不產生通知（觸發模組負責）；投遞端保證同一則通知最多寄出一次成功的 Email | baseline §3.6；SD-ORDER §7.2；PRD-005 AC-3.4 |
| BR-24 | 已註銷帳號：`enqueue` 時收件者已註銷 → 投遞狀態直接為「不寄送（已註銷）」（D7）；C11 寄送前重驗，已註銷 → 待寄送轉為「不寄送（已註銷）」（D8），不呼叫 Resend；站內通知照寫、不影響觸發的轉移，隨保留期限刪除；註銷時不主動刪除既有通知。對象使用者已註銷時，群組名稱顯示「已註銷使用者」。註銷本身的定義依 PRD-000 | CQ-11、CQ-21（使用者 2026-12-11 決定） |
| BR-25 | 不判定使用者從哪裡進入（Email、書籤、分享連結、手動輸入一律相同）。進入任何帶角色前綴的路由時，前端依前綴判定路由角色：`/owner/` → OWNER、`/sitter/` → SITTER；其他前綴（例 `/orders/...`）不判定、不提示。路由角色與目前角色不同，且帳號擁有該角色的 profile → 顯示對話框「此頁面屬於{飼主 / 保母}身分，是否切換？」：確認 → 切換角色（PRD-001）後導向該路由；取消 → 不切換、不導向，改導目前角色的通知中心。不自動切換。帳號沒有該角色的 profile（含 ADMIN）→ 不提示，由該路由依其權限處理；本規則**不觸發** PRD-001 的動態建立 profile（Lazy Initialization），兩者關係由 PRD-001 改寫時確認。本規則是全站路由守衛，實作歸 SD-FRONTEND-SPEC 全域規則，SD-NOTIFY 的 AC-2.5 對應實作引用它（§9.2） | CQ-25（使用者 2026-12-12 決定）；CQ-10（使用者 2026-12-11 決定）；baseline §1.1（不自動切換角色）；以下為推導：取消時的導向（不導向以免撞 403 `ROLE_MISMATCH`）、「無該角色 profile 不提示」（無 profile 時切換不可行）、文案由 CQ-10 的「此通知屬於」改為「此頁面屬於」（CQ-25 擴大到非通知頁），三者待使用者核准 PRD 時一併確認；不觸發動態建立 profile 為審查第 3 輪 R3-S2 |
| BR-26 | 新版偏好上線時的既有資料轉換：使用者原有 `ORDER_AFFAIR` 列的 Email 值保留；`ACCOUNT_AUTH` Email 強制開啟；`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL` 的 Email 重設為開啟（`REFERRAL` 已由 2026-12-12 expand 的 migration V20261212_10 重設、2026-12-19 contract 再執行一次，舊值已不存在，不補救；本規則照已部署行為記錄）；舊站內欄位捨棄（不再讀寫）；沒有偏好列的使用者、或沒有某類別偏好列者，該類別沿用預設值（開啟） | CQ-24（使用者 2026-12-12 決定）；`REFERRAL` 重設：CQ-28 修訂、SD-NOTIFY CQ-17（使用者決定 2026-12-24）；缺某類別偏好列者用預設值：使用者 2026-12-24 確認 |

## 7. 例外處理

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入呼叫通知 / 偏好端點 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | 標記他人的通知已讀（BOLA） | 拒絕，不改資料 | 403 `FORBIDDEN` | 「無權限操作此通知」 |
| EX-3 | 通知不存在（含已被保留期限刪除） | 拒絕 | 404 `NOT_FOUND` | 重新載入列表 |
| EX-4 | ADMIN 呼叫通知中心或偏好端點 | 拒絕 | 403 `ROLE_MISMATCH` | ADMIN 後台無通知入口 |
| EX-5 | 以 OWNER token 帶 `role=SITTER` 等參數查他角色通知 | 忽略參數，只回 token 角色的通知 | 200 | 只看到目前角色 |
| EX-6 | SaaS 方案不足 | 不適用：四級行為相同（BR-20） | — | — |
| EX-7 | 樂觀鎖 409 | 不適用：通知與偏好只有本人能寫，同一使用者多裝置自我併發不處理（doc-conventions 已定案）；已讀與偏好為冪等覆寫，後寫者為準 | — | — |
| EX-8 | 重複送出（已讀、全部已讀、偏好同值） | 結果相同，不需 `Idempotency-Key` | 200 | 同第一次 |
| EX-9 | 狀態不允許：關閉 `ACCOUNT_AUTH` Email，或關閉任一類別站內 | 拒絕，偏好不變 | 400 `VALIDATION_FAILED` | 開關停用，不會送出 |
| EX-10 | 未知類別、不在偏好頁顯示的類別（`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`）、缺欄位、`size` > 100 或負數 `page` | 拒絕 | 400 `VALIDATION_FAILED` | — |
| EX-11 | Resend 5xx / 逾時 / 網路錯誤 | 指數退避重試，總嘗試 ≤ 5 次；觸發的轉移已提交，不回滾 | 原請求照常 2xx | 站內通知可見；Email 延後或未到 |
| EX-12 | Resend 429 / 408 | 暫時錯誤：有 `Retry-After` 依其排下次時間，否則指數退避；計入 5 次上限 | 原請求照常 2xx | 同 EX-11 |
| EX-13 | Resend 其他 4xx（含無效信箱、Resend 測試模式拒收未驗證收件者） | 直接失敗，不重試；不通知使用者、不停用信箱、不補寄（CQ-8） | 原請求照常 2xx | 只有站內通知 |
| EX-14 | `enqueue` 拋例外（範本不存在、必填參數缺） | 與轉移同交易，整筆回滾 | 500 `INTERNAL_ERROR` | 「系統忙碌，請稍後再試」 |
| EX-15 | 兩個 C11 同時執行（排程重疊、手動觸發） | 搶單：同一則只被一個執行者處理；另一者跳過；Resend 端以 `Idempotency-Key` 再擋一次 | 兩者 200 | 收件者只收到 1 封 |
| EX-16 | C11 或通知清理排程未帶 / 帶錯 `X-Internal-Secret` | 拒絕，不處理任何資料 | 403 `FORBIDDEN` | — |
| EX-17 | C11 帶 `recipientUserId` / `orderId` 指向非測試資料（定義見 BR-22） | 拒絕，不處理任何資料 | 404 `NOT_FOUND` | — |
| EX-18 | 點擊的連結目標已無權限或不存在（例：訂單已非本人可讀） | 通知照樣標已讀並導向；由目標頁依其 403 / 404 處理 | 目標端點 403 / 404 | 目標頁錯誤畫面 |
| EX-19 | 站內連結路徑不是站內相對路徑 | 不導向，改導目前角色通知中心，該則標已讀（BR-17） | 200 | 停留在通知中心 |
| EX-20 | 收件者已註銷（enqueue 時或寄送前） | 站內照寫；投遞狀態「不寄送（已註銷）」，不呼叫 Resend（BR-24） | 原請求照常 | — |
| EX-21 | 以 A 角色 token 標記本人 B 角色的通知已讀 | 拒絕，不改資料（BR-11） | 403 `ROLE_MISMATCH` | 正常畫面不會發生 |
| EX-22 | 進入另一角色的路由（Email 連結、書籤、分享連結），使用者在切換提示按取消 | 不切換、不導向目標，改導目前角色通知中心；通知不標已讀（BR-14、BR-25） | — | 目前角色通知中心 |
| EX-23 | GCS 失敗 | 不適用：通知不含檔案 | — | — |
| EX-24 | 已讀與保留期限清理同時處理同一則 | 清理先 → 已讀得 404；已讀先 → 清理照刪 | 200 / 404 | 404 時重新載入 |

## 8. 驗收標準（AC）

> 共用前提：保母 S、飼主 O 皆為非測試網域帳號（測試網域行為見 AC-1.7），除另述外偏好為預設值（全部開啟）。「C11 執行」= 帶正確 `X-Internal-Secret` 呼叫 Email 投遞排程。Email 投遞狀態以 SD-NOTIFY 定案的值斷言，下文括號為現況值。`enqueue` 在無交易時拋例外（BR-1 `MANDATORY`）由後端單元測試覆蓋，不列 AC。

### 子模組 1：通知產生與 Email 投遞

- [ ] **AC-1.1 (同交易寫入與回滾)**：情境 1：Given S 的訂單事務 Email 開啟，When O 對 S 送出預約成功（PRD-005 O1），Then S 有 1 則站內通知（類型 `NEW_BOOKING_REQUEST`、收件角色 SITTER、對象使用者 = O、類別 `ORDER_AFFAIR`、未讀），Email 投遞狀態為待寄送（`PENDING`）。情境 2：Given 注入「寫入通知後 O1 交易失敗」，When O 送出預約，Then 500，訂單 0 筆、通知 0 筆。情境 3：Given O1 的通知類型在範本表中不存在，When O 送出預約，Then 500 `INTERNAL_ERROR`，訂單與通知皆未寫入。對應：BR-1、BR-2、BR-12、EX-14
- [ ] **AC-1.2 (偏好判定：可關閉與不可關閉)**：情境 1：Given S 已關閉 `ORDER_AFFAIR` 的 Email，When O 送出預約，Then S 有 1 則站內通知，Email 投遞狀態為不寄送（偏好）（`SKIPPED_PREFERENCE`），C11 執行後 Resend 呼叫 0 次。情境 2：Given O 已關閉 `ORDER_AFFAIR` 的 Email、首次付款 payment `UNPAID`，When 付款提醒排程對該訂單發提醒（PRD-007 BR-13），Then O 有 1 則站內通知，Email 為待寄送。情境 3：Given 同上，When 付款逾期取消（O8），Then O 與 S 各 1 則站內，O 的 Email 為待寄送。情境 4：Given O 已關閉 `ORDER_AFFAIR` 的 Email，When 保母婉拒（O3，可關閉），Then O 的 Email 為不寄送（偏好）。對應：BR-2、BR-3、BR-4、D1、D2、§4.4 N-01、N-04、N-11、N-12
- [ ] **AC-1.3 (寄送成功與 Email 內容)**：Given 飼主顯示名稱為 `<img src=x onerror=alert(1)>\r\n`（若顯示名稱輸入端已擋控制字元，以資料注入建立），`app.frontend-base-url = https://wd-pet-sitter.web.app`，When S 婉拒該飼主的預約（N-04，S 收「您已婉拒 {飼主顯示名稱} 的預約」，id = N1）且 C11 執行，Then Resend 被呼叫 1 次、標頭 `Idempotency-Key = N1`、收件者為 S 的 Email、主旨（含飼主顯示名稱）不含 CR / LF；HTML 中該名稱的角括號為 `&lt;`、`&gt;`，不含可執行的 `<img` 標籤；Email 含「前往查看」連結 `https://wd-pet-sitter.web.app/sitter/orders/{orderId}`；以偽造 `X-Forwarded-Host: evil.example` 觸發同一流程時連結不變；N1 狀態已寄送（`SENT`）、嘗試次數 1，C11 回 200 且 `processed = 1`；When C11 再執行，Then Resend 對 N1 呼叫 0 次。收款帳號遮蔽沿用 PRD-025 AC-1.6。對應：BR-5、BR-7、BR-10、D3
- [ ] **AC-1.4 (暫時失敗重試與上限)**：情境 1：Given Resend 對 N1 一律回 503，When C11 第 1 次執行，Then N1 仍待寄送、嘗試次數 1、下次嘗試時間晚於本次執行時間；When 在下次嘗試時間前再執行 C11，Then 不呼叫 Resend；When 每次到期後執行，第 5 次仍 503，Then N1 失敗（`FAILED`）、嘗試次數 5，之後 C11 不再呼叫 Resend；觸發 N1 的訂單狀態不變、站內通知仍可見。情境 2：Given Resend 回 429 且 `Retry-After: 120`，When C11 於 T 執行，Then N1 待寄送、嘗試次數 1、下次嘗試時間 = T + 120 秒。情境 3：Given Resend 回 408（無 `Retry-After`），When C11 執行，Then N1 待寄送、嘗試次數 1，下次時間依指數退避。對應：BR-5、D4、D5、EX-11、EX-12
- [ ] **AC-1.5 (其他 4xx 直接失敗)**：Given Resend 對 N1 回 422（或 403，模擬測試模式拒收未驗證收件者），When C11 執行，Then N1 失敗、嘗試次數 1；When C11 再執行，Then 不呼叫 Resend；S 的站內通知不受影響、無任何告知使用者的通知。對應：BR-5、D5、EX-13
- [ ] **AC-1.6 (並行搶單與排程身分)**：情境 1：Given 1 則到期的待寄送 N1、Resend 回應延遲 3 秒，When 兩個 C11 同時執行，Then Resend 對 N1 的呼叫恰 1 次，N1 已寄送、嘗試次數 1，兩次 C11 皆回 200。情境 2：When 不帶或帶錯 `X-Internal-Secret` 呼叫 C11 或通知清理排程，Then 403 `FORBIDDEN`，所有通知的投遞狀態與資料列不變。對應：BR-5、EX-15、EX-16
- [ ] **AC-1.7 (測試網域抑制與範圍參數)**：情境 1：Given 收件者 T 為 `@e2e-journey.test` 帳號、有 1 則待寄送 N2，When C11 帶 `?recipientUserId={T}` 執行，Then Resend 呼叫 0 次、N2 為不寄送（測試帳號）（`SUPPRESSED_TEST`）、T 的站內通知照常存在。情境 2：When `recipientUserId` 為非 `@e2e-journey.test` 帳號，Then 404 `NOT_FOUND`、不處理任何資料。情境 3：Given 訂單 X 的飼主是測試帳號、保母不是，When C11 帶 `?orderId={X}`，Then 404 `NOT_FOUND`、不處理任何資料；Given 訂單 Y 雙方都是測試帳號，When 帶 `?orderId={Y}`，Then 200，只處理 Y 的通知。對應：BR-22、D6、EX-17
- [ ] **AC-1.8 (已註銷收件者)**：情境 1：Given 飼主 O 已註銷且仍有一張 `PENDING` 訂單（以資料注入建立：PRD-000（Draft）§E 要求「無進行中訂單」才可註銷，正常流程不會出現，本情境驗證防禦行為；PRD-000 核准後依其規則調整），When S 婉拒 O 的預約（N-04），Then O 仍有 1 則站內通知、Email 投遞狀態為不寄送（已註銷），S 的婉拒照常 200。情境 2：Given O 有 1 則待寄送 N3，O 之後註銷，When C11 執行，Then Resend 呼叫 0 次、N3 轉為不寄送（已註銷）。情境 3：Given 保母端前提中飼主 A 已註銷，When 保母開啟通知中心第一層，Then A 的群組名稱顯示「已註銷使用者」。對應：BR-24、D7、D8、EX-20

### 子模組 2：通知中心（檢視與已讀）

> 前提資料：帳號 U 同時有 OWNER 與 SITTER profile。U 以 SITTER 收件：對象為飼主 A 的 2 則未讀（最新 `2026-12-10T02:00:00Z`）、對象為飼主 B 的 1 則已讀（`2026-12-09T02:00:00Z`）、無對象使用者的 KYC 核准 1 則未讀（`2026-12-08T02:00:00Z`）。U 以 OWNER 收件：對象為保母 C 的 1 則未讀。

- [ ] **AC-2.1 (角色隔離)**：Given 前提資料，When U 以 SITTER 身分開啟通知頁，Then 不出現保母 C 的群組；When 切換為 OWNER，Then 只出現保母 C 的群組；When 以 OWNER token 呼叫列表並帶 `role=SITTER`，Then 200 且只回 OWNER 的通知；When 以 OWNER token 標記 U 自己收件角色為 SITTER 的一則通知已讀，Then 403 `ROLE_MISMATCH`，該則仍未讀。對應：BR-11、EX-5、EX-21
- [ ] **AC-2.2 (第一層依對象彙整)**：情境 1：Given 前提資料、U 為 SITTER，When 開啟通知頁，Then 依序顯示「平台通知」（置頂，未讀 1）、飼主 A（未讀 2，顯示最新一則標題與「2026-12-10 10:00」）、飼主 B（無未讀數字）；群組元素 testid `notification-group-{對象 userId}`、平台群組 `notification-group-platform`（testid 為建議值，SD 定案）。情境 2：Given 飼主 O 有保母 P 的 `CONFIRMED` 與 `PENDING` 兩張訂單，When ADMIN 停權 P（N-40），Then O 只有 1 則停權通知，歸在「保母 P」群組（不在「平台通知」），該通知關聯訂單為空。對應：BR-12、BR-13、BR-16、BR-21
- [ ] **AC-2.3 (第二層)**：When U 點飼主 A 群組，Then 進入詳細頁，依時間新到舊顯示 A 的 2 則，每則顯示標題、內容、Asia/Taipei `YYYY-MM-DD HH:mm` 時間與未讀標示；進入後 2 則仍未讀；頁首有返回按鈕 `notification-detail-btn-back`，點擊回到第一層。對應：BR-12、BR-14、BR-21
- [ ] **AC-2.4 (點擊單則與導向安全)**：情境 1：Given A 的一則未讀通知連結為 `/sitter/orders/{orderId}`，When U 點擊，Then 該則已讀、讀取時間寫入，A 群組未讀 2 → 1，頁面導向 `/sitter/orders/{orderId}`。情境 2：Given 通知連結分別為 `//evil.example`、`/\evil.example`、`https://evil.example`、`javascript:alert(1)`、`/%09/evil.example`、`%2F%2Fevil.example`，When 逐一點擊，Then 每則皆標已讀、頁面 origin 不變並停留在目前角色通知中心。情境 3：When 再次對已讀通知呼叫標記已讀，Then 200、讀取時間不變。對應：BR-14、BR-17、EX-8、EX-19
- [ ] **AC-2.5 (以網址直接開啟與角色切換提示)**：情境 1：Given U 目前為 SITTER，When U 開啟某則 SITTER 通知 Email 中的「前往查看」連結 `/sitter/orders/{orderId}`，Then 直接顯示該頁、不出現切換提示，該則通知仍未讀。情境 2：Given U 目前為 SITTER，When U 開啟 OWNER 通知 Email 的連結 `/owner/orders/{orderId}`，Then 出現對話框「此頁面屬於飼主身分，是否切換？」；按確認 → 角色切為 OWNER 並導向該頁；按取消 → 角色仍為 SITTER、導向 SITTER 通知中心。情境 3：Given U 目前為 SITTER，When 從瀏覽器書籤開啟 `/owner/visits`，Then 出現同樣的對話框（不區分來源）。情境 4：Given 路由為 `/orders/{orderId}/visits/{visitId}/care-log`，或帳號 W 只有 OWNER profile 而開啟 `/sitter/orders/{orderId}`，When 開啟，Then 不出現切換提示。對應：BR-14、BR-25、EX-22
- [ ] **AC-2.6 (未讀數與全部標為已讀)**：情境 1：Given 前提資料、U 為 SITTER，Then 底部導覽 `nav-bottom-notifications` 徽章顯示「3」，未讀數 API 回 `3` 與 `otherRoleHasUnread = true`，角色切換入口顯示圓點；Given U 的 OWNER 通知全部已讀，Then `otherRoleHasUnread = false`、圓點消失；Given 只有 SITTER profile 的帳號，Then `otherRoleHasUnread = false`。情境 2：Given SITTER 未讀 0，Then 不顯示徽章；Given 未讀 120，Then 徽章「99+」、API 回 120。情境 3：When U 為 SITTER 按「全部標為已讀」，Then SITTER 的 3 則已讀、徽章消失，OWNER 那 1 則仍未讀；再按一次 → 200、無變化。對應：BR-11、BR-14、BR-15、EX-8
- [ ] **AC-2.7 (越權與身分)**：When U 對使用者 V 的通知呼叫標記已讀，Then 403 `FORBIDDEN`、該則仍未讀；Given V 的一則收件角色為 SITTER 的通知，When U 以 OWNER token 標記該則已讀，Then 403 `FORBIDDEN`（不是 `ROLE_MISMATCH`，不洩漏他人通知的收件角色）、該則仍未讀；When 對不存在的 id，Then 404 `NOT_FOUND`；When ADMIN 呼叫列表或未讀數，Then 403 `ROLE_MISMATCH`。未登入（401）見 AC-3.7。對應：BR-11、EX-2、EX-3、EX-4
- [ ] **AC-2.8 (分頁與保留期限)**：情境 1：Given U 為 SITTER，有 25 個飼主群組與「平台通知」，When 以預設參數取第一層第 1 頁，Then 回 20 個飼主群組加置頂的「平台通知」；第 2 頁回 5 個飼主群組、無「平台通知」。情境 2：When 第一層或第二層以 `size=101` 呼叫，Then 400 `VALIDATION_FAILED`；`size=100` → 200。情境 3：Given 一則建立於 `now − 91 天`、一則建立於 `now − 89 天`（皆未讀），When 通知清理排程執行，Then 前者刪除、後者保留，列表與未讀數只計後者。對應：BR-16、EX-10、EX-24

### 子模組 3：通知偏好

- [ ] **AC-3.1 (查詢與預設值)**：Given U 從未設定偏好，When 開啟通知偏好頁（或呼叫查詢偏好），Then 只顯示「訂單事務」、「信任圈與轉介」（`REFERRAL`，下方說明「保母夥伴邀請、婉拒後的轉介推薦」）與「帳號與安全」三類，不顯示 `SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`；「訂單事務」與「信任圈與轉介」Email 開啟且可切換、「帳號與安全」Email 開啟且開關停用並顯示「帳號與安全通知無法關閉」；回應中 `ACCOUNT_AUTH` 標示不可修改；畫面無站內通知開關。對應：BR-18
- [ ] **AC-3.2 (關閉與重新開啟訂單事務 Email)**：When U 關閉「訂單事務」Email，Then 200、重新載入仍為關閉；之後 O 對 U（保母身分）送出預約，U 站內 1 則、Email 不寄送（偏好）；When U 重新開啟後再收到新預約，Then 該則 Email 為待寄送。對應：BR-3、BR-18
- [ ] **AC-3.3 (不可關閉的拒絕)**：When 送出 `ACCOUNT_AUTH` Email = 關閉，Then 400 `VALIDATION_FAILED`、資料庫偏好不變；When 對任一類別送出站內 = 關閉，Then 400 `VALIDATION_FAILED`；Given U 曾嘗試上述操作，When ADMIN 核准 U 的 KYC，Then U 的 KYC 通知 Email 為待寄送。對應：BR-2、BR-18、EX-9
- [ ] **AC-3.4 (不可關閉事件說明)**：Given U 開啟偏好頁，Then「訂單事務」開關下方顯示「關閉後，付款提醒、付款逾期取消、付款憑證被駁回、平台作廢付款或補款的通知仍會寄送 Email」；Given U 已關閉「訂單事務」Email，When U 為付款方的憑證被駁回，Then 該則 Email 為待寄送。對應：BR-4
- [ ] **AC-3.5 (偏好生效時點)**：Given U 有 1 則待寄送的「新預約申請」，When U 之後關閉「訂單事務」Email 並執行 C11，Then 該則仍寄出（已寄送）；之後新產生的可關閉通知為不寄送（偏好）。對應：BR-3
- [ ] **AC-3.6 (帳號層級)**：When U 在 SITTER 模式關閉「訂單事務」Email，Then 切到 OWNER 模式偏好頁仍顯示關閉；U 以 OWNER 身分收到的保母報價通知（N-02）Email 為不寄送（偏好）。對應：BR-18
- [ ] **AC-3.7 (輸入驗證與身分)**：When 送出未知類別 `FOO`、不顯示的類別 `SUBSCRIPTION_MAINTENANCE`，或缺少類別 / Email 欄位，Then 400 `VALIDATION_FAILED`、偏好不變；When 以與目前相同的值重送，Then 200、資料不變；When 送出 `REFERRAL` Email = 關閉，Then 200，之後 U（保母身分）收到信任邀請（N-48）時站內 1 則、Email 不寄送（偏好）；When 未帶 token 呼叫偏好、通知列表、未讀數、標記已讀、全部已讀，Then 皆 401 `UNAUTHENTICATED`；When ADMIN 查詢或修改偏好，Then 403 `ROLE_MISMATCH`。對應：BR-18、BR-19、EX-1、EX-4、EX-8、EX-10
- [ ] **AC-3.8 (既有偏好資料轉換)**：Given 上線前使用者 P 的舊偏好為「`ORDER_AFFAIR` 站內開 / Email 關、`SUBSCRIPTION_MAINTENANCE` Email 關、`REFERRAL` 站內關 / Email 關」，使用者 Q 沒有任何偏好列，When 執行新版偏好資料轉換後 P、Q 開啟偏好頁，Then P 的「訂單事務」Email 仍為關閉、「信任圈與轉介」Email 為開啟（已重設）、「帳號與安全」為開啟且鎖定，Q 三類皆開啟；P 收到新預約（N-01）時站內 1 則、Email 不寄送（偏好）；P（保母身分）收到信任邀請（N-48）時站內 1 則、Email 為待寄送；P 的 `SUBSCRIPTION_MAINTENANCE` Email 值為開啟；任何類別的舊站內值都不影響站內通知寫入。對應：BR-2、BR-26

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 通知（outbox）：收件者、收件角色、對象使用者（可空，新增，BR-12）、事件類型、類別、不可關閉旗標、關聯訂單（可空）、標題、內容、站內連結、已讀與讀取時間、Email 投遞狀態（新增「不寄送（已註銷）」）/ 嘗試次數 / 下次嘗試時間 / 最後錯誤。通知偏好：帳號 × 類別 × Email。通知範本（BR-8，新增）。DDL 在 SD-NOTIFY |
| 畫面 | 保母 / 飼主兩種模式底部導覽「通知」（第一層 / 第二層）；「我的」下的通知偏好頁；底部導覽與角色切換入口的未讀徽章 / 圓點（BottomNav 待 SD-FRONTEND-SPEC 定義，`nav-bottom-{item}`）；Email 連結角色切換對話框 |
| 通知 | 本卡即通知；事件見 §4.4 |
| 排程 | C11 Email 投遞（每 5 分鐘，`now ≥ 下次嘗試時間`，批次間節流）；通知清理（每日，建立滿 90 天） |
| 外部服務 | Resend（Email）；不使用 GCS |

### 9.1 與現況實作的落差（現況只當證據）

| # | 現況 | 本卡要求 | 出處 |
|---|------|---------|------|
| G-1 | 通知頁是單層平鋪列表 + 頁首鈴鐺下拉（`AppHeader`、`/notifications`） | 兩層、依對象彙整、底部導覽入口 | BR-12 |
| G-2 | 列表 / 未讀數 / 全部已讀以 query `role` 篩選，不帶時回全部角色 | 一律取 token `currentRole`；未讀數另回 `otherRoleHasUnread` | BR-11 |
| G-3 | 標記他人通知已讀回 404（刻意隱藏存在性）；不檢查收件角色 | 他人 403 `FORBIDDEN`；本人他角色 403 `ROLE_MISMATCH` | baseline §1.2；BR-11 |
| G-4 | 偏好有站內開關；舊 `createNotification` 依偏好可不寫站內 | 站內一律寫入，偏好只有 Email | BR-2、BR-18 |
| G-5 | 舊 `createNotification` / `sendNotification` 不走 outbox：非 `MANDATORY`、Email 只寫 MOCK log、無 `type`；`sendNotification` 把照護記事 / 媒體庫通知寫成 `ACCOUNT_AUTH`「系統通知」；呼叫點：`CareNoteService`、`CareMediaService`、`ReferralService`、`TrustCircleService`、`NotificationListener`（媒體到期，`@Async` AFTER_COMMIT） | 全部改走 `enqueue()`；這些事件所屬 PRD 未核准前不屬本卡事件清單（PRD-010 已於 2026-12-24 核准：`ReferralService` / `TrustCircleService` 改依 N-44、N-48，`TRUST_CIRCLE_ACCEPTED`、`REFERRAL_RECEIVED` 停發，PRD-010 G-3） | BR-1、BR-9；SD-GLOBAL-SPEC §4.4 待辦 (4) |
| G-6 | 範本寫死在程式（`NotificationTemplates`） | 範本存資料庫（Flyway 種子） | BR-8 |
| G-7 | Email 內文 = 以段落標籤直接拼接 `content` 字串（`NotificationEmailDispatcher`），未轉義、無連結；主旨未處理控制字元 | 轉義使用者輸入、主旨純文字、附 `app.frontend-base-url` 連結 | BR-7；NFR-003 SEC-WEB-6 [3] |
| G-8 | C11 以一般 `SELECT ... LIMIT` 取候選，沒有搶單；兩個 C11 重疊時同一則會被處理兩次（只靠 Resend 端 `Idempotency-Key` 擋重寄，嘗試次數會錯） | 搶單，同一則只由一個執行者處理 | baseline §3.6「排程搶單」；BR-5 |
| G-9 | 所有 4xx（含 429 / 408）直接 `FAILED`；無 `Retry-After` 處理、無批次節流 | 429 / 408 視為暫時錯誤，依 `Retry-After`；批次節流 | BR-5 |
| G-10 | 偏好預設 `SUBSCRIPTION_MAINTENANCE` Email 關閉；偏好頁列 5 類別並可修改；既有偏好列含站內開關值 | 預設全開；只顯示 2 類、隱藏類別 API 400；上線時既有偏好依 BR-26 轉換：保留「訂單事務」原 Email 值、`ACCOUNT_AUTH` 強制開啟、`SUBSCRIPTION_MAINTENANCE` / `SERVICE_RECORD` / `REFERRAL` 重設為開啟（`REFERRAL` 已由 2026-12-12 migration V20261212_10 執行，SD-NOTIFY CQ-17）、站內欄位捨棄 | BR-3、BR-18、BR-26 |
| G-11 | ADMIN 可呼叫 `/api/notifications`（`isAuthenticated()`），回空列表 | 403 `ROLE_MISMATCH` | BR-19 |
| G-12 | 列表回應為舊包裝格式、`linkUrl` null 回空字串、`type` 可為 null | 依 SD-GLOBAL-SPEC §2.6 格式；`type` 非空 | SD-GLOBAL-SPEC §4.4 待辦 (1)–(3) |
| G-13 | 無註銷收件者處理；投遞狀態無「不寄送（已註銷）」 | BR-24、D7、D8 | BR-24 |
| G-14 | 通知無「對象使用者」欄位，無法依對象彙整；KYC 飼主停權通知無對象 | 新增對象使用者欄位 | BR-12 |
| G-15 | C11 `?orderId=` 只要訂單任一方是測試帳號就處理 | 雙方都是測試帳號才處理 | BR-22 |
| — | 一致的部分：`enqueue()` `MANDATORY`、`mandatory` 旗標、5 次上限、`2^n` 分鐘退避、其他 4xx 直接失敗、`Idempotency-Key = 通知 id`、`@e2e-journey.test` 抑制、`?recipientUserId=`、90 天清理、`chk_pref_account_auth_locked` | 沿用 | — |

### 9.2 對其他文件的影響

| 文件 | 不一致之處 | 處理 |
|------|-----------|------|
| PRD-005（Approved）AC-3.8 | 寫「S 的『新預約』Email 偏好」；情境 5「待重試」不是本卡狀態名 | 已同步（2026-12-11）：改為「訂單事務」Email 偏好；情境 5 改「待寄送、嘗試次數 1」；狀態不動 |
| PRD-006 AC-2.1、PRD-009 AC-1.1、PRD-022 AC-3.1、PRD-026 AC-1.1、PRD-027 AC-1.1（Approved） | 「無 Email 投遞紀錄」與 D2（偏好關閉仍寫入通知列）不符 | 已同步（2026-12-11）：改為「Email 投遞狀態為不寄送（偏好），不呼叫 Resend」；PRD-026 另一處「待重試」同步改名；狀態不動 |
| PRD-017（Approved）AC-2.8 情境 2 | 「Email 列狀態為重試中」不是本卡狀態，且退件當下不呼叫 Resend | 已同步（2026-12-12）：改為退件當下待寄送、C11 執行時才呼叫 Resend，回 500 後待寄送、嘗試次數 1；狀態不動 |
| PRD-006 AC-2.1 情境 1 / AC-2.5、PRD-008 AC-2.1、PRD-026 AC-1.1 情境 1 / AC-1.2、PRD-027 AC-1.1 情境 1 / AC-2.1 / AC-3.1（Approved） | 偏好開啟時斷言「1 筆 Email 投遞紀錄」，在 D2 之下分不出開或關 | 已同步（2026-12-12）：改為「Email 投遞狀態為待寄送」；狀態不動 |
| baseline §3.7 判斷順序、§3.6 通知列 | 第 3 步 `ROLE_MISMATCH` 未區分端點層 / 資源層；§3.6 429 / 408 例外缺「否則指數退避」 | 已同步（2026-12-12）：§3.7 補「資源層角色判定在擁有者判定之後」（依 CQ-19 推導）；§3.6 補半句；§8 記錄；狀態不動 |
| PRD-016、PRD-023、PRD-024（Approved）§9 通知 | 只寫「管道：站內 + Email」，未說明 Email 依偏好 | 已同步（2026-12-11）：§9 補「Email 依 PRD-014 訂單事務偏好」（PRD-024 另註調解作廢補款不可關閉）；狀態不動 |
| PRD-023（Approved）§9 | 「同意（三分支）→ SITTER」與 AC-1.1（差額 0 通知雙方）不一致 | 已同步（2026-12-11）：依分支列收件者；狀態不動 |
| PRD-022（Approved）BR-17 | 出處引「PRD-014 §2『訂單事務：服務報告送達』」，舊章節已不存在 | 已同步（2026-12-11）：出處改引本卡 §4.4 N-31 |
| PRD-025（Approved）CQ-7、PRD-017 §9.1 X-4 | 類別名稱分別寫「帳號安全」「帳號認證」 | 已同步（2026-12-11）：統一為 `ACCOUNT_AUTH`「帳號與安全」 |
| baseline §3.6 / CQ-73、CQ-52 | 不可關閉清單缺調解作廢補款；4xx 一律失敗 | 已同步（2026-12-11）：CQ-73 補列（CQ-14）；CQ-52 補 429 / 408 例外（CQ-18）；狀態不動 |
| PRD-024 BR-15 / SD-ORDER §7.2 `SUPPLEMENT_VOIDED_BY_ADMIN` | SD-ORDER 標可關閉（`mandatory` ✗） | **SD-ORDER §7.2 N-28 待 SD-NOTIFY 同批修訂**（改 `mandatory` ✓，屬 sd-architect 範圍） |
| SD-TRUST §7.2 `SITTER_SUSPENDED_OWNER`、PRD-012 / SD-BILLING（N-42） | 未帶對象使用者 | SD-NOTIFY 同批修訂：`enqueue` 帶對象使用者 = 該保母（CQ-20） |
| SD-ORDER §7.2、SD-FULFILL §7.2、SD-TRUST §7.2、SD-SUPPLY | `enqueue` 參數無對象使用者 | SD-NOTIFY 定義 `NotificationCommand` 新欄位，各 SD 同批補（訂單類 = 訂單另一方） |
| SD-GLOBAL-SPEC §4.4 | 過渡契約以 query `role` 篩選、他人通知 404、舊包裝格式 | SD-NOTIFY 核准後刪除該節，改引用 SD-NOTIFY |
| SD-TRUST §14、CQ-2 | `NotificationCommand.category`、5 個範本、`NotificationQueryForTest.findByIds`、C11 `?recipientUserId=` 為過渡 | SD-NOTIFY 接手並正式定義；範本改存資料庫（BR-8）後 SD-TRUST §7.2 範本定義改為種子資料 |
| SD-TRUST §14 測試資料「偏好帶 false 回 400 `field=body`」 | 錯誤欄位名由 SD-NOTIFY 定案 | SD-NOTIFY 定案後同步 TS-017 |
| SD-FULFILL §7.2 | (1) 「偏好關閉者 = 無投遞」，但會寫入 `SKIPPED_PREFERENCE` 列；(2) `CARE_LOG_SUBMITTED` 連結 `/orders/{orderId}/visits/{visitId}/care-log` 沒有角色前綴 | (1) 措辭改為「投遞狀態 = 不寄送（偏好）」；(2) 無前綴時 BR-25 不提示切換，SD-FULFILL 可評估改為角色前綴路徑 |
| SD-ORDER §7.2 | 多個文案「範本由 SD-NOTIFY 擬定」（P1、C2、O8、A1、T2、保母撤回 T5、補款分支保母側） | SD-NOTIFY 擬定後由使用者核准 SD-NOTIFY 時確認 |
| SD-ORDER §11 C11 `?orderId=` | 測試訂單判定 | 依 BR-22「雙方皆測試帳號」，SD-NOTIFY 同批確認 |
| SD-FRONTEND-SPEC | BR-25 是全站路由守衛（任何 `/owner/`、`/sitter/` 路由），不屬 SD-NOTIFY 通知頁範圍 | 新增全域路由守衛規則（BR-25 為規則出處），SD-NOTIFY 的 AC-2.5 對應實作引用它；待 SD-NOTIFY 同批處理 |
| PRD-001（Draft）角色切換 | 第 105 行「角色切換流程需加入動態建立 Profile（Lazy Initialization）」；BR-25 沒有該角色 profile 時不提示、不觸發動態建立 | PRD-001 改寫時納入 BR-25 的切換提示，並確認它與動態建立 profile 的關係 |
| 現有 E2E（`frontend/e2e/**`） | 直接開啟另一角色網址、預期看到 403 畫面的步驟，在 BR-25 之下會改為出現切換提示 | 盤點這類步驟，待 SD-NOTIFY 實作時一併改寫 |
| `docs/sa/fr/00-PRD-PLAN.md` | 第 18 項標題與摘要 | 已同步（2026-12-11） |
| SD-NOTIFY（Approved） | §7.1 N-44、過渡事件、範本表；偏好 API `category` 只接受 `ORDER_AFFAIR`（第 664 行） | 本卡 2026-12-24 修訂：N-44 / N-47 / N-48 移入 A 表、N-49 列 B 表、`REFERRAL` 開放於偏好頁與 API（BR-18）。SD-NOTIFY 須同批修訂範本（`REFERRAL_RECOMMENDED` 參數改清單、1 則、`link = /owner/referrals/{referralId}`；`TRUST_CIRCLE_INVITED`、`ORDER_MEDIATED`、N-49 範本）、停用 `TRUST_CIRCLE_ACCEPTED` / `REFERRAL_RECEIVED`、偏好 API 接受 `REFERRAL`（屬 sd-architect 範圍，本卡不改） |
| TS-014 | AC-3.1、AC-3.7 斷言、§4.4 事件數 | 依 2026-12-24 修訂後的 AC 改寫（`REFERRAL` 可切換、三類顯示） |
| `docs/sd/00-SD-PLAN.md` | §0 SD-NOTIFY 擁有表缺通知範本；舊 SD-014 / TS-014 標「已完成」 | 已同步（2026-12-11）：補通知範本；SD-014 / TS-014 改為待新版取代 |
| 舊 SD-014、TS-014 | 依舊卡撰寫 | SD-NOTIFY 核准後 SD-014 改 `Superseded`；TS-014 依本卡重寫 |

### 9.3 前提與風險

| # | 項目 | 影響 |
|---|------|------|
| R-1 | Resend 帳號目前為測試模式，只能寄到單一信箱（營運現況，非需求） | 寄給其他收件者會被 Resend 以 4xx（非 429 / 408）拒收 → 依 BR-5 直接失敗、不重試；上線前須完成網域驗證，否則所有非白名單收件者的 Email 都是失敗 |
| R-2 | 小範圍測試期只開 C11（`notification-email-dispatch`）等 3 支排程，上線前全開（使用者告知的營運現況） | 若通知清理排程不在 3 支之內，測試期 90 天保留不會執行；付款提醒、評估逾期等觸發排程未開時對應通知不會產生 |
| R-3 | Cloud Scheduler 舊 job（含 `notifications/cleanup`）README 記載為 PAUSED | 同 R-2 |
| R-4 | KYC 稽核 payload 以 `notificationIds` 參照通知（SD-TRUST Q-1），通知 90 天後刪除 | 只影響測試查詢 KT1，不影響業務 |
| R-5 | Resend 帳號速率上限（預設每秒 2 個請求） | C11 須批次節流（BR-5）；大量事件同時發生時 Email 會延後數輪 C11 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 第二層「訂單動態」的資料來源：BR §5.8 與 frontend-spec 寫 `order_action_logs`（現為 `order_logs`），baseline §3.6 定義 outbox = `notifications` | 用 `notifications`（本人、目前角色、該對象），不讀 `order_logs`。理由：`order_logs` 是操作者視角的稽核（含 `VISIT_RENAMED`、`MEDIA_UPLOADED` 等不通知事件，payload 含後五碼等欄位），沒有收件者文案與已讀狀態；`notifications` 已有收件者專屬文案、角色與已讀 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-12 |
| CQ-2 | 依對象彙整時，無關聯訂單的通知（KYC、收款帳號，日後訂閱）放哪 | 置頂「平台通知」群組，與對象群組同樣有未讀數與第二層。理由：BR 只定義訂單通知的彙整維度，這類通知若不歸組會無處顯示 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-13（依 CQ-20 改以「無對象使用者」判定） |
| CQ-3 | 已讀規則：何時算已讀、是否提供全部已讀、能否改回未讀 | 點擊單則才標已讀（進入第二層不自動標）；提供「全部標為已讀」，只作用於目前角色；不提供改回未讀。理由：進入群組即全標會讓使用者錯過同群組內未點的付款類通知 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-14 |
| CQ-4 | 未讀數的位置、上限顯示、另一角色未讀是否提示 | 底部導覽「通知」徽章，0 不顯示、≥ 100 顯示「99+」；API 回實際數字；另一角色有未讀時在角色切換入口顯示圓點。理由：雙角色帳號在 OWNER 模式時看不到 SITTER 的新預約，會漏接單 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-11（`otherRoleHasUnread`）、BR-15 |
| CQ-5 | 列表分頁與保留期限 | 每頁 20、上限 100（沿用 SD-GLOBAL-SPEC §2.8）；建立滿 90 天物理刪除，不論已讀與 Email 狀態（Email 最多 5 次重試約 1 小時內結束，不會有 90 天仍待寄送）。理由：沿用現況與舊卡數字；通知不是稽核紀錄，稽核在 `order_logs` 另保存 ≥ 5 年 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-16（分層規則見 CQ-22） |
| CQ-6 | 偏好粒度與預設值：帳號或角色層級；類別 × 站內 / Email 或只有 Email；預設開或關 | 帳號層級；只有 Email 開關（站內必寫，BR-2）；所有類別預設開啟。理由：使用者決定 2026-11-22 已定站內必寫，站內開關無作用；角色層級需雙倍設定，MVP 不值得；現況 `SUBSCRIPTION_MAINTENANCE` 預設關，但 BR §5.7.2 續訂提醒要求寄 Email，預設關會漏 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-3、BR-18 |
| CQ-7 | 偏好何時生效：產生通知時或寄送時 | 產生通知時（`enqueue` 當下）判定；之後改偏好不影響已待寄送者。理由：與現況與 SD-TRUST §7.2「建立時 `email_status=PENDING`」一致，且 C11 不需再查偏好 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-3 |
| CQ-8 | Email 退信、無效信箱、Resend 長期失敗的處理 | MVP 不接 Resend bounce / complaint webhook；4xx 與第 5 次失敗只記錄失敗，不通知使用者、不停用該信箱、不補寄；站內通知不受影響。理由：站內通知已可見，退信處理需要公開 webhook 端點與簽章驗證，成本高；上線後依失敗率再評估 | 已決（使用者 2026-12-11 決定）：採建議預設值 → EX-13（429 / 408 例外見 CQ-18） |
| CQ-9 | 推播（Web Push / PWA）要不要做；BR §5.3 轉介寫「APP Push」，舊卡標題有「推播」 | MVP 不做 Web Push，只有站內 + Email；本卡標題去掉「推播」；BR §5.3 的 APP Push 交 PRD-010 改寫時決定。理由：Web Push 在 iOS 需加到主畫面才可用、要 VAPID 金鑰與訂閱管理，且目前無任何已核准事件要求推播 | 已決（使用者 2026-12-11 決定）：採建議預設值 → 標題、§4.4 N-44 |
| CQ-10 | 點擊導向與 Email 連結：連結規則、Email 是否附連結、連結角色與目前角色不符時 | 每種事件的站內連結由觸發模組 SD 定義（訂單類 OWNER `/owner/orders/{orderId}`、SITTER `/sitter/orders/{orderId}`；KYC `/sitter/kyc`）；Email 附「前往查看」連結；從 Email 開啟時若連結屬另一角色，前端提示「此通知屬於 {角色} 身分，是否切換」，確認後切換再導向，不自動切換。理由：baseline §1.1 不自動切換角色；不提示會直接撞 403 `ROLE_MISMATCH` | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-7、BR-9、BR-25、AC-2.5 |
| CQ-11 | 已註銷使用者的通知 | 註銷後不再寄 Email（含已待寄送者，投遞狀態記不寄送）；站內通知照寫、不影響觸發轉移，隨 90 天刪除；註銷時不主動刪除既有通知。理由：觸發模組不應因對方註銷而失敗；註銷規則屬 PRD-000（Draft），核准時再對齊 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-24（狀態細節見 CQ-21） |
| CQ-12 | 範本存資料庫（BR §3.2、§5.3）後由誰、如何維護 | 範本以 Flyway 種子資料寫入；MVP 不提供後台編輯介面，改文案走 migration；PRD 未給字面的文案由 SD-NOTIFY 擬定，使用者核准 SD 時確認。理由：BR 只要求「設定在資料庫」，後台編輯需要 PRD-020 的權限與稽核設計 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-8 |
| CQ-13 | 類別清單、顯示名稱、哪些顯示在偏好頁；收款帳號通知歸哪類 | 保留 5 個代碼；偏好頁只顯示目前有已核准事件的「訂單事務」`ORDER_AFFAIR` 與「帳號與安全」`ACCOUNT_AUTH`（鎖定）；`SUBSCRIPTION_MAINTENANCE`、`SERVICE_RECORD`、`REFERRAL` 待 PRD-012 / 013 / 010 核准後顯示；收款帳號通知歸 `ACCOUNT_AUTH`。理由：沒有事件的開關讓使用者以為關了某些通知；PRD-025 CQ-7 已決定歸帳號安全強制類別 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-18 |
| CQ-14 | PRD-024 BR-15 調解作廢 `SUBMITTED` 補款的通知（N-28）是否屬 baseline CQ-73「ADMIN 作廢」不可關閉 | 不可關閉。理由：PRD-024 BR-15 明寫「比照 O16」，且同樣是「款項由雙方自行處理」的金錢通知；需同步修訂 baseline CQ-73 與 SD-ORDER §7.2 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-4、N-28；baseline CQ-73 已修訂 |
| CQ-15 | baseline §2.2 訂閱鎖定 / 停權時通知受影響訂單飼主（N-42）的類別與可否關閉 | `ORDER_AFFAIR`、可關閉，文案比照 KYC 停權飼主通知（PRD-017 BR-19）；觸發實作隨 PRD-012 / SD-BILLING。理由：與 SD-TRUST CQ-3（使用者 2026-12-07 決定）同性質 | 已決（使用者 2026-12-11 決定）：採建議預設值 → N-42 |
| CQ-16 | ADMIN 有沒有通知中心 | 沒有；ADMIN 呼叫通知與偏好端點 → 403 `ROLE_MISMATCH`。理由：所有已核准事件都不通知 ADMIN（PRD-009 BR-20、PRD-024 BR-4），ADMIN 只看待辦清單 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-19 |
| CQ-17 | 是否需要時段免打擾（例如夜間不寄 Email）；PRD-PLAN 舊摘要寫「使用者免打擾設定」 | 不做時段免打擾；「免打擾」= CQ-6 的類別 Email 開關。理由：付款期限等不可關閉通知延後寄送會造成逾期，且無需求出處 | 已決（使用者 2026-12-11 決定）：採建議預設值 |
| CQ-18 | Resend 回 429（rate limit）或 408 時，要比照 4xx 直接失敗，還是當作暫時錯誤重試？（需修訂 baseline CQ-52）（審查第 1 輪 I9） | 429 / 408 視為暫時錯誤：有 `Retry-After` 時依其排下次時間，否則用指數退避，計入 5 次上限；其他 4xx 維持直接失敗。C11 每批之間節流，不超過 Resend 帳號上限。理由：429 是批次寄送的常態，直接失敗加上不補寄會讓付款提醒等不可關閉通知整批遺失 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-5、D4、D5、EX-12、AC-1.4；baseline CQ-52 已修訂 |
| CQ-19 | 以 A 角色的 token 標記自己 B 角色的通知已讀：允許，還是拒絕？（審查第 1 輪 I8） | 403 `ROLE_MISMATCH`，不改資料。理由：與 BR-11 的角色隔離、baseline §1.1「token 角色必須符合」一致；正常 UI 不會發生這種情況 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-11、EX-21、AC-2.1 |
| CQ-20 | 同一飼主只收一則、但涵蓋多張訂單的通知（N-40 停權、N-42 訂閱鎖定），要歸到哪個群組？（審查第 1 輪 I6） | 通知存「對象使用者」欄位，不從訂單推導；N-40 / N-42 的對象 = 該保母、關聯訂單留空，歸在飼主端「該保母」群組，不進「平台通知」。點擊導向保母公開頁或飼主訂單列表（由 SD 定） | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-12、BR-13、§4.4、AC-2.2 |
| CQ-21 | 已註銷收件者的投遞狀態值與判定時點；對象已註銷時，群組名稱怎麼顯示（審查第 1 輪 I3） | 新增投遞狀態「不寄送（已註銷）」：enqueue 時已註銷 → 直接進入此狀態；C11 寄送前重驗，已註銷 → 待寄送轉為此狀態。對象已註銷時群組名稱顯示「已註銷使用者」，最終依 PRD-000 對齊 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-24、D7、D8、EX-20、AC-1.8 |
| CQ-22 | 分頁作用在哪一層；第一層群組的顯示內容與排序（審查第 1 輪 I5） | 第一層分頁單位為群組（預設 20、上限 100），「平台通知」只在第 1 頁置頂、不佔 20 筆名額；第二層分頁單位為通知（預設 20、上限 100）。群組顯示對象名稱、未讀數、最新一則標題與時間，依最新通知時間由新到舊排序 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-16、AC-2.2、AC-2.8 |
| CQ-23 | 從 Email 連結直接開啟目標頁時，對應的站內通知要不要標已讀？（審查第 1 輪 S8） | 不標已讀，只有在通知中心點擊才標已讀。理由：Email 連結不帶通知 id，若要帶 id 須在 URL 夾帶可推測的資源 id，徒增 BOLA 面 | 已決（使用者 2026-12-11 決定）：採建議預設值 → BR-14、AC-2.5（CQ-25 後擴及書籤、分享連結） |
| CQ-24 | 新版偏好上線時，現有使用者已存的偏好怎麼處理？（G-10 原寫「全部重設為預設」，無出處）（審查第 2 輪 R2-I4） | 保留使用者對「訂單事務」原有的 Email 設定（沿用舊 `ORDER_AFFAIR` 列的 Email 值）；`ACCOUNT_AUTH` 強制開啟；隱藏的 3 類重設為開啟；舊的站內欄位捨棄。理由：使用者明確關掉的 Email 不應被系統悄悄打開 | 已決（使用者 2026-12-12 決定）：採建議預設值 → BR-26、G-10、AC-3.8 |
| CQ-25 | BR-25 的角色切換提示，要怎麼判定「從 Email 開啟」？（審查第 2 輪 R2-I1） | 不判定來源：任何帶角色前綴（`/owner/`、`/sitter/`）的路由，進入時若跟目前角色不同，一律顯示切換提示（確認 → 切換後導向；取消 → 目前角色的通知中心）；書籤和分享連結一樣處理。理由：Email 連結不需要額外標記，實作就是單一路由守衛，最容易測試 | 已決（使用者 2026-12-12 決定）：採建議預設值 → BR-25、§4.2-6、EX-22、AC-2.5 |
| CQ-26 | baseline §3.7 新增的一句（第 3 步 `ROLE_MISMATCH` 是端點層；需讀取資源才能判斷的角色檢查放在第 5 步擁有者判定之後，他人資源先回 `FORBIDDEN`）是 agent 依 CQ-19 推導的修訂，要保留嗎？（審查第 3 輪 R3-I2） | 保留，baseline 狀態維持 Approved，§8 出處補「使用者 2026-12-12 確認」。理由：不洩漏他人資源的角色屬性，也跟第 5 步「當事人但非此動作的操作方」的位置一致；目前只有 PRD-014 一個資源層角色檢查，不影響其他已核准的卡 | 已決（使用者 2026-12-12 決定）：採建議預設值 → baseline §3.7、§8；BR-11 |
| CQ-27 | `REFERRAL` 開放後在偏好頁的顯示名稱（CQ-13 只定「訂單事務」「帳號與安全」兩個名稱；PRD-010 未給名稱）。涵蓋飼主收到的轉介（N-44）與保母收到的信任邀請（N-48） | 「信任圈與轉介」，開關下方說明「保母夥伴邀請、婉拒後的轉介推薦」；畫面 testid 沿用偏好頁既有命名規則，由 SD-NOTIFY 定 | 已決（使用者決定 2026-12-24）：顯示名稱「信任圈與轉介」、說明「保母夥伴邀請、婉拒後的轉介推薦」→ §4.3、§4.4、BR-18、AC-3.1 |
| CQ-28 | BR-26 既有偏好轉換把 `REFERRAL` Email 重設為開啟，是因為當時它是隱藏類別；現在 `REFERRAL` 顯示於偏好頁，使用者在舊偏好頁（G-10，5 類可改）明確關掉的值要不要保留？ | 保留舊 `REFERRAL` 列的 Email 值（比照 CQ-24 對 `ORDER_AFFAIR` 的理由：使用者明確關掉的 Email 不應被悄悄打開）；BR-26、AC-3.8 隨之改為「P 的 `REFERRAL` Email 仍為關閉」。替代：維持 BR-26 現行（重設為開啟），理由是舊 `REFERRAL` 偏好管的是已停發的舊事件（`REFERRAL_RECEIVED` 等） | 已決（使用者決定 2026-12-24，修訂）：原決定「保留舊值」無法執行——正式環境 migration V20261212_10 已於 2026-12-12 expand 把 `REFERRAL` Email 重設為開啟，2026-12-19 contract 再執行一次，舊值已不存在；產品未上線、正式環境只有測試帳號，不補救。改為照已部署行為：`REFERRAL` 重設為開啟（SD-NOTIFY CQ-17）→ BR-26、AC-3.8、G-10 |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | (1) CQ-28 修訂：舊 `REFERRAL` Email 值已被 migration V20261212_10（2026-12-12 expand、2026-12-19 contract）重設為開啟，不補救；BR-26、AC-3.8（P 的「信任圈與轉介」為開啟、N-48 Email 待寄送）、G-10 改為照已部署行為。(2) N-44 連結文字「查看轉介」改為既有常數「前往查看」。狀態維持 In Review，AC 數不變 | (1) SD-NOTIFY CQ-17（使用者決定 2026-12-24）；(2) SD-NOTIFY N-1（使用者決定 2026-12-24） |
| 2026-12-24 | §4.4 A 表 N-44 對齊 PRD-010 BR-13 修訂：被推薦保母名稱改純文字，Email 只附 1 個「查看轉介」連結 → `/owner/referrals/{referralId}`，不含 `/booking/{sitterId}`。狀態維持 In Review，AC 不變 | SD-NOTIFY N-1（使用者決定 2026-12-24）；PRD-010 BR-13 |
| 2026-12-24 | 使用者決定寫入（狀態維持 In Review）：(1) N-49 維持 B 表，§4.4 加註 PRD-012 核准後移入 A 表；(2) CQ-27 已決：`REFERRAL` 顯示名稱「信任圈與轉介」、說明「保母夥伴邀請、婉拒後的轉介推薦」，§4.3、§4.4 說明、BR-18、AC-3.1 改為字面；(3) CQ-28 已決：上線轉換保留舊 `REFERRAL` Email 值、不重設為開啟，BR-26、AC-3.8（P 的「信任圈與轉介」仍關閉、N-48 Email 不寄送）、G-10 同步。AC 數不變（8 / 8 / 8） | 使用者決定 2026-12-24（CQ-27、CQ-28、N-49 位置） |
| 2026-12-24 | 核准後回寫，狀態 Approved → In Review（新增事件、開放 `REFERRAL` 類別、改 BR-4 / BR-18 / EX-10 / AC-3.1 / AC-3.7 屬規格內容變更）。表頭相依 PRD：PRD-010、PRD-020 移入已核准觸發來源，補 PRD-019；§1 事件數 41 → 44；§4.3、§4.4 說明補 `REFERRAL` 類別；§4.4 A 表新增 N-44 `REFERRAL_RECOMMENDED`、N-47 `ORDER_MEDIATED`、N-48 `TRUST_CIRCLE_INVITED`（自 C 表移入，刪除「APP Push」，CQ-9）；B 表新增 N-49 ADMIN 人工設定訂閱（`ACCOUNT_AUTH`、不可關閉；baseline §3.6 同日補列，觸發卡 PRD-012 仍 Draft 故放 B 表）；C 表 5 → 3；「不通知」改「加入 / 移除保母清單」並補信任圈不通知項；BR-4 補 N-49；BR-18 `REFERRAL` 顯示於偏好頁且 API 可修改，隱藏類別剩 2 個；EX-10 移除 `REFERRAL`；AC-3.1 改三類、AC-3.7 補 `REFERRAL` 可關閉斷言、AC-3.8「兩類」改「三類」；G-5 註明 PRD-010 已核准；§9.2 補 SD-NOTIFY、TS-014 兩列；新增 CQ-27（`REFERRAL` 顯示名稱）、CQ-28（BR-26 `REFERRAL` 舊值是否保留）。AC 數不變（8 / 8 / 8） | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫；`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1、R2-6、C-8；PRD-010 §9.2、PRD-019 §9.2、PRD-020 §9.2；PRD-012 主流程 D.6、CQ-D1（使用者決定 2026-12-24） |
| 2026-12-12 | 使用者核准，狀態 → Approved；BR-25 三項推導（取消導向目前角色通知中心、無該角色 profile 不提示、文案「此頁面」）一併由使用者確認 | 使用者 2026-12-12 核准 |
| 2026-12-12 | 依審查第 3 輪修訂，狀態 → In Review。CQ-26 進 §10 並已決（保留 baseline §3.7 判斷順序一句）。R3-I1：§9.2 補三列（SD-FRONTEND-SPEC 全域路由守衛、PRD-001 切換提示與動態建立 profile、現有 E2E 盤點），BR-25 註明實作歸 SD-FRONTEND-SPEC。R3-S1：BR-25 出處補「文案改『此頁面』屬推導」。R3-S2：BR-25 註明不觸發 PRD-001 動態建立 profile。AC 數不變（8 / 8 / 8） | 審查第 3 輪（`docs/reviews/PRD-014-notification-center.review.md`）；使用者 2026-12-12 決定（CQ-26） |
| 2026-12-12 | 依審查第 2 輪修訂，狀態 → In Review。CQ-24、CQ-25 搬入 §10 並已決。R2-I1 / CQ-25：BR-25 改為不判定來源、任何 `/owner/`、`/sitter/` 路由與目前角色不同即提示，出處標明取消導向為推導；§4.2-6、BR-14、EX-22 擴及書籤與分享連結；AC-2.5 改寫（情境 3 書籤、情境 4 無前綴或無該角色 profile 不提示）；對話框文案「此通知屬於」改「此頁面屬於」。R2-I2：BR-11 寫明單則已讀判定順序，AC-2.7 補 OWNER token 標記他人 SITTER 通知 → 403 `FORBIDDEN`；baseline §3.7 同步補一句。R2-I3：PRD-017 AC-2.8 情境 2 同步，§9.2 補列。R2-I4 / CQ-24：新增 BR-26（既有偏好轉換）、AC-3.8，G-10 改寫；子模組 3 AC 7 → 8。R2-S1：AC-1.3 改由飼主顯示名稱帶 `\r\n`。R2-S2：確認 PRD-000（Draft）§E 規定「無進行中訂單」才可註銷，AC-1.8 情境 1 改註明以資料注入建立前提。R2-S3：PRD-006 / 008 / 026 / 027 的「1 筆 Email 投遞紀錄」改「待寄送」。R2-S4：BR-5 註明節流以後端整合測試驗證、不列 AC。R2-S5：審查紀錄引用改為 `docs/reviews/PRD-014-notification-center.review.md`。R2-S6：baseline §3.6 補「否則指數退避」。AC 8 / 8 / 8 = 24 條 | 審查第 2 輪（`docs/reviews/PRD-014-notification-center.review.md`）；使用者 2026-12-12 決定（CQ-24、CQ-25 採建議預設值） |
| 2026-12-11 | 依審查第 1 輪修訂，狀態 Needs Clarification → In Review。CQ-18~23 搬入 §10 並已決。I1：BR-11 例外 `otherRoleHasUnread`，AC-2.6 斷言。I2：新增 BR-25（Email 連結角色切換提示）、EX-22、AC-2.5。I3 / CQ-21：§5 新增 D7、D8 與「不寄送（已註銷）」，BR-24 改寫、AC-1.8。I4：BR-22 定義 `orderId` 需雙方皆測試帳號，AC-1.7 補 D6 正向情境。I5 / CQ-22：BR-16 分層分頁、平台群組不佔名額、群組顯示與排序補出處，AC-2.8 改寫。I6 / CQ-20：新增「對象使用者」，BR-12、§4.4 加「對象」欄、N-40 / N-42 歸該保母群組，AC-2.2 情境 2。I7：PRD-005 / 006 / 009 / 022 / 026 / 027 措辭同步（§9.2）。I8 / CQ-19：BR-11、EX-21、AC-2.1。I9 / CQ-18：BR-5、D4、D5、EX-12、AC-1.4 情境 2 / 3，baseline CQ-52 修訂。S1：N-21 出處補 AC-1.1 / 1.3，PRD-023 §9 同步。S2：AC-1.3 刪除無意義的收款帳號斷言，改引 PRD-025 AC-1.6。S3：BR-17 預設頁 = 通知中心，AC-2.4 列出 SEC-WEB-5 [2] 全部向量。S4：BR-7 主旨純文字、`href` 屬性轉義。S5：BR-18 / EX-10 隱藏類別 400，§9.1 G-10 既有偏好重設。S6：AC-1.1 情境 3 指定 O1；清理排程身分併入 AC-1.6、EX-16。S7：SD-PLAN 同步。S8 / CQ-23：BR-14、AC-2.5。S9：子模組 1 重排（原 AC-1.2 + 1.3 合併為 AC-1.2；原 AC-1.4 + 1.8 合併為 AC-1.3；新增 AC-1.7 測試網域、AC-1.8 已註銷；原無交易情境移到後端單元測試）；子模組 2 重排（原 AC-2.5 + 2.6 合併為 AC-2.6；新增 AC-2.5 Email 連結；401 移到 AC-3.7）。AC 數 8 / 8 / 7 = 23 條不變 | 審查第 1 輪（`docs/reviews/PRD-014-notification-center.review.md`）；使用者 2026-12-11 決定（CQ-18~23 採建議預設值） |
| 2026-12-11 | CQ-1~17 全部已決（採建議預設值）：BR / AC / 主流程移除「待決」標記；CQ-14 採不可關閉 → N-28 改 Email 不可關閉、BR-4 補列、AC-3.4 文案補「或補款」；N-42 類別與可關閉依 CQ-15 填入；baseline CQ-73 同步修訂；§9.2 標註 PRD-005 / 016 / 017 / 022 / 023 / 024 / 025 已同步、SD-ORDER §7.2 N-28 待 SD-NOTIFY 同批修訂。標題維持（CQ-9 不做推播），狀態維持 Draft | 使用者 2026-12-11 決定 |
| 2026-12-11 | **全面重寫**（舊版 2026-05-09，89 行，Draft，未審）：改用新範本；標題改「通知中心、Email 投遞與通知偏好」（推播移入 CQ-9）；歸屬 SD 由 SD-014 改 SD-NOTIFY，TS 維持 TS-014；新增 3 個子模組（AC 8 / 8 / 7 = 23 條）、BR-1~24、EX-1~21、Email 投遞狀態機、§4.4 通知事件清單（已核准 41 + baseline 1 + 待併入 5）、§9.1 現況落差、§9.2 對其他文件的影響、§9.3 前提與風險、CQ-1~17。舊版「小鈴鐺 + 平鋪列表」改為 BR §5.8 兩層依對象彙整；舊版「認證優先推送」「90 天」等無出處規則刪除或改列 CQ | 全面重建（使用者決定：基準 = 需求文件 + 使用者決定，由上往下）；作為 SD-NOTIFY 上游 |
| 2026-05-09 | 建立 | — |
