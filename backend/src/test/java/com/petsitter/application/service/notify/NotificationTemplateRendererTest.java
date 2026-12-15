package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationRenderException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** SD-NOTIFY §7.2：jmustache 渲染（變數、區段、反向區段、清單、缺參數、標題截斷、控制字元）。 */
class NotificationTemplateRendererTest {

    private final NotificationTemplateRenderer renderer = new NotificationTemplateRenderer();

    private NotificationTemplateRenderer.Rendered render(String title, String content, NotificationParams p) {
        return renderer.render("T", title, content, p);
    }

    @Test
    @DisplayName("PRD-014 BR-8 變數替換且不做 HTML 轉義（轉義只在 Email 組裝）")
    void variables() {
        var r = render("您已婉拒 {{ownerName}} 的預約", "金額 {{amount}}",
                NotificationParams.of("ownerName", "<b>A&B</b>", "amount", NotificationParams.money(1800)));
        assertThat(r.title()).isEqualTo("您已婉拒 <b>A&B</b> 的預約");
        assertThat(r.content()).isEqualTo("金額 $ 1,800");
    }

    @Test
    @DisplayName("PRD-014 CQ-12 名稱區段：有值顯示名稱、缺值 / 空白退回「飼主」")
    void sectionsAndInverted() {
        String tpl = "{{#ownerName}}{{ownerName}}{{/ownerName}}{{^ownerName}}飼主{{/ownerName}} 已取消";
        assertThat(render(tpl, "x", NotificationParams.of("ownerName", "王小明")).title()).isEqualTo("王小明 已取消");
        assertThat(render(tpl, "x", NotificationParams.empty()).title()).isEqualTo("飼主 已取消");
        assertThat(render(tpl, "x", NotificationParams.of("ownerName", "   ")).title()).isEqualTo("飼主 已取消");
    }

    @Test
    @DisplayName("PRD-014 BR-8 清單區段逐項渲染")
    void list() {
        NotificationParams p = NotificationParams.of("visits", List.of(
                NotificationParams.of("serviceDate", LocalDate.of(2026, 12, 1)),
                NotificationParams.of("serviceDate", LocalDate.of(2026, 12, 2))));
        assertThat(render("t", "{{#visits}}- {{serviceDate}}\n{{/visits}}", p).content()).isEqualTo("- 2026-12-01\n- 2026-12-02");
    }

    @Test
    @DisplayName("PRD-014 EX-14 區段外變數缺值 → NotificationRenderException（訊息不含參數值）")
    void missingParam() {
        assertThatThrownBy(() -> render("嗨 {{name}}", "x", NotificationParams.of("other", "secret-value")))
                .isInstanceOf(NotificationRenderException.class)
                .satisfies(e -> assertThat(e.getMessage()).doesNotContain("secret-value"));
        assertThatThrownBy(() -> render("{{#a}}", "x", NotificationParams.empty())).isInstanceOf(NotificationRenderException.class);
    }

    @Test
    @DisplayName("PRD-014 BR-8 標題超過 150 code point 截為 149 + 「…」；剛好 150 不截")
    void titleTruncate() {
        String exact = "貓".repeat(150);
        assertThat(render(exact, "x", NotificationParams.empty()).title()).isEqualTo(exact);
        String t = render("😺".repeat(151), "x", NotificationParams.empty()).title();
        assertThat(t.codePointCount(0, t.length())).isEqualTo(150);
        assertThat(t).endsWith("😺…");
    }

    @Test
    @DisplayName("PRD-014 BR-7 控制字元：標題換空白並合併、內容保留換行並移除其他控制字元與尾端換行")
    void controlChars() {
        NotificationParams p = NotificationParams.of("n", "A\r\nB\tC D\u0000E");
        assertThat(render("{{n}}", "x", p).title()).isEqualTo("A B C D E");
        assertThat(render("t", "第一行\r\n第二行\u0007{{n}}\n\n", p).content()).isEqualTo("第一行\n第二行A\nBCDE");
    }
}
