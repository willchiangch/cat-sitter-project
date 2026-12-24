# SD-SUPPLY: 保母供給設計文件（本版：公開檔案、標籤、服務區域、頭像、公開 / 隱藏、敏感詞）

| 項目 | 內容 |
|------|------|
| 狀態 | Approved （範圍與歸屬；PRD-019 / 010 / 029 細部設計待下一輪 /sd，核准前不得 /dev） |
| 建立日期 | 2026-12-07 |
| 涵蓋 PRD | PRD-018（**In Review**：2026-12-24 回寫 BR-9 保母清單例外後退回，待使用者重新核准；前次 Approved 2026-12-07，含 AC-1.2 情境 4 核准後小修）。PRD-019（保母清單，Approved 2026-12-24）：本版只登記範圍、歸屬與待設計項（§2.6），API、DDL 與 AC 對應待下一輪 /sd 增補。`00-SD-PLAN.md` §0 另把 PRD-003、004、025 歸本 SD；核准後以修訂方式增補，本版不設計，現行程式為過渡實作 |
| 擁有的 Table | 本版新增 / 接手：`sitter_public_profiles`、`sitter_profile_tags`、`sitter_profile_service_areas`、`forbidden_keywords`（沿用既有表）、`forbidden_keyword_audits`。過渡期暫留、待收縮遷移刪除：`profiles.display_name`、`profiles.bio`、`profiles.avatar_url`、`profiles.is_visible`、`sitter_tags`、`sitter_service_areas`（§5.2）。`profiles.is_open` 由 SD-TRUST 收縮遷移刪除，本 SD 只移除讀取（§5.2）；`profiles.version` 本 SD 不使用（去留由 SD-IDENTITY 決定）。`favorite_sitters`（保母清單，PRD-019；既有表 `V20260719_03`，`uk_favorite_owner_sitter (owner_id, sitter_id)` 唯一；PRD-019 §9 寫的 `client_favorite_sitters` 為舊稱，以實際表名為準；改造 DDL 待設計，§2.6）。`service_plans`、問卷、收款帳號待對應 PRD 增補時列入 |
| 依賴的 SD | SD-ORDER（`SitterBookabilityQuery.evaluate`，E31 的可預約判斷，本 SD 不複製判斷，§2.4.2；需 SD-ORDER 核准後修訂，§11.3 R-1）；SD-TRUST（`SitterStandingQuery.get` / `getAll`：`kycStatus` 五值、`kycPassed()`、`suspended`，依 SD-TRUST §2.3.1；本 SD 只讀）；SD-BILLING（`SubscriptionQuery.current`：等級與鎖定）；SD-IDENTITY（`SitterAccountQuery.isActiveSitter`：帳號未註銷且有 SITTER profile）；SD-GLOBAL-SPEC（§2.5 實體基底、§2.6 例外對映、§2.7 空白與字數、§2.8 分頁 / multipart、§4.3 稽核）。PRD-019 新增依賴（皆**待設計**，§2.6）：SD-ORDER `SitterBookabilityQuery.evaluateAll`（批次版，SD-ORDER §2.4.1）；SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（DN-1，既有）、`SitterAccountQuery` 批次版（已註銷判定，F-5）、帳號註銷掛勾呼叫本 SD（F-7，與 CQ-6 同一掛勾點） |
| 遵守 | `SD-GLOBAL-SPEC.md`、`SD-FRONTEND-SPEC.md`、`docs/sa/00-DOMAIN-BASELINE.md`、`docs/sa/nfr/03-SECURITY.md`（NFR-003） |
| 取代 | SD-018（本 SD 核准後由使用者改 `Superseded`）；SD-019 已由使用者改 `Superseded`（2026-12-24，需求由 PRD-019 取代，只作現況參考）；SD-003、004 與 SD-007 收款帳號部分待增補後再取代 |

> 共用概念（角色、SaaS 額度、鎖定 / 停權、錯誤碼與判斷順序、時間）一律引用 DOMAIN-BASELINE（下稱 baseline），本文件不重新定義。
> 禁止貼實作程式碼；類別只寫名稱與一句責任。DDL 為契約的一部分，照寫。
> 端點代號：`SP1`–`SP6`（公開檔案）、`SK1`–`SK3`（敏感詞）、`SC1`（排程）、`ST1`–`ST2`（測試支援）。TS-018 / TS-JOURNEY-05 的佔位代號對照見 §10.3。

---

## 1. AC 對應實作

> PRD-018 共 **23 條 AC**（子模組 1：8、子模組 2：7、子模組 3：8），全部列出。「列鎖」= §3.2 `PublicProfileRowLocker.getOrCreateForUpdate`（`INSERT ... ON CONFLICT DO NOTHING` 後 `SELECT ... FOR NO KEY UPDATE`，`lock_timeout 3s`）。測試欄為新建整合測試（§10.1），`@DisplayName` 以 `PRD-018 AC-x.y` 開頭。

| PRD | AC | API / 畫面 | Table / 欄位 | 鎖 / 交易 | 測試 |
|-----|----|-----------|-------------|----------|------|
| PRD-018 | AC-1.1 整筆覆寫 | SP2 `PUT /api/sitter/profile`；缺鍵與 `null` 分開判斷（§6.3 SP2）；body 的 `sitterId` 等未知欄位忽略 | `sitter_public_profiles.display_name` / `bio`（strip 後空白存 NULL）；`sitter_profile_tags`、`sitter_profile_service_areas` 整組刪除後重建 | 單一交易；列鎖 | `PublicProfileEditIntegrationTest` |
| PRD-018 | AC-1.2 欄位上限 | SP2 400 `VALIDATION_FAILED`（`field`、`max`、`index`）；標籤去重 `TagDedupKey`（NFKC + 移除空白 + ASCII 小寫，不移除標點 / 符號）；區域對照 `TaiwanDistrictCatalog` | `ck_spp_display_name_len`、`ck_spp_bio_len`、`ck_spt_len`、`ck_spt_order`、`ck_spsa_order`、`ux_spsa_area` 作最後防線 | 驗證在取鎖前（不觸 DB） | `PublicProfileEditIntegrationTest`、`TagDedupKeyTest`、`TaiwanDistrictCatalogTest` |
| PRD-018 | AC-1.3 頭像檢查 | SP3 `POST /api/sitter/profile/avatar`（multipart `file`）；`MediaInspector` 檔頭判定 JPEG / PNG；≤ 2,097,152 bytes；物件 `Content-Type` 與副檔名由判定格式決定；容器上限 20 MB → 400 | `sitter_public_profiles.avatar_object_key`；公開 bucket `avatars/{sitterId}/{uploadId}.{jpg或png}` | 檢查與上傳在交易外；只有參照更新在交易內 | `SitterAvatarIntegrationTest` |
| PRD-018 | AC-1.4 頭像 GCS 失敗 | SP3：上傳失敗 → 503 `STORAGE_UNAVAILABLE`；上傳後交易失敗 → 500 `INTERNAL_ERROR` 並 best-effort 刪除新物件，刪不掉交 SC1 | `avatar_object_key` 不變 | 交易 B 回滾 | `SitterAvatarIntegrationTest`（儲存替身注入失敗） |
| PRD-018 | AC-1.5 鎖定 / 停權 | SP2 / SP3 / SP4（含切到 `HIDDEN`、設成相同值）→ 403 `SUBSCRIPTION_LOCKED`（判斷第 13 步，`SupplyLockPolicy`）；SP1 照常 200；KYC `PENDING_REVIEW` 不擋 | 不寫任何欄位；SP3 不寫 GCS | 檢查在取鎖前 | `PublicProfileEditIntegrationTest`、`SitterAvatarIntegrationTest` |
| PRD-018 | AC-1.6 權限 | SP1–SP4 `@PreAuthorize("hasRole('SITTER')")` → OWNER / ADMIN 403 `ROLE_MISMATCH`；無 token 401；SITTER 無 profile → 404（`SitterAccountQuery.isActiveSitter`），不建列 | 404 時 `sitter_public_profiles` 不新增列 | 404 判斷在列鎖前 | `SupplyIdentityFromTokenSecurityTest` |
| PRD-018 | AC-1.7 預設隱藏與切換 | 無列 = `HIDDEN`、顯示名稱未儲存（V1）；SP4 `PUT /api/sitter/profile/visibility`；名稱未儲存切 `PUBLIC` → 422 `PROFILE_INCOMPLETE`（`field=displayName`）；隱藏不影響 SD-ORDER E6 報價（E6 不讀公開狀態） | `sitter_public_profiles.visibility`；`ck_spp_public_needs_name` | 列鎖 | `PublicProfileEditIntegrationTest`（情境 3 以真 E6 驗證） |
| PRD-018 | AC-1.8 更換頭像 | SP3：交易 B 提交後刪舊物件；刪除失敗仍 200，SC1 `POST /api/internal/cron/storage/avatar-orphans` 清除 | `avatar_object_key` 換新；舊物件不被任何列參照 | 列鎖序列化同一保母的更換 | `SitterAvatarIntegrationTest`、`AvatarOrphanCleanupIntegrationTest` |
| PRD-018 | AC-2.1 完整檔案（BOOKABLE / PAUSED） | SP5 `GET /api/sitters/{sitterId}/profile`；`bookability` 取自 SD-ORDER `SitterBookabilityQuery`；`SELF` / `PAUSED` / `BOOKABLE` 回五欄；無 `isOpen`、`gated` | 讀 `sitter_public_profiles` + tags + areas | 唯讀 | `PublicProfileViewIntegrationTest` |
| PRD-018 | AC-2.2 NOT_VERIFIED 不回內容 | SP5 只回 `sitterId`、`bookability` | — | 唯讀 | `PublicProfileViewIntegrationTest` |
| PRD-018 | AC-2.3 UNAVAILABLE 三成因相同 | SP5 回應只有 `sitterId`、`bookability=UNAVAILABLE`；等級即時查詢（BASIC 時黑名單失效） | — | 唯讀 | `PublicProfileViewIntegrationTest` |
| PRD-018 | AC-2.4 本人預覽 | SP5 檢視者 = token `userId`，不論 `currentRole`；`SELF` 先於其他判斷 | — | 唯讀 | `PublicProfileViewIntegrationTest` |
| PRD-018 | AC-2.5 404 | SP5 先呼叫 `SitterAccountQuery.isActiveSitter`（與 E31 同一個 `PublicProfileQuery.sitterExists`）→ 404 `NOT_FOUND` | — | 唯讀 | `PublicProfileViewIntegrationTest` |
| PRD-018 | AC-2.6 與 E31 一致 | SP5 與 E31 呼叫同一個 `SitterBookabilityQuery.evaluate(sitterId, viewerId)`，無第二份判斷 | — | 唯讀 | `PublicProfileViewIntegrationTest`（五組資料同一呼叫者兩端點比對） |
| PRD-018 | AC-2.7 自介收合 | `/booking/:sitterId` 頁首 `ClampedText`（5 行，§9.4）；`public-booking-sitter-bio-toggle`「顯示更多」/「隱藏內容」 | — | — | Vitest `ClampedText.test.tsx`（stub `scrollHeight` / `clientHeight`，只驗切換邏輯、`aria-expanded`、文案；jsdom 無版面計算）；實際行數由 TS-018 PM-08、PM-09（真瀏覽器、mock API）驗證 |
| PRD-018 | AC-3.1 正規化防繞過 | SP2 422 `PROFILE_FORBIDDEN_KEYWORD`（`field`、`keyword` = 詞庫原詞）；`KeywordNormalizer`（NFKC → 移除空白、Unicode P / S 類、格式字元 Cf、組合用字元 Mn → ASCII 小寫）；正規化後為空的舊詞跳過不比對（記 WARN） | 讀 `forbidden_keywords`（每次請求即時讀，不快取） | 同 SP2 交易 | `KeywordNormalizerTest`、`ForbiddenKeywordMatchIntegrationTest` |
| PRD-018 | AC-3.2 檢查欄位與不改寫 | 檢查顯示名稱、自介、每個標籤（`index` = 請求陣列位置）；服務區域不檢查；儲存值不被正規化 | `bio` 原樣存 | 同上 | `ForbiddenKeywordMatchIntegrationTest` |
| PRD-018 | AC-3.3 子字串誤判接受 | 子字串比對 | — | 同上 | `ForbiddenKeywordMatchIntegrationTest` |
| PRD-018 | AC-3.4 不追溯、全欄位重驗 | 新增詞不改既有列；SP2 每次重驗四個文字欄（含未改動欄） | — | 同上 | `ForbiddenKeywordMatchIntegrationTest` |
| PRD-018 | AC-3.5 ADMIN 新增 | SK2 `POST /api/admin/forbidden-keywords` → 201；strip 1–20 字；正規化後空 → 400；正規化後重複 → 409 `FORBIDDEN_KEYWORD_DUPLICATE`；下一個 SP2 即生效 | `forbidden_keywords`；`forbidden_keyword_audits`（`FORBIDDEN_KEYWORD_ADDED`） | `pg_advisory_xact_lock(7002, 0)` 序列化新增；稽核同交易（`MANDATORY`） | `ForbiddenKeywordAdminIntegrationTest` |
| PRD-018 | AC-3.6 ADMIN 刪除與查詢 | SK3 `DELETE /api/admin/forbidden-keywords/{keywordId}` → 204；不存在 404；SK1 `GET ...?q=&size=`，`size` > 100 → 400；**API 清單無敏感詞 PUT / PATCH**（PRD-018 §9.1 X-8） | `forbidden_keyword_audits`（`FORBIDDEN_KEYWORD_DELETED`） | 稽核同交易 | `ForbiddenKeywordAdminIntegrationTest` |
| PRD-018 | AC-3.7 敏感詞端點權限 | SK1–SK3 `@PreAuthorize("hasRole('ADMIN')")` | — | — | `SupplyIdentityFromTokenSecurityTest` |
| PRD-018 | AC-3.8 稽核同交易 | `ForbiddenKeywordAuditWriter`（`MANDATORY`）；注入「寫稽核後失敗」→ 500、詞與稽核皆 0 列 | — | 同一交易回滾 | `ForbiddenKeywordAdminIntegrationTest`（`@MockitoSpyBean` 於寫入後拋例外） |

## 2. 模組邊界

### 2.1 負責

- **公開檔案聚合**（PRD-018）：顯示名稱、自介、標籤、服務區域、頭像參照、公開 / 隱藏的全部寫入；保母本人讀取（SP1）與對外讀取（SP5）。
- **頭像物件**：公開 bucket `avatars/` 前綴的上傳、更換、舊物件刪除與孤兒清除（SC1）。
- **服務區域清單**：內建台灣縣市行政區清單（§5.4）的單一來源與查詢（SP6）。
- **敏感詞庫**：詞庫維護（SK1–SK3）、稽核、比對規則（`KeywordNormalizer`、`ForbiddenKeywordMatcher`）。
- **鎖定 / 停權對公開檔案設定的阻擋**：`SupplyLockPolicy`（PRD-003 / 004 增補時沿用）。

### 2.2 不負責

| 項目 | 歸屬 | 本 SD 的關係 |
|------|------|-------------|
| 可預約判斷（`SELF` / `NOT_VERIFIED` / `UNAVAILABLE` / `PAUSED` / `BOOKABLE`）、月額度計數、門禁名單評估 | SD-ORDER（E31）、SD-IDENTITY（門禁） | SP5 只呼叫 `SitterBookabilityQuery.evaluate`；公開 / 隱藏是其輸入（本 SD 提供 `PublicProfileQuery.isVisible`） |
| KYC 狀態、停權與解除停權（PRD-017 T4 / T5） | SD-TRUST | 只讀 `SitterStandingQuery`；停權**不改寫**本 SD 的 `visibility`（PRD-018 BR-11、PRD-017 BR-4） |
| 訂閱等級、到期、鎖定 | SD-BILLING | 只讀 `SubscriptionQuery` |
| 帳號、SITTER profile 是否存在、帳號註銷 | SD-IDENTITY | 只讀 `SitterAccountQuery`；註銷時頭像處理見 CQ-6 |
| 保母清單卡片的可預約判斷本身（PRD-019 BR-5） | SD-ORDER（`SitterBookabilityQuery`；批次版待設計，SD-ORDER §2.4.1） | 保母清單（PRD-019，2026-12-24 Approved）**屬本 SD**（§2.6）；卡片狀態只呼叫 `SitterBookabilityQuery`（viewer = 飼主本人），不自行組合隱藏 / KYC / 門禁 / 鎖定；名稱依 DN-1 呼叫 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（PRD-019 BR-7）。卡片不含標籤（使用者 2026-12-10 決定，PRD-019 BR-7 定案） |
| 轉介候選清單與轉介（PRD-010，In Review：2026-12-24 核准後因 BR-13 修訂退回，待重新核准） | SD-TRUST（PRD-010 併入，`00-SD-PLAN` §0） | 2026-12-24 起本 SD 不再負責：候選條件改為 PRD-010 BR-11（對訂單 owner `bookability = BOOKABLE`），`ReferralService` 改寫移交 SD-TRUST；§2.5 舊四條件僅為現行過渡程式的紀錄 |
| ADMIN 後台導覽入口（PRD-020） | SD-ORDER（PRD-020 CQ-11，2026-12-24） | 導覽「敏感詞庫」連 `/admin/forbidden-keywords`（本 SD 頁面，只呼叫 SK1–SK3）；本 SD 不擁有導覽 |
| 預約頁（方案、送單、問卷） | SD-ORDER | 頁首內容（§9.3 `public-booking-sitter-*`）由本 SD 定義，頁面其餘屬 SD-ORDER §9.1 |

### 2.3 對外提供

| Service / 介面 | 方法（責任） | 使用者 | 交易 |
|---------------|-------------|-------|------|
| `PublicProfileQuery`（本 SD 正式實作 `PublicProfileQueryImpl`，取代 `TransitionalPublicProfileQuery`） | `sitterExists(UUID sitterId)`：委派 `SitterAccountQuery.isActiveSitter` | SD-ORDER E1 / E31 404；本 SD SP5 | `SUPPORTS`，唯讀 |
| 同上 | `isVisible(UUID sitterId)`：有列且 `visibility = 'PUBLIC'` | SD-ORDER `BookingRules`（`UNAVAILABLE` 判斷） | `SUPPORTS` |
| 同上 | `findDisplayName(UUID sitterId)` → `Optional<String>`：**只回**公開檔案顯示名稱（strip 後非空才回；不論 `PUBLIC` / `HIDDEN`），不含帳號名稱退回；委派 `findDisplayNames(Set.of(id))` | 只需要公開名稱、不需退回的呼叫端（目前無；需要退回者一律用 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`，DN-1） | `SUPPORTS` |
| 同上 | `findDisplayNames(Set<UUID> sitterIds)` → `Map<UUID, String>`：只含已儲存顯示名稱者（語意同單筆版）；一次查詢 | SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（DN-1 完整退回的唯一實作，SD-TRUST 飼主停權通知、SD-NOTIFY 通知文案經它取得） | `SUPPORTS` |
| 同上 | `findVisibleIds(Set<UUID> sitterIds)` → `Set<UUID>`：其中 `visibility = 'PUBLIC'` 者；一次查詢 | 本 SD 過渡改寫的 `FavoriteSitterService`、現行 `ReferralService`（避免逐筆 `isVisible` 的 N+1；PRD-019 / PRD-010 正式設計改用 `SitterBookabilityQuery` 後，兩者不再直接呼叫，§2.6、SD-TRUST §2.6） | `SUPPORTS` |
| 同上 | `findCards(Set<UUID> sitterIds)` → `Map<UUID, ProfileCard>`（`displayName`、`avatarUrl`，皆可缺）；固定 1 次查詢 | PRD-019 過渡實作（`FavoriteSitterService`） | `SUPPORTS` |
| `PublicProfileTestSupport` | `forceVisibility(UUID sitterId, boolean visible, String displayNameIfMissing)`；`listAvatarObjects(UUID sitterId)`；`cleanup(Set<UUID> sitterIds, Set<UUID> testAdminIds)` | SD-ORDER §10.4 `sitter-setup` / cleanup、本 SD ST1 | `REQUIRED` |

`PublicProfileQueryImpl` 只依賴 Repository 與 `SitterAccountQuery`，**不得**依賴 `PublicProfileViewService`：SP5 → `SitterBookabilityQuery`（SD-ORDER）→ `BookingRules` → `PublicProfileQuery`，拆成獨立 bean 才不會形成 bean 循環。

**顯示名稱退回規則（DN-1，本 SD 擁有；TS-JOURNEY-05 Q-2 使用者已決）**：任何對外文案（通知、我的最愛、訂單畫面）要顯示「保母名稱」時，依序取 (1) `PublicProfileQuery.findDisplayName(s)` 的公開檔案顯示名稱；(2) 帳號顯示名稱（SD-IDENTITY `users.full_name`，strip 後非空）；(3) 兩者皆空由呼叫端的固定文案處理（例 SD-TRUST CQ-4「您預約的保母」）。`findDisplayName(s)` 本身**只回 (1)**；(1)→(2) 的完整退回**只有一份實作**：SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（現行過渡實作 `TransitionalUserDisplayQuery`，本 SD §8.4 改寫為「`findDisplayNames` → 未設定者退回 `users.full_name`」）。需要完整退回的呼叫端（SD-TRUST 飼主停權通知等）一律呼叫 `UserDisplayQuery.sitterDisplayNames`，不自行組合 (1)(2)，讓退回邏輯集中在一處。呼叫端不得自訂其他順序，也不得因 `HIDDEN` 而跳過 (1)。

### 2.4 跨模組介面簽名

#### 2.4.1 本 SD 實作、其他 SD 呼叫

| 介面 / 方法 | 參數 | 回傳 | 傳播 | 例外 |
|------------|------|------|------|------|
| `PublicProfileQuery.sitterExists` | `UUID sitterId` | `boolean` | `SUPPORTS` | 無 |
| `PublicProfileQuery.isVisible` | `UUID sitterId` | `boolean`（無列 → false） | `SUPPORTS` | 無 |
| `PublicProfileQuery.findDisplayName` | `UUID sitterId` | `Optional<String>` | `SUPPORTS` | 無 |
| `PublicProfileQuery.findDisplayNames` | `Set<UUID>`（≤ 200） | `Map<UUID, String>` | `SUPPORTS` | 超過 200 拋 `IllegalStateException`（程式錯誤 → 500；不用 `IllegalArgumentException`，因 GLOBAL §2.6 將其對映 400） |
| `PublicProfileQuery.findVisibleIds` | `Set<UUID>`（≤ 200） | `Set<UUID>` | `SUPPORTS` | 同上 |
| `PublicProfileQuery.findCards` | `Set<UUID>`（≤ 200） | `Map<UUID, ProfileCard>` | `SUPPORTS` | 同上 |

#### 2.4.2 其他 SD 實作、本 SD 呼叫

| 實作 SD | 介面 / 方法 | 參數 | 回傳 | 傳播 | 狀態 |
|--------|------------|------|------|------|------|
| SD-ORDER | `SitterBookabilityQuery.evaluate` | `UUID sitterId`、`UUID viewerId`（匿名 null） | `Bookability`（`SELF` / `NOT_VERIFIED` / `UNAVAILABLE` / `PAUSED` / `BOOKABLE`）= 現行 `BookingRules.evaluate(sitterId, viewerId, PlanPolicy.status(sitterId)).bookability()`；不含 404 判斷 | `SUPPORTS` | **新增**（SD-ORDER 核准後修訂 R-1） |
| SD-TRUST | `SitterStandingQuery.get` / `getAll` | `UUID sitterId` / `Collection<UUID>`（≤ 200） | `SitterStanding`：`kycStatus` 五值（`UNVERIFIED` / `PENDING_REVIEW` / `VERIFIED` / `REJECTED` / `SUSPENDED`）、`suspended`、`kycPassed()`（= `VERIFIED` 或 `SUSPENDED`） | `SUPPORTS` | 依 SD-TRUST §2.3.1（相對 SD-ORDER §2.4.2 過渡版改五值、`verified()` 改名 `kycPassed()`）。本 SD：`SupplyLockPolicy` 只讀 `suspended`；現行過渡 `ReferralService` 讀 `kycPassed()` 與 `suspended`（2026-12-24 起改寫歸 SD-TRUST）；一律不比對字串 `"VERIFIED"` |
| SD-BILLING | `SubscriptionQuery.current` | `UUID sitterId` | `SubscriptionStatus`（`tier`、`locked`） | `SUPPORTS` | 既有 |
| SD-IDENTITY | `SitterAccountQuery.isActiveSitter` | `UUID userId` | `boolean`：帳號存在、未註銷、有 SITTER profile | `SUPPORTS` | **新增**；SD-IDENTITY 重建前由 `TransitionalSitterAccountQuery` 實作（讀 `users.is_deleted` 與 `profiles` `type='SITTER'`，即現行 `TransitionalPublicProfileQuery.sitterExists` 的邏輯搬家）。SD-TRUST 同用本名稱與語意（已註銷視為不存在），共用同一過渡實作 |

- `SupplyLockPolicy.requireNotLocked(sitterId)`：`SubscriptionQuery.current(sitterId).locked()` **或** `SitterStandingQuery.get(sitterId).suspended()` 任一為真 → `SupplyException(SUBSCRIPTION_LOCKED)`。SD-ORDER 契約已規定 `locked` 含停權，再 OR 一次 `suspended` 是讓本 SD 不依賴 SD-BILLING 何時把停權併入（技術決策 D-6）。

### 2.5 轉介候選 `available` 條件（現行過渡實作紀錄；2026-12-24 起由 PRD-010 BR-11 取代，改寫歸 SD-TRUST）

- **已取代**：PRD-010（In Review，待重新核准；BR-11 未變）BR-11 定義轉介候選 = 發起保母已成立夥伴中，對該訂單 owner 的 `bookability = BOOKABLE` 者，以 SD-ORDER `SitterBookabilityQuery.evaluate(sitterId, viewer = 訂單 owner)` 判斷；不符者不列、不標原因（取代下列「列出但 `available=false`」）。`ReferralService` 的改寫、候選查詢的批次化與 RR-2 一併移交 SD-TRUST（SD-TRUST §2.6，待設計）。本 SD 不再定義轉介條件。
- **現行過渡程式（僅紀錄，SD-TRUST 改寫前維持）**：`available` = `findVisibleIds` 含該保母 **且** `SitterStandingQuery.kycPassed()` **且** `!suspended` **且** `!SubscriptionQuery.current(id).locked()`；黑名單由既有 `gatekeeperService.isBlocked` 先行過濾。
- **更正（2026-12-24）**：原文「白名單（PRO 門禁）不納入」有誤：依 baseline §2.1 與 PRD-005 BR-6 / BR-7，黑名單為 PRO / ULTIMATE、白名單為 **ULTIMATE** 才生效；現行 `isBlocked` 在 PRO 也套白名單、只比對 `target_user_id`（PRD-010 §9.1 G-1、跨卡檢查 X-1 / X-2），改用 `bookability` 後此差異自然消失，`isBlocked` 可退役（退役由 SD-TRUST / SD-IDENTITY 決定）。
- 查詢次數、與 SD-TRUST §8.5 M8 的關係（原「本節為唯一定義」）同步失效：SD-TRUST M8 改為由 SD-TRUST 自行改寫 `ReferralService`。

### 2.6 保母清單（PRD-019；範圍登記，細部待設計（/sd 下一輪））

> 本節只記錄範圍、歸屬、已知約束與待設計項，**不是契約**。本 SD 的核准只涵蓋範圍與歸屬（CQ-12，使用者決定 2026-12-24）：**PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev**。下一輪 /sd 之前須先以 `/ts` 重寫 TS-019（現行檔為 2026-10-24 舊版：「服務中」、`favorite-search-*`），下一輪以重寫後的 TS-019 為準（跨 SD Z10）。

- **範圍**：飼主「保母」分頁（`/owner/sitters`，取代 `/owner/favorites`）列表、加入（預約頁 ♥ `public-booking-btn-favorite`、輸入保母代碼、送單自動加入）、移除；每位飼主上限 50 位（含已註銷卡片）；卡片 = DN-1 名稱、頭像、`bookability` 文案四種，已註銷保母只顯示「帳號已移除」、預設頭像、不可點；不通知保母、保母端無任何查詢收藏的端點（PRD-019 BR-1~BR-16）。移除以 Email / 帳號 id 搜尋保母的端點與畫面（PRD-019 BR-2、§9.1 G-3）。
- **既有介面維持**：SD-ORDER 送單後呼叫的 `FavoriteSitterService.addIfAbsent(ownerId, sitterId)`（SD-ORDER §2.4.2，已達 50 位或已存在回 false、例外由 SD-ORDER 吞掉）語意與 PRD-019 BR-1 / BR-3 一致，簽名不變。
- **待設計（/sd 下一輪）**：

| # | 項目 | 已知約束 |
|---|------|---------|
| F-1 | API 契約：加入新增 201、已在清單 200（PRD-019 BR-3 / BR-6、AC-1.1 / 1.4 / 1.6），回應 body 只含 `sitterId`、`addedAt`（BR-4）；列表（不分頁、加入時間新到舊）；移除（204 冪等）；錯誤碼 422 `FAVORITE_LIMIT_REACHED`（`limit=50`）、422 `FAVORITE_SELF_NOT_ALLOWED`、404 三情境同回應；判斷順序依 PRD-019 BR-6；不需 `Idempotency-Key`。部署相容：現況端點為 path 參數 `POST / DELETE /api/owner/favorites/{sitterId}`、錯誤碼 `FAVORITE_LIMIT_EXCEEDED`、另有 `GET /api/owner/favorites/search`；新契約若改路徑 / body 或碼名，需寫明舊前端空窗期行為（GLOBAL §3.4「部署相容」），`search` 刪除後回 404 | PRD-019 BR-1、BR-3、BR-4、BR-6、BR-13、BR-15；GLOBAL §3.4（`sitterId` 為操作對象，屬允許例外） |
| F-2 | 卡片狀態批次計算：最多 50 位 × `SitterBookabilityQuery`；需 SD-ORDER 批次版 `evaluateAll`（SD-ORDER §2.4.1 註記），本 SD 提出需求；已註銷保母不呼叫 | PRD-019 BR-5、§9 效能；Hikari ≤ 2 |
| F-3 | DDL 改造：`favorite_sitters` 現有 `is_deleted` 軟刪除與 `uk_favorite_owner_sitter` 全唯一並存，軟刪後無法再加入同一保母（違反 AC-1.6）；PRD-019 BR-15 為刪除語意 → 改硬刪除；`version` / `created_by` 等基底欄去留依 GLOBAL §2.5。**既有資料**（CQ-11，使用者決定 2026-12-24）：遷移時一律硬刪除 `is_deleted = true` 的列（含飼主移除、保母註銷時 `softDeleteByPartyId` 連帶軟刪的列，兩者事後無法區分；尚未上線，只影響測試資料）；遷移需相容前一版程式（舊程式仍軟刪除：刪除列之後舊 revision 再軟刪的列，於移除舊程式的同一發布或下一發布再清一次） | PRD-019 BR-3、BR-15、AC-1.6；遷移相容前一版程式 |
| F-4 | ~~50 位上限的跨請求序列化~~ **不做**（審查第 3 輪 S2、跨 SD Z5(d)）：手動加入與送單自動加入都是同一位飼主自己觸發，屬「不處理同一使用者多裝置自我併發」定案範圍。同一對只留一筆由唯一鍵 + `INSERT … ON CONFLICT DO NOTHING` 保證（BR-3）；上限在自我併發下可能多 1 筆，依定案接受。不新增 advisory lock 命名空間 | PRD-019 BR-1、BR-3；doc-conventions 併發定案 |
| F-5 | 已註銷保母判定與顯示：列表以 SD-IDENTITY `SitterAccountQuery`（批次版待提）判定，該筆不回名稱與頭像網址 | PRD-019 BR-10 |
| F-6 | 前端：`/owner/sitters` 路由、狀態（載入 / 空 / 錯誤）、`owner-sitters-*` testid、預約頁 ♥（`SELF` 與 SITTER 模式不顯示、匿名導登入）；刪除 `FavoriteSitters.tsx` 的 `favorite-search-*`。入口：PRD-019 §4.4 為底部導覽「保母」分頁 `nav-bottom-sitters`，但 SD-FRONTEND-SPEC §3 BottomNav 其餘 4 項仍待定 → BottomNav 定義前入口暫放 `/demo`（比照 `btn-go-preferences`，testid `btn-go-owner-sitters`），需 SD-FRONTEND-SPEC §2.13 / §3 同步登記（跨 SD Z8）。舊路由 `/owner/favorites` → `/owner/sitters` 轉址由本 SD 下一輪確認（SD-FRONTEND-SPEC §2.13 以本 SD 為準） | PRD-019 BR-8、BR-12、BR-13、BR-16、§4.4、§9 |
| F-7 | 註銷連帶：保母註銷不刪清單項（BR-10）；飼主註銷時與註銷同一交易硬刪除其全部 `favorite_sitters` 列（§12 CQ-10 已決），介面隨 SD-IDENTITY 註銷流程一併設計 | PRD-019 BR-10；本 SD CQ-6 同一掛勾點 |
| F-8 | 測試支援：`FavoriteTestSupport.seed(ownerId, sitterIds)`（AC-1.5 一次塞 50 位）、`cleanup(userIds)`；`owner-setup.favoriteSitterIds` / `favoriteFillerCount` 改呼叫它；SD-ORDER §10.4 cleanup（`E2eJourneyDataCleanupService` 直接 `DELETE FROM favorite_sitters`）改呼叫 `FavoriteTestSupport.cleanup`（跨 SD Z6）；已註銷保母的 provision（AC-2.5）沿用 KT3 註銷核心。以重寫後的 TS-019 為準 | PRD-019 AC-1.5、AC-2.5；審查第 3 輪 I4 |
| F-9 | 跨模組直接寫表（跨 SD Z6）：`AuthService.deactivateAccount`（SD-IDENTITY）以 `favoriteSitterRepository.softDeleteByPartyId` 軟刪 `owner_id = :id OR sitter_id = :id` 的列 → 改呼叫本 SD 註銷掛勾（F-7），只硬刪 `owner_id = 註銷者`，保母那方不動（BR-10）；`E2eJourneyDataCleanupService` 見 F-8。上線前必須修正（§8.4） | PRD-019 BR-10、AC-2.5；審查第 3 輪 I2 |

## 3. 狀態機

### 3.1 公開 / 隱藏（`sitter_public_profiles.visibility`）

```mermaid
stateDiagram-v2
    [*] --> HIDDEN: V1 系統（無列即 HIDDEN；首次寫入時建列）
    HIDDEN --> PUBLIC: V2 SITTER 本人 SP4（顯示名稱已儲存、未鎖定、未停權）
    PUBLIC --> HIDDEN: V3 SITTER 本人 SP4（未鎖定、未停權）
    HIDDEN --> HIDDEN: SP4 設相同值（200）
    PUBLIC --> PUBLIC: SP4 設相同值（200）
```

| 轉移 | API | 鎖 | 不符時 |
|------|-----|----|-------|
| V1 → `HIDDEN` | 無（讀取時無列視為 `HIDDEN`、`displayName` 缺；SP2 / SP3 / SP4 首次寫入以 `getOrCreateForUpdate` 建列，DB 預設 `HIDDEN`） | `INSERT ... ON CONFLICT (sitter_id) DO NOTHING` | — |
| V2 `HIDDEN` → `PUBLIC` | SP4 | 列鎖 | 422 `PROFILE_INCOMPLETE`（`field=displayName`）→ 403 `SUBSCRIPTION_LOCKED` |
| V3 `PUBLIC` → `HIDDEN` | SP4 | 列鎖 | 403 `SUBSCRIPTION_LOCKED` |
| 相同值 | SP4 | 列鎖 | 未鎖定 → 200 不改列；鎖定 → 403（BR-7「一律」優先於「相同值不視為錯誤」） |

- 停權（PRD-017 T4）、解除停權（T5）、訂閱逾期**不寫**本欄位。
- 不變式「`PUBLIC` 必有顯示名稱」由 DB `ck_spp_public_needs_name` 守護；SP2 不能把顯示名稱清空（必填），所以一旦公開就不會變回無名稱。
- 不屬 baseline 狀態機，**不寫 `order_logs`、不寫稽核**（PRD-018 CQ-16 已決）。

### 3.2 寫入鎖

| 項目 | 規則 |
|------|------|
| 鎖鍵 | `sitter_public_profiles` 中該保母的那一列（`sitter_id` 唯一） |
| 取法 | `PublicProfileRowLocker.getOrCreateForUpdate(sitterId)`：`SET LOCAL lock_timeout = '3s'` → `INSERT ... ON CONFLICT (sitter_id) DO NOTHING` → `SELECT ... FOR NO KEY UPDATE`（不擋 tags / areas 的 FK `KEY SHARE`） |
| 逾時 | 55P03 → `AbstractModuleExceptionHandler` → 409 `ORDER_BUSY` + `Retry-After: 1`（SD-GLOBAL-SPEC §2.6） |
| 範圍 | SP2、SP3 交易 B、SP4、`forceVisibility`。讀取（SP1、SP5、`PublicProfileQuery`）不加鎖 |
| 理由 | 同一保母兩個 SP2 交錯「整組刪除 + 重建」會使標籤混成兩次請求的聯集或撞唯一約束（資料錯誤，非單純後寫者勝）；兩個 SP3 交錯會讓「刪舊物件」刪到對方剛寫入的參照。列鎖成本低且只鎖單列 |
| `@Version` | `sitter_public_profiles` 繼承 `VersionedEntity`，只作最後防線；衝突 → 409 `ORDER_BUSY`（PRD-018 EX-13 的碼，技術決策 D-4）。不接受客戶端 `version`（baseline CQ-35） |
| 與 ADMIN 的併發 | 鎖定 / 停權、敏感詞新增與 SP2 / SP3 / SP4 之間不加跨表鎖：檢查與寫入在同一交易，最壞情況等價於「儲存先於停權 / 新增詞」完成，不產生錯誤資料（§11 D-7） |

## 4. 流程

### 4.1 SP2 整筆覆寫

1. Controller `@PreAuthorize("hasRole('SITTER')")`（401 / 403 `ROLE_MISMATCH` 在此）。
2. `PublicProfileCommandService.save`（`@Transactional`，單一短交易）：
   1. `SitterAccountQuery.isActiveSitter(token)` 否 → 404（不建列）。
   2. `ProfileSaveRequestParser` 以 `JsonNode` 解析，依 §6.3 SP2 規則檢查（缺鍵、`null`、型別、strip 後字數、標籤數量與每個標籤、區域數量與清單）→ 400，回第一個不合格欄位（順序 `displayName` → `bio` → `tags` → `serviceAreas`）。
   3. 標籤去重（`TagDedupKey`，保留第一個）、區域去重（完全相同的 (縣市, 行政區) 保留第一個）。
   4. `ForbiddenKeywordMatcher.findFirstHit`：當下 `SELECT id, keyword FROM forbidden_keywords`（不快取）→ 依 §6.3 命中選擇規則 → 422 `PROFILE_FORBIDDEN_KEYWORD`。比對對象為 strip 後、去重**前**的值（`index` 指請求陣列位置）。
   5. `SupplyLockPolicy.requireNotLocked` → 403 `SUBSCRIPTION_LOCKED`。
   6. 列鎖；寫 `display_name`、`bio`；刪除該列所有 tags / areas，依去重後順序重建（`sort_order` 0 起）。
   7. commit；回 200（同 SP1 回應）。
3. 無稽核、無通知、無外部 I/O。

### 4.2 SP3 上傳 / 更換頭像

```mermaid
sequenceDiagram
    participant FE as 前端
    participant SEC as Security filter
    participant API as SitterPublicProfileController
    participant SVC as SitterAvatarService（非交易協調者）
    participant DB as PostgreSQL
    participant GCS as 公開 bucket
    FE->>SEC: POST /api/sitter/profile/avatar（JWT，multipart file）
    SEC->>SEC: 401；multipart 由容器解析（> 20 MB / 21 MB → 400，早於 403 / 404，可接受）
    SEC->>API: @PreAuthorize SITTER（否則 403 ROLE_MISMATCH）
    API->>SVC: upload(token userId, file)
    Note over SVC,DB: 不開交易（各查詢 SUPPORTS、自動提交，連線用完即還）
    SVC->>DB: isActiveSitter → 否則 404
    SVC->>SVC: 缺 file → 400；MediaInspector 只讀檔頭 + getSize()（不算 SHA-256，不持有連線）：非 JPEG/PNG → 422 AVATAR_FILE_TYPE_UNSUPPORTED；> 2,097,152 → 422 AVATAR_FILE_TOO_LARGE
    SVC->>DB: SupplyLockPolicy（訂閱 / 停權）→ 403 SUBSCRIPTION_LOCKED
    SVC->>GCS: put avatars/{sitterId}/{uploadId}.{ext}，Content-Type = 判定格式（交易外）
    alt GCS 失敗
        SVC-->>FE: 503 STORAGE_UNAVAILABLE（頭像不變）
    end
    Note over SVC,DB: 交易 B
    SVC->>DB: 列鎖 getOrCreateForUpdate
    SVC->>DB: 記下舊 key，avatar_object_key = 新 key
    Note over SVC,DB: commit
    alt 交易 B 失敗
        SVC->>GCS: best-effort 刪新物件（失敗交 SC1）
        SVC-->>FE: 500 INTERNAL_ERROR
    end
    SVC->>GCS: 舊 key 存在則刪除（失敗只記 WARN，交 SC1）
    SVC-->>FE: 200（同 SP1 回應，avatarUrl = 新網址）
```

- 不提供「移除頭像」端點（PRD-018 BR-20、§9.1 X-8）。
- 重送 = 再更換一次（EX-14，無冪等鍵）：列鎖使兩次更換依序執行，每次刪除前一個參照，最終只留一個物件。
- 前置檢查與交易 B 之間被停權：不重驗，視為上傳先於停權完成（D-7）。
- 前置檢查不開交易（Hikari ≤ 2）：檔案 I/O 期間不持有 DB 連線；若現行 `MediaInspector` 只提供「整串流 + SHA-256」版本，實作時新增只讀檔頭的方法，頭像不需要雜湊。

### 4.3 SP5 對外讀取

```mermaid
sequenceDiagram
    participant FE as 預約頁 / 匿名
    participant API as PublicSitterProfileController（permitAll，Optional JWT）
    participant SVC as PublicProfileViewService
    participant ORD as SD-ORDER SitterBookabilityQuery
    participant DB as PostgreSQL
    FE->>API: GET /api/sitters/{sitterId}/profile
    API->>SVC: get(sitterId, TokenContext.tryGetUserId())
    Note over SVC,DB: @Transactional(readOnly)
    SVC->>DB: PublicProfileQuery.sitterExists → 否則 404 NOT_FOUND
    SVC->>ORD: evaluate(sitterId, viewerId)（與 E31 同一實作）
    alt NOT_VERIFIED / UNAVAILABLE
        SVC-->>FE: 200 { sitterId, bookability }（不讀檔案表）
    else SELF / PAUSED / BOOKABLE
        SVC->>DB: 讀 sitter_public_profiles + tags + areas（3 次查詢；無列 → 空檔案）
        SVC-->>FE: 200 完整檔案
    end
```

- query / body 的 `viewerId` 等參數一律不宣告、被忽略（TS-018 PV-E01）。
- 檢視者 = token `userId`，不論 `currentRole`（AC-2.4；SITTER / ADMIN 檢視他人的門禁判斷完全依 E31 實作，CQ-5）。
- `NOT_VERIFIED` / `UNAVAILABLE` 的回應物件只有兩個鍵，由固定的 `LimitedPublicProfileView` 輸出，三種 `UNAVAILABLE` 成因走同一條程式路徑，不可能夾帶成因。

### 4.4 SK2 新增敏感詞

1. `@PreAuthorize("hasRole('ADMIN')")`。
2. `ForbiddenKeywordService.add`（`@Transactional`）：解析 `keyword`（缺 / 非字串 → 400）→ strip → 空 → 400 → > 20 code point → 400（`max=20`）→ `KeywordNormalizer` 後為空 → 400（`reason=NORMALIZED_EMPTY`）→ `pg_advisory_xact_lock(7002, 0)`（常數鍵，見 §8.1）→ 讀全部詞逐一正規化比對 → 相同 → 409 `FORBIDDEN_KEYWORD_DUPLICATE` → INSERT（`created_by` = token）→ `ForbiddenKeywordAuditWriter.write(ADDED, ...)`（`MANDATORY`）→ commit → 201。
3. SK3 刪除：`DELETE ... WHERE id = ? RETURNING keyword` 0 列 → 404；寫 `DELETED` 稽核；204。兩個 ADMIN 同時刪同一詞：後者 0 列 → 404。
4. 不快取：SP2 每次在自己的交易內讀詞庫，任一 Cloud Run 實例在 ADMIN commit 後開始的 SP2 都看得到（TS-018 §4「跨實例不快取」以「程式中無記憶體快取」+ 整合測試驗證）。

## 5. 資料模型

### 5.1 擴張遷移 `V20261207_20__supply_public_profile_expand.sql`

- 版號（兩 SD 同步約定，第 2 輪審查修正；2026-12-12 依 SD-NOTIFY CQ-4 改號，使用者 2026-12-12 決定）：SD-TRUST expand `V20261207_10`、contract `V20261212_40`；本 SD expand `V20261207_20`、contract `V20261212_30`（原 `V20261207_21`）。第一次發布 `_10`、`_20`（已於 2026-12-11 部署）；SD-NOTIFY expand `V20261212_10` 先於兩份 contract 上線，因此 contract 必須大於 `20261212.10`。第二次發布 = SD-NOTIFY contract `V20261212_20` → 本 SD contract `V20261212_30` → SD-TRUST contract `V20261212_40`（三支同批，順序理由見 SD-NOTIFY §5.0）。全新 DB 依版號執行 `V20261207_10` → `V20261207_20` → `V20261212_10` → `V20261212_20` → `V20261212_30` → `V20261212_40`。
- **版號通則**（repo 未設 `spring.flyway.out-of-order`，Flyway `outOfOrder=false`：比已套用最大版號小的待套用遷移會被標 ignored、驗證失敗）：**contract 版號必須大於第一次發布已套用的最大版號**；expand 實作日若 repo 已有大於本號的版號，改為屆時最大號之後並同步 SD-TRUST；contract 實作日亦同（§5.2）。
- 順序約束：本檔回填讀 `profiles.is_open`；SD-TRUST 收縮遷移（刪 `is_open`）版號大於本檔且前置條件含「本檔已套用」。另一道防線：回填以 `(to_jsonb(p) ->> 'is_open')::boolean` 讀該欄，欄位已不存在時為 NULL → `HIDDEN`，不會因欄位缺失而失敗（例：日後有人調動版號順序）。
- 只新增表與回填，不刪不改舊欄位：滾動部署期間舊 revision 仍讀 `profiles.*` 舊欄位，不會因 schema 失敗（只會看到部署當下之前的資料，未上線，接受）。
- `lock_timeout` 沿用 SD-ORDER 遷移作法 `SET lock_timeout = '10s'`。

```sql
-- 1. 公開檔案（一保母一列；無列 = HIDDEN、名稱未儲存）
CREATE TABLE sitter_public_profiles (
    id                 UUID PRIMARY KEY,
    sitter_id          UUID NOT NULL REFERENCES users(id),
    display_name       VARCHAR(20),          -- NULL = 尚未儲存；PG varchar(n) 以字元（code point）計
    bio                VARCHAR(1000),        -- strip 後為空存 NULL
    avatar_object_key  VARCHAR(200),         -- 公開 bucket 物件鍵，不存完整網址
    visibility         VARCHAR(10) NOT NULL DEFAULT 'HIDDEN',
    version            INT NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spp_sitter UNIQUE (sitter_id),                                         -- 一保母一列；ON CONFLICT 目標
    CONSTRAINT ck_spp_visibility CHECK (visibility IN ('PUBLIC', 'HIDDEN')),
    CONSTRAINT ck_spp_public_needs_name CHECK (visibility = 'HIDDEN' OR display_name IS NOT NULL), -- BR-8 最後防線
    CONSTRAINT ck_spp_display_name_len CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 20),
    CONSTRAINT ck_spp_bio_len CHECK (bio IS NULL OR char_length(bio) BETWEEN 1 AND 1000),
    CONSTRAINT ck_spp_avatar_key CHECK (avatar_object_key IS NULL OR avatar_object_key LIKE 'avatars/%')
);
CREATE UNIQUE INDEX ux_spp_avatar_key ON sitter_public_profiles (avatar_object_key) WHERE avatar_object_key IS NOT NULL;
-- 理由：SC1 以物件鍵批次反查是否仍被參照；同一物件不得被兩列參照

-- 2. 標籤（整組取代；保留送出順序）
CREATE TABLE sitter_profile_tags (
    id          UUID PRIMARY KEY,
    profile_id  UUID NOT NULL REFERENCES sitter_public_profiles(id) ON DELETE CASCADE,
    sort_order  SMALLINT NOT NULL,
    tag         VARCHAR(10) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spt_order UNIQUE (profile_id, sort_order),   -- 順序唯一；同時是讀取索引
    CONSTRAINT ck_spt_order CHECK (sort_order BETWEEN 0 AND 9), -- 最多 10 個
    CONSTRAINT ck_spt_len CHECK (char_length(tag) BETWEEN 1 AND 10)
);
-- 不建 tag 唯一：去重鍵（NFKC + 去空白 + ASCII 小寫）只在應用層計算，DB 無法等價重現

-- 3. 服務區域（值來自 §5.4 清單；整組取代）
CREATE TABLE sitter_profile_service_areas (
    id          UUID PRIMARY KEY,
    profile_id  UUID NOT NULL REFERENCES sitter_public_profiles(id) ON DELETE CASCADE,
    sort_order  SMALLINT NOT NULL,
    city        VARCHAR(10) NOT NULL,
    district    VARCHAR(10) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spsa_order UNIQUE (profile_id, sort_order),
    CONSTRAINT ux_spsa_area UNIQUE (profile_id, city, district), -- 重複項合併的最後防線
    CONSTRAINT ck_spsa_order CHECK (sort_order BETWEEN 0 AND 29)   -- 最多 30 項
);
-- 不建 (city, district) 查詢索引：PRD-018 不做依區域搜尋

-- 4. 敏感詞稽核（append-only，與異動同交易）
CREATE TABLE forbidden_keyword_audits (
    id                UUID PRIMARY KEY,
    action            VARCHAR(30) NOT NULL,
    keyword_id        UUID NOT NULL,            -- 不設 FK：刪除後仍須保留稽核
    keyword           VARCHAR(50) NOT NULL,     -- 當時的詞（原詞）
    operator_user_id  UUID NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_fka_action CHECK (action IN ('FORBIDDEN_KEYWORD_ADDED', 'FORBIDDEN_KEYWORD_DELETED'))
);
CREATE INDEX ix_fka_keyword ON forbidden_keyword_audits (keyword_id, created_at); -- ST2 依詞 id 查

-- 5. 回填（只回填文字與公開設定；標籤、區域、頭像不回填，見下）
INSERT INTO sitter_public_profiles (id, sitter_id, display_name, bio, visibility)
SELECT gen_random_uuid(), p.user_id, n.name, b.bio,
       CASE WHEN p.is_visible AND (to_jsonb(p) ->> 'is_open')::boolean AND n.name IS NOT NULL THEN 'PUBLIC' ELSE 'HIDDEN' END
FROM profiles p
CROSS JOIN LATERAL (SELECT NULLIF(regexp_replace(coalesce(p.display_name, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '') AS s) t
CROSS JOIN LATERAL (SELECT CASE WHEN char_length(t.s) <= 20 THEN t.s END AS name) n
CROSS JOIN LATERAL (SELECT CASE WHEN char_length(nullif(regexp_replace(coalesce(p.bio, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '')) <= 1000
        THEN nullif(regexp_replace(coalesce(p.bio, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '') END AS bio) b
WHERE p.type = 'SITTER';
```

| 回填規則 | 理由 |
|---------|------|
| `visibility = PUBLIC` 只在舊 `is_visible AND is_open` 且新名稱合法時 | BR-18 移除 `isOpen` 後，舊「可見但未開放接單」的保母不得因此變成可預約 |
| `is_open` 以 `(to_jsonb(p) ->> 'is_open')::boolean` 讀取 | 防禦：`is_open` 由 SD-TRUST contract 刪除，若該遷移意外先於本檔執行，直接引用 `p.is_open` 會使本檔失敗；`to_jsonb` 在欄位不存在時得 NULL，`CASE` 落到 `HIDDEN`（只會比預期保守）。代價：整列轉 JSONB，`profiles` 列數小，可接受 |
| 舊名稱 > 20 字、舊自介 > 1000 字 → NULL（不截斷） | 輸入原樣保存原則（BR-4）；系統未上線，影響僅測試帳號 |
| 標籤、區域不回填 | 舊資料可能違反新規則（每個 ≤ 20 字、無數量上限、縣市寫「台」），DB 無法重現應用層去重；未上線，保母重新儲存即可 |
| 頭像不回填（`avatar_object_key = NULL`） | 舊頭像在私有 media bucket 以 per-object ACL 公開，新設計只參照公開 bucket；舊物件由部署清單 SD-4 處理（NFR-003 CQ-17 第 (2)(3) 步） |
| 去頭尾空白字元類 | regex 明列 Java `Character.isWhitespace` 的字元集合 + U+00A0（= `TextRules.isBlankChar`，GLOBAL §2.7），不用 locale 相依的 `[[:space:]]`（例 U+2002 / U+205F 在某些 locale 不算空白，只含這類字元的舊名稱會被當成合法名稱回填並設 `PUBLIC`）；PG ARE 支援 `\uXXXX` 跳脫（`standard_conforming_strings=on`）。若 `TextRules` 日後擴充字元，本遷移為一次性回填，不追溯 |
| `forbidden_keywords` 不改 schema | 沿用 `id`、`keyword VARCHAR(50) UNIQUE`、`created_by`、`created_at`；正規化重複判斷在應用層（§4.4），既有 > 20 字的舊詞仍參與比對；**正規化後為空的舊詞跳過不比對**（§6.3 SP2、D-15），上線前以 SK1 唯讀核對（§8.2 SD-6） |

### 5.2 收縮遷移 `V20261212_30__supply_public_profile_contract.sql`（下一次發布；原 `V20261207_21`，2026-12-12 依 SD-NOTIFY CQ-4 改號，使用者 2026-12-12 決定；檔案暫放 `db/pending/V20261212_30__supply_public_profile_contract.sql.next`）

前置條件（全部滿足才可合併）：擴張版已部署且無舊 revision；本 SD 程式碼無任何 `is_open` 讀取（欄位本身由 SD-TRUST 收縮遷移刪除，本檔不碰）；程式碼無任何 `is_visible` / `profiles.display_name` / `profiles.bio` / `profiles.avatar_url` / `sitter_tags` / `sitter_service_areas` 參照（含 SD-TRUST 移除 `PUT /api/sitter/kyc/open`、`ReferralService`、`FavoriteSitterService`、`TransitionalUserDisplayQuery`、`E2eTestSetupService`，清單見 §8.4）；`Profile` 實體已移除對應欄位（GLOBAL §2.5 `ddl-auto: validate`）。

```sql
ALTER TABLE profiles DROP COLUMN is_visible,
    DROP COLUMN display_name, DROP COLUMN bio, DROP COLUMN avatar_url;
DROP TABLE sitter_tags;
DROP TABLE sitter_service_areas;
```

- 不刪 `profiles.is_open`（SD-TRUST 刪）、`profiles.version`（本 SD 不使用；版本欄在 `sitter_public_profiles.version`，去留由 SD-IDENTITY 決定）。
- 下一次發布時若已有大於 `V20261212_40` 的版號，依 §5.1 版號通則把三支 contract 依原順序改為屆時最大號之後（本檔與 SD-TRUST contract `V20261212_40`、SD-NOTIFY contract `V20261212_20` 皆無欄位相依；排在 SD-TRUST 之前是沿用原相對順序）。

### 5.3 ER

```mermaid
erDiagram
    USERS ||--o| SITTER_PUBLIC_PROFILES : "sitter_id"
    SITTER_PUBLIC_PROFILES ||--o{ SITTER_PROFILE_TAGS : "profile_id"
    SITTER_PUBLIC_PROFILES ||--o{ SITTER_PROFILE_SERVICE_AREAS : "profile_id"
    USERS ||--o{ FORBIDDEN_KEYWORDS : "created_by"
    USERS ||--o{ FORBIDDEN_KEYWORD_AUDITS : "operator_user_id"
```

實體基底（GLOBAL §2.5）：`sitter_public_profiles` → `VersionedEntity`；`sitter_profile_tags`、`sitter_profile_service_areas`、`forbidden_keywords` → 不繼承基底、自管欄位（整組取代 / 不可修改）；`forbidden_keyword_audits` → 不繼承基底，Repository 繼承 `AppendOnlyRepository`。不做軟刪除。

### 5.4 內建台灣縣市行政區清單

| 項目 | 規則 |
|------|------|
| 來源 | 內政部「全國行政區域代碼」（鄉鎮市區層級）；22 個縣市、368 個鄉鎮市區（2014-12-25 起現行行政區劃） |
| 檔案 | `backend/src/main/resources/supply/taiwan-districts.json`，唯一來源；格式 `{ "version": "2014-12-25", "cities": [ { "city": "臺北市", "districts": ["中正區", "大同區", ...] }, ... ] }`，順序依內政部代碼 |
| 寫法 | 一律用內政部正式寫法「臺」（臺北市、臺中市、臺南市、臺東縣、雲林縣臺西鄉、臺東縣臺東市）；**不接受別名**：「台北市」→ 400 `VALIDATION_FAILED`（`field=serviceAreas`、`index`）。前端只從 SP6 下拉取值，不會送出別名 |
| 比對 | 以 (縣市, 行政區) **成對**驗證：同名行政區分屬不同縣市（例：臺北市中正區 / 基隆市中正區、新竹市東區 / 嘉義市東區 / 臺南市東區）；縣市與行政區各自 strip 後完全相同才算命中 |
| 載入 | `TaiwanDistrictCatalog` 啟動時載入為不可變集合（靜態資料，不是可變業務資料，不違反「不快取」）；檔案缺漏或格式錯 → 啟動失敗 |
| 更新 | 行政區劃變更時改檔案並發布；已儲存的舊名稱照常顯示，保母下一次 SP2 會因不在清單而 400，需重新選取（CQ-4） |
| 前端取得 | SP6（§6.3），前端與 E2E spec 都從 SP6 取，不另放常數檔 |
| 測試 | `TaiwanDistrictCatalogTest`：縣市數 22、行政區總數 368；不含任何以「台」開頭的縣市；臺北市大安區、新北市板橋區、基隆市中正區、臺北市中正區皆存在 |

## 6. API 契約

### 6.1 共通規則

| 項目 | 規則 |
|------|------|
| 身分 | 一律 `TokenContext.getUserId()`；SP1–SP4 不收任何 `sitterId`，多送忽略（NFR-003 SEC-INPUT-2.3）。SP5 路徑 `sitterId` 是操作對象（GLOBAL §3.4 允許的例外）；SK3 路徑 `keywordId` 是 ADMIN 操作對象 |
| 角色 | `@PreAuthorize` 標在 Controller；被拒 → 403 `ROLE_MISMATCH`（GLOBAL §2.6） |
| 方案 | PRD-018 四級相同，**不用 `@RequirePlan`**；鎖定 / 停權由 `SupplyLockPolicy` 在判斷第 13 步呼叫（同 SD-ORDER §6.1 理由：`@RequirePlan` 在方法進入前執行會早於 400 / 422，違反判斷順序） |
| 欄位驗證 | DTO 不掛 `@Valid`；SP2、SP4、SK2 body 以 `JsonNode` 接收，由 Service 在第 6 步驗證（需要分辨缺鍵與 `null`，PRD-018 BR-5）。JSON 無法解析、multipart 解析失敗 / 超過容器上限 → 進方法前 400（早於 404 / 403，可接受，同 SD-ORDER §6.1） |
| 未知欄位 | 忽略，回 200（`FAIL_ON_UNKNOWN_PROPERTIES=false`）；SP2 多帶 `visibility`、`avatarUrl`、`sitterId`、`version` 皆不影響（TS-018 §5-5 已答） |
| 冪等 | 無 `Idempotency-Key`（PRD-018 EX-14：整筆覆寫與切換重送結果相同；頭像重送 = 再次更換；SK2 重送由正規化重複 409 擋下；SK3 重送 404） |
| null 欄位 | 回應中值為 null 的欄位不輸出（GLOBAL §2.6）；`tags`、`serviceAreas` 在完整檔案中一律輸出陣列（可為 `[]`） |
| 去頭尾空白 / 字數 | GLOBAL §2.7（`TextRules`，含 U+3000、U+00A0）；字數 = strip 後 code point 數 |
| 分頁（SK1） | `page`（0 起，預設 0）、`size`（預設 20、上限 100，GLOBAL §2.8 `PageParams`，超過 → 400 `field=size`、`max=100`）；回應 `{ "content": [], "page", "size", "totalElements" }` |
| multipart | 全域容器上限：單檔 `max-file-size=20MB` = 20 × 1,048,576 = 20,971,520 bytes（Spring `DataSize` 的 MB 為 2^20）；請求 `max-request-size=21MB` = 22,020,096 bytes；超過 → 400 `VALIDATION_FAILED`。頭像 2,097,152 bytes 上限由 SP3 自行檢查 → 422 |
| 錯誤格式 | `{ code, message, payload, traceId, timestamp }`（GLOBAL §2.6）；`message` 只用固定文案 |
| 例外 | 模組例外 `application/exception/SupplyException`（`SupplyErrorCode`）；`SupplyExceptionHandler extends AbstractModuleExceptionHandler`，`@RestControllerAdvice(basePackageClasses = interfaces/controller/supply)`。取代舊 `PublicProfileException` |

**判斷順序代號**（baseline §3.7；本模組無冪等、無「非當事人」情境）：

| 代號 | 檢查 | 拋出位置 |
|------|------|---------|
| S1 | 401 `UNAUTHENTICATED` | `authenticationEntryPoint`（需登入端點）；SP5 為 permitAll，不會 401 |
| S2 | 403 `ROLE_MISMATCH` | `@PreAuthorize` |
| S3 | 404 `NOT_FOUND`（保母帳號 / SITTER profile 不存在、已註銷；SK3 詞不存在） | Service，`SupplyException(NOT_FOUND)` |
| S4 | 400 `VALIDATION_FAILED` | `ProfileSaveRequestParser` / `VisibilityRequestParser` / `KeywordRequestParser` / `PageParams` |
| S5 | 409 模組狀態類：`FORBIDDEN_KEYWORD_DUPLICATE`（baseline CQ-83 位置，第 9 步之後） | `ForbiddenKeywordService` |
| S6 | 422 業務規則：`PROFILE_FORBIDDEN_KEYWORD`、`PROFILE_INCOMPLETE`、`AVATAR_FILE_TYPE_UNSUPPORTED` → `AVATAR_FILE_TOO_LARGE` | Service |
| S7 | 403 `SUBSCRIPTION_LOCKED` | `SupplyLockPolicy` |
| S8 | 503 `STORAGE_UNAVAILABLE` | `SitterAvatarService`（GCS 呼叫） |
| L | 列鎖逾時 / `@Version` → 409 `ORDER_BUSY` + `Retry-After: 1` | `AbstractModuleExceptionHandler` |

### 6.2 總表

| 代號 | Method | Path | `@PreAuthorize` | 方案 | 歸屬檢查 | 冪等 | 成功 |
|------|--------|------|-----------------|------|---------|------|------|
| SP1 | GET | `/api/sitter/profile` | `hasRole('SITTER')` | — | token 本人 | — | 200 |
| SP2 | PUT | `/api/sitter/profile` | `hasRole('SITTER')` | 鎖定 / 停權 403 | token 本人 | 不需 | 200 |
| SP3 | POST | `/api/sitter/profile/avatar`（multipart，part 名 `file`） | `hasRole('SITTER')` | 鎖定 / 停權 403 | token 本人 | 不需 | 200 |
| SP4 | PUT | `/api/sitter/profile/visibility` | `hasRole('SITTER')` | 鎖定 / 停權 403 | token 本人 | 不需 | 200 |
| SP5 | GET | `/api/sitters/{sitterId}/profile` | permitAll（Optional JWT，匿名白名單） | — | 無（公開讀；依 `bookability` 決定內容） | — | 200 |
| SP6 | GET | `/api/service-areas` | `isAuthenticated()` | — | 無 | — | 200 |
| SK1 | GET | `/api/admin/forbidden-keywords` | `hasRole('ADMIN')` | — | — | — | 200 |
| SK2 | POST | `/api/admin/forbidden-keywords` | `hasRole('ADMIN')` | — | — | 不需 | 201 |
| SK3 | DELETE | `/api/admin/forbidden-keywords/{keywordId}` | `hasRole('ADMIN')` | — | — | 不需 | 204 |
| SC1 | POST | `/api/internal/cron/storage/avatar-orphans` | `X-Internal-Secret`（GLOBAL §3.7） | — | — | 可重跑 | 200 |
| ST1 | GET | `/api/internal/test-data/sitters/{sitterId}/avatar-objects` | `X-Internal-Secret`；只對 `@e2e-journey.test` 帳號 | — | — | — | 200 |
| ST2 | GET | `/api/internal/test-data/forbidden-keywords/{keywordId}/audits` | 同上；只對操作者為測試帳號的詞 | — | — | — | 200 |

- **刻意不存在的端點**（PRD-018 §9.1 X-8，`/sd-review` 核對）：敏感詞 `PUT` / `PATCH`；`DELETE /api/sitter/profile/avatar` 或任何「移除頭像」；舊 `GET /api/sitter/profile/{sitterId}`（由 SP5 取代）；舊 `PUT /api/sitter/kyc/open`（屬 SD-TRUST 移除，PRD-017 BR-22）。

### 6.3 端點契約

#### SP1 `GET /api/sitter/profile`

Response 200（`SelfProfileView`；SP2 / SP3 / SP4 成功回應相同）：

```json
{
  "sitterId": "uuid",
  "visibility": "HIDDEN",
  "displayName": "小明保母",
  "avatarUrl": "https://storage.googleapis.com/{avatarBucket}/avatars/{sitterId}/{uploadId}.png",
  "bio": "你好，我是小明。",
  "tags": ["怕生貓"],
  "serviceAreas": [ { "city": "新北市", "district": "板橋區" } ]
}
```

- 無列 → `{ "sitterId", "visibility": "HIDDEN", "tags": [], "serviceAreas": [] }`（`displayName`、`avatarUrl`、`bio` 不輸出）；讀取**不建列**。
- 鎖定 / 停權仍 200（BR-7）。錯誤：S1、S2、S3。

#### SP2 `PUT /api/sitter/profile`

**Request**

| 欄位 | 型別 | 必填 | 規則（依序檢查，回第一個不合格欄位） |
|------|------|------|------|
| `displayName` | string | 鍵必填，不可 null | 缺鍵 / null / 非字串 → 400 `field=displayName`；strip 後空 → 400 `field=displayName`；> 20 → 400 `field=displayName`、`max=20` |
| `bio` | string 或 null | 鍵必填，值可 null | 缺鍵 / 非字串非 null → 400 `field=bio`；strip 後空或 null → 存 NULL；> 1000 → 400 `field=bio`、`max=1000` |
| `tags` | string[] | 鍵必填，不可 null | 缺鍵 / null / 非陣列 → 400 `field=tags`；長度 > 10（去重前）→ 400 `field=tags`、`max=10`；第 i 個非字串、strip 後空、> 10 字 → 400 `field=tags`、`index=i`（`max=10` 於超長時）；通過後以 `TagDedupKey` 去重保留第一個，順序不變，儲存 strip 後原文（不轉小寫） |
| `serviceAreas` | `{ city, district }[]` | 鍵必填，不可 null | 缺鍵 / null / 非陣列 → 400 `field=serviceAreas`；長度 > 30（去重前）→ 400 `field=serviceAreas`、`max=30`；第 i 項不是物件、`city` / `district` 非字串或不在 §5.4 清單 → 400 `field=serviceAreas`、`index=i`；通過後完全相同的項目合併保留第一個 |

**敏感詞（S6，400 全部通過後）**：

- 檢查順序：`displayName` → `bio` → `tags[0..n-1]`（請求陣列順序，去重前）；`serviceAreas` 不檢查。
- 每欄以 `KeywordNormalizer` 正規化後，與每個詞的正規化結果做子字串比對（`String.indexOf`）。
- **正規化後為空的詞跳過不比對**（D-15）：`ForbiddenKeywordMatcher` 讀詞庫後先正規化，結果為空者略過並記 WARN（只記詞 `id`，不記內容）；否則 `indexOf("")` 恆為 0，任何 SP2 都 422、全站無法儲存。SK2 的重複判斷同樣忽略這類舊詞。新增詞不會產生這類詞（SK2 擋 `NORMALIZED_EMPTY`），只可能來自既有資料或直接寫 DB。
- **多詞命中只回一個**（PRD-018 BR-13 交 SD 定）：取欄位順序第一個命中的欄位；欄位內取命中起點（正規化文字中的位置）最小者；起點相同取正規化後較長的詞；再相同取原詞 code point 字典序較小者。例：`bio`「皮下{k}與住宿{k}」→ `keyword`「皮下{k}」。
- 422 `PROFILE_FORBIDDEN_KEYWORD`，payload `{ "field": "bio", "keyword": "皮下" }`；標籤另帶 `"index": 2`。`keyword` 為詞庫中儲存的原詞。

`KeywordNormalizer` 規則（比對專用，不改寫儲存值）：
1. `java.text.Normalizer` NFKC。
2. 依 code point 移除：`TextRules.isBlankChar` 為真者；`Character.getType` 屬 Unicode 標點（Pc、Pd、Ps、Pe、Pi、Pf、Po）、符號（Sm、Sc、Sk、So）、格式字元（Cf，`Character.FORMAT`）、組合用字元（Mn，`Character.NON_SPACING_MARK`）者。
3. ASCII `A`–`Z` 轉小寫（PRD「英文轉小寫」字面；非 ASCII 字母不轉）。
- 例：「ＩＮＪＥＣＴ」→「inject」；「皮-下」「皮 下」→「皮下」；「皮{U+200B}下」「皮{U+FEFF}下」「皮{U+200D}下」→「皮下」（Cf）；「皮{U+034F}下」「皮{U+FE0F}下」→「皮下」（Mn）；「 - - 」→ 空。
- Cf、Mn 移除為使用者 2026-12-07 決定（CQ-1、CQ-8），PRD-018 BR-13 已於 2026-12-07 核准後小修納入（§11.3 R-12，已完成）。Mn 移除只影響比對：NFKC 後中文與常見拉丁字母已是預組字元，不含 Mn；帶重音拉丁字母若 NFKC 無預組形式才會被剝成基底字母，誤判風險可接受。

`TagDedupKey`：NFKC → 移除 `TextRules.isBlankChar` → ASCII 小寫；**不移除標點 / 符號，也不移除 Cf / Mn**（PRD-018 BR-2、CQ-15 字面；使用者 2026-12-07 決定 Cf / Mn 只用於敏感詞比對，CQ-1）。「老貓{U+200B}照護」≠「老貓照護」（只是多一個看似相同的標籤，無安全影響；也避免以 Cf 組成的旗幟 emoji 被誤合併）。「老貓 照護」=「老貓照護」；「Cat」=「cat」=「ＣＡＴ」；「🐱」≠「🐶」；「C++」≠「C」。

錯誤（依序）：S1 → S2 → S3（404）→ S4（400）→ S6 422 `PROFILE_FORBIDDEN_KEYWORD` → S7 403 `SUBSCRIPTION_LOCKED` → L 409 `ORDER_BUSY`。Response 200 同 SP1。

#### SP3 `POST /api/sitter/profile/avatar`

| 項目 | 規則 |
|------|------|
| Request | `multipart/form-data`，part `file`（單檔）；`@RequestPart(required = false)`，缺 → 400 `field=file`；多個 `file` part 只取第一個 |
| 格式判定 | `MediaInspector` 只讀檔頭：JPEG（`FF D8 FF`）、PNG（`89 50 4E 47 0D 0A 1A 0A`）；其他（含 HTML、SVG、WebP、GIF）→ 422 `AVATAR_FILE_TYPE_UNSUPPORTED`；不採信客戶端 `Content-Type` 與檔名（NFR-003 SEC-FILE-3，頭像白名單 = JPEG、PNG） |
| 大小 | 格式通過後 `size > 2,097,152` → 422 `AVATAR_FILE_TOO_LARGE`（payload `maxBytes=2097152`）；兩者同時不符回格式錯誤 |
| 物件 | 鍵 `avatars/{sitterId}/{uploadId}.{ext}（ext = jpg 或 png）`（`uploadId` 每次新 UUID；副檔名由判定格式決定，JPEG 一律 `.jpg`）；`Content-Type` = `image/jpeg` / `image/png`；公開 bucket（§8.1）；Cache-Control 沿用 GCS 公開物件預設（`public, max-age=3600`） |
| 交易 | 見 §4.2：前置檢查不開交易（各查詢自動提交），上傳在交易外，參照更新在交易 B（列鎖）；B 提交後刪舊物件 |
| Response 200 | 同 SP1（`avatarUrl` = 新網址） |
| 錯誤（依序） | S1 → 400（multipart 容器上限，進方法前）→ S2 → S3 → 400 `field=file` → 422 `AVATAR_FILE_TYPE_UNSUPPORTED` → 422 `AVATAR_FILE_TOO_LARGE` → 403 `SUBSCRIPTION_LOCKED` → 503 `STORAGE_UNAVAILABLE` → L 409 `ORDER_BUSY`；交易 B 非預期失敗 → 500 `INTERNAL_ERROR` |

#### SP4 `PUT /api/sitter/profile/visibility`

- Request：`{ "visibility": "PUBLIC" | "HIDDEN" }`；缺 / null / 其他值 → 400 `field=visibility`。
- 處理：列鎖 → 目標 `PUBLIC` 且 `display_name IS NULL` → 422 `PROFILE_INCOMPLETE`（payload `field=displayName`）→ `SupplyLockPolicy` → 403 → 值不同才更新。
- 錯誤（依序）：S1 → S2 → S3 → S4 → S6 422 `PROFILE_INCOMPLETE` → S7 403 `SUBSCRIPTION_LOCKED` → L。Response 200 同 SP1。
- 列鎖取在 422 判斷之前（需在鎖內讀名稱）；被拒時交易回滾，`getOrCreate` 建的列一併回滾，不留下列。

#### SP5 `GET /api/sitters/{sitterId}/profile`

完整（`SELF` / `PAUSED` / `BOOKABLE`）：

```json
{
  "sitterId": "uuid",
  "bookability": "BOOKABLE",
  "displayName": "公開保母",
  "avatarUrl": "https://storage.googleapis.com/{avatarBucket}/avatars/{sitterId}/{uploadId}.jpg",
  "bio": "第一行\n第二行",
  "tags": ["老貓照護", "餵藥"],
  "serviceAreas": [ { "city": "臺北市", "district": "大安區" }, { "city": "新北市", "district": "板橋區" } ]
}
```

受限（`NOT_VERIFIED` / `UNAVAILABLE`）：`{ "sitterId": "uuid", "bookability": "UNAVAILABLE" }`（只有這兩鍵；三種 `UNAVAILABLE` 成因相同）。

- 永不輸出 `isOpen`、`gated`、`visibility`、`kycStatus`、`suspended`；不以「保母休息中」代替名稱（BR-9、BR-18）。
- `SELF` 且從未儲存 → `{ sitterId, bookability: "SELF", tags: [], serviceAreas: [] }`。
- 路徑 `sitterId` 格式錯 → 400（進方法前）；錯誤：404 `NOT_FOUND`（不存在、已註銷、只有 OWNER profile）。
- 匿名白名單改為 `GET /api/sitters/*/profile`（取代 `GET /api/sitter/profile/*`，§11.3 R-3）。

#### SP6 `GET /api/service-areas`

Response 200：`{ "version": "2014-12-25", "cities": [ { "city": "臺北市", "districts": ["中正區", "大同區", "..."] } ] }`；內容 = §5.4 檔案。任何已登入角色可讀（E2E spec 以測試帳號 token 取得）。

#### SK1 `GET /api/admin/forbidden-keywords?q=&page=&size=`

- `q`：可選；strip 後空視為無篩選；> 20 字 → 400 `field=q`、`max=20`；以原詞做不分大小寫子字串搜尋（`ILIKE`，`%`、`_`、`\` 先跳脫），不套正規化。
- 排序：`created_at` 倒序、`id` 倒序。
- Response 200：`{ "content": [ { "keywordId", "keyword", "createdAt" } ], "page", "size", "totalElements" }`。
- 錯誤：S1、S2、400（`size`、`page` < 0、`q`）。

#### SK2 `POST /api/admin/forbidden-keywords`

- Request：`{ "keyword": " 注射 " }`。
- Response 201：`{ "keywordId", "keyword": "注射", "createdAt" }`。
- 錯誤（依序）：S1 → S2 → 400 `field=keyword`（缺 / 非字串 / strip 後空 / > 20 字帶 `max=20` / 正規化後空帶 `reason=NORMALIZED_EMPTY`）→ 409 `FORBIDDEN_KEYWORD_DUPLICATE`（payload `existingKeywordId`、`existingKeyword`）。

#### SK3 `DELETE /api/admin/forbidden-keywords/{keywordId}`

- 204 無 body；不存在（含已刪除）→ 404 `NOT_FOUND`；寫稽核 `FORBIDDEN_KEYWORD_DELETED`（`keyword` = 刪除前原詞）。

#### SC1 `POST /api/internal/cron/storage/avatar-orphans?sitterId=`

- Cloud Scheduler 每日 04:58 Asia/Taipei（`58 4 * * *`；避開 SD-ORDER D5 每 15 分整點系列與 C11 的 4 / 9 / 14 分、SD-TRUST 已用的 03:42 / 04:43，Hikari ≤ 2 下不同分鐘不搶連線）；`X-Internal-Secret`。路徑與 `/cron/storage/payment-proof-orphans`、`/cron/storage/care-log-orphans`、SD-TRUST `/cron/storage/kyc-orphans` 一致。
- 處理：列出公開 bucket `avatars/` 前綴（帶 `sitterId` 時只列 `avatars/{sitterId}/`，且該帳號必須是測試帳號，否則 404）→ 每頁最多 1,000 個物件，以 `ux_spp_avatar_key` 批次反查（每頁 1 次 `= ANY(:keys)` 查詢）→ 未被參照且 `timeCreated ≤ now − app.supply.avatar-orphan-grace`（預設 `PT1H`，給「已上傳、交易 B 尚未提交」留餘裕）→ 以 generation 前置條件刪除。單次最多刪 `app.supply.avatar-orphan-max-deletes`（預設 500）；時間預算 `app.supply.avatar-orphan-time-budget`（預設 `PT45S`，小於 Scheduler `attempt-deadline` 60s），到時即停、下次再續（同 SD-ORDER C9 作法）。
- 自動觸發**不排除**測試帳號：測試帳號的孤兒同樣清除；進行中的上傳由寬限期 1 小時保護，不需排除。
- DB 查詢每頁一次短查詢（自動提交），不在列舉 / 刪除 GCS 期間持有連線。
- Response 200（對齊 SD-TRUST KC1 / KC2 格式）：`{ "job": "avatar-orphans", "processed", "skipped", "failed", "startedAt", "finishedAt" }`；`processed` = 已刪除數、`skipped` = 仍被參照或在寬限期內；單一物件刪除失敗計入 `failed` 不中止；可重跑。

#### ST1 `GET /api/internal/test-data/sitters/{sitterId}/avatar-objects`

Response 200：`{ "objects": [ { "objectKey", "contentType", "sizeBytes", "createdAt" } ] }`（列出 `avatars/{sitterId}/` 下所有物件，含未被參照者）；非測試帳號 → 404。

#### ST2 `GET /api/internal/test-data/forbidden-keywords/{keywordId}/audits`

Response 200：`{ "audits": [ { "action", "operatorUserId", "keywordId", "keyword", "createdAt" } ] }`（`created_at` 升冪）；該詞的任何稽核列操作者不是測試帳號 → 404。

### 6.4 例外類別與對映

| 例外 | 對映 |
|------|------|
| `SupplyException(code)` | `SupplyExceptionHandler` → 依 §6.5 |
| `AuthorizationDeniedException`（`@PreAuthorize`） | 全域 → 403 `ROLE_MISMATCH` |
| `MaxUploadSizeExceededException`、`MultipartException`、`HttpMessageNotReadableException`、`MethodArgumentTypeMismatchException` | 全域 → 400 `VALIDATION_FAILED` |
| 55P03 / 40P01、`ObjectOptimisticLockingFailureException` | `AbstractModuleExceptionHandler` → 409 `ORDER_BUSY` + `Retry-After: 1` |
| `DataIntegrityViolationException` 23505 於 `ux_spp_sitter`（理論上不會發生，ON CONFLICT 已處理） | 409 `ORDER_BUSY`（唯一列名對映） |
| `DataIntegrityViolationException` 23505 於 `ux_spt_order`、`ux_spsa_order`、`ux_spsa_area`、`ux_spp_avatar_key` | 500 `INTERNAL_ERROR` + ERROR log：列鎖下不可能併發，只會是應用層去重 / 排序的程式錯誤，不得對映可重試碼（`SupplyExceptionHandler` 依約束名明列，覆寫 GLOBAL §2.6「未列名者 `ORDER_BUSY`」） |
| `DataIntegrityViolationException` 23514（CHECK 違反，例 `ck_spp_public_needs_name`） | 500 `INTERNAL_ERROR` + ERROR log（程式錯誤，不得對映可重試碼） |
| `StorageUnavailableException`（GCS 上傳 I/O 失敗） | 503 `STORAGE_UNAVAILABLE` |

### 6.5 錯誤碼總表（本 SD 使用）

| # | HTTP | code | 來源 | payload | 端點 |
|---|------|------|------|---------|------|
| 1 | 400 | `VALIDATION_FAILED` | baseline | `field`、`max`、`index`、`reason`、`maxBytes` 依情境 | SP2–SP4、SK1–SK2、SP3 容器上限 |
| 2 | 401 | `UNAUTHENTICATED` | baseline | — | SP1–SP4、SP6、SK1–SK3 |
| 3 | 403 | `ROLE_MISMATCH` | baseline | — | SP1–SP4、SK1–SK3 |
| 4 | 403 | `SUBSCRIPTION_LOCKED` | baseline | — | SP2–SP4 |
| 5 | 404 | `NOT_FOUND` | baseline | — | SP1–SP5、SK3、SC1 / ST1 / ST2（非測試帳號） |
| 6 | 409 | `ORDER_BUSY` | baseline（列鎖逾時、`@Version`，PRD-018 EX-13） | — | SP2–SP4 |
| 7 | 409 | `FORBIDDEN_KEYWORD_DUPLICATE` | 模組（PRD-018 建議名定案） | `existingKeywordId`、`existingKeyword` | SK2 |
| 8 | 422 | `PROFILE_FORBIDDEN_KEYWORD` | 模組（定案） | `field`、`keyword`、`index`（標籤） | SP2 |
| 9 | 422 | `PROFILE_INCOMPLETE` | 模組（定案） | `field=displayName` | SP4 |
| 10 | 422 | `AVATAR_FILE_TYPE_UNSUPPORTED` | 模組（定案） | — | SP3 |
| 11 | 422 | `AVATAR_FILE_TOO_LARGE` | 模組（定案） | `maxBytes=2097152` | SP3 |
| 12 | 503 | `STORAGE_UNAVAILABLE` | baseline | — | SP3 |
| 13 | 500 | `INTERNAL_ERROR` | 全域 | — | 任一（非預期） |

## 7. 副作用

| 觸發 | 稽核（與主交易同交易） | 事件（AFTER_COMMIT） | 通知 | 失敗處理 |
|------|------------------------|--------------------|------|---------|
| SK2 新增 | `forbidden_keyword_audits`：`FORBIDDEN_KEYWORD_ADDED`、`keyword_id`、`keyword`（strip 後原詞）、`operator_user_id`、`created_at`（UTC）；`ForbiddenKeywordAuditWriter` 傳播 `MANDATORY` | 無 | 無 | 主交易失敗 → 詞與稽核皆 0 列（AC-3.8） |
| SK3 刪除 | 同上，`FORBIDDEN_KEYWORD_DELETED` | 無 | 無 | 同上 |
| SP2 / SP4 | 不寫（PRD-018 CQ-16 已決）；不寫 `order_logs`（非訂單動作） | 無 | 無 | — |
| SP3 更換 | 不寫 | 無（舊物件刪除在協調者於交易 B 提交後同步執行，不用事件） | 無 | 舊物件刪除失敗 → WARN（只記 `objectKey`）→ SC1；交易 B 失敗 → 刪新物件，失敗 → SC1 |

- 本模組沒有通知與寄信（PRD-018 EX-19）。
- **收款帳號通知（PRD-025 增補時，SD-NOTIFY §13.6 S-1，2026-12-15 登記）**：目前未實作。PRD-025 增補本 SD 時採用 SD-NOTIFY 已種入的範本 `PAYOUT_ACCOUNT_SET` / `PAYOUT_ACCOUNT_CHANGED`（SD-NOTIFY §7.3；若另定代碼須以新遷移改範本）：收件 SITTER、`category = ACCOUNT_AUTH`、`mandatory = true`、`subjectUserId = null`、`linkPath = /sitter/payment-settings`；在收款帳號寫入交易內呼叫 `NotificationService.enqueue`（SD-NOTIFY §2.4.1），參數只傳遮蔽後字串，不傳完整帳號。
- 稽核 Repository 繼承 `AppendOnlyRepository`（GLOBAL §4.3、NFR-003 SEC-AUDIT-3）；無 API 可改刪稽核；`AuditAppendOnlyArchTest` 納入本表。

## 8. 外部服務、設定與部署

### 8.1 外部服務與設定

| 服務 / 設定 | 用途 | Mock 開關 | 失敗處理 | 設定 / Secret |
|------------|------|----------|---------|--------------|
| GCS 公開 bucket | 保母頭像（全站唯一公開檔案類型，NFR-003 CQ-17） | `@Profile("local")` → 本機目錄實作 `LocalPublicObjectStorage`（存於 local media 目錄的 `public/` 子目錄；base URL `http://localhost:8080/local-media/public/`；頭像以 img 標籤載入、不帶 `Authorization`，故新增匿名白名單 `GET /local-media/public/**`，Scope `LOCAL_ONLY`，私有 local 檔案仍不放行，列 R-3）；整合測試以替身注入失敗 | 上傳失敗 503；刪除失敗交 SC1 | `app.supply.avatar-bucket`（prod 無預設值，`APP_SUPPLY_AVATAR_BUCKET`）；`app.supply.avatar-public-base-url`（預設 `https://storage.googleapis.com/{bucket}/`） |
| 儲存介面 | `PublicObjectStorage`：`put(key, bytes, contentType)`、`delete(key, generation)`、`list(prefix, pageToken)`、`publicUrl(key)`；GCS 實作 `GcsPublicObjectStorage` 不設 per-object ACL（公開由 bucket IAM 決定） | 同上 | — | — |
| 頭像上限 | — | — | — | `app.supply.avatar-max-bytes=2097152` |
| 孤兒清除 | SC1 | 測試可設 `grace=PT0S` | 單筆失敗計數 | `app.supply.avatar-orphan-grace=PT1H`、`app.supply.avatar-orphan-max-deletes=500` |
| 敏感詞新增鎖 | `pg_advisory_xact_lock(7002, 0)`（雙 int 命名空間，沿用 `AdvisoryLockService` 的 `(int, int)` 形式；7001 已被使用） | — | — | 新增常數類 `AdvisoryLockKeys` 集中登記 7001 / 7002（§8.4） |

- 後端不呼叫任何使用者可控主機（GLOBAL §3.6）；`avatarUrl` 由設定的 base URL + 物件鍵組成，不存完整網址。

### 8.2 部署清單（只列，不在本文件執行；雲端變更需使用者當次同意）

| # | 項目 | 驗證 |
|---|------|------|
| SD-1 | 建公開 bucket（asia-east1），啟用 UBLA，IAM `allUsers:roles/storage.objectViewer`；不啟用 public access prevention（NFR-003 CQ-17 第 (1) 步） | 匿名 `curl` 新上傳物件 200、`Content-Type` 為判定格式 |
| SD-2 | runner SA（`cat-sitter-runner`）對公開 bucket 有 `storage.objects.create` / `delete` / `list` / `get` | SC1 手動觸發一次 `failed=0` |
| SD-3 | Cloud Run 環境變數 `APP_SUPPLY_AVATAR_BUCKET` | 未設 → 啟動失敗 |
| SD-4 | 舊 media bucket `avatars/` 下的舊頭像物件移除 `allUsers` ACL 或刪除（CQ-17 第 (2)(3) 步前置） | `isPubliclyReadable` 全為 false |
| SD-5 | Cloud Scheduler job：`POST /api/internal/cron/storage/avatar-orphans`，`58 4 * * *` Asia/Taipei，`attempt-deadline` 60s，帶 `X-Internal-Secret`；登記到 SD-ORDER §8.3 D5 分鐘表（R-13） | Cloud Logging 有每日一筆執行紀錄 |
| SD-6 | 上線前唯讀核對：以 SK1 列出全部 `forbidden_keywords`，人工確認無「正規化後為空」的詞（例：只含 emoji「🔞」、標點「!!!」、零寬字元）；有則由使用者決定是否以 SK3 刪除（雲端資料修改需使用者當次同意）。程式已跳過此類詞（D-15），本項只是確認詞庫意圖 | 核對紀錄附於部署紀錄 |

### 8.3 同發布範圍

本 SD 與 SD-ORDER R-1（`SitterBookabilityQuery`）、SD-IDENTITY 過渡 `SitterAccountQuery`、SD-TRUST 移除 `PUT /api/sitter/kyc/open` 同一次發布；擴張遷移 §5.1（`_20`）同發布，收縮遷移 §5.2（`V20261212_30`）下一次發布。SD-TRUST 刪 `profiles.is_open` 的收縮遷移（`V20261212_40`，版號大於第一次發布與 SD-NOTIFY expand 的所有版號）須在本 SD `_20` 已套用、且本 SD 程式碼不再讀 `is_open` 之後。

### 8.4 過渡改寫清單（舊呼叫點）

| 檔案 / 類別 | 現況 | 改為 |
|------------|------|------|
| `SitterPublicProfileController`、`SitterPublicProfileServiceImpl`、`PublicProfileResponse`、`UpdatePublicProfileRequest`、`PublicProfileException` | 舊 SD-018：`PUT /api/sitter/profile`（無缺鍵判斷）、`POST /avatar`（客戶端副檔名、私有 bucket ACL 公開、`?v=` 網址）、`GET /api/sitter/profile/{sitterId}`（`gated`、`isOpen`、「保母休息中」） | 刪除，改為 §6 SP1–SP5 與新服務類別。**本 SD 負責**（SD-TRUST §8.5 M8 已指定由本 SD 改寫，SD-TRUST 只做 grep 檢查清單） |
| `AdminForbiddenKeywordController` | 回舊格式、無正規化重複、無稽核 | SK1–SK3 |
| `TransitionalPublicProfileQuery` | 讀 `profiles.is_visible` | 刪除，改 `PublicProfileQueryImpl`；`sitterExists` 邏輯搬到 `TransitionalSitterAccountQuery`（SD-IDENTITY） |
| `TransitionalUserDisplayQuery.sitterDisplayNames` | 讀 `profiles.display_name` | 改呼叫 `PublicProfileQuery.findDisplayNames`，未設定退回 `users.full_name`（strip 後非空），兩者皆空不含該鍵（DN-1，§2.3）。這是 DN-1 完整退回的**唯一實作**，SD-TRUST 飼主停權通知依賴它；整合測試涵蓋「只有公開名稱 / 只有帳號名稱 / 兩者皆空」三案例（與 SD-TRUST `SitterSuspensionIntegrationTest` 同組資料） |
| `FavoriteSitterService`、`FavoriteSitterDto`（PRD-019 未重寫） | 名稱已用 DN-1（`UserDisplayQuery.sitterDisplayNames`，`FavoriteSitterService.java:48`，PRD-019 §9.1 G-2 已解決）；只剩 `hidden` 判斷（`findVisibleIds`）與 KYC 欄 | **本 SD 負責**（SD-TRUST §8.5 M8 已指定由本 SD 改寫）。過渡：`hidden` = 不在 `findVisibleIds` 內（一次批次查詢），KYC 改 `SitterStandingQuery.getAll`（若 DTO 仍輸出 KYC 欄）。PRD-019 正式設計：卡片狀態改 `SitterBookabilityQuery` 批次版，待設計（§2.6 F-1~F-6）；過渡判斷保留但不得擴充（SD-ORDER §2.4.1） |
| `FavoriteSitterService.removeFavorite`（第 122 行） | 軟刪除，之後再加入同一保母撞 `uk_favorite_owner_sitter`（手動加入得唯一鍵錯誤、送單自動加入被 SD-ORDER 吞掉），違反 PRD-019 AC-1.6 | 改硬刪除（§2.6 F-3）；**上線前必須修正** |
| `AuthService.deactivateAccount` → `FavoriteSitterRepository.softDeleteByPartyId`（`AuthService.java:414`，SD-IDENTITY） | 以 `owner_id = :id OR sitter_id = :id` 軟刪，保母註銷時飼主清單卡片消失（違反 BR-10、AC-2.5，`FavoriteSitterDto.removed` 分支永遠走不到） | 改呼叫本 SD 註銷掛勾，只硬刪 `owner_id = 註銷者`（§2.6 F-7、F-9）；**上線前必須修正** |
| `ReferralService.getReferralCandidates`（PRD-010） | `available = isOpen AND "VERIFIED".equals(kycStatus)` | 第一次發布已由本 SD 改為 §2.5 過渡條件（已實作）。**2026-12-24 起後續改寫歸 SD-TRUST**（PRD-010 BR-10 / BR-11：飼主取自訂單、只列 `BOOKABLE`），本 SD 不再修改此類別 |
| `KycServiceImpl.updateSitterOpenStatus` / `PUT /api/sitter/kyc/open` | `is_open` 開關 | SD-TRUST 刪除（PRD-017 BR-22） |
| `GcsMediaStorageServiceImpl.uploadAvatar` | 舊 bucket、客戶端 `Content-Type`、per-object 公開 ACL（NFR-003 G-15） | 刪除，改 `PublicObjectStorage` |
| `E2eTestSetupService`（`sitter-setup.profileVisible`） | `UPDATE profiles SET is_visible` | 改呼叫 `PublicProfileTestSupport.forceVisibility`（§10.2） |
| `E2eJourneyDataCleanupService` | 只刪 `profiles.avatar_url` 指向的物件 | §10.2 cleanup 擴充 |
| `LocalCronSimulator` | 無 SC1 | 新增 SC1 排程（`0 58 4 * * *`，`Asia/Taipei`），呼叫與 Cloud Scheduler 相同的服務方法 |
| `AdvisoryLockService` / 新 `AdvisoryLockKeys` | 命名空間 7001 寫死於服務內 | 新增 `AdvisoryLockKeys` 常數類登記 7001（既有）、7002（敏感詞新增） |
| `AnonymousEndpoints` | `GET /api/sitter/profile/*` | 改 `GET /api/sitters/*/profile`；新增 `GET /local-media/public/**`（`LOCAL_ONLY`）；同步 GLOBAL §3.4.1 與 NFR-003（R-3） |
| 前端 `PublicSitterProfilePage`（`/sitter/:sitterId/profile`） | 獨立公開頁 | 刪除頁面，路由轉址 `/booking/:sitterId`（§9.1） |
| 前端 `SitterProfileSettings`、`AdminForbiddenKeywords` | 舊 testid、`sitter-profile-toggle-visible` | §9 新契約與 testid |

## 9. 前端

### 9.1 路由

| 路由 | 角色 | 呼叫端點 | 載入 | 空 | 錯誤 | 無權限 | 主要 testid |
|------|------|---------|------|----|------|-------|------------|
| `/sitter/profile-settings`（沿用；TS `R-EDIT`） | SITTER | SP1、SP2、SP3、SP4、SP6 | 表單骨架；SP6 未回前區域下拉停用 | 新保母：欄位空白、`sitter-profile-hidden-hint`、預設頭像 | 欄位錯誤顯示在欄位旁（§9.5）；頁面層錯誤 `sitter-profile-page-error`；SP1 404「找不到保母資料」 | 非 SITTER 角色：「請切換至保母身分」 | §9.3 |
| `/admin/forbidden-keywords`（沿用；TS `R-ADMIN-KW`，入口屬 PRD-020） | ADMIN | SK1、SK2、SK3 | 列表骨架 | 「尚無敏感詞」（`admin-keyword-empty`） | `admin-keyword-error` | 非 ADMIN 不顯示選單；直接開啟沿用全站 `RequireRole` 導回首頁 | §9.3 |
| `/booking/:sitterId` 頁首（頁面屬 SD-ORDER §9.1） | 匿名 / 任一角色 | SP5（與 E31 並行） | 頁首骨架 | 自介 / 標籤 / 區域缺 → 該區塊不渲染；無頭像 → 預設頭像 | SP5 404「找不到此保母」 | — | `public-booking-sitter-*`（§9.3） |
| `/sitter/:sitterId/profile`（舊） | 任何人 | 無 | — | — | — | — | React Router `Navigate`（`replace`）至 `/booking/:sitterId`（使用者 2026-12-07 決定；只保留 `/booking/{sitterId}`） |

### 9.2 行為

- **編輯頁**：開頁 SP1 + SP6；儲存送 SP2（四欄整筆，不含 `sitterId`、`version`）；成功以回應重新渲染。`visibility = HIDDEN` 時顯示 `sitter-profile-hidden-hint`「您的預約頁目前為隱藏」。
- **公開 / 隱藏切換**：`sitter-profile-visibility-toggle` 為 `role="switch"`，`aria-checked="true"` = `PUBLIC`、`"false"` = `HIDDEN`，另帶 `data-visibility="PUBLIC"` 或 `"HIDDEN"`（E2E 斷言用，值永遠是伺服器確認後的值）；點擊即送 SP4；請求中 `aria-busy="true"` 且 disabled；失敗時切換鈕回到伺服器值並顯示錯誤（422 `PROFILE_INCOMPLETE`「請先填寫顯示名稱並儲存」、403「帳號目前無法變更公開檔案」）。
- **頭像**：選檔即檢查原檔：非 JPG / PNG →「僅支援 JPG / PNG」；原檔 > 2,097,152 bytes →「圖片不可超過 2 MB」；兩者皆不送出請求（TS-018 PE-23）。通過後依 SD-FRONTEND-SPEC §2.7 重新編碼，頭像**一律輸出 JPEG 品質 0.9、長邊 ≤ 1024 px**，透明區域以白底填滿（使用者 2026-12-07 決定，CQ-9；§2.7「未指定者維持原格式」對頭像不適用，列 R-5 修訂）；重編碼後 > 2,097,152 bytes（1024 px JPEG 實務上不會發生）顯示同一文案不送出；再送 SP3，成功更新 `sitter-profile-avatar-img`。無「移除頭像」按鈕。
- **頭像邊界值只能以 API 驗**：前端必重編碼，上傳 bytes 不等於原檔，AC-1.3 的 2,097,152 / 2,097,153 邊界由 `SitterAvatarIntegrationTest` 與 TS-018 PE-18 以 API 直送驗證；UI 上傳只斷言成功與 `Content-Type: image/jpeg`（R-8）。後端仍接受 PNG（API 直送、未來其他客戶端）。
- **輸入上限**：依 SD-FRONTEND-SPEC §2.9 不截斷：顯示名稱 > 20、自介 > 1000、標籤 > 10 字或 > 10 個、區域 > 30 項時欄位下方立即顯示錯誤並停用儲存；自介旁註 `sitter-profile-bio-hint`「建議 100–500 字」只提示不擋。
- **預覽**：`sitter-profile-btn-preview` 以同分頁導向 `/booking/{本人 userId}`（E31 / SP5 回 `SELF`）。
- **`ORDER_BUSY`**：SP2 / SP4 依 `Retry-After` 自動重試一次（內容相同、整筆覆寫，重試安全），仍失敗顯示「資料已變更，請重新載入」。
- **預約頁頁首**：頁首**只依 SP5 回應的 `bookability`** 渲染，方案區 / 送出區只依 E31（兩請求並行，可能跨越一次狀態變更，各自依自己的回應即可，不互相推導）；`bookability` 為 `NOT_VERIFIED` / `UNAVAILABLE` 時不渲染任何 `public-booking-sitter-*`；無頭像時 `public-booking-sitter-avatar` 顯示預設頭像並帶 `data-default="true"`（有頭像時無此屬性）；區域項文字固定為「{city}{district}」（例「臺北市大安區」，中間無空白）；文字一律以 React 文字節點輸出（不用 `dangerouslySetInnerHTML`，SEC-WEB-6）；自介 `white-space: pre-wrap`、`overflow-wrap: anywhere`。
- 錯誤一律經 `getApiError(e)`（SD-ORDER §9.2）解析 `code` / `payload`。

### 9.3 testid（TS 代號對照見 §10.3）

| 畫面 | testid | 說明 |
|------|--------|------|
| 編輯頁 | `sitter-profile-input-display-name`、`sitter-profile-input-bio`、`sitter-profile-bio-hint` | 顯示名稱、自介、旁註 |
| 編輯頁 | `sitter-profile-input-tag`、`sitter-profile-btn-add-tag`、`sitter-profile-tag-{n}`、`sitter-profile-btn-remove-tag-{n}` | `n` 為 0 起的目前清單位置 |
| 編輯頁 | `sitter-profile-input-city`、`sitter-profile-input-district`、`sitter-profile-btn-add-area`、`sitter-profile-area-{n}`、`sitter-profile-btn-remove-area-{n}` | 縣市 / 行政區下拉（資料來自 SP6） |
| 編輯頁 | `sitter-profile-input-avatar`、`sitter-profile-avatar-img` | 檔案選擇（隱藏 input）、目前頭像 |
| 編輯頁 | `sitter-profile-btn-save`、`sitter-profile-btn-preview` | 儲存、「預覽客戶預約畫面」 |
| 編輯頁 | `sitter-profile-error-{field}`（`displayName`、`bio`、`tags`、`serviceAreas`、`avatar`）、`sitter-profile-page-error` | 欄位錯誤；`tags` / `serviceAreas` 帶 `index` 時渲染在 `sitter-profile-tag-{index}` / `sitter-profile-area-{index}` 列內；頭像相關錯誤（400 / 422 / 503 / 500）一律 `sitter-profile-error-avatar`；其他（403、404、409、500）`sitter-profile-page-error` |
| 編輯頁 | `sitter-profile-hidden-hint`、`sitter-profile-visibility-toggle` | PRD-018 §4.3 已定（取代舊 `sitter-profile-toggle-visible`）；切換鈕狀態以 `aria-checked` / `data-visibility` 觀察（§9.2） |
| 預約頁頁首（`avatar` 預設頭像帶 `data-default="true"`；`area-{n}` 文字「{city}{district}」） | `public-booking-sitter-name`、`public-booking-sitter-avatar`、`public-booking-sitter-bio`、`public-booking-sitter-bio-toggle`、`public-booking-sitter-tags`、`public-booking-sitter-tag-{n}`、`public-booking-sitter-areas`、`public-booking-sitter-area-{n}` | 需回寫 SD-ORDER §9.1（R-2） |
| 敏感詞管理 | `admin-keyword-input-search`、`admin-keyword-btn-search`、`admin-keyword-input-add`、`admin-keyword-btn-add`、`admin-keyword-row-{keywordId}`、`admin-keyword-btn-delete-{keywordId}`、`admin-keyword-dialog-delete-confirm`、`admin-keyword-error`、`admin-keyword-empty`、`admin-keyword-btn-prev`、`admin-keyword-btn-next`、`admin-keyword-page-label` | 沿用舊命名；新增列 / 刪除 / 錯誤 / 空狀態 |

### 9.4 Text Clamp（PRD-018 BR-12、AC-2.7；SD-FRONTEND-SPEC 補規則前以本節為準，§11.3 R-5）

| 項目 | 規則 |
|------|------|
| 元件 | 共用 `ClampedText`（`components/ui/`），props：`text`、`lines`（預設 5）、`testid` |
| 收合行數 | **5 行**（以目前寬度實際渲染行數計，含 `\n` 換行與自動折行） |
| 判斷 | 套 `-webkit-line-clamp: 5` 後量測 `scrollHeight > clientHeight + 1` 才顯示切換；`ResizeObserver` 於寬度變化時重算；恰好 5 行不顯示切換 |
| 切換 | `{testid}-toggle` 按鈕，收合時「顯示更多」、展開時「隱藏內容」；`aria-expanded` 同步 |
| 本頁 | `testid = public-booking-sitter-bio` → 切換 `public-booking-sitter-bio-toggle`（TS `H-bio-toggle`） |
| 測試 | Vitest（jsdom 無版面計算，`scrollHeight` / `clientHeight` 恆 0）：stub 兩者驗「溢出 → 顯示切換、未溢出 → 不顯示」、`aria-expanded`、兩段文案；**實際行數**由 TS-018 PM-08（`bio` = 6 行）、PM-09（`bio` = 5 行）在真瀏覽器驗，`bio` 每行須短於最窄 viewport 一行寬（建議每行 ≤ 8 個全形字），避免自動折行使行數漂移（R-8） |

### 9.5 錯誤碼文案（PRD-018 §7；模組錯誤碼文案由各模組 SD §9 定義，本節即定案處，R-5(3)）

| code | 文案 | 位置 |
|------|------|------|
| 400 `VALIDATION_FAILED`（SP2） | `field=displayName`：空白「請輸入顯示名稱」、超長「最多 20 字」；`bio`「最多 1000 字」；`tags`：`index` 有值「標籤最多 10 字」/「標籤不可空白」，無 `index`「最多 10 個標籤」；`serviceAreas`：`index` 有值「請重新選擇服務區域」、無「最多 30 個服務區域」 | 欄位旁 |
| 400（SP3） | 「圖片不可超過 2 MB」 | `sitter-profile-error-avatar` |
| 403 `ROLE_MISMATCH` | 「請切換至保母身分」/ ADMIN 頁「無權限」 | 頁面層 |
| 403 `SUBSCRIPTION_LOCKED` | 「帳號目前無法變更公開檔案」 | 頁面層（頭像時在頭像錯誤） |
| 404（SP1–SP4） | 「找不到保母資料」 | 頁面層 |
| 404（SP5） | 「找不到此保母」 | 預約頁 |
| 404（SK3） | 「找不到此敏感詞」 | `admin-keyword-error` |
| 409 `ORDER_BUSY` | 「資料已變更，請重新載入」 | 頁面層 |
| 409 `FORBIDDEN_KEYWORD_DUPLICATE` | 「此敏感詞已存在」 | `admin-keyword-error` |
| 422 `PROFILE_FORBIDDEN_KEYWORD` | 「內容含有禁止輸入之文字：{keyword}」 | `field`（與 `index`）對應欄位旁 |
| 422 `PROFILE_INCOMPLETE` | 「請先填寫顯示名稱並儲存」 | 頁面層 |
| 422 `AVATAR_FILE_TYPE_UNSUPPORTED` / `AVATAR_FILE_TOO_LARGE` | 「僅支援 JPG / PNG」/「圖片不可超過 2 MB」 | `sitter-profile-error-avatar` |
| 503 `STORAGE_UNAVAILABLE`、500 `INTERNAL_ERROR`（SP3） | 「檔案服務暫時無法使用，請稍後再試」 | `sitter-profile-error-avatar` |

## 10. 測試設計

### 10.1 整合 / 單元測試類別

| 類別 | 涵蓋 | 必測 |
|------|------|------|
| `PublicProfileEditIntegrationTest` | AC-1.1、1.2、1.5、1.7 | 整筆覆寫與重讀；缺鍵 vs `null`（五種）；`bio` null / `""` / 空白 → NULL；body 多帶他人 `sitterId` 只改自己；上限邊界（20 / 21、1000 / 1001、10 / 11、30 / 31、去重前計數）；去重保留第一個；鎖定與停權各三端點 403 且資料不變、SP1 200；KYC `PENDING_REVIEW` 可編輯；新保母 SP1 為 `HIDDEN`；SP4 422 / 200 / 相同值 / 鎖定時相同值 403；隱藏中真打 SD-ORDER E6 報價成功；判斷順序（400 先於 422、422 先於 403、404 先於 400）；**併發**：兩條執行緒同時 SP2 不同標籤組 → 最終標籤恰為其中一組（不混合），無 500 |
| `SitterAvatarIntegrationTest` | AC-1.3、1.4、1.5、1.8 | 2,097,152 / 2,097,153；HTML 偽裝 JPEG、SVG 偽裝 PNG、WebP → 422 且儲存替身無新物件；PNG 宣告 JPEG → `.png`、`image/png`；20,971,521 bytes → 400；兩個 part 各 11 MB（單檔未超、請求 > 21 MB）→ 400 `VALIDATION_FAILED`；前置檢查期間不持有交易（無 `@Transactional` 包住 `MediaInspector`）；GCS 失敗 → 503、參照不變；交易 B 失敗 → 500、新物件已刪；更換後舊物件已刪；刪舊失敗仍 200；連續兩次上傳最終前綴下只剩 1 物件；鎖定時 403 且未呼叫儲存 |
| `AvatarOrphanCleanupIntegrationTest` | AC-1.8 情境 2、AC-1.4 | 未參照且過寬限期 → 刪；寬限期內 → 留；仍被參照 → 留；`sitterId` 範圍；非測試帳號 `sitterId` → 404；單筆失敗不中止；時間預算到即停（設 `PT0S` 驗證回應 `processed=0` 且可重跑）；回應鍵為 `job`、`processed`、`skipped`、`failed`、`startedAt`、`finishedAt` |
| `PublicProfileViewIntegrationTest` | AC-2.1–2.6 | 五種 `bookability` 的鍵集合（受限回應恰 2 鍵）；`UNAVAILABLE` 三成因回應逐鍵相同（排除 `sitterId`）；BASIC 降級黑名單失效、PRO 白名單失效；SELF 不論 `currentRole`；404 三情境；query `viewerId` 被忽略；同一呼叫者同時刻 SP5 與 E31 `bookability` 相同（五組）；回應不含 `isOpen`、`gated`、`kycStatus` |
| `ForbiddenKeywordMatchIntegrationTest` | AC-3.1–3.4 | PRD 字面原詞：「可以做皮 下注射」「皮-下」「ＩＮＪＥＣＴ」；`displayName`、`tags` `index=2`；區域不檢查；「Hello，World！」原樣存；「不提供住宿服務」命中；不追溯與全欄位重驗；多詞命中選擇規則；新增詞後同一 JVM 下一請求即生效（無快取）；**DB 直接插入詞「🔞」、「!!!」、「{U+200B}」（正規化後為空）→ 任何 `bio` 皆 200**，且記一筆 WARN；Cf / Mn 繞過「皮{U+200B}下」「皮{U+034F}下」→ 422 |
| `ForbiddenKeywordAdminIntegrationTest` | AC-3.5、3.6、3.8 | 201 + 稽核 1 列；空白、「 - - 」、21 字 → 400；「皮 下」「皮-下」對「皮下」→ 409；兩條執行緒同時新增「皮下」與「皮 下」→ 恰一個 201；刪除 204 + 稽核；不存在 404；`q` 搜尋；`size=101` → 400；寫稽核後注入失敗 → 500、詞 0 列、稽核 0 列 |
| `SupplyIdentityFromTokenSecurityTest` | AC-1.6、AC-3.7、GLOBAL §3.4 | 真 JWT filter chain：SP1–SP4 OWNER / ADMIN 403 `ROLE_MISMATCH`、匿名 401、SITTER 無 profile 404 且未建列；SK1–SK3 SITTER / OWNER 403、匿名 401；SP5 匿名 200；SEC-AZ-1 五案例中「他人 403」不適用（端點無他人資源路徑），於本列註明 |
| `KeywordNormalizerTest`、`TagDedupKeyTest` | AC-3.1、AC-1.2 | 全形、空白種類（U+3000、U+00A0、Tab、換行）、標點與符號類別、emoji、ASCII 小寫但不轉非 ASCII；`KeywordNormalizer` 移除 Cf（U+200B、U+200D、U+2060、U+FEFF、U+202E）與 Mn（U+034F、U+FE0F、U+FE00）；`TagDedupKey` **不**移除 Cf / Mn（「老貓{U+200B}照護」≠「老貓照護」） |
| `TaiwanDistrictCatalogTest` | AC-1.2 | §5.4 測試項 |
| `SupplyTestDataIntegrationTest` | §10.2 | ST1 / ST2 只對測試帳號；`sitter-setup.profileVisible` 自動補名稱；cleanup 後新表無殘留、頭像前綴無物件 |
| `AnonymousAccessIntegrationTest`（既有，擴充） | GLOBAL §3.4.1 | `GET /api/sitters/*/profile` 匿名 200；舊 `/api/sitter/profile/{id}` 不存在；local profile `GET /local-media/public/**` 匿名可讀、`/local-media/` 其他路徑仍 401 |
| `ReferralCandidateIntegrationTest`、`FavoriteSitterIntegrationTest`（過渡改寫） | §2.5、§8.4 | 隱藏、KYC 未通過、停權、訂閱鎖定各 → `available=false` / `hidden=true`；四者皆通過 → `true`；查詢次數不隨候選人數線性增加（可見性與 KYC 各 1 次） |
| `SitterDisplayNameFallbackIntegrationTest`（`TransitionalUserDisplayQuery.sitterDisplayNames` 改寫） | DN-1（§2.3、§8.4） | 只有公開名稱（`HIDDEN` 亦同）→ 公開名稱；只有帳號名稱 → 帳號名稱；兩者皆空（帳號名稱只含空白）→ 不含該鍵；`PublicProfileQuery.findDisplayName` 對「只有帳號名稱」回 empty；批次查詢次數固定 |
| `SupplyMigrationIntegrationTest` | §5.1 回填 | 從空 DB 依版號跑完全部遷移（含 SD-TRUST `V20261207_10` / `V20261212_40`、本 SD `V20261212_30`、SD-NOTIFY `V20261212_10` / `_20`）成功；測試以 `db/pending/V20261212_30__supply_public_profile_contract.sql.next` 為 contract 來源；`is_visible AND is_open` 且名稱合法 → `PUBLIC`，其餘 `HIDDEN`；名稱只含 U+2002 / U+3000 → NULL 且 `HIDDEN`；超長名稱 / 自介 → NULL；`is_open` 欄位不存在時回填不失敗且全為 `HIDDEN` |
| E2E | TS-018、TS-JOURNEY-05 | 見 TS |

### 10.2 TS 需要的後端支援（併入 SD-ORDER §10.4，需 SD-ORDER 修訂 R-4）

| 項目 | 內容 |
|------|------|
| ST1 頭像物件清單 | §6.3 |
| ST2 敏感詞稽核查詢 | §6.3 |
| `provision-account` | `roles` 含 SITTER 時**不建** `sitter_public_profiles` 列、不寫任何公開顯示名稱（`displayName` 只進帳號名稱）→ 新保母天然為 `HIDDEN` 且名稱未儲存（TS-018 §5-2(d)） |
| `sitter-setup.profileVisible` | **保留**（TS-005 / 006 / 007 等 15 份 TS 與現有 journey helper 依賴）。`true`：呼叫 `forceVisibility`，名稱未儲存時以 `publicDisplayName`（新選填欄位）或帳號名稱 strip 後前 20 字補上（皆空則「測試保母」），再設 `PUBLIC`，因此不會產生「公開但無名稱」；`false`：設 `HIDDEN`。TS-018 不使用它（技術決策 D-9） |
| `sitter-setup.publicDisplayName` | 新增選填，直接寫公開顯示名稱（不做敏感詞檢查，測試資料用） |
| cleanup 擴充 | 測試保母：刪 `sitter_profile_tags`、`sitter_profile_service_areas`、`sitter_public_profiles`；GCS 刪 `avatars/{sitterId}/` **整個前綴**（含被更換的舊物件與孤兒）。測試 ADMIN（`@e2e-journey.test`）建立的 `forbidden_keywords` 與其 `forbidden_keyword_audits`、以及操作者為測試帳號的稽核列：以專用 JdbcTemplate 刪除（只限 cleanup，不經 `AppendOnlyRepository`）。順序：在 SD-ORDER cleanup 刪 `users` **之前**（`sitter_public_profiles.sitter_id`、`forbidden_keyword_audits.operator_user_id` 皆 FK 到 `users`），同一 DB 交易內依序刪 `sitter_profile_tags` / `sitter_profile_service_areas` → `sitter_public_profiles` → `forbidden_keyword_audits` → `forbidden_keywords`；commit 後交易外刪 GCS 前綴 |
| 已註銷帳號（`S-del`） | 屬 SD-IDENTITY（PRD-000 註銷流程），本 SD 不提供 |
| SC1 範圍觸發 | `?sitterId=` 僅測試帳號 |

### 10.3 TS 佔位代號 → 定案名稱（TS-018 §0、TS-JOURNEY-05）

| TS 代號 | 定案 |
|--------|------|
| `EP-SELF`（含 TS-017 `S2`） | SP1 `GET /api/sitter/profile` |
| `EP-SAVE` | SP2 `PUT /api/sitter/profile`，body `displayName`、`bio`、`tags`、`serviceAreas` |
| `EP-AVATAR` | SP3 `POST /api/sitter/profile/avatar`，multipart part `file` |
| `EP-VIS` | SP4 `PUT /api/sitter/profile/visibility`，body `visibility`（`PUBLIC` 或 `HIDDEN`） |
| `EP-PUBLIC` | SP5 `GET /api/sitters/{sitterId}/profile` |
| `EP-KW-LIST` | SK1 `GET /api/admin/forbidden-keywords?q=&page=&size=` |
| `EP-KW-ADD` | SK2 `POST /api/admin/forbidden-keywords`，body `keyword`，201 |
| `EP-KW-DEL` | SK3 `DELETE /api/admin/forbidden-keywords/{keywordId}`，**204** |
| avatar 欄 / visibility 欄 | `avatarUrl` / `visibility` |
| 服務區域項目鍵 | `{ "city", "district" }` |
| 詞 id 欄 | `keywordId` |
| 頭像物件清單 / 敏感詞稽核查詢 | ST1 / ST2 |
| 稽核動作「新增」/「刪除」 | `FORBIDDEN_KEYWORD_ADDED` / `FORBIDDEN_KEYWORD_DELETED` |
| `EP-SAVE` `@Version` 衝突的 409 碼 | `ORDER_BUSY`（帶 `Retry-After: 1`）；TS-018 PM-04 mock 須**持續**回 409（攔截不限次數），並斷言恰 2 次請求（前端自動重試一次），否則重試請求落到未 mock 的 API 使 `assertNoUnmockedApi` 失敗 |
| TS-018 PE-18（AC-1.3 邊界） | 以 API 直送 `jpg2097152` 斷言 200 與 ST1 大小 2,097,152；另一步 UI 上傳 `jpg500` 只斷言成功與 `Content-Type: image/jpeg`（前端必重編碼，§9.2） |
| 切換鈕狀態（PE-01、PE-02、PE-28「隱藏 / 公開」） | `sitter-profile-visibility-toggle` 的 `data-visibility`（`PUBLIC` / `HIDDEN`）或 `aria-checked` |
| PRD-018 建議錯誤碼 5 項 | 全部照建議名定案：`PROFILE_INCOMPLETE`、`PROFILE_FORBIDDEN_KEYWORD`、`FORBIDDEN_KEYWORD_DUPLICATE`、`AVATAR_FILE_TYPE_UNSUPPORTED`、`AVATAR_FILE_TOO_LARGE` |
| `R-EDIT` | `/sitter/profile-settings` |
| `R-ADMIN-KW` | `/admin/forbidden-keywords` |
| `T-name`、`T-bio`、`T-bio-hint` | `sitter-profile-input-display-name`、`sitter-profile-input-bio`、`sitter-profile-bio-hint` |
| `T-tag-input`、`T-tag-add`、`T-tag-{n}`、`T-tag-remove-{n}` | `sitter-profile-input-tag`、`sitter-profile-btn-add-tag`、`sitter-profile-tag-{n}`、`sitter-profile-btn-remove-tag-{n}`（`n` 0 起） |
| `T-area-city`、`T-area-district`、`T-area-add`、`T-area-{n}`、`T-area-remove-{n}` | `sitter-profile-input-city`、`sitter-profile-input-district`、`sitter-profile-btn-add-area`、`sitter-profile-area-{n}`、`sitter-profile-btn-remove-area-{n}` |
| `T-avatar-input`、`T-avatar-img` | `sitter-profile-input-avatar`、`sitter-profile-avatar-img` |
| `T-save`、`T-preview` | `sitter-profile-btn-save`、`sitter-profile-btn-preview` |
| `T-error-{field}`、`T-page-error` | `sitter-profile-error-{field}`（`displayName`、`bio`、`tags`、`serviceAreas`，另有 `avatar`）、`sitter-profile-page-error` |
| `H-name`、`H-avatar`、`H-bio`、`H-tags`、`H-areas` | `public-booking-sitter-name`、`public-booking-sitter-avatar`、`public-booking-sitter-bio`、`public-booking-sitter-tags`（每項 `public-booking-sitter-tag-{n}`）、`public-booking-sitter-areas`（每項 `public-booking-sitter-area-{n}`） |
| `H-bio-toggle` | `public-booking-sitter-bio-toggle`；收合行數 N = 5 |
| `K-search-input`、`K-search-btn`、`K-add-input`、`K-add-btn` | `admin-keyword-input-search`、`admin-keyword-btn-search`、`admin-keyword-input-add`、`admin-keyword-btn-add` |
| `K-row-{id}`、`K-delete-{id}`、`K-error` | `admin-keyword-row-{keywordId}`、`admin-keyword-btn-delete-{keywordId}`（確認框 `admin-keyword-dialog-delete-confirm`）、`admin-keyword-error` |

### 10.4 TS-018 §5 待補項目的回覆

| TS-018 §5 | 回覆 |
|-----------|------|
| 1 路徑 / 欄名 / 碼 / testid | §10.3 |
| 2(a) 頭像物件清單 | ST1 |
| 2(b) 敏感詞稽核查詢 | ST2 |
| 2(c) cleanup 擴充 | §10.2：整個 `avatars/{sitterId}/` 前綴、測試 ADMIN 的詞與稽核 |
| 2(d) `provision-account` 新保母 | 不建公開檔案列、不寫公開名稱 → `HIDDEN`、名稱未儲存 |
| 2(e) `sitter-setup.profileVisible` | 保留；`true` 時自動補名稱（D-9，使用者 2026-12-07 已決） |
| 2(f) 已註銷帳號 | SD-IDENTITY |
| 2(g) 服務區域清單 | SP6；正式寫法「臺」，不接受「台」 |
| 5 `EP-SAVE` 多送欄位 | 200 忽略（PE-E05 成立：`visibility` 仍 `HIDDEN`、`avatarUrl` 不存在） |
| KW-15 多詞命中 | 欄位順序 → 命中位置最前 → 較長詞 → 字典序；「皮下{k}與住宿{k}」回「皮下{k}」 |
| `big20m1` / 20 MB | 20 MB = 20 × 1,048,576 = 20,971,520 bytes；`big20m1` = 20,971,521 → 400 |
| 跨實例不快取 | 無記憶體快取，每次 SP2 在交易內讀 `forbidden_keywords`；跨實例在 ADMIN commit 後的下一個請求即生效 |
| 7 公開頭像邊緣快取 | 同意以 ST1 斷言「物件不存在」；物件預設 `max-age=3600` |

## 11. 技術決策

### 11.1 決策

| # | 決策 | 選擇 | 捨棄方案與理由 |
|---|------|------|---------------|
| D-1 | 公開檔案資料放哪 | 新表 `sitter_public_profiles`（一保母一列）+ 標籤 / 區域子表，本 SD 獨佔 | 沿用 `profiles` 欄位：該表同時放 KYC（SD-TRUST）、信用分、收款帳號、角色（SD-IDENTITY），違反「一表一擁有者」，且 `@Version` 會讓 KYC 寫入與檔案編輯互撞 |
| D-2 | V1「預設隱藏」如何成立 | 無列 = `HIDDEN`，首次寫入 `INSERT ... ON CONFLICT` 建列 | 在 SITTER profile 建立時同步建列：需 SD-IDENTITY 註冊流程、`provision-account`、舊資料全部配合，漏一處就出現「無列」；懶建立讓所有入口天然一致 |
| D-3 | 公開讀取路徑 | `GET /api/sitters/{sitterId}/profile`，與 `plans`、`questions`、`booking-context` 同一族 | 保留 `GET /api/sitter/profile/{sitterId}`：與本人端點 `/api/sitter/profile` 同前綴易混淆，`/*` 白名單樣式也會碰到日後的本人子資源。代價：改 GLOBAL §3.4.1 與 NFR-003 SEC-AZ-2 白名單（R-3） |
| D-4 | EX-13 `@Version` / 鎖逾時的 409 碼 | 沿用 baseline `ORDER_BUSY`（`AbstractModuleExceptionHandler` 已統一對映，前端已有自動重試一次的處理） | 新碼 `PROFILE_VERSION_CONFLICT`：需改共用 advice 依模組分流，且語意與 `ORDER_BUSY`（最後防線）相同。缺點是名稱帶 ORDER，於 §6.5 註明 |
| D-5 | 寫入序列化 | 單列 `FOR NO KEY UPDATE`（`lock_timeout 3s`） | 只靠 `@Version`：標籤 / 區域整組刪除重建在兩交易交錯時會混成聯集，`@Version` 只在主列有變更時才會檢查到；advisory lock：鎖鍵需另算，列鎖已足夠 |
| D-6 | 鎖定判斷來源 | `SubscriptionQuery.locked` OR `SitterStandingQuery.suspended` | 只看 `locked`：依賴 SD-BILLING 把停權併入（目前過渡實作有，SD-BILLING 重建時可能漏）；OR 的重複成本只有一次唯讀查詢 |
| D-7 | 寫入與 ADMIN 停權 / 新增詞的併發 | 不加跨模組鎖；同交易內檢查後寫入 | 鎖 SD-TRUST 的保母狀態列或詞庫 advisory 共享鎖：增加跨模組鎖順序與死結面；最壞情況等價於「儲存在停權 / 新增詞之前完成」，不產生錯誤資料 |
| D-8 | 敏感詞正規化重複判斷 | 應用層讀全部詞比對，新增以 advisory lock 序列化 | DB 存正規化鍵 + 唯一索引：Unicode P / S 類移除無法以 PostgreSQL regex 等價重現，舊詞無法回填；詞庫小（百筆級），每次讀取成本可忽略。詞數若超過 5,000 再評估 Aho-Corasick 與正規化鍵欄位 |
| D-9 | `sitter-setup.profileVisible` | 保留，名稱未儲存時自動補 | 移除：15 份 TS 與 journey helper 需全部改為先打 SP2 / SP4；設為「名稱未儲存即 400」：同樣破壞既有 TS。自動補名稱仍滿足 DB 不變式，TS-018 照常以真 API 驗 `PROFILE_INCOMPLETE` |
| D-10 | 服務區域清單形式 | 後端資源檔 + SP6 | DB 參照表 + FK：每次行政區劃變更需遷移，368 列 INSERT 混在 DDL；前端常數檔：前後端兩份來源會漂移 |
| D-11 | 頭像公開方式 | 獨立 bucket + UBLA + bucket 層 `allUsers:objectViewer`，物件鍵每次新 UUID | per-object ACL：與私有 bucket 將啟用的 UBLA 衝突（NFR-003 CQ-17）；固定鍵加 `?v=` 版本參數：無法區分新舊物件、邊緣快取會回舊圖 |
| D-12 | 頭像孤兒清除 | SC1 掃描前綴 + 反查參照 + 寬限期 | 「待刪清單」表：交易 B 失敗的情況無法在同交易寫入意圖，仍需掃描；掃描一種機制同時涵蓋兩種孤兒 |
| D-13 | 檔頭判定 | 沿用 `MediaInspector`（SD-FULFILL）並限白名單 JPEG / PNG；建議實作時搬到 `application/common/media` | 另寫一份 sniffer：重複且容易與 NFR-003 SEC-FILE-3 判定不一致 |
| D-14 | 擴張 / 收縮兩段遷移 | 本次只新增與回填，下一次發布才刪舊欄 | 同次刪欄：Cloud Run 滾動期間舊 revision 的 `Profile` 實體會因欄位不存在而查詢失敗 |
| D-15 | 正規化後為空的詞 | `ForbiddenKeywordMatcher` 跳過並記 WARN；SK2 重複判斷同樣忽略；上線前唯讀核對（§8.2 SD-6） | 照常比對：`indexOf("")` 恆 0，一個舊詞即讓全站 SP2 全部 422；啟動時檢查失敗即拒絕啟動：把資料問題升級成全站停機；遷移刪除這類詞：未經使用者同意改動業務資料 |
| D-16 | SP3 前置檢查的交易 | 不開交易（各查詢自動提交），`MediaInspector` 只讀檔頭 | 唯讀交易 A 包住檢查：檔案 I/O 期間持有連線，Hikari ≤ 2 時多人同時上傳卡住其他請求 |
| D-17 | 子表唯一約束 23505 的對映 | 500 `INTERNAL_ERROR` | 依 GLOBAL 預設 `ORDER_BUSY`：可重試碼讓前端自動重試，掩蓋應用層去重 bug |
| D-18 | 轉介 / 我的最愛的可見性查詢 | 新增批次 `findVisibleIds` | 逐筆 `isVisible`：N+1，Hikari ≤ 2 下清單越長越慢 |

### 11.2 使用者已決（2026-12-07，皆採推薦 / 建議值）

| # | 事項 | 決定 | 寫回位置 |
|---|------|------|---------|
| U-1 | D-3 公開讀取路徑 | `/api/sitters/{sitterId}/profile`；修訂 GLOBAL §3.4、§3.4.1 與 NFR-003 SEC-AZ-2 [3] | §6.3 SP5、R-3 |
| U-2 | D-4 EX-13 的 409 碼 | `ORDER_BUSY` | §3.2、§6.5 |
| U-3 | D-9 `sitter-setup.profileVisible` | 保留並自動補名稱 | §10.2 |
| U-4 | §5.1 回填範圍 | 只回填名稱 / 自介；`PUBLIC` 僅在舊 `is_visible AND is_open` 且名稱合法；標籤、區域、頭像、超長名稱 / 自介不回填 | §5.1 |
| U-5 | 敏感詞正規化移除 Cf（CQ-1） | 移除；超出 PRD-018 BR-13 字面 → PRD 核准後小修（已完成） | §6.3、R-12 |
| U-6 | 敏感詞正規化移除 Mn（CQ-8） | 移除（變體選擇符、U+034F 等）；PRD 核准後小修（已完成） | §6.3、R-12 |
| U-7 | 標籤去重是否移除 Cf / Mn | 不移除，維持 PRD-018 BR-2 字面 | §6.3 `TagDedupKey` |
| U-8 | 頭像前端重編碼輸出（CQ-9） | 一律 JPEG 品質 0.9、長邊 1024 px、透明區白底 | §9.2、R-5 |
| U-9 | SP5 檢視者（CQ-5） | 依 token `userId`（同 E31，不看角色）；偏離 PRD-018 §3「視同匿名」字面 → PRD 核准後小修（已完成） | §4.3、R-12 |
| U-10 | SD-ORDER（Approved）變更 | 以核准後修訂處理（R-1、R-2、R-4、R-13） | §11.3 |
| U-11 | CQ-2 / 3 / 4 / 6 | 採本 SD 建議預設值 | §12 |

### 11.3 需回寫其他文件的項目（本 SD 不改他檔）

| # | 文件 | 修訂內容 | 性質 |
|---|------|---------|------|
| R-1 | SD-ORDER §2.3.5、§2.4.1、§2.4.2 | 新增 `SitterBookabilityQuery.evaluate(sitterId, viewerId)`（包裝 `BookingRules.evaluate` + `PlanPolicy.status`，不含 404），E31 與 SP5 共用；§2.4.2 `PublicProfileQuery` 正式列入六個方法 `sitterExists`、`isVisible`（SD-ORDER 已在用）、`findDisplayName`、`findDisplayNames`、`findVisibleIds`、`findCards`（與本 SD §2.4.1 一致），實作改由 SD-SUPPLY（`sitterExists` 委派 SD-IDENTITY `SitterAccountQuery.isActiveSitter`） | 核准後修訂（使用者 2026-12-07 決定）；**已完成 2026-12-10**（核准後修訂） |
| R-2 | SD-ORDER §9.1 `/booking/:sitterId` | (1) 本頁即保母公開檔案頁（PRD-018 BR-9），舊 `/sitter/:sitterId/profile` 轉址至此；(2) 頁首呼叫 SP5、§9.3 `public-booking-sitter-*` testid、Text Clamp；頁首只依 SP5 `bookability`、方案區只依 E31；(3) 送出收到 403 `SUBSCRIPTION_LOCKED` 時保留已選內容、重抓 E31 與 SP5，依 `PAUSED` 顯示「保母目前暫停接受新預約」並停用送出（TS-JOURNEY-05 Q-6） | 核准後修訂（使用者 2026-12-07 決定）；**已完成 2026-12-10**（核准後修訂） |
| R-3 | SD-GLOBAL-SPEC §3.4（允許的例外）、§3.4.1 白名單；NFR-003 SEC-AZ-2 [3] | `GET /api/sitter/profile/*` → `GET /api/sitters/*/profile`；新增 local 限定 `GET /local-media/public/**`（`LOCAL_ONLY`，頭像 img 標籤匿名讀）；`AnonymousEndpoints` 註解的條數同步 | 已決（U-1），回寫；**已完成 2026-12-10**（核准後修訂） |
| R-4 | SD-ORDER §10.4 | `provision-account` 不建公開檔案列；`sitter-setup.profileVisible` 新語意與 `publicDisplayName`；cleanup 擴充與「刪 `users` 之前」順序（§10.2） | 核准後修訂（使用者 2026-12-07 決定）；**已完成 2026-12-10**（核准後修訂） |
| R-5 | SD-FRONTEND-SPEC | (1) 新增 Text Clamp 共用規則（§9.4：5 行、`{testid}-toggle`、「顯示更多」/「隱藏內容」、量測方式、未超過不顯示；Vitest stub 高度、實際行數由 E2E 驗）；(2) §2.7 輸出格式加「頭像：一律 JPEG 品質 0.9、長邊 1024 px、透明區白底」；(3) 錯誤碼文案對照表的歸屬改為「模組錯誤碼文案由各模組 SD §9 定義，FRONTEND-SPEC 只放共通碼」（與 SD-TRUST §14 SD-FRONTEND-SPEC 列同一修訂）；連帶 PRD-018 §7「由 SD-FRONTEND-SPEC 錯誤碼對照表定案」改為「由 SD-SUPPLY §9.5 定案」（核准後小修，主流程代寫；SD-TRUST §14 對 PRD-017 §7 同步處理） | 回寫（PRD-018 §9.1 X-7；U-8）；**已完成 2026-12-10**（核准後修訂） |
| R-6 | SD-ERD | 新增公開檔案五張表（含 `forbidden_keyword_audits`）；§2.3 `SITTER.tags` / `service_areas` JSONB 描述刪除；`profiles` 過渡欄位標註收縮遷移 | 本 SD 核准時同步；**已完成 2026-12-10**（核准後修訂） |
| R-7 | NFR-003 SEC-FILE-3 [1]、G-15 | SEC-FILE-3 [1]：頭像伺服器端白名單定為 JPEG、PNG（前端只送 JPEG）；殘餘風險：API 直送 JPEG 的 EXIF 不剝除（§11.4）。G-15 頭像部分（`uploadAvatar` 採用客戶端 `Content-Type`、per-object 公開 ACL）標記為由本 SD 解決（伺服器判定格式、公開 bucket，§6.3 SP3、§8.4）；KYC 部分由 SD-TRUST §14 標記 | 回寫；**已完成 2026-12-10**（核准後修訂） |
| R-8 | TS-018 | PE-18 改 API 直送 `jpg2097152` 斷言大小、UI 只上傳 `jpg500` 斷言成功與 `image/jpeg`；PM-04 mock 持續回 409、斷言恰 2 次請求；PM-08 / PM-09 N = 5、每行短於最窄 viewport；PE-01 / 02 / 28 以 `data-visibility` 斷言；KW 案例補 Cf / Mn 繞過；依 §10.3 回填代號 | 本 SD 核准後 |
| R-8b | TS-JOURNEY-05、TS-017（`S2` → `EP-SELF`） | 依 §10.3 回填代號；J5-11 區域文字「{city}{district}」、預設頭像 `data-default`；若有依 PRD-018 §3「視同匿名」寫的步驟改為依 token 身分 | 本 SD 核准後 |
| R-8c | TS-JOURNEY-01（`docs/test-scenario/TS-JOURNEY-01-sitter-onboarding.md`） | 步驟 6.5：`PUT /api/sitter/profile` 不再接受 `isVisible`（SP2 忽略未知欄位，visibility 仍 `HIDDEN`）→ 改為 SP2（`displayName` / `bio` / `tags` / `serviceAreas`，不含 visibility）+ SP4 `PUT /api/sitter/profile/visibility {visibility:PUBLIC}`；步驟 8：改開 `/booking/{sitterId}`（舊 `/sitter/{sitterId}/profile` 只轉址），以 `GET /api/sitters/{sitterId}/profile` 斷言 `bookability=BOOKABLE` 與 `displayName`，刪除 `GET /api/sitter/profile/{sitterId}` 與 `gated=false` 斷言；刪除 `isOpen` / `gated` 相關敘述與備註「雙重卡控」舊模型說明（KYC 步驟 2–3、6 由 SD-TRUST §14 處理）；SD-TRUST M23 認領的 `journeys/sitter-onboarding.spec.ts` 同步改寫 | 本 SD 核准後 |
| R-9 | SD-TRUST | **已對齊**（SD-TRUST 7c04d2f 與第 2 輪修訂同批）：刪除 `PUT/GET /api/sitter/kyc/open`；`is_open` 只由 SD-TRUST contract 刪、前置含本 SD `_20` 已套用；統一 `SitterAccountQuery.isActiveSitter`；`getAll` 超量 `IllegalStateException`；M8（原 M9 已併入）指定由本 SD 改寫、轉介條件只引用本 SD §2.5；`profiles.version` 去留由 SD-IDENTITY 決定。第 2 輪兩項：(1) SD-TRUST contract 改 `V20261207_30`（大於第一次發布所有版號，§5.1 版號通則；2026-12-12 再改為 `V20261212_40`，依 SD-NOTIFY CQ-4，使用者 2026-12-12 決定）；(2) SD-TRUST 飼主停權通知改呼叫 `UserDisplayQuery.sitterDisplayNames`（DN-1 完整退回），不呼叫 `findDisplayName` | 已完成（兩 SD 同步） |
| R-10 | SD-IDENTITY（未撰寫） | 提供 `SitterAccountQuery.isActiveSitter`（帳號未註銷且有 SITTER profile；SD-TRUST 同用此名）；`UserDisplayQuery.sitterDisplayNames` 改用 `findDisplayNames` 並依 DN-1 退回，作為 DN-1 完整退回的唯一實作（SD-TRUST 依賴）；註銷時呼叫 `purgeOnAccountDeletion(sitterId)`（CQ-6，與 SD-TRUST `KycAccountLifecycle.onAccountClosed` 同一掛勾點）；`profiles.version` 去留 | 協調 |
| R-11 | PRD-018 / PRD-019 / PRD-020 | PRD-018 BR-9 保母清單例外**已回寫**（PRD-018 退回 In Review，待使用者重新核准，本 SD 在其後核准）；PRD-019 BR-7 定卡片四種狀態都回名稱與頭像（已註銷除外）；PRD-020 改歸 SD-ORDER，入口只連本 SD SK1–SK3 頁 | 待使用者重新核准 PRD-018 |
| R-12 | PRD-018（Approved） | 核准後小修：BR-13 正規化步驟加「移除 Unicode 格式字元（Cf）與組合用字元（Mn）」；§3 角色表 SITTER / ADMIN 檢視他人兩格「視同匿名」改「依 token 身分套判斷（同 E31，不看 `currentRole`）」；補決定紀錄 | **已完成**（PRD-018 2026-12-07 變更紀錄，commit 2392998） |
| R-13 | SD-ORDER §8.3 D5 分鐘表 | 登記 SC1 `58 4 * * *` `/api/internal/cron/storage/avatar-orphans`（與 SD-TRUST §14 的 KC1 `42 3 * * *`、KC2 `43 4 * * *` 同批登記） | 核准後修訂（併 R-1）；**已完成 2026-12-10**（核准後修訂） |

### 11.4 殘餘風險（已知、接受）

| # | 風險 | 處置 |
|---|------|------|
| RR-1 | EXIF 移除只在前端（NFR-003 CQ-19）；頭像是全站唯一匿名可讀物件，繞過前端直打 SP3 的 JPEG 會把 EXIF（含 GPS）公開 | 只影響刻意繞過前端的上傳者自己的照片；低成本補強（SP3 寫入時剝除 JPEG APP1 `Exif` 區段，不解碼像素，仍符合 SEC-FILE-3 [5]）列為實作可選項，不阻擋本版 |
| RR-2 | `ReferralService` 的 `SubscriptionQuery.current` 逐筆呼叫（無批次版） | 2026-12-24 移交 SD-TRUST：PRD-010 定信任圈上限 50 位（BR-7），候選改用 `SitterBookabilityQuery` 批次版（SD-ORDER §2.4.1 待設計），由 SD-TRUST 下一輪處理 |

## 12. 待釐清事項

| CQ | 問題 | 建議預設值 / 結論 | 狀態 |
|----|------|-----------|------|
| CQ-1 | 敏感詞正規化是否移除 Unicode 格式字元（Cf）；是否也套到標籤去重 | 敏感詞移除 Cf；標籤去重**不**套用（維持 PRD BR-2） | 已決（使用者 2026-12-07） |
| CQ-2 | SK1 `q` 用原詞子字串或正規化比對 | 原詞不分大小寫子字串；409 payload 已帶 `existingKeywordId` / `existingKeyword`，`admin-keyword-error` 文案附上既有詞以補足搜尋落差 | 已決（使用者 2026-12-07 採建議值） |
| CQ-3 | 服務區域是否接受「台」寫法別名 | 不接受，API 直送別名 400 | 已決（使用者 2026-12-07 採建議值） |
| CQ-4 | 行政區劃變更後舊名稱是否自動遷移 | 不自動，保母重新選取 | 已決（使用者 2026-12-07 採建議值） |
| CQ-5 | SP5 檢視者判斷 | 依 token `userId`（同 E31，不看角色）；PRD-018 §3 已核准後小修（R-12 已完成） | 已決（使用者 2026-12-07） |
| CQ-6 | 帳號註銷時頭像物件與公開檔案列 | SD-IDENTITY 註銷流程呼叫 `purgeOnAccountDeletion(sitterId)` 刪物件與列；與 SD-TRUST `KycAccountLifecycle.onAccountClosed` 同一掛勾點 | 已決（使用者 2026-12-07 採建議值；介面待 SD-IDENTITY 撰寫時落地） |
| CQ-7 | 轉介候選 `available` 條件（PRD-010 Draft）：停權 / 鎖定 / 隱藏者應「標註不可用」或「從清單隱藏」？信任圈人數上限？ | 本版：列出但 `available=false`（§2.5 四條件）；不設上限。PRD-010 核准後由其 SD 取代 | 已決（由 PRD-010 2026-12-24 版本取代，PRD-010 目前 In Review、BR-11 / BR-7 未變：BR-11 不符者不列、不標原因；BR-7 上限 50；歸 SD-TRUST，§2.5） |
| CQ-8 | 敏感詞正規化是否也移除組合用字元（Mn） | 移除；PRD-018 BR-13 已核准後小修（R-12 已完成） | 已決（使用者 2026-12-07） |
| CQ-9 | 頭像前端重編碼輸出格式 | 一律 JPEG 品質 0.9、長邊 1024 px、透明區白底；SD-FRONTEND-SPEC §2.7 修訂（R-5） | 已決（使用者 2026-12-07） |
| CQ-10 | （2026-12-24，PRD-019）飼主帳號註銷時，其保母清單項目怎麼處理？PRD-019 只定保母註銷（BR-10） | 與註銷同一交易硬刪除該飼主的全部 `favorite_sitters` 列；掛在 SD-IDENTITY 註銷流程呼叫本 SD 的同一掛勾點（CQ-6） | 已決（使用者決定 2026-12-24）→ §2.6 F-7 |
| CQ-11 | （2026-12-24 審查第 3 輪 Q-1）`favorite_sitters` 既有 `is_deleted = true` 列（飼主移除、保母註銷時 `softDeleteByPartyId` 連帶）改硬刪除語意時如何處理？兩種來源事後無法區分 | 遷移時一律硬刪除 `is_deleted = true` 的列；未上線，只影響測試資料 | 已決（使用者決定 2026-12-24：遷移時一律硬刪除 `is_deleted = true` 的列）→ §2.6 F-3 |
| CQ-12 | （2026-12-24 審查第 3 輪 Q-B）本輪核准的意義；舊 SD-019（仍 Approved、內容與 PRD-019 相反）如何處理 | 只核准範圍與歸屬，§2.6 不是契約、PRD-019 在下一輪 /sd 核准前不得進入 /dev；舊 SD-019 表頭加註「需求已由 PRD-019 取代，只作現況參考」，Superseded 由使用者決定 | 已決（使用者決定 2026-12-24：只核准範圍與歸屬；§2.6 明寫「PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev」；舊 SD-019 已由使用者改 Superseded）→ §2.6、表頭 |

## 13. 變更紀錄

| 日期 | 變更 | 原因 |
|------|------|------|
| 2026-12-25 | 狀態 In Review → Approved | 使用者 2026-12-25「核准 PRD-010、PRD-014、PRD-018、PRD-020、SD-ORDER、SD-NOTIFY、SD-SUPPLY、SD-TRUST」 |
| 2026-12-24 | 審查第 3 輪修正（狀態 Needs Clarification → In Review）：B1 表頭 PRD-018 改 In Review、R-11 改為已回寫待重新核准；I1 F-1 定 201 / 200 與回應 body；I2 §8.4 新增 `removeFavorite` 軟刪除與 `AuthService.softDeleteByPartyId` 兩列（上線前必修），新增 F-9；I3 依賴欄補 PRD-019 新依賴、取代欄註明 SD-019 已 Superseded；I4 新增 F-8 測試支援；S1 / CQ-12 §2.6 加「不是契約、PRD-019 / 010 / 029 在下一輪 /sd 核准前不得進入 /dev」與 TS-019 先行；S2 F-4 刪除（自我併發不處理，Z5(d)）；S3 F-6 補入口（BottomNav 定義前暫放 `/demo`）；S4 §8.4 現況改為名稱已用 DN-1；S5 F-1 補舊端點部署相容；S6 `/owner/favorites` 轉址由本 SD 確認；CQ-11 已決（既有軟刪列遷移硬刪除，F-3）。本 SD 所有 CQ 皆已決 | `docs/reviews/SD-SUPPLY.review.md` 第 3 輪；`_sd-cross-check.md` Z1、Z5、Z6、Z8、Z10；使用者決定 2026-12-24 |
| 2026-12-24 | 使用者決定（狀態維持 In Review）：CQ-10 已決（飼主註銷同交易硬刪除其 `favorite_sitters` 列），§2.6 F-7 同步 | 使用者決定 2026-12-24 |
| 2026-12-24 | 狀態 Approved → In Review（範圍與歸屬變更）：表頭涵蓋 PRD 加 PRD-019（只登記範圍）、擁有的 Table 列入 `favorite_sitters`（實際表名，PRD 舊稱 `client_favorite_sitters`）；§2.2 保母清單改歸本 SD 正式範圍、卡片狀態改 `SitterBookabilityQuery` + DN-1，轉介候選移交 SD-TRUST（PRD-010 BR-11），ADMIN 導覽改歸 SD-ORDER；§2.3 / §2.4.2 註記 `findVisibleIds` 與 `SitterStandingQuery` 的轉介用途移交；§2.5 改為過渡紀錄並更正「白名單（PRO 門禁）」為 ULTIMATE（baseline §2.1、PRD-005 BR-7）；新增 §2.6 保母清單範圍與待設計 F-1~F-7；§8.4 `FavoriteSitterService` / `ReferralService` 列、RR-2、CQ-7（已決，由 PRD-010 取代）、R-11 更新；新增 CQ-10（飼主註銷時清單處理） | PRD-019 / 010 / 020 / 029 核准（2026-12-24）回寫（`docs/reviews/_prd-cross-check.md` 第 2 輪 §4.1；PRD-019 §9.2、PRD-010 §9.2） |
| 2026-12-19 | 第二次發布（狀態維持 Approved）：contract `V20261212_30__supply_public_profile_contract.sql` 由 `db/pending/*.sql.next` 移入 `db/migration`，與 SD-NOTIFY `_20`、SD-TRUST `_40` 同批；`SupplyMigrationIntegrationTest` 改讀 `db/migration` 路徑 | 第二次發布 |
| 2026-12-15 | 核准後修訂（狀態維持 Approved）：§7 登記收款帳號通知待辦（PRD-025 增補時採用 SD-NOTIFY 範本 `PAYOUT_ACCOUNT_SET` / `PAYOUT_ACCOUNT_CHANGED`、`ACCOUNT_AUTH`、`mandatory`、`subjectUserId = null`、`/sitter/payment-settings`、只傳遮蔽字串） | SD-NOTIFY §13.6 S-1 同批文件回寫（實作審查 #2） |
| 2026-12-12 | 核准後修訂（狀態維持 Approved）：依 SD-NOTIFY CQ-4 使用者 2026-12-12 決定改號。本 SD contract `V20261207_21` → `V20261212_30`（`db/pending` 檔以 git mv 改名，檔頭版號引用同步）、SD-TRUST contract `V20261207_30` → `V20261212_40`；第二次發布順序 SD-NOTIFY `V20261212_20` → 本 SD `_30` → SD-TRUST `_40`；同步 §5.1 版號說明、§5.2 標題與通則、§8.3 發布說明、`SupplyMigrationIntegrationTest`、R-9 | SD-NOTIFY expand `V20261212_10` 先上線，原 contract 版號會小於已套用最大版號（Flyway `outOfOrder=false`） |
| 2026-12-10 | 實作審查回饋（狀態維持 Approved），使用者 2026-12-10 決定：§9.1 敏感詞管理頁非 ADMIN 直接開啟沿用 RequireRole 導回；我的最愛卡片不含標籤（PRD-019 重審時再定） | docs/reviews/IMPL-TRUST-SUPPLY.review.md |
| 2026-12-10 | 狀態改 Approved | 使用者核准 |
| 2026-12-07 | 建立（Draft）：依 Approved PRD-018（23 條 AC）設計公開檔案 / 標籤 / 服務區域 / 頭像 / 公開隱藏 / 敏感詞；新表 `sitter_public_profiles` 等五張、擴張與收縮遷移；SP1–SP6、SK1–SK3、SC1、ST1–ST2；公開讀取共用 SD-ORDER E31 判斷（新介面 `SitterBookabilityQuery`）；移除 `isOpen` / `gated`；Text Clamp 5 行；TS 代號對照；舊路由 `/sitter/:sitterId/profile` 轉址 `/booking/:sitterId`、預約頁停權後保留內容並重抓 E31（使用者 2026-12-07 決定，列 SD-ORDER 修訂 R-2） | PRD-018 核准；TS-018 / TS-JOURNEY-05 撰寫回饋 |
| 2026-12-07 | 第 1 輪審查修訂（`docs/reviews/SD-SUPPLY.review.md`）：B1 版號改 `V20261207_20` / `_21`；B2 收縮遷移不刪 `is_open`（歸 SD-TRUST）並寫明順序；B3 正規化後為空的詞跳過 + 測試 + 上線前唯讀核對（D-15）；I1 SC1 改 `58 4 * * *`、路徑 `/cron/storage/avatar-orphans`、納入 `LocalCronSimulator`；I2 補 `findDisplayName`、DN-1 退回規則、統一 `SitterAccountQuery.isActiveSitter`；I3 `SitterPublicProfileServiceImpl` / `FavoriteSitterService` / `ReferralService` 歸本 SD、轉介條件 §2.5；I4 已決事項寫回 §11.2、R 清單重寫、新增 R-12 / R-13；I5 `KeywordNormalizer` 加 Cf / Mn，`TagDedupKey` 不加；I6 頭像 JPEG 0.9 / 1024、邊界值以 API 驗；I7 切換鈕 `role=switch` / `aria-checked` / `data-visibility`；I8 Text Clamp 測試分工；S1–S14 採納（S8 採最小方案、S15 列殘餘風險、S16 併入 CQ-2）；SitterStandingQuery 改依 SD-TRUST 五值 / `kycPassed()` | 審查回饋；使用者 2026-12-07 決定 |
| 2026-12-07 | 第 2 輪審查修訂（`docs/reviews/SD-SUPPLY.review.md`，R2-B1、R2-B2、R2-I1、R2-S1–S4 全數處理，與 SD-TRUST 同批）：版號改為 SD-TRUST contract `V20261207_30`、本 SD `_20` / `_21` 不變，新增版號通則「contract 版號必須大於第一次發布已套用的最大版號」（§5.1、§5.2、§8.3），回填改以 `(to_jsonb(p) ->> 'is_open')::boolean` 防禦讀取，新增 `SupplyMigrationIntegrationTest`；DN-1 保留 `findDisplayName(s)` 只回公開名稱，完整退回唯一實作指定為 SD-IDENTITY `UserDisplayQuery.sitterDisplayNames`（SD-TRUST 改依賴它），刪除「避免循環依賴」理由，新增 `SitterDisplayNameFallbackIntegrationTest`；新增 R-8c TS-JOURNEY-01 步驟 6.5 / 8 與備註；R-1 列完整六個方法；R-7 補 NFR-003 G-15 頭像部分；R-9 改已對齊、R-12 改已完成；§2.5、§8.4 的 SD-TRUST M9 引用改為 M8；§2.4.2 SD-IDENTITY 列移除過時的 `SitterProfileQuery.exists` 說法；R-5(3) 與 §9.5 錯誤碼文案歸屬定案（與 SD-TRUST 一致）。狀態維持 Draft | SD-SUPPLY 審查第 2 輪 |
