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
