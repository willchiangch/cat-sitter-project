# 實作審查：SD-TRUST §2.6.1 P10-0（2026-12-25，BASE 960c6a0 → HEAD 960c6a0 + 未 commit 變更）

結論：符合設計（無阻擋問題；有 2 項低嚴重度建議修、文件落後 1 組）

範圍：`git diff 960c6a0`（14 檔）＋ untracked `backend/src/test/java/com/petsitter/trust/ReferralInterimHardeningIntegrationTest.java`。
測試實跑（JDK 21）：`ReferralInterimHardeningIntegrationTest`（14）、`TrustCircleAndReferralTest`（5）、`GatekeeperNullTargetIntegrationTest`（3）、`NotificationSitterNameIntegrationTest`（3）、`ReferralAndFavoriteIntegrationTest`（2）、`ReferralOrderPreconditionIntegrationTest`（3）全綠，BUILD SUCCESS。

## AC 對照（P10-0 沒有 AC 編號，以 §2.6.1 條目為單位）

| 出處 | 條目 | 實作位置 | 測試位置 | 結果 |
|-----|----|---------|---------|------|
| §2.6.1 / CQ-14 | orderId 必填 → 400 VALIDATION_FAILED field=orderId | ReferralService.java:110-112 | ReferralInterimHardeningIntegrationTest.java:88-99（0 列 referral_logs / notifications） | 符合 |
| §2.6.1 | ownerId 一律忽略，飼主取自 getParticipants | ReferralService.java:119-139（request.getOwnerId 已無任何讀取） | ReferralInterimHardeningIntegrationTest.java:135-145（收件者為訂單 owner，stranger 0 則） | 符合 |
| §2.6.1 / BR-12 | message strip（GLOBAL §2.7，含 U+3000/U+00A0）後 0-200 code point，超過 → 400 field=message、max=200 | ReferralService.java:114-117；TrustCircleException.java:27-35 | ReferralInterimHardeningIntegrationTest.java:101-117（199 漢字 + 1 emoji = 200 cp / 201 UTF-16，頭尾 U+3000；201 cp → 400、payload.max=200） | 符合 |
| §2.6.1 | referral_logs.message 與通知 message 參數都用 strip 後值 | ReferralService.java:170、176 | ReferralInterimHardeningIntegrationTest.java:119-133 | 符合 |
| §2.6.1 | recommendedSitterIds 去重 | ReferralService.java:104-106 | ReferralInterimHardeningIntegrationTest.java:160-170 | 符合 |
| §2.6.1 / T4-5 | 空 recommendedSitterIds → 400 VALIDATION_FAILED field=recommendedSitterIds（取代 MSG_DATA_INVALID_INPUT） | ReferralService.java:107-109 | ReferralInterimHardeningIntegrationTest.java:195-205（空陣列與缺欄位） | 符合 |
| CQ-19 / BR-12 | 同一 orderId 第二次 → 409 REFERRAL_ALREADY_SENT，不寫不通知；不加鎖不加唯一鍵 | ReferralService.java:134-137；ReferralLogRepository.java:12 | ReferralInterimHardeningIntegrationTest.java:147-158 | 符合（文案見問題 1） |
| T4-3 | 非夥伴與黑名單合併為 403 NOT_IN_TRUST_CIRCLE、文案「無法轉介給所選的保母」 | ReferralService.java:147-157 | ReferralInterimHardeningIntegrationTest.java:172-193（code、message、payload 相同；不含 id、不含「黑名單」；0 列） | 符合 |
| §2.6.1 | 判斷順序 空對象 → orderId → message → 404 → 403 → 409 → 409 已轉介 → 對象 403 | ReferralService.java:103-157 | ReferralInterimHardeningIntegrationTest.java:207-238（逐對相鄰兩步驗證） | 符合 |
| §2.6.1 | 401 / 403 ROLE_MISMATCH（類別層 @PreAuthorize） | TrustCircleController.java:22 | ReferralInterimHardeningIntegrationTest.java:297-312（真 JWT + 真 filter chain，兩端點） | 符合 |
| §2.6.1 | 候選：無自己婉拒、owner=ownerId 的訂單 → 403 FORBIDDEN；ownerId 不存在也 403 | ReferralService.java:64-67 | ReferralInterimHardeningIntegrationTest.java:253-293（COMPLETED / O4 / O7 真 API / 飼主撤回真 API → 403；不存在 → 403；他保母婉拒 → 403、婉拒者本人 → 200） | 符合 |
| SD-ORDER §2.3.5 / §2.4.1 | hasDeclinedOrderOf：CANCELLED、cancelled_by=SITTER、有 ORDER_REJECTED log；單次 EXISTS、無 N+1、SUPPORTS | OrderQueryService.java:45（類別 SUPPORTS readOnly）、181-186；OrderRepository.java:35-46（native EXISTS，走 ix_orders_owner_list / ix_order_logs_action，V20261122_01:92、352） | 同上 | 符合 |
| §2.6.1 | TrustCircleException 可選 payload，handler 呼叫帶 payload 的 ApiErrors.of | TrustCircleException.java:15-24、45-47；GlobalExceptionHandler.java:276 | 經 IT payload.field 斷言 | 符合 |
| §2.6.1「不變」 | DTO ownerId 保留、無遷移、無前端變更、路徑不變 | CreateReferralRequest.java:16-18；diff 無 migration / frontend 檔 | — | 符合 |
| §2.6.1 測試 (5) / 既有會變紅 | TrustCircleAndReferralTest:128/145、:173、GatekeeperNullTarget:82、ReferralAndFavorite:52、NotificationSitterName:104 改造婉拒訂單 + orderId | OrderFixtures.java:111-126（declinedOrder：CANCELLED + SITTER + SITTER_DECLINED + ORDER_REJECTED log） | 各檔 diff；ReferralInterimHardeningIntegrationTest.java:240-249（真 E7 婉拒） | 符合（:173 見問題 2） |
| GLOBAL §3.4 | 違規註記改「已收緊，P10-4 改為 orderId 後刪除」 | SD-GLOBAL-SPEC.md:137、:284 | — | 符合（狀態字樣見問題 3） |

符合 16 / 16。

## 問題清單

| # | 嚴重度 | 分類 | 位置 | SD 寫的 | 程式實際 | 建議 |
|---|--------|------|------|--------|---------|------|
| 1 | 低 | 偏離設計（PRD 文案） | ReferralService.java:136 | SD 未定文案；PRD-010 EX-12 定「此訂單已轉介過」 | 「此訂單已送出過轉介」 | 改用 PRD EX-12 文案，避免 P10-4 再改一次。前端不讀 message，不影響畫面 |
| 2 | 低 | 測試不足 | TrustCircleAndReferralTest.java:171-183；ReferralInterimHardeningIntegrationTest.java:253-261 | 候選「照現行過渡邏輯回傳」（含黑名單過濾） | 名為 should_ExcludeBlacklistedSitter 的測試沒設黑名單，斷言的其實是「夥伴被列入」；新 IT 候選 200 案例也沒驗黑名單排除 → 目前沒有任何測試證明 P10-0 授權閘後黑名單過濾仍生效 | 在 candidatesAllowedWithDeclinedOrder 加 `blacklist(partner2, owner)` 並斷言 partner2 不在結果；或修舊測試補 gatekeeper_rules BLACK。SD 寫「斷言不變」，所以舊測試不改不算偏離，但它從一開始就沒測到自己名稱的行為 |
| 3 | 低 | 文件落後 | SD-TRUST.md:7、:69；SD-GLOBAL-SPEC.md:137；PRD-010 docs/sa/fr/PRD-010-trust-circle-referral.md:7（歸屬 SD 欄「本卡目前 In Review」） | PRD-010 已於 2026-12-25 Approved（SD-TRUST.md:1070） | 仍寫 In Review / 待重新核准 | 三處改為 Approved（2026-12-25）。SD-TRUST.md:165 引用的 `ReferralService.java:134` 行號已過時（黑名單分支現在合併在 :153-155），可一併改寫成方法名 |
| 4 | 資訊 | 設計問題 | SD-TRUST.md:165 判斷順序 vs PRD-010 BR-17 | P10-0：輸入驗證（400）在 404 / 403 之前 | 程式照 SD | PRD BR-17 是 404 → 403 → 400。P10-0 是暫時契約，程式照 SD 正確；建議在 §2.6.1 或 P10-4 註明「P10-4 改依 BR-17 順序」，免得 P10-4 照抄 |
| 5 | 資訊 | 測試不足 | ReferralInterimHardeningIntegrationTest.java:130-132 | 通知 message 參數傳 strip 後值 | 純空白 → message=NULL，通知走範本 `{{#message}}` 不輸出「：」 | 只斷言 referral_logs.message 為 NULL，沒斷言通知內容無尾端「：」。可加一行 content 斷言 |
| 6 | 資訊（推測，既有問題，非本次引入） | — | ReferralService.java:142-144 | — | 飼主以 `users.role = 'OWNER'` 過濾；`switchRole` 不改 users.role（AuthService.java:288-310），若註冊為 SITTER 的帳號切到 OWNER 下單、被婉拒，轉介會 404「找不到飼主資料」 | 不在 P10-0 範圍；P10-4 重寫時改用帳號存在 / 未註銷判斷（SD-IDENTITY），不看註冊角色 |

## 實作者自行決定的判斷

| # | 決定 | 判斷 |
|---|------|------|
| 1 | recommendedSitterIds 丟 null 再去重 | 合理。`[null]` 落到「空」→ 400 field=recommendedSitterIds，不會 NPE；SD 沒禁止 |
| 2 | message strip 後空 → NULL | 符合 GLOBAL §2.7「選填欄位存 NULL」，也讓通知範本不輸出空的「：」 |
| 3 | 全部對象檢查完才寫入 | 符合 PRD-010 BR-12「整筆不建立、不通知」；舊程式邊查邊寫，靠交易回滾，現在更乾淨 |
| 4 | 推薦人 / 飼主 404 放在已轉介 409 之後 | 可接受。兩者不在 SD 判斷序列，實務上不可達（推薦人來自 token、飼主來自訂單）；放在所有 SD 列出的檢查之後，不會打亂 SD 序列 |
| 5 | 候選 403 用 FORBIDDEN 預設文案 | 符合 SD「403 FORBIDDEN」，預設文案不洩漏 ownerId 是否存在 |
| 6 | 新文案 | 「請指定要轉介的訂單」「推薦語最多 200 字」可接受；「此訂單已送出過轉介」與 PRD EX-12 不一致 → 問題 1 |
| 7 | DisplayName 用「PRD-010 BR-10 / BR-12」或「SD-TRUST §2.6.1」開頭 | 可接受。doc-conventions 要新測試以 `PRD-NNN AC-x.y` 開頭，但 PRD-010 的 AC 是 P10-4 契約（201、422、Idempotency-Key），P10-0 沒有對應的 AC，硬掛 AC 反而會誤導追溯 |
| 8 | 舊 should_ExcludeBlacklistedSitter 沒修 | 不違反 SD（SD 寫「斷言不變」），但它本來就沒測到名稱說的行為 → 問題 2 建議補 |

## 其他確認（無問題）

- 安全：身分取自 `TokenContext.getUserId()`（TrustCircleController.java:71、76）；歸屬 403 / 不存在 404 維持；候選不存在也 403 不 404；錯誤回應不含被拒對象 id 或成因。
- 資料：無遷移；`existsByOrderId` 是全表掃描，SD 已接受（P10-4 建唯一索引）。
- 併發：同一保母自我併發依定案不處理（SD 已寫明，不算問題）。
- 副作用：通知仍是交易內 enqueue（outbox），跟 referral_logs 同一交易。
- 範圍：沒有 SD 以外的 API、欄位或前端變更。
