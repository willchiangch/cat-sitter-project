---
name: project-e2e-evidence-agents
description: 2026-10-23 起 journey E2E 截圖統一走 e2e/support/evidence.ts，並有 4 個 e2e agent + /e2e-cycle 主控
metadata:
  type: project
---

2026-10-23 重構：journey 測試禁止直接 testInfo.attach / page.screenshot / page.on('dialog')，改用 step/apiStep/snap/trackDialogs/expectDialog（npm run e2e:lint 守門）。截圖錯階段的根因是專案操作結果幾乎都用原生 alert()（截圖拍不到）+ click 後沒斷言就截圖 + API poll 後畫面沒 reload。

Agents：e2e-runner（跑）、e2e-triage（診斷）、e2e-fixer（修+commit，push 前要問使用者）、e2e-acceptance（依 TS 文件看圖驗收、抓測試弱化）。主控 skill：/e2e-cycle。

**Why:** 使用者抱怨報告截圖缺漏/截錯階段，且要分工互相檢查的 agent。
**How to apply:** 新增/修改 journey 測試一律用 evidence.ts；mock 類 18 支 spec 尚未遷移。相關：[[project-e2e-journeys]]、[[feedback-docs-sync-with-code]]

2026-10-24 三輪 /e2e-cycle 完成，acceptance=ACCEPT（commit 71efd32）。agent 的 git push 會被 auto mode 擋，push 一律由使用者手動。
未處理待辦：付款憑證公開可讀（KYC 是簽名網址）、補款核帳後一律回 CONFIRMED、補款覆蓋首次付款憑證/paidAt、X2 匿名公開頁自動登入 sitter@test.com（RoleContext PUBLIC_AUTH_PATHS）、P7 變更協商頁按鈕未依狀態收斂、AdminKycDetail 預覽溢出、P3~P6/N1~N3 UI 小問題、openapi.json 缺 amountDue。

2026-10-25 決策：關閉保母自助升級（正式站只有管理員能開通訂閱）；飼主可在付款前撤單（PRD-006:69，補款階段除外）；「可設定額滿日期」延後不做；全站 .btn-primary 對比度留到下一次處理。
2026-10-25 決策：照護記事本/媒體需雙方有過任何狀態訂單才能讀寫；referral-candidates 探測封鎖名單風險延後不處理；TokenContext 無身分時正式環境改拋例外。
