package com.petsitter.application.service.trust;

import com.petsitter.application.exception.KycErrorCode;
import com.petsitter.application.exception.KycException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.Map;

/**
 * K1 檔案內容檢查（SD-TRUST §6.3 K1、決策 14；NFR-003 SEC-FILE-3）：每檔先大小再 magic bytes；不採信 part 的
 * {@code Content-Type} 與檔名。JPEG = {@code FF D8 FF}、PNG = {@code 89 50 4E 47 0D 0A 1A 0A}；0 byte 視為格式不符。
 */
@Component
@RequiredArgsConstructor
public class KycFileInspector {

    public enum Format {
        JPEG("image/jpeg", "jpg"), PNG("image/png", "png");

        private final String contentType;
        private final String extension;

        Format(String contentType, String extension) {
            this.contentType = contentType;
            this.extension = extension;
        }

        public String contentType() {
            return contentType;
        }

        public String extension() {
            return extension;
        }
    }

    public record Inspected(byte[] bytes, Format format) {
    }

    private final KycSettings settings;

    /** 大小 → 格式；{@code field} 為錯誤 payload 的欄位名（{@code idCardFront} / {@code selfie}）。 */
    public Inspected inspect(String field, MultipartFile file) {
        long max = settings.getMaxFileBytes();
        if (file.getSize() > max) {
            throw new KycException(KycErrorCode.KYC_FILE_TOO_LARGE, Map.of("field", field, "maxBytes", max));
        }
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw KycException.validation(field);
        }
        if (bytes.length > max) {
            throw new KycException(KycErrorCode.KYC_FILE_TOO_LARGE, Map.of("field", field, "maxBytes", max));
        }
        Format format = detect(bytes);
        if (format == null) {
            throw new KycException(KycErrorCode.KYC_FILE_TYPE_UNSUPPORTED, Map.of("field", field));
        }
        return new Inspected(bytes, format);
    }

    /** 只看檔頭；其他（含 HTML、SVG、GIF、截斷檔頭、0 byte）→ null。 */
    public static Format detect(byte[] b) {
        if (b == null) {
            return null;
        }
        if (b.length >= 3 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8 && (b[2] & 0xFF) == 0xFF) {
            return Format.JPEG;
        }
        if (b.length >= 8 && (b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G'
                && b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A) {
            return Format.PNG;
        }
        return null;
    }
}
