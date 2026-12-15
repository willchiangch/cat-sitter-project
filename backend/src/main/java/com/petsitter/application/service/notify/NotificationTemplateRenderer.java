package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationRenderException;
import com.samskivert.mustache.Mustache;
import com.samskivert.mustache.Template;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * 範本渲染（SD-NOTIFY §7.2，CQ-1：jmustache）。設定 {@code escapeHTML(false)}（輸出純文字，HTML 轉義只在 Email 組裝時做一次）、
 * {@code strictSections(false)}（區段引用的變數不存在 = 假值）、{@code emptyStringIsFalse(true)}；不設 {@code defaultValue} /
 * {@code nullValue}：區段外的 {@code {{name}}} 缺值 → {@link NotificationRenderException}（EX-14）。
 * 標題：控制字元換空白、合併連續空白、strip，超過 150 code point 截為 149 + 「…」。內容：保留換行、移除其他控制字元、strip 尾端換行。
 */
@Slf4j
@Component
public class NotificationTemplateRenderer {

    public static final int TITLE_MAX = 150;

    private static final Mustache.Compiler COMPILER = Mustache.compiler()
            .escapeHTML(false)
            .strictSections(false)
            .emptyStringIsFalse(true);

    public record Rendered(String title, String content) {
    }

    public Rendered render(String type, String titleTemplate, String contentTemplate, NotificationParams params) {
        NotificationParams p = params == null ? NotificationParams.empty() : params;
        Map<String, Object> ctx = p.toContext();
        try {
            Template title = COMPILER.compile(titleTemplate);
            Template content = COMPILER.compile(contentTemplate);
            warnUnusedKeys(type, p.keys(), title, content);
            return new Rendered(normalizeTitle(title.execute(ctx)), normalizeContent(content.execute(ctx)));
        } catch (RuntimeException e) {
            if (e instanceof NotificationRenderException nre) {
                throw nre;
            }
            // 例外訊息可能含參數值：只帶類型，cause 不進回應
            throw new NotificationRenderException(type, e);
        }
    }

    private static void warnUnusedKeys(String type, Set<String> keys, Template... templates) {
        if (keys.isEmpty()) {
            return;
        }
        Set<String> referenced = new HashSet<>();
        Mustache.Visitor visitor = new Mustache.Visitor() {
            @Override
            public void visitText(String text) {
            }

            @Override
            public void visitVariable(String name) {
                referenced.add(name);
            }

            @Override
            public boolean visitInclude(String name) {
                return false;
            }

            @Override
            public boolean visitSection(String name) {
                referenced.add(name);
                return true;
            }

            @Override
            public boolean visitInvertedSection(String name) {
                referenced.add(name);
                return true;
            }
        };
        for (Template t : templates) {
            t.visit(visitor);
        }
        for (String k : keys) {
            if (!referenced.contains(k)) {
                log.warn("notification param not referenced by template: type={} key={}", type, k);
            }
        }
    }

    static String normalizeTitle(String raw) {
        StringBuilder sb = new StringBuilder();
        raw.codePoints().forEach(cp -> sb.appendCodePoint(isControl(cp) ? ' ' : cp));
        String collapsed = sb.toString().replaceAll("\\s+", " ");
        String stripped = com.petsitter.application.common.text.TextRules.strip(collapsed);
        if (stripped.codePointCount(0, stripped.length()) > TITLE_MAX) {
            int end = stripped.offsetByCodePoints(0, TITLE_MAX - 1);
            stripped = stripped.substring(0, end) + "…";
        }
        return stripped;
    }

    static String normalizeContent(String raw) {
        StringBuilder sb = new StringBuilder();
        raw.codePoints().forEach(cp -> {
            if (cp == '\n' || !isControl(cp)) {
                sb.appendCodePoint(cp);
            }
        });
        String s = sb.toString();
        int end = s.length();
        while (end > 0 && s.charAt(end - 1) == '\n') {
            end--;
        }
        return s.substring(0, end);
    }

    /** U+0000–U+001F、U+007F、U+2028、U+2029。 */
    static boolean isControl(int cp) {
        return cp <= 0x1F || cp == 0x7F || cp == 0x2028 || cp == 0x2029;
    }
}
