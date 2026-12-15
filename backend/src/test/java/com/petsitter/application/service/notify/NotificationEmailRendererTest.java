package com.petsitter.application.service.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-NOTIFY §4.3 / §7.2：Email 主旨與 HTML 組裝（AC-1.3）。 */
class NotificationEmailRendererTest {

    private final NotificationEmailRenderer renderer = new NotificationEmailRenderer("https://wd-pet-sitter.web.app/");

    @Test
    @DisplayName("PRD-014 AC-1.3 內容中的 HTML 轉義、換行轉 <br>，不含可執行標籤")
    void escapesContent() {
        var email = renderer.render("t", "<img src=x onerror=alert(1)>\n第二行 'q' \"d\" &", "/sitter/orders/1");
        assertThat(email.html()).contains("&lt;img src=x onerror=alert(1)&gt;<br>第二行 &#39;q&#39; &quot;d&quot; &amp;")
                .doesNotContain("<img");
    }

    @Test
    @DisplayName("PRD-014 AC-1.3 主旨：CR / LF 在名稱中間 → 換空白、無 CR / LF；空主旨退回預設")
    void subject() {
        String s = NotificationEmailRenderer.subject("您已婉拒 <img src=x>\r\nBcc: x@evil 的預約");
        assertThat(s).doesNotContain("\r").doesNotContain("\n").isEqualTo("您已婉拒 <img src=x> Bcc: x@evil 的預約");
        assertThat(NotificationEmailRenderer.subject("\r\n ")).isEqualTo(NotificationEmailRenderer.FALLBACK_SUBJECT);
        assertThat(NotificationEmailRenderer.subject(null)).isEqualTo(NotificationEmailRenderer.FALLBACK_SUBJECT);
    }

    @Test
    @DisplayName("PRD-014 AC-1.3 連結 = base URL（去尾斜線）+ linkPath，「前往查看」，href 屬性轉義")
    void link() {
        assertThat(renderer.render("t", "c", "/sitter/orders/abc").html())
                .contains("<a href=\"https://wd-pet-sitter.web.app/sitter/orders/abc\">前往查看</a>");
        assertThat(renderer.render("t", "c", "/a\"><script>").html())
                .contains("href=\"https://wd-pet-sitter.web.app/a&quot;&gt;&lt;script&gt;\"").doesNotContain("<script>");
    }
}
