import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ZaloOaInfoResponse, ZaloTokenResponse } from './zalo.types';

const TOKEN_REQUEST_TIMEOUT_MS = 10_000;

/**
 * A Zalo token request that did not yield a token. `permanent` is true when
 * Zalo answered and refused (e.g. invalid/used refresh token), so retrying with
 * the same credentials is pointless; false for network errors, timeouts, 5xx
 * and 429, where the credentials may still be fine.
 */
export class ZaloTokenRequestError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'ZaloTokenRequestError';
  }
}

@Injectable()
export class ZaloOAuthClient {
  private readonly logger = new Logger(ZaloOAuthClient.name);

  constructor(private readonly configService: ConfigService) {}

  private get appId(): string {
    return this.configService.getOrThrow<string>('zalo.appId');
  }

  private get secretKey(): string {
    return this.configService.getOrThrow<string>('zalo.secretKey');
  }

  get redirectUri(): string {
    return this.configService.getOrThrow<string>('zalo.oauthRedirectUri');
  }

  buildPermissionUrl(params: {
    codeChallenge: string;
    codeVerifier: string;
    state: string;
  }): string {
    const callbackUrl = new URL(this.redirectUri);
    // Chế độ relay: id.onweb.asia tự đổi code lấy access_token thay Comvia (xem
    // oa-auth.controller.ts token-webhook) — nó cần đúng code_verifier khớp
    // code_challenge dưới đây để Zalo chấp nhận PKCE; Comvia là nơi duy nhất giữ
    // verifier nên phải chuyển qua redirect_uri.
    // Chế độ direct (Zalo redirect thẳng về GET /oa/auth/callback): Comvia tự đổi
    // code bằng verifier đã lưu DB, nên KHÔNG đưa verifier lên URL.
    if (this.configService.getOrThrow<boolean>('zalo.oauthRelayEnabled')) {
      callbackUrl.searchParams.set(
        'source',
        this.configService.getOrThrow<string>('zalo.oauthRelaySource'),
      );
      callbackUrl.searchParams.set('code_verifier', params.codeVerifier);
    }

    const query = new URLSearchParams({
      app_id: this.appId,
      redirect_uri: callbackUrl.toString(),
      code_challenge: params.codeChallenge,
      state: params.state,
    });

    return `https://oauth.zaloapp.com/v4/oa/permission?${query.toString()}`;
  }

  async exchangeAuthorizationCode(params: {
    authCode: string;
    codeVerifier: string;
  }): Promise<ZaloTokenResponse> {
    const body = new URLSearchParams({
      code: params.authCode,
      app_id: this.appId,
      grant_type: 'authorization_code',
      code_verifier: params.codeVerifier,
    });

    return this.requestToken(body);
  }

  async refreshAccessToken(refreshToken: string): Promise<ZaloTokenResponse> {
    const body = new URLSearchParams({
      refresh_token: refreshToken,
      app_id: this.appId,
      grant_type: 'refresh_token',
    });

    return this.requestToken(body);
  }

  async getOaInfo(accessToken: string): Promise<ZaloOaInfoResponse> {
    const response = await fetch('https://openapi.zalo.me/v2.0/oa/getoa', {
      headers: {
        access_token: accessToken,
      },
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });

    const payload = (await response.json()) as ZaloOaInfoResponse;
    if (!response.ok || payload.error !== 0) {
      this.logger.error(
        `[Zalo OAuth] getOaInfo failed: ${JSON.stringify(payload)}`,
      );
      throw new Error(payload.message || 'Failed to fetch OA info');
    }

    return payload;
  }

  private async requestToken(
    body: URLSearchParams,
  ): Promise<ZaloTokenResponse> {
    let response: Response;
    let payload: ZaloTokenResponse;
    try {
      response = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
        method: 'POST',
        headers: {
          secret_key: this.secretKey,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
      });
      payload = (await response.json()) as ZaloTokenResponse;
    } catch (error) {
      this.logger.error(
        `[Zalo OAuth] Token request unreachable: ${String(error)}`,
      );
      throw new ZaloTokenRequestError('Zalo token request unreachable', false);
    }

    if (!response.ok || !payload.access_token) {
      this.logger.error(
        `[Zalo OAuth] Token request failed: ${JSON.stringify(payload)}`,
      );
      const transient = response.status >= 500 || response.status === 429;
      throw new ZaloTokenRequestError(
        payload.error_description ||
          payload.error_name ||
          'Zalo token request failed',
        !transient,
      );
    }

    return payload;
  }
}
