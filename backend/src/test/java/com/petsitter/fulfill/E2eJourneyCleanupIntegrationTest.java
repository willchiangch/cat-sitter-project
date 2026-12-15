package com.petsitter.fulfill;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-ORDER §10.4 Cleanup（三段：收集物件鍵 → 單一交易依 FK 順序硬刪 → commit 後交易外刪 GCS）、TS-JOURNEY-03 清除清單。
 * 以真 API 走完整流程（預約 → 報價 → 付款憑證 → 核可 → 檢核項 → 行程 → 日誌媒體上傳 / 草稿 → 變更退款 → 爭議 → ADMIN 調解），
 * 再以 SQL 補未重建模組的資料（KYC、頭像、照護記事 / 媒體庫、帳號附屬、舊冪等、OTP…），cleanup 後逐表斷言零殘留。
 * 每個測試前 {@code DatabaseCleanupListener} 清空所有表，所以「除了保留的帳號外全部為 0」即可涵蓋未來新增的表。
 */
@DisplayName("SD-ORDER §10.4 E2eJourneyCleanupIntegrationTest")
class E2eJourneyCleanupIntegrationTest extends VisitCareLogTestBase {

    private String testEmail(String role) {
        return "journey-c-" + role + "-" + UUID.randomUUID() + "@e2e-journey.test";
    }

    private String put(String key) {
        storage.overwrite(key, new byte[]{1, 2, 3});
        return key;
    }

    @Test
    @DisplayName("§10.4 cleanup-e2e-journeys：完整流程 + 未重建模組資料後，除保留帳號（journey-manual-*、非測試帳號）外所有表 0 列；收集到的 GCS 物件鍵全部在 commit 後經 deleteMedia 刪除")
    void fullFlowLeavesNoResidue() throws Exception {
        for (UUID u : List.of(owner, sitter, stranger, admin)) {
            jdbc.update("UPDATE users SET email = ? WHERE id = ?", testEmail("u"), u);
        }
        UUID manual = fx.user("journey-manual-keep@e2e-journey.test", "OWNER");
        UUID realAdmin = fx.user("real-admin-" + UUID.randomUUID() + "@test.com", "ADMIN");

        // ---- 訂單 A：變更退款 → 退款憑證 → 爭議 → ADMIN 調解（payments / submissions / modifications / admin_tasks）
        LocalDate d = today().plusDays(5);
        UUID orderA = confirmedOrder(d, d.plusDays(1));
        UUID v1 = visits(orderA).get(0);
        UUID mod = modificationId(modify(orderA, sitterToken(), Map.of("type", "CHANGE", "reason", "x", "removeVisitIds", List.of(v1.toString()))));
        JsonNode r = body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderA, mod)));
        UUID refund = UUID.fromString(r.get("payment").get("paymentId").asString());
        submitProof(orderA, refund, sitterToken());
        mvc.perform(postJson("/api/orders/{o}/payment-disputes", ownerToken(), key(), Map.of("description", "x"), orderA)).andExpect(status().isOk());
        mvc.perform(postJson("/api/admin/orders/{o}/mediation", bearer(admin, "ADMIN"), key(),
                Map.of("refundDecisions", List.of(Map.of("paymentId", refund.toString(), "exported", true))), orderA)).andExpect(status().isOk());

        // ---- 訂單 B：行程進行中，檢核項、日誌媒體（完成 + 未完成槽位）、日誌草稿
        defaultTasks(planA, "[\"餵食\",\"換水\"]");
        UUID orderB = runningOrder("PRO", 2);
        UUID vb = visits(orderB).get(0);
        addItem(orderB, vb, sitterToken(), key(), "梳毛").andExpect(status().isCreated());
        uploadJpeg(orderB, vb, 2048).andExpect(status().isCreated());
        applyAndPut(orderB, vb, testsupport.fulfill.MediaFiles.jpeg(1024), testsupport.fulfill.MediaFiles.jpeg(1024),
                "IMAGE", "image/jpeg", null, null, key());
        draft(orderB, vb, sitterToken(), "草稿").andExpect(status().isOk());

        // ---- 非測試帳號收到的訂單通知（related_order_id 無 FK）
        // contract 後 type / link_url NOT NULL、role_target / email_status 無預設、有訂單須有對象：欄位補齊（SD-NOTIFY §10.2 審查 R2-S8）
        jdbc.update("INSERT INTO notifications (id, user_id, role_target, subject_user_id, title, content, category, mandatory, type, link_url, "
                + "related_order_id, is_read, email_status, email_attempts, created_at) "
                + "VALUES (?, ?, 'OWNER', ?, 't', 'c', 'ORDER_AFFAIR', false, 'NEW_BOOKING_REQUEST', '/owner/orders', ?, false, 'SENT', 1, now())",
                UUID.randomUUID(), realAdmin, sitter, orderA);

        // ---- 未重建模組（過渡 SQL 範圍）
        // SD-TRUST：KYC 紀錄 / 認證狀態 / 稽核（審核者為測試 ADMIN）與證件物件，另有一個 kyc/{sitterId}/ 前綴下的孤兒物件
        UUID kycRecord = UUID.randomUUID();
        String kycFront = put("kyc/" + sitter + "/" + kycRecord + "/id-card-front.jpg");
        String kycSelfie = put("kyc/" + sitter + "/" + kycRecord + "/selfie.png");
        String kycOrphan = put("kyc/" + sitter + "/" + UUID.randomUUID() + "/selfie.png");
        jdbc.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, reviewed_by, reviewed_at) "
                + "VALUES (?, ?, ?, ?, 'APPROVED', ?, now())", kycRecord, sitter, kycFront, kycSelfie, admin);
        jdbc.update("UPDATE kyc_standings SET latest_record_id = ? WHERE sitter_id = ?", kycRecord, sitter);
        jdbc.update("INSERT INTO kyc_audit_logs (sitter_id, record_id, action, operator_type, operator_user_id, created_at) "
                + "VALUES (?, ?, 'KYC_APPROVED', 'USER', ?, now())", sitter, kycRecord, admin);
        jdbc.update("UPDATE pets SET photo_url = ? WHERE id = ?", put("pet-avatars/" + petA), petA);
        // SD-SUPPLY：公開檔案（頭像在公開 bucket、標籤、區域）、測試 ADMIN 建立的敏感詞與其稽核
        String avatarKey = "avatars/" + sitter + "/" + UUID.randomUUID() + ".jpg";
        publicStorage.put(avatarKey, new byte[]{1}, "image/jpeg");
        publicStorage.put("avatars/" + sitter + "/" + UUID.randomUUID() + ".jpg", new byte[]{2}, "image/jpeg");
        UUID spp = jdbc.queryForObject("SELECT id FROM sitter_public_profiles WHERE sitter_id = ?", UUID.class, sitter);
        jdbc.update("UPDATE sitter_public_profiles SET avatar_object_key = ? WHERE id = ?", avatarKey, spp);
        jdbc.update("INSERT INTO sitter_profile_tags (id, profile_id, sort_order, tag) VALUES (?, ?, 0, '貓')", UUID.randomUUID(), spp);
        jdbc.update("INSERT INTO sitter_profile_service_areas (id, profile_id, sort_order, city, district) VALUES (?, ?, 0, '臺北市', '大安區')",
                UUID.randomUUID(), spp);
        UUID kw = UUID.randomUUID();
        jdbc.update("INSERT INTO forbidden_keywords (id, keyword, created_by) VALUES (?, '測試詞', ?)", kw, admin);
        jdbc.update("INSERT INTO forbidden_keyword_audits (id, action, keyword_id, keyword, operator_user_id) "
                + "VALUES (?, 'FORBIDDEN_KEYWORD_ADDED', ?, '測試詞', ?)", UUID.randomUUID(), kw, admin);
        jdbc.update("INSERT INTO care_media (id, sitter_id, owner_id, caption, media_url, media_type) VALUES (?, ?, ?, 'c', ?, 'IMAGE')",
                UUID.randomUUID(), sitter, owner, put("care_media/" + UUID.randomUUID()));
        UUID note = UUID.randomUUID();
        jdbc.update("INSERT INTO care_notes (id, sitter_id, owner_id) VALUES (?, ?, ?)", note, sitter, owner);
        jdbc.update("INSERT INTO care_note_items (id, care_note_id, section_type, title, content, sort_order) VALUES (?, ?, 'OTHER', 't', 'c', 0)",
                UUID.randomUUID(), note);
        UUID tpl = UUID.randomUUID();
        jdbc.update("INSERT INTO care_note_templates (id, sitter_id, name) VALUES (?, ?, 'n')", tpl, sitter);
        jdbc.update("INSERT INTO care_note_template_items (id, template_id, section_type, title, content, sort_order) VALUES (?, ?, 'OTHER', 't', 'c', 0)",
                UUID.randomUUID(), tpl);
        jdbc.update("INSERT INTO care_logs (id, user_id, action, status) VALUES (?, ?, 'X', 'OK')", UUID.randomUUID(), sitter);
        jdbc.update("INSERT INTO pet_edit_logs (id, pet_id, editor_id, diff_summary) VALUES (?, ?, ?, '{}'::jsonb)", UUID.randomUUID(), petA, sitter);
        jdbc.update("INSERT INTO idempotency_keys (idempotency_key, user_id) VALUES ('k', ?)", owner);
        jdbc.update("INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, now())", UUID.randomUUID(), owner, "t-" + UUID.randomUUID());
        jdbc.update("INSERT INTO webauthn_credentials (id, user_id, credential_id, public_key_cose) VALUES (?, ?, ?, 'k')", UUID.randomUUID(), owner, "c-" + UUID.randomUUID());
        jdbc.update("INSERT INTO webauthn_challenges (id, user_id, challenge_type, request_json, expires_at) VALUES (?, ?, 'REGISTRATION', '{}', now())",
                UUID.randomUUID(), owner);
        jdbc.update("INSERT INTO refresh_tokens (id, user_id, token, expiry_date) VALUES (?, ?, ?, now())", UUID.randomUUID(), owner, "r-" + UUID.randomUUID());
        jdbc.update("INSERT INTO registration_otps (id, email, password_hash, full_name, role, otp_hash, expires_at) VALUES (?, ?, 'h', 'n', 'OWNER', 'o', now())",
                UUID.randomUUID(), testEmail("otp"));
        jdbc.update("INSERT INTO log_user_action (id, func_code, action_type, operator_id, target_id) VALUES (?, 'F', 'A', ?, ?)",
                UUID.randomUUID(), owner, sitter);
        jdbc.update("INSERT INTO trust_relationships (id, requester_id, target_id, status) VALUES (?, ?, ?, 'ACCEPTED')", UUID.randomUUID(), sitter, stranger);
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, enable_in_app, enable_email) VALUES (?, ?, 'ORDER_AFFAIR', true, false)",
                UUID.randomUUID(), owner);

        // 前置：確認流程確實產生了要清的資料（避免測試因流程沒走到而空過）
        for (String t : List.of("payments", "payment_submissions", "modification_requests", "admin_tasks", "order_logs", "notifications",
                "idempotency_records", "visits", "visit_checklist_items", "visit_service_reports", "service_report_media",
                "care_log_media_uploads", "order_items", "order_item_pets", "order_plan_snapshots", "order_snapshots", "favorite_sitters")) {
            assertThat(count("SELECT count(*) FROM " + t)).as("precondition " + t).isPositive();
        }
        List<String> expectedKeys = new ArrayList<>();
        expectedKeys.addAll(jdbc.queryForList("SELECT proof_object_key FROM payment_submissions", String.class));
        expectedKeys.addAll(jdbc.queryForList("SELECT object_key FROM care_log_media_uploads", String.class));
        expectedKeys.addAll(jdbc.queryForList("SELECT object_key FROM service_report_media", String.class));
        expectedKeys.add("pet-avatars/" + petA);
        List<String> kycKeys = List.of(kycFront, kycSelfie, kycOrphan);
        for (String k : kycKeys) {
            assertThat(storage.exists(k)).as("precondition kyc object " + k).isTrue();
        }
        expectedKeys.addAll(jdbc.queryForList("SELECT media_url FROM care_media", String.class));
        for (String k : expectedKeys) {
            assertThat(storage.exists(k)).as("precondition object " + k).isTrue();
        }
        storage.deleteMediaCalls.clear();
        int ioBefore = storage.ioInsideTransaction().size();

        mvc.perform(post("/api/internal/cron/test-data/cleanup-e2e-journeys").header("X-Internal-Secret", SECRET)).andExpect(status().isOk());

        // 逐表零殘留：所有 public 表（Flyway 歷史與 SD-NOTIFY 範本種子除外，兩者皆為遷移寫入的系統資料），users 只剩保留的兩個帳號
        Map<String, Integer> residue = new LinkedHashMap<>();
        for (String t : jdbc.queryForList("SELECT tablename FROM pg_tables WHERE schemaname = 'public' "
                        + "AND tablename NOT IN ('flyway_schema_history', 'notification_templates') ORDER BY tablename",
                String.class)) {
            int n = count("SELECT count(*) FROM " + t);
            if (t.equals("users") ? n != 2 : n != 0) {
                residue.put(t, n);
            }
        }
        assertThat(residue).as("殘留列數（表 → 列數）").isEmpty();
        assertThat(jdbc.queryForList("SELECT id FROM users", UUID.class)).containsExactlyInAnyOrder(manual, realAdmin);

        // GCS：每個收集到的鍵都經 deleteMedia 刪除，且刪除發生在交易外（commit 後）
        assertThat(storage.deleteMediaCalls).containsAll(expectedKeys);
        for (String k : expectedKeys) {
            assertThat(storage.exists(k)).as("object " + k).isFalse();
        }
        for (String k : kycKeys) {
            assertThat(storage.exists(k)).as("kyc object " + k).isFalse();
        }
        assertThat(publicStorage.keys("avatars/" + sitter + "/")).as("avatars prefix").isEmpty();
        assertThat(storage.ioInsideTransaction().subList(ioBefore, storage.ioInsideTransaction().size())).isEmpty();
        assertThat(publicStorage.ioInsideTransaction).isEmpty();
        assertThat(storage.objectCount()).isZero();

        // 再跑一次：沒有測試帳號 → 0
        JsonNode again = body(mvc.perform(post("/api/internal/cron/test-data/cleanup-e2e-journeys").header("X-Internal-Secret", SECRET))
                .andExpect(status().isOk()));
        assertThat(again.get("deletedCount").asInt()).isZero();
    }
}
