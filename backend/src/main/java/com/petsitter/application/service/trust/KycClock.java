package com.petsitter.application.service.trust;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

/** 伺服器時間一律取注入 {@link Clock}（SD-TRUST §6.1「時間」），UTC 表示。 */
@Component
@RequiredArgsConstructor
public class KycClock {

    private final Clock clock;

    public OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
    }
}
