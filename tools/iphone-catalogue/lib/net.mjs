const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Retries rate limits, server errors and network failures. Other responses are final.
export async function fetchWithRetry(url, options = {}, { retries = 4, timeoutMs = 45000, fetchImpl = fetch, baseDelayMs = 1500 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status} for ${url}`);
      lastError.status = res.status;
      if (res.status !== 429 && res.status < 500) throw Object.assign(lastError, { final: true });
      const after = Number(res.headers.get("retry-after"));
      if (attempt < retries) await wait(after > 0 ? after * 1000 : baseDelayMs * 2 ** attempt);
    } catch (error) {
      if (error.final) throw error;
      lastError = error;
      if (attempt < retries) await wait(baseDelayMs * 2 ** attempt);
    }
  }
  throw lastError;
}
