ALTER TABLE "Expense" ADD COLUMN "monobankStatus" TEXT;
ALTER TABLE "Expense" ADD COLUMN "monobankDigest" TEXT;
CREATE UNIQUE INDEX "Expense_userId_monobankDigest_key" ON "Expense"("userId", "monobankDigest");
