package com.petsitter.application.service.notify;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * SD-NOTIFY §10.2（改寫自舊 listener 版）：掃描 main 程式中送進 {@link NotificationCommand} 的連結樣板
 * （{@code "/owner/orders/" + id} 這類字串串接），把非字串片段代換成 UUID 後，逐一比對前端 {@code routes.tsx} 是否有對應路由。
 * 之後前端改路由、或後端寫錯連結都會在這裡紅。
 */
class NotificationListenerLinkTest {

    private static final Path ROUTES_TSX = Path.of("..", "frontend", "src", "routes.tsx");
    private static final Path MAIN = Path.of("src", "main", "java", "com", "petsitter", "application");
    /** 連結樣板：以 "/ 開頭的字串常值，後面可接 + 變數 / + 字串常值。 */
    private static final Pattern LINK_EXPR = Pattern.compile(
            "\"(/(?:owner|sitter|orders|care-notes|booking|visit-reports|admin)[^\"]*)\"((?:\\s*\\+\\s*(?:\"[^\"]*\"|[A-Za-z_][\\w.]*(?:\\(\\))?))*)");
    private static final Pattern PIECE = Pattern.compile("\"([^\"]*)\"|[A-Za-z_][\\w.]*(?:\\(\\))?");

    private static List<Pattern> frontendRoutes;

    @BeforeAll
    static void loadFrontendRoutes() throws IOException {
        assertThat(ROUTES_TSX).as("需要 monorepo 同層的 frontend/src/routes.tsx").exists();
        Matcher m = Pattern.compile("path=\"([^\"]+)\"").matcher(Files.readString(ROUTES_TSX));
        frontendRoutes = new ArrayList<>();
        while (m.find()) {
            frontendRoutes.add(Pattern.compile("^" + m.group(1).replaceAll(":[A-Za-z]+", "[^/]+") + "$"));
        }
        assertThat(frontendRoutes).as("routes.tsx 應解析出路由").hasSizeGreaterThan(10);
    }

    /** 只看會建立通知的檔案（引用 NotificationCommand）。 */
    private static Set<String> sampleLinks() throws IOException {
        Set<String> links = new LinkedHashSet<>();
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                String src = Files.readString(f);
                if (!src.contains("NotificationCommand") || f.getFileName().toString().equals("NotificationCommand.java")) {
                    continue;
                }
                Matcher m = LINK_EXPR.matcher(src);
                while (m.find()) {
                    StringBuilder link = new StringBuilder(m.group(1));
                    Matcher p = PIECE.matcher(m.group(2));
                    while (p.find()) {
                        link.append(p.group(1) != null ? p.group(1) : UUID.randomUUID().toString());
                    }
                    links.add(link.toString());
                }
            }
        }
        return links;
    }

    @Test
    @DisplayName("PRD-014 BR-3 每個 enqueue 呼叫點的 linkPath 樣板都對應 frontend/src/routes.tsx 的路由")
    void everyEnqueueLinkIsFrontendRoute() throws IOException {
        Set<String> links = sampleLinks();
        // 至少涵蓋訂單 / 行程 / 異動 / 照護日誌 / KYC / 停權 / 記事本 / 信任圈 / 推薦 共 10 種樣板
        assertThat(links.stream().map(l -> l.replaceAll("[0-9a-f-]{36}", "{id}")).distinct())
                .contains("/owner/orders/{id}", "/sitter/orders/{id}", "/orders/{id}/modifications/{id}",
                        "/sitter/orders/{id}/visits/{id}", "/orders/{id}/visits/{id}/care-log", "/sitter/kyc",
                        "/owner/orders", "/care-notes/view/{id}/{id}", "/sitter/trust-circle", "/booking/{id}");
        for (String link : links) {
            assertThat(link).doesNotStartWith("/client/");
            assertThat(frontendRoutes)
                    .as("linkPath %s 必須對應 frontend/src/routes.tsx 的某條路由", link)
                    .anyMatch(p -> p.matcher(link).matches());
            new NotificationCommand(UUID.randomUUID(), "OWNER", null, "X", NotificationCategories.ORDER_AFFAIR, false, null, link,
                    NotificationParams.empty()); // 樣板也要通過 LINK_PATH 檢查
        }
    }
}
