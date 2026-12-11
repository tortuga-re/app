export function bookingPromo(date: string, seats: number, children: number, cake: boolean) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (seats - children < 10) return null;
  if (cake && day !== 3) return "festeggiato";
  return day === 0 || day === 4 ? "organizzatore" : null;
}
import type { CoopertoVenueHours } from "./cooperto/types";

export const defaultNightDates = { murderMystery: "2026-12-02", socialGame: "2026-11-26" };
export const specialBookingDate = "2026-12-31";
export type NightDates = typeof defaultNightDates;

const calendarDay = (date: string) => new Date(`${date}T12:00:00Z`);

export function featuredBookingNight(date: string, dates: NightDates) {
  const occurs = (first: string) => date >= first &&
    (calendarDay(date).getTime() - calendarDay(first).getTime()) % (14 * 86400000) === 0;
  const weekday = calendarDay(date).getUTCDay();
  if (weekday === 3 && occurs(dates.murderMystery)) return "Cena con Delitto";
  if (weekday === 4 && occurs(dates.socialGame)) return "The Social Game";
}

export function bookingSlotEvent(date: string, time: string, dates: NightDates) {
  const featured = featuredBookingNight(date, dates);
  switch (calendarDay(date).getUTCDay()) {
    case 3: return featured ? (time >= "21:30" ? featured : undefined) : "Perla Nera 2x1";
    case 4: return time >= "21:00" ? featured : undefined;
    case 5: return time >= "21:30" ? "Kanta Quiz" : undefined;
    case 6: return time >= "21:30" ? "Notte del Capitano" : undefined;
    case 0: return time >= "21:30" ? "Cervellone" : undefined;
  }
}

export function bookingCalendarDay(date: string, schedule: CoopertoVenueHours | null) {
  const exceptions = schedule?.Eccezioni?.filter(({ DataInizio, DataFine }) => {
    const start = DataInizio?.slice(0, 10);
    return start && start <= date && date <= (DataFine?.slice(0, 10) || start);
  });
  if (exceptions?.some((item) => item.Tipologia?.trim().toUpperCase() === "CHIUSURA")) return { open: false, special: false };
  const special = Boolean(exceptions?.some((item) => item.Tipologia?.trim().toUpperCase() === "APERTURA"));
  return { special, open: special || !schedule?.Orari?.length || schedule.Orari.some(({ CodiceGiorno }) =>
    CodiceGiorno != null && Number(CodiceGiorno) % 7 === calendarDay(date).getUTCDay()) };
}
