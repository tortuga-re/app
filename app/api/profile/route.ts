import { NextResponse } from "next/server";

import { getCached, getProfileData, setCached, updateProfileContact } from "@/lib/cooperto/service";
import type { AchievementView } from "@/lib/achievements/types";
import type { ProfileResponse, ProfileUpdateInput } from "@/lib/cooperto/types";
import {
  isValidProfileEmail,
  normalizeProfileEmail,
  normalizeProfileUpdateInput,
  validateProfileUpdateInput,
} from "@/lib/profile/validation";

export const dynamic = "force-dynamic";

const settleWithin = async <T,>(promise: PromiseLike<T>, fallback: T, timeoutMs = 3_500) => {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<T>((resolve) => {
        timeout = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode");
  const query = searchParams.get("query")?.trim() ?? "";

  if (mode !== "email" && mode !== "contactCode") {
    return NextResponse.json(
      { error: "La modalita di ricerca deve essere `email` o `contactCode`." },
      { status: 400 },
    );
  }

  if (!query) {
    return NextResponse.json(
      { error: "Inserisci una chiave di ricerca valida." },
      { status: 400 },
    );
  }

  const normalizedQuery = mode === "email" ? normalizeProfileEmail(query) : query;

  if (mode === "email" && !isValidProfileEmail(normalizedQuery)) {
    return NextResponse.json(
      { error: "Inserisci un indirizzo email valido." },
      { status: 400 },
    );
  }

  try {
    const baseData = await getProfileData(mode, normalizedQuery);
    const data: ProfileResponse = { ...baseData };

    // Se la ricerca è per email, cerchiamo anche l'avatar e le missioni sbloccate su Supabase (cachati 45s)
    if (mode === "email") {
      type ProfileExtras = {
        avatarUrl?: string;
        unlockedAchievementIds: string[];
        achievementViews: AchievementView[];
        legendNickname?: string;
        legendNumber?: number;
      };

      const extrasCacheKey = `profileExtras:${normalizedQuery}`;
      let extras = getCached<ProfileExtras>(extrasCacheKey);

      if (!extras) {
        const { getCustomerAvatar } = await import("@/lib/profile/avatar-service");
        const { evaluateCustomerAchievements } = await import("@/lib/profile/achievement-service");
        const { getSupabaseAdmin } = await import("@/lib/supabase/client");

        const emptyAchievements = { achievementIds: [] as string[], achievementViews: [] as AchievementView[] };
        const [avatarUrl, achievementState, legendResult] = await Promise.all([
          settleWithin(getCustomerAvatar(normalizedQuery).catch(() => null), null),
          settleWithin(
            evaluateCustomerAchievements(normalizedQuery, data).catch(() => emptyAchievements),
            emptyAchievements,
          ),
          settleWithin(
            getSupabaseAdmin()
              .from("legends_hall_of_fame")
              .select("nickname, legend_number")
              .eq("email", normalizedQuery)
              .maybeSingle(),
            {
              data: null,
              error: null,
              success: true,
              count: null,
              status: 200,
              statusText: "OK",
            },
          ),
        ]);

        extras = {
          avatarUrl: avatarUrl ?? undefined,
          unlockedAchievementIds: achievementState.achievementIds,
          achievementViews: achievementState.achievementViews,
          legendNickname: legendResult?.data?.nickname ?? undefined,
          legendNumber: legendResult?.data?.legend_number ?? undefined,
        };
        setCached(extrasCacheKey, extras, 45_000);
      }

      if (extras.avatarUrl) {
        data.avatarUrl = extras.avatarUrl;
      }
      data.unlockedAchievementIds = extras.unlockedAchievementIds;
      data.achievementViews = extras.achievementViews;

      if (extras.legendNickname !== undefined) {
        data.legendNickname = extras.legendNickname;
      }
      if (extras.legendNumber !== undefined) {
        data.legendNumber = extras.legendNumber;
      }
    }

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "private, max-age=15, stale-while-revalidate=30",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Profilo non disponibile.",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  let rawPayload: unknown;

  try {
    rawPayload = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Payload profilo non valido." },
      { status: 400 },
    );
  }

  const payload: ProfileUpdateInput = normalizeProfileUpdateInput(rawPayload);
  const validationError = validateProfileUpdateInput(payload);

  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  console.info(`[API Profile POST] Richiesta salvataggio per: ${payload.email}`, {
    name: `${payload.firstName} ${payload.lastName}`,
    hasBirthDate: Boolean(payload.birthDate),
  });

  try {
    const data = await updateProfileContact({
      ...payload,
    });
    console.info(`[API Profile POST] Successo per: ${payload.email}`, {
      source: data.source,
      hasContact: Boolean(data.contact),
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error(`[API Profile POST] Errore per: ${payload.email}`, error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Aggiornamento profilo non disponibile.",
      },
      { status: 500 },
    );
  }
}
