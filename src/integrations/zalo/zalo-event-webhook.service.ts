import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ZaloWebhookSignatureStatus } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ZaloDeliveryWebhookPayload,
  ZaloDeliveryWebhookService,
} from './zalo-delivery-webhook.service';

type HeaderBag = Record<string, string | string[] | undefined>;

export type ZaloSignatureCheck = {
  status: ZaloWebhookSignatureStatus;
  /** Which body serialization matched when VALID. */
  variant: 'raw' | 'reserialized' | null;
};

/** Headers worth keeping for diagnosis; everything else is dropped. */
const KEPT_HEADER =
  /^(x-zevent-.*|num_retry|num-retry|content-type|user-agent)$/;

/** Stored in ZaloWebhookEvent.processingResult (max 255 chars). */
export const ZALO_EVENT_RESULT = {
  DELIVERY_RECORDED: 'DELIVERY_RECORDED',
  DELIVERY_DUPLICATE: 'DELIVERY_DUPLICATE',
  DELIVERY_REJECTED: 'DELIVERY_REJECTED',
  DELIVERY_FAILED: 'DELIVERY_FAILED',
  /** OA follower-message receipt (no delivery_time): not a ZNS send. */
  IGNORED_NOT_ZNS: 'IGNORED_NOT_ZNS',
  IGNORED_UNVERIFIED: 'IGNORED_UNVERIFIED',
} as const;

/**
 * Receiver for events Zalo POSTs to the app's Webhook URL.
 *
 * Every event is stored (deduplicated by body hash) with the outcome of the
 * X-ZEvent-Signature check. Zalo's docs give
 * `sha256(appId + data + timeStamp + OAsecretKey)` but leave the exact bytes of
 * `data` open, so both the raw body and a re-serialization are tried and the
 * matching one is recorded.
 *
 * Only the ZNS delivery receipt is acted on: `user_received_message` carrying
 * `message.delivery_time` (template sent by phone number) with a VALID
 * signature sets MessageLog.providerDeliveredAt. The same event name without
 * delivery_time is the receipt for OA messages to followers, which Comvia does
 * not send. Everything else is only stored.
 */
@Injectable()
export class ZaloEventWebhookService {
  private readonly logger = new Logger(ZaloEventWebhookService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly configService: ConfigService,
    private readonly zaloDeliveryWebhookService: ZaloDeliveryWebhookService,
  ) {}

  async receive(input: {
    rawBody?: Buffer;
    body: unknown;
    headers: HeaderBag;
  }): Promise<{
    duplicate: boolean;
    signature: ZaloSignatureCheck;
    processingResult: string | null;
  }> {
    const body = isRecord(input.body) ? input.body : {};
    const rawBody =
      input.rawBody?.toString('utf8') ??
      (Object.keys(body).length ? JSON.stringify(body) : '');

    const signature = this.verifySignature(
      rawBody,
      body,
      headerValue(input.headers['x-zevent-signature']),
    );
    const eventName = asString(body.event_name);
    const numRetry = parseNonNegativeInt(
      headerValue(input.headers['num_retry'] ?? input.headers['num-retry']),
    );

    let duplicate = false;
    let eventId: string | null = null;
    try {
      const stored = await this.prismaService.zaloWebhookEvent.create({
        data: {
          bodyHash: createHash('sha256').update(rawBody, 'utf8').digest('hex'),
          eventName,
          appId: asString(body.app_id),
          oaId: asString(body.oa_id),
          numRetry,
          signatureStatus: signature.status,
          signatureVariant: signature.variant,
          headersJson: pickHeaders(input.headers),
          rawBody,
        },
        select: { id: true },
      });
      eventId = stored.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        duplicate = true;
      } else {
        throw error;
      }
    }

    // A retried (duplicate) event was already handled when it first arrived.
    let processingResult: string | null = null;
    if (eventId) {
      processingResult = await this.process(body, signature);
      if (processingResult) {
        await this.prismaService.zaloWebhookEvent.update({
          where: { id: eventId },
          data: { processingResult: processingResult.slice(0, 255) },
        });
      }
    }

    // Metadata only: bodies carry phone numbers and message text.
    this.logger.log(
      `[Zalo webhook] event=${eventName ?? '-'} signature=${signature.status}` +
        `${signature.variant ? `(${signature.variant})` : ''}` +
        ` retry=${numRetry ?? 0} duplicate=${duplicate}` +
        ` result=${processingResult ?? '-'}`,
    );

    return { duplicate, signature, processingResult };
  }

  private async process(
    body: Record<string, unknown>,
    signature: ZaloSignatureCheck,
  ): Promise<string | null> {
    if (body.event_name !== 'user_received_message') {
      return null;
    }
    const message = isRecord(body.message) ? body.message : {};
    if (message.delivery_time === undefined || message.delivery_time === null) {
      return ZALO_EVENT_RESULT.IGNORED_NOT_ZNS;
    }
    // Never touch MessageLog on an event we cannot prove came from Zalo.
    if (signature.status !== 'VALID') {
      return `${ZALO_EVENT_RESULT.IGNORED_UNVERIFIED}: ${signature.status}`;
    }

    try {
      const result = await this.zaloDeliveryWebhookService.recordDelivery(
        body as ZaloDeliveryWebhookPayload,
      );
      return result.duplicate
        ? ZALO_EVENT_RESULT.DELIVERY_DUPLICATE
        : ZALO_EVENT_RESULT.DELIVERY_RECORDED;
    } catch (error) {
      // Unknown msg_id, OA/tracking mismatch, invalid delivery_time...
      if (error instanceof HttpException) {
        return `${ZALO_EVENT_RESULT.DELIVERY_REJECTED}: ${error.message}`;
      }
      this.logger.error(
        `[Zalo webhook] delivery processing failed: ${String(error)}`,
      );
      return `${ZALO_EVENT_RESULT.DELIVERY_FAILED}: ${String(error)}`;
    }
  }

  verifySignature(
    rawBody: string,
    body: Record<string, unknown>,
    signatureHeader: string | undefined,
  ): ZaloSignatureCheck {
    const secret = this.configService.get<string>('zalo.oaSecretKey');
    if (!secret) {
      return { status: 'NOT_CONFIGURED', variant: null };
    }

    const received = signatureHeader
      ?.trim()
      .replace(/^mac\s*=\s*/i, '')
      .toLowerCase();
    if (!received) {
      return { status: 'MISSING', variant: null };
    }

    const appId =
      asString(body.app_id) ??
      this.configService.get<string>('zalo.appId') ??
      '';
    const timestamp =
      typeof body.timestamp === 'number' || typeof body.timestamp === 'string'
        ? String(body.timestamp)
        : '';

    const candidates: Array<['raw' | 'reserialized', string]> = [
      ['raw', rawBody],
      ['reserialized', JSON.stringify(body)],
    ];
    for (const [variant, data] of candidates) {
      const expected = createHash('sha256')
        .update(`${appId}${data}${timestamp}${secret}`, 'utf8')
        .digest('hex');
      if (safeEqual(expected, received)) {
        return { status: 'VALID', variant };
      }
    }

    return { status: 'INVALID', variant: null };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseNonNegativeInt(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function pickHeaders(headers: HeaderBag): Prisma.InputJsonObject {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const first = headerValue(value);
    if (first !== undefined && KEPT_HEADER.test(name.toLowerCase())) {
      kept[name.toLowerCase()] = first;
    }
  }
  return kept;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
