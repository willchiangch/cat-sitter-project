package com.petsitter.interfaces.controller.supply;

import com.petsitter.application.service.supply.PublicProfileCommandService;
import com.petsitter.application.service.supply.PublicProfileViews;
import com.petsitter.application.service.supply.SitterAvatarService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;

/**
 * 保母本人公開檔案（SD-SUPPLY §6.2 SP1–SP4）。身分一律 token，不收任何 {@code sitterId}（多送忽略）；不用 {@code @RequirePlan}
 * （鎖定 / 停權由 {@code SupplyLockPolicy} 在第 13 步判斷）；body 以 {@link JsonNode} 接收，由 Service 驗證（缺鍵 vs null）。
 */
@RestController
@RequestMapping("/api/sitter/profile")
@RequiredArgsConstructor
@PreAuthorize("hasRole('SITTER')")
public class SitterPublicProfileController {

    private final PublicProfileCommandService commandService;
    private final SitterAvatarService avatarService;

    /** SP1。 */
    @GetMapping
    public PublicProfileViews.SelfProfileView self() {
        return commandService.self();
    }

    /** SP2 整筆覆寫（{@code displayName}、{@code bio}、{@code tags}、{@code serviceAreas}）。 */
    @PutMapping
    public PublicProfileViews.SelfProfileView save(@RequestBody(required = false) JsonNode body) {
        return commandService.save(body);
    }

    /** SP3 上傳 / 更換頭像（multipart part {@code file}）。 */
    @PostMapping("/avatar")
    public PublicProfileViews.SelfProfileView avatar(@RequestPart(value = "file", required = false) MultipartFile file) {
        return avatarService.upload(file);
    }

    /** SP4 公開 / 隱藏（{@code visibility} = PUBLIC / HIDDEN）。 */
    @PutMapping("/visibility")
    public PublicProfileViews.SelfProfileView visibility(@RequestBody(required = false) JsonNode body) {
        return commandService.setVisibility(body);
    }
}
