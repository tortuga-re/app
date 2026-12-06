"use client";

import { useEffect, useState, useCallback } from "react";
import type { LiveGameState } from "@/lib/live-game";

let sharedGameState: LiveGameState | null = null;
let lastFetchTime: number | null = null;
let inflightPromise: Promise<LiveGameState | null> | null = null;
const CLIENT_CACHE_TTL_MS = 15_000;
const listeners = new Set<(game: LiveGameState | null) => void>();

const notifyListeners = (game: LiveGameState | null) => {
  sharedGameState = game;
  for (const listener of listeners) {
    listener(game);
  }
};

export const fetchSharedLiveGame = async (force = false): Promise<LiveGameState | null> => {
  const now = Date.now();
  const expiresAt = sharedGameState?.expires_at;
  const gameExpired = Boolean(expiresAt && Date.parse(expiresAt) <= now);
  if (!force && !gameExpired && lastFetchTime !== null && now - lastFetchTime < CLIENT_CACHE_TTL_MS) {
    return sharedGameState;
  }

  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = (async () => {
    try {
      const res = await fetch("/api/live-game", { signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const data = await res.json();
        const game = (data?.game ?? null) as LiveGameState | null;
        lastFetchTime = Date.now();
        notifyListeners(game);
        return game;
      }
      return sharedGameState;
    } catch {
      return sharedGameState;
    } finally {
      inflightPromise = null;
    }
  })();

  return inflightPromise;
};

export function useLiveGame() {
  const [game, setGame] = useState<LiveGameState | null>(sharedGameState);

  useEffect(() => {
    listeners.add(setGame);
    void fetchSharedLiveGame();

    return () => {
      listeners.delete(setGame);
    };
  }, []);

  const refresh = useCallback(() => fetchSharedLiveGame(true), []);

  return { game, refresh };
}
