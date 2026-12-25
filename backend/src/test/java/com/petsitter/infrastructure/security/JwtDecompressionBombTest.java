package com.petsitter.infrastructure.security;

import io.jsonwebtoken.CompressionException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.UnsupportedJwtException;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.SignatureException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * GHSA-j78m-9g88-c867（jjwt ≤ 0.13.0 JWE 無上限解壓縮）不可利用性驗證。
 *
 * <p>JwtUtils 只以 HMAC 金鑰驗 JWS（verifyWith + parseSignedClaims），未設定任何 JWE 解密金鑰。
 * 以「zip=DEF 但內容為非法 deflate 資料」的 token 探測：若解析器在驗章 / 解密之前就解壓縮，
 * 會拋 {@link CompressionException}；實際應在更早的階段被拒絕，證明未驗證的輸入不會進入解壓縮。
 */
@DisplayName("JWT 解壓縮炸彈（GHSA-j78m-9g88-c867）不可利用")
class JwtDecompressionBombTest {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final String GARBAGE = B64.encodeToString(new byte[] {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12});

    private JwtUtils jwtUtils;

    @BeforeEach
    void setUp() {
        jwtUtils = new JwtUtils();
        ReflectionTestUtils.setField(jwtUtils, "jwtSecret",
                "this-is-a-very-long-secret-key-for-testing-purposes-only-1234567890");
        ReflectionTestUtils.setField(jwtUtils, "jwtExpiration", 3600000L);
    }

    private static String header(String json) {
        return B64.encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    @DisplayName("JWE（RSA-OAEP、zip=DEF）在解壓縮前即被拒絕")
    void jweRejectedBeforeDecompression() {
        String jwe = String.join(".",
                header("{\"alg\":\"RSA-OAEP\",\"enc\":\"A128GCM\",\"zip\":\"DEF\"}"),
                GARBAGE, GARBAGE, GARBAGE, GARBAGE);

        assertThat(jwtUtils.validateToken(jwe)).isFalse();
        assertThatThrownBy(() -> jwtUtils.getClaims(jwe))
                .isNotInstanceOf(CompressionException.class)
                .isInstanceOf(UnsupportedJwtException.class);
    }

    @Test
    @DisplayName("以真實 RSA 公鑰加密、zip=DEF 的高壓縮 JWE 仍被拒絕（攻擊者已知公鑰的情境）")
    void realCompressedJweRejected() {
        KeyPair rsa = Jwts.SIG.RS256.keyPair().build();
        String jwe = Jwts.builder()
                .content(new byte[4 * 1024 * 1024]) // 4 MiB 全零，DEF 後約數 KB
                .compressWith(Jwts.ZIP.DEF)
                .encryptWith(rsa.getPublic(), Jwts.KEY.RSA_OAEP_256, Jwts.ENC.A128GCM)
                .compact();

        assertThat(jwtUtils.validateToken(jwe)).isFalse();
        assertThatThrownBy(() -> jwtUtils.getClaims(jwe))
                .isNotInstanceOf(CompressionException.class)
                .isInstanceOf(UnsupportedJwtException.class);
    }

    @Test
    @DisplayName("偽造簽章、zip=DEF 的 JWS 在驗章失敗時拒絕，不先解壓縮")
    void forgedCompressedJwsRejectedAtSignature() {
        String jws = String.join(".",
                header("{\"alg\":\"HS256\",\"zip\":\"DEF\"}"),
                GARBAGE, GARBAGE);

        assertThat(jwtUtils.validateToken(jws)).isFalse();
        assertThatThrownBy(() -> jwtUtils.getClaims(jws))
                .isNotInstanceOf(CompressionException.class)
                .isInstanceOf(SignatureException.class);
    }

    @Test
    @DisplayName("以其他金鑰正確簽章的壓縮 JWS 仍在驗章階段被拒")
    void compressedJwsSignedWithOtherKeyRejected() {
        String jws = Jwts.builder()
                .content(new byte[4 * 1024 * 1024])
                .compressWith(Jwts.ZIP.DEF)
                .signWith(Keys.hmacShaKeyFor(
                        "another-attacker-chosen-secret-key-of-sufficient-length-0987654321"
                                .getBytes(StandardCharsets.UTF_8)))
                .compact();

        assertThat(jwtUtils.validateToken(jws)).isFalse();
        assertThatThrownBy(() -> jwtUtils.getClaims(jws))
                .isNotInstanceOf(CompressionException.class)
                .isInstanceOf(SignatureException.class);
    }
}
