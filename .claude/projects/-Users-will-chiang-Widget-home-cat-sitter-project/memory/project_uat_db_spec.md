---
name: project-uat-db-spec
description: UAT 環境的 Cloud SQL 資料庫規格
metadata: 
  node_type: memory
  type: project
  originSessionId: 1c28bc58-dc1e-457c-90b1-ca371808439a
---

UAT 資料庫規格為 **db-f1-micro** (Cloud SQL)。

**Why:** 成本控制，UAT 非正式流量環境。
**How to apply:** 設計或調整 Cloud Run / Cloud SQL 相關配置時，注意 db-f1-micro 的限制：最多 1 vCPU 共享、256MB RAM、不支援高可用性副本。Hikari pool size 建議不超過 2（已在 application-prod.yml 設定 maximum-pool-size: 2，符合此規格）。
