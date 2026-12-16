package com.petsitter.application.service;

import com.petsitter.application.dto.CareMediaDto;
import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.domain.model.CareMedia;
import com.petsitter.domain.repository.AdvisoryLockRepository;
import com.petsitter.domain.repository.CareMediaRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Slf4j
@Service
public class CareMediaService {

    private final CareMediaRepository careMediaRepository;
    private final AdvisoryLockRepository advisoryLockRepository;
    private final MediaStorageService mediaStorageService;
    private final NotificationService notificationService;
    private final AuditLogService auditLogService;
    private final SystemConfigService systemConfigService;
    private final org.springframework.transaction.support.TransactionTemplate tx;

    public CareMediaService(CareMediaRepository careMediaRepository, AdvisoryLockRepository advisoryLockRepository,
                            MediaStorageService mediaStorageService, NotificationService notificationService,
                            AuditLogService auditLogService, SystemConfigService systemConfigService,
                            org.springframework.transaction.PlatformTransactionManager transactionManager) {
        this.careMediaRepository = careMediaRepository;
        this.advisoryLockRepository = advisoryLockRepository;
        this.mediaStorageService = mediaStorageService;
        this.notificationService = notificationService;
        this.auditLogService = auditLogService;
        this.systemConfigService = systemConfigService;
        this.tx = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public List<CareMediaDto> getMediaList(UUID sitterId, UUID ownerId) {
        List<CareMedia> mediaList = careMediaRepository.findBySitterIdAndOwnerIdOrderByCreatedAtDesc(sitterId, ownerId);
        return mediaList.stream()
                .map(m -> CareMediaDto.builder()
                        .id(m.getId())
                        .caption(m.getCaption())
                        .mediaUrl(m.getMediaUrl())
                        .mediaType(m.getMediaType())
                        .createdAt(m.getCreatedAt())
                        .build())
                .collect(Collectors.toList());
    }

    @Transactional
    public CareMediaDto uploadMedia(UUID sitterId, UUID ownerId, String caption, String mediaType, MultipartFile file) {
        long lockId = Math.abs((sitterId.toString() + ownerId.toString()).hashCode());
        advisoryLockRepository.acquireXactLock(lockId);

        int currentCount = careMediaRepository.countBySitterIdAndOwnerId(sitterId, ownerId);
        int limit = systemConfigService.getMediaLimit();
        if (currentCount >= limit) {
            throw new IllegalArgumentException("媒體數量已達上限 (" + limit + " 筆)");
        }

        UUID newMediaId = UUID.randomUUID();
        String mediaUrl;
        
        try {
            mediaUrl = mediaStorageService.uploadMedia(sitterId, ownerId, newMediaId, file);
        } catch (Exception e) {
            log.error("Failed to upload media to storage", e);
            throw new RuntimeException("媒體上傳失敗", e);
        }

        CareMedia careMedia = CareMedia.builder()
                .id(newMediaId)
                .sitterId(sitterId)
                .ownerId(ownerId)
                .caption(caption)
                .mediaType(mediaType)
                .mediaUrl(mediaUrl)
                .build();

        try {
            careMedia = careMediaRepository.save(careMedia);
            auditLogService.writeLog(sitterId, "UPLOAD_MEDIA", "SUCCESS", "Media ID: " + careMedia.getId());
            // SD-NOTIFY §13.6 M-2：交易內 enqueue，例外不吞；失敗走外層 catch 補刪 GCS（順序不變）
            notify(sitterId, ownerId, "CARE_MEDIA_UPLOADED");

        } catch (Exception e) {
            // GCS 補償清除 (DB 寫入失敗)
            log.warn("DB save failed, triggering GCS rollback for: {}", mediaUrl);
            try {
                mediaStorageService.deleteMedia(mediaUrl);
            } catch (Exception deleteEx) {
                log.error("CRITICAL: Failed to rollback GCS file after DB failure: {}", mediaUrl, deleteEx);
            }
            auditLogService.writeLog(sitterId, "UPLOAD_MEDIA", "FAILED", e.getMessage());
            throw new RuntimeException("DB save failed, media uploaded was rolled back.", e);
        }

        return CareMediaDto.builder()
                .id(careMedia.getId())
                .caption(careMedia.getCaption())
                .mediaUrl(careMedia.getMediaUrl())
                .mediaType(careMedia.getMediaType())
                .createdAt(careMedia.getCreatedAt())
                .build();
    }

    /**
     * SD-NOTIFY §13.6 M-2（審查 I8、決策 20）：交易內（刪 DB 列、稽核、enqueue）→ 提交後才在交易外刪 GCS 物件。刪除失敗記 ERROR
     * 帶 objectKey、留下孤兒物件（SD-CARE 待辦 C-1），不影響一致性。刻意偏離 GLOBAL §4.3（理由見決策 20）。
     */
    public void deleteMedia(UUID sitterId, UUID mediaId) {
        String mediaUrl = tx.execute(status -> {
            CareMedia careMedia = careMediaRepository.findByIdAndSitterId(mediaId, sitterId)
                    .orElseThrow(() -> new org.springframework.security.access.AccessDeniedException("Media not found or not owned"));
            UUID ownerId = careMedia.getOwnerId();
            careMediaRepository.delete(careMedia);
            auditLogService.writeLog(sitterId, "DELETE_MEDIA", "SUCCESS", "Media ID: " + mediaId);
            notify(sitterId, ownerId, "CARE_MEDIA_REMOVED");
            return careMedia.getMediaUrl();
        });
        try {
            mediaStorageService.deleteMedia(mediaUrl);
        } catch (Exception e) {
            log.error("GCS 刪除失敗（DB 已提交，留下孤兒物件）objectKey={} error={}", mediaUrl, e.getClass().getSimpleName());
        }
    }

    private void notify(UUID sitterId, UUID ownerId, String type) {
        notificationService.enqueue(new NotificationCommand(ownerId, "OWNER", sitterId, type, NotificationCategories.SERVICE_RECORD,
                false, null, "/care-notes/view/" + sitterId + "/" + ownerId, NotificationParams.empty()));
    }
}
