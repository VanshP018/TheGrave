import { describe, expect, it } from 'vitest';
import { TIER_PROFILES, resolveBudget } from '../src/interviews/budget.js';

const env = (over: Record<string, unknown> = {}) => ({
  GROQ_TIER: 'developer' as const,
  INTERVIEW_WRITER_EFFORT: undefined,
  INTERVIEW_DAILY_LIMIT: undefined,
  INTERVIEW_QUEUE_MAX: undefined,
  INTERVIEW_MAX_REQUEST_TOKENS: undefined,
  INTERVIEW_CONTEXT_TOKENS: undefined,
  INTERVIEW_TPM_BUDGET: undefined,
  INTERVIEW_DAILY_TOKENS: undefined,
  INTERVIEW_JOB_TIMEOUT_MS: undefined,
  ...over,
});

describe('room budget', () => {
  it.each(['developer', 'free'] as const)('the %s profile fits one request', (tier) => {
    const b = resolveBudget(env({ GROQ_TIER: tier }));
    expect(b.roomMaxIn + b.roomMaxOut).toBeLessThanOrEqual(b.maxRequestTokens);
    expect(b.roomEffort).toBe('low');
    expect(b).toEqual(TIER_PROFILES[tier]);
  });

  it('uses the spec numbers for the developer tier', () => {
    expect(TIER_PROFILES.developer).toMatchObject({
      roomMaxIn: 20_000,
      roomMaxOut: 1000,
      roomIndexTokens: 1500,
      roomPinnedTokens: 4500,
      roomHistoryTokens: 4000,
      roomTurnFileTokens: 5000,
      roomDailyLimit: 3,
      roomSessionTokens: 600_000,
      roomTurnTimeoutMs: 45_000,
      roomAgendaItems: 5,
    });
  });

  it('throws when the room settings cannot fit a request', () => {
    expect(() => resolveBudget(env({ INTERVIEW_MAX_REQUEST_TOKENS: 20_500 }))).toThrow(/room turn/);
    const free = env({ GROQ_TIER: 'free', INTERVIEW_MAX_REQUEST_TOKENS: 6000 });
    expect(() => resolveBudget(free)).toThrow(/room turn/);
  });

  it('takes the room model from the environment', () => {
    expect(resolveBudget(env({ INTERVIEW_ROOM_MODEL: 'openai/gpt-oss-20b' })).roomModel).toBe(
      'openai/gpt-oss-20b',
    );
  });
});
