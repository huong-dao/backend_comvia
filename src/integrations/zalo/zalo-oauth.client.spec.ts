import { ConfigService } from '@nestjs/config';
import { ZaloOAuthClient, ZaloTokenRequestError } from './zalo-oauth.client';

function createClient(values: Record<string, string | boolean>) {
  const configService = {
    getOrThrow: jest.fn((key: string) => values[key]),
    get: jest.fn((key: string) => values[key]),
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

  describe('refreshAccessToken failures', () => {
    const client = () =>
      createClient({ 'zalo.appId': 'zalo-app', 'zalo.secretKey': 'secret' });
    const originalFetch = global.fetch;
    afterEach(() => {
      global.fetch = originalFetch;
    });
    const respond = (status: number, body: unknown) => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        text: () =>
          Promise.resolve(
            typeof body === 'string' ? body : JSON.stringify(body),
          ),
      });
    };

    it('reports a missing ZALO_SECRET_KEY as a configuration error without calling Zalo', async () => {
      global.fetch = jest.fn();

      const error = await createClient({ 'zalo.appId': 'zalo-app' })
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ZaloTokenRequestError);
      expect((error as Error).message).toBe(
        'Comvia is missing ZALO_SECRET_KEY (Zalo app secret key)',
      );
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('treats a refusal from Zalo as permanent', async () => {
      respond(200, { error: -118, error_name: 'Invalid refresh token' });

      const error = await client()
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ZaloTokenRequestError);
      expect((error as ZaloTokenRequestError).permanent).toBe(true);
    });

    it.each([500, 503, 429])('treats HTTP %i as transient', async (status) => {
      respond(status, { error: -1 });

      const error = await client()
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect((error as ZaloTokenRequestError).permanent).toBe(false);
    });

    it('treats a network failure as transient and reports its root cause', async () => {
      const cause = Object.assign(
        new Error('connect ETIMEDOUT 2402:1e60:1::14:443'),
        { code: 'ETIMEDOUT' },
      );
      global.fetch = jest
        .fn()
        .mockRejectedValue(new TypeError('fetch failed', { cause }));

      const error = await client()
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ZaloTokenRequestError);
      expect((error as ZaloTokenRequestError).permanent).toBe(false);
      expect((error as Error).message).toBe(
        'Zalo token request unreachable: TypeError: fetch failed | cause=ETIMEDOUT: connect ETIMEDOUT 2402:1e60:1::14:443',
      );
    });

    it('treats a non-JSON answer (proxy/gateway page) as transient', async () => {
      respond(502, '<html>Bad Gateway</html>');

      const error = await client()
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect((error as ZaloTokenRequestError).permanent).toBe(false);
      expect((error as Error).message).toBe(
        'Zalo token response is not JSON (HTTP 502)',
      );
    });

    it('reports a timeout as such', async () => {
      global.fetch = jest
        .fn()
        .mockRejectedValue(
          new DOMException(
            'The operation was aborted due to timeout',
            'TimeoutError',
          ),
        );

      const error = await client()
        .refreshAccessToken('rt')
        .catch((e: unknown) => e);
      expect((error as Error).message).toContain('TimeoutError');
    });

    it('returns the tokens on success', async () => {
      respond(200, { access_token: 'a', refresh_token: 'r', expires_in: 100 });

      await expect(client().refreshAccessToken('rt')).resolves.toMatchObject({
        access_token: 'a',
      });
    });
  });
});
