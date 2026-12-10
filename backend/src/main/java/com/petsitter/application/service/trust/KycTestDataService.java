package com.petsitter.application.service.trust;

import com.petsitter.application.exception.TestDataException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.service.MediaStorageService;
import com.petsitter.application.service.notify.NotificationQueryForTest;
import com.petsitter.domain.model.trust.KycAuditLog;
import com.petsitter.domain.model.trust.KycRecord;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycAuditLogRepository;
import com.petsitter.domain.repository.trust.KycRecordRepository;
import com.petsitter.domain.repository.trust.KycStandingRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * SD-TRUST §6.4 測試支援端點：KT1 唯讀檢查、KT2 紀錄時間平移（不寫稽核）。對象必須是 {@code @e2e-journey.test} 帳號，否則
 * 404、不處理任何資料；錯誤只用共用碼。KT1 不檢查 {@code isActiveSitter}（已註銷的測試保母照常 200）。
 */
@Service
@RequiredArgsConstructor
public class KycTestDataService {

    private final UserDisplayQuery userDisplayQuery;
    private final KycStandingRepository standingRepository;
    private final KycRecordRepository recordRepository;
    private final KycAuditLogRepository auditLogRepository;
    private final NotificationQueryForTest notificationQuery;
    private final MediaStorageService storage;
    private final JdbcTemplate jdbc;

    /** KT1：唯讀、不取鎖、不含簽名網址、不寫 log。 */
    @Transactional(readOnly = true)
    public Map<String, Object> inspect(UUID sitterId) {
        requireTestUser(sitterId);
        KycStanding standing = standingRepository.findBySitterId(sitterId).orElse(null);
        Boolean profileExists = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM profiles WHERE user_id = ? AND type = 'SITTER')", Boolean.class, sitterId);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("sitterId", sitterId);
        out.put("profileExists", Boolean.TRUE.equals(profileExists));
        out.put("kycStatus", standing == null ? KycStatus.UNVERIFIED.name() : standing.getKycStatus().name());
        out.put("suspendReason", standing == null ? null : standing.getSuspendReason());
        out.put("accountClosedAt", standing == null ? null : standing.getAccountClosedAt());
        List<Map<String, Object>> records = new ArrayList<>();
        for (KycRecord r : recordRepository.findBySitterIdOrderBySubmittedAtAscIdAsc(sitterId)) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("recordId", r.getId());
            m.put("status", r.getStatus());
            m.put("submittedAt", r.getSubmittedAt());
            m.put("supersededAt", r.getSupersededAt());
            m.put("filesDeletedAt", r.getFilesDeletedAt());
            m.put("rejectReason", r.getRejectReason());
            m.put("reviewerUserId", r.getReviewedBy());
            m.put("reviewedAt", r.getReviewedAt());
            m.put("objectKeys", Map.of("idCardFront", r.getIdCardFrontKey(), "selfie", r.getSelfieKey()));
            Map<String, Object> formats = new LinkedHashMap<>();
            formats.put("idCardFront", r.getFrontFormat());
            formats.put("selfie", r.getSelfieFormat());
            m.put("detectedFormats", formats);
            records.add(m);
        }
        out.put("records", records);
        List<Map<String, Object>> audits = new ArrayList<>();
        Set<UUID> notificationIds = new LinkedHashSet<>();
        for (KycAuditLog a : auditLogRepository.findBySitterIdOrderByCreatedAtAscIdAsc(sitterId)) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("action", a.getAction());
            m.put("operator", a.getOperatorUserId() == null ? "SYSTEM" : a.getOperatorUserId().toString());
            m.put("recordId", a.getRecordId());
            m.put("beforeStatus", a.getBeforeStatus());
            m.put("afterStatus", a.getAfterStatus());
            m.put("reason", a.getReason());
            m.put("deletionCause", a.getDeletionCause());
            m.put("createdAt", a.getCreatedAt());
            audits.add(m);
            Object ids = a.getPayload() == null ? null : a.getPayload().get("notificationIds");
            if (ids instanceof List<?> list) {
                list.forEach(id -> notificationIds.add(UUID.fromString(String.valueOf(id))));
            }
        }
        out.put("audits", audits);
        out.put("storageObjects", storage.listObjects("kyc/" + sitterId + "/").stream()
                .map(MediaStorageService.StoredObject::key).sorted().toList());
        List<Map<String, Object>> notifications = new ArrayList<>();
        for (Map<String, Object> n : notificationQuery.findByIds(notificationIds)) {
            Map<String, Object> m = new LinkedHashMap<>();
            for (String k : List.of("notificationId", "type", "recipientUserId", "recipientRole", "mandatory", "emailStatus",
                    "linkPath", "createdAt")) {
                m.put(k, n.get(k));
            }
            notifications.add(m);
        }
        out.put("notifications", notifications);
        return out;
    }

    /** KT2：{@code target} = SUPERSEDED_AT / SUBMITTED_AT、{@code minutes}（負值 = 提前）；不寫稽核。 */
    @Transactional
    public void shiftTime(UUID recordId, JsonNode body) {
        KycRecord record = recordRepository.findById(recordId).orElseThrow(TestDataException::notFound);
        requireTestUser(record.getSitterId());
        JsonNode target = body == null ? null : body.get("target");
        if (target == null || !target.isString()
                || !List.of("SUPERSEDED_AT", "SUBMITTED_AT").contains(target.stringValue())) {
            throw TestDataException.validation("target");
        }
        JsonNode minutes = body.get("minutes");
        if (minutes == null || !minutes.isIntegralNumber()) {
            throw TestDataException.validation("minutes");
        }
        long delta = minutes.longValue();
        if ("SUPERSEDED_AT".equals(target.stringValue())) {
            if (record.getSupersededAt() == null) {
                throw TestDataException.validation("target");
            }
            record.setSupersededAt(record.getSupersededAt().plusMinutes(delta));
        } else {
            record.setSubmittedAt(record.getSubmittedAt().plusMinutes(delta));
        }
    }

    private void requireTestUser(UUID userId) {
        if (userId == null || !userDisplayQuery.isTestAccount(userId)) {
            throw TestDataException.notFound();
        }
    }
}
