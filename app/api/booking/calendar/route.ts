import { defaultNightDates } from "@/lib/booking-page";
import type { CoopertoVenueHours } from "@/lib/cooperto/types";

const CALENDAR_CACHE_SECONDS = 6 * 60 * 60;

async function siteJson(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(6000),
    next: { revalidate: CALENDAR_CACHE_SECONDS },
  });
  if (!response.ok) throw new Error("Calendario non disponibile");
  return response.json();
}

export async function GET() {
  const [calendar, events] = await Promise.allSettled([
    siteJson("https://tortugabay.it/api/booking/schedule.php"),
    siteJson("https://tortugabay.it/api/giochi/index.php?action=featured-nights"),
  ]);
  const hours = calendar.status === "fulfilled" ? calendar.value as CoopertoVenueHours : null;
  const dates = events.status === "fulfilled" ? events.value?.dates : null;
  const startDate = (value: unknown, fallback: string) =>
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
  return Response.json({
    schedule: hours && Array.isArray(hours.Orari) && Array.isArray(hours.Eccezioni) ? hours : null,
    dates: {
      murderMystery: startDate(dates?.murderMystery, defaultNightDates.murderMystery),
      socialGame: startDate(dates?.socialGame, defaultNightDates.socialGame),
    },
  });
}
