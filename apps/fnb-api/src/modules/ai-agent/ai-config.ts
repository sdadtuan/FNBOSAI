export type AiRuntimeConfig = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  mode: 'live' | 'mock';
};

export function readAiConfig(): AiRuntimeConfig {
  const mode = (process.env.FNB_AI_MODE === 'live' ? 'live' : 'mock') as 'live' | 'mock';
  return {
    provider: process.env.FNB_AI_PROVIDER ?? 'openai-compatible',
    baseUrl: (process.env.FNB_AI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
    model: process.env.FNB_AI_MODEL ?? 'gpt-4o-mini',
    apiKey: process.env.FNB_AI_API_KEY ?? '',
    timeoutMs: Number(process.env.FNB_AI_TIMEOUT_MS ?? 15_000),
    mode: mode === 'live' && process.env.FNB_AI_API_KEY ? 'live' : 'mock',
  };
}

/** Rough USD estimate for budget guard (mock uses tiny synthetic cost). */
export function estimateCostUsd(promptTokens: number, completionTokens: number) {
  return Math.round((promptTokens * 0.00000015 + completionTokens * 0.0000006) * 1_000_000) / 1_000_000;
}

export const PLAN_BUDGET_USD: Record<string, { daily: number; monthly: number }> = {
  STARTER: { daily: 0.5, monthly: 5 },
  PRO: { daily: 2, monthly: 20 },
  CHAIN: { daily: 5, monthly: 50 },
  DEFAULT: { daily: 1, monthly: 10 },
};