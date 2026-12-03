import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OaAuthController } from './oa-auth.controller';
import { OaConnectionsService } from './oa-connections.service';

describe('OaAuthController token webhook', () => {
  const oaConnectionsService = {
    handleOAuthCallback: jest.fn(),
    handleTokenWebhook: jest.fn(),
    resolveWorkspaceIdByOAuthState: jest.fn(),
  };
  const configService = {
    get: jest.fn(),
    getOrThrow: jest.fn((key: string) => {
      const values: Record<string, string> = {
        'zalo.appId': 'zalo-app',
        'zalo.oauthWebhookToken': 'relay-secret',
      };
      return values[key];
    }),
  };

  const controller = new OaAuthController(
    oaConnectionsService as unknown as OaConnectionsService,
    configService as unknown as ConfigService,
  );

  const body = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    app_id: 'zalo-app',
    state: 'pending-state',
    expires_in: 3600,
  };

  beforeEach(() => jest.clearAllMocks());

  it('accepts the trusted relay and forwards the token payload without returning it', async () => {
    oaConnectionsService.handleTokenWebhook.mockResolvedValue({ id: 'conn-1' });

    await expect(
      controller.tokenWebhook(body, 'Bearer relay-secret'),
    ).resolves.toEqual({ ok: true });

    expect(oaConnectionsService.handleTokenWebhook).toHaveBeenCalledWith(body);
  });

  it('rejects a missing or invalid relay credential before looking up state', async () => {
    await expect(controller.tokenWebhook(body, undefined)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      controller.tokenWebhook(body, 'Bearer wrong-secret'),
    ).rejects.toThrow(UnauthorizedException);
    expect(oaConnectionsService.handleTokenWebhook).not.toHaveBeenCalled();
  });

  describe('direct callback (GET /oa/auth/callback)', () => {
    const res = { redirect: jest.fn<void, [string]>() };
    const redirectedTo = () => res.redirect.mock.calls[0][0];
    const call = (query: {
      code?: string;
      state?: string;
      oaId?: string;
      error?: string;
      errorDescription?: string;
    }) =>
      controller.callback(
        query.code,
        query.state,
        query.oaId,
        query.error,
        query.errorDescription,
        res as never,
      );

    it('redirects to the workspace OA page with status=success after connecting', async () => {
      oaConnectionsService.handleOAuthCallback.mockResolvedValue({
        workspaceOa: { workspaceId: 'ws-1' },
      });

      await call({ code: 'c', state: 's', oaId: 'OA1' });

      expect(oaConnectionsService.handleOAuthCallback).toHaveBeenCalledWith({
        code: 'c',
        state: 's',
        oa_id: 'OA1',
      });
      expect(res.redirect).toHaveBeenCalledWith(
        'https://app.comvia.cloud/app/w/ws-1/oa?status=success',
      );
    });

    it('redirects with status=error and skips the token exchange when Zalo returns an error', async () => {
      oaConnectionsService.resolveWorkspaceIdByOAuthState.mockResolvedValue(
        'ws-1',
      );

      await call({ state: 's', error: 'access_denied' });

      expect(oaConnectionsService.handleOAuthCallback).not.toHaveBeenCalled();
      const target = new URL(redirectedTo());
      expect(target.pathname).toBe('/app/w/ws-1/oa');
      expect(target.searchParams.get('status')).toBe('error');
      expect(target.searchParams.get('message')).toContain('access_denied');
    });

    it('redirects with status=error when the state is invalid', async () => {
      oaConnectionsService.handleOAuthCallback.mockRejectedValue(
        new BadRequestException('Invalid or expired OAuth state'),
      );
      oaConnectionsService.resolveWorkspaceIdByOAuthState.mockResolvedValue(
        null,
      );

      await call({ code: 'c', state: 'bad' });

      const target = new URL(redirectedTo());
      expect(target.searchParams.get('status')).toBe('error');
      expect(target.searchParams.get('message')).toBe(
        'Invalid or expired OAuth state',
      );
    });
  });

  it('rejects an app id other than the configured Zalo application', async () => {
    await expect(
      controller.tokenWebhook(
        { ...body, app_id: 'another-app' },
        'Bearer relay-secret',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(oaConnectionsService.handleTokenWebhook).not.toHaveBeenCalled();
  });
});
