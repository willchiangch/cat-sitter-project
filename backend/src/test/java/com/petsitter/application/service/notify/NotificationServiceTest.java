package com.petsitter.application.service.notify;

import com.petsitter.application.exception.InvalidNotificationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import javax.sql.DataSource;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

/** SD-NOTIFY §10.2：enqueue 傳播 MANDATORY、NotificationCommand 建構檢查（§2.4.1）。 */
class NotificationServiceTest {

    private static final UUID R = UUID.randomUUID();
    private static final UUID S = UUID.randomUUID();
    private static final UUID ORDER = UUID.randomUUID();

    private static NotificationCommand cmd(String role, UUID subject, UUID order, String link) {
        return new NotificationCommand(R, role, subject, "NEW_BOOKING_REQUEST", NotificationCategories.ORDER_AFFAIR, false, order,
                link, NotificationParams.empty());
    }

    @Test
    @DisplayName("PRD-014 BR-1 無交易呼叫 enqueue → IllegalTransactionStateException，不碰任何 repository")
    void enqueueWithoutTransactionThrows() {
        DataSource ds = mock(DataSource.class);
        NotificationService target = new NotificationService(null, null, null, null, null, null);
        ProxyFactory pf = new ProxyFactory(target);
        pf.setProxyTargetClass(true);
        pf.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(ds), new AnnotationTransactionAttributeSource()));
        NotificationService proxy = (NotificationService) pf.getProxy();

        assertThatThrownBy(() -> proxy.enqueue(cmd("SITTER", S, ORDER, "/sitter/orders/" + ORDER)))
                .isInstanceOf(IllegalTransactionStateException.class);
        verifyNoInteractions(ds);
    }

    @Test
    @DisplayName("PRD-014 BR-12 合法命令：有訂單有對象、無訂單無對象（平台通知）皆可建構")
    void validCommands() {
        assertThatCode(() -> cmd("SITTER", S, ORDER, "/sitter/orders/" + ORDER)).doesNotThrowAnyException();
        assertThatCode(() -> cmd("OWNER", null, null, "/sitter/kyc")).doesNotThrowAnyException();
        assertThatCode(() -> cmd("OWNER", S, null, "/owner/orders")).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "CLIENT", "ALL", "owner", ""})
    @DisplayName("PRD-014 BR-11 收件角色只能 OWNER / SITTER")
    void roleRejected(String role) {
        assertThatThrownBy(() -> cmd(role, S, ORDER, "/sitter/orders/x")).isInstanceOf(InvalidNotificationException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)",
            "/%09/evil.example", "%2F%2Fevil.example", "/a b", "/a\"b", "/<x>", "/訂單", "", "relative/path"})
    @DisplayName("PRD-014 BR-17 linkPath 六個惡意向量與其他非白名單字元 → 拒絕")
    void linkPathRejected(String link) {
        assertThatThrownBy(() -> cmd("SITTER", S, ORDER, link)).isInstanceOf(InvalidNotificationException.class);
    }

    @Test
    @DisplayName("PRD-014 BR-17 linkPath 超過 255 字元 → 拒絕；null → 拒絕")
    void linkPathLength() {
        assertThatThrownBy(() -> cmd("SITTER", S, ORDER, "/" + "a".repeat(255))).isInstanceOf(InvalidNotificationException.class);
        assertThatCode(() -> cmd("SITTER", S, ORDER, "/" + "a".repeat(254))).doesNotThrowAnyException();
        assertThatThrownBy(() -> cmd("SITTER", S, ORDER, null)).isInstanceOf(InvalidNotificationException.class);
    }

    @Test
    @DisplayName("PRD-014 BR-12 對象 = 收件者 → 拒絕（有 / 無關聯訂單）；有訂單無對象 → 拒絕")
    void subjectRules() {
        assertThatThrownBy(() -> cmd("SITTER", R, ORDER, "/sitter/orders/x")).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> cmd("SITTER", R, null, "/sitter/kyc")).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> cmd("SITTER", null, ORDER, "/sitter/orders/x")).isInstanceOf(InvalidNotificationException.class);
    }

    @Test
    @DisplayName("PRD-014 BR-9 類別不在五類內、type 空白、收件者 null → 拒絕")
    void otherFields() {
        assertThatThrownBy(() -> new NotificationCommand(R, "OWNER", null, "X", "FOO", false, null, "/owner/orders", null))
                .isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> new NotificationCommand(R, "OWNER", null, " ", "ORDER_AFFAIR", false, null, "/owner/orders", null))
                .isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> new NotificationCommand(null, "OWNER", null, "X", "ORDER_AFFAIR", false, null, "/owner/orders", null))
                .isInstanceOf(InvalidNotificationException.class);
    }
}
