package com.petsitter.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** E28 待辦清單（SD-ORDER §10.3 AdminTaskListIntegrationTest；PRD-020 AC-1.3）。 */
@DisplayName("E28 AdminTaskListIntegrationTest")
class AdminTaskListIntegrationTest extends AdminMediationTestBase {

    private UUID task(String type, UUID orderId, UUID paymentId, String status, String createdAt) {
        UUID id = UUID.randomUUID();
        boolean resolved = "RESOLVED".equals(status);
        jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role, resolution, resolved_by, resolved_at, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, 'SYSTEM', ?, ?, ?, ?::timestamptz)",
                id, type, orderId, paymentId, status, resolved ? "ADMIN_VOIDED" : null, resolved ? admin : null,
                resolved ? OffsetDateTime.parse("2026-12-04T03:00:00Z") : null, createdAt);
        return id;
    }

    private JsonNode list(String query) throws Exception {
        return body(mvc.perform(getAs("/api/admin/tasks" + query, adminToken())).andExpect(status().isOk()));
    }

    private List<String> ids(JsonNode page) {
        List<String> out = new ArrayList<>();
        page.get("content").forEach(t -> out.add(t.get("taskId").asString()));
        return out;
    }

    @Test
    @DisplayName("PRD-020 AC-1.3 OPEN 依 created_at 由舊到新（T-A → T-B → T-C）、不含 RESOLVED、不輸出 resolution / resolvedAt；status=RESOLVED 只含 T-D 且帶 resolution / resolvedAt，其訂單 E27 為 200；type 篩選")
    void openAndResolved() throws Exception {
        UUID oa = book(d1());
        UUID pa = quote(oa);
        UUID ob = book(d1().plusDays(1));
        UUID oc = book(d1().plusDays(2));
        UUID pc = quote(oc);
        UUID od = book(d1().plusDays(3));
        UUID pd = quote(od);
        UUID tc = task("MODIFICATION_PAYMENT_DISPUTE", oc, pc, "OPEN", "2026-12-03T02:00:00Z");
        UUID ta = task("INITIAL_PAYMENT_UNVERIFIED", oa, pa, "OPEN", "2026-12-01T02:00:00Z");
        UUID tb = task("SERVICE_DISPUTE", ob, null, "OPEN", "2026-12-02T02:00:00Z");
        UUID td = task("INITIAL_PAYMENT_UNVERIFIED", od, pd, "RESOLVED", "2026-11-30T02:00:00Z");

        JsonNode open = list("");
        assertThat(ids(open)).containsExactly(ta.toString(), tb.toString(), tc.toString());
        assertThat(open.get("totalElements").asLong()).isEqualTo(3);
        JsonNode first = open.get("content").get(0);
        assertThat(first.get("type").asString()).isEqualTo("INITIAL_PAYMENT_UNVERIFIED");
        assertThat(first.get("orderId").asString()).isEqualTo(oa.toString());
        assertThat(first.get("paymentId").asString()).isEqualTo(pa.toString());
        assertThat(first.get("status").asString()).isEqualTo("OPEN");
        assertThat(OffsetDateTime.parse(first.get("createdAt").asString())).isEqualTo(OffsetDateTime.parse("2026-12-01T02:00:00Z"));
        open.get("content").forEach(t -> {
            assertThat(t.has("resolution")).isFalse();
            assertThat(t.has("resolvedAt")).isFalse();
        });
        assertThat(open.get("content").get(1).has("paymentId")).isFalse();
        assertThat(ids(list("?status=OPEN"))).containsExactly(ta.toString(), tb.toString(), tc.toString());
        assertThat(ids(list("?type=SERVICE_DISPUTE"))).containsExactly(tb.toString());

        JsonNode resolved = list("?status=RESOLVED");
        assertThat(ids(resolved)).containsExactly(td.toString());
        JsonNode d = resolved.get("content").get(0);
        assertThat(d.get("status").asString()).isEqualTo("RESOLVED");
        assertThat(d.get("resolution").asString()).isEqualTo("ADMIN_VOIDED");
        assertThat(OffsetDateTime.parse(d.get("resolvedAt").asString())).isEqualTo(OffsetDateTime.parse("2026-12-04T03:00:00Z"));
        for (JsonNode t : resolved.get("content")) {
            mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), UUID.fromString(t.get("orderId").asString()))).andExpect(status().isOk());
        }
    }

    @Test
    @DisplayName("PRD-020 AC-1.3 created_at 相同時依 id 由小到大；分頁 page / size；無資料兩種 status 皆空陣列")
    void tieBreakAndPaging() throws Exception {
        assertThat(list("").get("content").size()).isZero();
        assertThat(list("?status=RESOLVED").get("content").size()).isZero();
        List<String> expected = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            expected.add(task("SERVICE_DISPUTE", book(d1().plusDays(i)), null, "OPEN", "2026-12-02T02:00:00Z").toString());
        }
        expected.sort(String::compareTo);
        assertThat(ids(list(""))).containsExactlyElementsOf(expected);
        JsonNode p1 = list("?page=1&size=2");
        assertThat(ids(p1)).containsExactly(expected.get(2));
        assertThat(p1.get("page").asInt()).isEqualTo(1);
        assertThat(p1.get("size").asInt()).isEqualTo(2);
        assertThat(p1.get("totalElements").asLong()).isEqualTo(3);
    }

    @Test
    @DisplayName("PRD-020 AC-1.3 / EX-17 參數驗證：size=101 / size=51 → 400 field=size、max=50；size=50 → 200；status=FOO → 400 field=status；type=FOO → 400 field=type")
    void validation() throws Exception {
        for (String size : List.of("101", "51")) {
            mvc.perform(getAs("/api/admin/tasks?size=" + size, adminToken())).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andExpect(jsonPath("$.payload.field").value("size"))
                    .andExpect(jsonPath("$.payload.max").value(50));
        }
        mvc.perform(getAs("/api/admin/tasks?size=50&status=RESOLVED", adminToken())).andExpect(status().isOk());
        mvc.perform(getAs("/api/admin/tasks?status=FOO", adminToken())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("status"));
        mvc.perform(getAs("/api/admin/tasks?type=FOO", adminToken())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("type"));
    }
}
