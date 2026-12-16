package com.petsitter.architecture;

import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.domain.repository.NotificationPreferenceRepository;
import com.petsitter.domain.repository.NotificationRepository;
import com.petsitter.domain.repository.NotificationTemplateRepository;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.scheduling.annotation.Async;
import org.springframework.transaction.event.TransactionalEventListener;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.methods;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;

/** SD-NOTIFY §10.2 NotifyArchTest：通知寫入只有 enqueue 一個入口、通知 repository 只在 notify 套件、enqueue 不在交易外的監聽器呼叫。 */
@DisplayName("SD-NOTIFY NotifyArchTest")
class NotifyArchTest {

    private static final JavaClasses MAIN = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("com.petsitter");

    @Test
    @DisplayName("PRD-014 BR-1 三個通知 repository 只准 application.service.notify 依賴")
    void repositoriesOnlyInNotify() {
        noClasses().that().resideOutsideOfPackages("com.petsitter.application.service.notify..", "com.petsitter.domain.repository..")
                .should().dependOnClassesThat().belongToAnyOf(NotificationRepository.class, NotificationPreferenceRepository.class,
                        NotificationTemplateRepository.class)
                .check(MAIN);
    }

    @Test
    @DisplayName("PRD-014 BR-1 除 NotificationService 外沒有類別呼叫 NotificationRepository.save*；main 原始碼沒有 INSERT INTO notifications")
    void onlyEnqueueInserts() throws IOException {
        noClasses().that().doNotBelongToAnyOf(NotificationService.class)
                .should().callMethodWhere(com.tngtech.archunit.base.DescribedPredicate.describe("NotificationRepository.save*",
                        call -> call.getTargetOwner().isAssignableTo(NotificationRepository.class) && call.getName().startsWith("save")))
                .check(MAIN);
        Pattern insert = Pattern.compile("insert\\s+into\\s+notifications\\b", Pattern.CASE_INSENSITIVE);
        try (Stream<Path> files = Files.walk(Path.of("src", "main"))) {
            List<Path> offenders = files.filter(Files::isRegularFile)
                    .filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> {
                        try {
                            return insert.matcher(Files.readString(p)).find();
                        } catch (IOException e) {
                            throw new IllegalStateException(e);
                        }
                    }).toList();
            assertThat(offenders).isEmpty();
        }
    }

    @Test
    @DisplayName("PRD-014 BR-1 enqueue（MANDATORY）不得從 @TransactionalEventListener / @Async 方法呼叫")
    void enqueueNotFromListeners() {
        ArchCondition<JavaMethod> notCallEnqueue = new ArchCondition<>("not call NotificationService.enqueue") {
            @Override
            public void check(JavaMethod method, ConditionEvents events) {
                method.getMethodCallsFromSelf().stream()
                        .filter(c -> c.getTargetOwner().isAssignableTo(NotificationService.class) && c.getName().equals("enqueue"))
                        .forEach(c -> events.add(SimpleConditionEvent.violated(method, c.getDescription())));
            }
        };
        methods().that().areAnnotatedWith(TransactionalEventListener.class).or().areAnnotatedWith(Async.class)
                .should(notCallEnqueue).allowEmptyShould(true).check(MAIN);
    }

    @Test
    @DisplayName("SD-NOTIFY §2.4.3 NotificationQueryForTest 只准測試資料端點（interfaces.controller..*TestData*Controller）與 *TestDataService 依賴")
    void queryForTestOnlyFromTestData() {
        noClasses().that().doNotBelongToAnyOf(com.petsitter.application.service.notify.NotificationQueryForTest.class)
                .and().haveSimpleNameNotEndingWith("TestDataService")
                .and(com.tngtech.archunit.base.DescribedPredicate.not(
                        com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage("com.petsitter.interfaces.controller..")
                                .and(com.tngtech.archunit.core.domain.properties.HasName.Predicates.nameMatching(".*TestData.*Controller"))))
                .should().dependOnClassesThat().belongToAnyOf(com.petsitter.application.service.notify.NotificationQueryForTest.class)
                .because("SD-NOTIFY §2.4.3：test-data 端點專用查詢，正式流程不得讀它")
                .check(MAIN);
    }
}
