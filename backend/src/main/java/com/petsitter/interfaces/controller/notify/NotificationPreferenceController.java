package com.petsitter.interfaces.controller.notify;

import com.petsitter.application.dto.notify.NotificationResponses;
import com.petsitter.application.service.notify.NotificationPreferenceService;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * 通知偏好 NA7–NA8（SD-NOTIFY §6.3）：帳號層級（{@code user_id = token}，不分角色）。NA8 body 以 {@code JsonNode} 接收，
 * 不掛 {@code @Valid}，由 {@code NotificationPreferenceValidator} 檢查。
 */
@RestController
@RequestMapping("/api/notifications/preferences")
@RequiredArgsConstructor
@PreAuthorize("hasAnyRole('OWNER','SITTER')")
public class NotificationPreferenceController {

    private final NotificationPreferenceService preferenceService;

    /** NA7。 */
    @GetMapping
    public NotificationResponses.Preferences get() {
        return preferenceService.get(TokenContext.getUserId());
    }

    /** NA8。 */
    @PutMapping
    public NotificationResponses.Preferences put(@RequestBody(required = false) JsonNode body) {
        return preferenceService.update(TokenContext.getUserId(), body);
    }
}
