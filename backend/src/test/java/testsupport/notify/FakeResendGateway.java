package testsupport.notify;

import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SD-NOTIFY §10.1 Resend 替身：本機 HTTP server（JDK {@code HttpServer}），{@code OrderIntegrationTestBase} 以
 * {@code app.email.mode=RESEND} + {@code app.email.resend-endpoint} 指向它。可設定每個收件者的回應序列（狀態碼、延遲、
 * {@code Retry-After}），沒設定則回 200；記錄每次請求的標頭與 body。
 */
public final class FakeResendGateway {

    public record Reply(int status, long delayMillis, String retryAfter) {
        public static Reply of(int status) {
            return new Reply(status, 0, null);
        }

        public static Reply retryAfter(int status, String retryAfter) {
            return new Reply(status, 0, retryAfter);
        }

        public static Reply delayed(int status, long delayMillis) {
            return new Reply(status, delayMillis, null);
        }
    }

    public record Request(Instant at, String to, String idempotencyKey, String authorization, String body) {
    }

    private static final Pattern TO = Pattern.compile("\"to\"\\s*:\\s*\\[\\s*\"([^\"]+)\"");

    private final HttpServer server;
    private final List<Request> requests = new CopyOnWriteArrayList<>();
    /** 收件者 → 回應序列；序列用完後沿用最後一個（{@code sticky}）。 */
    private final Map<String, Deque<Reply>> scripts = new ConcurrentHashMap<>();
    private final Map<String, Reply> sticky = new ConcurrentHashMap<>();

    private static FakeResendGateway instance;

    public static synchronized FakeResendGateway instance() {
        if (instance == null) {
            instance = new FakeResendGateway();
        }
        return instance;
    }

    private FakeResendGateway() {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.createContext("/emails", exchange -> {
            String body;
            try (InputStream in = exchange.getRequestBody()) {
                body = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
            Matcher m = TO.matcher(body);
            String to = m.find() ? m.group(1) : "";
            requests.add(new Request(Instant.now(), to, exchange.getRequestHeaders().getFirst("Idempotency-Key"),
                    exchange.getRequestHeaders().getFirst("Authorization"), body));
            Reply reply = next(to);
            if (reply.delayMillis() > 0) {
                try {
                    Thread.sleep(reply.delayMillis());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            if (reply.retryAfter() != null) {
                exchange.getResponseHeaders().add("Retry-After", reply.retryAfter());
            }
            byte[] out = "{\"id\":\"fake\"}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(reply.status(), out.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(out);
            }
        });
        server.setExecutor(Executors.newCachedThreadPool());
        server.start();
    }

    private Reply next(String to) {
        Deque<Reply> q = scripts.get(to);
        if (q != null) {
            synchronized (q) {
                Reply r = q.poll();
                if (r != null) {
                    if (q.isEmpty()) {
                        sticky.put(to, r);
                    }
                    return r;
                }
            }
        }
        return sticky.getOrDefault(to, Reply.of(200));
    }

    public String endpoint() {
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/emails";
    }

    /** 設定某收件者的回應序列（用完後沿用最後一個）。 */
    public void script(String to, Reply... replies) {
        sticky.remove(to);
        Deque<Reply> q = new ArrayDeque<>(List.of(replies));
        scripts.put(to, q);
    }

    public void reset() {
        requests.clear();
        scripts.clear();
        sticky.clear();
    }

    public List<Request> requests() {
        return Collections.unmodifiableList(requests);
    }

    public List<Request> requestsTo(String to) {
        return requests.stream().filter(r -> r.to().equals(to)).toList();
    }
}
