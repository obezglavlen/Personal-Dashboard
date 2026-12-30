CREATE TABLE "MonobankLink" (
    "userId" TEXT NOT NULL,
    "bankId" TEXT NOT NULL,
    "cardLabel" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "startAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MonobankLink_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "MonobankLink_accountId_key" ON "MonobankLink"("accountId");
ALTER TABLE "MonobankLink" ADD CONSTRAINT "MonobankLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MonobankLink" ADD CONSTRAINT "MonobankLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
