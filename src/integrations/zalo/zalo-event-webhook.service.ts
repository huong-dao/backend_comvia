import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ZaloWebhookSignatureStatus } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

type HeaderBag = Record<string, string | string[] | undefined>;

export type ZaloSignatureCheck = {
  status: ZaloWebhookSignatureStatus;
  /** Which body serialization matched when VALID. */
  variant: 'raw' | 'reserialized' | null;
};

/** Headers worth keeping for diagnosis; everything else is dropped. */
const KEPT_HEADER =
  /^(x-zevent-.*|num_retry|num-retry|content-type|user-agent)$/;

/**
 * Receiver for events Zalo POSTs to the app's Webhook URL.
 *
 * Observe phase: every event is stored (deduplicated by body hash) with the
 * outcome of the X-ZEvent-Signature check, and nothing else happens. Zalo's
 * docs give `sha256(appId + data + timeStamp + OAsecretKey)` but leave the
 * exact bytes of `data` open, so both the raw body and a re-serialization are
 * tried and the matching one is recorded. Business handling (e.g.
 * user_received_message -> MessageLog.providerDeliveredAt) comes once real
 * traffic confirms the formula.
 */
@Injectable()
export class ZaloEventWebhookService {
  private readonly logger = new Logger(ZaloEventWebhookService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async receive(input: {
    rawBody?: Buffer;
    body: unknown;
    headers: HeaderBag;
  }): Promise<{ duplicate: boolean; signature: ZaloSignatureCheck }> {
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
    try {
      await this.prismaService.zaloWebhookEvent.create({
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
      });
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

    // Metadata only: bodies carry phone numbers and message text.
    this.logger.log(
      `[Zalo webhook] event=${eventName ?? '-'} signature=${signature.status}` +
        `${signature.variant ? `(${signature.variant})` : ''}` +
        ` retry=${numRetry ?? 0} duplicate=${duplicate}`,
    );

    return { duplicate, signature };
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
