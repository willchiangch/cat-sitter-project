package com.petsitter.architecture;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.petsitter.application.common.idempotency.IdempotencyService;
import com.petsitter.application.service.fulfill.VisitCommandService;
import com.petsitter.application.service.order.ModificationEvaluator;
import com.petsitter.application.service.order.ModificationPlanner;
import com.petsitter.application.service.order.ModificationPreviewService;
import com.petsitter.application.service.order.ModificationService;
import com.petsitter.application.service.order.OrderCronItemProcessor;
import com.petsitter.domain.model.order.ModificationRequest;
import com.petsitter.application.service.order.OrderCommandSupport;
import com.petsitter.application.service.order.OrderLockService;
import com.petsitter.application.service.order.OrderLogWriter;
import com.petsitter.application.service.order.OrderNotifier;
import com.petsitter.application.service.order.ServicePeriodResolver;
import com.petsitter.application.service.fulfill.VisitQueryService;
import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaMethodCall;
import org.springframework.data.repository.Repository;

import java.util.Set;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

/**
 * SD-ORDER §3.6.1「強制」（OrderAggregateArchTest）：
 * <ul>
 *   <li>訂單聚合 Repository（{@code domain.repository.order}）只准 {@code application.service.order} 依賴</li>
 *   <li>{@code IdempotencyRecordRepository} 只准共用冪等套件依賴（見 {@link SharedMechanismArchTest}）</li>
 *   <li>{@code VisitCommandService} 寫入方法只能由 order 套件與 SD-FULFILL 自身呼叫</li>
 *   <li>行程實體不得依賴訂單實體（SD-FULFILL §2.5 第 2 點）</li>
 *   <li>訂單服務不得依賴 SD-IDENTITY 的門禁 / 熟客名單 Repository 與實體，只能經 port（PRD-001 BR-28；SD-ORDER §10.3，2026-12-20）</li>
 *   <li>{@code ModificationRequest.setAgreedAt} 只能由 {@code ModificationService} 呼叫；builder 的 {@code agreedAt(...)} 只能由
 *       {@code OrderCronItemProcessor}（T9）與 {@code ModificationService} 呼叫（SD-ORDER M39，守 §3.3 endedReason 推導不變式）</li>
 *   <li>{@code VisitQueryService.effectiveServiceDateRanges} 只能由 {@code ServicePeriodResolver} 呼叫（SD-ORDER M41、R8-5，PRD-009 BR-27）</li>
 * </ul>
 */
@DisplayName("SD-ORDER §3.6.1 OrderAggregateArchTest（ArchUnit）")
class OrderAggregateArchTest {

    private static final JavaClasses MAIN = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("com.petsitter");

    @Test
    @DisplayName("訂單聚合 Repository 只被 application.service.order 依賴")
    void orderRepositoriesArePrivateToOrderService() {
        noClasses().that().resideOutsideOfPackages("com.petsitter.application.service.order..", "com.petsitter.domain.repository.order..")
                .should().dependOnClassesThat().resideInAPackage("com.petsitter.domain.repository.order..")
                .check(MAIN);
    }

    @Test
    @DisplayName("IdempotencyRecordRepository 只被 application.common.idempotency 依賴")
    void idempotencyRecordRepository() {
        noClasses().that().resideOutsideOfPackage("com.petsitter.application.common.idempotency..")
                .should().dependOnClassesThat()
                .haveFullyQualifiedName("com.petsitter.application.common.idempotency.IdempotencyRecordRepository")
                .check(MAIN);
    }

    @Test
    @DisplayName("VisitCommandService 只被 application.service.order 與 application.service.fulfill 呼叫")
    void visitCommandServiceCallers() {
        noClasses().that().resideOutsideOfPackages("com.petsitter.application.service.order..", "com.petsitter.application.service.fulfill..")
                .should().dependOnClassesThat()
                .haveFullyQualifiedName("com.petsitter.application.service.fulfill.VisitCommandService")
                .check(MAIN);
    }

    @Test
    @DisplayName("行程實體（domain.model.fulfill）不依賴訂單實體 Order")
    void visitDoesNotDependOnOrder() {
        noClasses().that().resideInAPackage("com.petsitter.domain.model.fulfill..")
                .should().dependOnClassesThat().haveFullyQualifiedName("com.petsitter.domain.model.order.Order")
                .check(MAIN);
    }

    @Test
    @DisplayName("PRD-001 BR-28 application.service.order 不依賴 GatekeeperRuleRepository / GatekeeperRule，只經 GatekeeperQuery / RegularListQuery port")
    void orderServiceUsesIdentityPortsOnly() {
        noClasses().that().resideInAPackage("com.petsitter.application.service.order..")
                .should().dependOnClassesThat().haveFullyQualifiedName("com.petsitter.domain.repository.GatekeeperRuleRepository")
                .orShould().dependOnClassesThat().haveFullyQualifiedName("com.petsitter.domain.model.GatekeeperRule")
                .check(MAIN);
    }

    @Test
    @DisplayName("PRD-020 AC-3.6 SD-ORDER M39：ModificationRequest.setAgreedAt 只能由 ModificationService 呼叫（E23；T9 以 builder 建列），守 §3.3 endedReason 推導不變式")
    void agreedAtSetterOnlyFromModificationService() {
        noClasses().that().doNotHaveFullyQualifiedName(ModificationService.class.getName())
                .should().callMethod(ModificationRequest.class, "setAgreedAt", java.time.OffsetDateTime.class)
                .because("endedReason=ADMIN_MEDIATED 以 status=REJECTED 且 agreed_at 非 null 推導（SD-ORDER §3.3），agreed_at 只能在 E23 同意時寫入")
                .check(MAIN);
        // 防空轉：setter 改名 / 移除時上面規則會永遠通過
        classes().that().haveFullyQualifiedName(ModificationService.class.getName())
                .should().callMethod(ModificationRequest.class, "setAgreedAt", java.time.OffsetDateTime.class)
                .check(MAIN);
    }

    /** Lombok {@code @SuperBuilder} 產生的 {@code ModificationRequest$ModificationRequestBuilder}（含 {@code ...BuilderImpl}）的 agreedAt(...)。 */
    private static final DescribedPredicate<JavaMethodCall> BUILDER_AGREED_AT = DescribedPredicate.describe(
            "ModificationRequest builder 的 agreedAt(...)",
            c -> c.getTargetOwner().getName().startsWith(ModificationRequest.class.getName() + "$") && c.getName().equals("agreedAt"));

    @Test
    @DisplayName("PRD-020 AC-3.6 SD-ORDER M39：ModificationRequest builder 的 agreedAt(...) 只能由 OrderCronItemProcessor（T9 SYSTEM 列）與 ModificationService 呼叫，守 §3.3 endedReason 推導不變式")
    void agreedAtBuilderOnlyFromCronAndModificationService() {
        noClasses().that().haveNameNotMatching(regex(Set.of(OrderCronItemProcessor.class.getName(), ModificationService.class.getName(),
                        ModificationRequest.class.getName())))
                .should().callMethodWhere(BUILDER_AGREED_AT)
                .because("endedReason=ADMIN_MEDIATED 以 status=REJECTED 且 agreed_at 非 null 推導（SD-ORDER §3.3），agreed_at 只能在 E23 / T9 寫入")
                .check(MAIN);
        // 防空轉：builder 方法改名 / Lombok 結構變動時上面規則會永遠通過
        classes().that().haveFullyQualifiedName(OrderCronItemProcessor.class.getName())
                .should().callMethodWhere(BUILDER_AGREED_AT)
                .check(MAIN);
    }

    /** 對 VisitQueryService（介面或其實作）的 effectiveServiceDateRanges 呼叫。 */
    private static final DescribedPredicate<JavaMethodCall> EFFECTIVE_RANGES = DescribedPredicate.describe(
            "VisitQueryService.effectiveServiceDateRanges(...)",
            c -> c.getName().equals("effectiveServiceDateRanges") && c.getTargetOwner().isAssignableTo(VisitQueryService.class));

    @Test
    @DisplayName("PRD-009 BR-27 SD-ORDER M41（R8-5）：VisitQueryService.effectiveServiceDateRanges 只能由 ServicePeriodResolver 呼叫（服務期間唯一計算處，無有效行程時的原預約首末日 fallback 不得繞過）")
    void effectiveServiceDateRangesOnlyFromServicePeriodResolver() {
        noClasses().that().doNotHaveFullyQualifiedName(ServicePeriodResolver.class.getName())
                .should().callMethodWhere(EFFECTIVE_RANGES)
                .because("E2 / E3 / E4 / E27 / E30 服務期間一律由 ServicePeriodResolver 計算（SD-ORDER §6.3「服務期間口徑」）")
                .check(MAIN);
        // 防空轉：方法改名 / 移除時上面規則會永遠通過
        classes().that().haveFullyQualifiedName(ServicePeriodResolver.class.getName())
                .should().callMethodWhere(EFFECTIVE_RANGES)
                .check(MAIN);
    }

    private static final Set<String> PREVIEW_PATH = Set.of(ModificationPreviewService.class.getName(),
            ModificationEvaluator.class.getName(), ModificationPlanner.class.getName());

    @Test
    @DisplayName("SD-ORDER §10.3 ModificationPreview (10)：試算路徑不依賴 OrderLockService / IdempotencyService / OrderLogWriter / OrderNotifier / VisitCommandService")
    void previewPathHasNoWriteCollaborators() {
        noClasses().that().haveNameMatching(regex(PREVIEW_PATH))
                .should().dependOnClassesThat().belongToAnyOf(OrderLockService.class, IdempotencyService.class, OrderLogWriter.class,
                        OrderNotifier.class, VisitCommandService.class)
                .check(MAIN);
    }

    @Test
    @DisplayName("SD-ORDER §10.3 ModificationPreview (10)：試算路徑不呼叫 Repository 寫入方法（save / delete / insert / update / flush），不呼叫冪等認領與取鎖")
    void previewPathCallsNoWrites() {
        DescribedPredicate<JavaMethodCall> repoWrite = DescribedPredicate.describe("Repository 寫入方法",
                c -> c.getTargetOwner().isAssignableTo(Repository.class)
                        && c.getName().matches("(save|delete|insert|update|flush|persist|merge).*"));
        DescribedPredicate<JavaMethodCall> lockOrClaim = DescribedPredicate.describe("OrderCommandSupport 認領 / 取鎖 / 完成",
                c -> c.getTargetOwner().isEquivalentTo(OrderCommandSupport.class)
                        && Set.of("claim", "inLockedTx", "complete").contains(c.getName()));
        noClasses().that().haveNameMatching(regex(PREVIEW_PATH)).should().callMethodWhere(repoWrite).check(MAIN);
        noClasses().that().haveNameMatching(regex(PREVIEW_PATH)).should().callMethodWhere(lockOrClaim).check(MAIN);
    }

    private static String regex(Set<String> names) {
        return "(" + String.join("|", names.stream().map(n -> n.replace(".", "\\.").replace("$", "\\$")).toList()) + ")(\\$.*)?";
    }
}
