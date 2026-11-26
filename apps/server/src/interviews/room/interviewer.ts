import type { TierBudget } from '../budget.js';
import type { ChatMessage, InterviewLogger, LlmUsage } from '../llm.js';
import type { GroqClient } from '../groq-client.js';

export type RoomChunk = { type: 'text'; text: string } | { type: 'usage'; usage: LlmUsage };

export interface RoomStreamOptions {
  signal: AbortSignal;
  /** Epoch ms after which waiting for rate-limit capacity is pointless. */
  deadline?: number;
  /** Prompt estimate + completion cap, reserved against the model's per-minute budget. */
  reserveTokens: number;
  onWait?: (until: Date) => void;
}

/** The live interviewer's voice: Groq in production, scripted or fake in tests. */
export interface RoomInterviewer {
  stream(messages: ChatMessage[], opts: RoomStreamOptions): AsyncIterable<RoomChunk>;
}

export class GroqRoomInterviewer implements RoomInterviewer {
  constructor(
    private readonly client: Pick<GroqClient, 'chatStream'>,
    private readonly budget: TierBudget,
    private readonly log?: InterviewLogger,
  ) {}

  stream(messages: ChatMessage[], opts: RoomStreamOptions): AsyncIterable<RoomChunk> {
    this.log?.info({ reserve: opts.reserveTokens }, 'room_turn_request');
    return this.client.chatStream(
      {
        model: this.budget.roomModel,
        messages,
        reasoningEffort: this.budget.roomEffort,
        maxCompletionTokens: this.budget.roomMaxOut,
      },
      {
        signal: opts.signal,
        timeoutMs: this.budget.roomTurnTimeoutMs,
        reserveTokens: opts.reserveTokens,
        deadline: opts.deadline,
        onWait: opts.onWait,
      },
    );
  }
}
