package com.petsitter.interfaces.controller.notify;

import com.petsitter.application.common.validation.PageParams;
import com.petsitter.application.dto.notify.NotificationResponses;
import com.petsitter.application.service.notify.NotificationCenterService;
import com.petsitter.application.service.order.CurrentActor;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 通知中心 NA1–NA6（SD-NOTIFY §6.2 / §6.3）。角色一律取 token {@code currentRole}，端點不宣告 {@code role} 參數（舊前端帶的
 * {@code ?role=} 由 Spring 忽略，EX-5）；ADMIN → 403 {@code ROLE_MISMATCH}（BR-19）。舊平鋪列表 {@code GET /api/notifications}
 * 已移除（決策 16）。
 */
@RestController
@RequestMapping("/api/notifications")
@RequiredArgsConstructor
@PreAuthorize("hasAnyRole('OWNER','SITTER')")
public class NotificationController {

    private final NotificationCenterService centerService;

    /** NA1。 */
    @GetMapping("/groups")
    public NotificationResponses.Groups groups(@RequestParam(required = false) Integer page,
                                               @RequestParam(required = false) Integer size) {
        return centerService.groups(TokenContext.getUserId(), CurrentActor.currentRole(), PageParams.of(page, size));
    }

    /** NA3（字面路徑優先於 NA2 的 {@code {subjectUserId}}）。 */
    @GetMapping("/groups/platform/items")
    public NotificationResponses.Items platformItems(@RequestParam(required = false) Integer page,
                                                     @RequestParam(required = false) Integer size) {
        return centerService.platformItems(TokenContext.getUserId(), CurrentActor.currentRole(), PageParams.of(page, size));
    }

    /** NA2：路徑 {@code subjectUserId} 是篩選條件（操作對象，GLOBAL §3.4 允許的例外），查詢恆加 {@code user_id = token}。 */
    @GetMapping("/groups/{subjectUserId}/items")
    public NotificationResponses.Items subjectItems(@PathVariable UUID subjectUserId,
                                                    @RequestParam(required = false) Integer page,
                                                    @RequestParam(required = false) Integer size) {
        return centerService.subjectItems(TokenContext.getUserId(), CurrentActor.currentRole(), subjectUserId,
                PageParams.of(page, size));
    }

    /** NA4。 */
    @GetMapping("/unread-count")
    public NotificationResponses.UnreadCount unreadCount() {
        return centerService.unreadCount(TokenContext.getUserId(), CurrentActor.currentRole());
    }

    /** NA5。 */
    @PostMapping("/{notificationId}/read")
    public NotificationResponses.Read read(@PathVariable UUID notificationId) {
        return centerService.markRead(TokenContext.getUserId(), CurrentActor.currentRole(), notificationId);
    }

    /** NA6。 */
    @PostMapping("/read-all")
    public NotificationResponses.ReadAll readAll() {
        return centerService.markAllRead(TokenContext.getUserId(), CurrentActor.currentRole());
    }
}
