---
name: feedback-docs-sync-with-code
description: 修改程式碼時必須同步更新對應的 PRD/SD 設計文件，不能只改 code
metadata: 
  node_type: memory
  type: feedback
  originSessionId: cd0b9c34-a687-4228-a515-6920da45c88e
---

任何程式碼變更（尤其是修正落差、調整架構決策）都必須同步更新對應的 `docs/sa/fr/PRD-*.md` 與 `docs/sd/SD-*.md`，不能只改 code 留文件過時。

**Why：** 2026-07-16 做完 [[project_prd_audit_2026_07]] 全專案 PRD/SD vs 實作稽核後，發現大量落差其實源自「程式改了、文件沒跟著改」（例如 SD-003 白名單過濾寫著 TODO 但程式碼其實早就做完了；SD-006 的報價欄位設計跟實際 DTO 對不上）。文件與程式碼長期不同步會讓下一次稽核/交接的人無法信任文件，也會讓「這是 bug 還是刻意設計」變得難以判斷。

**How to apply：**
- 修 bug／改欄位／調整狀態機時，若牽動到 PRD 的 Acceptance Criteria 或 SD 的技術設計（API 契約、資料表結構、序列圖），該次改動要一併更新對應文件段落，不要留到之後補。
- 若程式碼的實際行為跟 PRD/SD 不同是「刻意的架構決策」（例如 [[project_order_negotiation_architecture]] 中決定保留議价機制、保留 ConfirmOrderService 當快速通道），要把決策原因寫回 SD 文件，而不是讓文件停在舊設計、程式碼默默走別條路。
- 純粹重新命名/內部重構、不影響對外行為或資料契約的變更，不強制要求動文件。
