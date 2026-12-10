package com.petsitter.application.service.supply;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 公開 bucket（SD-SUPPLY §8.1；保母頭像，全站唯一公開檔案類型，NFR-003 CQ-17）。GCS 實作不設 per-object ACL
 * （公開由 bucket IAM 決定）；local profile 以本機目錄實作。與私有 {@code MediaStorageService} 分開。
 */
public interface PublicObjectStorage {

    /** 上傳失敗拋 {@link com.petsitter.application.exception.StorageUnavailableException}。 */
    void put(String key, byte[] bytes, String contentType);

    /** {@code generation} 非 null 時帶前置條件；不存在視為成功（回 true）。其他失敗拋例外。 */
    boolean delete(String key, Long generation);

    /** 一頁最多 1,000 個物件；{@code pageToken} null 為第一頁。 */
    ObjectPage list(String prefix, String pageToken);

    /** {@code app.supply.avatar-public-base-url} + 物件鍵（不存完整網址）。 */
    String publicUrl(String key);

    record StoredObject(String key, String contentType, long sizeBytes, OffsetDateTime createdAt, Long generation) {
    }

    record ObjectPage(List<StoredObject> objects, String nextPageToken) {
    }
}
