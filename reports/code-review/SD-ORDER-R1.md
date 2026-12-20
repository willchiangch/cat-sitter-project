# 實作審查：SD-ORDER R1 熟客名單（保母登錄）休眠修改（2026-12-20，BASE 296e1fc → HEAD 296e1fc + 未 commit 工作目錄）

結論：符合設計（PASS）。沒有阻擋問題，只有 5 項低嚴重度的文件 / 測試補強，以及 1 項提示。

範圍：SD-ORDER §8.4.2 M34、§8.5 R1 列、§2.4.2、§3.4、§5.1.1b、§6.3 E2 / E5 / E31、§9.2（409 `QUESTIONNAIRE_CHANGED`、免填標籤）、§10.3 相關測試列與前端元件測試。

實際跑過的驗證：
- `mvn test`（JDK 21）：BookingQuestionnaire 14、BookingContext 10、EvaluationQuery 6、OrderAggregateArch 7、KycMigration 7，共 44 個，全數通過。預設 JDK 17 跑不起來（class file 65），屬環境問題，與本變更無關。
- `vitest run` PublicBookingPage.test.tsx、SitterOrderDetail.test.tsx：8 個全過。
- 變更檔的 eslint 與 prettier 都乾淨；`tsc -b` 成功（rc=0）。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-005 | AC-3.5 情境 2–4（熟客 / 無題目 / 熟客且無題目） | BookingRules.java:72-84；BookingOrchestrator.java:219、247-248 | BookingQuestionnaireIntegrationTest.java:146（情境 2）、:157（情境 3、4） | 符合 |
| PRD-005 | AC-3.7 熟客名單免填（R1 範圍：以 spy 模擬 isListed；真實名單待 R2 驗收） | BookingRules.java:76-78；RegularListQuery.java；TransitionalRegularListQuery.java:14-19；BookingContextService.java:47-51；QuestionnaireExemptReason.java:5；V20261220_10 | BookingQuestionnaireIntegrationTest.java:171 (1)、:188 (2)、:205 (3)、:232 (4)、:246 (5)、:258 (6)、:268 (7)、:287 (8)；BookingContextIntegrationTest.java:142、:162；PublicBookingPage.test.tsx:144-194、:196-215 | 符合 |
| PRD-006 | AC-1.3 免填顯示與熟客標記 | statusLabels.ts:166-179；SitterOrderDetail.tsx:220；E5 / E2 沿用 O1 寫入值（未改） | EvaluationQueryIntegrationTest.java:148；SitterOrderDetail.test.tsx:106-132 | 符合 |

AC 符合：3 / 3。

## 重點檢查結果

| 項目 | 結果 | 證據 |
|------|------|------|
| 三段短路順序 | 依序 isRegularOwner、isListed、listActive；前兩步成立就直接 return，不讀題目 | BookingRules.java:73-83 |
| 熟客時不呼叫 isListed | 有。E1 測 `never()`，E31 也測 `never()` | BookingQuestionnaireIntegrationTest.java:188-201；BookingContextIntegrationTest.java:142-159 |
| 匿名 / SITTER token 不呼叫 isListed | BookingContextService 只在 `viewerId != null` 且 currentRole 為 OWNER 時呼叫；E1 由 `@PreAuthorize("hasRole('OWNER')")` 擋。測試涵蓋匿名、他人 SITTER、保母本人三種 | BookingContextService.java:47；OrderController.java:91；BookingContextIntegrationTest.java:162-173 |
| E5 / E2 不呼叫 isListed | 有測：spy 回 true 或 false，E5 回應都不變，且 `never()` | EvaluationQueryIntegrationTest.java:148-171 |
| TransitionalRegularListQuery 不讀表 | 沒有注入任何依賴，固定 `return false` | TransitionalRegularListQuery.java:13-19 |
| 題目只讀一次（§3.4 末段） | listActive 在 main 只被 BookingRules:79 呼叫一次，E1 直接用回傳的 `q.questions()` 驗答案 | BookingOrchestrator.java:219-220 |
| NULL 列過濾 | 在 `findBySitterId` 之後統一 filter，之後的黑名單比對（:41）、白名單模式判定（:43）、白名單比對（:44）、方案黑 / 白名單（:50-71）都用過濾後的清單，三處都涵蓋 | TransitionalGatekeeperQuery.java:38-40 |
| 遷移與 §5.1.1b 一致 | 版號 V20261220_10 接在 V20261212_40 之後；SQL 與 SD 逐字相同（`SET LOCAL lock_timeout = '10s'`、單一 ALTER 內 DROP + ADD、三值 IN）；舊遷移檔沒動（diff 裡沒有其他 migration） | V20261220_10__order_sitter_listed_expand.sql:5-12 |
| 前端收到 409 後的處理 | override 有值就一律視為需填，不看 E31 `required`；保留仍有效的答案；invalidate E31 但顯示不依賴它；顯示 EX-25 文案 | PublicBookingPage.tsx:109-110、256-275；errorMessages.ts:267-268 |
| 409 換新 Idempotency-Key、不自動重送 | useIdempotentAction 收到非 retryable 的 4xx 會把 keyRef 清成 null，下次送出產生新 key；catch 內沒有重送邏輯 | useIdempotentAction.ts:29-34；PublicBookingPage.test.tsx:189-191（新 key）、:196-215（只呼叫 1 次） |
| 標籤三值與未知值 | 三值各自明確對映；未知值、undefined、null 都回「免填」並 console.warn；舊的二分寫法已移除 | statusLabels.ts:166-179；SitterOrderDetail.tsx:220 |
| 熟客標記不受 SITTER_LISTED 影響 | 有測 | SitterOrderDetail.test.tsx:126-132 |

§10.3 案例覆蓋：`BookingQuestionnaireIntegrationTest` (1)–(8) 都有，而且斷言都檢查 DB 欄位或 order_logs payload，不是只看狀態碼。`BookingContextIntegrationTest` 涵蓋 SITTER_LISTED、熟客優先、匿名與 SITTER 不呼叫、N3 NULL 列。`EvaluationQueryIntegrationTest` 涵蓋直接造資料、`isRegularOwner=false`、不呼叫、E2 對飼主回 SITTER_LISTED。前端 (1)(2)(3) 與標籤三值加未知值也都有。N3 測試真的能區分修正前後：修正前，匿名訪客遇到 NULL 黑名單列時 `Objects.equals(null, null)` 成立會被擋；登入飼主遇到 NULL 白名單列會開啟白名單模式而被擋。

## 實作者自報偏離的判定

| # | 偏離 | 判定 | 理由 |
|---|------|------|------|
| 1 | N3 在測試內 `ALTER TABLE ... DROP NOT NULL`，finally 還原 | 可接受 | R1 schema 的 `target_user_id` 是 NOT NULL（V20260527_01:25），不放寬就造不出 R2 的 Email-only 資料。base 沒有包交易、容器是單一 static，finally 會刪 NULL 列並還原約束，副作用有控制。SD 沒寫這點，列為問題 #4 補 SD |
| 2 | 用 `@MockitoSpyBean` 包真 bean，而不是 `@MockitoBean` | 可接受，且比 SD 寫法好 | 案例 (7) 要驗真實過渡實作恆 false；用 MockitoBean 會蓋掉真 bean，就驗不到。spy 會在每個測試後重置，stub 不會外洩。SD 文字要跟著改（#1） |
| 3 | KycMigrationIntegrationTest 加 `version <= '20261212.40'` | 可接受 | 原斷言用 `LIKE '202612%'` 加 `containsExactly`，只要新增 202612 的遷移就一定會壞。改成限定本鏈範圍，測試意圖不變 |
| 4 | ArchTest 只涵蓋 GatekeeperRuleRepository / GatekeeperRule | 可接受 | R2 的名單 Repository / 實體還不存在，沒辦法寫進規則。兩個 FQN 都確認存在（domain/repository/GatekeeperRuleRepository.java、domain/model/GatekeeperRule.java），規則不是空轉。R2 時由 SD-IDENTITY 補上名單類別 |
| 5 | 不用 Testing Library，改用 react-dom/client 加 act；SitterOrderDetail 測試另開檔 | 可接受 | node_modules 裡沒有 @testing-library；另外引入依賴反而算多做。SD §10.3 寫的是「可併入同批」，不是強制同檔。SD 文字要改（#2） |
| 6 | 收到 409 後整個瀏覽期間都視為需填；payload.questions 為空時會帶 `answers: []` | 可接受 | §9.2 要求「一律視為需填」，而且問卷顯示不能只依賴重抓的 E31，所以沿用整段瀏覽期間符合設計。後端回 409 代表當下需填且缺必填題，payload 不會是空陣列；就算是空的，帶 `answers: []` 後端也能接受（之後若被判免填，答案會被忽略）。沒有實際風險 |

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 低 | 文件落後 | SD-ORDER.md:2171（§8.5）、:2275（§10.3） | 測試用 `@MockitoBean RegularListQuery` | 三個測試類別都用 `@MockitoSpyBean`（BookingQuestionnaireIntegrationTest.java:37-38 等） | 改成「`@MockitoSpyBean` 包過渡實作，以 doReturn 模擬 true」，並說明原因：案例 (7) 需要真 bean |
| 2 | 低 | 文件落後 | SD-ORDER.md:2324 | 前端元件測試用「vitest + Testing Library」 | 專案沒有 Testing Library，測試用 react-dom/client 加 act（PublicBookingPage.test.tsx:1-3） | SD 改成「vitest（jsdom），react-dom/client + act」，或另外決定是否引入 Testing Library |
| 3 | 低 | 文件落後 / 範圍 | SD-ORDER.md:1555（本次 diff 新增） | 原 SD 沒有這條 | 在 Approved SD 的 E5 契約新增「NOT_REQUIRED 時 answers 固定回 `[]`」，但沒寫變更紀錄 | 內容符合現行實作（EvaluationQueryIntegrationTest.java:159-160 有驗），依 doc-conventions L52 屬「同步實作細節」，不必退回 In Review；建議在 §13 補一列變更紀錄，或改由 sd-architect 補 |
| 4 | 低 | 設計問題 | SD-ORDER.md:2272（§10.3 BookingContext N3） | 「原生 SQL 造資料」 | R1 schema 是 NOT NULL，必須在測試內暫時 DROP NOT NULL 才造得出資料（BookingContextIntegrationTest.java:179-195） | SD 註明 N3 需要在測試內暫時放寬約束並還原，免得之後被當成違規 |
| 5 | 低 | 測試不足 | BookingContextIntegrationTest.java:176-196 | N3 只要求全域黑 / 白名單 | 已測全域黑、全域白、方案白；沒測方案黑名單 NULL 列（匿名時 `Objects.equals(null, null)` 會隱藏方案），也沒測 E1 路徑 | 實作在 TransitionalGatekeeperQuery.java:38-40 是一次過濾，已經涵蓋。可選擇補一筆 `BLACK` + `PLAN` + NULL，斷言匿名時 plans 仍為 2 |
| 6 | 提示 | 前端 | statusLabels.ts:175 | 未知值顯示「免填」 | 用 `Record` 直接查表，像 `constructor` 這類原型鏈 key 會拿到 function 而不走 fallback | 後端是 enum，實際碰不到。想更嚴謹可改用 `Object.hasOwn(QUESTIONNAIRE_EXEMPT_LABELS, reason)` |

其他觀察（不列問題）：BookingRules.java:73 拿掉了原本的 `ownerId != null` 防禦。§2.4.2 規定兩個參數都非 null，而兩個呼叫端都保證是 OWNER token（BookingContextService.java:47、OrderController.java:91），符合契約。

## 分類統計

- 偏離設計：0
- 多做：0（#3 計入文件落後）
- 設計問題：1（#4）
- 測試不足：1（#5）
- 全域違反：0
- 文件落後：3（#1、#2、#3）
- 提示：1（#6）

阻擋問題：無。
