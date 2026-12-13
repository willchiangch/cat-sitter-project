---
name: project-e2e-journeys
description: 5 條跨模組真後端 E2E journey（A~E）全部完成且 CI 綠燈，過程中修復多個真實 bug
metadata: 
  node_type: memory
  type: project
  originSessionId: 6ae99765-a432-46a6-b6e4-0ada74e67505
  modified: 2026-08-30T16:56:35.569Z
---

新增 `frontend/e2e/journeys/` 目錄，5 條跨模組 journey 測試（打真後端+真資料庫，非 mock），對應 `docs/test-scenario/TS-JOURNEY-01~05`：A 保母上架、B 下單付款、C 服務執行結案、D 訂單變更協商、E 信任/門禁邊界。全部已 push 且 CI 綠燈（backend 全套測試 220/220）。

**Why:** 既有 20 支 E2E 有 18 支用 `page.route()` mock 後端，只驗證單一頁面，模組間接縫完全沒測到；這批 journey 專門打真後端抓這類接縫問題。

**How to apply:** 之後要加新 journey 或修既有的，先讀對應 `docs/test-scenario/TS-JOURNEY-0X-*.md`（含 Given/When/Then、步驟表、發現的真實 bug）。測試帳號一律用 `journey-*@e2e-journey.test` 網域即時建立（[[project_resend_email]] 提到的 Resend 測試模式限制不影響這個，因為這批帳號走 `/api/internal/test-data/provision-account` 跳過 OTP，不寄信）。每次本地驗證完要呼叫 `POST /api/internal/cron/test-data/cleanup-e2e-journeys`（帶 `X-Internal-Secret`）清資料，CI 自己也會清。

**這批 journey 開發過程中抓到並修復的真實產品 bug**（都已補迴歸測試+同步 SD 文件）：
- 缺少匿名保母公開檔案頁（`/sitter/:sitterId/profile`）
- 未登入下單缺少 redirect 導流
- `PlanGatingAspect` 保母無訂閱列時誤 403（應預設 FREE）
- 行程打卡/日誌入口、訂單變更協商三頁面完全沒有真實 UI 入口（只有 DemoHome 寫死假連結）
- Check-in 後日誌畫面永久卡死（SD-008）
- axiosClient 把 FormData 誤序列化成 JSON，照護日誌/Care Notes 媒體上傳全 400（SD-021/022）
- `saveDraft`/`uploadMedia` 併發競爭導致內容無聲消失（SD-022，pg_advisory_xact_lock 修復）
- 退款憑證上傳頁面飼主確認後查詢範圍太窄變 404（SD-016）
- **BOLA**：`refund-proof`/`refund-confirm` 兩支端點身份吃前端傳的 query param 而非 TokenContext（SD-016）
- `AuthService.register()` 同 email 重複註冊撞 Hibernate flush 順序（INSERT 先於 DELETE）導致 UNIQUE constraint 衝突（SD-000，在排查 [[project_resend_email]] 時順帶發現）

**已知但刻意不修的缺口**：`OrderModificationWizard.tsx` 呼叫 `modifyOrder()` 時 `requestedBy` 寫死 `'OWNER'`，保母透過同一頁面發起變更會被拒絕；`OrderModificationWizard.tsx` 的方案有效期間是寫死 `2026-05-01~2026-05-31` 的 mock 常數，跟真實訂單日期無關。

Journey E（信任/門禁邊界）沒有新增任何 bug，純粹驗證既有邊界行為（停權只擋公開頁跟新預約，不影響已存在訂單的 Check-in）。

**2026-08-30 修復**：README 上給人工測試用的 `journey-manual-owner-1`/`journey-manual-sitter-1` 帳號，過去每次 push 觸發 CI 的 `cleanup-e2e-journeys` 清理步驟都會被一起硬刪除（跟自動化測試帳號共用 `@e2e-journey.test` 網域，沒有排除）。已修：`E2eJourneyDataCleanupService.findTestUserIds()` 排除 `journey-manual-%` pattern。之後**再新增任何「長效人工測試帳號」，email 都要用 `journey-manual-*@e2e-journey.test` 這個 pattern**，否則一樣會被下次 CI 清掉。
