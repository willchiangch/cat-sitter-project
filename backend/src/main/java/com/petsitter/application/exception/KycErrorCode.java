package com.petsitter.application.exception;

import org.springframework.http.HttpStatus;

/** 信任風控模組錯誤碼（SD-TRUST §6.6）。共用碼與 baseline 同名；模組碼三項定案。 */
public enum KycErrorCode {
    VALIDATION_FAILED(HttpStatus.BAD_REQUEST, "輸入資料格式不正確"),
    NOT_FOUND(HttpStatus.NOT_FOUND, "找不到資源"),
    KYC_STATE_CONFLICT(HttpStatus.CONFLICT, "目前認證狀態無法執行此操作"),
    KYC_FILE_TYPE_UNSUPPORTED(HttpStatus.UNPROCESSABLE_CONTENT, "僅支援 JPG / PNG"),
    KYC_FILE_TOO_LARGE(HttpStatus.UNPROCESSABLE_CONTENT, "檔案不可超過 5 MB");

    private final HttpStatus status;
    private final String defaultMessage;

    KycErrorCode(HttpStatus status, String defaultMessage) {
        this.status = status;
        this.defaultMessage = defaultMessage;
    }

    public HttpStatus status() {
        return status;
    }

    public String defaultMessage() {
        return defaultMessage;
    }
}
