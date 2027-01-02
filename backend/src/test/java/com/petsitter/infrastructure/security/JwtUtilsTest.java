package com.petsitter.infrastructure.security;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.KeyLengthException;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.util.Base64;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("JwtUtils 核心功能測試")
class JwtUtilsTest {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    private JwtUtils jwtUtils;
    private final String secret = "this-is-a-very-long-secret-key-for-testing-purposes-only-1234567890";

    @BeforeEach
    void setUp() {
        jwtUtils = new JwtUtils();
        ReflectionTestUtils.setField(jwtUtils, "jwtSecret", secret);
        ReflectionTestUtils.setField(jwtUtils, "jwtExpiration", 3600000L); // 1 hour
    }

    private byte[] key() {
        return secret.getBytes(StandardCharsets.UTF_8);
    }

    private static JWTClaimsSet validClaims() {
        return new JWTClaimsSet.Builder()
                .subject("attacker@test.com")
                .claim("role", "ADMIN")
                .claim("userId", UUID.randomUUID().toString())
                .issueTime(new Date())
                .expirationTime(new Date(System.currentTimeMillis() + 3_600_000L))
                .build();
    }

    /** 以本服務的正確金鑰簽章，只變更 header，證明拒絕是因 header 而非簽章。 */
    private String signWithServiceKey(JWSHeader header, JWTClaimsSet claims) throws JOSEException {
        SignedJWT jwt = new SignedJWT(header, claims);
        jwt.sign(new MACSigner(key()));
        return jwt.serialize();
    }

    @Test
    @DisplayName("應能成功生成並解析 Token")
    void should_GenerateAndParseToken_Successfully() {
        // Given
        String email = "test@example.com";
        String role = "SITTER";

        // When
        String token = jwtUtils.generateToken(email, role, new HashMap<>(), 3600000L);
        String parsedEmail = jwtUtils.getEmailFromToken(token);
        JWTClaimsSet claims = jwtUtils.getClaims(token);

        // Then
        assertThat(token).isNotBlank();
        assertThat(parsedEmail).isEqualTo(email);
        assertThat(claims.getClaim("role")).isEqualTo(role);
    }

    @Test
    @DisplayName("合法 HS256：validateToken true，claim 名稱 / 內容與 jjwt 時期相同（sub、role、userId、iat、exp），header 只有 alg")
    void validHs256TokenHasExpectedClaims() throws Exception {
        String userId = UUID.randomUUID().toString();
        long before = System.currentTimeMillis() / 1000 * 1000;

        String token = jwtUtils.generateToken("owner@test.com", "OWNER", Map.of("userId", userId), 3_600_000L);

        assertThat(token.split("\\.", -1)).hasSize(3);
        assertThat(jwtUtils.validateToken(token)).isTrue();

        SignedJWT parsed = SignedJWT.parse(token);
        assertThat(parsed.getHeader().getAlgorithm()).isEqualTo(JWSAlgorithm.HS256);
        assertThat(parsed.getHeader().getIncludedParams()).containsExactly("alg");

        JWTClaimsSet claims = jwtUtils.getClaims(token);
        assertThat(claims.getClaims().keySet()).containsExactlyInAnyOrder("sub", "role", "userId", "iat", "exp");
        assertThat(claims.getSubject()).isEqualTo("owner@test.com");
        assertThat(claims.getStringClaim("role")).isEqualTo("OWNER");
        assertThat(claims.getStringClaim("userId")).isEqualTo(userId);
        assertThat(claims.getIssueTime().getTime()).isGreaterThanOrEqualTo(before);
        assertThat(claims.getExpirationTime().getTime() - claims.getIssueTime().getTime()).isEqualTo(3_600_000L);
    }

    @Test
    @DisplayName("過期的 Token 驗證應失敗")
    void should_Fail_When_TokenIsExpired() throws InterruptedException {
        // Given: 設定 1 毫秒過期
        String token = jwtUtils.generateToken("expired@test.com", "OWNER", new HashMap<>(), 1L);

        Thread.sleep(5); // 等待過期

        // When
        boolean isValid = jwtUtils.validateToken(token);

        // Then
        assertThat(isValid).isFalse();
    }

    @Test
    @DisplayName("exp 已過（正確金鑰簽章、時鐘容忍 0）→ false；缺 exp → false；nbf 在未來 → false")
    void expiredMissingExpAndFutureNbfRejected() throws Exception {
        JWTClaimsSet expired = new JWTClaimsSet.Builder(validClaims())
                .expirationTime(new Date(System.currentTimeMillis() - 1_000L)).build();
        JWTClaimsSet noExp = new JWTClaimsSet.Builder(validClaims()).expirationTime(null).build();
        JWTClaimsSet futureNbf = new JWTClaimsSet.Builder(validClaims())
                .notBeforeTime(new Date(System.currentTimeMillis() + 60_000L)).build();
        JWSHeader hs256 = new JWSHeader(JWSAlgorithm.HS256);

        assertThat(jwtUtils.validateToken(signWithServiceKey(hs256, expired))).isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(hs256, noExp))).isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(hs256, futureNbf))).isFalse();
    }

    @Test
    @DisplayName("無效的簽名驗證應失敗")
    void should_Fail_When_SignatureIsInvalid() {
        // Given
        String token = jwtUtils.generateToken("valid@test.com", "OWNER", new HashMap<>(), 3600000L);
        String invalidToken = token + "corrupted";

        // When
        boolean isValid = jwtUtils.validateToken(invalidToken);

        // Then
        assertThat(isValid).isFalse();
    }

    @Test
    @DisplayName("竄改簽章位元 / 竄改 payload / 其他金鑰簽章 → false")
    void tamperedSignatureOrPayloadRejected() throws Exception {
        String token = jwtUtils.generateToken("valid@test.com", "OWNER", Map.of(), 3_600_000L);
        String[] parts = token.split("\\.");

        byte[] sig = Base64.getUrlDecoder().decode(parts[2]);
        sig[0] ^= 0x01;
        String flippedSig = parts[0] + "." + parts[1] + "." + B64.encodeToString(sig);

        String forgedPayload = B64.encodeToString(
                validClaims().toString().getBytes(StandardCharsets.UTF_8));
        String tamperedPayload = parts[0] + "." + forgedPayload + "." + parts[2];

        SignedJWT otherKey = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), validClaims());
        otherKey.sign(new MACSigner("another-attacker-chosen-secret-key-of-sufficient-length-0987654321"
                .getBytes(StandardCharsets.UTF_8)));

        assertThat(jwtUtils.validateToken(flippedSig)).isFalse();
        assertThat(jwtUtils.validateToken(tamperedPayload)).isFalse();
        assertThat(jwtUtils.validateToken(otherKey.serialize())).isFalse();
    }

    @Test
    @DisplayName("alg=none（無簽章 / 附任意簽章）→ false")
    void algNoneRejected() {
        String unsecured = new PlainJWT(validClaims()).serialize(); // header {"alg":"none"}，結尾為 "."
        String noneWithSig = unsecured + B64.encodeToString(new byte[32]);
        String noneUpper = B64.encodeToString("{\"alg\":\"NONE\"}".getBytes(StandardCharsets.UTF_8))
                + "." + unsecured.split("\\.")[1] + ".";

        assertThat(jwtUtils.validateToken(unsecured)).isFalse();
        assertThat(jwtUtils.validateToken(noneWithSig)).isFalse();
        assertThat(jwtUtils.validateToken(noneUpper)).isFalse();
    }

    @Test
    @DisplayName("HS384 / HS512（同一把金鑰正確簽章）→ false：只接受 HS256")
    void otherHmacAlgorithmsRejected() throws Exception {
        assertThat(jwtUtils.validateToken(signWithServiceKey(new JWSHeader(JWSAlgorithm.HS384), validClaims())))
                .isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(new JWSHeader(JWSAlgorithm.HS512), validClaims())))
                .isFalse();
    }

    @Test
    @DisplayName("RS256（攻擊者自有 RSA 金鑰簽章）→ false")
    void rs256Rejected() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        KeyPair rsa = gen.generateKeyPair();
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), validClaims());
        jwt.sign(new RSASSASigner(rsa.getPrivate()));

        assertThat(jwtUtils.validateToken(jwt.serialize())).isFalse();
    }

    @Test
    @DisplayName("任何非 3 段 token（JWE 5 段、2 段、4 段）→ false")
    void nonThreePartTokensRejected() {
        String g = B64.encodeToString(new byte[] {1, 2, 3, 4});
        String jweHeader = B64.encodeToString(
                "{\"alg\":\"dir\",\"enc\":\"A128GCM\"}".getBytes(StandardCharsets.UTF_8));

        assertThat(jwtUtils.validateToken(String.join(".", jweHeader, "", g, g, g))).isFalse();
        assertThat(jwtUtils.validateToken(String.join(".", jweHeader, g, g, g, g))).isFalse();
        assertThat(jwtUtils.validateToken(String.join(".", g, g))).isFalse();
        assertThat(jwtUtils.validateToken(String.join(".", g, g, g, g))).isFalse();
    }

    @Test
    @DisplayName("HS256 header 帶 zip（正確金鑰簽章）→ false")
    void zipHeaderRejected() throws Exception {
        JWSHeader header = new JWSHeader.Builder(JWSAlgorithm.HS256).customParam("zip", "DEF").build();
        assertThat(jwtUtils.validateToken(signWithServiceKey(header, validClaims()))).isFalse();
    }

    @Test
    @DisplayName("HS256 header 帶 kid / jku / jwk / x5u（正確金鑰簽章）→ false")
    void externalKeyHeadersRejected() throws Exception {
        JWSHeader kid = new JWSHeader.Builder(JWSAlgorithm.HS256).keyID("../../attacker").build();
        JWSHeader jku = new JWSHeader.Builder(JWSAlgorithm.HS256)
                .jwkURL(URI.create("https://attacker.example/jwks.json")).build();
        JWSHeader x5u = new JWSHeader.Builder(JWSAlgorithm.HS256)
                .x509CertURL(URI.create("https://attacker.example/cert.pem")).build();
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        JWSHeader jwk = new JWSHeader.Builder(JWSAlgorithm.HS256)
                .jwk(new RSAKey.Builder((RSAPublicKey) gen.generateKeyPair().getPublic()).build()).build();

        assertThat(jwtUtils.validateToken(signWithServiceKey(kid, validClaims()))).isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(jku, validClaims()))).isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(x5u, validClaims()))).isFalse();
        assertThat(jwtUtils.validateToken(signWithServiceKey(jwk, validClaims()))).isFalse();
    }

    @Test
    @DisplayName("header typ=JWT 的 HS256 仍接受（不影響外部工具產生的合法 token）")
    void typJwtAccepted() throws Exception {
        JWSHeader header = new JWSHeader.Builder(JWSAlgorithm.HS256).type(JOSEObjectType.JWT).build();
        assertThat(jwtUtils.validateToken(signWithServiceKey(header, validClaims()))).isTrue();
    }

    @Test
    @DisplayName("null / 空字串 / 非 base64 垃圾 → false；getClaims 對無效 token 拋 InvalidJwtException")
    void garbageRejected() {
        assertThat(jwtUtils.validateToken(null)).isFalse();
        assertThat(jwtUtils.validateToken("")).isFalse();
        assertThat(jwtUtils.validateToken("   ")).isFalse();
        assertThat(jwtUtils.validateToken("!!!.@@@.###")).isFalse();
        assertThatThrownBy(() -> jwtUtils.getClaims("a.b.c")).isInstanceOf(JwtUtils.InvalidJwtException.class);
    }

    @Test
    @DisplayName("金鑰 < 256 bit：啟動檢查與簽發皆失敗")
    void shortKeyFailsFast() {
        JwtUtils weak = new JwtUtils();
        ReflectionTestUtils.setField(weak, "jwtSecret", "only-31-bytes-long-secret-key!!");
        ReflectionTestUtils.setField(weak, "jwtExpiration", 3600000L);

        assertThatThrownBy(weak::verifyKeyLength).isInstanceOf(KeyLengthException.class);
        assertThatThrownBy(() -> weak.generateToken("a@test.com", "OWNER", Map.of(), 60_000L))
                .isInstanceOf(IllegalStateException.class)
                .hasCauseInstanceOf(KeyLengthException.class);
    }
}
