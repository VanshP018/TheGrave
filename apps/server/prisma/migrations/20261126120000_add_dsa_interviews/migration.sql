-- AlterEnum
ALTER TYPE "InterviewKind" ADD VALUE 'DSA';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InterviewPhase" ADD VALUE 'PROBLEM';
ALTER TYPE "InterviewPhase" ADD VALUE 'APPROACH';
ALTER TYPE "InterviewPhase" ADD VALUE 'CODING';
ALTER TYPE "InterviewPhase" ADD VALUE 'TESTING';
ALTER TYPE "InterviewPhase" ADD VALUE 'COMPLEXITY';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SubmissionKind" ADD VALUE 'INTERVIEW_RUN';
ALTER TYPE "SubmissionKind" ADD VALUE 'INTERVIEW_SUBMIT';

-- AlterTable
ALTER TABLE "InterviewSession" ADD COLUMN     "code" TEXT,
ADD COLUMN     "language" "Language",
ADD COLUMN     "problemId" UUID,
ADD COLUMN     "reportEmailedAt" TIMESTAMP(3),
ADD COLUMN     "runCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "signals" JSONB,
ADD COLUMN     "submissionId" UUID,
ALTER COLUMN "analysisId" DROP NOT NULL,
ALTER COLUMN "repoOwner" DROP NOT NULL,
ALTER COLUMN "repoName" DROP NOT NULL;

-- AlterTable
ALTER TABLE "InterviewTurn" ADD COLUMN     "codeSnapshot" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "InterviewSession_submissionId_key" ON "InterviewSession"("submissionId");

-- CreateIndex
CREATE INDEX "InterviewSession_userId_kind_createdAt_idx" ON "InterviewSession"("userId", "kind", "createdAt");

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

