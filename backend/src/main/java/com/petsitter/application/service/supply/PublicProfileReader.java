package com.petsitter.application.service.supply;

import com.petsitter.domain.model.supply.SitterPublicProfile;
import com.petsitter.domain.repository.supply.SitterPublicProfileRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

/** 公開檔案讀取（3 次查詢：主列 + 標籤 + 區域；無列 → 空檔案、HIDDEN；讀取不建列、不加鎖）。 */
@Component
@RequiredArgsConstructor
public class PublicProfileReader {

    private final SitterPublicProfileRepository repository;
    private final PublicProfileChildStore childStore;
    private final PublicObjectStorage publicStorage;

    public record Content(String visibility, String displayName, String avatarUrl, String bio, List<String> tags,
                          List<PublicProfileViews.AreaView> serviceAreas) {
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Content read(UUID sitterId) {
        SitterPublicProfile p = repository.findBySitterId(sitterId).orElse(null);
        if (p == null) {
            return new Content(SitterPublicProfile.HIDDEN, null, null, null, List.of(), List.of());
        }
        return of(p);
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Content of(SitterPublicProfile p) {
        return new Content(p.getVisibility(), p.getDisplayName(),
                p.getAvatarObjectKey() == null ? null : publicStorage.publicUrl(p.getAvatarObjectKey()), p.getBio(),
                childStore.tags(p.getId()),
                childStore.areas(p.getId()).stream().map(a -> new PublicProfileViews.AreaView(a.city(), a.district())).toList());
    }

    public String avatarUrl(String objectKey) {
        return objectKey == null ? null : publicStorage.publicUrl(objectKey);
    }

    public static PublicProfileViews.SelfProfileView self(UUID sitterId, Content c) {
        return new PublicProfileViews.SelfProfileView(sitterId, c.visibility(), c.displayName(), c.avatarUrl(), c.bio(),
                c.tags(), c.serviceAreas());
    }
}
