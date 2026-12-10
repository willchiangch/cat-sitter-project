package com.petsitter.application.service.trust;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** SD-TRUST §6.3 回應（null 欄位不輸出，GLOBAL non-null）。回應不含網址者：K1、K3、K5–K9、所有錯誤回應。 */
public final class KycResponses {

    private KycResponses() {
    }

    /** K1 201（冪等回放 body，不含網址）。 */
    public record Submitted(UUID recordId, String kycStatus, OffsetDateTime submittedAt) {
    }

    public record SignedFile(String url, String contentType) {
    }

    public record Files(SignedFile idCardFront, SignedFile selfie) {
    }

    /** K2 / K4 的 {@code latestRecord}；{@code reviewedAt} / {@code reviewedByUserId} 只在 K4 輸出。 */
    public record LatestRecord(UUID recordId, String status, OffsetDateTime submittedAt, String rejectReason, Files files,
                               OffsetDateTime filesUrlExpiresAt, OffsetDateTime reviewedAt, UUID reviewedByUserId) {
    }

    /** K2。 */
    public record Me(String kycStatus, String suspendReason, LatestRecord latestRecord) {
    }

    /** K9。 */
    public record Summary(String kycStatus, String rejectReason, String suspendReason) {
    }

    public record PendingItem(UUID recordId, UUID sitterId, String email, String fullName, OffsetDateTime submittedAt) {
    }

    /** K3。 */
    public record PendingPage(List<PendingItem> content, int page, int size, long totalElements) {
    }

    /** K4。 */
    public record SitterDetail(UUID sitterId, String email, String fullName, String kycStatus, String suspendReason,
                               OffsetDateTime suspendedAt, LatestRecord latestRecord) {
    }

    /** K5 / K6。 */
    public record Reviewed(UUID sitterId, UUID recordId, String kycStatus) {
    }

    /** K7 / K8。 */
    public record StandingChanged(UUID sitterId, String kycStatus) {
    }

    /** KC1 / KC2。 */
    public record CronResult(String job, int processed, int skipped, int failed, OffsetDateTime startedAt,
                             OffsetDateTime finishedAt) {
    }
}
