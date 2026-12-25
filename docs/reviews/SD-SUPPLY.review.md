# SD-SUPPLY 審查紀錄

> 受審：`docs/sd/SD-SUPPLY.md`（Draft，commit 825653e）。
> 基準：PRD-018（Approved 2026-12-07）、PRD-005 §4.1、`docs/sa/00-DOMAIN-BASELINE.md`（§1.2、§2.2、§3.6、§3.7）、SD-GLOBAL-SPEC（§2.5–§2.9、§3.4、§3.4.1、§3.7、§4.3）、SD-FRONTEND-SPEC（§2.7、§2.9、§4）、NFR-003（SEC-AZ-2、SEC-FILE-1/3/4、CQ-17、CQ-19）、SD-ORDER（Approved：E31、`BookingRules`、§8.3 D5、§10.4）、SD-TRUST（Draft，752ca6a）、TS-018、TS-JOURNEY-05。
> 唯讀查證：`backend/src/main/resources/db/migration`（目前最大 `V20261122_02`；`forbidden_keywords` 於 `V20260618_01`；`uidx_profiles_user_type`）、`BookingRules.java`、`TransitionalPublicProfileQuery.java`、`AdvisoryLockService.java`、`MediaInspector.java`、`application.yml` multipart 設定、`docs/api/openapi.json`、`frontend/src/api/publicProfileApi.ts`、`kycApi.ts`。
> 使用者 2026-12-07 已決（不列為問題，只檢查是否寫回）：`@Version` 衝突用 `ORDER_BUSY`；expand / contract 兩次發布；公開讀取路徑 `/api/sitters/{sitterId}/profile` 並修訂 GLOBAL §3.4.1 與 NFR-003 SEC-AZ-2 白名單；`sitter-setup.profileVisible` 保留並自動補名稱；回填只回填名稱 / 自介、`PUBLIC` 僅在舊 `is_visible AND is_open` 且名稱合法；檢視者依 token `userId`（同 E31，不看角色）；SD-ORDER 變更以核准後修訂處理；敏感詞正規化另外移除零寬 / 格式字元（Unicode Cf）。

---

## 第 1 輪（2026-12-07）

### 結論

**Needs Clarification**：3 項阻擋、8 項重要、16 項建議；待使用者回答 7 項（本輪新增 3、SD 既有 Open CQ 4）。

- **AC 追溯**：PRD-018 以 `^- \[.\] \*\*AC-` 點數 23 條（8 / 7 / 8），§1 逐條比對 **23 / 23** 皆有列、無缺號或多號；每列都有 API / 畫面、表、鎖、測試類別。§10.1 反向展開亦涵蓋 23 條（AC-2.7 由 Vitest + TS PM-08/09）。
- **例外表**：EX-1 ~ EX-18 的錯誤碼在 §6.5 全部找得到（EX-13 → `ORDER_BUSY`、EX-11 → 400、EX-12 → 503 / 500）；EX-3、EX-14、EX-15、EX-19 為「不適用」，SD 處理一致。PRD §5 的 5 個建議錯誤碼照名定案。
- **PRD-018 §9.1 X-8 核對**：§6.2 總表與 §6.2 末段「刻意不存在的端點」**無**敏感詞 `PUT` / `PATCH`、**無**任何移除頭像端點；舊 `GET /api/sitter/profile/{sitterId}` 由 SP5 取代。通過。
- **判斷順序**（baseline §3.7）：SP2 為 401 → 403 `ROLE_MISMATCH` → 404 → 400 → 422 `PROFILE_FORBIDDEN_KEYWORD` → 403 `SUBSCRIPTION_LOCKED`（第 13 步）→ 鎖；SP3 為 … → 422 格式 → 422 大小 → 403 → 503；SP4 為 … → 422 `PROFILE_INCOMPLETE` → 403；SK2 的 409 `FORBIDDEN_KEYWORD_DUPLICATE` 在 400 之後（CQ-83 位置）。`SupplyLockPolicy` 確實在第 13 步、不用 `@RequirePlan`。TS-018 PE-E01 ~ E04 四個順序案例代入皆得 TS 預期值。
- **可預約判斷單一來源**：SP5 與 E31 都呼叫 `SitterBookabilityQuery.evaluate`（= 現行 `BookingRules.evaluate(...).bookability()`，已核對程式），SP5 只多做「受限時不讀檔案表」，沒有第二份判斷；404 兩端共用 `PublicProfileQuery.sitterExists`。bean 依賴方向（§2.3 末段）避免循環，成立。
- **受限回應**：`NOT_VERIFIED` / `UNAVAILABLE` 只回 `sitterId`、`bookability` 兩鍵，固定 view 輸出，三種 `UNAVAILABLE` 成因同一路徑，符合 BR-9 / AC-2.3。
- **列鎖**：`INSERT ... ON CONFLICT DO NOTHING` + `FOR NO KEY UPDATE` + `lock_timeout 3s`，SP2 整組刪除重建、SP3 交易 B、SP4 皆在鎖內；`NO KEY UPDATE` 與子表 FK 的 `KEY SHARE` 相容、兩個 `NO KEY UPDATE` 互斥，序列化成立。SP4 被拒時 `getOrCreate` 建的列隨交易回滾，PE-34 / PE-E01(d) 不會留下列。
- **不快取 / 稽核同交易**：SP2 每次在交易內讀詞庫；SK2 / SK3 稽核 `MANDATORY`、append-only Repository、`AuditAppendOnlyArchTest` 納入。成立。
- **頭像**：magic bytes 白名單 JPEG / PNG、伺服器決定 `Content-Type` 與副檔名、2,097,152 bytes、上傳在交易外、交易 B 失敗刪新物件、提交後刪舊物件、SC1 掃描 + 寬限期 + generation 前置條件刪除，符合 BR-6、BR-20、NFR-003 SEC-FILE-3、baseline §3.6 外部 I/O。
- **資料模型**：TIMESTAMPTZ、無金額欄、`ux_spp_sitter`、partial unique `ux_spp_avatar_key`、CHECK 作最後防線；回填規則與使用者決定一致（只回填名稱 / 自介，`PUBLIC` 需舊 `is_visible AND is_open` 且名稱合法）；`profiles(user_id, type)` 已有唯一索引，回填不會撞 `ux_spp_sitter`。expand 只新增不刪，相容前一版程式。

主要問題：(1) Flyway 版號與 SD-TRUST 同號、`profiles.is_open` 兩份 contract 都 DROP，兩者都會讓 Flyway 在啟動時失敗；(2) 舊詞庫中正規化後為空的詞會讓 `indexOf("")` 命中所有輸入，全站無法儲存檔案；(3) 使用者已決事項（Cf、檢視者、U-1~U-4）未寫回 SD，且其中兩項偏離 Approved PRD-018 字面，需 PRD 核准後小修；(4) 與 SD-TRUST 的介面名稱、過渡改寫責任互相衝突；(5) SC1 排程分鐘撞 SD-ORDER C1。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋 | §5.1 標題與第 1 點（第 230–232 行）；SD-TRUST §5.1（第 287–289 行）、CQ-9 | 兩份 SD 都用 `V20261207_10`（SD-SUPPLY `__supply_public_profile_expand`、SD-TRUST `__trust_kyc_expand`）。同版號兩檔 → Flyway `validate` 啟動失敗，同發布（§8.3）必撞。SD-TRUST 已聲明保留 `V20261207_1x` | SD-SUPPLY 改 `V20261207_20__supply_public_profile_expand.sql`（保留 `_2x` 區段），contract 也在 `_2x` 或後續日期；刪除「由主流程分配序號」的模糊句，改寫「SD-TRUST 用 `_1x`、本 SD 用 `_2x`；實作日若已有更大版號改為屆時最大號 + 1，兩 SD 同步」。SD-TRUST CQ-9 同步標已決 |
| B2 | 阻擋 | §5.2 contract SQL（第 325 行）、表頭「擁有的 Table」第 8 行；SD-TRUST §5.3（第 379 行）、CQ-8 | 兩份 contract 都 `ALTER TABLE profiles DROP COLUMN is_open`。後執行者 `column "is_open" does not exist` → Flyway 失敗、部署中斷。另外本 SD §5.1 回填讀 `p.is_open`：若 SD-TRUST contract 先於本 SD expand 上線，回填 SQL 失敗 | `is_open` 歸 SD-TRUST 刪（SD-TRUST CQ-8 建議值）：本 SD §5.2 刪除 `DROP COLUMN is_open`，表頭過渡欄位移除 `profiles.is_open`，§5.2 前置條件改寫「`is_open` 由 SD-TRUST contract 刪除，本 SD 只移除讀取」。並在兩份 SD 寫明順序約束：SD-TRUST contract 的前置條件加「SD-SUPPLY expand（含回填）已套用」。若要更穩，回填 SQL 可改成不依賴欄位存在（`to_jsonb(p) ->> 'is_open'`），但同發布已足夠 |
| B3 | 阻擋 | §6.3 SP2「敏感詞」與 `KeywordNormalizer`（第 441–453 行）、§5.1 回填表末列（第 318 行「既有 > 20 字的舊詞仍參與比對」） | 新增詞（SK2）會擋「正規化後為空」，但 `forbidden_keywords` 既有列從未經此驗證。舊詞若全為標點 / 符號 / emoji（例：「🔞」屬 So、「!!!」屬 Po，皆被移除；加入 Cf 規則後零寬字元詞也是），正規化結果為空字串，`String.indexOf("")` 恆回 0 → **每一次 SP2 都 422**，全站保母無法儲存檔案；多詞命中規則也會一直選中它（起點 0） | `ForbiddenKeywordMatcher` 明定：正規化結果為空的詞**跳過不比對**，並記 WARN（含詞 id，不含內容以外資訊）；SK2 重複判斷同樣忽略空結果。§10.1 `ForbiddenKeywordMatchIntegrationTest` 加案例「DB 直接插入詞『🔞』→ 任何 bio 皆 200」。部署清單加一條唯讀核對：上線前以 SK1 列出全部詞，人工確認無此類詞（雲端資料修改需使用者同意） |
| I1 | 重要 | §6.3 SC1（第 524 行）、§8.2 SD-5；SD-ORDER §8.3 D5（第 1999–2015 行）；SD-TRUST §8.1（第 677–682 行） | SC1 定 03:00（`0 3 * * *`），與 SD-ORDER C1 `0-59/15`（:00）同一分鐘；SD-TRUST 已註明 SD-SUPPLY 不得用 03:42、04:43。Hikari ≤ 2 下同分鐘排程會互搶連線。另外路徑 `/api/internal/cron/avatar-orphans` 與既有慣例 `/cron/storage/payment-proof-orphans`、`/cron/storage/care-log-orphans`、SD-TRUST `/cron/storage/kyc-orphans` 不一致；`LocalCronSimulator` 未列入 | 目前空閒分鐘（每 15 分個位與 C11 的 4/9/14 都避開者）為 11–13、26–28、41–43、56–58，扣掉已用每日時刻。建議 `58 4 * * *`（04:58）。路徑改 `/api/internal/cron/storage/avatar-orphans`；§8.4 加 `LocalCronSimulator` 納入 SC1；SD-ORDER D5 分鐘表（屬 R 類回寫）登記此 job |
| I2 | 重要 | §2.3 / §2.4.1 `findDisplayNames`（第 77、91 行）、§2.4.2 `SitterAccountQuery.isActiveSitter`（第 101 行）；SD-TRUST 第 9、105、109 行 | 跨 SD 介面名稱不一致：(1) SD-TRUST 呼叫 `PublicProfileQuery.findDisplayName(UUID) → Optional<String>`，本 SD 只提供 `findDisplayNames(Set<UUID>) → Map`；(2) 對 SD-IDENTITY，SD-TRUST 要 `SitterProfileQuery.exists`，本 SD 要 `SitterAccountQuery.isActiveSitter`（同一概念兩個名字，且「已註銷是否算存在」語意未對齊）。照兩份 SD 各自實作會編譯失敗或出現兩個過渡類別 | (1) 擇一：本 SD 補 `findDisplayName(UUID)`（委派 `findDisplayNames(Set.of(id))`），或 SD-TRUST 改呼叫批次版；建議本 SD 補單筆版，語意寫明「去頭尾空白後非空才回、不論公開 / 隱藏」（與 SD-TRUST 第 105 行一致）。(2) 兩 SD 統一為 `SitterAccountQuery.isActiveSitter`（帳號未註銷且有 SITTER profile），SD-TRUST 的 `SitterProfileQuery.exists` 改名；R-10 補上此對齊 |
| I3 | 重要 | §8.4 `FavoriteSitterService`、`ReferralService`、`SitterPublicProfileServiceImpl` 列（第 611、615–616 行）、§11.3 R-9（第 813 行）；SD-TRUST §8.5 M8、M9（第 725–726 行） | 同一批檔案兩份 SD 下了不同改寫指令：本 SD 說 `ReferralService` 改 `isVisible && VERIFIED`「由 SD-TRUST 同批改寫」，SD-TRUST M9 只說「移除 `isOpen` 條件，KYC 改 `getAll`」→ 照 SD-TRUST 做，轉介候選會包含隱藏中的保母；`FavoriteSitterService` 兩邊也各有一套 `hidden` 規則；`SitterPublicProfileServiceImpl` 本 SD 刪除、SD-TRUST M8 要過渡改寫。同發布時誰改、改成什麼不明 | 指定單一負責：`FavoriteSitterService`、`SitterPublicProfileServiceImpl` 歸本 SD（SD-TRUST M8 / M9 改為「若 SD-SUPPLY 同發布則不需處理」）；`ReferralService` 寫出最終條件「`PublicProfileQuery.isVisible && SitterStandingQuery.kycPassed && !suspended`」（停權是否排除需依 PRD-010，若不確定列 CQ），由 SD-TRUST 實作並在兩份 SD 用同一字串。R-9 的「撰寫中」改為指向 SD-TRUST 752ca6a 的對應節次 |
| I4 | 重要 | §11.2 U-1 ~ U-4（第 792–799 行）、§12 CQ-1、CQ-5（第 821、825 行）、§11.3 R-1 ~ R-4（第 805–808 行）、§10.4 第 762 行；PRD-018 §3（第 36 行）、BR-13（第 114 行） | 使用者 2026-12-07 已決的事項仍標「需要使用者決策」/「Open」/「需使用者同意（退回 In Review 或核准後修訂）」。其中兩項**偏離 Approved PRD-018 字面**：(a) PRD §3 寫 SITTER 看他人「視同匿名」、ADMIN「視同匿名」，決定改為依 token `userId`（雙角色帳號以 SITTER 身分瀏覽、且在白名單內時，PRD 字面得 `UNAVAILABLE`、新規則得 `BOOKABLE`）；(b) BR-13 的正規化步驟未含 Cf。doc-conventions 要求刻意偏離寫入 SD，且 PRD 應記核准後小修 | SD：U-1 ~ U-4 改列「已決（使用者 2026-12-07）」並移到 §11.1 決策；CQ-1、CQ-5 狀態改已決並寫結論；R-1 / R-2 / R-4 性質改「核准後修訂（使用者 2026-12-07 決定）」、R-3 改「已決，需回寫 GLOBAL §3.4、§3.4.1 與 NFR-003 SEC-AZ-2 [3]」；§10.4 第 762 行「需使用者確認」刪除。另列 R-12：PRD-018 核准後小修 §3 角色表兩格改「依 token 身分套判斷（同 E31，不看 `currentRole`）」、BR-13 正規化加「移除 Unicode 格式字元（Cf）」、CQ-3 補決定紀錄；TS-018 若有依「視同匿名」寫的步驟同步 |
| I5 | 重要 | §6.3 `KeywordNormalizer`（第 448–453 行）、`TagDedupKey`（第 455 行）、§10.1 `KeywordNormalizerTest`（第 702 行） | 依使用者決定，步驟 2 需加「`Character.getType == FORMAT`（Cf）者移除」，目前第 453 行仍寫「目前不移除」。另：Cf 決定是否也套到標籤去重未定（SD CQ-1 建議值說一併套用，但 PRD BR-2 為 Approved 字面）；Cf 不涵蓋 Mn（例：U+FE0F 變體選擇符、U+034F 組字連接符），「皮͏下」仍可繞過 | `KeywordNormalizer` 步驟 2 加 Cf；第 452 行例子補「皮​下（U+200B）→ 皮下」「皮﻿下（U+FEFF）」；第 453 行刪除。`KeywordNormalizerTest` 加 U+200B、U+200D、U+2060、U+FEFF、U+202E。`TagDedupKey` 是否加 Cf、是否另移除 Mn 見待回答 Q1、Q2。SK2 的「正規化後為空 → 400」自動涵蓋只含零寬字元的詞 |
| I6 | 重要 | §9.2 頭像（第 639 行）；TS-018 PE-18（第 144 行）；SD-FRONTEND-SPEC §2.7 | 前端依 §2.7 一律重新編碼（長邊 ≤ 1024 px），上傳 bytes 不再是原檔。TS-018 PE-18 以 UI 選 `jpg2097152` 並斷言「匿名 GET U1 大小 2,097,152」必然失敗（重編碼後大小不同）。另外 PNG「無損重繪」在長邊 1024 時照片類 PNG 可能 > 2 MB，原檔 ≤ 2 MB 卻顯示「圖片不可超過 2 MB」，使用者無從修正 | SD 寫明 AC-1.3 邊界值只能以 API 驗（前端必重編碼），回寫 TS-018：PE-18 改為 API 上傳 `jpg2097152` 斷言大小，另留一步 UI 上傳 `jpg500` 只斷言成功與 `Content-Type`。PNG 處理見待回答 Q3（建議頭像重編碼一律輸出 JPEG 品質 0.9，長邊 1024） |
| I7 | 重要 | §9.3 `sitter-profile-visibility-toggle`（第 656 行）；TS-018 PE-01、PE-02、PE-28 | TS 斷言「切換鈕為隱藏」「回到隱藏 / 公開」，SD 只給 testid，沒定義狀態如何被觀察（文字、`aria-checked`、`data-*`）。e2e-author 只能猜 | 定義為 `role="switch"`、`aria-checked="true"`（= `PUBLIC`）/ `"false"`（= `HIDDEN`），並加 `data-visibility="PUBLIC|HIDDEN"` 方便斷言；請求中 `aria-busy="true"` 且 disabled。§10.3 對照表同步 |
| I8 | 重要 | §9.4 測試列（第 669 行）、§1 AC-2.7（第 39 行） | Vitest 預設 jsdom 不做版面計算，`scrollHeight` / `clientHeight` 恆為 0，「6 行顯示切換、5 行不顯示」以真實量測無法在 Vitest 成立（測試會恆不顯示切換或需要 mock 才通過，等於沒測到行數） | Vitest 改為「stub `scrollHeight` / `clientHeight` 驗切換邏輯與 `aria-expanded`、文案」；行數本身由 TS-018 PM-08 / PM-09（真瀏覽器、mock API）驗證，§1 AC-2.7 測試欄寫明兩者分工；PM-08 / 09 的 `bio` 每行要短於最窄 viewport 一行寬，避免自動折行讓行數漂移 |
| S1 | 建議 | §5.1 回填 SQL（第 302–308 行） | PG `[[:space:]]` 依資料庫 locale，與 `TextRules.isBlankChar`（Java `isWhitespace` + U+00A0）不等價：例 U+2002 / U+2003 / U+205F 在 Java 是空白，PG 可能不是 → 只含這類字元的舊名稱被當成合法名稱回填，且可能設成 `PUBLIC`（顯示為空白名稱）。只影響測試帳號 | regex 改明列字元類：`[\s   -  -    　]`（PG `E'...'` 寫法），或回填後由一次性程式以 `TextRules` 重算；SD 註明兩者差異與接受範圍 |
| S2 | 建議 | §4.2 序列圖「交易 A」（第 170–174 行） | 交易 A 包住 `MediaInspector`（現行實作會對整個串流算 SHA-256，最大 20 MB），檔案 I/O 期間持有 DB 連線；Hikari ≤ 2 時多人同時上傳會卡住其他請求 | 不開交易 A：`isActiveSitter`（`SUPPORTS`、自動提交）→ 交易外 `MediaInspector`（只讀檔頭 + `getSize()`，頭像不需 SHA-256）→ `SupplyLockPolicy`（`SUPPORTS`）；順序不變 |
| S3 | 建議 | §6.3 SC1（第 525–527 行）、§8.2 SD-5 | 第 526 行「自動觸發時跳過 `@e2e-journey.test` 帳號的前綴之外不做排除」語意不明（與 SD-ORDER「自動觸發排除測試帳號」慣例相反卻沒寫理由）；回應格式與 SD-TRUST KC1 / KC2（`job`、`processed`、`skipped`、`failed`、`startedAt`、`finishedAt`）不一致；單次最多刪 500 個物件逐一刪除可能超過 Scheduler `attempt-deadline` 60s | 改寫為「自動觸發不排除測試帳號（測試孤兒同樣清除；寬限期 1 小時保護進行中的上傳）」；回應對齊 KC 格式；加時間預算（例 45 秒到即停，下次再續），同 C9 作法 |
| S4 | 建議 | §6.4 23505 列（第 545 行）；GLOBAL §2.6 | `ux_spt_order`、`ux_spsa_order`、`ux_spsa_area` 的 23505 只會是應用層去重 / 排序的程式錯誤（列鎖下不可能併發），依 GLOBAL「未列名者 `ORDER_BUSY`」會回可重試碼，前端自動重試一次後仍失敗，掩蓋 bug | §6.4 列明：只有 `ux_spp_sitter` 對映 `ORDER_BUSY`；子表約束 23505 → 500 `INTERNAL_ERROR` + ERROR log |
| S5 | 建議 | §2.4.1 `findDisplayNames` / `findCards` 「超過拋 `IllegalArgumentException`」（第 91–92 行） | GLOBAL §2.6 已把 `IllegalArgumentException` 對映為 400 `VALIDATION_FAILED` 固定文案；內部呼叫者的程式錯誤會以 400 回給無關的終端使用者。SD-TRUST `getAll` 同樣寫法 | 改拋 `IllegalStateException` 或專用程式錯誤例外（→ 500），兩份 SD 一致 |
| S6 | 建議 | §8.1 敏感詞新增鎖（第 589 行） | `AdvisoryLockKeys` 目前不存在；現有 `AdvisoryLockService` 用 `(int, int)` 命名空間 7001 | 寫出具體鍵：`pg_advisory_xact_lock(7002, 0)`（沿用雙參數命名空間避開 bigint 鍵空間），並在 §8.4 註明新增 `AdvisoryLockKeys` 常數類集中登記 7001 / 7002 |
| S7 | 建議 | §8.1 `LocalPublicObjectStorage`「沿用 local-only GET 路徑」（第 585 行）；GLOBAL §3.4.1 | `<img>` 不帶 `Authorization`，local 頭像 GET 必須匿名；GLOBAL 白名單只有 local 限定的 `PUT /local-storage/**`，`AnonymousAccessIntegrationTest` / `EndpointAccessRuleArchTest` 會擋 | 寫出 local GET 路由（例 `GET /local-storage/public/**`，只限 local profile），列入 R-3 一併回寫 GLOBAL §3.4.1 |
| S8 | 建議 | §9.1 預約頁頁首、§9.2（第 643 行） | SP5 與 E31 並行，兩個回應可能跨越一次狀態變更（例：保母剛切隱藏），頁首與方案區依不同 `bookability` 渲染。逆向方案：E31 直接附帶頁首檔案，一次請求、一次判斷、少一條連線（Hikari ≤ 2） | 至少規定「頁首只依 SP5 的 `bookability` 渲染、方案區只依 E31」；或評估把頁首欄位併入 E31 回應、SP5 只留給其他頁面使用（需改 SD-ORDER，可併入 R-2） |
| S9 | 建議 | §10.2 cleanup（第 717 行） | 未寫與 SD-ORDER cleanup 刪 `users` 的先後；`sitter_public_profiles.sitter_id`、`forbidden_keyword_audits.operator_user_id` 皆 FK 到 `users` | 寫明在刪 `users` 之前刪本 SD 各表（子表 → 主表 → 稽核），GCS 前綴在 commit 後刪 |
| S10 | 建議 | §9.3 `public-booking-sitter-avatar`、`public-booking-sitter-area-{n}` | 無頭像時預設頭像是否帶同一 testid、`src` 為何未定；區域文字格式（「臺北市大安區」或「臺北市 大安區」）未定，TS PV-02、J5-11 需斷言 | 預設頭像同 testid 加 `data-default="true"`；區域項文字固定為「{city}{district}」 |
| S11 | 建議 | §9.2 `ORDER_BUSY` 自動重試一次（第 642 行）；TS-018 PM-04 | mock E2E 若只攔截一次 409，自動重試的第二個請求會落到未 mock 的 API，`assertNoUnmockedApi` 失敗 | §10.3 註明 PM-04 須持續回 409（攔截不限次數）並斷言恰 2 次請求 |
| S12 | 建議 | §10.1 `SitterAvatarIntegrationTest`（第 696 行） | TS-018 §4 把「單檔 ≤ 20 MB 但請求 > 21 MB → 400」交給後端整合測試，§10.1 沒列 | 加案例：兩個 part 各 11 MB → 400 `VALIDATION_FAILED` |
| S13 | 建議 | §2.4.2 `SitterStandingQuery.get`「既有，本 SD 沿用不改」（第 99 行）；SD-TRUST CQ-1 | SD-TRUST 將 `kycStatus` 改五值、`verified()` 改名 `kycPassed()`；本 SD 只用 `suspended()`，但「沿用不改」與 SD-TRUST 修訂矛盾 | 改寫為「依 SD-TRUST §2.3.1（`kycStatus` 五值、`suspended()`）；本 SD 只讀 `suspended()`」 |
| S14 | 建議 | SD-TRUST §5.3（第 391 行）「`profiles.version` 保留（SD-SUPPLY 公開檔案使用）」 | 本 SD 的版本欄在新表 `sitter_public_profiles.version`，不使用 `profiles.version`；兩份 SD 各以為對方要用，欄位會永久殘留且無人負責 | 本 SD §5.2 明寫「不使用 `profiles.version`」；SD-TRUST 改為「`profiles.version` 由 SD-IDENTITY 決定去留」 |
| S15 | 建議 | §8.1 頭像（公開 bucket）；NFR-003 CQ-19 | EXIF 移除只在前端（CQ-19 已決）。頭像是全站唯一匿名可讀物件，直接打 API 上傳的 JPEG 會把 GPS 公開；其他私有檔案不受此影響 | 不改決策的低成本補強：SP3 讀檔頭時若 JPEG 含 `Exif` APP1 區段，以「剝除 APP1 段」方式寫入（不解碼像素，符合 SEC-FILE-3 [5]）；或至少在 §11 記錄此殘餘風險 |
| S16 | 建議 | §6.3 SK1 `q` 與 CQ-2（第 507、822 行） | ADMIN 以「皮下」搜尋找不到「皮 下」類既有舊詞（SK2 會 409 但清單搜不到），排查重複時不便 | 維持 CQ-2 建議值即可；409 payload 已帶 `existingKeywordId` / `existingKeyword`，前端 `admin-keyword-error` 文案可附上既有詞，補足搜尋落差 |

### 跨 SD 衝突（需在兩份文件同步）

| # | 文件 | 衝突 | 處理 |
|---|------|------|------|
| X1 | SD-TRUST §5.1、CQ-9 | Flyway `V20261207_10` 同號 | B1：SD-SUPPLY 用 `_2x` |
| X2 | SD-TRUST §5.3、CQ-8 | 兩份 contract 都 DROP `profiles.is_open` | B2：歸 SD-TRUST；SD-TRUST contract 前置加「SD-SUPPLY expand 已套用」 |
| X3 | SD-TRUST 第 105 行 | `findDisplayName` vs `findDisplayNames` | I2 |
| X4 | SD-TRUST 第 9 行 | SD-IDENTITY `SitterProfileQuery.exists` vs `SitterAccountQuery.isActiveSitter` | I2 |
| X5 | SD-TRUST §8.5 M8、M9 | `FavoriteSitterService` / `ReferralService` / `SitterPublicProfileServiceImpl` 改寫責任與條件不一致 | I3 |
| X6 | SD-TRUST §5.3 第 391 行 | `profiles.version` 歸屬 | S14 |
| X7 | SD-TRUST CQ-1 | `SitterStanding` 欄位改名 | S13 |
| X8 | SD-ORDER §8.3 D5、SD-TRUST §8.1 | SC1 分鐘 | I1 |
| X9 | SD-TRUST §2.1（第 56 行）、§6（第 453 行） | 移除 `PUT/GET /api/sitter/kyc/open`：**已在 SD-TRUST 列為刪除**，與本 SD §6.2 末段、§8.4、R-9 一致；前端 `kycApi.ts:163-169` 的呼叫點屬 SD-TRUST M23 / 前端清單 | R-9 改為「已涵蓋（SD-TRUST 752ca6a §2.1、§6）」，無需再協調 |
| X10 | SD-ORDER（Approved）§2.3.5、§2.4、§9.1、§10.4 | R-1、R-2、R-4 | 使用者已決以核准後修訂處理（I4） |
| X11 | SD-GLOBAL-SPEC §3.4、§3.4.1；NFR-003 SEC-AZ-2 [3] | 白名單 `GET /api/sitter/profile/*` → `GET /api/sitters/*/profile`（另加 S7 的 local GET） | 使用者已決（I4、S7） |
| X12 | TS-018 PE-18 | 與前端重編碼矛盾 | I6 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q1 | 2026-12-07「移除 Cf」的決定是否也套用到標籤去重鍵（`TagDedupKey`，PRD BR-2）？套用會讓「老貓​照護」（含零寬空白）與「老貓照護」合併；副作用是以 Cf 組成的 emoji 序列（例：英格蘭 / 蘇格蘭旗幟靠 tag 字元區分）會被視為重複 | 只套用敏感詞比對，標籤去重維持 PRD BR-2 字面（不改已核准 PRD；零寬字元重複只是多一個看起來相同的標籤，無安全影響） |
| Q2 | 敏感詞正規化是否也移除組合用字元 Mn（變體選擇符 U+FE00–FE0F、U+034F 組字連接符等）？Cf 擋不住「皮͏下」 | 移除（只影響比對；NFKC 後中文與常見拉丁字母不含 Mn，誤判風險低）；需同步 PRD-018 BR-13 核准後小修 |
| Q3 | 頭像前端重新編碼的輸出格式：維持原格式（PNG 無損重繪可能 > 2 MB 而被擋）或一律輸出 JPEG（失去透明背景） | 一律 JPEG 品質 0.9、長邊 1024 px；透明區域以白底填滿 |
| Q4 | SD CQ-2：SK1 搜尋用原詞子字串或正規化比對 | 原詞不分大小寫子字串（SD 建議值） |
| Q5 | SD CQ-3：服務區域是否接受「台」寫法別名 | 不接受，API 直送別名 400（SD 建議值） |
| Q6 | SD CQ-4：行政區劃變更後舊名稱是否自動遷移 | 不自動，保母重新選取（SD 建議值） |
| Q7 | SD CQ-6：帳號註銷時頭像物件與公開檔案列的處理 | SD-IDENTITY 註銷流程呼叫 `purgeOnAccountDeletion(sitterId)` 刪物件與列（SD 建議值）；與 SD-TRUST `KycAccountLifecycle.onAccountClosed` 採同一掛勾點 |

---

## 第 2 輪（2026-12-07）

> 受審：`docs/sd/SD-SUPPLY.md`（Draft，commit 094fd98）；同期對照 `docs/sd/SD-TRUST.md`（Draft，7c04d2f）。
> 唯讀查證：`application-prod.yml` / `application-local.yml` 的 `spring.flyway`（未設 `out-of-order`，Flyway 預設 `outOfOrder=false`）；`UserDisplayQuery` / `TransitionalUserDisplayQuery`；SD-ORDER §8.3 D5；`docs/test-scenario/TS-JOURNEY-01-sitter-onboarding.md` 步驟 6、6.5、8 與備註；PRD-018 第 36、114、232 行（2392998 核准後小修已完成）。

### 結論

**Needs Revision**：2 項阻擋、1 項重要、4 項建議；無新的待使用者回答（CQ-7 待 PRD-010，屬既有 Open）。

- **AC 追溯**：PRD-018 23 條 AC 仍 **23 / 23**。
- **第 1 輪處理情形**：B1–B3、I1、I4–I8、S1–S16 都已處理且內容正確（SC1 `58 4 * * *` 不撞 D5；空白字元 regex 和 `TextRules.isBlankChar` 等價；正規化後為空的詞跳過；Cf / Mn 只用在敏感詞比對）。I2(2)、I3 已處理。**I2(1) 沒有實質解決**：新增了 `findDisplayName`，但它「只回公開名稱、退回由呼叫端做」，SD-TRUST 修訂後的寫法正好相反（R2-B1）。B1 照第 1 輪建議分號，但 SD-TRUST contract `_11` < 本 SD `_20`，本 SD 的回填在全新 DB 上會失敗（R2-B2，第 1 輪建議的錯）。
- **跨 SD 已一致**：`isActiveSitter` 語意與共用的過渡類別；`SitterStandingQuery` 五值、`kycPassed()` / `suspended`；`is_open` 只由 SD-TRUST 刪；超量例外 `IllegalStateException`；SC1 回應格式和 KC1 / KC2 一致；排程分鐘三支都不撞。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R2-B1 | 阻擋 | §2.3 DN-1；§2.3 `findDisplayName` 列；§8.4 `TransitionalUserDisplayQuery` 列；R-9 (4)、R-10；SD-TRUST §2.2、§2.4、§7.2、§10.4 TS-J05 Q-2 | DN-1 寫「`findDisplayName(s)` 只回 (1) 公開名稱，第 (2) 步由呼叫端補，SD-TRUST 用 `AccountQuery.fullName`」。SD-TRUST 7c04d2f 寫的卻是「`findDisplayName` 已套用退回規則」「本 SD 不讀 `AccountQuery.fullName`」。結果是飼主停權通知裡，保母的帳號姓名永遠不會被用到，違反 TS-JOURNEY-05 Q-2（使用者 2026-12-07 決定）。另外，DN-1 說「避免 SD-SUPPLY ↔ SD-IDENTITY 循環依賴」的理由不太成立：本 SD 已經依賴 IDENTITY 的 `SitterAccountQuery`，IDENTITY 的 `UserDisplayQuery` 也依賴本 SD 的 `findDisplayNames`，模組層本來就是雙向依賴；在 bean 層面，只要不是同一個 bean 就不會形成循環 | 保留本 SD 的語意（`findDisplayName(s)` 只回公開名稱），並把「完整退回」的唯一實作指定為 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（§8.4 已經改成 `findDisplayNames` → `users.full_name`）。DN-1 第 (2) 步改寫成「需要完整退回的呼叫端一律呼叫 `UserDisplayQuery.sitterDisplayNames`，不自行組合」，刪掉「SD-TRUST 用 `AccountQuery.fullName`」。§2.3 `findDisplayName` 的使用者欄改為「`UserDisplayQuery`（DN-1 實作）」，SD-TRUST 改依賴 `UserDisplayQuery`。R-9 (4) 同步修改。循環依賴的理由刪掉，或改成「退回邏輯集中在一處」 |
| R2-B2 | 阻擋 | §5.1 版號說明與「順序約束」；§5.2；§8.3；R-9 (1)；SD-TRUST §5.3 | 本 SD 寫明「SD-TRUST 刪 `is_open` 的 contract 前置是本檔已套用」，但約定的版號讓這個前置在全新 DB 上不成立：Flyway 依版號執行 `_10` → `_11`（刪 `is_open`）→ `_20`（回填讀 `p.is_open`），`_20` 會失敗。所有用 Testcontainers 從空 DB 起的整合測試都會壞，本機新 DB 也起不來。正式站第二次發布時 `_11` 比已套用的 `_20` 小，在 `outOfOrder=false` 下 Flyway 驗證失敗。§5.1 的「實作日若已有大於本號的版號改為最大號 + 1」管不到別份 SD 的 contract | 主要修法在 SD-TRUST：contract 改成 `V20261207_30`（見 SD-TRUST 審查 R2-B1），本 SD 的 `_20` / `_21` 不用改。本 SD 要改的：§5.1 版號說明和 R-9 (1) 改成「SD-TRUST expand `_10`、contract `_30`」，並加一條通則「contract 版號必須大於第一次發布已套用的最大版號」。另外可以加一道防線：回填把 `p.is_open` 改成 `(to_jsonb(p) ->> 'is_open')::boolean`，這樣欄位已不存在時視為 NULL → `HIDDEN`，不會失敗 |
| R2-I1 | 重要 | §11.3 R 清單（無 TS-JOURNEY-01）；`docs/test-scenario/TS-JOURNEY-01-sitter-onboarding.md` 步驟 6.5、8、備註第 43 行 | TS-JOURNEY-01 步驟 6.5 用 `PUT /api/sitter/profile` 帶 `isVisible:true` 設公開。新的 SP2 會忽略未知欄位，visibility 仍是 `HIDDEN`。步驟 8 開 `/sitter/{id}/profile`（改轉址 `/booking/:sitterId`），並用 `GET /api/sitter/profile/{sitterId}` 斷言 `gated=false`（舊端點刪除、`gated` 移除）。備註第 43 行的「雙重卡控」也是舊模型。這幾點都歸本 SD，但 R 清單沒有列。SD-TRUST §14 只列了 J01 的 KYC 步驟（2–3、6） | R 清單新增 R-8c TS-JOURNEY-01：步驟 6.5 改成 SP2（不含 visibility）+ SP4 `PUBLIC`；步驟 8 改開 `/booking/{sitterId}`、`GET /api/sitters/{sitterId}/profile` 斷言 `bookability=BOOKABLE` 與 `displayName`；刪除 `gated` / `isOpen` 相關敘述與第 43 行舊卡控說明；M23 認領的 `journeys/sitter-onboarding.spec.ts` 同步改寫 |
| R2-S1 | 建議 | §2.5 末段、§8.4 `FavoriteSitterService` / `ReferralService` 列「SD-TRUST M9 …」；R-9 | SD-TRUST 7c04d2f 已經把 M9 併進 M8，並寫明由本 SD 改寫，所以「SD-TRUST M9 改為若同發布則不處理」指向一個不存在的編號。R-9 (1)–(7) 大部分 SD-TRUST 已完成，第 (4) 項的方向還和 SD-TRUST 相反（R2-B1） | R-9 改成「已對齊（SD-TRUST 7c04d2f）」，只留還沒解決的兩項：contract 版號（R2-B2）、DN-1（R2-B1）。§2.5、§8.4 的「M9」改成「SD-TRUST §8.5 M8 已指定由本 SD 改寫」 |
| R2-S2 | 建議 | §11.3 R-12；§5.1 / §6.3 引用 R-12 處 | PRD-018 已在 2392998 完成核准後小修（BR-13 加 Cf / Mn 與「正規化後為空不比對」、§3 改依 token 身分），R-12 還是寫「主流程代寫」 | R-12 性質改成「已完成（PRD-018 2026-12-07 變更紀錄）」 |
| R2-S3 | 建議 | §11.3 R-1 | R-1 寫 SD-ORDER §2.4.2 的 `PublicProfileQuery` 會「正式列入 `sitterExists`、`findDisplayName(s)`、`findVisibleIds`」，少了 `isVisible`（SD-ORDER 已在用）和 `findCards` | R-1 列出完整的六個方法，和 §2.4.1 一致 |
| R2-S4 | 建議 | §11.3 R-7；NFR-003 G-15 | SD-TRUST §14 已把 G-15 的 KYC 部分標成由 SD-TRUST 解決。頭像部分（`uploadAvatar` 採用客戶端 `Content-Type`、per-object 公開 ACL）由本 SD §8.4 刪除，但 R-7 沒寫要更新 G-15 | R-7 補「G-15 頭像部分標記為由 SD-SUPPLY 解決（伺服器判定格式、公開 bucket）」 |

### 跨 SD 衝突（第 2 輪）

| # | 對象 | 衝突 | 處理 |
|---|------|------|------|
| X2-1 | SD-TRUST | `findDisplayName` 退回規則兩份寫法相反 | R2-B1 |
| X2-2 | SD-TRUST | contract `_11` < `_20` | R2-B2（主要在 SD-TRUST 改號） |
| X2-3 | SD-TRUST | 轉介條件：SD-TRUST M8 寫三個條件，本 SD §2.5 寫四個（多 `!locked`） | 以本 SD §2.5 為準，SD-TRUST 改成引用（SD-TRUST 審查 R2-I2）；本 SD 不需要改 |
| X2-4 | TS-JOURNEY-01 | 步驟 6.5 / 8 用已移除的 `isVisible` / `gated` / 舊路徑 | R2-I1 |

### 待使用者回答

無新增。CQ-7（轉介候選的顯示方式）維持 Open，等 PRD-010 核准。

---

## 第 3 輪（2026-12-24，PRD-019 / 010 核准回寫）

> 受審：`docs/sd/SD-SUPPLY.md`（In Review，HEAD fd763ce；`git diff cf0b38f..HEAD`）。同期對照 SD-TRUST、SD-ORDER（In Review）、SD-NOTIFY（In Review）、SD-ERD、00-SD-PLAN、SD-GLOBAL-SPEC §3.4、SD-FRONTEND-SPEC §2.13 / §3 / §5。
> 基準：PRD-019（Approved 2026-12-24，13 條 AC）、PRD-018（**目前 In Review**，2026-12-24 BR-9 例外回寫退回）、PRD-010（**目前 In Review**，2026-12-24 BR-13 核准後修訂退回）。
> 唯讀查證：`db/migration` 最大 `V20261220_10`；`V20260719_03`（`favorite_sitters`，`uk_favorite_owner_sitter`）；`FavoriteSitterService.java`（`removeFavorite` 軟刪除第 122 行、`addFavorite` 第 74–92 行、`listFavorites` 已用 `sitterDisplayNames` 第 48 行）；`FavoriteSitterRepository.softDeleteByPartyId`；`AuthService.java:413-414`；`FavoriteSitterController`（`POST /api/owner/favorites/{sitterId}`、`GET /search`）；`E2eJourneyDataCleanupService.java:107-109`；`frontend/src/routes.tsx:230`；`BottomNav` 現況（SD-FRONTEND-SPEC §3）；`docs/test-scenario/TS-019-favorite-sitters.md`（最後修改 2026-10-24，舊版）。
> 已定案、不列為問題：不做容量控管；不處理同一使用者多裝置自我併發；CQ-10（飼主註銷硬刪除，使用者 2026-12-24）；PRD-019 BR-7 保母清單為 PRD-018 BR-9 例外（使用者 2026-12-24）。

### 結論

**Needs Clarification**：阻擋 1、重要 4、建議 6；待使用者回答 2。

- **本輪性質**：範圍與歸屬登記，不是 PRD-019 的設計。以「範圍 / 歸屬更新」而言可以接受：PRD-019 歸屬、`favorite_sitters` 擁有權、轉介移交 SD-TRUST、§2.5 白名單更正（ULTIMATE，baseline §2.1、PRD-005 BR-7）都正確，和 SD-TRUST §2.2 / §2.6 P10-4、SD-ERD §2.4、00-SD-PLAN 第 14 行一致。
- **AC 追溯**：PRD-018 **23 / 23**（§1 未變動）；PRD-019 **0 / 13**（刻意延後到 §2.6 下一輪）。延後可以接受，但核准只能代表「範圍與歸屬」，不能讓 PRD-019 進入 /dev（見 S1、待回答 Q-A）。
- **F-1~F-7 對 PRD-019 BR 的涵蓋**：BR-1~BR-16 都有對應項目。F-1 的 201 / 200 寫成「待定」，和已核准的 PRD 衝突（I1）。
- **可預約判斷單一來源**：F-2 和 §2.2 都只呼叫 `SitterBookabilityQuery`，沒有自行組合判斷，符合 SD-ORDER §2.4.1 第 429 行。§2.5「現行過渡程式維持」和 SD-ORDER 第 429 行「呼叫端不得自行組合判斷」字面相衝，但屬於已上線的舊程式，見跨 SD 檢查 Z4。
- **現況程式和已核准規格的落差（範圍登記沒寫到）**：(1) 移除是軟刪除，而全表唯一鍵不分軟刪除，移除後再加入同一位保母會撞 `uk_favorite_owner_sitter`，違反 PRD-019 AC-1.6（F-3 有提到，但沒寫既有資料怎麼處理）；(2) `AuthService` 註銷時用 `softDeleteByPartyId` 把**保母**那一方的列也軟刪除，和 PRD-019 BR-10（保母註銷要保留卡片）相反，所以 `FavoriteSitterDto.removed` 分支永遠不會走到。§8.4 沒有列這一點（I2）。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| B1 | 阻擋（流程） | SD-SUPPLY.md:7 表頭「涵蓋 PRD」；:879 R-11 | 表頭寫「PRD-018（Approved 2026-12-07…）」，但 PRD-018 已在 2026-12-24 因 BR-9 例外退回 In Review（PRD-018 第 232 行）。R-11 寫的「PRD-018 BR-9 需回寫例外並退回 In Review（主流程處理）」其實已完成，現在是過時的待辦。依 project-workflow 硬性規則 2，SD 只能依據 Approved PRD；本 SD 的主體（PRD-018）目前沒有已核准的依據 | 表頭改寫為「PRD-018（2026-12-24 核准後回寫中，In Review；BR-9 保母清單例外）」，R-11 改為「已回寫，待使用者重新核准 PRD-018」。PRD-018 重新核准**之後**才核准本 SD |
| I1 | 重要 | SD-SUPPLY.md:127 F-1 | 「200 回既有 / 201 新增或一律 200 待定」：PRD-019 §4.1 步驟 2、BR-3、AC-1.1 / 1.4 / 1.6 已明定新增 201、已存在 200，SD 不能把它列成待定 | F-1 改成「新增 201、已存在 200（PRD-019 BR-3 / BR-6）；回應 body 只含 `sitterId`、`addedAt`（BR-4）」，刪掉「或一律 200 待定」 |
| I2 | 重要 | SD-SUPPLY.md:129 F-3、:133 F-7、:657 §8.4 | 現況有三處和 PRD-019 衝突，但 §8.4 都沒列：(a) `AuthService.java:414` `favoriteSitterRepository.softDeleteByPartyId(userId)` 以 `owner_id = :id OR sitter_id = :id` 軟刪除，保母註銷時飼主清單上的卡片會直接消失（違反 BR-10、AC-2.5）；(b) `removeFavorite` 軟刪除（第 122 行），之後 `addFavorite` 或 `addIfAbsent` 再插入會撞全表唯一鍵：手動加入得到唯一鍵衝突錯誤，送單自動加入的例外被 SD-ORDER 吞掉（違反 AC-1.6「再按 ♥ → 201」）；(c) 已存在的 `is_deleted = true` 列沒有處理方式。F-3 只寫了「需決定硬刪除或 partial unique」 | §8.4 新增 `AuthService.deactivateAccount` / `FavoriteSitterRepository.softDeleteByPartyId` 一列：處置改為呼叫本 SD 的註銷掛勾（F-7），只硬刪除 `owner_id = 註銷者` 的列，保母那一方不動。F-3 補上既有資料的處理方式（見待回答 Q-1）。`removeFavorite` 的軟刪除列入 §8.4，並註明「上線前須修正」 |
| I3 | 重要 | SD-SUPPLY.md:9 表頭「依賴的 SD」；:11「取代」 | 依賴欄沒有加入 PRD-019 新的依賴：SD-ORDER `evaluateAll`（待設計）、SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`、`SitterAccountQuery` 批次版、註銷掛勾。取代欄寫「SD-019 待增補後再取代」，但舊 SD-019 仍是 **Approved**（`SD-019-favorite-sitters.md:8`），內容是軟刪除、「服務中 / 休息中」、Email 搜尋，和 PRD-019 相反 | 依賴欄補上這四項，並標註「待設計」。舊 SD-019 的處理見跨 SD 檢查 Z9 / 待回答 Q-B |
| I4 | 重要 | §2.6、§10 | 可測試性沒有登記：(a) TS-019 是 2026-10-24 的舊版（「服務中」、`favorite-search-*`），PRD-019 核准後還沒重寫，依流程 /ts 要先於下一輪 /sd；(b) `E2eJourneyDataCleanupService.java:108` 由 SD-ORDER §10.4 直接 `DELETE FROM favorite_sitters`，本 SD 接手這張表後應比照 `PublicProfileTestSupport.cleanup` 提供 cleanup；(c) AC-1.5（50 位上限）、AC-2.5（保母註銷）需要 provision 參數（一次塞 50 位收藏、建立已註銷保母），目前沒有 | §2.6 新增 F-8「測試支援」：`FavoriteTestSupport.seed(ownerId, sitterIds)` / `cleanup(userIds)`、`sitter-setup` 或 `owner-setup` 的收藏 provision，並把 SD-ORDER §10.4 cleanup 改為呼叫它；註明下一輪 /sd 以重寫後的 TS-019 為準 |
| S1 | 建議 | SD-SUPPLY.md:119 §2.6 | SD-TRUST §2.6 有「本節只記錄範圍…不是契約」的引言，本 SD §2.6 沒有。表頭若被核准，容易被誤讀成可以依 §2.6 開發 | §2.6 開頭加同樣的引言，再加一句「PRD-019 在下一輪 /sd 核准前不得進入 /dev」 |
| S2 | 建議 | SD-SUPPLY.md:130 F-4 | 手動加入和送單自動加入都是同一位飼主自己觸發，屬於 doc-conventions 定案「不處理同一使用者多裝置自我併發」的範圍。PRD-019 BR-3 只要求「同時發生時仍只留一筆」，唯一鍵加上 `INSERT … ON CONFLICT DO NOTHING` 就能做到；「不得超過 50」是 SD 自己加的要求 | F-4 改成「唯一性由唯一鍵 + `ON CONFLICT DO NOTHING` 保證；上限在自我併發下可能超過 1 筆，依定案不處理」。若仍要用 advisory lock（成本低），註明是選擇性做法，並在 `AdvisoryLockKeys` 登記命名空間 |
| S3 | 建議 | SD-SUPPLY.md:132 F-6 | PRD-019 §4.4 步驟 1 寫「底部導覽『保母』分頁」，但 `BottomNav` 現在只有「通知」一項，其餘 4 項待定（SD-FRONTEND-SPEC §3）。F-6 沒寫入口 | F-6 補上入口：`nav-bottom-sitters`（需要 SD-FRONTEND-SPEC §3 同時定義），或在 BottomNav 定義前暫時把入口放在 `/demo`（比照 `btn-go-preferences`） |
| S4 | 建議 | SD-SUPPLY.md:657 §8.4 `FavoriteSitterService` 列；PRD-019 §9.1 G-2 | 現況欄寫名稱是 `findCards.displayName → sitter.getFullName()` 自己組的。實際程式（`FavoriteSitterService.java:48`）已經改成 `UserDisplayQuery.sitterDisplayNames`，G-2 已經解決 | 現況欄改成「名稱已用 DN-1，只剩 `hidden` 判斷與 KYC」 |
| S5 | 建議 | §2.6 F-1 | 現況端點是 `POST/DELETE /api/owner/favorites/{sitterId}`（path），F-1 寫的是 body `sitterId`。改路徑或改 body 會影響舊前端的部署相容（GLOBAL §3.4「部署相容」），F-1 沒寫 | F-1 的已知約束補上「舊端點路徑與錯誤碼 `FAVORITE_LIMIT_EXCEEDED` → `FAVORITE_LIMIT_REACHED` 的過渡；`GET /api/owner/favorites/search` 刪除後回 404」 |
| S6 | 建議 | SD-FRONTEND-SPEC §2.13 `/owner/favorites` 列 | 舊路由轉址寫成「建議」並登記在全域規格，但決定權在本 SD | F-6 明列「`/owner/favorites` → `/owner/sitters` 轉址」為待確認項，SD-FRONTEND-SPEC 以本 SD 為準 |

### 跨 SD 衝突（第 3 輪）

見 `docs/reviews/_sd-cross-check.md`「PRD-019 / 010 / 020 / 029 回寫（2026-12-24）」Z1、Z4、Z6、Z9。

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | `favorite_sitters` 既有的 `is_deleted = true` 列（包括飼主自己移除的，以及保母註銷時被 `softDeleteByPartyId` 連帶軟刪除的）改成硬刪除語意時怎麼處理？兩種來源事後無法區分 | 遷移時一律硬刪除 `is_deleted = true` 的列。因為尚未上線，只影響測試資料；代價是保母註銷時被誤刪的卡片不會恢復（違反 BR-10 的只有舊資料） |
| Q-B（與 SD-TRUST 共用） | 本輪核准的意義：只核准「範圍 / 歸屬 / §2.5 更正」，還是要等 PRD-019 細部設計完成才核准？ | 只核准範圍與歸屬；§2.6 明寫「不是契約、不得進入 /dev」；PRD-019 的 API / DDL 下一輪 /sd 另外送審。同時把舊 SD-019 表頭加註「需求已由 PRD-019（2026-12-24）取代，只作現況參考」（狀態改 Superseded 由使用者決定） |

---

## 第 4 輪（2026-12-24，delta 複審 `bb095f3..a680dd7`）

> 範圍：只看 a680dd7 對 SD-SUPPLY 的變動（表頭、§2.2、§2.5、§2.6 引言 / F-1 / F-3 / F-4 / F-6 / F-8 / F-9、§8.4 三列、R-11、CQ-7 / CQ-11 / CQ-12）。
> 唯讀查證：`FavoriteSitterService.java:48`、`:122`；`AuthService.java:414`；`AdvisoryLockKeys.java`（只有 7001 / 7002）。

### 結論

**可核准（待上游）**：第 3 輪 B1、I1~I4、S1~S6、Q-1、Q-B 全部處理，未發現新問題。PRD-018 AC 23 / 23 維持；PRD-019 0 / 13 依 §2.6 延後（可接受）。依硬性規則 2，須等 PRD-018 重新核准後才能核准；核准只涵蓋範圍與歸屬。

### 第 3 輪項目核對

| # | 結果 | 位置 |
|---|------|------|
| B1 | 已解決 | SD-SUPPLY.md:5、:7、:885 R-11 |
| I1 | 已解決 | SD-SUPPLY.md:129 F-1 |
| I2 | 已解決（§8.4 兩列「上線前必修」、F-9） | SD-SUPPLY.md:662、:663、F-9 |
| I3 | 已解決（依賴欄補四項；SD-019 已 Superseded） | SD-SUPPLY.md:9、:11 |
| I4 | 已解決（F-8） | SD-SUPPLY.md F-8 |
| S1 | 已解決 | SD-SUPPLY.md:121 |
| S2 | 已解決（F-4 不做、不新增命名空間；與 GLOBAL §2.3 登記表一致） | SD-SUPPLY.md:132 F-4 |
| S3 / S6 | 已解決（入口暫放 `/demo` `btn-go-owner-sitters`；`/owner/favorites` 以本 SD 為準） | F-6；SD-FRONTEND-SPEC §2.13 |
| S4 / S5 | 已解決 | SD-SUPPLY.md:661；F-1 |
| Q-1 / Q-B | 已決（CQ-11 / CQ-12） | SD-SUPPLY.md:910、:911 |
