import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { ZaloEventWebhookService } from './zalo-event-webhook.service';

const SECRET = 'oa-secret';
const APP_ID = 'zalo-app';

function mac(data: string, timestamp: string, appId = APP_ID) {
  return createHash('sha256')
    .update(`${appId}${data}${timestamp}${SECRET}`)
    .digest('hex');
}

type CreatedEvent = {
  bodyHash: string;
  eventName: string | null;
  appId: string | null;
  oaId: string | null;
  numRetry: number | null;
  signatureStatus: string;
  signatureVariant: string | null;
  headersJson: Record<string, string>;
  rawBody: string;
};

describe('ZaloEventWebhookService', () => {
  const create = jest.fn<Promise<unknown>, [{ data: CreatedEvent }]>();
  const update = jest.fn<
    Promise<unknown>,
    [{ where: { id: string }; data: { processingResult: string } }]
  >();
  const prisma = { zaloWebhookEvent: { create, update } };
  const configValues: Record<string, string | undefined> = {};
  const config = { get: jest.fn((key: string) => configValues[key]) };
  const recordDelivery = jest.fn();
  const service = new ZaloEventWebhookService(
    prisma as never,
    config as never,
    { recordDelivery } as never,
  );

  const event = {
    app_id: APP_ID,
    event_name: 'user_received_message',
    sender: { id: 'OA1' },
    recipient: { id: '84900000000' },
    message: { msg_id: 'm1', delivery_time: '1602960467432' },
    timestamp: '1602560967477',
  };
  // Zalo's bytes may differ from JSON.stringify (spacing, key order).
  const raw = JSON.stringify(event, null, 1);

  const stored = () => create.mock.calls[0][0].data;

  beforeEach(() => {
    jest.clearAllMocks();
    create.mockResolvedValue({ id: 'evt-1' });
    update.mockResolvedValue({});
    recordDelivery.mockResolvedValue({ ok: true, duplicate: false });
    configValues['zalo.oaSecretKey'] = SECRET;
    configValues['zalo.appId'] = APP_ID;
  });

  it('stores the event as VALID when the signature matches the raw body', async () => {
    const result = await service.receive({
      rawBody: Buffer.from(raw),
      body: event,
      headers: {
        'x-zevent-signature': mac(raw, event.timestamp),
        'content-type': 'application/json',
        authorization: 'should-not-be-kept',
      },
    });

    expect(result).toEqual({
      duplicate: false,
      signature: { status: 'VALID', variant: 'raw' },
      processingResult: 'DELIVERY_RECORDED',
    });
    expect(stored()).toMatchObject({
      eventName: 'user_received_message',
      appId: APP_ID,
      signatureStatus: 'VALID',
      signatureVariant: 'raw',
      rawBody: raw,
      bodyHash: createHash('sha256').update(raw).digest('hex'),
    });
    expect(stored().headersJson).toEqual({
      'x-zevent-signature': mac(raw, event.timestamp),
      'content-type': 'application/json',
    });
  });

  it('accepts a signature computed over the re-serialized body, upper-case or with a "mac=" prefix', async () => {
    const signature = `mac=${mac(JSON.stringify(event), event.timestamp).toUpperCase()}`;

    const result = await service.receive({
      rawBody: Buffer.from(raw),
      body: event,
      headers: { 'x-zevent-signature': signature },
    });

    expect(result.signature).toEqual({
      status: 'VALID',
      variant: 'reserialized',
    });
  });

  it('records INVALID for a wrong signature but still stores the event', async () => {
    const result = await service.receive({
      rawBody: Buffer.from(raw),
      body: event,
      headers: { 'x-zevent-signature': mac(raw, 'other-timestamp') },
    });

    expect(result.signature.status).toBe('INVALID');
    expect(stored().signatureStatus).toBe('INVALID');
  });

  it('records MISSING when Zalo sends no signature (e.g. the URL check)', async () => {
    const result = await service.receive({
      rawBody: Buffer.from('{}'),
      body: {},
      headers: {},
    });

    expect(result.signature.status).toBe('MISSING');
    expect(stored().eventName).toBeNull();
  });

  it('records NOT_CONFIGURED when ZALO_OA_SECRET_KEY is not set', async () => {
    configValues['zalo.oaSecretKey'] = undefined;

    const result = await service.receive({
      rawBody: Buffer.from(raw),
      body: event,
      headers: { 'x-zevent-signature': mac(raw, event.timestamp) },
    });

    expect(result.signature.status).toBe('NOT_CONFIGURED');
  });

  it('keeps the retry count and reports a retried event as a duplicate', async () => {
    create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const result = await service.receive({
      rawBody: Buffer.from(raw),
      body: event,
      headers: { num_retry: '2' },
    });

    expect(result.duplicate).toBe(true);
    expect(stored().numRetry).toBe(2);
  });

  it('rethrows storage errors other than a duplicate', async () => {
    create.mockRejectedValue(new Error('db down'));

    await expect(
      service.receive({ rawBody: Buffer.from(raw), body: event, headers: {} }),
    ).rejects.toThrow('db down');
  });

  it('falls back to the parsed body when the raw body is unavailable', async () => {
    const result = await service.receive({
      body: event,
      headers: {
        'x-zevent-signature': mac(JSON.stringify(event), event.timestamp),
      },
    });

    expect(result.signature.status).toBe('VALID');
    expect(stored().rawBody).toBe(JSON.stringify(event));
  });

  describe('ZNS delivery receipts', () => {
    const signed = (body: Record<string, unknown>) => {
      const bytes = JSON.stringify(body);
      return {
        rawBody: Buffer.from(bytes),
        body,
        headers: {
          'x-zevent-signature': mac(bytes, String(body.timestamp)),
          'x-zevent-server': 'ZNS',
        },
      };
    };
    const processingResultWritten = () => update.mock.calls[0]?.[0];

    it('records delivery for a verified user_received_message with delivery_time', async () => {
      const result = await service.receive(signed(event));

      expect(recordDelivery).toHaveBeenCalledWith(event);
      expect(result.processingResult).toBe('DELIVERY_RECORDED');
      expect(processingResultWritten()).toEqual({
        where: { id: 'evt-1' },
        data: { processingResult: 'DELIVERY_RECORDED' },
      });
    });

    it('never touches MessageLog when the signature is not VALID', async () => {
      const result = await service.receive({
        rawBody: Buffer.from(raw),
        body: event,
        headers: { 'x-zevent-signature': 'forged' },
      });

      expect(recordDelivery).not.toHaveBeenCalled();
      expect(result.processingResult).toBe('IGNORED_UNVERIFIED: INVALID');
    });

    it('ignores the OA follower-message receipt (same event name, no delivery_time)', async () => {
      const oaReceipt = {
        app_id: APP_ID,
        event_name: 'user_received_message',
        sender: { id: 'OA1' },
        recipient: { id: 'zalo-user-1' },
        message: { msg_id: 'm2' },
        timestamp: '1540363714911',
      };

      const result = await service.receive(signed(oaReceipt));

      expect(recordDelivery).not.toHaveBeenCalled();
      expect(result.processingResult).toBe('IGNORED_NOT_ZNS');
    });

    it('stores other events without processing them', async () => {
      const result = await service.receive(
        signed({ app_id: APP_ID, event_name: 'follow', timestamp: '1' }),
      );

      expect(recordDelivery).not.toHaveBeenCalled();
      expect(result.processingResult).toBeNull();
      expect(update).not.toHaveBeenCalled();
    });

    it('records why a receipt was rejected (e.g. unknown msg_id)', async () => {
      recordDelivery.mockRejectedValue(
        new BadRequestException('Unknown Zalo provider message'),
      );

      const result = await service.receive(signed(event));

      expect(result.processingResult).toBe(
        'DELIVERY_REJECTED: Unknown Zalo provider message',
      );
    });

    it('records an unexpected processing failure instead of throwing', async () => {
      recordDelivery.mockRejectedValue(new Error('db down'));

      const result = await service.receive(signed(event));

      expect(result.processingResult).toBe('DELIVERY_FAILED: Error: db down');
    });

    it('reports an already-recorded delivery as a duplicate', async () => {
      recordDelivery.mockResolvedValue({ ok: true, duplicate: true });

      const result = await service.receive(signed(event));

      expect(result.processingResult).toBe('DELIVERY_DUPLICATE');
    });

    it('does not process a retried event again', async () => {
      create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await service.receive(signed(event));

      expect(result.duplicate).toBe(true);
      expect(recordDelivery).not.toHaveBeenCalled();
    });
  });
});
