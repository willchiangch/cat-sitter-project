package com.petsitter.application.service.order;

import com.petsitter.application.port.SitterBookabilityQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * SD-ORDER §2.4.1 {@code SitterBookabilityQuery}（2026-12-10，SD-SUPPLY R-1）：與 E31 同一判斷
 * （{@link BookingRules#evaluate} + {@link PlanPolicy#status}），不含 404。SD-SUPPLY SP5 呼叫。
 */
@Service
@RequiredArgsConstructor
public class SitterBookabilityQueryImpl implements SitterBookabilityQuery {

    private final BookingRules bookingRules;
    private final PlanPolicy planPolicy;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public BookingRules.Bookability evaluate(UUID sitterId, UUID viewerId) {
        return evaluateGate(sitterId, viewerId).bookability();
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public BookingRules.Gate evaluateGate(UUID sitterId, UUID viewerId) {
        return bookingRules.evaluate(sitterId, viewerId, planPolicy.status(sitterId));
    }
}
