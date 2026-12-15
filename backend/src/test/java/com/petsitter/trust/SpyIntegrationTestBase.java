package com.petsitter.trust;

import com.petsitter.application.service.EmailService;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.application.service.supply.ForbiddenKeywordAuditWriter;
import com.petsitter.application.service.trust.KycAuditWriter;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * 需要注入失敗的整合測試共用基礎（SD-TRUST AC-1.6 / AC-2.8 / EX-19、SD-SUPPLY AC-3.8）：以 {@code @MockitoSpyBean} 包住真實 bean，
 * 個別測試以 {@code doThrow / doReturn} 注入失敗；所有子類別共用同一個 Spring context（spy 於每個測試後自動重設）。
 */
public abstract class SpyIntegrationTestBase extends TrustIntegrationTestBase {

    @MockitoSpyBean
    protected KycAuditWriter kycAuditWriter;

    @MockitoSpyBean
    protected NotificationService notificationService;

    @MockitoSpyBean
    protected EmailService emailService;

    @MockitoSpyBean
    protected ForbiddenKeywordAuditWriter forbiddenKeywordAuditWriter;

    @MockitoSpyBean
    protected com.petsitter.application.service.supply.PublicProfileRowLocker publicProfileRowLocker;

    /**
     * 取得 Spring AOP 代理後面的 Mockito spy：{@code @Transactional(MANDATORY)} 的 bean 若直接以代理 stub，代理的交易攔截器會在
     * stub 呼叫時先執行而拋例外，所以一律對 ultimate target stub。
     */
    protected static <T> T spy(T bean) {
        return org.springframework.test.util.AopTestUtils.getUltimateTargetObject(bean);
    }
}
