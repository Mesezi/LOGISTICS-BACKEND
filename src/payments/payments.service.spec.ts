import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

describe('PaymentsService purpose balances', () => {
  let service: PaymentsService;
  const prisma = {
    $transaction: vi.fn(),
    job: { findFirst: vi.fn() },
    payment: {
      findMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
  const user: AuthenticatedUser = {
    userId: 7,
    accountId: 3,
    role: 'staff',
    clerkId: 'clerk-user',
  };
  const job = {
    id: 21,
    account_id: 3,
    status: 'pending',
    total: 4000,
    office_fee: 1500,
    partner_amount: 2500,
    sublet_amount: 0,
    park_waybill: 0,
    payments: [] as {
      id: number;
      type: 'payment' | 'refund';
      purpose: 'office_fee' | 'partner' | 'sublet' | 'park_waybill' | null;
      amount: number;
    }[],
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
    prisma.job.findFirst.mockResolvedValue({ ...job, payments: [] });
    prisma.payment.create.mockResolvedValue({ id: 5 });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(PaymentsService);
  });

  it('records a partial payment against its selected purpose', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [
        { id: 1, type: 'payment', purpose: 'office_fee', amount: 1000 },
      ],
    });

    await service.addPayment(21, user, {
      amount: 500,
      purpose: 'office_fee',
      mode: 'cash',
    });

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        job_id: 21,
        type: 'payment',
        purpose: 'office_fee',
        amount: 500,
      }),
    });
  });

  it('settles every outstanding purpose in one grouped operation', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [
        { id: 1, type: 'payment', purpose: 'office_fee', amount: 1000 },
        { id: 2, type: 'payment', purpose: 'partner', amount: 500 },
      ],
    });
    prisma.payment.create
      .mockResolvedValueOnce({ id: 5, amount: 500 })
      .mockResolvedValueOnce({ id: 6, amount: 2000 });

    const result = await service.settleRemaining(21, user, {
      mode: 'transfer',
      bank_name: 'Access Bank',
      reference: 'TRX-12345',
    });

    expect(result.data.total_amount).toBe(2500);
    expect(result.data.payments).toHaveLength(2);
    expect(prisma.payment.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          purpose: 'office_fee',
          amount: 500,
        }),
      }),
    );
    expect(prisma.payment.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          purpose: 'partner',
          amount: 2000,
        }),
      }),
    );
    expect(prisma.payment.create.mock.calls[0][0].data.transaction_id).toBe(
      prisma.payment.create.mock.calls[1][0].data.transaction_id,
    );
  });

  it('rejects a payment that exceeds the selected purpose balance', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [
        { id: 1, type: 'payment', purpose: 'office_fee', amount: 1000 },
      ],
    });

    await expect(
      service.addPayment(21, user, {
        amount: 501,
        purpose: 'office_fee',
        mode: 'cash',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('requires legacy payments to be classified before adding new transactions', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [{ id: 1, type: 'payment', purpose: null, amount: 1000 }],
    });

    await expect(
      service.addPayment(21, user, {
        amount: 500,
        purpose: 'office_fee',
        mode: 'cash',
      }),
    ).rejects.toThrow(/Assign a purpose/);
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('limits refunds to the net amount received for their purpose', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [
        { id: 1, type: 'payment', purpose: 'office_fee', amount: 1000 },
        { id: 2, type: 'payment', purpose: 'partner', amount: 1000 },
      ],
    });

    await expect(
      service.addRefund(21, user, {
        amount: 1001,
        purpose: 'office_fee',
        mode: 'cash',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('records a partial refund against the selected purpose', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      payments: [
        { id: 1, type: 'payment', purpose: 'office_fee', amount: 1000 },
      ],
    });

    await service.addRefund(21, user, {
      amount: 400,
      purpose: 'office_fee',
      mode: 'cash',
    });

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        job_id: 21,
        type: 'refund',
        purpose: 'office_fee',
        amount: 400,
      }),
    });
  });

  it('records park-waybill collections under their own purpose', async () => {
    prisma.job.findFirst.mockResolvedValue({
      ...job,
      partner_amount: 2100,
      park_waybill: 400,
      payments: [],
    });

    await service.addPayment(21, user, {
      amount: 400,
      purpose: 'park_waybill',
      mode: 'cash',
    });

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        purpose: 'park_waybill',
        amount: 400,
      }),
    });
  });
});
