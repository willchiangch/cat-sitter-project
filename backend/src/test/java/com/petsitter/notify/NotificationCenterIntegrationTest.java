package com.petsitter.notify;

import com.petsitter.application.port.AccountQuery;
import com.petsitter.application.port.UserDisplayQuery;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-NOTIFY §6.3 NA1–NA6（PRD-014 AC-2.1、2.2、2.3、2.4 API、2.6 API、2.8 情境 1–2）。前提資料依 PRD §8 子模組 2：
 * U（= 預設保母，另加 OWNER profile）以 SITTER 收件：飼主 A 2 則未讀、飼主 B 1 則已讀、平台 KYC 1 則未讀；以 OWNER 收件：保母 C 1 則未讀。
 */
@DisplayName("SD-NOTIFY NotificationCenterIntegrationTest")
class NotificationCenterIntegrationTest extends NotifyIntegrationTestBase {

    @MockitoSpyBean
    private NamedParameterJdbcTemplate namedJdbc;
    @MockitoSpyBean
    private UserDisplayQuery userDisplayQuery;
    @MockitoSpyBean
    private AccountQuery accountQuery;
    @MockitoSpyBean
    private com.petsitter.application.port.PublicProfileQuery publicProfileQuery;

    private UUID u;
    private UUID a;
    private UUID b;
    private UUID c;
    private UUID a1;
    private UUID a2;
    private UUID kyc;
    private UUID cOwner;

    private static OffsetDateTime at(String iso) {
        return OffsetDateTime.parse(iso);
    }

    @BeforeEach
    void world() {
        u = sitter;
        fx.profile(u, "CLIENT", "UNVERIFIED");
        a = owner;
        jdbc.update("UPDATE users SET full_name = '飼主 A' WHERE id = ?", a);
        b = stranger;
        c = fx.user("c-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.profile(c, "SITTER", "VERIFIED");
        a1 = inApp(u, "SITTER", a, "A 第一則", at("2026-12-09T05:00:00Z"), false);
        a2 = inApp(u, "SITTER", a, "新預約申請", at("2026-12-10T02:00:00Z"), false);
        inApp(u, "SITTER", b, "B 已讀", at("2026-12-09T02:00:00Z"), true);
        kyc = inApp(u, "SITTER", null, "實名認證已通過", at("2026-12-08T02:00:00Z"), false);
        cOwner = inApp(u, "OWNER", c, "保母 C 已報價", at("2026-12-07T02:00:00Z"), false);
    }

    private String uSitter() {
        return bearer(u, "SITTER");
    }

    private String uOwner() {
        return bearer(u, "OWNER");
    }

    private JsonNode get(String url, String token, Object... vars) throws Exception {
        return body(mvc.perform(getAs(url, token, vars)).andExpect(status().isOk()));
    }

    @Test
    @DisplayName("PRD-014 AC-2.1 角色隔離：SITTER 不見保母 C；OWNER 帶 role=SITTER 仍只回 OWNER；OWNER token 標記本人 SITTER 通知 → 403 ROLE_MISMATCH、仍未讀")
    void roleIsolation() throws Exception {
        JsonNode s = get("/api/notifications/groups", uSitter());
        assertThat(s.get("content").findValuesAsString("subjectUserId")).doesNotContain(c.toString());
        JsonNode o = get("/api/notifications/groups?role=SITTER", uOwner());
        assertThat(o.get("content")).hasSize(1);
        assertThat(o.get("content").get(0).get("subjectUserId").asString()).isEqualTo(c.toString());
        assertThat(o.has("platform")).isFalse();
        read(a2, uOwner()).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        assertThat(row(a2).get("is_read")).isEqualTo(false);
    }

    @Test
    @DisplayName("PRD-014 AC-2.2 情境 1 第一層：平台置頂（未讀 1、最新標題）、飼主 A（未讀 2、最新一則 2026-12-10T02:00Z）、飼主 B（未讀 0）；名稱與排序")
    void groups() throws Exception {
        JsonNode g = get("/api/notifications/groups", uSitter());
        assertThat(g.get("platform").get("unreadCount").asInt()).isEqualTo(1);
        assertThat(g.get("platform").get("latest").get("notificationId").asString()).isEqualTo(kyc.toString());
        assertThat(g.get("platform").get("latest").get("title").asString()).isEqualTo("實名認證已通過");
        assertThat(g.get("totalElements").asInt()).isEqualTo(2);
        JsonNode first = g.get("content").get(0);
        assertThat(first.get("subjectUserId").asString()).isEqualTo(a.toString());
        assertThat(first.get("subjectDisplayName").asString()).isEqualTo("飼主 A");
        assertThat(first.get("subjectClosed").asBoolean()).isFalse();
        assertThat(first.get("unreadCount").asInt()).isEqualTo(2);
        assertThat(first.get("latest").get("notificationId").asString()).isEqualTo(a2.toString());
        assertThat(OffsetDateTime.parse(first.get("latest").get("createdAt").asString()).toInstant()).isEqualTo(at("2026-12-10T02:00:00Z").toInstant());
        JsonNode second = g.get("content").get(1);
        assertThat(second.get("subjectUserId").asString()).isEqualTo(b.toString());
        assertThat(second.get("unreadCount").asInt()).isZero();
    }

    @Test
    @DisplayName("PRD-014 AC-1.8 情境 3 / BR-24：對象已註銷 → subjectClosed = true、不輸出 subjectDisplayName")
    void closedSubject() throws Exception {
        jdbc.update("UPDATE users SET is_deleted = true WHERE id = ?", a);
        JsonNode first = get("/api/notifications/groups", uSitter()).get("content").get(0);
        assertThat(first.get("subjectClosed").asBoolean()).isTrue();
        assertThat(first.has("subjectDisplayName")).isFalse();
    }

    @Test
    @DisplayName("PRD-014 AC-2.2 情境 2：保母 P 停權，飼主 O 有 CONFIRMED 與 PENDING 兩張訂單 → O 只有 1 則，歸在 P 群組（非平台）、關聯訂單為空")
    void suspensionGroupedUnderSitter() throws Exception {
        UUID p = newSitter("VERIFIED");
        UUID o = fx.user("o-" + UUID.randomUUID() + "@test.com", "OWNER");
        fx.profile(o, "CLIENT", "UNVERIFIED");
        fx.order(o, p, "CONFIRMED");
        fx.order(o, p, "PENDING");
        suspend(p, Map.of("suspendReason", "r")).andExpect(status().isOk());
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'", o)).isEqualTo(1);
        JsonNode g = get("/api/notifications/groups", bearer(o, "OWNER"));
        assertThat(g.has("platform")).isFalse();
        assertThat(g.get("content")).hasSize(1);
        assertThat(g.get("content").get(0).get("subjectUserId").asString()).isEqualTo(p.toString());
        assertThat(jdbc.queryForObject("SELECT related_order_id FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'",
                UUID.class, o)).isNull();
    }

    @Test
    @DisplayName("PRD-014 AC-2.3 第二層：A 的 2 則新到舊、未讀；查看後仍未讀（BR-14）；NA3 平台不輸出 subject；亂填 UUID → 200 空、subject 只有 id")
    void items() throws Exception {
        JsonNode it = get("/api/notifications/groups/{s}/items", uSitter(), a);
        assertThat(it.get("subject").get("subjectDisplayName").asString()).isEqualTo("飼主 A");
        assertThat(it.get("content").findValuesAsString("id")).containsExactly(a2.toString(), a1.toString());
        JsonNode item = it.get("content").get(0);
        assertThat(item.get("isRead").asBoolean()).isFalse();
        assertThat(item.has("readAt")).isFalse();
        assertThat(item.get("linkPath").asString()).isEqualTo("/sitter/orders");
        assertThat(item.has("emailStatus")).isFalse();
        assertThat(item.has("relatedOrderId")).isFalse();
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND role_target = 'SITTER' AND NOT is_read", u)).isEqualTo(3);

        JsonNode pf = get("/api/notifications/groups/platform/items", uSitter());
        assertThat(pf.has("subject")).isFalse();
        assertThat(pf.get("content").findValuesAsString("id")).containsExactly(kyc.toString());

        UUID random = UUID.randomUUID();
        JsonNode none = get("/api/notifications/groups/{s}/items", uSitter(), random);
        assertThat(none.get("content")).isEmpty();
        assertThat(none.get("subject").get("subjectUserId").asString()).isEqualTo(random.toString());
        assertThat(none.get("subject").has("subjectDisplayName")).isFalse();
        // 另一角色的對象 → 不洩漏
        assertThat(get("/api/notifications/groups/{s}/items", uSitter(), c).get("content")).isEmpty();
        mvc.perform(getAs("/api/notifications/groups/not-a-uuid/items", uSitter())).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("PRD-014 AC-2.4 API：標記已讀 → isRead、readAt；A 群組未讀 2 → 1；重送 → 200、readAt 不變（EX-8）")
    void markRead() throws Exception {
        JsonNode r = body(read(a2, uSitter()).andExpect(status().isOk()));
        assertThat(r.get("id").asString()).isEqualTo(a2.toString());
        assertThat(r.get("isRead").asBoolean()).isTrue();
        String readAt = r.get("readAt").asString();
        assertThat(get("/api/notifications/groups", uSitter()).get("content").get(0).get("unreadCount").asInt()).isEqualTo(1);
        clock.advance(java.time.Duration.ofMinutes(5));
        JsonNode again = body(read(a2, uSitter()).andExpect(status().isOk()));
        assertThat(again.get("readAt").asString()).isEqualTo(readAt);
        JsonNode item = get("/api/notifications/groups/{s}/items", uSitter(), a).get("content").get(0);
        assertThat(item.get("isRead").asBoolean()).isTrue();
        assertThat(item.get("readAt").asString()).isEqualTo(readAt);
    }

    @Test
    @DisplayName("PRD-014 AC-2.6 情境 1：未讀數 3、otherRoleHasUnread = true、otherRoleAvailable = true；OWNER 全讀後 false；只有 SITTER profile → 皆 false")
    void unreadCount() throws Exception {
        JsonNode n = get("/api/notifications/unread-count", uSitter());
        assertThat(n.get("unreadCount").asInt()).isEqualTo(3);
        assertThat(n.get("otherRoleHasUnread").asBoolean()).isTrue();
        assertThat(n.get("otherRoleAvailable").asBoolean()).isTrue();
        read(cOwner, uOwner()).andExpect(status().isOk());
        assertThat(get("/api/notifications/unread-count", uSitter()).get("otherRoleHasUnread").asBoolean()).isFalse();
        JsonNode only = get("/api/notifications/unread-count", bearer(c, "SITTER"));
        assertThat(only.get("otherRoleAvailable").asBoolean()).isFalse();
        assertThat(only.get("otherRoleHasUnread").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("PRD-014 AC-2.6 情境 2：未讀 120 → API 回 120（不封頂）；未讀 0 → 0")
    void unreadNotCapped() throws Exception {
        for (int i = 0; i < 117; i++) {
            inApp(u, "SITTER", a, "x" + i, at("2026-12-01T00:00:00Z").plusMinutes(i), false);
        }
        assertThat(get("/api/notifications/unread-count", uSitter()).get("unreadCount").asInt()).isEqualTo(120);
        assertThat(get("/api/notifications/unread-count", bearer(c, "SITTER")).get("unreadCount").asInt()).isZero();
    }

    @Test
    @DisplayName("PRD-014 AC-2.6 情境 3：SITTER 全部標為已讀 → updated 3、OWNER 那則仍未讀；再送 → 200、updated 0")
    void readAll() throws Exception {
        JsonNode r = body(mvc.perform(post("/api/notifications/read-all").header("Authorization", uSitter())).andExpect(status().isOk()));
        assertThat(r.get("updated").asInt()).isEqualTo(3);
        assertThat(get("/api/notifications/unread-count", uSitter()).get("unreadCount").asInt()).isZero();
        assertThat(row(cOwner).get("is_read")).isEqualTo(false);
        JsonNode again = body(mvc.perform(post("/api/notifications/read-all").header("Authorization", uSitter())).andExpect(status().isOk()));
        assertThat(again.get("updated").asInt()).isZero();
        assertThat(count("SELECT count(*) FROM notifications WHERE is_read AND read_at IS NULL")).isZero();
    }

    @Test
    @DisplayName("PRD-014 AC-2.8 情境 1：25 個飼主群組 + 平台 → 第 1 頁 20 個 + 平台、totalElements 25；第 2 頁 5 個、無平台")
    void pagination() throws Exception {
        jdbc.update("DELETE FROM notifications WHERE user_id = ? AND subject_user_id IS NOT NULL", u);
        for (int i = 0; i < 25; i++) {
            UUID o = fx.user("p" + i + "-" + UUID.randomUUID() + "@test.com", "OWNER");
            inApp(u, "SITTER", o, "t" + i, at("2026-12-01T00:00:00Z").plusHours(i), false);
        }
        JsonNode p0 = get("/api/notifications/groups", uSitter());
        assertThat(p0.get("content")).hasSize(20);
        assertThat(p0.get("totalElements").asInt()).isEqualTo(25);
        assertThat(p0.get("page").asInt()).isZero();
        assertThat(p0.get("size").asInt()).isEqualTo(20);
        assertThat(p0.has("platform")).isTrue();
        assertThat(p0.get("content").get(0).get("latest").get("title").asString()).isEqualTo("t24");
        JsonNode p1 = get("/api/notifications/groups?page=1", uSitter());
        assertThat(p1.get("content")).hasSize(5);
        assertThat(p1.has("platform")).isFalse();
        assertThat(p1.get("content").get(4).get("latest").get("title").asString()).isEqualTo("t0");
    }

    @Test
    @DisplayName("PRD-014 AC-2.8 情境 2 / EX-10：NA1 / NA2 / NA3 size=101 或 page=-1 → 400 VALIDATION_FAILED；size=100 → 200")
    void pageLimits() throws Exception {
        for (String url : new String[]{"/api/notifications/groups", "/api/notifications/groups/" + a + "/items",
                "/api/notifications/groups/platform/items"}) {
            mvc.perform(getAs(url + "?size=101", uSitter())).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andExpect(jsonPath("$.payload.field").value("size"));
            mvc.perform(getAs(url + "?page=-1", uSitter())).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("page"));
            mvc.perform(getAs(url + "?size=100", uSitter())).andExpect(status().isOk());
        }
    }

    @Test
    @DisplayName("SD-NOTIFY §6.3 NA1 查詢次數固定（SITTER 模式，飼主名稱 ownerDisplayNames）：3 個群組與 25 個群組皆為通知表 4 句 + 名稱 1 次 + 註銷 1 次（無 N+1）")
    void groupsQueryCountIsConstant() throws Exception {
        int[] small = countQueries(uSitter());
        for (int i = 0; i < 23; i++) {
            UUID o = fx.user("q" + i + "-" + UUID.randomUUID() + "@test.com", "OWNER");
            inApp(u, "SITTER", o, "t" + i, at("2026-12-01T00:00:00Z").plusHours(i), false);
        }
        int[] large = countQueries(uSitter());
        assertThat(small).containsExactly(4, 1, 1, 0);
        assertThat(large).containsExactly(4, 1, 1, 0);
    }

    @Test
    @DisplayName("SD-NOTIFY §6.3 NA1 查詢次數固定（OWNER 模式，保母對象只查公開名稱）：3 個群組與 25 個群組句數相同")
    void groupsQueryCountIsConstantOwnerMode() throws Exception {
        for (int i = 0; i < 2; i++) {
            UUID s = fx.user("os" + i + "-" + UUID.randomUUID() + "@test.com", "SITTER");
            fx.profile(s, "SITTER", "VERIFIED");
            inApp(u, "OWNER", s, "s" + i, at("2026-12-02T00:00:00Z").plusHours(i), false);
        }
        int[] small = countQueries(uOwner());
        for (int i = 0; i < 22; i++) {
            UUID s = fx.user("ol" + i + "-" + UUID.randomUUID() + "@test.com", "SITTER");
            fx.profile(s, "SITTER", "VERIFIED");
            inApp(u, "OWNER", s, "l" + i, at("2026-12-03T00:00:00Z").plusHours(i), false);
        }
        int[] large = countQueries(uOwner());
        JsonNode g = get("/api/notifications/groups?size=100", uOwner());
        assertThat(g.get("totalElements").asInt()).isEqualTo(25);
        // 通知表 4 句、保母對象只查公開名稱 1 次（不經 UserDisplayQuery，避免退回本名）、註銷 1 次
        assertThat(small).containsExactly(4, 0, 1, 1);
        assertThat(large).isEqualTo(small);
    }

    private UUID sitterNamed(String fullName, String publicName) {
        UUID s = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = ? WHERE id = ?", fullName, s);
        jdbc.update("""
                INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, ?, ?)
                ON CONFLICT (sitter_id) DO UPDATE SET display_name = EXCLUDED.display_name, visibility = EXCLUDED.visibility""",
                UUID.randomUUID(), s, publicName, publicName == null ? "HIDDEN" : "PUBLIC");
        return s;
    }

    @Test
    @DisplayName("SD-NOTIFY §6.3 名稱依對象角色（使用者 2026-12-16 決定）：保母 A（公開名稱「小花姐姐」、本名「王美花」）邀請保母 B 加入信任圈 → B 的 /sitter 群組與第二層名稱為公開名稱，群組回應不含本名")
    void sitterSubjectUsesPublicName() throws Exception {
        UUID a2 = sitterNamed("王美花", "小花姐姐");
        UUID b2 = newSitter("VERIFIED");
        mvc.perform(post("/api/sitter/trust-circle/requests/{t}", b2).header("Authorization", bearer(a2, "SITTER")))
                .andExpect(status().is2xxSuccessful());
        String raw = mvc.perform(getAs("/api/notifications/groups", bearer(b2, "SITTER"))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode g = json.readTree(raw);
        assertThat(g.get("content")).hasSize(1);
        assertThat(g.get("content").get(0).get("subjectUserId").asString()).isEqualTo(a2.toString());
        assertThat(g.get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("小花姐姐");
        assertThat(raw).doesNotContain("王美花");
        JsonNode it = get("/api/notifications/groups/{s}/items", bearer(b2, "SITTER"), a2);
        assertThat(it.get("subject").get("subjectDisplayName").asString()).isEqualTo("小花姐姐");
    }

    @Test
    @DisplayName("SD-NOTIFY §6.3 名稱退回（使用者 2026-12-16 決定）：保母無公開名稱或公開檔案隱藏 → 「保母」（不退回本名，SITTER / OWNER 模式皆同）；飼主無帳號名稱 → 「飼主」")
    void fallbacksNeverExposeRealName() throws Exception {
        UUID noPublic = sitterNamed("王美花", null);
        UUID b2 = newSitter("VERIFIED");
        mvc.perform(post("/api/sitter/trust-circle/requests/{t}", b2).header("Authorization", bearer(noPublic, "SITTER")))
                .andExpect(status().is2xxSuccessful());
        String raw = mvc.perform(getAs("/api/notifications/groups", bearer(b2, "SITTER"))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(raw).get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("保母");
        assertThat(raw).doesNotContain("王美花");
        // OWNER 模式：對象保母無公開名稱 → 「保母」
        inApp(owner, "OWNER", noPublic, "x", now(), false);
        String ownerRaw = mvc.perform(getAs("/api/notifications/groups", ownerToken())).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(ownerRaw).get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("保母");
        assertThat(ownerRaw).doesNotContain("王美花");
        // 公開檔案隱藏（有名稱）→ 同樣「保母」（使用者 2026-12-16 決定：查不到 / 隱藏 → 保母）
        UUID hidden = sitterNamed("張隱藏", "隱藏名");
        jdbc.update("UPDATE sitter_public_profiles SET visibility = 'HIDDEN' WHERE sitter_id = ?", hidden);
        inApp(owner, "OWNER", hidden, "y", now().plusSeconds(1), false);
        String hiddenRaw = mvc.perform(getAs("/api/notifications/groups", ownerToken())).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(hiddenRaw).get("content").get(0).get("subjectUserId").asString()).isEqualTo(hidden.toString());
        assertThat(json.readTree(hiddenRaw).get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("保母");
        assertThat(hiddenRaw).doesNotContain("張隱藏", "隱藏名");
        // 飼主無名稱 → 「飼主」
        jdbc.update("UPDATE users SET full_name = NULL WHERE id = ?", a);
        JsonNode s1 = get("/api/notifications/groups", uSitter()).get("content").get(0);
        assertThat(s1.get("subjectUserId").asString()).isEqualTo(a.toString());
        assertThat(s1.get("subjectDisplayName").asString()).isEqualTo("飼主");
    }

    @Test
    @DisplayName("SD-NOTIFY §6.3 雙角色對象依通知情境：同一對象先有訂單通知（飼主情境）、後有信任圈邀請（保母情境）→ 依最新一則顯示公開名稱；之後再來訂單通知 → 顯示飼主帳號名稱")
    void dualRoleSubjectFollowsLatestContext() throws Exception {
        UUID d = sitterNamed("陳雙角", "雙角保母");
        fx.profile(d, "CLIENT", "UNVERIFIED");
        inApp(u, "SITTER", d, "新預約申請", now().minusHours(2), false);
        UUID invite = inApp(u, "SITTER", d, "信任圈邀請", now().minusHours(1), false);
        jdbc.update("UPDATE notifications SET type = 'TRUST_CIRCLE_INVITED', category = 'REFERRAL' WHERE id = ?", invite);
        assertThat(get("/api/notifications/groups", uSitter()).get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("雙角保母");
        assertThat(get("/api/notifications/groups/{s}/items", uSitter(), d).get("subject").get("subjectDisplayName").asString())
                .isEqualTo("雙角保母");
        inApp(u, "SITTER", d, "新預約申請", now(), false);
        assertThat(get("/api/notifications/groups", uSitter()).get("content").get(0).get("subjectDisplayName").asString()).isEqualTo("陳雙角");
    }

    /** 回傳 [通知表語句數、UserDisplayQuery 呼叫數、AccountQuery 呼叫數、PublicProfileQuery.findDisplayNames 呼叫數]。 */
    private int[] countQueries(String token) throws Exception {
        Object j = AopTestUtils.getUltimateTargetObject(namedJdbc);
        Object d = AopTestUtils.getUltimateTargetObject(userDisplayQuery);
        Object q = AopTestUtils.getUltimateTargetObject(accountQuery);
        Object pp = AopTestUtils.getUltimateTargetObject(publicProfileQuery);
        Mockito.clearInvocations(j, d, q, pp);
        get("/api/notifications/groups", token);
        return new int[]{
                // 每次實際執行都會經過一次 3 參數的 getPreparedStatementCreator（2 參數版委派給它，spy 內部自呼叫也會記錄）；只計通知表語句
                (int) Mockito.mockingDetails(j).getInvocations().stream()
                        .filter(i -> i.getMethod().getName().equals("getPreparedStatementCreator") && i.getArguments().length == 3)
                        .filter(i -> String.valueOf((Object) i.getArgument(0)).contains("FROM notifications")).count(),
                Mockito.mockingDetails(d).getInvocations().size(),
                Mockito.mockingDetails(q).getInvocations().size(),
                (int) Mockito.mockingDetails(pp).getInvocations().stream()
                        .filter(i -> i.getMethod().getName().equals("findDisplayNames")).count()};
    }
}
