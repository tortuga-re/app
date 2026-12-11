import { getBookingAvailability, createBooking, createWaitlist } from "@/lib/cooperto/service";
import { bookingPromo, specialBookingDate } from "@/lib/booking-page";
import { buildCoopertoDateTime, getRomeDateIsoWithOffset, todayIso } from "@/lib/utils";
import { checkRateLimit, getClientIp, recordFailedAttempt } from "@/lib/security/rate-limiter";

const error = (message: string, status = 400) => Response.json({ message }, { status });
const unavailable = () => error("Disponibilità non verificabile. Riprova o chiama il 379 359 3799.", 503);
const isPreview = (source: string) => process.env.NODE_ENV === "development" && source === "mock";
const validSelection = (date: string, pax: number) => {
  const parsed = new Date(`${date}T12:00:00Z`);
  return date !== specialBookingDate && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date && date >= todayIso() && date <= getRomeDateIsoWithOffset(365) &&
    Number.isInteger(pax) && pax >= 1 && pax <= 100;
};

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const date = query.get("date") ?? "";
  const pax = Number(query.get("pax"));
  if (!validSelection(date, pax)) return error("Controlla data e posti a tavola.");
  try {
    const result = await getBookingAvailability(date, pax, undefined, undefined, true);
    if (result.source !== "live" && !isPreview(result.source)) return unavailable();
    const day = result.days.find((item) => item.date.slice(0, 10) === date);
    return Response.json({ day: day ?? null, preview: isPreview(result.source) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  if (!checkRateLimit(ip, "booking-page", 12, 15 * 60_000).allowed) {
    return error("Troppe richieste. Riprova tra qualche minuto o contatta il locale.", 429);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return error("Richiesta non valida.");
  const field = (key: string) => typeof body[key] === "string" ? body[key].trim() : "";
  const date = field("date"), time = field("time"), pax = body.pax, children = body.children;
  const firstName = field("firstName"), lastName = field("lastName");
  const phone = field("phone").replace(/[\s()-]/g, ""), email = field("email");
  const note = field("note"), celebrant = field("celebrant");
  if (!validSelection(date, pax) || !/^\d{2}:\d{2}$/.test(time) || !Number.isInteger(children) || children < 0 || children > pax ||
      !firstName || firstName.length > 100 || lastName.length > 100 || !/^\+?\d{6,15}$/.test(phone) ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || note.length > 1000 ||
      celebrant.length > 100 || body.privacyAccepted !== true || typeof body.isWaitlist !== "boolean") {
    return error("Controlla i dati e l’accettazione dell’informativa sulla privacy.");
  }
  recordFailedAttempt(ip, "booking-page", 12, 15 * 60_000);

  try {
    const result = await getBookingAvailability(date, pax, undefined, undefined, true);
    if (result.source !== "live" && !isPreview(result.source)) return unavailable();
    const day = result.days.find((item) => item.date.slice(0, 10) === date);
    const band = day?.bands.find((item) => item.code === field("band") && item.slots.some((slot) => slot.time === time));
    const slot = band?.slots.find((item) => item.time === time);
    if (day?.eventBlocked || !slot || slot.enabled === body.isWaitlist) return error("La disponibilità è cambiata. Torna agli orari e scegli di nuovo.", 409);
    if (band?.warning && band.showWarningCheckbox && body.warningAccepted !== true) return error("Leggi e accetta l’avviso della fascia oraria.");
    const effectiveDate = new Date(`${date}T12:00:00Z`);
    if (slot.beyondMidnight) effectiveDate.setUTCDate(effectiveDate.getUTCDate() + 1);
    const bookingDate = effectiveDate.toISOString().slice(0, 10);
    if (!(Date.parse(buildCoopertoDateTime(bookingDate, time)) > Date.now())) return error("L’orario selezionato è già passato.", 409);

    const cake = body.cake === true;
    const promo = bookingPromo(date, pax, children, cake);
    const notes = [cake && "TORTA", promo && `PROMO 10+ ${promo.toUpperCase()} OMAGGIO${celebrant ? `: ${celebrant}` : ""}`,
      new Date(`${date}T12:00:00Z`).getUTCDay() === 6 && time >= "21:30" && "10% SCONTO",
      note, children > 0 && `Di cui bambini <10 anni: ${children}`].filter(Boolean).join(" | ");
    const input = { date: bookingDate, pax, firstName, lastName, phone: phone.startsWith("+") ? phone : `+39${phone}`, email,
      note: notes, privacyAccepted: true, marketingAccepted: body.marketingAccepted === true };
    const response = body.isWaitlist
      ? await createWaitlist({ ...input, requestedTime: time })
      : await createBooking({ ...input, time, statusCode: 1 });
    const code = "entry" in response ? response.entry.CodiceCoda : response.reservation.CodicePrenotazione;
    if ((response.source !== "live" && !isPreview(response.source)) || !code) throw new Error("Unverified booking");
    return Response.json({ code, isWaitlist: body.isWaitlist, preview: isPreview(response.source) });
  } catch {
    return error("Non siamo riusciti a verificare la registrazione. Contatta il locale prima di inviare di nuovo la richiesta.", 502);
  }
}
