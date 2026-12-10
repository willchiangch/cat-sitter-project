package com.petsitter.application.service.supply;

import java.util.List;
import java.util.UUID;

/** SD-SUPPLY §6.3 回應形狀（null 欄位不輸出；{@code tags} / {@code serviceAreas} 在完整檔案中一律輸出陣列）。 */
public final class PublicProfileViews {

    private PublicProfileViews() {
    }

    public record AreaView(String city, String district) {
    }

    /** SP1–SP4 成功回應。 */
    public record SelfProfileView(UUID sitterId, String visibility, String displayName, String avatarUrl, String bio,
                                  List<String> tags, List<AreaView> serviceAreas) {
    }

    /** SP5 {@code SELF} / {@code PAUSED} / {@code BOOKABLE}。 */
    public record FullPublicProfileView(UUID sitterId, String bookability, String displayName, String avatarUrl, String bio,
                                        List<String> tags, List<AreaView> serviceAreas) {
    }

    /** SP5 {@code NOT_VERIFIED} / {@code UNAVAILABLE}：固定兩鍵，三種 UNAVAILABLE 成因同一路徑，不可能夾帶成因。 */
    public record LimitedPublicProfileView(UUID sitterId, String bookability) {
    }
}
