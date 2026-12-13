---
name: feedback-no-same-user-multi-device-race
description: 不需處理「同一使用者在多裝置/多分頁同時操作」造成的競爭情境
metadata:
  type: feedback
---

同一個使用者自己在兩個裝置/分頁同時操作（例如保母一邊婉拒一邊接單）不用考慮，結果只要資料一致即可，不必為錯誤訊息一致性加鎖或修改。

**Why:** 使用者情境是單一裝置，這類競爭極罕見，且現有 @Version/列鎖已保證資料正確。
**How to apply:** 併發議題只處理跨角色（保母 vs 飼主 vs 排程）或會造成資料錯誤的情況；同一人自我競爭只記錄不修。相關：[[project-no-capacity-control]]
