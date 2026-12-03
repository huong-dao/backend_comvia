import { ZaloTokenRequestError } from '../integrations/zalo/zalo-oauth.client';
import { OaTokenService } from './oa-token.service';
import { OaUnavailableException } from './oa-unavailable.exception';

type ConnectionRow = {
  id: string;
  status: string;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiredAt: Date | null;
  updatedAt: Date;
};

const HOUR = 60 * 60 * 1000;

function connectionRow(overrides: Partial<ConnectionRow> = {}): ConnectionRow {
  return {
    id: 'conn-1',
    status: 'CONNECTED',
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    tokenExpiredAt: new Date(Date.now() + HOUR),
    updatedAt: new Date(Date.now() - HOUR),
    ...overrides,
  };
}

describe('OaTokenService', () => {
  const findUnique = jest.fn();
  const update = jest.fn();
  const prisma = { workspaceOaConnection: { findUnique, update } };
  const refreshAccessToken = jest.fn();
  const zaloOAuthClient = { refreshAccessToken };

  let service: OaTokenService;

  const freshTokens = {
    access_token: 'new-access',
    refresh_token: 'new-refresh',
    expires_in: 86400,
  };

  const errorCodeOf = async (promise: Promise<unknown>) => {
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OaUnavailableException);
    return ((error as OaUnavailableException).getResponse() as { code: string })
      .code;
  };

  beforeEach(() => {
    jest.resetAllMocks();
    update.mockResolvedValue({});
    service = new OaTokenService(prisma as never, zaloOAuthClient as never);
  });

  it('returns the stored token while it is still valid', async () => {
    findUnique.mockResolvedValue(connectionRow());

    await expect(service.getValidAccessToken('oa-1')).resolves.toBe(
      'old-access',
    );
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('refreshes a CONNECTED OA whose access token is about to expire', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ tokenExpiredAt: new Date(Date.now() + 60_000) }),
    );
    refreshAccessToken.mockResolvedValue(freshTokens);

    await expect(service.getValidAccessToken('oa-1')).resolves.toBe(
      'new-access',
    );
    expect(refreshAccessToken).toHaveBeenCalledWith('old-refresh');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'conn-1' },
      data: {
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        tokenExpiredAt: expect.any(Date) as Date,
        status: 'CONNECTED',
      },
    });
  });

  it('reconnects a TOKEN_EXPIRED OA by itself using the refresh token', async () => {
    findUnique.mockResolvedValue(
      connectionRow({
        status: 'TOKEN_EXPIRED',
        tokenExpiredAt: new Date(Date.now() - HOUR),
      }),
    );
    refreshAccessToken.mockResolvedValue(freshTokens);

    await expect(service.getValidAccessToken('oa-1')).resolves.toBe(
      'new-access',
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'conn-1' },
      data: expect.objectContaining({ status: 'CONNECTED' }) as object,
    });
  });

  it('does not trust the stored access token of a non-CONNECTED OA even if it looks valid', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ status: 'TOKEN_EXPIRED' /* token not yet expired */ }),
    );
    refreshAccessToken.mockResolvedValue(freshTokens);

    await expect(service.getValidAccessToken('oa-1')).resolves.toBe(
      'new-access',
    );
  });

  it('does not ask Zalo again right after a refresh was refused (cooldown)', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ status: 'TOKEN_EXPIRED', updatedAt: new Date() }),
    );

    await expect(
      errorCodeOf(service.getValidAccessToken('oa-1')),
    ).resolves.toBe('OA_TOKEN_EXPIRED');
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it.each(['DISCONNECTED', 'NOT_CONNECTED', 'RECONNECT_REQUIRED'])(
    'never refreshes an OA that is %s',
    async (status) => {
      findUnique.mockResolvedValue(connectionRow({ status }));

      await expect(
        errorCodeOf(service.getValidAccessToken('oa-1')),
      ).resolves.toBe('OA_NOT_CONNECTED');
      expect(refreshAccessToken).not.toHaveBeenCalled();
    },
  );

  it('reports missing credentials without calling Zalo', async () => {
    findUnique.mockResolvedValue(connectionRow({ refreshToken: null }));

    await expect(
      errorCodeOf(service.getValidAccessToken('oa-1')),
    ).resolves.toBe('OA_TOKEN_MISSING');
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('shares one refresh between concurrent sends (refresh tokens are single-use)', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ tokenExpiredAt: new Date(Date.now() - HOUR) }),
    );
    let release: (value: typeof freshTokens) => void = () => undefined;
    refreshAccessToken.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const calls = [
      service.getValidAccessToken('oa-1'),
      service.getValidAccessToken('oa-1'),
      service.getValidAccessToken('oa-1'),
    ];
    // Let every call reach the in-flight map before Zalo answers.
    await new Promise((resolve) => setImmediate(resolve));
    release(freshTokens);

    await expect(Promise.all(calls)).resolves.toEqual([
      'new-access',
      'new-access',
      'new-access',
    ]);
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('allows a new refresh once the previous one has settled', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ tokenExpiredAt: new Date(Date.now() - HOUR) }),
    );
    refreshAccessToken.mockResolvedValue(freshTokens);

    await service.getValidAccessToken('oa-1');
    await service.getValidAccessToken('oa-1');

    expect(refreshAccessToken).toHaveBeenCalledTimes(2);
  });

  it('marks the OA TOKEN_EXPIRED when Zalo refuses the refresh token', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ tokenExpiredAt: new Date(Date.now() - HOUR) }),
    );
    refreshAccessToken.mockRejectedValue(
      new ZaloTokenRequestError('Invalid refresh token', true),
    );

    await expect(
      errorCodeOf(service.getValidAccessToken('oa-1')),
    ).resolves.toBe('OA_TOKEN_EXPIRED');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'conn-1' },
      data: { status: 'TOKEN_EXPIRED' },
    });
  });

  it('keeps the OA status on a transient Zalo failure so the next send retries', async () => {
    findUnique.mockResolvedValue(
      connectionRow({ tokenExpiredAt: new Date(Date.now() - HOUR) }),
    );
    refreshAccessToken.mockRejectedValue(
      new ZaloTokenRequestError('Zalo token request unreachable', false),
    );

    await expect(
      errorCodeOf(service.getValidAccessToken('oa-1')),
    ).resolves.toBe('OA_TOKEN_REFRESH_FAILED');
    expect(update).not.toHaveBeenCalled();
  });

  it('uses the token another instance stored when our refresh token was already spent', async () => {
    findUnique
      .mockResolvedValueOnce(
        connectionRow({ tokenExpiredAt: new Date(Date.now() - HOUR) }),
      )
      .mockResolvedValueOnce({
        status: 'CONNECTED',
        accessToken: 'rotated-access',
        refreshToken: 'rotated-refresh',
        tokenExpiredAt: new Date(Date.now() + HOUR),
      });
    refreshAccessToken.mockRejectedValue(
      new ZaloTokenRequestError('Invalid refresh token', true),
    );

    await expect(service.getValidAccessToken('oa-1')).resolves.toBe(
      'rotated-access',
    );
    expect(update).not.toHaveBeenCalled();
  });
});
