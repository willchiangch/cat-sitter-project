package com.petsitter.notify;

import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationTemplateRenderer;
import com.petsitter.order.OrderIntegrationTestBase;
import com.samskivert.mustache.Mustache;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-NOTIFY §7.3 範本種子：每列可渲染、程式中所有類型常數都有範本列、ACCOUNT_AUTH 皆 mandatory。 */
@DisplayName("SD-NOTIFY NotificationTemplateSeedTest")
class NotificationTemplateSeedTest extends OrderIntegrationTestBase {

    private static final Path MAIN = Path.of("src", "main", "java", "com", "petsitter", "application");
    /** 通知呼叫的起點（notifier 方法、NotificationCommand 建構、各 Notifier 內部 send / notify）。 */
    private static final Pattern CALL = Pattern.compile("(?:[nN]otifier\\.[a-zA-Z]+\\(|new NotificationCommand\\(|\\bsend\\(|\\bnotify\\()");
    private static final Pattern TYPE_LITERAL = Pattern.compile("\"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\"");
    private static final Set<String> NOT_TYPES = Set.of("ORDER_AFFAIR", "ACCOUNT_AUTH", "SUBSCRIPTION_MAINTENANCE", "SERVICE_RECORD");

    @Autowired
    private NotificationTemplateRenderer renderer;

    private static Set<String> referencedNames(String template) {
        Set<String> names = new HashSet<>();
        Mustache.compiler().compile(template).visit(new Mustache.Visitor() {
            public void visitText(String text) {
            }

            public void visitVariable(String name) {
                names.add(name);
            }

            public boolean visitInclude(String name) {
                return false;
            }

            public boolean visitSection(String name) {
                names.add(name);
                return true;
            }

            public boolean visitInvertedSection(String name) {
                names.add(name);
                return true;
            }
        });
        return names;
    }

    @Test
    @DisplayName("PRD-014 BR-8 §7.3 59 列；每列帶齊參數可渲染（標題非空、≤ 150）、只帶空參數時區段寫法的名稱不報錯")
    void everyRowRenders() {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM notification_templates ORDER BY type");
        assertThat(rows).hasSize(59);
        for (Map<String, Object> r : rows) {
            String type = (String) r.get("type");
            String title = (String) r.get("title_template");
            String content = (String) r.get("content_template");
            Set<String> names = referencedNames(title);
            names.addAll(referencedNames(content));
            NotificationParams p = NotificationParams.empty();
            for (String name : names) {
                if (name.equals("visits")) {
                    p = p.with(name, List.of(NotificationParams.of("serviceDate", LocalDate.of(2026, 12, 1)).with("name", "早上餵食")));
                } else if (!names.contains("visits") || !(name.equals("serviceDate") || name.equals("name"))) {
                    p = p.with(name, "值" + name);
                }
            }
            NotificationTemplateRenderer.Rendered out = renderer.render(type, title, content, p);
            assertThat(out.title()).as(type).isNotBlank();
            assertThat(out.title().codePointCount(0, out.title().length())).as(type).isLessThanOrEqualTo(150);
            assertThat(out.content()).as(type).isNotBlank().doesNotContain("{{");
        }
    }

    @Test
    @DisplayName("PRD-020 BR-13 / SD-NOTIFY §5.4 ORDER_MEDIATED（V20261224_10，ACTIVE）：outcomeLabel=已結案 / 已取消 → 「平台已完成此訂單的調解，結果：已結案 / 已取消」；缺值（舊程式不帶參數）→ 舊文字「平台已完成此訂單的調解」不拋例外")
    void orderMediatedOutcomeLabel() {
        Map<String, Object> row = jdbc.queryForMap("SELECT title_template, content_template, lifecycle, category, mandatory FROM notification_templates "
                + "WHERE type = 'ORDER_MEDIATED'");
        assertThat(row).containsEntry("lifecycle", "ACTIVE").containsEntry("category", "ORDER_AFFAIR").containsEntry("mandatory", false);
        String title = (String) row.get("title_template");
        String content = (String) row.get("content_template");
        assertThat(renderer.render("ORDER_MEDIATED", title, content, NotificationParams.of("outcomeLabel", "已結案")).content())
                .isEqualTo("平台已完成此訂單的調解，結果：已結案");
        assertThat(renderer.render("ORDER_MEDIATED", title, content, NotificationParams.of("outcomeLabel", "已取消")).content())
                .isEqualTo("平台已完成此訂單的調解，結果：已取消");
        NotificationTemplateRenderer.Rendered empty = renderer.render("ORDER_MEDIATED", title, content, NotificationParams.empty());
        assertThat(empty.content()).isEqualTo("平台已完成此訂單的調解");
        assertThat(empty.title()).isEqualTo("平台已完成調解");
    }

    @Test
    @DisplayName("PRD-014 BR-2 / BR-8 ACCOUNT_AUTH 範本皆 mandatory；SUPPLEMENT_VOIDED_BY_ADMIN 為 mandatory（PRD-024 BR-15）")
    void accountAuthMandatory() {
        assertThat(count("SELECT count(*) FROM notification_templates WHERE category = 'ACCOUNT_AUTH' AND NOT mandatory")).isZero();
        assertThat(jdbc.queryForObject("SELECT mandatory FROM notification_templates WHERE type = 'SUPPLEMENT_VOIDED_BY_ADMIN'", Boolean.class))
                .isTrue();
    }

    @Test
    @DisplayName("PRD-014 BR-8 程式中每個傳給 enqueue 的通知類型常數都有範本列（缺列 → 正式站 500）")
    void everyCodeTypeHasTemplate() throws IOException {
        Set<String> used = new TreeSet<>();
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                String src = Files.readString(f);
                Matcher call = CALL.matcher(src);
                while (call.find()) {
                    int end = src.indexOf(';', call.end());
                    Matcher lit = TYPE_LITERAL.matcher(src.substring(call.end(), end < 0 ? src.length() : end));
                    while (lit.find()) {
                        if (!NOT_TYPES.contains(lit.group(1))) {
                            used.add(lit.group(1));
                        }
                    }
                }
            }
        }
        assertThat(used).as("掃描應找到訂單、行程、KYC、記事本、信任圈等類型").hasSizeGreaterThan(40);
        Set<String> seeded = new HashSet<>(jdbc.queryForList("SELECT type FROM notification_templates", String.class));
        assertThat(seeded).containsAll(used);
    }
}
