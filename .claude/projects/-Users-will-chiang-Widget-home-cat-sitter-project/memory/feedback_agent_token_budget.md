---
name: feedback-agent-token-budget
description: 控制 agent 的 token 消耗：不要一次平行派太多 agent
metadata:
  type: feedback
---

一次最多同時跑 2 個背景 agent；能合併的工作合併成一個 agent，簡短的檢查自己做。

**Why:** 使用者 2026-12-05 明說「記得要克制 agent 吃 token 的狀況，不要一次派過多」（當時計畫 E2E 重寫 5 組平行 + 收尾）。

**How to apply:** 規劃多 agent 工作時改成依序或每批 ≤2；brief 保持精簡、範圍窄；不要為了驗證已確定的事另開 agent。相關：[[project-rebuild-2026-11]]
