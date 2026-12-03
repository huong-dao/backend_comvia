import { Injectable, Logger } from '@nestjs/common';
import { OaConnectionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ZaloOAuthClient,
  ZaloTokenRequestError,
} from '../integrations/zalo/zalo-oauth.client';
import type { ZaloTokenResponse } from '../integrations/zalo/zalo.types';
import {
  SEND_ERROR_CODES,
  sendErrorBody,
} from '../messaging/send-error-messages';
import { canAttemptOaSend } from './oa-connection-status.util';
import { OaUnavailableException } from './oa-unavailable.exception';

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
/**
 * After Zalo refuses a refresh the status stays TOKEN_EXPIRED. Sends may retry
 * it (the OA may have been fixed on Zalo's side), but at most once per window
 * so a dead refresh token does not hit Zalo on every message.
 */
const EXPIRED_RETRY_COOLDOWN_MS = 60 * 1000;

type RefreshableConnection = {
  id: string;
  refreshToken: string;
};

@Injectable()
export class OaTokenService {
  private readonly logger = new Logger(OaTokenService.name);
  /**
   * Zalo refresh tokens are single-use: two concurrent refreshes with the same
   * token make the loser fail. Concurrent callers in this process share one
   * in-flight refresh per connection.
   */
  private readonly inflightRefreshes = new Map<string, Promise<string>>();

  constructor(
    private readonly prismaService: PrismaService,
    private readonly zaloOAuthClient: ZaloOAuthClient,
  ) {}

  // Callers pass WorkspaceOa.id (Template/Campaign.oaConnectionId per ADR-001);
  // the Zalo connection is resolved via its workspaceOaId.
  async getValidAccessToken(workspaceOaId: string): Promise<string> {
    const connection =
      await this.prismaService.workspaceOaConnection.findUnique({
        where: { workspaceOaId },
        select: {
          id: true,
          status: true,
          accessToken: true,
          refreshToken: true,
          tokenExpiredAt: true,
          updatedAt: true,
        },
      });

    if (!connection || !canAttemptOaSend(connection.status)) {
      throw new OaUnavailableException(
        sendErrorBody(SEND_ERROR_CODES.OA_NOT_CONNECTED),
      );
    }

    if (!connection.accessToken || !connection.refreshToken) {
      throw new OaUnavailableException(
        sendErrorBody(SEND_ERROR_CODES.OA_TOKEN_MISSING),
      );
    }

    const now = Date.now();
    if (connection.status === 'CONNECTED') {
      const expiresAt = connection.tokenExpiredAt?.getTime() ?? 0;
      if (expiresAt - TOKEN_REFRESH_BUFFER_MS > now) {
        return connection.accessToken;
      }
    } else if (
      now - connection.updatedAt.getTime() <
      EXPIRED_RETRY_COOLDOWN_MS
    ) {
      // A refresh was refused moments ago; do not ask Zalo again yet.
      throw new OaUnavailableException(
        sendErrorBody(SEND_ERROR_CODES.OA_TOKEN_EXPIRED),
      );
    }

    return this.refreshSingleFlight({
      id: connection.id,
      refreshToken: connection.refreshToken,
    });
  }

  async persistTokenResponse(
    oaConnectionId: string,
    tokenResponse: ZaloTokenResponse,
  ): Promise<void> {
    const expiresInSeconds = Number(tokenResponse.expires_in ?? 86400);
    const tokenExpiredAt = new Date(Date.now() + expiresInSeconds * 1000);

    await this.prismaService.workspaceOaConnection.update({
      where: { id: oaConnectionId },
      data: {
        accessToken: tokenResponse.access_token,
        refreshToken: tokenResponse.refresh_token,
        tokenExpiredAt,
        status: 'CONNECTED' satisfies OaConnectionStatus,
      },
    });
  }

  private refreshSingleFlight(
    connection: RefreshableConnection,
  ): Promise<string> {
    const existing = this.inflightRefreshes.get(connection.id);
    if (existing) {
      return existing;
    }

    const refresh = this.refreshAndPersistTokens(connection).finally(() => {
      this.inflightRefreshes.delete(connection.id);
    });
    this.inflightRefreshes.set(connection.id, refresh);
    return refresh;
  }

  private async refreshAndPersistTokens(
    connection: RefreshableConnection,
  ): Promise<string> {
    try {
      const tokenResponse = await this.zaloOAuthClient.refreshAccessToken(
        connection.refreshToken,
      );
      await this.persistTokenResponse(connection.id, tokenResponse);
      return tokenResponse.access_token;
    } catch (error) {
      // Another instance may have rotated the token first (our copy of the
      // refresh token is then spent): use what it stored instead of failing.
      const rotated = await this.findTokenRotatedByAnother(connection);
      if (rotated) {
        return rotated;
      }

      this.logger.error(
        `[OA Token] Refresh failed for ${connection.id}: ${String(error)}`,
      );

      // Network error / timeout / Zalo 5xx: the credentials may still be good,
      // so keep the status and let the next send try again.
      if (error instanceof ZaloTokenRequestError && !error.permanent) {
        throw new OaUnavailableException(
          sendErrorBody(SEND_ERROR_CODES.OA_TOKEN_REFRESH_FAILED),
        );
      }

      // Zalo refused the refresh token: the OA needs to be reconnected.
      await this.prismaService.workspaceOaConnection.update({
        where: { id: connection.id },
        data: {
          status: 'TOKEN_EXPIRED' satisfies OaConnectionStatus,
        },
      });

      throw new OaUnavailableException(
        sendErrorBody(SEND_ERROR_CODES.OA_TOKEN_EXPIRED),
      );
    }
  }

  private async findTokenRotatedByAnother(
    connection: RefreshableConnection,
  ): Promise<string | null> {
    const latest = await this.prismaService.workspaceOaConnection.findUnique({
      where: { id: connection.id },
      select: {
        status: true,
        accessToken: true,
        refreshToken: true,
        tokenExpiredAt: true,
      },
    });

    if (
      latest?.status === 'CONNECTED' &&
      latest.accessToken &&
      latest.refreshToken !== connection.refreshToken &&
      (latest.tokenExpiredAt?.getTime() ?? 0) - TOKEN_REFRESH_BUFFER_MS >
        Date.now()
    ) {
      return latest.accessToken;
    }

    return null;
  }
}
