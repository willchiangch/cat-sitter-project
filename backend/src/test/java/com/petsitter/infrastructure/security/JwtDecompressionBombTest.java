package com.petsitter.infrastructure.security;

import com.nimbusds.jose.CompressionAlgorithm;
import com.nimbusds.jose.EncryptionMethod;
import com.nimbusds.jose.JWEAlgorithm;
import com.nimbusds.jose.JWEHeader;
import com.nimbusds.jose.JWEObject;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.DirectDecrypter;
import com.nimbusds.jose.crypto.DirectEncrypter;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.RSAEncrypter;
import com.nimbusds.jose.util.DeflateUtils;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeout;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;

/**
 * JWT 解壓縮炸彈防護（原 GHSA-j78m-9g88-c867 情境，換 Nimbus 後改為行為驗證）。
 *
 * <p>JwtUtils 只接受 3 段 HS256 JWS，且 header 帶 zip 一律拒絕。以 Mockito 靜態 mock
 * {@link DeflateUtils}（Nimbus 唯一的解壓縮入口）證明：不論 JWE 或帶 zip 的 JWS，
 * 驗證過程都不會呼叫解壓縮；另以時間上限確認高壓縮比 payload 不造成可觀的 CPU / 記憶體開銷。
 */
@DisplayName("JWT 解壓縮炸彈（zip header / JWE）一律拒絕且不解壓縮")
class JwtDecompressionBombTest {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final String SECRET = "this-is-a-very-long-secret-key-for-testing-purposes-only-1234567890";
    /** 64 MiB 全零，DEFLATE 後約 64 KB。 */
    private static final int BOMB_SIZE = 64 * 1024 * 1024;

    private JwtUtils jwtUtils;
    private MockedStatic<DeflateUtils> deflate;

    @BeforeEach
    void setUp() {
        jwtUtils = new JwtUtils();
        ReflectionTestUtils.setField(jwtUtils, "jwtSecret", SECRET);
        ReflectionTestUtils.setField(jwtUtils, "jwtExpiration", 3600000L);
    }

    @AfterEach
    void tearDown() {
        if (deflate != null) {
            deflate.close();
        }
    }

    /** 產生攻擊 token 之後才掛 mock，避免把產生階段的 compress 也算進去。 */
    private void watchDecompression() {
        deflate = Mockito.mockStatic(DeflateUtils.class, Mockito.CALLS_REAL_METHODS);
    }

    /** 兩個 overload 都要驗：Nimbus JWE 解密實際走 decompress(byte[], int)（內建上限）。 */
    private void assertNeverDecompressed() {
        deflate.verify(() -> DeflateUtils.decompress(any()), Mockito.never());
        deflate.verify(() -> DeflateUtils.decompress(any(), anyInt()), Mockito.never());
    }

    private static byte[] bomb() throws Exception {
        byte[] zeros = new byte[BOMB_SIZE];
        byte[] compressed = DeflateUtils.compress(zeros);
        assertThat(compressed.length).isLessThan(BOMB_SIZE / 100);
        return compressed;
    }

    private void assertRejectedFastWithoutDecompression(String token) {
        watchDecompression();
        // 同執行緒執行（MockedStatic 只攔截註冊執行緒），超時於結束後判定
        assertTimeout(Duration.ofSeconds(2), () -> {
            assertThat(jwtUtils.validateToken(token)).isFalse();
            assertThat(jwtUtils.parseVerified(token)).isEmpty();
        });
        assertNeverDecompressed();
    }

    @Test
    @DisplayName("以本服務正確金鑰簽章、zip=DEF、payload 為 64 MiB 壓縮炸彈的 JWS → 拒絕且未解壓縮")
    void compressedJwsSignedWithServiceKeyRejected() throws Exception {
        JWSHeader header = new JWSHeader.Builder(JWSAlgorithm.HS256).customParam("zip", "DEF").build();
        JWSObject jws = new JWSObject(header, new Payload(bomb()));
        jws.sign(new MACSigner(SECRET.getBytes(StandardCharsets.UTF_8)));

        assertRejectedFastWithoutDecompression(jws.serialize());
    }

    @Test
    @DisplayName("偽造簽章、zip=DEF 的 JWS → 拒絕且未解壓縮")
    void forgedCompressedJwsRejected() throws Exception {
        String garbage = B64.encodeToString(new byte[] {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12});
        String jws = String.join(".",
                B64.encodeToString("{\"alg\":\"HS256\",\"zip\":\"DEF\"}".getBytes(StandardCharsets.UTF_8)),
                B64.encodeToString(bomb()), garbage);

        assertRejectedFastWithoutDecompression(jws);
    }

    @Test
    @DisplayName("以真實 RSA 公鑰加密、zip=DEF 的 64 MiB 壓縮炸彈 JWE（攻擊者已知公鑰情境）→ 拒絕且未解壓縮")
    void realCompressedRsaJweRejected() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        RSAPublicKey pub = (RSAPublicKey) gen.generateKeyPair().getPublic();
        JWEHeader header = new JWEHeader.Builder(JWEAlgorithm.RSA_OAEP_256, EncryptionMethod.A128GCM)
                .compressionAlgorithm(CompressionAlgorithm.DEF).build();
        JWEObject jwe = new JWEObject(header, new Payload(new byte[BOMB_SIZE]));
        jwe.encrypt(new RSAEncrypter(pub));

        assertRejectedFastWithoutDecompression(jwe.serialize());
    }

    @Test
    @DisplayName("以本服務金鑰（dir + A256GCM）加密、zip=DEF 的 JWE → 拒絕且未解壓縮（不做 JWE 解密）")
    void compressedDirJweWithServiceKeyRejected() throws Exception {
        byte[] key = Arrays.copyOf(SECRET.getBytes(StandardCharsets.UTF_8), 32);
        JWEHeader header = new JWEHeader.Builder(JWEAlgorithm.DIR, EncryptionMethod.A256GCM)
                .compressionAlgorithm(CompressionAlgorithm.DEF).build();
        JWEObject jwe = new JWEObject(header, new Payload(new byte[BOMB_SIZE]));
        jwe.encrypt(new DirectEncrypter(key));

        assertRejectedFastWithoutDecompression(jwe.serialize());
    }

    @Test
    @DisplayName("JWE 形狀（RSA-OAEP、zip=DEF、內容為非法資料）→ 拒絕且未解壓縮")
    void garbageJweRejected() {
        String garbage = B64.encodeToString(new byte[] {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12});
        String jwe = String.join(".",
                B64.encodeToString("{\"alg\":\"RSA-OAEP\",\"enc\":\"A128GCM\",\"zip\":\"DEF\"}"
                        .getBytes(StandardCharsets.UTF_8)),
                garbage, garbage, garbage, garbage);

        assertRejectedFastWithoutDecompression(jwe);
    }
    @Test
    @DisplayName("對照組：同一顆 JWE 若真的走 Nimbus 解密，MockedStatic 會攔到 decompress（證明上面的 never() 有效）")
    void positiveControlMockObservesDecompression() throws Exception {
        byte[] key = Arrays.copyOf(SECRET.getBytes(StandardCharsets.UTF_8), 32);
        JWEHeader header = new JWEHeader.Builder(JWEAlgorithm.DIR, EncryptionMethod.A256GCM)
                .compressionAlgorithm(CompressionAlgorithm.DEF).build();
        JWEObject jwe = new JWEObject(header, new Payload(new byte[1024]));
        jwe.encrypt(new DirectEncrypter(key));
        String token = jwe.serialize();

        watchDecompression();
        JWEObject parsed = JWEObject.parse(token);
        parsed.decrypt(new DirectDecrypter(key));

        deflate.verify(() -> DeflateUtils.decompress(any(), anyInt()), Mockito.times(1));
        assertThat(jwtUtils.validateToken(token)).isFalse();
        deflate.verify(() -> DeflateUtils.decompress(any(), anyInt()), Mockito.times(1));
    }
}
