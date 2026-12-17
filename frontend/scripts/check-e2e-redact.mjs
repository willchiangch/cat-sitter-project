// e2e/support/redact.ts 自檢（npm run e2e:lint 的一部分）：Playwright call log 與 JSON 形式的敏感標頭都必須遮成 ***。
// 以 node 原生 type stripping 直接載入 .ts（Node ≥ 22.18 / 23.6），不依賴 Playwright。
import assert from 'node:assert/strict';

// 假值，不是任何真實 secret
const FAKE_SECRET = 'fake-internal-secret-for-selftest-0123456789';
process.env.INTERNAL_CRON_SECRET = FAKE_SECRET;
// 標頭名稱規則要能獨立運作：call log / JSON 案例用一個「不在環境變數裡」的值
const HEADER_ONLY_SECRET = 'header-only-fake-secret-9876543210';
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiT1dORVIifQ.c2lnbmF0dXJl';

const { redactSecrets, redactError, withRedactedErrors } = await import('../e2e/support/redact.ts');

const callLog = [
  'apiRequestContext.fetch: Timeout 30000ms exceeded.',
  'Call log:',
  '  - → POST https://example.test/api/internal/test-data/notifications',
  '  -   user-agent: Playwright/1.65.2',
  `  -   X-Internal-Secret: ${HEADER_ONLY_SECRET}`,
  `  -   authorization: Bearer ${FAKE_JWT}`,
  '  -   cookie: session=abc; other=def',
  '  -   content-type: application/json'
].join('\n');

const cases = [
  ['call log', callLog],
  [
    'JSON',
    JSON.stringify({
      headers: { 'X-Internal-Secret': HEADER_ONLY_SECRET, Authorization: `Bearer ${FAKE_JWT}` }
    })
  ],
  [
    '巢狀跳脫 JSON',
    JSON.stringify({
      error: { message: JSON.stringify({ 'x-internal-secret': HEADER_ONLY_SECRET }) }
    })
  ],
  ['只有值（不帶標頭名稱）', `secret 被印出：${FAKE_SECRET}`]
];

let failed = 0;
for (const [name, input] of cases) {
  const out = redactSecrets(input);
  try {
    assert.ok(!out.includes(FAKE_SECRET), 'INTERNAL_CRON_SECRET 值仍在');
    assert.ok(!out.includes(HEADER_ONLY_SECRET), 'X-Internal-Secret 標頭值仍在');
    assert.ok(!out.includes(FAKE_JWT), 'Authorization JWT 仍在');
    assert.ok(!out.includes('session=abc'), 'Cookie 值仍在');
    console.log(`ok  ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e.message}\n${out}`);
  }
}

// 非敏感內容不能被誤遮
const benign =
  '  -   content-type: application/json\nJ3-E6 owner token、不帶 X-Internal-Secret 呼叫 C7';
if (redactSecrets(benign) !== benign) {
  failed++;
  console.error(`FAIL 非敏感內容被誤遮：\n${redactSecrets(benign)}`);
} else console.log('ok  非敏感內容保留');

// redactError 就地改寫 message / stack；withRedactedErrors 丟出的錯誤已遮蔽
const err = redactError(new Error(callLog));
const thrown = await withRedactedErrors(async () => {
  throw new Error(callLog);
}).catch((e) => e);
for (const [name, e] of [
  ['redactError', err],
  ['withRedactedErrors', thrown]
]) {
  if (`${e.message}\n${e.stack}`.includes(HEADER_ONLY_SECRET)) {
    failed++;
    console.error(`FAIL ${name}: message/stack 仍含 secret`);
  } else console.log(`ok  ${name}`);
}

if (failed) {
  console.error(`\n${failed} 項遮蔽自檢失敗`);
  process.exit(1);
}
console.log('e2e redact 自檢通過');
