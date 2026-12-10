import { Prisma, TopupStatus } from '@prisma/client';

jest.mock('../integrations/pay2s/pay2s.util', () => ({
  createPay2sCollectionLink: jest.fn(),
  verifyPay2sSignature: jest.fn(),
}));

import { TopupsService } from './topups.service';

describe('TopupsService callback lifecycle', () => {
  const topup = {
    id: 'topup-1',
    topupCode: 'COMVIA_TOPUP_1',
    ownerUserId: 'owner-1',
    workspaceId: 'workspace-1',
    status: TopupStatus.PENDING,
    amountExclVat: new Prisma.Decimal(100),
    vatAmount: new Prisma.Decimal(10),
    amountInclVat: new Prisma.Decimal(110),
  };

  function createService() {
    const tx = {
      paymentCallbackLog: {
        create: jest.fn().mockResolvedValue({ id: 'callback-1' }),
      },
      topupRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      walletAccount: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ balance: new Prisma.Decimal(0) }),
        update: jest.fn(),
      },
      walletTransaction: { create: jest.fn() },
      order: {
        create: jest
          .fn()
          .mockResolvedValue({ id: 'order-1', orderCode: 'ORD_1' }),
      },
      auditLog: { create: jest.fn() },
      $queryRaw: jest.fn(),
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const walletLedger = { lock: jest.fn() };
    const service = new TopupsService(
      prisma as never,
      {} as never,
      { write: jest.fn() } as never,
      walletLedger as never,
      {} as never,
      {} as never,
    );
    return { service, tx, walletLedger };
  }

  it('records the callback and only transitions a pending topup to paid', async () => {
    const { service, tx } = createService();

    await (service as any).creditTopupIfPending(
      topup,
      new Prisma.Decimal(110),
      'pay2s-event-1',
      'pay2s_ipn',
      { orderId: topup.topupCode },
    );

    expect(tx.paymentCallbackLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventId: 'pay2s-event-1',
          status: 'PAID',
        }),
      }),
    );
    expect(tx.topupRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: topup.id, status: 'PENDING' } }),
    );
  });

  it('records a verified failed callback and only fails a pending topup', async () => {
    const { service, tx } = createService();

    await (service as any).markTopupFailedIfPending(
      topup,
      'pay2s-event-2',
      'pay2s_ipn',
      { orderId: topup.topupCode, resultCode: 1 },
    );

    expect(tx.paymentCallbackLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventId: 'pay2s-event-2',
          status: 'FAILED',
        }),
      }),
    );
    expect(tx.topupRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: topup.id, status: 'PENDING' },
        data: { status: 'FAILED' },
      }),
    );
  });

  it('does not process a duplicate provider event twice', async () => {
    const { service, tx } = createService();
    const duplicate = Object.create(
      Prisma.PrismaClientKnownRequestError.prototype,
    ) as { code: string };
    duplicate.code = 'P2002';
    tx.paymentCallbackLog.create.mockRejectedValueOnce(duplicate);

    await (service as any).creditTopupIfPending(
      topup,
      new Prisma.Decimal(110),
      'pay2s-event-duplicate',
      'pay2s_ipn',
      { orderId: topup.topupCode },
    );

    expect(tx.topupRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('TopupsService Pay2S webhooks with real production payloads (2026-12-10)', () => {
  // Đơn COMVIA_TOPUP_D949FF2E, 550.000đ: Pay2S báo về cả 2 nhánh nhưng trước
  // bản sửa đều bị loại (nội dung bị ngân hàng nối thêm mã; IPN gửi số thay
  // vì chuỗi).
  const topup = {
    id: 'topup-d949',
    topupCode: 'COMVIA_TOPUP_D949FF2E',
    ownerUserId: 'owner-1',
    workspaceId: 'workspace-1',
    status: TopupStatus.PENDING,
    amountExclVat: new Prisma.Decimal(500_000),
    vatAmount: new Prisma.Decimal(50_000),
    amountInclVat: new Prisma.Decimal(550_000),
  };

  const bankTransaction = {
    id: 37975906,
    gateway: 'MBB',
    transactionDate: '2026-12-10 15:27:18',
    transactionNumber: 'FT26344408129058',
    accountNumber: '702888686',
    content: 'COMVIAD949FF2E 101226 15 27 17 6344ASCB02S74MGW 02S74MGW/121507',
    transferType: 'IN',
    transferAmount: 550000,
    checksum: '5a28d1eda2988f9528fa7a09fc24ceb3',
  };

  const ipn = {
    accessKey: 'access-key',
    amount: 550000,
    extraData: '',
    message: 'Paymentsuccessful',
    orderId: 'COMVIA_TOPUP_D949FF2E',
    orderInfo: 'COMVIAD949FF2E',
    orderType: 'pay2s',
    partnerCode: 'PAY2SPARTNER',
    payType: 'pay2s',
    requestId: 2423612,
    requestTrace: '5f7af99e-4eae-4553-92be-ba91c9ffdc10',
    responseTime: 1796891238977,
    resultCode: 0,
    transId: 'PAY2SJSC7A795B5033F9BEB4',
    m2signature: 'signature',
  };

  function createService() {
    const prisma = {
      topupRequest: { findUnique: jest.fn().mockResolvedValue(topup) },
    };
    const config = {
      get: jest.fn().mockReturnValue({
        apiKey: 'access-key',
        apiSecret: 'secret',
        webhookTokens: ['webhook-token'],
      }),
    };
    const subscriptionPayments = {
      handleBankTransaction: jest.fn(),
      handlePay2sIpn: jest.fn(),
    };
    const service = new TopupsService(
      prisma as never,
      config as never,
      { write: jest.fn() } as never,
      {} as never,
      {} as never,
      subscriptionPayments as never,
    );
    const credit = jest
      .spyOn(service as any, 'creditTopupIfPending')
      .mockResolvedValue({ status: 'success' });
    return { service, prisma, credit, subscriptionPayments };
  }

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('bank WebHook: credits the topup although MB appended its reference to the content', async () => {
    const { service, prisma, credit } = createService();

    const result = await service.handlePay2sBankTransactionWebhook(
      [bankTransaction],
      'Bearer webhook-token',
    );

    expect(result).toEqual({ success: true });
    expect(prisma.topupRequest.findUnique).toHaveBeenCalledWith({
      where: { topupCode: 'COMVIA_TOPUP_D949FF2E' },
    });
    expect(credit).toHaveBeenCalledWith(
      topup,
      new Prisma.Decimal(550_000),
      'FT26344408129058',
      'pay2s_bank_webhook',
      expect.anything(),
    );
  });

  it('bank WebHook: ignores company transfers without a Comvia code', async () => {
    const { service, prisma, credit } = createService();

    await service.handlePay2sBankTransactionWebhook(
      [{ ...bankTransaction, content: 'SFX6SIG1C', transferAmount: 33330000 }],
      'Bearer webhook-token',
    );

    expect(prisma.topupRequest.findUnique).not.toHaveBeenCalled();
    expect(credit).not.toHaveBeenCalled();
  });

  it('bank WebHook: routes a subscription code to SubscriptionPaymentsService', async () => {
    const { service, subscriptionPayments, credit } = createService();

    await service.handlePay2sBankTransactionWebhook(
      [{ ...bankTransaction, content: 'COMVIASUBAB12CD34 101226 15 27 17' }],
      'Bearer webhook-token',
    );

    expect(subscriptionPayments.handleBankTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ transactionNumber: 'FT26344408129058' }),
      'COMVIA_SUB_AB12CD34',
    );
    expect(credit).not.toHaveBeenCalled();
  });

  it('IPN: accepts numeric amount/requestId/responseTime and signs them as strings', async () => {
    const { service, credit } = createService();
    const verifyPay2sSignature = jest.mocked(
      jest.requireMock<{ verifyPay2sSignature: () => boolean }>(
        '../integrations/pay2s/pay2s.util',
      ).verifyPay2sSignature,
    );
    verifyPay2sSignature.mockReturnValue(true);

    const result = await service.handlePay2sWebhook(ipn);

    expect(result).toEqual({ success: true });
    expect(verifyPay2sSignature).toHaveBeenCalledWith(
      expect.objectContaining({
        accessKey: 'access-key',
        amount: '550000',
        requestId: '2423612',
        responseTime: '1796891238977',
        resultCode: '0',
      }),
      'signature',
      'secret',
    );
    expect(credit).toHaveBeenCalledWith(
      topup,
      new Prisma.Decimal(550_000),
      'PAY2SJSC7A795B5033F9BEB4',
      'pay2s_ipn',
      ipn,
    );
  });
});
