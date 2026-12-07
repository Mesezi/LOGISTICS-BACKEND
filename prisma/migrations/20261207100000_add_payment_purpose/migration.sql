CREATE TYPE "PaymentPurpose" AS ENUM ('office_fee', 'partner', 'sublet', 'park_waybill');

ALTER TABLE "payments"
ADD COLUMN "purpose" "PaymentPurpose";
