"use client";

import { useEffect, useState } from "react";
import { BookOpen, ExternalLink, X } from "lucide-react";

import { BrandedIframe } from "@/components/branded-iframe";
import { DragCarousel } from "@/components/drag-carousel";
import { tortugaInfoConfig } from "@/lib/config";
import { defaultNightDates, nextEveningDate, type NightDates } from "@/lib/booking-page";
import { formatInRome, todayIso } from "@/lib/utils";

export function EveningProgram({ withHeading = true }: { withHeading?: boolean }) {
  const [detail, setDetail] = useState<{ title: string; url: string } | null>(null);
  const [calendar, setCalendar] = useState<{ today: string; dates: NightDates } | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const update = (dates: NightDates) => {
      if (!request.signal.aborted) setCalendar({ today: todayIso(), dates });
    };
    fetch("/api/booking/calendar", { signal: request.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => update({ ...defaultNightDates, ...data?.dates }))
      .catch(() => update(defaultNightDates));
    return () => request.abort();
  }, []);

  return <>
    {withHeading ? <div className="info-section-heading"><p className="minimal-eyebrow">Programmazione serale</p></div> : null}
    <DragCarousel snapOne className="evening-program-slides" label="Programmazione settimanale Tortuga">
      {tortugaInfoConfig.eveningProgram.map((event) => {
        const nextDate = calendar && nextEveningDate(event.weekday, calendar.today, calendar.dates);
        return <article key={event.id} className="evening-program-card">
        <div className="evening-program-image">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={event.imageUrl} alt={event.title} loading="lazy" draggable={false} />
        </div>
        <div className="evening-program-copy">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginRight: "-1.05rem" }}>
            <p>{event.day}</p>
            {nextDate && (
              <time dateTime={nextDate}
                style={{
                  padding: ".32rem 1.05rem .32rem 1.35rem",
                  background: "linear-gradient(105deg, #c59536, #f8dc85 45%, #e0b553 85%, #c49538)",
                  clipPath: "polygon(0 0, 100% 0, 100% 100%, 0 100%, .55rem 50%)",
                  color: "#000", fontSize: ".8rem", fontWeight: 750, lineHeight: 1.25, whiteSpace: "nowrap",
                }}
                aria-label={`Prossima data ${event.weekday === 3 ? "Cena con Delitto" : event.title}, ${formatInRome(`${nextDate}T12:00:00Z`, { day: "numeric", month: "long", year: "numeric" })}`}>
                {formatInRome(`${nextDate}T12:00:00Z`, { day: "numeric", month: "long" })}
              </time>
            )}
          </div>
          <h3>{event.title}</h3><span>{event.description}</span>
          {event.detailUrl ? <button type="button" onClick={() => setDetail({ title: event.title, url: event.detailUrl })}>Scopri di più <ExternalLink /></button> : null}
        </div>
      </article>;
      })}
    </DragCarousel>
    {detail ? <div className="booking-overlay" role="dialog" aria-modal="true" aria-label={`Approfondimento ${detail.title}`}>
      <header><div><BookOpen size={19} /><span>{detail.title}</span></div><div className="flex gap-2"><a href={detail.url} target="_blank" rel="noreferrer" aria-label="Apri approfondimento nel browser"><ExternalLink size={19} /></a><button onClick={() => setDetail(null)} aria-label="Chiudi approfondimento"><X size={22} /></button></div></header>
      <BrandedIframe src={detail.url} title={detail.title} />
    </div> : null}
  </>;
}
