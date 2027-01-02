# PRD 跨卡一致性檢查：PRD-019、PRD-020、PRD-010（2026-12-24）

> 範圍：三張 Draft（PRD-019 我的最愛、PRD-020 ADMIN 後台、PRD-010 信任圈與轉介）彼此之間，以及與 Approved 的 baseline、PRD-001、PRD-005、PRD-006、PRD-007、PRD-009、PRD-014、PRD-017、PRD-018、PRD-024、PRD-027、SD-ORDER §8.5 的一致性。單卡問題見各自的 `docs/reviews/PRD-0NN-*.review.md`。
> 結論：三張都不能直接進 TS / SD。三張都**不阻擋 SD-IDENTITY R2**：R2 範圍（熟客名單（保母登錄）、BR-29 / BR-31 遷移、`RegularListQuery`）已由 Approved PRD-001 完整定義，三張 Draft 都沒有對 `gatekeeper_rules` 或熟客名單提出新要求。但 PRD-010 的轉介過濾依賴 SD-IDENTITY 要提供的介面，見 X-1。

## 1. 與 SD-ORDER §8.5 / SD-IDENTITY R2 的假設

| # | 項目 | 三卡實際要求 | 現況 / 風險 | 給 SD-IDENTITY 的結論 |
|---|------|------------|------------|---------------------|
| X-1 | 白名單生效等級：PRO 還是 ULTIMATE | 三張 Draft 都沒有自行定義等級。PRD-010 只寫「黑名單前置過濾」，未提白名單與等級；PRD-019 的狀態依 PRD-018 BR-19 = `bookability`；PRD-020 不涉及。所有 Approved 文件一致要求 **白名單 ULTIMATE、黑名單 PRO / ULTIMATE**：baseline §2.1、PRD-001 BR-13 / BR-17、PRD-005 BR-6、PRD-018 BR-10；PRD-012（Draft）方案表也是「Premium（= ULTIMATE）支援專屬白名單」 | `TransitionalGatekeeperQuery.evaluate`（預約頁 / E31 / O1）：黑 PRO+、白 ULTIMATE，**正確**。`GatekeeperService.isBlocked`（轉介候選過濾，SD-SUPPLY §2.5 依賴；第 146–203 行）：只要 PRO 或 ULTIMATE 就同時套用黑名單與白名單模式，**PRO 保母的殘留白名單會擋轉介**，與 PRD-005 BR-6 不符；另以 `expiredAt` 判斷失效，與 baseline §2.2「等級即時查詢」語意不同 | 以 ULTIMATE 為準。SD-IDENTITY 提供給轉介用的過濾介面（PRD-001 §9「介面」要求的等價介面）必須與 `GatekeeperQuery.evaluate` 共用同一判斷（黑 PRO+、白 ULTIMATE、Email 比對），不得沿用 `isBlocked` 的 PRO 白名單邏輯。建議 PRD-010 改為以 `bookability = BOOKABLE` 過濾（見 PRD-010 審查 #2），則轉介直接重用 PRD-005 §4.1 判斷，`isBlocked` 可在 R2 退役 |
| X-2 | `gatekeeper_rules` 只能擴張（SD-ORDER §8.5） | 三卡都只讀名單效果，不要求新增、刪除或改名任何欄位 | 相容。但 R2 之後的 Email-only 規則 `target_user_id` 為 NULL；`isBlocked` 以 `findBySitterIdAndTargetUserId` 比對，**Email-only 黑名單不會擋轉介**（R1 已讓 NULL 列不開白名單模式，M34） | SD-IDENTITY R2 若保留 `isBlocked`，須改為以飼主帳號當下正規化 Email 比對（PRD-001 BR-14），否則 R2 起新增的黑名單在轉介過濾中失效。此項屬 PRD-001 §9「介面」的既有義務，不必等 PRD-010 核准 |
| X-3 | NULL `target_user_id` 列被忽略（R1 已部署） | PRD-019 的卡片狀態若改用 `bookability`，與預約頁走同一個 `TransitionalGatekeeperQuery`，自動繼承「NULL 列忽略」 | 現行 `FavoriteSitterService` 過渡實作只看隱藏，不看門禁（SD-SUPPLY §8.4），R1 / R2 對它沒有影響，但與 PRD-018 BR-19 不一致 | 無 R2 動作；PRD-019 改寫後由 SD-SUPPLY 改呼叫共用判斷 |
| X-4 | 熟客名單（保母登錄）、熟客、保母清單（收藏）三個名詞 | PRD-019 的「收藏」未說明與熟客 / 熟客名單無關；PRD-010 把信任圈稱「白名單」 | 名詞混用會讓實作把收藏當免填或白名單條件 | PRD-019 寫明收藏不影響問卷免填與門禁；PRD-010 不用「白名單」一詞（PRD-001 §9.1） |

## 2. 與訂單狀態機的一致性

| # | 卡 | 衝突 | 依據（Approved） | 處理 |
|---|----|------|----------------|------|
| S-1 | PRD-010 B.1 | 「不接單並轉介」單一動作、「收到預約諮詢」 | baseline O3「可附轉介」；PRD-027 BR-3 / CQ-3 / CQ-5：婉拒先成立（`CANCELLED`、`cancelledBy=SITTER`、`ORDER_REJECTED`），轉介是另一個請求，入口只在婉拒成功對話框 | PRD-010 改寫為兩步驟並引用 PRD-027 BR-3；轉介不改訂單狀態 |
| S-2 | PRD-020 C.3 | 「強制結案 → `COMPLETED`」 | baseline O15 / O17、CQ-57：依有無 `DONE` / `CLOSED_BY_SYSTEM` 行程決定 `COMPLETED` 或 `CANCELLED`；有 `IN_PROGRESS` 行程 → 409 `VISITS_NOT_FINISHED` | PRD-020 改引用 baseline，終態由系統判斷 |
| S-3 | PRD-020 C.3、例外處理 | 「手動調整最終應付金額」「退款 ≤ 訂單總額」 | baseline CQ-18：不改 `total_amount`；`ADMIN_ADJUSTMENT` ≤ 已收淨額；PRD-009 2026-11-22 已刪同樣段落 | 刪除；改為登記 `ADMIN_ADJUSTMENT` |
| S-4 | PRD-020 C | 漏 `SUBMITTED` 退款「已匯出 / 未匯出」必選、補款 `VOID` 通知、待辦 `RESOLVED`、O16 作廢入口、ADMIN 可讀範圍 | PRD-024 §4.5、PRD-007 O16、baseline §1.2 CQ-84 | 新子模組承接；TS-009 / TS-024 / TS-JOURNEY-04 標記的「依賴未重寫 PRD-020」於此解除 |
| S-5 | PRD-020 C.4 | 線上「API 退刷」 | baseline §3.3：調解退款 `method=ADMIN_ADJUSTMENT`；線上付款 SD-BILLING 延後 | 移出本卡 |
| S-6 | PRD-019 A.1 | 訂單 `COMPLETED` 頁收藏 | PRD-005 BR-14：送單（O1）後已自動加入 | 刪除此入口；不新增狀態轉移的附帶動作 |

## 3. 重疊與矛盾（三卡之間及與 Approved 卡）

| # | 主題 | 涉及 | 內容 | 建議 |
|---|------|------|------|------|
| C-1 | 以 Email 搜尋其他使用者（帳號列舉） | PRD-019 A.2（以 Email 搜尋保母）、PRD-010 A.2（以 Email 搜尋保母）、PRD-010 D.4（以 Email / ID 搜尋飼主並發站內通知） | 三處都會因「查無此人」與「找到」回應不同而可探測 Email 是否註冊、是否為保母；PRD-001 BR-14 已為名單類輸入定下「回應不因帳號存在與否而不同」的原則 | 統一規則：不提供以 Email 查詢他人的搜尋結果。PRD-019 改用保母代碼（sitterId / 預約連結）；PRD-010 以 Email 送邀請、回應一律相同；PRD-010 D.4 刪除 |
| C-2 | 黑名單對第三人揭露 | PRD-010 B.2（排除名單使轉介保母可推知夥伴的黑名單）、PRD-019（「隱藏中」與黑名單「不開放預約」可區分） | 違反 PRD-001 §3、PRD-018 BR-10 / BR-19 | 兩卡都改用 `bookability`：PRD-019 只顯示該飼主的 `bookability`；PRD-010 只列 `BOOKABLE` 的夥伴、不標原因 |
| C-3 | 保母可預約狀態的唯一來源 | PRD-019（卡片狀態）、PRD-010（候選可用性，SD-SUPPLY CQ-7 Open）、PRD-018 BR-9 / BR-19、PRD-005 §4.1 | 現況三處各算各的：預約頁用 `TransitionalGatekeeperQuery` + KYC + 鎖定；收藏只看隱藏；轉介用 `findVisibleIds` + KYC + 停權 + 鎖定 + `isBlocked`（白名單 PRO 錯誤） | 三處一律呼叫同一個 `bookability` 判斷（SD-SUPPLY `SitterBookabilityQuery`），同一檢視者同一時刻結果相同 |
| C-4 | 停權與訂閱 | PRD-020 B.3（停權凍結訂閱倒數、復權延長、註銷退款）vs PRD-017 X-3（使用者 2026-12-06：本次不做，另行決定）、PRD-017 BR-9（不撤銷認證）、PRD-018 X-2（不做強制隱藏） | 矛盾 | PRD-020 刪除或列 CQ（PRD-020 CQ-2、CQ-3） |
| C-5 | 重複定義 | PRD-020 B.1 / AC-1（KYC）vs PRD-017；PRD-020 D / AC-4（敏感詞含「編輯」）vs PRD-018 BR-15（不提供修改）；PRD-020 B.2（人工開通）vs PRD-012（Draft）現行實作段 | 規則在兩處，且 PRD-020 版本較舊 | PRD-020 只留入口連結；人工開通規則歸 PRD-012 |
| C-6 | 信用指標 | PRD-020 E；baseline §1.1（ADMIN 有信用分數權限，CQ-8）；PRD-001 §9.1 / G-6（欄位交 PRD-020 / SD-TRUST） | 有權限出處，數值與規則無出處 | PRD-020 CQ-6 |
| C-7 | 方案等級對信任圈 | PRD-010 未寫；PRD-012（Draft）「FREE 僅接收」；SAAS 無此項；baseline §2.1 方案矩陣無此列 | 若要分級須先改 baseline §2.1（唯一定義） | PRD-010 CQ-6 建議不分級；若決定分級，先改 baseline |
| C-8 | 通知事件 | PRD-010（轉介、信任請求）、PRD-020（`ORDER_MEDIATED`）、PRD-019（不通知） | PRD-014 只登錄 N-44、N-47 為「未核准卡的事件」；信任請求未登錄；PRD-014 CQ-9 把 Push 決定交 PRD-010 | 兩卡核准後回寫 PRD-014 事件清單；PRD-019「不通知」已在 PRD-014 §4.4 不通知清單 |
| C-9 | 帳號註銷的連帶影響 | PRD-019（已註銷保母卡片）、PRD-010（夥伴註銷後的信任關係）、PRD-020（ADMIN 註銷他人） | PRD-000（Draft）只定義本人註銷、公開檔案 404；三卡各自處理或未處理 | PRD-019 CQ-6；PRD-010 補「夥伴註銷 → 關係自動解除、從清單移除」；PRD-020 不做 ADMIN 註銷（CQ-3） |
| C-10 | 顯示名稱 | PRD-019 卡片、PRD-010 信任圈 / 轉介通知 | HANDOFF 待辦 4：`FavoriteSitterService`、`TrustCircleService`、`ReferralService` 直接回帳號名稱，未依 DN-1（公開名稱優先） | 兩卡寫明依 DN-1（SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`） |
| C-11 | 歸屬 SD | PRD-019 表頭 SD-019、PRD-010 表頭 SD-010、PRD-020 表頭 SD-020 | 00-SD-PLAN §0：PRD-019 → SD-SUPPLY；PRD-010、PRD-020 → SD-TRUST。且 PRD-020 實際橫跨 SD-ORDER / SD-BILLING / SD-SUPPLY / SD-TRUST | 三卡表頭改「歸屬 SD」；PRD-020 拆卡後重新對應（PRD-020 CQ-1），同步 00-SD-PLAN |
| C-12 | ADMIN 前端 | PRD-020（SPA 或 Retool）、SD-FRONTEND-SPEC 第 273 行（延後 Phase 6）、SD-ORDER / SD-SUPPLY / SD-TRUST（已定義 PWA 內 `/admin/*`） | 三處說法不同 | PRD-020 CQ-9 |

## 4. 需要回寫的 Approved / 其他文件（只記錄，不在本次修改）

| 文件 | 位置 | 觸發 | 時機 |
|------|------|------|------|
| SD-SUPPLY（Approved） | §2.5、CQ-7、RR-2、§8.4 `ReferralService` / `FavoriteSitterService` | PRD-010 CQ-5、PRD-019 #1 決定後 | 兩卡核准後 |
| SD-SUPPLY 第 114 行 | 「白名單（PRO 門禁）」 | 與 baseline §2.1 不符（PRD-001 §9.1 已記） | SD-SUPPLY 下次修訂 |
| PRD-014（Approved） | §4.4 C 表 N-44、N-47；CQ-9 | PRD-010 CQ-8、PRD-020 CQ-10 | 兩卡核准後 |
| PRD-012（Draft） | 方案表第 42 行「信任圈 FREE 僅接收」 | PRD-010 CQ-6 | PRD-012 改寫時 |
| 00-SD-PLAN | §0 PRD-010 / 019 / 020 列 | PRD-020 拆卡 | PRD-020 CQ-1 答覆後 |
| SD-FRONTEND-SPEC | 第 273 行 | PRD-020 CQ-9 | 答覆後 |
| SD-GLOBAL-SPEC | 第 127 行「允許的例外」`referral-candidates?ownerId=`、`CreateReferralRequest.ownerId` | PRD-010 CQ-3（刪除 D 段後例外可移除；婉拒後轉介的飼主取自訂單） | PRD-010 核准後 |
| GatekeeperService.isBlocked（程式） | 白名單 PRO 生效、只比對 `target_user_id` | X-1、X-2 | SD-IDENTITY R2 |

---

# 第 2 輪跨卡檢查（2026-12-24）

> 範圍：改寫後的 PRD-019、PRD-010、PRD-020（In Review）、新卡 PRD-029（In Review）、PRD-012 主流程 D（卡片維持 Draft，只審 D 段）。對照 Approved 的 baseline、PRD-001 / 005 / 006 / 007 / 009 / 014 / 017 / 018 / 024 / 027 與 SD-ORDER、SD-SUPPLY、SD-TRUST、SD-FRONTEND-SPEC。各卡單獨問題見各自 review 檔第 2 輪（PRD-029 為第 1 輪）。
> 結論：PRD-019、PRD-010、PRD-020、PRD-029 皆無阻擋（可核准）。新 CQ 3 個：PRD-010 CQ-20、CQ-21，PRD-029 CQ-7，建議核准前一併回答。PRD-012 主流程 D 無阻擋，但有 2 項重要（D.1 選保母機制、D.6 通知類別回寫）。

## 1. 第 1 輪跨卡項目處理狀態

| # | 狀態 | 依據 |
|---|------|------|
| X-1 | 已解決（PRD 層） | PRD-010 BR-11 改 `bookability = BOOKABLE`；G-1 `isBlocked` 可退役 |
| X-2 | 已解決（PRD 層） | 同上；`isBlocked` 程式修正 / 退役仍待 SD-TRUST / SD-IDENTITY |
| X-3 | 已解決 | PRD-019 BR-5 改呼叫共用判斷（G-1） |
| X-4 | 已解決 | PRD-019 BR-14；PRD-010 §1 不用「白名單」 |
| S-1 | 已解決 | PRD-010 §4.4、BR-10 |
| S-2~S-5 | 已解決 | PRD-020 §5 T2 / T3、BR-8、§4.5、BR-12 |
| S-6 | 已解決 | PRD-019 BR-2 |
| C-1 | 已解決（見本輪 R2-2 一個殘留管道） | PRD-019 BR-2 / BR-4；PRD-010 BR-2 / BR-21；D 段刪除（BR-20） |
| C-2、C-3 | 已解決 | 見本輪 R2-1 |
| C-4、C-5 | 已解決 | PRD-020 BR-18、§4.1 只留入口 |
| C-6 | 已解決 | PRD-029 |
| C-7 | 已解決 | PRD-010 BR-15；PRD-012 第 42 行回寫已列 |
| C-8 | 已解決 | PRD-010 §9.2、PRD-020 §9.2 列 PRD-014 回寫 |
| C-9 | 已解決（見本輪 R2-3 新缺口） | PRD-019 BR-10；PRD-010 BR-23；PRD-020 不做 ADMIN 註銷 |
| C-10 | 已解決 | PRD-019 BR-7、PRD-010 BR-9 依 DN-1 |
| C-11 | 已解決 | PRD-019 → SD-SUPPLY；PRD-010、PRD-029 → SD-TRUST；PRD-020 → SD-ORDER（CQ-11）；PRD-012 D → SD-BILLING |
| C-12 | 已解決 | PRD-020 BR-1 |

## 2. 本輪跨卡檢查

| # | 主題 | 涉及 | 結果 | 處理 |
|---|------|------|------|------|
| R2-1 | 可預約判斷單一來源 | PRD-019 BR-5、PRD-010 BR-11 / BR-12、PRD-005 §4.1、PRD-018 BR-9 | 一致：三處皆呼叫 SD-ORDER `SitterBookabilityQuery.evaluate(sitterId, viewerId)`（SD-ORDER 第 369、399 行），E31 / SP5 同一實作；PRD-019 viewer = 飼主本人，PRD-010 viewer = 訂單 owner。PRD-029 BR-5 明定信用指標不是輸入 | 無 |
| R2-2 | Email 列舉 | PRD-019、PRD-010、PRD-029、PRD-012 D | PRD-019 無查人入口；PRD-029 / PRD-012 D 為 ADMIN 專用，不適用。PRD-010 殘留一處：受邀者註銷時可投遞紀錄轉 `WITHDRAWN` 而從邀請者已送出清單消失，不可投遞紀錄則保留，可推知該 Email 曾是保母（T8、BR-23、AC-2.5） | PRD-010 CQ-20 |
| R2-3 | 已註銷保母的顯示 | PRD-019 BR-10（不顯示名稱 / 頭像，使用者決定）、PRD-010 BR-24（轉介明細頁未定）、PRD-029 §4.1（清單未定）；PRD-000 公開檔案 404 | 三卡規則不一致：只有 PRD-019 定了 | PRD-010 CQ-21、PRD-029 CQ-7，建議預設值皆對齊 PRD-019 BR-10 |
| R2-4 | 黑名單不揭露 | PRD-019 BR-5 / AC-2.3、PRD-010 BR-11 / BR-12 / AC-3.6 | 無洩漏。PRD-019 BR-7 讓隱藏保母名稱 / 頭像可被持有 sitterId 者讀到：使用者已接受（PRD-019 CQ-8），且不區分 `UNAVAILABLE` 成因；需 PRD-018 BR-9 回寫（下表） | 回寫 |
| R2-5 | 保母管理清單 → 訂閱開通的「帶入」 | PRD-029 AC-1.4、PRD-012 D.1（Draft） | 兩卡都沒定義帶入機制；PRD-029 的 AC 依賴 Draft 卡行為。從導覽直接進 `/admin/subscription`（未帶保母）時如何選保母，PRD-012 D.1 也未寫 | 兩卡寫明 `/admin/subscription?sitterId={id}`；D.1 補「未帶參數時顯示保母選擇（例：以 Email 搜尋，沿用 PRD-029 清單 API）或導回 `/admin/sitters`」；PRD-029 AC-1.4 只斷言 URL，或與 PRD-012 D 同批核准 |
| R2-6 | 新通知事件的類別 | PRD-012 D.6（`ACCOUNT_AUTH`，不可關閉）vs baseline §3.6 不可關閉清單（第 251 行，「其餘依 PRD-014 偏好」）、PRD-014 BR-18 / §4.4 事件表 | 使用者決定採 `ACCOUNT_AUTH`（CQ-D1），不重開；但等於新增一個不可關閉事件，baseline §3.6 清單與 PRD-014 事件表都沒列，PRD-012 也沒有回寫清單 | 回寫（下表） |
| R2-7 | 前端對 `IDEMPOTENCY_IN_PROGRESS` 的處理 | PRD-010 AC-3.8（直接顯示錯誤）vs PRD-020 EX-16、SD-FRONTEND-SPEC 第 160 行（同 key 自動重試） | 不一致 | PRD-010 AC-3.8 改為自動重試一次後才顯示錯誤（PRD-010 第 2 輪 #6） |
| R2-8 | ADMIN 保母查詢入口 | PRD-017 §4.4 步驟 1「於保母管理（PRD-020 入口）以 `sitterId` 查詢」vs PRD-029 BR-10（Email 搜尋清單取代） | PRD-029 §9.1 沒列 PRD-017 回寫 | 回寫（下表） |
| R2-9 | 訂單狀態機 | PRD-020 T1~T8、PRD-010 轉介（不轉移訂單）、PRD-019（無轉移） | 與 baseline O3 / O15 / O16 / O17、PRD-007 BR-16、PRD-024 T2~T4、PRD-027 BR-3、SD-ORDER 第 481–482 行一致；`cancel_reason_code=ADMIN_MEDIATED` 已在 SD-ORDER 第 1535 行 | 無 |
| R2-10 | 相依未核准卡 | PRD-019 / PRD-010 / PRD-029 依賴 PRD-000（Draft）註銷；PRD-020 依賴 PRD-000 主流程 G（WebAuthn）；PRD-029 依賴 PRD-012 D | 規則本身已在各卡寫清（不重新定義 PRD-000），只引用 PRD-000 的「註銷」事件；唯 R2-5 是直接斷言 Draft 卡行為 | 見 R2-5 |

## 3. PRD-012 主流程 D（Draft）單獨檢查

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| D-1 | 重要 | 主流程 D.1 第 75 行 | 從導覽進入 `/admin/subscription` 時怎麼選定保母未定（輸入 sitterId？Email 搜尋？）；從 PRD-029 帶入的參數未定；ADMIN 讀取目前等級與到期日的 API 未列 | 見 R2-5 |
| D-2 | 重要 | 主流程 D.6 第 83 行 | 通知歸 `ACCOUNT_AUTH`（不可關閉）屬使用者決定，但未列回寫：baseline §3.6 不可關閉清單、PRD-014 §4.4 事件表（新增一列：SITTER、平台、`ACCOUNT_AUTH`、不可、SD-BILLING）、SD-NOTIFY 範本 | 在 PRD-012 補「需回寫的文件」並列入下表 |
| D-3 | 建議 | AC-7 第 127 行、AC-9 第 129 行 | 只定義 `admin-sub-btn-save`，等級選擇、到期日、原因、目前值顯示無 testid | 補 testid（例 `admin-sub-select-tier`、`admin-sub-input-expires-on`、`admin-sub-input-reason`、`admin-sub-current`） |
| D-4 | 建議 | AC-10 第 130 行 | 「不再被黑名單擋下」不夠具體 | 改為「該飼主的 E31 `bookability` = `BOOKABLE`，不顯示『保母目前不開放預約』」 |
| D-5 | 建議 | 驗收標準第 119–132 行 | D 段 AC-7~12 接在舊 AC-1~6 後、無子模組；舊段 C「到期降回 FREE」與 D.3 / baseline §2.2「到期鎖定」矛盾（舊段不在本次範圍） | 整卡改寫時 D 段獨立成子模組，並刪除舊段 C 的降級邏輯 |

D 段結論：無阻擋；整卡維持 Draft，不進核准流程。D-1 若不處理，PRD-029 AC-1.4 需改為只斷言 URL。

## 4. 合併回寫清單（去重；只記錄，本次不修改）

### 4.1 Approved 文件

| 文件 | 位置 | 內容 | 來源 |
|------|------|------|------|
| baseline | §3.6「通知」不可關閉類別清單 | 加入「ADMIN 人工設定訂閱等級 / 到期日的保母通知（`ACCOUNT_AUTH`）」 | PRD-012 D.6（本輪新增，PRD-012 未列） |
| PRD-014 | §4.4 C 表 N-44 → 正式事件表 | `REFERRAL_RECOMMENDED`（OWNER、對象 = 原保母、`REFERRAL`、可關閉、SD-TRUST；一次轉介 1 則 + 1 封、列出全部被推薦保母；刪「APP Push」）；新增 `TRUST_CIRCLE_INVITED`（SITTER、對象 = 邀請者、`REFERRAL`、可關閉、只對可投遞紀錄、每次再邀請都發） | PRD-010 §9.2 |
| PRD-014 | §4.4 C 表 N-47 → 正式事件表 | `ORDER_MEDIATED`（OWNER、SITTER、對象 = 另一方、`ORDER_AFFAIR`、可關閉、SD-ORDER） | PRD-020 §9.2 |
| PRD-014 | §4.4 事件表新增列 | ADMIN 人工設定訂閱（SITTER、平台、`ACCOUNT_AUTH`、不可、SD-BILLING） | PRD-012 D.6（本輪新增） |
| PRD-014 | §4.4「不通知」 | 「加入我的最愛」改「加入 / 移除保母清單（PRD-005 BR-14、PRD-019 BR-9）」；補不可投遞邀請、信任邀請接受 / 拒絕 / 撤回、移除夥伴、註銷連帶解除、被推薦保母（PRD-010 BR-13、BR-14、BR-23） | PRD-019 §9.2、PRD-010 §9.2 |
| PRD-014 | BR-18、EX-10、AC-3.7 | `REFERRAL` 類別顯示於偏好頁、API 可修改 | PRD-010 §9.2 |
| PRD-018 | BR-9（連動 BR-19）、§9.1 X-1 / X-2 | BR-9 補「保母清單卡片（PRD-019 BR-7）四種狀態回顯示名稱與頭像，已註銷除外」；X-1、X-2 標註已解除。**屬規格內容變更，退回 In Review** | PRD-019 §9.2、PRD-020 §9.2 |
| PRD-005 | §4.1 預約頁元素 | 新增 ♥ `public-booking-btn-favorite`（同步實作細節，不退回） | PRD-019 §9.2 |
| PRD-001 | 引言、§9「介面」、§9.1（PRD-010 / SD-SUPPLY 列、第 265 行）、G-6 | 轉介改用 `bookability`，不需獨立轉介黑名單過濾介面；內部信用指標由 PRD-020 改為 PRD-029 | PRD-010 §9.2、PRD-029 §9.1 |
| PRD-017 | §9.1 X-3 | 註記由 PRD-020 2026-12-24 改寫解除 | PRD-020 §9.2 |
| PRD-017 | §4.4 步驟 1 | 「於保母管理（PRD-020 入口）以 `sitterId` 查詢」改為「於保母管理清單（PRD-029）以 Email 搜尋」 | PRD-029（本輪新增，PRD-029 未列） |
| PRD-027 | §9「卡外依賴」、BR-3「黑名單過濾依 PRD-010」 | 註記 PRD-010 已改兩步驟、過濾改 `bookability`（同步說明，不退回；可選） | PRD-010 改寫結果 |
| SD-ORDER | §6.3 E29、§4.5、§6.5 | 頂層 `basis` 必填 1–500 字，`adjustment` 只留 `amount` | PRD-020 BR-9 |
| SD-ORDER | §6.3 E2、E27 | 新增 `mediation`（`outcome`、`mediatedAt`、`basis`、`adjustments[]`） | PRD-020 §4.6、BR-15 |
| SD-ORDER | §7.2 `ORDER_MEDIATED`、§9.1、§9.3 | 文案 / 類別；`/admin/tasks` 兩分頁、空狀態、ADMIN 預設頁；調解確認框；testid | PRD-020 BR-3、BR-7、BR-13 |
| SD-ORDER | §0 涵蓋 PRD、§1 AC 對應表 | 加 PRD-020 | PRD-020 CQ-11 |
| SD-ORDER | §2.4.2 `SitterBookabilityQuery` | 批次版（清單 50 筆、候選 50 位）由 SD-SUPPLY / SD-TRUST 提出 | PRD-019 §9.2、PRD-010 §9 效能 |
| SD-NOTIFY | §7.1 N-44、過渡事件、範本表 | 停用 `TRUST_CIRCLE_ACCEPTED`、`REFERRAL_RECEIVED`；`REFERRAL_RECOMMENDED`、`TRUST_CIRCLE_INVITED` 轉正式；`REFERRAL_RECOMMENDED` 參數改清單、1 則、`link = /owner/referrals/{referralId}`；`ORDER_MEDIATED` 範本；新增 ADMIN 訂閱設定範本 | PRD-010、PRD-020 §9.2；PRD-012 D.6（本輪新增） |
| SD-SUPPLY | 表頭「擁有的 Table」、§1 第 67–68 行、§2.5、§8.4 `FavoriteSitterService` / `ReferralService`、RR-2、CQ-7、第 114 行 | 列入保母清單表；收藏改 `bookability` + DN-1；轉介候選移 SD-TRUST、條件改 BR-11；「白名單（PRO 門禁）」改 ULTIMATE | PRD-019、PRD-010 §9.2 |
| SD-TRUST | 表頭第 7 行「涵蓋 PRD」、「擁有的 Table」 | 移除 PRD-020；加 PRD-010（信任邀請、轉介紀錄）、PRD-029（信用指標稽核） | PRD-010 §9.2、PRD-029 §9.1；第 7 行的 PRD-020 移除為本輪新增 |
| SD-TRUST | §1 範圍外表第 69–70 行、CQ-6、§8.5 M2 / M12、§9.1 第 816 行 | 改為 PRD-010 / PRD-029；`/admin/kyc` sitterId 查詢框由 `/admin/sitters` 取代；清單 / 調整 API、下限約束、稽核表、列鎖 | PRD-029 §9.1 |

### 4.2 其他文件

| 文件 | 位置 | 內容 | 來源 |
|------|------|------|------|
| 00-SD-PLAN | §0 SD-ORDER / SD-TRUST / SD-BILLING 列、第 19 行 | PRD-020 移至 SD-ORDER；SD-TRUST 改列 PRD-010、PRD-029；PRD-012 人工開通歸 SD-BILLING | PRD-020、PRD-029 |
| SD-GLOBAL-SPEC | 第 127 行「允許的例外」 | 刪除 `referral-candidates?ownerId=`、`CreateReferralRequest.ownerId` | PRD-010 |
| SD-FRONTEND-SPEC | 第 273 行、登入導向、路由表 | ADMIN 改 PWA `/admin/*`、桌機優先；ADMIN → `/admin/tasks`；新增 `/owner/sitters`、`/owner/referrals/:referralId`、`/admin/sitters`（`/admin/trust-scores` 轉址） | PRD-020、PRD-019、PRD-010、PRD-029 |
| PRD-012（Draft） | 方案表第 42 行；新增「需回寫的文件」 | 刪除信任圈分級；補 D-2 回寫 | PRD-010 BR-15；本輪 D-2 |
| PRD-015（Draft） | 備註 | 承接金流手續費揭露 | PRD-020 |
| PRD-000（Draft）/ SD-IDENTITY（未撰寫） | 註銷流程 | 呼叫 SD-TRUST 掛勾執行 PRD-010 BR-23（依 CQ-20 結果調整受邀者側處理） | PRD-010 |
| PRD-009、TS-009、TS-024、TS-JOURNEY-04 | 「依賴未重寫的 PRD-020」標記 | 核准後解除 | PRD-020 |
| TS-020、TS-019、TS-010、TS-029 | 全文 | 依新 AC 撰寫 / 重寫 | 四卡 |
| 程式註解 | `LegacyTrustScoreService`、`AdminTrustScoreController`、`AdminKycList` | 「PRD-020 主流程 E」改 PRD-029 | PRD-029 |

---

# 第 3 輪跨卡檢查：PRD-007 × PRD-020（2026-12-28）

> 範圍：PRD-007 §4.1 / BR-2 / AC-1.2（退款帳號提示依角色與 payment 狀態顯示）與 PRD-020 §4.6 第 3 點 / BR-19 / AC-3.7（調解結束的變更差額加註「（未執行）」）兩處修訂，彼此之間，以及與 baseline、PRD-009 / PRD-016 / PRD-023 / PRD-024 的一致性。來源是 TS-020 正式站驗收「另外發現」第 3、4 點（`.e2e-runs/20261228-0306/acceptance.md`）。單卡問題見 PRD-007 第 2 輪、PRD-020 第 4 輪。
> 結論：兩卡互不矛盾，與其他卡也不矛盾，沒有阻擋項。PRD-020 有 1 項重要（AC-3.7 缺「一般 `REJECTED` 有差額」的對照組），PRD-007 只有建議項。

## 1. 同一頁面：M1 協商頁（調解結束後）

協商頁的付款區塊只列該變更自己的 payment（`ModificationDetailPage.tsx:430` `filter`），所以 `ADMIN_ADJUSTMENT` 不會出現在協商頁，只出現在訂單頁。

| 元素 | 依據 | 調解前（`DISPUTED`，M1 `AWAITING_REFUND`，退款 `UNPAID`） | 調解後（M1 `REJECTED` + `ADMIN_MEDIATED`，退款 `VOID`） |
|------|------|------|------|
| 狀態 / 說明 | PRD-020 BR-19 | 一般 `AWAITING_REFUND` | 「平台調解結束」＋「已取消的行程維持取消，款項以平台調解結果為準」 |
| `modification-detail-diff` | PRD-020 BR-19、AC-3.7 | 「應退款 $ 500」 | 「應退款 $ 500（未執行）」 |
| 退款卡狀態 | PRD-007 §4.1 | 未付款 | 已作廢；若當時是 `SUBMITTED`，該 submission 也標「已作廢」（PRD-007 §4.3 第 1 點） |
| 退款帳號提示 | PRD-007 §4.1、AC-1.2 | 保母看到「退款帳號請與飼主自行聯繫」、飼主看到「請將退款帳號提供給保母」、ADMIN 無協商頁 | 兩方都不顯示（`VOID`） |

- 調解後，三個訊號（差額「未執行」、退款卡已作廢、提示消失）都指向「本變更流程沒有執行這筆差額」，同一頁沒有互相矛盾的文字。驗收第 3 點「飼主看到『請與飼主聯繫』」與第 4 點「差額與已作廢並列易誤讀」都已解決。
- **已匯出的情境**：保母已實際匯出、ADMIN 選「已匯出」並等額自動補登。協商頁仍是「（未執行）」加已作廢，但錢其實已經退了；真實結果只在訂單頁調解結果區塊，以「$ 500（已匯出退款補登）」呈現。這是使用者 2026-12-28 依 PRD-020 CQ-20 決定的取向，靠說明句「款項以平台調解結果為準」導向訂單頁，不列為問題。
- **訂單頁**（飼主 / 保母 / ADMIN）：M1 的 `VOID` 退款卡與「平台調整」`ADMIN_ADJUSTMENT` 卡都不顯示提示（PRD-007 AC-1.2）。驗收第 3 點的第二子項（平台調整卡套用同一句）已解決。訂單頁不顯示變更差額（PRD-020 CQ-21），兩卡在這一頁沒有交集。

## 2. 與其他卡、baseline 的一致性

| # | 對象 | 結果 |
|---|------|------|
| Y-1 | baseline §3.3 CQ-54、第 151 行 `purpose` 列舉 | 一致。提示只是文案，平台不存飼主帳號。`ADMIN_ADJUSTMENT` 是獨立的 `purpose`，已被「`purpose=MODIFICATION_REFUND`」排除（PRD-007 第 2 輪 #5） |
| Y-2 | baseline §3.4 狀態機 | 不新增狀態或轉移。「（未執行）」只看 `endedReason`；`endedReason` 等同「`AWAITING_*` → `REJECTED`」，而這條轉移只有 O15 / O17 會走（PRD-020 第 3 輪已驗） |
| Y-3 | PRD-016 §4.3（差額文案）、§4.6 第 96 行 | 格式沿用「應退款 $ X」。§4.6 已有 BR-19 註記；§4.3 的回寫列在 PRD-020 §9.2「選擇性」 |
| Y-4 | PRD-023 §4.1、T9 系統退款、AC-1.3 / AC-1.6 | 系統退款同為 `MODIFICATION_REFUND`，`UNPAID` 時照角色顯示提示，符合保母要退款的事實。PRD-023 AC-1.6（飼主拒絕報價）正好可當 PRD-020 AC-3.7 缺的對照組（PRD-020 第 4 輪 #1） |
| Y-5 | PRD-024 T1 / BR-3 / BR-14 | MS fixture（補款 `SUBMITTED` 超過 72h → O14）與 `SUBMITTED` 退款的匯出選擇沿用既有規則，不受影響 |
| Y-6 | PRD-009 §4.4 | 終態訂單頁的付款區塊與調解結果區塊不變；兩處修訂都沒有改 PRD-009 的畫面列，沒有衝突 |
| Y-7 | 可達性 | `MODIFICATION_REFUND` 的 `VOID` 只會經 O15 / O17 發生。所以 PRD-007 AC-1.2 的 `VOID` 情境在真實後端只能靠 TS-020（AR-15 / AR-18）走到，TS-007 用 mock 即可（PRD-007 第 2 輪 #3、PRD-020 第 4 輪 #5） |

## 3. 回寫清單（兩卡合併去重；只記錄，本次不修改）

| 文件 | 位置 | 內容 | 來源 |
|------|------|------|------|
| SD-ORDER | §6.3 E10 第 1638 行、§9.1 付款區塊文案、§1 AC 對應表 | 「REFUND 一律 null，畫面顯示『退款帳號請與飼主自行聯繫』」改為依 `purpose` / `status` / token 角色分流；建議補 testid `payment-refund-account-hint` | PRD-007 §4.1、第 2 輪 #2、#4 |
| SD-ORDER | CQ-58、§9.1 協商頁文案、§1 AC 對應表 | `modification-detail-diff` 的「（未執行）」由前端依 `endedReason` 判斷；AC 對應表加 PRD-020 AC-3.7 | PRD-020 §9.2 |
| SD-FRONTEND-SPEC | §6.4 | 差額文案的「（未執行）」補註 | PRD-020 §9.2 |
| 前端 | `PaymentSection.tsx:341–345`；`ModificationDetailPage.tsx` 差額 | 提示改依角色與狀態顯示；差額依 `endedReason` 加註 | 兩卡 |
| TS-007 | P-05 | 補 OWNER、ADMIN、`SUBMITTED`（仍顯示）、`VERIFIED` / `VOID` / `ADMIN_ADJUSTMENT`（不顯示）步驟 | PRD-007 第 2 輪 #4 |
| TS-023 / TS-JOURNEY-04 | SA-06 / J4-18 | 保母那句仍成立；可補飼主那句的正向斷言 | PRD-007 變更紀錄 |
| TS-020 | AR-15 / AR-18；AC-3.7 新步驟 | 差額「（未執行）」；退款卡內兩句提示的數量為 0；調解前不加註、MS「應補款 $ 500（未執行）」、`SETTLED` 對照組，另補一般 `REJECTED` 有差額的對照組 | PRD-020 §9.2、第 4 輪 #1、#5 |
| PRD-016 / PRD-023（選擇性） | §4.3 / §4.1 第 1 點 | 引用 PRD-020 BR-19 的「（未執行）」 | PRD-020 §9.2 |

---

# 第 4 輪跨卡檢查：PRD-007 × PRD-020 修正後（2026-12-28）

> 範圍：PRD-007 第 2 輪、PRD-020 第 4 輪修正後的版本。單卡問題見 PRD-007 第 3 輪、PRD-020 第 5 輪。
> 結論：第 3 輪的 Y-4（AC-3.7 缺一般 `REJECTED` 對照組）已解決。兩卡之間、與 baseline、PRD-016、PRD-023、PRD-024 都沒有新矛盾，沒有阻擋或重要項。

| # | 對象 | 結果 |
|---|------|------|
| Z-1 | PRD-007 §9.1 TS-020 列 vs PRD-020 §9.2 TS-020 列 | 要求相同（M1 `VOID` 退款卡不顯示提示），但一個用 testid `payment-refund-account-hint`、一個用文字斷言。建議 PRD-020 改用 testid 寫法（PRD-020 第 5 輪 #1） |
| Z-2 | PRD-007 §4.1「協商頁只列該變更的 payment」 | 出處標 PRD-023，但 PRD-023 與 SD-ORDER §9.1 都沒寫這條，只有實作這樣做。建議改出處並列入 SD-ORDER 回寫（PRD-007 第 3 輪 #1） |
| Z-3 | PRD-020 AC-3.7 對照組 (1) vs PRD-016 AC-1.3 / PRD-023 AC-1.6 | 一致。未同意的 `REJECTED` 的 E19 `diff` 是報價時的值（SD-ORDER 第 1703 行），金額卡會顯示，fixture 造得出來 |
| Z-4 | 調解前的 M1 協商頁（`DISPUTED`、退款 `UNPAID`） | PRD-007 §4.1 第 6 小點規定兩方仍顯示提示，PRD-020 AC-3.7 斷言差額不加註，兩者不衝突 |

---

# 第 5 輪跨卡檢查：PRD-009 服務期間、PRD-007 收款帳號快照（2027-01-01）

> 範圍：PRD-009 BR-27（第 2 輪審查）、PRD-007 BR-2 快照可見範圍（第 4 輪審查）對 baseline、PRD-020、PRD-023、PRD-024、PRD-026、PRD-027、SD-ORDER / SD-FULFILL / SD-FRONTEND-SPEC 與既有 TS。單卡問題見各自的審查紀錄。
> 結論：沒有阻擋項。有兩個重要落差：baseline §1.2 沒同步（AA-1），以及觸發修訂的那條路徑（調解作廢補款、協商頁）沒列進 PRD-007 的 AC 和回寫清單（AA-2）。其他都是回寫清單漏列。

| # | 對象 | 結果 |
|---|------|------|
| AA-1 | PRD-007 BR-2 vs BASELINE §1.2 第 41 行 | **重要**。baseline 寫「付款方可讀快照」，沒有狀態條件，也沒有收款方；PRD-007 改成當事人只在 `UNPAID` / `SUBMITTED` 可讀。baseline 要同步（PRD-007 第 4 輪 #2） |
| AA-2 | PRD-007 §4.1 / AC-1.1 vs PRD-020 調解作廢 `SUBMITTED` 補款（第 99、149、225 行）、TS-020 AR-24 / AR-25 | **重要**。規則只看狀態，所以邏輯上涵蓋，但本卡的 `VOID` 舉例、AC-1.1、§9.1 都沒提到調解作廢，也沒提到協商頁，而驗收第 3 點正是這條路徑（PRD-007 第 4 輪 #1） |
| AA-3 | PRD-007 BR-2 vs PRD-023 §3 第 40 行、PRD-024 §3 第 35 行 | 字面不一致（沒有狀態條件），已由 PRD-007 CQ-20 決定下次修訂時改引用。PRD-023 AC-1.2（補款 `UNPAID`）、PRD-024 AC-2.5（ADMIN）在新規則下都成立，沒有會失敗的 AC |
| AA-4 | PRD-007 BR-2 vs PRD-020 §3 第 36 行、§4.3 第 72 行、AC-1.4 | 一致：ADMIN 不論狀態都能讀快照（AC-1.4 是 INITIAL `VERIFIED`） |
| AA-5 | PRD-007 新規則 vs 既有 TS | TS-006 Q-26、TS-007 P-02 / P-03、TS-023 SA-03 / SA-04 / SA-06、TS-025 PA-07 / PA-22–24、TS-JOURNEY-02 J2-10 / J2-54、TS-JOURNEY-04 J4-09 / J4-16 / J4-18 在當事人視角都是 `UNPAID` / `SUBMITTED`；TS-007 PV-34 / PV-35 / PS-22、TS-024 PF-09 是 ADMIN。沒有 TS 步驟要改。mock `payment-dispute.spec.ts` 第 57–63 行 `VERIFIED` 帶快照，要看是否用在當事人頁（PRD-007 第 4 輪 #4） |
| AA-6 | PRD-009 BR-27 vs PRD-020 §4.3 第 72 行（ADMIN 訂單頁「服務期間」） | PRD-020 沒定義，規則和 testid `admin-order-service-period` 都在 PRD-009。不矛盾，但 PRD-020 要在下次修訂時改引用 BR-27（PRD-009 第 2 輪 #7） |
| AA-7 | PRD-009 BR-27 的 E4（保母訂單列表） | BR-27 說要同口徑，但 PRD-009 §3 排除 E4，其他卡也沒有 AC 涵蓋；§9.1 後端測試列漏了 E4（PRD-009 第 2 輪 #1） |
| AA-8 | PRD-009 BR-27 vs SD-FULFILL §2.3.1 第 162 行 / SD-ORDER §2.4.2 第 445 行 | 兩處都寫「無有效行程的訂單不在 Map 內，呼叫端 fallback」，要跟 BR-27 一起改；§9.1 只列了 SD-ORDER。另外 fallback 要讀 `order_items.source = 'BOOKING'`（SD-ORDER 的 table），不能規定放進 SD-FULFILL 的 `VisitQueryService`（PRD-009 第 2 輪 #2） |
| AA-9 | PRD-009 BR-27 vs PRD-023（變更取消 / 新增、補款逾時） | 一致：減少的行程在同意當下 `CANCELLED`，首日立刻改變；補款逾時時新增行程不會建，不影響首末。唯一要寫清楚的是「變更新增後又 O10 整筆取消」時 fallback 用 O1 日期（PRD-009 第 2 輪 #3） |
| AA-10 | PRD-009 BR-27 vs PRD-026 / PRD-027 / PRD-023 取消結果畫面 | 這幾張卡都沒定義服務期間，不衝突 |
| AA-11 | PRD-009 BR-27「—」vs SD-FRONTEND-SPEC §6.4.2 | 一致：前端保留「`firstServiceDate` 缺 →『—』」當作異常資料的處理；`lastServiceDate` 缺的分支以後 API 不會走到，PRD-009 §9.1 已經列了要補末句 |

---

# 第 6 輪跨卡檢查：第 5 輪修正後（2027-01-01）

> 範圍：PRD-009 第 3 輪、PRD-007 第 5 輪、BASELINE 第 4 輪審查的修正後版本（未 commit）。單卡問題見各自的審查紀錄。
> 結論：第 5 輪 AA-1 ~ AA-11 全部解決或維持一致，沒有新的矛盾，沒有阻擋或重要項。剩下的衝突都在 SD 和 TS，已列在兩卡 §9.1，要等兩卡與 baseline 核准後才回寫。

| # | 對象 | 結果 |
|---|------|------|
| AB-1 | AA-1：PRD-007 BR-2 vs BASELINE §1.2 | 已解決：baseline 第 41 行同步（付款方、收款方、限 `UNPAID` / `SUBMITTED`；ADMIN 不限），baseline 退回 In Review。建議 §7 補 CQ-86（baseline 第 4 輪 B4-S1） |
| AB-2 | AA-2：調解作廢補款 / 協商頁 | 已解決：PRD-007 §4.1、AC-1.1、§9.1 後端測試列與 TS-020 AR-24 / AR-25 列都有了 |
| AB-3 | 新 baseline §1.2 vs SD-ORDER E10 第 1639 行、第 84 行 AC 對應 | SD 仍是舊規則，已列在 PRD-007 §9.1 第 295–298 行。SD-ORDER 是 Approved，回寫時要退回 In Review |
| AB-4 | 新 baseline §1.2 vs SD-SUPPLY（收款帳號、`取得帳號以快照`）、SD-TRUST M11、SD-GLOBAL-SPEC log / 稽核遮蔽、SD-NOTIFY BR-10 | 不衝突：這些只管即時帳號、建立快照和遮蔽，沒有定義誰能讀快照 |
| AB-5 | 新 baseline §1.2 vs PRD-006、PRD-020、PRD-025 | 一致（PRD-006 只寫建立；PRD-020 / PRD-025 只寫 ADMIN 可讀；PRD-025 AC-1.4 是 `UNPAID`） |
| AB-6 | 新 baseline §1.2 vs PRD-023 §3 第 40 行、PRD-024 §3 第 35 行 | 字面仍只有「付款方」、沒有狀態條件；依 PRD-007 CQ-20 下次修訂時改引用，現有 AC 都成立，不阻擋 |
| AB-7 | AA-6 / AA-7 / AA-8 / AA-9：PRD-009 BR-27 | 已解決：E4 由 AC-3.6 驗；SD-FULFILL §2.3.1 列入 §9.1、fallback 由 SD-ORDER 處理；原預約 = BOOKING item、附反例；PRD-020 §4.3 下次修訂改引用 |
| AB-8 | PRD-009 §9.1 TS-007 P-07a（`O_ADJ`）vs TS-007 第 54 行 | 一致：`O_ADJ` 是 O17、行程皆未開始，原預約首末日可以從 BOOKING item 算出。PRD-009 AC-1.8 的 O17 真實案例掛在 TS-007 / TS-020，TS-009 追溯表要記一筆（PRD-009 第 3 輪 #2） |
| AB-9 | PRD-007 AC-2.6 新增 `DISPUTED` + `SUBMITTED` 補款子句 vs PRD-024 / TS-024 PD-07 | 一致：這個狀態組合 PRD-024 和 PRD-020 M-SUP 都造得出來，也都沒有反過來要求隱藏快照 |

