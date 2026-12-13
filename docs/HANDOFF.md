# 交接文件（換電腦接手用）

最後更新：2026-12-13。分支：`docs/prd-014-notify`

## 1. 新電腦環境準備

```bash
git clone https://github.com/willchiangch/cat-sitter-project.git
cd cat-sitter-project
git checkout docs/prd-014-notify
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
| SD-TRUST（PRD-017 KYC）、SD-SUPPLY（PRD-018 公開檔案） | 已實作上線（PR #26–29，main `b67e9bf`），正式站 E2E 全過 |
| SD-NOTIFY（PRD-014） | PRD、SD Approved 2026-12-12；**TS-014 已重寫（Draft），待使用者核准**；未實作 |
| SD-IDENTITY、SD-CARE、SD-BILLING | 未開始（PRD-001/019/020/010 待重審） |

### 3.1 本分支 `docs/prd-014-notify`（尚未 push）

- `d73d4a1`：PRD-014 全面重寫並核准（24 AC、47 事件、CQ-1~26），同步 baseline §3.6 / §3.7 與 11 張 PRD。
- `0219328`：SD-NOTIFY 撰寫並核准（CQ-1~16、14 則擬定文案）；SD-014 改 Superseded；contract 遷移改號。
- 本次 commit：TS-014 重寫（Draft，59 步：NF 21、RG 8、ND 9、NP 11、NL 10）、TS-017 同步（N1 → NT1 / NA3，欄位 `emailPreferences.{類別}`）、本交接文件、memory 副本。

## 4. 下一步（依序）

1. **使用者核准 TS-014** → 檔頭狀態改 Approved + 變更紀錄 → commit。
2. **`/dev SD-NOTIFY`**，同一批必須包含：
   - 遷移 `V20261212_10`（notify expand）放 `db/migration`；`_20` notify contract 放 `db/pending/*.next`。
   - SD-ORDER / FULFILL / TRUST / SUPPLY 所有 `enqueue` 呼叫點加 `subjectUserId`、`category`；N-28 `SUPPLEMENT_VOIDED_BY_ADMIN` 改不可關閉（含 `AdminOrderService.java` 約第 320 行）。
   - `notification_templates` 新表 + 59 筆種子；jmustache（`escapeHTML(false)`、`strictSections(false)`、`emptyStringIsFalse(true)`），姓名缺值退回「飼主 / 保母」。
   - NC1 投遞：CTE `FOR UPDATE OF n SKIP LOCKED` + lease（`email_claim_token`、`email_claimed_until`），交易外呼叫 Resend，Idempotency-Key = notification.id；重試 5 次 2^n 退避；429 / 408 暫時錯誤（Retry-After 上限 1h，429 停本批）；409 與其他 4xx 直接失敗；lease 過期算一次；每封間隔 0.6s、單次 50s 預算；新狀態 `SKIPPED_ACCOUNT_CLOSED`。
   - API NA1–NA8、排程 NC1 / NC2（NC2 帶 `?recipientUserId=`，只限測試帳號）、測試端點 NT1–NT3。
   - 前端 BR-25 全域路由守衛：`/owner/`、`/sitter/` 前綴與目前角色不符 → 提示切換角色。
3. **`/e2e-write TS-014`** → push（問）→ PR → `/ship`（部署另外問）。
4. **第二次發布（同一批）**：`_20` notify contract → `_30` SUPPLY contract（`db/pending/V20261212_30__supply_public_profile_contract.sql.next`）→ `_40` TRUST contract（**還沒寫**）。發布前先跑 `backend/src/main/resources/db/ops/notify_contract_precheck.sql`（唯讀，c0–c14）。contract step-0 規則順序：R1 → R8 → R2 → R3 → P1 → P2 → R4 → R5 → R7 → R6 → 刪 `type IS NULL` → R9 → constraints。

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
