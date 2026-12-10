package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PRD-018 AC-1.3 容器 multipart 上限需真實 servlet 容器（MockMvc 不經 multipart 解析器的大小限制）：以 RANDOM_PORT 啟動內嵌 Tomcat，
 * 以原始 socket 實送超限請求。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@DisplayName("SD-SUPPLY SitterAvatarIntegrationTest（SP3 容器 multipart 上限，真實 servlet 容器）")
class SitterAvatarMultipartLimitServletIntegrationTest extends SupplyIntegrationTestBase {

    @LocalServerPort
    private int port;

    private Res post(UUID sitterId, Map<String, byte[]> parts) throws Exception {
        String boundary = "----b" + UUID.randomUUID();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (Map.Entry<String, byte[]> p : parts.entrySet()) {
            out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + p.getKey().split("#")[0]
                    + "\"; filename=\"a.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            out.write(p.getValue());
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        byte[] body = out.toByteArray();
        // 原始 socket：Tomcat 超過 max-swallow-size 時會在回應後關閉連線，HttpClient 讀分塊回應會中斷；
        // 這裡另開執行緒送出 body（寫入錯誤忽略），主執行緒讀到 EOF 為止
        try (java.net.Socket socket = new java.net.Socket("localhost", port)) {
            socket.setSoTimeout(30_000);
            String head = "POST /api/sitter/profile/avatar HTTP/1.1\r\nHost: localhost:" + port + "\r\nAuthorization: "
                    + sitterToken(sitterId) + "\r\nContent-Type: multipart/form-data; boundary=" + boundary
                    + "\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n";
            Thread writer = new Thread(() -> {
                try {
                    java.io.OutputStream os = socket.getOutputStream();
                    os.write(head.getBytes(StandardCharsets.UTF_8));
                    os.write(body);
                    os.flush();
                } catch (java.io.IOException ignored) {
                    // 伺服器已回應並關閉：忽略
                }
            });
            writer.start();
            ByteArrayOutputStream resp = new ByteArrayOutputStream();
            java.io.InputStream in = socket.getInputStream();
            byte[] buf = new byte[8192];
            try {
                int n;
                while ((n = in.read(buf)) > 0) {
                    resp.write(buf, 0, n);
                }
            } catch (java.io.IOException ignored) {
                // 連線被重設：以已讀到的部分判斷
            }
            writer.join(30_000);
            String raw = resp.toString(StandardCharsets.UTF_8);
            int status = Integer.parseInt(raw.substring(9, 12));
            int open = raw.indexOf('{');
            int close = raw.lastIndexOf('}');
            return new Res(status, open >= 0 && close > open ? raw.substring(open, close + 1) : "");
        }
    }

    private record Res(int statusCode, String body) {
    }

    @Test
    @DisplayName("PRD-018 AC-1.3 單檔 20,971,521 bytes（> 20 MB）→ 400 VALIDATION_FAILED；兩個 part 各 11 MB（單檔未超、請求 > 21 MB）→ 400；容器內正常小檔 → 200")
    void containerLimits() throws Exception {
        UUID s = newSitter("VERIFIED");
        Res ok = post(s, Map.of("file", JPEG));
        assertThat(ok.statusCode()).isEqualTo(200);

        Res single = post(s, Map.of("file", Arrays.copyOf(JPEG, 20_971_521)));
        assertThat(single.statusCode()).isEqualTo(400);
        JsonNode b1 = json.readTree(single.body());
        assertThat(b1.get("code").asString()).isEqualTo("VALIDATION_FAILED");

        Map<String, byte[]> two = new LinkedHashMap<>();
        two.put("file#1", Arrays.copyOf(JPEG, 11 * 1_048_576));
        two.put("file#2", Arrays.copyOf(JPEG, 11 * 1_048_576));
        Res both = post(s, two);
        assertThat(both.statusCode()).isEqualTo(400);
        assertThat(json.readTree(both.body()).get("code").asString()).isEqualTo("VALIDATION_FAILED");
        assertThat(publicStorage.putCalls.get()).isEqualTo(1);
    }
}
