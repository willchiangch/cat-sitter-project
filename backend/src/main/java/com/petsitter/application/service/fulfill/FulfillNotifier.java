package com.petsitter.application.service.fulfill;

import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.application.service.order.LockedOrder;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 行程類通知（SD-FULFILL §7.2；SD-NOTIFY §13.4 U-1）：轉移交易內 {@code enqueue()}（MANDATORY），類型代碼由本 SD 定義、範本歸
 * SD-NOTIFY（§7.3 第 2 組）。全部 {@code mandatory=false}、類別 {@code ORDER_AFFAIR}；對象 = 收件者的訂單另一方。參數傳型別值
 * （{@code serviceDate} 為 {@code LocalDate}、{@code careLogDeadlineAt} 為 {@code OffsetDateTime}），不傳範本未引用的
 * {@code orderId} / {@code visitId}。通知不含媒體網址。
 */
@Component
@RequiredArgsConstructor
public class FulfillNotifier {

    private final NotificationService notificationService;

    public record NamedVisit(UUID visitId, LocalDate serviceDate, String name) {
    }

    /** {@code closeZombieVisits} 本批非空：保母、飼主各 1 則，逐筆列出本批日期與名稱。 */
    public void zombieClosed(LockedOrder order, List<NamedVisit> visits) {
        List<NotificationParams> listed = visits.stream()
                .map(v -> NotificationParams.of("serviceDate", v.serviceDate(), "name", v.name())).toList();
        NotificationParams params = NotificationParams.of("visits", listed);
        send(order, order.sitterId(), "SITTER", order.ownerId(), "VISIT_CLOSED_BY_SYSTEM_SITTER",
                "/sitter/orders/" + order.orderId(), params);
        send(order, order.ownerId(), "OWNER", order.sitterId(), "VISIT_CLOSED_BY_SYSTEM_OWNER",
                "/owner/orders/" + order.orderId(), params);
    }

    /** FC1：保母每行程一則。 */
    public void autoCompleted(LockedOrder order, NamedVisit visit, OffsetDateTime careLogDeadlineAt) {
        NotificationParams params = NotificationParams.of("serviceDate", visit.serviceDate(), "name", visit.name())
                .with("careLogDeadlineAt", careLogDeadlineAt);
        send(order, order.sitterId(), "SITTER", order.ownerId(), "VISIT_AUTO_COMPLETED",
                "/sitter/orders/" + order.orderId() + "/visits/" + visit.visitId(), params);
    }

    /** F15：飼主。 */
    public void careLogSubmitted(LockedOrder order, NamedVisit visit) {
        send(order, order.ownerId(), "OWNER", order.sitterId(), "CARE_LOG_SUBMITTED",
                "/orders/" + order.orderId() + "/visits/" + visit.visitId() + "/care-log",
                NotificationParams.of("serviceDate", visit.serviceDate(), "name", visit.name()));
    }

    private void send(LockedOrder order, UUID recipient, String role, UUID subject, String type, String link,
                      NotificationParams params) {
        notificationService.enqueue(new NotificationCommand(recipient, role, subject, type, NotificationCategories.ORDER_AFFAIR,
                false, order.orderId(), link, params));
    }
}
