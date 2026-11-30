import timers from 'node:timers/promises';

export type Budget = ReturnType<typeof createBudget>;
interface Completion { choices?: { message?: { content?: string } }[] }

export const endpoint = 'https://openrouter.ai/api/v1';
// OpenRouter's free-model router, so no single free model's removal breaks it; OPENROUTER_MODEL overrides.
const defaultModel = 'openrouter/free';
const timeoutMs = 120000;
// Shared by rewrite-bullets (release job: 15 minutes) and close-fixed-issues (10 minutes). Six
// minutes leaves room for the release job's commit/push work and later issue-closing steps.
export const modelBudgetMs = 6 * 60 * 1000;
const rateLimitWaitMs = 20000;

export function modelName() {
	return process.env.OPENROUTER_MODEL?.trim() || defaultModel;
}

export function createBudget(budgetMs = modelBudgetMs) {
	const deadline = Date.now() + budgetMs;
	return { signal: AbortSignal.timeout(budgetMs), remaining: () => deadline - Date.now() };
}

export async function post(path: string, body: Record<string, unknown>, key: string, { budget, title }: { budget: Budget; title: string }): Promise<Completion> {
	const response = await fetch(`${endpoint}${path}`, {
		method: 'POST',
		headers: {
			'Authorization': `Bearer ${key}`,
			'Content-Type': 'application/json',
			'HTTP-Referer': 'https://github.com/MillenniumDawn/MD-VSCode-Utility-Tool',
			'X-Title': title,
		},
		body: JSON.stringify(body),
		// The per-request timer bounds one call; the shared signal caps all tiers, retries, and fallbacks together.
		signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), budget.signal]),
	});

	if (!response.ok) {
		const detail = await response.text().catch(() => '');
		const error = new Error(`OpenRouter returned ${response.status}: ${detail.slice(0, 300)}`);
		throw Object.assign(error, { status: response.status });
	}

	return await response.json() as Completion;
}

export function messageContent(payload?: Completion) {
	return payload?.choices?.[0]?.message?.content ?? '';
}

export function request(messages: { role: string; content: string }[], maxTokens: number, extra?: Record<string, unknown>) {
	return {
		model: modelName(),
		messages,
		// Pin generation settings across retries so they do not intentionally change release wording.
		temperature: 0.2,
		seed: 7,
		max_tokens: maxTokens,
		...extra,
	};
}

export async function withRateLimitRetry<T>(call: () => T | Promise<T>, budget: Budget) {
	try {
		return await call();
	} catch (error) {
		if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 429 || budget.signal.aborted || budget.remaining() <= rateLimitWaitMs) {
			throw error;
		}
		await timers.setTimeout(rateLimitWaitMs, undefined, { signal: budget.signal });
		if (budget.signal.aborted || budget.remaining() <= 0) {
			throw error;
		}
		return call();
	}
}
