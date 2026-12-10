import axiosClient from './axiosClient';
import { postIdempotent, sendWithBusyRetry } from './idempotency';

/**
 * 保母實名認證（SD-TRUST §6.2 K1–K9）。回應為 SD-GLOBAL-SPEC §2.6 格式（無 `{ code, data }` 包裝），
 * 值為 null 的欄位不輸出（以可選欄位表示）。錯誤一律經 `getApiError(e)` 讀 `code` / `payload`。
 * 舊端點（`/sitter/kyc`、`/sitter/kyc/status`、`/sitter/kyc/open`、`/sitter/kyc/media/*`、`/admin/kyc/{recordId}`、
 * `/admin/kyc/{id}/review`、`/admin/sitters/{id}/suspend|unsuspend`）已刪除（§6.2）。
 */
export type KycStatus = 'UNVERIFIED' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED';
export type KycRecordStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface KycFileLink {
  /** V4 簽名網址（300 秒） */
  url: string;
  /** `image/jpeg` / `image/png`；遷移前舊資料（格式未知）為 `application/octet-stream`（改顯示下載連結） */
  contentType: string;
}

export interface KycLatestRecord {
  recordId: string;
  status: KycRecordStatus;
  submittedAt: string;
  /** 只在紀錄 `REJECTED` 時輸出 */
  rejectReason?: string;
  /** 實體檔已刪除時不輸出 */
  files?: { idCardFront: KycFileLink; selfie: KycFileLink };
  filesUrlExpiresAt?: string;
  /** K4 才有 */
  reviewedAt?: string;
  reviewedByUserId?: string;
}

/** K2 `GET /api/sitter/kyc/me` */
export interface SitterKycMe {
  kycStatus: KycStatus;
  /** 只在 `SUSPENDED` 輸出 */
  suspendReason?: string;
  /** 從未提交時不輸出 */
  latestRecord?: KycLatestRecord;
}

/** K9 `GET /api/sitter/kyc/summary`（橫幅用，不含網址） */
export interface SitterKycSummary {
  kycStatus: KycStatus;
  rejectReason?: string;
  suspendReason?: string;
}

/** K1 201 */
export interface KycSubmitResult {
  recordId: string;
  kycStatus: KycStatus;
  submittedAt: string;
}

/** K3 每列 */
export interface PendingKycItem {
  recordId: string;
  sitterId: string;
  email: string;
  fullName: string;
  submittedAt: string;
}

export interface KycPage<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
}

/** K4 `GET /api/admin/kyc/sitters/{sitterId}` */
export interface AdminKycSitterDetail {
  sitterId: string;
  email: string;
  fullName: string;
  kycStatus: KycStatus;
  suspendReason?: string;
  suspendedAt?: string;
  latestRecord?: KycLatestRecord;
}

/** K5–K8 200 */
export interface KycTransitionResult {
  sitterId: string;
  recordId?: string;
  kycStatus: KycStatus;
}

/** K1：multipart `idCardFront`、`selfie`（已依 SD-FRONTEND-SPEC §2.7 重新編碼）＋ `Idempotency-Key` */
export const submitKyc = (
  idCardFront: File,
  selfie: File,
  idempotencyKey: string
): Promise<KycSubmitResult> => {
  const formData = new FormData();
  formData.append('idCardFront', idCardFront);
  formData.append('selfie', selfie);
  return postIdempotent<KycSubmitResult>('/sitter/kyc/submissions', idempotencyKey, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
};

/** K2 */
export const getSitterKycMe = async (): Promise<SitterKycMe> =>
  (await axiosClient.get<SitterKycMe>('/sitter/kyc/me')).data;

/** K9 */
export const getSitterKycSummary = async (): Promise<SitterKycSummary> =>
  (await axiosClient.get<SitterKycSummary>('/sitter/kyc/summary')).data;

/** K3 */
export const getPendingKycList = async (page = 0, size = 20): Promise<KycPage<PendingKycItem>> =>
  (
    await axiosClient.get<KycPage<PendingKycItem>>('/admin/kyc/pending', {
      params: { page, size }
    })
  ).data;

/** K4 */
export const getAdminKycSitter = async (sitterId: string): Promise<AdminKycSitterDetail> =>
  (
    await axiosClient.get<AdminKycSitterDetail>(
      `/admin/kyc/sitters/${encodeURIComponent(sitterId)}`
    )
  ).data;

/** K5（無 body、不收 Idempotency-Key；ORDER_BUSY 自動重試一次） */
export const approveKycRecord = (recordId: string): Promise<KycTransitionResult> =>
  sendWithBusyRetry<KycTransitionResult>(
    'post',
    `/admin/kyc/records/${encodeURIComponent(recordId)}/approve`
  );

/** K6 */
export const rejectKycRecord = (
  recordId: string,
  rejectReason: string
): Promise<KycTransitionResult> =>
  sendWithBusyRetry<KycTransitionResult>(
    'post',
    `/admin/kyc/records/${encodeURIComponent(recordId)}/reject`,
    { rejectReason }
  );

/** K7 */
export const suspendSitter = (
  sitterId: string,
  suspendReason: string
): Promise<KycTransitionResult> =>
  sendWithBusyRetry<KycTransitionResult>(
    'post',
    `/admin/kyc/sitters/${encodeURIComponent(sitterId)}/suspend`,
    { suspendReason }
  );

/** K8（欄位名 `unsuspendReason`，PRD-017 BR-6） */
export const unsuspendSitter = (
  sitterId: string,
  unsuspendReason: string
): Promise<KycTransitionResult> =>
  sendWithBusyRetry<KycTransitionResult>(
    'post',
    `/admin/kyc/sitters/${encodeURIComponent(sitterId)}/unsuspend`,
    { unsuspendReason }
  );

/*
 * 信用分數（PRD-020 Draft，SD-TRUST §8.5 M12 原樣保留的舊端點與舊包裝格式）
 */
export interface SitterTrustScoreDto {
  sitterId: string;
  fullName: string;
  email: string;
  trustScore: number;
  highRisk: boolean;
  kycStatus: string;
}

export const listSitterTrustScores = async (): Promise<SitterTrustScoreDto[]> => {
  const response = await axiosClient.get('/admin/sitters/trust-scores');
  return response.data.data;
};

export const adjustTrustScore = async (
  sitterId: string,
  delta: number,
  reason: string,
  idempotencyKey: string
): Promise<void> => {
  await axiosClient.post(
    `/admin/sitters/${sitterId}/trust-score/adjust`,
    { delta, reason },
    {
      headers: {
        'Idempotency-Key': idempotencyKey
      }
    }
  );
};
