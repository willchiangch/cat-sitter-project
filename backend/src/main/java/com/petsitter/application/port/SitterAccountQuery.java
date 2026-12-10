package com.petsitter.application.port;

import java.util.UUID;

/** 保母帳號是否有效（SD-IDENTITY 擁有；SD-TRUST §2.4、SD-SUPPLY §2.4.2 共用）：帳號存在、未註銷、有 SITTER profile。 */
public interface SitterAccountQuery {

    boolean isActiveSitter(UUID userId);
}
