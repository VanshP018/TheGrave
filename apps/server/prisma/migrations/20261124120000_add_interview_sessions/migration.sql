-- CreateEnum
CREATE TYPE "InterviewKind" AS ENUM ('GITHUB');

-- CreateEnum
CREATE TYPE "InterviewSessionStatus" AS ENUM ('PREPARING', 'READY', 'LIVE', 'ENDED', 'DEBRIEFING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "InterviewPhase" AS ENUM ('INTRO', 'WALKTHROUGH', 'DEEP_DIVE', 'TRADEOFFS', 'QUALITY', 'CANDIDATE_QUESTIONS', 'WRAP_UP');

-- CreateEnum
CREATE TYPE "InterviewTurnRole" AS ENUM ('INTERVIEWER', 'CANDIDATE');

-- CreateTable
CREATE TABLE "InterviewSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "InterviewKind" NOT NULL DEFAULT 'GITHUB',
    "analysisId" UUID NOT NULL,
    "repoOwner" TEXT NOT NULL,
    "repoName" TEXT NOT NULL,
    "commitSha" TEXT,
    "level" "InterviewLevel" NOT NULL,
    "status" "InterviewSessionStatus" NOT NULL DEFAULT 'PREPARING',
    "phase" "InterviewPhase" NOT NULL DEFAULT 'INTRO',
    "durationSec" INTEGER NOT NULL DEFAULT 1500,
    "agenda" JSONB,
    "agendaIndex" INTEGER NOT NULL DEFAULT 0,
    "inputMode" TEXT,
    "turnCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "audioSeconds" INTEGER NOT NULL DEFAULT 0,
    "metrics" JSONB,
    "debrief" JSONB,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "InterviewSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewTurn" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "role" "InterviewTurnRole" NOT NULL,
    "phase" "InterviewPhase" NOT NULL,
    "agendaId" TEXT,
    "text" TEXT NOT NULL,
    "raw" TEXT,
    "note" TEXT,
    "actions" JSONB NOT NULL DEFAULT '[]',
    "interrupted" BOOLEAN NOT NULL DEFAULT false,
    "clientTurnId" UUID,
    "inputMode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterviewTurn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InterviewSession_userId_createdAt_idx" ON "InterviewSession"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "InterviewSession_analysisId_idx" ON "InterviewSession"("analysisId");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewTurn_sessionId_position_key" ON "InterviewTurn"("sessionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewTurn_sessionId_clientTurnId_key" ON "InterviewTurn"("sessionId", "clientTurnId");

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "InterviewAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewTurn" ADD CONSTRAINT "InterviewTurn_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "InterviewSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

