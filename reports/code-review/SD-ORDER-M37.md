# 實作審查：SD-ORDER M37（2026-12-25，BASE fdfce3a → HEAD fdfce3a + 工作目錄未 commit 變更）

結論：符合設計（有 2 項非阻擋的小問題，可順手修）

範圍：§6.3 E2 `mediation.adjustments[]` 排序、§8.4.2 M37、§10.3 `OrderDetailMediationIntegrationTest` 列、§13 2026-12-25 變更紀錄。改動檔：`OrderDetailService.java`、`OrderDetailMediationIntegrationTest.java`、`docs/sd/SD-ORDER.md`。

測試實跑：`mvn -q test -Dtest=OrderDetailMediationIntegrationTest`（JDK 21）→ Tests run 5、Failures 0、Errors 0。預設 JDK 17 會因 class file 65 無法載入，需用 21 跑。

## AC 對照

| PRD | AC | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| PRD-020 | AC-3.3（M37 排序第 1 鍵 created_at 正序） | OrderDetailService.java:181-182（`Comparator.comparing(Payment::getCreatedAt, OffsetDateTime.timeLineOrder())`） | OrderDetailMediationIntegrationTest.java:103-106（manual at-1s、exportedLow at+1s → 期望 manual, high, low） | 符合 |
| PRD-020 | AC-3.3（M37 第 2 鍵：同時間 EXPORTED_REFUND 先於 MANUAL） | OrderDetailService.java:183（`thenComparing(p -> p.getSourcePaymentId() == null)`，false 先於 true） | OrderDetailMediationIntegrationTest.java:98-100（3 筆同 created_at、MANUAL UUID 最小 0000…，期望補登在前；舊程式（PG `ORDER BY created_at, id`）會讓 MANUAL 排第一，測試有鑑別力） | 符合 |
| PRD-020 | AC-3.3（M37 第 3 鍵：id 無號序） | OrderDetailService.java:184（`p.getId().toString()` 字串比較；UUID.toString 固定寬度小寫 hex，字典序 = 無號位元組序 = PG uuid 序） | OrderDetailMediationIntegrationTest.java:86-87、100（1000… vs ffff…；改用 `UUID::compareTo` 有號比較會把 ffff… 排前而失敗，測試有鑑別力） | 符合 |
| PRD-020 | AC-3.3（E2 `payments[]` 原順序不變） | OrderDetailService.java:135-136（`paymentViews.list` 吃 `paymentRows` 原清單）、199-200（`.sorted()` 產生新清單，不動 `paymentRows`） | OrderDetailMediationIntegrationTest.java:108-112（與 PG `ORDER BY created_at, id` 逐筆相同） | 符合 |
| PRD-020 | AC-3.3（OWNER / SITTER / ADMIN 一致） | OrderDetailService.java:118（E2 / E27 共用組裝）、166 | OrderDetailMediationIntegrationTest.java:31-39 `sameMediation`（OWNER、SITTER、E27 三份 JSON `isEqualTo`），新測試兩個情境都走 `sameMediation` | 符合 |
| PRD-020 | AC-3.3（O15 既有案例跟著新排序） | 同上 | OrderDetailMediationIntegrationTest.java:60-61（對照 SQL 改為 `ORDER BY created_at, (source_payment_id IS NULL), id`，與 Comparator 同義） | 符合 |

AC 符合：6 / 6

## SD 內文查證

| SD 敘述 | 查證 | 結果 |
|--------|------|------|
| `created_at` 由 `AuditedEntity` 的 `@CreatedDate` 取注入的 `Clock` 寫入，不走 DB `DEFAULT now()` | AuditedEntity.java:38-40（`@CreatedDate`、`updatable = false`）；JpaAuditingConfig.java:17、21-23（`dateTimeProviderRef` → `OffsetDateTime.now(clock)`）；E29 的補登與手動列都經 `paymentRepository.save`（AdminOrderService.java:298、306），不是原生 SQL | 正確 |
| 補登先列、手動列最後，與 E29 處理順序一致 | AdminOrderService.java:297-304 先跑 `exported` 迴圈，305-311 才建 MANUAL | 正確 |
| `payments` 查詢與 E2 `payments[]` 順序不變 | OrderDetailService.java:135 仍是 `findByOrderIdOrderByCreatedAtAscIdAsc` | 正確 |
| 前端不改 | MediationResult.tsx:20、31 直接照後端順序 map，沒有自行排序 | 正確 |
| 無契約欄位變更、無遷移 | diff 無 DTO / migration 變動 | 正確 |

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 低 | 全域違反（程式品質） | OrderDetailService.java:169-185 | — | 新的 Javadoc 與 `ADJUSTMENT_ORDER` 欄位插在原本 `mediation()` 的 Javadoc 與方法之間，原 Javadoc（170-175）變成懸空註解，掛不到 `mediation()`（IDE / javadoc 會視為 dangling） | 把 176-184 的欄位與其 Javadoc 移到 170 之前（或移到類別欄位區），讓原 Javadoc 緊貼 `mediation()` |
| 2 | 低 | 文件落後 | docs/sd/SD-ORDER.md:6（表頭「核准」列）、2561-2562（§13） | §13 同一批未 commit 變更內同時寫了「Approved → In Review」與「In Review → Approved（使用者 2026-12-25『核准 SD-ORDER』）」 | 表頭狀態全程為 Approved（diff 沒改），「核准」列仍停在 2026-12-20，沒有反映 2026-12-25 的再核准（M35 那次也沒補，屬既有落後） | 請主流程確認使用者確實在當次對話說過「核准 SD-ORDER」（硬性規則 1，agent 不得自寫 Approved）；確認後在表頭「核准」列補 2026-12-25（M35、M37）兩次再核准 |

各分類問題數：偏離設計 0、多做 0、設計問題 0、測試不足 0、全域違反 1（低）、文件落後 1（低）。

阻擋問題：無。

## 備註

- 測試以 `UPDATE payments SET id` 改主鍵造資料，本測試通過；但 order_logs payload `transitions` 內仍是舊 id，只影響測試資料一致性，不影響本案斷言。
- §10.3 只寫了同時間案例，測試另外覆蓋「不同 created_at 時間優先」與「E2 payments[] 順序不變」，屬補強，不算多做。
