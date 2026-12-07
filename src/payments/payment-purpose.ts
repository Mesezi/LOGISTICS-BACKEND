import { BadRequestException } from '@nestjs/common';
import type {
  PaymentPurpose,
  PaymentType,
} from '../generated/prisma/client.js';

export const paymentPurposes: readonly PaymentPurpose[] = [
  'office_fee',
  'partner',
  'sublet',
  'park_waybill',
];

export function isPaymentPurpose(value: unknown): value is PaymentPurpose {
  return paymentPurposes.some((purpose) => purpose === value);
}

export type PaymentBalanceJob = {
  office_fee: number;
  partner_amount: number;
  sublet_amount: number;
  park_waybill: number;
  total: number;
};

export type PaymentBalanceEntry = {
  type: PaymentType;
  purpose: PaymentPurpose | null;
  amount: number;
};

export function purposeCharge(
  job: PaymentBalanceJob,
  purpose: PaymentPurpose,
): number {
  switch (purpose) {
    case 'office_fee':
      return job.office_fee;
    case 'partner':
      return job.partner_amount;
    case 'sublet':
      return job.sublet_amount;
    case 'park_waybill':
      return job.park_waybill;
  }
}

export function purposeRemaining(
  job: PaymentBalanceJob,
  payments: PaymentBalanceEntry[],
  purpose: PaymentPurpose,
): number {
  return purposeCharge(job, purpose) - purposeNetReceived(payments, purpose);
}

export function purposeNetReceived(
  payments: PaymentBalanceEntry[],
  purpose: PaymentPurpose | null,
): number {
  return payments.reduce((total, payment) => {
    if (payment.purpose !== purpose) return total;
    return (
      total + (payment.type === 'payment' ? payment.amount : -payment.amount)
    );
  }, 0);
}

export function totalNetReceived(payments: PaymentBalanceEntry[]): number {
  return payments.reduce(
    (total, payment) =>
      total + (payment.type === 'payment' ? payment.amount : -payment.amount),
    0,
  );
}

export function validatePaymentBalances(
  job: PaymentBalanceJob,
  payments: PaymentBalanceEntry[],
): void {
  const totalReceived = totalNetReceived(payments);
  if (totalReceived < 0) {
    throw new BadRequestException('Refunds cannot exceed payments received');
  }
  if (totalReceived > job.total) {
    throw new BadRequestException(
      `Payments exceed the total job amount (${job.total})`,
    );
  }

  for (const purpose of paymentPurposes) {
    const netReceived = purposeNetReceived(payments, purpose);
    if (netReceived < 0) {
      throw new BadRequestException(
        `Refunds for ${purpose} cannot exceed payments received for that purpose`,
      );
    }

    const charge = purposeCharge(job, purpose);
    if (netReceived > charge) {
      throw new BadRequestException(
        `Payments for ${purpose} exceed the job amount for that purpose (${charge})`,
      );
    }
  }
}
