package com.petsitter.application.service;

import com.petsitter.application.dto.UpdateSitterPaymentInfoRequest;
import com.petsitter.application.dto.order.TestDataRequests;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import com.petsitter.application.exception.PersistenceErrorClassifier;
import com.petsitter.application.exception.TestDataException;
import com.petsitter.infrastructure.security.gating.PlanTier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * SD-ORDER §10.4 測試支援（provision-account 擴充、sitter-setup / owner-setup upsert）。只接受 {@code @e2e-journey.test}
 * 帳號。SD-IDENTITY / SUPPLY / BILLING / TRUST / NOTIFY / CARE 未重建前的過渡方法：以 SQL 寫入各自的表（§10.4「未重建模組以
 * 過渡方法實作」），收款帳號經既有 {@link PaymentService}（加密）。陣列項目以 (userId, key) 的 name-based UUID 作為 id，
 * 重複呼叫即逐項 upsert。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class E2eTestSetupService {

    private static final Pattern TEST_EMAIL = Pattern.compile("^[^@\\s]+@e2e-journey\\.test$");

    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwordEncoder;
    private final PaymentService paymentService;
    private final JsonMapper jsonMapper;
    private final com.petsitter.application.service.trust.KycTestSupport kycTestSupport;
    private final com.petsitter.application.service.supply.PublicProfileTestSupport publicProfileTestSupport;

    public static UUID keyId(UUID userId, String kind, String key) {
        return UUID.nameUUIDFromBytes((userId + ":" + kind + ":" + key).getBytes(StandardCharsets.UTF_8));
    }

    public void requireTestUser(UUID userId) {
        String email = userId == null ? null : jdbc.query("SELECT email FROM users WHERE id = ?",
                rs -> rs.next() ? rs.getString(1) : null, userId);
        if (email == null || !TEST_EMAIL.matcher(email).matches()) {
            throw TestDataException.notFound();
        }
    }

    /**
     * 錯誤一律走 §2.6 格式（{@link TestDataException}）：非測試網域 403 {@code FORBIDDEN}、缺 / 錯欄位 400
     * {@code VALIDATION_FAILED}（{@code field}）、email 已存在 400 {@code field=email}。
     */
    @Transactional
    public UUID provision(TestDataRequests.ProvisionAccount req) {
        if (req == null || req.email() == null || !TEST_EMAIL.matcher(req.email()).matches()) {
            throw TestDataException.forbidden();
        }
        if (req.password() == null || req.password().isBlank()) {
            throw TestDataException.validation("password");
        }
        List<String> roles = req.roles() != null && !req.roles().isEmpty() ? req.roles()
                : req.role() != null ? List.of(req.role()) : List.of("OWNER");
        for (String r : roles) {
            if (!List.of("OWNER", "SITTER", "ADMIN").contains(r)) {
                throw TestDataException.validation("roles");
            }
        }
        String primary = roles.contains("ADMIN") ? "ADMIN" : roles.get(0);
        String name = req.displayName() != null ? req.displayName() : req.fullName();
        if (jdbc.queryForObject("SELECT count(*) FROM users WHERE lower(email) = lower(?)", Integer.class, req.email()) > 0) {
            throw TestDataException.validation("email");
        }
        UUID id = UUID.randomUUID();
        try {
            jdbc.update("INSERT INTO users (id, email, password_hash, full_name, role) VALUES (?, ?, ?, ?, ?)",
                    id, req.email(), passwordEncoder.encode(req.password()), name, primary);
        } catch (DuplicateKeyException e) {
            throw TestDataException.validation("email");
        }
        // SD-TRUST §6.4：不寫 kyc_status、不建 kyc_standings（lazy）；SD-SUPPLY §10.2：不建公開檔案列、不寫公開顯示名稱
        if (roles.contains("OWNER")) {
            jdbc.update("INSERT INTO profiles (id, user_id, type) VALUES (?, ?, 'CLIENT')", UUID.randomUUID(), id);
        }
        if (roles.contains("SITTER") && !Boolean.FALSE.equals(req.sitterProfile())) {
            jdbc.update("INSERT INTO profiles (id, user_id, type) VALUES (?, ?, 'SITTER')", UUID.randomUUID(), id);
        }
        return id;
    }

    @Transactional
    public Map<String, Object> sitterSetup(TestDataRequests.SitterSetup req) {
        if (req == null) {
            throw TestDataException.validation("body");
        }
        UUID uid = req.userId();
        requireTestUser(uid);
        validateSitterSetup(req);
        try {
            return applySitterSetup(uid, req);
        } catch (DataIntegrityViolationException e) {
            logIntegrityViolation("sitter-setup", e);
            throw TestDataException.validation("body");
        }
    }

    /** 只印 SQLSTATE 與約束名：PostgreSQL 的 Detail（Failing row contains ...）會帶出整列資料值，不得入 log。 */
    private static void logIntegrityViolation(String endpoint, DataIntegrityViolationException e) {
        PersistenceErrorClassifier.Classification c = PersistenceErrorClassifier.classify(e);
        log.warn("[E2eTestSetup] {} integrity violation: sqlState={}, constraint={}",
                endpoint, c.sqlState(), c.constraintName());
    }

    private static void validateSitterSetup(TestDataRequests.SitterSetup req) {
        if (req.tier() != null && java.util.Arrays.stream(PlanTier.values()).noneMatch(t -> t.name().equals(req.tier()))) {
            throw TestDataException.validation("tier");
        }
        if (req.kycStatus() != null && !List.of("UNVERIFIED", "PENDING_REVIEW", "VERIFIED", "REJECTED").contains(req.kycStatus())) {
            throw TestDataException.validation("kycStatus");
        }
        List<TestDataRequests.Plan> plans = req.plans() == null ? List.of() : req.plans();
        for (int i = 0; i < plans.size(); i++) {
            if (plans.get(i) == null || plans.get(i).key() == null || plans.get(i).key().isBlank()) {
                throw TestDataException.validation("plans[" + i + "].key");
            }
        }
        List<TestDataRequests.Question> questions = req.questions() == null ? List.of() : req.questions();
        for (int i = 0; i < questions.size(); i++) {
            if (questions.get(i) == null || questions.get(i).key() == null || questions.get(i).key().isBlank()) {
                throw TestDataException.validation("questions[" + i + "].key");
            }
        }
        List<TestDataRequests.PlanRules> rules = req.gatekeeper() == null || req.gatekeeper().plans() == null
                ? List.of() : req.gatekeeper().plans();
        for (int i = 0; i < rules.size(); i++) {
            if (rules.get(i) == null || rules.get(i).planKey() == null || rules.get(i).planKey().isBlank()) {
                throw TestDataException.validation("gatekeeper.plans[" + i + "].planKey");
            }
        }
    }

    private Map<String, Object> applySitterSetup(UUID uid, TestDataRequests.SitterSetup req) {
        if (jdbc.queryForObject("SELECT count(*) FROM profiles WHERE user_id = ? AND type = 'SITTER'", Integer.class, uid) == 0) {
            jdbc.update("INSERT INTO profiles (id, user_id, type) VALUES (?, ?, 'SITTER')", UUID.randomUUID(), uid);
        }
        if (req.tier() != null || req.subscriptionExpiresAt() != null) {
            if (jdbc.queryForObject("SELECT count(*) FROM subscriptions WHERE sitter_id = ?", Integer.class, uid) == 0) {
                jdbc.update("INSERT INTO subscriptions (id, sitter_id, plan_tier) VALUES (?, ?, 'FREE')", UUID.randomUUID(), uid);
            }
            if (req.tier() != null) {
                jdbc.update("UPDATE subscriptions SET plan_tier = ? WHERE sitter_id = ?", req.tier(), uid);
            }
            if (req.subscriptionExpiresAt() != null) {
                jdbc.update("UPDATE subscriptions SET expired_at = ? WHERE sitter_id = ?", req.subscriptionExpiresAt(), uid);
            }
        }
        // SD-TRUST §6.4（SD-ORDER §10.4）：寫 kyc_standings（不建紀錄、不寫稽核、不發通知）；suspended 與 kycStatus 同送時以 suspended 為準
        if (Boolean.TRUE.equals(req.suspended())) {
            kycTestSupport.setStanding(uid, com.petsitter.domain.model.trust.KycStatus.SUSPENDED, null);
        } else if (req.kycStatus() != null) {
            kycTestSupport.setStanding(uid, com.petsitter.domain.model.trust.KycStatus.valueOf(req.kycStatus()), null);
        } else if (Boolean.FALSE.equals(req.suspended())) {
            kycTestSupport.setStanding(uid, com.petsitter.domain.model.trust.KycStatus.VERIFIED, null);
        }
        // SD-SUPPLY §10.2：publicDisplayName 直接寫公開顯示名稱（不做敏感詞檢查）；profileVisible=true 時名稱未儲存者自動補
        if (req.publicDisplayName() != null) {
            publicProfileTestSupport.setDisplayName(uid, req.publicDisplayName());
        }
        if (req.profileVisible() != null) {
            String accountName = jdbc.query("SELECT full_name FROM users WHERE id = ?", rs -> rs.next() ? rs.getString(1) : null, uid);
            publicProfileTestSupport.forceVisibility(uid, req.profileVisible(), accountName);
        }
        if (Boolean.TRUE.equals(req.clearPayoutAccount())) {
            jdbc.update("UPDATE profiles SET bank_account_info = NULL WHERE user_id = ? AND type = 'SITTER'", uid);
        } else if (req.payoutAccount() != null) {
            TestDataRequests.PayoutAccount a = req.payoutAccount();
            paymentService.updateSitterPaymentInfo(uid, new UpdateSitterPaymentInfoRequest(a.bankCode(), a.branch(), a.accountNumber(), a.accountName()));
        }
        List<Map<String, Object>> plans = new ArrayList<>();
        for (TestDataRequests.Plan p : req.plans() == null ? List.<TestDataRequests.Plan>of() : req.plans()) {
            UUID pid = keyId(uid, "plan", p.key());
            if (jdbc.queryForObject("SELECT count(*) FROM service_plans WHERE id = ?", Integer.class, pid) == 0) {
                jdbc.update("INSERT INTO service_plans (id, sitter_id, name, price) VALUES (?, ?, ?, ?)", pid, uid,
                        p.title() == null ? p.key() : p.title(), p.unitPrice() == null ? 0 : p.unitPrice());
            }
            if (p.title() != null) {
                jdbc.update("UPDATE service_plans SET name = ? WHERE id = ?", p.title(), pid);
            }
            if (p.unitPrice() != null) {
                jdbc.update("UPDATE service_plans SET price = ? WHERE id = ?", p.unitPrice(), pid);
            }
            if (p.petTypes() != null) {
                jdbc.update("UPDATE service_plans SET applicable_pet_types = ?::jsonb WHERE id = ?", jsonMapper.writeValueAsString(p.petTypes()), pid);
            }
            if (p.defaultTasks() != null) {
                jdbc.update("UPDATE service_plans SET default_tasks = ?::jsonb WHERE id = ?", jsonMapper.writeValueAsString(p.defaultTasks()), pid);
            }
            if (p.bookableFrom() != null || p.bookableTo() != null) {
                jdbc.update("UPDATE service_plans SET start_date = ?, end_date = ? WHERE id = ?", p.bookableFrom(), p.bookableTo(), pid);
            }
            if (p.active() != null) {
                jdbc.update("UPDATE service_plans SET is_active = ? WHERE id = ?", p.active(), pid);
            }
            plans.add(Map.of("key", p.key(), "planId", pid));
        }
        List<Map<String, Object>> questions = new ArrayList<>();
        for (TestDataRequests.Question q : req.questions() == null ? List.<TestDataRequests.Question>of() : req.questions()) {
            UUID qid = keyId(uid, "question", q.key());
            if (jdbc.queryForObject("SELECT count(*) FROM sitter_questions WHERE id = ?", Integer.class, qid) == 0) {
                jdbc.update("INSERT INTO sitter_questions (id, sitter_id, question_text, answer_type) VALUES (?, ?, ?, ?)", qid, uid,
                        q.text() == null ? q.key() : q.text(), q.type() == null ? "INPUT" : q.type());
            }
            if (q.text() != null) {
                jdbc.update("UPDATE sitter_questions SET question_text = ? WHERE id = ?", q.text(), qid);
            }
            if (q.type() != null) {
                jdbc.update("UPDATE sitter_questions SET answer_type = ? WHERE id = ?", q.type(), qid);
            }
            if (q.options() != null) {
                jdbc.update("UPDATE sitter_questions SET options = ?::jsonb WHERE id = ?", jsonMapper.writeValueAsString(q.options()), qid);
            }
            if (q.required() != null) {
                jdbc.update("UPDATE sitter_questions SET required = ? WHERE id = ?", q.required(), qid);
            }
            if (q.active() != null) {
                jdbc.update("UPDATE sitter_questions SET is_active = ? WHERE id = ?", q.active(), qid);
            }
            if (q.sortOrder() != null) {
                jdbc.update("UPDATE sitter_questions SET sort_order = ? WHERE id = ?", q.sortOrder(), qid);
            }
            questions.add(Map.of("key", q.key(), "questionId", qid));
        }
        if (req.gatekeeper() != null) {
            TestDataRequests.Gatekeeper g = req.gatekeeper();
            jdbc.update("DELETE FROM gatekeeper_rules WHERE sitter_id = ?", uid);
            for (UUID t : g.globalBlacklist() == null ? List.<UUID>of() : g.globalBlacklist()) {
                rule(uid, "BLACK", "GLOBAL", null, t);
            }
            for (UUID t : g.globalWhitelist() == null ? List.<UUID>of() : g.globalWhitelist()) {
                rule(uid, "WHITE", "GLOBAL", null, t);
            }
            for (TestDataRequests.PlanRules pr : g.plans() == null ? List.<TestDataRequests.PlanRules>of() : g.plans()) {
                UUID pid = keyId(uid, "plan", pr.planKey());
                for (UUID t : pr.blacklist() == null ? List.<UUID>of() : pr.blacklist()) {
                    rule(uid, "BLACK", "PLAN", pid, t);
                }
                for (UUID t : pr.whitelist() == null ? List.<UUID>of() : pr.whitelist()) {
                    rule(uid, "WHITE", "PLAN", pid, t);
                }
            }
        }
        emailPreferences(uid, req.emailPreferences());
        for (UUID partner : req.trustCirclePartnerIds() == null ? List.<UUID>of() : req.trustCirclePartnerIds()) {
            jdbc.update("INSERT INTO trust_relationships (id, requester_id, target_id, status) VALUES (?, ?, ?, 'ACCEPTED') "
                    + "ON CONFLICT (requester_id, target_id) DO UPDATE SET status = 'ACCEPTED', is_deleted = false", UUID.randomUUID(), uid, partner);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("plans", plans);
        out.put("questions", questions);
        return out;
    }

    private void rule(UUID sitter, String type, String scope, UUID planId, UUID target) {
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, plan_id, target_user_id) VALUES (?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), sitter, type, scope, planId, target);
    }

    private void emailPreferences(UUID uid, Map<String, Boolean> prefs) {
        if (prefs == null) {
            return;
        }
        prefs.forEach((category, enabled) -> jdbc.update("""
                INSERT INTO notification_preferences (id, user_id, category, enable_in_app, enable_email) VALUES (?, ?, ?, true, ?)
                ON CONFLICT (user_id, category) DO UPDATE SET enable_email = EXCLUDED.enable_email, is_deleted = false
                """, UUID.randomUUID(), uid, category, enabled));
    }

    @Transactional
    public Map<String, Object> ownerSetup(TestDataRequests.OwnerSetup req) {
        if (req == null) {
            throw TestDataException.validation("body");
        }
        UUID uid = req.userId();
        requireTestUser(uid);
        List<TestDataRequests.Pet> petReqs = req.pets() == null ? List.of() : req.pets();
        for (int i = 0; i < petReqs.size(); i++) {
            if (petReqs.get(i) == null || petReqs.get(i).key() == null || petReqs.get(i).key().isBlank()) {
                throw TestDataException.validation("pets[" + i + "].key");
            }
        }
        if (req.favoriteFillerCount() != null && req.favoriteFillerCount() < 0) {
            throw TestDataException.validation("favoriteFillerCount");
        }
        try {
            return applyOwnerSetup(uid, req);
        } catch (DataIntegrityViolationException e) {
            logIntegrityViolation("owner-setup", e);
            throw TestDataException.validation("body");
        }
    }

    private Map<String, Object> applyOwnerSetup(UUID uid, TestDataRequests.OwnerSetup req) {
        List<Map<String, Object>> pets = new ArrayList<>();
        for (TestDataRequests.Pet p : req.pets() == null ? List.<TestDataRequests.Pet>of() : req.pets()) {
            UUID pid = keyId(uid, "pet", p.key());
            if (jdbc.queryForObject("SELECT count(*) FROM pets WHERE id = ?", Integer.class, pid) == 0) {
                jdbc.update("INSERT INTO pets (id, owner_id, name, species) VALUES (?, ?, ?, ?)", pid, uid,
                        p.name() == null ? p.key() : p.name(), p.type() == null ? "CAT" : p.type());
            }
            if (p.name() != null) {
                jdbc.update("UPDATE pets SET name = ? WHERE id = ?", p.name(), pid);
            }
            if (p.type() != null) {
                jdbc.update("UPDATE pets SET species = ? WHERE id = ?", p.type(), pid);
            }
            if (p.deleted() != null) {
                jdbc.update("UPDATE pets SET is_deleted = ? WHERE id = ?", p.deleted(), pid);
            }
            pets.add(Map.of("key", p.key(), "petId", pid));
        }
        for (UUID s : req.favoriteSitterIds() == null ? List.<UUID>of() : req.favoriteSitterIds()) {
            favorite(uid, s);
        }
        List<UUID> fillers = new ArrayList<>();
        for (int i = 0; i < (req.favoriteFillerCount() == null ? 0 : req.favoriteFillerCount()); i++) {
            UUID f = UUID.randomUUID();
            jdbc.update("INSERT INTO users (id, email, password_hash, full_name, role) VALUES (?, ?, 'x', ?, 'SITTER')",
                    f, "journey-filler-" + f + "@e2e-journey.test", "占位保母 " + (i + 1));
            favorite(uid, f);
            fillers.add(f);
        }
        emailPreferences(uid, req.emailPreferences());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pets", pets);
        out.put("fillerSitterIds", fillers);
        return out;
    }

    private void favorite(UUID owner, UUID sitter) {
        jdbc.update("INSERT INTO favorite_sitters (id, owner_id, sitter_id) VALUES (?, ?, ?) "
                + "ON CONFLICT (owner_id, sitter_id) DO UPDATE SET is_deleted = false", UUID.randomUUID(), owner, sitter);
    }
}
