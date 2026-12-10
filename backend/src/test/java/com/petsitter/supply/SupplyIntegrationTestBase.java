package com.petsitter.supply;

import com.petsitter.trust.TrustIntegrationTestBase;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.ResultActions;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/** SD-SUPPLY 整合測試共用基礎（§10.1）：沿用 SD-TRUST / 訂單基礎，另有公開 bucket 替身 {@code publicStorage}。 */
public abstract class SupplyIntegrationTestBase extends TrustIntegrationTestBase {

    protected static final String SP = "/api/sitter/profile";

    /** 請求 body 序列化：保留 null（應用程式 JsonMapper 為 non-null 輸出，會把 {@code "bio": null} 變成缺鍵）。 */
    protected static final tools.jackson.databind.json.JsonMapper RAW = tools.jackson.databind.json.JsonMapper.builder().build();

    protected ResultActions sp1(String token) throws Exception {
        return mvc.perform(getAs(SP, token));
    }

    protected ResultActions sp2(String token, Object body) throws Exception {
        var b = put(SP).contentType(MediaType.APPLICATION_JSON).content(body instanceof String s ? s : RAW.writeValueAsString(body));
        if (token != null) {
            b.header("Authorization", token);
        }
        return mvc.perform(b);
    }

    protected ResultActions sp4(String token, Object visibility) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("visibility", visibility);
        var b = put(SP + "/visibility").contentType(MediaType.APPLICATION_JSON).content(RAW.writeValueAsString(body));
        if (token != null) {
            b.header("Authorization", token);
        }
        return mvc.perform(b);
    }

    protected ResultActions sp3(String token, byte[] bytes, String declaredType, String filename) throws Exception {
        var b = multipart(SP + "/avatar");
        if (bytes != null) {
            b.file(new MockMultipartFile("file", filename, declaredType, bytes));
        }
        if (token != null) {
            b.header("Authorization", token);
        }
        return mvc.perform(b);
    }

    protected Map<String, Object> profile(String name, String bio, List<String> tags, List<Map<String, String>> areas) {
        Map<String, Object> m = new HashMap<>();
        m.put("displayName", name);
        m.put("bio", bio);
        m.put("tags", tags);
        m.put("serviceAreas", areas);
        return m;
    }

    protected Map<String, Object> standardProfile() {
        return profile("小明保母", "你好，我是小明。", List.of("老貓照護", "餵藥"),
                List.of(area("臺北市", "大安區"), area("新北市", "板橋區")));
    }

    protected static Map<String, String> area(String city, String district) {
        return Map.of("city", city, "district", district);
    }

    /** 新北市 29 區 + 臺北市前 {@code extra} 區。 */
    protected static List<Map<String, String>> areas(int count) {
        String[] ntpc = {"板橋區", "三重區", "中和區", "永和區", "新莊區", "新店區", "樹林區", "鶯歌區", "三峽區", "淡水區", "汐止區", "瑞芳區",
                "土城區", "蘆洲區", "五股區", "泰山區", "林口區", "深坑區", "石碇區", "坪林區", "三芝區", "石門區", "八里區", "平溪區",
                "雙溪區", "貢寮區", "金山區", "萬里區", "烏來區"};
        String[] tpe = {"松山區", "信義區", "大安區", "中山區", "中正區"};
        List<Map<String, String>> out = new ArrayList<>();
        for (String d : ntpc) {
            out.add(area("新北市", d));
        }
        for (String d : tpe) {
            out.add(area("臺北市", d));
        }
        return out.subList(0, count);
    }

    protected void addKeyword(String keyword) {
        jdbc.update("INSERT INTO forbidden_keywords (id, keyword, created_by) VALUES (?, ?, ?)", UUID.randomUUID(), keyword, admin);
    }

    protected String visibility(UUID sitterId) {
        List<String> v = jdbc.queryForList("SELECT visibility FROM sitter_public_profiles WHERE sitter_id = ?", String.class, sitterId);
        return v.isEmpty() ? null : v.get(0);
    }

    /** 訂閱逾期鎖定（到期日在 Asia/Taipei 前天）。 */
    protected void lockSubscription(UUID sitterId) {
        jdbc.update("UPDATE subscriptions SET expired_at = now() - interval '3 days' WHERE sitter_id = ?", sitterId);
        if (count("SELECT count(*) FROM subscriptions WHERE sitter_id = ?", sitterId) == 0) {
            jdbc.update("INSERT INTO subscriptions (id, sitter_id, plan_tier, expired_at) VALUES (?, ?, 'PRO', now() - interval '3 days')",
                    UUID.randomUUID(), sitterId);
        }
    }
}
