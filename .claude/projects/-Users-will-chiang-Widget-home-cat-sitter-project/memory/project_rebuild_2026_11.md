---
name: project-rebuild-2026-11
description: 2026-11-21 起全面重審重建：PRD→SD→TS→程式→E2E 每層都有品質問題；尚未正式上線，可破壞性變更
metadata:
  node_type: memory
  type: project
  originSessionId: 07804970-9d0b-448f-845d-7e74da3194a1
  modified: 2026-11-21T14:24:22.871Z
---

2026-11-21 使用者判定：規格、SD、TS、程式碼、E2E 每一層品質都不一，要全面重新 review 與調整。**本案尚未正式上線**（無真實使用者），調整幅度交由 Claude 決定。

**Why:** 過去文件常由程式碼回填、TS 從程式倒推，導致 bug 被當成規格驗證通過；沒有任何一層可當基準。

**How to apply:**
- 基準 = `docs/requirements/` + 使用者當場決定；程式碼只當「現況證據」，不當「正確答案」。
- 由上往下、每層使用者核准後才往下；下層只依上層撰寫（TS 不准讀程式碼）。
- 可破壞性變更：遷移可 DROP/RENAME、不需雙階段部署；V1~V6 舊遷移暫不壓縮，上線前再整理。
- 某模組現況對照 > 50% AC 不符 → 依新 SD 重寫，不修補。
- 順序：第 0 步抽樣 SD-007 深審（產缺陷分類表 `reports/rereview/`，回寫 reviewer checklist）→ 第 1 步 `docs/sa/00-DOMAIN-BASELINE.md`（角色矩陣、SaaS 額度、訂單狀態機唯一版本、金流、時間規則）→ 第 2 步逐模組重建：訂單鏈 005/006/007/008/009/016 → 000/001/017 → 021/022/013 → 其餘。
- SD 改依業務模組（一份涵蓋多張 PRD），對應表在 `docs/sd/00-SD-PLAN.md` §0：SD-ORDER(005/006/007/016) → FULFILL → IDENTITY → TRUST → CARE → SUPPLY → NOTIFY → BILLING。PRD↔TS 仍 1:1。三個 `_TEMPLATE.md` 已於 2026-11-21 重寫。
- **UAT 部署前必做（續）**：`INTERNAL_CRON_SECRET` 在 application.yml 有預設值 `local-secret-123`；`InternalSecretFilter` 失敗回 401（PRD 要 403）且 debug log 會印出 secret；prod Hikari pool=3（規範 ≤2）。
- **UAT 部署前必做**：`APP_CRYPTO_KEY` 目前用 `application.yml` 寫死的預設值（Cloud Run 未注入），要移除預設值、建新 Secret、deploy.yml 注入、清掉舊密文（測試資料）。舊金鑰已在 git 歷史，不可沿用。
- 進度（2026-11-22）：baseline v3、訂單 9 張 + FULFILL 4 張 PRD、SD-ORDER + SD-FULFILL、13 份模組 TS + journey 02/03/04 全部 Approved（docs/rebuild-fulfill，686cc15，未 push）。實作分支 `feature/sd-order-fulfill-rebuild`（BASE=686cc15），分階段：A 全域機制（冪等/實體基底/例外對映/鎖/strip）→ B 遷移 V20261122_01 + ORDER 後端 + 舊呼叫點 M1–M33 → C FULFILL 後端 + F-M1~M25 → D 前端 → impl-review / code-review → /e2e-write。ADMIN 待辦結案後仍可讀收款帳號快照（使用者確認）。部署前要使用者同意：Cloud Scheduler 新增/改分鐘/刪 test-data-cleanup-seed-orders、bucket CORS、預設物件 ACL、刪舊公開日誌物件。gcloud 目前帳號無 scheduler 讀權限。
- 資安（2026-11-22 使用者同意）：B 階段完成後升 Spring Boot 4.0.10（確認 Tomcat ≥11.0.29、Jackson 3 ≥3.1.6）、前端 axios ≥1.19、react-router ≥7.18.1 + npm audit fix；Boot 4.0 開源支援 2026-12-31 結束，上線前要升 4.1/4.2。CI 已加 security-scan.yml + Dependabot（0cfff00）。NFR-003 重寫中（Draft）。
- Tomcat（2026-11-22 查）：目前 11.0.29。CVE-2026-133325（critical，叢集 TLS1.3-PSK 未授權加入，影響 11.0.28–29，修於 11.0.30 尚未發佈）不影響我們（Cloud Run 單機內嵌、無叢集）。11.0.30 上 Maven Central 後升級；CI 後端掃描改 CycloneDX SBOM（518809e），會反映覆寫版本並抓到此 CVE。
- 待寫新 PRD「內容檢舉」（2026-11-22 使用者同意）：通用檢舉入口 → 產生 ADMIN 待辦；是 ADMIN 讀取照護媒體（PRD-021 CQ-1：有案件才讀、每次查看稽核、唯讀）的案件依據，上線前必須完成。
- SD-015 線上支付（[[project-next-steps]]）延後到重建完訂單鏈之後。
- 審查階段待辦（2026-11-22）：補 PRD-016 EX-13「開始行程 vs 送出含該行程的變更」兩執行緒併發測試（目前只有依序版本）。
- CSP（2026-11-22）：firebase.json 目前 Report-Only（f…），上線日前必須改強制版；否則上線一律要先做 refresh cookie（CQ-22）。
- E2E 批次待辦（使用者 2026-11-22 同意）：imageReencode 一律限制長邊 ≤ 4096（iOS Safari canvas 約 16.7M px 上限，付款憑證/頭像/KYC 不縮放會失敗），同步 SD-FRONTEND-SPEC §2.7。
- 2026-12-05：PR #1（ORDER + FULFILL 重建 + NFR-003 + 前端重建）已 merge commit 合進 main（4969d44），分支已刪。main 暫不可部署（APP_CRYPTO_KEY、排程、bucket CORS、E2E 約 23 支待重寫）。下一步 /e2e-write（含 imageReencode 長邊 4096、PRD-022 404 斷言、seed-auto-login-scope 與 booking-to-payment 新流程）。
- E2E 重寫待辦（2026-12-05）：SD-FRONTEND-SPEC §2.4/§6.5 的 K7（頭像 48px）、L2（保母訂單卡行程列）、N18（飼主進行中分頁）描述已過時要改；admin-trust-scores、login-double-submit、manual-role-switch、pet-management、sitter-question-manager、trust-circle-and-referral、webauthn-login 這 7 支「mock」spec 仍靠 Demo 登入打真後端（CI 會打正式站），之後改成 mockDemoSession。
- 效能（2026-12-06 量測，使用者決定「真正營運前再處理」）：Supabase 在 ap-southeast-2（雪梨）、Cloud Run/GCS 在 asia-east1，GET /api/orders/{id} p50 2.7s、POST /api/orders 5.4s；冷啟動 33–50s（min-instances 0）。上線前方案：Supabase 新建於 ap-northeast-1 東京並搬資料、Cloud Run min-instances=1、再減少每請求查詢數；NFR 補效能目標。TS-JOURNEY-05 仍是舊格式待重寫。
- 排程（2026-12-06 使用者決定）：小範圍自己人測試期只開 C11 notification-email-dispatch、C3 payment-initial-expiry、C8 cat-sitter-orders-auto-complete（免費 3 支），其餘 14 支 PAUSED；E2E 資料部署後手動清（deploy.yml 已含 cleanup 步驟）。上線前：啟用全部 17 支、可信轉發網段（方案 A：goog.json − cloud.json 放 resource 檔+更新腳本）、匿名限流 enforce=true、CSP 改強制、效能（Supabase 東京、min-instances）。
- 2026-12-06：Spring Boot 4.1.3 升級完成並部署（PR #22，main 28d25e7），正式站 E2E 389 過 0 失敗（含 5 條 journey，ubuntu-latest=26.04 + Playwright 1.65.2）。Flyway 12 驗證 40 支遷移通過。待辦：google-cloud-storage 2.80.0 等 gax 2.92.0 上架；Tomcat 11.0.30 發布後升級；Boot 4.1 支援至約 2027 年中。
- 待辦（2026-12-06）：WebAuthn 成功註冊+登入缺後端整合測試（webauthn-login spec 改 mock 後無覆蓋，建議固定金鑰 IT）；PetManager 409 判斷仍看 message 含 Optimistic（已失效）；問卷題目 GET 回裸陣列（舊格式殘留）。
- 2026-12-07：PRD-017（KYC，歸 SD-TRUST）、PRD-018（公開檔案，歸 SD-SUPPLY）核准；baseline CQ-73 補 KYC 通知不可關閉。停權=PAUSED（對齊 PRD-005），移除 isOpen，公開檔案與預約頁共用判斷，新保母預設隱藏。下一步：TS-017/018/TS-J05 重寫 → SD-TRUST / SD-SUPPLY。PRD-001/019/020 有衝突待重審。PR #24（docs/ts-j05-sync）CI 綠、待合併。
- 2026-12-10：SD-TRUST、SD-SUPPLY、TS-017、TS-018、TS-JOURNEY-05 核准；SD-ORDER/GLOBAL/FRONTEND/ERD/NFR-003 已同步核准後修訂。PR #25（docs/ts-017-018-j05）待合併。下一步 /dev 實作 SD-TRUST + SD-SUPPLY（遷移 _10/_20/_21 第一次發布、_30 第二次發布；部署需雲端同意：頭像公開 bucket、SA 權限、APP_SUPPLY_AVATAR_BUCKET、排程 KC1/KC2/SC1、resync SQL）。待 SD-NOTIFY / SD-IDENTITY 接手過渡實作。
- 2026-12-11：SD-TRUST + SD-SUPPLY 已上線（PR #26–29，main b67e9bf）。第一次發布只含遷移 _10/_20；_21 放在 db/pending，_30 還沒寫，兩者都是第二次發布。正式站 E2E 全過（KY-01~44 已拆成 §2.1/§2.2/§2.3 三個 test）。T-D4 比對 0 筆差異，resync SQL 沒跑；舊頭像已刪。新的公開 bucket wd-pet-sitter-public-avatars；kyc-file-retention、kyc-orphans、avatar-orphans 三支排程是 PAUSED。playwright actionTimeout=30s，這個值也會套到 API 請求逾時，不能再調低；multipart 另設 120s。已知會 flaky：BookingIdempotencyIntegrationTest.inProgressAndTakeover（跑完整套件時偶發）。
- 2026-12-12：PRD-014（CQ-1~26）與 SD-NOTIFY（CQ-1~16，14 則擬定文案）都已由使用者核准，SD-014 改為 Superseded，commit 在分支 docs/prd-014-notify（0219328，未 push）。contract 改號：SUPPLY 改 V20261212_30、TRUST 改 V20261212_40；NOTIFY expand 用 _10、contract 用 _20，contract 先放在 db/pending。三支 contract 必須在同一次發布。SD-ORDER/FULFILL/TRUST/SUPPLY 的 enqueue 呼叫點（加 subjectUserId，N-28 改為不可關閉）必須跟 SD-NOTIFY 同批發布。NC2 清理排程維持 PAUSED 到上線前。下一步：TS-014 重寫 → 核准 → /dev SD-NOTIFY。
- 2026-12-13：TS-014 已重寫（Draft，59 步：NF 21、RG 8、ND 9、NP 11、NL 10），等使用者核准；TS-017 已同步（N1→NT1/NA3）。兩檔都在 docs/prd-014-notify，跟交接文件 `docs/HANDOFF.md` 一起 commit。接手流程寫在 HANDOFF.md：核准 TS-014 → /dev SD-NOTIFY（含 ORDER/FULFILL/TRUST/SUPPLY 的 enqueue 呼叫點同批）→ /e2e-write TS-014。
- 2026-12-16（暫停點）：TS-014 Approved（12-15）。分支 `feature/sd-notify`（BASE=fc95a4e，HEAD 1519d40，未 push）已完成 SD-NOTIFY 前後端 + 實作審查 / code-review high / security-review（無漏洞）的修正，全套後端 751 過。**未完成**：(1) 使用者 12-16 決定通知對象名稱依對象實際角色取（保母→公開名稱，退「保母」不露本名；雙角色以通知情境判斷），`NotificationCenterService.java:191` 尚未改；(2) /trace 追溯；(3) /e2e-write TS-014 + 修 7 支既有 E2E（helpers.ts listMyNotifications 打舊端點，擋 /ship）。`reports/code-review/` 未 commit。
- 2026-12-16：通知保母名稱維持 SD-SUPPLY DN-1（使用者先選「只公開名稱」後改回 DN-1；users.full_name 是帳號顯示名稱非 KYC 實名，不需隱藏）。保留：通知群組依對象角色選查法（NotificationSubjectRole）。待辦（PRD-010/019 重建時）：TrustCircleService:50/158、ReferralService:75、FavoriteSitterService:68 的 displayName 直接回 getFullName()，跳過公開名稱，與 DN-1 不一致。/dev SD-NOTIFY 完成於 c436a8c。
- 2026-12-16：/e2e-write TS-014 完成（feature/sd-notify HEAD dee4eaf，未 push）：NL mock 本機 407 綠；NF/RG/ND/NP 4 支 journey 只過 lint/tsc（新後端未部署）；既有 5 支 journey 已改用 NT1，必須與新後端同批部署。下一步：push → PR → merge → /ship（deploy 會跑全 E2E）。
- 2026-12-18：SD-NOTIFY 已上正式站並驗收。PR #33（1225d34）部署 E2E 444/5 失敗 → /e2e-cycle 修：switch-role 切回飼主簽出 CLIENT claim 致飼主 API 全 403（重建以來的產品 bug，E2E helper 曾自行改寫 role 掩蓋）；PR #34（308194d）部署 455 passed / 0 failed。驗收 ACCEPT_WITH_GAPS（使用者豁免 T1 600s、NT2 seed 90s 兩項 timeout 放寬）。INTERNAL_CRON_SECRET 曾因 trace / call log 進 public repo 的 CI artifact 外洩：artifact 已刪、deploy.yml 改不上傳 trace.zip、E2E 證據加遮蔽；使用者選擇**未輪替** secret。待辦：分支 fix/e2e-followup-20261218（協商頁同意後「減少：UUID 前綴」UI bug、J4-12/J4-21/KY-24 證據補欄位、redact 反例、NF-06 標籤）；T1 拆分需改 TS-JOURNEY-04；第二次發布 contract _20/_30/_40。
- 2026-12-18：PR #35（main 53b19d1，協商頁 UUID 前綴修正 + 證據補欄位 + redact 反例）已部署，正式站 E2E 455 passed / 0 failed。驗收後續剩：RG-06 停在 /demo、NA4 失敗打 2 次、E2 groups[] 不扣已取消行程、T1 拆分（改 TS）、舊 spec 無 step() 證據、login toAccountRole CLIENT→OWNER 掩蓋風險；第二次發布 contract _20/_30/_40。
- 2026-12-19：_40 TRUST contract 已寫（PR #38，main 486f332），三支 contract _20/_30/_40 都在 db/pending；新增唯讀預檢 db/ops/trust_contract_precheck.sql。下一步第二次發布：確認舊 revision 無流量 → 跑 notify / trust 兩支預檢 → 三支移回 db/migration → push / 部署（分開問）。
- 2026-12-19：第二次發布 PR #39 已合併（main 858b7bf），三支 contract 在 db/migration；前置（舊 revision 無流量、兩支預檢全 0）已確認。待：使用者確認 Supabase 備份 → 觸發 deploy → 確認 Flyway 套到 20261212.40、E2E 綠燈。注意：下次 deploy 會執行 DROP COLUMN，不可逆。
- 2026-12-19：第二次發布完成。deploy run 50462615861（main 858b7bf）：revision 00104-xn5 Flyway 套用 20261212.20/.30/.40 成功；正式站 E2E 453 passed / 2 flaky（皆 ECONNRESET 網路重置，重試通過，與 contract 無關）/ 1 skipped。repo 內 HANDOFF 仍寫「第二次發布進行中」待更新。
