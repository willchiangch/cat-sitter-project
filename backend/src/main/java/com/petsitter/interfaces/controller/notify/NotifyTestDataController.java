package com.petsitter.interfaces.controller.notify;

import com.petsitter.application.dto.notify.NotifyTestDataRequests;
import com.petsitter.application.service.notify.NotifyTestDataService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.UUID;

/** 通知測試資料端點 NT1–NT3（SD-NOTIFY §6.6；{@code X-Internal-Secret}，只接受 {@code @e2e-journey.test} 帳號）。 */
@RestController
@RequestMapping("/api/internal/test-data/notifications")
@RequiredArgsConstructor
public class NotifyTestDataController {

    private final NotifyTestDataService service;

    /** NT1。 */
    @GetMapping
    public Map<String, Object> list(@RequestParam(required = false) UUID recipientUserId,
                                    @RequestParam(required = false) String recipientRole,
                                    @RequestParam(required = false) String type,
                                    @RequestParam(required = false) Integer page,
                                    @RequestParam(required = false) Integer size) {
        return service.list(recipientUserId, recipientRole, type, page, size);
    }

    /** NT2。 */
    @PostMapping
    public Map<String, Object> seed(@RequestBody(required = false) NotifyTestDataRequests.Seed request) {
        return service.seed(request);
    }

    /** NT3。 */
    @PostMapping("/{notificationId}/shift-time")
    public Map<String, Object> shiftTime(@PathVariable UUID notificationId,
                                         @RequestBody(required = false) NotifyTestDataRequests.ShiftTime request) {
        service.shiftTime(notificationId, request);
        return Map.of("notificationId", notificationId);
    }
}
