import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { Public } from '../common/decorators/public.decorator';
import {
  extractHttpExceptionMessage,
  resolveOaOAuthRedirectUrl,
} from './oa-oauth-redirect.util';
import { OaConnectionsService } from './oa-connections.service';
import { ZaloTokenWebhookDto } from './dto/zalo-token-webhook.dto';

/**
 * Safe one-line summary of what Zalo put on the callback URL: the
 * authorization code is reduced to its length, the state to a prefix, and
 * unknown parameters to their names only.
 */
export function describeOAuthCallbackQuery(
  query: Record<string, unknown> | undefined,
): string {
  const q = query ?? {};
  const text = (value: unknown) =>
    typeof value === 'string' ? value.slice(0, 200) : undefined;
  const code = text(q.code);
  const state = text(q.state);
  const known = ['code', 'state', 'oa_id', 'error', 'error_description'];
  const others = Object.keys(q).filter((key) => !known.includes(key));
  return [
    `keys=[${Object.keys(q).join(',')}]`,
    `code=${code ? `present(len ${code.length})` : 'missing'}`,
    `state=${state ? `${state.slice(0, 8)}…(len ${state.length})` : 'missing'}`,
    `oa_id=${text(q.oa_id) ?? '-'}`,
    `error=${text(q.error) ?? '-'}`,
    `error_description=${text(q.error_description) ?? '-'}`,
    ...(others.length ? [`other=[${others.join(',')}]`] : []),
  ].join(' ');
}

@Controller('oa/auth')
export class OaAuthController {
  private readonly logger = new Logger(OaAuthController.name);

  constructor(
    private readonly oaConnectionsService: OaConnectionsService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Internal relay from id.onweb.asia after it exchanges the Zalo OAuth code.
   * The OAuth state, not app_id, identifies the pending Comvia OA connection.
   */
  @Public()
  @Post('token-webhook')
  @HttpCode(HttpStatus.OK)
  async tokenWebhook(
    @Body() dto: ZaloTokenWebhookDto,
    @Headers('authorization') authorization?: string,
  ) {
    this.assertWebhookAuthorized(authorization);

    // id.onweb.asia's actual payload doesn't always include app_id (it sends
    // oa_id instead) — only enforce the match when the caller bothers to send
    // it. The real auth gate is the Bearer token above, not this field.
    if (dto.app_id) {
      const configuredAppId =
        this.configService.getOrThrow<string>('zalo.appId');
      if (dto.app_id !== configuredAppId) {
        throw new BadRequestException('Unexpected Zalo app_id');
      }
    }

    await this.oaConnectionsService.handleTokenWebhook(dto);
    return { ok: true };
  }

  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('oa_id') oaId: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Query('error_description') oauthErrorDescription: string | undefined,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const received = describeOAuthCallbackQuery(query);
    this.logger.log(`[OA OAuth callback] received ${received}`);

    const appBaseUrl =
      this.configService.get<string>('zalo.comviaAppBaseUrl') ??
      'https://app.comvia.cloud';
    const fallbackRedirectUrl =
      this.configService.get<string>('zalo.oauthSuccessRedirectUrl') ??
      `${appBaseUrl}/app/settings/oa`;

    try {
      // User denied the permission screen (or Zalo rejected the request): there
      // is no code to exchange, so go straight to the error redirect.
      if (oauthError && !code) {
        throw new BadRequestException(
          (
            oauthErrorDescription || `Zalo authorization failed: ${oauthError}`
          ).slice(0, 200),
        );
      }

      const updated = await this.oaConnectionsService.handleOAuthCallback({
        code,
        state,
        oa_id: oaId,
      });

      this.logger.log(
        `[OA OAuth callback] connected workspace=${updated.workspaceOa.workspaceId}`,
      );
      return res.redirect(
        resolveOaOAuthRedirectUrl({
          appBaseUrl,
          fallbackRedirectUrl,
          workspaceId: updated.workspaceOa.workspaceId,
          status: 'success',
        }),
      );
    } catch (error) {
      const message = extractHttpExceptionMessage(error);
      const [workspaceId, stateInfo] = await Promise.all([
        this.oaConnectionsService.resolveWorkspaceIdByOAuthState(state),
        this.oaConnectionsService.describeOAuthState(state),
      ]);

      // Zalo token errors are logged with their payload by ZaloOAuthClient.
      this.logger.warn(
        `[OA OAuth callback] failed: ${message} | state=${stateInfo}` +
          ` | workspace=${workspaceId ?? '-'} | ${received}`,
      );
      if (!(error instanceof HttpException) && error instanceof Error) {
        this.logger.error(`[OA OAuth callback] ${error.name}`, error.stack);
      }

      return res.redirect(
        resolveOaOAuthRedirectUrl({
          appBaseUrl,
          fallbackRedirectUrl,
          workspaceId,
          status: 'error',
          message,
        }),
      );
    }
  }

  private assertWebhookAuthorized(authorization?: string) {
    const configuredToken = this.configService.getOrThrow<string>(
      'zalo.oauthWebhookToken',
    );
    const token = authorization?.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      throw new UnauthorizedException('Invalid OAuth webhook authorization');
    }

    const expected = Buffer.from(configuredToken);
    const received = Buffer.from(token);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException('Invalid OAuth webhook authorization');
    }
  }
}
