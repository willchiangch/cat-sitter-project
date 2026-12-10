package com.petsitter.application.service.supply;

import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.exception.SupplyErrorCode;
import com.petsitter.application.exception.SupplyException;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.application.service.fulfill.MediaInspector;
import com.petsitter.domain.model.supply.SitterPublicProfile;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * SP3 上傳 / 更換頭像（SD-SUPPLY §4.2）。非交易協調者：前置檢查不開交易（決策 D-16，各查詢自動提交）→ 檔頭判定（只接受 JPEG / PNG，
 * 先格式後大小）→ 鎖定 / 停權 403 → 交易外上傳公開 bucket（失敗 503）→ 交易 B（列鎖、換參照）→ 提交後刪舊物件（失敗只 WARN，交 SC1）。
 * 交易 B 失敗 → best-effort 刪新物件並重拋（非預期錯誤 500，鎖逾時 409 ORDER_BUSY）。
 */
@Slf4j
@Service
public class SitterAvatarService {

    private static final List<String> ALLOWED = List.of("image/jpeg", "image/png");

    private final SitterAccountQuery sitterAccountQuery;
    private final MediaInspector mediaInspector;
    private final SupplyLockPolicy lockPolicy;
    private final PublicObjectStorage publicStorage;
    private final PublicProfileRowLocker locker;
    private final PublicProfileReader reader;
    private final SupplySettings settings;
    private final TransactionTemplate tx;

    public SitterAvatarService(SitterAccountQuery sitterAccountQuery, MediaInspector mediaInspector,
                               SupplyLockPolicy lockPolicy, PublicObjectStorage publicStorage, PublicProfileRowLocker locker,
                               PublicProfileReader reader, SupplySettings settings, PlatformTransactionManager transactionManager) {
        this.sitterAccountQuery = sitterAccountQuery;
        this.mediaInspector = mediaInspector;
        this.lockPolicy = lockPolicy;
        this.publicStorage = publicStorage;
        this.locker = locker;
        this.reader = reader;
        this.settings = settings;
        this.tx = new TransactionTemplate(transactionManager);
    }

    private record Swap(String oldKey, PublicProfileViews.SelfProfileView view) {
    }

    public PublicProfileViews.SelfProfileView upload(MultipartFile file) {
        UUID sitterId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw SupplyException.notFound();
        }
        if (file == null) {
            throw SupplyException.validation("file");
        }
        String contentType;
        try (InputStream in = file.getInputStream()) {
            contentType = mediaInspector.inspectHeader(in);
        } catch (IOException e) {
            throw SupplyException.validation("file");
        }
        if (contentType == null || !ALLOWED.contains(contentType)) {
            throw new SupplyException(SupplyErrorCode.AVATAR_FILE_TYPE_UNSUPPORTED);
        }
        if (file.getSize() > settings.getAvatarMaxBytes()) {
            throw new SupplyException(SupplyErrorCode.AVATAR_FILE_TOO_LARGE, Map.of("maxBytes", settings.getAvatarMaxBytes()));
        }
        lockPolicy.requireNotLocked(sitterId);
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw SupplyException.validation("file");
        }
        String key = "avatars/" + sitterId + "/" + UUID.randomUUID() + ("image/png".equals(contentType) ? ".png" : ".jpg");
        try {
            publicStorage.put(key, bytes, contentType);
        } catch (StorageUnavailableException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new StorageUnavailableException("avatar upload failed", e);
        }
        Swap swap;
        try {
            swap = tx.execute(s -> {
                SitterPublicProfile profile = locker.getOrCreateForUpdate(sitterId);
                String old = profile.getAvatarObjectKey();
                profile.setAvatarObjectKey(key);
                return new Swap(old, PublicProfileReader.self(sitterId, reader.of(profile)));
            });
        } catch (RuntimeException e) {
            deleteQuietly(key);
            throw e;
        }
        if (swap.oldKey() != null && !swap.oldKey().equals(key)) {
            deleteQuietly(swap.oldKey());
        }
        return swap.view();
    }

    private void deleteQuietly(String key) {
        try {
            publicStorage.delete(key, null);
        } catch (RuntimeException e) {
            log.warn("avatar object delete failed, left for SC1: {}", key);
        }
    }
}
