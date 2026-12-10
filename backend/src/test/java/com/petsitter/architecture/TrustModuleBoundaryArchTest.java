package com.petsitter.architecture;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

/**
 * SD-TRUST §10.1 {@code TrustModuleBoundaryArchTest}：{@code kyc_*} Repository 只准信任風控模組使用；{@code KycTestSupport} 只准
 * test-data / cleanup 呼叫（SD-TRUST §2.5）。SD-SUPPLY 同理：公開檔案 Repository 只准供給模組、{@code PublicProfileTestSupport}
 * 只准 test-data / cleanup。{@code KycAuditLogRepository} 的 append-only 由 {@code AuditAppendOnlyArchTest} 涵蓋。
 */
@DisplayName("SD-TRUST §10.1 TrustModuleBoundaryArchTest（ArchUnit）")
class TrustModuleBoundaryArchTest {

    private static final JavaClasses MAIN = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("com.petsitter");

    @Test
    @DisplayName("SD-TRUST §2 kyc_* Repository（domain.repository.trust）只准 application.service.trust 依賴")
    void kycRepositoriesPrivate() {
        noClasses().that().resideOutsideOfPackages("com.petsitter.application.service.trust..", "com.petsitter.domain.repository.trust..")
                .should().dependOnClassesThat().resideInAPackage("com.petsitter.domain.repository.trust..")
                .check(MAIN);
    }

    @Test
    @DisplayName("SD-TRUST §2.5 KycTestSupport 只准 test-data（E2eTestSetupService）與 cleanup（E2eJourneyDataCleanupService）呼叫")
    void kycTestSupportCallers() {
        noClasses().that().resideOutsideOfPackage("com.petsitter.application.service.trust..")
                .and().doNotHaveFullyQualifiedName("com.petsitter.application.service.E2eTestSetupService")
                .and().doNotHaveFullyQualifiedName("com.petsitter.application.service.E2eJourneyDataCleanupService")
                .should().dependOnClassesThat().haveFullyQualifiedName("com.petsitter.application.service.trust.KycTestSupport")
                .check(MAIN);
    }

    @Test
    @DisplayName("SD-SUPPLY §2 公開檔案 Repository（domain.repository.supply）只准 application.service.supply 依賴；PublicProfileTestSupport 只准 test-data / cleanup")
    void supplyBoundaries() {
        noClasses().that().resideOutsideOfPackages("com.petsitter.application.service.supply..", "com.petsitter.domain.repository.supply..")
                .should().dependOnClassesThat().resideInAPackage("com.petsitter.domain.repository.supply..")
                .check(MAIN);
        noClasses().that().resideOutsideOfPackage("com.petsitter.application.service.supply..")
                .and().doNotHaveFullyQualifiedName("com.petsitter.application.service.E2eTestSetupService")
                .and().doNotHaveFullyQualifiedName("com.petsitter.application.service.E2eJourneyDataCleanupService")
                .should().dependOnClassesThat().haveFullyQualifiedName("com.petsitter.application.service.supply.PublicProfileTestSupport")
                .check(MAIN);
    }
}
