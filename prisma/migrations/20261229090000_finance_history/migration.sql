BEGIN;
-- DropForeignKey
ALTER TABLE "Expense" DROP CONSTRAINT "Expense_accountId_fkey";

-- DropForeignKey
ALTER TABLE "Income" DROP CONSTRAINT "Income_accountId_fkey";

-- DropForeignKey
ALTER TABLE "RecurringTransaction" DROP CONSTRAINT "RecurringTransaction_accountId_fkey";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_accountId_fkey";

-- AlterTable
ALTER TABLE "Goal" ADD COLUMN     "accountId" TEXT;

-- AlterTable
ALTER TABLE "TaxRecord" ADD COLUMN     "paymentId" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'estimated';

-- CreateTable
CREATE TABLE "AccountMovement" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceId" TEXT,
    "label" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "delta" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transfer" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "sent" DECIMAL(14,2) NOT NULL,
    "received" DECIMAL(14,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "goalId" TEXT,

    CONSTRAINT "Transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostedOccurrence" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "entryId" TEXT NOT NULL,

    CONSTRAINT "PostedOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportedBundle" (
    "userId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,

    CONSTRAINT "ImportedBundle_pkey" PRIMARY KEY ("userId","digest")
);

-- CreateTable
CREATE TABLE "SentReminder" (
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SentReminder_pkey" PRIMARY KEY ("userId","eventId","startAt")
);

-- CreateIndex
CREATE INDEX "AccountMovement_userId_accountId_createdAt_idx" ON "AccountMovement"("userId", "accountId", "createdAt");

-- CreateIndex
CREATE INDEX "Transfer_userId_date_idx" ON "Transfer"("userId", "date");

-- CreateIndex
CREATE INDEX "PostedOccurrence_userId_entryId_idx" ON "PostedOccurrence"("userId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "PostedOccurrence_userId_kind_scheduleId_date_key" ON "PostedOccurrence"("userId", "kind", "scheduleId", "date");

-- Keep the most recent version of each occurrence.
DELETE FROM "CalendarEvent" a USING "CalendarEvent" b
WHERE a."userId" = b."userId" AND a."seriesId" = b."seriesId"
  AND a."overrideDate" = b."overrideDate"
  AND (a."updatedAt", a.id) < (b."updatedAt", b.id);

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEvent_userId_seriesId_overrideDate_key" ON "CalendarEvent"("userId", "seriesId", "overrideDate");

-- CreateIndex
CREATE UNIQUE INDEX "TaxRecord_paymentId_key" ON "TaxRecord"("paymentId");

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxRecord" ADD CONSTRAINT "TaxRecord_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Income" ADD CONSTRAINT "Income_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringTransaction" ADD CONSTRAINT "RecurringTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMovement" ADD CONSTRAINT "AccountMovement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMovement" ADD CONSTRAINT "AccountMovement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_toId_fkey" FOREIGN KEY ("toId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostedOccurrence" ADD CONSTRAINT "PostedOccurrence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportedBundle" ADD CONSTRAINT "ImportedBundle_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentReminder" ADD CONSTRAINT "SentReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY "userId" ORDER BY "updatedAt" DESC, id DESC) AS position
  FROM "FinancialAccount" WHERE "isDefault"
)
UPDATE "FinancialAccount" SET "isDefault" = false
WHERE id IN (SELECT id FROM ranked WHERE position > 1);
CREATE UNIQUE INDEX "FinancialAccount_one_default" ON "FinancialAccount" ("userId") WHERE "isDefault";

UPDATE "TaxRecord" SET status = 'review';
INSERT INTO "AccountMovement" (id, "userId", "accountId", kind, label, date, amount, currency, delta)
SELECT 'opening-' || id, "userId", id, 'opening', 'Opening balance', CURRENT_TIMESTAMP, balance, currency, balance
FROM "FinancialAccount";
COMMIT;
