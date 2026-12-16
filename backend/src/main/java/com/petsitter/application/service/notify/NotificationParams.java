package com.petsitter.application.service.notify;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.exception.InvalidNotificationException;

import java.text.NumberFormat;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 範本參數（SD-NOTIFY §2.4.1）：不可變值物件，鍵為範本變數名。值型別只接受 {@code String}（GLOBAL §2.7 strip，空 = 未提供）、
 * {@link Money}（{@code $ 1,800}）、{@code OffsetDateTime} / {@code Instant}（Asia/Taipei {@code YYYY-MM-DD HH:mm}）、
 * {@code LocalDate}（{@code YYYY-MM-DD}）、{@code List<NotificationParams>}（區段迭代）。其他型別（含裸數字）→
 * {@link InvalidNotificationException}，避免金額忘記格式化。值為 null 等於未提供。
 */
public final class NotificationParams {

    public static final ZoneId TAIPEI = ZoneId.of("Asia/Taipei");
    private static final DateTimeFormatter MINUTE = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final NotificationParams EMPTY = new NotificationParams(Map.of());

    /** 金額（INT 元），輸出 {@code $ 1,800}（SD-FRONTEND-SPEC §6.4.1）。 */
    public record Money(int amount) {
        @Override
        public String toString() {
            return "$ " + NumberFormat.getIntegerInstance(Locale.US).format(amount);
        }
    }

    private final Map<String, Object> values;

    private NotificationParams(Map<String, Object> values) {
        this.values = values;
    }

    public static NotificationParams empty() {
        return EMPTY;
    }

    public static NotificationParams of(String key, Object value) {
        return EMPTY.with(key, value);
    }

    public static NotificationParams of(String k1, Object v1, String k2, Object v2) {
        return EMPTY.with(k1, v1).with(k2, v2);
    }

    public static Money money(int amount) {
        return new Money(amount);
    }

    /** 回傳加上（或覆寫）一個鍵的新物件；值為 null 或 strip 後為空字串 → 等於未提供（移除該鍵）。 */
    public NotificationParams with(String key, Object value) {
        if (key == null || key.isBlank()) {
            throw new InvalidNotificationException("param key required");
        }
        Object normalized = normalize(key, value);
        Map<String, Object> copy = new LinkedHashMap<>(values);
        if (normalized == null) {
            copy.remove(key);
        } else {
            copy.put(key, normalized);
        }
        return new NotificationParams(Collections.unmodifiableMap(copy));
    }

    public Set<String> keys() {
        return values.keySet();
    }

    public boolean isEmpty() {
        return values.isEmpty();
    }

    /** 渲染用的 context：所有值已格式化為字串（清單為 {@code List<Map>}）。 */
    public Map<String, Object> toContext() {
        Map<String, Object> out = new LinkedHashMap<>();
        values.forEach((k, v) -> out.put(k, format(v)));
        return out;
    }

    private static Object normalize(String key, Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof String s) {
            return TextRules.stripToNull(s);
        }
        if (value instanceof Money || value instanceof OffsetDateTime || value instanceof Instant || value instanceof LocalDate) {
            return value;
        }
        if (value instanceof List<?> list) {
            List<NotificationParams> items = new ArrayList<>();
            for (Object o : list) {
                if (!(o instanceof NotificationParams p)) {
                    throw new InvalidNotificationException("param '" + key + "' list items must be NotificationParams");
                }
                items.add(p);
            }
            return List.copyOf(items);
        }
        throw new InvalidNotificationException("param '" + key + "' has unsupported type " + value.getClass().getSimpleName());
    }

    private static Object format(Object v) {
        if (v instanceof OffsetDateTime t) {
            return t.atZoneSameInstant(TAIPEI).format(MINUTE);
        }
        if (v instanceof Instant i) {
            return i.atZone(TAIPEI).format(MINUTE);
        }
        if (v instanceof LocalDate d) {
            return d.format(DAY);
        }
        if (v instanceof List<?> list) {
            return list.stream().map(o -> ((NotificationParams) o).toContext()).toList();
        }
        return v.toString();
    }

    @Override
    public String toString() {
        // 不輸出值（可能含使用者輸入），只列鍵
        return "NotificationParams" + values.keySet();
    }
}
