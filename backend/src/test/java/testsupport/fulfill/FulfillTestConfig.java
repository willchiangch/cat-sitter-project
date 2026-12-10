package testsupport.fulfill;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import testsupport.order.OrderTestConfig;

/** SD-FULFILL / SD-TRUST / SD-SUPPLY 整合測試：沿用訂單測試的 Clock，另以可程式化 fake 取代 MediaStorageService 與 PublicObjectStorage。 */
@TestConfiguration
@Import(OrderTestConfig.class)
public class FulfillTestConfig {

    @Bean
    @Primary
    public FakeMediaStorageService fakeMediaStorageService() {
        return new FakeMediaStorageService();
    }

    /** SD-SUPPLY 公開 bucket 替身（SP3 / SC1 / ST1 / cleanup）。 */
    @Bean
    @Primary
    public testsupport.supply.FakePublicObjectStorage fakePublicObjectStorage() {
        return new testsupport.supply.FakePublicObjectStorage();
    }
}
