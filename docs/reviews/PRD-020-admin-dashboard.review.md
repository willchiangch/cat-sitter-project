# 審查：PRD-020（第 1 輪，2026-12-24）

結論：需修正（過大）

> 受審：`docs/sa/fr/PRD-020-admin-dashboard.md`（Draft，2026-05-09 舊版，未依 baseline 改寫）。
> 對照：baseline §1.1（ADMIN 權限，CQ-8）、§1.2（ADMIN 可讀範圍，CQ-18 / CQ-84）、§2.2、§3.2 O15 / O16 / O17、§3.3、§4（已收淨額）、§7 CQ-18 / CQ-43 / CQ-48 / CQ-57；PRD-007（Approved）O16 與 ADMIN 待辦入口；PRD-009（Approved）CQ-14、BR-7、2026-11-22 刪除「調整最終金額 / 強制結案」；PRD-024（Approved）§4.5（本卡改寫時必須提供的行為）；PRD-017（Approved）BR-9、§9.1 X-3；PRD-018（Approved）BR-15、§9.1 X-2；PRD-001（Approved）§9.1（信用指標交本卡）；PRD-000 主流程 G（ADMIN 帳號）；PRD-014 N-47；SD-ORDER §2.3.4 E16 / E27 / E28 / E29、§9（`/admin/tasks`、`/admin/orders/:orderId`）；SD-TRUST CQ-6；SD-SUPPLY §9（`/admin/forbidden-keywords`）；SD-FRONTEND-SPEC 第 273 行；BR §5.7.1；NFR-003。
> AC 數：5（無子模組）。阻擋 6、重要 8、建議 3；新增 CQ 10。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 阻擋 | 整卡（大小） | 本卡實際有 6 個以上子流程：ADMIN 後台殼層與登入、KYC 審核、訂閱人工開通 / 展期、帳號狀態（警告 / 停權 / 註銷 / 凍結訂閱）、爭議調解（O15 / O17）與 O16 作廢入口、敏感詞、內部信用指標。補齊後每個子模組都會到 5~8 條 AC，超過「子模組 > 3 個就拆卡」。且子流程分屬不同模組：調解屬 SD-ORDER 端點（00-SD-PLAN §0 使用者 2026-11-22 核准）、訂閱屬 SD-BILLING（PRD-012）、敏感詞屬 SD-SUPPLY（PRD-018 BR-15）、KYC / 停權 / 信用分數屬 SD-TRUST，違反 doc-conventions「子流程分屬不同模組時拆 PRD」 | 拆卡（CQ-1）：PRD-020 只留「ADMIN 後台殼層 + 待辦清單 + 訂單唯讀頁 + O16 作廢 + O15 / O17 調解畫面」（呼叫 SD-ORDER E16 / E27 / E28 / E29）；訂閱人工開通併入 PRD-012 或新卡；信用指標新卡（SD-TRUST）或刪除；KYC、停權、敏感詞只列入口連結並引用 PRD-017 / PRD-018，不再寫規則 |
| 2 | 阻擋 | 主流程 C.3「金額調整區」、例外處理「退款金額不得大於原訂單總額」、AC-3 | 與 baseline CQ-18 / O15 衝突：調解**不改 `total_amount`**，只能登記一筆 `ADMIN_ADJUSTMENT` 退款，上限是**已收淨額**（不是訂單總額）。PRD-009 已於 2026-11-22 依 CQ-18 刪除同樣的「調整最終訂單金額」段落 | 刪除「手動調整最終應付金額」；改為「可登記一筆 `ADMIN_ADJUSTMENT` 退款（1 ≤ 金額 ≤ 已收淨額，整數 TWD，附依據）」；超過 → 錯誤碼依 SD-ORDER E29 |
| 3 | 阻擋 | 主流程 C.3「強制結案區：執行後系統轉為 `COMPLETED`」 | 與 baseline O15 / O17、CQ-57 衝突：終態由系統依行程判斷，有 `DONE` / `CLOSED_BY_SYSTEM` 行程 → `COMPLETED`，否則 → `CANCELLED`（`cancelledBy=ADMIN`）；前置條件是無 `IN_PROGRESS` 行程（否則 409 `VISITS_NOT_FINISHED`，PRD-008 EX-12）；同交易取消剩餘 `PENDING` 行程、未結束 payment → `VOID`、變更 → `REJECTED` | 依範本 §5 寫狀態轉移表：O15 / O17 觸發者 ADMIN、前置條件、附帶動作、不符時錯誤碼（`ORDER_STATE_CONFLICT`（非 `DISPUTED`）、`VISITS_NOT_FINISHED`）；引用 baseline，不重新定義 |
| 4 | 阻擋 | 主流程 C（缺） | 漏了 Approved 卡委託本卡的行為：PRD-024 §4.5（調解時 `SUBMITTED` 退款必選「已匯出 / 未匯出」，缺 → 400 `VALIDATION_FAILED`，已匯出自動建 `ADMIN_ADJUSTMENT`；`SUBMITTED` 補款 `VOID` 不登記金額並通知雙方；待辦 `RESOLVED`）；PRD-007 O16 作廢入口（ADMIN 只能作廢、不能代為確認收款，CQ-43）；ADMIN 待辦清單（SD-ORDER E28，`/admin/tasks`）；ADMIN 訂單唯讀頁可讀範圍（`DISPUTED` 或曾有任何待辦，其他 → 403 `FORBIDDEN`，CQ-84）；PRD-009 CQ-14 交給本卡的「調解結果區塊」（結果、`ADMIN_ADJUSTMENT` 金額與依據）與 O17 取消結果畫面。TS-009 / TS-024 / TS-JOURNEY-04 都標記「依賴未重寫的 PRD-020」 | 新子模組「訂單待辦與調解」逐條承接上列行為與 testid（`admin-task-item-{taskId}`、`btn-admin-void` 等沿用 SD-ORDER §9.3），AC 對應 PRD-024 AC-2.3 / 2.4、PRD-007 O16 |
| 5 | 阻擋 | 主流程 C.4「API 退刷」、AC-3「線上支付的爭議訂單刷退」 | 線上付款（PRD-015 / SD-BILLING）延後未實作，`method=ONLINE` 不存在；baseline §3.3 調解退款一律 `method=ADMIN_ADJUSTMENT`（登記，不實際撥款）。AC-3 目前無法驗收 | 移除線上退刷（CQ-5），AC-3 改為線下：Given `DISPUTED`、已收淨額 1500、有 `DONE` 行程，When ADMIN 登記退款 500 並結案，Then 訂單 `COMPLETED`、新增 `ADMIN_ADJUSTMENT` `VERIFIED` 500、已收淨額 1000、`total_amount` 不變 |
| 6 | 阻擋 | 主流程 B.3、E.4 | 與 Approved 卡已定案的內容衝突：(a)「停權凍結訂閱倒數 / 復權延長有效期」— PRD-017 X-3 使用者 2026-12-06 決定「本次不做，另行決定」；(b) E.4「撤銷認證（PRD-017）」— PRD-017 BR-9 不提供撤銷認證；(c) E.4「強制隱藏（PRD-018）」— PRD-018 X-2 本次不做；(d) D「新增、編輯、刪除敏感詞」— PRD-018 BR-15 不提供修改（刪除後新增），規則與 API 歸 PRD-018，本卡只留入口 | (a) 列 CQ-2；(b)(c) 刪除；(d) 改為「敏感詞庫管理入口，規則見 PRD-018 BR-15」，刪除 AC-4（已由 PRD-018 AC 覆蓋） |
| 7 | 重要 | 主流程 B.3「警告、註銷」「註銷自動計算剩餘天數退款工單」 | 無出處：「警告」沒有任何效果定義；ADMIN 註銷他人帳號不在 PRD-000（只有本人註銷）；訂閱目前只由 ADMIN 手動開通、平台沒有收過訂閱費（PRD-012 現行實作），「剩餘天數退款」沒有可退的款項；也沒有「退款工單」實體 | 列 CQ-3（建議不做） |
| 8 | 重要 | 主流程 B.1、AC-1 | KYC 審核已由 PRD-017（Approved）完整定義（清單、核准、退件、分頁、併發、通知），本卡 AC-1 重複且較弱（「即時生效」不可觀察） | 刪除 AC-1；入口「實名認證審核」連到 PRD-017 §4 畫面；保母管理入口依 SD-TRUST CQ-6 由 sitterId 改為 Email 搜尋 / 保母清單時寫在此 |
| 9 | 重要 | 主流程 B.2、AC-2 | 人工開通 / 展期規則未定：可設定的等級（FREE / BASIC / PRO / ULTIMATE）、到期日單位與時區（baseline §2.2「到期日隔天 00:00 Asia/Taipei」）、可否設過去日期、FREE 是否帶到期日、原因必填與長度、降級後名單與方案的效果（PRD-001 BR-17、PRD-005 BR-6）、併發；AC-2「無縫」「確實記錄」不可觀察。現有端點 `POST /api/admin/subscriptions/{sitterId}`（`ADMIN_SUBSCRIPTION_SET` 稽核）已上線，PRD 應承接其契約 | 列 CQ-7；拆卡後歸 PRD-012 / SD-BILLING；AC 寫 200、回應 `tier` / `expiresAt`、稽核列欄位 |
| 10 | 重要 | 主流程 E | 內部信用指標：baseline §1.1 列 ADMIN 有「信用分數」權限（CQ-8），PRD-001 §9.1 把欄位交本卡定義，但數值（初始 100、門檻 60）、範圍上下限、單次增減限制、原因必填、併發（兩位 ADMIN 同時調整）、`profiles.trust_score` 歸屬（SD-TRUST M12）都沒有出處或沒寫；「獎懲範例」不是規則 | 列 CQ-6；若保留，寫成可驗證規則（整數、增減非 0、原因 1–200 字、低於門檻只標示「高風險」不觸發任何自動動作） |
| 11 | 重要 | 主流程 C.3「憑證存檔區：上傳協商結論憑證」 | 無出處；上傳要處理檔案格式、大小、私有 bucket、簽名網址（NFR-003 SEC-FILE）、外部 I/O 不得在訂單鎖內（baseline §3.6），範圍不小 | 列 CQ-4（建議不做上傳，改文字依據） |
| 12 | 重要 | 角色與權限（缺）、資料規則「存取限制」 | 沒有權限表：OWNER / SITTER 呼叫 `/api/admin/*` → 403 `ROLE_MISMATCH`、匿名 → 401；列表分頁（比照 PRD-017 預設 20、上限 100）；空狀態文案（SD-ORDER §9「目前沒有待辦」待本卡定）。「Admin 實體」與 PRD-000 主流程 G / NFR-003 不符：ADMIN 是 `users` 中的獨立無密碼帳號、只能 WebAuthn 登入，不另建實體 | 補 §3 權限表與分頁；影響範圍改為「沿用 PRD-000 ADMIN 帳號」 |
| 13 | 重要 | 影響範圍「System Audit Log」「AUDIT_LOG」 | 新建全域稽核實體與現況各模組稽核（`order_logs`、`kyc_audit_logs`、敏感詞稽核、`user_action_log`）重疊；NFR-003 SEC-AUDIT 要求與主操作同交易、append-only，各模組已各自實作 | 改為「各操作依所屬模組的稽核寫入（引用 baseline §3.6、PRD-017、PRD-018 BR-16）」，本卡不新建實體 |
| 14 | 重要 | 通知（缺） | 調解結案通知 N-47 `ORDER_MEDIATED`（SD-ORDER 已實作、範本 `TRANSITIONAL`，等本卡定文案與類別）、O16 作廢通知（baseline §3.6 不可關閉）未寫 | 列 CQ-10；§9 通知列寫事件 → 收件者 → 管道 |
| 15 | 建議 | 資料規則「免除折扣碼系統」 | 與 BR §5.7.1「折扣碼可由後台設定」相反；PRD-012（Draft）也這麼寫，但找不到使用者決定紀錄 | 列 CQ-8 確認 |
| 16 | 建議 | 影響範圍「前端頁面：獨立 SPA 或 Retool」 | 與現況不符：SD-ORDER / SD-SUPPLY / SD-TRUST 已在 PWA 內定義 `/admin/tasks`、`/admin/orders/:orderId`、`/admin/forbidden-keywords`、`/admin/kyc`；SD-FRONTEND-SPEC 第 273 行又寫 Admin 延後到 Phase 6 | 列 CQ-9 |
| 17 | 建議 | 備註「金流手續費揭露」 | 屬 PRD-015（線上支付），與 ADMIN 後台無關 | 移到 PRD-015 |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-1 | 本卡怎麼拆？ | PRD-020 只留「ADMIN 後台殼層、待辦清單（E28）、訂單唯讀頁（E27）、O16 作廢、O15 / O17 調解畫面（E29）」，歸 SD-ORDER 畫面範圍（00-SD-PLAN 改列）；訂閱人工開通 / 展期併入 PRD-012 改寫（SD-BILLING）；內部信用指標另開新卡（SD-TRUST）；KYC、停權、敏感詞只列入口並引用 PRD-017 / PRD-018 |
| CQ-2 | 停權期間凍結訂閱倒數、復權後延長有效期要不要做？（PRD-017 X-3 已決定「本次不做，另行決定」） | 本次不做；停權不動訂閱（維持 PRD-017 現行） |
| CQ-3 | ADMIN 的「警告」與「註銷他人帳號（含剩餘訂閱天數退款工單）」要不要做？ | 都不做：警告無效果定義；註銷只有本人依 PRD-000；訂閱未收費，無退款可算 |
| CQ-4 | 調解時要不要上傳「協商結論憑證」？ | 不做上傳；調解請求帶文字依據（1–500 字，必填），寫入 `order_logs` 並顯示在調解結果區塊 |
| CQ-5 | 線上退刷（API 退刷）是否在本卡範圍？ | 不在；線上付款上線（PRD-015 / SD-BILLING）時再定。調解退款一律 `ADMIN_ADJUSTMENT` 登記 |
| CQ-6 | 內部信用指標要不要保留？規則為何？ | 保留但拆卡；整數，初始 100，下限 0、無上限；每次增減為非 0 整數、原因必填 1–200 字；低於 60 在 ADMIN 保母清單標「高風險」，不觸發任何自動動作（不強制隱藏、不撤銷認證）；飼主與保母不可見；異動寫稽核 |
| CQ-7 | 人工開通 / 展期的規則 | 等級四選一；PRO / BASIC / ULTIMATE 必帶到期日（Asia/Taipei 日期，須 ≥ 今天，到期日隔天 00:00 失效，baseline §2.2）；FREE 不帶到期日；原因必填 1–200 字；立即生效（方案即時查詢）；寫 `ADMIN_SUBSCRIPTION_SET` 稽核（操作者、前後值、原因） |
| CQ-8 | 是否確認 MVP 不做折扣碼？（BR §5.7.1 有寫） | 確認不做；推廣與補償一律由 ADMIN 人工展期 |
| CQ-9 | ADMIN 後台的前端形式 | 沿用 PWA 內 `/admin/*` 路由（已有 E2E 與 testid），不用 Retool；桌機優先、不要求手機版；SD-FRONTEND-SPEC 第 273 行同步更正 |
| CQ-10 | 調解結案通知 `ORDER_MEDIATED` 的對象、類別與文案 | 通知雙方；類別 `ORDER_AFFAIR`（可關閉）；文案「平台已完成此訂單的調解，結果：{已結案 / 已取消}」；O15 / O17 作廢 `SUBMITTED` 補款的通知依 baseline §3.6 不可關閉 |

---

# 審查：PRD-020（第 2 輪，2026-12-24）

結論：可核准

> 受審：`docs/sa/fr/PRD-020-admin-dashboard.md`（In Review，HEAD 13431f9；拆卡後歸 SD-ORDER）。3 子模組，AC 8 + 8 + 5 = 21；BR 18；CQ-1~14 皆已決（使用者 2026-12-24，視為出處，不重開）。
> 對照：baseline §1.2（CQ-18、CQ-84）、§3.2 O15 / O16 / O17、CQ-57、§3.3、§3.6、§3.7、§4；PRD-007（Approved）BR-8、BR-16、BR-24~26、EX-25~27、AC-3.6；PRD-024（Approved）§4.5、T2、BR-14、BR-15；PRD-009（Approved）§4.4、CQ-14；PRD-014（Approved）N-14、N-28、N-47、CQ-16；PRD-017（Approved）§4.4；SD-ORDER O15 / O17（第 481–482 行）、E29 錯誤順序（第 1723 行）、`cancel_reason_code=ADMIN_MEDIATED`（第 1535 行）、`INVALID_ADJUSTMENT_AMOUNT`（第 1868 行）。
> 阻擋 0、重要 0、建議 3；新增 CQ 0。

## 第 1 輪問題處理狀態

| 第 1 輪 # | 嚴重度 | 狀態 | 依據 |
|----------|--------|------|------|
| 1 | 阻擋 | 已解決 | 拆卡：訂閱開通 → PRD-012 主流程 D；信用指標 → PRD-029；KYC / 停權 / 敏感詞只留入口（§4.1、BR-18）；歸屬 SD-ORDER |
| 2 | 阻擋 | 已解決 | BR-8：不改 `total_amount`，`ADMIN_ADJUSTMENT` ≤ 已收淨額 − 本次自動補登（與 SD-ORDER 第 905 行一致）；AC-2.3 `maxAmount=1000` |
| 3 | 阻擋 | 已解決 | §5 T2 / T3：終態由行程判斷、`IN_PROGRESS` → 409 `VISITS_NOT_FINISHED`；AC-2.1、2.2、2.4 |
| 4 | 阻擋 | 已解決 | §4.5 承接 PRD-024 BR-14 / BR-15（已匯出 / 未匯出、補款 `VOID`、待辦 `RESOLVED`）；§4.2 / §4.3 待辦與唯讀範圍；§4.6 調解結果區塊（PRD-009 CQ-14） |
| 5 | 阻擋 | 已解決 | BR-12 只用 `ADMIN_ADJUSTMENT`；AC-2.1 改線下登記 |
| 6 | 阻擋 | 已解決 | BR-18：不做凍結訂閱、撤銷認證、強制隱藏；敏感詞只留入口 |
| 7~17 | 重要 / 建議 | 已解決 | BR-18（警告 / 註銷不做）；KYC AC 刪除；CQ-7 移 PRD-012；CQ-6 移 PRD-029；BR-9 文字依據；§3 權限表與分頁；不建全域稽核；BR-13 / BR-14 通知；CQ-8、CQ-9；手續費揭露移 PRD-015 |

## 本輪檢查結果

- **狀態機**：T1（O16）錯誤碼取鎖前 403 / 鎖後 409 與 PRD-007 BR-16、EX-25、EX-27 一致；T2 / T3 與 baseline O15 / O17、SD-ORDER 第 481–482 行一致；附帶轉移 T4~T8 對應 PRD-024 T2~T4。
- **權限**：OWNER / SITTER → 403 `ROLE_MISMATCH`（含帶本人訂單 id，AC-1.2）；ADMIN 唯讀範圍與寫入不擴大（BR-4、AC-1.5）。
- **跨角色競爭**：保母確認 vs ADMIN 作廢（AC-1.7）、保母開始行程 vs 調解（AC-2.8）、兩位 ADMIN 調解（AC-2.6）。
- **通知**：`ORDER_MEDIATED` 可關閉、N-28 / N-14 不可關閉，與 baseline §3.6、PRD-014 一致；PRD-014 N-47 回寫已列 §9.2。
- **出處**：新增規則皆有使用者決定或 Approved 卡出處。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §3 第 37–38 行；EX-3 第 155 行 | EX-3 只寫「讀取」不在範圍的訂單 → 403；E16 / E29 對範圍外訂單也是 403 `FORBIDDEN`（SD-ORDER E29 G5，第 1723 行），本卡未寫 | EX-3 改為「讀取或對範圍外訂單呼叫 E16 / E29」 |
| 2 | 建議 | EX-10 第 162 行 | 括號「鎖後出現新的 `SUBMITTED` 退款未涵蓋」在 `DISPUTED` 凍結下不會發生（baseline CQ-48：爭議期間 payment 使用者操作一律 409）；且 SD-ORDER 在取鎖前（G6）就驗 `refundDecisions` | 刪除該括號，避免 TS 寫出無法構造的情境 |
| 3 | 建議 | AC-1.7 第 187 行 | 兩位 ADMIN 同時作廢同一筆（O16）未覆蓋；預期後到者 403 `FORBIDDEN`（待辦已關閉，取鎖前）或 409 `PAYMENT_STATE_CONFLICT`（已通過授權） | 在 AC-1.7 補一句，或由 TS-020 依 PRD-007 EX-25 / EX-27 補步驟 |

## 待使用者回答

無。

# 審查：PRD-020（第 3 輪，2026-12-27）

結論：可核准

> 受審範圍：2026-12-27 修訂（未 commit）——§4.5 第 3 點、§4.6 第 3 點、BR-19、AC-3.6、§9 API / 畫面列、§9.2 新增 4 列、CQ-15~18、變更紀錄 2026-12-27 列；00-PRD-PLAN 第 88 行。其他 AC 不重審。
> AC 數：8 / 8 / 6 = 22（子模組 3 由 5 增為 6，≤ 8）。阻擋 0、重要 0、建議 6；新增 CQ 0。
> 對照：baseline §3.4 狀態圖（第 185–210 行）、可發起時機（第 215 行）、CQ-32（第 220 行）；`.e2e-runs/20261227-1753/acceptance.md`「另外發現」第 1 點；PRD-016 §4.6（第 96 行）、AC-1.5、AC-2.6、§9 testid（第 246 行）；PRD-023 AC-1.6；PRD-024 §4.5、T2、BR-6、AC-2.3、AC-2.4；PRD-009 BR-4；SD-ORDER E18 / E19 授權（第 366–367、1518–1519 行，已含 ADMIN）、§3.5 `AdminOrderAccessPolicy`（第 656 行，E18 / E19 已在 ADMIN 讀取範圍）、§9.1 `/orders/:orderId/modifications/:modificationId`、變更歷史、`/admin/orders/:orderId` 列（第 2235–2240 行）；SD-FRONTEND-SPEC 第 333 行；TS-016 MQ-18、TS-023 SA-11、TS-024 PF-04 / PF-08、TS-JOURNEY-04 J4-32 / J4-33。

## 本輪檢查結果

- **出處**：BR-19、§4.6 第 3 點對應 acceptance.md「另外發現」第 1 點（建議文案「平台調解結束」與 `endedReason=ADMIN_MEDIATED` 皆來自該條）＋使用者決定 2026-12-27；CQ-16、CQ-17 標已決並寫回 §4.6 第 3 點與 BR-19；CQ-15、CQ-18 屬實作層（testid、序列化），交 SD 合理，非自創需求。
- **狀態機**：不新增狀態，`REJECTED` 維持（baseline §3.4）。衍生條件「`REJECTED` 且曾進入 `AWAITING_*`」與「經 O15 / O17 結束」等價：baseline 狀態圖中 `AWAITING_SUPPLEMENT` / `AWAITING_REFUND` → `REJECTED` 只有「ADMIN 調解」一條（第 204–205 行），`REQUESTED` / `QUOTED` → `REJECTED` 為 PRD-016 T4 / PRD-023 T4；且 `DISPUTED` 只能由 O13（無未結束變更）或 O14（變更已 `AWAITING_*`）進入，調解時未結束的變更必為 `AWAITING_*`。系統建立的 `AWAITING_REFUND`（第 190 行）被調解同樣落入條件，行為一致。
- **AC-3.6 前提可造**：M0 = 飼主發起 `REQUESTED` → 保母拒絕（PRD-016 AC-2.6）→ `REJECTED`；之後依 PRD-016 AC-1.5（前一筆 `REJECTED` 且仍有 `PENDING` 行程 → 201）可再發起 M1 減少 V3 → 飼主同意 → `AWAITING_REFUND`（V3 同意時即 `CANCELLED`，baseline CQ-32）→ O14 → O15。正式站可用既有 API 串出，不需新增測試掛鉤。
- **ADMIN 可見範圍**：調解後訂單 `COMPLETED` / `CANCELLED`，但曾有待辦（`RESOLVED`）→ 在 BR-4 唯讀範圍內；E18、E19 本來就允許 ADMIN 並走 `AdminOrderAccessPolicy`（SD-ORDER 第 656、1518–1519 行），CQ-16「E19 對 ADMIN token 回 `endedReason`」不需新增授權；E27 `modifications[]` 同 E18，含 M0 與 M1。ADMIN 頁變更歷史列沿用 `modification-history-item-{id}`（SD-ORDER 第 2240 行），現況為不可點的 `div`（`AdminOrderPage.tsx` 第 342–346 行），與「不新增 ADMIN 詳情頁」一致。
- **跨卡**：PRD-024 T2 / BR-6 / AC-2.3 / AC-2.4 只斷言 `REJECTED` 與結束時間，不斷言畫面文字，無矛盾；PRD-009 BR-4 `REJECTED` 不推遲 `completion_basis_at`，衍生欄位不影響；PRD-016 AC-2.6、PRD-023 AC-1.6（一般 `REJECTED` 顯示「已拒絕」，TS-016 MQ-18、TS-023 SA-11 斷言 `modification-detail-status`=「已拒絕」）不受影響，AC-3.6 的 M0 對照組正好守住這兩條。
- **SD-FRONTEND-SPEC 衝突**：第 333 行 `REJECTED` 已拒絕 → §9.2 已列回寫（衍生顯示、非新狀態碼），位置與行號正確。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §9.2 回寫表 | 變更歷史列（`modification-history-item-{id}`）與協商頁唯讀結果的擁有者是 PRD-016（§4.6 第 96 行「終態唯讀結果：狀態、結束時間、金額、原因」、§9 第 246 行 testid），本次改了它們的 `REJECTED` 呈現但 §9.2 沒列 PRD-016；PRD-024 §4.5 O15 / O17 列也未指向 BR-19。不矛盾，但讀 PRD-016 的人看不到例外 | §9.2 加一列：PRD-016 §4.6 / §9 補註「調解結束的 `REJECTED` 顯示依 PRD-020 BR-19」；PRD-024 §4.5 O15 / O17 列附帶引用 BR-19。TS-JOURNEY-04 第 49 行寫「文案變動時同步修訂本 TS」，可一併列為選擇性回寫（J4-32 / J4-33 可加斷 `endedReason`，非必要） |
| 2 | 建議 | AC-3.6「不使用紅字拒絕樣式」 | 樣式本身不可觀察（沒有 testid / 屬性），斷言方式依賴 CQ-15 的 SD 決定；TS 撰寫時若 SD 尚未定，容易寫成截圖目測 | AC 改為「不使用 `REJECTED` 的拒絕樣式（斷言方式依 SD-ORDER §9.1，CQ-15）」，並在 CQ-15 註明 TS 前必須定案。現行前端 `StatusChip` 已帶 `status` 屬性，SD 可直接定為 `data-ended-reason` 或 `data-tone` |
| 3 | 建議 | AC-3.6 末句 O17 | 「其被結束的變更同樣回 `endedReason=ADMIN_MEDIATED` 並顯示…」沒寫哪個端點、哪個畫面，TS 只能自行選 | 改為「E19（OWNER token）回 `endedReason=ADMIN_MEDIATED`；飼主 `modification-history-item-{M}` 顯示「平台調解結束」與說明」 |
| 4 | 建議 | AC-3.6 Given | 「AC-2.1 的 O15 訂單，且…另有一筆 M0」等於改寫 AC-2.1 的前提；AC-2.1、AC-3.3、AC-3.5、AC-1.8 都引用「AC-2.1 的訂單」，TS 若共用同一 fixture，E18 / E27 變更筆數與 `order_logs` 計數會受影響 | 改為「與 AC-2.1 同條件的另一筆 O15 訂單，且在 M1 之前另有 M0…」 |
| 5 | 建議 | §4.6 第 3 點第 3 小點；AC-3.6 | 只寫「ADMIN 只在訂單唯讀頁的變更歷史列看到」，沒寫 ADMIN 列是否可點。現況不可點，但沒有規格保護；若日後改用共用 `OrderSections`（`Link` 到協商頁），ADMIN 會被 `RequireRole` 彈回 `/admin/tasks` | §4.6 第 3 點補「ADMIN 的變更歷史列不連到協商頁」；AC-3.6 ADMIN 段補一句「`modification-history-item-{M1}` 不是連結（點擊不導頁）」 |
| 6 | 建議 | 00-PRD-PLAN 第 88 行 | 歷程漏了 2026-12-26「Approved → In Review（AC-2.1 前提 O14、AC-2.2 金額、Email 狀態、size 50）→ 同日再核准」，直接從「2026-12-25 重新核准」跳到 2026-12-27 | 補「2026-12-26 依 TS-020 Q-2 / Q-3 / Q-9 修訂退回 In Review，同日重新核准」 |

## 待使用者回答

無（CQ-15、CQ-18 交 SD-ORDER，不需使用者決定）。

---

# 審查：PRD-020（第 4 輪，2026-12-28）

結論：需修正

> 受審範圍：2026-12-28 修訂（未 commit）：§4.6 第 3 點新增的「（未執行）」小點、BR-19 擴充、新增 AC-3.7、§9 畫面列、§9.2 新增 4 列（SD-ORDER CQ-58 / §9.1、SD-FRONTEND-SPEC §6.4、TS-020、PRD-016 / PRD-023 選擇性）、CQ-19~21（已決）、變更紀錄 2026-12-28 列、00-PRD-PLAN 第 88 行。其他 AC 不重審。
> AC 數：8 / 8 / 7 = 23（子模組 3 由 6 增為 7，仍 ≤ 8）。阻擋 0、重要 1、建議 4；新增 CQ 0。
> 對照：`.e2e-runs/20261228-0306/acceptance.md`「另外發現」第 4 點、AR-15 / AR-18 / AR-21；PRD-016 §4.3（第 74 行差額文案）、§4.6（第 96 行終態唯讀結果含金額）、§9 testid `modification-detail-diff`（第 243 行）；PRD-023 AC-1.3、AC-1.6；PRD-024 T1、BR-3；SD-ORDER E19 `netPaid` / `diff`「同意後為 `agreed_*`」（第 1703 行）、E23 寫 `agreed_net_paid` / `agreed_diff`（第 612 行）；`ModificationDetailPage.tsx` 第 425–430 行。

## 本輪檢查結果

- **出處**：「（未執行）」來自使用者 2026-12-28「差額加註『未執行』（建議）」。不加註「無差額」、不依匯出分流、只用在協商頁這三點，是 CQ-19~21 依建議定案。沒有自創需求。
- **數字不變的依據**：E19 的 `netPaid` / `diff` 在同意後就是 `agreed_*`（SD-ORDER 第 1703 行），調解不改，所以 AC-3.7「`newTotalAmount`、`netPaid`、`diff`（−500）與調解前相同」成立。AC-3.6 依 AC-2.1 的步驟登記 `ADMIN_ADJUSTMENT` 500 後，訂單實際已收淨額變成 1000，但協商頁仍顯示 1500。這與 §4.6「數字保留供查核」一致，是刻意設計，不是矛盾。
- **CQ-19 前提**：差額 0 時，飼主同意就直接 `SETTLED`（SD-ORDER 第 612 行），不會進 `AWAITING_*`。所以 `endedReason=ADMIN_MEDIATED` 的變更差額一定不為 0，「無差額不加註」實務上不會發生。
- **AC-3.7 的 fixture 都造得出來**：
  - M1 調解前：AC-3.6 的訂單進入 `DISPUTED` 後，M1 還是 `AWAITING_REFUND`。
  - MS：PRD-024 T1 / BR-3（`AWAITING_SUPPLEMENT`、補款 `SUBMITTED` 超過 72h → O14），TS-020 AR-21 已在正式站造出（純新增、補款 500 `VOID`）。
  - `SETTLED` 對照組：PRD-023 退款流程即可造。
- **跨卡（同頁）**：見 `_prd-cross-check.md` 第 3 輪。M1 協商頁的「（未執行）」、`VOID` 退款卡、PRD-007 的退款提示三者不矛盾。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 重要 | AC-3.7 對照組 | 現有兩個對照組（調解前 `AWAITING_REFUND`、`SETTLED`）都不是 `REJECTED`。AC-3.6 的 M0 停在 `REQUESTED` 就被保母拒絕，沒有報價，E19 金額為空，協商頁沒有差額可比。所以如果實作寫成 `status === 'REJECTED'` 就加註（而不是看 `endedReason`），AC-3.7 會全部通過，但一般拒絕的報價會錯誤顯示「（未執行）」。BR-19「一般 `REJECTED` 的差額文字不變」目前沒有 AC 守住 | AC-3.7 對照組補一句：Given 保母發起、已報價、差額 −500 的變更，飼主拒絕（PRD-016 AC-1.3 → PRD-023 AC-1.6，`REJECTED`，沒有 `endedReason`），When 飼主開啟協商頁，Then `modification-detail-diff` 顯示「應退款 $ 500」，不含「（未執行）」。依據：PRD-016 §4.6 第 96 行，終態唯讀結果含金額。這個 fixture 請用另一張訂單，避免動到 AC-3.6 的 E18 筆數（AR-12 斷言恰 2 筆）。子模組 3 仍是 7 條 |
| 2 | 建議 | AC-3.7 MS 句 | 只驗飼主，沒驗保母；M1 句則兩方都驗。§4.6 規則是兩方都要顯示 | 改成「飼主與保母分別開啟 MS 協商頁」（TS 可放在同一步） |
| 3 | 建議 | AC-3.7「新總額『$ 1,000』、已收淨額『$ 1,500』」 | 只有差額有 testid（`modification-detail-diff`），新總額與已收淨額沒有 testid，也沒寫在不在同一張卡內，TS 只能比對整張卡的文字 | 寫明「金額卡內」；或在 §9.2 SD-ORDER 那列請 SD 補 `modification-detail-new-total` / `modification-detail-net-paid`（若已存在就引用） |
| 4 | 建議 | AC-3.7 `SETTLED` 對照組 | 沒指定是哪張訂單。如果 TS 圖方便，在 AC-3.6 訂單上加一筆 `SETTLED` 變更，AR-12「E18 恰 2 筆 [M1, M0]」會壞 | 補「（另一張訂單，不加入 AC-3.6 訂單）」，比照第 3 輪 #4 的處理 |
| 5 | 建議 | §9.2 TS-020 列 | AR-15 / AR-18 的 M1 協商頁同時會出現 `VOID` 退款卡，這是 PRD-007 AC-1.2「`VOID` 不顯示退款帳號提示」在真實後端唯一走得到的地方（見 PRD-007 第 2 輪 #3） | TS-020 列補：AR-15 / AR-18 斷言退款卡 `payment-block-{退款 id}` 內兩句退款帳號提示的數量都是 0（出處 PRD-007 AC-1.2） |

## 待使用者回答

無（CQ-19~21 已決）。

---

# 審查：PRD-020（第 5 輪，2026-12-28）

結論：可核准

> 受審範圍：依第 4 輪 #1–#5 的修正（未 commit）：AC-3.7、§9.2 SD-ORDER 列（第 256 行）與 TS-020 列（第 258 行）、變更紀錄 2026-12-28 第二列。其他 AC 不重審。
> AC 數：8 / 8 / 7 = 23（不變）。阻擋 0、重要 0、建議 1；新增 CQ 0。
> 對照：PRD-016 AC-1.3（保母發起即 `QUOTED`，差額 −500）、AC-2.6；PRD-023 AC-1.3、AC-1.6、AC-3.1；SD-ORDER 第 1703 行（E19 `netPaid` / `diff`：`QUOTED` 前為報價時值，同意後為 `agreed_*`）；`ModificationDetailPage.tsx` 第 282–293 行（`modification-detail-diff` 是整張「金額」卡，內含新總額、已收淨額、差額）；PRD-007 第 3 輪、§9.1。

## 第 4 輪問題處理狀態

| 第 4 輪 # | 嚴重度 | 狀態 | 依據 |
|----------|--------|------|------|
| 1 | 重要 | 已解決 | AC-3.7 對照組 (1)：保母報價（PRD-016 AC-1.3）→ 飼主拒絕（PRD-023 AC-1.6），差額「應退款 $ 500」不含「（未執行）」。這筆沒有同意，E19 `diff` 取報價時值 −500（SD-ORDER 第 1703 行），金額卡會出現（`newTotalAmount` 有值），fixture 造得出來；可以擋掉「`status === 'REJECTED'` 就加註」的錯誤實作 |
| 2 | 建議 | 已解決 | MS 改為飼主與保母分別開啟 |
| 3 | 建議 | 已解決 | 寫明「同一張金額卡（`modification-detail-diff`）內」。實作上這個 testid 就是整張卡（`SectionCard testId`），斷言範圍正確；§9.2 列出個別 testid 為選擇性 |
| 4 | 建議 | 已解決 | 兩個對照組都註明用另一張訂單 |
| 5 | 建議 | 已解決 | §9.2 TS-020 列補 `VOID` 退款卡兩句提示數量 0（PRD-007 AC-1.2） |

## 本輪檢查結果

- **新矛盾**：沒有。對照組 (1) 的前提「`REJECTED`、無 `endedReason`」與 §4.6 第 3 點最後一小點、BR-19「一般 `REJECTED` 差額文字不變」一致；PRD-016 AC-2.6、PRD-023 AC-1.6 本身只斷言狀態，不受影響。
- **AC 大小**：AC-3.7 現有 5 個 Given（調解前、M1、MS、對照組 2 個），仍是 1 條 AC，子模組 3 仍 7 條。TS 依慣例逐 Given 拆步驟即可。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §9.2 TS-020 列（第 258 行） | 本卡寫「`payment-block-{退款 paymentId}` 內兩句退款帳號提示的數量皆為 0」（文字斷言），PRD-007 §9.1 TS-020 列寫「`payment-refund-account-hint` 數量為 0」（testid 斷言，該 testid 待 SD 新增）。兩者結果相同，但 TS-020 作者會看到兩種寫法 | 改為「`payment-refund-account-hint` 數量 0（SD-ORDER 新增後；新增前以容器內兩句文字數量 0 斷言）」，與 PRD-007 §9.1 一致 |

## 待使用者回答

無。
