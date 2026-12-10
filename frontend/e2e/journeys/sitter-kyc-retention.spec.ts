import { test, expect, type APIRequestContext } from '@playwright/test';
import { apiStep } from '../support/evidence';
import {
  type KycInspection,
  type TestAccount,
  auditsOf,
  closeTestAccount,
  expectApiError,
  fetchSignedUrl,
  inspectKyc,
  kycApi,
  kycApprove,
  kycReject,
  kycSubmit,
  newRunId,
  provisionAndLogin,
  redactUrl,
  runKycCron,
  serverNowMs,
  shiftKycRecordTime,
  sitterSetup,
  unwrap
} from './helpers';

/**
 * TS-017（Approved 2026-12-10）§2.4：證件保存與刪除。打真後端（CI = 正式站），帳號 `@e2e-journey.test`。
 * KC1 / KC2 一律帶 `?sitterId=`（只處理該測試保母）；時間以 KT2 平移紀錄，不依執行機時鐘。
 */

const DAY_MS = 86_400_000;
const hasValue = (v: unknown) => v !== undefined && v !== null;

async function provisionSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  name: string
) {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['SITTER'],
    displayName: name,
    runId
  });
  await sitterSetup(request, {
    userId: account.userId,
    tier: 'FREE',
    subscriptionExpiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString()
  });
  return account;
}

/** KT2：把 R 的 supersededAt 平移到「supersededAt + 30 天 = 伺服器現在 + offsetMinutes」 */
async function shiftSupersededTo(
  request: APIRequestContext,
  sitter: TestAccount,
  recordId: string,
  offsetMinutes: number
) {
  const kt1 = await inspectKyc(request, sitter.userId);
  const rec = kt1.records.find((r) => r.recordId === recordId)!;
  expect(hasValue(rec.supersededAt), 'R 已被取代').toBe(true);
  const now = await serverNowMs(request, sitter.userId);
  const target = now.ms + offsetMinutes * 60_000 - 30 * DAY_MS;
  const minutes = Math.round((target - Date.parse(rec.supersededAt!)) / 60_000);
  const res = await shiftKycRecordTime(request, recordId, { target: 'SUPERSEDED_AT', minutes });
  expect(res.status).toBe(204);
  const after = (await inspectKyc(request, sitter.userId)).records.find(
    (r) => r.recordId === recordId
  )!;
  return {
    serverTime: now.serverTime,
    minutes,
    supersededAtBefore: rec.supersededAt,
    supersededAtAfter: after.supersededAt,
    expiresAt: new Date(Date.parse(after.supersededAt!) + 30 * DAY_MS).toISOString()
  };
}

const keysOf = (i: KycInspection, recordId: string) => {
  const r = i.records.find((x) => x.recordId === recordId)!;
  return [r.objectKeys.idCardFront, r.objectKeys.selfie];
};

test.describe('TS-017 §2.4 證件保存與刪除', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('KY-50 ~ KY-52 被取代紀錄滿 30 天才刪實體檔、排程可重跑', async ({ request }) => {
    const runId = newRunId();
    const ctx = await apiStep(
      'KY-50 前置：S-ret SUBMIT 得 R1 → REJECT「重拍」→ SUBMIT 得 R2（R1 被取代）',
      async () => {
        const sRet = await provisionSitter(request, runId, 's-ret', '保存期限保母');
        const admin = await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '審核員',
          runId
        });
        const r1 = await kycSubmit(request, sRet);
        await kycReject(request, admin, sRet.userId, '重拍');
        const r2 = await kycSubmit(request, sRet);
        const kt1 = await inspectKyc(request, sRet.userId);
        return {
          sRet,
          admin,
          r1: r1.recordId,
          r2: r2.recordId,
          storageObjects: kt1.storageObjects
        };
      }
    );
    const { sRet, admin, r1, r2 } = ctx;

    await apiStep(
      'KY-50 KT2 平移 R1 使到期 = 伺服器現在 + 10 分；KC1 → processed=0、檔案與標記不動',
      async () => {
        const shift = await shiftSupersededTo(request, sRet, r1, 10);
        const kc1 = unwrap(await runKycCron(request, 'KC1', sRet.userId), 'KC1');
        expect(kc1.processed).toBe(0);
        const kt1 = await inspectKyc(request, sRet.userId);
        const rec1 = kt1.records.find((r) => r.recordId === r1)!;
        expect(hasValue(rec1.filesDeletedAt), 'R1 filesDeletedAt 不存在').toBe(false);
        expect([...kt1.storageObjects].sort()).toEqual(
          [...keysOf(kt1, r1), ...keysOf(kt1, r2)].sort()
        );
        expect(kt1.storageObjects).toHaveLength(4);
        expect(auditsOf(kt1, 'KYC_FILES_DELETED')).toHaveLength(0);
        return { shift, kc1, storageObjects: kt1.storageObjects };
      }
    );

    const deleted = await apiStep(
      'KY-51 KT2 平移 R1 使到期 = 伺服器現在 − 1 分；KC1 → processed=1；R1 檔案刪除、紀錄與原因保留、稽核 SYSTEM',
      async () => {
        const before = await inspectKyc(request, sRet.userId);
        const shift = await shiftSupersededTo(request, sRet, r1, -1);
        const kc1 = unwrap(await runKycCron(request, 'KC1', sRet.userId), 'KC1');
        expect(kc1.processed).toBe(1);
        expect(kc1.failed).toBe(0);
        const kt1 = await inspectKyc(request, sRet.userId);
        const r1Keys = keysOf(kt1, r1);
        const r2Keys = keysOf(kt1, r2);
        for (const k of r1Keys) expect(kt1.storageObjects, `R1 物件 ${k} 已刪`).not.toContain(k);
        for (const k of r2Keys) expect(kt1.storageObjects, `R2 物件 ${k} 仍在`).toContain(k);
        const rec1 = kt1.records.find((r) => r.recordId === r1)!;
        expect(hasValue(rec1.filesDeletedAt), 'R1 filesDeletedAt 有值').toBe(true);
        expect(rec1).toMatchObject({ status: 'REJECTED', rejectReason: '重拍' });
        expect(kt1.audits).toHaveLength(before.audits.length + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_FILES_DELETED',
          operator: 'SYSTEM',
          recordId: r1,
          deletionCause: 'SUPERSEDED_EXPIRED'
        });
        const k4 = unwrap(await kycApi.sitter(request, admin, sRet.userId), 'K4');
        expect(k4.latestRecord?.recordId).toBe(r2);
        const gets = [];
        for (const part of ['idCardFront', 'selfie'] as const) {
          const url = k4.latestRecord!.files![part].url;
          const got = await fetchSignedUrl(request, url);
          expect(got.status).toBe(200);
          gets.push({ part, url: redactUrl(url), status: got.status });
        }
        return {
          shift,
          kc1,
          filesDeletedAt: rec1.filesDeletedAt,
          audit: kt1.audits.at(-1),
          k4Gets: gets
        };
      }
    );

    await apiStep(
      'KY-52 再跑一次 KC1 → processed=0；刪除稽核仍 1 筆、R1 filesDeletedAt 不變',
      async () => {
        const kc1 = unwrap(await runKycCron(request, 'KC1', sRet.userId), 'KC1');
        expect(kc1.processed).toBe(0);
        const kt1 = await inspectKyc(request, sRet.userId);
        expect(auditsOf(kt1, 'KYC_FILES_DELETED')).toHaveLength(1);
        expect(kt1.records.find((r) => r.recordId === r1)?.filesDeletedAt).toBe(
          deleted.filesDeletedAt
        );
        return { kc1 };
      }
    );
  });

  test('KY-55 帳號註銷後刪除全部證件實體檔（ACCOUNT_CLOSED），對照組不受影響', async ({
    request
  }) => {
    const runId = newRunId();
    const ctx = await apiStep(
      'KY-55 前置：S-cl SUBMIT R1 → REJECT → SUBMIT R2 → APPROVE；S-keep SUBMIT → APPROVE',
      async () => {
        const admin = await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '審核員',
          runId
        });
        const sCl = await provisionSitter(request, runId, 's-cl', '註銷保母');
        const sKeep = await provisionSitter(request, runId, 's-keep', '對照保母');
        const r1 = await kycSubmit(request, sCl);
        await kycReject(request, admin, sCl.userId, '重拍');
        const r2 = await kycSubmit(request, sCl);
        await kycApprove(request, admin, sCl.userId);
        await kycSubmit(request, sKeep);
        await kycApprove(request, admin, sKeep.userId);
        const kt1 = await inspectKyc(request, sCl.userId);
        return {
          admin,
          sCl,
          sKeep,
          r1: r1.recordId,
          r2: r2.recordId,
          auditsBefore: kt1.audits.length,
          storageObjects: kt1.storageObjects
        };
      }
    );
    const { admin, sCl, sKeep, r1, r2 } = ctx;

    await apiStep(
      'KY-55 KT3 註銷 S-cl；KC1 S-cl → processed=2；檔案全刪、紀錄與原因保留、稽核 ACCOUNT_CLOSED ×2；K4 → 404',
      async () => {
        const close = await closeTestAccount(request, sCl.userId);
        expect(close.status).toBe(204);
        const kc1 = unwrap(await runKycCron(request, 'KC1', sCl.userId), 'KC1');
        expect(kc1.processed).toBe(2);
        const kt1 = await inspectKyc(request, sCl.userId);
        expect(hasValue(kt1.accountClosedAt), 'accountClosedAt 有值').toBe(true);
        expect(kt1.storageObjects).toEqual([]);
        const rec1 = kt1.records.find((r) => r.recordId === r1)!;
        const rec2 = kt1.records.find((r) => r.recordId === r2)!;
        expect(hasValue(rec1.filesDeletedAt)).toBe(true);
        expect(hasValue(rec2.filesDeletedAt)).toBe(true);
        expect(rec1).toMatchObject({ status: 'REJECTED', rejectReason: '重拍' });
        expect(rec2.status).toBe('APPROVED');
        const deletions = auditsOf(kt1, 'KYC_FILES_DELETED');
        expect(kt1.audits).toHaveLength(ctx.auditsBefore + 2);
        expect(deletions).toHaveLength(2);
        for (const a of deletions)
          expect(a).toMatchObject({ operator: 'SYSTEM', deletionCause: 'ACCOUNT_CLOSED' });
        expect(deletions.map((a) => a.recordId).sort()).toEqual([r1, r2].sort());
        const k4 = await kycApi.sitter(request, admin, sCl.userId);
        expectApiError(k4, 404, 'NOT_FOUND');
        return {
          close: close.status,
          kc1,
          accountClosedAt: kt1.accountClosedAt,
          records: kt1.records,
          deletions,
          k4: { status: k4.status, code: k4.error?.code }
        };
      }
    );

    await apiStep('KY-55 對照組 S-keep：KC1 → processed=0、物件仍 2 個', async () => {
      const kc1 = unwrap(await runKycCron(request, 'KC1', sKeep.userId), 'KC1');
      expect(kc1.processed).toBe(0);
      const kt1 = await inspectKyc(request, sKeep.userId);
      expect(kt1.storageObjects).toHaveLength(2);
      return { kc1, storageObjects: kt1.storageObjects };
    });
  });
});
