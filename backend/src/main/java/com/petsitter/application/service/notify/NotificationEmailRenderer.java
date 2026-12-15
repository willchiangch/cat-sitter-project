package com.petsitter.application.service.notify;

import com.petsitter.application.common.text.TextRules;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

/**
 * Email 內容組裝（SD-NOTIFY §4.4，BR-7）。主旨 = 站內標題經控制字元淨化；內文為固定版型（程式常數，決策 13）：
 * HTML 轉義後的站內內容（換行 → {@code <br>}）+「前往查看」連結。{@code href} = {@code app.frontend-base-url}（去尾端 /）
 * + {@code linkPath}（{@code enqueue} 已以字元白名單驗證），再做屬性轉義。不讀 {@code Host} / {@code X-Forwarded-Host}。
 */
@Component
public class NotificationEmailRenderer {

    public static final String FALLBACK_SUBJECT = "WhiskerWatch 通知";

    public record Email(String subject, String html) {
    }

    private final String baseUrl;

    @org.springframework.beans.factory.annotation.Autowired
    public NotificationEmailRenderer(NotifySettings settings) {
        this(settings.getFrontendBaseUrl());
    }

    NotificationEmailRenderer(String frontendBaseUrl) {
        String b = frontendBaseUrl == null ? "" : frontendBaseUrl.strip();
        while (b.endsWith("/")) {
            b = b.substring(0, b.length() - 1);
        }
        this.baseUrl = b;
    }

    public Email render(String title, String content, String linkPath) {
        return new Email(subject(title), html(content, linkPath));
    }

    static String subject(String title) {
        if (title == null) {
            return FALLBACK_SUBJECT;
        }
        StringBuilder sb = new StringBuilder();
        title.codePoints().forEach(cp -> sb.appendCodePoint(NotificationTemplateRenderer.isControl(cp) ? ' ' : cp));
        String s = TextRules.strip(sb.toString().replaceAll("\\s+", " "));
        return s == null || s.isEmpty() ? FALLBACK_SUBJECT : s;
    }

    String html(String content, String linkPath) {
        String body = HtmlUtils.htmlEscape(content == null ? "" : content, "UTF-8").replace("'", "&#39;")
                .replace("\r\n", "\n").replace("\n", "<br>");
        String href = HtmlUtils.htmlEscape(baseUrl + (linkPath == null ? "" : linkPath), "UTF-8").replace("'", "&#39;");
        return "<!DOCTYPE html><html><body style=\"font-family:sans-serif;line-height:1.6\">"
                + "<p>" + body + "</p>"
                + "<p><a href=\"" + href + "\">前往查看</a></p>"
                + "</body></html>";
    }
}
