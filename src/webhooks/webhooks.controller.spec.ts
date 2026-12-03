import { WebhooksController } from './webhooks.controller';

// TopupsService pulls in ESM-only `uuid`, which Jest does not transform.
jest.mock('../topups/topups.service', () => ({ TopupsService: class {} }));

describe('WebhooksController Zalo events', () => {
  const receive = jest.fn();
  const controller = new WebhooksController(
    {} as never,
    {} as never,
    { receive } as never,
  );
  const req = {
    rawBody: Buffer.from('{"event_name":"x"}'),
    headers: { 'x-zevent-signature': 'abc' },
  };

  beforeEach(() => jest.clearAllMocks());

  it('passes the raw body and headers to the receiver and answers ok', async () => {
    receive.mockResolvedValue({ duplicate: false });

    await expect(
      controller.handleZaloEvents(req as never, { event_name: 'x' }),
    ).resolves.toEqual({ ok: true });
    expect(receive).toHaveBeenCalledWith({
      rawBody: req.rawBody,
      body: { event_name: 'x' },
      headers: req.headers,
    });
  });

  it('still answers ok when recording fails, so Zalo does not flag the webhook', async () => {
    receive.mockRejectedValue(new Error('db down'));

    await expect(
      controller.handleZaloEvents(req as never, {}),
    ).resolves.toEqual({ ok: true });
  });
});
