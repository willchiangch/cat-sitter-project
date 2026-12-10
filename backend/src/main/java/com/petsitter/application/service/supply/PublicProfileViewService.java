package com.petsitter.application.service.supply;

import com.petsitter.application.exception.SupplyException;
import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.SitterBookabilityQuery;
import com.petsitter.application.service.order.BookingRules;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * SP5 {@code GET /api/sitters/{sitterId}/profile}（SD-SUPPLY §4.3）：404（{@code sitterExists}，與 E31 同一判斷）→
 * {@code SitterBookabilityQuery.evaluate(sitterId, token userId)}（與 E31 同一實作，不論 currentRole）→
 * {@code NOT_VERIFIED} / {@code UNAVAILABLE} 只回兩鍵（不讀檔案表）；{@code SELF} / {@code PAUSED} / {@code BOOKABLE} 回完整檔案。
 */
@Service
@RequiredArgsConstructor
public class PublicProfileViewService {

    private final PublicProfileQuery publicProfileQuery;
    private final SitterBookabilityQuery bookabilityQuery;
    private final PublicProfileReader reader;

    @Transactional(readOnly = true)
    public Object get(UUID sitterId) {
        if (!publicProfileQuery.sitterExists(sitterId)) {
            throw SupplyException.notFound();
        }
        UUID viewerId = TokenContext.tryGetUserId().orElse(null);
        BookingRules.Bookability b = bookabilityQuery.evaluate(sitterId, viewerId);
        if (b == BookingRules.Bookability.NOT_VERIFIED || b == BookingRules.Bookability.UNAVAILABLE) {
            return new PublicProfileViews.LimitedPublicProfileView(sitterId, b.name());
        }
        PublicProfileReader.Content c = reader.read(sitterId);
        return new PublicProfileViews.FullPublicProfileView(sitterId, b.name(), c.displayName(), c.avatarUrl(), c.bio(),
                c.tags(), c.serviceAreas());
    }
}
