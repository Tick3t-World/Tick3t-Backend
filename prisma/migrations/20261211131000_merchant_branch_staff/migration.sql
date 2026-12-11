CREATE UNIQUE INDEX "merchant_members_id_merchantId_key" ON "merchant_members"("id","merchantId");
CREATE UNIQUE INDEX "merchant_branches_id_merchantId_key" ON "merchant_branches"("id","merchantId");
CREATE TABLE "merchant_branch_assignments" (
 "memberId" TEXT NOT NULL,
 "branchId" TEXT NOT NULL,
 "merchantId" TEXT NOT NULL,
 PRIMARY KEY ("memberId","branchId"),
 FOREIGN KEY ("memberId","merchantId") REFERENCES "merchant_members"("id","merchantId") ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY ("branchId","merchantId") REFERENCES "merchant_branches"("id","merchantId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "merchant_branch_assignments_branchId_merchantId_idx" ON "merchant_branch_assignments"("branchId","merchantId");
