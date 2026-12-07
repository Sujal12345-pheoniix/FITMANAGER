-- CreateEnum
CREATE TYPE "DurationUnit" AS ENUM ('DAY', 'WEEK', 'MONTH', 'YEAR');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED');

-- CreateEnum
CREATE TYPE "SubscriptionKind" AS ENUM ('NEW', 'RENEWAL');

-- CreateEnum
CREATE TYPE "SubscriptionState" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AdjustmentType" AS ENUM ('FREEZE', 'UNFREEZE', 'EXTENSION', 'CANCELLATION');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'GATEWAY', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'REVERSED');

-- CreateEnum
CREATE TYPE "RefundKind" AS ENUM ('REFUND', 'REVERSAL');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('CHARGE', 'PAYMENT', 'REFUND', 'WAIVER');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "memberSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "receiptPrefix" TEXT NOT NULL DEFAULT 'RCPT',
ADD COLUMN     "receiptSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "MembershipPlan" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "durationValue" INTEGER NOT NULL,
    "durationUnit" "DurationUnit" NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "registrationFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxRatePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxInclusive" BOOLEAN NOT NULL DEFAULT true,
    "allowDiscount" BOOLEAN NOT NULL DEFAULT true,
    "maxFreezeDays" INTEGER NOT NULL DEFAULT 0,
    "maxFreezeCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MembershipPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanBranch" (
    "tenantId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "branchId" UUID NOT NULL,

    CONSTRAINT "PlanBranch_pkey" PRIMARY KEY ("planId","branchId")
);

-- CreateTable
CREATE TABLE "Member" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "memberCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "dateOfBirth" DATE,
    "gender" "Gender",
    "address" TEXT NOT NULL DEFAULT '',
    "emergencyContactName" TEXT NOT NULL DEFAULT '',
    "emergencyContactPhone" TEXT,
    "homeBranchId" UUID NOT NULL,
    "joinedOn" DATE NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "suspendedAt" TIMESTAMPTZ(3),
    "suspendedReason" TEXT,
    "archivedAt" TIMESTAMPTZ(3),
    "archivedReason" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" "SubscriptionKind" NOT NULL,
    "previousSubscriptionId" UUID,
    "state" "SubscriptionState" NOT NULL DEFAULT 'ACTIVE',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "effectiveEndDate" DATE NOT NULL,
    "frozenFrom" DATE,
    "frozenUntil" DATE,
    "freezeCount" INTEGER NOT NULL DEFAULT 0,
    "freezeDays" INTEGER NOT NULL DEFAULT 0,
    "extensionDays" INTEGER NOT NULL DEFAULT 0,
    "planName" TEXT NOT NULL,
    "durationValue" INTEGER NOT NULL,
    "durationUnit" "DurationUnit" NOT NULL,
    "listPrice" DECIMAL(12,2) NOT NULL,
    "registrationFee" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL,
    "taxRatePercent" DECIMAL(5,2) NOT NULL,
    "taxInclusive" BOOLEAN NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL,
    "finalAmount" DECIMAL(12,2) NOT NULL,
    "maxFreezeDays" INTEGER NOT NULL,
    "maxFreezeCount" INTEGER NOT NULL,
    "amountPaid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountWaived" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountDue" DECIMAL(12,2) NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "soldById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionAdjustment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "type" "AdjustmentType" NOT NULL,
    "days" INTEGER,
    "fromDate" DATE,
    "toDate" DATE,
    "reason" TEXT NOT NULL,
    "actorUserId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "receiptNo" TEXT NOT NULL,
    "memberId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "refundedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "status" "PaymentStatus" NOT NULL DEFAULT 'COMPLETED',
    "paidAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "kind" "RefundKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "paymentId" UUID,
    "refundId" UUID,
    "type" "LedgerEntryType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "description" TEXT NOT NULL,
    "actorUserId" UUID,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "route" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MembershipPlan_tenantId_id_key" ON "MembershipPlan"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipPlan_tenantId_name_key" ON "MembershipPlan"("tenantId", "name");

-- CreateIndex
CREATE INDEX "PlanBranch_tenantId_branchId_idx" ON "PlanBranch"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "Member_tenantId_joinedOn_idx" ON "Member"("tenantId", "joinedOn");

-- CreateIndex
CREATE INDEX "Member_tenantId_homeBranchId_idx" ON "Member"("tenantId", "homeBranchId");

-- CreateIndex
CREATE UNIQUE INDEX "Member_tenantId_id_key" ON "Member"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Member_tenantId_memberCode_key" ON "Member"("tenantId", "memberCode");

-- CreateIndex
CREATE INDEX "Subscription_tenantId_memberId_startDate_idx" ON "Subscription"("tenantId", "memberId", "startDate");

-- CreateIndex
CREATE INDEX "Subscription_tenantId_effectiveEndDate_idx" ON "Subscription"("tenantId", "effectiveEndDate");

-- CreateIndex
CREATE INDEX "Subscription_tenantId_planId_idx" ON "Subscription"("tenantId", "planId");

-- CreateIndex
CREATE INDEX "Subscription_tenantId_createdAt_idx" ON "Subscription"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_tenantId_id_key" ON "Subscription"("tenantId", "id");

-- CreateIndex
CREATE INDEX "SubscriptionAdjustment_tenantId_subscriptionId_idx" ON "SubscriptionAdjustment"("tenantId", "subscriptionId");

-- CreateIndex
CREATE INDEX "Payment_tenantId_paidAt_idx" ON "Payment"("tenantId", "paidAt");

-- CreateIndex
CREATE INDEX "Payment_tenantId_memberId_idx" ON "Payment"("tenantId", "memberId");

-- CreateIndex
CREATE INDEX "Payment_tenantId_subscriptionId_idx" ON "Payment"("tenantId", "subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_tenantId_id_key" ON "Payment"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_tenantId_receiptNo_key" ON "Payment"("tenantId", "receiptNo");

-- CreateIndex
CREATE INDEX "Refund_tenantId_createdAt_idx" ON "Refund"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_tenantId_id_key" ON "Refund"("tenantId", "id");

-- CreateIndex
CREATE INDEX "LedgerEntry_tenantId_memberId_occurredAt_idx" ON "LedgerEntry"("tenantId", "memberId", "occurredAt");

-- CreateIndex
CREATE INDEX "LedgerEntry_tenantId_subscriptionId_idx" ON "LedgerEntry"("tenantId", "subscriptionId");

-- CreateIndex
CREATE INDEX "IdempotencyKey_createdAt_idx" ON "IdempotencyKey"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_tenantId_key_key" ON "IdempotencyKey"("tenantId", "key");

-- AddForeignKey
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanBranch" ADD CONSTRAINT "PlanBranch_tenantId_planId_fkey" FOREIGN KEY ("tenantId", "planId") REFERENCES "MembershipPlan"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanBranch" ADD CONSTRAINT "PlanBranch_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_tenantId_homeBranchId_fkey" FOREIGN KEY ("tenantId", "homeBranchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_planId_fkey" FOREIGN KEY ("tenantId", "planId") REFERENCES "MembershipPlan"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_soldById_fkey" FOREIGN KEY ("soldById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionAdjustment" ADD CONSTRAINT "SubscriptionAdjustment_tenantId_subscriptionId_fkey" FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "Subscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionAdjustment" ADD CONSTRAINT "SubscriptionAdjustment_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tenantId_subscriptionId_fkey" FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "Subscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_tenantId_paymentId_fkey" FOREIGN KEY ("tenantId", "paymentId") REFERENCES "Payment"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_tenantId_subscriptionId_fkey" FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "Subscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_tenantId_paymentId_fkey" FOREIGN KEY ("tenantId", "paymentId") REFERENCES "Payment"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_tenantId_refundId_fkey" FOREIGN KEY ("tenantId", "refundId") REFERENCES "Refund"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules Prisma cannot express (see ARCHITECTURE ADR-07/08).
-- Future `migrate dev` runs may propose dropping the indexes below: remove those
-- lines from the generated SQL before applying it.
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Plans
ALTER TABLE "MembershipPlan"
  ADD CONSTRAINT "MembershipPlan_amounts_check" CHECK (
    "price" >= 0 AND "registrationFee" >= 0
    AND "taxRatePercent" >= 0 AND "taxRatePercent" <= 100
    AND "durationValue" > 0 AND "maxFreezeDays" >= 0 AND "maxFreezeCount" >= 0
  );

-- Members: one live member per phone number per gym; fast name/phone search.
CREATE UNIQUE INDEX "Member_tenantId_phone_live_key"
  ON "Member" ("tenantId", "phone") WHERE "archivedAt" IS NULL;
CREATE INDEX "Member_fullName_trgm_idx" ON "Member" USING gin ("fullName" gin_trgm_ops);
CREATE INDEX "Member_phone_trgm_idx" ON "Member" USING gin ("phone" gin_trgm_ops);

-- Subscriptions
ALTER TABLE "Subscription"
  ADD CONSTRAINT "Subscription_dates_check" CHECK (
    "endDate" >= "startDate" AND "effectiveEndDate" >= "endDate"
    AND "freezeDays" >= 0 AND "extensionDays" >= 0 AND "freezeCount" >= 0
    AND ("frozenFrom" IS NULL) = ("frozenUntil" IS NULL)
    AND ("frozenFrom" IS NULL OR "frozenUntil" >= "frozenFrom")
  ),
  ADD CONSTRAINT "Subscription_amounts_check" CHECK (
    "listPrice" >= 0 AND "registrationFee" >= 0 AND "discount" >= 0
    AND "taxAmount" >= 0 AND "finalAmount" >= 0
    AND "amountPaid" >= 0 AND "amountWaived" >= 0 AND "amountDue" >= 0
    AND "amountDue" = "finalAmount" - "amountPaid" - "amountWaived"
  );

-- A member can never hold two live subscriptions covering the same day.
-- This also stops a double-submitted renewal from creating overlapping periods.
ALTER TABLE "Subscription"
  ADD CONSTRAINT "Subscription_no_overlap"
  EXCLUDE USING gist (
    "tenantId" WITH =,
    "memberId" WITH =,
    daterange("startDate", "effectiveEndDate", '[]') WITH &&
  ) WHERE ("state" <> 'CANCELLED');

-- Payments and refunds
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amounts_check" CHECK (
    "amount" > 0 AND "refundedAmount" >= 0 AND "refundedAmount" <= "amount"
  );
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amount_check" CHECK ("amount" > 0);
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_amount_check" CHECK ("amount" > 0);

-- The ledger is append-only.
CREATE FUNCTION fm_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'LedgerEntry is append-only (% rejected)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "LedgerEntry_append_only"
  BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION fm_ledger_immutable();
