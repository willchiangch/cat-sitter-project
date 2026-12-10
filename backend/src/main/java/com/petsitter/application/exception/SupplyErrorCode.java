package com.petsitter.application.exception;

import org.springframework.http.HttpStatus;

/** 保母供給模組錯誤碼（SD-SUPPLY §6.5）。共用碼與 baseline 同名；模組碼五項定案。 */
public enum SupplyErrorCode {
    VALIDATION_FAILED(HttpStatus.BAD_REQUEST, "輸入資料格式不正確"),
    SUBSCRIPTION_LOCKED(HttpStatus.FORBIDDEN, "帳號目前無法變更公開檔案"),
    NOT_FOUND(HttpStatus.NOT_FOUND, "找不到資源"),
    FORBIDDEN_KEYWORD_DUPLICATE(HttpStatus.CONFLICT, "此敏感詞已存在"),
    PROFILE_FORBIDDEN_KEYWORD(HttpStatus.UNPROCESSABLE_CONTENT, "內容含有禁止輸入之文字"),
    PROFILE_INCOMPLETE(HttpStatus.UNPROCESSABLE_CONTENT, "請先填寫顯示名稱並儲存"),
    AVATAR_FILE_TYPE_UNSUPPORTED(HttpStatus.UNPROCESSABLE_CONTENT, "僅支援 JPG / PNG"),
    AVATAR_FILE_TOO_LARGE(HttpStatus.UNPROCESSABLE_CONTENT, "圖片不可超過 2 MB");

    private final HttpStatus status;
    private final String defaultMessage;

    SupplyErrorCode(HttpStatus status, String defaultMessage) {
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
