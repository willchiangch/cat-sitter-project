---
name: project-no-capacity-control
description: 產品決策：系統不做接單容量控管（dailyCapacity 移除），接單與時間由保母和飼主協商
metadata:
  type: project
---

2026-10-24 使用者決策：系統不做任何接單容量（dailyCapacity）控管。要不要接單由保母判斷，服務時間由保母與飼主協商，系統只提供日期。PRD-005（同日已有訂單不阻擋）、PRD-006（保母最終決定權）本來就是這個精神，dailyCapacity 是 SD 層自行加的。

**Why:** 使用者認為容量檢查是多餘的系統干預，保母才是判斷者。
**How to apply:** 不要再提議容量/檔期佔用/超賣保護之類的設計；只保留「同一張訂單不能被並行重複接單」這種狀態轉移保護。PRD-003 的「可預訂日期區間」是另一個功能，保留。DB 欄位 daily_capacity 先改 nullable，下一次部署後才 DROP。相關：[[project-e2e-evidence-agents]]
