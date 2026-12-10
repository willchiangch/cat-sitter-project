import { useQuery } from '@tanstack/react-query';
import {
  getAdminKycSitter,
  getPendingKycList,
  getSitterKycMe,
  getSitterKycSummary
} from '../api/kycApi';

/**
 * 保母認證查詢（SD-TRUST §9）。AppHeader 橫幅讀 K9（不簽網址），`/sitter/kyc` 讀 K2；
 * 送出成功、409 `KYC_STATE_CONFLICT` 後兩者一起失效重抓（`KYC_QUERY_ROOT`）。
 */
export const KYC_QUERY_ROOT = ['kyc'] as const;
export const KYC_SUMMARY_QUERY_KEY = ['kyc', 'summary'] as const;
export const KYC_ME_QUERY_KEY = ['kyc', 'me'] as const;

export const useSitterKycSummaryQuery = (enabled: boolean) =>
  useQuery({
    queryKey: KYC_SUMMARY_QUERY_KEY,
    queryFn: getSitterKycSummary,
    enabled,
    staleTime: 0,
    retry: false
  });

export const useSitterKycMeQuery = () =>
  useQuery({
    queryKey: KYC_ME_QUERY_KEY,
    queryFn: getSitterKycMe,
    staleTime: 0,
    gcTime: 0,
    retry: false
  });

export const usePendingKycQuery = (page: number, size = 20) =>
  useQuery({
    queryKey: ['admin-kyc', 'pending', page, size],
    queryFn: () => getPendingKycList(page, size),
    staleTime: 0,
    retry: false
  });

export const adminKycSitterQueryKey = (sitterId: string) => ['admin-kyc', 'sitter', sitterId];

export const useAdminKycSitterQuery = (sitterId: string) =>
  useQuery({
    queryKey: adminKycSitterQueryKey(sitterId),
    queryFn: () => getAdminKycSitter(sitterId),
    enabled: !!sitterId,
    staleTime: 0,
    gcTime: 0,
    retry: false
  });
