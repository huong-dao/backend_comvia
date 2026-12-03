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
  const prisma = { zaloWebhookEvent: { create } };
  const configValues: Record<string, string | undefined> = {};
  const config = { get: jest.fn((key: string) => configValues[key]) };
  const service = new ZaloEventWebhookService(prisma as never, config as never);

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
    create.mockResolvedValue({});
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
});
