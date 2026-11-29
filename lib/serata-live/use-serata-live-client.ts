"use client";

import { getSupabase } from "@/lib/supabase/client";
import type { CiurmaSurveyState, SerataLiveState, SongVotingState } from "@/lib/serata-live/types";

type SerataLiveListener = {
  onSongVoting?: (songVoting: SongVotingState) => void;
  onSurvey?: (survey: CiurmaSurveyState) => void;
  onFallbackSync?: () => void;
};

const listeners = new Set<SerataLiveListener>();
let activeChannel: ReturnType<ReturnType<typeof getSupabase>["channel"]> | null = null;
let fallbackInterval: ReturnType<typeof setInterval> | null = null;
let focusAttached = false;
let isRealtimeSubscribed = false;

const extractActiveSurvey = (parsed: Partial<SerataLiveState>): CiurmaSurveyState | undefined =>
  parsed.surveys?.find((s) => s.enabled) ?? parsed.survey;

const handleWindowFocus = () => {
  for (const listener of listeners) {
    listener.onFallbackSync?.();
  }
};

const ensureSharedSubscription = () => {
  if (typeof window === "undefined") return;

  if (!activeChannel) {
    try {
      const supabase = getSupabase();
      activeChannel = supabase
        .channel("serata_live_shared_client")
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "app_state",
            filter: "key=eq.serata_live_state",
          },
          (payload) => {
            const raw = (payload.new as { value?: string } | undefined)?.value;
            if (!raw) {
              for (const listener of listeners) listener.onFallbackSync?.();
              return;
            }
            try {
              const parsed = JSON.parse(raw) as Partial<SerataLiveState>;
              const nextSurvey = extractActiveSurvey(parsed);
              for (const listener of listeners) {
                if (parsed.songVoting) listener.onSongVoting?.(parsed.songVoting);
                if (nextSurvey) listener.onSurvey?.(nextSurvey);
              }
            } catch {
              for (const listener of listeners) listener.onFallbackSync?.();
            }
          },
        )
        .subscribe((status) => {
          isRealtimeSubscribed = status === "SUBSCRIBED";
        });
    } catch (err) {
      isRealtimeSubscribed = false;
      console.warn("Realtime serata_live shared channel fallback:", err);
    }
  }

  if (!fallbackInterval) {
    fallbackInterval = setInterval(() => {
      if (isRealtimeSubscribed) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      for (const listener of listeners) {
        listener.onFallbackSync?.();
      }
    }, 20_000);
  }

  if (!focusAttached) {
    window.addEventListener("focus", handleWindowFocus);
    focusAttached = true;
  }
};

const teardownIfIdle = () => {
  if (listeners.size > 0) return;

  if (activeChannel) {
    void activeChannel.unsubscribe();
    activeChannel = null;
  }
  isRealtimeSubscribed = false;

  if (fallbackInterval) {
    clearInterval(fallbackInterval);
    fallbackInterval = null;
  }

  if (focusAttached && typeof window !== "undefined") {
    window.removeEventListener("focus", handleWindowFocus);
    focusAttached = false;
  }
};

export const subscribeSerataLiveClient = (listener: SerataLiveListener): (() => void) => {
  listeners.add(listener);
  ensureSharedSubscription();

  return () => {
    listeners.delete(listener);
    teardownIfIdle();
  };
};
