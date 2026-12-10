import { useQuery } from '@tanstack/react-query';
import {
  getForbiddenKeywords,
  getPublicSitterProfile,
  getSelfProfile,
  getServiceAreas
} from '../api/publicProfileApi';

/** SP5 查詢鍵：預約頁送出遇 403 `SUBSCRIPTION_LOCKED` 時與 E31 一起失效重抓（SD-ORDER §9.2） */
export const publicSitterProfileQueryKey = (sitterId: string) => [
  'sitter-public-profile',
  sitterId
];

export const usePublicSitterProfileQuery = (sitterId: string) =>
  useQuery({
    queryKey: publicSitterProfileQueryKey(sitterId),
    queryFn: () => getPublicSitterProfile(sitterId),
    enabled: !!sitterId,
    staleTime: 0,
    retry: false
  });

export const SELF_PROFILE_QUERY_KEY = ['sitter-self-profile'] as const;

export const useSelfProfileQuery = () =>
  useQuery({
    queryKey: SELF_PROFILE_QUERY_KEY,
    queryFn: getSelfProfile,
    staleTime: 0,
    gcTime: 0,
    retry: false
  });

/** SP6：靜態清單，同一工作階段快取 */
export const useServiceAreasQuery = () =>
  useQuery({
    queryKey: ['service-areas'],
    queryFn: getServiceAreas,
    staleTime: Infinity,
    retry: false
  });

export const useForbiddenKeywordsQuery = (q: string, page: number, size = 20) =>
  useQuery({
    queryKey: ['forbidden-keywords', q, page, size],
    queryFn: () => getForbiddenKeywords(q, page, size),
    staleTime: 0,
    retry: false
  });
