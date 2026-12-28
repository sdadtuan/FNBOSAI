import { Injectable } from '@nestjs/common';
import { readAiConfig } from './ai-config';
import { AiCircuitBreaker } from './circuit-breaker';
import { maskPii } from './pii-mask';

export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

@Injectable()
export class LlmAdapter {
  private readonly breaker = new AiCircuitBreaker();

  async complete(messages: LlmMessage[]): Promise<{ text: string; promptTokens: number; completionTokens: number; model: string }> {
    const cfg = readAiConfig();
    if (cfg.mode === 'mock' || !cfg.apiKey) {
      const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      return { text: maskPii(last), promptTokens: 50, completionTokens: 10, model: 'mock' };
    }
    if (!this.breaker.canRequest()) {
      throw new Error('AI_CIRCUIT_OPEN');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2 }),
      });
      if (!res.ok) {
        const err = new Error(`LLM_HTTP_${res.status}`);
        this.breaker.recordFailure();
        throw err;
      }
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      this.breaker.recordSuccess();
      return {
        text: json.choices?.[0]?.message?.content ?? '',
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
        model: cfg.model,
      };
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('LLM_HTTP_'))) {
        this.breaker.recordFailure();
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}