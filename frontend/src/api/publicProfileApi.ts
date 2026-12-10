import axiosClient from './axiosClient';
import { sendWithBusyRetry } from './idempotency';
import type { Bookability } from './orderApi';

/**
 * 保母公開檔案與敏感詞（SD-SUPPLY §6.2 SP1–SP6、SK1–SK3）。回應為 SD-GLOBAL-SPEC §2.6 格式，
 * 值為 null 的欄位不輸出。舊 `GET /api/sitter/profile/{sitterId}`（`gated` / `isOpen` / `isVisible` / `version`）已刪除，
 * 由 SP5 `GET /api/sitters/{sitterId}/profile` 取代。
 */
export interface ServiceArea {
  city: string;
  district: string;
}

export type ProfileVisibility = 'PUBLIC' | 'HIDDEN';

/** SP1（SP2 / SP3 / SP4 成功回應相同）；無列時只有 `sitterId`、`visibility=HIDDEN`、空陣列 */
export interface SelfProfileView {
  sitterId: string;
  visibility: ProfileVisibility;
  displayName?: string;
  avatarUrl?: string;
  bio?: string;
  tags: string[];
  serviceAreas: ServiceArea[];
}

/** SP2 body：四鍵整筆覆寫（不含 `sitterId`、`version`、`visibility`、`avatarUrl`） */
export interface SaveProfileRequest {
  displayName: string;
  bio: string | null;
  tags: string[];
  serviceAreas: ServiceArea[];
}

/**
 * SP5：`SELF` / `PAUSED` / `BOOKABLE` 回完整檔案；`NOT_VERIFIED` / `UNAVAILABLE` 只有 `sitterId`、`bookability`。
 */
export interface PublicSitterProfile {
  sitterId: string;
  bookability: Bookability;
  displayName?: string;
  avatarUrl?: string;
  bio?: string;
  tags?: string[];
  serviceAreas?: ServiceArea[];
}

/** SP6 */
export interface ServiceAreaCatalog {
  version: string;
  cities: { city: string; districts: string[] }[];
}

export interface ForbiddenKeyword {
  keywordId: string;
  keyword: string;
  createdAt: string;
}

export interface ForbiddenKeywordPage {
  content: ForbiddenKeyword[];
  page: number;
  size: number;
  totalElements: number;
}

/** SP1 */
export const getSelfProfile = async (): Promise<SelfProfileView> =>
  (await axiosClient.get<SelfProfileView>('/sitter/profile')).data;

/** SP2（ORDER_BUSY 依 Retry-After 自動重試一次，整筆覆寫重試安全，SD-SUPPLY §9.2） */
export const saveSelfProfile = (body: SaveProfileRequest): Promise<SelfProfileView> =>
  sendWithBusyRetry<SelfProfileView>('put', '/sitter/profile', body);

/** SP3：part `file`（呼叫端已依 SD-SUPPLY §9.2 重新編碼為 JPEG） */
export const uploadAvatar = async (file: File): Promise<SelfProfileView> => {
  const formData = new FormData();
  formData.append('file', file);
  return (
    await axiosClient.post<SelfProfileView>('/sitter/profile/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  ).data;
};

/** SP4 */
export const setProfileVisibility = (visibility: ProfileVisibility): Promise<SelfProfileView> =>
  sendWithBusyRetry<SelfProfileView>('put', '/sitter/profile/visibility', { visibility });

/** SP5（匿名可讀） */
export const getPublicSitterProfile = async (sitterId: string): Promise<PublicSitterProfile> =>
  (await axiosClient.get<PublicSitterProfile>(`/sitters/${encodeURIComponent(sitterId)}/profile`))
    .data;

/** SP6 */
export const getServiceAreas = async (): Promise<ServiceAreaCatalog> =>
  (await axiosClient.get<ServiceAreaCatalog>('/service-areas')).data;

/** SK1 */
export const getForbiddenKeywords = async (
  q: string,
  page = 0,
  size = 20
): Promise<ForbiddenKeywordPage> =>
  (
    await axiosClient.get<ForbiddenKeywordPage>('/admin/forbidden-keywords', {
      params: { ...(q ? { q } : {}), page, size }
    })
  ).data;

/** SK2（201） */
export const addForbiddenKeyword = async (keyword: string): Promise<ForbiddenKeyword> =>
  (await axiosClient.post<ForbiddenKeyword>('/admin/forbidden-keywords', { keyword })).data;

/** SK3（204） */
export const deleteForbiddenKeyword = async (keywordId: string): Promise<void> => {
  await axiosClient.delete(`/admin/forbidden-keywords/${encodeURIComponent(keywordId)}`);
};
