import { createHash, createPrivateKey, createPublicKey, verify } from 'crypto';
import { test, expect } from '@playwright/test';
import type { WebAuthnCredentialSummary, WebAuthnLoginResult } from '../src/api/webauthnApi';
import { apiStep, step } from './support/evidence';
import { assertNoUnmockedApi, mockSessionApis, unsignedJwt } from './support/mockSession';
import { mockApi, ok } from './support/mockApi';

/**
 * PRD-000 AC-6 生物辨識登入 (WebAuthn)。
 *
 * 透過 Chrome DevTools Protocol 的 WebAuthn virtual authenticator 在瀏覽器層模擬真實的生物辨識裝置，
 * 實際跑 navigator.credentials.create()/get()；/api 全部 mock（catch-all 501 + assertNoUnmockedApi）。
 *
 * 後端 RelyingParty 的簽章驗證改由本測試在 Node 端代驗：從虛擬裝置取出私鑰導出公鑰，驗證前端送到
 * login/verify 的 assertion（authenticatorData ‖ SHA-256(clientDataJSON)）簽章有效，並核對 clientDataJSON 的
 * type / challenge / origin 與 mock 發出的 options 一致。等於驗證「前端 base64url 編解碼 + 序列化」送出的是
 * 後端可驗的 credential。後端 Yubico 驗證本身（成功路徑）不在此 spec 範圍。
 */
const EMAIL = 'owner@test.com';
const REG_CHALLENGE = 'cmVnaXN0ZXItY2hhbGxlbmdlLWUyZS0wMDAwMDAwMDAx';
const LOGIN_CHALLENGE = 'bG9naW4tY2hhbGxlbmdlLWUyZS0wMDAwMDAwMDAwMDAy';
const USER_HANDLE = Buffer.from('1031efbc-583a-4062-9a35-15706a3384c6').toString('base64url');

const b64url = (s: string) => Buffer.from(s, 'base64url');

interface ClientData {
  type: string;
  challenge: string;
  origin: string;
}
const parseClientData = (b64: string) => JSON.parse(b64url(b64).toString('utf8')) as ClientData;

interface RegistrationJson {
  type: string;
  id: string;
  rawId: string;
  response: { clientDataJSON: string; attestationObject: string };
}
interface AssertionJson {
  type: string;
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle: string | null;
  };
}

test.describe('PRD-000 AC-6 生物辨識登入 (WebAuthn)', () => {
  // N9：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅而不是靜默打到真後端
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test.setTimeout(60000);

  test('可在帳號設定頁開啟生物辨識，並用生物辨識重新登入', async ({ page, context }) => {
    const client = await context.newCDPSession(page);
    await client.send('WebAuthn.enable');
    const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true
      }
    });

    // 從匿名登入頁開始、自己控制登入請求：mockSessionApis（不種 Demo session）
    await mockSessionApis(page);

    const passwordToken = unsignedJwt({ sub: EMAIL, role: 'OWNER', userId: 'u-1' });
    const biometricToken = unsignedJwt({
      sub: EMAIL,
      role: 'OWNER',
      userId: 'u-1',
      via: 'webauthn'
    });
    const passwordLogin = await mockApi(
      page,
      'POST',
      '/api/auth/login',
      ok({ accessToken: passwordToken, refreshToken: 'refresh-password' })
    );

    const credentials: WebAuthnCredentialSummary[] = [];
    await mockApi(page, 'GET', '/api/auth/webauthn/credentials', () => ok(credentials));

    // Yubico toCredentialsCreateJson() 形狀；rp.id 取當下網域（本機 localhost、CI 正式站網域）
    const registerOptions = await mockApi(
      page,
      'POST',
      '/api/auth/webauthn/register/options',
      (_req, url) =>
        ok({
          publicKey: {
            rp: { name: 'WhiskerWatch', id: url.hostname },
            user: { name: EMAIL, displayName: '愛貓飼主', id: USER_HANDLE },
            challenge: REG_CHALLENGE,
            pubKeyCredParams: [
              { alg: -7, type: 'public-key' },
              { alg: -257, type: 'public-key' }
            ],
            excludeCredentials: [],
            authenticatorSelection: {
              requireResidentKey: false,
              residentKey: 'preferred',
              userVerification: 'preferred'
            },
            attestation: 'none',
            extensions: { credProps: true }
          }
        })
    );
    const registerVerify = await mockApi(
      page,
      'POST',
      '/api/auth/webauthn/register/verify',
      (req) => {
        const reg = JSON.parse(
          (req.postDataJSON() as { credentialJson: string }).credentialJson
        ) as RegistrationJson;
        credentials.push({ id: reg.id, createdAt: '2026-12-01T02:00:00Z', lastUsedAt: null });
        return ok({ status: 'SUCCESS', message: '生物辨識裝置已成功註冊' });
      }
    );

    // Yubico toCredentialsGetJson() 形狀；allowCredentials 依已註冊憑證產生（TS-000-40）
    const loginOptions = await mockApi(
      page,
      'POST',
      '/api/auth/webauthn/login/options',
      (_req, url) =>
        ok({
          publicKey: {
            challenge: LOGIN_CHALLENGE,
            rpId: url.hostname,
            allowCredentials: credentials.map((c) => ({ type: 'public-key', id: c.id })),
            userVerification: 'preferred',
            extensions: {}
          }
        })
    );
    const loginVerify = await mockApi(page, 'POST', '/api/auth/webauthn/login/verify', () =>
      ok({
        accessToken: biometricToken,
        refreshToken: 'refresh-biometric',
        userId: 'u-1',
        email: EMAIL,
        fullName: '愛貓飼主',
        role: 'OWNER'
      } satisfies WebAuthnLoginResult)
    );

    await step('1. 以飼主帳密登入，導向 /demo', page, async () => {
      await page.goto('/login');
      await page.getByTestId('login-email-input').fill(EMAIL);
      await page.getByTestId('login-password-input').fill('password');
      await page.getByTestId('login-submit-btn').click();
      await expect(page).toHaveURL(/\/demo/);
      await expect(page.getByText('當前角色:')).toContainText('愛貓飼主');
      expect(passwordLogin).toHaveLength(1);
    });

    let credentialId = '';
    await step(
      '2. 帳號設定頁開啟生物辨識：register/options → create() → register/verify',
      page,
      async () => {
        await page.goto('/account-settings');
        await expect(page.getByTestId('account-settings-webauthn-register-btn')).toBeVisible();
        await page.getByTestId('account-settings-webauthn-register-btn').click();

        await expect.poll(() => credentials.length).toBe(1);
        credentialId = credentials[0].id;
        await expect(
          page.getByTestId(`account-settings-webauthn-credential-${credentialId}`)
        ).toContainText(/註冊於/);
        await expect(page.getByTestId('account-settings-webauthn-error')).toHaveCount(0);
      }
    );

    await apiStep(
      '2a. register/verify 的 credential 由虛擬裝置產生、回應本次 challenge',
      async () => {
        expect(registerOptions).toHaveLength(1);
        expect(registerVerify).toHaveLength(1);
        const reg = JSON.parse(
          (registerVerify[0].body as { credentialJson: string }).credentialJson
        ) as RegistrationJson;
        const clientData = parseClientData(reg.response.clientDataJSON);
        expect(reg.type).toBe('public-key');
        expect(reg.rawId).toBe(reg.id);
        expect(clientData).toMatchObject({
          type: 'webauthn.create',
          challenge: REG_CHALLENGE,
          origin: new URL(page.url()).origin
        });
        const { credentials: onDevice } = await client.send('WebAuthn.getCredentials', {
          authenticatorId
        });
        expect(
          onDevice.map((c) => Buffer.from(c.credentialId, 'base64').toString('base64url'))
        ).toEqual([reg.id]);
        return { credentialId: reg.id, clientData };
      }
    );

    await step('3. 登出（清空本機憑證，模擬換裝置 / 重開瀏覽器）', page, async () => {
      await page.evaluate(() => {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('userRole');
        localStorage.removeItem('authMode');
      });
      await page.goto('/login');
      await expect(page.getByTestId('login-biometric-btn')).toBeVisible();
    });

    await step(
      '4. 只填 Email 用生物辨識登入：login/options → get() → login/verify，導向 /demo',
      page,
      async () => {
        await page.getByTestId('login-email-input').fill(EMAIL);
        await page.getByTestId('login-biometric-btn').click();
        await expect(page).toHaveURL(/\/demo/, { timeout: 15000 });
        await expect(page.getByText('當前角色:')).toContainText('愛貓飼主');
        expect(
          await page.evaluate(() => ({
            accessToken: localStorage.getItem('accessToken'),
            refreshToken: localStorage.getItem('refreshToken'),
            authMode: localStorage.getItem('authMode')
          }))
        ).toEqual({
          accessToken: biometricToken,
          refreshToken: 'refresh-biometric',
          authMode: 'manual'
        });
      }
    );

    await apiStep(
      '4a. login/verify 的 assertion 用已註冊憑證簽署、簽章可用該憑證公鑰驗證',
      async () => {
        expect(passwordLogin).toHaveLength(1);
        expect(loginOptions).toHaveLength(1);
        expect(loginOptions[0].body).toEqual({ email: EMAIL });
        expect(loginVerify).toHaveLength(1);
        const body = loginVerify[0].body as { email: string; credentialJson: string };
        expect(body.email).toBe(EMAIL);
        const assertion = JSON.parse(body.credentialJson) as AssertionJson;
        expect(assertion.id).toBe(credentialId);
        expect(assertion.rawId).toBe(credentialId);
        const clientData = parseClientData(assertion.response.clientDataJSON);
        expect(clientData).toMatchObject({
          type: 'webauthn.get',
          challenge: LOGIN_CHALLENGE,
          origin: new URL(page.url()).origin
        });
        expect(assertion.response.userHandle).toBe(USER_HANDLE);

        const { credentials: onDevice } = await client.send('WebAuthn.getCredentials', {
          authenticatorId
        });
        expect(onDevice).toHaveLength(1);
        const publicKey = createPublicKey(
          createPrivateKey({
            key: Buffer.from(onDevice[0].privateKey, 'base64'),
            format: 'der',
            type: 'pkcs8'
          })
        );
        const signedData = Buffer.concat([
          b64url(assertion.response.authenticatorData),
          createHash('sha256').update(b64url(assertion.response.clientDataJSON)).digest()
        ]);
        const signatureValid = verify(
          'sha256',
          signedData,
          publicKey,
          b64url(assertion.response.signature)
        );
        expect(signatureValid).toBe(true);
        return { credentialId, clientData, signatureValid, signCount: onDevice[0].signCount };
      }
    );

    await client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  });
});
