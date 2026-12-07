import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { SettlePaymentDto } from './dto/settle-payment.dto.js';
import {
  isPaymentPurpose,
  paymentPurposes,
  purposeRemaining,
  validatePaymentBalances,
} from './payment-purpose.js';

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveJob(jobId: number, accountId: number) {
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, account_id: accountId },
      include: { payments: true },
    });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  private validateBankName(
    mode: string,
    bankName: string | undefined,
    action: 'payment' | 'refund',
  ) {
    if (mode === 'transfer' && !bankName?.trim()) {
      throw new BadRequestException(
        `bank_name is required for transfer ${action}s`,
      );
    }
  }

  private ensurePurposesAssigned(payments: { purpose: string | null }[]): void {
    if (payments.some((payment) => payment.purpose === null)) {
      throw new BadRequestException(
        'Assign a purpose to existing payments and refunds before recording another payment or refund',
      );
    }
  }

  async listForJob(jobId: number, user: AuthenticatedUser) {
    await this.resolveJob(jobId, user.accountId);

    const payments = await this.prisma.payment.findMany({
      where: { job_id: jobId },
      orderBy: [{ paid_at: 'asc' }, { id: 'asc' }],
    });

    return { data: payments };
  }

  async addPayment(
    jobId: number,
    user: AuthenticatedUser,
    dto: CreatePaymentDto,
  ) {
    this.validateBankName(dto.mode, dto.bank_name, 'payment');
    const transactionId = randomUUID();

    return this.prisma
      .$transaction(
        async (tx) => {
          const job = await tx.job.findFirst({
            where: { id: jobId, account_id: user.accountId },
            include: { payments: true },
          });
          if (!job) throw new NotFoundException('Job not found');
          if (job.status === 'cancelled') {
            throw new BadRequestException(
              'Cannot add payment to a cancelled job',
            );
          }

          this.ensurePurposesAssigned(job.payments);
          validatePaymentBalances(job, [
            ...job.payments,
            {
              type: 'payment',
              purpose: dto.purpose,
              amount: dto.amount,
            },
          ]);

          return tx.payment.create({
            data: {
              job_id: jobId,
              type: 'payment',
              purpose: dto.purpose,
              transaction_id: transactionId,
              amount: dto.amount,
              mode: dto.mode,
              bank_name: dto.bank_name?.trim() ?? null,
              note: dto.note ?? null,
              reference: dto.reference ?? null,
              ...(dto.paid_at && { paid_at: new Date(dto.paid_at) }),
            },
          });
        },
        { isolationLevel: 'Serializable' },
      )
      .then((payment) => ({
        message: 'Payment recorded successfully',
        data: payment,
      }));
  }

  async settleRemaining(
    jobId: number,
    user: AuthenticatedUser,
    dto: SettlePaymentDto,
  ) {
    this.validateBankName(dto.mode, dto.bank_name, 'payment');
    const transactionId = randomUUID();

    const payments = await this.prisma.$transaction(
      async (tx) => {
        const job = await tx.job.findFirst({
          where: { id: jobId, account_id: user.accountId },
          include: { payments: true },
        });
        if (!job) throw new NotFoundException('Job not found');
        if (job.status === 'cancelled') {
          throw new BadRequestException('Cannot settle a cancelled job');
        }

        this.ensurePurposesAssigned(job.payments);
        validatePaymentBalances(job, job.payments);

        const amounts = paymentPurposes
          .map((purpose) => ({
            purpose,
            amount: purposeRemaining(job, job.payments, purpose),
          }))
          .filter(({ amount }) => amount > 0);

        if (amounts.length === 0) {
          throw new BadRequestException(
            'There is no remaining balance to settle',
          );
        }

        const createdPayments: typeof job.payments = [];
        for (const { purpose, amount } of amounts) {
          createdPayments.push(
            await tx.payment.create({
              data: {
                job_id: jobId,
                type: 'payment',
                purpose,
                transaction_id: transactionId,
                amount,
                mode: dto.mode,
                bank_name: dto.bank_name?.trim() ?? null,
                note: dto.note ?? null,
                reference: dto.reference ?? null,
                ...(dto.paid_at && { paid_at: new Date(dto.paid_at) }),
              },
            }),
          );
        }
        return createdPayments;
      },
      { isolationLevel: 'Serializable' },
    );

    return {
      message: 'Remaining job balance settled successfully',
      data: {
        transaction_id: transactionId,
        total_amount: payments.reduce(
          (total, payment) => total + payment.amount,
          0,
        ),
        payments,
      },
    };
  }

  async addRefund(
    jobId: number,
    user: AuthenticatedUser,
    dto: CreatePaymentDto,
  ) {
    this.validateBankName(dto.mode, dto.bank_name, 'refund');
    const transactionId = randomUUID();

    return this.prisma
      .$transaction(
        async (tx) => {
          const job = await tx.job.findFirst({
            where: { id: jobId, account_id: user.accountId },
            include: { payments: true },
          });
          if (!job) throw new NotFoundException('Job not found');

          this.ensurePurposesAssigned(job.payments);
          validatePaymentBalances(job, [
            ...job.payments,
            {
              type: 'refund',
              purpose: dto.purpose,
              amount: dto.amount,
            },
          ]);

          return tx.payment.create({
            data: {
              job_id: jobId,
              type: 'refund',
              purpose: dto.purpose,
              transaction_id: transactionId,
              amount: dto.amount,
              mode: dto.mode,
              bank_name: dto.bank_name?.trim() ?? null,
              note: dto.note ?? null,
              reference: dto.reference ?? null,
              ...(dto.paid_at && { paid_at: new Date(dto.paid_at) }),
            },
          });
        },
        { isolationLevel: 'Serializable' },
      )
      .then((payment) => ({
        message: 'Refund recorded successfully',
        data: payment,
      }));
  }

  async update(
    id: number,
    user: AuthenticatedUser,
    dto: Partial<CreatePaymentDto>,
  ) {
    return this.prisma
      .$transaction(
        async (tx) => {
          const payment = await tx.payment.findFirst({
            where: { id },
            include: { job: { include: { payments: true } } },
          });

          if (!payment || payment.job.account_id !== user.accountId) {
            throw new NotFoundException('Payment not found');
          }

          const mode = dto.mode ?? payment.mode;
          const bankName =
            'bank_name' in dto ? dto.bank_name : payment.bank_name;
          this.validateBankName(mode, bankName ?? undefined, payment.type);

          if (
            dto.amount !== undefined &&
            (!Number.isInteger(dto.amount) || dto.amount < 1)
          ) {
            throw new BadRequestException('amount must be a positive integer');
          }
          if (dto.purpose !== undefined && !isPaymentPurpose(dto.purpose)) {
            throw new BadRequestException('purpose is invalid');
          }

          const purpose = dto.purpose ?? payment.purpose;
          if (
            purpose === null &&
            (dto.amount !== undefined || dto.purpose !== undefined)
          ) {
            throw new BadRequestException(
              'purpose is required when changing a payment amount or purpose',
            );
          }

          if (dto.amount !== undefined || dto.purpose !== undefined) {
            const revisedPayments = payment.job.payments.map((entry) =>
              entry.id === id
                ? {
                    ...entry,
                    amount: dto.amount ?? entry.amount,
                    purpose,
                  }
                : entry,
            );
            validatePaymentBalances(payment.job, revisedPayments);
          }

          return tx.payment.update({
            where: { id },
            data: {
              ...(dto.amount !== undefined && { amount: dto.amount }),
              ...(dto.purpose !== undefined && { purpose: dto.purpose }),
              ...(dto.mode && { mode: dto.mode }),
              ...('bank_name' in dto && {
                bank_name: dto.bank_name?.trim() ?? null,
              }),
              ...('note' in dto && { note: dto.note ?? null }),
              ...('reference' in dto && { reference: dto.reference ?? null }),
              ...(dto.paid_at && { paid_at: new Date(dto.paid_at) }),
            },
          });
        },
        { isolationLevel: 'Serializable' },
      )
      .then((updated) => ({
        message: 'Payment updated successfully',
        data: updated,
      }));
  }

  async delete(id: number, user: AuthenticatedUser) {
    return this.prisma.$transaction(
      async (tx) => {
        const payment = await tx.payment.findFirst({
          where: { id },
          include: { job: { include: { payments: true } } },
        });

        if (!payment || payment.job.account_id !== user.accountId) {
          throw new NotFoundException('Payment not found');
        }

        const remainingPayments = payment.job.payments.filter(
          (entry) => entry.id !== id,
        );
        validatePaymentBalances(payment.job, remainingPayments);

        await tx.payment.delete({ where: { id } });
        return { message: 'Payment deleted successfully' };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
