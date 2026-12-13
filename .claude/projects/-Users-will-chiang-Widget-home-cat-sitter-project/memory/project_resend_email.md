---
name: project-resend-email
description: 正式站 Resend 寄信 2026-08-17 修好，但帳號仍是測試模式，只能寄給 （擁有者本人信箱）
metadata: 
  node_type: memory
  type: project
  originSessionId: 6ae99765-a432-46a6-b6e4-0ada74e67505
  modified: 2026-08-26T14:54:01.227Z
---

正式站（Cloud Run `cat-sitter-app`，region `asia-east1`，project `wd-pet-sitter`）的 Resend 交易型信件（註冊 OTP、忘記密碼，走 `EmailService.java`）2026-08-17 之前完全寄不出去：Secret Manager 的 `resend-api` secret 存的內容不是金鑰本身，而是 Resend 後台 API Keys 列表整段 CSV 匯出（表頭+一行資料），後端把這串垃圾當 `Bearer` header 送出直接 400。已用 `gcloud secrets versions add resend-api --data-file=-` 存入乾淨的新金鑰（`re_***（已遮蔽）`，2026-08-17 產生），並用 `gcloud run services update cat-sitter-app --region=asia-east1 --update-secrets=RESEND_API_KEY=resend-api:latest` 讓 Cloud Run 重新掛載，**不需要整個重新部署**就能讓既有 revision 生效，這招之後如果只是換 secret 值可以直接複用。

**Why:** 使用者問「註冊寄信是不是沒有用」，查 Cloud Run log（`gcloud logging read`）找到 `IllegalArgumentException: invalid header value` 才發現。

**How to apply:** **目前 Resend 帳號還是測試模式**（沒驗證網域），只能寄信給帳號擁有者自己的 `（擁有者本人信箱）`，寄給任何其他 email 一律被 Resend 回 403（`You can only send testing emails to your own email address`），這個 403 會被 `EmailService.sendEmail()` 內部吞掉只寫 log，前端使用者完全看不到任何錯誤提示，`/api/auth/register` 照樣回 200 `OTP_SENT`——**這是個容易誤判「功能正常」的陷阱，之後任何寄信相關的手動測試都要先確認收件人是不是 `（擁有者本人信箱）`，不是就不用等信了**。要讓真實使用者收得到信，需要使用者自己去 resend.com/domains 驗證網域、把 `app.email.from-address` 換成該網域信箱（使用者目前明確表示暫不處理）。

因為 Resend 只能寄給使用者自己，跨角色手動測試（飼主+保母）用真實 OTP 註冊行不通，改用 `/api/internal/test-data/provision-account`（`@e2e-journey.test` 網域限定，見 [[project_e2e_journeys]]）直接建帳號跳過 OTP，已幫使用者建過一組 `journey-manual-owner-1@e2e-journey.test` / `journey-manual-sitter-1@e2e-journey.test`（密碼 `ManualTest-2026!`），之後有類似需求可以比照辦理。
