"use client";

import { useEffect, useMemo, useState, Suspense } from "react";
import { BookOpen, ExternalLink, X } from "lucide-react";

import { StatusBlock } from "@/components/status-block";
import { EveningProgram } from "@/components/info/evening-program";
import { requestJson } from "@/lib/client";
import { tortugaInfoConfig } from "@/lib/config";
import type { CoopertoVenueHour, VenueResponse } from "@/lib/cooperto/types";
import { useHashScroll } from "@/lib/hash-scroll";
import { getRomeDateParts } from "@/lib/utils";

const exceptionDay = new Intl.DateTimeFormat("it-IT", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

function exceptionDate(value?: string) {
  if (!value) return null;
  // Cooperto sends venue-local dates unless the value has an explicit offset.
  const zoned = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const date = new Date(zoned ? value : `${value.replace(" ", "T")}${value.length === 10 ? "T00:00" : ""}Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (!zoned) return date.toISOString();
  const { year, month, day, hour, minute } = getRomeDateParts(date);
  return `${year}-${month}-${day}T${hour}:${minute}:00.000Z`;
}

function closureMessage(value?: string) {
  const text = value?.trim();
  if (!text) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "string") return parsed.trim() || undefined;
    if (parsed && typeof parsed === "object" && "it" in parsed && typeof parsed.it === "string") {
      return parsed.it.trim() || undefined;
    }
    return undefined;
  } catch {
    return text;
  }
}
import { useOnPremiseAccess } from "@/lib/on-premise-access";
import { useMenuOverlay } from "@/components/menu-overlay";
import { useDemoScenario } from "@/components/demo-scenario-provider";
import { BrandedIframe } from "@/components/branded-iframe";

const PUBLIC_MENU_URL = "https://menu.cooperto.it/169a0b2d-da4e-4a8a-b851-b0160b4e9da9";

type GroupedOpeningHour = {
  dayLabel: string;
  timeLabel: string;
  sortDay: number;
  sortTime: string;
};

function PhoneIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07A19.5 19.5 0 0 1 5.15 12.8 19.8 19.8 0 0 1 2.08 4.09 2 2 0 0 1 4.07 2h3a2 2 0 0 1 2 1.72l.45 3a2 2 0 0 1-.57 1.7l-1.27 1.27a16 16 0 0 0 6.36 6.36l1.27-1.27a2 2 0 0 1 1.7-.57l3 .45A2 2 0 0 1 22 16.92Z" />
    </svg>
  );
}

function WhatsAppIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-6 w-6"
      fill="currentColor"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.445 0 .01 5.437 0 12.045c0 2.112.552 4.171 1.597 6.011L0 24l6.117-1.605a11.845 11.845 0 005.932 1.577h.005c6.604 0 12.039-5.436 12.043-12.045a11.8 11.8 0 00-3.525-8.514z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

function TikTokIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
    </svg>
  );
}

const dayLabelsByCode: Record<number, string> = {
  1: "lunedì",
  2: "martedì",
  3: "mercoledì",
  4: "giovedì",
  5: "venerdì",
  6: "sabato",
  7: "domenica",
};

const normalizedDayMap: Record<string, number> = {
  lunedi: 1,
  martedi: 2,
  mercoledi: 3,
  giovedi: 4,
  venerdi: 5,
  sabato: 6,
  domenica: 7,
};

const normalizeDayName = (value?: string) =>
  value
    ?.trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") ?? "";

const getDayCode = (hour: CoopertoVenueHour) => {
  if (hour.CodiceGiorno && dayLabelsByCode[hour.CodiceGiorno]) {
    return hour.CodiceGiorno;
  }

  const normalized = normalizeDayName(hour.Giorno);
  return normalizedDayMap[normalized] ?? 99;
};

const getDayLabel = (code: number) => dayLabelsByCode[code] ?? "giorno";

const formatDayRange = (startDay: number, endDay: number) => {
  if (startDay === endDay) {
    return getDayLabel(startDay);
  }

  return `da ${getDayLabel(startDay)} a ${getDayLabel(endDay)}`;
};

const isAfterDinnerBand = (hour: CoopertoVenueHour) => {
  if (!hour.OraInizio) return false;
  const [startHour] = hour.OraInizio.split(":").map(Number);
  return Number.isFinite(startHour) && startHour >= 22;
};

const groupVenueHours = (hours?: CoopertoVenueHour[] | null): GroupedOpeningHour[] => {
  if (!hours?.length) {
    return [];
  }

  const slotsByTime = new Map<string, number[]>();

  for (const hour of hours.filter((entry) => !isAfterDinnerBand(entry))) {
    if (!hour.OraInizio || !hour.OraFine) {
      continue;
    }

    const timeKey = `${hour.OraInizio}|${hour.OraFine}`;
    const dayCode = getDayCode(hour);
    const existing = slotsByTime.get(timeKey) ?? [];

    if (!existing.includes(dayCode)) {
      existing.push(dayCode);
      slotsByTime.set(timeKey, existing);
    }
  }

  const grouped: GroupedOpeningHour[] = [];

  for (const [timeKey, dayCodes] of slotsByTime.entries()) {
    const [startTime] = timeKey.split("|");
    const sortedDays = [...dayCodes].sort((left, right) => left - right);

    let rangeStart = sortedDays[0];
    let rangeEnd = sortedDays[0];

    for (let index = 1; index <= sortedDays.length; index += 1) {
      const currentDay = sortedDays[index];

      if (currentDay === rangeEnd + 1) {
        rangeEnd = currentDay;
        continue;
      }

      grouped.push({
        dayLabel: formatDayRange(rangeStart, rangeEnd),
        timeLabel: timeKey.replace("|", " - "),
        sortDay: rangeStart,
        sortTime: startTime,
      });

      rangeStart = currentDay;
      rangeEnd = currentDay;
    }
  }

  return grouped.sort((left, right) => {
    if (left.sortDay !== right.sortDay) {
      return left.sortDay - right.sortDay;
    }

    return left.sortTime.localeCompare(right.sortTime);
  });
};

export function VenuesScreen() {
  return (
    <Suspense fallback={null}>
      <VenuesScreenContent />
    </Suspense>
  );
}

function VenuesScreenContent() {
  const [data, setData] = useState<VenueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const { hasAccess: hasOnPremiseAccess } = useOnPremiseAccess();
  const { scenario } = useDemoScenario();
  const isOnPremise = scenario.enabled ? scenario.onPremise : hasOnPremiseAccess;
  const { openMenu: openVenueMenu, menuCtaRef } = useMenuOverlay();
  useEffect(() => {
    const loadVenues = async () => {
      try {
        const response = await requestJson<VenueResponse>("/api/venues");
        setData(response);
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Non siamo riusciti a caricare le sedi.",
        );
      } finally {
        setLoading(false);
      }
    };

    void loadVenues();
  }, []);

  const primaryVenue = useMemo(
    () => data?.venues.find((venue) => venue.isPrimary) ?? data?.venues[0] ?? null,
    [data],
  );
  const groupedOpeningHours = useMemo(
    () => groupVenueHours(primaryVenue?.hours?.Orari),
    [primaryVenue?.hours?.Orari],
  );
  const exceptions = (primaryVenue?.hours?.Eccezioni ?? []).flatMap((exception) => {
    const start = exceptionDate(exception.DataInizio);
    const end = exceptionDate(exception.DataFine);
    const from = (start ?? end)?.slice(0, 10);
    if (!from) return [];
    const through = end?.slice(0, 10) ?? from;
    const startTime = start?.slice(11, 16);
    const endTime = end?.slice(11, 16);
    const closed = exception.Tipologia?.trim().toUpperCase() === "CHIUSURA";
    const group = closed ? "Chiusure" : startTime && startTime >= "16:00" ? "Aperture cena" : startTime && startTime !== "00:00" ? "Aperture pranzo" : "Altre variazioni";
    const message = closureMessage(exception.MessaggioChiusura);
    const rows = [];
    // Cooperto's date range covers each calendar day, including the last one.
    for (const cursor = new Date(from); cursor.toISOString().slice(0, 10) <= through; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      rows.push({ date: cursor.toISOString(), group,
        hours: startTime && endTime && !(startTime === "00:00" && endTime === "00:00") ? `${startTime} – ${endTime}` : null,
        message: closed && /^siamo chiusi[.!]?$/i.test(message ?? "") ? undefined : message,
      });
    }
    return rows;
  }).sort((left, right) => left.date.localeCompare(right.date) || (left.hours ?? "").localeCompare(right.hours ?? ""));
  useHashScroll(`${loading}:${Boolean(primaryVenue)}:${groupedOpeningHours.length}`);

  return (
    <section className="space-y-5">
      {error ? (
        <StatusBlock
          variant="error"
          title="Info non disponibili"
          description={error}
        />
      ) : null}

      <div id="programmazione" className="info-section minimal-overlap-sheet hash-scroll-target">
        <EveningProgram />
        <div className="public-menu-cta">
          <button ref={isOnPremise ? menuCtaRef : undefined} type="button" className="minimal-primary" onClick={() => isOnPremise ? openVenueMenu() : setMenuOpen(true)}><BookOpen />Vedi menu</button>
          {!isOnPremise ? <p>Se sei al Tortuga utilizza il QR sul tavolo per visualizzare il menu, potrebbe differire da questo. Scannerizzalo con la funzione dedicata in alto a destra.</p> : null}
        </div>
      </div>

      {menuOpen ? <div className="booking-overlay" role="dialog" aria-modal="true" aria-label="Menu Tortuga">
        <header><div><BookOpen size={19} /><span>Menu Tortuga</span></div><div className="flex gap-2"><a href={PUBLIC_MENU_URL} target="_blank" rel="noreferrer" aria-label="Apri il menu nel browser"><ExternalLink size={19} /></a><button onClick={() => setMenuOpen(false)} aria-label="Chiudi menu"><X size={22} /></button></div></header>
        <BrandedIframe src={PUBLIC_MENU_URL} title="Menu Tortuga" />
      </div> : null}

      <div id="social" className="panel info-clean-panel hash-scroll-target rounded-[2rem] p-5">
        <div className="space-y-2">
          <p className="eyebrow">Social</p>
          <h2 className="text-xl font-semibold text-white">
            Segui Tortuga anche fuori bordo.
          </h2>
          <p className="text-sm leading-6 text-[var(--text-muted)]">
            Trovi aggiornamenti, serate e contenuti sui canali ufficiali.
          </p>
        </div>

        <div className="mt-6 flex items-center justify-center gap-6">
          {tortugaInfoConfig.socialLinks.map((social) => (
            <a
              key={social.label}
              href={social.href}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--accent-strong)] transition-all hover:scale-110 active:scale-95"
              aria-label={social.label}
            >
              {social.label === "Instagram" && <InstagramIcon />}
              {social.label === "Facebook" && <FacebookIcon />}
              {social.label === "TikTok" && <TikTokIcon />}
            </a>
          ))}
        </div>
      </div>

      {primaryVenue ? (
        <div id="quando-ci-trovi" className="panel info-clean-panel hash-scroll-target rounded-[2rem] p-5">
          <div className="space-y-2">
            <p className="eyebrow">Quando ci trovi e fuori rotta</p>
            {data?.source !== "live" ? <p className="local-data-note">Orari di riferimento locali · collega Cooperto per la sincronizzazione live</p> : null}
          </div>

          <div className="mt-4 space-y-4">
            <div className="space-y-3">
              {groupedOpeningHours.length ? (
                <div className="grid gap-3">
                  {groupedOpeningHours.map((hour) => (
                    <div
                      key={`${hour.dayLabel}-${hour.timeLabel}`}
                      className="panel-muted rounded-[1.4rem] px-4 py-4"
                    >
                      <div className="flex items-center justify-between gap-4">
                        <p className="text-base font-semibold capitalize text-white">
                          {hour.dayLabel}
                        </p>
                        <p className="text-sm text-[var(--text-muted)]">
                          {hour.timeLabel}
                        </p>
                      </div>
                    </div>
                  ))}
                  <div className="after-dinner-hours">
                    <div>
                      <p>Ingresso dopo cena</p>
                      <span>Valido tutte le serate</span>
                    </div>
                    <strong>22:00 - 02:00</strong>
                  </div>
                </div>
              ) : (
                <div className="panel-muted rounded-[1.4rem] px-4 py-4">
                  <p className="text-sm text-[var(--text-muted)]">
                    Nessun orario disponibile al momento.
                  </p>
                </div>
              )}
            </div>

            {exceptions.length > 0 && (
              <div className="space-y-3 border-t border-[rgba(255,216,156,0.08)] pt-4">
                <h3 className="font-semibold text-[var(--text)]">Orari straordinari</h3>
                {["Chiusure", "Aperture cena", "Aperture pranzo", "Altre variazioni"].map((group) => {
                  const rows = exceptions.filter((entry) => entry.group === group);
                  if (!rows.length) return null;
                  return (
                    <section key={group} className="space-y-2">
                      <h4 className="text-sm font-bold uppercase text-[var(--text)]">{group}</h4>
                      <ul className="grid gap-2">
                        {rows.map(({ date, hours, message }, index) => (
                          <li key={`${date}-${hours}-${index}`} className="panel-muted rounded-xl px-4 py-3">
                            <p className="text-sm font-semibold text-[var(--text)]">{exceptionDay.format(new Date(date))}</p>
                            {hours && <p className="text-sm text-[var(--text-muted)]">{hours}</p>}
                            {message && <p className="text-sm text-[var(--text-muted)]">{message}</p>}
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      <div id="dove-siamo" className="panel info-clean-panel hash-scroll-target rounded-[2rem] p-5">
        <div className="space-y-2">
          <p className="eyebrow">Dove siamo e contatti</p>
        </div>

        <div className="mt-4 space-y-3">
          <div className="panel-muted rounded-[1.5rem] px-4 py-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent-strong)]">
              Indirizzo
            </p>
            <p className="mt-2 text-base font-semibold text-white">
              {tortugaInfoConfig.address}
            </p>
          </div>
        </div>

        <div className="mt-4 overflow-hidden rounded-[1.6rem] border border-[var(--border)] bg-black/20">
          <iframe
            title="Mappa Tortuga Bay"
            src={tortugaInfoConfig.mapsEmbedUrl}
            className="h-64 w-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>

        <div className="mt-4 flex items-center justify-between gap-4">
          <div id="indicazioni" className="hash-scroll-target">
            <a
              href={tortugaInfoConfig.mapsUrl}
              target="_blank"
              rel="noreferrer"
              className="button-primary inline-flex min-h-11 items-center justify-center px-5 text-sm"
            >
              Ottieni indicazioni
            </a>
          </div>

          <div id="contatti" className="hash-scroll-target flex items-center gap-6">
            <a
              href={tortugaInfoConfig.phoneHref}
              className="text-[var(--accent-strong)] transition-all hover:scale-110 active:scale-95"
              aria-label="Chiama"
            >
              <PhoneIcon />
            </a>
            <a
              href={tortugaInfoConfig.whatsappHref}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--accent-strong)] transition-all hover:scale-110 active:scale-95"
              aria-label="Scrivici su WhatsApp"
            >
              <WhatsAppIcon />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}




