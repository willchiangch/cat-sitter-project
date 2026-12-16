package com.petsitter.application.service;

import com.petsitter.application.service.notify.NotifySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** SD-NOTIFY §8.1 決策 15：app.email.mode Mock 開關。RESEND 模式缺 key → 啟動失敗；LOG 模式不呼叫外部、回 200 等效結果。 */
class EmailServiceModeTest {

    private static NotifySettings settings() {
        NotifySettings s = new NotifySettings();
        s.setConnectTimeout(Duration.ofSeconds(1));
        s.setRequestTimeout(Duration.ofSeconds(1));
        return s;
    }

    @Test
    @DisplayName("PRD-014 N-D5 RESEND 模式 + 空白 RESEND_API_KEY → 啟動失敗（不再「key 空白即視為已寄出」）")
    void resendWithoutKeyFailsFast() {
        for (String key : new String[]{"", "  ", null}) {
            EmailService svc = new EmailService(key, "noreply@example.test", EmailService.Mode.RESEND, "http://127.0.0.1:9/emails", settings());
            assertThatThrownBy(svc::validate).isInstanceOf(IllegalStateException.class).hasMessageNotContaining("noreply");
        }
        assertThatCode(new EmailService("k", "noreply@example.test", EmailService.Mode.RESEND, "http://127.0.0.1:9/emails", settings())::validate)
                .doesNotThrowAnyException();
    }

    @Test
    @DisplayName("PRD-014 N-D5 LOG 模式：不需 key、deliver 不連外並回 200")
    void logMode() {
        EmailService svc = new EmailService("", "noreply@example.test", EmailService.Mode.LOG, "http://127.0.0.1:9/emails", settings());
        assertThatCode(svc::validate).doesNotThrowAnyException();
        EmailDeliveryResult r = svc.deliver("a@b.test", "s", "<p>x</p>", "k");
        assertThat(r.status()).isEqualTo(200);
        assertThat(r.failure()).isEqualTo(EmailDeliveryResult.Failure.NONE);
    }

    @Test
    @DisplayName("PRD-014 D4 連線失敗 → NETWORK（不拋例外）")
    void networkFailure() {
        EmailService svc = new EmailService("k", "noreply@example.test", EmailService.Mode.RESEND, "http://127.0.0.1:9/emails", settings());
        assertThat(svc.deliver("a@b.test", "s", "<p>x</p>", "k").failure()).isEqualTo(EmailDeliveryResult.Failure.NETWORK);
    }
}
