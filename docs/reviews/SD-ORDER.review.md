# SD-ORDER 審查紀錄

> 受審：`docs/sd/SD-ORDER.md`（In Review，2026-12-20 核准後修訂：熟客名單（保母登錄）免填 `SITTER_LISTED`），連同 `docs/sd/SD-ERD.md`、`docs/sd/00-SD-PLAN.md` 的同批修改；分支 `docs/sd-order-sitter-listed`，HEAD `00b1e1f`，範圍 = `git diff main..HEAD -- docs/sd`。
> 先前審查紀錄：`SD-ORDER.data.review.md`、`SD-ORDER.api.review.md`（2026-11-22，第 1 輪，已全數處理）。本檔從熟客名單修訂開始記錄。
> 基準（皆 Approved 2026-12-19）：PRD-001 §9.3 X-4 / X-5、BR-12、BR-14、BR-22~31、CQ-20~29；baseline §1.2（第 40 行）、§3.5、§6、CQ-59、CQ-67；PRD-005 §4.3、§4.4、BR-13、BR-20、BR-24、EX-25、AC-3.1 / 3.5 / 3.6 / 3.7；PRD-006 §4.2、BR-1~3、AC-1.3。
> 使用者 2026-12-20 已決，不列為問題：過渡 bean `TransitionalRegularListQuery` 回 false 控制生效；R1 至少比 R2 早一次部署；CQ-52 預約頁不顯示免填說明；SD-ERD 無狀態欄、隨各 SD 核准。doc-conventions 的三項產品決策同樣不列。
> 唯讀查證：`db/migration`（最大 `V20261212_40`；所有本地分支都沒有更大的版號）；`V20261122_01__order_rebuild.sql:45、66–68`（`questionnaire_exempt_reason VARCHAR(24)`、現行約束）；`QuestionnaireExemptReason.java`（兩值）；`BookingRules.questionnaire`、`BookingOrchestrator.java:219`、`BookingContextService.java:46–50`；`TransitionalGatekeeperQuery.java`、`GatekeeperRule.java`；`frontend/src/pages/client/PublicBookingPage.tsx:103–107、227、253–270、489`；`SitterOrderDetail.tsx:220`；`architecture/OrderAggregateArchTest.java`；TS-005 / TS-006（X-6 / X-7 尚未修訂，屬 TS 範圍）。

---

## 第 1 輪（2026-12-20，熟客名單核准後修訂）

### 結論

**需修正**：0 項阻擋、2 項重要、7 項建議；1 題待使用者回答。依呼叫方指示，本輪不修改受審文件（表頭狀態維持 `In Review`，CQ 未寫入 §12）。

- **X-4 逐項落實**：M23（改為 BR-29 遷移後刪除）、E1 / §3.4 對照表與優先序、`ck_orders_questionnaire`（§5.1.1 註記 + §5.1.1b）、E31 `questionnaire.exemptReason`、E2 `questionnaireExemptReason`、E5、`ORDER_CREATED` payload、§2.2 / §2.4.2 / §8.4.1 依賴表、`BookingQuestionnaireIntegrationTest` 改寫（刪除「舊 `NO_QUESTIONNAIRE` 無效」，改驗名單免填；遷移案例依修訂後的 PRD-005 AC-3.7 歸 SD-IDENTITY）、§9.2 文案「免填：熟客名單」、§1 AC 對應，**全部都有對應修改**。X-5：列舉值、`GATEKEEPER_RULE`（`target_email`、`BLACK` / `WHITE`）、ER 圖、新實體，**全部都有對應修改**。
- **AC 追溯**：本輪受影響的 4 條（PRD-005 AC-3.1、3.5、3.7；PRD-006 AC-1.3）**4 / 4** 都有 API、欄位、測試類別；PRD-005 子模組 3 仍是 8 條，全文 AC 總數 156 不變。AC-3.7 五個情境逐一對到 `BookingQuestionnaireIntegrationTest` 的 (1)~(6)：情境 1 的「先加入、後以不同大小寫註冊」依賴 SD-IDENTITY 正式實作，交給 SD-IDENTITY 與 TS-005（X-6），合理。AC-1.3 情境 4（移出名單後標籤不變、無熟客標記）由 `EvaluationQueryIntegrationTest` 的「E5 不呼叫 `RegularListQuery`」涵蓋。testid 都沿用既有的（`public-booking-question-*`、`sitter-order-eval-questionnaire-exempt-label`、`sitter-order-eval-regular-badge`），沒有新增需求。
- **遷移 `V20261220_10`**：版號接在 `V20261212_40` 之後，本地所有分支都沒有衝突的版號。在同一個 `ALTER TABLE` 內以同名 DROP / ADD、單一交易執行，新約束是舊約束的超集，可相容前一版程式。`VARCHAR(24)` 足夠；`lock_timeout` 已設定；沒有 contract 遷移的理由成立。
- **R1 → R2 的風險**：R2 滾動切換時，舊 revision 就是 R1，R1 的 `QuestionnaireExemptReason` 已經認得 `SITTER_LISTED`，所以「舊程式讀到未知列舉值 → 500」的風險**被完全排除**。全系統讀這欄的實體只有 `Order` 一個，沒有其他列舉映射。R1 部署後、R2 之前若退回 R1 之前的版本也安全，因為約束保持擴張、表裡沒有 `SITTER_LISTED` 列，測試資料端點也不能寫入免填原因。R2 之後只能 forward fix，SD 已寫明。**留下的缺口**在 R2 對 `gatekeeper_rules` 的修改，見 I2。
- **`RegularListQuery` 契約**：參數 `(sitterId, ownerUserId)` 取自 token；`SUPPORTS` 唯讀交易；DB 例外照常往外拋；帳號不存在或已註銷時回 false；呼叫端只限 OWNER token。這些與 `GatekeeperQuery`「傳 id、由 SD-IDENTITY 解析當下 Email」的設計一致，足夠讓 SD-IDENTITY 實作。只差介面所在的套件與正規化的寫法（S2），以及缺少依賴方向的 ArchUnit 規則（S1）。
- **409 `QUESTIONNAIRE_CHANGED` 用於「開頁後被移出名單」**：符合 PRD-005 BR-24 (b) 與 EX-25（送單當下有必填題沒答 → 409），不需要新的錯誤碼。但前端照現況會陷入 409 迴圈（I1）；只有非必填題時的結果另列 Q1。併發方面，送單和名單異動同時發生時，以交易 B 讀到的那一刻為準，可以接受（S5）。
- **範圍**：word-diff 逐段檢查，除了熟客名單相關段落，只有兩處連帶修改：§4.1 序列圖把「題目」從唯讀查詢移到短路步驟；§10.4 cleanup 加上熟客名單項目。兩者都屬於本次範圍。沒有改到其他已核准的設計。SD-ERD 草案與 PRD-001 BR-14~16、BR-23、BR-25、BR-28~31 一致。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| I1 | 重要 | §3.4 第 600 行「被移出名單 → … 409 `QUESTIONNAIRE_CHANGED`（…沿用 PRD-005 BR-24 / CQ-9 既有處理，前端重新載入問卷）」；§9.2 沒有對應規則；現況 `PublicBookingPage.tsx:107`、`:227`、`:253–270`、`:489` | SD 把「前端重新載入問卷」當成既有行為，但 §9.2 從沒定義過；現況前端的問卷區也做不到。`questionnaireRequired = isOwner && !!ctx?.questionnaire?.required` 只看 E31。開頁時在名單上 → `required=false`，所以問卷區不渲染（第 489 行）、送單不帶 `answers`（第 227 行）。收到 409 後只會 `setQuestionsOverride`，`questionnaireRequired` 仍是 false，所以問卷不出現，再按送出又是 409（每次換新 key），飼主會卡在這裡直到重新整理頁面。保母在開頁後才新增必填題（原本 `NO_ACTIVE_QUESTIONS`）也會走同一條路，這是既有缺陷，但本次修訂讓它成為 PRD-005 AC-3.7 情境 3 的正常路徑 | §9.2 補一條：「E1 回 409 `QUESTIONNAIRE_CHANGED` 時，以 `payload.questions` 渲染問卷並**視為需填**，不論 E31 的 `required`；保留仍有效的答案（PRD-005 EX-25 文案）；不自動重送」。也可以同時 invalidate `booking-context`，但不能只靠重抓 E31，因為重抓時名單可能又變了。§10 補前端元件測試：E31 回 `required=false`、送單 409 之後出現 `public-booking-question-*`，且補答後的請求帶有 `answers`。M34 一併列入 `PublicBookingPage.tsx` |
| I2 | 重要 | §8.5 R2 列與第 2165 行；§5.1.1b「回滾邊界」（R1 是 R2 的退回目標）；§2.4.2 `GatekeeperQuery`「改存 Email 後簽名不變」；現況 `TransitionalGatekeeperQuery`、`GatekeeperRule.targetUserId`（`nullable = false`） | §8.5 以「R1 是 R2 出問題時可以退回的版本」作為拆分理由，但只保證了 `orders` 這一側。R1 仍跑 `TransitionalGatekeeperQuery`，讀 `gatekeeper_rules.target_user_id`。如果 R2 依 PRD-001 BR-31 把門禁改存 Email（PRD-001 BR-29 允許 BR-31 與 BR-30 同一次發布），可能發生兩種情況：(a) 刪除或改名 `target_user_id` → R2 滾動切換期間仍在服務的 R1 instance，以及退回 R1 之後，E1 / E31 / SP5 全部 SQL 錯誤 500。(b) 把 `target_user_id` 改成可為 NULL 並寫入只有 Email 的新規則 → R1 的 `Objects.equals(r.getTargetUserId(), viewerId)` 在匿名（`viewerId = null`）時對 NULL 列成立，**匿名訪客會被判成在全域黑名單或白名單上**（推測性，依現行程式推論）。這兩種情況都會讓「R1 可退回」不成立 | §8.5 補一條對 SD-IDENTITY 的約束：「R2 對 `gatekeeper_rules` 的修改必須讓 R1 照常讀取：`target_user_id` 保留、不刪不改名；新增的只有 Email 的規則不得讓 R1 的比對誤判（例：R2 期間舊欄寫入哨兵值或照樣寫帳號 id，或者 R1 先把 `TransitionalGatekeeperQuery` 改成 `viewerId == null` 時不比對）。contract（刪除 `target_user_id`）必須晚於 R2 至少一次部署」。如果 SD-IDENTITY 選擇 BR-31 不跟 R2 同批，也在此寫明。最省事的做法是 R1 順手把 `TransitionalGatekeeperQuery` 的 null 比對修掉（一行，零行為差異） |
| S1 | 建議 | §2.2 第 278 行「不讀 `gatekeeper_rules` 與熟客名單表（PRD-001 BR-28）」；§10.3 `OrderAggregateArchTest` | BR-28「不直接讀表」目前只靠文字約束，`OrderAggregateArchTest` 只守護「訂單 Repository 只能被 order 套件使用」，反方向沒有守護。現況 `GatekeeperRuleRepository` 只被過渡類別使用，R2 之後很容易有人在 `application/service/order/**` 直接注入熟客名單 Repository | `OrderAggregateArchTest` 加一條規則：`application.service.order..` 不得依賴 SD-IDENTITY 的門禁 / 熟客名單 Repository 與實體（過渡套件 `application.port.transitional..` 除外），測試欄註明 PRD-001 BR-28 |
| S2 | 建議 | §2.4.2 `RegularListQuery` 列 | (1) 只寫了過渡類別的套件，沒寫介面放哪裡；應比照 `GatekeeperQuery` 放在 `application/port/RegularListQuery`，否則 SD-IDENTITY 實作時可能放進自己的套件，造成 order 依賴 identity 的 service 套件。(2) 「單次查詢（帳號 Email JOIN 名單）」隱含假設 `users.email` 已經正規化。現有 migration 沒有 `lower(email)` 唯一索引，舊帳號的 Email 可能有大小寫，直接 JOIN 會漏判。PRD-001 BR-14 要求「以帳號當下的**正規化** Email 比對」 | (1) 寫明介面套件，SD-IDENTITY 的正式實作放在自己的套件、實作此 port。(2) 把「JOIN」改成語意描述：「對帳號 Email 套用 SD-GLOBAL-SPEC §2.7 / PRD-000 的同一個正規化函式後，比對名單的 `target_email`；不假設 `users.email` 已正規化」。實際做法（SQL `lower(trim())` 或先回填）交給 SD-IDENTITY 決定 |
| S3 | 建議 | §10.4（測試支援）；§8.5 最後一條 | TS-005（X-6）的 AC-3.7 與 TS-006（X-7）的 AC-1.3 情境 4 需要「把某個 Email 加入熟客名單」，而 TS-005 第 217 行記載 `sitter-setup` 只能造黑 / 白名單。SD 沒說明 E2E 要怎麼造名單：用保母 token 打 SD-IDENTITY 的正式 API，還是加 `sitter-setup` 參數。另外情境 1「加入時尚未註冊、之後以不同大小寫註冊」依賴 `provision-account` 走與 PRD-000 相同的 Email 正規化 | §10.4 補一列：「熟客名單項目一律以保母 token 呼叫 SD-IDENTITY 熟客名單 API 建立（R2 起），`sitter-setup` 不新增名單參數；`provision-account` 的 Email 必須經同一個正規化函式（AC-3.7 情境 1）」。這樣 TS 撰寫時不必回頭問 |
| S4 | 建議 | SD-ERD §變更紀錄 2026-12-20 列「本次隨 SD-ORDER 核准後修訂一併核准，使用者 2026-12-20」 | 使用者決定的是規則「SD-ERD 隨各 SD 核准」，SD-ORDER 目前仍是 In Review。這句話讀起來像 SD-ERD 的修改已經核准了 | 改成「隨 SD-ORDER 核准後修訂一併核准（待使用者核准 SD-ORDER）」；SD-ORDER 核准時再由主流程把這句改成完成式 |
| S5 | 建議 | §3.4「送單當下判定」 | 沒有寫明送單與名單異動同時發生時怎麼處理。交易 B 在 READ COMMITTED 下只讀一次名單、不加鎖，保母在交易進行中新增或刪除名單時，結果取決於讀取的那一刻，兩種結果都符合 PRD-001 CQ-20。寫清楚可以避免實作者加鎖，也避免審查時被當成競態 | 補一句：「名單只在交易 B 讀一次、不加鎖；同時發生的名單異動，以讀到的結果為『送單當下』，不重試、不檢查」 |
| S6 | 建議 | §4.1 序列圖第 757–760 行 | 圖上的「熟客？ → isListed → 題目」畫在 `COUNT PENDING` / 月額度之前，但 §6.3 E1 的判斷順序把問卷放在 `INVALID_VISIT_DATE` 之後；現況程式（`BookingOrchestrator.java:219`）也是在日期檢查之後才呼叫。照圖實作，會在 403 / 422 早退的請求上多做一次跨模組查詢 | 把這三個步驟移到 `COUNT confirmed_at` 之後，或加註「於判斷順序的問卷步驟才讀取」 |
| S7 | 建議 | §5.1.1b SQL 第 1 行與「交易與鎖」 | (1) 2026-12 之後的遷移檔（`V20261207_*`、`V20261212_*`）都用 `SET lock_timeout`，本檔用 `SET LOCAL`。在 Flyway 的單一交易裡兩者效果相同，但風格不一致。(2) 等待 `ACCESS EXCLUSIVE` 時，舊 revision 後續對 `orders` 的查詢會排在這個鎖請求後面，最壞會卡住 10 秒。以現在的流量可以接受，但文件只寫了「遷移失敗不會無限等待」 | (1) 統一用 `SET lock_timeout`（或在檔頭註明兩者都可）。(2) 「交易與鎖」補一句：鎖等待期間，舊 revision 讀寫 `orders` 最多延遲 `lock_timeout`。 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q1 | 飼主開頁時在熟客名單上（看不到問卷），送單前被保母移出名單，而保母當下的啟用題目**全部是非必填**：依 PRD-005 BR-24，沒有必填題缺答就不回 409，所以 E1 會回 201、`COMPLETED`，答案快照是全部空白的題目，飼主從頭到尾沒看過問卷，保母在評估頁看到「已作答」但全是空的。（保母在飼主開頁後才新增非必填題、原本 `NO_ACTIVE_QUESTIONS` 的情況，是同一條既有路徑。）要不要改成回 409 讓飼主看到問卷？ | **維持 PRD-005 BR-24 現行規則，不改**：非必填題本來就允許留空，這個情境需要「開頁到送單之間剛好被移出」加上「全部是非必填題」兩個條件同時成立；要改就得動 Approved 的 PRD-005 BR-24 與 AC-3.6，不值得。SD §3.4 補一句說明這個結果，避免測試時被當成 bug |

### 跨 SD 衝突 / 交接

- **SD-IDENTITY（尚未撰寫）**：須接住 I2（R2 不得讓 R1 讀不到 `gatekeeper_rules`、匿名 NULL 比對）、S2（介面套件、正規化比對不假設 `users.email` 已正規化）、S3（名單 API 供 E2E 造資料、`provision-account` 正規化）、§10.4 cleanup 加入熟客名單項目，以及版號必須大於 `V20261220_10`。
- **TS-005（X-6）/ TS-006（X-7）**：尚未修訂。PB-86~91 仍對應舊的 AC-3.7 情境，第 217 行仍寫「舊 `NO_QUESTIONNAIRE` 規則無效」，都必須在 R2 發布前依修訂後的 PRD-005 / PRD-006 改寫（PRD-001 §9.3 第 4 點）。
- **前端**：I1 的修正會改到 `PublicBookingPage.tsx`，與 R1 一起發布（M34 擴充）。

---

## 第 2 輪（2026-12-20，複審 commit `6498550`）

> 範圍：`git diff 00b1e1f..6498550 -- docs/sd`（SD-ORDER 29 行、SD-ERD 1 行）。Q1 由使用者 2026-12-20 決定維持 PRD-005 BR-24。
> 補查：`application-prod.yml` 的 `spring.flyway.url`（Flyway 走自己的 Session Pooler 連線，不經 Hikari）；`V20261122_01` 第 1 行與 SD-ORDER §5.1 第 937 行的「必須用 LOCAL」；§13 2026-11-22「§5.1 遷移第 0 行改 `SET LOCAL lock_timeout`」（使用者核准的實作回饋）。

### 結論

**需修正**：0 項阻擋、1 項重要、2 項建議。第 1 輪的 I1、I2、S1~S6、Q1 都已解決。N1 是第 1 輪 S7 (1) 給錯建議造成的文件自相矛盾，**由審查方撤回該建議**。N1 改完即可核准，N2、N3 不擋核准。

### 第 1 輪逐項確認

| # | 狀態 | 確認內容 |
|---|------|---------|
| I1 | 已解決 | §9.2 新增「409 `QUESTIONNAIRE_CHANGED` 的處理」：以 `payload.questions` 渲染、一律視為需填、保留有效答案、EX-25 文案、不自動重送、新 key 帶 `answers`、不能只依重抓的 E31。§3.4 改成引用 §9.2。M34 與 §8.5 R1 列入 `PublicBookingPage.tsx`。§10.3 新增 `PublicBookingPage.test.tsx` 三個案例（`SITTER_LISTED`、`NO_ACTIVE_QUESTIONS`、不自動重送），與現況程式的缺口（第 107、227、489 行）逐一對上 |
| I2 | 已解決（附 N2） | §8.5 新增「R2 對 `gatekeeper_rules` 只能擴張」：不刪不改 `target_user_id`、contract 至少晚 R2 一次部署、BR-31 不同批時同樣適用。R1 修正 `TransitionalGatekeeperQuery` 的 `viewerId = null` 比對（M34、§8.5 R1）。匿名在白名單模式下仍被擋（`whiteMode` 不依檢視者判斷），行為不變。關於「NULL 列在 R1 上不生效」的描述不夠精確，見 N2 |
| S1 | 已解決 | §10.3 `OrderAggregateArchTest` 新增規則：`application.service.order..` 不得依賴 `GatekeeperRuleRepository`、`GatekeeperRule` 與 R2 的名單 Repository / 實體，過渡套件除外，並註明 BR-28 |
| S2 | 已解決 | 介面放在 `application/port/RegularListQuery`，SD-IDENTITY 實作 port；比對寫明「套用同一個正規化函式、不假設 `users.email` 已正規化」，做法交給 SD-IDENTITY 決定 |
| S3 | 已解決 | §10.4 新增一列：用保母 token 呼叫名單 API 造資料，`sitter-setup` 不新增參數，`provision-account` 的 Email 要正規化 |
| S4 | 已解決 | SD-ERD 措辭改為「待隨 SD-ORDER 核准；核准時由主流程改為完成式」 |
| S5 | 已解決 | §3.4 新增「與名單異動同時發生」：只讀一次、不加鎖、不重試，且禁止實作加鎖 |
| S6 | 已解決 | §4.1 兩個 COUNT 移到前面，並加註「以下三步於問卷步驟（`INVALID_VISIT_DATE` 之後）才讀取」；內文也同步，與 `BookingOrchestrator.java:219` 一致 |
| S7 | (2) 已解決；(1) **撤回**，見 N1 | 鎖等待最多延遲 10 秒的影響已補上。(1)「改用 `SET lock_timeout`」是第 1 輪的錯誤建議 |
| Q1 | 已解決 | §3.4 新增一段：送單前被移出名單、且題目全為非必填 → 201 `COMPLETED`、答案全空，屬預期行為，`NO_ACTIVE_QUESTIONS` 加非必填題的情況同此；標註「已決（使用者 2026-12-20）」 |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| N1 | 重要 | §5.1.1b SQL 第 1353 行 `SET lock_timeout = '10s';` 與第 1363 行「與 2026-12 之後的遷移檔一致（…與 `SET LOCAL` 效果相同）」；§11.4 第 2419 行；對照 §5.1 第 937 行與 §13 2026-11-22 | 這是第 1 輪 S7 (1) 的錯誤建議造成的。同一份 SD 的 §5.1 第 937 行明訂「必須用 LOCAL，否則 commit 後設定留在連線上被連線池重用」，§13 也記錄了使用者 2026-11-22 核准把遷移第一行改成 `SET LOCAL`。現在 §5.1.1b 改成 session 級 `SET`，文件內部互相矛盾。實際風險：prod 的 Flyway 走 Supabase Session Pooler（`application-prod.yml` 的 `spring.flyway.url`，port 5432），session 級設定在 Flyway 連線關閉後，是否會隨 pooler 的 server connection 留給下一個 client，取決於 Supavisor 的 reset 行為（推測性，未查證）。`SET LOCAL` 隨交易結束失效，不受這點影響。其他模組 2026-12 的遷移檔用 `SET`，是那些 SD 自己的選擇，不構成本 SD 改寫規則的理由 | §5.1.1b SQL 改回 `SET LOCAL lock_timeout = '10s';`，刪除第 1363 行「`SET lock_timeout` 與 2026-12 之後的遷移檔一致…」這句，改寫成「依 §5.1 使用 `SET LOCAL`」。§11.4 第 2419 行「遷移第一行 `SET lock_timeout`」改成 `SET LOCAL`。§13 第 1 輪修正紀錄的 S7 一併更正 |
| N2 | 建議 | §8.5「R2 對 `gatekeeper_rules` 只能擴張」中「代價是 R1 上這些新規則不生效」 | 對黑名單來說，「不生效」的描述正確；對**白名單**來說不精確。R1 判斷白名單模式用的是 `anyMatch(global && WHITE)`，與 `target_user_id` 無關。所以 R2 新增的只有 Email 的全域白名單規則，在 R1 上**會啟用白名單模式**，卻不會讓任何人符合，結果是白名單上的飼主在 R1 期間被擋，而不是「規則不生效」。如果某位保母的全域白名單全是 R2 之後新增的，R1 期間所有登入飼主都會被擋。影響只在切換期間或退回 R1 時，可以接受，但文件應該寫清楚 | 把那句改成：「黑名單的 NULL 列在 R1 上不生效；白名單的 NULL 列會讓 R1 進入白名單模式、但無人符合，名單上的飼主在 R1 期間被擋（偏嚴格）」。如果要兩者都偏寬鬆，R1 的過渡類別可以先濾掉 `target_user_id IS NULL` 的列再判斷，二選一並寫明 |
| N3 | 建議 | M34、§8.5 R1（`TransitionalGatekeeperQuery` 的 `viewerId = null` 修正）；§10.3 | R1 修改了門禁判斷的程式，但 §10.3 沒有對應的測試。現況 `target_user_id` 是 NOT NULL，正常流程造不出 NULL 列，這個修正在 R2 之前無法用 E2E 驗證 | §10.3 在 `BookingContextIntegrationTest`（或新增一個單元測試）補一條：以原生 SQL 放寬約束、插入 `target_user_id` 為 NULL 的全域黑名單列 → 匿名 E31 仍為 `BOOKABLE`，登入飼主也不受影響。若不想在測試中改約束，可以用 mock Repository 的單元測試 |

### 待使用者回答

無。

### 跨 SD / 交接（更新）

- SD-IDENTITY 交接清單已寫在 SD-ORDER §8.5、§2.4.2、§10.4，第 1 輪列的項目都有落點；N2 的白名單行為一併交給 SD-IDENTITY 決定。
- TS-005（X-6）/ TS-006（X-7）仍未修訂，狀態同第 1 輪。

---

## 第 3 輪（2026-12-24，PRD-020 併入回寫）

> 受審：`docs/sd/SD-ORDER.md`（In Review），分支 `docs/prd-019-020-010-rewrite`，HEAD `fd763ce`，範圍 = `git diff cf0b38f..HEAD -- docs/sd/SD-ORDER.md`（§1.10、§2.3.4 E28、§2.4.1 批次版註記、§4.5、§6.3 E2 / E27 / E28 / E29、§7.1、§7.2、§8.4.2 M35 / M36、§9.1–§9.4、§10.3、§11.4、§12 CQ-53 / CQ-54）。
> 基準：PRD-020（Approved 2026-12-24，含核准後修訂 EX-2）；baseline（Approved）；SD-GLOBAL-SPEC §2.8（分頁全域上限 100、模組可訂更小）；SD-FRONTEND-SPEC §2.13。PRD-010、PRD-014 為 In Review。
> 使用者已決、不列為問題：CQ-53（`/admin/*` 一律 `RequireRole` 導回）、CQ-54（舊資料依據退回 `adjustment_basis`、否則「（未記錄）」）、PRD-020 CQ-1~14。
> 唯讀查證：`db/migration` 最大版號 `V20261220_10`；Flyway 未設 `outOfOrder`（預設 false）；`AdminOrderService.java:60`（`MAX_PAGE_SIZE = 50`）、`:207–212`（現況依據只讀 `adjustment.basis`）、`:229`（`now = clock.now()`）、`:295`（`completedAt = now`）、`:312`（payload 已有 `basis` 鍵，未手動調整時值為 null）、`:316`（`ORDER_MEDIATED` 傳 `NotificationParams.empty()`）；`OrderLogWriter.java:50`（log `createdAt = OffsetDateTime.now(clock)`，另取一次時間）；`frontend/src/pages/admin/AdminTasksPage.tsx:12`（已有 `OPEN` / `RESOLVED` 選擇）；`frontend/src/routes.tsx:262–273`（沒有 `/admin/sitters` 路由，也沒有 catch-all）；`RequireRole.tsx:15`（導回 `/demo`）；`deploy.yml`（同一個 job 內先 Cloud Run、再 Firebase Hosting）；`docs/test-scenario/TS-020-admin-dashboard.md`（仍是舊版「內部信用指標」，未依新 PRD-020 重寫）；`SD-FULFILL.md:1091`。

### 結論

**需修正**：0 項阻擋、3 項重要、7 項建議、3 項待使用者回答。

- 追溯：PRD-020 AC 21 / 21 都列在 §1.10（8 + 8 + 5），各有後端測試類別或 TS-020 畫面驗證。EX-1~EX-21 都對到 E29 錯誤順序（§6.3 第 1759 行）或 §9.4 文案。沒有新錯誤碼，§6.5 不需要修改。
- 安全：E16 / E27 / E28 / E29 角色由 `@PreAuthorize` 擋（G3 `ROLE_MISMATCH`）；E29 的 G5 範圍外 403 排在欄位驗證與狀態檢查之前，符合 EX-3。E2 `mediation` 只露出 PRD-020 BR-15 指定的欄位（`outcome`、`mediatedAt`、`basis`、`adjustments[]`），不含 ADMIN 身分與 log 其他 payload，可以接受。
- 資料：不新增遷移。`resolved_at`、`ux_payments_adjustment_manual`、`ix_order_logs_action`、`adjustment_basis` 都已存在於 §5.1。E28 上限 50 符合 GLOBAL §2.8「模組可訂更小上限（例：SD-ORDER 50）」，AC-1.3 用 `size=101` 測試仍得 400。
- 滾動部署：`adjustment.basis` 退回機制方向正確（先後端、再前端，M36 再收回）。E2 / E27 / E28 只是新增欄位，舊前端不受影響。舊程式搭配新範本、新程式搭配舊範本都能渲染（SD-NOTIFY §5.4，已對照 `NotificationTemplateRenderer` 未引用鍵只記 WARN）。
- 併發：E29 / E16 沿用訂單鎖與三段式冪等，沒有新的鎖或 TOCTOU。

**與上游核准狀態的關係**：本 SD 新增內容只依 PRD-020（Approved），沒有依 PRD-010 / PRD-014 的規格內容；§2.4.1 第 429 行的批次版只是待設計註記，不是規格。所以依硬性規則 2，**本 SD 可以單獨核准**。但 AC-3.1 的通知文案「結果：已結案 / 已取消」要靠 SD-NOTIFY `V20261224_10` 才成立，而 SD-NOTIFY 必須等 PRD-014、PRD-010 核准（見 SD-NOTIFY 第 5 輪 B1），發布上有耦合，見 O-2。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| O-1 | 重要 | §1.10 第 256 行「TS-020（依 PRD-020 重寫）」；§10.3 | `docs/test-scenario/TS-020-admin-dashboard.md` 仍是舊版（內部信用指標、3 個 Scenario），PRD-020 §9.2 要求的重寫還沒做。流程原本是 `/ts` 在 `/sd` 之前，所以目前無法核對 TS 需要的 testid 與造資料能力，例如：DISPUTED + `SUBMITTED` 退款、`IN_PROGRESS` 行程、兩個 ADMIN 帳號、FREE + 鎖定保母。§10.4 的 provision 看起來足夠（ADMIN 角色、`inspect` 含 `adminTasks.resolution` / `resolvedAt` 與通知 `emailStatus`），但沒有 TS 可以確認 | 先跑 `/ts` 重寫 TS-020，再核准本 SD；或核准時註明「TS-020 撰寫若需要新 testid 或 provision 參數，以核准後修訂處理」 |
| O-2 | 重要 | §8.4.2 M35 第 2174 行「與 SD-NOTIFY `V20261224_10` 同一次發布（…兩者先後不影響）」；§1.10 AC-3.1 | 「先後不影響」只代表不會出錯，不代表 AC 成立：M35 先上、`V20261224_10` 沒上的話，`ORDER_MEDIATED` 會渲染成舊文字「平台已完成此訂單的調解」，AC-3.1 不通過。SD-NOTIFY 要等 PRD-014 / PRD-010 回到 Approved 才能核准，所以 M35 可能比範本早準備好 | M35 加一句：「AC-3.1 的驗收以 `V20261224_10` 已部署為前提；SD-NOTIFY 未核准時 M35 可以先發布，但 TS-020 AC-3.1 延到範本上線後驗收」；或請使用者決定 SD-NOTIFY 的 `ORDER_MEDIATED` 部分先單獨核准（Q-1） |
| O-3 | 重要 | §9.1 第 2235 行 `/admin/orders/:orderId` 的 API 欄（只列 E27、E10、E12、E13、E16、E29）；SD-FULFILL 第 1091 行「其餘 PRD-020 改寫時定義」 | PRD-020 §4.3 第 2 點要求唯讀顯示「行程與已送出的照護日誌（PRD-008、PRD-022）」。E27 的 `visits[]` 只有 `careLogSubmitted`，沒有日誌內容；日誌要靠 SD-FULFILL F13（ADMIN 可讀，`adminReadable`）。目前兩份 SD 都沒有定義 ADMIN 頁的行程 / 日誌區塊：SD-FULFILL 留給「PRD-020 改寫時」，本 SD 改寫後又沒有接手，造成斷鏈 | 在本 SD §9.1 的 API 欄補 F1 / F13（或明寫只用 E27 `visits[]`），並定義日誌的呈現方式，建議預設見 Q-3。SD-FULFILL 第 1091 行同步改成引用本 SD（跨 SD，見下方） |
| O-4 | 建議 | §6.3 E2 `mediation` 第 1574 行「`mediatedAt` = 該 log `created_at`（與 `completed_at` / `cancelled_at` 同交易同一 `Clock` 值）」 | 現況兩者不是同一個值：`completedAt = now`（`AdminOrderService.java:229` 取一次），log 的 `createdAt` 在 `OrderLogWriter.java:50` 另外呼叫一次 `OffsetDateTime.now(clock)`，正式環境會相差數毫秒。測試用固定 Clock 會通過，但文件描述不正確，有人可能拿它當等值斷言或用來對帳 | 二選一：(a) `OrderLogWriter.write` 多收一個 `OffsetDateTime at` 參數，由 E29 傳同一個 `now`；(b) 刪掉括號，只保留「= log `created_at`」。建議 (a)，畫面上調解時間與結案時間才會一致 |
| O-5 | 建議 | 第 1574 行「log payload 無 `basis`」、CQ-54 | 現況 payload 一律有 `basis` 鍵（`AdminOrderService.java:312`），未手動調整時值是 JSON `null`，所以「無 `basis`」實際上是「鍵存在但為 null」。另外，舊資料有手動調整時，payload 的 `basis` 與 `adjustment_basis` 本來就是同一個值，退回 `adjustment_basis` 實際上不會多找到資料（使用者已決，保留無妨） | 文字改成「payload `basis` 缺鍵或為 null」；`OrderDetailMediationIntegrationTest` 的舊資料案例用 `"basis": null` 造資料，不要用缺鍵 |
| O-6 | 建議 | 第 1574 行「讀取多 1 次 `order_logs` 查詢」 | 寫法讀起來像每次 E2 都要查。E2 是最常用的端點，訂單非 `COMPLETED` / `CANCELLED` 時不可能有 `ORDER_MEDIATED` | 註明只在 `status ∈ {COMPLETED, CANCELLED}` 時查；`cancel_reason_code` 已可直接判斷 O17，只有 `COMPLETED` 需要用 `completed_by = ADMIN` 判斷，可以再省掉查詢 |
| O-7 | 建議 | §10.3 第 2347 行 `AdminVoidConcurrencyIntegrationTest`「後到者依是否已過授權檢查得 403 或 409」 | 沒有寫怎麼讓兩個分支都穩定重現；只跑兩個執行緒時，通常只會出現 403 分支 | 寫明兩個案例：(1) 依序呼叫（ADMIN-1 完成後 ADMIN-2 才送）→ 403；(2) 以 `@MockitoSpyBean OrderLockService` 在 ADMIN-2 授權通過後、取鎖前用 `CountDownLatch` 停住，讓 ADMIN-1 先完成 → 409。兩個案例都斷言作廢 log 1 筆、每方通知 1 則 |
| O-8 | 建議 | §9.1 第 2235 行 `/admin/orders/:orderId` testid | AC-1.4 要斷言「待辦列『款項爭議 / 待處理』」與「稽核紀錄時間正序」，但這兩個區塊沒有 testid，E2E 只能靠文字定位，順序斷言不穩 | 比照 §9.3 慣例補 `admin-order-task-{taskId}`、`admin-order-log-{index}`（或 `admin-order-logs` 容器），並回寫 PRD-020 §9 |
| O-9 | 建議 | §6.3 E29 過渡相容 第 1755 行 | 只處理「新後端 + 舊前端」。如果新版發布後要退回後端（舊後端 + 新前端），新前端送 `adjustment: { amount }` 不帶 `adjustment.basis`，舊後端會回 400 `field=adjustment.basis`，有調解金額的送出全部失敗 | 在 M36 之前，新前端有填金額時一併送 `adjustment.basis = basis`（後端以頂層為準，不影響結果），M36 時兩邊一起移除。或者明寫「本次發布不支援後端單獨退版」 |
| O-10 | 建議 | 第 429 行 `SitterBookabilityQuery` 批次版 | 註記放在 §2.4.1 內文，沒有進入任何待辦清單；其中 `GatekeeperQuery` 批次版屬 SD-IDENTITY（尚未撰寫），本 SD 無法自行加入 | 登記到 `_sd-cross-check.md` 或 `00-SD-PLAN.md` 的待辦，標明 SD-SUPPLY（PRD-019）、SD-TRUST（PRD-010）、SD-IDENTITY 三方，避免 PRD-019 / 010 的 SD 撰寫時漏掉 |
| O-11 | 建議 | §9.2 第 2255 行「`source=EXPORTED_REFUND` 的行**可附**『（已匯出退款補登）』說明」 | 「可附」不是確定的規格，前端與 TS 無法依此斷言；PRD-020 §4.6 沒有定義這段文字（硬性規則 3） | 見 Q-2 |

### 待使用者回答

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | AC-3.1 依賴 SD-NOTIFY `V20261224_10`，而 SD-NOTIFY 要等 PRD-014 / PRD-010 核准。核准順序怎麼排？ | 依序核准 PRD-014、PRD-010 → SD-NOTIFY + SD-ORDER，同一則訊息也可以，但 PRD 要寫在前面。不拆 SD-NOTIFY |
| Q-2 | 調解結果區塊中，已匯出退款的等額補登是否顯示「（已匯出退款補登）」？（AC-2.3 會同時出現 500 補登與 1000 手動，不標示的話飼主看不出差別） | 顯示，文字固定「（已匯出退款補登）」，並回寫 PRD-020 §4.6 |
| Q-3 | ADMIN 訂單頁的行程與照護日誌怎麼呈現？（PRD-020 §4.3 要求顯示「已送出的照護日誌」） | 以 E27 `visits[]` 唯讀列出行程；`careLogSubmitted=true` 的行程提供連結到既有 `/orders/:orderId/visits/:visitId/care-log`（SD-FULFILL F13，ADMIN 可讀），不在 ADMIN 頁內嵌日誌內容 |
| Q-4 | `/admin/sitters`（PRD-029，SD-TRUST P29-6 待設計）上線前，導覽 `admin-nav-sitters` 指向不存在的路由；`routes.tsx` 沒有 catch-all，會顯示空白頁 | 過渡期新增 `/admin/sitters` → `Navigate replace` 到現有 `/admin/trust-scores`；P29-6 上線時反轉（SD-FRONTEND-SPEC §2.13 已規定 `/admin/trust-scores` → `/admin/sitters`） |

### 跨 SD

- **SD-FULFILL 第 1091 行**：「`/admin/orders/:orderId`（行程區塊）…其餘 PRD-020 改寫時定義」需要改成引用 SD-ORDER §9.1（O-3 / Q-3 決定後）。
- **SD-NOTIFY**：M35 與 `V20261224_10` 的驗收耦合（O-2）。
- **SD-TRUST P29-6 / SD-FRONTEND-SPEC §2.13**：`/admin/sitters` 過渡路由（Q-4）。
- **SD-SUPPLY / SD-TRUST / SD-IDENTITY**：`SitterBookabilityQuery.evaluateAll` 與依賴介面的批次版（O-10）。
- **TS-020**：必須依 PRD-020 重寫；TS-009 / TS-024 / TS-JOURNEY-04 的「依賴未重寫的 PRD-020」標記待解除（PRD-020 §9.2）。

---

## 第 4 輪（2026-12-24，delta 複審 `bb095f3..a680dd7`）

> 範圍：只看修正 commit 對 SD-ORDER 的變動（§1.10 註、§2.3.5 / §2.4.1 `hasDeclinedOrderOf`、§2.4.1 批次版註、§6.3 E2 `mediation` / E29 反向相容、M35、§9.1 / §9.2、§10.3、§10.4 cleanup 列、CQ-55–57），以及 SD-FULFILL 同步列。
> 上游狀態變動：PRD-020 在 1eb377f（§4.6 / AC-2.3「已匯出退款補登」）已**退回 In Review**（PRD-020 第 6 行）。
> 唯讀查證：`AdminOrderService.java:229`（`now`）、`:295`（`completedAt = now`）、`:298`（O17 走 `cancellationApplier.apply`）；`OrderCancellationApplier.java:40、45`（另取 `clock.now()` 寫 `cancelled_at`）；`OrderQueryService.java:168`；`V20261122_01__order_rebuild.sql:92`（`ix_orders_owner_list (owner_id, status, created_at DESC)`）、`:352`（`ix_order_logs_action (order_id, action_type)`）；baseline 第 430–432 行（baseline CQ-55 / 56 / 57）。

### 結論

**需修正**：1 項阻擋（上游狀態，流程）、1 項重要、2 項建議。第 3 輪 O-1~O-11 全部處理。AC：PRD-020 21 / 21 維持；既有 PRD 177 條不受影響。

### 第 3 輪項目核對

| # | 結果 | 位置 |
|---|------|------|
| O-1 | 已解決 | SD-ORDER.md:257 |
| O-2 | 已解決 | SD-ORDER.md:2177 M35 |
| O-3 | 已解決（含 SD-FULFILL 同步） | SD-ORDER.md:2238；SD-FULFILL.md:1091 |
| O-4 | 部分：§6.3 已改，但測試列自相矛盾，見 R4-1；O17 時間來源說明不正確，見 R4-2 | SD-ORDER.md:1577、:2353 |
| O-5 / O-6 | 已解決 | SD-ORDER.md:1577、:2353 |
| O-7 | 已解決 | SD-ORDER.md:2350 |
| O-8 | 已解決（PRD-020 §9 尚未回寫這三個 testid，主流程處理） | SD-ORDER.md:2238 |
| O-9 | 已解決 | SD-ORDER.md:1758 |
| O-10 | 已解決 | SD-ORDER.md:432；00-SD-PLAN.md 跨 SD 待辦 |
| O-11 | 已解決（CQ-55，PRD-020 §4.6 已回寫） | SD-ORDER.md:2258 |

### 新設計檢查

- **`hasDeclinedOrderOf`**：放在 SD-ORDER 自己的 `OrderQueryService`，SD-TRUST 只呼叫介面、不讀 `orders` / `order_logs`，符合模組邊界（與既有 `isDeclinedBySitter` 同一模式）。單次 `EXISTS`，`owner_id` 前綴走 `ix_orders_owner_list`、`ORDER_REJECTED` 走 `ix_order_logs_action`，判斷與 `isDeclinedBySitter`（`OrderQueryService.java:168`）同義。P10-4 上線後刪除已登記。可以接受。
- **SD-FULFILL 同步列**：只改成引用 SD-ORDER §9.1，FULFILL 自己的 API 契約不變，狀態維持 Approved 合理。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R4-B1 | 阻擋（流程） | SD-ORDER.md:8 涵蓋 PRD；00-SD-PLAN.md:9、:20 | 表頭寫「PRD-020（Approved 2026-12-24）」，但 PRD-020 已在 1eb377f 退回 In Review（CQ-55 補登加註的回寫）。第 3 輪「本 SD 可以單獨核准」的前提不再成立；00-SD-PLAN 第 20 行的核准順序只列 PRD-010 / 014 / 018，漏了 PRD-020 | 表頭與 00-SD-PLAN:9 改為 In Review（待重新核准）；00-SD-PLAN:20 加入 PRD-020。使用者重新核准 PRD-020 後才核准本 SD |
| R4-1 | 重要 | SD-ORDER.md:2353 `OrderDetailMediationIntegrationTest` | 同一格前半寫「`mediatedAt` = log `created_at`」，後半寫「`mediatedAt` 等於 `completed_at` / `cancelled_at`（不是 log `created_at`）」，互相矛盾，實作者可能照前半寫出錯誤斷言 | 刪掉前半的「`mediatedAt` = log `created_at`、」 |
| R4-2 | 建議 | SD-ORDER.md:1577 | 括號「E29 交易內同一個 `now`，`AdminOrderService` 取一次 `Clock`」只對 O15 成立。O17 的 `cancelled_at` 是 `OrderCancellationApplier.java:40` 另外呼叫一次 `clock.now()` 寫入的，與 `AdminOrderService` 的 `now` 也相差數毫秒。改取 `cancelled_at` 的結論仍正確（它就是終態時間），只是理由寫錯 | 括號改為「O15 = `AdminOrderService` 的 `now`；O17 = `OrderCancellationApplier` 寫入的 `cancelled_at`；兩者都是訂單終態時間」 |
| R4-3 | 建議 | SD-ORDER.md:2545–2547 CQ-55~57；:320、:377、:517、:656、:1319、:2048 | 本 SD 自己的 CQ 編號和 baseline CQ 編號重疊。內文 6 處未加前綴的 CQ-55 / 56 / 57 指的是 baseline（`admin_tasks`、O9 與殭屍清理、爭議期間行程），本輪新增的 §12 CQ-55 / 56 / 57 是另外三件事（補登標示、ADMIN 行程區塊、`/admin/sitters` 轉址）。例如第 517 行「（baseline O15 / O17、CQ-57）」現在會被讀成 `/admin/sitters` 轉址。CQ-53 / 54 也有同樣情況（第 292、1420 行） | 不重新編號（SD-TRUST、FRONTEND-SPEC 已用「SD-ORDER CQ-57」引用）；把內文指 baseline 的引用加上前綴「baseline CQ-5x」 |

---

## 第 5 輪（2026-12-27，M39 調解結束變更 `endedReason`）

> 範圍：`git diff -- docs/sd`（未 commit，branch `docs/prd-020-mediation-ended-reason`）：SD-ORDER 表頭、§1.10 AC-3.6、§2.3.4 E19、§3.3「`endedReason` 推導」、§6.3 E18 / E19 / E27、§8.4.2 M39、§9.1 / §9.2 / §9.3、§10.3、§11.4、§12 CQ-58、§13；SD-FRONTEND-SPEC §6.4 與變更紀錄；00-SD-PLAN 第 9 行。
> 上游：PRD-020 Approved（第 5 行），§4.6 第 3 點、BR-19（第 153 行）、AC-3.6（第 214 行）、§9.2（第 247–249 行）、CQ-15~18。
> 唯讀查證：`ModificationService.java:210-248`（E21，前態只允許 REQUESTED / QUOTED）、`:315`（E23 唯一 `setAgreedAt`，在 `inLockedTx` 的 `TransactionTemplate` 內，RuntimeException 整筆回滾，`OrderCommandSupport.java:74-76`）；`OrderCronItemProcessor.java:198`（C6 略過 DISPUTED）、`:233`（T9 SYSTEM 列 `.agreedAt(now)`）、`:164`（C5 略過 DISPUTED）；`AdminOrderService.java:255`（E29 只對 DISPUTED）、`:277-281`；`OrderCompletionService.java:73-76`（O14 要求 AWAITING_*）、`:146-153`（O13 要求無未結束變更）；`ModificationEvaluator.java:95-99`（DISPUTED 時 E17 / E20 409）；`V20261122_01__order_rebuild.sql:15-17`（TRUNCATE `modification_requests`）、`:158-159`（`ux_modreq_open_per_order` 涵蓋四個未結束狀態）；全 repo `ModificationRequest.builder()` 只有 E17 / T9 兩處、無 JDBC / provision 直寫；`ModificationQueryService.java:54-58、75`（DTO 唯一組裝點，E27 經 `AdminOrderService.java:148` 共用）；`OrderModificationController.java:63、70`（E18 / E19 已開放 ADMIN）；`application.yml:28`（non-null）；前端 `StatusChip.tsx`、`OrderSections.tsx:160-190`、`AdminOrderPage.tsx:340-365`、`ModificationDetailPage.tsx:241-246`；E2E `order-modification-initiate.spec.ts:1539-1544`、`journeys/order-modification-negotiation.spec.ts:1630-1634`。

### 結論

**需修正**：1 項阻擋、2 項重要、4 項建議。推導式本身成立，未找到反例；契約、序列化、ADMIN 存取、部署順序皆可行。AC：PRD-020 22 / 22（新增 AC-3.6 有對應列），SD 合計 178 / 178（§1.1–§1.8 156 列 + §1.10 22 列）。

### 重點 1：推導式等價性驗證

`REJECTED ∧ agreed_at ≠ null ⇔ 經 E29 從 AWAITING_* 結束`，逐條核對成立：

| 反例候選 | 結果 |
|---------|------|
| E23 寫了 `agreed_at` 後交易失敗，留下 `QUOTED` + `agreed_at` | 不成立：`setAgreedAt` 在 `TransactionTemplate.execute` 內，`VisitNotPendingException` / `PayoutAccountMissingException` / flush 失敗皆 RuntimeException → 整筆回滾 |
| E23 與 E21 / E29 併發 | 不成立：三者皆 `inLockedTx` 訂單鎖、鎖後重驗狀態 |
| DISPUTED 訂單殘留 REQUESTED / QUOTED 被 E29 改 REJECTED | 不成立：O14 只從 AWAITING_* 進入，O13 要求無未結束變更，DISPUTED 時 E17 / E20 409，C5 / C6 略過 DISPUTED，`ux_modreq_open_per_order` 至多一筆 |
| SYSTEM 列（T9）不經 E23 | 建立即寫 `agreed_at`，經 E29 結束為 ADMIN_MEDIATED，符合 PRD「曾進入 AWAITING_*」 |
| SETTLED（QUOTED → SETTLED 直接，有 `agreed_at`、未進 AWAITING） | 非 REJECTED，不輸出，正確 |
| 舊資料 / 測試直寫 | `V20261122_01` 已 TRUNCATE `modification_requests`；main 程式與 provision 無直寫；測試只有 `OrderCronIntegrationTest:386` 直插 REQUESTED（無 `agreed_at`），不影響 |

殘餘風險只在「日後新增轉移」，SD 已寫不變式與對照測試把關，可接受（另見 R5-6）。

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R5-B1 | 阻擋 | SD-ORDER §9.3 新增「變更歷史單筆狀態」「變更歷史調解結束說明」兩列；M39「歷史列 chip 加 `modification-history-item-{modificationId}-status`」；CQ-58 | 子元素 testid 以父列 testid 為前綴。現有兩支已綠的 E2E 以前綴選擇器數列並比對 id：`order-modification-initiate.spec.ts:1539`（MW-16 `[data-testid^="modification-history-item-"]` `toHaveCount(5)` + id 陣列 `toEqual`）、`journeys/order-modification-negotiation.spec.ts:1630`（J4-20 `toHaveCount(2)` + testid 陣列 `toEqual`）。`-status` 每列都渲染，M39 上線後兩支計數變 10 / 4、id 陣列多出 `{id}-status`，CI 必紅；M39 寫「純擴張，無相容問題」且未列 E2E 修改 | 擇一並寫進 §9.3 / M39：(a) 改名不共用前綴，例 `modification-history-status-{modificationId}`、`modification-history-mediated-note-{modificationId}`（PRD-020 CQ-15 只是建議名、交 SD 決定，PRD AC-3.6 本文只用 `modification-history-item-{M1}`，改名不需回寫 PRD AC）；(b) 保留名稱，M39 明列修改上述兩支 spec 的選擇器（如 `:not([data-testid$="-status"]):not([data-testid$="-mediated-note"])`），並在 §9.3 註明「列選擇器不可用前綴」。建議 (a)，一次根除 |
| R5-1 | 重要 | SD-ORDER §1.10 AC-3.6 列、§3.3 不變式、§10.3 `ModificationQueryIntegrationTest` 列、M39 測試 | `ModificationQueryIntegrationTest` 不存在（`backend/src/test` 無此類別；PRD-016 AC-3.5 實際在 `ModificationIntegrationTest.java:310`，§1.4 第 132 行是既有漂移）。M39 寫「新增案例」，實作者會找不到類別；AC-3.6 fixture（AC-2.1 同條件 DISPUTED + E29）在 `AdminMediationTestBase`，`ModificationIntegrationTest` 繼承的是 `OrderIntegrationTestBase`，拿不到 | 改指定 `OrderDetailMediationIntegrationTest`（已 extends `AdminMediationTestBase`、測 E2 調解顯示）或寫明「新建 `ModificationQueryIntegrationTest extends AdminMediationTestBase`」；順手把 §1.4 第 132 行 PRD-016 AC-3.5 改回 `ModificationIntegrationTest`。`@DisplayName` 以 `PRD-020 AC-3.6` 開頭 |
| R5-2 | 重要 | SD-ORDER §3.3「舊資料」一點 | 「`agreed_at` 由 `V20261122_01` 新增，重建前的舊列為 null」與事實不符：同一遷移第 15–17 行已 TRUNCATE `modification_requests`，不存在重建前的列。現寫法會讓實作者以為要處理舊列相容 | 改為「`V20261122_01` 已清空 `modification_requests`（baseline CQ-36），現存每一列皆由重建後程式寫入，無舊資料例外」 |
| R5-3 | 建議 | SD-ORDER 第 225 行（§1.9 註「不計入本 SD 的 177 條」）、第 2462 行（§11 檢查表「177 條」） | AC 總數已改 178，兩處未同步 | 改 178 |
| R5-4 | 建議 | §10.3 前端元件測試 `AdminOrderPage.test.tsx` | 只斷言「列內無 `a[href]`」，§9.2 的 E2E 斷言另有「列本身不是 `a`」與無 `role=link/button`。元件測試漏掉列本身，ADMIN 若誤改用 `Link` 包整列，列內仍可能 0 個 `a[href]`（`Link` 本身就是列） | 元件測試補「列元素 `tagName !== 'A'`、無 `role`」 |
| R5-5 | 建議 | M39 前端 `StatusChip` 新增選填 `endedReason` | 通用 UI 元件（KYC、付款、行程皆用）多一個變更領域專屬 prop。不影響正確性 | 可改為通用 `dataAttrs?: Record<string,string>` 或 `derived?: string` 輸出 `data-ended-reason`；若維持現設計，至少在 SD-FRONTEND-SPEC §6.4 註明此 prop 只供變更使用。另 `data-tone` 一律輸出：已確認全 repo 無 snapshot 測試、無既有 `data-tone` 選擇器，安全 |
| R5-6 | 建議 | §3.3 不變式；M39 | 不變式靠紀律：`ModificationRequest` 是類別層級 `@Setter`，`setAgreedAt` / `setStatus` 任何 Service 都能呼叫 | 選配：`architecture/` 加 ArchUnit 規則「`setAgreedAt` 只能由 `ModificationService` 呼叫」，或 M39 註明不做的理由。另 M39 未提 `docs/api/openapi.json` 快照（`ModificationSummary` 目前 8 欄）需重新匯出，建議列入 |

### 其他檢查（無問題）

- **E18 / E19 / E27 契約**：三者共用 `ModificationQueryService.summaries` / `detail` 兩個組裝點，加欄位影響面只有兩個 `new` 呼叫；E27 `modifications` 沿用 `summaries`，不會漏。`endedReason=ADMIN_MEDIATED` 時 `allowedActions=[]`：E29 後訂單為 COMPLETED / CANCELLED，`allowed()` 第 106–108 行直接回空，成立。
- **CQ-18 序列化**：`application.yml:28` 全域 non-null，E18 / E19 為 GET、無冪等回放，「M0 JSON 不含 `endedReason` 鍵」可測。
- **CQ-16 ADMIN 存取**：E18 / E19 `@PreAuthorize` 已含 ADMIN，範圍經 `readerRole`（BR-4）；E29 後訂單仍有 RESOLVED 待辦，ADMIN 可讀，不需改權限。前端路由維持 OWNER / SITTER。
- **部署**：純擴張成立（舊前端忽略欄位；新前端缺欄位 → 「已拒絕」= 現況）。前提是 R5-B1 處理，否則新前端上線即打紅現有 E2E。
- **CQ-58 `data-tone`**：比 PRD 建議多斷言色調映射，理由（只斷言 `data-ended-reason` 測不到 `statusTone.ts` 漏改）成立。
- **AC-3.6 覆蓋**：E19 × 三種 token、E18、E27、M0 對照、O17 M2（E19 OWNER，§10.3 有）、三方歷史文字 + 說明、ADMIN M1 / M0 不可點、飼主 / 保母協商頁文字 + 說明 + 無按鈕，皆有後端或前端測試列；畫面端到端由 TS-020 補步驟（TS-020 目前 Approved 且已自動化，補 AC-3.6 後需退回 In Review，屬 `/ts` 範圍）。
- **追溯 / 紀錄**：§13、SD-FRONTEND-SPEC 變更紀錄、00-SD-PLAN 第 9 行與表頭一致；無遷移、無 V 號。

### 待使用者回答

無（R5-B1 的兩個選項由 SD 作者決定，建議 (a)）。

### 狀態

SD-ORDER 維持 In Review；修正 R5-B1、R5-1、R5-2 後可送使用者核准。

---

## 第 6 輪（2026-12-28，M40 退款帳號提示依角色、調解結束差額「（未執行）」、CQ-59 服務期間）

> 範圍：`git diff -- docs/sd`（未 commit，main 工作區）：SD-ORDER 表頭、§1 計數、§1.3 PRD-007 AC-1.2 列、§1.9 註、§1.10 AC-3.7 列、§6.3 E10 / E19、§8.4.2 M40、§9.1 四列、§9.2「協商頁差額加註」「退款帳號提示」、§9.3 `payment-refund-account-hint`、§10.3 前端測試、§11.1 計數、§11.4 三項、§12 CQ-58 / CQ-59、§13；SD-FRONTEND-SPEC §4、§6.4.1、§6.4.2、變更紀錄；00-SD-PLAN 第 9 行。
> 上游：PRD-007 Approved 2026-12-28（§4.1 第 1 點、BR-2、AC-1.2、§9.1、CQ-17 / CQ-18）；PRD-020 Approved 2026-12-28（§4.6 第 3 點、BR-19、AC-3.7、§9.2、CQ-19 ~ CQ-21）。
> 使用者已決，不列為問題：`viewerRole` 必填 prop；不補 `modification-detail-new-total` / `-net-paid`；CQ-59 同一天只顯示一個日期；CQ-17 ~ CQ-21 各項。
> 唯讀查證：`PaymentSection.tsx:238-245`（`PaymentBlock` props）、`:305-345`（`payment-status` 在 block 內、退款文案 341–345 無條件且無 testid）、`:507-546`（`PaymentSection` props、`filter`）；四個呼叫端 `OwnerOrderDetail.tsx:347-357`、`SitterOrderDetail.tsx:539-543`、`ModificationDetailPage.tsx:194-234`（`orderQ = useOrderDetailQuery` 即 E2，`detail.role` 已用於 `isSitter`）、`:283-293`（金額卡）、`:425-437`、`AdminOrderPage.tsx:314-317`、`:330-334`；`orderApi.ts:278`（`OrderDetail.role: 'OWNER' | 'SITTER' | 'ADMIN'`）、`:181-184`（`PaymentView.purpose: string`、`status` 聯集）；後端 `OrderAccess.partyRole`（`OrderAccess.java:17-30`，依 token userId + token 角色判 OWNER / SITTER，否則 403）、`OrderDetailService.java:113-158`（E2 `role` 即 `partyRole` 結果）、`AdminOrderService.java:143`（E27 `role=ADMIN`）；`PaymentPurpose`（4 值）、`PaymentStatus`（4 值）→ 真值表 4 × 4 × 3 = 48 組完整；`statusLabels.ts:179-186`（`isMediatedModification`、`MODIFICATION_MEDIATED_NOTE`；只 import type，`modificationDraft.ts` 引用不會循環）；`modificationDraft.ts:56-61`（`diffText`，`ModificationPreviewAmounts.tsx:44、57` 共用）；服務期間內聯寫法 `OrderListPage.tsx:42-45`、`SitterLedger.tsx:106-109`、`SitterOrderDetail.tsx:418-421`、`OwnerOrderDetail.tsx:287-290`；`OrderDetailMediationIntegrationTest.java`（AC-3.6 案例 :270、:315、:330、:360）；E2E 全 repo grep。

### 結論

**需修正（無阻擋）**：0 項阻擋、2 項重要、4 項建議，皆為文件澄清，不需改設計。AC：PRD-007 24 / 24、PRD-020 23 / 23（新增 AC-3.7 有對應列），SD 合計 179 / 179（逐列計數：005 24、006 20、007 24、016 24、020 23、023 22、024 16、026 8、027 18）。

### 重點查證

| 項目 | 結果 |
|------|------|
| 真值表 vs PRD-007 §4.1 / BR-2 / AC-1.2 | 一致：只 `MODIFICATION_REFUND` × {`UNPAID`, `SUBMITTED`}；SITTER / OWNER 各一句；ADMIN、`VERIFIED`、`VOID`、`ADMIN_ADJUSTMENT`、CHARGE 不顯示；不看 `method`、訂單狀態（`DISPUTED` 照常）；不提供輸入入口（CQ-18） |
| `detail.role` 是否 token 角色 | 是。E2 `role` = `OrderAccess.partyRole`（token userId 與訂單當事人 + token 角色；兩者皆不符 403、角色不符 `ROLE_MISMATCH`），前端 `RoleContext` 不參與，符合 GLOBAL §3.4 |
| 三頁是否取得 E2 | `OwnerOrderDetail` / `SitterOrderDetail` 本身渲染 E2 `detail`；`ModificationDetailPage` 第 194 行 `useOrderDetailQuery(orderId)` 即 E2，第 228 行已用 `detail.role`。ADMIN 頁 E27 回 `role=ADMIN`，SD 寫固定 `ADMIN` 等價 |
| `PaymentSection` 使用處 | 只有 4 處（Owner :349、Sitter :541、ModificationDetail :426、Admin :331），M40 全列，無遺漏；無 storybook / 其他 harness |
| 必填 prop 對既有單元測試 | `OwnerOrderDetail.test.tsx:28`、`SitterOrderDetail.test.tsx:45` 以 `vi.mock(..., () => ({ default: () => null }))` 取代元件，不受型別影響；`ModificationDetailPage.test.tsx`（:29-57、`detailOf` 含 `role`）與 `AdminOrderPage.test.tsx`（:32-52）mock `usePaymentsQuery`，可直接擴充 §10.3 案例；無 `PaymentSection.test.tsx`（新建） |
| 既有 E2E 文案斷言 | `offline-payment.spec.ts:266`（P-05：`detailOf('SITTER')`、refund `UNPAID`）、`order-modification-settlement.spec.ts:529`（SA-06：`orderDetail('SITTER')`、`buildPayment` 預設 `status: 'UNPAID'`，`orderFixtures.ts:221`）、`journeys/order-modification-negotiation.spec.ts:1388`（J4-18：真實後端、保母、`UNPAID`，第 1360 行斷言）三處新規則下仍顯示，不會破。全 repo 無「請將退款帳號提供給保母」或否定斷言 |
| prefix 計數 | E2E 只有 `[data-testid^="payment-block-"]`（`order-modification-negotiation.spec.ts:2126`、`service-execution-and-completion.spec.ts:1355`、`booking-to-payment.spec.ts:1724`）；新 testid `payment-refund-account-hint` 不以 `payment-block-` 開頭，計數不變。無 `^="payment-"` 選擇器；無 snapshot / screenshot 測試 |
| 差額加註對既有 E2E | `modification-detail-diff` 斷言全為 `toContainText`（initiate :465、:510、:679、:774、:829、:898、:1500；settlement :241、:482、:929；negotiation :478、:539、:1155、:1211），對象皆非調解結束變更；`admin-dashboard.spec.ts` 未斷言差額、退款文案、服務期間 |
| 服務期間 | ADMIN 頁 `AdminOrderPage.tsx:316` 現為「{first ?? '—'} ~ {last ?? '—'}」；admin E2E 與單元測試皆未斷言，改動不破測試 |
| 部署 / API | 純前端；E10 / E19 / E27 不變，`openapi.json` 不需重匯；無遷移 |
| GLOBAL / FRONTEND-SPEC | §4 例外表補 `payment-*`、§6.4.1 差額文案、§6.4.2 與 SD 文字一致；`~` 前後半形空白與現況一致 |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R6-1 | 重要 | §1.10 AC-3.7 列「後端」、§10.3「後端」一點 | 寫「`OrderDetailMediationIntegrationTest` 的 PRD-020 AC-3.6 案例補一個斷言（若既有案例未含）…`@DisplayName` 以 `PRD-020 AC-3.7` 開頭」自相矛盾：`@DisplayName` 是方法層級，補在 AC-3.6 方法（:270，名稱以 AC-3.6 開頭）就不會有 AC-3.7 的 DisplayName，`/impl-review` 追溯 AC-3.7 會找不到。且只鎖 M1（退款方向），AC-3.7 另一情境 MS（`AWAITING_SUPPLEMENT`、差額 +500、補款 `SUBMITTED`）的「E29 不改 `agreed_*`」沒有後端鎖 | 改寫為「新增 `@Test`，`@DisplayName("PRD-020 AC-3.7 …")`：AC-3.6 O15 fixture 的 M1 與 AC-3.2 fixture 的 MS，E19 `newTotalAmount` / `netPaid` / `diff` 調解前後相同（M1 −500、MS +500）」；去掉「若既有案例未含」的條件語 |
| R6-2 | 重要 | §9.1 `/owner/orders/:orderId` 列；§9.2「退款帳號提示」第 1 句；PRD-007 AC-1.2「三處結果相同」 | 現況 `OwnerOrderDetail.tsx:347-348` 在 `detail.status === 'COMPLETED'` 時整個不渲染 `PaymentSection`（註解出處 PRD-009 AC-1.7、TS-JOURNEY-03 J3-24），SD §9.1 飼主列只寫「尚無 payment 時不顯示」。O15 調解結案（COMPLETED）的訂單，飼主訂單頁沒有 `payment-block-*`，TS 若寫「飼主開訂單頁，`payment-block-{VOID 退款}` 內 `payment-refund-account-hint` 數量 0」會空轉通過（容器不存在時子元素計數也是 0），測不到 M40。保母頁（`SitterOrderDetail.tsx:539`）無此條件，兩頁行為不同 | §9.1 飼主列補「`COMPLETED` 不渲染付款區塊（現況，PRD-009 AC-1.7）」；§9.2 註明 AC-1.2 的飼主 `VOID` / `ADMIN_ADJUSTMENT` 斷言須在協商頁或 O17（`CANCELLED`）訂單上做，且先斷言 `payment-block-{paymentId}` 可見再數 hint。供 `/ts` 回寫 TS-007 / TS-020 時引用 |
| R6-3 | 建議 | §9.2「退款帳號提示」首句 | 「三處付款區塊（`/owner/orders/:orderId`、`/sitter/orders/:orderId`、協商頁補款 / 退款區塊、`/admin/orders/:orderId`）」列了四個位置卻寫「三處」 | 改「三處付款區塊（飼主 / 保母訂單詳情、協商頁補款 / 退款區塊、ADMIN 訂單頁），共 4 個呼叫端」，與 M40 一致 |
| R6-4 | 建議 | SD-FRONTEND-SPEC §6.4.2 末句；M40「服務期間」 | 「其他四處既有內聯寫法行為相同」不完全成立：`firstServiceDate` 缺時 `OrderListPage.tsx:42` 輸出空白、`SitterLedger.tsx:106` 輸出 `''`，只有 Owner / Sitter 詳情輸出「—」。選做改用共用函式時這兩處會從空白變「—」 | 改為「同一天與不同日的行為相同；`firstServiceDate` 缺時訂單列表與收款分頁現為空白，改用共用函式後為『—』（實務上有效行程必存在，不影響）」 |
| R6-5 | 建議 | SD-FRONTEND-SPEC §4 例外表新增列 | 只登記 `payment-block-{paymentId}` 內的 `payment-*`；同一 block 內其他無角色前綴的 testid（`submission-history`、`submission-history-image-*`、`proof-*`、`btn-verify-payment`、`btn-reject-payment`、`reject-reason-input`、`btn-admin-void`）仍未登記。屬既有漂移，非 M40 引入 | 選做：該列改為「`payment-block-{paymentId}` 與其內全部 testid」，或逐一列出 |
| R6-6 | 建議 | M40「E2E 相容」、§13 | TS-020 AR-15 / AR-18 新增的「`VOID` 退款卡 hint 數量 0」與 AC-3.7 步驟在 M40 上線前跑必紅（現況 VOID 退款仍無條件顯示文案）。流程上本來就是 SD 核准 → /dev → /e2e-write，但 M40 未寫順序 | M40 補一句「TS 回寫後的新步驟需與 M40 前端同一次部署，或在 M40 部署後才合併 spec」 |

### 其他檢查（無問題）

- **協商頁 payment 範圍**：`ModificationDetailPage.tsx:429` `filter={(p) => p.paymentId === mod.payment!.paymentId}`，SD §9.1 補登「只列該變更的 payment」與實作一致；調解後 M1 的 `MODIFICATION_REFUND` 為 `VOID`（未匯出作廢 / 已匯出作廢並另補 `ADMIN_ADJUSTMENT`），協商頁只列 VOID 那筆，hint 0 可在真實後端驗。
- **`diffText` 不改**：`ModificationPreviewAmounts.tsx:44、57` 共用，另開協商頁專用函式正確隔離 CQ-21。
- **`modificationDraft.ts` 引用 `isMediatedModification`**：`statusLabels.ts` 只 `import type` from `orderApi`，無循環。
- **未知值**：`PaymentView.purpose` 為 `string`，真值表「未知 `purpose` / `status` / 角色一律 null」有對應測試列。
- **跨 SD**：`PaymentSection` 只被 SD-ORDER 頁使用；其他 SD 與 SD-NOTIFY 通知內文無「退款帳號請與飼主自行聯繫」；TS-007 / TS-023 / TS-JOURNEY-04 引用此文案，回寫已列交 `/ts`。
- **安全**：不新增 API、不暴露帳號（REFUND `accountSnapshot` 一律 null 不變）；角色只影響文案，無授權意義。

### 待使用者回答

無。R6-1 ~ R6-6 皆為 SD 作者可直接修的文件澄清。

### 狀態

SD-ORDER 維持 In Review；修正 R6-1、R6-2 後可送使用者核准。

---

## 第 7 輪（2026-12-28，第 6 輪 R6-1 ~ R6-6 修正複審）

> 範圍：`git diff -- docs/sd`（未 commit）中第 6 輪修正處：SD-ORDER §1.10 PRD-020 AC-3.7 列、M40（E2E 部署順序、E2E 相容）、§9.1 `/owner/orders/:orderId` 列、§9.2「退款帳號提示」首句與「E2E 斷言前提」、§10.3 前端 / 後端測試、§13 2026-12-28 修正列；SD-FRONTEND-SPEC §4 付款區塊列、§6.4.2。
> 唯讀查證：`AdminMediationTestBase.java:70-87`（`awaitingRefund()` / `awaitingSupplement()`）、`OrderIntegrationTestBase.java:114`（`planA` 單價 500）、`:140`（`advance`）、`MediationIntegrationTest.java:314-333`（AC-3.2 MS 流程）、`OrderDetailMediationIntegrationTest.java:270-300`（AC-3.6 O15 用 `exported=true`）；`ModificationQueryService.java:76-80`（E19 `netPaid` / `diff` 取 `agreed_*` 欄位）；`OwnerOrderDetail.tsx:347-357`、`SitterOrderDetail.tsx:539-543`、`ModificationDetailPage.tsx:425-437`；`PaymentSection.tsx` 全部 24 個 testid；`OrderListPage.tsx:41-46`、`SitterLedger.tsx:105-110`、`OwnerOrderDetail.tsx:286-291`、`SitterOrderDetail.tsx:417-422`；PRD-007 AC-1.2、PRD-020 AC-2.2 / AC-3.2 / AC-3.7。

### 結論

**可送使用者核准**：第 6 輪 6 項全部解決；0 項阻擋、0 項重要、3 項建議（皆文件精確度，不影響設計）。AC：PRD-007 24 / 24、PRD-020 23 / 23，SD 合計 179 / 179（本輪修正未增減 §1 列）。

### 第 6 輪項目核對

| # | 結果 | 查證 |
|---|------|------|
| R6-1 | 已解決 | §1.10 與 §10.3 改為獨立 `@Test`、`@DisplayName` 以 `PRD-020 AC-3.7` 開頭，去掉條件語。fixture 可達：同類別 extends `AdminMediationTestBase`，`awaitingRefund()`（3 行程 × `planA` 500，減 1 → 新總額 1000、淨額 1500、差額 −500）與 `awaitingSupplement()`（2 行程 + 新增 1 × 500 → +500）皆在 base；MS 調解前置照 `MediationIntegrationTest.supplementVoided`（飼主 `submitProof` → `advance(72h)`（`OrderIntegrationTestBase:140`）→ 保母 `paymentDispute` → `mediate`），全部 helper 在繼承鏈內。注意 MS 訂單無 `DONE` 行程，E29 結果為 O17 `CANCELLED`；SD 只寫「調解前、後」未宣稱 O15，與 PRD-020 AC-3.7「調解成功後」一致 |
| R6-2 | 已解決 | §9.1 飼主列補「`COMPLETED` 不渲染付款區塊」，與 `OwnerOrderDetail.tsx:347-348` 相符；保母頁 `:539` 無此條件，SD 敘述正確。§9.2「E2E 斷言前提」與上游一致：O17 可產生 `ADMIN_ADJUSTMENT`（PRD-020 AC-2.2 調解退款 2000 → `CANCELLED` + `ADMIN_ADJUSTMENT` 2000 `VERIFIED`），故飼主視角 `ADMIN_ADJUSTMENT` 斷言有真實可達的頁面；協商頁 `filter` 只留 `mod.payment`、不受訂單狀態限制，`VOID` 退款可在此驗。PRD-007 AC-1.2「三處結果相同」在 `COMPLETED` 時飼主頁為「不渲染」，不與「不顯示」衝突；PRD-020 AC-3.7 不涉及付款區塊，無衝突 |
| R6-3 | 已解決 | §9.2 改「四個位置」並註明與 PRD「三處」的對應；§1.3 AC-1.2 列仍寫「三處付款區塊（飼主 / 保母訂單詳情、協商頁、ADMIN…）」，與 PRD 用語一致，可接受 |
| R6-4 | 已解決（見 R7-3 小瑕疵） | §6.4.2 已寫明列表 / 收款分頁缺值為空白、改用共用函式後為「—」，與 `OrderListPage.tsx:42`（直接印 `undefined`）、`SitterLedger.tsx:106`（`?? ''`）相符 |
| R6-5 | 已解決 | §4 列出的 23 個既有 testid 與新 `payment-refund-account-hint`，逐一 grep `frontend/src` 皆在 `PaymentSection.tsx`（`payment-block-` :309、`payment-status` :318（`testId` prop）、`payment-amount` :321、`payment-due-at` :325、`payment-account-snapshot` :330、`payment-action-error` :479、`payment-refund-dispute-link` :389、`submission-history` :79、`-item-` :95、`-image-` :50、`proof-*` :191 / :206 / :219 / :229、`btn-verify-payment` :365、`btn-reject-payment` :375、`reject-reason-input` :404、`reject-submit-btn` :425、`reject-overdue-dialog` / `-btn-confirm` / `-btn-cancel` :494-496、`btn-admin-void` :440、`admin-void-input-reason` :453、`admin-void-btn-confirm` :468）；反向檢查元件內無未登記 testid。名稱全部一致 |
| R6-6 | 已解決 | M40 補「spec 須與 M40 同一個 PR，或 M40 部署後才合併 / 觸發 `deploy.yml`」，列出受影響 TS |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R7-1 | 建議 | §1.10 AC-3.7 列「測試」、§10.3「後端」 | M1 案例未指定調解方式。E19 `netPaid` / `diff` 現取 `agreed_*` 欄位（`ModificationQueryService.java:80`）；若 M1 走「未匯出」（退款 VOID、無 `ADMIN_ADJUSTMENT`），實際淨額仍是 1500，即使日後有人把 E19 改成即時加總也測不出來，「鎖住 E29 不改 `agreed_*`」的目的只達一半。MS 案例（補款 VOID）同樣不區分 | M1 寫明 `refundDecisions` `exported=true`（同 AC-3.6 `endedReasonO15`，會新增 `ADMIN_ADJUSTMENT`、實際淨額變 1000），並斷言 E19 `netPaid` 仍為 1500 |
| R7-2 | 建議 | §10.1 測試類別表 `OrderDetailMediationIntegrationTest` 列（約第 2409 行） | AC 欄仍只寫「PRD-020 AC-3.3、AC-3.4、AC-3.6」，說明欄也沒有 AC-3.7 案例；§1.10 與 §10.3 已改，三處不一致，`/impl-review` / `/project-auditor` 從類別表反查 AC 時會漏 AC-3.7 | AC 欄補「AC-3.7」，說明欄末加一句「（2026-12-28，AC-3.7）M1 / MS 調解前後 E19 金額相同，見 §10.3」 |
| R7-3 | 建議 | SD-FRONTEND-SPEC §6.4.2「飼主 / 保母訂單詳情…與本規則完全相同」 | 唯一差異：`firstServiceDate` 缺而 `lastServiceDate` 有值時，內聯寫法輸出「— ~ {last}」，共用函式輸出「—」。API 兩者同有同無，實務不會發生 | 「完全相同」改「除 first 缺、last 有（實務不發生）外相同」，或不改 |

### 其他檢查（無問題）

- **修正未引入新衝突**：§13 修正列、M40、§9.1、§9.2、§10.3 用語一致；`payment-refund-account-hint` 不以 `payment-block-` 開頭，既有 prefix 計數選擇器不受影響（同第 6 輪）。
- **安全 / 資料 / API**：本輪只改文件說明與測試規劃，無 API、遷移、權限變更。
- **跨 SD**：`PaymentSection` 仍只被 SD-ORDER 頁面使用；SD-FRONTEND-SPEC 改動只擴充例外表與格式節，不影響其他 SD。

### 待使用者回答

無。R7-1 ~ R7-3 為 SD 作者可直接修的文件精確度問題，不修也不影響核准；建議 R7-1、R7-2 順手修。

### 狀態

SD-ORDER 維持 In Review；第 6 輪重要項已解決，可送使用者核准（R7-1、R7-2 建議核准前一併修）。

---

## 第 8 輪（2027-01-01，M41 服務期間口徑、當事人收款帳號快照限 `UNPAID` / `SUBMITTED`、`verifiedAt` 補註）

> 範圍：`git diff HEAD -- docs/sd`（分支 `feature/sd-order-m41-service-period-snapshot-visibility`，未 commit）：SD-ORDER 表頭、§1.3 PRD-007 AC-1.1 / 2.3 / 2.6 / 2.7、§1.9 標題與 PRD-009 AC-1.7 / 1.8 / 3.1 / 3.6 / 3.7、§2.4.2 `effectiveServiceDateRanges` 與 `ServicePeriodResolver`、§4.5 `verifiedAt` 補註、§5.1.2 `first_service_date` 用途、§6.3「服務期間口徑」、E2 / E3 / E10 / E27 / E30、§8.4.2 M41、§9.1 三路由、§9.2「收款帳號快照」、§9.3 三個 testid、§10.3、§11.4、§13；SD-FULFILL §1.4 五列、§2.3.1、變更紀錄；SD-FRONTEND-SPEC §6.4.2、變更紀錄；SD-ERD §2.2 兩處註解、變更紀錄；00-SD-PLAN 第 9、10 行。
> 上游（Approved 2027-01-01）：PRD-009 BR-27 / AC-1.7 / 1.8 / 3.1 / 3.6 / 3.7 / CQ-18 / CQ-19 / §9.1；PRD-007 BR-2 / §4.1 / §4.3 / AC-1.1 / 2.3 / 2.6 / 2.7 / CQ-19 / CQ-20 / §9.1；DOMAIN-BASELINE §1.2、CQ-86。
> 使用者已決，不列為問題：服務期間無有效行程退回原預約首末日；當事人快照只在 `UNPAID` / `SUBMITTED`；ADMIN 不論狀態可讀（2026-11-22）；E29 `verifiedAt` 早於 `createdAt` 維持現況；三個服務期間 testid；列表 / 歷史卡 / 收款列沿用容器。
> 唯讀查證（後端）：`OrderItem.java`（全部欄位 `updatable = false`，含 `service_dates`；類別註解「建立後不改」）；`order_items` 寫入只有 `BookingOrchestrator.java:253`（`source=BOOKING`）與 `ModificationApplier.java:78`（`MODIFICATION`），`main` 內唯一刪除為 `E2eJourneyDataCleanupService.java:94`（整張訂單一起刪），無其他 `delete` / 原生 UPDATE；`BookingOrchestrator.java:235`（`first` = 全部群組日期最小值）、`:243`；`setFirstServiceDate` 全 repo 無呼叫；`createVisits` 只在 O1（`BookingOrchestrator.java:285`）與變更結清（`ModificationApplier.java:95`），故 `PENDING` 訂單也有行程。`OrderDetailService.java:119–165`（`build`：`items`、`visits`、`effective` 已讀出；`:141`、`:159` 與 M41 引用相符）、`:452–490`（`cards`：`:463` `findByOrderIdIn` 只給 `lastServiceDate` 用、`:474–476`、`:483–488`）；`SitterLedgerService.java:40–71`（`:53`、`:64–65`）；`AdminOrderService.java:128–143`（E27 `build(order, ADMIN, now, true)`，再以 `base.firstServiceDate()` 重組，隨 E2 修正）；`VisitQueryServiceImpl.java:38–47`（一次查詢）；`effectiveServiceDateRanges` 呼叫端只有 `OrderDetailService:465`、`SitterLedgerService:53`。快照：`accountSnapshot` / `PayoutSnapshotCipher.decrypt` 全 `main` 只在 `PaymentViews.java:52–55`；`PaymentViews.list` 呼叫端只有 `PaymentQueryService.java:49`（E10，`readerRole`：ADMIN 先 `requireReadable`，否則 `OrderAccess.partyRole`，皆取自 token）與 `OrderDetailService.java:136`（E2 `adminView=false` 後 `withoutSnapshot`；E27 `true` + `ADMIN`）；`QuoteService` / `ModificationService` 只 `encrypt`；E6 / E14 / E15 / E19 / E23 回應與冪等回放 body 皆不含 `PaymentView`；`order_logs` payload、通知範本（`V20261212_10`）無快照欄位（`PAYOUT_ACCOUNT_*` 為保母本人通知，屬 SD-SUPPLY）；`SitterProfileController` 只回保母本人帳號。E29：`AdminOrderService.java:254–328`（交易 B 的 `now` 寫入 `cancelPendingVisits`、`ended_at`、`voidPayment`、`verifiedAt`），`Payment extends VersionedEntity`、`JpaAuditingConfig` 以 `Clock` 提供 `@CreatedDate`。
> 唯讀查證（前端 / 測試）：`KV`（`components/orders/common.tsx:197–206`，`testId` 落在值 `span`）；`OwnerOrderDetail.tsx:287`、`SitterOrderDetail.tsx:418`、`AdminOrderPage.tsx:316`、`OrderListPage.tsx:43`、`SitterLedger.tsx:108` 皆經 `formatServicePeriod`，`firstServiceDate` 無任何業務邏輯使用；`PaymentSection.tsx:340`；`PaymentSection.test.tsx:59–72`；`payment-dispute.spec.ts:57–63`；`OrderHistoryIntegrationTest.java:110–134`（`lastServiceDateBatched`，`c` 為 `fx.order` 無群組）；`DisputeAndAdminIntegrationTest.java:470–486`（E30 服務期間）；`PaymentIntegrationTest.java:58–117`（`@Nested @DisplayName("PaymentQueryIntegrationTest")`，SD §10.3 類別名即 `@Nested` 名稱，`PaymentReviewIntegrationTest` / `AdminOrderQueryIntegrationTest` / `SitterLedgerIntegrationTest` / `OrderDetailCompletionHintIntegrationTest` 同樣存在）；既有 E2E 真實後端斷言 `admin-dashboard.spec.ts:3617–3621`（AR-23 E27 首末 = V1，M41 後不變）；`openapi.json` 的 `OrderDetailResponse` / `OrderCard` / `LedgerOrder` 兩欄無 `required`、`PaymentView.accountSnapshot` 為 `$ref`，不需改結構。

### 結論

**可送使用者核准（無阻擋）**：0 項阻擋、0 項重要、8 項建議（測試設計與文字精確度）。AC：本 SD 179 / 179 不變（PRD-007 24 / 24，M41 改 AC-1.1 / 2.3 / 2.6 / 2.7 四列）；PRD-009 §1.9 後端對應 24 / 24（改 AC-1.7 / 1.8 / 3.1 / 3.6 / 3.7 五列）；PRD-009 §9.1 SD 類 8 列、PRD-007 §9.1（2027-01-01）SD-ORDER / 後端 / 前端 mock 5 列全部有落點。

### 重點查證

| 項目 | 結果 |
|------|------|
| BOOKING `service_dates` 不可變、無刪除路徑（§5.1.2 宣稱） | 成立。`OrderItem` 全欄 `updatable = false`、無 setter；寫入只有 O1（BOOKING）與變更結清（MODIFICATION，新建列）；變更減少只取消 `visits`；唯一刪除是 E2E 清理整張訂單。BOOKING 最早日 = `first_service_date`（`BookingOrchestrator:235`）成立 |
| 反例（新增 12-13 後 O10 仍 12-10 ~ 12-12） | 口徑正確：fallback 只取 `source='BOOKING'`，§6.3 明文禁止「含 `CANCELLED` 全部行程 MIN / MAX」與納入 MODIFICATION；§10.3 (c) 案例五端點各一 |
| 永不 null | 三層：有效行程 → BOOKING → `first_service_date`（`NOT NULL`）。第三層只在測試以 `fx.order` 直接造單時出現，與 `lastServiceDateBatched` 的 `c` 斷言相容 |
| `ServicePeriodResolver` 覆蓋與 N+1 | E2 / E27 單筆用 `build` 已讀的 `items`、`effective`，零新增查詢；E27 經 `AdminOrderService.detail → build`，不需另改；E3 / E4 `cards` 與 E30 批次：ranges 1 次 + 缺者 BOOKING 1 次（缺者空不查），並刪除 `cards` 的全量 `findByOrderIdIn`，整頁 SQL 數仍為常數。五端點全覆蓋，無其他回傳服務期間的端點（E28 無日期；`BOOKING_WITHDRAWN` 通知的 `firstServiceDate` 只在 O3，此時不可能有變更，與口徑等值） |
| 快照單點判斷 | 成立。解密唯一位置 `PaymentViews`，E10 / E27 同一方法，條件加入 `viewer == ADMIN ‖ status ∈ {UNPAID, SUBMITTED}` 即涵蓋全部出口；無冪等回放、E19、通知、log 漏網 |
| ADMIN 不論狀態；DISPUTED；駁回回 UNPAID | 與 PRD-007 BR-2、AC-2.3、AC-2.6、AC-2.7、baseline CQ-86 一致；判斷不看訂單主狀態；身分取自 token（GLOBAL §3.4） |
| `verifiedAt` 早於 `createdAt` 補註 | 足夠：寫明原因、影響範圍（`adjustments[]` 排序依 `created_at`、`mediatedAt` 取終態時間）與「TS / E2E 不得斷言 `verifiedAt ≥ createdAt`」。現有 TS-007 / TS-020 與 journey spec 無此類斷言（唯一 `expectBetween(supp.verifiedAt, t0, t1)` 為補款，非 `ADMIN_ADJUSTMENT`） |
| 部署相容 | 無遷移；後端先上即生效，舊前端已是「非 null 才渲染」與 `formatServicePeriod`；新 TS 步驟須 M41 前後端部署後才跑，已寫 |
| SD-FULFILL 維持 Approved | 合理：只改 §1.4 對應欄（testid 定義與測試都在 SD-ORDER）與 §2.3.1 註記，`effectiveServiceDateRanges` 簽名與語意未變，屬「同步實作細節」（doc-conventions §狀態）。見 R8-6 |
| SD-ERD | 純註解、無欄位，且本文件無狀態欄、隨 SD-ORDER 核准，不需狀態變動 |
| SD-FRONTEND-SPEC §4 例外表 | 不需要：三個新 testid 都帶角色 / 頁面前綴（`owner-` / `sitter-` / `admin-`），符合 §4 命名規範 |

### 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議 |
|---|-------|------|------|------|
| R8-1 | 建議 | §10.3 `ServicePeriodIntegrationTest`「E3 / E30 批次版 SQL 數不隨頁大小 / 筆數成長…含『部分訂單無有效行程』的頁」 | 新設計的 BOOKING 補查是條件式（缺者為空不查）。沿用 `lastServiceDateBatched` 的 `size=1` 與 `size=2` 相等斷言時，兩頁只要一頁含無有效行程訂單、另一頁不含，就會差 1 條而誤判失敗；現有資料剛好因 `c`（最新建立、排第一）兩頁都含缺者才不會出事，屬碰巧 | 寫明兩種頁面組成都要測：(i) 全頁都有有效行程 → 與現況相同條數；(ii) 頁內含缺者 → 恰多 1 條且不隨頁大小成長（比較的兩頁都須含缺者）；或改斷言「≤ 基準 + 1」 |
| R8-2 | 建議 | §10.3 `PaymentQueryIntegrationTest`「快照為 null 的案例以 `@MockitoSpyBean PayoutSnapshotCipher` 斷言未呼叫 `decrypt`」 | 同一次 E10 常同時有 `VERIFIED` INITIAL 與 `UNPAID` / `SUBMITTED` 補款，後者合法解密；若寫成 `verify(cipher, never()).decrypt(any(), anyShort(), any())` 會誤紅，寫成整體呼叫次數又會隨案例組合漂移 | 註明依 `paymentId` 參數比對：`never()).decrypt(any(), anyShort(), eq(nullSnapshotPaymentId))` |
| R8-3 | 建議 | §6.3 E10「其餘一律 null（JSON 不輸出）」；§9.2 E2E 斷言前提 | PRD-007 AC-1.1 與 TS 寫「E10 `accountSnapshot = null`」，但實際回應是欄位不存在。E2E 若照字面寫 `expect(p.accountSnapshot).toBeNull()` 會因 `undefined` 失敗（既有 journey 用 `not.toHaveProperty('accountSnapshot')`）；後端 `JsonNode.get` 也回 Java null 而非 `NullNode` | §9.2 或 §10.4 補一句：API 斷言以「欄位不存在」判定（E2E `not.toHaveProperty('accountSnapshot')`；後端 `has("accountSnapshot")` 為 false），供 `/ts`、`/e2e-write` 引用 |
| R8-4 | 建議 | §10.3 前端元件測試最後一句「mock E2E `frontend/e2e/payment-dispute.spec.ts:57–63` … 同理改 null」 | 只列 PRD-007 §9.1 指名的一處。同類「當事人視角 CHARGE `VERIFIED` 仍帶快照」的 mock 還有 `offline-payment.spec.ts` 的 `initial({ status: 'VERIFIED' … })`（:202、:231、:500、:502、:641、:680、:821、:828、:899、:906，`initial()` 預設帶 `ACCOUNT_X`，:123）與 `support/orderFixtures.ts:223`（`buildPayment` 預設帶快照，被覆寫為 `VERIFIED` / `VOID` 時沿用）。不會讓測試變紅（前端只看非 null），但 mock 與新契約不符，日後若有人依 mock 寫「VERIFIED 仍見快照」斷言會誤判 | 改為「當事人視角、CHARGE `VERIFIED` / `VOID` 的 mock 一律不帶 `accountSnapshot`（全 repo `frontend/e2e` 盤點，含 `offline-payment.spec.ts`、`payment-dispute.spec.ts`、`orderFixtures.buildPayment` 覆寫處），ADMIN 視角保留」，交 `/e2e-write` |
| R8-5 | 建議 | §2.4.2 `effectiveServiceDateRanges` 列「**只供本 SD `ServicePeriodResolver` 呼叫**」 | 現有兩個呼叫端（`OrderDetailService.cards`、`SitterLedgerService.ledger`）改完後確實只剩 resolver，但這句沒有強制機制；M39 已有 `OrderAggregateArchTest`，同類規則沒列就只是口頭約定，之後新端點直接呼叫會再出現第四種 fallback | 二擇一：在 §10.3 `OrderAggregateArchTest` 補一條「`VisitQueryService.effectiveServiceDateRanges` 只能被 `ServicePeriodResolver` 呼叫」；或把「只供」改為「E3 / E4 / E30 經 `ServicePeriodResolver` 呼叫」不宣稱排他 |
| R8-6 | 建議 | SD-FULFILL 變更紀錄 2027-01-01 列 | SD-FRONTEND-SPEC 同日列寫了「生效以使用者核准 SD-ORDER 為準」，SD-FULFILL 沒寫；SD-FULFILL 為 Approved，§1.4 已引用尚未核准的 SD-ORDER §9.3 testid 與 `ServicePeriodIntegrationTest`，若 SD-ORDER M41 被退回，Approved 文件會指向不存在的規格 | SD-FULFILL 該列補「生效以使用者核准 SD-ORDER M41 為準」 |
| R8-7 | 建議 | §4.5 `verifiedAt` 補註「`created_at` 由 `AuditedEntity` 的 `@CreatedDate` 在 INSERT（flush）時另取 `Clock`」 | Spring Data 的 `AuditingEntityListener` 在 `@PrePersist`（`save()` / `persist` 呼叫當下）填 `@CreatedDate`，不是 flush 時；結論不變（仍晚於交易開頭的 `now`），但時點描述不準，排查時會找錯位置 | 改「在 `save()`（`@PrePersist`）時另取 `Clock`」 |
| R8-8 | 建議 | §6.3 E2「`visits[]` 只列有效行程，與服務期間同一份資料」；§2.4.2 resolver 批次「輸入一頁 / 一個月的 `Order` 集合」 | (a) 無有效行程時 `visits[]` 為空而服務期間來自 BOOKING，「同一份資料」只在有有效行程時成立；(b) E30 會被排除的「淨額 0 的 `CANCELLED`」也會被送進 resolver 補查 BOOKING（多讀但不影響正確性與 SQL 條數） | (a) 改「有有效行程時與服務期間同一份資料」；(b) 選做：E30 先過濾再呼叫 resolver |

### 其他檢查（無問題）

- **追溯**：PRD-009 §9.1 八列 SD 類（SD-ORDER §6.3、§2.4.2、§5 / SD-ERD、§9.3、AC 表 / §10；SD-FULFILL §2.3.1、§1.4；SD-FRONTEND-SPEC §6.4.2）與 PRD-007 §9.1（2027-01-01）SD-ORDER E10、§9、AC / §10、後端 `PaymentViews`、mock spec 全部落點；無 PRD 未寫的自創規格（資料異常第三層退回值已列 §11.4 並附理由）。`@DisplayName` 前綴規則有寫。
- **安全**：不新增端點、不放寬權限；條件不成立時不解密（減少明文出現在記憶體與 log 的機會）；REFUND 一律 null 不變。
- **資料模型 / 併發 / 非同步**：無遷移、無新鎖、無事件變更；讀取皆在 `support.readOnly`。
- **API 契約**：欄位與型別不變，`openapi.json` 不需重匯；`lastServiceDate` 由可 null 變恆非 null 對前端為相容變更。
- **營運**：每頁 SQL 常數、無常駐執行緒、Hikari 無額外連線需求。
- **跨 SD**：`effectiveServiceDateRanges` 無 SD-ORDER 以外的呼叫端；SD-NOTIFY `BOOKING_WITHDRAWN` 範本的 `firstServiceDate` 只在 O3 使用，不受口徑影響；TS-020 AR-23 真實後端期望不變（M-END V1 仍為唯一有效行程）；PRD-020 §4.3、PRD-023 §3、PRD-024 §3 的字面差異已由上游 PRD-009 §9.1 / PRD-007 CQ-20 決定下次修訂時處理，本 SD 不需動。

### 待使用者回答

無。R8-1 ~ R8-8 皆為 SD 作者可直接修的測試設計與文字精確度；建議核准前至少修 R8-1、R8-2、R8-3（直接影響 `/dev` 與 `/e2e-write` 寫出的測試是否正確）。

### 狀態

SD-ORDER 維持 In Review；無阻擋，可送使用者核准（建議先修 R8-1 ~ R8-3）。SD-FULFILL 維持 Approved（補 R8-6 一句即可）；SD-ERD、SD-FRONTEND-SPEC 無狀態欄，隨 SD-ORDER 核准生效。
