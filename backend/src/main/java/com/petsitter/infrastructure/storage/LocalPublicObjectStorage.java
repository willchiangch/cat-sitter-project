package com.petsitter.infrastructure.storage;

import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.service.supply.PublicObjectStorage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.Stream;

/**
 * SD-SUPPLY §8.1 local profile 的公開物件實作：存於 local media 目錄的 {@code public/} 子目錄；網址
 * {@code http://localhost:8080/local-media/public/}（匿名白名單 {@code GET /local-media/public/**}，LOCAL_ONLY）。
 */
@Component
@Profile("local")
public class LocalPublicObjectStorage implements PublicObjectStorage {

    private final Path root;
    private final String baseUrl;

    public LocalPublicObjectStorage(@Value("${app.storage.local.dir:/tmp/cat_sitter_media}") String dir,
                                    @Value("${app.supply.avatar-public-base-url:http://localhost:8080/local-media/public/}") String baseUrl) {
        this.root = Paths.get(dir).resolve("public").normalize();
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
    }

    private Path resolve(String key) {
        Path p = root.resolve(key).normalize();
        if (!p.startsWith(root)) {
            throw new IllegalArgumentException("invalid object key");
        }
        return p;
    }

    @Override
    public void put(String key, byte[] bytes, String contentType) {
        try {
            Path target = resolve(key);
            Files.createDirectories(target.getParent());
            Files.write(target, bytes, java.nio.file.StandardOpenOption.CREATE_NEW);
        } catch (IOException e) {
            throw new StorageUnavailableException("local public upload failed", e);
        }
    }

    @Override
    public boolean delete(String key, Long generation) {
        try {
            Files.deleteIfExists(resolve(key));
            return true;
        } catch (IOException e) {
            throw new IllegalStateException("local public delete failed", e);
        }
    }

    @Override
    public ObjectPage list(String prefix, String pageToken) {
        Path dir = resolve(prefix);
        if (!Files.isDirectory(dir)) {
            return new ObjectPage(List.of(), null);
        }
        try (Stream<Path> walk = Files.walk(dir)) {
            return new ObjectPage(walk.filter(Files::isRegularFile).map(p -> {
                try {
                    BasicFileAttributes a = Files.readAttributes(p, BasicFileAttributes.class);
                    String key = root.relativize(p).toString().replace('\\', '/');
                    return new StoredObject(key, key.endsWith(".png") ? "image/png" : "image/jpeg", a.size(),
                            OffsetDateTime.ofInstant(a.creationTime().toInstant(), ZoneOffset.UTC), null);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
            }).toList(), null);
        } catch (IOException e) {
            throw new IllegalStateException("local public list failed", e);
        }
    }

    @Override
    public String publicUrl(String key) {
        return baseUrl + key;
    }
}
