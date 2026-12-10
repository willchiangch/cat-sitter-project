package com.petsitter.application.port;

import com.petsitter.application.service.order.BookingRules;

import java.util.UUID;

/**
 * E31 可預約判斷（SD-ORDER §2.3.5 / §2.4.1，2026-12-10 修訂；SD-SUPPLY SP5 共用同一實作）：
 * {@code BookingRules.evaluate(sitterId, viewerId, PlanPolicy.status(sitterId)).bookability()}。不含 404（呼叫端先以
 * {@code PublicProfileQuery.sitterExists} 判斷）。唯讀、不取鎖。
 */
public interface SitterBookabilityQuery {

    BookingRules.Bookability evaluate(UUID sitterId, UUID viewerId);
}
