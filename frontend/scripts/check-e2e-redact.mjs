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
  // FAIL json / results.json：整段 call log 被 JSON.stringify 成一行（換行變成跳脫的 \n）
  ['call log 序列化成 JSON 字串', JSON.stringify({ error: { message: callLog } })],
  [
    'call log 兩層 JSON 跳脫',
    JSON.stringify({ e: JSON.stringify({ error: { message: callLog } }) })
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

// 非敏感內容不能被誤遮（反例：業務文字裡出現標頭名稱，但不是 call log 標頭行、也不是 JSON 標頭鍵）
const benignCases = [
  [
    'call log 其他標頭與說明文字',
    '  -   content-type: application/json\nJ3-E6 owner token、不帶 X-Internal-Secret 呼叫 C7'
  ],
  [
    '通知內文含「Cookie:」',
    '通知內文：請勿在訊息中貼上 Cookie: session 或 Authorization: Bearer 等資訊'
  ],
  ['行首的「Cookie:」說明', 'Cookie: 本站只用於登入狀態\nauthorization=由後端簽發'],
  ['一般文字的 key=value', '說明 cookie=已停用、authorization=none'],
  [
    'JSON 業務欄位值含「Cookie:」',
    JSON.stringify({ title: '安全提醒', content: 'Cookie: 已過期，Authorization: 請重新登入' })
  ],
  [
    '序列化 JSON 內的業務文字',
    JSON.stringify({ error: { message: 'expected "通知 Cookie: x" to equal "y"\n  - 第 2 行' } })
  ]
];
for (const [name, text] of benignCases) {
  const out = redactSecrets(text);
  if (out !== text) {
    failed++;
    console.error(`FAIL 非敏感內容被誤遮（${name}）：\n${out}`);
  } else console.log(`ok  非敏感內容保留：${name}`);
}

// call log 標頭行之後的非敏感標頭不能被一起吃掉（遮蔽只到該行結尾）
const tailKept = redactSecrets(JSON.stringify({ error: { message: callLog } }));
if (!tailKept.includes('content-type: application/json')) {
  failed++;
  console.error(`FAIL 敏感標頭後面的 call log 行被一起遮掉：\n${tailKept}`);
} else console.log('ok  敏感標頭後的 call log 行保留');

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
