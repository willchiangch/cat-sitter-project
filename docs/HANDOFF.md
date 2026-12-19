# 交接文件（換電腦接手用）

最後更新：2026-12-19。分支：`main`

## 1. 新電腦環境準備

```bash
git clone https://github.com/willchiangch/cat-sitter-project.git
cd cat-sitter-project
git checkout main
```

| 工具 | 版本 / 說明 |
|------|------------|
| JDK | 21（後端 Spring Boot 4.1.3）。macOS：`brew install openjdk@21`，跑 Maven 前 `export JAVA_HOME=$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home` |
| Node | 24（前端 Vite + React；E2E 用 Playwright 1.65.2，`cd frontend && npm ci && npx playwright install chromium`） |
| Docker | 跑 Testcontainers 整合測試；唯讀查正式 DB 用 `docker run postgres:17-alpine psql` |
| gh | `gh auth login`；部署用 `gh workflow run deploy.yml --ref main`；DB 連線資訊在 repo variables（`SUPABASE_POOLER_HOST`、`SUPABASE_DB_USERNAME`，port 6543） |
| gcloud | `gcloud auth login && gcloud config set project wd-pet-sitter`；Cloud Run `cat-sitter-app`（asia-east1） |
| Claude Code | 在 repo 根目錄開，自動載入 `CLAUDE.md`、`.claude/rules`、`.claude/agents`、`.claude/skills`、`.claude/settings.json` |

### 1.1 還原 Claude 的長期記憶（memory）

memory 存在 `~/.claude/projects/<repo 絕對路徑把 / 換成 ->/memory/`，不跟 repo 走。repo 裡有一份副本（帳號資訊已遮蔽），換電腦後複製過去：

```bash
SRC=.claude/projects/-Users-will-chiang-Widget-home-cat-sitter-project/memory
DST=~/.claude/projects/$(pwd | sed 's#/#-#g')/memory
mkdir -p "$DST" && cp "$SRC"/*.md "$DST"/
```

副本中 `（擁有者本人信箱）` 是 Resend 測試模式唯一能收信的信箱（就是 git 帳號信箱），需要時自己改回。

### 1.2 本機私有設定（不進 git，需自己重建）

- `.claude/settings.local.json`：個人權限白名單，被全域 gitignore 排除，新電腦重新允許即可。
- Secret 一律不落地：`INTERNAL_CRON_SECRET`、`DB_PASSWORD`、JWT、Resend key、`APP_CRYPTO_KEY` 只在 Secret Manager / GitHub secrets；本機要用時讀進環境變數，不寫檔：
  ```bash
  export INTERNAL_CRON_SECRET=$(gcloud secrets versions access latest --secret=INTERNAL_CRON_SECRET)
  ```

## 2. 開發流程與 agent / skill（都已進 git）

```
/prd → /prd-review → [使用者核准] → /ts → /sd → /sd-review → [使用者核准]
     → /dev（backend-dev / frontend-dev → code-reviewer → /code-review）→ /e2e-write → /ship → /e2e-cycle ci
輔助：/trace、/impl-review、/project-auditor
```

硬性規則在 `.claude/rules/project-workflow.md`，重點：Approved 只有使用者能設；push 與觸發部署要當次同意且分開問；雲端資源變更要當次同意；secret 不進檔案 / log / commit；改 code 同步改 PRD / SD / TS；同時最多 2 個背景 agent。

| Skill（`.claude/skills/`） | 用途 |
|------|------|
| `prd` / `prd-review` | 撰寫 / 審查 PRD、NFR |
| `ts` | 依 Approved PRD 寫 TS / TS-JOURNEY |
| `sd` / `sd-review` | 撰寫 / 審查模組 SD、全域設計 |
| `dev` | 依 Approved SD 實作（backend-dev / frontend-dev → code-reviewer），commit 不 push |
| `impl-review` | 單一 SD 逐條 AC 對照程式 |
| `e2e-write` | 依 Approved TS 寫 Playwright spec |
| `e2e-cycle` | runner → triage → fixer → 重跑 → acceptance |
| `ship` | 上線前檢查 → 同意 → push main → 手動觸發 deploy.yml |
| `trace` | PRD → AC → TS → SD → 測試 → E2E 追溯斷鏈 |
| `doc-conventions` | 文件命名、狀態、AC、追溯規則（寫任何 docs 前必讀） |
| `project-auditor`、`postgres-patterns`、`sa-skill`、`sd-skill`、`ts-skill` | 輔助參考 |

| Agent（`.claude/agents/`） | 由誰呼叫 |
|------|------|
| `prd-writer`、`prd-reviewer` | /prd、/prd-review |
| `ts-writer` | /ts |
| `sd-architect`、`sd-reviewer` | /sd、/sd-review |
| `backend-dev`、`frontend-dev`、`code-reviewer` | /dev、/impl-review |
| `e2e-author` | /e2e-write |
| `e2e-runner`、`e2e-triage`、`e2e-fixer`、`e2e-acceptance` | /e2e-cycle |

## 3. 目前進度

背景：專案**尚未上線**，2026-11-21 起全面重建（基準 = `docs/requirements/` + 使用者決定，程式碼只當現況證據）。模組順序與狀態見 `docs/sd/00-SD-PLAN.md` §0。

| 模組 | 狀態 |
|------|------|
| SD-ORDER、SD-FULFILL | 已實作上線（PR #1） |
| SD-TRUST（PRD-017 KYC）、SD-SUPPLY（PRD-018 公開檔案） | 已實作上線（PR #26–29，main `b67e9bf`），正式站 E2E 全過；contract `_30` / `_40` 已於第二次發布上線（2026-12-19） |
| SD-NOTIFY（PRD-014） | 已實作上線（PR #33 `1225d34`、PR #34 `308194d`），正式站 E2E 455 passed / 0 failed，驗收 ACCEPT_WITH_GAPS（2026-12-18）；contract `_20` 已於第二次發布上線（2026-12-19） |
| SD-IDENTITY、SD-CARE、SD-BILLING | 未開始（PRD-001/019/020/010 待重審） |

### 3.1 SD-NOTIFY 上線紀錄（2026-12-16 ~ 18）

- PR #33 部署後正式站 E2E 444 / 5 失敗 → `/e2e-cycle`：
  - 產品 bug：`POST /api/auth/switch-role {targetRole: CLIENT}` 簽出 role claim=CLIENT，飼主 API 全部 403 ROLE_MISMATCH（重建以來就有，E2E helper 自行改寫 role 而掩蓋）。已改簽 OWNER，refresh 正規化舊 CLIENT。
  - NF-21 NT2 造 120 則實測 34s → helper 逾時 90s；TS-JOURNEY-04 T1 test timeout 600s。兩項 timeout 放寬由使用者豁免。
- **安全**：Playwright trace / call log 曾把 `X-Internal-Secret` 原文寫進 CI artifact（repo 為 public）。已刪 artifact、`deploy.yml` 不再上傳 `trace.zip`、E2E 證據寫出前遮蔽敏感標頭（`frontend/e2e/support/redact.ts`）。使用者選擇暫不輪替 secret，舊值視為已外洩。
- PR #34 部署後 455 passed / 0 failed。驗收報告在本機 `.e2e-runs/20261217-round2/acceptance.md`（gitignored）。

### 3.2 驗收後續（PR #35，main `53b19d1`，2026-12-18 部署）

- 協商頁同意後「報價內容」顯示行程 UUID 前綴：E19 `requestedContent` / `quotedContent` 加 `removeVisits[]`（含已取消行程的日期與方案名），前端改用它。
- J4-12 / J4-21 / KY-24 證據補斷言欄位；redact 限縮到 call log 標頭行並補反例；NF-06 截圖標籤修正。
- 部署後正式站 E2E 455 passed / 0 failed。

### 3.3 第二次發布（2026-12-19 完成）

- `_40` TRUST contract 撰寫（PR #38）；三支 contract `_20` notify / `_30` SUPPLY / `_40` TRUST 由 `db/pending` 移入 `db/migration`（PR #39，main `858b7bf`）。
- 前置：正式站 100% 流量在最新 revision；`notify_contract_precheck.sql`（c01–c14）、`trust_contract_precheck.sql`（c01–c04）唯讀執行全為 0。
- deploy run 50462615861：revision `cat-sitter-app-00104-xn5` 啟動時 Flyway 套用 `20261212.20` / `.30` / `.40` 成功；正式站 E2E 453 passed / 2 flaky（皆 `ECONNRESET` 網路重置，重試通過，與 contract 無關）/ 1 skipped。
- `db/pending/` 已清空。之後的 expand / contract 若需分兩次發布，比照此流程：contract 先放 `db/pending/*.sql.next` + 唯讀預檢 → 確認舊 revision 無流量 → 移入 `db/migration` → 部署前確認 Supabase 備份（DROP 不可逆）。

## 4. 下一步（依序）

1. 下一個模組：重審 PRD-001 / 019 / 020 / 010 → SD-IDENTITY（`/prd-review` 起走標準流程）。
2. 驗收未處理項（優先度低，可與下一個模組一起做）：RG-06 無角色前綴路由停在 `/demo`（原因未查）；NA4 失敗時打 2 次（推測徽章與路由守衛各掛一次查詢）；E2 `groups[]` 不扣已取消行程（J4-17）；T1 拆成兩個 test（先改 TS-JOURNEY-04）；16 支舊 spec 無 `step()` 證據；`login()` 的 `toAccountRole` 也把 CLIENT 轉 OWNER 可能掩蓋同類 bug。
3. 安全：`INTERNAL_CRON_SECRET` 曾外洩於 CI artifact（已刪），使用者選擇暫不輪替，舊值視為已外洩，正式上線前應輪替（Secret Manager 新版本 + GitHub repo secret + 重新部署）。
4. 待辦（PRD-010 / 019 重建時）：`TrustCircleService`、`ReferralService`、`FavoriteSitterService` 的 `displayName` 直接回帳號名稱，未照 DN-1 先取公開名稱。

## 5. 延後 / 上線前清單

- SD-IDENTITY（含 X9：Resend 限流與 OTP 共用）；重審 PRD-001 / 019 / 020 / 010；新 PRD「內容檢舉」。
- 已知 flaky：`BookingIdempotencyIntegrationTest.inProgressAndTakeover`（跑全套件時偶發）。
- 上線前：啟用全部排程（NC2 與 kyc-file-retention、kyc-orphans、avatar-orphans 目前 PAUSED）；可信轉發網段；匿名限流 enforce；CSP 改強制；效能（Supabase 搬東京、Cloud Run min-instances=1）；Resend 網域驗證（目前測試模式只能寄給擁有者）；google-cloud-storage 2.80、Tomcat 11.0.30 升級。

## 6. 常用指令

```bash
# 後端測試
cd backend && mvn test

# 本機對正式站跑單支 E2E，跑完一定要清資料
cd frontend
INTERNAL_CRON_SECRET=... BASE_URL=https://wd-pet-sitter.web.app npx playwright test e2e/journeys/<spec>
curl -sS -X POST -H "X-Internal-Secret: $INTERNAL_CRON_SECRET" \
  https://wd-pet-sitter.web.app/api/internal/cron/test-data/cleanup-e2e-journeys

# 部署（需使用者當次同意；會跑完整 E2E 約 2.1 小時，最後自動清資料）
gh workflow run deploy.yml --ref main
```

注意：`playwright.config.ts` 的 `actionTimeout: 30_000` 也套用到 API 請求逾時，不可調低；multipart 另設 120s。
