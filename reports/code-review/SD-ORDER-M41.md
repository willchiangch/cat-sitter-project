# 實作審查：SD-ORDER M41（2027-01-01，BASE 98fce02 → HEAD 98fce02 + 未 commit 變更）

結論：符合設計（無阻擋問題；4 項 SD 措辭 / 狀態回寫建議，不要求改程式）

範圍：`git diff 98fce02` 17 檔 + untracked `ServicePeriodResolver.java`、`ServicePeriodIntegrationTest.java`。已實跑（JDK 21）：`ServicePeriodIntegrationTest` 9/9、`PaymentIntegrationTest` 24/24（含 nested）、`DisputeAndAdminIntegrationTest` 24/24、`OrderAggregateArchTest` 10/10、`OrderHistoryIntegrationTest` 4/4；前端 vitest 13 檔 167 passed、`tsc --noEmit` 無錯。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-007 | AC-1.1 快照可見範圍 | `PaymentViews.java:54`、`:66-69`（`includeSnapshot && CHARGE && snapshot!=null && (ADMIN 或 UNPAID/SUBMITTED)`）；E10 viewer 取自 token `PaymentQueryService.java:36-49`；E2 `includeSnapshot=false` + `withoutSnapshot` `OrderDetailService.java:137-140`；`default-property-inclusion: non-null` 使欄位不存在 | `PaymentIntegrationTest.java:176`（UNPAID/SUBMITTED 雙方四欄位、VERIFIED 雙方不存在、ADMIN 四欄位）、`:195`（O16 / O8 VOID，amount / currentSubmissionId 照常）、`:227`（T8 VOID + 同次 E10 VERIFIED INITIAL）、`:265`（REFUND 三角色皆無）；不解密以 `verify(cipher, never()).decrypt(any(), anyShort(), eq(paymentId))` 逐筆斷言（`:82`），欄位以 `has()==false` 判定（R8-2 / R8-3 皆符合）；前端 `PaymentSection.test.tsx:180-207` | 符合 |
| PRD-007 | AC-2.3 駁回後恢復快照 | 同上（UNPAID 即可見） | `PaymentIntegrationTest.java:492`（駁回→UNPAID 雙方四欄位→重傳→E14→雙方不存在且不解密） | 符合 |
| PRD-007 | AC-2.6 DISPUTED 仍可見 / E29 作廢 | 判斷不看訂單主狀態 `PaymentViews.java:66-69` | `PaymentIntegrationTest.java:246`（DISPUTED + SUBMITTED 補款三角色四欄位；E29 作廢後當事人不存在、ADMIN 四欄位） | 符合 |
| PRD-007 | AC-2.7 ADMIN 不論狀態 | E27 `AdminOrderService.java:131` → `build(…, ADMIN, …, true)` | `DisputeAndAdminIntegrationTest.java:153`（待辦 RESOLVED + VERIFIED、O16 VOID → E27 四欄位；同筆當事人 E10 不存在） | 符合 |
| PRD-009 | AC-1.7 E2 服務期間 | `OrderDetailService.java:142`、`:160`（`period.first()/last()`）；`ServicePeriodResolver.java:43-57` | `ServicePeriodIntegrationTest.java:154`（a/b/c + O3，飼主 / 保母）、`:194`（E27）；前端 `OwnerOrderDetail.test.tsx:103`、`SitterOrderDetail.test.tsx:168`、`AdminOrderPage.test.tsx:645` | 符合 |
| PRD-009 | AC-1.8 無有效行程 → 原預約首末 | `ServicePeriodResolver.java:85-94`（只取 BOOKING、無列退 `first_service_date`） | `ServicePeriodIntegrationTest.java:154`（(b) `visits[]` 空、首末 D1~D3）、`:177`（E2 / E27 SQL 數不變）、`:236`（資料異常分支） | 符合 |
| PRD-009 | AC-3.1 E30 | `SitterLedgerService.java:52-66`（R8-8 先濾淨額 0 CANCELLED 再送 resolver） | `ServicePeriodIntegrationTest.java:276`（a/b/c）、`:290`（SQL 數 (i)/(ii)、淨額 0 CANCELLED 不補查） | 符合 |
| PRD-009 | AC-3.6 E3 / E4 ACTIVE | `OrderDetailService.java:464`、`:473-475`（`resolveAll`，刪除 `findByOrderIdIn` 與 `lastServiceDate` 靜態方法） | `ServicePeriodIntegrationTest.java:210`、`:224` | 符合 |
| PRD-009 | AC-3.7 E3 / E4 HISTORY | 同上；`OrderItemRepository.java:18` 新衍生查詢 | `ServicePeriodIntegrationTest.java:210`、`:224`（b/c）、`:246`（E3 SQL 數 (i)/(ii)） | 符合 |

AC 符合 9 / 9。

### 指定確認項

- **E30 先排除淨額 0 CANCELLED（R8-8）**：`SitterLedgerService.java:53-54` 的過濾條件 `CANCELLED && net.getOrDefault(id,0)==0` 與迴圈跳過條件 `:59-61` 完全相同，列出者必在 resolver 輸入集合內，`ranges.get` 不會 null；`COMPLETED` 淨額 0 仍列且有值。`ServicePeriodIntegrationTest.java:290` 以 SQL 條數驗證撤回單（淨額 0）不觸發 BOOKING 補查。正確。唯一風險是兩處條件重複，未來只改一處會 NPE（建議抽成 `listed(o, n)` 私有方法，非必要）。
- **ArchUnit**：`OrderAggregateArchTest.java:128-143`。以 `callMethodWhere(name == effectiveServiceDateRanges && owner isAssignableTo VisitQueryService)` 涵蓋介面與 Impl 呼叫，`MAIN` 排除測試碼；另有反向檢查「`ServicePeriodResolver` 必須呼叫」防空轉。現況 main 只有 `ServicePeriodResolver.java:68` 呼叫，規則有效（M41 前 `OrderDetailService` / `SitterLedgerService` 的呼叫會讓它紅）。盲點：方法參考（`visitQueryService::effectiveServiceDateRanges`）在 ArchUnit 屬 `JavaMethodReference`，不是 `JavaMethodCall`，不會被抓到；要封死可改用 `callCodeUnitWhere` 或補 `accessTargetWhere`（低，選做）。

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 低 | 設計問題 | SD-ORDER §10.3 `ServicePeriodIntegrationTest` 列 (i)；程式 `OrderDetailService.java:464`（刪 `findByOrderIdIn`） | E3 / E30 (i)「兩者條數相等，且與 M41 前現況相同」 | §2.4.2 / M41 本身要求刪除 `cards` 內的 `findByOrderIdIn`，E3 (i) 因此比 M41 前少 1 條；E30 (i) 才與 M41 前相同。測試 `:246` 只斷言 size=1 == size=2 與 (ii) = (i)+1，沒有斷言「同 M41 前」（也不該斷言） | 寫回 SD：(i) 改為「E3 比 M41 前少 1 條（刪除 `cards` 的 `findByOrderIdIn`）、E30 與 M41 前相同」。程式不改 |
| 2 | 資訊 | 文件（選做） | SD-ORDER §10.3 `PaymentQueryIntegrationTest` / `PaymentReviewIntegrationTest` / `AdminOrderQueryIntegrationTest` / `SitterLedgerIntegrationTest` 列 | 列為測試類別 | 實為 `PaymentIntegrationTest` / `DisputeAndAdminIntegrationTest` 內 `@Nested` + 同名 `@DisplayName`（`PaymentIntegrationTest.java:113`、`:452`；`DisputeAndAdminIntegrationTest.java:130`、`:512`），此為 M41 前既有慣例，非 M41 引入 | 不算偏離。可在 §10.3 表頭補一句「類別可為同名 `@DisplayName` 的 `@Nested`，54 類別數依 `@DisplayName` 計」，避免日後 grep 檔名找不到 |
| 3 | 低 | 設計問題 | SD-ORDER §8.4.2 M41「範圍」：「`accountSnapshot` 本來就是 nullable，只補 description」；程式 `PaymentView.java:11-14`、`docs/api/openapi.json` | 說欄位是 nullable | OpenAPI 的 `PaymentView` 沒有 `required`，`accountSnapshot` 是選填（不輸出），不是 `nullable`；結構差異僅新增 `description`（已用 JSON 逐鍵比對確認）。依 §6.1「null 不輸出」，不加 `nullable` 才與實際回應一致 | 寫回 SD：改為「本來就是選填（非 required、不可見時欄位不存在），只補 description」。程式不改、不加 nullable |
| 4 | 低 | 設計問題 | SD-ORDER §10.3「前端元件測試」：「E10 CHARGE `VERIFIED` 帶 `accountSnapshot: null` → 0」；程式 `frontend/src/api/orderApi.ts:187`（`accountSnapshot?: AccountSnapshot`）、`PaymentSection.test.tsx:196-200`（`as unknown as PaymentView`） | 以 `null` 值描述前端案例 | 與同 SD R8-3（欄位不存在，不是 JSON null）矛盾；前端型別 `?:` 正確反映契約，主案例以「鍵不存在」測（`:185-193`），`null` 案例以強制轉型當防呆補測 | 寫回 SD：主案例改為「不帶 `accountSnapshot`（鍵不存在）→ 0」，`null` 列為防呆選測。型別不改（改成 `| null` 反而違反契約） |
| 5 | 低 | 文件落後 | SD-ORDER §9.3 第 2369 行「訂單服務期間（…；待實作，M41）」、§8.4.2 M41 列 | 標「待實作」 | 三個 testid 已實作：`OwnerOrderDetail.tsx:287`、`SitterOrderDetail.tsx:418`、`AdminOrderPage.tsx:316`（`KV` 值 `span`，`common.tsx:197-206`） | 比照 M38「2026-12-26 已實作」，合併前把 §9.3 與 M41 列改標「2027-01-01 已實作」 |
| 6 | 資訊 | 測試（可接受） | `ServicePeriodIntegrationTest.java:177` | E2 / E27「與 M41 前條數相同」 | 測試比的是同一訂單「有有效行程」vs「全部取消」條數相等，沒有對 M41 前基準比較 | resolver 單筆方法不查 DB（`ServicePeriodResolver.java:43-57`），此代理斷言足以證明不增查詢；不要求補 |
| 7 | 資訊 | 測試資料 | `PaymentIntegrationTest.java:85-89`、`ServicePeriodIntegrationTest.java:124-128` `makeAdminReadable` | — | 以 `SERVICE_DISPUTE` + `resolution='SITTER_VERIFIED'` 造 RESOLVED 待辦，只為開可讀範圍，組合不一定是正式流程會產生的 | 不影響結論；日後若對 `resolution` 加 CHECK 約束會紅，屆時改用合法組合 |

未發現：多做、全域違反（無遷移、無 `LocalDateTime.now()`、快照不可見時不呼叫 `decrypt`、無敏感資料進 log / 回應）、前端偏離（快照渲染條件 `PaymentSection.tsx:340` 未改，符合「前端不自行判斷」；元件測試 mock 盤點已依 R8-4 把當事人 `VERIFIED` / `VOID` mock 的快照移除、ADMIN 保留，`frontend/src` 內無其他帶快照的 mock）。`frontend/e2e/**` 的 mock 對齊與 TS-009 / TS-007 / TS-020 回寫依 SD 歸 `/e2e-write` / `/ts`，不在本次範圍；E2E 須在 M41 前後端都部署後才跑正式站。
