package com.petsitter.application.service.notify;

import java.util.Set;

/**
 * 通知對象（{@code subject_user_id}）在該則通知情境中的角色（SD-NOTIFY §6.3 NA1 / NA2 名稱規則，使用者 2026-12-16 決定）。
 * 由「收件角色 + 通知類型」決定，不看對象帳號有哪些 profile（雙角色帳號在飼主情境不得被當成保母）：
 * <ul>
 *   <li>收件者為 OWNER：所有帶對象的通知（訂單、行程、記事本、媒體、停權、推薦）對象皆為保母。</li>
 *   <li>收件者為 SITTER：訂單 / 行程類對象為飼主；保母之間的過渡事件（信任圈邀請 / 接受、收到推薦）對象為保母。</li>
 * </ul>
 * 新增「SITTER 收件、對象為保母」的通知類型時必須加入 {@link #SITTER_SUBJECT_TYPES_FOR_SITTER}。
 */
public final class NotificationSubjectRole {

    public static final Set<String> SITTER_SUBJECT_TYPES_FOR_SITTER =
            Set.of("TRUST_CIRCLE_INVITED", "TRUST_CIRCLE_ACCEPTED", "REFERRAL_RECEIVED");

    private NotificationSubjectRole() {
    }

    /** 回傳 {@code OWNER} 或 {@code SITTER}。 */
    public static String of(String recipientRole, String type) {
        if ("OWNER".equals(recipientRole)) {
            return "SITTER";
        }
        return SITTER_SUBJECT_TYPES_FOR_SITTER.contains(type) ? "SITTER" : "OWNER";
    }
}
