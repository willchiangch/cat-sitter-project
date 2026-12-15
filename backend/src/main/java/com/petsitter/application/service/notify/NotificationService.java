package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationTemplateMismatchException;
import com.petsitter.application.exception.NotificationTemplateMissingException;
import com.petsitter.application.port.AccountQuery;
import com.petsitter.domain.model.Notification;
import com.petsitter.domain.model.NotificationPreference;
import com.petsitter.domain.model.NotificationTemplate;
import com.petsitter.domain.repository.NotificationPreferenceRepository;
import com.petsitter.domain.repository.NotificationRepository;
import com.petsitter.domain.repository.NotificationTemplateRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.UUID;

/**
 * 通知寫入的唯一入口（SD-NOTIFY §2.4.1、§4.1，BR-1–BR-4、BR-24）。傳播 {@code MANDATORY}：與觸發的轉移同一交易，轉移回滾則通知不存在；
 * 無交易 → {@code IllegalTransactionStateException}。步驟：(1) PK 讀範本（不快取）→ (2) {@code category} / {@code mandatory}
 * 與範本比對 → (3) 收件者已註銷 → {@code SKIPPED_ACCOUNT_CLOSED}（D7）→ (4) {@code mandatory} → {@code PENDING}；否則讀偏好
 * （無列 = 開）→ {@code PENDING} / {@code SKIPPED_PREFERENCE} → (5) 渲染 → (6) INSERT。不呼叫 Resend、不發事件、不取鎖。
 * 例外皆為 {@code RuntimeException}，呼叫端不得吞掉（rollback-only）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {

    private final NotificationTemplateRepository templateRepository;
    private final NotificationPreferenceRepository preferenceRepository;
    private final NotificationRepository notificationRepository;
    private final NotificationTemplateRenderer renderer;
    private final AccountQuery accountQuery;
    private final Clock clock;

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID enqueue(NotificationCommand cmd) {
        try {
            return doEnqueue(cmd);
        } catch (RuntimeException e) {
            log.error("notification enqueue failed: type={} recipient={} error={}", cmd.type(), cmd.recipientUserId(),
                    e.getClass().getSimpleName());
            throw e;
        }
    }

    private UUID doEnqueue(NotificationCommand cmd) {
        NotificationTemplate template = templateRepository.findById(cmd.type())
                .orElseThrow(() -> new NotificationTemplateMissingException(cmd.type()));
        if (!template.getCategory().equals(cmd.category()) || template.isMandatory() != cmd.mandatory()) {
            throw new NotificationTemplateMismatchException(cmd.type());
        }
        AccountQuery.AccountSummary account = accountQuery.findSummaries(Set.of(cmd.recipientUserId())).get(cmd.recipientUserId());
        if (account == null) {
            throw new IllegalStateException("notification recipient not found");
        }
        String emailStatus;
        if (account.closed()) {
            emailStatus = "SKIPPED_ACCOUNT_CLOSED";
        } else if (cmd.mandatory() || emailEnabled(cmd.recipientUserId(), cmd.category())) {
            emailStatus = "PENDING";
        } else {
            emailStatus = "SKIPPED_PREFERENCE";
        }
        NotificationTemplateRenderer.Rendered rendered = renderer.render(cmd.type(), template.getTitleTemplate(),
                template.getContentTemplate(), cmd.params());
        OffsetDateTime now = OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
        Notification n = Notification.builder()
                .userId(cmd.recipientUserId())
                .roleTarget(cmd.recipientRole())
                .subjectUserId(cmd.subjectUserId())
                .type(cmd.type())
                .category(cmd.category())
                .mandatory(cmd.mandatory())
                .title(rendered.title())
                .content(rendered.content())
                .linkUrl(cmd.linkPath())
                .relatedOrderId(cmd.relatedOrderId())
                .read(false)
                .emailStatus(emailStatus)
                .emailAttempts((short) 0)
                .emailNextAttemptAt("PENDING".equals(emailStatus) ? now : null)
                .createdAt(now)
                .build();
        return notificationRepository.save(n).getId();
    }

    private boolean emailEnabled(UUID userId, String category) {
        return preferenceRepository.findByUserIdAndCategory(userId, category)
                .map(NotificationPreference::isEnableEmail)
                .orElse(true);
    }
}
