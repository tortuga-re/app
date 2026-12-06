const cache = new Map<string, { data: unknown; timestamp: number }>();
const CACHE_TTL = 30000; // 30 seconds
const pendingDefaultGets = new Map<string, Promise<unknown>>();

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  if (init) return fetchJson<T>(url, init);

  const pending = pendingDefaultGets.get(url);
  if (pending) return pending as Promise<T>;

  const request = fetchJson<T>(url).finally(() => pendingDefaultGets.delete(url));
  pendingDefaultGets.set(url, request);
  return request;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const isGet = (!init?.method || init.method.toUpperCase() === "GET");
  const skipCache = init?.cache === "no-store" || init?.cache === "no-cache";
  
  if (isGet && !skipCache) {
    const cached = cache.get(url);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached.data as T;
    }
  }

  const response = await fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(10_000),
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  const body = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;

  if (!response.ok) {
    throw new Error(body?.error || "Richiesta non riuscita.");
  }

  if (isGet && body && !skipCache) {
    cache.delete(url);
    if (cache.size >= 100) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(url, { data: body, timestamp: Date.now() });
  }

  return body as T;
}

