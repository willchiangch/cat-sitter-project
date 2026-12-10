package com.petsitter.trust;

import com.petsitter.application.exception.KycErrorCode;
import com.petsitter.application.exception.KycException;
import com.petsitter.application.service.trust.KycFileInspector;
import com.petsitter.application.service.trust.KycSettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("SD-TRUST KycFileInspectorTest（單元，magic bytes）")
class KycFileInspectorTest {

    private static byte[] b(int... v) {
        byte[] out = new byte[v.length];
        for (int i = 0; i < v.length; i++) {
            out[i] = (byte) v[i];
        }
        return out;
    }

    private static final byte[] JPEG = b(0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10);
    private static final byte[] PNG = b(0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0);

    private KycFileInspector inspector() {
        KycSettings settings = new KycSettings();
        ReflectionTestUtils.setField(settings, "maxFileBytes", 5_242_880L);
        return new KycFileInspector(settings);
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 magic bytes：JPEG / PNG 通過；HTML、SVG、GIF、截斷 JPEG、截斷 PNG、PNG 檔頭後接 HTML 以外的偽裝、0 byte 皆不通過")
    void detect() {
        assertThat(KycFileInspector.detect(JPEG)).isEqualTo(KycFileInspector.Format.JPEG);
        assertThat(KycFileInspector.detect(PNG)).isEqualTo(KycFileInspector.Format.PNG);
        assertThat(KycFileInspector.detect("<html></html>".getBytes(StandardCharsets.UTF_8))).isNull();
        assertThat(KycFileInspector.detect("<svg xmlns='x'/>".getBytes(StandardCharsets.UTF_8))).isNull();
        assertThat(KycFileInspector.detect("GIF89a".getBytes(StandardCharsets.US_ASCII))).isNull();
        assertThat(KycFileInspector.detect(b(0xFF, 0xD8))).isNull();
        assertThat(KycFileInspector.detect(b(0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A))).isNull();
        assertThat(KycFileInspector.detect(new byte[0])).isNull();
        assertThat(KycFileInspector.detect(null)).isNull();
        // 以檔頭為準：PNG 檔頭後接 HTML（polyglot）判定為 PNG，物件以 image/png 儲存與回應，瀏覽器不會當成 HTML
        byte[] polyglot = new byte[PNG.length + 6];
        System.arraycopy(PNG, 0, polyglot, 0, PNG.length);
        System.arraycopy("<html>".getBytes(StandardCharsets.US_ASCII), 0, polyglot, PNG.length, 6);
        assertThat(KycFileInspector.detect(polyglot)).isEqualTo(KycFileInspector.Format.PNG);
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 不採信宣告：Content-Type image/png、檔名 .PNG（大寫）的 HTML → 422 KYC_FILE_TYPE_UNSUPPORTED；JPEG 宣告為 png → JPEG")
    void ignoresDeclaredType() {
        KycFileInspector inspector = inspector();
        MockMultipartFile html = new MockMultipartFile("selfie", "x.PNG", "image/png", "<html/>".getBytes(StandardCharsets.UTF_8));
        assertThatThrownBy(() -> inspector.inspect("selfie", html)).isInstanceOf(KycException.class)
                .satisfies(e -> {
                    assertThat(((KycException) e).getCode()).isEqualTo(KycErrorCode.KYC_FILE_TYPE_UNSUPPORTED);
                    assertThat(((KycException) e).getPayload()).containsEntry("field", "selfie");
                });
        MockMultipartFile jpeg = new MockMultipartFile("idCardFront", "x.png", "image/png", JPEG);
        assertThat(inspector.inspect("idCardFront", jpeg).format()).isEqualTo(KycFileInspector.Format.JPEG);
        assertThat(KycFileInspector.Format.JPEG.extension()).isEqualTo("jpg");
        assertThat(KycFileInspector.Format.PNG.contentType()).isEqualTo("image/png");
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 大小先於格式：> 5,242,880 → KYC_FILE_TOO_LARGE（maxBytes）")
    void sizeFirst() {
        MockMultipartFile big = new MockMultipartFile("idCardFront", "x", "text/html", new byte[5_242_881]);
        assertThatThrownBy(() -> inspector().inspect("idCardFront", big))
                .satisfies(e -> {
                    assertThat(((KycException) e).getCode()).isEqualTo(KycErrorCode.KYC_FILE_TOO_LARGE);
                    assertThat(((KycException) e).getPayload()).containsEntry("maxBytes", 5_242_880L);
                });
    }
}
