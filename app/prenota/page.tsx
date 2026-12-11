"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { bookingCalendarDay, bookingPromo, bookingSlotEvent, defaultNightDates, featuredBookingNight, specialBookingDate } from "@/lib/booking-page";
import type { BookingBand, BookingDay, BookingSlot, CoopertoVenueHours } from "@/lib/cooperto/types";
import { formatInRome, getRomeDateIsoWithOffset, todayIso } from "@/lib/utils";

const field = "w-full rounded-xl border border-current/20 bg-transparent px-3 py-2 text-[var(--text)]";

export default function BookingPage() {
  const [date, setDate] = useState(todayIso);
  const [month, setMonth] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendar, setCalendar] = useState<{schedule: CoopertoVenueHours | null; dates: typeof defaultNightDates} | null>(null);
  const [pax, setPax] = useState(2);
  const [children, setChildren] = useState(0);
  const [cake, setCake] = useState(false);
  const [step, setStep] = useState(1);
  const [day, setDay] = useState<BookingDay | null>(null);
  const [selection, setSelection] = useState<{ band: BookingBand; slot: BookingSlot } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ code: string; isWaitlist: boolean; preview?: boolean } | null>(null);
  const [preview, setPreview] = useState(false);
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const promo = bookingPromo(date, pax, children, cake);
  const saturday = new Date(`${date}T12:00:00Z`).getUTCDay() === 6;
  const eventLink = day?.redirectOnEvent && /^https:\/\//i.test(day.redirectUrl ?? "") ? day.redirectUrl : undefined;
  const dates = calendar?.dates ?? defaultNightDates;
  const today = todayIso();
  const monthDate = new Date(`${month}T12:00:00Z`);
  const monthOffset = (monthDate.getUTCDay() + 6) % 7;
  const monthLength = new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)).getUTCDate();
  const dateOpen = date !== specialBookingDate && bookingCalendarDay(date, calendar?.schedule ?? null).open;

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/booking/calendar", { signal: request.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((value) => { if (!request.signal.aborted && value) setCalendar(value); })
      .catch(() => undefined);
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (!dateOpen) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/booking?date=${encodeURIComponent(date)}&pax=${pax}`, { signal: request.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message);
        if (!request.signal.aborted) { setDay(data.day); setPreview(data.preview === true); }
      } catch (reason) {
        if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : "Disponibilità non verificabile.");
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [date, dateOpen, pax, refresh]);

  function resetSlots() {
    setDay(null); setSelection(null); setLoading(true); setError("");
  }

  function goTo(next: number) {
    setError(""); setStep(next);
    requestAnimationFrame(() => { heading.current?.focus(); heading.current?.scrollIntoView({ block: "start" }); });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || submitting.current) return;
    submitting.current = true;
    setSending(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/booking", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(data), date, pax, children, cake,
          time: selection.slot.time, band: selection.band.code, isWaitlist: !selection.slot.enabled,
          privacyAccepted: data.has("privacy"), marketingAccepted: data.has("marketing"), warningAccepted: data.has("warning") }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message);
      setResult(body); goTo(3);
    } catch (reason) {
      setError(reason instanceof Error && reason.message !== "Failed to fetch" ? reason.message :
        "Registrazione non verificata. Contatta il locale prima di riprovare.");
    } finally {
      submitting.current = false; setSending(false);
    }
  }

  const dateLabel = date ? formatInRome(`${date}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" }) : "";
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <div className="panel overflow-hidden rounded-[2rem]">
      <header className="space-y-2 px-5 pt-5">
        <p className="minimal-eyebrow">Passaggio {step} di 3</p>
        <h1 ref={heading} tabIndex={-1} className="scroll-mt-24 font-serif text-3xl font-bold text-[var(--text)]">
          {step === 1 ? "Prenota al Tortuga" : step === 2 ? "I tuoi dati" : result?.preview ? "Simulazione completata" : result?.isWaitlist ? "Richiesta in lista d’attesa" : "Richiesta inviata"}
        </h1>
      </header>
      {preview && <p className="panel-muted mx-5 mt-4 rounded-xl p-3 text-sm">Anteprima locale con orari di prova.</p>}
      {step === 1 && <div className="grid gap-4 p-5">
        <div className="grid gap-2 text-sm">
          <button type="button" className={`${field} text-left font-semibold`} aria-expanded={calendarOpen}
            onClick={() => { setMonth(`${date.slice(0, 7)}-01`); setCalendarOpen(!calendarOpen); }}>{dateLabel} · Cambia data</button>
          {calendarOpen && <div className="panel-muted space-y-3 rounded-xl p-3">
            <div className="flex items-center justify-between gap-2">
              {[-1, 0, 1].map((delta) => delta === 0 ? <strong key={delta} className="capitalize">{formatInRome(monthDate, { month: "long", year: "numeric" })}</strong> :
                <button key={delta} type="button" className="px-2 py-1" aria-label={delta < 0 ? "Mese precedente" : "Mese successivo"}
                  disabled={delta < 0 && month <= `${today.slice(0, 7)}-01`}
                  onClick={() => setMonth(new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + delta, 1)).toISOString().slice(0, 10))}>{delta < 0 ? "‹" : "›"}</button>)}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((dayName) => <span key={dayName} className="text-xs">{dayName}</span>)}
              {Array.from({ length: monthOffset }, (_, i) => <span key={`empty-${i}`} />)}
              {Array.from({ length: monthLength }, (_, i) => {
                const key = `${month.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`;
                const special = bookingCalendarDay(key, calendar?.schedule ?? null).special;
                const night = featuredBookingNight(key, dates);
                const tag = [special ? "Apertura straordinaria" : "", night, key === specialBookingDate ? "Capodanno" : ""].filter(Boolean).join(" · ");
                const blocked = key < today || key > getRomeDateIsoWithOffset(365) || key === specialBookingDate || !bookingCalendarDay(key, calendar?.schedule ?? null).open;
                return <button key={key} type="button" aria-pressed={key === date} title={tag || undefined}
                  aria-label={[formatInRome(`${key}T12:00:00Z`, { day: "numeric", month: "long", year: "numeric" }), tag].filter(Boolean).join(" · ")}
                  disabled={blocked} className={`min-h-10 rounded-lg disabled:opacity-40 ${key === date ? "minimal-primary" : tag ? "border border-amber-500 font-bold" : ""}`}
                  onClick={() => { if (key !== date) { resetSlots(); setDate(key); } setCalendarOpen(false); }}>{i + 1}</button>;
              })}
            </div>
            <p className="text-xs text-[var(--text-muted)]">Il bordo evidenzia aperture straordinarie e serate speciali.</p>
          </div>}
          {featuredBookingNight(date, dates) && <p className="font-semibold">{featuredBookingNight(date, dates)}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm font-semibold">Posti a tavola
            <select className={field} value={pax} onChange={(e) => { const count = Number(e.target.value); resetSlots(); setPax(count); setChildren((value) => Math.min(value, count)); }}>
              {Array.from({ length: 100 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">Bambini sotto i 10 anni
            <select className={field} value={children} onChange={(e) => setChildren(Number(e.target.value))}>
              {Array.from({ length: pax + 1 }, (_, i) => <option key={i}>{i}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cake} onChange={(e) => setCake(e.target.checked)} /> Porti una torta?</label>
        {promo && <p className="panel-muted rounded-xl p-3 text-sm">Promo 10+ adulti: quota omaggio per {promo === "festeggiato" ? "il festeggiato" : "l’organizzatore"}.</p>}
        {!dateOpen ? <p role="status">Scegli un’altra data per la prenotazione ordinaria.</p> : loading && <p role="status">Verifica degli orari…</p>}
        {error && <div role="alert" className="space-y-2"><p>{error}</p><button className="minimal-secondary" onClick={() => { resetSlots(); setRefresh((n) => n + 1); }}>Riprova</button></div>}
        {dateOpen && !loading && !error && (day?.eventBlocked || !day?.bands.some((band) => band.slots.length)) && <p>{day?.unavailableMessage || "Nessun orario disponibile per questa selezione."} <a className="underline" href="tel:+393793593799">Chiama il locale</a></p>}
        {eventLink && <a className="underline" href={eventLink}>Informazioni e prenotazione dell’evento</a>}
        {dateOpen && !loading && !day?.eventBlocked && day?.bands.map((band, index) => <fieldset key={`${band.code}-${index}`} className="space-y-2">
          <legend className="text-sm font-bold">{band.label}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {band.slots.filter((slot) => /^\d{2}:\d{2}$/.test(slot.time)).map((slot, slotIndex) => <button key={`${slot.time}-${slotIndex}`} type="button"
              className={`${selection?.slot === slot ? "minimal-primary" : "panel-muted"} ${bookingSlotEvent(date, slot.time, dates) ? "border border-amber-500" : ""} flex min-h-12 flex-col items-center justify-center rounded-xl p-2 text-sm`}
              aria-pressed={selection?.slot === slot} onClick={() => setSelection({ band, slot })}>
              <strong>{slot.time}</strong>{!slot.enabled && <small>Lista d’attesa</small>}
              {bookingSlotEvent(date, slot.time, dates) && <small>{bookingSlotEvent(date, slot.time, dates)}</small>}
              {(slot.discount?.message || (saturday && slot.time >= "21:30")) && <small>{slot.discount?.message || "10% di sconto"}</small>}
            </button>)}
          </div>
        </fieldset>)}
        {selection && !selection.slot.enabled && <p className="text-sm">Per le {selection.slot.time} puoi inviare una richiesta in lista d’attesa.</p>}
        <button className="minimal-primary w-full disabled:opacity-50" disabled={!dateOpen || !selection || loading} onClick={() => goTo(2)}>Continua</button>
      </div>}
      {step === 2 && selection && <form className="grid gap-4 p-5" onSubmit={submit}>
        <p className="panel-muted rounded-xl p-3 text-sm">{dateLabel} · {selection.slot.time} · {pax} posti{selection.slot.enabled ? "" : " · Lista d’attesa"}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Nome<input className={field} name="firstName" autoComplete="given-name" maxLength={100} required /></label>
          <label className="grid gap-1 text-sm">Cognome<input className={field} name="lastName" autoComplete="family-name" maxLength={100} /></label>
          <label className="grid gap-1 text-sm">Telefono<input className={field} name="phone" type="tel" autoComplete="tel" maxLength={25} required /></label>
          <label className="grid gap-1 text-sm">Email<input className={field} name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        </div>
        {promo === "festeggiato" && <label className="grid gap-1 text-sm">Nome del festeggiato<input className={field} name="celebrant" maxLength={100} /></label>}
        <label className="grid gap-1 text-sm">Note facoltative (allergie, seggiolone)<textarea className={field} name="note" rows={3} maxLength={1000} /></label>
        {selection.band.warning && <div className="panel-muted rounded-xl p-3 text-sm"><p>{selection.band.warning}</p>{selection.band.showWarningCheckbox && <label className="mt-2 flex gap-2"><input type="checkbox" name="warning" required /> Ho letto l’avviso</label>}</div>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="privacy" required /><span>Accetto l’<a href="https://tortugabay.it/privacy-policy/" target="_blank" rel="noreferrer" className="underline">informativa sulla privacy</a>.</span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="marketing" /> Accetto di ricevere novità e promozioni.</label>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" className="minimal-secondary" disabled={sending} onClick={() => goTo(1)}>Indietro</button>
          <button className="minimal-primary" disabled={sending}>{sending ? "Invio in corso…" : selection.slot.enabled ? "Invia la richiesta" : "Entra in lista d’attesa"}</button>
        </div>
      </form>}
      {step === 3 && result && <div className="space-y-3 p-5">
        <p>{result.preview ? "Hai completato il flusso di prova." : result.isWaitlist ? "Ti contatteremo se si libera un tavolo." : "La richiesta è stata registrata ed è in attesa di conferma."}</p>
        <p>Codice richiesta <strong>{result.code}</strong></p>
        <Link href="/" className="minimal-primary">Torna alla Home</Link>
      </div>}
      </div>
    </section>
  );
}
