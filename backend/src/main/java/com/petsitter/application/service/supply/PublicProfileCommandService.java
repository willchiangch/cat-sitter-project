package com.petsitter.application.service.supply;

import com.petsitter.application.exception.SupplyErrorCode;
import com.petsitter.application.exception.SupplyException;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.domain.model.supply.SitterPublicProfile;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * SP1 讀取、SP2 整筆覆寫、SP4 公開 / 隱藏（SD-SUPPLY §4.1、§6.3）。身分一律 token；無稽核、無通知、無外部 I/O。
 * SP2 判斷順序：S3 404 → S4 400 → S6 422 {@code PROFILE_FORBIDDEN_KEYWORD} → S7 403 → 列鎖（L 409）→ 寫入。
 * SP4：S3 → S4 → 列鎖 → S6 422 {@code PROFILE_INCOMPLETE} → S7 403 → 值不同才更新（被拒時建的列一併回滾）。
 */
@Service
@RequiredArgsConstructor
public class PublicProfileCommandService {

    private final SitterAccountQuery sitterAccountQuery;
    private final ProfileSaveRequestParser parser;
    private final ForbiddenKeywordMatcher matcher;
    private final SupplyLockPolicy lockPolicy;
    private final PublicProfileRowLocker locker;
    private final PublicProfileChildStore childStore;
    private final PublicProfileReader reader;

    /** SP1。鎖定 / 停權仍 200（BR-7）；讀取不建列。 */
    @Transactional(readOnly = true)
    public PublicProfileViews.SelfProfileView self() {
        UUID sitterId = requireSitter();
        return PublicProfileReader.self(sitterId, reader.read(sitterId));
    }

    /** SP2。 */
    @Transactional
    public PublicProfileViews.SelfProfileView save(JsonNode body) {
        UUID sitterId = requireSitter();
        ProfileSaveRequestParser.Parsed parsed = parser.parse(body);
        List<ForbiddenKeywordMatcher.Target> targets = new ArrayList<>();
        targets.add(new ForbiddenKeywordMatcher.Target("displayName", null, parsed.displayName()));
        targets.add(new ForbiddenKeywordMatcher.Target("bio", null, parsed.bio()));
        for (int i = 0; i < parsed.rawTags().size(); i++) {
            targets.add(new ForbiddenKeywordMatcher.Target("tags", i, parsed.rawTags().get(i)));
        }
        matcher.findFirstHit(targets).ifPresent(hit -> {
            Map<String, Object> payload = new HashMap<>();
            payload.put("field", hit.field());
            payload.put("keyword", hit.keyword());
            payload.put("index", hit.index());
            throw new SupplyException(SupplyErrorCode.PROFILE_FORBIDDEN_KEYWORD, payload);
        });
        lockPolicy.requireNotLocked(sitterId);
        SitterPublicProfile profile = locker.getOrCreateForUpdate(sitterId);
        profile.setDisplayName(parsed.displayName());
        profile.setBio(parsed.bio());
        childStore.replace(profile.getId(), parsed.tags(), parsed.areas());
        return PublicProfileReader.self(sitterId, new PublicProfileReader.Content(profile.getVisibility(),
                profile.getDisplayName(), reader.avatarUrl(profile.getAvatarObjectKey()), profile.getBio(), parsed.tags(),
                parsed.areas().stream().map(a -> new PublicProfileViews.AreaView(a.city(), a.district())).toList()));
    }

    /** SP4。 */
    @Transactional
    public PublicProfileViews.SelfProfileView setVisibility(JsonNode body) {
        UUID sitterId = requireSitter();
        JsonNode v = body == null || !body.isObject() ? null : body.get("visibility");
        if (v == null || !v.isString()
                || !(SitterPublicProfile.PUBLIC.equals(v.stringValue()) || SitterPublicProfile.HIDDEN.equals(v.stringValue()))) {
            throw SupplyException.validation("visibility");
        }
        String target = v.stringValue();
        SitterPublicProfile profile = locker.getOrCreateForUpdate(sitterId);
        if (SitterPublicProfile.PUBLIC.equals(target) && profile.getDisplayName() == null) {
            throw new SupplyException(SupplyErrorCode.PROFILE_INCOMPLETE, Map.of("field", "displayName"));
        }
        lockPolicy.requireNotLocked(sitterId);
        if (!Objects.equals(profile.getVisibility(), target)) {
            profile.setVisibility(target);
        }
        return PublicProfileReader.self(sitterId, reader.of(profile));
    }

    private UUID requireSitter() {
        UUID sitterId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw SupplyException.notFound();
        }
        return sitterId;
    }
}
