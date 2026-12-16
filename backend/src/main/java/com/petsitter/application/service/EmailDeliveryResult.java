package com.petsitter.application.service;

/**
 * Outbox 投遞結果（SD-NOTIFY §4.3 呼叫、M-7）：{@code status} = HTTP 狀態碼（逾時 / 網路錯誤為 0）；
 * {@code retryAfter} = 回應的 {@code Retry-After} 標頭原值（可能為空，由 NC1 解析）；{@code failure} 區分逾時與網路錯誤。
 */
public record EmailDeliveryResult(int status, String retryAfter, Failure failure) {

    public enum Failure { NONE, TIMEOUT, NETWORK }

    public static EmailDeliveryResult http(int status, String retryAfter) {
        return new EmailDeliveryResult(status, retryAfter, Failure.NONE);
    }

    public static EmailDeliveryResult http(int status) {
        return http(status, null);
    }

    public static EmailDeliveryResult timeout() {
        return new EmailDeliveryResult(0, null, Failure.TIMEOUT);
    }

    public static EmailDeliveryResult network() {
        return new EmailDeliveryResult(0, null, Failure.NETWORK);
    }
}
