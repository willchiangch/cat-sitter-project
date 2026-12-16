-- ============================================================
-- SD-NOTIFY §5.1 expand（第一次發布）：通知範本表 + 種子（§7.3，59 列）、notifications 對象使用者 / 搶單租約 / 新投遞狀態、
-- 回填 R1–R3（§5.1.1）、偏好轉換 P1–P3（§5.1.2）。
-- 相容前一版程式（滾動部署時舊 revision 仍在接流量）：只新增表 / 欄位 / 索引、放寬 CHECK；不刪欄、不加會擋舊程式寫入的約束。
-- contract 見 db/pending/V20261212_20__notify_contract.sql.next（第二次發布）。
-- ============================================================
SET lock_timeout = '10s';

-- 1. 通知範本（BR-8）
CREATE TABLE notification_templates (
    type              VARCHAR(48)  PRIMARY KEY,
    category          VARCHAR(32)  NOT NULL,
    mandatory         BOOLEAN      NOT NULL,
    title_template    VARCHAR(300) NOT NULL,
    content_template  TEXT         NOT NULL,
    lifecycle         VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    source            VARCHAR(200) NOT NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ck_ntpl_category CHECK (category IN
        ('ORDER_AFFAIR','ACCOUNT_AUTH','SUBSCRIPTION_MAINTENANCE','SERVICE_RECORD','REFERRAL')),
    CONSTRAINT ck_ntpl_lifecycle CHECK (lifecycle IN ('ACTIVE','TRANSITIONAL')),
    CONSTRAINT ck_ntpl_account_auth_mandatory CHECK (category <> 'ACCOUNT_AUTH' OR mandatory)
);

-- 2. notifications：對象使用者、搶單租約、新投遞狀態
ALTER TABLE notifications
    ADD COLUMN subject_user_id     UUID REFERENCES users(id),
    ADD COLUMN email_claim_token   UUID,
    ADD COLUMN email_claimed_until TIMESTAMPTZ;
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_email_status;
ALTER TABLE notifications
    ADD CONSTRAINT ck_notifications_email_status CHECK (email_status IN
        ('PENDING','SENT','SKIPPED_PREFERENCE','SKIPPED_ACCOUNT_CLOSED','FAILED','NOT_APPLICABLE','SUPPRESSED_TEST')),
    ADD CONSTRAINT ck_notifications_claim CHECK ((email_claim_token IS NULL) = (email_claimed_until IS NULL));

CREATE INDEX ix_notifications_recipient_subject
    ON notifications (user_id, role_target, subject_user_id, created_at DESC, id DESC);
CREATE INDEX ix_notifications_subject ON notifications (subject_user_id) WHERE subject_user_id IS NOT NULL;
DROP INDEX ix_notifications_email_dispatch;
CREATE INDEX ix_notifications_email_dispatch
    ON notifications (email_next_attempt_at NULLS FIRST, created_at, id) WHERE email_status = 'PENDING';

-- 3. 回填（§5.1.1；contract 第一段再執行一次）
-- R1：舊 ReferralService 的 CLIENT、舊 sendNotification 的 ALL（收件者皆飼主）→ OWNER
UPDATE notifications SET role_target = 'OWNER' WHERE role_target IN ('CLIENT', 'ALL');

-- R2：訂單類對象 = 訂單另一方（以收件者判定；只填 NULL，不覆蓋新程式寫入的值）
UPDATE notifications n
   SET subject_user_id = CASE WHEN n.user_id = o.owner_id THEN o.sitter_id ELSE o.owner_id END
  FROM orders o
 WHERE o.id = n.related_order_id
   AND n.related_order_id IS NOT NULL
   AND n.subject_user_id IS NULL
   AND (n.user_id = o.owner_id OR n.user_id = o.sitter_id)
   AND o.owner_id <> o.sitter_id;

-- R3：N-40 SITTER_SUSPENDED_OWNER 對象 = 該保母（SD-TRUST 稽核 payload.notificationIds）
UPDATE notifications n
   SET subject_user_id = k.sitter_id
  FROM kyc_audit_logs k
 WHERE n.type = 'SITTER_SUSPENDED_OWNER'
   AND n.subject_user_id IS NULL
   AND k.sitter_id <> n.user_id
   AND k.payload -> 'notificationIds' @> to_jsonb(n.id::text);

-- 4. 偏好轉換（§5.1.2，BR-26）
-- P1：刪除軟刪列
DELETE FROM notification_preferences WHERE is_deleted;
-- P2：隱藏 3 類 Email 重設為開啟
UPDATE notification_preferences SET enable_email = true, updated_at = now()
 WHERE category IN ('SUBSCRIPTION_MAINTENANCE', 'SERVICE_RECORD', 'REFERRAL') AND NOT enable_email;
-- P3：ACCOUNT_AUTH 強制開啟（既有 chk_pref_account_auth_locked 已保證，防禦）
UPDATE notification_preferences SET enable_email = true, updated_at = now()
 WHERE category = 'ACCOUNT_AUTH' AND NOT enable_email;

-- 5. 範本種子（§7.3；59 列 = 40 + 4 + 5 + 2 + 8）
-- 第 1 組：SD-ORDER（40 列，ORDER_AFFAIR）
INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) VALUES
('NEW_BOOKING_REQUEST', 'ORDER_AFFAIR', false, '新預約申請',
 '您收到{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的新預約申請', 'ACTIVE', 'N-01 SD-ORDER；標題字面 PRD-005 BR-16，內容擬'),
('QUOTE_SENT', 'ORDER_AFFAIR', false, '保母已報價',
 '保母已報價 {{totalAmount}}，請於 {{dueAt}} 前完成付款', 'ACTIVE', 'N-02 SD-ORDER；字面 PRD-006 BR-11'),
('QUOTE_SENT_WITH_PAYMENT_REMINDER', 'ORDER_AFFAIR', true, '保母已報價（付款提醒）',
 '保母已報價 {{totalAmount}}，請於 {{dueAt}} 前完成付款；付款期限將至，逾期訂單將自動取消', 'ACTIVE', 'N-03 SD-ORDER；前半字面、後半擬（PRD-006 AC-2.5）'),
('BOOKING_DECLINED', 'ORDER_AFFAIR', false, '預約已婉拒',
 '預約已婉拒{{#reason}}，原因：{{reason}}{{/reason}}', 'ACTIVE', 'N-04 SD-ORDER；字面 PRD-027 BR-2'),
('BOOKING_DECLINED_SELF', 'ORDER_AFFAIR', false,
 '您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約',
 '您已婉拒{{#ownerName}} {{ownerName}} {{/ownerName}}{{^ownerName}}飼主{{/ownerName}}的預約', 'ACTIVE', 'N-04 SD-ORDER；字面 PRD-027 BR-2'),
('BOOKING_WITHDRAWN', 'ORDER_AFFAIR', false, '飼主已撤回預約',
 '飼主已撤回預約（{{firstServiceDate}}）{{#reason}}，原因：{{reason}}{{/reason}}', 'ACTIVE', 'N-05 SD-ORDER；字面 PRD-026 BR-6'),
('BOOKING_WITHDRAWN_SELF', 'ORDER_AFFAIR', false, '您已撤回預約', '您已撤回預約', 'ACTIVE', 'N-05 SD-ORDER；字面 PRD-026 BR-6'),
('REVIEW_EXPIRED_OWNER', 'ORDER_AFFAIR', false, '預約已自動取消', '保母未於期限內回覆，預約已自動取消', 'ACTIVE', 'N-06 SD-ORDER C1；字面 PRD-027 BR-2'),
('REVIEW_EXPIRED_SITTER', 'ORDER_AFFAIR', false, '預約已逾期', '預約已逾期自動取消', 'ACTIVE', 'N-06 SD-ORDER C1；字面 PRD-027 BR-2'),
('SITTER_CANCELLED', 'ORDER_AFFAIR', false, '保母已取消訂單',
 '保母已取消訂單{{#reason}}，原因：{{reason}}{{/reason}}', 'ACTIVE', 'N-07 SD-ORDER；字面 PRD-027 BR-2'),
('SITTER_CANCELLED_SELF', 'ORDER_AFFAIR', false, '您已取消訂單', '您已取消訂單', 'ACTIVE', 'N-07 SD-ORDER；字面 PRD-027 BR-2'),
('PAYMENT_PROOF_SUBMITTED', 'ORDER_AFFAIR', false, '收到{{proofLabel}}憑證',
 '已收到 {{amount}} 的{{proofLabel}}憑證，請前往核對', 'ACTIVE', 'N-08 SD-ORDER P1；擬（PRD-007 §9）'),
('ORDER_ACTIVATED', 'ORDER_AFFAIR', false, '訂單啟動成功', '訂單啟動成功', 'ACTIVE', 'N-09 SD-ORDER P2；字面 PRD-007 BR-9'),
('SUPPLEMENT_VERIFIED', 'ORDER_AFFAIR', false, '補款已確認', '補款已確認，變更已生效', 'ACTIVE', 'N-23 SD-ORDER T7；字面 PRD-023 §4.3'),
('REFUND_VERIFIED', 'ORDER_AFFAIR', false, '退款已確認', '退款已確認，變更已完成', 'ACTIVE', 'N-25 SD-ORDER T10；字面 PRD-023 §4.4'),
('PAYMENT_REJECTED', 'ORDER_AFFAIR', true, '{{proofLabel}}憑證被駁回',
 '{{proofLabel}}憑證被駁回，原因：{{reason}}，請重新上傳', 'ACTIVE', 'N-10 SD-ORDER P3；擬（PRD-007 §4.2、PRD-014 AC-3.4）'),
('PAYMENT_REMINDER', 'ORDER_AFFAIR', true, '付款提醒',
 '請於 {{dueAt}} 前完成付款 {{amount}}，逾期訂單將自動取消', 'ACTIVE', 'N-11 SD-ORDER C2；擬（PRD-007 BR-13）'),
('PAYMENT_EXPIRED', 'ORDER_AFFAIR', true, '付款逾期，訂單已取消',
 '付款期限 {{dueAt}} 已過且未完成付款，訂單已自動取消', 'ACTIVE', 'N-12 SD-ORDER C3；擬（PRD-007 BR-26）'),
('PAYMENT_ESCALATED', 'ORDER_AFFAIR', false, '付款待平台協助核對',
 '付款憑證逾時未核對，已轉交平台協助處理', 'ACTIVE', 'N-13 SD-ORDER C4；擬（PRD-007 BR-15）'),
('PAYMENT_VOIDED_BY_ADMIN', 'ORDER_AFFAIR', true, '付款已作廢',
 '平台已作廢此筆付款，款項請由雙方自行處理', 'ACTIVE', 'N-14 SD-ORDER E16；字面 PRD-007 §4.4'),
('MODIFICATION_REQUESTED', 'ORDER_AFFAIR', false, '飼主提出訂單變更', '飼主提出訂單變更', 'ACTIVE', 'N-15 SD-ORDER T1；字面 PRD-016 AC-1.1'),
('MODIFICATION_PROPOSED', 'ORDER_AFFAIR', false, '保母提出訂單變更',
 '保母提出訂單變更並附上報價，請前往查看並回覆', 'ACTIVE', 'N-16 SD-ORDER T2；擬（PRD-016 §4.2）'),
('MODIFICATION_QUOTED', 'ORDER_AFFAIR', false, '保母已回覆變更報價', '保母已回覆變更報價', 'ACTIVE', 'N-17 SD-ORDER T3；字面 PRD-016 AC-2.1'),
('MODIFICATION_REJECTED_BY_SITTER', 'ORDER_AFFAIR', false, '保母已拒絕變更',
 '保母已拒絕變更，原因：{{reason}}', 'ACTIVE', 'N-18 SD-ORDER T4；字面 PRD-016 §4.3'),
('MODIFICATION_REJECTED_BY_OWNER', 'ORDER_AFFAIR', false, '飼主已拒絕變更', '飼主已拒絕變更', 'ACTIVE', 'N-22 SD-ORDER；字面 PRD-023 AC-1.6'),
('MODIFICATION_WITHDRAWN', 'ORDER_AFFAIR', false, '變更已撤回',
 '{{initiatorLabel}}已撤回變更請求', 'ACTIVE', 'N-19 SD-ORDER T5；飼主字面 PRD-016 AC-3.1，保母擬'),
('MODIFICATION_EXPIRED', 'ORDER_AFFAIR', false, '變更請求已逾期', '變更請求已逾期', 'ACTIVE', 'N-20 SD-ORDER C5；字面 PRD-016 AC-3.3'),
('MODIFICATION_SETTLED', 'ORDER_AFFAIR', false, '變更已生效', '變更已生效', 'ACTIVE', 'N-21 SD-ORDER E23；字面 PRD-023 AC-1.1'),
('MODIFICATION_ACCEPTED_SUPPLEMENT', 'ORDER_AFFAIR', false, '飼主已同意變更',
 '飼主已同意變更，待飼主於 {{dueAt}} 前補款 {{amount}}', 'ACTIVE', 'N-21 SD-ORDER E23；擬（PRD-023 §4.1 SITTER 側）'),
('SUPPLEMENT_REQUIRED', 'ORDER_AFFAIR', false, '請完成補款',
 '請於 {{dueAt}} 前完成補款 {{amount}}', 'ACTIVE', 'N-21 SD-ORDER E23；字面 PRD-023 BR-20'),
('REFUND_REQUIRED', 'ORDER_AFFAIR', false, '請退款',
 '請退還 {{amount}} 並上傳退款憑證', 'ACTIVE', 'N-21 SD-ORDER E23；字面 PRD-023 AC-1.3'),
('SUPPLEMENT_EXPIRED', 'ORDER_AFFAIR', false, '補款逾期', '補款逾期，新增行程未生效', 'ACTIVE', 'N-24 SD-ORDER C6；字面 PRD-023 §4.3'),
('SYSTEM_REFUND_REQUIRED', 'ORDER_AFFAIR', false, '請退款', '請退還 {{amount}}', 'ACTIVE', 'N-24 SD-ORDER C6；字面 PRD-023 §4.3'),
('ORDER_CANCELLED_BY_MODIFICATION', 'ORDER_AFFAIR', false, '訂單已取消', '訂單已取消', 'ACTIVE', 'N-26 SD-ORDER O10；字面 PRD-023 §4.5'),
('PAYMENT_DISPUTE_OPENED', 'ORDER_AFFAIR', false, '訂單已進入爭議處理', '訂單已進入爭議處理', 'ACTIVE', 'N-27 SD-ORDER O14；字面 PRD-024 §4.1'),
('SERVICE_DISPUTE_OPENED', 'ORDER_AFFAIR', false, '訂單進入爭議處理',
 '飼主回報服務問題，訂單進入爭議處理', 'ACTIVE', 'N-34 SD-ORDER E26；字面 PRD-009 BR-20'),
('ORDER_MEDIATED', 'ORDER_AFFAIR', false, '平台已完成調解', '平台已完成此訂單的調解', 'TRANSITIONAL', 'N-47 SD-ORDER E29；擬（PRD-020 未核准）'),
('SUPPLEMENT_VOIDED_BY_ADMIN', 'ORDER_AFFAIR', true, '補款已由平台作廢',
 '此筆補款由雙方自行處理', 'ACTIVE', 'N-28 SD-ORDER E29；內容字面 PRD-024 BR-15，標題擬'),
('ORDER_COMPLETED_BY_OWNER', 'ORDER_AFFAIR', false, '飼主已確認結案', '飼主已確認結案', 'ACTIVE', 'N-32 SD-ORDER E25；字面 PRD-009 BR-20'),
('ORDER_AUTO_COMPLETED', 'ORDER_AFFAIR', false, '訂單已自動結案', '訂單已自動結案', 'ACTIVE', 'N-33 SD-ORDER C8；字面 PRD-009 BR-20');

-- 第 2 組：SD-FULFILL（4 列，ORDER_AFFAIR；清單區段以 E'' 寫入真正的換行字元）
INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) VALUES
('VISIT_CLOSED_BY_SYSTEM_SITTER', 'ORDER_AFFAIR', false, '行程已由系統關閉',
 E'{{#visits}}{{serviceDate}} {{name}} 未於期限內開始，已由系統關閉\n{{/visits}}', 'ACTIVE', 'N-29 SD-FULFILL closeZombieVisits；字面 PRD-008 4.3'),
('VISIT_CLOSED_BY_SYSTEM_OWNER', 'ORDER_AFFAIR', false, '行程已由系統關閉',
 E'{{#visits}}保母未於期限內開始 {{serviceDate}} {{name}}，系統已關閉此行程\n{{/visits}}', 'ACTIVE', 'N-29 SD-FULFILL closeZombieVisits；字面 PRD-008 4.3'),
('VISIT_AUTO_COMPLETED', 'ORDER_AFFAIR', false, '行程已自動結束',
 '{{serviceDate}} {{name}} 開始後超過 24 小時未結束，系統已自動結束。請於 {{careLogDeadlineAt}} 前送出照護日誌', 'ACTIVE', 'N-30 SD-FULFILL FC1；字面 PRD-008 §4.4'),
('CARE_LOG_SUBMITTED', 'ORDER_AFFAIR', false, '照護日誌已回報',
 '{{serviceDate}} {{name}} 的照護日誌已由保母回報，快來看看毛孩的近況吧！', 'ACTIVE', 'N-31 SD-FULFILL F15；字面 PRD-022 BR-17');

-- 第 3 組：SD-TRUST（5 列）
INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) VALUES
('KYC_APPROVED', 'ACCOUNT_AUTH', true, '實名認證已通過', '實名認證已通過', 'ACTIVE', 'N-37 SD-TRUST K5 §7.2'),
('KYC_REJECTED', 'ACCOUNT_AUTH', true, '實名認證未通過', '實名認證未通過：{{rejectReason}}', 'ACTIVE', 'N-38 SD-TRUST K6 §7.2'),
('SITTER_SUSPENDED', 'ACCOUNT_AUTH', true, '帳號已暫停接受新預約', '帳號已暫停接受新預約：{{suspendReason}}', 'ACTIVE', 'N-39 SD-TRUST K7 §7.2'),
('SITTER_SUSPENDED_OWNER', 'ORDER_AFFAIR', false, '保母暫停接受新預約',
 '{{#sitterName}}保母 {{sitterName}}{{/sitterName}}{{^sitterName}}您預約的保母{{/sitterName}} 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價',
 'ACTIVE', 'N-40 SD-TRUST K7 §7.2（SD-TRUST CQ-4）'),
('SITTER_UNSUSPENDED', 'ACCOUNT_AUTH', true, '已恢復接受新預約', '已恢復接受新預約', 'ACTIVE', 'N-41 SD-TRUST K8 §7.2');

-- 第 4 組：SD-SUPPLY（2 列，ACCOUNT_AUTH，代碼為建議值）
INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) VALUES
('PAYOUT_ACCOUNT_SET', 'ACCOUNT_AUTH', true, '收款帳號已設定', '收款帳號已設定：{{after}}', 'ACTIVE', 'N-35 SD-SUPPLY（PRD-025 增補時）；標題字面 PRD-025 BR-8 / BR-11，內容擬'),
('PAYOUT_ACCOUNT_CHANGED', 'ACCOUNT_AUTH', true, '收款帳號已變更',
 '收款帳號已變更（{{changedFields}}）：{{before}} → {{after}}', 'ACTIVE', 'N-36 SD-SUPPLY（PRD-025 增補時）；標題字面 PRD-025 BR-8，內容擬');

-- 第 5 組：過渡（TRANSITIONAL、皆非 mandatory；所屬 PRD 未核准，文案沿用現況，CQ-5）
INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) VALUES
('CARE_NOTE_UPDATED', 'SERVICE_RECORD', false, '記事本已更新', '記事本已更新', 'TRANSITIONAL', 'CareNoteService（PRD-021 未核准，CQ-5）'),
('CARE_MEDIA_UPLOADED', 'SERVICE_RECORD', false, '媒體庫有新上傳內容', '媒體庫有新上傳內容', 'TRANSITIONAL', 'CareMediaService.uploadMedia（CQ-5）'),
('CARE_MEDIA_REMOVED', 'SERVICE_RECORD', false, '保母已移除部分媒體', '保母已移除部分媒體', 'TRANSITIONAL', 'CareMediaService.deleteMedia（CQ-5）'),
('MEDIA_EXPIRY_WARNING', 'SERVICE_RECORD', false, '照護影像即將過期提醒',
 '您的服務報告內含照片 / 影片將於 {{expiryDate}} 自動移除，請儘速下載備份。', 'TRANSITIONAL', 'N-46 MediaExpiryWarningBatchProcessor（PRD-013 未核准，CQ-5）'),
('TRUST_CIRCLE_INVITED', 'REFERRAL', false, '信任圈邀請',
 '{{#requesterName}}{{requesterName}} {{/requesterName}}{{^requesterName}}保母{{/requesterName}}邀請您加入信任圈', 'TRANSITIONAL', 'TrustCircleService.sendTrustRequest（PRD-010 未核准，CQ-5）'),
('TRUST_CIRCLE_ACCEPTED', 'REFERRAL', false, '信任圈邀請已同意',
 '{{#targetName}}{{targetName}} {{/targetName}}{{^targetName}}保母{{/targetName}}同意加入您的信任圈', 'TRANSITIONAL', 'TrustCircleService.respondToTrustRequest（PRD-010 未核准，CQ-5）'),
('REFERRAL_RECOMMENDED', 'REFERRAL', false, '保母推薦',
 '{{#referrerName}}{{referrerName}} {{/referrerName}}{{^referrerName}}保母{{/referrerName}}推薦保母{{#recommendedName}} {{recommendedName}}{{/recommendedName}}{{#message}}：{{message}}{{/message}}',
 'TRANSITIONAL', 'N-44 ReferralService.createReferral（PRD-010 未核准，CQ-5）'),
('REFERRAL_RECEIVED', 'REFERRAL', false, '收到轉介',
 '{{#referrerName}}{{referrerName}} {{/referrerName}}{{^referrerName}}保母{{/referrerName}}將飼主{{#ownerName}} {{ownerName}} {{/ownerName}}轉介給您',
 'TRANSITIONAL', 'N-44 ReferralService.createReferral（PRD-010 未核准，CQ-5）');
