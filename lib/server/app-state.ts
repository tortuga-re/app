import "server-only";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export type AppStateRecord = {
  key: string;
  value: string;
  updatedAt: string | null;
};

const APP_STATE_TABLE = "app_state";
const LOCAL_STORAGE_FILE = path.join(process.cwd(), "lib", "server", "local-app-state.json");

let localFileQueue: Promise<unknown> = Promise.resolve();
const withLocalFileLock = <R>(fn: () => Promise<R>): Promise<R> => {
  const next = localFileQueue.then(fn, fn);
  localFileQueue = next.catch(() => undefined);
  return next;
};

async function readLocalAppStateFile(): Promise<Record<string, string>> {
  try {
    const content = await readFile(LOCAL_STORAGE_FILE, "utf-8");
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      console.warn("[AppState] Errore lettura file locale:", err);
    }
    return {};
  }
}

async function writeLocalAppStateFile(data: Record<string, string>) {
  try {
    await mkdir(path.dirname(LOCAL_STORAGE_FILE), { recursive: true });
    await writeFile(LOCAL_STORAGE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.warn("[AppState] Errore scrittura file locale:", err);
  }
}

const toRecord = (row: Record<string, unknown>): AppStateRecord => ({
  key: String(row.key ?? ""),
  value: String(row.value ?? ""),
  updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
});

const memoryCache = new Map<string, { value: string | null; timestamp: number }>();
const inFlightReads = new Map<string, Promise<string | null>>();
const keyUpdateQueues = new Map<string, Promise<unknown>>();

const CACHE_TTL_MS = 2500; // 2.5s cache in-memory (inclusi valori null) per assorbire picchi concorrenti
const MAX_CACHE_ENTRIES = 250;

const setCacheEntry = (key: string, value: string | null) => {
  if (!memoryCache.has(key) && memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { value, timestamp: Date.now() });
};

export const getAppStateValue = async (key: string): Promise<string | null> => {
  const cached = memoryCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.value;
  }

  const inflight = inFlightReads.get(key);
  if (inflight) {
    return inflight;
  }

  const promise = (async (): Promise<string | null> => {
    try {
      const admin = getSupabaseAdmin();
      const { data, error } = await admin
        .from(APP_STATE_TABLE)
        .select("key, value, updated_at")
        .eq("key", key)
        .maybeSingle();

      if (!error) {
        if (data?.value !== undefined && data?.value !== null) {
          const val = String(data.value);
          setCacheEntry(key, val);
          return val;
        }
        // Chiave assente su Supabase (ma DB raggiungibile): controlliamo eventuale fallback locale una volta e cachiamo anche null
        const localData = await readLocalAppStateFile();
        const localVal = localData[key] ?? null;
        setCacheEntry(key, localVal);
        return localVal;
      }
    } catch {
      // Fallback su file locale quando Supabase non è configurato o non raggiungibile
    }

    const localData = await readLocalAppStateFile();
    const localVal = localData[key] ?? null;
    setCacheEntry(key, localVal);
    return localVal;
  })();

  inFlightReads.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightReads.delete(key);
  }
};

export const setAppStateValue = async (key: string, value: string) => {
  setCacheEntry(key, value);
  const updatedAt = new Date().toISOString();
  let savedToSupabase = false;

  try {
    const admin = getSupabaseAdmin();
    const { error } = await admin.from(APP_STATE_TABLE).upsert(
      {
        key,
        value,
        updated_at: updatedAt,
      },
      { onConflict: "key" },
    );

    if (!error) {
      savedToSupabase = true;
    } else {
      console.warn(`[AppState] Supabase state write warning per '${key}':`, error.message);
    }
  } catch (err) {
    console.warn(`[AppState] Supabase client error per '${key}':`, err);
  }

  // Scrive su disco locale solo se Supabase non è attivo/raggiungibile, evitando I/O inutile in produzione
  if (!savedToSupabase) {
    await withLocalFileLock(async () => {
      const localData = await readLocalAppStateFile();
      localData[key] = value;
      await writeLocalAppStateFile(localData);
    });
  }
};

export const getAppStateJson = async <T>(
  key: string,
  fallback: T,
): Promise<T> => {
  const rawValue = await getAppStateValue(key);

  if (!rawValue) {
    return fallback;
  }

  try {
    return JSON.parse(rawValue) as T;
  } catch {
    return fallback;
  }
};

export const setAppStateJson = async <T>(key: string, value: T) =>
  setAppStateValue(key, JSON.stringify(value));

export const updateAppStateJson = async <T>(
  key: string,
  fallback: T,
  updater: (current: T) => T | Promise<T>,
): Promise<T> => {
  const previous = keyUpdateQueues.get(key) ?? Promise.resolve();
  const operation = previous.then(
    async () => {
      memoryCache.delete(key);
      const current = await getAppStateJson<T>(key, fallback);
      const next = await updater(current);
      await setAppStateJson(key, next);
      return next;
    },
    async () => {
      memoryCache.delete(key);
      const current = await getAppStateJson<T>(key, fallback);
      const next = await updater(current);
      await setAppStateJson(key, next);
      return next;
    },
  );

  const tracked = operation.catch(() => undefined).finally(() => {
    if (keyUpdateQueues.get(key) === tracked) {
      keyUpdateQueues.delete(key);
    }
  });
  keyUpdateQueues.set(key, tracked);
  return operation;
};

export const listAppStateByPrefix = async (
  prefix: string,
): Promise<AppStateRecord[]> => {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from(APP_STATE_TABLE)
      .select("key, value, updated_at")
      .ilike("key", `${prefix}%`)
      .order("updated_at", { ascending: false });

    if (!error && Array.isArray(data)) {
      if (data.length > 0) {
        return data.map((row) => toRecord(row as Record<string, unknown>));
      }
    }
  } catch {
    // Fallback locale
  }

  const localData = await readLocalAppStateFile();
  const matched: AppStateRecord[] = [];
  for (const [key, value] of Object.entries(localData)) {
    if (key.startsWith(prefix)) {
      matched.push({ key, value, updatedAt: new Date().toISOString() });
    }
  }
  return matched;
};
