# TS-JOURNEY-05: 信任/門禁邊界 (Trust & Gating Boundary)

| 項目 | 內容 |
| :--- | :--- |
| **對應需求** | PRD-017/SD-017（保母實名認證與資格審查）、PRD-018（保母公開檔案，見 `docs/sd/SD-018` 與 Journey A `PublicSitterProfilePage`） |
| **測試類型** | ✅ 跨模組整合測試（真後端、真資料庫，非 mock），負向測試 |
| **優先級** | P1（驗證的是既有 PRD-017 稽核修復過的邊界，走的不是正向流程） |
| **自動化狀態** | ✅ 已自動化 |
| **自動化路徑** | `frontend/e2e/journeys/trust-gating-boundary.spec.ts` |

---

## 一、測試邏輯定義 (Given / When / Then)

* **Given**：兩種「不該被信任」的保母狀態——(1) 送出 KYC 但尚未經 admin 審核通過；(2) 原本 `VERIFIED`，被 admin 停權。
* **When**：未登入訪客打開這兩種保母的匿名公開頁；另外對已停權保母，額外驗證停權「之前」就已成立的 `CONFIRMED` 訂單，停權「之後」是否仍可正常執行 Check-in。
* **Then**：兩種狀態的公開頁都應顯示模糊化內容（`gated=true`，不洩漏真實姓名/方案），但停權不影響已在途的訂單——Check-in 應正常成功。這條 journey 刻意不走正向流程，重點是把「目前程式碼的真實邊界行為」明確釘進測試，之後如果有人改動這個邊界，測試會立刻告訴你。

---

## 二、測試步驟與多維度驗證

### 測試 1：未過審保母

| 步驟 | 操作 (When) | 業務預期結果 (Then - Functional) | 技術校驗 |
| :--- | :--- | :--- | :--- |
| 1 | API：建立保母帳號、切換角色、送出 KYC，**不呼叫 admin 審核** | Profile 停在 `kycStatus=PENDING_REVIEW` | 以保母 token 呼叫 `GET /api/sitter/kyc/status` 斷言 `data.kycStatus=PENDING_REVIEW`（獨立 apiStep 留證據）。不釘這個前提的話，Profile 實際停在 `UNVERIFIED` 時步驟 2 照樣 gated、照樣綠燈 |
| 1.5 | API：保母帶自己的 token 打開發用自助升級端點 `POST /api/sitter/gatekeeper/subscription/mock {planTier: ULTIMATE}`（fix-batch12 J4 / 驗收 A7） | 正式站不存在這支端點 | 斷言 404；再 `GET /api/sitter/gatekeeper/subscription` 斷言 `planTier=FREE`（apiStep 回傳 `{mockStatus, subscription}`）。端點是 `@Profile("local")` 白名單，過去只有 JUnit 證明正式站 404 |
| 2 | UI：全新未登入瀏覽器 context 打開 `/sitter/{sitterId}/profile` | 顯示模糊化內容，看不到真實姓名/方案/預約按鈕 | 匿名頁面 0 次 `POST /api/auth/login`、公開頁 API 不帶 `Authorization`（`expectStillAnonymous`，C1：過去會在背景以 `sitter@test.com` 登入）；以同一個匿名 context 的 request（不帶 token）呼叫 `GET /api/sitter/profile/{sitterId}`，斷言 `gated=true`、`displayName="保母休息中"`（apiStep 留證據） |

### 測試 2：已停權保母 + 在途訂單邊界

| 步驟 | 操作 (When) | 業務預期結果 (Then - Functional) | 技術校驗 |
| :--- | :--- | :--- | :--- |
| 1 | API：`bootstrapParties` + `bootstrapOrder` 兜出一筆 `CONFIRMED` 訂單（此時保母仍是正常 `VERIFIED`），再由保母本人 `PUT /api/sitter/kyc/open` `{ isOpen: true }` 開啟接單 | | `sitter-setup` 不設 `is_open`（預設 false），不開啟則步驟 2 停權前 `isOpen=true` 不成立；`PUT` 回 200 且 `data.isOpen=true` |
| 2 | API：Admin 呼叫 `POST /api/admin/sitters/{sitterId}/suspend` | `Profile.kycStatus → SUSPENDED`，`isOpen → false` | 停權前以保母 token `GET /api/sitter/kyc/open` 斷言 `isOpen=true`；停權後 `GET /api/sitter/kyc/status` 斷言 `kycStatus=SUSPENDED`、`GET /api/sitter/kyc/open` 斷言 `isOpen=false`（`KycServiceImpl.suspendSitter`），三個值都寫進 apiStep 證據（回傳 `{isOpenBefore, status, kycStatus, isOpen}`；2026-10 前漏了 `isOpenBefore`，驗收 S1） |
| 3 | UI：未登入瀏覽器打開同一保母的公開頁 | 顯示模糊化內容，看不到真實姓名/方案/預約按鈕，跟未過審共用同一套 gating 邏輯 | 同步驟 1-2 的匿名斷言（C1）；`SitterPublicProfileServiceImpl.getPublicProfile()` 判斷式是 `!"VERIFIED".equals(kycStatus)`，`SUSPENDED` 跟 `PENDING_REVIEW` 一樣會落入這個分支；匿名 `GET /api/sitter/profile/{sitterId}` 斷言 `gated=true`、`displayName="保母休息中"` |
| 4 | API：對停權「之前」就存在的訂單，保母呼叫 SD-FULFILL F3 `POST /api/orders/{orderId}/visits/{visitId}/start`（開始行程） | **仍應成功**，`Order/Visit → IN_PROGRESS` | F3（`VisitCommandService` 開始行程）不檢查保母的 `kycStatus` / `isOpen`，全系統目前只有 `SitterPublicProfileServiceImpl` 這一處會檢查 `SUSPENDED` |

---

## 三、邊界條件 / 例外場景

* **停權影響範圍是刻意的、已核實的程式碼現況**：全 repo 搜尋 `SUSPENDED` 字串，只有 `SitterPublicProfileServiceImpl` 這一個地方會判斷這個狀態值；`BookingService`（新預約）、`VisitCommandService` / `VisitCareLogService`（開始行程 / 日誌）、`ModificationService`（訂單變更）等一律不檢查。也就是說停權目前只擋「新的公開曝光/新預約」，完全不影響已成立訂單接下來的服務執行——這是否符合產品意圖，屬於業務決策，本測試只負責把現況釘住，不代表這就是「正確」的設計，必要時應由 PM/PO 確認後再決定要不要擴大停權的影響範圍。
* **不驗證的點（刻意）**：不驗證停權後「能否建立新預約」這個路徑本身（即 `isOpen=false` 如何影響 `BookingService`/前台預約頁），這部分屬於 Journey B 下單流程的延伸，若要驗證應該併入該條 journey 或另開測試，避免跟本 journey 的邊界主題混淆。

---

## 四、附註 / 復原步驟

* **資料清理**：本測試建立的帳號、訂單，皆落在 `@e2e-journey.test` 網域，由 CI 跑完後呼叫 `cleanup-e2e-journeys` 統一硬刪除。
* **前置依賴**：測試 2 用共用層 `bootstrapParties` + `bootstrapOrder`（取代舊 `bootstrapConfirmedOrder`），並以 `PUT /api/sitter/kyc/open` 開啟接單（2026-12-06，deploy run 47603389459 停權前 `isOpen` 為 false 的前置資料錯誤）。
* **2026-12-06 同步**：測試 2 步驟 4 改指 SD-FULFILL F3（舊 `/api/visits/{visitId}/start` 與 `VisitReportService` 已於 ORDER / FULFILL 重建時移除）；已確認 `VisitCommandServiceImpl` 不檢查 `kycStatus` / `SUSPENDED`，邊界行為不變。本 TS 尚未依新範本重寫：對應的 PRD-017、PRD-018 仍是 Draft，依流程待其核准（SD-TRUST 重建）後由 /ts 重寫。
