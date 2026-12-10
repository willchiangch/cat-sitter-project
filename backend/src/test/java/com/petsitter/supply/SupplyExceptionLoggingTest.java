package com.petsitter.supply;

import com.petsitter.application.exception.ErrorResponse;
import com.petsitter.interfaces.advice.SupplyExceptionHandler;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;

import java.sql.SQLException;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(OutputCaptureExtension.class)
@DisplayName("SD-SUPPLY §6.4 子表唯一約束 23505 → 500 + ERROR log（不含資料值）")
class SupplyExceptionLoggingTest {

    private static DataIntegrityViolationException violation(String constraint) {
        SQLException sql = new SQLException("ERROR: duplicate key value violates unique constraint \"" + constraint + "\"\n"
                + "  Detail: Key (profile_id, sort_order)=(secret-value, 0) already exists.", "23505");
        return new DataIntegrityViolationException("dup",
                new org.hibernate.exception.ConstraintViolationException("dup", sql, constraint));
    }

    @Test
    @DisplayName("SD-SUPPLY D-17：ux_spt_order / ux_spsa_order / ux_spsa_area / ux_spp_avatar_key → 500 INTERNAL_ERROR 並記 ERROR（約束名，不含 Detail 資料值）；ux_spp_sitter → 409 ORDER_BUSY")
    void mappedProgramErrorsAreLogged(CapturedOutput output) {
        SupplyExceptionHandler handler = new SupplyExceptionHandler();
        for (String c : new String[]{"ux_spt_order", "ux_spsa_order", "ux_spsa_area", "ux_spp_avatar_key"}) {
            ResponseEntity<ErrorResponse> r = handler.handlePersistence(violation(c));
            assertThat(r.getStatusCode().value()).isEqualTo(500);
            assertThat(r.getBody().code()).isEqualTo("INTERNAL_ERROR");
            assertThat(output.getOut()).contains("unique violation mapped to INTERNAL_ERROR").contains(c);
        }
        assertThat(output.getOut()).doesNotContain("secret-value");
        ResponseEntity<ErrorResponse> busy = handler.handlePersistence(violation("ux_spp_sitter"));
        assertThat(busy.getStatusCode().value()).isEqualTo(409);
        assertThat(busy.getBody().code()).isEqualTo("ORDER_BUSY");
    }
}
