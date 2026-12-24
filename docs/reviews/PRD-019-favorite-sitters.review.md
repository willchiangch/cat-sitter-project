# 審查：PRD-019（第 1 輪，2026-12-24）

結論：需修正

> 受審：`docs/sa/fr/PRD-019-favorite-sitters.md`（Draft，2026-05-09 舊版，未依重建範本改寫）。
> 對照：BR §2.2、§5.5；frontend-spec §3「保母 (Client Sitters)」；baseline §1.1、§1.2、§2.1；PRD-001（Approved）§9.1；PRD-005（Approved）BR-14、CQ-6、§4.1；PRD-018（Approved）BR-9、BR-18、BR-19、§9.1 X-1；PRD-014（Approved）§4.4「不通知：加入我的最愛」；PRD-000 帳號軟刪除；SD-ORDER §2.4 `FavoriteSitterService.addIfAbsent`；SD-SUPPLY §2.2、§8.4（我的最愛過渡改寫、卡片不含標籤，使用者 2026-12-10）；NFR-003。
> AC 數：5（無子模組）。阻擋 3、重要 7、建議 3；新增 CQ 7。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 阻擋 | 資料規則「狀態連動」、主流程 B.2、AC-3 | 卡片顯示「服務中 / 休息中 / 隱藏中」、Hidden 灰色「隱藏中」、黑名單者點進去看到「不開放預約」。與 PRD-018 BR-19（Approved）衝突：對外（明文含 PRD-019）只能顯示對該檢視者的 `bookability`，`UNAVAILABLE` 一律「不開放預約」，不得區分隱藏或封鎖；「休息中」對應的 `isOpen` 已被 PRD-018 BR-18 移除。照現稿做會讓被黑名單的飼主從收藏卡看出「沒隱藏卻打不開」而推知被封鎖（PRD-001 §3、PRD-018 BR-10） | 改為：每張卡的狀態 = 該飼主對該保母的 `bookability`（PRD-005 §4.1 / PRD-018 BR-9 同一判斷與順序，SD-SUPPLY `SitterBookabilityQuery`），值域 `BOOKABLE` / `PAUSED` / `NOT_VERIFIED` / `UNAVAILABLE`，文案見 CQ-4；`UNAVAILABLE` 三種成因（隱藏、全域黑名單 PRO+、全域白名單 ULTIMATE 外）回應與畫面完全相同。AC-3 改為三情境：隱藏 / 黑名單 / 白名單外三者卡片 testid 與文案相同 |
| 2 | 阻擋 | 主流程 A.1、A.2；整卡未提送單自動加入 | 加入管道與出處不符：BR §5.5 與 frontend-spec §3 的管道是「以代碼綁定」「送出訂單後自動加入」「預約頁按鈕加入」。本卡 (a) 新增「訂單 `COMPLETED` 頁收藏按鈕」無出處，且送單時已自動加入（PRD-005 BR-14），此入口實務上永遠是「已收藏」；(b) 把「代碼」改成「帳號 ID 或 Email 搜尋」無出處，Email 搜尋會讓任何飼主探測某 Email 是否為保母帳號（帳號列舉，PRD-001 BR-14 已明定名單類輸入不得因帳號存在與否回應不同；NFR-003 SEC-AUTH 防列舉原則）；(c) 完全沒寫 PRD-005 BR-14 的自動加入（Approved 卡依賴本卡的 50 上限與冪等語意） | 加入管道改為三種並寫出處：送單自動加入（引用 PRD-005 BR-14，本卡只定義上限與冪等語意，與 SD-ORDER `addIfAbsent` 一致）、預約頁 ♥（BR §5.5）、輸入代碼（BR §5.5，代碼定義見 CQ-1）。刪除 COMPLETED 頁入口與 Email 搜尋（CQ-1、CQ-2） |
| 3 | 阻擋 | 角色與權限（缺）、例外處理 | 沒有角色權限表與越權情境：SITTER / ADMIN token 呼叫 → 應 403 `ROLE_MISMATCH`；匿名在預約頁按 ♥ 的行為；刪除不在自己清單的保母（404 或冪等 200）；加入不存在 / 無 SITTER profile / 已註銷帳號；加入自己（同帳號的 SITTER profile，baseline §1.1 自我預約禁止的對應）。也沒寫出錯誤碼 | 依範本 §3 補權限表（OWNER 本人；SITTER / ADMIN 403 `ROLE_MISMATCH`；匿名 401，預約頁前端導 `/login?redirect=`）；§7 補：目標不存在 / 無 SITTER profile / 已註銷 → 404 `NOT_FOUND`（三者回應相同）；加自己 → CQ-5；刪除不在清單者 → CQ 或明定 404 |
| 4 | 重要 | 表頭 | 「對應 SD = SD-019」與 00-SD-PLAN §0 不符（PRD-019 歸 SD-SUPPLY）；相依「PRD-001 角色檔案」錯誤（PRD-001 §9.1 已指出保母基本資料屬 PRD-018）；未列 PRD-005（BR-14）、PRD-014（不通知清單）、PRD-000（註銷）；表頭不是現行範本欄位（歸屬 SD / 測試情境 / 相依 PRD / 引用基準） | 依 `_TEMPLATE.md` 改表頭：歸屬 SD = SD-SUPPLY；相依 PRD-018、PRD-005、PRD-014、PRD-000；引用 baseline §1.1、§1.2 |
| 5 | 重要 | 資料規則「數量限制」、例外處理 | 50 位上限已被 Approved PRD-005 BR-14 / CQ-6 引用，但本卡沒定義手動加入第 51 位的錯誤碼與文案；重複加入同一保母的行為（冪等 200 或 409）也沒寫；送單自動加入與手動加入同時發生的唯一性（同一飼主 × 保母最多一列）沒寫 | 補：已在清單 → 200 回既有項目、不新增；已達 50 → 422 `FAVORITE_LIMIT_REACHED`（payload `limit=50`）、文案「保母清單最多 50 位，請先移除」；判斷順序重複先於上限（比照 PRD-001 BR-21）；(owner, sitter) 唯一 |
| 6 | 重要 | 主流程 B.1 | 頁面位置「個人設定 > 我的最愛保母」與 BR §2.2 / frontend-spec §3 不符：飼主底部導覽有獨立的「保母 (Sitters)」分頁，名稱是「保母清單」（PRD-005 BR-14 也用「保母清單」） | 改為飼主底部導覽「保母」分頁（路由例 `/owner/sitters`，由 SD-SUPPLY / SD-FRONTEND-SPEC 定），統一用詞「保母清單」；testid 依 SD-FRONTEND-SPEC §4 `owner-sitters-*` |
| 7 | 重要 | 主流程 B.2「服務標籤」 | 卡片欄位與現況決定不一致：SD-SUPPLY 2026-12-10（使用者決定）已移除卡片標籤、註明「PRD-019 重審時再定」；frontend-spec §3 寫「頭像、評價、地區」，但系統沒有任何評價功能的 PRD；顯示名稱的退回規則（DN-1，HANDOFF 待辦 4）未定 | 列 CQ-3；顯示名稱依 DN-1（公開名稱優先、退回帳號名稱）並寫明 |
| 8 | 重要 | 例外處理「已註銷帳號」 | 「帳號已移除」沒有 testid、沒寫是否計入 50、是否仍可移除、是否在清單排序中保留；PRD-018 BR-9 註銷 → 404，卡片要由 404 推出此狀態 | 列 CQ-6；補 testid（例 `owner-sitters-card-{sitterId}-removed`）與可移除 |
| 9 | 重要 | AC-1~AC-5 | 結果不可觀察：「立即出現」「同步顯示」「正確消失」；沒有 HTTP 狀態、testid、文案；AC-4 只寫「訊息中心無紀錄」，沒寫怎麼觀察（保母通知數不變） | 重寫為 Given/When/Then：寫 201 / 200 / 404 / 422、`owner-sitters-card-{sitterId}`、狀態文案；AC-4 改「保母 S 的未讀通知數與通知列表筆數不變，保母端無任何可查得收藏者的端點」 |
| 10 | 重要 | 整卡 | 與 PRD-001（Approved）名詞邊界未寫：保母清單（收藏）≠ 熟客（`COMPLETED` 訂單）≠ 熟客名單（保母登錄）。不寫會有人把「收藏」當成免填問卷或白名單條件 | 範圍說明加一句：保母清單不影響問卷免填（baseline §3.5）、不影響門禁（PRD-001 BR-25）、不影響熟客判定（baseline §6） |
| 11 | 建議 | 主流程 B.2 | 清單排序、空狀態文案、是否分頁未寫（上限 50，可不分頁） | 補：不分頁一次回全部；依加入時間新到舊；空狀態 `owner-sitters-empty`「還沒有保母，輸入保母代碼或從預約頁加入」 |
| 12 | 建議 | 影響範圍 | 每次開清單要對最多 50 位保母各算一次 `bookability`（含門禁、KYC、訂閱即時查詢）；現行 `FavoriteSitterService` 過渡實作只看隱藏（SD-SUPPLY §8.4），不看門禁 / KYC / 鎖定，與 BR-19 不一致 | 本卡寫明「與預約頁同一判斷」即可，批次查詢做法留 SD-SUPPLY；SD 撰寫時注意 `GatekeeperQuery.evaluate` 沒有批次版 |
| 13 | 建議 | 背景與目的 | 「即時掌握保母服務狀態」：狀態只在開清單時計算，不推送 | 改為「開啟清單時顯示」 |

## 待使用者回答

| CQ | 問題 | 建議預設值 |
|----|------|-----------|
| CQ-1 | 手動加入的「代碼」是什麼？要不要保留 Email 搜尋？ | 代碼 = 保母預約連結中的 sitterId（可貼完整 `/booking/{sitterId}` 網址或只貼 id，前端解析）；**不提供 Email 搜尋**（防帳號列舉）。目標不存在、沒有 SITTER profile、已註銷三者回應相同 404「查無此保母，請確認代碼」；存在的保母不論 `bookability`（含隱藏、黑名單）都可加入，回應不因此不同 |
| CQ-2 | 訂單 `COMPLETED` 頁的「收藏此保母」按鈕要不要做？（無出處，且送單時已自動加入） | 不做，刪除 |
| CQ-3 | 卡片顯示哪些欄位？（標籤已於 2026-12-10 從卡片移除待本卡定；frontend-spec 提到的「評價」沒有對應功能） | 顯示名稱（DN-1）、頭像、狀態文案；不含標籤、評價、服務區域。各 `bookability` 值顯示的欄位相同（避免 `UNAVAILABLE` 成因被區分） |
| CQ-4 | 各 `bookability` 的卡片文案與可否點擊 | `BOOKABLE`「可預約」；`PAUSED`「暫停接受新預約」；`NOT_VERIFIED`「尚未完成實名認證」；`UNAVAILABLE`「不開放預約」；全部仍可點擊進入 `/booking/{sitterId}`（由預約頁顯示對應畫面） |
| CQ-5 | 飼主能否把自己帳號的 SITTER profile 加入清單？ | 不能：422 `FAVORITE_SELF_NOT_ALLOWED`（比照 baseline §1.1 不可預約自己） |
| CQ-6 | 清單中的保母註銷後怎麼呈現？ | 卡片保留、顯示「帳號已移除」、不可點擊、可移除、計入 50 位上限 |
| CQ-7 | 匿名訪客在預約頁按 ♥ | 導向 `/login?redirect=/booking/{sitterId}`；登入後不自動加入，需再按一次 |

---

# 審查：PRD-019（第 2 輪，2026-12-24）

結論：可核准

> 受審：`docs/sa/fr/PRD-019-favorite-sitters.md`（In Review，HEAD 13431f9）。2 子模組，AC 7 + 6 = 13；BR 16；CQ-1~11 皆已決（使用者 2026-12-24，視為出處，不重開）。
> 對照：baseline §1.1、§1.2、§2.1、§3.5、§3.7、§6；PRD-005（Approved）§4.1、§4.4 步驟 4.7、BR-6、BR-7、BR-14、EX-18；PRD-018（Approved）BR-9、BR-10、BR-18、BR-19；PRD-001（Approved）§3、BR-14、BR-25；PRD-014（Approved）§4.4；SD-ORDER §2.4.1 / §2.4.2 `SitterBookabilityQuery.evaluate`（第 369、399 行）；SD-SUPPLY §2.4.2、R-10、CQ-6（註銷時刪頭像物件）。
> 阻擋 0、重要 0、建議 5；新增 CQ 0。

## 第 1 輪問題處理狀態

| 第 1 輪 # | 嚴重度 | 狀態 | 依據 |
|----------|--------|------|------|
| 1 | 阻擋 | 已解決 | BR-5、BR-8、EX-11、AC-2.3（三成因 DOM / API 相同）、AC-2.4（與 E31 同值） |
| 2 | 阻擋 | 已解決 | BR-2（三管道）、§4.3 引用 PRD-005 BR-14、刪除 Email 搜尋與 `COMPLETED` 頁按鈕（G-3） |
| 3 | 阻擋 | 已解決 | §3 權限表、BR-4、BR-13、BR-15、EX-1~EX-7、AC-1.7 |
| 4~13 | 重要 / 建議 | 已解決 | 表頭改 SD-SUPPLY；BR-1 / BR-3 / BR-6（上限、冪等、判斷順序）；§4.4 底部導覽「保母」；BR-7 / BR-10；AC 改 Given/When/Then；BR-14 名詞邊界；BR-11；§9 效能；背景改「開啟清單時」 |

## 本輪檢查結果

- **單一可預約判斷**：BR-5 指定 SD-ORDER `SitterBookabilityQuery.evaluate(sitterId, viewerId)`，與 E31、SD-SUPPLY SP5 同一實作（SD-ORDER 第 399 行）；AC-2.4 驗同值。符合。
- **黑名單不揭露**：`UNAVAILABLE` 三成因回應與 DOM 相同（BR-5、AC-2.3）；加入回應不含 `bookability`（BR-4、AC-1.3 情境 2）。BR-7 讓隱藏保母的名稱 / 頭像可被取得 sitterId 者讀到，屬使用者 2026-12-24 已接受的取捨（CQ-8），且不區分 `UNAVAILABLE` 成因；PRD-018 BR-9 回寫已列 §9.2。符合。
- **Email 列舉**：無任何以 Email / 名稱查人的入口（BR-2）；404 三情境同 body（BR-4、AC-1.3）。符合。
- **權限 / 例外表**：OWNER / SITTER / ADMIN / 匿名全列；BOLA 不適用有說明（EX-4）；方案、樂觀鎖、外部服務皆有不適用理由（EX-14~16）。完整。
- **與 Approved 一致**：PRD-005 BR-14 上限 50 與冪等語意吻合（BR-1、BR-3、AC-1.5 情境 2）；`SELF` 與 baseline CQ-25 一致（BR-13）。

## 問題清單

| # | 嚴重度 | 位置 | 問題 | 建議修正 |
|---|--------|------|------|---------|
| 1 | 建議 | §4.1 第 47–49 行；§9 第 150 行 API | ♥ 的初始狀態（`aria-pressed`）資料來源未寫：E31 不回「是否已在清單」，§9 API 也沒有單筆查詢；另未寫「已加入狀態下再按 ♥」的行為（預約頁不提供移除） | 補一句：預約頁以列表 API（≤ 50 筆）或 E31 擴充欄位判斷初始狀態（由 SD-SUPPLY 定）；已加入狀態 ♥ 不可點擊（或點擊不送 request） |
| 2 | 建議 | BR-8 第 93 行 | 文案只定四值，未涵蓋 `SELF`。新資料不會出現（BR-13、PRD-005 O1 擋自我預約），但沿用的 `client_favorite_sitters` 舊資料可能有 owner = sitter 同帳號的列 | 寫明上線遷移刪除 owner 帳號 = sitter 帳號的列，或列表遇 `SELF` 時不回該筆 |
| 3 | 建議 | AC-2.2 第 139 行 | P 的 Given「被 ADMIN 停權**或**本月額度已滿」不是確定的測試資料 | 擇一（例：P 停權），或拆 P1（停權）、P2（額度已滿）兩張卡，結果皆「暫停接受新預約」 |
| 4 | 建議 | BR-15 第 100 行 | 移除時 `sitterId` 非 UUID 的回應未寫（加入有 BR-6 的 400，移除只寫「不存在 → 204」） | 補：非 UUID → 400 `VALIDATION_FAILED`（`field=sitterId`），與 BR-6 一致 |
| 5 | 建議 | AC-1.5、AC-1.7 | 各含 3~4 個情境，仍可測但 TS 對應時需拆步驟 | 不需改 PRD；TS-019 撰寫時每個情境一列步驟 |

## 待使用者回答

無。
