package testsupport.supply;

import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.service.supply.PublicObjectStorage;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;

/** SD-SUPPLY §8.1 公開 bucket 的記憶體替身：可注入上傳 / 刪除失敗、可設定物件建立時間、記錄 I/O 是否在交易內。 */
public class FakePublicObjectStorage implements PublicObjectStorage {

    public record Obj(byte[] bytes, String contentType, OffsetDateTime createdAt, long generation) {
    }

    private final Map<String, Obj> objects = new ConcurrentHashMap<>();
    private final AtomicLong generations = new AtomicLong(5000);
    public final List<String> ioInsideTransaction = Collections.synchronizedList(new ArrayList<>());
    public final AtomicInteger putCalls = new AtomicInteger();
    public volatile boolean failPut;
    public volatile Predicate<String> failDelete = k -> false;
    public volatile int pageSize = 1000;

    public void reset() {
        objects.clear();
        ioInsideTransaction.clear();
        putCalls.set(0);
        failPut = false;
        failDelete = k -> false;
        pageSize = 1000;
    }

    private void io(String op) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            ioInsideTransaction.add(op);
        }
    }

    public boolean exists(String key) {
        return objects.containsKey(key);
    }

    public Obj get(String key) {
        return objects.get(key);
    }

    public List<String> keys(String prefix) {
        return objects.keySet().stream().filter(k -> k.startsWith(prefix)).sorted().toList();
    }

    public void putAt(String key, byte[] bytes, String contentType, OffsetDateTime createdAt) {
        objects.put(key, new Obj(bytes, contentType, createdAt, generations.incrementAndGet()));
    }

    @Override
    public void put(String key, byte[] bytes, String contentType) {
        io("put " + key);
        putCalls.incrementAndGet();
        if (failPut) {
            throw new StorageUnavailableException("fake public put failure", null);
        }
        objects.put(key, new Obj(bytes, contentType, OffsetDateTime.now(ZoneOffset.UTC), generations.incrementAndGet()));
    }

    @Override
    public boolean delete(String key, Long generation) {
        io("delete " + key);
        if (failDelete.test(key)) {
            throw new IllegalStateException("fake public delete failure");
        }
        Obj o = objects.get(key);
        if (o == null) {
            return true;
        }
        if (generation != null && o.generation() != generation) {
            return false;
        }
        objects.remove(key);
        return true;
    }

    @Override
    public ObjectPage list(String prefix, String pageToken) {
        List<String> keys = keys(prefix);
        int start = pageToken == null ? 0 : Integer.parseInt(pageToken);
        int end = Math.min(keys.size(), start + pageSize);
        List<StoredObject> out = new ArrayList<>();
        for (String k : keys.subList(start, end)) {
            Obj o = objects.get(k);
            if (o != null) {
                out.add(new StoredObject(k, o.contentType(), o.bytes().length, o.createdAt(), o.generation()));
            }
        }
        out.sort(Comparator.comparing(StoredObject::key));
        return new ObjectPage(out, end < keys.size() ? String.valueOf(end) : null);
    }

    @Override
    public String publicUrl(String key) {
        return "https://storage.googleapis.com/test-avatars/" + key;
    }
}
