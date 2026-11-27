import type { RunUsage } from "@carbon/protocol";

/**
 * Approximate list prices in US dollars per million tokens, used to turn the
 * token counts a provider reports into a spend estimate. They are deliberately
 * kept in one place so they are easy to update; a model with no entry gets a
 * usage row without a cost instead of a guessed number.
 */
const RATES: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /:free\b/i, input: 0, output: 0 },
  { match: /gpt-oss-120b/i, input: 0.15, output: 0.75 },
  { match: /gemini-2\.5-flash-lite|gemini-flash-lite|gemini-2\.0-flash-lite/i, input: 0.1, output: 0.4 },
  { match: /deepseek/i, input: 0.27, output: 1.1 },
  { match: /claude-sonnet|claude-3-5-sonnet|claude-3\.5-sonnet/i, input: 3, output: 15 },
];

export function estimateCostUsd(model: string | undefined, inputTokens: number, outputTokens: number): number | undefined {
  if (!model) return undefined;
  const rate = RATES.find((entry) => entry.match.test(model));
  if (!rate) return undefined;
  return (inputTokens / 1_000_000) * rate.input + (outputTokens / 1_000_000) * rate.output;
}

export function buildUsage(input: {
  inputTokens: number;
  outputTokens: number;
  model?: string;
  estimated: boolean;
}): RunUsage {
  const inputTokens = Math.max(0, Math.round(input.inputTokens));
  const outputTokens = Math.max(0, Math.round(input.outputTokens));
  const costUsd = estimateCostUsd(input.model, inputTokens, outputTokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    ...(costUsd === undefined ? {} : { costUsd }),
    ...(input.model ? { model: input.model } : {}),
    estimated: input.estimated,
  };
}
