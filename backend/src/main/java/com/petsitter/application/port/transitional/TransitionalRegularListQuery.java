package com.petsitter.application.port.transitional;

import com.petsitter.application.port.RegularListQuery;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * SD-IDENTITY 熟客名單上線前的過渡實作（SD-ORDER §2.4.2、§8.5 R1；PRD-001 BR-30）：一律回 false，不讀任何表、不用設定開關，
 * 因此 SITTER_LISTED 在 R2 之前不會被寫入。不得改為讀 gatekeeper_rules 的 NO_QUESTIONNAIRE 列。
 * SD-IDENTITY 正式實作上線時刪除本類別（不並存兩個 bean）。
 */
@Component
public class TransitionalRegularListQuery implements RegularListQuery {

    @Override
    public boolean isListed(UUID sitterId, UUID ownerUserId) {
        return false;
    }
}
