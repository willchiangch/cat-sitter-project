/**
 * E2E 證據 / 錯誤訊息的敏感標頭遮蔽（e2e-cycle 20261217 安全警示）。
 *
 * Playwright APIRequestContext 逾時或失敗時，錯誤訊息的 call log 會逐行列出送出的標頭
 * （`  - X-Internal-Secret: <值>`、`  - Authorization: Bearer <JWT>`），一路寫進 results.json、
 * HTML report、error-context.md 與 evidence 的 FAIL json。這裡把這些值遮成 `***`：
 * 1. 依標頭名稱遮，只認兩種格式，大小寫不拘：
 *    - Playwright call log 的標頭行：行首 `  -   Name: value`（行首也包含 JSON 字串裡跳脫的 `\n`，
 *      FAIL json / results.json 會把整段 call log 序列化成一行）
 *    - JSON 標頭鍵：`"Name": "value"`（含跳脫引號的巢狀字串）
 *    一般文字裡的「Cookie: …」「authorization=…」（例如通知內文）不遮，避免誤遮業務文字
 *    （acceptance 20261217-round2 O5）
 * 2. 依值遮：環境變數 INTERNAL_CRON_SECRET 的實際值出現在任何地方都遮（不靠格式猜）
 *
 * 本檔不 import Playwright，scripts/check-e2e-redact.mjs 以 node 直接載入做自檢。
 */

const SENSITIVE_HEADERS = [
  'x-internal-secret',
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie'
];

const HEADER_NAMES = SENSITIVE_HEADERS.join('|');
// call log 標頭行：行首（字串開頭、真換行、或 JSON 跳脫的 \n）+ `-` + 空白 + `Name:`；
// 值到行尾、引號或反斜線（JSON 跳脫的下一個 \n）為止
const HEADER_LINE = new RegExp(
  `((?:^|\\r?\\n|\\\\r\\\\n|\\\\n)[ \\t]*-[ \\t]+(?:${HEADER_NAMES})[ \\t]*:[ \\t]*)([^\\r\\n"'\\\\]+)`,
  'gi'
);
// JSON：`"X-Internal-Secret": "abc"`（含跳脫引號 \"…\" 的巢狀字串）
const HEADER_JSON = new RegExp(
  `((\\\\?["'])(?:${HEADER_NAMES})\\2[ \\t]*:[ \\t]*(\\\\?["']))((?:(?!\\3).)*)`,
  'gi'
);

const MASK = '***';

/** 環境變數裡的 secret 實際值（太短的不遮，避免把一般字誤遮成 ***） */
function secretValues(): string[] {
  const env = typeof process !== 'undefined' ? process.env : {};
  return [env.INTERNAL_CRON_SECRET].filter((v): v is string => !!v && v.length >= 8);
}

export function redactSecrets(text: string): string {
  let out = text
    .replace(HEADER_JSON, (_m, prefix: string) => `${prefix}${MASK}`)
    .replace(HEADER_LINE, (_m, prefix: string) => `${prefix}${MASK}`);
  for (const v of secretValues()) out = out.split(v).join(MASK);
  return out;
}

/**
 * 就地遮蔽 Error 的 message / stack 後回傳同一個物件，給 `catch (e) { throw redactError(e); }` 用。
 * 必須在錯誤離開測試程式碼（被 Playwright 序列化進報告）之前呼叫；非 Error 值轉成遮蔽後的 Error。
 */
export function redactError<T>(err: T): T | Error {
  if (err instanceof Error) {
    try {
      err.message = redactSecrets(err.message);
      if (err.stack) err.stack = redactSecrets(err.stack);
    } catch {
      // message 唯讀的特殊錯誤：包一層新的
      const wrapped = new Error(redactSecrets(String(err.message)));
      wrapped.stack = err.stack ? redactSecrets(err.stack) : wrapped.stack;
      return wrapped;
    }
    return err;
  }
  if (typeof err === 'string') return redactSecrets(err) as T;
  return err;
}

/** 包住會丟 Playwright 錯誤（含 call log）的非同步呼叫，錯誤離開前先遮蔽 */
export async function withRedactedErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw redactError(err);
  }
}
