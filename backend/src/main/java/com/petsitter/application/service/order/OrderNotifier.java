package com.petsitter.application.service.order;

import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.domain.model.order.Order;
import com.petsitter.domain.model.order.OrderStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * 轉移交易內的通知 enqueue（SD-ORDER §3.6.4、§7.2；SD-NOTIFY §13.3 O-1 / O-2）：交易要求由 {@code NotificationService.enqueue}
 * （MANDATORY）把關。對象（{@code subjectUserId}）= 訂單另一方；類別一律 {@code ORDER_AFFAIR}；參數為型別值（金額
 * {@code NotificationParams.money}、時間 / 日期），由 SD-NOTIFY 格式化。連結：OWNER {@code /owner/orders/{id}}、SITTER
 * {@code /sitter/orders/{id}}；變更類 {@code /orders/{id}/modifications/{modificationId}}。
 */
@Component
@RequiredArgsConstructor
public class OrderNotifier {

    private final NotificationService notificationService;

    public void owner(Order order, String type, boolean mandatory, NotificationParams params) {
        send(order, order.getOwnerId(), "OWNER", type, mandatory, "/owner/orders/" + order.getId(), params);
    }

    public void sitter(Order order, String type, boolean mandatory, NotificationParams params) {
        send(order, order.getSitterId(), "SITTER", type, mandatory, "/sitter/orders/" + order.getId(), params);
    }

    public void both(Order order, String type, boolean mandatory, NotificationParams params) {
        owner(order, type, mandatory, params);
        sitter(order, type, mandatory, params);
    }

    public void modification(Order order, String recipientRole, UUID modificationId, String type, NotificationParams params) {
        UUID recipient = "OWNER".equals(recipientRole) ? order.getOwnerId() : order.getSitterId();
        send(order, recipient, recipientRole, type, false,
                "/orders/" + order.getId() + "/modifications/" + modificationId, params);
    }

    private void send(Order order, UUID recipient, String role, String type, boolean mandatory, String link,
                      NotificationParams params) {
        UUID subject = "OWNER".equals(role) ? order.getSitterId() : order.getOwnerId();
        notificationService.enqueue(new NotificationCommand(recipient, role, subject, type, NotificationCategories.ORDER_AFFAIR,
                mandatory, order.getId(), link, params));
    }

    /** {@code ORDER_MEDIATED} 參數（SD-ORDER §7.2、SD-NOTIFY §7.3）：O15 終態 COMPLETED →「已結案」，O17 CANCELLED →「已取消」。 */
    public static NotificationParams mediationParams(String outcome) {
        return NotificationParams.of("outcomeLabel", OrderStatus.COMPLETED.name().equals(outcome) ? "已結案" : "已取消");
    }

    /** 憑證用途標籤（{@code PAYMENT_PROOF_SUBMITTED} / {@code PAYMENT_REJECTED} 的 {@code proofLabel}）。 */
    public static String proofLabel(com.petsitter.domain.model.order.PaymentPurpose purpose) {
        return switch (purpose) {
            case INITIAL -> "付款";
            case SUPPLEMENT -> "補款";
            case MODIFICATION_REFUND -> "退款";
            case ADMIN_ADJUSTMENT -> throw new IllegalStateException("ADMIN_ADJUSTMENT has no proof");
        };
    }
}
