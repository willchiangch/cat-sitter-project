package com.petsitter.infrastructure.security;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.MACVerifier;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Access token 簽發 / 驗證（Nimbus JOSE+JWT）。
 *
 * <p>只接受 3 段式 JWS，header alg 必須為 HS256；拒絕 alg=none、其他演算法、JWE（5 段）、
 * 帶 zip（不解壓縮）或 kid/jku/jwk/x5u/x5c/x5t 等金鑰來源 header 的 token。
 * 簽章以 {@link MACVerifier}（constant-time 比對）驗證，exp / nbf 時鐘容忍 0。
 * Claims 名稱與 jjwt 時期相同：sub=email、role、extraClaims（userId）、iat、exp。
 */
@Component
public class JwtUtils {

    /** 驗證時一律拒絕的 header 參數：壓縮（不解壓）與任何外部 / 內嵌金鑰來源。 */
    private static final Set<String> FORBIDDEN_HEADER_PARAMS =
            Set.of("zip", "kid", "jku", "jwk", "x5u", "x5c", "x5t", "x5t#S256", "enc");

    @Value("${app.security.jwt-secret}")
    private String jwtSecret;

    @Value("${app.security.jwt-expiration}")
    private long jwtExpiration;

    /** 金鑰 < 256 bit 時啟動即失敗（MACSigner 拋 KeyLengthException）。 */
    @PostConstruct
    void verifyKeyLength() throws JOSEException {
        new MACSigner(secretBytes());
    }

    private byte[] secretBytes() {
        return jwtSecret.getBytes(StandardCharsets.UTF_8);
    }

    public String generateToken(String email, String role, Map<String, Object> extraClaims, long expirationTime) {
        JWTClaimsSet.Builder builder = new JWTClaimsSet.Builder();
        if (extraClaims != null) {
            extraClaims.forEach(builder::claim);
        }
        long now = System.currentTimeMillis();
        JWTClaimsSet claims = builder
                .subject(email)
                .claim("role", role)
                .issueTime(new Date(now))
                .expirationTime(new Date(now + expirationTime))
                .build();
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), claims);
        try {
            jwt.sign(new MACSigner(secretBytes()));
        } catch (JOSEException e) {
            throw new IllegalStateException("JWT signing failed", e);
        }
        return jwt.serialize();
    }

    /**
     * 驗證並取出 claims；任何不合規（格式、演算法、header、簽章、過期）一律回 empty，不拋例外。
     */
    public Optional<JWTClaimsSet> parseVerified(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        try {
            // SignedJWT.parse 只接受恰好 3 段；JWE（5 段）在此即 ParseException
            SignedJWT jwt = SignedJWT.parse(token);
            JWSHeader header = jwt.getHeader();
            if (!JWSAlgorithm.HS256.equals(header.getAlgorithm())) {
                return Optional.empty();
            }
            for (String param : header.getIncludedParams()) {
                if (FORBIDDEN_HEADER_PARAMS.contains(param)) {
                    return Optional.empty();
                }
            }
            // crit 中未知參數由 MACVerifier 拒絕（verify 回 false）
            if (!jwt.verify(new MACVerifier(secretBytes()))) {
                return Optional.empty();
            }
            JWTClaimsSet claims = jwt.getJWTClaimsSet();
            long now = System.currentTimeMillis();
            Date exp = claims.getExpirationTime();
            if (exp == null || now >= exp.getTime()) {
                return Optional.empty();
            }
            Date nbf = claims.getNotBeforeTime();
            if (nbf != null && now < nbf.getTime()) {
                return Optional.empty();
            }
            return Optional.of(claims);
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public String getEmailFromToken(String token) {
        return getClaims(token).getSubject();
    }

    public boolean validateToken(String token) {
        return parseVerified(token).isPresent();
    }

    /** 驗證失敗拋 {@link InvalidJwtException}。 */
    public JWTClaimsSet getClaims(String token) {
        return parseVerified(token).orElseThrow(InvalidJwtException::new);
    }

    public static class InvalidJwtException extends RuntimeException {
        public InvalidJwtException() {
            super("Invalid JWT");
        }
    }
}
