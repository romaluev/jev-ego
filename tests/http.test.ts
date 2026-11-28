import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { postJson } from "../src/http.js";

const ok = () => new Response(JSON.stringify({ answers: {} }), { status: 200 });
const status = (code: number, headers: Record<string, string> = {}) => new Response("busy", { status: code, headers });

let fetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settled(promise: Promise<unknown>): Promise<{ value?: unknown; error?: unknown }> {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return await outcome;
}

test.each([408, 429, 500, 502, 503, 504, 529, 599])("HTTP %i is retried and the retry sends the same body", async (code) => {
  fetch.mockResolvedValueOnce(status(code)).mockResolvedValueOnce(ok());
  const result = await settled(postJson("https://api.test/v1/systemone", "k", { q: 1 }));
  expect(result.value).toEqual({ answers: {} });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(fetch.mock.calls[0]?.[1]?.body);
});

test.each([400, 401, 403, 404, 413, 422])("HTTP %i is not retried", async (code) => {
  fetch.mockResolvedValue(status(code));
  const result = await settled(postJson("https://api.test/v1/systemone", "k", {}));
  expect(String(result.error)).toContain(`HTTP ${code}`);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("at most three attempts in total", async () => {
  fetch.mockImplementation(async () => status(503));
  const result = await settled(postJson("https://api.test/v1/systemone", "k", {}));
  expect(String(result.error)).toContain("HTTP 503; no action executed");
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("Retry-After in seconds is honoured before the next attempt", async () => {
  fetch.mockResolvedValueOnce(status(429, { "Retry-After": "3" })).mockResolvedValueOnce(ok());
  const pending = postJson("https://api.test/v1/systemone", "k", {});
  await vi.advanceTimersByTimeAsync(2_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  await expect(pending).resolves.toEqual({ answers: {} });
});

test("an HTTP-date Retry-After is honoured too", async () => {
  vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
  fetch.mockResolvedValueOnce(status(503, { "Retry-After": "Sat, 28 Nov 2026 12:00:02 GMT" })).mockResolvedValueOnce(ok());
  const pending = postJson("https://api.test/v1/systemone", "k", {});
  await vi.advanceTimersByTimeAsync(1_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toEqual({ answers: {} });
});

test("a Retry-After beyond one minute fails instead of blocking the loop", async () => {
  fetch.mockResolvedValue(status(429, { "Retry-After": "120" }));
  const result = await settled(postJson("https://api.test/v1/systemone", "k", {}));
  expect(String(result.error)).toContain("HTTP 429");
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a connection error is retried", async () => {
  fetch.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok());
  const result = await settled(postJson("https://api.test/v1/systemone", "k", {}));
  expect(result.value).toEqual({ answers: {} });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("each attempt has a 25 s timeout, after which it is retried", async () => {
  const signals: AbortSignal[] = [];
  fetch.mockImplementationOnce(
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        signals.push(init.signal!);
        init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  );
  fetch.mockResolvedValueOnce(ok());
  const pending = postJson("https://api.test/v1/systemone", "k", {});
  await vi.advanceTimersByTimeAsync(24_999);
  expect(signals[0]?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signals[0]?.aborted).toBe(true);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ answers: {} });
  expect(fetch).toHaveBeenCalledTimes(2);
});
