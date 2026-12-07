ALTER TABLE "payments"
ADD COLUMN "transaction_id" UUID;

CREATE INDEX "payments_transaction_id_idx"
ON "payments"("transaction_id");
