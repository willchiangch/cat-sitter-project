import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import { apiStep, step, truncateUtf8, ATTACH_NAME_MAX_BYTES } from './support/evidence';

/**
 * e2e-cycle 20270101-0929 F1/F2：record() 以全文 label 呼叫 info.attach，Playwright 的 attachments/ 副本檔名
 * = sanitizeForFilePath(name) + '-' + sha1(40) + ext，不截斷；中文 label 超過約 206 bytes 就 ENAMETOOLONG，
 * 該步驟證據沒進 manifest、後續步驟全部沒跑。現在 attach 名稱以 UTF-8 bytes 截到 200，manifest label 維持全文。
 */
interface ManifestLine {
  idx: string;
  kind: string;
  label: string;
  file: string;
}

function manifest(): ManifestLine[] {
  const file = path.join(test.info().outputPath('evidence'), 'manifest.jsonl');
  return fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as ManifestLine);
}

// 100 個中文字 = 300 bytes，加上 idx、-回傳值、FAIL- 一定超過 255（修正前 AR-24 回傳值 260、AR-26 291 bytes）
const LONG_LABEL = 'AR-99 超長中文標籤' + '調'.repeat(100 - 'AR-99 超長中文標籤'.length);

test.describe('evidence.ts attach 名稱 UTF-8 bytes 截斷（20270101-0929 F1/F2）', () => {
  test('truncateUtf8：未超過原樣回傳；超過截到 ≤ max bytes、結尾 …、不切壞 surrogate pair', () => {
    expect(truncateUtf8('短標籤', 200)).toBe('短標籤');
    const cut = truncateUtf8(LONG_LABEL, ATTACH_NAME_MAX_BYTES);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(ATTACH_NAME_MAX_BYTES);
    expect(cut.endsWith('…')).toBe(true);
    expect(LONG_LABEL.startsWith(cut.slice(0, -1))).toBe(true);
    // 🐱 是 surrogate pair（4 bytes）：10 bytes 上限扣 '…' 剩 7 → 只放得下 1 隻，不會留下半個 code unit
    expect(truncateUtf8('🐱🐱🐱', 10)).toBe('🐱…');
  });

  test('300 bytes 中文 label 的 apiStep / step(含回傳值) / FAIL 截圖：attachments/ 檔名 ≤ 255 bytes、manifest label 全文', async ({
    page
  }) => {
    await page.setContent('<main><p data-testid="probe">量測目標</p></main>');

    const api = await apiStep(LONG_LABEL, async () => ({ diff: 500 }));
    expect(api.diff).toBe(500);

    const measured = await step(LONG_LABEL, page, async () => {
      await expect(page.getByTestId('probe')).toHaveText('量測目標');
      return { endedReason: 'ADMIN_MEDIATED' };
    });
    expect(measured.endedReason).toBe('ADMIN_MEDIATED');

    // 失敗路徑：原錯誤照常丟出，FAIL 截圖也要落地（過去 ENAMETOOLONG 會被 .catch 靜默吞掉）
    await expect(
      step(LONG_LABEL, page, async () => {
        throw new Error('預期的步驟失敗');
      })
    ).rejects.toThrow('預期的步驟失敗');

    expect(manifest().map((l) => [l.kind, l.label])).toEqual([
      ['api', LONG_LABEL],
      ['screenshot', LONG_LABEL],
      ['data', `${LONG_LABEL}-回傳值`],
      ['screenshot', `FAIL-${LONG_LABEL}`]
    ]);

    const attached = test.info().attachments.filter((a) => a.path?.includes('attachments'));
    expect(attached).toHaveLength(4);
    for (const a of attached) {
      const base = path.basename(a.path!);
      expect(Buffer.byteLength(base), base).toBeLessThanOrEqual(255);
      expect(fs.existsSync(a.path!)).toBe(true);
      expect(Buffer.byteLength(a.name)).toBeLessThanOrEqual(ATTACH_NAME_MAX_BYTES);
    }
  });
});
