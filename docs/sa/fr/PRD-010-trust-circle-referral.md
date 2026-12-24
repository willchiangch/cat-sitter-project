# PRD-010: 信任圈與婉拒後轉介

| 項目 | 內容 |
|------|------|
| 狀態 | In Review |
| 建立日期 | 2026-05-09（2026-12-24 依重建範本改寫） |
| 歸屬 SD | SD-TRUST（`docs/sd/00-SD-PLAN.md` §0；目前 SD-TRUST 只涵蓋 PRD-017，本卡核准後併入） |
| 測試情境 | TS-010 |
| 相依 PRD | PRD-027（婉拒與轉介兩步驟、轉介前置條件、入口只在婉拒成功對話框 BR-3、CQ-3、CQ-5、AC-1.5、EX-16）；PRD-005（`bookability` 判斷 §4.1、黑名單 PRO+ / 白名單 ULTIMATE BR-6、BR-7）；PRD-018（`bookability` 共用判斷 BR-9、不揭露封鎖 BR-10、`isOpen` 已移除 BR-18；被推薦保母預約頁 `/booking/{sitterId}`）；PRD-001（黑白名單不對任何人揭露 §3、Email 正規化與防列舉 BR-14）；PRD-014（通知機制、偏好、類別 `REFERRAL`、N-44、CQ-9 不做 Push）；PRD-000（Email 正規化、帳號註銷） |
| 引用基準 | `docs/sa/00-DOMAIN-BASELINE.md` §1.1（角色、`ROLE_MISMATCH`）、§1.2（身分取自 token、403 / 404；黑白名單不揭露）、§2.1（方案矩陣：無信任圈列）、§2.2（訂閱鎖定 / 停權只擋新生意）、§3.2 O3（婉拒可附轉介）、§3.6（通知 outbox、Email 投遞與退避、冪等）、§3.7（錯誤碼、判斷順序）、§5（UTC 儲存、Asia/Taipei 顯示） |

> 一張 PRD = 一個可獨立驗收的功能。子模組 AC ≤ 8 條，子模組 > 3 個就拆卡。
> 共用概念（角色、SaaS 額度、訂單狀態、時間起算點）只能**引用** DOMAIN-BASELINE，不得在這裡重新定義；要改就改 baseline。

---

## 1. 背景與目的

保母無法接某張預約時，希望把飼主介紹給自己信任的同行，不讓飼主落空。本卡定義保母之間的「信任圈」（雙向同意的夥伴關係）與「婉拒後轉介」：保母依 PRD-027 先婉拒訂單，婉拒成功後可從信任圈中挑選**對該飼主可預約**的夥伴，系統以站內通知與 Email 把推薦語與夥伴預約連結寄給飼主。轉介只是資訊媒介，不建立訂單、不改變原訂單狀態，本卡不含分潤。

用詞：本卡不以「白名單」描述信任圈（BR §5.3 原文「私人白名單」與預約門禁白名單撞名，PRD-001 §9.1）。

## 2. 使用者故事

- **US-1** 身為保母，我希望以對方 Email 邀請同行加入信任圈，對方同意後彼此成為夥伴，以便日後互相轉介。
- **US-2** 身為保母，我希望能撤回未回應的邀請、拒絕收到的邀請、隨時移除夥伴。
- **US-3** 身為保母，我婉拒一張訂單後，希望能挑選信任圈中可接這位飼主的夥伴並附推薦語，以便飼主找到替代人選。
- **US-4** 身為飼主，我的預約被婉拒後，希望收到原保母推薦的夥伴與預約連結。

## 3. 角色與權限

| 動作 | OWNER | SITTER | ADMIN | 匿名 | 方案限制 |
|------|-------|--------|-------|------|---------|
| 送出信任邀請 | ✗ 403 `ROLE_MISMATCH` | 本人 | ✗ 403 `ROLE_MISMATCH` | ✗ 401 | 無（四級皆可，BR-15） |
| 接受 / 拒絕邀請 | ✗ 403 | 本人為被邀請者的邀請 | ✗ 403 | ✗ 401 | 無 |
| 撤回邀請 | ✗ 403 | 本人為邀請者的邀請 | ✗ 403 | ✗ 401 | 無 |
| 查看信任圈 / 收到的邀請 | ✗ 403 | 本人 | ✗ 403 | ✗ 401 | 無 |
| 移除夥伴 | ✗ 403 | 本人為關係一方 | ✗ 403 | ✗ 401 | 無 |
| 查看轉介候選 / 送出轉介 | ✗ 403 | 本人為該訂單 sitter，且訂單符合 BR-10 前置條件 | ✗ 403 | ✗ 401 | 無；訂閱鎖定、停權、KYC 未通過也可（BR-16） |
| 收到轉介通知 | 該訂單 owner | — | — | — | 無 |
| 查詢「誰把我轉介給誰」 | ✗（不提供） | ✗（被推薦保母不提供任何端點，BR-14） | ✗（不提供） | ✗ | — |

- token `currentRole` 不是 SITTER → 403 `ROLE_MISMATCH`（端點層，baseline §3.7 第 3 步）。
- 資源存在但呼叫者不是當事人 / 不是該動作的操作方 → 403 `FORBIDDEN`；不存在 → 404 `NOT_FOUND`（baseline §1.2）。
- 轉介的飼主一律取自訂單，不接受客戶端傳入飼主 id（BR-10）。

## 4. 主流程

### 4.1 送出信任邀請

1. 保母 A 在「我的」>「信任圈管理」（BR §5.3；路由由 SD 定，例 `/sitter/trust-circle`）按 `sitter-trust-circle-btn-invite`，在 `sitter-trust-circle-input-email` 輸入對方 Email，按 `sitter-trust-circle-btn-invite-submit`。
2. 系統依 BR-6 判斷順序檢查格式、自己、A 的上限。
3. 通過後：若該 Email（正規化後）屬於一個未註銷且有 SITTER profile 的帳號 B，且 A、B 之間沒有 `PENDING` / `ACCEPTED` 的紀錄 → 建立 `PENDING` 邀請（T1），同交易通知 B（BR-13）；若 B 對 A 已有 `PENDING` 邀請 → 直接成立（T6）。其他情形不建立、不通知。
4. 不論哪一種結果，回應一律 202，body 相同，畫面顯示 `sitter-trust-circle-invite-result`「已送出邀請」（BR-2）。

### 4.2 回應邀請

1. 保母 B 在信任圈管理頁的「收到的邀請」`sitter-trust-circle-incoming-{requestId}` 看到邀請者的顯示名稱（DN-1）。
2. B 按 `sitter-trust-circle-incoming-{requestId}-btn-accept` → `ACCEPTED`（T2），雙方信任圈都出現對方；或按 `…-btn-decline` → `DECLINED`（T3）。兩者都不通知 A（BR-13）。
3. A 可在待回應期間撤回 → `WITHDRAWN`（T4）。邀請沒有逾期（BR-4）。

### 4.3 信任圈清單與移除

1. 信任圈清單 `sitter-trust-circle-item-{partnerSitterId}` 顯示夥伴顯示名稱（DN-1）與「檢視預約頁」連結 `/booking/{partnerSitterId}`（BR §5.3「檢視對方的預約網頁」）。
2. 任一方按 `sitter-trust-circle-item-{partnerSitterId}-btn-remove` 並確認 → `REMOVED`（T5），雙方清單同時不再顯示對方，不通知對方（BR-5）。

### 4.4 婉拒後轉介（PRD-027 兩步驟）

1. 保母 A 依 PRD-027 §4.1 婉拒訂單（O3 SITTER）；婉拒成功後同一對話框出現 `sitter-order-decline-btn-referral`「轉介信任圈夥伴」（PRD-027 BR-3）。不轉介而關閉對話框後不再提供入口（含歷史訂單頁）。
2. A 點擊後，系統以訂單 id 查詢轉介候選：檢查 BR-10 前置條件；回傳 A 的夥伴中，對**該訂單 owner** 的 `bookability = BOOKABLE` 者（BR-11），每筆含顯示名稱（DN-1）與 `sitterId`，不含任何排除原因。
3. 候選為空 → `sitter-referral-empty`「目前沒有可推薦的夥伴」，不可送出。
4. A 在 `sitter-referral-candidate-{sitterId}` 勾選 1 位到全部（`sitter-referral-btn-select-all`），選填推薦語 `sitter-referral-input-message`（0–200 字），按 `sitter-referral-btn-submit`（帶 `Idempotency-Key`）。
5. 系統重驗前置條件與目標（BR-10~BR-12）→ 建立轉介紀錄 201，同交易通知訂單 owner（BR-13）；不通知被推薦保母（BR-14）；原訂單狀態不變（仍 `CANCELLED`）。
6. 轉介失敗時婉拒不回滾，對話框顯示「轉介未送出，請稍後再試」且可重試（PRD-027 EX-16）。

## 5. 狀態轉移

信任邀請（一筆紀錄代表一對保母的一次邀請；成立後同一筆即代表夥伴關係）。

```mermaid
stateDiagram-v2
    [*] --> PENDING: T1 A 送出邀請
    PENDING --> ACCEPTED: T2 B 接受 / T6 B 反向邀請
    PENDING --> DECLINED: T3 B 拒絕
    PENDING --> WITHDRAWN: T4 A 撤回
    ACCEPTED --> REMOVED: T5 任一方移除
    DECLINED --> [*]
    WITHDRAWN --> [*]
    REMOVED --> [*]
```

| # | 從 | 到 | 觸發者 | 前置條件 | 不符時錯誤碼 |
|---|----|----|-------|---------|-------------|
| T1 | （無） | `PENDING` | 邀請者 A（SITTER） | Email 格式合法、非 A 本人 Email、A 已成立夥伴 < 50、目標為未註銷的保母帳號 B、A–B 間無 `PENDING` / `ACCEPTED` 紀錄（任一方向）、B 對 A 無 `PENDING` | 400 `VALIDATION_FAILED`；422 `TRUST_INVITE_SELF_NOT_ALLOWED`；422 `TRUST_CIRCLE_LIMIT_REACHED`；目標不符或已有紀錄 → 仍 202、不建立（BR-2） |
| T2 | `PENDING` | `ACCEPTED` | 被邀請者 B | 邀請仍 `PENDING`；B 已成立夥伴 < 50（A 端上限見 CQ-12） | 403 `FORBIDDEN`（非被邀請者）；409 `TRUST_REQUEST_STATE_CONFLICT`（payload `currentStatus`）；422 `TRUST_CIRCLE_LIMIT_REACHED` |
| T3 | `PENDING` | `DECLINED` | 被邀請者 B | 邀請仍 `PENDING` | 403 `FORBIDDEN`；409 `TRUST_REQUEST_STATE_CONFLICT` |
| T4 | `PENDING` | `WITHDRAWN` | 邀請者 A | 邀請仍 `PENDING` | 403 `FORBIDDEN`（非邀請者）；409 `TRUST_REQUEST_STATE_CONFLICT` |
| T5 | `ACCEPTED` | `REMOVED` | A 或 B | 關係仍 `ACCEPTED` | 403 `FORBIDDEN`（非關係一方）；409 `TRUST_REQUEST_STATE_CONFLICT` |
| T6 | `PENDING`（A→B） | `ACCEPTED` | B 以 A 的 Email 送出邀請 | A→B 仍 `PENDING`；B 已成立夥伴 < 50 | 422 `TRUST_CIRCLE_LIMIT_REACHED`（B 端）；其他情形同 T1 一律 202 |
| — | 任一 | （夥伴註銷） | 系統 | 見 CQ-11 | — |

轉介紀錄沒有狀態機：一張訂單至多一筆，建立後不可修改、不可撤回（BR-12）。轉介不造成任何訂單主狀態轉移（baseline O3「可附轉介」指此婉拒後的獨立請求）。

## 6. 業務規則

### 6.1 信任圈

| # | 規則 | 出處 |
|---|------|------|
| BR-1 | 信任關係須雙向同意：A 送邀請、B 接受才成立；成立後雙方清單皆顯示對方 | CQ-1（使用者 2026-12-24）；BR §5.3「搜尋並加入保母」 |
| BR-2 | 邀請以對方 Email 送出（依 PRD-001 BR-14 / PRD-000 正規化：去頭尾空白轉小寫；長度上限 254；欄位名 `targetEmail`）。通過 BR-6 的格式、自己、上限檢查後，回應一律 202、body 相同（`message=已送出邀請`，不含邀請 id、對方名稱或任何依目標而異的欄位），不揭露該 Email 是否註冊、是否為保母、是否已有邀請或已是夥伴。只有目標為未註銷的保母帳號且 T1 / T6 條件成立時才建立邀請或成立關係並通知 | CQ-2（使用者 2026-12-24）；PRD-001 BR-14 防列舉原則；NFR-003 CQ-7；跨卡檢查 C-1 |
| BR-3 | 同一對保母（不分方向）同時最多一筆 `PENDING` 或 `ACCEPTED`；A→B `PENDING` 時 B 對 A 送邀請 → 視為 B 接受（T6），不另建 B→A 邀請；兩人同時互相送出時也只成立一筆關係 | CQ-1（使用者 2026-12-24）；審查第 1 輪 #3 |
| BR-4 | 待回應邀請沒有逾期；邀請者可撤回（T4） | CQ-1（使用者 2026-12-24） |
| BR-5 | 任一方可隨時移除（T5）即解除，雙方清單同時移除對方，不通知對方。移除後雙方轉介候選不再含對方 | CQ-1（使用者 2026-12-24）；原 PRD-010 主流程 A.4 |
| BR-6 | 送出邀請的錯誤判斷順序（baseline §3.7）：401 → 403 `ROLE_MISMATCH` → 400 `VALIDATION_FAILED`（`field=targetEmail`：空白、格式錯誤、超過 254）→ 422 `TRUST_INVITE_SELF_NOT_ALLOWED`（正規化後等於 A 帳號當下 Email，文案「不能邀請自己」）→ 422 `TRUST_CIRCLE_LIMIT_REACHED`（A 已成立 50 位，payload `limit=50`）→ 202。目標相關的判斷全部在 202 之後進行，不影響回應 | CQ-2、CQ-7（使用者 2026-12-24）；baseline §3.7 |
| BR-7 | 每位保母信任圈最多 50 位已成立夥伴；超過 → 422 `TRUST_CIRCLE_LIMIT_REACHED`（`limit=50`），文案「信任圈最多 50 位」。待回應邀請是否計入見 CQ-12 | CQ-7（使用者 2026-12-24） |
| BR-8 | 回應 / 撤回 / 移除的錯誤判斷順序：401 → 403 `ROLE_MISMATCH` → 404 `NOT_FOUND`（邀請不存在）→ 403 `FORBIDDEN`（不是該動作的操作方：接受 / 拒絕限被邀請者，撤回限邀請者，移除限關係一方）→ 409 `TRUST_REQUEST_STATE_CONFLICT`（payload `currentStatus`）→ 422 `TRUST_CIRCLE_LIMIT_REACHED`（僅接受）。同一筆邀請的狀態變更互斥：撤回與接受等跨使用者同時送出時，只有一個成功，另一個回 409 | baseline §1.2、§3.7；審查第 1 輪 #3（跨角色競爭需處理） |
| BR-9 | 清單與邀請的顯示名稱依 DN-1（公開名稱優先、退回帳號名稱，SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`）；不顯示對方 Email | 跨卡檢查 C-10；SD-NOTIFY 2026-12-16 使用者決定（範本參數依 DN-1） |

### 6.2 轉介

| # | 規則 | 出處 |
|---|------|------|
| BR-10 | 轉介與候選查詢的前置條件：訂單 `CANCELLED`、`cancelledBy=SITTER`、有 `ORDER_REJECTED` log（O3 SITTER 婉拒）、呼叫者為該訂單 sitter。飼主取自訂單 owner。O4 評估逾期、O7 付款前取消、飼主撤回的訂單不符 → 409 `ORDER_STATE_CONFLICT`（payload `currentStatus`）；非該訂單 sitter → 403 `FORBIDDEN`。前端只在婉拒成功對話框提供入口，關閉後不再提供（含歷史訂單頁） | PRD-027 BR-3、BR-13、CQ-3、CQ-5（Approved）；baseline O3；跨卡檢查 S-1 |
| BR-11 | 轉介候選 = 呼叫者已成立夥伴中，對該訂單 owner 的 `bookability = BOOKABLE` 者；判斷與 PRD-005 §4.1 / PRD-018 BR-9 同一判斷與順序（SD-ORDER `SitterBookabilityQuery.evaluate`，viewer = 訂單 owner）：隱藏、KYC 未通過、停權、訂閱鎖定、本月額度已滿、全域黑名單（夥伴當下 PRO / ULTIMATE）、全域白名單外（夥伴當下 ULTIMATE）、夥伴即為該飼主本人（`SELF`）皆排除。不符者不列、不標原因，回應不含任何可推知排除成因的欄位 | CQ-5（使用者 2026-12-24）；PRD-005 §4.1、BR-6、BR-7；PRD-001 §3；PRD-018 BR-10；跨卡檢查 C-2、C-3、X-1 |
| BR-12 | 單次轉介可選 1 位到全部候選；推薦語選填，去頭尾空白後 0–200 字，不套敏感詞；同一訂單只能轉介一次，第二次 → 409 `REFERRAL_ALREADY_SENT`；送出須帶 `Idempotency-Key`（baseline §3.6，同 key 同內容回放第一次結果）。選取的對象不是呼叫者當下的夥伴 → 422 `REFERRAL_TARGET_INVALID`，整筆不建立 | CQ-7（使用者 2026-12-24）；BR §5.3「單一或全部信任圈保母」；baseline §3.6 |
| BR-13 | 通知（站內一律寫入；Email 依 PRD-014 BR-3 偏好，類別 `REFERRAL` 可關閉；不做 Push）：轉介成功 → 訂單 owner（事件 `REFERRAL_RECOMMENDED`，內容含原保母 DN-1 顯示名稱、推薦語（空白時省略）、被推薦保母 DN-1 顯示名稱與預約連結 `/booking/{sitterId}`；則數見 CQ-16）；送出邀請成功建立 → 被邀請保母（事件 `TRUST_CIRCLE_INVITED`，SITTER，含邀請者 DN-1 顯示名稱，連結信任圈管理頁）。接受、拒絕、撤回、移除都不通知。通知與觸發的寫入同一交易（baseline §3.6） | CQ-8（使用者 2026-12-24）；BR §5.3（給客人 Email）；PRD-014 CQ-9（不做 Push）、BR-3；baseline §3.6 |
| BR-14 | 不通知被推薦保母；轉介紀錄與通知不含飼主 Email、電話；被推薦保母沒有可查得被轉介飼主或轉介紀錄的端點 | CQ-4（使用者 2026-12-24）；審查第 1 輪 #6、#14 |
| BR-15 | 信任圈與轉介不分方案等級：FREE / BASIC / PRO / ULTIMATE 都可邀請、接受、移除、發起轉介、被推薦 | CQ-6（使用者 2026-12-24）；baseline §2.1（方案矩陣無此列） |
| BR-16 | 發起者訂閱鎖定、ADMIN 停權或 KYC 未通過時，仍可管理信任圈與發起轉介，不回 `SUBSCRIPTION_LOCKED` / `PLAN_REQUIRED`（轉介不屬 baseline §2.2 的新生意） | CQ-9（使用者 2026-12-24）；baseline §2.2 |
| BR-17 | 轉介送出的錯誤判斷順序（baseline §3.7）：401 → 冪等回放 → 403 `ROLE_MISMATCH` → 404 `NOT_FOUND`（訂單）→ 403 `FORBIDDEN` → 400 `VALIDATION_FAILED`（缺 `Idempotency-Key`、未選任何對象、推薦語超過 200 字）→ 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` → 409 `ORDER_STATE_CONFLICT` → 409 `REFERRAL_ALREADY_SENT`（模組狀態類 409，緊接第 9 步）→ 422 `REFERRAL_TARGET_INVALID`（第 12 步）。候選查詢同此順序（無冪等與輸入步驟） | baseline §3.7 |
| BR-18 | 轉介紀錄保存：訂單、發起保母、飼主（取自訂單）、被推薦保母清單、推薦語、建立時間（UTC，顯示 Asia/Taipei） | baseline §5；審查第 1 輪 #11 |
| BR-19 | 飼主端只有通知與連結，沒有接受 / 拒絕轉介的動作；轉介後的預約、付款由飼主與被推薦保母依 PRD-005 另行成立訂單 | CQ-10（使用者 2026-12-24）；原 PRD-010 資料規則「轉介性質」 |
| BR-20 | 不提供非訂單關聯的主動分享轉介（原 D 段），也不提供以飼主 Email / 帳號 id 發送轉介 | CQ-3（使用者 2026-12-24）；跨卡檢查 C-1 |

## 7. 例外處理

| # | 情境 | 系統行為 | HTTP / 錯誤碼 | 使用者看到 |
|---|------|---------|--------------|-----------|
| EX-1 | 未登入 | 拒絕 | 401 `UNAUTHENTICATED` | 導向登入 |
| EX-2 | OWNER / ADMIN token 呼叫信任圈或轉介端點 | 拒絕，不改資料 | 403 `ROLE_MISMATCH` | 「請切換為保母身分」 |
| EX-3 | 非被邀請者接受 / 拒絕、非邀請者撤回、非關係一方移除（BOLA） | 拒絕，不改資料 | 403 `FORBIDDEN` | 「無權限操作此邀請」 |
| EX-4 | 邀請 / 關係不存在 | 拒絕 | 404 `NOT_FOUND` | 「邀請不存在」 |
| EX-5 | 邀請自己的 Email | 不建立 | 422 `TRUST_INVITE_SELF_NOT_ALLOWED` | 「不能邀請自己」 |
| EX-6 | Email 空白 / 格式錯誤 / 超過 254 字 | 不建立 | 400 `VALIDATION_FAILED`（`field=targetEmail`） | 欄位錯誤提示 |
| EX-7 | 目標 Email 未註冊 / 非保母 / 已註銷 / 已有邀請或已是夥伴 | 不建立、不通知 | 202（與成功相同） | 「已送出邀請」 |
| EX-8 | 信任圈已滿 50 位（邀請者送出，或接受者接受） | 不建立 / 不成立 | 422 `TRUST_CIRCLE_LIMIT_REACHED`（`limit=50`） | 「信任圈最多 50 位」 |
| EX-9 | 狀態不允許（已接受 / 已拒絕 / 已撤回的邀請再操作；已移除的關係再移除；撤回與接受同時送出的後到者） | 不改資料 | 409 `TRUST_REQUEST_STATE_CONFLICT`（`currentStatus`） | 「邀請狀態已變更，請重新整理」 |
| EX-10 | 轉介：非該訂單 sitter | 拒絕 | 403 `FORBIDDEN` | 「無權限操作此訂單」 |
| EX-11 | 轉介：訂單不是保母婉拒取消（`PENDING`、O4、O7、飼主撤回） | 拒絕 | 409 `ORDER_STATE_CONFLICT`（`currentStatus`） | 「此訂單無法轉介」 |
| EX-12 | 轉介：同一訂單第二次送出（不同 key） | 不建立、不通知 | 409 `REFERRAL_ALREADY_SENT` | 「此訂單已轉介過」 |
| EX-13 | 轉介：重複送出（同一 `Idempotency-Key`、同內容） | 回放第一次結果，不重複寫入與通知 | 201（回放） | 同第一次 |
| EX-14 | 轉介：同 key 不同內容 / 同 key 處理中 / 缺 key | 拒絕 | 422 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` / 400 `VALIDATION_FAILED`（`field=Idempotency-Key`） | 「轉介未送出，請稍後再試」 |
| EX-15 | 轉介：選取非夥伴（含已被移除的夥伴） | 整筆不建立 | 422 `REFERRAL_TARGET_INVALID` | 「推薦對象已變更，請重新選擇」，前端重抓候選 |
| EX-16 | 轉介：選取的夥伴仍是夥伴，但開啟清單後才變成對該飼主非 `BOOKABLE` | 見 CQ-15 | 見 CQ-15 | — |
| EX-17 | 轉介：未選任何對象 / 推薦語超過 200 字 | 拒絕 | 400 `VALIDATION_FAILED`（`field=targetSitterIds` / `message`） | 欄位錯誤提示 |
| EX-18 | 轉介失敗（任一錯誤） | 婉拒已成立不回滾 | 依上列 | 「轉介未送出，請稍後再試」；訂單仍為已婉拒（PRD-027 EX-16） |
| EX-19 | Email 投遞失敗（Resend） | 轉介與站內通知已提交不受影響；Email 依 baseline §3.6 重試最多 5 次，失敗記於通知投遞狀態 | 201（轉介） | 飼主站內通知仍可見 |
| EX-20 | 方案不足 / 訂閱鎖定 / 停權 / KYC 未通過 | 不適用：不擋（BR-15、BR-16） | — | — |
| EX-21 | 樂觀鎖 | 邀請狀態變更以 BR-8 互斥處理；客戶端不傳 version（baseline §3.6） | 409 `TRUST_REQUEST_STATE_CONFLICT` | 同 EX-9 |
| EX-22 | GCS | 不適用：本功能不上傳檔案 | — | — |

## 8. 驗收標準（AC）

### 子模組 1：信任邀請

- [ ] **AC-1.1 (回應不揭露目標)**：Given 保母 A；B 為保母、O 只有 OWNER profile、`nobody@example.com` 未註冊，B 與 O 的未讀通知數皆為 0，When A 分別以 B、O 的 Email 與 `nobody@example.com` 送出邀請，Then 三者皆 202、body 完全相同（`message=已送出邀請`，無邀請 id）、畫面皆顯示「已送出邀請」；B 有 1 則站內通知（類型 `TRUST_CIRCLE_INVITED`、類別 `REFERRAL`、含 A 的顯示名稱），O 的通知數仍為 0；When A 再以 ` B@Example.COM `（大小寫與空白不同）送出，Then 202、B 的通知仍為 1 則、B 收到的邀請仍為 1 筆。對應：T1、BR-2、BR-3、BR-13、EX-7
- [ ] **AC-1.2 (自己與格式)**：When A 以自己帳號的 Email 送出，Then 422 `TRUST_INVITE_SELF_NOT_ALLOWED`、顯示「不能邀請自己」；When 送出空白、`abc`、255 字元的 Email，Then 皆 400 `VALIDATION_FAILED`（`field=targetEmail`）。對應：BR-6、EX-5、EX-6
- [ ] **AC-1.3 (接受)**：Given A→B 邀請 `PENDING`、A 未讀通知數為 n，When B 按 `sitter-trust-circle-incoming-{requestId}-btn-accept`，Then 200、邀請 `ACCEPTED`；A 的信任圈出現 `sitter-trust-circle-item-{B}`、B 的信任圈出現 `sitter-trust-circle-item-{A}`；A 的未讀通知數仍為 n。對應：T2、BR-1、BR-13
- [ ] **AC-1.4 (拒絕)**：Given A→B `PENDING`、A 未讀通知數為 n，When B 按 `…-btn-decline`，Then 200、邀請 `DECLINED`；雙方信任圈皆無對方、B 的收到邀請清單不再有此筆、A 未讀通知數仍為 n；When B 再按接受（API），Then 409 `TRUST_REQUEST_STATE_CONFLICT`、`currentStatus=DECLINED`。對應：T3、BR-8、EX-9
- [ ] **AC-1.5 (撤回與併發)**：情境 1：Given A→B `PENDING`，When A 撤回，Then 200、`WITHDRAWN`、B 的收到邀請清單不再有此筆；When B 接受（API），Then 409 `TRUST_REQUEST_STATE_CONFLICT`、`currentStatus=WITHDRAWN`。情境 2：Given A→C `PENDING`，When A 撤回與 C 接受同時送出，Then 恰一個 200、另一個 409 `TRUST_REQUEST_STATE_CONFLICT`，邀請最終狀態為 `WITHDRAWN` 或 `ACCEPTED` 之一，且雙方清單與該狀態一致。對應：T4、BR-4、BR-8、EX-21
- [ ] **AC-1.6 (互相邀請自動成立)**：情境 1：Given A→B `PENDING`，When B 以 A 的 Email 送出邀請，Then 202、A→B 變為 `ACCEPTED`、不存在 B→A 的 `PENDING`、雙方清單皆顯示對方、A 未收到新通知。情境 2：Given A、D 無任何邀請，When A 對 D 與 D 對 A 同時送出邀請，Then 兩者皆 202，最終 A–D 之間恰一筆 `PENDING` 或 `ACCEPTED`。對應：T6、BR-3
- [ ] **AC-1.7 (越權與角色)**：Given A→B `PENDING`，When 保母 C 接受或拒絕此邀請，Then 403 `FORBIDDEN`；When A 接受自己送出的邀請，Then 403 `FORBIDDEN`；When B 撤回，Then 403 `FORBIDDEN`；When 對不存在的 requestId 操作，Then 404 `NOT_FOUND`；When OWNER 模式 token 或 ADMIN token 呼叫送出邀請、信任圈列表，Then 403 `ROLE_MISMATCH`；When 未帶 token，Then 401。以上邀請狀態皆不變。對應：§3、BR-8、EX-2~EX-4
- [ ] **AC-1.8 (上限)**：情境 1：Given A 已成立 50 位夥伴、無待回應邀請，When A 以任一 Email（含未註冊者）送出邀請，Then 422 `TRUST_CIRCLE_LIMIT_REACHED`、payload `limit=50`、顯示「信任圈最多 50 位」。情境 2：Given E→B `PENDING`、B 已成立 50 位夥伴，When B 接受，Then 422 `TRUST_CIRCLE_LIMIT_REACHED`、邀請仍 `PENDING`。對應：T1、T2、BR-7、EX-8

### 子模組 2：信任圈清單與移除

- [ ] **AC-2.1 (清單內容)**：Given A 與 B（公開名稱「小橘保母」）、C（未設公開名稱、帳號名稱「陳小美」）為夥伴，When A 開啟信任圈管理頁，Then 顯示 `sitter-trust-circle-item-{B}`「小橘保母」與 `sitter-trust-circle-item-{C}`「陳小美」，各有連到 `/booking/{id}` 的「檢視預約頁」；頁面與 API 回應不含 B、C 的 Email。對應：BR-9
- [ ] **AC-2.2 (移除)**：Given A、B 為夥伴、B 未讀通知數為 n，When A 按 `sitter-trust-circle-item-{B}-btn-remove` 並確認，Then 200、關係 `REMOVED`；A、B 的信任圈皆不再顯示對方；B 未讀通知數仍為 n；A 之後婉拒訂單時的轉介候選不含 B、B 的轉介候選不含 A；When A 再移除同一關係，Then 409 `TRUST_REQUEST_STATE_CONFLICT`、`currentStatus=REMOVED`。對應：T5、BR-5、EX-9
- [ ] **AC-2.3 (第三人不得移除)**：Given A、B 為夥伴，When 保母 C 移除此關係，Then 403 `FORBIDDEN`、關係仍 `ACCEPTED`。對應：T5、BR-8、EX-3
- [ ] **AC-2.4 (方案與鎖定不限)**：Given 保母 F 為 FREE 且訂閱已鎖定、保母 K 為 KYC `PENDING_REVIEW`、保母 Z 被 ADMIN 停權，When F 邀請 K、K 接受、Z 邀請 F、F 接受、F 移除 Z，Then 依序 202、200、202、200、200，任一步皆無 `SUBSCRIPTION_LOCKED` / `PLAN_REQUIRED`。對應：BR-15、BR-16、EX-20

### 子模組 3：婉拒後轉介

- [ ] **AC-3.1 (候選只列對該飼主 BOOKABLE 的夥伴)**：Given 保母 A 依 PRD-027 婉拒飼主 O 的訂單 X；A 的夥伴：P1（`BOOKABLE`）、P2（隱藏）、P3（PRO、全域黑名單含 O）、P4（ULTIMATE、全域白名單不含 O）、P5（KYC `PENDING_REVIEW`）、P6（訂閱鎖定）、P7（BASIC、殘留全域黑名單含 O）、P8（帳號即為 O 的 SITTER profile），When A 點 `sitter-order-decline-btn-referral` 開啟候選，Then 候選恰為 P1、P7（`sitter-referral-candidate-{P1}`、`…-{P7}`），每筆欄位只有 `sitterId` 與顯示名稱，回應不含任何排除數量或原因欄位。對應：BR-11
- [ ] **AC-3.2 (空清單)**：Given A 的夥伴對 O 皆非 `BOOKABLE`（或 A 沒有夥伴），When 開啟候選，Then 200、空陣列、顯示 `sitter-referral-empty`「目前沒有可推薦的夥伴」、`sitter-referral-btn-submit` 停用。對應：BR-11、§4.4 步驟 3
- [ ] **AC-3.3 (送出轉介與通知)**：Given AC-3.1 的候選，O 的 `REFERRAL` Email 偏好為開啟，P1 未讀通知數為 n，When A 勾選 P1、P7、推薦語輸入「  擅長照顧老貓  」並送出（帶 `Idempotency-Key`），Then 201；O 有類別 `REFERRAL`、類型 `REFERRAL_RECOMMENDED` 的站內通知（則數依 CQ-16），內容合計含 A 的顯示名稱、「擅長照顧老貓」（無頭尾空白）、P1 與 P7 的顯示名稱與 `/booking/{P1}`、`/booking/{P7}` 連結，Email 投遞狀態為待寄送（`PENDING`）；通知與轉介紀錄不含 O 的 Email 或電話；P1、P7 未讀通知數不變；訂單 X 仍為 `CANCELLED`、`order_logs` 無新的狀態轉移紀錄。對應：BR-12、BR-13、BR-14、BR-18
- [ ] **AC-3.4 (前置條件不符)**：When A 對以下訂單開啟候選或送出轉介：仍 `PENDING` 的訂單、O4 評估逾期取消的訂單、O7 付款前取消的訂單、飼主撤回的訂單，Then 皆 409 `ORDER_STATE_CONFLICT`（payload `currentStatus`）；When 保母 C 對 A 婉拒的訂單 X 操作，Then 403 `FORBIDDEN`；When 對不存在的訂單操作，Then 404 `NOT_FOUND`。對應：BR-10、BR-17、EX-10、EX-11
- [ ] **AC-3.5 (一次與冪等)**：Given A 已對訂單 X 以 key K1 轉介成功，When 以 K1 與相同內容重送，Then 回放 201、O 的 `REFERRAL_RECOMMENDED` 通知則數不變；When 以 K1 不同內容送出，Then 422 `IDEMPOTENCY_KEY_REUSED`；When 以新 key K2 送出，Then 409 `REFERRAL_ALREADY_SENT`、無新通知；When 不帶 `Idempotency-Key`，Then 400 `VALIDATION_FAILED`（`field=Idempotency-Key`）。對應：BR-12、BR-17、EX-12~EX-14
- [ ] **AC-3.6 (輸入與對象驗證)**：Given A 婉拒訂單 Y 且尚未轉介，When 未勾選任何對象送出，Then 400 `VALIDATION_FAILED`；When 推薦語去頭尾空白後 201 字，Then 400 `VALIDATION_FAILED`（`field=message`）；When 推薦語恰 200 字且含敏感詞表中的詞，Then 201、通知內容保留原文；When 選取對象含非 A 夥伴的保母 Q（或開清單後被移除的夥伴），Then 422 `REFERRAL_TARGET_INVALID`、O 無新通知、Y 仍可再轉介。對應：BR-12、EX-15、EX-17
- [ ] **AC-3.7 (角色、方案與鎖定)**：When OWNER 模式 token 或 ADMIN token 呼叫候選或送出轉介，Then 403 `ROLE_MISMATCH`；Given A 為 FREE 且訂閱已鎖定、被 ADMIN 停權，When A 婉拒後轉介，Then 候選 200、送出 201。對應：§3、BR-15、BR-16、EX-2、EX-20
- [ ] **AC-3.8 (轉介失敗不回滾、Email 失敗不影響)**：情境 1：Given 轉介送出回 500 `INTERNAL_ERROR`（注入）或 409 `IDEMPOTENCY_IN_PROGRESS`，Then 訂單仍 `CANCELLED`、轉介紀錄 0 筆、O 無新通知、對話框顯示「轉介未送出，請稍後再試」且 `sitter-referral-btn-submit` 可再按。情境 2：Given Resend 對 O 的轉介 Email 回 5xx，When A 送出轉介，Then 201、O 的站內通知存在，該通知 Email 投遞依 baseline §3.6 重試，第 5 次失敗後投遞狀態為失敗、轉介紀錄仍存在。對應：EX-18、EX-19；PRD-027 EX-16

## 9. 影響範圍

| 面向 | 內容 |
|------|------|
| 資料 | 信任邀請（邀請者、被邀請者帳號、狀態 `PENDING` / `ACCEPTED` / `DECLINED` / `WITHDRAWN` / `REMOVED`、建立 / 回應 / 移除時間 UTC；同一對保母不分方向至多一筆 `PENDING` 或 `ACCEPTED`）；轉介紀錄（BR-18；訂單唯一）。現行 `sitter_trust_circles`（BR §6）與轉介表的改寫由 SD-TRUST 定 |
| API | 送出邀請（`targetEmail`，202）；收到的邀請列表；接受 / 拒絕 / 撤回；信任圈列表；移除；轉介候選（以訂單 id）；送出轉介（`Idempotency-Key`）。移除現行 `referral-candidates?ownerId=` 與 `CreateReferralRequest.ownerId`（飼主改取自訂單，SD-GLOBAL-SPEC 第 127 行例外可刪） |
| 畫面 | 保母「我的」>「信任圈管理」（例 `/sitter/trust-circle`，testid `sitter-trust-circle-*`）；婉拒成功對話框的轉介選單（`sitter-referral-*`，入口 `sitter-order-decline-btn-referral` 屬 PRD-027） |
| 通知 | 轉介成功 → 訂單 owner → 站內 + Email（`REFERRAL`，可關閉，`REFERRAL_RECOMMENDED`）；信任邀請建立 → 被邀請保母 → 站內 + Email（`REFERRAL`，可關閉，`TRUST_CIRCLE_INVITED`）。不做 Push。接受 / 拒絕 / 撤回 / 移除、被推薦保母：不通知 |
| 排程 | 無（邀請無逾期） |
| 效能 | 候選查詢對最多 50 位夥伴各算一次 `bookability`；批次做法由 SD-TRUST 定（SD-SUPPLY RR-2：`SubscriptionQuery.current` 無批次版） |

### 9.1 現況落差（只作證據，交 SD-TRUST）

| # | 現況 | 本卡要求 |
|---|------|---------|
| G-1 | `ReferralService` 候選以 `findVisibleIds` + KYC + 停權 + 鎖定（SD-SUPPLY §2.5）+ `gatekeeperService.isBlocked` 過濾，不可用者列出但 `available=false`；`isBlocked` 在 PRO 也套白名單、只比對 `target_user_id`（跨卡檢查 X-1、X-2） | 只列 `BOOKABLE`，改呼叫 `SitterBookabilityQuery.evaluate`（BR-11）；`isBlocked` 可退役 |
| G-2 | 候選以 `ownerId` query 參數傳入（SD-GLOBAL-SPEC 允許的例外） | 飼主取自訂單（BR-10） |
| G-3 | 送出 `REFERRAL_RECEIVED` 給被推薦保母（含飼主帳號名稱）；接受邀請送 `TRUST_CIRCLE_ACCEPTED` | 兩者停發（BR-13、BR-14） |
| G-4 | 信任圈以帳號 / Email 搜尋並顯示搜尋結果（`trust-search-*`） | 改為輸入 Email、一律 202（BR-2） |
| G-5 | 無上限、無同一訂單一次限制、無 `Idempotency-Key` | BR-7、BR-12 |

### 9.2 需要回寫的 Approved / 其他文件（只記錄，不在本次修改）

| 文件 | 位置 | 內容 |
|------|------|------|
| PRD-014（Approved） | §4.4 C 表 N-44 | 由「未核准卡的事件」移入正式事件表：`REFERRAL_RECOMMENDED`（OWNER、對象 = 原保母、`REFERRAL`、可關閉、擁有 SD-TRUST），刪除「APP Push」字樣（CQ-9 已決不做）；新增 `TRUST_CIRCLE_INVITED`（SITTER、對象 = 邀請者保母、`REFERRAL`、可關閉、SD-TRUST）；§4.4「不通知」補：信任邀請接受 / 拒絕 / 撤回、移除夥伴、被推薦保母（PRD-010 BR-13、BR-14） |
| PRD-014（Approved） | BR-18、EX-10、AC-3.7 | `REFERRAL` 類別依 BR-18「待 PRD-010 核准後開放」改為顯示於偏好頁、API 可修改 |
| SD-NOTIFY（Approved） | §7.1 N-44 列、過渡事件列、範本表 `TRUST_CIRCLE_ACCEPTED` / `REFERRAL_RECEIVED` | 兩個事件停用；`REFERRAL_RECOMMENDED`、`TRUST_CIRCLE_INVITED` 由過渡改正式範本 |
| SD-SUPPLY（Approved） | §1 第 68 行、§2.5、§8.4 `ReferralService`、RR-2、CQ-7、第 114 行「白名單（PRO 門禁）」 | 轉介候選改歸 SD-TRUST，條件改為 BR-11（`BOOKABLE`），§2.5 四條件與 CQ-7 由本卡取代；「PRO 門禁」更正為 ULTIMATE |
| SD-TRUST（Approved） | 表頭「涵蓋 PRD」「擁有的 Table」 | 併入 PRD-010：信任邀請、轉介紀錄 |
| SD-GLOBAL-SPEC | 第 127 行「允許的例外」 | `referral-candidates?ownerId=`、`CreateReferralRequest.ownerId` 例外刪除 |
| PRD-001（Approved） | §9「介面」轉介黑名單過濾、§9.1 PRD-010 / SD-SUPPLY 列 | 轉介改用 `bookability`，SD-IDENTITY 不需提供獨立的轉介黑名單過濾介面 |
| PRD-012（Draft，另一 agent 處理中） | 方案表第 42 行「信任圈 FREE 僅接收」 | 依 BR-15 刪除分級 |

## 10. 待釐清事項

| CQ | 問題 | 建議預設值 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 信任關係雙向同意或單方面加入？ | 雙向同意；無逾期、可撤回；拒絕不通知；任一方移除即解除、不通知；A→B 待回應時 B 對 A 送請求視為接受 | 已決（使用者 2026-12-24，採建議值）→ BR-1、BR-3~BR-5、T1~T6 |
| CQ-2 | 怎麼找到要加入的保母？ | 輸入 Email，回應一律 202「已送出邀請」，不揭露是否存在或是否為保母；對方是保母才建立並通知；加自己 → 422 | 已決（使用者 2026-12-24，採建議值）→ BR-2、BR-6 |
| CQ-3 | D 段主動分享轉介要不要做？ | 不做，只保留婉拒後轉介（PRD-027 兩步驟） | 已決（使用者 2026-12-24，採建議值）→ BR-20 |
| CQ-4 | 要不要通知被推薦保母？ | 不通知 | 已決（使用者 2026-12-24，採建議值）→ BR-14 |
| CQ-5 | 轉介候選排除哪些夥伴？標註或隱藏？ | 只列對該飼主 `bookability = BOOKABLE` 者；不符者不列、不標原因；空清單「目前沒有可推薦的夥伴」 | 已決（使用者 2026-12-24，採建議值）→ BR-11 |
| CQ-6 | 有無方案等級限制？ | 四個等級都可建立、發起、接收 | 已決（使用者 2026-12-24，採建議值）→ BR-15 |
| CQ-7 | 上限與輸入規則 | 信任圈最多 50 人（422 `TRUST_CIRCLE_LIMIT_REACHED`）；單次 1 位到全部；推薦語選填 0–200 字、不套敏感詞；同一訂單只能轉介一次（409）；帶 `Idempotency-Key` | 已決（使用者 2026-12-24，採建議值）→ BR-7、BR-12 |
| CQ-8 | 通知管道與類別；信任請求要不要通知？ | 不做 Push；轉介給飼主：站內 + Email、`REFERRAL`、可關閉，含原保母名稱、推薦語、預約連結；收到信任請求通知被邀請保母（`REFERRAL`）；接受 / 拒絕 / 移除不通知 | 已決（使用者 2026-12-24，採建議值）→ BR-13 |
| CQ-9 | 發起者鎖定、停權、KYC 未通過時能否管理信任圈與轉介？ | 都可以 | 已決（使用者 2026-12-24，採建議值）→ BR-16 |
| CQ-10 | 「飼主拒絕接受轉介建議」要不要做成功能？ | 不做 | 已決（使用者 2026-12-24，採建議值）→ BR-19 |
| CQ-11 | 夥伴（或待回應邀請的任一方）註銷帳號後，關係與邀請怎麼處理？（跨卡檢查 C-9） | 註銷時系統把該帳號的 `ACCEPTED` 改 `REMOVED`、`PENDING` 改 `WITHDRAWN`（不論方向），雙方清單移除，不通知；在 SD-IDENTITY 註銷掛勾同交易處理 | Open |
| CQ-12 | 50 位上限是否計入待回應邀請？接受時邀請者已滿 50 位怎麼辦？ | 只計 `ACCEPTED`；送出時檢查邀請者、接受時（T2 / T6）兩方都檢查，任一方已滿 → 422 `TRUST_CIRCLE_LIMIT_REACHED`、邀請維持 `PENDING` | Open |
| CQ-13 | 被拒絕、撤回或移除後，同一人能否再邀請？是否再通知？（無冷卻期會成為騷擾管道） | 可以再邀請，建立新的 `PENDING` 並再通知一次；同一對保母已有 `PENDING` 時再送不新增、不再通知（BR-3） | Open |
| CQ-14 | 邀請者的「已送出邀請」清單要列什麼？CQ-1 允許撤回需要清單；但 CQ-2 只在目標為保母時建立邀請，若清單只列已建立的邀請，邀請者看清單就能得知某 Email 是不是保母（與 CQ-2 防列舉矛盾） | 每次送出都以正規化 Email 記一筆「已送出」紀錄（不論目標是否為保母），清單列出全部 Email 與送出時間（Asia/Taipei），皆可撤回；只有目標為保母時另建可被接受的邀請並通知。替代方案：不提供已送出清單、不提供撤回（需改 CQ-1） | Open |
| CQ-15 | 送出轉介時，選取的夥伴仍是夥伴但已變成對該飼主非 `BOOKABLE`（開清單後才隱藏、被鎖定等），怎麼處理？ | 整筆 422 `REFERRAL_TARGET_INVALID`、前端重抓候選（與非夥伴同處理，回應不區分原因，避免推知黑名單）。替代：略過不可用者、其餘照送 | Open |
| CQ-16 | 一次轉介多位夥伴時，飼主收到幾則通知 / 幾封 Email？（現況每位被推薦保母各 1 則；選「全部」最多 50 封） | 1 次轉介 = 1 則站內通知 + 1 封 Email，內文列出全部被推薦保母的顯示名稱與預約連結；站內通知連結開啟轉介明細（飼主端唯讀頁，列同一清單） | Open |

## 11. 變更紀錄

| 日期 | 變更 | 原因 / 審查輪次 |
|------|------|----------------|
| 2026-05-09 | 建立 | |
| 2026-12-24 | 依重建範本全卡改寫：標題改「信任圈與婉拒後轉介」；表頭改「歸屬 SD = SD-TRUST」、相依 PRD-027 / 005 / 018 / 001 / 014 / 000；轉介改為 PRD-027 兩步驟（前置條件、入口規則），刪除「預約諮詢」；候選過濾改為對該飼主 `bookability = BOOKABLE`、不列不標原因（取代只濾黑名單）；刪除 D 段主動分享、被推薦保母通知、「飼主拒絕轉介」例外列、「休假」；邀請改以 Email 送出一律 202（防列舉）；新增信任邀請狀態機 T1~T6、權限表、錯誤碼與判斷順序、上限 50、同一訂單一次、`Idempotency-Key`、方案不分級、鎖定 / 停權仍可用；通知改為站內 + Email、類別 `REFERRAL`、不做 Push；AC 改為可觀察的 Given/When/Then。3 子模組、AC 8 + 4 + 8 = 20、BR 20；CQ-1~10 已決，新增 CQ-11~16（Open）。狀態 Needs Clarification → In Review | 審查第 1 輪 #1~#15 全部處理；使用者 2026-12-24 決定（CQ-1~10 採建議值）；跨卡檢查 2026-12-24 X-1、X-2、X-4、S-1、C-1、C-2、C-3、C-7、C-8、C-9、C-10、C-11 |
