# SD-ERD: 核心實體關係圖 (Core Entity Relationship)

## 1. 核心關聯圖

```mermaid
erDiagram
    USER ||--o| SITTER : "is_a"
    USER ||--o| OWNER : "is_a"
    OWNER ||--o{ PET : "owns"
    SITTER ||--o{ SERVICE_PLAN : "offers"
    SITTER ||--o{ GATEKEEPER_RULE : "configures"
    USER |o..o{ GATEKEEPER_RULE : "target_email match (no FK)"
    SITTER ||--o{ REGULAR_LIST_ENTRY : "registers"
    USER |o..o{ REGULAR_LIST_ENTRY : "target_email match (no FK)"
    SITTER ||--o{ TRUST_CIRCLE : "trusts"
    SITTER ||--o{ REFERRAL_LOG : "refers"
    ORDER |o--o{ REFERRAL_LOG : "declined_order"
    SITTER ||--o| KYC_STANDING : "kyc_status"
    SITTER ||--o{ KYC_RECORD : "submits"
    KYC_STANDING |o--o| KYC_RECORD : "latest_record"
    KYC_RECORD ||--o{ KYC_AUDIT_LOG : "audited_by"
    SITTER ||--o| SITTER_PUBLIC_PROFILE : "public_profile"
    SITTER_PUBLIC_PROFILE ||--o{ SITTER_PROFILE_TAG : "tags"
    SITTER_PUBLIC_PROFILE ||--o{ SITTER_PROFILE_SERVICE_AREA : "service_areas"
    USER ||--o{ FORBIDDEN_KEYWORD : "created_by"
    USER ||--o{ FORBIDDEN_KEYWORD_AUDIT : "operator"
    OWNER ||--o{ FAVORITE_SITTER : "bookmarks"
    PET ||--o{ PET_EDIT_LOG : "tracked_by"
    
    ORDER }o--|| SITTER : "assigned_to"
    ORDER }o--|| OWNER : "created_by"
    ORDER ||--|{ ORDER_ITEM : "groups"
    ORDER_ITEM ||--|{ ORDER_ITEM_PET : "binds"
    ORDER_ITEM_PET }o--|| PET : "pet"
    ORDER ||--o{ ORDER_ANSWER : "questionnaire_snapshot"
    ORDER ||--o{ ORDER_PLAN_SNAPSHOT : "quote_price_snapshot"
    ORDER ||--o| ORDER_SNAPSHOT : "media_quota_snapshot"
    ORDER ||--o{ VISIT : "contains"
    ORDER_ITEM ||--o{ VISIT : "expands_to"
    ORDER ||--o{ PAYMENT : "charges_refunds"
    PAYMENT ||--o{ PAYMENT_SUBMISSION : "proof_uploads"
    ORDER ||--o{ MODIFICATION_REQUEST : "modifications"
    MODIFICATION_REQUEST ||--o| PAYMENT : "supplement_or_refund"
    ORDER ||--o{ ORDER_LOG : "audit"
    ORDER ||--o{ ADMIN_TASK : "admin_tasks"
    
    VISIT ||--o{ VISIT_CHECKLIST_ITEM : "sop_items"
    VISIT ||--o| SERVICE_REPORT : "produces"
    SERVICE_REPORT ||--o{ REPORT_MEDIA : "includes"
    VISIT ||--o{ CARE_LOG_MEDIA_UPLOAD : "upload_slots"
    CARE_LOG_MEDIA_UPLOAD ||--o| REPORT_MEDIA : "completed_into"
    
    SITTER ||--o{ CARE_NOTE : "writes_for"
    SITTER ||--o{ CARE_NOTE_TEMPLATE : "owns"
    SITTER ||--o{ CARE_MEDIA : "uploads_for"
    OWNER ||--o{ CARE_NOTE : "receives"
    OWNER ||--o{ CARE_MEDIA : "receives"
    
    USER ||--o{ AUDIT_LOG : "triggers"
    SITTER ||--o| SUBSCRIPTION : "has_plan"

    USER ||--o{ NOTIFICATION : "recipient"
    USER |o--o{ NOTIFICATION : "subject"
    NOTIFICATION_TEMPLATE ||..o{ NOTIFICATION : "type (no FK)"
    ORDER |o..o{ NOTIFICATION : "related_order (no FK)"
    USER ||--o{ NOTIFICATION_PREFERENCE : "email_per_category"
```

## 2. 實體詳細設計 (Detailed Schema)

### 2.1 基礎實體規範 (Base Entity Standard)
為了確保審計追蹤與併發控制，除特殊中間表外，所有資料表一律包含以下標準欄位：
- **`id`**: `UUID` (Primary Key, 預設使用隨機 UUID)。
- **`version`**: `INT` (樂觀鎖版本號，用於 JPA `@Version` 防止併發覆蓋)。
- **`created_at`**: `TIMESTAMPTZ` (建立時間)。
- **`updated_at`**: `TIMESTAMPTZ` (最後更新時間)。
- **`created_by`**: `UUID` (建立者 ID，對應 USER.id)。
- **`updated_by`**: `UUID` (最後更新者 ID，對應 USER.id)。
- **`is_deleted`**: `BOOLEAN` (邏輯刪除標記，預設為 false)。

### 2.2 訂單交易（SD-ORDER，2026-11-22 重建，DDL 以 `SD-ORDER.md` §5 為準）

> 狀態機與共用概念以 `docs/sa/00-DOMAIN-BASELINE.md` §3 為準。舊的 `settlement_status`、`paid_at`、`payout_at`、`adjustment_reason`、`is_disputed`、訂單層付款憑證欄位已移除（遷移 `V20261122_01__order_rebuild.sql`，一支到位；`orders.is_deleted` 一併移除，訂單不做軟刪除）。
- **ORDER**（`orders`）
  - `status`: VARCHAR（`PENDING` / `PENDING_PAYMENT` / `CONFIRMED` / `IN_PROGRESS` / `DISPUTED` / `COMPLETED` / `CANCELLED`，baseline §3.1）
  - 金額（INT，TWD）：`base_amount`（後端重算）、`surcharge_amount`、`discount_amount`、`pricing_notes`、`total_amount`（報價前 NULL；目前生效的合約總額，只在報價、變更 SETTLED、補款逾時重算時改）
  - 時間（TIMESTAMPTZ）：`review_expires_at`、`quoted_at`、`confirmed_at`（首次付款 VERIFIED，月接單額度計數依據）、`cancelled_at`、`completed_at`、`disputed_at`、`completion_basis_at`；`first_service_date` DATE（首日，Asia/Taipei；O1 寫入後不變；只供 baseline §5 期限計算與無有效行程時服務期間的 fallback 首日，有有效行程時不用於服務期間顯示，PRD-009 BR-27、SD-ORDER §5.1.2）
  - 問卷：`questionnaire_status`（`NOT_REQUIRED` / `COMPLETED`）、`questionnaire_exempt_reason`（`REGULAR_OWNER` / `SITTER_LISTED` / `NO_ACTIVE_QUESTIONS` / NULL；`SITTER_LISTED` = 送單當下在熟客名單（保母登錄）上，2026-12-20 由 `V20261220_10` 加入 `ck_orders_questionnaire`；優先序 `REGULAR_OWNER` > `SITTER_LISTED` > `NO_ACTIVE_QUESTIONS`，baseline §3.5）
  - 取消 / 結案：`cancelled_by`（`OWNER` / `SITTER` / `SYSTEM` / `ADMIN`）、`cancel_reason_code`、`cancel_reason`、`completed_by`（`OWNER` / `SYSTEM` / `ADMIN`）
- **ORDER_ITEM**（`order_items`）：預約群組或變更新增項目；`plan_id`、`service_dates` DATE[]、`daily_count`、`booked_unit_price`、`source`（`BOOKING` / `MODIFICATION`；BOOKING 列 `service_dates` 不可變，其首末日即原預約首末日，SD-ORDER §6.3「服務期間口徑」）
- **ORDER_ITEM_PET**（`order_item_pets`）：群組 × 毛孩
- **ORDER_ANSWER**（`order_answers`）：問卷答案快照（題目文字、題型、答案）
- **ORDER_PLAN_SNAPSHOT**（`order_plan_snapshots`）：報價時各方案單價與名稱
- **ORDER_SNAPSHOT**（`order_snapshots`）：訂單層媒體額度快照 `plan_tier`、`max_photos`、`max_videos`、`media_retention_days`（-1 = 永久）
- **PAYMENT**（`payments`）：`direction`（`CHARGE` / `REFUND`）、`purpose`（`INITIAL` / `SUPPLEMENT` / `MODIFICATION_REFUND` / `ADMIN_ADJUSTMENT`）、`method`、`amount`、`status`（`UNPAID` / `SUBMITTED` / `VERIFIED` / `VOID`）、`due_at`、`remind_at`、`escalate_at`、`payee_account_snapshot`（AES-256-GCM 密文）
- **PAYMENT_SUBMISSION**（`payment_submissions`）：每次上傳憑證一列（後五碼、免責同意時間、物件鍵、狀態、駁回原因）
- **MODIFICATION_REQUEST**（`modification_requests`）：`type`、`status`（baseline §3.4）、`initiated_by`（`OWNER` / `SITTER` / `SYSTEM`）、期望 / 報價內容、計價欄位、`expires_at`、`ended_at`
- **ORDER_LOG**（`order_logs`）：`action_type`、`operator_role`、`operator_user_id`、`payload`（與狀態變更同交易）
- **ADMIN_TASK**（`admin_tasks`）：`type`、`status`（`OPEN` / `RESOLVED`）、`resolution`
- **IDEMPOTENCY_RECORD**（`idempotency_records`）：冪等範圍、request hash、回應回放（舊 `idempotency_keys` 暫留給尚未重建的模組）
- **VISIT**（`visits`，歸 SD-FULFILL，DDL 以 `SD-FULFILL.md` §5.1 第 13 段為準）
  - `order_id`: UUID (FK)、`order_item_id`: UUID (FK)、`owner_id` / `sitter_id`: UUID（建立時取自訂單，供今日行程查詢）
  - `plan_id`: UUID (FK, 關聯方案)、`booking_plan_title`（原 `snapshot_plan_title`，O1 帶入，報價前顯示用）
  - `status`: `PENDING` / `IN_PROGRESS` / `DONE` / `CLOSED_BY_SYSTEM` / `CANCELLED`
  - `service_date`: DATE（Asia/Taipei 日期；`scheduled_at` 已刪除）、`sequence_in_day` / `slots_in_day`（同日序號 / 每日次數）、`custom_name`（保母自訂名稱，NULL = 預設名稱）
  - `started_at`、`completed_at`（原 `finished_at`）、`cancelled_at`、`closed_at`: TIMESTAMPTZ；`completion_source`（`SITTER` / `SYSTEM`）；`created_by` / `updated_by` / `is_deleted` 已刪除（操作者見 `order_logs`）
- **VISIT_CHECKLIST_ITEM**（`visit_checklist_items`，SD-FULFILL，PRD-028）：`visit_id`、`title`（1–50）、`sort_order`（`(visit_id, sort_order)` deferrable 唯一）、`is_completed`、`checked_at`、`created_source`（`SYSTEM` / `SITTER`）、`created_by`（FK users，SYSTEM 帶入為 NULL，由 Service 寫入不經 auditing）；實體基底依 SD-GLOBAL-SPEC §2.5（`visits`、`visit_service_reports` 用 `VersionedEntity`，其餘 `AuditedEntity`）
- **CARE_LOG_MEDIA_UPLOAD**（`care_log_media_uploads`，SD-FULFILL）：日誌媒體直傳 GCS 的上傳槽位；`status`（`PENDING` / `COMPLETED` / `FAILED` / `DISCARDED` / `EXPIRED`）、`received_at`（申請 F16 收到時間，期限判斷基準）、`expires_at`（+30 分鐘）、`object_key`、宣告的類型 / 大小 / SHA-256 / 時長、`failure_*`（存第一次錯誤供回放）、`object_deleted_at`（只在 `expires_at` + 寬限後的最終清除或 PRD-013 刪除時寫入）、`delete_attempts`；無 auditing、無 `version`

### 2.3 SITTER & PROFILE (含審核與彈性資料)
- **SITTER**（`profiles` `type='SITTER'`；表歸 SD-IDENTITY）
  - **`internal_trust_score`**（實際欄名 `trust_score`）: INT (內部信用分，預設 100；寫入歸 SD-TRUST，PRD-029，見 §2.4「信用指標」)
  - `bank_account_info`: JSONB (加密存儲)
  - **已移除 / 遷出**（2026-12-10，SD-TRUST / SD-SUPPLY 核准）：`kyc_status`（舊值含 `PENDING`）遷入 `kyc_standings.kyc_status`（§2.7），`profiles.kyc_status` 與 `profiles.is_open`（接單開關，PRD-017 BR-22 / PRD-018 BR-18 移除）由 SD-TRUST 收縮遷移 `V20261212_40`（原 `V20261207_30`，2026-12-12 依 SD-NOTIFY CQ-4 改號）刪除；舊 JSONB `tags` / `service_areas` 敘述作廢，改為 `sitter_profile_tags` / `sitter_profile_service_areas`（§2.8）。
  - **過渡欄位（待 SD-SUPPLY 收縮遷移 `V20261212_30`（原 `V20261207_21`，2026-12-12 依 SD-NOTIFY CQ-4 改號）刪除）**：`profiles.display_name`、`profiles.bio`、`profiles.avatar_url`、`profiles.is_visible` 與舊表 `sitter_tags`、`sitter_service_areas`；擴張遷移 `V20261207_20` 起新程式只讀寫 §2.8 新表。`profiles.version` 去留由 SD-IDENTITY 決定。
- **OWNER**
  - **`address`**: VARCHAR (飼主地址，供保母評估服務距離)
- **SUBSCRIPTION**
  - `sitter_id`: UUID (FK), `plan_tier`: VARCHAR, `expired_at`: TIMESTAMPTZ
  - `monthly_order_count`: INT（**已不使用**：月接單額度改由 `orders.confirmed_at` 即時計數，見 SD-ORDER §11；SD-BILLING 重寫時移除）

### 2.4 業務輔助實體
- **GATEKEEPER_RULE**（`gatekeeper_rules`，預約門禁名單；歸 SD-IDENTITY，PRD-001 §6.2。以下為 PRD-001 決定後的目標欄位，最終 DDL 與索引由 SD-IDENTITY 定）
  - `sitter_id`: UUID (FK users)、`rule_type`: `BLACK` / `WHITE`（舊值 `NO_QUESTIONNAIRE` 不再接受，殘留資料由 PRD-001 BR-29 遷移成熟客名單（保母登錄）後刪除）、`scope_type`: `GLOBAL` / `PLAN`、`plan_id`: UUID（`PLAN` 必填、`GLOBAL` 必為 NULL）、`created_at`
  - **`target_email`**: VARCHAR(254)，正規化 Email（SD-GLOBAL-SPEC §2.7 去頭尾空白後轉小寫，與 PRD-000 同一函式；PRD-001 BR-14），**不設 FK、不檢查帳號是否存在**；比對時以帳號**當下**的正規化 Email 為準。取代現況 `target_user_id`（FK users），既有 `BLACK` / `WHITE` 資料依 PRD-001 BR-31 遷移（舊文件的 `target_client_id`、`WHITELIST` / `BLACKLIST` 為錯誤名稱，現況 schema 為 `target_user_id`、`BLACK` / `WHITE`）
  - 規則：同範圍同 Email 黑白互斥（409）、完全相同重複（200 不新增）、每位保母上限 100 條（PRD-001 BR-15、BR-16）；現況互斥 / 重複唯一索引以 `target_user_id` 建立，隨改存 Email 重建
- **REGULAR_LIST_ENTRY**（熟客名單（保母登錄），**新**，歸 SD-IDENTITY，PRD-001 §6.3、BR-28；**表名與欄位為草案，最終由 SD-IDENTITY 定**，暫稱 `sitter_regular_list_entries`）
  - `id`: UUID、`sitter_id`: UUID (FK users)、`target_email`: VARCHAR(254)（正規化 Email，規則同 GATEKEEPER_RULE，不設 FK）、`created_at`: TIMESTAMPTZ
  - 草案約束：`(sitter_id, target_email)` 唯一（重複新增回 200，BR-23；SD-ORDER `RegularListQuery.isListed` 走此索引）；每位保母上限 100 筆，與門禁 100 條分開計（BR-25）；無方案範圍、無狀態、只有新增與刪除
  - 不屬「熟客」：熟客仍是與該保母有過 `COMPLETED` 訂單的飼主（baseline §6），兩者無關聯
  - 讀取：SD-ORDER 只經 `RegularListQuery.isListed(sitterId, ownerUserId)`（SD-ORDER §2.4.2）判斷送單免填，不直接讀表
  - 資料來源：保母自行新增；以及舊 `gatekeeper_rules.rule_type = 'NO_QUESTIONNAIRE'` 列經 PRD-001 BR-29 遷移（與熟客名單 API 同一次發布，BR-30）
- **TRUST_CIRCLE**（`trust_relationships`，既有 `V20260719_05`；**2026-12-24 起歸 SD-TRUST**，PRD-010）：現況 `requester_id` / `target_id`（皆 FK users、NOT NULL）、`status`（`PENDING` / `ACCEPTED`）、`(requester_id, target_id)` 唯一、基底欄 `version` / `is_deleted` 等（舊文件的 `sitter_a_id` / `sitter_b_id` 為錯誤名稱）。現況 `AuthService` 註銷時以 `softDeleteByPartyId` 軟刪（上線前改呼叫 SD-TRUST 掛勾，SD-TRUST §8.5 M27；既有軟刪列處理 SD-TRUST CQ-18）。PRD-010 目標（DDL 待 SD-TRUST 下一輪，SD-TRUST §2.6 P10-1）：正規化 `target_email`、受邀帳號可空（不可投遞）、五狀態 `PENDING` / `ACCEPTED` / `DECLINED` / `WITHDRAWN` / `REMOVED`、同一對保母不分方向至多一筆可投遞的 `PENDING` / `ACCEPTED`
- **REFERRAL_LOG**（`referral_logs`，既有 `V20260719_05`；**2026-12-24 起歸 SD-TRUST**，PRD-010）：現況 `referring_sitter_id`、`order_id`（FK orders，可空）、`owner_id`、`recommended_sitter_id`、`message`，每位被推薦保母一列。PRD-010 目標（DDL 待 SD-TRUST 下一輪，SD-TRUST §2.6 P10-4）：每訂單一筆轉介（BR-12）+ 被推薦保母明細，飼主取自訂單；SD-ORDER CQ-3 清空交易資料時一併清空
- **FAVORITE_SITTER**（`favorite_sitters`，既有 `V20260719_03`；**2026-12-24 起歸 SD-SUPPLY**，PRD-019 保母清單；PRD 舊稱 `client_favorite_sitters`）：現況 `id` PK、`owner_id` / `sitter_id`（FK users）、`uk_favorite_owner_sitter (owner_id, sitter_id)` 唯一、基底欄含 `is_deleted`（舊文件「複合 PK」有誤）。PRD-019 目標（DDL 待 SD-SUPPLY 下一輪，SD-SUPPLY §2.6 F-3）：每位飼主上限 50、移除為硬刪除；飼主註銷時同交易硬刪除其列（SD-SUPPLY CQ-10）；既有 `is_deleted = true` 列由遷移一律硬刪除（SD-SUPPLY CQ-11）；現況 `AuthService` 以 `softDeleteByPartyId` 連保母那方一起軟刪，上線前改為呼叫 SD-SUPPLY 掛勾（皆使用者決定 2026-12-24）
- **信用指標**（PRD-029，**歸 SD-TRUST**）：`profiles.trust_score`（§2.3 `internal_trust_score` 即此欄，實際欄名 `trust_score`，INT 預設 100；目標加下限 0 約束）與新的信用指標稽核表（append-only，表名待 SD-TRUST 下一輪，SD-TRUST §2.6 P29-3）
- **PET_EDIT_LOG**: `pet_id`, `editor_id`, `diff_summary` (JSONB).

### 2.5 照護記事與媒體庫 (PRD-021, SD-021)
- **CARE_NOTE** (照護記事本)
  - `sitter_id`: UUID (FK), `owner_id`: UUID (FK)
  - `sections`: JSONB (結構化大項與條目清單，含流水號)
  - `updated_at`: TIMESTAMPTZ
- **CARE_NOTE_TEMPLATE** (記事模板)
  - `sitter_id`: UUID (FK)
  - `name`: VARCHAR (模板名稱)
  - `sections`: JSONB (同 CARE_NOTE 結構)
  - 限制：每位保母最多 3 筆
- **CARE_MEDIA** (照護媒體庫)
  - `sitter_id`: UUID (FK), `owner_id`: UUID (FK)
  - `caption`: VARCHAR (說明文字)
  - `media_url`: VARCHAR (GCS 路徑)
  - 限制：每對保母-飼主最多 20 筆

### 2.6 行程照護日誌 (PRD-022, SD-FULFILL；DDL 以 `SD-FULFILL.md` §5.1 第 15 段為準)
- **SERVICE_REPORT**（`visit_service_reports`，照護日誌）
  - `visit_id`: UUID (FK, UNIQUE — 每個行程僅一份)
  - `status`: VARCHAR (`DRAFT` / `SUBMITTED`；逾期為時間衍生，不持久化)
  - `content`: TEXT (nullable，≤ 1000 code point)；不設標題（顯示行程名稱）
  - `submitted_at`: TIMESTAMPTZ (送出時寫入)；`created_by` / `updated_by` 由 Service 寫入保母 id（PRD-022 BR-24，不經 auditing）；`is_deleted` 已移除
  - 媒體額度與保留天數不存於此表，經 SD-ORDER `getMediaQuota`（`order_snapshots`）取得
- **REPORT_MEDIA**（`service_report_media`，日誌多媒體）
  - `report_id`: UUID (FK)、`upload_id`: UUID (FK `care_log_media_uploads`, UNIQUE)、`object_generation`（GCS generation，刪除帶前置條件）
  - `media_type`: VARCHAR (`IMAGE` / `VIDEO`)、`size_bytes`、`duration_seconds`（影片）
  - `object_key`: VARCHAR（原 `media_url`；GCS **私有**物件 `{plan_tier}/{date}/{order_id}/{upload_id}.{ext}`，`plan_tier` 取 O2 快照，讀取一律簽名網址 15 分鐘）
  - `caption`: VARCHAR (nullable，≤ 100，上傳後不可改)；`uploaded_by` 即 PRD-022 BR-24 的建立者（媒體不可修改，無 `updated_by`）；`is_purged` / `purged_at`（PRD-013）；刪除為實刪（`version`、`is_deleted` 已移除）

### 2.7 保母實名認證與停權（SD-TRUST，2026-12-10 核准；DDL 以 `SD-TRUST.md` §5 為準）
- **KYC_STANDING**（`kyc_standings`，新）：保母認證狀態，每位保母至多一列（`ux_kyc_standings_sitter`），無列 = `UNVERIFIED`
  - `sitter_id`: UUID (FK users)、`kyc_status`: `UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED` / `SUSPENDED`（PRD-017 §5）
  - `latest_record_id`: UUID (FK `kyc_records`)；停權欄 `suspend_reason`（1–300）、`suspended_at`、`suspended_by`（只在 `SUSPENDED` 時有值，CHECK 約束）
  - `account_closed_at`: TIMESTAMPTZ（帳號註銷鏡像，供 KC1 / K3；權威來源為 SD-IDENTITY 帳號狀態）
  - `version`（`@Version`）、`created_at`、`updated_at`
- **KYC_RECORD**（`kyc_records`，既有，改造）：每次提交一列；`status`: `PENDING` / `APPROVED` / `REJECTED`
  - 新增欄：`submitted_at`、`front_format` / `selfie_format`（`JPEG` / `PNG`，舊資料無法判定為 NULL）、`superseded_at`（被新提交取代時間）、`files_deleted_at`（證件實體檔已刪）
  - 唯一索引 `ux_kyc_records_open_pending`（每位保母至多 1 筆未被取代的 `PENDING`）取代 `idx_kyc_sitter_pending_unique`
  - 收縮遷移刪除 `is_deleted`、`created_by`、`updated_by`、`version`（改 `AuditedEntity`，不做軟刪除）
  - 物件鍵 `kyc/{sitterId}/{recordId}/id-card-front.{jpg|png}`、`.../selfie.{jpg|png}`（私有）
- **KYC_AUDIT_LOG**（`kyc_audit_logs`，新，append-only）：`sitter_id`、`record_id`、`action`（`KYC_SUBMITTED` / `KYC_APPROVED` / `KYC_REJECTED` / `SITTER_SUSPENDED` / `SITTER_UNSUSPENDED` / `KYC_FILES_DELETED`）、`operator_type`（`USER` / `SYSTEM`）、`operator_user_id`、`before_status` / `after_status`、`reason`、`deletion_cause`（`SUPERSEDED_EXPIRED` / `ACCOUNT_CLOSED`）、`payload` JSONB、`created_at`

### 2.8 保母公開檔案與敏感詞（SD-SUPPLY，2026-12-10 核准；DDL 以 `SD-SUPPLY.md` §5 為準）
- **SITTER_PUBLIC_PROFILE**（`sitter_public_profiles`，新）：一保母一列（`ux_spp_sitter`），無列 = `HIDDEN`、名稱未儲存
  - `sitter_id`: UUID (FK users)、`display_name`（1–20，NULL = 未儲存）、`bio`（1–1000，空白存 NULL）、`avatar_object_key`（公開 bucket `avatars/...`，不存完整網址；部分唯一索引）
  - `visibility`: `PUBLIC` / `HIDDEN`（預設 `HIDDEN`；`PUBLIC` 必須有 `display_name`）
  - `version`（`VersionedEntity`）、`created_at`、`updated_at`
- **SITTER_PROFILE_TAG**（`sitter_profile_tags`，新）：`profile_id`（FK，`ON DELETE CASCADE`）、`sort_order`（0–9，最多 10 個）、`tag`（1–10）；整組取代，去重在應用層
- **SITTER_PROFILE_SERVICE_AREA**（`sitter_profile_service_areas`，新）：`profile_id`（FK，`ON DELETE CASCADE`）、`sort_order`（0–29，最多 30 項）、`city`、`district`（內建台灣縣市行政區清單，`(profile_id, city, district)` 唯一）
- **FORBIDDEN_KEYWORD**（`forbidden_keywords`，既有，schema 不變，改歸 SD-SUPPLY）：`keyword`（VARCHAR(50) UNIQUE）、`created_by`、`created_at`；正規化重複判斷在應用層
- **FORBIDDEN_KEYWORD_AUDIT**（`forbidden_keyword_audits`，新，append-only）：`action`（`FORBIDDEN_KEYWORD_ADDED` / `FORBIDDEN_KEYWORD_DELETED`）、`keyword_id`（不設 FK，刪詞後保留）、`keyword`、`operator_user_id`（FK users）、`created_at`

### 2.9 通知（SD-NOTIFY，Approved 2026-12-12；DDL 以 `SD-NOTIFY.md` §5 為準）
- **NOTIFICATION**（`notifications`，既有，即 outbox，baseline §3.6）：每位收件者一則，只由 `NotificationService.enqueue()` 寫入
  - `user_id`（收件者，FK users）、`role_target`（收件角色 `OWNER` / `SITTER`；contract 後加 CHECK，舊值 `ALL` / `CLIENT` 由遷移回填為 `OWNER`）、`subject_user_id`（**新**，對象使用者，FK users，NULL = 平台通知；PRD-014 BR-12 / BR-13）
  - `type`（類型代碼，contract 後 NOT NULL）、`category`（`ORDER_AFFAIR` / `ACCOUNT_AUTH` / `SUBSCRIPTION_MAINTENANCE` / `SERVICE_RECORD` / `REFERRAL`）、`mandatory`、`related_order_id`（可空，不設 FK；有值時 `subject_user_id` 必填）、`title`、`content`、`link_url`（站內路徑，contract 後 NOT NULL）
  - 站內已讀：`is_read`、`read_at`（`is_read = true` 恆有 `read_at`）
  - Email 投遞：`email_status`（`PENDING` / `SENT` / `SKIPPED_PREFERENCE` / `SKIPPED_ACCOUNT_CLOSED`（新）/ `FAILED` / `SUPPRESSED_TEST`；`NOT_APPLICABLE` 於 contract 移除）、`email_attempts`（0–5）、`email_next_attempt_at`、`email_last_error`、`email_claim_token` / `email_claimed_until`（**新**，排程搶單租約）
  - `created_at`；contract 刪除 `is_deleted`、`version`、`created_by`、`updated_by`、`updated_at`（不用 `@Version`，更新一律條件式 UPDATE）；建立滿 90 天由排程物理刪除
- **NOTIFICATION_TEMPLATE**（`notification_templates`，**新**，PRD-014 BR-8）：`type`（PK）、`category`、`mandatory`（`ACCOUNT_AUTH` 必為 true）、`title_template`、`content_template`、`lifecycle`（`ACTIVE` / `TRANSITIONAL`）、`source`、`created_at`、`updated_at`；Flyway 種子資料，MVP 無後台編輯
- **NOTIFICATION_PREFERENCE**（`notification_preferences`，既有）：帳號 × 類別 × Email；`(user_id, category)` 唯一；`ACCOUNT_AUTH` 的 `enable_email` 恆為 true（CHECK）；無列 = 開啟。contract 刪除 `enable_in_app`（站內一律寫入）、`is_deleted`、`version`、`created_by`、`updated_by`

---

## 3. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2027-01-01 | 註解補充（本文件無狀態欄，隨 SD-ORDER M41 送審；無欄位變更）：§2.2 `orders.first_service_date` 註明只供期限計算與服務期間 fallback 首日；`order_items.source` 註明 BOOKING 列首末即原預約首末日 | PRD-009 BR-27、§9.1；SD-ORDER §5.1.2 |
| 2026-12-24 | §2.4 `FAVORITE_SITTER` 補移除硬刪除、既有軟刪列遷移硬刪除（SD-SUPPLY CQ-11）、`softDeleteByPartyId` 待改；`TRUST_CIRCLE` 補現況軟刪與 SD-TRUST M27 / CQ-18。無新表、無遷移 | SD 審查第 3 輪回寫；使用者決定 2026-12-24 |
| 2026-12-24 | 歸屬同步（本文件無狀態欄，為各 SD 的彙整）：§2.4 `TRUST_CIRCLE`（`trust_relationships`）、新增 `REFERRAL_LOG`（`referral_logs`）歸 SD-TRUST（PRD-010），`FAVORITE_SITTER`（`favorite_sitters`）歸 SD-SUPPLY（PRD-019），更正現況欄位名稱（`sitter_a_id` / `sitter_b_id`、「複合 PK」為錯誤），並登記 PRD 目標與待設計出處；新增「信用指標」項，§2.3 `trust_score` 註明歸 SD-TRUST（PRD-029）；§1 關聯圖加 `REFERRAL_LOG`。無新表、無遷移 | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫；使用者決定 2026-12-24 |
| 2026-12-20 | 核准後修訂（本文件無狀態欄，為各 SD 的彙整、隨各 SD 核准，不單獨核准；本次修改已隨 SD-ORDER 核准（使用者 2026-12-20），規則為使用者 2026-12-20 決定）：§1 關聯圖加 `REGULAR_LIST_ENTRY` 與兩條以 Email 比對（無 FK）的關係；§2.2 `questionnaire_exempt_reason` 加 `SITTER_LISTED` 與優先序；§2.4 `GATEKEEPER_RULE` 改以正規化 Email `target_email` 識別、`rule_type` 更正為 `BLACK` / `WHITE`（原誤寫 `target_client_id`、`WHITELIST` / `BLACKLIST`），`NO_QUESTIONNAIRE` 由 BR-29 遷移；新增熟客名單（保母登錄）實體草案（歸 SD-IDENTITY，最終欄位由 SD-IDENTITY 定） | PRD-001 §9.3 X-5（BR-14、BR-28、BR-29、BR-31）；PRD-001 / PRD-005 / PRD-006 與 baseline 2026-12-19 同批核准 |
| 2026-12-15 | §2.9 移除 Draft 註記（SD-NOTIFY 已於 2026-12-12 核准） | SD-NOTIFY §13.9 |
| 2026-12-12 | §2.3 SD-TRUST / SD-SUPPLY contract 版號改為 `V20261212_40` / `V20261212_30`（依 SD-NOTIFY CQ-4，使用者 2026-12-12 決定）；依 SD-NOTIFY（Draft）同步：§1 關聯圖加 `NOTIFICATION`、`NOTIFICATION_TEMPLATE`、`NOTIFICATION_PREFERENCE`；新增 §2.9（`notifications` 新欄 `subject_user_id`、搶單租約、`SKIPPED_ACCOUNT_CLOSED`；新表 `notification_templates`；偏好只剩 Email）。SD-NOTIFY 核准前為草案 | SD-NOTIFY 撰寫（PRD-014 Approved 2026-12-12） |
| 2026-12-10 | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10：§1 關聯圖加 KYC 與公開檔案實體；§2.3 移除 `SITTER.kyc_status`（舊值含 `PENDING`）、`tags` / `service_areas` JSONB 敘述，註明 `profiles.kyc_status`、`profiles.is_open` 由 SD-TRUST 收縮遷移刪除，`profiles` 公開檔案過渡欄位與舊表待 SD-SUPPLY 收縮遷移刪除；新增 §2.7 `kyc_standings`、`kyc_records` 新欄位、`kyc_audit_logs`；新增 §2.8 `sitter_public_profiles`、`sitter_profile_tags`、`sitter_profile_service_areas`、`forbidden_keywords`、`forbidden_keyword_audits` | 使用者同意之核准後修訂（狀態維持 Approved），依 SD-TRUST / SD-SUPPLY 核准 2026-12-10（SD-TRUST §14 SD-ERD 列、SD-SUPPLY R-6） |
