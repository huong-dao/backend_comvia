import { ConfigService } from '@nestjs/config';
import { ZaloOAuthClient } from './zalo-oauth.client';

function createClient(values: Record<string, string | boolean>) {
  const configService = {
    getOrThrow: jest.fn((key: string) => values[key]),
  };
  return new ZaloOAuthClient(configService as unknown as ConfigService);
}

describe('ZaloOAuthClient', () => {
  it('sends the callback straight to Comvia without leaking the verifier in direct mode', () => {
    const client = createClient({
      'zalo.appId': 'zalo-app',
      'zalo.secretKey': 'secret',
      'zalo.oauthRedirectUri':
        'https://api.comvia.cloud/api/v1/oa/auth/callback',
      'zalo.oauthRelaySource': 'comvia',
      'zalo.oauthRelayEnabled': false,
    });

    const url = new URL(
      client.buildPermissionUrl({
        codeChallenge: 'challenge',
        codeVerifier: 'verifier',
        state: 'state',
      }),
    );

    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.comvia.cloud/api/v1/oa/auth/callback',
    );
    expect(url.toString()).not.toContain('verifier');
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('state')).toBe('state');
  });

  it('marks permission callbacks for the Comvia OAuth relay', () => {
    const client = createClient({
      'zalo.appId': 'zalo-app',
      'zalo.secretKey': 'secret',
      'zalo.oauthRedirectUri': 'https://id.onweb.asia/v1/zalo/auth/call-back',
      'zalo.oauthRelaySource': 'comvia',
      'zalo.oauthRelayEnabled': true,
    });

    const url = new URL(
      client.buildPermissionUrl({
        codeChallenge: 'challenge',
        codeVerifier: 'verifier',
        state: 'state',
      }),
    );
    const callbackUrl = new URL(url.searchParams.get('redirect_uri') ?? '');

    expect(callbackUrl.origin).toBe('https://id.onweb.asia');
    expect(callbackUrl.pathname).toBe('/v1/zalo/auth/call-back');
    expect(callbackUrl.searchParams.get('source')).toBe('comvia');
    // id.onweb.asia tự đổi code lấy token thay Comvia nên cần code_verifier
    // khớp code_challenge đã gửi, không thể tự sinh được.
    expect(callbackUrl.searchParams.get('code_verifier')).toBe('verifier');
    expect(url.searchParams.get('state')).toBe('state');
  });
});
