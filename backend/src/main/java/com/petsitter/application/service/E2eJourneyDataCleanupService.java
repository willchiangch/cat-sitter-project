package com.petsitter.application.service;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.Query;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.UUID;

/**
 * 硬刪除 frontend/e2e/journeys/ 真後端 journey 測試在正式站產生的假資料。
 * 只認 email 網域 @e2e-journey.test（見 E2eTestSetupService），
 * 不影響其他任何真實使用者或既有種子測試帳號（sitter@test.com/owner@test.com，
 * 那批由既有的 TestDataCleanupService 處理，兩者職責分開）。
 *
 * 因為這批資料本來就是假的、彼此之間也沒有真實業務關聯，這裡用真的 hard DELETE
 * （不像既有 TestDataCleanupService 只 soft-delete），並在刪除 DB 紀錄前，
 * 先把對應的 GCS 媒體物件（KYC 證件照、寵物頭像、日誌照片）一併清掉，避免正式
 * bucket 累積測試垃圾。刪除順序依照現有 FK 依賴關係手動排序（多數 FK 未設定
 * ON DELETE CASCADE），若之後新增的 journey 會碰到這裡未涵蓋的資料表，需要照樣
 * 補一段刪除。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class E2eJourneyDataCleanupService {

    private static final String EMAIL_PATTERN = "%@e2e-journey.test";
    // journey-manual-* 是給人工手動測試用、寫在 README 裡的長效帳號（見 provision-account
    // 的用法），跟自動化測試用完即丟的 journey-{scenario}-{role}-{timestamp}-{random} 帳號
    // 共用同一個網域，過去沒有排除，導致每次 CI 跑完自動清理，人工測試帳號也一起被砍掉，
    // README 上的帳密隔天就登不進去。
    private static final String MANUAL_ACCOUNT_PATTERN = "journey-manual-%@e2e-journey.test";

    @PersistenceContext
    private EntityManager entityManager;

    private final MediaStorageService mediaStorageService;
    private final org.springframework.transaction.PlatformTransactionManager transactionManager;
    private final com.petsitter.application.service.trust.KycTestSupport kycTestSupport;
    private final com.petsitter.application.service.supply.PublicProfileTestSupport publicProfileTestSupport;
    private final com.petsitter.application.service.notify.NotificationTestSupport notificationTestSupport;

    /**
     * SD-ORDER §10.4 三段：(1) 唯讀收集 GCS 物件鍵 → (2) 單一 DB 交易依 FK 順序硬刪除 → (3) commit 後在交易外逐一刪物件
     * （失敗只記 log）。
     */
    public int cleanup() {
        org.springframework.transaction.support.TransactionTemplate tx =
                new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        List<UUID> found = tx.execute(s -> findTestUserIds());
        if (found == null || found.isEmpty()) {
            log.info("[E2eJourneyDataCleanupService] No @e2e-journey.test accounts found, nothing to clean up");
            return 0;
        }
        // SD-TRUST §6.4：被非測試保母 kyc_audit_logs 以 operator 引用的測試帳號跳過刪除（append-only 不改寫），其他帳號照常清除
        java.util.Set<UUID> retained = kycTestSupport.retainedByForeignAudit(new java.util.HashSet<>(found));
        List<UUID> userIds = found.stream().filter(id -> !retained.contains(id)).toList();
        if (userIds.isEmpty()) {
            return 0;
        }
        java.util.Set<UUID> idSet = new java.util.LinkedHashSet<>(userIds);
        List<String> objectKeys = tx.execute(s -> collectObjectKeys(userIds));
        List<String> kycKeys = new java.util.ArrayList<>();
        Integer deleted = tx.execute(s -> deleteRows(userIds, idSet, kycKeys));
        objectKeys.stream().filter(java.util.Objects::nonNull).distinct().forEach(this::deleteMediaSafely);
        // (3) commit 後交易外：KYC 物件（含 kyc/{sitterId}/ 前綴孤兒）、公開 bucket avatars/{sitterId}/ 整個前綴
        kycTestSupport.deleteObjects(kycKeys, idSet);
        publicProfileTestSupport.deleteAvatarPrefixes(idSet);
        return deleted == null ? 0 : deleted;
    }

    private int deleteRows(List<UUID> userIds, java.util.Set<UUID> idSet, List<String> kycKeys) {

        // SD-ORDER §10.4 Cleanup：依 FK 順序硬刪除訂單聚合與行程 / 日誌（必須在 service_plans、pets 之前）
        String orders = "(SELECT id FROM orders WHERE owner_id IN (:ids) OR sitter_id IN (:ids))";
        String payments = "(SELECT id FROM payments WHERE order_id IN " + orders + ")";
        String visits = "(SELECT id FROM visits WHERE order_id IN " + orders + ")";
        nativeDelete("DELETE FROM payment_submissions WHERE payment_id IN " + payments, userIds);
        nativeDelete("DELETE FROM admin_tasks WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM payments WHERE source_payment_id IS NOT NULL AND order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM payments WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM service_report_media WHERE report_id IN (SELECT id FROM visit_service_reports "
                + "WHERE visit_id IN " + visits + ")", userIds);
        nativeDelete("DELETE FROM care_log_media_uploads WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM visit_service_reports WHERE visit_id IN " + visits, userIds);
        nativeDelete("DELETE FROM visit_checklist_items WHERE visit_id IN " + visits, userIds);
        nativeDelete("DELETE FROM visits WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM order_item_pets WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id IN "
                + orders + ")", userIds);
        nativeDelete("DELETE FROM order_items WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM modification_requests WHERE initiated_by = 'SYSTEM' AND order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM modification_requests WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM order_answers WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM order_plan_snapshots WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM order_snapshots WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM order_logs WHERE order_id IN " + orders, userIds);
        // 訂單通知可能寄給非測試帳號（例：ADMIN 升級待辦）；related_order_id 不設 FK，須在 orders 刪除前以訂單範圍清
        nativeDelete("DELETE FROM notifications WHERE related_order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM referral_logs WHERE order_id IN " + orders, userIds);
        nativeDelete("DELETE FROM orders WHERE owner_id IN (:ids) OR sitter_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM idempotency_records WHERE user_id IN (:ids)", userIds);

        nativeDelete("DELETE FROM referral_logs WHERE referring_sitter_id IN (:ids) OR owner_id IN (:ids) OR recommended_sitter_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM favorite_sitters WHERE owner_id IN (:ids) OR sitter_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM trust_relationships WHERE requester_id IN (:ids) OR target_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM sitter_questions WHERE sitter_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM gatekeeper_rules WHERE sitter_id IN (:ids) OR target_user_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM service_plans WHERE sitter_id IN (:ids)", userIds);
        // pet_edit_logs.editor_id 參照 users 且無 ON DELETE：測試帳號編輯過的紀錄要先清，否則刪 users 失敗
        nativeDelete("DELETE FROM pet_edit_logs WHERE editor_id IN (:ids) OR pet_id IN (SELECT id FROM pets WHERE owner_id IN (:ids))", userIds);
        nativeDelete("DELETE FROM pets WHERE owner_id IN (:ids)", userIds);
        // 照護記事 / 媒體庫（SD-CARE 未重建，過渡 SQL）：FK 為 ON DELETE CASCADE，明列以免依賴隱含行為；物件鍵已於 (1) 收集
        nativeDelete("DELETE FROM care_media WHERE sitter_id IN (:ids) OR owner_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM care_notes WHERE sitter_id IN (:ids) OR owner_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM care_note_templates WHERE sitter_id IN (:ids)", userIds);
        // care_logs.user_id 為 ON DELETE SET NULL：不手動刪會留下 user_id = NULL 的殘列
        nativeDelete("DELETE FROM care_logs WHERE user_id IN (:ids)", userIds);
        // 舊冪等表（KYC、照護記事 / 媒體仍使用）無 FK
        nativeDelete("DELETE FROM idempotency_keys WHERE user_id IN (:ids)", userIds);
        // SD-NOTIFY §6.6 / §13.6 M-9：收件者或對象（subject_user_id FK users）為測試帳號的通知與偏好
        entityManager.flush();
        notificationTestSupport.purgeForUsers(idSet);
        // SD-TRUST §6.4 / SD-SUPPLY §10.2：KYC 與公開檔案 / 敏感詞（皆 FK 到 users），必須在刪 profiles / users 之前
        entityManager.flush();
        kycKeys.addAll(kycTestSupport.purgeForUsers(idSet));
        publicProfileTestSupport.cleanup(idSet, idSet);
        nativeDelete("DELETE FROM profiles WHERE user_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM log_user_action WHERE operator_id IN (:ids) OR target_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM subscriptions WHERE sitter_id IN (:ids)", userIds);
        // 帳號附屬（SD-IDENTITY 未重建，過渡 SQL）：password_reset_tokens / webauthn_* 參照 users 且無 ON DELETE，
        // 測試帳號走過忘記密碼或生物辨識流程時不先刪會讓整批 cleanup 因 FK 失敗
        nativeDelete("DELETE FROM password_reset_tokens WHERE user_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM webauthn_challenges WHERE user_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM webauthn_credentials WHERE user_id IN (:ids)", userIds);
        nativeDelete("DELETE FROM refresh_tokens WHERE user_id IN (:ids)", userIds);
        int deletedUsers = nativeDelete("DELETE FROM users WHERE id IN (:ids)", userIds);
        // 未完成註冊的 OTP 以 email 為鍵（無 users 列），同樣排除人工測試帳號
        entityManager.createNativeQuery("DELETE FROM registration_otps WHERE email LIKE :pattern AND email NOT LIKE :manualPattern")
                .setParameter("pattern", EMAIL_PATTERN)
                .setParameter("manualPattern", MANUAL_ACCOUNT_PATTERN)
                .executeUpdate();

        log.info("[E2eJourneyDataCleanupService] Deleted {} @e2e-journey.test accounts and their data", deletedUsers);
        return deletedUsers;
    }

    private List<UUID> findTestUserIds() {
        List<?> rows = entityManager.createNativeQuery(
                        "SELECT id FROM users WHERE email LIKE :pattern AND email NOT LIKE :manualPattern")
                .setParameter("pattern", EMAIL_PATTERN)
                .setParameter("manualPattern", MANUAL_ACCOUNT_PATTERN)
                .getResultList();
        return rows.stream().map(row -> UUID.fromString(row.toString())).toList();
    }

    /** 第 (1) 段：唯讀收集要刪的物件鍵（毛孩頭像、照護媒體庫、付款憑證、日誌上傳槽位、日誌媒體；KYC / 保母頭像由各模組 test support 處理）。 */
    private List<String> collectObjectKeys(List<UUID> userIds) {
        List<String> keys = new java.util.ArrayList<>();
        selectStrings("SELECT photo_url FROM pets WHERE owner_id IN (:ids) AND photo_url IS NOT NULL", userIds)
                .forEach(keys::add);
        selectStrings("SELECT media_url FROM care_media WHERE sitter_id IN (:ids) OR owner_id IN (:ids)", userIds)
                .forEach(keys::add);
        selectStrings("SELECT proof_object_key FROM payment_submissions ps JOIN payments p ON p.id = ps.payment_id "
                + "JOIN orders o ON o.id = p.order_id WHERE o.owner_id IN (:ids) OR o.sitter_id IN (:ids)", userIds)
                .forEach(keys::add);
        selectStrings("SELECT u.object_key FROM care_log_media_uploads u JOIN orders o ON o.id = u.order_id "
                + "WHERE o.owner_id IN (:ids) OR o.sitter_id IN (:ids)", userIds)
                .forEach(keys::add);
        selectStrings("SELECT srm.object_key FROM service_report_media srm "
                + "JOIN visit_service_reports vsr ON srm.report_id = vsr.id "
                + "JOIN visits v ON vsr.visit_id = v.id "
                + "JOIN orders o ON v.order_id = o.id "
                + "WHERE o.owner_id IN (:ids) OR o.sitter_id IN (:ids)", userIds)
                .forEach(keys::add);
        return keys;
    }

    private void deleteMediaSafely(String mediaUrlOrKey) {
        try {
            mediaStorageService.deleteMedia(mediaUrlOrKey);
        } catch (Exception e) {
            log.warn("[E2eJourneyDataCleanupService] Failed to delete GCS object: {}", mediaUrlOrKey, e);
        }
    }

    @SuppressWarnings("unchecked")
    private List<String> selectStrings(String sql, List<UUID> userIds) {
        return (List<String>) entityManager.createNativeQuery(sql)
                .setParameter("ids", userIds)
                .getResultList();
    }

    private int nativeDelete(String sql, List<UUID> userIds) {
        Query query = entityManager.createNativeQuery(sql).setParameter("ids", userIds);
        return query.executeUpdate();
    }
}
