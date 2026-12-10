package com.petsitter.infrastructure.storage;

import com.google.api.gax.paging.Page;
import com.google.cloud.storage.Blob;
import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import com.google.cloud.storage.StorageException;
import com.google.cloud.storage.StorageOptions;
import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.service.supply.PublicObjectStorage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * SD-SUPPLY §8.1 公開 bucket 的 GCS 實作：{@code app.supply.avatar-bucket}（prod 無預設值，未設啟動失敗）；物件不設 per-object ACL，
 * 公開由 bucket 層 {@code allUsers:objectViewer}（UBLA）決定；{@code Content-Type} = 伺服器判定格式。
 */
@Component
@Profile("!local")
public class GcsPublicObjectStorage implements PublicObjectStorage {

    private final String bucket;
    private final String baseUrl;
    private volatile Storage storage;

    public GcsPublicObjectStorage(@Value("${app.supply.avatar-bucket}") String bucket,
                                  @Value("${app.supply.avatar-public-base-url:}") String baseUrl) {
        if (bucket == null || bucket.isBlank()) {
            throw new IllegalStateException("app.supply.avatar-bucket (APP_SUPPLY_AVATAR_BUCKET) is required");
        }
        this.bucket = bucket;
        String base = baseUrl == null || baseUrl.isBlank() ? "https://storage.googleapis.com/" + bucket + "/" : baseUrl;
        this.baseUrl = base.endsWith("/") ? base : base + "/";
    }

    private Storage storage() {
        Storage s = storage;
        if (s == null) {
            synchronized (this) {
                if (storage == null) {
                    storage = StorageOptions.getDefaultInstance().getService();
                }
                s = storage;
            }
        }
        return s;
    }

    @Override
    public void put(String key, byte[] bytes, String contentType) {
        try {
            storage().create(BlobInfo.newBuilder(BlobId.of(bucket, key)).setContentType(contentType).build(), bytes,
                    Storage.BlobTargetOption.doesNotExist());
        } catch (RuntimeException e) {
            throw new StorageUnavailableException("gcs public upload failed", e);
        }
    }

    @Override
    public boolean delete(String key, Long generation) {
        try {
            if (generation == null) {
                storage().delete(BlobId.of(bucket, key));
                return true;
            }
            storage().delete(BlobId.of(bucket, key, generation), Storage.BlobSourceOption.generationMatch());
            return true;
        } catch (StorageException e) {
            if (e.getCode() == 412) {
                return false;
            }
            throw e;
        }
    }

    @Override
    public ObjectPage list(String prefix, String pageToken) {
        List<Storage.BlobListOption> opts = new ArrayList<>(List.of(Storage.BlobListOption.prefix(prefix),
                Storage.BlobListOption.pageSize(1000)));
        if (pageToken != null) {
            opts.add(Storage.BlobListOption.pageToken(pageToken));
        }
        Page<Blob> page = storage().list(bucket, opts.toArray(Storage.BlobListOption[]::new));
        List<StoredObject> out = new ArrayList<>();
        for (Blob b : page.getValues()) {
            out.add(new StoredObject(b.getName(), b.getContentType(), b.getSize() == null ? 0 : b.getSize(),
                    b.getCreateTimeOffsetDateTime(), b.getGeneration()));
        }
        return new ObjectPage(out, page.hasNextPage() ? page.getNextPageToken() : null);
    }

    @Override
    public String publicUrl(String key) {
        return baseUrl + key;
    }
}
