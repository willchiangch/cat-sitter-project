# 審查：PRD-017（第 1 輪，2026-12-06）

結論：需修正

> 審查範圍：全面重建（2026-11）後第 1 輪，以 doc-conventions、`docs/sa/00-DOMAIN-BASELINE.md`（Approved）、`docs/sa/nfr/03-SECURITY.md`（Approved）、`docs/requirements/`、已 Approved 的 PRD-005 / 006 / 007 / 008 / 016 / 022 / 024 / 025 / 026 / 027 與 SD-ORDER（Approved）為基準。PRD-001、014、018、019、020 仍是 Draft，只作交叉比對，不作為出處。
> 現況程式碼（`KycServiceImpl`、`AdminKycController`、`SitterKycController`、`TransitionalSitterStandingQuery`、`BookingRules`、`SitterPublicProfileServiceImpl`）與舊 `SD-017` 只當證據。
> 依主流程指示，本輪不修改 PRD 本文與狀態欄；下列 CQ 由 prd-writer 寫入 PRD「待釐清事項」。

## 出處盤點

| 規則 | 出處 | 判定 |
|------|------|------|
| ADMIN 做 KYC 審核與停權 | baseline §1.1（CQ-8） | 有 |
| KYC 證件可讀者 = 本人與 ADMIN、可寫 = 本人 | baseline §1.2；NFR-003 SEC-FILE-1.4、X-2 | 有 |
| 私有 bucket、300 秒簽名網址、magic bytes、≤ 5,242,880 bytes、multipart 20 / 21 MB | NFR-003 SEC-FILE-1~4、CQ-18 | 有 |
| 保母需先完成實名認證才能接單 | BR §2「金流 KYC」、frontend-spec §A-5「金流設定 / KYC，用於實名認證」；PRD-005 BR-11（Approved） | 有（BR 原文是第二階段「金流商身分審核」，本卡是平台自建審核，靠 baseline §1.1 與 PRD-005 承接） |
| ADMIN 停權的效果 | baseline §2.2（只擋新生意、`SUBSCRIPTION_LOCKED`、通知受影響飼主）；PRD-005 CQ-14 | 有，但**本卡內容與之矛盾**（#2） |
| 上傳「身分證正面 + 手持身分證自拍」兩張 | 無（舊稿自訂；現況實作） | 無出處，列 CQ-6 |
| 「初次切換至保母端時攔截」 | 無 | 無出處，列 CQ-5 |
| 「開放預約」開關（`isOpen`） | 無（舊 SD-017 自訂，PRD-005 / SD-ORDER E31 未使用） | 無出處，列 CQ-4 |
| 退件原因「選填」 | 無 | 無出處，列 CQ-2 |
| 「約需 1-3 個工作天」 | 無 | 無出處，列 CQ-10 |
| 解除停權（`SUSPENDED → VERIFIED`） | 無（現況實作與舊 SD-017 有，PRD 沒有） | 無出處，列 CQ-1 |
| 審核結果通知「Email 與站內信」 | 無（PRD-014 為 Draft）；baseline §3.6 CQ-73 不可關閉清單不含 KYC | 管道與可關閉性需定，列 CQ-8 |

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 阻擋 | 表頭、全文結構 | 未依 `docs/sa/fr/_TEMPLATE.md`：缺「歸屬 SD」「引用基準」「角色與權限」「狀態轉移」表、業務規則沒有 BR 編號與出處欄、例外表沒有 HTTP / 錯誤碼與使用者文案欄、AC 沒有子模組、沒有「待釐清事項」。表頭「對應 SD：SD-017」與 `docs/sd/00-SD-PLAN.md` §0（PRD-017 歸 **SD-TRUST**）不一致 | 依範本全文重寫；表頭改「歸屬 SD：SD-TRUST」、「相依 PRD：PRD-005（預約頁 KYC / 停權判斷）、PRD-018（公開檔案）、PRD-014（通知）、PRD-020（後台入口）」、「引用基準：baseline §1.1、§1.2、§2.2、§3.6、§3.7；NFR-003 SEC-AZ-1、SEC-FILE-1~4、SEC-AUDIT-1、CQ-18」 |
| 2 | 阻擋 | 業務規則「接單資格卡控」、例外表「已認證保母被檢舉或違規」、主流程 C.2 | 本卡寫「任何非 `VERIFIED`（含 `SUSPENDED`）→ 預約網頁立即失效，顯示『保母尚未完成實名認證』」。與 Approved 的 PRD-005 CQ-14 / BR-10 / BR-11 / AC-1.6 及 SD-ORDER E31 衝突：`SUSPENDED` = baseline §2.2「ADMIN 停權」→ 預約頁**仍顯示方案**、送出停用、文案「保母目前暫停接受新預約」（E31 `bookability=PAUSED`），送單 403 `SUBSCRIPTION_LOCKED`；只有 `UNVERIFIED` / `PENDING_REVIEW` / `REJECTED` 走 `NOT_VERIFIED`（403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`）。PRD-005 §9「卡外依賴」已明列本卡須改寫。現況 `TransitionalSitterStandingQuery` 也已把 `SUSPENDED` 映成「已認證 + 停權」 | 改寫為：(a) 「KYC 未通過」只含 `UNVERIFIED` / `PENDING_REVIEW` / `REJECTED`，預約頁行為與文案**引用** PRD-005 §4.1 步驟 1.2 / BR-11，本卡不重新定義；(b) `SUSPENDED` 即 baseline §2.2 的 ADMIN 停權，效果逐條引用 baseline：公開頁預約 403 `SUBSCRIPTION_LOCKED`（PRD-005 BR-10）、報價 403（PRD-006 BR-14）、方案 / 問卷 / 公開檔案設定 403 `SUBSCRIPTION_LOCKED`；**既有訂單的核款、行程、日誌、變更照常**（CQ-19，PRD-007 BR-10、PRD-008 BR-6、PRD-022 BR-23、PRD-024 BR-9）；並通知受影響訂單的飼主（baseline §2.2）。刪除「預約網頁立即失效」字樣 |
| 3 | 阻擋 | 業務規則「狀態機」 | 只列 5 個狀態，沒有轉移表：缺觸發者、前置條件、不允許的轉移與錯誤碼。具體缺口：(a) `SUSPENDED → VERIFIED`（解除停權）現況已實作、PRD 沒有（CQ-1）；(b) `PENDING_REVIEW` / `VERIFIED` / `SUSPENDED` 時再提交 → 現況 422 `MSG_DATA_STATE_CONFLICT`，PRD 未定；(c) 對非待審紀錄核准 / 退件、對非 `VERIFIED` 停權、對非 `SUSPENDED` 解除 → 現況 422 `MSG_DATA_INVALID_STATUS`，PRD 未定；(d) `VERIFIED` 能否重新提交或被「撤銷認證」（PRD-020 Draft C.4 提到）未定（CQ-7）；(e) KYC Record 本身的狀態（現況 `PENDING` / `APPROVED` / `REJECTED`）與保母認證狀態的對應未定義 | 新增 §5 轉移表，例：T1 `UNVERIFIED`/`REJECTED` → `PENDING_REVIEW`（SITTER 提交）；T2 `PENDING_REVIEW` → `VERIFIED`（ADMIN 核准）；T3 `PENDING_REVIEW` → `REJECTED`（ADMIN 退件，原因依 CQ-2）；T4 `VERIFIED` → `SUSPENDED`（ADMIN 停權，原因依 CQ-3）；T5 `SUSPENDED` → `VERIFIED`（ADMIN 解除，依 CQ-1）。不允許的轉移一律 409（建議模組碼 `KYC_STATE_CONFLICT`，payload `currentStatus`，判斷位置依 baseline §3.7 第 9 步之後的模組狀態類 409，CQ-83），不用 422。另寫 KYC Record 狀態與保母狀態的對應（一次提交一筆紀錄，審核結果寫回該紀錄） |
| 4 | 重要 | 主流程 A.1、例外表「審核期間嘗試開啟接單狀態」 | 「開放預約」開關即現況 `profiles.is_open`（`PUT /api/sitter/kyc/open`），但 PRD-005 §4.1 與 SD-ORDER E31 判斷可預約時**完全不看** `is_open`（現況 `BookingRules` 亦不看），PRD-018 另有「公開 / 隱藏」開關。同一件事兩個開關、其中一個不影響預約，保母開關後無任何效果；TS-JOURNEY-05 測試 2 還依賴這個開關當前置 | 依 CQ-4 定案。建議移除 `is_open` 概念，保母端「是否接新預約」只由 PRD-018 公開 / 隱藏決定；KYC 未通過時保母仍可設定公開狀態，但預約頁依 PRD-005 先判 `NOT_VERIFIED`。本卡刪除「審核期間嘗試開啟接單」例外，改為「KYC 未通過時保母端顯示的狀態橫幅」 |
| 5 | 重要 | 主流程 B.3、AC-3 | 退件原因「選填」，但 AC-3 要求保母看得到退件原因，兩者矛盾（選填時看不到）。現況與舊 SD-017 為必填 1–500 字。停權原因 PRD 完全未提（現況必填 1–300 字），是否給保母看也未定 | 依 CQ-2、CQ-3：退件原因必填，去頭尾空白（SD-GLOBAL-SPEC §2.7）後 1–500 code point，空白 → 400 `VALIDATION_FAILED`（`field=rejectReason`）；停權原因必填 1–300，於停權通知中告知保母，不向飼主揭露（PRD-005 BR-23） |
| 6 | 重要 | 主流程 B.2「檢視保母上傳的證件照片與基本資料比對」 | 「基本資料」沒定義：本卡未蒐集真實姓名或身分證字號，ADMIN 無從比對；若要蒐集身分證字號則觸發 NFR-003 SEC-DATA-1「日後若儲存身分證號比照加密」與 NFR-008 告知義務 | 依 CQ-6：建議不蒐集身分證字號；ADMIN 詳情頁顯示帳號 Email、註冊姓名、提交時間、證件正面與手持自拍（簽名網址），比對方式為人工目視 |
| 7 | 重要 | 全文（缺 §3 角色與權限） | 沒有角色權限表，越權案例只寫了讀證件。SEC-AZ-1 要求每支需登入端點涵蓋 5 案例：提交（OWNER → 403 `ROLE_MISMATCH`；ADMIN → 403 `ROLE_MISMATCH`；無 token → 401；無保母 profile → 404）、查詢自己的狀態、ADMIN 清單 / 詳情 / 核准 / 退件 / 停權 / 解除（SITTER、OWNER token → 403 `ROLE_MISMATCH`；不存在的紀錄或保母 → 404） | 新增 §3 表：提交 / 查自己狀態與證件 = 本人 SITTER；審核、停權、解除、讀任一保母證件 = ADMIN；匿名一律 401。方案限制欄：四級皆同（KYC 與 SaaS 等級無關，baseline §2.1 無此列） |
| 8 | 重要 | AC-5 情境 3、例外表 BOLA 列 | 「保母 S2 讀取 S1 的 KYC → 403 `FORBIDDEN`」在現況介面無法構造：保母端讀證件是 `GET /api/sitter/kyc/media/{mediaType}`，資源由 token 決定，沒有可帶入他人 id 的參數，永遠回自己的。不定義資源識別方式，此情境不可測，TS 只能寫成「不適用」 | 二選一寫死：(a) 保母端端點只依 token 取本人最新紀錄（無 id 參數），AC 改為「S2 呼叫只會拿到 S2 自己的紀錄；S2 帶 S1 的 `recordId` 呼叫 ADMIN 端點 → 403 `ROLE_MISMATCH`」；(b) 端點改以 `recordId` 定位，S2 帶 S1 的 `recordId` → 403 `FORBIDDEN`、不存在 → 404。建議 (a)，攻擊面較小 |
| 9 | 重要 | 主流程 A.3、B.3（缺例外） | 缺重複送出與併發：(a) 提交為 multipart 兩檔，網路重送是否建第二筆紀錄未定（現況以舊 `legacyIdempotencyService` 處理）；(b) 兩位 ADMIN 同時核准 / 退件同一筆、或 ADMIN 停權與另一 ADMIN 解除同時發生，會出現紀錄 `APPROVED` 而保母 `REJECTED` 的資料錯誤（屬跨操作者、會造成資料錯誤的競爭，不在「同人多裝置」豁免內） | (a) 提交須帶 `Idempotency-Key`，依 baseline §3.6（multipart hash = 各欄位 + 檔案 SHA-256；同 key 同內容回放、不同內容 422 `IDEMPOTENCY_KEY_REUSED`、處理中 409 `IDEMPOTENCY_IN_PROGRESS`）；(b) 審核 / 停權 / 解除以保母列為單位序列化（條件更新或列鎖），後到者重驗狀態失敗 → 409 `KYC_STATE_CONFLICT`；各補一條 AC |
| 10 | 重要 | 例外表「GCS 上傳或簽發失敗」 | 一次提交兩個檔案：第一張上傳成功、第二張失敗，或上傳成功但寫 DB 失敗時，PRD 只寫「不建立 KYC Record」，沒寫已上傳物件怎麼處理；baseline §3.6「外部 I/O」要求交易失敗時刪除已上傳物件、另有孤兒檔清除 | 改為：任一檔上傳失敗或交易失敗 → 503 `STORAGE_UNAVAILABLE`（交易失敗為 500），已上傳物件同步刪除，刪除失敗交孤兒清除排程；狀態不變、無新紀錄。讀取時簽發失敗 → 503 `STORAGE_UNAVAILABLE`，回應不含網址。補一條 AC 斷言「無新紀錄、GCS 前綴下無殘留物件（孤兒清除後）」 |
| 11 | 重要 | 主流程 C.1、AC-2 | 通知只寫「Email 與站內信」：未定通知類別（PRD-014 的「帳號認證」為 Draft）、可否關閉（baseline CQ-73 不可關閉清單不含 KYC，依規則即「依偏好」，可能讓保母關掉 Email 而收不到退件）、文案與連結（PRD-014 Draft 寫「點擊進入認證上傳頁」）、Resend 失敗行為。停權 / 解除停權通知完全沒寫；baseline §2.2 要求停權時**通知受影響訂單的飼主**，本卡未承接 | 依 CQ-8 定案後寫入：事件 → 收件者 → 管道表（核准、退件含原因與 KYC 頁連結、停權含原因、解除停權 → 保母；停權 → 該保母未結束訂單（非 `COMPLETED` / `CANCELLED`）的飼主，文案不揭露原因）；通知於狀態轉移交易內 `NotificationService.enqueue()`，Email 失敗依 baseline §3.6 重試、不回滾審核 |
| 12 | 重要 | 全文（缺稽核規則） | NFR-003 SEC-AUDIT-1 明列「KYC 核准 / 退件、停權」稽核須與主操作同交易、append-only；SEC-AUDIT-2 要求操作者、時間、動作碼、目標、前後值。本卡未提 | 新增 BR：提交、核准、退件、停權、解除各寫一筆稽核（操作者、動作、保母、紀錄 id、前後狀態、原因），與狀態變更同交易；補 AC：注入失敗使交易回滾 → 稽核 0 列、狀態不變 |
| 13 | 重要 | AC-1 ~ AC-4 | 模糊詞與不可觀察：AC-1「順利上傳」「即時更新」；AC-2「收到對應的通知」（哪個管道、內容）；AC-3 無錯誤碼與畫面元素；AC-4「完全阻擋」「適當訊息」。AC-4 的預約頁行為已由 PRD-005 AC-1.2 / AC-1.6 定義，本卡再寫一次會重疊 | 全部改 Given / When / Then，寫出狀態值、HTTP / 錯誤碼、testid 與文案（例 `sitter-kyc-status-badge` 顯示「審核中」、`sitter-kyc-reject-reason`）。AC-4 改為「本卡狀態值變更後 E31 `bookability` 的對應」（`PENDING_REVIEW` → `NOT_VERIFIED`；`SUSPENDED` → `PAUSED`；`VERIFIED` 且其他條件符合 → `BOOKABLE`），預約頁畫面斷言引用 PRD-005 AC-1.2 / AC-1.6，不重寫 |
| 14 | 重要 | 主流程 B.1「保母審核清單」 | 未定清單內容、排序、分頁上限（SEC-INPUT-5）、空狀態；現況 `GET /api/admin/kyc/pending` 分頁、無排序規範 | 寫明：只列 `PENDING_REVIEW` 的最新提交，依提交時間舊到新排序；分頁預設 20、上限依 NFR-003 CQ-27，超過 → 400 `VALIDATION_FAILED`；無待審時顯示「目前沒有待審核的認證申請」（testid 由 SD-FRONTEND-SPEC 命名） |
| 15 | 建議 | 業務規則「個資保護」 | 未定證件保存期限：退件後重提的舊紀錄、核准後、帳號註銷後（PRD-000 軟刪除）的證件檔怎麼處理；NFR-008（Draft）要求蒐集身分證影像須告知目的 | 依 CQ-9 定案；上傳頁加告知文案（蒐集目的、可讀者、保存期限），文案出處標 NFR-008 待核准 |
| 16 | 建議 | 例外表「約需 1-3 個工作天」 | 審核時效無出處，寫進文案等於對外承諾 SLA | 依 CQ-10：改為「資料審核中，審核結果將以通知告知」 |
| 17 | 建議 | （缺）提交頻率 | 現況每位保母每小時最多提交 5 次、超過回 429 `MSG_DATA_RATE_LIMIT_EXCEEDED`（NFR-003 G-4）。在 #3 的轉移表下，只有 `UNVERIFIED` / `REJECTED` 能提交、提交後即 `PENDING_REVIEW`，同一保母一次審核週期只能提交一次，此專屬上限已無作用；若保留，碼須改 baseline CQ-85 的 429 `RATE_LIMITED` | 依 CQ-11：建議移除專屬上限，只靠狀態機與全域限流（SEC-INPUT-6） |
| 18 | 建議 | 例外表檔案檢查、AC-6 | 「422（模組碼由 SD-TRUST 定）」可測性弱：TS 無法斷言碼名。缺「未附檔 / 只附一張」的行為 | PRD 先給建議碼名（比照憑證 `PROOF_FILE_TYPE_UNSUPPORTED` / `PROOF_FILE_TOO_LARGE`）：`KYC_FILE_TYPE_UNSUPPORTED`、`KYC_FILE_TOO_LARGE`，註明 SD-TRUST 錯誤碼表定案；缺任一檔 → 400 `VALIDATION_FAILED`（`field=idCardFront` / `selfie`）。兩檔各自檢查，任一不符整筆拒絕 |
| 19 | 建議 | 驗收標準 | 補齊 #3、#7、#9~#12、#14 後 AC 會超過 8 條 | 切 3 個子模組：1 保母提交與查看（提交、狀態查詢、退件重提、檔案檢查、冪等）；2 ADMIN 審核與停權（清單、核准、退件、停權、解除、併發、通知、稽核）；3 證件存取安全（私有物件、簽名網址、BOLA）。每子模組 ≤ 8 |
| 20 | 建議 | 影響範圍「擴充 Profile 的 `approval_status`」 | 欄位名與全文、現況（`profiles.kyc_status`）、PRD-005 引用的狀態名不一致 | 統一稱「保母認證狀態（`kyc_status`）」；KYC Record 狀態另列 |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-1 | 是否提供「解除停權」（`SUSPENDED → VERIFIED`）？現況已實作，PRD 沒有 | 提供。ADMIN 操作、需原因（1–300 字）、通知保母；解除後預約頁依 PRD-005 恢復（無須重新審核）；不自動改保母的公開 / 隱藏設定 |
| CQ-2 | 退件原因必填還是選填？（PRD 寫選填，AC-3 要求保母看得到） | 必填，去頭尾空白後 1–500 字（code point），保母在 KYC 頁與退件通知中看得到 |
| CQ-3 | 停權原因是否必填、是否告知保母、是否告知飼主？ | 必填 1–300 字；停權通知告知保母原因；飼主只收到「保母暫停接單、既有訂單照常」通知，不含原因（PRD-005 BR-23 不揭露） |
| CQ-4 | 現況「開放預約」開關（`is_open`）要不要保留？PRD-005 / E31 判斷可預約時不看它，PRD-018 另有公開 / 隱藏 | 移除 `is_open`，保母是否接新預約只由 PRD-018 公開 / 隱藏決定；TS-JOURNEY-05 測試 2 的前置改為設定公開狀態 |
| CQ-5 | 「初次切換至保母端時攔截」是指擋住切換角色，還是只提示？ | 不擋切換與其他設定；保母端頂部常駐狀態橫幅（未認證 / 審核中 / 退件含原因 / 停權），點擊進 KYC 頁（沿用現況 TS-JOURNEY-01 U3 行為） |
| CQ-6 | 要上傳哪些證件？是否蒐集真實姓名或身分證字號供 ADMIN 比對？ | 沿用現況兩張：身分證正面、手持身分證自拍；不蒐集身分證字號；ADMIN 目視比對兩張照片與帳號註冊姓名 |
| CQ-7 | 已 `VERIFIED` 的保母能否重新提交（例：換證）？ADMIN 能否「撤銷認證」（PRD-020 Draft 提到）？ | 都不提供；違規一律用停權；換證需求出現時另開需求 |
| CQ-8 | KYC 通知的管道與可否關閉？（baseline CQ-73 不可關閉清單不含 KYC） | 核准、退件、停權、解除：站內 + Email，列為不可關閉（帳號安全類，比照收款帳號變更）；需主流程同步補 baseline §3.6 CQ-73 清單。停權時對受影響飼主的通知：站內必寫、Email 依偏好 |
| CQ-9 | 證件檔保存期限：退件後被新提交取代的舊紀錄、核准後、帳號註銷後 | 最新一筆紀錄的證件保留至帳號註銷；被新提交取代的舊紀錄於取代後 30 天刪除實體檔、保留紀錄列與審核結果；註銷後依 NFR-008 定（推測值，NFR-008 尚未核准） |
| CQ-10 | 審核中文案「約需 1-3 個工作天」是否保留？ | 不寫天數：「資料審核中，審核結果將以通知告知」 |
| CQ-11 | 現況「每小時最多提交 5 次」的專屬上限是否保留？ | 移除；狀態機已限制一次審核週期只能提交一次，其餘由全域限流（SEC-INPUT-6）處理 |
