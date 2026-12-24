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
