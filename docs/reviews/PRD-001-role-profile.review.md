# 審查：PRD-001（第 1 輪，2026-12-19）

受審：`docs/sa/fr/PRD-001-role-profile.md`（Draft，2026-05-09 舊卡，全面重建前格式；之後要寫 SD-IDENTITY）

結論：需修正（需先回答 CQ；有 7 項阻擋）

規模：目前 AC-1~AC-7 共 7 條，沒有分子模組。AC 數量沒有超過，不算「過大」。不過這張卡同時涵蓋角色切換、預約門禁、內部信用指標、KYC 卡控四件事。依本輪建議把信用指標與 KYC 移出、補齊例外與越權情境後，會變成 2 個子模組：子模組 1「角色切換與 profile 建立」，預估 5~6 條 AC；子模組 2「預約門禁名單設定」，預估 7~8 條 AC。子模組 2 如果超過 8 條，再拆成「名單設定」與「等級 / 鎖定下的名單」，總共 3 個子模組，仍然不必另開新卡。

產品方向確認（有出處，不列為問題）：
- 預約門禁仍是產品方向。baseline §2.1（Approved）訂定黑名單 PRO+、白名單 ULTIMATE；PRD-005 BR-6、BR-7、AC-1.3~1.5（Approved）已經寫好預約頁怎麼套用；SD-ORDER（Approved）依賴 SD-IDENTITY `GatekeeperQuery.evaluate`。所以本卡只負責「名單的設定」，生效判斷以 PRD-005 為準。
- SaaS 四級仍是產品方向（baseline §2.1、`sass-level-program.md`）。保母自助升級已關閉：AC-3 寫「請聯繫平台管理員開通」，與 SD-001 API §3、PRD-012 AC-6 現況一致。
- 一個帳號雙 profile、同時只用一個角色、ADMIN 不能透過切換取得：baseline §1.1、NFR-003 SEC-AZ-4、CQ-46，以及 PRD-000 第 74 行都有出處。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| B1 | 阻擋 | 資料規則「免填問卷清單」（第 64 行） | 保母自訂的免填問卷名單已經被 baseline §3.5 / CQ-59 移除，PRD-005 BR-20 與 PRD-006 CQ-2 也已定案，SD-ORDER M23 移除了判斷。照這行寫 SD，會把已廢除的 `NO_QUESTIONNAIRE` 規則重新做回來 | 刪除整條。新增 BR：門禁規則類型只有黑名單、白名單兩種；送出其他類型（含 `NO_QUESTIONNAIRE`）→ 400 `VALIDATION_FAILED`；既有 `NO_QUESTIONNAIRE` 資料的處置交給 SD-IDENTITY（建議遷移時刪除） |
| B2 | 阻擋 | 資料規則「降級處理」（第 68 行）、AC-7（第 80 行） | 跟兩份已核准文件衝突。(1) baseline §2.2 規定逾期未續訂是「鎖定」（403 `SUBSCRIPTION_LOCKED`），不是「自動降為免費版」。(2) PRD-005 BR-6 規定由 ULTIMATE 降為 PRO 時黑名單繼續生效，只有白名單失效；本卡寫「該門禁設定自動失效」，等於連黑名單一起失效。另外 AC-7 的「標記為失效 / 隱藏」不可觀察 | 降級行為改為引用 PRD-005 BR-6：名單保留，依當下等級套用。鎖定期間的處理見 CQ-4。AC-7 改寫成可觀察的結果：Given ULTIMATE 保母有全域黑名單 X、方案白名單 P1={Y}，When ADMIN 把等級改為 PRO，Then 門禁列表仍回這兩條規則，白名單那條標為未生效（見 CQ-5）；預約頁的實際效果由 PRD-005 AC-1.4 驗，本卡不重驗 |
| B3 | 阻擋 | 主流程 A-4（第 37 行）、AC-2（第 75 行） | 跟 PRD-014 BR-25（Approved，SD-FRONTEND-SPEC §2.12 已實作）衝突。(1) BR-25 規定經由路由守衛確認切換後，要「導向原路由」，本卡卻寫一律導向目標角色首頁。(2) AC-2 寫「無法透過前端路由強行存取 `/sitter/finances`」，但在 BR-25 之下，雙角色帳號開啟 `/sitter/*` 會跳出切換提示，不是被擋 | A-4 改為：從角色切換入口切換時，導向目標角色首頁（寫出路徑）；從 BR-25 守衛切換時，導向原路由（引用 PRD-014 BR-25）。AC-2 改寫成三個可觀察的情境：(a) 用 OWNER token 呼叫保母端 API → 403 `ROLE_MISMATCH`（SEC-AZ-3）；(b) 雙角色帳號開啟 `/sitter/finances` → 出現 `role-switch-prompt`（引用 PRD-014 AC-2.5，不重複驗）；(c) 只有 OWNER profile 的帳號開啟 → 不提示，交給 `RequireRole` 處理（寫出導向的頁面） |
| B4 | 阻擋 | 主流程 B-3「目標帳號唯一 ID」（第 45 行）、例外表「帳號 / Email 格式」（第 54 行）、AC-6、備註「隱私問題」（第 106 行） | 名單要用什麼識別對象，出現三種寫法：本卡寫「唯一 ID」、例外表寫「Email」、SAAS 寫「手機號碼 + 簡訊驗證」（系統目前沒有手機號碼欄位）。現況 SD-001 是用 Email 查帳號，查不到就回 404「查無此 Email 帳號」，等於讓保母可以確認任意 Email 是否已註冊（帳號列舉）。另外 SAAS 的白名單使用情境是「過年只想接熟客」，熟客可能還沒在平台註冊，「查無此人就拒絕」會讓這個用途做不到 | 見 CQ-1。決定後寫進 BR：識別方式、正規化（小寫、去空白）、對未註冊 Email 的回應、對自己的處理（建議 422 `GATEKEEPER_INVALID_TARGET`）、隱私（保母只看得到自己輸入的值；名單不公開，PRD-005 §3） |
| B5 | 阻擋 | 備註「架構考量」Lazy Initialization（第 105 行）；主流程 A | PRD-014 BR-25 與 §9.2 明確把「切換與動態建立 profile 的關係」交給本卡改寫時確認，SD-FRONTEND-SPEC §2.12 也已實作「沒有該角色 profile 就不提示」。本卡沒有定義下列事項：(1) 只有一種 profile 的帳號，角色切換入口要不要顯示；(2) 切到沒有 profile 的角色時，是直接建立，還是先確認；(3) 新建的 SITTER profile 初始狀態（KYC `UNVERIFIED`、公開設定隱藏 PRD-018 AC-1.7、方案 FREE）要由誰寫入，SD-TRUST 與 SD-SUPPLY 是否需要通知；(4) 新建後 PRD-014 `otherRoleHasUnread` / `otherRoleAvailable` 什麼時候改變。SD-IDENTITY 缺少這些就無法定義 API | 見 CQ-2。決定後新增 BR 與 AC：切到沒有 profile 的角色 → 建立 profile 後切換（同交易、並發只建一筆，SD-001 決策 3）；PRD-014 的守衛仍不觸發建立（引用 BR-25） |
| B6 | 阻擋 | 例外處理（第 50–55 行）、背景 | 角色切換的錯誤情境不完整，也沒有錯誤碼：ADMIN token 呼叫切換 → ?；目標為 ADMIN → 403 `ROLE_MISMATCH`（NFR-003 CQ-46、PRD-000 第 74 行，本卡沒寫）；目標角色值不合法 → ?；目標等於目前角色 → ?（前端不送，但後端要回什麼？）；匿名 → 401（SEC-AZ-2 [2] 明訂不得是 403）。門禁端點同樣缺 SEC-AZ-1 規定的 5 個案例 | 補「角色與權限」表（範本 §3）與 EX：切換端點 — OWNER / SITTER 可、ADMIN 403 `ROLE_MISMATCH`、匿名 401 `UNAUTHENTICATED`、目標 ADMIN 403 `ROLE_MISMATCH`、目標值不在 {OWNER, SITTER} → 400 `VALIDATION_FAILED`、目標 = 目前角色 → 200 照常換發（冪等，建議值）；門禁端點 — 只限 SITTER，OWNER / ADMIN 403 `ROLE_MISMATCH`，刪除他人規則 403 `FORBIDDEN`，規則不存在 404 `NOT_FOUND`，匿名 401 |
| B7 | 阻擋 | 主流程 B-2、例外「權限不足」（第 53 行）、例外「同時加入黑白名單」（第 55 行） | (1) 方案不足回 `403 Forbidden`，與 baseline §3.7、NFR-003 SEC-AZ-5 [2] 的 403 `PLAN_REQUIRED` 不一致。(2) 第 55 行同時寫「系統阻擋」和「黑名單優先級高於白名單」，兩者互相矛盾：已經擋下了，就不會有優先順序的問題。(3) 沒區分範圍：SD-001 的唯一索引只限制「同一範圍」黑白互斥，所以「全域黑名單 + 方案白名單」可以並存，這時以誰為準？（PRD-005 §4.1 的全域黑名單會先回 `UNAVAILABLE`，所以實際上是黑名單優先，但本卡沒寫）。(4) 現況 SD-001 在互斥時回 400，撞到唯一索引時回 409，兩種碼不一致 | 見 CQ-9。改為：FREE / BASIC 新增任何規則、PRO 新增白名單 → 403 `PLAN_REQUIRED`；同一範圍、同一對象黑白並存 → 409 模組碼（建議 `GATEKEEPER_RULE_CONFLICT`），payload 帶既有規則；跨範圍允許並存，效果引用 PRD-005 BR-7 |
| I1 | 重要 | 標題、主流程 A-1「Sitter/Client」（第 34 行）、PRD-PLAN 第 36 行 | baseline §1.1 規定「程式與文件一律用 `OWNER`，不用 `CLIENT`」。現況 SD-001 API 的 `targetRole` 只接受 `CLIENT`（傳 `OWNER` 回 400），`Profile.type` 也存 `CLIENT`；2026-12-17 只修正了 token claim（一律簽 `OWNER`）。PRD 如果沿用 Client，SD-IDENTITY 會延續 request 值和 claim 值不一致的雙軌狀態（2026-12-17 F1/F3/F4 那個 bug 的根源） | PRD 全文改用 OWNER / SITTER。新增 BR：角色值只有 `OWNER`、`SITTER`，切換後 token 角色等於目標角色；refresh 換發後角色不變（SD-001 決策 2 提升為需求，出處 baseline §1.1「不會自動切換」）。request 是否接受舊值 `CLIENT` 當作過渡別名、`Profile.type` 要不要遷移，屬 SD-IDENTITY 的技術決策，在 §9 註明即可 |
| I2 | 重要 | 例外「JWT 憑證逾期時點擊切換角色」（第 52 行） | 跟 SD-FRONTEND-SPEC §2.1 不一致：access token 過期時會先用 refresh 換發，只有 refresh 也失敗才清 token、導去登入（而且導向會帶 `redirect`）。另外缺少「切換失敗（5xx、網路）」的行為：從 header 入口切換失敗時，角色、主題、畫面維持原狀並顯示錯誤；守衛那條路徑已有 `role-switch-error`（SD-FRONTEND-SPEC §2.12） | 改為：access 過期 → 自動換發後完成切換；refresh 也失效 → 導去 `/login?redirect=<目前路徑>`。新增 EX：切換 API 失敗 → token、角色不變，顯示錯誤文案（寫出字面與 testid） |
| I3 | 重要 | 主流程 A、AC | 沒有定義「重新登入後是哪個角色」。現況：登入時依 `users.role`（註冊時選的角色）簽發，上次切換的角色不會保留。雙角色使用者每次登入都會回到註冊角色，這是不是預期行為？ | 見 CQ-3 |
| I4 | 重要 | 資料規則「接單資格卡控」（第 60 行） | 「只有 `VERIFIED` 才能正常顯示」與 PRD-005 §4.1、PRD-018 BR-9 衝突：被 ADMIN 停權（`SUSPENDED`）時是 `PAUSED`，仍然顯示完整檔案與方案。PRD-018 X-3 已要求本卡改寫 | 刪除這條，改在「相依 PRD」引用 PRD-005 §4.1 / PRD-017 / PRD-018 BR-9。本卡不定義可預約判斷 |
| I5 | 重要 | 資料規則「內部信用指標」（第 65–67 行） | 信用指標的管理屬 PRD-020（Draft）與 SD-TRUST（SD-TRUST 第 69 行已標「待 PRD-020 併入」）。本卡定義欄位與初始值 100，這個值沒有需求出處（BR / SAAS 都沒有），而且會跟 PRD-020 重疊。欄位名也不一致：SD-001 叫 `trust_score`，SD-ERD 叫 `internal_trust_score` | 從本卡刪除，交給 PRD-020 重寫時定義（含初始值的出處）。本卡最多保留一條「`SitterProfile` 對外回應不得包含信用指標」，或直接交給 PRD-020 |
| I6 | 重要 | 主流程 B、AC-4、AC-5 | 名單的上限、分頁、重複新增、冪等都沒寫。NFR-003 SEC-INPUT 要求請求內容和清單筆數都要有上限；B-3「輸入目標帳號 ID 列表」暗示可以批次新增，但沒定義部分失敗時怎麼處理 | 見 CQ-6。建議一次只新增一筆（不做批次）；同一範圍、同一類型、同一對象重複新增 → 200 回既有規則、不新增（自然冪等，不需要 `Idempotency-Key`）；列表不分頁、回傳全部 |
| I7 | 重要 | 主流程 B、資料規則 | 沒定義加入名單的「副作用範圍」：被加入黑名單的飼主，手上已有的 `PENDING` / `CONFIRMED` 訂單要不要受影響？PRD-016 的變更新增行程要不要擋？要不要通知被加入者？PRD-010 轉介、PRD-019 我的最愛顯示是否一致？ | 見 CQ-7。建議寫成 BR：只影響新預約（PRD-005 O1 與 E31），不影響既有訂單與變更；不通知被加入者（§9 通知寫「無」並附理由：避免揭露封鎖，PRD-018 BR-10） |
| I8 | 重要 | 主流程 B-3「指定特定服務方案」；PRD-003（Draft）第 44 行、AC-4 | 方案範圍的規則缺少：planId 不屬於自己（403 / 404）、方案下架或刪除後規則怎麼處理。另外 PRD-003 寫「方案可綁定 PRD-001 白名單」，跟本卡的方案範圍白名單重疊：兩邊都可以設定，以哪邊為準？ | 見 CQ-8。planId 不存在 → 404 `NOT_FOUND`，不是自己的 → 403 `FORBIDDEN`（baseline §1.2） |
| I9 | 重要 | 主流程 B-2、AC-3 | 等級不足時，對「保留下來的名單」可以做哪些事沒定義：FREE 保母能不能看到、刪除降級前留下的規則？PRO 能不能刪除 ULTIMATE 時期留下的白名單？訂閱鎖定（baseline §2.2）時門禁設定擋不擋？baseline §2.2 列出鎖定期間會被擋的設定只有「方案 / 問卷 / 公開檔案」，沒有門禁 | 見 CQ-4、CQ-5 |
| I10 | 重要 | AC-1、AC-5、AC-6 | 用了禁用詞或寫法不可觀察：AC-1「必須正確變更」，AC-5「系統能正確儲存」，AC-6「必須通過 Regex 驗證」（沒寫是什麼 regex、錯誤碼、文案）。AC-4 和 AC-5 都沒寫 HTTP 狀態與 testid | AC-1 寫出 `data-theme` 值（`sitter` / `client`）與底部導覽 5 個項目（frontend-spec 第 31、77 行列出的項目），以及角色切換入口的 testid（PRD-014 AC-2.6 會在這個入口斷言圓點，需要固定名稱）；AC-4 / AC-5 寫出 201 / 200 與列表內容；AC-6 改為 400 `VALIDATION_FAILED`（`field=targetEmail`）與畫面文案，格式規則引用 SD-GLOBAL-SPEC 的 Email 規則 |
| I11 | 重要 | 表頭、全卡結構 | 不符合現行範本（`docs/sa/fr/_TEMPLATE.md`）：缺「歸屬 SD」（應為 SD-IDENTITY，00-SD-PLAN §0）、「相依 PRD」、「引用基準」；表頭寫「對應 SD：SD-001」（舊 SD）；缺 §3 角色與權限、§5 狀態轉移（應寫「無」）、BR 編號與出處欄、EX 編號、§10 待釐清、§11 變更紀錄 | 依範本重寫 |
| I12 | 重要 | 00-PRD-PLAN 第 36 行、BR §2.2「我的：飼主資料」 | PRD-PLAN 說本卡包含「飼主地址填寫（供保母評估距離）」，但 PRD 內文完全沒有，`docs/requirements` 也找不到地址的出處。標題是「檔案管理」，可是本卡沒有任何 profile 欄位的管理（飼主資料編輯落在哪張卡也不清楚） | 見 CQ-10 |
| I13 | 重要 | `docs/sd/00-SD-PLAN.md` §0 SD-IDENTITY 列 | `gatekeeper_rules` 不在任何模組 SD 的「擁有的 Table」裡；SD-ORDER（Approved）則假設由 SD-IDENTITY 提供 `GatekeeperQuery`。如果不先寫清楚歸屬，SD-IDENTITY 撰寫時會有爭議（doc-conventions：同一張 PRD 的子流程分屬不同模組時要拆卡） | 主流程在本卡核准前，於 SD-PLAN §0 把 `gatekeeper_rules` 列入 SD-IDENTITY。如果使用者希望門禁改歸 SD-SUPPLY（它與方案、公開頁同屬保母供給），就要把門禁拆成新 PRD（PRD-029），本卡只留角色切換 |
| S1 | 建議 | 全卡 | 等級名稱「Premium / Pro / Basic / Free」要改成 baseline 的 `FREE` / `BASIC` / `PRO` / `ULTIMATE`（PRD-018 X-3 已指出） | 全文替換 |
| S2 | 建議 | 影響範圍「`/api/v1/sitter/gatekeeper`」（第 89 行） | 實際路徑是 `/api/sitter/gatekeeper`，沒有 `v1`。PRD 不應寫 API 路徑 | 刪除，交給 SD-IDENTITY |
| S3 | 建議 | 相依功能「PRD-005 預約網頁第一關 OTP 驗證」（第 99 行） | 已過時：PRD-005 是用登入取得身分，SAAS 的「手機簡訊驗證」沒有被採用 | 改為「PRD-005 BR-6、BR-7、§4.1：名單在預約頁的生效規則」 |
| S4 | 建議 | AC-3「線上自助升級待 SD-015」 | 線上訂閱歸 SD-BILLING（00-SD-PLAN §0），不是 SD-015 | 改為「線上訂閱待 PRD-012 / SD-BILLING」 |
| S5 | 建議 | 主流程 A-2 Demo 種子帳號（第 35 行） | 「正式登入的使用者不得被換成種子帳號」是安全相關的行為（SD-001 D3），但沒有 AC。E2E 已有 `manual-role-switch.spec.ts` | 寫成 BR，並在 AC-1 加一個情境：正式登入的使用者切換時 `POST /api/auth/login` 呼叫 0 次、token 的 userId 不變 |
| S6 | 建議 | 切換後舊 token | NFR-003 SEC-AUTH-3 [4]：切換後舊 refresh token 會被標成 `SUPERSEDED`；舊 access token 在 15 分鐘內仍有效，而且帶的是舊角色（不做黑名單，CQ-4）。PRD 沒寫這點，TS 可能會寫出「切換後舊 access token 立即 401」這種錯誤斷言 | 加一條 BR 說明舊 access token 會自然過期，並引用 SEC-AUTH-3 |

## 跨 PRD 重疊與矛盾（PRD-019 / 020 / 010 / 012 / 003 同批待重審）

| 卡 | 位置 | 與本卡的關係 | 建議 |
|----|------|------------|------|
| PRD-020（Draft） | §E 內部信用指標、§A-2 人工展期 | 跟本卡的信用指標重疊；ADMIN 開通訂閱已實作（SD-001 API §3） | 信用指標全部歸 PRD-020（I5）；本卡 AC-3 只引用「由 ADMIN 開通」 |
| PRD-010（Draft） | 第 42 行「黑名單前置過濾」；BR §5「信任圈是保母的私人白名單」 | (1) 轉介的黑名單過濾必須跟 PRD-005 BR-6 一樣「只在 PRO+ 生效」，但現況 `gatekeeperService.isBlocked` 不看等級（SD-SUPPLY 第 114 行）。(2) 被轉介的保母如果設了全域白名單，飼主點進去會看到 `UNAVAILABLE`，PRD-010 沒處理。(3) BR 把信任圈也叫「白名單」，跟門禁白名單撞名 | PRD-010 重寫時：過濾規則引用 PRD-005 BR-6 / BR-7（含全域白名單）；信任圈不再用「白名單」這個詞 |
| PRD-019（Draft） | 第 62 行、相依「PRD-001 角色檔案」 | 黑名單 → 「不開放預約」跟 PRD-018 BR-19 一致；但它相依 PRD-001 讀取「保母基本資料」是錯的（應該是 PRD-018） | PRD-019 重寫時改為相依 PRD-018 |
| PRD-012（Draft） | 第 41 行方案表；第 68 行「降級強制下架」 | 「降級時把使用白名單的方案強制下架」跟 PRD-005 BR-6（Approved：名單保留但不套用，方案照常可見）衝突；方案表「僅全域開放」的寫法也跟 baseline 用詞不同 | PRD-012 重寫時刪除強制下架，改為引用 PRD-005 BR-6 |
| PRD-003（Draft） | 第 44 行、AC-4「方案綁定白名單」 | 跟本卡的方案範圍白名單重疊（I8） | 依 CQ-8 決定由哪張卡負責設定 |
| PRD-014（Approved） | BR-15、BR-25、§9.2 第 335 行 | BR-25 交給本卡確認「切換提示與動態建立 profile 的關係」；BR-15 會在角色切換入口顯示圓點 | B3、B5、I10 |
| PRD-017 / PRD-018（Approved） | PRD-017 BR-22、PRD-018 BR-18 | 「開放預約」開關已移除；本卡沒有提到 `isOpen`，沒有衝突。本卡第 60 行的 KYC 卡控見 I4 | — |
| PRD-000（Draft） | 第 74、146 行 | 切到 ADMIN 回 403 `ROLE_MISMATCH` 寫在 PRD-000，卻標「屬 PRD-001 端點」，本卡沒承接；註冊時建立 profile（SD-001 2026-09 修復）也屬 PRD-000 | B6；本卡 BR 寫「註冊時依所選角色建立 profile（PRD-000）；另一個角色的 profile 依 CQ-2 處理」 |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-1 | 門禁名單用什麼識別對象？查不到帳號時要怎麼回應？ | **以 Email 識別，存正規化後的 Email（小寫、去空白），不檢查帳號是否存在，一律回 201**；評估時用瀏覽者帳號當下的 Email 比對。理由：(1) 不會洩漏某個 Email 有沒有註冊（現況回 404 可被用來列舉帳號）；(2) 可以先把還沒註冊的 LINE 熟客加進白名單，符合 SAAS「過年只想接熟客」的用途；(3) 手機號碼系統目前沒有，簡訊驗證也沒有出處。代價：對方改了 Email 就會脫離名單（PRD-000 有改 Email 功能時要重新評估）；`gatekeeper_rules` 要從 `target_user_id` 改成存 Email（SD-IDENTITY 處理遷移）。替代方案：維持現況（以 user id 儲存、查無此人回 422），但要接受帳號列舉風險，而且未註冊的熟客加不進去 |
| CQ-2 | 只有一種 profile 的帳號：角色切換入口要不要顯示？切到沒有 profile 的角色時怎麼處理？ | 入口一律顯示。切到沒有 profile 的角色 → 跳出確認框「您尚未開通{保母 / 飼主}身分，是否建立？」，確認後建立 profile 並切換。新 SITTER profile 的初始狀態：KYC `UNVERIFIED`、公開設定隱藏（PRD-018 AC-1.7）、方案視為 FREE；新 OWNER profile 沒有額外資料。PRD-014 BR-25 的路由守衛仍然不建立 profile。理由：BR §1.2 寫「同一帳號可同時擁有兩種 profile」，但目前註冊只會建一種，沒有入口就永遠無法成為雙角色；加確認框可以避免誤點後多出一個空的保母 profile |
| CQ-3 | 登出後重新登入，要進入哪個角色？ | 維持現況：進入註冊時選的角色。理由：沒有需求出處，維持現況成本最低。替代方案：記住上次使用的角色（需要在帳號上新增欄位，雙角色使用者體驗比較好） |
| CQ-4 | 訂閱鎖定 / 停權期間，門禁名單可不可以新增、刪除？ | 全部允許，不回 `SUBSCRIPTION_LOCKED`。理由：baseline §2.2 列出鎖定期間被擋的設定只有方案、問卷、公開檔案；門禁是在限縮客群，不是在做新生意，擋下來反而讓保母在鎖定期間沒辦法封鎖騷擾者。等級檢查仍以當下等級判斷 |
| CQ-5 | 等級不足時，降級前留下的規則能不能看、能不能刪？ | 列表一律回傳全部規則，每條附 `effective`（布林，依 PRD-005 BR-6 判斷）；FREE / BASIC 的鎖定畫面下方仍列出保留的規則（唯讀、可刪除）；刪除不檢查等級；新增才檢查等級（403 `PLAN_REQUIRED`）。理由：保留但看不到、刪不掉的資料，會在重新升級時突然生效，嚇到保母 |
| CQ-6 | 名單上限與新增方式？ | 每位保母最多 500 條規則（各範圍合計），超過 → 422 `GATEKEEPER_LIMIT_REACHED`；一次新增一筆，不做批次；列表不分頁。理由：NFR-003 SEC-INPUT 要求必須有上限；500 條遠高於個人保母的客群規模 |
| CQ-7 | 加入名單會不會影響既有訂單？要不要通知被加入者？ | 只影響新預約（PRD-005 O1 與預約頁），不影響既有訂單、付款、變更協商（PRD-016 新增行程不檢查門禁）；不通知被加入者。理由：baseline §2.2 對既有訂單的精神是「只擋新生意」；通知等於直接告訴對方被封鎖了，違反 PRD-018 BR-10「不揭露是否被封鎖」 |
| CQ-8 | 方案白名單在哪裡設定（本卡的門禁頁，還是 PRD-003 方案編輯頁）？方案下架或刪除後，規則怎麼處理？ | 統一在本卡的門禁頁設定，PRD-003 只顯示「此方案有門禁」標記並連到門禁頁；方案下架時規則保留（重新上架後恢復），方案刪除時一併刪除該方案的規則。理由：只有一個寫入入口，就不會有兩邊不一致的問題 |
| CQ-9 | 名單衝突與重複怎麼處理？ | 同一範圍、同一對象同時有黑名單和白名單 → 409 `GATEKEEPER_RULE_CONFLICT`（payload 帶既有規則）；完全相同的規則重複新增 → 200 回既有規則、不新增；不同範圍可以並存（例：全域黑名單 + 方案白名單），實際效果依 PRD-005 BR-7（全域黑名單優先顯示「保母目前不開放預約」）。理由：刪除原稿「阻擋」與「黑名單優先」兩者並存的矛盾；生效規則只在 PRD-005 定義一次 |
| CQ-10 | PRD-PLAN 寫的「飼主地址填寫」與 BR §2.2「飼主資料」編輯，屬不屬於本卡？ | 都移出本卡。地址沒有需求出處，這次不做，同時刪掉 PRD-PLAN 第 36 行的描述；飼主資料（顯示名稱）歸 PRD-000 帳號資料。本卡標題改為「角色切換與預約門禁名單」。理由：避免標題寫「檔案管理」卻沒有任何對應的 AC |

---

# 審查：PRD-001（第 2 輪，2026-12-19）

受審：`docs/sa/fr/PRD-001-role-profile.md`（Draft，「角色切換與預約門禁名單」，3 個子模組，AC 7 / 8 / 5 = 20 條，CQ-1~24 全部已決）

結論：需修正（1 項阻擋：子模組 3 的 AC-3.4 / 3.5 放錯卡、而且依賴尚未修訂的 Approved 文件；另有 6 項重要）

規模：子模組 3 個，每個都 ≤ 8 條 AC，不算過大。AC-3.4 / 3.5 依 R2-B1 移到 PRD-005 後，子模組 3 剩 3 條，可以拆開 AC-3.3（R2-S1）。

## 第 1 輪問題處理狀況

| # | 狀態 | 說明 |
|---|------|------|
| B1 | 已解決 | BR-12 只留 `BLACK` / `WHITE`，`NO_QUESTIONNAIRE` 回 400，AC-2.1、AC-2.6 有驗。後來使用者 2026-12-19 推翻 CQ-59、改成熟客名單，由此產生的新問題見 R2-B1、R2-I1~I3 |
| B2 | 已解決 | BR-17 引用 PRD-005 BR-6，列表帶 `effective`，AC-2.7 三個情境都可觀察 |
| B3 | 已解決 | BR-6：從入口切換導向首頁，經守衛切換導向原路由；AC-1.5 有三個情境。情境 2 的「不顯示門禁頁」可以再寫得更具體（R2-S6） |
| B4 | 已解決 | BR-14：以 Email 識別、做正規化、不查帳號、一律 201、加自己回 422；AC-2.2 驗了回應欄位相同 |
| B5 | 已解決 | BR-3~BR-5、AC-1.3、AC-1.4。`otherRoleAvailable` 的出處標錯（R2-S2） |
| B6 | 已解決 | §3 權限表、EX-1~EX-5、EX-16~EX-19、AC-1.6、AC-2.5、AC-3.2 |
| B7 | 已解決 | BR-13 `PLAN_REQUIRED`、BR-16 409 `GATEKEEPER_RULE_CONFLICT` 加跨範圍並存；AC-2.1、AC-2.4 |
| I1 | 已解決 | BR-1 全文改用 OWNER，`CLIENT` 怎麼過渡交 SD-IDENTITY（G-1） |
| I2 | 部分 | EX-8~EX-10、AC-1.7 都補了，但 AC-1.7 斷言「`localStorage` 的 token 未變」，跟 NFR-003 SEC-AUTH-4 衝突（R2-I4） |
| I3 | 已解決 | BR-9、AC-1.2 |
| I4 | 已解決 | BR-11 改為引用 PRD-005 / 017 / 018 |
| I5 | 已解決 | 信用指標已移除，改交 PRD-020（§9.1、G-6） |
| I6 | 已解決 | BR-15 上限 100、一次一筆、列表不分頁；BR-16 重複送出回 200；AC-2.8 |
| I7 | 已解決 | BR-19、AC-2.2（`PENDING` 訂單不變、不發通知） |
| I8 | 已解決 | BR-20、AC-2.3。刪除方案時一併刪規則，這件事跨模組，見 R2-S7 |
| I9 | 已解決 | BR-17、BR-18、AC-2.7 |
| I10 | 已解決 | AC 都改成狀態碼、錯誤碼、testid、文案 |
| I11 | 已解決 | 已改用現行範本 |
| I12 | 已解決 | CQ-10；PRD-PLAN 已同步 |
| I13 | 已解決 | 00-SD-PLAN §0 的 SD-IDENTITY 列已列入 `gatekeeper_rules` 與熟客名單 |
| S1 | 已解決 | 等級名稱改為 FREE / BASIC / PRO / ULTIMATE |
| S2 | 已解決 | 已刪除 API 路徑。BR-10 留下的 `POST /api/auth/login` 是觀察點，不是契約，可以接受 |
| S3 | 已解決 | 相依改為 PRD-005 BR-6 / BR-7 / §4.1 |
| S4 | 已解決 | 改為「PRD-012 / SD-BILLING」 |
| S5 | 已解決 | BR-10、AC-1.1 驗了 login 呼叫 0 次 |
| S6 | 已解決 | BR-7、AC-1.2（舊 access token 在有效期內仍可用，回 200） |

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| R2-B1 | 阻擋 | AC-3.4、AC-3.5（第 223–224 行）、BR-24（第 133 行） | (1) **AC 放錯卡**：這兩條驗的是 O1 送單時寫入的 `questionnaire_status` / `questionnaire_exempt_reason`、預約頁有沒有出現 `public-booking-question-*`，實作在 SD-ORDER（E1、E31），不在本卡所屬的 SD-IDENTITY。doc-conventions 規定每條 AC 要對應到「所屬模組 SD」的 AC 對應表，SD-IDENTITY 對應不到；TS-001 也寫不出能跑的步驟。(2) **需要的前提都還沒有**：baseline §3.5 / CQ-59（Approved）仍寫「沒有保母自訂的永久免填名單」，baseline 自己規定「要改就改這份並走核准」。本卡核准時如果 X-1 還沒核准，就會有一份 Approved PRD 跟 Approved baseline 互相衝突。(3) **上線後沒有效果**：子模組 3 的 AC-3.1~3.3 驗完就能上線，但 SD-ORDER 還沒改的話，保母設好名單也不會有任何效果，等於重演 G-5（`NO_QUESTIONNAIRE` 選項可選但無效）。「待 §9.3 核准後才可驗」的寫法不能接受：等於核准了一條驗不了的 AC | (a) 把 AC-3.4（4 個情境）與 AC-3.5 移到 PRD-005，併入 X-2 的 AC-3.7 修訂；本卡 BR-24 改成「免填判斷由 PRD-005 定義；本卡提供以 (sitterId, 飼主帳號) 查詢是否在熟客名單的介面（BR-28）」。(b) X-1（baseline）必須在本卡之前或同時核准。(c) 新增一條 BR：熟客名單區塊與 BR-29 的資料遷移，要跟 SD-ORDER 的 X-4 修訂同一次發布（見 CQ-27） |
| R2-I1 | 重要 | §9.3 X-1~X-5（第 264–272 行） | 需要修訂的 Approved 文件沒列齊。以下沒列到：**SD-ORDER**：E31 `booking-context` 的 `questionnaire.exemptReason`（第 1692、1697 行）、E2 回給雙方的 `questionnaireExemptReason`（第 1495 行）、E5（第 1516 行）、`ORDER_CREATED` log payload（第 1847 行）、§2.4 對 SD-IDENTITY 的依賴表（第 424、2055 行，要新增熟客名單查詢介面）、M23 寫「資料保留但無效果」（第 2086 行，跟 BR-29「遷移後刪除」矛盾）、測試表 `BookingQuestionnaireIntegrationTest`「舊 `NO_QUESTIONNAIRE` 規則無效」（第 2217 行）、§9 評估頁免填標籤的文案對照。**SD-ERD**：第 83 行 `questionnaire_exempt_reason` 的列舉值、第 118 行 `GATEKEEPER_RULE` 還寫 `target_client_id` / `WHITELIST`、ER 圖沒有熟客名單實體。**PRD-005**：§4.3 步驟 1（判斷清單要新增一項，X-2 只寫了步驟 3）、US-9、§9「現況差異」「`NO_QUESTIONNAIRE`（要移除）」、引用基準的 CQ-59。**PRD-006**：§4 步驟 1「也沒有保母自訂的永久免填名單」（第 60 行）、BR-1 引用 CQ-59（第 99 行）、CQ-2（第 197 行）、§9「相容性」（第 190 行）、AC-1.3。**TS-005**：PB-86~PB-91、第 217 行（AC-3.7 情境 4）。**TS-006**：Q-06~Q-09 要新增 `SITTER_LISTED` 那一列。X-5 寫成「若…則同步」是有條件的，但 TS-005 / TS-006 一定要改。X-5 列了 PRD-014，可是 PRD-014 / SD-NOTIFY 都沒有任何文字帶出免填原因，這列可以刪掉 | 把以上補進 §9.3，每列寫明位置；X-5 拆成 TS-005、TS-006 兩列，不寫條件；刪掉 PRD-014 那列 |
| R2-I2 | 重要 | §9.3 X-2「舊 `NO_QUESTIONNAIRE` 規則仍無效果」（第 269 行）、BR-29（第 138 行） | 互相矛盾：BR-29 會把舊 `NO_QUESTIONNAIRE` 規則遷移成熟客名單，遷移後這些飼主會免填（`SITTER_LISTED`），所以「仍無效果」不成立。PRD-005 AC-3.7 情境 4（Approved：S 對 Z 有舊 `NO_QUESTIONNAIRE` 規則 → Z 仍要填問卷、`COMPLETED`）在遷移後會變成錯的斷言 | X-2 改成「舊 `NO_QUESTIONNAIRE` 規則由 PRD-001 BR-29 遷移成熟客名單；`ruleType=NO_QUESTIONNAIRE` 的 API 輸入一律 400」；PRD-005 AC-3.7 情境 4 改寫或刪除，列進 X-2 |
| R2-I3 | 重要 | §9.3 X-1「或另立名詞」、X-3「需決定（建議：不顯示…）」（第 268、270 行）；§10 | 有兩個產品決定藏在 §9.3，沒有進 §10，但 §10 寫的是 Open CQ = 0。(1) **名詞撞名**：baseline §6 定義「熟客 = 有過 `COMPLETED` 訂單，與白名單無關」，PRD-006 BR-3 的「熟客」標記、`REGULAR_OWNER` 都照這個定義；本卡把名單叫「熟客名單」，可是名單上的人依 baseline 定義不一定是熟客。如果照 X-1 的選項之一，把 §6 改成「或在熟客名單」，`REGULAR_OWNER` 與 `SITTER_LISTED` 的區分就沒有意義了。(2) PRD-006 的熟客標記要不要對名單上的飼主顯示；評估頁免填標籤的文案也沒定（X-3 只寫了「免填：熟客名單」這個方向，沒定字面） | 列成 CQ-26（見下方「待使用者回答」） |
| R2-I4 | 重要 | AC-1.7 情境 1（第 205 行） | 斷言「`localStorage` 的 token 未變」跟 NFR-003 SEC-AUTH-4（Approved）衝突：[1] refresh token 改成 `Set-Cookie`，[2] E2E 要驗 `localStorage` 沒有 `refreshToken`，[3] access token 只放在記憶體。SEC-AUTH-4 一上線，這條 AC 就驗不了，或者會逼實作保留 localStorage | 改成跟存放位置無關的可觀察結果：切換失敗後，下一個 API 請求的 access token 角色 claim 仍是 `SITTER`，以它呼叫門禁列表回 200，`data-theme` 與 URL 不變 |
| R2-I5 | 重要 | §3 第 43 行「任何對外回應不揭露某人是否在名單內」、AC-3.4 情境 1 | 跟熟客名單的效果互相矛盾：飼主在預約頁看不到問卷，本身就揭露了「我在這位保母的名單上」。而且 SD-ORDER E31 會回給 OWNER `questionnaire.exemptReason`，E2 也會回給飼主 `questionnaireExemptReason`，加上 `SITTER_LISTED` 後就是直接揭露。PRD-018 BR-10 的「不揭露」原本只針對封鎖類名單 | 見 CQ-25。§3 的寫法改為：黑白名單對任何人都不揭露；熟客名單不向第三人揭露，名單上的飼主本人可以從「送單免填」以及（依 CQ-25 決定）`exemptReason` 得知 |
| R2-I6 | 重要 | 子模組 3 整體、BR-27、BR-29 | 熟客名單沒有寫上線順序。SD-IDENTITY 先上線、SD-ORDER 後上線的話：(1) 保母新增的熟客名單沒有效果；(2) BR-29 遷移掉舊 `NO_QUESTIONNAIRE` 規則以後，這段期間行為不變（本來就無效），還算可以接受，但 (1) 會讓保母以為功能壞了 | 見 CQ-27 |
| R2-S1 | 建議 | AC-3.3（第 222 行） | 一條 AC 塞了 6 個情境：格式驗證、加自己、熟客名單上限、兩種上限分開、跟黑名單並存、鎖定 / 停權。失敗時很難判斷是哪個規則出錯 | AC-3.4 / 3.5 移走後，拆成「驗證與自己」「上限（含跟門禁上限分開）」「跟黑名單並存、鎖定 / 停權不擋」三條 |
| R2-S2 | 建議 | 相依 PRD（第 9 行）、BR-5（第 104 行） | `otherRoleAvailable` 不是 PRD-014 定義的。PRD-014 BR-11 / BR-15 / AC-2.6 用的是 `otherRoleHasUnread`；`otherRoleAvailable` 定義在 SD-NOTIFY NA4（第 626 行），資料來自 SD-IDENTITY `AccountRoleQuery.profileRoles`（SD-NOTIFY 第 173 行） | 出處改為「SD-NOTIFY NA4、SD-FRONTEND-SPEC §2.12」；BR-28 / §9 註明 SD-IDENTITY 要接手實作 `AccountRoleQuery`（目前是過渡實作 `TransitionalAccountRoleQuery`） |
| R2-S3 | 建議 | §4.4 / §4.5 的 testid；§9.1 | (1) `role-create-prompt*`、`gatekeeper-contact-admin` 沒有角色前綴，需要登記到 SD-FRONTEND-SPEC §4 的例外表（`role-switch-prompt*` 已經登記），否則就要改名。(2) `sitter-regular-list-*` 位在 `/sitter/gatekeeper` 頁，依 `[role]-[screen]-[element]` 應該是 `sitter-gatekeeper-regular-*`。(3) 頁面標題「預約名單」沒有 testid，AC-3.1 驗不了。(4) SD-FRONTEND-SPEC §3 第 214 行還寫「角色切換入口暫在 `/demo`」，但 BR-3 已改到 `AppHeader` | §9.1 新增一列 SD-FRONTEND-SPEC：登記例外 testid、更新入口位置；統一熟客名單的 testid 前綴；標題加 testid（例 `sitter-gatekeeper-title`） |
| R2-S4 | 建議 | EX-33、EX-37、BR-21 | (1) 熟客名單在欄位錯誤時用 `field=email`，門禁名單用 `field=targetEmail`，同一個概念用了兩個欄位名。(2) 熟客名單加自己回 `GATEKEEPER_INVALID_TARGET`，上限卻回 `REGULAR_LIST_LIMIT_REACHED`，前綴不一致。(3) BR-21 的判斷順序只寫了門禁名單；熟客名單的「重複回 200」跟「已達上限 422」誰先沒寫。兩張名單的 `INVALID_TARGET` 與 `LIMIT_REACHED` 都在第 12 步，同時成立時回哪個也沒寫 | 欄位名統一為 `targetEmail`（或兩邊都用 `email`）；新增一句「熟客名單的判斷順序比照 BR-21（沒有 409 / 403 `PLAN_REQUIRED`），重複判定先於 422；第 12 步內 `INVALID_TARGET` 先於 `LIMIT_REACHED`」；錯誤碼前綴可統一為 `LIST_*`，或維持現狀但在 SD-IDENTITY 錯誤碼表註明 |
| R2-S5 | 建議 | BR-14、BR-29、§9.2 G-3 | (1) 名單綁的是 Email，不是帳號。依 PRD-000 第 110 行，註銷帳號的 Email 過了冷卻期可以重新註冊，新帳號會沿用原本的黑 / 白 / 熟客名單身分。這可能就是預期行為，但應該寫明。(2) BR-14 說 254 字元「與 PRD-000 共用同一驗證」，但 PRD-000 沒有 254 這條規則。(3) 遷移的邊界情況沒寫：保母遷移後超過 100 筆、目標帳號已註銷、目標就是保母本人 | (1) 在 BR-14 補一句；(2) §9.1 的 PRD-000 列加「註冊 Email 上限 254」；(3) 在 BR-29 / G-3 寫明：全部遷移、不受上限限制（超過的部分只能刪、不能再新增）；已註銷帳號以最後的 Email 遷移，或直接略過；本人略過 |
| R2-S6 | 建議 | AC-1.5 情境 2（第 203 行） | 「不顯示門禁頁」是否定句，不好斷言 | 改成「URL 被 `RequireRole` 導離（現況 `/demo`），頁面不出現 `sitter-gatekeeper-*`」 |
| R2-S7 | 建議 | BR-20、AC-2.3 情境 3、§9.1 | 「刪除方案時一併刪除該方案的規則」會跨模組：方案歸 SD-SUPPLY（Approved），規則歸 SD-IDENTITY。§9.1 只列了 PRD-003（Draft）。AC-2.3 情境 3 依賴的刪除操作，也還沒在 Draft 的 PRD-003 定義 | §9.1 新增一列 SD-SUPPLY：刪除方案時呼叫 SD-IDENTITY 清除規則（或由 SD-IDENTITY 讀取時略過不存在的方案）。AC-2.3 情境 3 註明前提是 PRD-003 已定義刪除 |
| R2-S8 | 建議 | 00-SD-PLAN §0 的 SD-IDENTITY 列 | BR-2 / BR-4 會建立 `profiles` 資料列，SD-NOTIFY 也假設 SD-IDENTITY 提供 `profiles` 查詢，但 SD-IDENTITY 的「擁有的 Table」沒有 `profiles`；而 `profiles.bank_account_info` 又是 SD-SUPPLY 在用（NFR-003 SEC-DATA-1） | §9.1 新增一列：`profiles` 的歸屬（或拆表）交 SD-IDENTITY / SD-SUPPLY 決定 |

## 跨 PRD 矛盾

| 卡 | 位置 | 矛盾 | 建議 |
|----|------|------|------|
| baseline（Approved） | §3.5 第 236 行、§7 CQ-59、§6 熟客 | 跟 BR-24「熟客名單免填」正面衝突 | X-1 要在本卡之前或同時核准（R2-B1） |
| PRD-005（Approved） | §4.3 步驟 1 / 3、BR-13、BR-20、AC-3.7 情境 4 | 寫明沒有永久免填名單；情境 4 在 BR-29 遷移後會變成錯的斷言 | X-2 補齊（R2-I1、R2-I2） |
| PRD-006（Approved） | §4 步驟 1、BR-1、BR-2、BR-3、CQ-2 | 只有兩種免填原因；熟客標記的定義 | X-3 補齊，並依 CQ-26 決定 |
| SD-ORDER（Approved） | E31 / E2 / E5、`ck_orders_questionnaire`、M23、依賴表 | 列舉值、介面、M23 跟 BR-29 矛盾 | X-4 補齊（R2-I1） |
| NFR-003（Approved） | SEC-AUTH-4 | AC-1.7 的 localStorage 斷言 | R2-I4 |
| PRD-014（Approved） | BR-11 / BR-15 | `otherRoleHasUnread` 和 `otherRoleAvailable` 被混用 | R2-S2 |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-25 | 名單上的飼主本人，能不能知道自己在保母的熟客名單上？（E31 預約頁的 `exemptReason`、E2 訂單詳情的 `questionnaireExemptReason` 會不會回 `SITTER_LISTED`） | **可以知道**：E31 / E2 照實回 `SITTER_LISTED`；§3 的「不揭露」只適用黑白名單與第三人。理由：「看不到問卷」本身就已經揭露了，再把原因藏起來沒有實質保護；熟客名單是保母給的善意，不像封鎖那麼敏感。替代方案：對 OWNER 一律只回 `required=false`、不回原因（E2 也拿掉這個欄位），代價是要修改 Approved 的 SD-ORDER 契約 |
| CQ-26 | 名詞與評估頁顯示：(1) baseline §6「熟客」的定義要不要擴大到名單上的人？(2) PRD-006 的熟客標記 `sitter-order-eval-regular-badge` 要不要對名單上的飼主顯示？(3) 評估頁的免填標籤文案 | (1) **不擴大**：「熟客」仍是「有過 `COMPLETED` 訂單」；baseline 另立名詞「熟客名單（保母登錄的免填名單）」，寫明兩者不同。(2) **不顯示**：標記維持即時判定「有過 `COMPLETED` 訂單」。(3) `SITTER_LISTED` 顯示「免填：熟客名單」。理由：`REGULAR_OWNER` 與 `SITTER_LISTED` 本來就是為了區分這兩種情況；如果擴大定義，CQ-22 的優先序就沒有意義了 |
| CQ-27 | 熟客名單的上線順序：SD-IDENTITY 與 SD-ORDER 不在同一次發布時，熟客名單區塊要不要先開放？ | **不先開放**：熟客名單區塊（含 API）與 BR-29 的資料遷移，要跟 SD-ORDER 的 X-4（O1 免填判斷、CHECK 約束）在同一次發布上線。SD-IDENTITY 必須先上線的話，前端先不渲染 `sitter-regular-list`，API 先回 404。理由：避免重演 G-5（設定了卻沒有效果） |

---

# 審查：PRD-001（第 3 輪，2026-12-19）

受審：`docs/sa/fr/PRD-001-role-profile.md`（Draft，「角色切換與預約門禁名單」，3 個子模組，AC 7 / 8 / 5 = 20 條，CQ-1~28 全部已決，Open CQ = 0）

結論：可核准（附核准條件：baseline X-1、PRD-005 X-2、PRD-006 X-3 須與本卡同一批核准，見 R3-I1）

規模：子模組 3 個，各 ≤ 8 條 AC，不算過大。本輪沒有阻擋項目。唯一一項「重要」是 §9.3 的核准順序只寫了 X-1，不夠用（R3-I1）。這可以由 prd-writer 改一行，也可以由主流程在核准時把 X-1~X-3 一併處理。其餘都是「建議」，不影響核准。

## 第 2 輪問題處理狀況

| # | 狀態 | 說明 |
|---|------|------|
| R2-B1 | 已解決 | 原 AC-3.4 / 3.5 已移除，子模組 3 的開頭註明改由 PRD-005（X-2）承接；BR-24 改為「效果由 PRD-005 定義，本卡只提供查詢介面」；BR-28 寫明介面；§9.3 寫明 X-1 要先核准或同時核准；BR-30 / EX-39 規定上線順序。剩下的問題是只寫 X-1 不夠，見 R3-I1 |
| R2-I1 | 已解決 | X-4 列了 SD-ORDER 的 E31、E2、E5、log payload、依賴表、M23、測試表、§9 文案與 AC 對應；X-5 是 SD-ERD；X-2 補了 §4.3 步驟 1、US-9、§9、引用基準；X-3 補了 §4 步驟 1、BR-1、CQ-2、§9、AC-1.3；TS-005、TS-006 拆成兩列，沒有附帶條件；PRD-014 那一列已刪除。比對的行號（SD-ORDER 第 424、1495、1516、1692、1847、2055、2086、2217 行，PRD-006 第 60、99、190、197 行）都對得上。baseline 還有少數漏列，見 R3-S5 |
| R2-I2 | 已解決 | X-2 已改寫 BR-20 與 AC-3.7 情境 4 的處理方式 |
| R2-I3 | 已解決 | CQ-26 已決：「熟客」的定義不擴大，名詞改為「熟客名單（保母登錄）」；範圍說明、X-1、X-3 都同步了 |
| R2-I4 | 已解決 | AC-1.7 情境 1 改成斷言「下一個請求的 access token claim 仍是 `SITTER`，用它呼叫門禁列表回 200」，不再斷言 token 存在哪裡 |
| R2-I5 | 已解決 | §3 把揭露範圍分開寫：黑白名單對任何人都不揭露；登錄名單不向第三人揭露，名單上的飼主本人可以知道（CQ-25） |
| R2-I6 | 已解決 | BR-30、EX-39、§9「發布」 |
| R2-S1 | 已解決 | 原 AC-3.3 拆成 AC-3.3、3.4、3.5，每條只驗一類規則 |
| R2-S2 | 已解決 | BR-5 的出處改為 SD-NOTIFY NA4；`AccountRoleQuery` 取代過渡實作的事寫進 BR-5 與 §9 介面 |
| R2-S3 | 已解決 | testid 改成 `sitter-gatekeeper-regular*`，新增 `sitter-gatekeeper-title`；§9.1 新增 SD-FRONTEND-SPEC 那一列。另外 `btn-role-toggle` 其實已經登記在 SD-FRONTEND-SPEC 第 231 行，見 R3-S7 |
| R2-S4 | 已解決 | 欄位名統一為 `targetEmail`；BR-21、BR-23 寫明完整的判斷順序；AC-3.4 驗「重複」與「加入自己」都先於上限檢查 |
| R2-S5 | 已解決 | BR-14 補上「Email 重新註冊後沿用名單身分」；254 的出處改為 CQ-15；BR-29 寫入 CQ-28 的邊界規則。G-3 的處理見 R3-S3 |
| R2-S6 | 已解決 | AC-1.5 情境 2 改成可觀察的結果：URL 被導離、頁面沒有 `sitter-gatekeeper-*`、profile 數不變 |
| R2-S7 | 已解決 | §9.1 新增 SD-SUPPLY 那一列；AC-2.3 情境 3 註明前提 |
| R2-S8 | 已解決 | §9.1 新增 `profiles` 歸屬的待辦 |

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| R3-I1 | 重要 | §9.3 開頭「核准順序」、§9「發布」 | 只要求 X-1（baseline）在本卡之前或同時核准，這樣不夠。以下兩份 Approved PRD 的正文，跟本卡 US-6、§4.5 步驟 1（說明文字「名單上的飼主送出預約時免填事前問卷」）、BR-24、BR-29 正面衝突，而不只是 baseline：(1) PRD-005 BR-20「不提供保母自訂的永久免填名單；舊門禁規則 `NO_QUESTIONNAIRE` 移除，免填只有熟客與保母無啟用題目兩種」，以及 §4.3 步驟 3（第 77 行）。(2) PRD-006 §4 步驟 1（第 60 行）「也沒有保母自訂的永久免填名單」、BR-1、CQ-2「決定：不做」。只核准本卡與 X-1 的話，Approved 文件之間仍然互相矛盾。另外依硬性規則 2，X-4（SD-ORDER）與 X-5（SD-ERD）必須等 X-2 核准後才能改；X-6 / X-7（TS）必須等 X-2 / X-3 核准後才能改。現在的寫法「X-2~X-6 須在 BR-30 的發布前完成」沒有寫出這層先後關係 | 把核准順序改成：(a) 本卡、X-1、X-2、X-3 **同一批**核准；如果 X-2 / X-3 來不及同批，至少在本卡核准當下把 PRD-005、PRD-006 的狀態退回 `In Review`，並在變更紀錄註明「免填名單由 PRD-001 取代」。(b) X-4、X-5 在 X-2 核准後修訂。(c) X-6、X-7 在 X-2、X-3 核准後修訂。(d) X-4~X-7 都要在 BR-30 的發布前完成 |
| R3-S1 | 建議 | §4.1 步驟 6、EX-8 | EX-8 寫「切換失敗 → 頁面不變」，沒有限定是哪一條路徑。SD-FRONTEND-SPEC §2.12 第 175 行規定，**經守衛**切換失敗時「視同取消，`replace` 導向 `/{目前角色}/notifications`，再顯示 `role-switch-error`」，頁面會變。AC-1.7 驗的是從入口切換，所以 AC 不受影響，但 TS 從 EX-8 推導守衛情境時，可能寫出錯誤的斷言 | EX-8 改成「從切換入口切換失敗」；§4.2 加一句「經守衛切換失敗時，依 SD-FRONTEND-SPEC §2.12 導向目前角色的通知中心並顯示 `role-switch-error`」 |
| R3-S2 | 建議 | BR-12、BR-15、BR-17、BR-29、BR-30 | 中間過渡期的狀態沒定義。BR-29 的遷移綁在 BR-30 那一次發布，但門禁本身的改寫（G-3 改存 Email、BR-12 拒絕 `NO_QUESTIONNAIRE`、BR-15 上限、BR-17 `effective`）沒有限定要在同一次發布。如果門禁改寫先上線，資料表裡舊的 `NO_QUESTIONNAIRE` 資料列會不會出現在列表（前端不認得這個類型）？會不會算進 100 條上限？會不會參與衝突與重複的判定？AC-2.8 的「100 條」計數可能因此出錯 | 二擇一，交給 SD-IDENTITY 決定即可，不必開 CQ：(1) 門禁改寫（G-3、BR-12、BR-15、BR-17）與 BR-30 同一次發布；或 (2) 加一句「BR-29 遷移前，舊 `NO_QUESTIONNAIRE` 資料不出現在列表、不算進上限、不參與衝突與重複判定」 |
| R3-S3 | 建議 | §9.2 G-3、BR-29、CQ-28 | (1) 黑白名單要從 `target_user_id` 遷移成 Email，這條規則（含 CQ-28 的邊界）只寫在 §9.2。§9.2 的定位是「只作證據」，SD 撰寫者可能漏掉。(2) 推測：CQ-28 (2)「目標帳號已註銷就略過」的理由是「不要把**好處**給到可能換人的 Email」，套用在登錄名單與白名單上說得通。但套用在**黑名單**時效果剛好相反：略過會讓已註銷、冷卻期後用同一個 Email 重新註冊的人脫離封鎖。BR-14 對現行名單採的是「綁 Email、沿用」，遷移時卻對黑名單採「略過」，兩邊的方向不一致。CQ-28 已經由使用者決定，這裡只提出來；使用者如果維持原決定，就不必改 | (1) 把黑白名單的遷移寫成一條 BR（或併入 BR-29）。(2) 請使用者確認黑名單是否例外，改成「以註銷帳號最後一個 Email 遷移」。如果維持「略過」，不需要任何修改 |
| R3-S4 | 建議 | §9「介面」、§9.1 SD-SUPPLY 那一列 | SD-SUPPLY（Approved）第 114 行在轉介過濾時依賴 `gatekeeperService.isBlocked`，依的是帳號而且不看等級，同一行還把白名單寫成「PRO 門禁」，跟 baseline §2.1 的 ULTIMATE 不一致。§9「介面」只列了 `GatekeeperQuery.evaluate`、登錄名單查詢、`AccountRoleQuery`。SD-IDENTITY 把門禁改成以 Email 比對時，如果沒有保留這個介面，SD-SUPPLY 的轉介就會壞掉 | §9「介面」補上「轉介黑名單過濾（SD-SUPPLY 現依賴 `isBlocked`）」；§9.1 SD-SUPPLY 那一列補上：改寫時依 PRD-005 BR-6 判斷等級，並更正「白名單（PRO 門禁）」的寫法（可以跟 PRD-010 重寫一起處理） |
| R3-S5 | 建議 | §9.3 X-1 | baseline 還有幾處沒列到：(1) §3.5 第 238 行「兩種免填同時成立時記 `REGULAR_OWNER`」，要改成三種情況的優先序。X-1 只寫了「寫出優先序」，沒有點出這一行。(2) §7 CQ-58（第 428 行）「熟客或保母無題目 → 免填」。(3) §2.2 的鎖定清單有「問卷設定」，登錄名單在功能上算是問卷的免填設定，容易被讀成「鎖定期間應該擋」，跟 BR-22 不一致。(4) §2.1 是「方案矩陣（唯一定義）」，原本 `NO_QUESTIONNAIRE` 是 ULTIMATE 的能力，現在改成所有等級都能用，矩陣沒有反映 | X-1 補上這四處：第 238 行；CQ-58 那一列；§2.2 註明「熟客名單（保母登錄）不屬於問卷設定，鎖定期間照常可用（PRD-001 BR-22）」；§2.1 新增一列「熟客名單（保母登錄）：四個等級都可用」 |
| R3-S6 | 建議 | §9.3 X-2 | PRD-005 子模組 3 已經有 8 條 AC（AC-3.1~3.8），AC-3.7 本身也已有 4 個情境。X-2 要再把原 AC-3.4 的 4 個情境和 AC-3.5 併進 AC-3.7，這條 AC 會變成 8 個情境以上，重演第 2 輪 R2-S1「一條 AC 塞太多情境」的問題，而且子模組 3 也沒有空位可以新增 AC | X-2 註明：PRD-005 修訂時要評估重新分配子模組 3 的 AC（例如把登錄名單免填拆成一條獨立 AC，再合併或搬移其他條，讓子模組維持 ≤ 8 條），由 PRD-005 的審查把關 |
| R3-S7 | 建議 | §9.1 SD-FRONTEND-SPEC 那一列 | 這一列說要「登記這三者」（`role-create-prompt*`、`gatekeeper-contact-admin`、`btn-role-toggle`），但 `btn-role-toggle` 已經登記在 SD-FRONTEND-SPEC §4 第 231 行（全域元件「右上角角色切換按鈕」） | 改成只需要登記 `role-create-prompt*` 與 `gatekeeper-contact-admin` |

## 修訂後新增的矛盾或不可測 AC 檢查

- AC 都可觀察：每條都寫了狀態碼、錯誤碼、testid 或文案。AC-1.3 引用的 `sitter-kyc-banner` 文案與 PRD-017 BR-14 一致；`sitter-profile-hidden-hint` 與 PRD-018 AC-1.7 一致；`nav-bottom-notifications`、`data-theme="client"`、`role-switch-prompt` 都與 SD-FRONTEND-SPEC 一致。
- 錯誤判斷順序（BR-21、BR-23）符合 baseline §3.7：門禁的 409 歸在「模組狀態類 409」，緊接第 9 步之後；兩種 422 歸在第 12 步；`PLAN_REQUIRED` 在第 13 步。ADMIN token 帶不合法目標時，依第 3 步先回 403，跟 AC-1.6「任何目標都回 403」一致。
- BR-7 / AC-1.2 與 NFR-003 SEC-AUTH-3.4、CQ-4 一致：access token 15 分鐘，沒有黑名單。
- `GatekeeperQuery.evaluate(sitterId, viewerId, tier)`（SD-ORDER 第 424 行）的簽名不需要改，改成以 Email 比對是 SD-IDENTITY 內部的事。
- 下游 TS-001 目前還寫著「免填問卷」選項（第 18、32、33 行）。本卡核准後，依正常流程由 /ts 重寫，不列為問題。

## 核准前必須一起處理的事

1. baseline X-1（含 R3-S5 補的四處），在本卡核准之前或同時核准。
2. PRD-005 X-2、PRD-006 X-3 與本卡同一批核准；來不及的話，至少在本卡核准當下把這兩份退回 `In Review`（R3-I1）。
3. 核准後的修訂順序：X-4、X-5 在 X-2 核准後修訂；X-6、X-7 在 X-2、X-3 核准後修訂；以上都要在 BR-30 的發布前完成。

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| （流程確認，不寫進 PRD） | 本卡、baseline X-1、PRD-005 X-2、PRD-006 X-3 是否同一批核准？ | 同一批核准。如果 X-2 / X-3 還沒改寫，先核准本卡與 X-1，同時把 PRD-005、PRD-006 退回 `In Review` |
| （選答，R3-S3） | 黑白名單從帳號遷移成 Email 時，目標帳號已註銷的**黑名單**規則，要沿用 CQ-28 的「略過」嗎？ | 推測：黑名單例外，改成以註銷帳號最後一個 Email 遷移（繼續封鎖）；白名單與登錄名單維持略過。如果使用者維持 CQ-28 的原決定，就不需要任何修改 |

---

# 審查：PRD-001（第 4 輪，2026-12-19）

受審：`docs/sa/fr/PRD-001-role-profile.md`（Draft，分支 `docs/prd-001-rewrite` HEAD 2c13338；3 個子模組，AC 7 / 8 / 5 = 20 條；CQ-1~29 全部已決，Open CQ = 0）。同批：baseline X-1、PRD-005 X-2、PRD-006 X-3（各自審查紀錄另記）。

結論：可核准（無阻擋、無重要；同批條件：PRD-005 X-2 須先修正其第 2 輪 P5-1，四份才能一起核准）

說明：本輪審查環境無法執行 git，以下依現行檔案、各文件變更紀錄與審查紀錄比對。原 AC-3.4 / 3.5 只存在於第 1 輪改寫後、第 2 輪審查前的稿子；4504c4a 已含第 1~3 輪修訂，4504c4a~1 是 2026-05 的舊卡（尚無熟客名單），推測 git 中沒有這兩條的原文，承接核對改以第 2 輪審查紀錄（R2-B1、R2-I5）與 CQ-18 / 20 / 22 / 25 對照（見 PRD-005 審查第 2 輪）。

## 第 3 輪問題處理狀況

| # | 狀態 | 說明 |
|---|------|------|
| R3-I1 | 已解決 | §9.3 開頭改為四步順序（同批核准；X-4 / X-5 在 X-2 後；X-6 / X-7 在 X-2、X-3 後；都在 BR-30 前）；§9「發布」同步；三份修訂稿狀態皆為 `In Review`，變更紀錄註明待同批核准 |
| R3-S1 | 已解決 | EX-8 限定「從切換入口」；新增 EX-8a 與 §4.2 步驟 3，與 SD-FRONTEND-SPEC §2.12 一致 |
| R3-S2 | 已解決 | BR-12 末句補「BR-29 遷移前殘留的 `NO_QUESTIONNAIRE` 不出現在列表、不計上限、不參與衝突 / 重複 / 評估」，並註明兩種發布安排都適用。另見 R4-S2（表結構面的過渡） |
| R3-S3 | 已解決 | 新增 BR-31（含 CQ-28 邊界、黑名單註銷例外、CQ-29 黑白衝突處理）；BR-29 註明例外不適用登錄名單；G-3 改引用 BR-31 |
| R3-S4 | 已解決 | §9「介面」補轉介黑名單過濾；§9.1 新增 SD-SUPPLY 第 114 行一列（等級判斷、更正「PRO 門禁」） |
| R3-S5 | 已解決 | baseline 四處都已改：§2.1 新增一列（四等級 ✓）、§2.2 註明不屬「問卷設定」、§3.5 優先序改三種、CQ-58 / CQ-67 加註 |
| R3-S6 | 已解決 | PRD-005 子模組 3 重新分配：原 AC-3.7 情境 1~3 併入 AC-3.5、AC-3.7 改為熟客名單（保母登錄）免填 5 情境，仍 8 / 8 / 8 |
| R3-S7 | 已解決 | §9.1 SD-FRONTEND-SPEC 列只登記 `role-create-prompt*`、`gatekeeper-contact-admin` |

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| R4-S1 | 建議 | BR-29、BR-31；§9「發布」 | 兩條遷移規則沒有 AC，也沒寫由誰驗收。遷移是一次性動作，E2E 造不出遷移前資料（TS-005 第 217 行已有前例），交 SD-IDENTITY 遷移整合測試可以接受，但 PRD 沒有交代，TS-001 / SD-IDENTITY 撰寫時可能兩邊都不寫 | BR-29、BR-31 各補一句「驗收由 SD-IDENTITY 遷移整合測試承擔，不列 AC」，並列出必測案例：BR-29 合併、超過 100 筆、註銷略過、本人略過、遷移後原規則刪除；BR-31 (1)~(4) 與合併、略過筆數寫入遷移紀錄 |
| R4-S2 | 建議 | BR-12 末句、BR-29、BR-31 | BR-29 以「目標帳號目前的 Email」、「目標帳號已註銷」判斷，需要舊規則上的目標帳號 id；BR-31 把門禁改存 Email。若門禁改寫（含 BR-31）早於 BR-30 發布，殘留的 `NO_QUESTIONNAIRE` 資料列要保留帳號 id 到 BR-29 執行，否則 BR-29 判斷不了註銷與本人。BR-12 只定義了列表 / 上限 / 評估的行為，沒定義資料保留 | BR-29 補一句「門禁改存 Email 早於 BR-30 時，`NO_QUESTIONNAIRE` 資料列保留目標帳號 id 至 BR-29 執行」；或直接規定 BR-31 與 BR-30 同一次發布（交 SD-IDENTITY 擇一） |
| R4-S3 | 建議 | BR-29 | 舊 `NO_QUESTIONNAIRE` 規則有範圍（`GLOBAL` / `PLAN`），登錄名單沒有範圍。BR-29 的「同一保母重複者合併」隱含方案範圍規則會擴大成對所有方案免填，但沒寫明。舊規則本來就沒有效果（G-5），擴大不會傷害既有行為，只是要寫清楚，避免 SD 自行決定略過方案範圍規則 | BR-29 補「方案範圍的舊規則也遷移成（不分方案的）登錄名單項目」 |
| R4-S4 | 建議 | US-4、US-6、BR-14；PRD-005 AC-1.5 / AC-3.7 | 「先加入尚未註冊的人、對方註冊後生效」是 US-4、US-6 的核心，但全鏈沒有 AC 驗證：本卡 AC-2.2、AC-3.1 只驗「未註冊 Email 回 201」，效果端的 PRD-005 AC-1.5、AC-3.7 都用已註冊帳號。實作若在新增時把 Email 解析成帳號 id（Email 未註冊就存空值），全部 AC 都會通過。熟客名單這一半在 PRD-005 審查第 2 輪 P5-1 處理；黑白名單這一半不屬本次同批修訂範圍 | 白名單「先加入、後註冊」的效果，留待 TS-001 / TS-005 或下次 PRD-005 修訂補一個情境（例：ULTIMATE 保母全域白名單加入未註冊的 `w@example.com`，該 Email 註冊後開啟預約頁看得到方案） |
| R4-S5 | 建議 | §6.2 BR-31 | BR-31 排在 BR-21 之後、§6.2 表內，編號跳號（BR-22~30 在 §6.3），讀者依編號找會找不到 | 可維持編號不動（避免改引用），在 §6.2 表頭加一句「BR-31 為第 3 輪新增，置於本節」即可 |

## 修訂後新增的矛盾或不可測 AC 檢查

- AC 數 7 / 8 / 5，每條都有狀態碼、錯誤碼、testid 或文案；子模組 3 開頭註明在 BR-30 發布後驗收。
- `SITTER_LISTED`、優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`、CQ-25 揭露、CQ-26 名詞、CQ-27 同批上線，在 baseline §2.1 / §2.2 / §3.5 / §6 / §7、PRD-005 §3 / §4.3 / §4.4 / BR-13 / BR-20 / AC-3.7、PRD-006 §4.2 / BR-1~3 / AC-1.3 的寫法都一致。
- 與 PRD-014、PRD-017、PRD-018、NFR-003、SD-FRONTEND-SPEC 沒有新矛盾。PRD-018 §9.2 X-3 仍寫「PRD-001（Draft）只寫 `VERIFIED` 才顯示」，那是已處理的歷史紀錄，本卡 §9.1 已註明不需改。
- SAAS 原文「透過手機號碼識別」與 BR-14 的 Email 不同，屬 CQ-1 已決，不列問題。

## 待使用者回答

無新增 CQ。R4-S1~S5 都可由 prd-writer 或 SD-IDENTITY 直接處理，不需要產品決定。
