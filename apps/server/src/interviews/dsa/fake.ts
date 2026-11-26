import type { ChatMessage } from '../llm.js';
import { keywordOf, stream } from '../room/fake-interviewer.js';
import type { RoomChunk } from '../room/interviewer.js';

/**
 * A deterministic DSA interviewer for E2E and offline development (INTERVIEW_MODEL=fake). It walks the phases in
 * order, uses every tag the real one can (present the problem, open the editor, point at a line, <next/>), and
 * quotes a word from the candidate's answer so a test can see the answer made the round trip.
 */
export function fakeDsaStream(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<RoomChunk> {
  const ctx = messages[messages.length - 1]!.content;
  const phase = /phase=([A-Z_]+)/.exec(ctx)?.[1] ?? 'INTRO';
  const changed = ctx.includes('phase_changed=true');
  const said = /<candidate_said>([\s\S]*?)<\/candidate_said>/.exec(ctx)?.[1] ?? null;
  const key = said ? keywordOf(said) : null;
  const echo = key ? `You mentioned ${key}. ` : 'Got it. ';
  const hasCode = ctx.includes('<candidate_code');
  const start = ctx.includes('<event kind="start"/>');

  let text: string;
  switch (phase) {
    case 'INTRO':
      text = start
        ? "Hi, I'm Grave, and I'll be your interviewer today. We'll do one coding problem: you talk me through it, code it, and we test it together. To warm up, tell me a bit about your background."
        : `${echo}Let's look at a problem. <next/>`;
      break;
    case 'PROBLEM':
      text = changed
        ? "<problem/>I've put the problem on your screen. Take a moment to read it and tell me any clarifying questions you have."
        : `${echo}Anything else you'd like to clarify before we talk approach? <next/>`;
      break;
    case 'APPROACH':
      text = changed
        ? "What's the simplest approach you can think of, and what would its time and space complexity be?"
        : `${echo}Can we do better? Where is the bottleneck? <next/>`;
      break;
    case 'CODING':
      text = changed
        ? "Go ahead and code your solution. <code/>Talk me through it as you go."
        : hasCode
          ? `${echo}<line n="1" reason="Walk me through this line"/>What does this part do? <next/>`
          : `${echo}Take your time. <next/>`;
      break;
    case 'TESTING':
      text = changed
        ? 'How would you test this? Which edge cases come to mind?'
        : `${echo}Walk me through a small example. <next/>`;
      break;
    case 'COMPLEXITY':
      text = changed
        ? 'What is the final time and space complexity of your solution?'
        : `${echo}Why is that the right bound? <next/>`;
      break;
    case 'CANDIDATE_QUESTIONS':
      text = changed ? 'Do you have any questions for me?' : `${echo}Good question. <next/>`;
      break;
    default:
      text =
        'Thanks, that is our time. A detailed report will be emailed to you shortly. Take care. <end/>';
  }
  return stream(messages, text, signal);
}
