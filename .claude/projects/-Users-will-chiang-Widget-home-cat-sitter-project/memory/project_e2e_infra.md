---
name: project-e2e-infra
description: E2E 測試基礎設施的坑與解法，以及 Cloud Run 部署關鍵設定
metadata: 
  node_type: memory
  type: project
  originSessionId: 1c28bc58-dc1e-457c-90b1-ca371808439a
---

## Cloud Run 部署 (完成於 2026-05-25)

**Why:** 容器啟動失敗 (`UnsatisfiedDependencyException: MediaStorageService`)，根本原因是 `.gitignore` 有 `**/storage/` 規則，把 `GcsMediaStorageServiceImpl.java` / `LocalMediaStorageServiceImpl.java` 排除在 git 之外，導致 JAR 裡沒有 bean。

**How to apply:** 若日後新增 infrastructure/storage 以外的實作類別也被 gitignore 吃掉，先跑 `git check-ignore -v <file>` 確認。

關鍵設定：
- `application.yml`: `spring.profiles.default: local`（不用 `active`，避免和 env var 衝突）
- `GcsMediaStorageServiceImpl`: `@Profile("!local")`
- `Dockerfile ENTRYPOINT`: `-XX:MaxRAMPercentage=75.0 -XX:+UseContainerSupport`
- `deploy.yml`: `--memory=1Gi --cpu=1 --cpu-boost`

## E2E 測試已知坑

### `btn-role-toggle` testid
App.tsx 的「切換為飼主」按鈕必須有 `data-testid="btn-role-toggle"`。
若之後重構角色切換 UI，記得保留這個 testid，否則 order-eval 和 client-booking 兩支 spec 都會 timeout。

### plan card testid
`PublicBookingPage` 的方案卡片 testid 使用 `globalIdx`（在 filter 之前 map 的 index），格式為 `client-booking-plan-card-{globalIdx}`。
對應 seed 資料 sort_order: 0 = 基礎照顧(500), 1 = 進階陪伴(800)。
E2E spec 用 `plan-card-0` / `plan-card-1`。

### seed 服務方案
Flyway `V20260525_01__add_seed_service_plans.sql`：
- sitter UUID: `3d498178-14c0-4376-b81e-7fb02e615dda`
- plan 0 UUID: `11111111-1111-1111-1111-111111111111` (基礎照顧, 500, sort_order=0)
- plan 1 UUID: `22222222-2222-2222-2222-222222222222` (進階陪伴, 800, sort_order=1)

### isAuthLoading 移除
`RoleContext` 的 `isAuthLoading` 已設為常數 `false`，`loginAsRole` 在背景執行不阻塞渲染。`App.tsx` 不再有 loading gate。
