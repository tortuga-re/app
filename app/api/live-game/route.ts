import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import type { LiveGameState } from "@/lib/live-game";
import { deactivateAndResetSongVotingInState } from "@/lib/server/serata-live";

export const dynamic = "force-dynamic";

let cachedGame: LiveGameState | null = null;
let lastCacheFetch = 0;
const CACHE_TTL_MS = 2500;

export async function GET() {
  const now = Date.now();
  if (now - lastCacheFetch < CACHE_TTL_MS) {
    if (cachedGame?.expires_at && Date.parse(cachedGame.expires_at) <= now) {
      cachedGame = null;
    }
    return NextResponse.json({ game: cachedGame });
  }

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("live_game_state")
      .select("active_game,activated_at,expires_at")
      .eq("id", true)
      .maybeSingle();

    const game = data as LiveGameState | null;

    if (error || !game?.active_game || !game.expires_at) {
      cachedGame = null;
      lastCacheFetch = now;
      return NextResponse.json({ game: null });
    }

    const isExpired = Date.parse(game.expires_at) <= Date.now();

    if (isExpired) {
      // Quando il timer del gioco scade, disattiva in automatico sia il gioco che la votazione canzoni ed azzera i voti su Supabase
      try {
        await admin.from("live_game_state").upsert({
          id: true,
          active_game: null,
          activated_at: null,
          expires_at: null,
        });

        await deactivateAndResetSongVotingInState();
      } catch (resetErr) {
        console.warn("[LiveGame] Errore reset automatico gioco e voti canzoni:", resetErr);
      }

      cachedGame = null;
      lastCacheFetch = now;
      return NextResponse.json({ game: null });
    }

    cachedGame = game;
    lastCacheFetch = now;
    return NextResponse.json({ game });
  } catch (err) {
    console.error("[LiveGame] Errore API live-game:", err);
    return NextResponse.json({ game: cachedGame });
  }
}
