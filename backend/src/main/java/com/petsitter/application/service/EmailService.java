package com.petsitter.application.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.petsitter.application.common.log.LogMask;
import com.petsitter.application.service.notify.NotifySettings;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Resend REST API（PRD-000 忘記密碼 {@link #sendEmail}；SD-NOTIFY NC1 {@link #deliver}）。GLOBAL §3.6 對外 HTTP 唯一列冊類別。
 * <p>
 * Mock 開關 {@code app.email.mode}（SD-NOTIFY §8.1、決策 15）：{@code LOG} 只記遮蔽後的收件者與主旨、回 200 等效結果；
 * {@code RESEND} 實際呼叫且 {@code RESEND_API_KEY} 必須非空，否則啟動失敗（取代「key 空白即視為已寄出」）。
 */
@Slf4j
@Service
public class EmailService {

    public enum Mode { RESEND, LOG }

    private final String apiKey;
    private final String fromAddress;
    private final Mode mode;
    private final URI endpoint;
    private final NotifySettings settings;
    private final HttpClient httpClient;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public EmailService(
            @Value("${app.email.resend-api-key:}") String apiKey,
            @Value("${app.email.from-address}") String fromAddress,
            @Value("${app.email.mode:LOG}") Mode mode,
            @Value("${app.email.resend-endpoint:https://api.resend.com/emails}") String endpoint,
            NotifySettings settings) {
        this.apiKey = apiKey;
        this.fromAddress = fromAddress;
        this.mode = mode;
        this.endpoint = URI.create(endpoint);
        this.settings = settings;
        this.httpClient = HttpClient.newBuilder().connectTimeout(settings.getConnectTimeout()).build();
    }

    @PostConstruct
    void validate() {
        if (mode == Mode.RESEND && (apiKey == null || apiKey.isBlank())) {
            throw new IllegalStateException("app.email.mode=RESEND requires RESEND_API_KEY");
        }
    }

    public void sendEmail(String to, String subject, String html) {
        if (mode == Mode.LOG) {
            log.info("[email LOG mode] 略過實際寄信。收件者: {}, 主旨: {}", LogMask.email(to), subject);
            return;
        }
        try {
            HttpResponse<String> response = httpClient.send(request(to, subject, html, null, Duration.ofSeconds(10)),
                    HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                log.error("Resend 寄信失敗，狀態碼: {}", response.statusCode());
            } else {
                log.info("已透過 Resend 寄出郵件給 {}", LogMask.email(to));
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("寄信被中斷，收件者: {}", LogMask.email(to));
        } catch (Exception e) {
            log.error("寄信時發生例外，收件者: {}，{}", LogMask.email(to), e.getClass().getSimpleName());
        }
    }

    /**
     * Outbox 投遞（SD-NOTIFY §4.3）：{@code Idempotency-Key = notification.id}；請求逾時 {@code app.notify.email.request-timeout}。
     * 不讀、不記回應 body（可能含收件者資訊，審查 R2-S1）。
     */
    public EmailDeliveryResult deliver(String to, String subject, String html, String idempotencyKey) {
        if (mode == Mode.LOG) {
            log.info("[email LOG mode] outbox 略過實際寄信。收件者: {}, 主旨: {}", LogMask.email(to), subject);
            return EmailDeliveryResult.http(200);
        }
        try {
            HttpResponse<Void> response = httpClient.send(request(to, subject, html, idempotencyKey, settings.getRequestTimeout()),
                    HttpResponse.BodyHandlers.discarding());
            return EmailDeliveryResult.http(response.statusCode(), response.headers().firstValue("Retry-After").orElse(null));
        } catch (HttpTimeoutException e) {
            return EmailDeliveryResult.timeout();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return EmailDeliveryResult.network();
        } catch (Exception e) {
            log.warn("outbox email delivery error: {}", e.getClass().getSimpleName());
            return EmailDeliveryResult.network();
        }
    }

    private HttpRequest request(String to, String subject, String html, String idempotencyKey, Duration timeout) throws Exception {
        String body = objectMapper.writeValueAsString(Map.of("from", fromAddress, "to", List.of(to), "subject", subject, "html", html));
        HttpRequest.Builder b = HttpRequest.newBuilder()
                .uri(endpoint)
                .header("Authorization", "Bearer " + apiKey)
                .header("Content-Type", "application/json")
                .timeout(timeout)
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (idempotencyKey != null) {
            b.header("Idempotency-Key", idempotencyKey);
        }
        return b.build();
    }
}
