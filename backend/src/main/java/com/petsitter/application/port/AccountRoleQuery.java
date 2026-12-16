package com.petsitter.application.port;

import java.util.Set;
import java.util.UUID;

/** 帳號擁有的角色 profile（SD-IDENTITY 擁有，SD-NOTIFY §2.4.2 新增；NA4 {@code otherRoleAvailable} / {@code otherRoleHasUnread}）。 */
public interface AccountRoleQuery {

    /** {@code OWNER} / {@code SITTER} 子集；ADMIN 帳號為空集合。 */
    Set<String> profileRoles(UUID userId);
}
