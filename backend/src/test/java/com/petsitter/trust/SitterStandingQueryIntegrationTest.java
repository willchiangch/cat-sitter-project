package com.petsitter.trust;

import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.domain.model.trust.KycStatus;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("SD-TRUST SitterStandingQueryIntegrationTest（§2.3.1）")
class SitterStandingQueryIntegrationTest extends TrustIntegrationTestBase {

    @Autowired
    private SitterStandingQuery query;

    @Test
    @DisplayName("SD-TRUST §2.3.1 無列 → UNVERIFIED；SUSPENDED 回原值且 suspended=true、kycPassed()=true；REJECTED / PENDING_REVIEW kycPassed()=false")
    void get() {
        UUID none = newSitter(null);
        assertThat(query.get(none)).isEqualTo(new SitterStandingQuery.SitterStanding(KycStatus.UNVERIFIED, false));
        UUID sus = newSitter("SUSPENDED");
        SitterStandingQuery.SitterStanding st = query.get(sus);
        assertThat(st.kycStatus()).isEqualTo(KycStatus.SUSPENDED);
        assertThat(st.suspended()).isTrue();
        assertThat(st.kycPassed()).isTrue();
        assertThat(query.get(newSitter("VERIFIED")).kycPassed()).isTrue();
        assertThat(query.get(newSitter("REJECTED")).kycPassed()).isFalse();
        assertThat(query.get(newSitter("PENDING_REVIEW")).kycPassed()).isFalse();
        assertThat(count("SELECT count(*) FROM kyc_standings WHERE sitter_id = ?", none)).isZero();
    }

    @Test
    @DisplayName("SD-TRUST §2.3.1 getAll：每個輸入 id 都有值（無列 → UNVERIFIED）；> 200 拋 IllegalStateException（程式錯誤 → 500）")
    void getAll() {
        UUID a = newSitter("VERIFIED");
        UUID b = newSitter(null);
        Map<UUID, SitterStandingQuery.SitterStanding> m = query.getAll(List.of(a, b));
        assertThat(m).hasSize(2);
        assertThat(m.get(a).kycStatus()).isEqualTo(KycStatus.VERIFIED);
        assertThat(m.get(b).kycStatus()).isEqualTo(KycStatus.UNVERIFIED);
        List<UUID> many = new ArrayList<>();
        for (int i = 0; i < 201; i++) {
            many.add(UUID.randomUUID());
        }
        assertThatThrownBy(() -> query.getAll(many)).isInstanceOf(IllegalStateException.class);
        assertThat(query.getAll(many.subList(0, 200))).hasSize(200);
    }
}
