package com.petsitter.application.service.order;

import com.petsitter.application.dto.order.PaymentView;
import com.petsitter.application.port.PayoutAccountQuery.PayoutAccountSnapshot;
import com.petsitter.domain.model.order.ActorRole;
import com.petsitter.domain.model.order.Order;
import com.petsitter.domain.model.order.OrderStatus;
import com.petsitter.domain.model.order.Payment;
import com.petsitter.domain.model.order.PaymentDirection;
import com.petsitter.domain.model.order.PaymentStatus;
import com.petsitter.domain.model.order.PaymentSubmission;
import com.petsitter.domain.model.order.SubmissionStatus;
import com.petsitter.domain.repository.order.PaymentRepository;
import com.petsitter.domain.repository.order.PaymentSubmissionRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * E10 / E2 / E27 的 payment 檢視（SD-ORDER §6.3 E10「快照可見規則」，PRD-007 BR-2，M41）：{@code accountSnapshot} 只在
 * CHARGE 且（檢視者為可讀範圍 ADMIN，或 payment 為 UNPAID / SUBMITTED）時解密回傳——當事人（付款方 / 收款方）在 VERIFIED / VOID
 * 後不再取得；不看訂單主狀態。REFUND 一律 null。條件不成立時不解密、欄位不輸出。{@code allowedActions} 只是畫面提示。
 */
@Component
@RequiredArgsConstructor
public class PaymentViews {

    private final PaymentRepository paymentRepository;
    private final PaymentSubmissionRepository submissionRepository;
    private final PayoutSnapshotCipher cipher;

    /** @param viewer OWNER / SITTER / ADMIN */
    public List<PaymentView> list(Order order, ActorRole viewer, boolean includeSnapshot, OffsetDateTime now) {
        return list(order, paymentRepository.findByOrderIdOrderByCreatedAtAscIdAsc(order.getId()), viewer, includeSnapshot, now);
    }

    /** 以呼叫端已依 {@code created_at, id} 讀出的 payments 組裝（E2 / E27 與調解結果共用同一次查詢）。 */
    public List<PaymentView> list(Order order, List<Payment> payments, ActorRole viewer, boolean includeSnapshot, OffsetDateTime now) {
        if (payments.isEmpty()) {
            return List.of();
        }
        Map<UUID, UUID> current = submissionRepository.findByPaymentIdInAndStatus(
                        payments.stream().map(Payment::getId).toList(), SubmissionStatus.SUBMITTED).stream()
                .collect(Collectors.toMap(PaymentSubmission::getPaymentId, PaymentSubmission::getId, (a, b) -> a));
        List<PaymentView> out = new ArrayList<>();
        for (Payment p : payments) {
            PaymentView.AccountSnapshot snap = null;
            if (snapshotVisible(p, viewer, includeSnapshot)) {
                PayoutAccountSnapshot s = cipher.decrypt(p.getPayeeAccountSnapshot(), p.getPayeeAccountKeyVersion(), p.getId());
                snap = new PaymentView.AccountSnapshot(s.bankCode(), s.branch(), s.accountNumber(), s.accountName());
            }
            out.add(new PaymentView(p.getId(), p.getDirection().name(), p.getPurpose().name(), p.getMethod().name(),
                    p.getAmount(), p.getStatus().name(), p.getDueAt(), p.getEscalateAt(), snap, current.get(p.getId()),
                    p.getCreatedAt(), p.getVerifiedAt(), p.getVoidedAt(), allowed(order, p, viewer, now)));
        }
        return out;
    }

    /** SD-ORDER §6.3 E10「快照可見規則」（M41）。 */
    static boolean snapshotVisible(Payment p, ActorRole viewer, boolean includeSnapshot) {
        return includeSnapshot && p.getDirection() == PaymentDirection.CHARGE && p.getPayeeAccountSnapshot() != null
                && (viewer == ActorRole.ADMIN || p.getStatus() == PaymentStatus.UNPAID || p.getStatus() == PaymentStatus.SUBMITTED);
    }

    static List<String> allowed(Order order, Payment p, ActorRole viewer, OffsetDateTime now) {
        List<String> a = new ArrayList<>();
        if (viewer == ActorRole.ADMIN || order.getStatus() == OrderStatus.DISPUTED || OrderCommandSupport.isAdminAdjustment(p)) {
            return a;
        }
        if (viewer == OrderCommandSupport.payer(p) && p.getStatus() == PaymentStatus.UNPAID
                && (p.getDueAt() == null || now.isBefore(p.getDueAt()))) {
            a.add("UPLOAD");
        }
        if (viewer == OrderCommandSupport.payee(p) && p.getStatus() == PaymentStatus.SUBMITTED) {
            a.add("VERIFY");
            if (p.getDirection() == PaymentDirection.CHARGE) {
                a.add("REJECT");
            }
        }
        return a;
    }
}
