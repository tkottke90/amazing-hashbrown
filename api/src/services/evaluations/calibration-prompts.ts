import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';

// The three prompts a Timeout Calibration times. All deterministic, so two
// calibrations of one model measure the same work.

export const TINY_PROMPT = 'Reply with the single word: ready';

const NORMAL_QUESTION =
  'In one short paragraph, explain what a hash map is and why lookups are usually fast.';

// A typical Trial: the app's own system prompt plus a question that wants a
// paragraph back.
export function normalMessages(systemPrompt: string): BaseMessage[] {
  return [new SystemMessage(systemPrompt), new HumanMessage(NORMAL_QUESTION)];
}

const FINAL_QUESTION = 'Ignore everything above. Reply with one short sentence.';

// Rough tokens per character for English filler; the provider's own count
// replaces this whenever it reports one.
const CHARS_PER_TOKEN = 3.5;

const FILLER = [
  'The quarterly report covered shipping delays, supplier contracts and the new warehouse layout.',
  'Maintenance windows were moved to Thursday evenings so that weekday crews would not be disturbed.',
  'A short note about the garden: tomatoes ripened late, the herbs did well and the fence needs paint.',
  'Meeting notes list three open actions, two owners and a follow-up scheduled for next month.',
  'The route to the coast passes through two tunnels and a long bridge before the final junction.',
];

export interface LargeCall {
  messages: BaseMessage[];
  /** Our estimate of the prompt's tokens; the provider's count is used when reported. */
  estimatedTokens: number;
}

// A conversation of about `targetTokens` tokens, as alternating turns so it
// resembles a real long chat rather than one giant message.
export function largeMessages(targetTokens: number): LargeCall {
  const targetChars = Math.floor(targetTokens * CHARS_PER_TOKEN);
  const messages: BaseMessage[] = [];
  let chars = FINAL_QUESTION.length;
  for (let i = 0; chars < targetChars; i++) {
    const text = `${FILLER[i % FILLER.length]} (turn ${i + 1}) `.repeat(4).trim();
    messages.push(i % 2 === 0 ? new HumanMessage(text) : new AIMessage(text));
    chars += text.length;
  }
  // Providers expect the last turn to be the user's.
  if (messages.length === 0 || messages[messages.length - 1] instanceof HumanMessage) {
    messages.push(new AIMessage('Understood.'));
  }
  messages.push(new HumanMessage(FINAL_QUESTION));
  return { messages, estimatedTokens: Math.round(chars / CHARS_PER_TOKEN) };
}
