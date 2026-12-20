package com.petsitter.application.port;

import java.util.UUID;

/**
 * 熟客名單（保母登錄）查詢（SD-ORDER §2.4.2；SD-IDENTITY 實作，R1 為過渡實作恆 false）。
 * {@code ownerUserId} 帳號當下的正規化 Email 在 {@code sitterId} 的熟客名單上 → true；帳號不存在、已註銷、無 Email → false。
 * 不看保母方案等級、鎖定、停權、門禁（PRD-001 BR-22、BR-25）。不寫任何資料。
 */
public interface RegularListQuery {

    /** 兩參數皆非 null；本 SD 只在呼叫者為 OWNER token 時呼叫。 */
    boolean isListed(UUID sitterId, UUID ownerUserId);
}
