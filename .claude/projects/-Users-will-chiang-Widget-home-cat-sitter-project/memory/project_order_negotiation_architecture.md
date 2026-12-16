---
name: project-order-negotiation-architecture
description: 訂單成交流程的架構決策——保留保母議价機制，且保留原價快速接單通道
metadata: 
  node_type: memory
  type: project
  originSessionId: cd0b9c34-a687-4228-a515-6920da45c88e
---

訂單成交流程目前有兩條並存但沒接好的路：`ConfirmOrderService`（保母一鍵原價接受，真實在跑但繞過報價/快照機制）與 `EvaluationService`+`OrderEvalView.tsx`（完整議价流程，照 PRD-006 原始設計寫的，但畫面曾是假資料、API 欄位對不上）。

**2026-07-16 使用者拍板的決策：**
1. 保留保母議价（報價調整）機制，修好 `EvaluationService`/`OrderEvalView.tsx` 這條路，不砍掉改走簡化版。
2. `ConfirmOrderService` 的「原價直接接受」捷徑保留，當作 `OrderEvalView` 裡的其中一個選項（不是唯一入口），跟「調整後報價」並存。

**Why：** 議价符合 PRD-006 原始設計、對保母體驗較好（不是每單都要走完整報價流程）；直接砍掉會讓真實使用者已經在用的路徑消失。

**How to apply：** 實作階段一（訂單核心流程重構）時，兩個按鈕最後都要收斂到同一個 `OrderSnapshot` 建立邏輯（含 `maxVideos`），`SitterOrders.tsx` 的 `PENDING` 訂單要導去 `OrderEvalView` 而非直接呼叫 `ConfirmOrderService`。這個決策定案後，依 [[feedback_docs_sync_with_code]] 要把決策原因寫回 SD-006（以及可能牽動的 SD-008 快照建立時機）。
