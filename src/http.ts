const ATTEMPTS = 3;
const TIMEOUT_MS = 25_000;
const MAX_WAIT_MS = 60_000;

type Attempt = { done: true; value: unknown } | { done: false; wait: number };

function retryable(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function backoff(attempt: number): number {
  const base = Math.min(500 * 2 ** (attempt - 1), 5_000);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

function retryAfter(headers: Headers): number | null {
  const ms = headers.get("retry-after-ms");
  if (ms !== null && ms.trim() !== "" && Number.isFinite(Number(ms))) {
    return Math.max(0, Number(ms));
  }
  const value = headers.get("retry-after")?.trim();
  if (!value) {
    return null;
  }
  if (Number.isFinite(Number(value))) {
    return Math.max(0, Number(value) * 1000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

async function attempt(url: string, key: string, payload: string, count: number): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: payload,
        signal: controller.signal,
      });
    } catch {
      if (count >= ATTEMPTS) {
        throw new Error("Model connection failed; no action executed.");
      }
      return { done: false, wait: backoff(count) };
    }
    if (response.ok) {
      return { done: true, value: await response.json() };
    }
    const wait = count < ATTEMPTS && retryable(response.status) ? (retryAfter(response.headers) ?? backoff(count)) : null;
    if (wait === null || wait > MAX_WAIT_MS) {
      throw new Error(`Model provider returned HTTP ${response.status}; no action executed.`);
    }
    await response.body?.cancel().catch(() => undefined);
    return { done: false, wait };
  } finally {
    clearTimeout(timer);
  }
}

export async function postJson(url: string, key: string, body: unknown): Promise<unknown> {
  const payload = JSON.stringify(body);
  for (let count = 1; ; count += 1) {
    const result = await attempt(url, key, payload, count);
    if (result.done) {
      return result.value;
    }
    await new Promise((resolve) => setTimeout(resolve, result.wait));
  }
}
