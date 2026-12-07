# TS-017: 保母實名認證與資格審查（KYC）

| 項目 | 內容 |
|------|------|
| 狀態 | Draft |
| 對應 PRD | PRD-017（Approved 2026-12-07）；前置資料與跨卡斷言另用到 PRD-005（E31 `bookability`、送單 403）、PRD-006（停權時報價 403）、PRD-008（停權不擋開始行程）、PRD-018（公開 / 隱藏設定）、PRD-003（AC-1.7 儲存方案）、PRD-001（角色切換）、PRD-014（通知偏好）、PRD-000（AC-3.7 帳號註銷，PRD-000 仍 Draft） |
| 對應 SD | SD-TRUST（**尚未撰寫**：KYC 端點路徑、testid、內部測試端點一律以 §0.2、§0.3、§0.4 的佔位符表示，清單見 §5.1）；SD-ORDER E1、E2、E3、E6、E31、§10.4（`provision-account`、`sitter-setup`、`owner-setup`、`cleanup-e2e-journeys`）；SD-FULFILL F1、F2、F3、FT1；SD-014 §4.1 站內通知清單（SD-NOTIFY 重建後以其契約為準）；SD-FRONTEND-SPEC §4（`btn-role-toggle`、testid 命名）、§4.1（mock 隔離） |
| 類型 | 旅程（打真後端）：提交、審核、停權、權限、冪等、併發、證件存取、排程刪除（§2.1–§2.4）；模組（mock 後端，`assertNoUnmockedApi`）：只驗單一畫面文案與前端錯誤處理（§2.5）；故障注入與秒級邊界由後端整合測試覆蓋（§4） |
| 自動化路徑 | `frontend/e2e/journeys/sitter-kyc.spec.ts`（§2.1–§2.3）；`frontend/e2e/journeys/sitter-kyc-retention.spec.ts`（§2.4）；`frontend/e2e/sitter-kyc-ui.spec.ts`（§2.5，mock） |
| 自動化狀態 | ⬜ 未自動化 |

> 取代舊版 TS-017（依舊 AC-1 ~ AC-6、`gated` / `isOpen` / 「保母休息中」斷言，PRD-017 §9.1 X-6）。TS 只依 PRD-017、DOMAIN-BASELINE 與既有 Approved SD 撰寫，**未參考程式碼**。
> PRD-017 卡首規定以「AC-x.y-情境 n」逐列對應，本 TS 的 AC 欄照此寫法。
> SD-TRUST 未出前，凡 PRD 未命名的路徑、testid、內部端點都不自行命名，用 `K1`、`TID-1`、`KT1` 這類代號；SD-TRUST 核准後由 e2e-author 依 §5.1 對照表替換，不改步驟語意。

---

## 0. 共用約定

### 0.1 一般約定

| 項目 | 約定 |
|------|------|
| 帳號 | 一律 `{代號}-{runId}@e2e-journey.test`，以 `POST /api/internal/test-data/provision-account`（`roles[]`、`displayName`、`sitterProfile`）建立後走真實登入取 token（SD-ORDER §10.4） |
| 日期記號 | `D+n` = 今天 + n 天（Asia/Taipei），「今天」取 E31 回應 `serverTime` 換算，不用執行機時鐘；spec 開始時若 Asia/Taipei 在 23:50–00:10 之間則等到 00:10 後再跑（同 TS-005 §0） |
| 唯一字串 | 原因文字凡需「回應中不得出現」的斷言，一律在 AC 指定文字後不加任何後綴（AC 逐字斷言）；另以「全文搜尋回應 JSON 字串」判斷不含，不只比對單一欄位 |
| 「不含網址」 | 回應 JSON 字串不含 `http`、`X-Goog-` 子字串 |
| 空白 | 「空白」依 SD-GLOBAL-SPEC §2.7 `strip()`（含全形空白 U+3000） |
| 字數 | 一律以 Unicode code point 計（BR-5）；`🐱` 算 1 |
| 「回應一致」 | 比對 `code`、`message`、`payload` 全部鍵與值，排除 `traceId`、`timestamp` |
| 站內通知文案查法 | 通知類型、`mandatory`、`emailStatus` 以 `KT1` 斷言；標題 / 內文 / 連結由收件者以自己的 token 呼叫站內通知清單 `N1` 核對 |
| `emailStatus` | 值域沿用 SD-ORDER §10.4：測試帳號應寄者為 `SUPPRESSED_TEST`、偏好關閉為 `SKIPPED_PREFERENCE` |
| 計數基準 | 「稽核 +n」「通知 +n」= 該步驟前後各讀一次 `KT1` 的差值，不依賴絕對值 |

### 0.2 業務端點代號（路徑待 SD-TRUST 定）

| 代號 | 業務動作（PRD-017 §3、§9） | 呼叫者 | 備註 |
|------|--------------------------|-------|------|
| `K1` | 保母提交 KYC | SITTER | multipart，欄位 `idCardFront`、`selfie`；標頭 `Idempotency-Key`；201 body `recordId`、`kycStatus`、`submittedAt` |
| `K2` | 保母查詢本人狀態與最新紀錄 | SITTER | 無任何 id 參數；回 `kycStatus`、最新紀錄（`recordId`、紀錄狀態、`submittedAt`、`rejectReason`、`suspendReason`）、兩張簽名網址 |
| `K3` | ADMIN 待審清單 | ADMIN | `page`、`size`（預設 20、上限 100） |
| `K4` | ADMIN 依 `sitterId` 查詢認證狀態與最新紀錄 | ADMIN | 只回最新一筆 |
| `K5` | ADMIN 依 `recordId` 核准 | ADMIN | 不收 `Idempotency-Key` |
| `K6` | ADMIN 依 `recordId` 退件 | ADMIN | body `rejectReason` |
| `K7` | ADMIN 依 `sitterId` 停權 | ADMIN | body `suspendReason` |
| `K8` | ADMIN 依 `sitterId` 解除停權 | ADMIN | body `unsuspendReason`（PRD 註明欄位名為建議值） |
| `S1` | 保母新增方案（PRD-003） | SITTER | 路徑待 SD-SUPPLY 定 |
| `S2` | 保母讀取自己的公開 / 隱藏設定（PRD-018） | SITTER | 路徑待 SD-SUPPLY 定 |
| `N1` | 站內通知清單 | 收件者本人 | SD-014 §4.1 `GET /api/notifications?role=…`；SD-NOTIFY 重建後以其契約為準 |
| `RS` | 角色切換（PRD-001） | 雙角色帳號 | 畫面 `btn-role-toggle`；API 路徑待 SD-IDENTITY 定 |
| E1、E2、E3、E6、E31 | 送單、訂單詳情、飼主訂單列表、報價、預約頁 context | — | SD-ORDER §6.3 |
| F1、F2、F3 | 行程列表、行程詳情、開始行程 | — | SD-FULFILL §6.3 |

### 0.3 內部測試端點代號（待 SD-TRUST / SD-IDENTITY / SD-NOTIFY 定，皆 `X-Internal-Secret`、只接受測試帳號）

| 代號 | 用途 | 需要回傳 / 參數 |
|------|------|---------------|
| `KT1` `KYC-INSPECT(sitter)` | 唯讀檢查 | `kycStatus`、`suspendReason`、`profileExists`；`records[]`（`recordId`、`status`、`submittedAt`、`supersededAt`、`filesDeletedAt`、`rejectReason`、`reviewerUserId`、`reviewedAt`、`objectKeys`（front / selfie）、`detectedFormats`）；`audits[]`（`action`、`operator`（userId 或 `SYSTEM`）、`recordId`、`beforeStatus`、`afterStatus`、`reason`、`deletionCause`、`createdAt`）；`storageObjects[]`（私有 bucket 該保母前綴下實際存在的物件鍵，以 GCS list 取得）；`notifications[]`（因該保母 KYC 轉移產生的所有通知，含飼主：`type`、`recipientUserId`、`recipientRole`、`mandatory`、`emailStatus`、`linkPath`、`createdAt`） |
| `KT2` | KYC 紀錄時間平移 | `recordId`、`target=SUPERSEDED_AT`（必要時 `SUBMITTED_AT`）、`minutes`（負值 = 提前） |
| `KT3` | 標記帳號已註銷（PRD-000 註銷完成狀態） | `userId`；PRD-000 仍 Draft，提供方待 SD-IDENTITY 定 |
| `KC1` | 觸發「每日刪除證件實體檔」排程 | `?sitterId=` 只處理該保母；回 `processed`、`skipped`、`failed`；自動觸發時跳過測試帳號（比照 SD-ORDER §6.3 排程規則） |
| `KC2` | 觸發 KYC 孤兒物件清除排程 | `?sitterId=`；回 `processed` |
| `sitter-setup` 擴充 | 通知偏好 | `emailPreferences` 需能關閉 PRD-014 **所有可關閉類別**（現只有 `ORDER_AFFAIR`）；待 SD-NOTIFY 定類別鍵 |

### 0.4 testid

PRD 已命名者直接使用：`sitter-kyc-banner`、`sitter-kyc-status-badge`、`sitter-kyc-reject-reason`、`sitter-kyc-collection-notice`；SD-FRONTEND-SPEC §4：`btn-role-toggle`。其餘以 `TID-n` 表示，定義見 §5.1。

## 1. 前置資料

> 不寫死 UUID。每個 test 自己 provision、可獨立重跑。`PENDING_REVIEW` / `REJECTED` 一律走真實 `K1` / `K6` 造出（需要真紀錄與物件）；`VERIFIED` / `SUSPENDED` 只在步驟不需要紀錄時才用 `sitter-setup`。

### 1.1 帳號

| 代號 | 角色 | 建立方式 | 狀態 |
|------|------|---------|------|
| `S-new` | SITTER | `roles=[SITTER]`；`sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30` | `UNVERIFIED`（預設） |
| `S-nokey` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-ver` | SITTER | 同 `S-new`，`kycStatus=VERIFIED` | `VERIFIED`（無紀錄） |
| `S-sus` | SITTER | 同 `S-new`，`kycStatus=VERIFIED`、`suspended=true` | `SUSPENDED`（無紀錄） |
| `S-race` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-rej` | SITTER | 同 `S-new` | 經 `SUBMIT` + `REJECT` 造出（KY-08） |
| `S-file` | SITTER | 同 `S-new` | `UNVERIFIED`（只收錯誤請求） |
| `S-max` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-png` | SITTER | 同 `S-new` | `UNVERIFIED` |
| `S-dual` | OWNER + SITTER | `roles=[OWNER, SITTER]`；`sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30` | `UNVERIFIED` |
| `S-noprof` | SITTER | `roles=[SITTER]`、`sitterProfile=false` | 無保母 profile |
| `S-lock` | SITTER | 同 `S-new`，`subscriptionExpiresAt=D-1` | `UNVERIFIED`、訂閱鎖定 |
| `S-A`、`S-B`、`S-C` | SITTER | 同 `S-new` | 待審清單用 |
| `S-ap` | SITTER | `sitter-setup`：`tier=FREE`、`subscriptionExpiresAt=D+30`、`profileVisible=true`、`payoutAccount` 四欄、`plans=[P1（單價 500、CAT）]`、`emailPreferences` 所有可關閉類別 = 關（§0.3 擴充） | `UNVERIFIED` → 經 `SUBMIT` 成 `PENDING_REVIEW`；本月 0 張 `CONFIRMED`、無全域白名單 |
| `S-rj` | SITTER | 同 `S-ap` | 經 `SUBMIT` 成 `PENDING_REVIEW` |
| `S-sm` | SITTER | `displayName="小明"`；`sitter-setup`：`tier=PRO`、`subscriptionExpiresAt=D+30`、`profileVisible=true`、`payoutAccount` 四欄、`plans=[P1（單價 500、CAT）]`、`emailPreferences` 所有可關閉類別 = 關 | 經 `SUBMIT` + `APPROVE` 成 `VERIFIED`；訂單見 §1.3 |
| `S-us2` | SITTER | 同 `S-ap`，`kycStatus=VERIFIED` | AC-2.5-情境 3 |
| `S-cc` | SITTER | 同 `S-new` | 經 `SUBMIT` 成 `PENDING_REVIEW`（ADMIN 併發） |
| `S-cu` | SITTER | 同 `S-new`，`kycStatus=VERIFIED` | 經 `K7` 成 `SUSPENDED`（ADMIN 併發） |
| `S-ret` | SITTER | 同 `S-new` | 保存期限（§2.4） |
| `S-cl` | SITTER | 同 `S-new` | 帳號註銷後刪除（§2.4） |
| `S-keep` | SITTER | 同 `S-new` | 對照組，經 `SUBMIT` + `APPROVE` 成 `VERIFIED` |
| `O1`、`O2`、`O3`、`O4` | OWNER | `owner-setup`：各 1 隻貓；`emailPreferences.ORDER_AFFAIR=開` | `S-sm` 的飼主 |
| `owner-X` | OWNER | `owner-setup`：1 隻貓 | 停權後送單 |
| `owner-Z` | OWNER | `owner-setup`：1 隻貓 | 權限測試用 OWNER token |
| `admin`、`admin2` | ADMIN | `roles=[ADMIN]` | 兩位 ADMIN（併發） |

### 1.2 程序

| 程序 | 步驟 | 結果 |
|------|------|------|
| `SUBMIT(S, key?)` | S 以 `K1` 送 `jpg-ok`（`idCardFront`）+ `png-ok`（`selfie`），`Idempotency-Key` = 新 UUID（或指定 key） | 201；記下 `recordId` |
| `APPROVE(S)` | `admin` 以 `K4` 取 S 最新 `recordId` → `K5` | 200、`VERIFIED` |
| `REJECT(S, reason)` | 同上 → `K6`（`rejectReason=reason`） | 200、`REJECTED` |
| `SUSPEND(S, reason)` | `admin` `K7`（`suspendReason=reason`） | 200、`SUSPENDED` |
| `UNSUSPEND(S, reason)` | `admin` `K8`（`unsuspendReason=reason`） | 200、`VERIFIED` |
| 確認鏈 / 結案鏈 | 同 TS-005 §1（E1 → E6 原價報價 → E10 / E11 憑證 → E14 核對；結案鏈另加 FT1 `IN_PROGRESS` → `DONE`（`careLogSubmitted=true`）→ E25） | `CONFIRMED` / `COMPLETED` |
| `NCOUNT(U)` | U 以自己 token 呼叫 `N1`，回傳通知總數與清單 | — |

### 1.3 `S-sm` 的訂單（AC-2.4、AC-2.5）

| 代號 | 飼主 | 建立 | 狀態 |
|------|------|------|------|
| `ord-O1` | `O1` | E1（P1、`D+0`、每日 1 次）→ 確認鏈 | `CONFIRMED`，F1 取今日行程 `V1`（`PENDING`） |
| `ord-O2` | `O2` | E1（P1、`D+1`）→ 結案鏈 | `COMPLETED` |
| `ord-O3` | `O3` | E1（P1、`D+5`），不報價 | `PENDING`（O3 與 `S-sm` 只有這一張） |
| `ord-O4a`、`ord-O4b` | `O4` | E1 ×2（P1、`D+6`、`D+7`），不報價 | 兩張 `PENDING`（BR-19「同一飼主只發一則」） |

### 1.4 測試檔案（fixture，由 e2e-author 放在 `frontend/e2e/fixtures/kyc/`，SHA-256 於執行時計算）

| 代號 | 內容 |
|------|------|
| `jpg-ok`、`jpg-ok2` | 約 200 KB 合法 JPEG（兩張內容不同） |
| `png-ok`、`png-ok2` | 約 200 KB 合法 PNG（兩張內容不同） |
| `html-as-jpg` | 內容為 HTML 文字，上傳時宣告 `Content-Type: image/jpeg`、檔名 `a.jpg` |
| `svg-as-png` | 內容為 SVG，宣告 `image/png`、檔名 `a.png` |
| `gif` | 合法 GIF |
| `png-as-jpg` | 合法 PNG 位元組，宣告 `image/jpeg`、檔名 `a.jpg` |
| `jpg-5242880` | 恰 5,242,880 bytes 的合法 JPEG |
| `jpg-5242881` | 恰 5,242,881 bytes 的合法 JPEG |
| `bin-20mb1` | 20 × 1,048,576 + 1 bytes（JPEG 檔頭 + 填充） |
| `bin-10_6mb` | 約 10.6 MB（兩張合計 > 21 MB，單張 < 20 MB） |

清除：`cleanup-e2e-journeys`（SD-ORDER §10.4 跨模組範圍已列 SD-TRUST「KYC」與 KYC 證件 / 自拍 GCS 物件）；KYC 稽核表是否在清除範圍見 §5.1 Q-6。

---

## 2. 測試步驟

> 步驟 ID：旅程 `KY-NN`、mock `KYU-NN`；e2e spec 的 `step()` / `apiStep()` 標籤必須以同一 ID 開頭。
> 「物件已刪除」在 E2E 以 `KT1.storageObjects` 判斷；若 `KC2` 尚未處理，先呼叫 `KC2 ?sitterId=` 再斷言（PRD 允許「或孤兒清除排程執行後不存在」）。

### 2.1 子模組 1：保母提交與查看（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-01 | AC-1.1-情境 1；AC-1.7-情境 1（`UNVERIFIED` 橫幅）；BR-14 | S-new | 登入後進保母端，開 KYC 頁（`TID-1`） | `sitter-kyc-collection-notice` 文字 =「證件僅供平台實名審核使用，只有您與平台管理員可檢視」且位於上傳表單（`TID-16`）上方；`sitter-kyc-status-badge`「未認證」；`sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」；`TID-2`、`TID-3`、`TID-4` 可見；無 `sitter-kyc-reject-reason` | `K2` → 200、`kycStatus=UNVERIFIED`、最新紀錄為 null（或欄位不存在，依 SD-TRUST）、無網址 | 截圖 + API JSON |
| KY-02 | AC-1.1-情境 2；BR-13；BR-14；BR-16；BR-20 | S-new | 於 `TID-2` 選 `jpg-ok`、`TID-3` 選 `png-ok`，點 `TID-4` | `sitter-kyc-status-badge`「審核中」；`sitter-kyc-banner`「資料審核中，審核結果將以通知告知」；整頁文字不含「工作天」；上傳表單不再顯示 | 攔截頁面發出的 `K1`：multipart 含 `idCardFront`、`selfie`，標頭 `Idempotency-Key` 有值（記為 K）；回應 201，body `kycStatus=PENDING_REVIEW`、有 `recordId`（記為 R-new）、`submittedAt`，不含網址；`KT1`：`kycStatus=PENDING_REVIEW`，`records` 恰 1 筆 R-new `PENDING`；`audits` +1（`action` = 提交、`operator` = S-new userId、`beforeStatus=UNVERIFIED`、`afterStatus=PENDING_REVIEW`、`recordId=R-new`）；`storageObjects` 恰 2 個且 = R-new `objectKeys`；`notifications` +0 | 截圖 + API JSON |
| KY-03 | AC-1.2-情境 1；EX-8；§3 判斷順序（回放先於 409） | S-new | 以 K、同兩檔（`jpg-ok`、`png-ok`）以 API 重送 `K1` | — | 201，`recordId=R-new`、`submittedAt` 與 KY-02 相同（此時狀態已是 `PENDING_REVIEW`，仍回放不回 409）；`KT1` `records` 仍 1 筆、`audits` 無新增、`storageObjects` 仍 2 個 | API JSON |
| KY-04 | AC-1.2-情境 2；EX-9 | S-new | 以 K 送 `jpg-ok` + `png-ok2`（換 selfie） | — | 422 `IDEMPOTENCY_KEY_REUSED`；`KT1` `records` 仍 1 筆、`storageObjects` 仍 2 個 | API JSON |
| KY-05 | AC-1.2-情境 3；BR-20；EX-10 | S-nokey | 不帶 `Idempotency-Key` 送合法兩檔 | — | 400 `VALIDATION_FAILED`、`payload.field=Idempotency-Key`；`KT1`：`kycStatus=UNVERIFIED`、`records` 0 筆、`storageObjects` 0 個 | API JSON |
| KY-06 | AC-1.3-情境 1；§5 不允許表；EX-6 | S-new、S-ver、S-sus | 三位各以新 key 送合法兩檔 | — | 依序 409 `KYC_STATE_CONFLICT`，`payload.currentStatus` = `PENDING_REVIEW`、`VERIFIED`、`SUSPENDED`；三位 `KT1` 的 `records` 數、`audits` 數、`storageObjects` 數、`notifications` 數皆與送出前相同 | API JSON |
| KY-07 | AC-1.3-情境 2；BR-10；BR-11；EX-18 | S-race | 以兩把不同 key **同時**（`Promise.all`）送 `K1`（兩次都用 `jpg-ok` + `png-ok`）；之後若 `KT1.storageObjects` > 2 則呼叫 `KC2 ?sitterId={S-race}` 再讀 `KT1` | — | 恰一個 201、另一個 409 `KYC_STATE_CONFLICT`（`currentStatus=PENDING_REVIEW`）；`KT1`：`PENDING` 紀錄恰 1 筆、`audits` 恰 1 筆提交；最終 `storageObjects` 恰 2 個且 = 成功紀錄的 `objectKeys`（落敗者若已上傳，其物件已刪除）。註：兩請求未必真正交錯，交錯路徑的確定性驗證見 §4 | API JSON |
| KY-08 | AC-1.4；BR-5（去頭尾空白）；BR-13；BR-14；T1 | S-rej、admin | 前置：`SUBMIT(S-rej)` 得 R0 → `REJECT(S-rej, "  照片模糊  ")`。S-rej 開 KYC 頁；接著選 `jpg-ok2`、`png-ok2` 點 `TID-4` | 送出前：`sitter-kyc-reject-reason`「照片模糊」（無前後空白）、`sitter-kyc-banner`「實名認證未通過：照片模糊」、`sitter-kyc-status-badge`「未通過」、`TID-2`~`TID-4` 可用；送出後徽章「審核中」 | 送出前 `K2`：`kycStatus=REJECTED`、最新紀錄 `recordId=R0`、`rejectReason="照片模糊"`；送出 `K1` 201（新 `recordId` = R1）、`kycStatus=PENDING_REVIEW`；`KT1`：R0 `status=REJECTED`、`rejectReason="照片模糊"`、`supersededAt` 有值；R1 `PENDING`、`supersededAt` 為空；`audits` +1（提交、`REJECTED` → `PENDING_REVIEW`、`recordId=R1`） | 截圖 ×2 + API JSON |
| KY-09 | AC-1.5-情境 1；BR-8；EX-11 | S-file | `K1`：`idCardFront=html-as-jpg`、`selfie=png-ok`；再送 `idCardFront=jpg-ok`、`selfie=svg-as-png`；再送 `idCardFront=gif`、`selfie=png-ok`（各用新 key） | — | 三者皆 422 `KYC_FILE_TYPE_UNSUPPORTED`；`KT1`：`kycStatus=UNVERIFIED`、`records` 0 筆、`storageObjects` 0 個、`audits` 0 筆 | API JSON |
| KY-10 | AC-1.5-情境 2；BR-8；EX-11 | S-file、S-max | S-file `K1`：`idCardFront=jpg-5242881`、`selfie=png-ok`；S-max `K1`：`idCardFront=jpg-5242880`、`selfie=png-ok` | — | S-file 422 `KYC_FILE_TOO_LARGE`，`KT1` `records` 0、`storageObjects` 0；S-max 201、`kycStatus=PENDING_REVIEW` | API JSON |
| KY-11 | AC-1.5-情境 3；BR-8；BR-12 | S-png | `K1`：`idCardFront=png-as-jpg`、`selfie=jpg-ok`；之後 `K2`，以回傳的身分證正面簽名網址 GET | — | `K1` 201；`KT1` 該紀錄 `detectedFormats.front=PNG`、front 物件鍵以 `.png` 結尾、selfie 以 `.jpg` 或 `.jpeg` 結尾；GET 簽名網址 200、回應標頭 `Content-Type: image/png`、body SHA-256 = `png-as-jpg` 檔 | API JSON |
| KY-12 | AC-1.5-情境 4、5；BR-8；EX-10 | S-file | `K1` 只附 `idCardFront=jpg-ok`；只附 `selfie=png-ok`；`idCardFront=bin-20mb1`、`selfie=png-ok`；`idCardFront=bin-10_6mb`、`selfie=bin-10_6mb`（皆新 key） | — | 依序 400 `VALIDATION_FAILED`：`field=selfie`、`field=idCardFront`、（單檔 > 20 MB）、（整個請求 > 21 MB）；`KT1` `records` 0、`storageObjects` 0 | API JSON |
| KY-13 | §3 判斷順序（CQ-70、CQ-83） | owner-Z、S-noprof、S-new | owner-Z 不帶 key 呼叫 `K1`；S-noprof 不附檔、不帶 key 呼叫 `K1`；S-new（`PENDING_REVIEW`）只附 `idCardFront`（新 key）；S-new 以新 key 送 `html-as-jpg` + `png-ok` | — | 依序 403 `ROLE_MISMATCH`（先於 400）；404 `NOT_FOUND`（先於 400）；400 `VALIDATION_FAILED`、`field=selfie`（先於 409）；409 `KYC_STATE_CONFLICT`、`currentStatus=PENDING_REVIEW`（先於 422）；S-new `KT1` `records` 仍 1 筆 | API JSON |
| KY-14 | AC-1.7-情境 1；BR-15；BR-22 | S-dual | 以 OWNER 身分登入，點 `btn-role-toggle` 切到保母；點 `sitter-kyc-banner`；回保母端以 `S1` 新增 1 個合法方案（標題「到府餵食」、單價 500、CAT）；另以 API 呼叫 `PUT /api/sitter/kyc/open`、`GET /api/sitter/kyc/open` | 切換後顯示保母端，`sitter-kyc-banner`「尚未完成實名認證，完成後才能接受預約」；點擊後進入 KYC 頁（URL = `TID-1`、`sitter-kyc-status-badge`「未認證」） | `RS` 200（`currentRole=SITTER`）；`S1` 200（或 201，依 SD-SUPPLY），再讀方案清單含「到府餵食」；兩支舊 `kyc/open` 端點皆 404（端點已移除，PRD-017 §9） | 截圖 ×2 + API JSON |
| KY-15 | AC-1.8；§3；BR-17；EX-1；EX-2；EX-4 | owner-Z、admin、匿名、S-noprof、S-lock | owner-Z、admin 各呼叫 `K1`（合法兩檔、新 key）與 `K2`；無 token 呼叫 `K1`、`K2`；S-noprof 呼叫 `K1`（合法）、`K2`；S-lock 以 `SUBMIT` 提交 | — | owner-Z、admin：皆 403 `ROLE_MISMATCH`（4 次）；無 token：401 `UNAUTHENTICATED` ×2；S-noprof：404 `NOT_FOUND` ×2，`KT1(S-noprof)` `profileExists=false`；以上拒絕回應皆不含網址；S-lock 201、`kycStatus=PENDING_REVIEW` | API JSON |
| KY-16 | BR-2（PRD-005 對應） | 匿名、owner-X | 對 S-nokey（`UNVERIFIED`）、S-new（`PENDING_REVIEW`）、S-rj 退件後（KY-24 之後執行，`REJECTED`）各呼叫 E31（無 token）；owner-X 對 S-new 以標準請求 E1 | — | E31 三者皆 `bookability=NOT_VERIFIED`；E1 403 `SITTER_NOT_BOOKABLE`、`reason=NOT_VERIFIED`，E3 無新訂單 | API JSON |

### 2.2 子模組 2：ADMIN 審核與停權（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-20 | AC-2.1；BR-18 | admin | 前置：`SUBMIT(S-A)`，等 1 秒後 `SUBMIT(S-B)`；`SUBMIT(S-C)` → `REJECT(S-C, "照片模糊")`。admin 以 `K3`（`size=100`）逐頁讀到 S-A、S-B 都出現為止；開 `TID-6` 待審清單畫面 | 清單中 S-A 的列（`TID-7`）在 S-B 之前；S-A 列顯示 S-A 的帳號 Email、註冊姓名、提交時間 = `KT1(S-A)` `submittedAt` 換算 Asia/Taipei 的 `YYYY/MM/DD HH:mm`（`TID-8`）；無 S-C 的列 | `K3` 200；S-A 索引 < S-B 索引；全部頁面無 S-C；每頁 `submittedAt` 非遞減；每列的保母目前皆為 `PENDING_REVIEW`（抽 S-A、S-B 以 `K4` 確認）；`K3` 不帶 `size` → 單頁筆數 ≤ 20；`K3 size=101` → 400 `VALIDATION_FAILED`（`field=size`）。正式站有其他待審資料，「只列 A、B」與空清單改由 KYU-10、KYU-11（mock）驗 | 截圖 + API JSON |
| KY-21 | AC-2.2；AC-1.7-情境 3；BR-2；BR-16；BR-19；baseline §3.6 CQ-73 | admin、S-ap | 前置：`SUBMIT(S-ap)`；匿名 E31 S-ap。admin 開 `TID-10` S-ap 詳情，點 `TID-12` 核准；S-ap 開 KYC 頁並讀 `N1` | 詳情（`TID-11`）顯示「審核中」、S-ap Email、註冊姓名、提交時間、兩張證件圖已載入（`naturalWidth > 0`）；核准後顯示「已認證」；S-ap KYC 頁 `sitter-kyc-status-badge`「已認證」、無 `sitter-kyc-banner`；`N1` 有 1 則「實名認證已通過」 | 核准前 E31 `bookability=NOT_VERIFIED`；`K5` 200；`KT1`：`kycStatus=VERIFIED`、紀錄 `APPROVED`、`reviewerUserId=admin`；`audits` +1（核准、`PENDING_REVIEW` → `VERIFIED`、`operator=admin`）；`notifications` +1（收件者 S-ap、`recipientRole=SITTER`、`mandatory=true`、`emailStatus=SUPPRESSED_TEST`，S-ap 已關閉所有可關閉類別仍不是 `SKIPPED_PREFERENCE`）；匿名 E31 `bookability=BOOKABLE` | 截圖 ×2 + API JSON |
| KY-22 | AC-2.6-情境 5（API）；AC-2.6-情境 1（已 `APPROVED`）；BR-23；EX-20 | admin | 對 S-ap 同一 `recordId` 再送一次 `K5`（不帶 `Idempotency-Key`） | — | 409 `KYC_STATE_CONFLICT`、`currentStatus=VERIFIED`；`KT1` 核准稽核仍 1 筆、核准通知仍 1 則；`kycStatus=VERIFIED`。畫面「不顯示錯誤、重新載入顯示已認證」由 KYU-12 驗 | API JSON |
| KY-23 | AC-2.3-情境 1；BR-5；EX-10 | admin | 前置：`SUBMIT(S-rj)`。`K6` 依序帶 `rejectReason`：`""`、`"   "`、`"　　"`（全形）、501 code point（`"a"×500 + "🐱"`）；另不帶 `rejectReason` 欄位 | — | 五者皆 400 `VALIDATION_FAILED`、`field=rejectReason`；`KT1`：`kycStatus=PENDING_REVIEW`、紀錄 `PENDING`、`audits` 只有提交 1 筆、`notifications` 0 | API JSON |
| KY-24 | AC-2.3-情境 2；BR-5；BR-19；T3 | admin、S-rj、owner-X | admin 於 `TID-10` 詳情 `TID-13` 輸入 500 code point 原因 RR（`"退件測試" + "a"×495 + "🐱"`），點退件；S-rj 讀 `N1`、點該則通知；匿名與 owner-X 各呼叫 E31 S-rj，owner-X 開 S-rj 公開頁（PRD-018） | 退件後詳情顯示「未通過」；S-rj 點通知後到 KYC 頁（`TID-1`），`sitter-kyc-reject-reason` = RR | `K6` 200；`KT1`：`kycStatus=REJECTED`、紀錄 `REJECTED`、`rejectReason=RR`；`audits` +1（退件、`PENDING_REVIEW` → `REJECTED`、`reason=RR`）；`notifications` +1（S-rj、`mandatory=true`、`emailStatus=SUPPRESSED_TEST`、`linkPath` = KYC 頁）；`N1` 該則內文含 RR；E31 `bookability=NOT_VERIFIED`；E31 與公開頁回應 JSON 字串皆不含「退件測試」 | 截圖 + API JSON |
| KY-25 | AC-2.6-情境 2 | admin | 對 S-rj 的同一 `recordId` 再送 `K6`（原因「再退一次」） | — | 409 `KYC_STATE_CONFLICT`、`currentStatus=REJECTED`；`KT1` `rejectReason` 仍為 RR、退件稽核仍 1 筆、通知仍 1 則 | API JSON |
| KY-26 | AC-2.6-情境 1（已被取代）；§5 不允許表 | admin | 對 S-rej 的舊紀錄 R0（KY-08 已被 R1 取代）送 `K5`、送 `K6` | — | 皆 409 `KYC_STATE_CONFLICT`、`currentStatus=PENDING_REVIEW`；`KT1` R0 仍 `REJECTED`、R1 仍 `PENDING`；`audits`、`notifications` 數不變 | API JSON |
| KY-27 | AC-2.6-情境 3；§5 不允許表（T4） | admin | `K7`（原因「測試」）分別對 S-new（`PENDING_REVIEW`）、S-nokey（`UNVERIFIED`）、S-rj（`REJECTED`） | — | 依序 409 `KYC_STATE_CONFLICT`，`currentStatus` = `PENDING_REVIEW`、`UNVERIFIED`、`REJECTED`；各 `KT1` 狀態、`audits`、`notifications` 不變 | API JSON |
| KY-28 | AC-2.6-情境 4；§5 不允許表（T5） | admin | `K8`（原因「測試」）分別對 S-ap（`VERIFIED`）、S-nokey、S-new、S-rj | — | 依序 409 `KYC_STATE_CONFLICT`，`currentStatus` = `VERIFIED`、`UNVERIFIED`、`PENDING_REVIEW`、`REJECTED`；各 `KT1` 不變 | API JSON |
| KY-30 | BR-5；T4；EX-10 | admin | 前置：S-sm 依 §1.3 造好 4 類訂單（期間 S-sm 為 `VERIFIED`，經 `SUBMIT` + `APPROVE`）。`K7` 依序帶 `suspendReason`：`""`、`"　"`、301 code point | — | 三者 400 `VALIDATION_FAILED`、`field=suspendReason`；`KT1` `kycStatus=VERIFIED` | API JSON |
| KY-31 | AC-2.4（停權本身）；BR-4；BR-16；T4 | admin | 開 `TID-14` S-sm 保母認證狀態頁，輸入停權原因「多次違規」，點停權 | 畫面顯示「已停權」 | `K7` 200；`KT1`：`kycStatus=SUSPENDED`、`suspendReason="多次違規"`、最新紀錄仍 `APPROVED`；`audits` +1（停權、`VERIFIED` → `SUSPENDED`、`reason="多次違規"`、`operator=admin`）；`S2`（S-sm）公開 / 隱藏設定仍為公開 | 截圖 + API JSON |
| KY-32 | AC-2.4（只擋新生意）；BR-2；BR-3 | 匿名、owner-X、S-sm | 匿名 E31 S-sm；owner-X 以標準請求 E1 對 S-sm 送單；S-sm F3 開始 `ord-O1` 的 `V1`；S-sm E6 對 `ord-O3` 原價報價 | — | E31 `bookability=PAUSED`、`plans` 長度 ≥ 1（方案可見）；E1 403 `SUBSCRIPTION_LOCKED`、E3 owner-X 無新訂單；F3 200，F2 `V1` `status=IN_PROGRESS`；E6 403 `SUBSCRIPTION_LOCKED`，E2 `ord-O3` `status=PENDING` | API JSON |
| KY-33 | AC-2.4（通知）；AC-1.7-情境 2；BR-14；BR-19 | S-sm、O1、O2、O3、O4 | S-sm 開 KYC 頁、讀 `N1`；O1~O4 各讀 `N1`（與停權前 `NCOUNT` 比對） | S-sm：`sitter-kyc-banner`「帳號已暫停接受新預約：多次違規」、`sitter-kyc-status-badge`「已停權」、無上傳表單 | S-sm `N1` 新增 1 則、內文含「多次違規」；`KT1` 該則 `mandatory=true`、`emailStatus=SUPPRESSED_TEST`；O1、O3、O4 各新增恰 1 則，內文 =「保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價」且不含「多次違規」（O4 有 2 張 `PENDING` 仍只 1 則）；O2 新增 0 則；`KT1` 飼主通知 `mandatory=false`、`recipientRole=OWNER`、`emailStatus` 依該通知所屬偏好類別（類別待 SD-NOTIFY 定，見 §5.1 Q-3） | 截圖 + API JSON |
| KY-34 | AC-2.6-情境 3（`SUSPENDED`）；AC-1.3-情境 1（停權不可提交，補真紀錄版） | admin、S-sm | admin 再送 `K7`（「再停一次」）；S-sm 以新 key `SUBMIT` | — | 兩者皆 409 `KYC_STATE_CONFLICT`、`currentStatus=SUSPENDED`；`KT1` `suspendReason` 仍「多次違規」、停權稽核仍 1 筆、`records` 數不變、飼主通知無新增 | API JSON |
| KY-35 | AC-2.5-情境 1；BR-6；EX-10 | admin | `K8` 不帶 `unsuspendReason`；帶 `"  "`；帶 301 code point | — | 三者 400 `VALIDATION_FAILED`、`field=unsuspendReason`；`KT1` `kycStatus=SUSPENDED` | API JSON |
| KY-36 | AC-2.5-情境 2；BR-4；BR-6；BR-16；BR-19 | admin、S-sm、O1、O3、O4 | `sitter-setup` 將 S-sm `profileVisible=false`（內部端點，不經停權時 403 的公開設定 API）；記 O1、O3、O4 `NCOUNT`；admin 於 `TID-14` 輸入解除原因「申訴成立」點解除；S-sm 開 KYC 頁、讀 `N1`、`K2`；匿名 E31；O1、O3、O4 讀 `N1` | admin 畫面顯示「已認證」；S-sm KYC 頁徽章「已認證」、無橫幅、整頁不含「申訴成立」 | `K8` 200；`KT1`：`kycStatus=VERIFIED`、`audits` +1（解除停權、`SUSPENDED` → `VERIFIED`、`reason="申訴成立"`）；S-sm `N1` 新增 1 則，內文含「已恢復接受新預約」且不含「申訴成立」；`KT1` 該則 `mandatory=true`、`emailStatus=SUPPRESSED_TEST`；`K2` 回應 JSON 字串不含「申訴成立」；`S2` 設定仍為隱藏；E31 `bookability=UNAVAILABLE`；O1、O3、O4 通知數與解除前相同 | 截圖 + API JSON |
| KY-37 | AC-2.5-情境 3；BR-4 | admin、匿名 | S-us2（`VERIFIED`、公開、FREE、訂閱有效、0 張 `CONFIRMED`）：`SUSPEND(S-us2, "測試停權")` → 匿名 E31 → `UNSUSPEND(S-us2, "測試解除")` → 匿名 E31 | — | 停權後 E31 `PAUSED`；解除後 E31 `bookability=BOOKABLE` | API JSON |
| KY-38 | AC-2.7-情境 1；BR-11；EX-7 | admin、admin2 | 前置：`SUBMIT(S-cc)` 得 Rc。admin `K5` Rc 與 admin2 `K6` Rc（原因「併發退件」）以 `Promise.all` 同時送出 | — | 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`（`currentStatus` = 成功者的目標狀態）；`KT1`：（`kycStatus=VERIFIED` 且 Rc `APPROVED`）或（`REJECTED` 且 Rc `REJECTED`），兩者一致；審核類稽核（核准 + 退件）恰 1 筆；`notifications` 恰 1 則 | API JSON |
| KY-39 | AC-2.7-情境 2；BR-11；BR-23；EX-7 | admin、admin2 | 前置：`SUSPEND(S-cu, "併發停權")`。admin 與 admin2 以 `Promise.all` 同時送 `K8`（原因各「A 解除」「B 解除」） | — | 恰一個 200、另一個 409 `KYC_STATE_CONFLICT`、`currentStatus=VERIFIED`；`KT1`：`kycStatus=VERIFIED`、解除停權稽核恰 1 筆（原因 = 成功者的原因）、解除通知恰 1 則 | API JSON |

### 2.3 子模組 3：證件存取安全（`journeys/sitter-kyc.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-40 | AC-3.1；BR-12 | 匿名 | 取 KY-11 S-png `K2` 的兩個簽名網址，去掉 query string 得 `https://storage.googleapis.com/{bucket}/{objectKey}`，不帶任何憑證 GET | — | 兩者皆 401 或 403；body 不以 PNG / JPEG magic bytes 開頭，SHA-256 ≠ 原檔 | API JSON |
| KY-41 | AC-3.2（本人與 ADMIN）；BR-12；SEC-FILE-2.5 | S-new、admin | S-new `K2`；admin `K4` S-new；各 GET 回傳的兩個網址 | admin 開 `TID-10` S-new 詳情：兩張圖已載入 | 兩次皆 200；每個網址含 `X-Goog-Signature` 與 `X-Goog-Expires=300`；GET 皆 200、body SHA-256 = KY-02 上傳的 `jpg-ok` / `png-ok`；KY-02、KY-03 的 `K1` 201 body 不含網址（已斷言）。DB 與冪等紀錄不含網址見 §4 | 截圖 + API JSON |
| KY-42 | AC-3.2（只回最新一筆）；BR-18 | admin | admin `K4` S-rej（R0 已被 R1 取代）；開 `TID-10` S-rej 詳情 | 詳情只顯示 R1 的提交時間與兩張圖；頁面不含「照片模糊」 | 回應 `recordId=R1`；回應 JSON 字串不含 R0 的 `recordId`、不含「照片模糊」、不含 `KT1` R0 的任一物件鍵 | 截圖 + API JSON |
| KY-43 | AC-3.3；BR-12；EX-2；EX-3 | S-png、owner-Z | S-png `K2` 另在 query 帶 `sitterId={S-new}`、`recordId={R-new}`；S-png 以 `K4` 查 S-new；S-png 以 `K5` 核准 R-new；owner-Z `K2` | — | 第一個 200，`recordId` = S-png 自己的紀錄、網址物件鍵屬 S-png（= `KT1(S-png)` 的 `objectKeys`），不含 R-new；`K4`、`K5` 皆 403 `ROLE_MISMATCH`；owner-Z 403 `ROLE_MISMATCH`；三個拒絕回應不含網址；`KT1(S-new)` 狀態、`audits` 不變 | API JSON |
| KY-44 | AC-3.4；§3；EX-1；EX-2；EX-5 | S-ver、owner-Z、匿名、admin | S-ver、owner-Z 各呼叫 `K3`、`K4`（S-new）、`K5`（R-new）、`K6`（R-new，原因「x」）、`K7`（S-ap，原因「x」）、`K8`（S-sm，原因「x」）；無 token 呼叫同 6 支；admin `K5`、`K6` 帶隨機 UUID `recordId`，`K4`、`K7`、`K8` 帶隨機 UUID `sitterId`，`K4` 帶 owner-Z 的 userId | — | S-ver、owner-Z：403 `ROLE_MISMATCH` ×12；無 token：401 `UNAUTHENTICATED` ×6；admin：404 `NOT_FOUND` ×6；所有被拒對象的 `KT1` 不變 | API JSON |
| KY-45 | BR-12（300 秒有效期，`test.slow()`，見 §5 #2） | S-new | `K2` 取網址後立即 GET；等 305 秒再 GET 同一網址 | — | 立即 200；305 秒後 400 或 403（GCS 過期），body 不含原檔 | API JSON |

### 2.4 證件保存與刪除（`journeys/sitter-kyc-retention.spec.ts`）

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KY-50 | AC-3.6-情境 1（近似：不到期不刪） | S-ret、admin、system | 前置：`SUBMIT(S-ret)` 得 R1 → `REJECT(S-ret, "重拍")` → `SUBMIT(S-ret)` 得 R2（R1 被取代）。`KT2` R1 `SUPERSEDED_AT` 平移使 `supersededAt + 30 天` = 伺服器現在 + 10 分鐘；`KC1 ?sitterId={S-ret}` | — | `KC1` 200、`processed=0`；`KT1`：R1 `filesDeletedAt` 為空、`storageObjects` 含 R1 與 R2 共 4 個；刪除類稽核 0 筆 | API JSON |
| KY-51 | AC-3.6-情境 2（近似：到期即刪）；BR-13；BR-16 | system、admin | `KT2` R1 平移使 `supersededAt + 30 天` = 伺服器現在 − 1 分鐘；`KC1 ?sitterId={S-ret}`；admin `K4` S-ret 並 GET 網址 | — | `KC1` `processed=1`、`failed=0`；`KT1`：`storageObjects` 不含 R1 兩個物件鍵、仍含 R2 兩個；R1 `filesDeletedAt` 有值、`status=REJECTED`、`rejectReason="重拍"` 仍在；`audits` +1（`operator=SYSTEM`、`recordId=R1`、`deletionCause` = 被取代逾期）；`K4` 回 R2、兩個網址 GET 200 | API JSON |
| KY-52 | BR-13（排程可重跑，baseline §3.6） | system | 再呼叫一次 `KC1 ?sitterId={S-ret}` | — | `processed=0`；`KT1` 刪除類稽核仍 1 筆、R1 `filesDeletedAt` 不變 | API JSON |
| KY-55 | AC-3.7；BR-13；BR-16（暫定待 NFR-008） | system、admin | 前置：`SUBMIT(S-cl)` 得 R1 → `REJECT` → `SUBMIT(S-cl)` 得 R2 → `APPROVE`（R1 被取代未滿 30 天）；`SUBMIT(S-keep)` → `APPROVE`。`KT3` 註銷 S-cl；`KC1 ?sitterId={S-cl}`；`KC1 ?sitterId={S-keep}` | — | S-cl：`processed=2`；`KT1`：`storageObjects` 為空；R1、R2 `filesDeletedAt` 有值，R1 `REJECTED`、R2 `APPROVED` 與原因仍在；`audits` +2（各 1 筆，`operator=SYSTEM`、`deletionCause` = 帳號註銷、`recordId` 分別 R1、R2）。S-keep：`processed=0`、`storageObjects` 仍 2 個 | API JSON |

### 2.5 模組：畫面文案與前端錯誤處理（`sitter-kyc-ui.spec.ts`，mock）

> 一律 `mockDemoSession(page, role)` + `assertNoUnmockedApi`（SD-FRONTEND-SPEC §4.1）；mock 的回應形狀依 §0.2，SD-TRUST 定案後對齊。錯誤文案標「暫定」者為 PRD-017 §7 建議文案，以 SD-FRONTEND-SPEC 錯誤碼對照表定案後更新。

| 步驟 | AC | 角色 | 操作 | 畫面預期 | API / 資料斷言 | 證據 |
|------|----|------|------|---------|---------------|------|
| KYU-01 | AC-1.1-情境 1；AC-1.7-情境 1；BR-14 | sitter | mock `K2` = `UNVERIFIED`、最新紀錄 null；開 KYC 頁 | 告知文案、徽章「未認證」、橫幅文字同 KY-01；`TID-2`、`TID-3`、`TID-4` 可見 | — | 截圖 |
| KYU-02 | AC-1.1-情境 2；BR-14 | sitter | mock `K2` = `PENDING_REVIEW` | 徽章「審核中」；橫幅「資料審核中，審核結果將以通知告知」；整頁不含「工作天」；無上傳表單 | — | 截圖 |
| KYU-03 | AC-1.4；BR-14 | sitter | mock `K2` = `REJECTED`、`rejectReason="照片模糊"` | `sitter-kyc-reject-reason`「照片模糊」；橫幅「實名認證未通過：照片模糊」；徽章「未通過」；上傳表單可用 | — | 截圖 |
| KYU-04 | AC-1.7-情境 2；BR-14 | sitter | mock `K2` = `SUSPENDED`、`suspendReason="多次違規"` | 橫幅「帳號已暫停接受新預約：多次違規」；徽章「已停權」；無上傳表單 | — | 截圖 |
| KYU-05 | AC-1.7-情境 3；BR-14 | sitter | mock `K2` = `VERIFIED` | 無 `sitter-kyc-banner`；徽章「已認證」；無上傳表單 | — | 截圖 |
| KYU-06 | BR-8（前端限制）；EX-11 | sitter | `UNVERIFIED`；`TID-2` 選 `gif`；改選 `jpg-5242881`；只選一張即點 `TID-4` | 依序顯示「僅支援 JPG / PNG」（暫定）、「檔案不可超過 5 MB」（暫定）、另一欄必填錯誤（`TID-5`） | 三種情況頁面皆未發出 `K1` | 截圖 ×3 + 請求紀錄 |
| KYU-07 | EX-6（保母端） | sitter | `UNVERIFIED`；mock `K1` 回 409 `KYC_STATE_CONFLICT`（`currentStatus=PENDING_REVIEW`），之後 `K2` 回 `PENDING_REVIEW`；選合法兩檔送出 | 顯示「目前狀態無法提交」（暫定）並重新載入，徽章「審核中」 | 送出後 `K2` 被再呼叫 1 次 | 截圖 |
| KYU-08 | EX-12；EX-13；BR-20（重試沿用 key） | sitter | mock `K1` 第 1 次 503 `STORAGE_UNAVAILABLE`、第 2 次 500 `INTERNAL_ERROR`、第 3 次 201；選合法兩檔，送出 → 點重試 → 再重試 | 依序顯示「檔案服務暫時無法使用，請稍後再試」（暫定）、「系統忙碌，請稍後再試」（暫定）；第 3 次後徽章「審核中」；已選檔案於失敗後仍保留 | 3 次 `K1` 的 `Idempotency-Key` 相同（PRD-017 §4.1 步驟 3） | 截圖 ×3 + 請求紀錄 |
| KYU-09 | EX-11（伺服器 422） | sitter | mock `K1` 回 422 `KYC_FILE_TYPE_UNSUPPORTED`，再一次回 422 `KYC_FILE_TOO_LARGE` | 分別顯示「僅支援 JPG / PNG」「檔案不可超過 5 MB」（暫定） | — | 截圖 ×2 |
| KYU-10 | AC-2.1（排序與時間顯示） | admin | mock `K3` = [A（`submittedAt=2026-12-01T02:00:00Z`）、B（`2026-12-02T01:00:00Z`）]；開 `TID-6` | 兩列順序 A → B；提交時間分別「2026/12/01 10:00」「2026/12/02 09:00」；各列顯示 Email、註冊姓名 | — | 截圖 |
| KYU-11 | AC-2.1（無待審） | admin | mock `K3` 空清單 | `TID-9`「目前沒有待審核的認證申請」 | — | 截圖 |
| KYU-12 | AC-2.6-情境 5；BR-23；EX-20 | admin | 依序 4 組：詳情點核准，mock `K5` 409（`currentStatus=VERIFIED`）；點退件（原因合法），mock `K6` 409（`REJECTED`）；狀態頁點停權，mock `K7` 409（`SUSPENDED`）；點解除，mock `K8` 409（`VERIFIED`）。每組之後的 `K4` mock 回目標狀態 | 4 組皆不顯示錯誤訊息（`TID-15` 不出現），重新載入後分別顯示「已認證」「未通過」「已停權」「已認證」 | 每組 409 後 `K4` 被再呼叫 1 次 | 截圖 ×4 |
| KYU-13 | BR-23（`currentStatus` ≠ 目標）；EX-6（ADMIN 端） | admin | 點核准，mock `K5` 409（`currentStatus=REJECTED`），之後 `K4` 回 `REJECTED` | `TID-15`「此申請狀態已變更」（暫定），重新載入後顯示「未通過」 | `K4` 再呼叫 1 次 | 截圖 |
| KYU-14 | AC-3.5（畫面）；EX-14 | sitter、admin | mock `K2` 503 `STORAGE_UNAVAILABLE`；mock `K4` 503 | 兩畫面顯示「檔案服務暫時無法使用」（暫定）；頁面無任何 `img` 指向 `storage.googleapis.com` | — | 截圖 ×2 |

### 2.6 AC 追溯表

| AC | 情境 | 步驟 | 備註 |
|----|------|------|------|
| AC-1.1 | 情境 1 | KY-01、KYU-01 | — |
| AC-1.1 | 情境 2 | KY-02、KYU-02 | — |
| AC-1.2 | 情境 1–3 | KY-03、KY-04、KY-05 | 處理中 409 見 §4 |
| AC-1.3 | 情境 1 | KY-06、KY-34 | — |
| AC-1.3 | 情境 2 | KY-07 | 交錯路徑確定性見 §4 |
| AC-1.4 | — | KY-08、KYU-03 | — |
| AC-1.5 | 情境 1–5 | KY-09、KY-10、KY-11、KY-12 | magic bytes 變體見 §4 |
| AC-1.6 | 情境 1、2 | KYU-08（畫面）；§4 | 故障注入只能後端整合測試 |
| AC-1.7 | 情境 1 | KY-01、KY-14、KYU-01 | — |
| AC-1.7 | 情境 2 | KY-33、KYU-04 | — |
| AC-1.7 | 情境 3 | KY-21、KYU-05 | — |
| AC-1.8 | — | KY-15、KY-13 | — |
| AC-2.1 | — | KY-20、KYU-10、KYU-11 | 正式站有他人資料，精確清單與空清單用 mock |
| AC-2.2 | — | KY-21 | — |
| AC-2.3 | 情境 1、2 | KY-23、KY-24 | — |
| AC-2.4 | — | KY-30、KY-31、KY-32、KY-33 | — |
| AC-2.5 | 情境 1–3 | KY-35、KY-36、KY-37 | — |
| AC-2.6 | 情境 1 | KY-22、KY-26 | — |
| AC-2.6 | 情境 2 | KY-25 | — |
| AC-2.6 | 情境 3 | KY-27、KY-34 | — |
| AC-2.6 | 情境 4 | KY-28 | — |
| AC-2.6 | 情境 5 | KY-22（API）、KYU-12（畫面） | — |
| AC-2.7 | 情境 1、2 | KY-38、KY-39 | 交錯路徑確定性見 §4 |
| AC-2.8 | 情境 1、2 | §4 | 故障注入只能後端整合測試 |
| AC-3.1 | — | KY-40 | — |
| AC-3.2 | — | KY-41、KY-42 | DB / 冪等紀錄不含網址見 §4 |
| AC-3.3 | — | KY-43 | — |
| AC-3.4 | — | KY-44 | — |
| AC-3.5 | — | KYU-14（畫面）；§4 | 簽名故障只能後端整合測試 |
| AC-3.6 | 情境 1、2 | KY-50、KY-51、KY-52 | 秒級邊界見 §4 |
| AC-3.6 | 情境 3 | §4 | GCS 刪除失敗注入 |
| AC-3.7 | — | KY-55 | 依賴 `KT3`（PRD-000 Draft），不可用時退回 §4 |

---

## 3. 權限與例外

> PRD-017 每個 EX 的對應位置；越權一律以另一個真實帳號對正式站打 API。

| 步驟 | EX / AC | 操作 | 預期 |
|------|---------|------|------|
| KY-15、KY-44 | EX-1 | 未登入呼叫保母端與 ADMIN 端點 | 401 `UNAUTHENTICATED` |
| KY-13、KY-15、KY-43、KY-44 | EX-2 | OWNER / ADMIN 呼叫保母端；SITTER / OWNER 呼叫 ADMIN 端點 | 403 `ROLE_MISMATCH`，不含網址 |
| KY-43 | EX-3 | 保母帶他人 id 讀證件 | 保母端忽略多帶參數只回本人；ADMIN 端點 403 |
| KY-13、KY-15 | EX-4 | SITTER token 無保母 profile | 404 `NOT_FOUND`，不自動建立 |
| KY-44 | EX-5 | ADMIN 帶不存在的 `recordId` / `sitterId` | 404 `NOT_FOUND` |
| KY-06、KY-13、KY-25~KY-28、KY-34、KYU-07、KYU-13 | EX-6 | 不允許的轉移 | 409 `KYC_STATE_CONFLICT` + `currentStatus`，資料與通知不變 |
| KY-38、KY-39 | EX-7 | 兩位 ADMIN 同時處理 | 一個 200、一個 409 |
| KY-03 | EX-8 | 同 key 同內容 | 回放同一 `recordId` |
| KY-04 | EX-9 | 同 key 不同內容 | 422 `IDEMPOTENCY_KEY_REUSED`（處理中 409 見 §4） |
| KY-05、KY-12、KY-20、KY-23、KY-30、KY-35 | EX-10 | 缺檔、缺 key、原因空白 / 超長、multipart 超限、`size` > 100 | 400 `VALIDATION_FAILED` + `field` |
| KY-09、KY-10、KYU-06、KYU-09 | EX-11 | 非 JPEG / PNG、> 5,242,880 bytes | 422，不建紀錄、不留物件 |
| KYU-08；§4 | EX-12 | GCS 上傳失敗 | 503 `STORAGE_UNAVAILABLE`（後端行為見 §4） |
| KYU-08；§4 | EX-13 | 上傳成功、交易失敗 | 500 `INTERNAL_ERROR`（後端行為見 §4） |
| KYU-14；§4 | EX-14 | 簽發網址失敗 | 503，不含網址 |
| §4 | EX-15 | Resend 失敗 | 轉移成功、站內通知存在、Email 重試中 |
| — | EX-16 | SaaS 方案不足 | 不適用（四級相同；KY-15 S-lock 證明鎖定不擋提交） |
| §4 | EX-17 | `@Version` 最後防線 | 409（碼待 SD-TRUST 定） |
| KY-07 | EX-18 | 同保母兩把 key 同時提交 | 恰一筆成功 |
| §4 | EX-19 | 停權時 enqueue 失敗 | 整筆回滾 500 |
| KY-22、KY-25、KY-34、KYU-12、KYU-13 | EX-20 | ADMIN 重送 | 409，不重複稽核 / 通知；前端依 `currentStatus` 處理 |
| §4 | EX-21 | 排程刪除時 GCS 失敗 | 不寫標記 / 稽核，下次重試 |

---

## 4. 不在 E2E 覆蓋的項目

> 後端整合測試類別名待 SD-TRUST §10 定；新測試 `@DisplayName` 以 `PRD-017 AC-x.y` 開頭（doc-conventions 追溯規則）。GCS 以可注入失敗的 fake / 測試替身。

| AC / EX | 原因 | 由誰覆蓋 |
|---------|------|---------|
| AC-1.6-情境 1、EX-12（第二張上傳失敗 → 503、狀態 `UNVERIFIED`、無紀錄、無稽核、第一張物件已刪；刪除也失敗時由孤兒清除排程刪除） | 正式站無法讓 GCS 上傳失敗 | SD-TRUST 後端整合測試（GCS fake 注入第二次 `upload` 失敗；再注入 `delete` 失敗後跑孤兒清除） |
| AC-1.6-情境 2、EX-13（寫紀錄時交易失敗 → 500、稽核 0 列、兩物件已刪） | 正式站無法注入交易失敗 | 同上（注入 repository 例外） |
| AC-1.3-情境 2 交錯路徑（落敗者已上傳兩物件後條件更新 0 列 → 回滾、刪除兩物件、409） | E2E 無法保證兩請求在「預檢後、交易前」交錯；KY-07 只驗結果不變式 | 同上（以 latch 讓 A 停在上傳後、B 完成提交後放行 A） |
| AC-2.7 交錯路徑（兩位 ADMIN 在鎖內重驗的先後） | 同上；KY-38、KY-39 只驗結果不變式 | 同上（兩執行緒 + latch，各組合跑：核准 vs 退件、解除 vs 解除、停權 vs 解除） |
| AC-2.8-情境 1、EX-19（寫稽核後交易失敗 → 500、保母 `PENDING_REVIEW`、紀錄 `PENDING`、稽核 0、通知 0；停權時 enqueue 例外整筆回滾） | 正式站無法注入 | 同上 |
| AC-2.8-情境 2、EX-15（Resend 回 500 → 退件 200、站內通知存在、Email 列狀態為重試中；最多 5 次、4xx 直接失敗） | 正式站不能讓 Resend 故障；測試帳號 `SUPPRESSED_TEST` 不呼叫 Resend | SD-NOTIFY / SD-TRUST 後端整合測試（Resend stub） |
| 真實 Email 內容（核准 / 退件含原因與 KYC 頁連結 / 停權含原因 / 解除不含原因；飼主停權通知） | Resend 測試模式只能寄給專案擁有者信箱 | 手動驗證：以專案擁有者信箱建立一個非 `@e2e-journey.test` 的測試保母走一輪，核對 4 封保母信與 1 封飼主信內文 |
| AC-3.2「資料庫與冪等紀錄不含簽名網址」 | 正式站無查冪等紀錄 body 的端點；E2E 只驗 201 body 無網址（KY-02、KY-03） | SD-TRUST 後端整合測試（直接查 KYC 表與 `idempotency_records` 回應 body） |
| AC-3.5、EX-14（簽名失敗 → 503、不含網址） | 正式站無法讓 GCS 簽名失敗；畫面行為由 KYU-14 驗 | SD-TRUST 後端整合測試 |
| AC-3.6-情境 1、2 的秒級邊界（被取代 `2026-11-01T00:00:00Z`，`2026-11-30T23:59:59Z` 不刪、`2026-12-01T00:00:00Z` 刪） | 正式站時鐘不可注入；E2E 以 KY-50、KY-51 的「前 10 分鐘 / 後 1 分鐘」近似 | SD-TRUST 後端整合測試（注入 `Clock`） |
| AC-3.6-情境 3、EX-21（第二個物件刪除失敗 → 標記空、稽核 0；移除注入後再跑 → 刪除、標記、稽核 1；其他筆照常） | 正式站無法讓 GCS 刪除失敗 | SD-TRUST 後端整合測試（GCS fake 注入） |
| AC-3.7（若 `KT3` 未提供） | PRD-000 Draft，帳號註銷流程與完成狀態尚未定義 | SD-TRUST 後端整合測試（直接把帳號標為註銷後跑排程）；`KT3` 提供後改由 KY-55 |
| EX-9 後半（同 key 處理中 → 409 `IDEMPOTENCY_IN_PROGRESS`） | 處理窗極短，無法穩定重現 | 共用冪等套件整合測試 + SD-TRUST 提交端點案例 |
| EX-17（`@Version` 衝突最後防線） | 正常路徑已被列鎖 / 條件更新擋下，無法從外部觸發 | SD-TRUST 後端整合測試（繞過鎖直接併發更新實體） |
| magic bytes 變體（截斷 JPEG、PNG 檔頭後接 HTML、polyglot、0 byte、副檔名大寫） | 屬檢驗器單元行為，大量特製檔案 | 檔案檢驗器單元測試（SEC-FILE-3） |
| 429 `RATE_LIMITED`（全域限流先於 401，CQ-85） | 非本卡規則；正式站打限流會影響其他 spec | 全域限流整合測試 |
| BR-16「稽核 append-only、`MANDATORY` 傳播」 | 傳播屬性無外部可觀察面；回滾後稽核 0 列已列於 AC-1.6 / AC-2.8 | SD-TRUST 後端整合測試 + ArchTest |

---

## 5. 已知限制 / 待補

| # | 項目 | 影響 | 建議 |
|---|------|------|------|
| 1 | 正式站 `K3` 待審清單含其他 run 與真實資料 | KY-20 無法斷言「只列 A、B」與空清單 | 已改為相對順序 + mock（KYU-10、KYU-11） |
| 2 | KY-45 需等 305 秒 | CI 時間 | e2e-author 以 `test.slow()` 放獨立 test；如不可接受改列手動驗證 |
| 3 | KY-07、KY-38、KY-39 的「同時」在正式站未必真正交錯 | 只驗不變式 | 交錯路徑由 §4 後端整合測試確定性驗證；e2e-author 可重複 3 次 |
| 4 | `sitter-setup` 可直接設 `kycStatus=PENDING_REVIEW` / `REJECTED` 但不建紀錄 | 若誤用會造出「待審但無紀錄」的不一致資料，可能讓 `K3` / `K4` 出錯 | 本 TS 一律以真實 `K1` / `K6` 造這兩種狀態；建議 SD-TRUST 讓 `sitter-setup` 拒絕這兩值（見 §5.1 Q-5） |
| 5 | KY-14 的 `S1`、KY-31 / KY-36 的 `S2` 屬 SD-SUPPLY，尚未重建 | 路徑待定 | SD-SUPPLY 定案後替換 |

### 5.1 待釐清事項（SD-TRUST 撰寫時需定案）

**A. testid 佔位符**

| 代號 | 業務名稱 | 用於 |
|------|---------|------|
| `TID-1` | 保母 KYC 頁路由（橫幅點擊目的地、退件通知連結目的地） | KY-01、KY-14、KY-24 |
| `TID-2` | KYC 頁「身分證正面」檔案欄位 | KY-01、KY-02、KY-08、KYU-06 |
| `TID-3` | KYC 頁「手持身分證自拍」檔案欄位 | 同上 |
| `TID-4` | KYC 頁送出按鈕 | 同上 |
| `TID-5` | KYC 頁欄位錯誤訊息 / 頁面錯誤訊息區 | KYU-06~KYU-09 |
| `TID-6` | ADMIN 實名認證待審清單路由（入口屬 PRD-020） | KY-20、KYU-10、KYU-11 |
| `TID-7` | 待審清單列（建議帶 `sitterId` 或 `recordId`） | KY-20、KY-21 |
| `TID-8` | 清單列內 Email、註冊姓名、提交時間欄位 | KY-20、KYU-10 |
| `TID-9` | 待審清單空狀態訊息 | KYU-11 |
| `TID-10` | ADMIN 審核詳情路由（以 `sitterId` 定位） | KY-21、KY-24、KY-41、KY-42 |
| `TID-11` | 詳情內狀態、Email、註冊姓名、提交時間、身分證正面圖、自拍圖 | KY-21、KY-41、KY-42 |
| `TID-12` | 詳情核准按鈕 | KY-21、KYU-12 |
| `TID-13` | 詳情退件原因輸入與退件按鈕 | KY-24、KYU-12 |
| `TID-14` | ADMIN 保母認證狀態頁（停權 / 解除停權）路由、停權原因輸入、停權按鈕、解除原因輸入、解除按鈕 | KY-31、KY-36、KYU-12 |
| `TID-15` | ADMIN 端錯誤訊息區 | KYU-12、KYU-13 |
| `TID-16` | KYC 頁上傳表單容器 | KY-01、KYU-01~KYU-05 |

**B. 端點佔位符**：§0.2 `K1`~`K8` 的路徑與 HTTP 方法；`K2` / `K4` 回應欄位名（尤其兩張網址的鍵名、最新紀錄為 null 時是 `null` 還是不輸出）；`K3` 分頁回應形狀；`K8` body 欄位名（PRD 建議 `unsuspendReason`）；錯誤碼 `KYC_STATE_CONFLICT`、`KYC_FILE_TYPE_UNSUPPORTED`、`KYC_FILE_TOO_LARGE` 定案名稱（PRD §5 註明為建議名）。

**C. 內部測試端點（需後端配合）**：§0.3 `KT1`、`KT2`、`KC1`、`KC2` 由 SD-TRUST 提供；`KT3` 由 SD-IDENTITY 提供；`sitter-setup` 通知偏好擴充由 SD-NOTIFY 提供。

**D. 待釐清問題**

| # | 問題 | 建議預設值 |
|---|------|-----------|
| Q-1 | `KT1.notifications` 如何關聯「因某保母 KYC 轉移產生的通知」（飼主收件者的停權通知沒有單一 `relatedOrderId`） | SD-NOTIFY `NotificationCommand` 加 `relatedSitterId`（或 `sourceRef`），`KT1` 依此查；不行時改以收件者 `N1` 前後差值斷言，`mandatory` / `emailStatus` 只驗保母本人 |
| Q-2 | `KT1.storageObjects` 是否可在正式站以 GCS list 實作（需 runner SA 有 list 權限） | 可，只列 `@e2e-journey.test` 保母前綴；不可行時 AC-1.3 / AC-1.5 / AC-3.6 / AC-3.7 的物件斷言改由後端整合測試覆蓋，E2E 改以「舊簽名網址 GET 404」近似 |
| Q-3 | 飼主停權通知屬 PRD-014 哪個偏好類別（決定 `emailStatus` 斷言值） | 歸「訂單事務」（`ORDER_AFFAIR`）；KY-33 斷言 O1~O4（`ORDER_AFFAIR=開`）為 `SUPPRESSED_TEST`；另可加一位偏好關閉的飼主斷言 `SKIPPED_PREFERENCE` |
| Q-4 | PRD-000 帳號註銷「完成」的判定（狀態值、是否同步觸發 KYC 刪除或僅等每日排程） | 依 PRD-017 2026-12-07 核准紀錄：下一次每日排程刪除（最長約 1 天）；`KT3` 直接把帳號標為已註銷 |
| Q-5 | `sitter-setup` 的 `kycStatus` 是否允許 `PENDING_REVIEW` / `REJECTED`（無紀錄會造出不一致資料） | 拒絕這兩值（400 `field=kycStatus`），需要時走真實提交 / 退件 |
| Q-6 | KYC 稽核表為 append-only，`cleanup-e2e-journeys` 是否刪除測試帳號的稽核列 | 測試帳號範圍內硬刪除（比照 SD-ORDER §10.4 cleanup 跨模組範圍），以內部清除方法繞過 append-only 限制 |
| Q-7 | `K2` 多帶未知 query 參數（`sitterId`、`recordId`）時是忽略回 200 還是 400 | 依 PRD-017 AC-3.3 忽略回 200；SD-TRUST 不得對保母端端點宣告這兩個參數 |
| Q-8 | 舊端點 `PUT/GET /api/sitter/kyc/open` 移除後的回應碼（KY-14） | 404（SD-GLOBAL-SPEC 未匹配路由的格式）；若 SD-GLOBAL-SPEC 定為 405，KY-14 跟著改 |

## 6. 本測試發現並修復的真實 bug

> 以下為重建前舊版 TS-017 的紀錄（舊 UI、舊 testid），保留供回歸參考；舊 testid 不代表新設計，新版以 §5.1 定案為準。

| 日期 | 步驟 | 現象 | 修正 commit |
|------|------|------|------------|
| 2026-10-24 | 舊版驗收 N1 / N2 | `/admin/kyc` 在 390px 殼內停權工具卡落在殼外、待審欄被擠成一字一行；核准後按鈕停用外觀與可按時相同。改單欄、清單改堆疊列，`.btn-primary` 補 `:disabled` 樣式；迴歸 `ui-layout-contrast.spec.ts` N1、`admin-kyc-detail.spec.ts` U2 | 見 git 歷史 |
| 2026-10-24 | 舊版驗收 N17 | KYC 審核詳情頁左右內距被拿掉，內容比其他頁寬 24px；改回共用 `PAGE_PADDING`；迴歸 `admin-kyc-detail.spec.ts` U1 | 見 git 歷史 |
| 2026-10-25 | 舊版 fix-batch12 U7 | KYC 狀態徽章與成功訊息在淺色主題對比不足（約 1.6–2.5:1）；改用 `STATUS_TONE_STYLE` 與 `SUCCESS_TEXT_COLOR`；迴歸 `ui-layout-contrast.spec.ts` U7 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch13 K9 | 停權工具「執行停權」「解除停權」白字低對比（3.76:1、2.54:1）；改 `--color-error` + `--color-on-error`、`#047857`；迴歸 `ui-layout-contrast.spec.ts` K9 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch13 K10 | KYC 駁回 / 停權說明標題低對比；改深色字並將錯誤字改 `--color-error`；迴歸 `ui-layout-contrast.spec.ts` K10 | 見 git 歷史 |
| 2026-10-26 | 舊版 fix-batch14 L2 | KYC 詳情「返回待審清單」是未定義樣式的原生按鈕；改 `Button variant="secondary"`；迴歸 `ui-layout-contrast.spec.ts` L2 | 見 git 歷史 |

## 7. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-07 | 全文重寫：依 Approved PRD-017（AC-1.1 ~ AC-3.7，23 條）撰寫；旅程 `KY-` 45 列（§2.1–§2.4）+ mock `KYU-` 14 列（§2.5）；新增 AC 追溯表（§2.6）、EX 對應（§3）、後端整合測試範圍（§4）；SD-TRUST 未出，端點 / testid / 內部端點以 `K*` / `TID-*` / `KT*` / `KC*` 佔位並列 §5.1；刪除舊 `gated`、`isOpen`、「保母休息中」斷言（PRD-017 §9.1 X-6）；通知不可關閉依 baseline §3.6 CQ-73（2026-12-07 修訂）；停權語意依 PRD-005 `PAUSED` / 403 `SUBSCRIPTION_LOCKED`、飼主文案依 CQ-18；舊版 bug 紀錄移入 §6 表格。狀態 Draft | PRD-017 核准（使用者 2026-12-07）；§9.1 X-6 |
