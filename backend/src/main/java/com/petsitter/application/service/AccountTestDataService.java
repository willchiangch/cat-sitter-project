package com.petsitter.application.service;

import com.petsitter.application.exception.TestDataException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.service.order.OrderQueryService;
import com.petsitter.domain.model.User;
import com.petsitter.domain.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * SD-TRUST KT3 {@code POST /api/internal/test-data/accounts/{userId}/close}（提供方 SD-IDENTITY，本次發布過渡實作）：
 * 執行與 {@code AuthService.deactivateAccount} 相同的註銷核心（不驗密碼；有未結束訂單 → 400 {@code field=userId}），
 * 同交易呼叫 {@code KycAccountLifecycle.onAccountClosed}。只限 {@code @e2e-journey.test} 帳號，否則 404。
 */
@Service
@RequiredArgsConstructor
public class AccountTestDataService {

    private final UserRepository userRepository;
    private final UserDisplayQuery userDisplayQuery;
    private final OrderQueryService orderQueryService;
    private final AuthService authService;

    @Transactional
    public void close(UUID userId) {
        if (userId == null || !userDisplayQuery.isTestAccount(userId)) {
            throw TestDataException.notFound();
        }
        if (orderQueryService.hasActiveOrder(userId)) {
            throw TestDataException.validation("userId");
        }
        User user = userRepository.findById(userId).orElseThrow(TestDataException::notFound);
        authService.closeAccount(user);
    }
}
