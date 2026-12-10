package com.petsitter.interfaces.controller.supply;

import com.petsitter.application.service.supply.PublicProfileViewService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * SP5 {@code GET /api/sitters/{sitterId}/profile}（SD-SUPPLY §6.3）：匿名白名單（{@code AnonymousEndpoints}，GLOBAL §3.4.1）；
 * 帶 token 時仍解析身分。路徑 {@code sitterId} 是操作對象；{@code viewerId} 等參數不宣告、被忽略。
 */
@RestController
@RequiredArgsConstructor
public class PublicSitterProfileController {

    private final PublicProfileViewService viewService;

    @GetMapping("/api/sitters/{sitterId}/profile")
    public Object profile(@PathVariable UUID sitterId) {
        return viewService.get(sitterId);
    }
}
