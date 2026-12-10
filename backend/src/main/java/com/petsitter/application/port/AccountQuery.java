package com.petsitter.application.port;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 帳號摘要（SD-IDENTITY 擁有；SD-TRUST §2.4 K3 / K4 的 Email 與註冊姓名）。單次查詢，≤ 200 筆。 */
public interface AccountQuery {

    int MAX_BATCH = 200;

    Map<UUID, AccountSummary> findSummaries(Set<UUID> userIds);

    record AccountSummary(String email, String fullName, boolean closed) {
    }
}
