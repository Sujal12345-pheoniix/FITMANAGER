-- CreateEnum
CREATE TYPE "CheckInMethod" AS ENUM ('MANUAL', 'QR');

-- CreateEnum
CREATE TYPE "CheckOutSource" AS ENUM ('STAFF', 'AUTO');

-- CreateEnum
CREATE TYPE "TrainingSessionStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "cardIssuedAt" TIMESTAMPTZ(3),
ADD COLUMN     "cardVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "autoCheckoutHours" INTEGER NOT NULL DEFAULT 4;

-- CreateTable
CREATE TABLE "CheckIn" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "subscriptionId" UUID,
    "checkInAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "localDate" DATE NOT NULL,
    "checkOutAt" TIMESTAMPTZ(3),
    "checkOutSource" "CheckOutSource",
    "method" "CheckInMethod" NOT NULL,
    "overrideReason" TEXT,
    "overriddenProblem" TEXT,
    "recordedById" UUID,
    "checkedOutById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trainer" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "specializations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bio" TEXT NOT NULL DEFAULT '',
    "homeBranchId" UUID NOT NULL,
    "joinedOn" DATE NOT NULL,
    "monthlySalary" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sessionRate" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Trainer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainerShift" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "trainerId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainerShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainerAssignment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "trainerId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdById" UUID,
    "endedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainerAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingSession" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "trainerId" UUID NOT NULL,
    "memberId" UUID,
    "branchId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "startMinute" INTEGER,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "status" "TrainingSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "rate" DECIMAL(12,2) NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "payoutId" UUID,
    "recordedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TrainingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainerPayout" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "trainerId" UUID NOT NULL,
    "month" DATE NOT NULL,
    "salary" DECIMAL(12,2) NOT NULL,
    "sessionCount" INTEGER NOT NULL,
    "sessionAmount" DECIMAL(12,2) NOT NULL,
    "adjustment" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "adjustmentNote" TEXT NOT NULL DEFAULT '',
    "total" DECIMAL(12,2) NOT NULL,
    "expenseId" UUID NOT NULL,
    "voidedAt" TIMESTAMPTZ(3),
    "voidReason" TEXT,
    "recordedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainerPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseCategory" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "systemKey" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "expenseDate" DATE NOT NULL,
    "vendor" TEXT NOT NULL DEFAULT '',
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "recordedById" UUID,
    "voidedAt" TIMESTAMPTZ(3),
    "voidReason" TEXT,
    "voidedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAttachment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "expenseId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploadedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CheckIn_tenantId_branchId_checkInAt_idx" ON "CheckIn"("tenantId", "branchId", "checkInAt");

-- CreateIndex
CREATE INDEX "CheckIn_tenantId_memberId_checkInAt_idx" ON "CheckIn"("tenantId", "memberId", "checkInAt");

-- CreateIndex
CREATE INDEX "CheckIn_tenantId_localDate_idx" ON "CheckIn"("tenantId", "localDate");

-- CreateIndex
CREATE UNIQUE INDEX "CheckIn_tenantId_id_key" ON "CheckIn"("tenantId", "id");

-- CreateIndex
CREATE INDEX "Trainer_tenantId_homeBranchId_idx" ON "Trainer"("tenantId", "homeBranchId");

-- CreateIndex
CREATE UNIQUE INDEX "Trainer_tenantId_id_key" ON "Trainer"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Trainer_tenantId_userId_key" ON "Trainer"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "TrainerShift_tenantId_trainerId_idx" ON "TrainerShift"("tenantId", "trainerId");

-- CreateIndex
CREATE INDEX "TrainerAssignment_tenantId_trainerId_idx" ON "TrainerAssignment"("tenantId", "trainerId");

-- CreateIndex
CREATE INDEX "TrainerAssignment_tenantId_memberId_idx" ON "TrainerAssignment"("tenantId", "memberId");

-- CreateIndex
CREATE INDEX "TrainingSession_tenantId_trainerId_date_idx" ON "TrainingSession"("tenantId", "trainerId", "date");

-- CreateIndex
CREATE INDEX "TrainingSession_tenantId_memberId_idx" ON "TrainingSession"("tenantId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingSession_tenantId_id_key" ON "TrainingSession"("tenantId", "id");

-- CreateIndex
CREATE INDEX "TrainerPayout_tenantId_trainerId_month_idx" ON "TrainerPayout"("tenantId", "trainerId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "TrainerPayout_tenantId_id_key" ON "TrainerPayout"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "TrainerPayout_tenantId_expenseId_key" ON "TrainerPayout"("tenantId", "expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategory_tenantId_id_key" ON "ExpenseCategory"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategory_tenantId_name_key" ON "ExpenseCategory"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategory_tenantId_systemKey_key" ON "ExpenseCategory"("tenantId", "systemKey");

-- CreateIndex
CREATE INDEX "Expense_tenantId_expenseDate_idx" ON "Expense"("tenantId", "expenseDate");

-- CreateIndex
CREATE INDEX "Expense_tenantId_categoryId_idx" ON "Expense"("tenantId", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "Expense_tenantId_id_key" ON "Expense"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseAttachment_storageKey_key" ON "ExpenseAttachment"("storageKey");

-- CreateIndex
CREATE INDEX "ExpenseAttachment_tenantId_expenseId_idx" ON "ExpenseAttachment"("tenantId", "expenseId");

-- AddForeignKey
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_tenantId_subscriptionId_fkey" FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "Subscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_tenantId_homeBranchId_fkey" FOREIGN KEY ("tenantId", "homeBranchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerShift" ADD CONSTRAINT "TrainerShift_tenantId_trainerId_fkey" FOREIGN KEY ("tenantId", "trainerId") REFERENCES "Trainer"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerShift" ADD CONSTRAINT "TrainerShift_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerAssignment" ADD CONSTRAINT "TrainerAssignment_tenantId_trainerId_fkey" FOREIGN KEY ("tenantId", "trainerId") REFERENCES "Trainer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerAssignment" ADD CONSTRAINT "TrainerAssignment_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_tenantId_trainerId_fkey" FOREIGN KEY ("tenantId", "trainerId") REFERENCES "Trainer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "Member"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_tenantId_payoutId_fkey" FOREIGN KEY ("tenantId", "payoutId") REFERENCES "TrainerPayout"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerPayout" ADD CONSTRAINT "TrainerPayout_tenantId_trainerId_fkey" FOREIGN KEY ("tenantId", "trainerId") REFERENCES "Trainer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainerPayout" ADD CONSTRAINT "TrainerPayout_tenantId_expenseId_fkey" FOREIGN KEY ("tenantId", "expenseId") REFERENCES "Expense"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseCategory" ADD CONSTRAINT "ExpenseCategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tenantId_categoryId_fkey" FOREIGN KEY ("tenantId", "categoryId") REFERENCES "ExpenseCategory"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_tenantId_expenseId_fkey" FOREIGN KEY ("tenantId", "expenseId") REFERENCES "Expense"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- hand-written constraints (ADR-11)

-- One open visit per member: two desks checking the same member in at once cannot both succeed.
CREATE UNIQUE INDEX "CheckIn_one_open_per_member"
  ON "CheckIn" ("tenantId", "memberId") WHERE "checkOutAt" IS NULL;
-- "Present now" reads open visits per branch.
CREATE INDEX "CheckIn_open_by_branch" ON "CheckIn" ("tenantId", "branchId") WHERE "checkOutAt" IS NULL;
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_times_check" CHECK ("checkOutAt" IS NULL OR "checkOutAt" >= "checkInAt");
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_checkout_source_check"
  CHECK (("checkOutAt" IS NULL) = ("checkOutSource" IS NULL));
ALTER TABLE "CheckIn" ADD CONSTRAINT "CheckIn_override_check"
  CHECK ("overrideReason" IS NULL OR length(btrim("overrideReason")) > 0);

ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_auto_checkout_check" CHECK ("autoCheckoutHours" BETWEEN 1 AND 24);
ALTER TABLE "Member" ADD CONSTRAINT "Member_card_version_check" CHECK ("cardVersion" >= 1);

ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_pay_check" CHECK ("monthlySalary" >= 0 AND "sessionRate" >= 0);

ALTER TABLE "TrainerShift" ADD CONSTRAINT "TrainerShift_time_check"
  CHECK ("weekday" BETWEEN 1 AND 7 AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute");

-- One current trainer per member.
CREATE UNIQUE INDEX "TrainerAssignment_one_open_per_member"
  ON "TrainerAssignment" ("tenantId", "memberId") WHERE "endDate" IS NULL;
ALTER TABLE "TrainerAssignment" ADD CONSTRAINT "TrainerAssignment_dates_check"
  CHECK ("endDate" IS NULL OR "endDate" >= "startDate");

ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_values_check"
  CHECK ("rate" >= 0 AND "durationMinutes" BETWEEN 5 AND 600
         AND ("startMinute" IS NULL OR "startMinute" BETWEEN 0 AND 1439));

-- One live payout per trainer and month; a voided one can be recorded again.
CREATE UNIQUE INDEX "TrainerPayout_one_live_per_month"
  ON "TrainerPayout" ("tenantId", "trainerId", "month") WHERE "voidedAt" IS NULL;
ALTER TABLE "TrainerPayout" ADD CONSTRAINT "TrainerPayout_values_check"
  CHECK ("salary" >= 0 AND "sessionAmount" >= 0 AND "sessionCount" >= 0 AND "total" > 0
         AND "total" = "salary" + "sessionAmount" + "adjustment"
         AND EXTRACT(DAY FROM "month") = 1);

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_amount_check" CHECK ("amount" > 0);
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_void_check"
  CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_size_check" CHECK ("size" > 0);
