package com.petsitter.application.service;

import com.petsitter.application.dto.FavoriteSitterDto;
import com.petsitter.application.dto.SitterSearchResultDto;
import com.petsitter.application.exception.FavoriteSitterException;
import com.petsitter.domain.model.FavoriteSitter;
import com.petsitter.domain.model.User;
import com.petsitter.domain.repository.FavoriteSitterRepository;
import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.domain.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * PRD-019: 飼主我的最愛保母。收藏是飼主單方面的行為，刻意不發送任何通知給保母，
 * 也不提供任何「誰收藏了我」的查詢管道給保母 (資料規則「單向隱私規則」)。
 */
@Service
@RequiredArgsConstructor
public class FavoriteSitterService {

    private static final int MAX_FAVORITES_PER_OWNER = 50;

    private final FavoriteSitterRepository favoriteSitterRepository;
    private final UserRepository userRepository;
    private final PublicProfileQuery publicProfileQuery;
    private final com.petsitter.application.port.UserDisplayQuery userDisplayQuery;

    /**
     * SD-SUPPLY §8.4 過渡改寫（PRD-019 未重寫）：{@code hidden} = 不在 {@code findVisibleIds} 內；名稱與頭像取 {@code findCards}
     * （各 1 次批次查詢，上限 50 筆收藏 &lt; 200）；名稱一律取 {@code UserDisplayQuery.sitterDisplayNames}（DN-1 完整退回的唯一實作，
     * 不自行組合）。不再讀 {@code profiles.is_open} / 舊標籤。
     */
    @Transactional(readOnly = true)
    public List<FavoriteSitterDto> listFavorites(UUID ownerId) {
        List<FavoriteSitter> favorites = favoriteSitterRepository.findByOwnerIdAndIsDeletedFalseOrderByCreatedAtDesc(ownerId);
        java.util.Set<UUID> ids = favorites.stream().map(FavoriteSitter::getSitter).filter(java.util.Objects::nonNull)
                .filter(u -> !u.isDeleted()).map(User::getId).collect(Collectors.toSet());
        java.util.Map<UUID, PublicProfileQuery.ProfileCard> cards = publicProfileQuery.findCards(ids);
        java.util.Set<UUID> visible = publicProfileQuery.findVisibleIds(ids);
        java.util.Map<UUID, String> names = userDisplayQuery.sitterDisplayNames(ids);
        return favorites.stream().map(f -> toDto(f, cards, visible, names)).toList();
    }

    @Transactional(readOnly = true)
    public SitterSearchResultDto searchSitter(String query) {
        if (query == null || query.isBlank()) {
            throw new FavoriteSitterException(HttpStatus.BAD_REQUEST, "MSG_DATA_INVALID_INPUT", "請輸入保母 ID 或 Email");
        }

        Optional<User> found = parseAsUuid(query)
                .flatMap(userRepository::findById)
                .or(() -> userRepository.findByEmail(query));

        User user = found
                .filter(u -> "SITTER".equals(u.getRole()) && !u.isDeleted())
                .orElseThrow(() -> new FavoriteSitterException(HttpStatus.NOT_FOUND, "SITTER_NOT_FOUND", "查無此保母，請確認 ID 是否正確"));

        return SitterSearchResultDto.builder()
                .sitterId(user.getId())
                .displayName(user.getFullName())
                .email(user.getEmail())
                .build();
    }

    @Transactional
    public void addFavorite(UUID ownerId, UUID sitterId) {
        User sitter = userRepository.findById(sitterId)
                .filter(u -> "SITTER".equals(u.getRole()) && !u.isDeleted())
                .orElseThrow(() -> new FavoriteSitterException(HttpStatus.NOT_FOUND, "SITTER_NOT_FOUND", "查無此保母，請確認 ID 是否正確"));

        if (favoriteSitterRepository.findByOwnerIdAndSitterIdAndIsDeletedFalse(ownerId, sitterId).isPresent()) {
            return; // 已收藏過，直接視為成功 (冪等)
        }

        if (favoriteSitterRepository.countByOwnerIdAndIsDeletedFalse(ownerId) >= MAX_FAVORITES_PER_OWNER) {
            throw new FavoriteSitterException(HttpStatus.UNPROCESSABLE_CONTENT, "FAVORITE_LIMIT_EXCEEDED",
                    "最多只能收藏 " + MAX_FAVORITES_PER_OWNER + " 位保母");
        }

        User owner = userRepository.findById(ownerId)
                .orElseThrow(() -> new FavoriteSitterException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到使用者資料"));

        favoriteSitterRepository.save(FavoriteSitter.builder().owner(owner).sitter(sitter).build());
    }

    /**
     * 送單後自動加入（PRD-005 BR-14、SD-ORDER §2.4.2）：已存在、已達上限或保母不存在都回 false，不拋例外、不通知保母。
     * 由 SD-ORDER 協調者在主交易 commit 後另開短交易呼叫。
     */
    @Transactional
    public boolean addIfAbsent(UUID ownerId, UUID sitterId) {
        if (favoriteSitterRepository.findByOwnerIdAndSitterIdAndIsDeletedFalse(ownerId, sitterId).isPresent()) {
            return false;
        }
        if (favoriteSitterRepository.countByOwnerIdAndIsDeletedFalse(ownerId) >= MAX_FAVORITES_PER_OWNER) {
            return false;
        }
        User sitter = userRepository.findById(sitterId).filter(u -> !u.isDeleted()).orElse(null);
        User owner = userRepository.findById(ownerId).orElse(null);
        if (sitter == null || owner == null) {
            return false;
        }
        favoriteSitterRepository.save(FavoriteSitter.builder().owner(owner).sitter(sitter).build());
        return true;
    }

    @Transactional
    public void removeFavorite(UUID ownerId, UUID sitterId) {
        FavoriteSitter favorite = favoriteSitterRepository.findByOwnerIdAndSitterIdAndIsDeletedFalse(ownerId, sitterId)
                .orElse(null);
        if (favorite == null) {
            return; // 已經不在收藏清單中，視為成功 (冪等)
        }
        favorite.setDeleted(true);
        favoriteSitterRepository.save(favorite);
    }

    private FavoriteSitterDto toDto(FavoriteSitter favorite, java.util.Map<UUID, PublicProfileQuery.ProfileCard> cards,
                                    java.util.Set<UUID> visible, java.util.Map<UUID, String> names) {
        User sitter = favorite.getSitter();
        if (sitter == null || sitter.isDeleted()) {
            return FavoriteSitterDto.builder()
                    .sitterId(favorite.getSitter() != null ? favorite.getSitter().getId() : null)
                    .removed(true)
                    .build();
        }

        PublicProfileQuery.ProfileCard card = cards.get(sitter.getId());
        return FavoriteSitterDto.builder()
                .sitterId(sitter.getId())
                .displayName(names.get(sitter.getId()))
                .avatarUrl(card == null ? null : card.avatarUrl())
                .removed(false)
                .hidden(!visible.contains(sitter.getId()))
                .build();
    }

    private Optional<UUID> parseAsUuid(String value) {
        try {
            return Optional.of(UUID.fromString(value));
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
    }
}
