package com.petsitter.infrastructure.security;

import com.nimbusds.jwt.JWTClaimsSet;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Component
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private final JwtUtils jwtUtils;

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        
        String jwt = parseJwt(request);
        
        boolean setByFilter = false;
        try {
            Optional<JWTClaimsSet> verified = jwt != null ? jwtUtils.parseVerified(jwt) : Optional.empty();
            TokenIdentity identity = verified.flatMap(JwtAuthenticationFilter::toIdentity).orElse(null);
            if (identity != null) {
                String email = identity.email();
                String role = identity.role();

                if (email != null) {
                    if (identity.userId() != null) {
                        TokenContext.setUserId(identity.userId());
                        setByFilter = true;
                    }
                    List<SimpleGrantedAuthority> authorities = Collections.singletonList(new SimpleGrantedAuthority("ROLE_" + role));
                    UsernamePasswordAuthenticationToken authentication = 
                            new UsernamePasswordAuthenticationToken(email, null, authorities);
                    
                    authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
                    SecurityContextHolder.getContext().setAuthentication(authentication);
                }
            }

            filterChain.doFilter(request, response);
        } finally {
            if (setByFilter) {
                TokenContext.clear();
            }
        }
    }

    private record TokenIdentity(String email, String role, UUID userId) {
    }

    /** claim 型別不符（role / userId 非字串、userId 非 UUID）視同無效 token，走未認證路徑（401），不拋到 filter 外。 */
    private static Optional<TokenIdentity> toIdentity(JWTClaimsSet claims) {
        try {
            String userId = claims.getStringClaim("userId");
            return Optional.of(new TokenIdentity(
                    claims.getSubject(),
                    claims.getStringClaim("role"),
                    userId != null ? UUID.fromString(userId) : null));
        } catch (java.text.ParseException | IllegalArgumentException e) {
            return Optional.empty();
        }
    }

    private String parseJwt(HttpServletRequest request) {
        String headerAuth = request.getHeader("Authorization");
        if (StringUtils.hasText(headerAuth) && headerAuth.startsWith("Bearer ")) {
            return headerAuth.substring(7);
        }
        return null;
    }
}
