import { unstable_cache } from "next/cache";

import {
  coopertoConfig,
  hasCoopertoLiveConfig,
  tortugaRooms,
} from "@/lib/config";
import {
  mockBookingAvailability,
  mockBookingBootstrap,
  mockBookingCreate,
  mockFidelityCards,
  mockActivateFidelityCard,
  mockUpdateProfileContact,
  mockWaitlistCreate,
  mockVenues,
} from "@/lib/cooperto/mock";
import type {
  BookingAvailabilityResponse,
  BookingBootstrapResponse,
  BookingCreateInput,
  BookingCreateResponse,
  BookingDay,
  BookingModule,
  BookingRoom,
  CoopertoBookingDay,
  CoopertoBookingModule,
  CoopertoContact,
  CoopertoCreateContactRequest,
  CoopertoGenerateCouponRequest,
  CoopertoGenerateCouponResponse,
  CoopertoCreateQueueRequest,
  CoopertoCreateReservationRequest,
  CoopertoUpdateReservationStatusRequest,
  DataSource,
  CoopertoFidelityCard,
  CoopertoListResponse,
  CoopertoRegisterVisitRequest,
  CoopertoRegisterVisitResponse,
  CoopertoAddContactTagsRequest,
  CoopertoUpdateFidelityCardRequest,
  CoopertoReservation,
  CoopertoWaitlistEntry,
  CoopertoVenue,
  CoopertoVenueHours,
  ProfileUpdateInput,
  ProfileResponse,
  FidelityActivationResponse,
  RegisterVisitResponse,
  UpcomingReservation,
  VenueResponse,
  WaitlistCreateInput,
  WaitlistCreateResponse,
  CoopertoAddPointsRequest,
  CoopertoCreateContactMovementRequest,
  CoopertoCreateReservationMovementRequest,
} from "@/lib/cooperto/types";
import { logServerEvent, measureServerOperation } from "@/lib/observability";
import { buildCoopertoDateTime, buildCoopertoNowDateTime } from "@/lib/utils";
import { normalizeItalianPhone } from "@/lib/validation/phone";

const withQuery = (path: string, query: Record<string, string | number | undefined>) => {
  const url = new URL(path, coopertoConfig.apiBaseUrl);

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
};

const coopertoFetch = async <T>(
  path: string,
  init?: RequestInit & { query?: Record<string, string | number | undefined> },
): Promise<T> => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  const url = withQuery(path, init?.query ?? {});

  logServerEvent("info", "cooperto_request_prepared", {
    path,
    method: init?.method || "GET",
    hasBody: Boolean(init?.body),
    queryKeys: Object.keys(init?.query ?? {}).length,
  });

  const response = await measureServerOperation(
    "cooperto_request",
    async () =>
      fetch(url, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(7_000),
        headers: {
          Authorization: `Bearer ${coopertoConfig.apiKey}`,
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...init?.headers,
        },
        cache: "no-store",
      }),
    {
      path,
      method: init?.method || "GET",
    },
  );

  if (!response.ok) {
    const body = await response.text();
    if (response.status === 404) {
      console.warn(`[Cooperto API 404] ${init?.method || "GET"} ${path} - Contatto non trovato`);
    } else {
      console.error(`[Cooperto API Error] ${init?.method || "GET"} ${path}`, {
        status: response.status,
        statusText: response.statusText,
        body,
      });
    }
    throw new Error(body || `Cooperto ha risposto con ${response.status}.`);
  }

  const body = await response.text();

  if (!body) {
    return null as T;
  }

  try {
    const parsed = JSON.parse(body);
    return parsed as T;
  } catch (parseError) {
    console.error(`[Cooperto API Parse Error] ${path}`, { body, error: parseError });
    throw new Error("Risposta da Cooperto non valida (JSON corrotto).");
  }
};

/**
 * Esegue una funzione con tentativi multipli in caso di errori di transazione Cooperto.
 */
async function withRetry<T>(
  operation: () => Promise<T>,
  options: { maxRetries?: number; delayMs?: number } = {}
): Promise<T> {
  const { maxRetries = 5, delayMs = 3000 } = options;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      // Controlliamo se è un errore di transazione (tipico di SQL Server/EF su Cooperto)
      const isTransactionError = 
        errorMessage.includes("starting a transaction") || 
        errorMessage.includes("deadlock") ||
        errorMessage.includes("transaction was aborted");

      if (isTransactionError && attempt < maxRetries) {
        const waitTime = delayMs * attempt;
        console.warn(`[Cooperto Retry] Errore di transazione rilevato (Tentativo ${attempt}/${maxRetries}). Nuova prova tra ${waitTime}ms...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }
      
      throw error;
    }
  }
  
  throw lastError;
}

const normalizeRooms = (rooms?: CoopertoBookingModule["SaleAbilitate"]): BookingRoom[] => {
  const allowedCodes =
    coopertoConfig.bookingRoomCodes.length > 0
      ? new Set(coopertoConfig.bookingRoomCodes)
      : null;

  return (rooms ?? [])
    .filter((room) => {
      if (!room.CodiceSala) {
        return false;
      }
      return allowedCodes ? allowedCodes.has(room.CodiceSala) : true;
    })
    .map((room) => ({
      code: room.CodiceSala ?? "",
      name: room.NomePubblico || room.Nome || tortugaRooms[room.CodiceSala ?? ""] || "Sala",
      publicName:
        room.NomePubblico || tortugaRooms[room.CodiceSala ?? ""] || room.Nome || undefined,
    }));
};

const normalizeModule = (module: CoopertoBookingModule | null): BookingModule | null => {
  if (!module?.CodiceModulo) {
    return null;
  }

  const rooms = normalizeRooms(module.SaleAbilitate);
  return {
    code: module.CodiceModulo,
    name: module.Nome || "Prenotazioni Tortuga",
    type: module.TipoModulo,
    allowsRoomSelection: Boolean(module.AbilitaSceltaSala),
    rooms,
  };
};

const normalizeDays = (days: CoopertoBookingDay[]): BookingDay[] =>
  days.map((day) => ({
    date: day.Data ?? "",
    unavailableMessage: day.MessaggioOrariNonDisponibili,
    eventBlocked: Boolean(day.BloccoPerEvento),
    redirectOnEvent: Boolean(day.RedirectPerEvento),
    redirectUrl: day.LinkRedirectEvento,
    bands:
      day.FasceOrarie?.map((band) => ({
        code: band.CodiceFascia ?? band.Etichetta ?? "fascia",
        label: band.Etichetta ?? "Fascia oraria",
        type: band.TipoFascia,
        durationMinutes: band.MinutiPermanenza,
        warning: band.Avviso,
        showWarningCheckbox: Boolean(band.MostraFlagPresaVisioneAvviso),
        slots:
          band.Slots?.map((slot) => ({
            time: slot.Orario ?? "",
            enabled: Boolean(slot.Abilitato),
            statusCode: slot.IDStatoPrenotazioneDefault ?? 1,
            beyondMidnight: Boolean(slot.SlotOltreMezzanotte),
            discount:
              slot.MostraSconto || slot.Sconto || slot.MessaggioSconto
                ? {
                    amount: slot.Sconto,
                    labelType: slot.TipoLabelSconto,
                    code: slot.CodiceSconto,
                    icon: slot.IconaSconto,
                    message: slot.MessaggioSconto,
                  }
                : undefined,
          })) ?? [],
      })) ?? [],
  }));

const fallbackSource = <T extends { source: DataSource }>(data: T): T => ({
  ...data,
  source: "fallback" as T["source"],
});

const normalizeEmail = (value?: string) => value?.trim().toLowerCase() ?? "";

const getCoopertoNationalPhone = (value?: string) =>
  normalizeItalianPhone(value ?? "")?.nationalNumber ?? "";
const getCoopertoInternationalPhone = (value?: string) =>
  normalizeItalianPhone(value ?? "")?.normalizedE164 ?? "";
const normalizeContactCode = (value?: string) => value?.trim() ?? "";

const buildWaitlistNote = (input: WaitlistCreateInput) => {
  const roomName = input.roomCode ? tortugaRooms[input.roomCode] : "";
  const contextLines = [
    "Richiesta lista d'attesa da web app Tortuga.",
    `Data desiderata: ${input.date}.`,
    `Orario desiderato: ${input.requestedTime?.trim() || "Prima disponibilita utile"}.`,
    `Persone richieste: ${input.pax}.`,
    roomName ? `Sala desiderata: ${roomName}.` : "",
  ].filter(Boolean);

  if (!input.note?.trim()) {
    return contextLines.join("\n");
  }

  return [...contextLines, "", `Note cliente: ${input.note.trim()}`].join("\n");
};

const resolveWaitlistReservationTime = (requestedTime?: string) => {
  if (!requestedTime) {
    return "19:00";
  }

  const normalized = requestedTime.trim();
  if (/^\d{2}:\d{2}$/.test(normalized)) {
    return normalized;
  }

  return "19:00";
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const markAvailabilityAsUnavailable = (
  availability: BookingAvailabilityResponse,
): BookingAvailabilityResponse => ({
  ...availability,
  days: availability.days.map((day) => ({
    ...day,
    bands: day.bands.map((band) => ({
      ...band,
      slots: band.slots.map((slot) => ({
        ...slot,
        enabled: false,
      })),
    })),
  })),
});

const getReservationFromWaitlistEntry = async (email: string) => {
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail) {
    return null;
  }

  const reservations = await coopertoFetch<CoopertoListResponse<CoopertoReservation>>(
    "/api/Prenotazioni/ElencoByEMailContatto",
    {
      query: {
        emailContatto: normalizedEmail,
        skip: 0,
        pageSize: 100,
      },
    },
  );

  const now = Date.now();

  return reservations.data
    .filter((reservation) => {
      const dateTime = reservation.DataPrenotazione ?? "";
      const timestamp = Date.parse(dateTime);

      return Boolean(
        reservation.CodicePrenotazione &&
          dateTime &&
          !Number.isNaN(timestamp) &&
          timestamp >= now,
      );
    })
    .sort(
      (left, right) =>
        Date.parse(right.DataPrenotazione ?? "") - Date.parse(left.DataPrenotazione ?? ""),
    )[0] ?? null;
};

const updateReservationStatus = async (
  input: CoopertoUpdateReservationStatusRequest,
) => {
  return await coopertoFetch<boolean>("/api/Prenotazioni/AggiornaStato", {
    method: "POST",
    body: JSON.stringify(input),
  });
};

const buildBookingNote = (input: BookingCreateInput) => {
  const roomName = input.roomCode ? tortugaRooms[input.roomCode] : "";
  const roomLine = roomName ? `Sala scelta: ${roomName}.` : "";

  if (!input.note?.trim()) {
    return roomLine || undefined;
  }

  return roomLine
    ? `${roomLine}\n\nNote cliente: ${input.note.trim()}`
    : input.note.trim();
};

const buildBirthDateDateTime = (birthDate?: string) =>
  birthDate ? `${birthDate}T00:00:00` : undefined;

const cleanStateLabel = (value?: string) => value?.trim().toLowerCase() ?? "";

const getUpcomingReservationStateLabel = (
  reservation: CoopertoReservation,
): string | null => {
  const stateLabel = cleanStateLabel(reservation.LabelStato);

  if (
    /annull|cancell|cancel|rifiut|respint|scadut|chius|eliminat|no[-\s]?show/.test(
      stateLabel,
    )
  ) {
    return null;
  }

  if (/attesa/.test(stateLabel)) {
    return "In lista d'attesa";
  }

  if (/accett|confermat|approvat/.test(stateLabel) || reservation.CodiceStato === 2) {
    return "Accettata";
  }

  if (
    /da confermare|richiest|nuov|in verifica|pending/.test(stateLabel) ||
    reservation.CodiceStato === 1
  ) {
    return "Da confermare";
  }

  return reservation.LabelStato?.trim() || null;
};

const normalizeUpcomingReservations = (
  reservations: CoopertoReservation[],
  filterContext: {
    expectedEmail?: string;
    expectedContactCode?: string;
  },
): UpcomingReservation[] => {
  const now = Date.now();
  const expectedEmail = normalizeEmail(filterContext.expectedEmail);
  const expectedContactCode = normalizeContactCode(filterContext.expectedContactCode);
  const filterMode = expectedEmail
    ? "email-strict"
    : expectedContactCode
      ? "contact-code-strict"
      : "no-identity-empty";

  if (!expectedEmail && !expectedContactCode) {
    console.info("[Tortuga reservations] filtro applicato", {
      emailUtente: null,
      codiceContatto: null,
      prenotazioniRicevute: reservations.length,
      prenotazioniMostrate: 0,
      filtro: filterMode,
    });
    return [];
  }

  const normalizedReservations: Array<UpcomingReservation | null> = reservations.map(
    (reservation) => {
      const reservationEmail = normalizeEmail(reservation.Email);
      const reservationContactCode = normalizeContactCode(reservation.CodiceContatto);

      if (expectedEmail && reservationEmail !== expectedEmail) {
        return null;
      }

      if (!expectedEmail && expectedContactCode && reservationContactCode !== expectedContactCode) {
        return null;
      }

      const dateTime = reservation.DataPrenotazione ?? "";
      const reservationTimestamp = Date.parse(dateTime);
      const stateLabel = getUpcomingReservationStateLabel(reservation);

      if (!dateTime || Number.isNaN(reservationTimestamp) || reservationTimestamp <= now) {
        return null;
      }

      if (!stateLabel) {
        return null;
      }

      const roomName =
        reservation.NomeSala?.trim() ||
        reservation.Tavoli?.map((table) => table.NomeTavolo?.trim())
          .filter(Boolean)
          .join(", ") ||
        undefined;

      return {
        reservationCode: reservation.CodicePrenotazione,
        email: reservationEmail || undefined,
        contactCode: reservationContactCode || undefined,
        dateTime,
        pax: reservation.Pax,
        roomName,
        stateLabel,
      };
    },
  );

  return normalizedReservations
    .filter((reservation): reservation is UpcomingReservation => Boolean(reservation))
    .sort((left, right) => Date.parse(left.dateTime) - Date.parse(right.dateTime));
};

export const getBookingBootstrap = unstable_cache(
  async (): Promise<BookingBootstrapResponse> => {
    if (!hasCoopertoLiveConfig) {
      return mockBookingBootstrap();
    }

    try {
      const response = await coopertoFetch<CoopertoListResponse<CoopertoBookingModule>>(
        "/api/Prenotazioni/ElencoModuliPrenotazione",
        {
          query: {
            codiceSede: coopertoConfig.sedeCode,
            skip: 0,
            pageSize: 100,
          },
        },
      );

      const selectedModule =
        response.data.find(
          (module) => module.CodiceModulo === coopertoConfig.bookingModuleCode,
        ) ?? null;

      const normalized = normalizeModule(selectedModule);

      if (!normalized) {
        throw new Error("Modulo prenotazione configurato non trovato.");
      }

      return {
        source: "live",
        module: normalized,
        rooms: normalized.rooms,
        defaultRoomCode: normalized.rooms[0]?.code,
      };
    } catch {
      return fallbackSource(await mockBookingBootstrap());
    }
  },
  ["cooperto-booking-bootstrap"],
  { revalidate: 300 }
);

export const getBookingAvailability = unstable_cache(
  async (
    date: string,
    pax: number,
    roomCode?: string,
    moduleCode?: string,
  ): Promise<BookingAvailabilityResponse> => {
    if (!hasCoopertoLiveConfig) {
      return mockBookingAvailability(date, pax, roomCode);
    }

    const activeModuleCode = moduleCode || coopertoConfig.bookingModuleCode;

    try {
      const response = await coopertoFetch<CoopertoBookingDay[]>(
        "/api/Prenotazioni/OrariModulo",
        {
          query: {
            codiceModulo: activeModuleCode,
            data: date,
            pax,
            codiceSala: roomCode,
          },
        },
      );
      const liveAvailability: BookingAvailabilityResponse = {
        source: "live",
        date,
        pax,
        roomCode,
        days: normalizeDays(response),
      };

      const hasAnySlots = liveAvailability.days.some((day) =>
        day.bands.some((band) => band.slots.length > 0),
      );

      if (hasAnySlots) {
        return liveAvailability;
      }

      const previewResponse = await coopertoFetch<CoopertoBookingDay[]>(
        "/api/Prenotazioni/OrariModulo",
        {
          query: {
            codiceModulo: activeModuleCode,
            data: date,
            pax: 1,
            codiceSala: roomCode,
          },
        },
      );

      return markAvailabilityAsUnavailable({
        source: "live",
        date,
        pax,
        roomCode,
        days: normalizeDays(previewResponse),
      });
    } catch (error) {
      // Se l'errore contiene il codice SALA_NON_SELEZIONABILE_MODULO, lo propaghiamo intatto
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (errorMessage.includes("SALA_NON_SELEZIONABILE_MODULO")) {
        throw new Error("SALA_NON_SELEZIONABILE_MODULO");
      }
      return fallbackSource(await mockBookingAvailability(date, pax, roomCode));
    }
  },
  ["cooperto-booking-availability"],
  { revalidate: 60 }
);

export const createBooking = async (
  input: BookingCreateInput,
): Promise<BookingCreateResponse> => {
  if (!hasCoopertoLiveConfig) {
    return mockBookingCreate(input);
  }

  const activeModuleCode = input.moduleCode || coopertoConfig.bookingModuleCode;

  const requestBody: CoopertoCreateReservationRequest = {
    CodiceSede: coopertoConfig.sedeCode,
    DataPrenotazione: buildCoopertoDateTime(input.date, input.time),
    CodiceStato: input.statusCode ?? 1,
    CodiceSala: input.roomCode,
    CodiceModulo: activeModuleCode,
    CodiceModuloPrenotazione: activeModuleCode,
    Pax: input.pax,
    Nome: input.firstName,
    Cognome: input.lastName,
    Telefono: getCoopertoNationalPhone(input.phone),
    Email: input.email,
    Note: buildBookingNote(input),
    ConsensoPrivacy: input.privacyAccepted,
    ConsensoMarketing: input.marketingAccepted,
  };

  try {
    const reservation = await coopertoFetch<CoopertoReservation>("/api/Prenotazioni/Crea", {
      method: "POST",
      query: {
        codiceSala: input.roomCode,
        codiceModulo: activeModuleCode,
      },
      body: JSON.stringify(requestBody),
    });

    return {
      source: "live",
      reservation,
    };
  } catch (error) {
    console.error("[Cooperto createBooking] Errore critico:", error);
    if (hasCoopertoLiveConfig) {
      throw error;
    }
    return fallbackSource(await mockBookingCreate(input));
  }
};

export const createWaitlist = async (
  input: WaitlistCreateInput,
): Promise<WaitlistCreateResponse> => {
  if (!hasCoopertoLiveConfig) {
    return mockWaitlistCreate(input);
  }

  const activeModuleCode = input.moduleCode || coopertoConfig.bookingModuleCode;

  try {
    const reservation = await coopertoFetch<CoopertoReservation>("/api/Prenotazioni/Crea", {
      method: "POST",
      body: JSON.stringify({
        CodiceSede: coopertoConfig.sedeCode,
        DataPrenotazione: buildCoopertoDateTime(
          input.date,
          resolveWaitlistReservationTime(input.requestedTime),
        ),
        CodiceStato: 1,
        Pax: input.pax,
        CodiceSala: input.roomCode,
        CodiceModulo: activeModuleCode,
        CodiceModuloPrenotazione: activeModuleCode,
        Nome: input.firstName,
        Cognome: input.lastName,
        Telefono: input.phone,
        Email: input.email,
        Note: buildWaitlistNote(input),
        ConsensoPrivacy: input.privacyAccepted,
        ConsensoMarketing: input.marketingAccepted,
      }),
    });

    const reservationEmail = input.email?.trim();
    if (reservationEmail) {
      let foundReservation: CoopertoReservation | null = null;

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await sleep(700);
        foundReservation = await getReservationFromWaitlistEntry(reservationEmail);
        if (foundReservation?.CodicePrenotazione) {
          break;
        }
      }

      if (foundReservation?.CodicePrenotazione) {
        try {
          await updateReservationStatus({
            CodicePrenotazione: foundReservation.CodicePrenotazione,
            CodiceStato: 8,
          });
        } catch (error) {
          console.warn("[Cooperto createWaitlist] Impossibile promuovere la prenotazione a lista d'attesa:", error);
        }
      }
    }

    return {
      source: "live",
      entry: {
        CodiceCoda: reservation.CodicePrenotazione,
        CodiceContatto: reservation.CodiceContatto,
        CodiceSede: reservation.CodiceSede,
        DataCreazione: reservation.DataCreazione,
        DataCoda: reservation.DataPrenotazione,
        Nome: reservation.Nome,
        Cognome: reservation.Cognome,
        Telefono: reservation.Telefono,
        Email: reservation.Email,
        Pax: reservation.Pax,
        Note: reservation.Note,
        LinkCoda: "",
        MinutiAttesaMin: 0,
        MinutiAttesaMax: 0,
      },
    };
  } catch (error) {
    console.error("[Cooperto createWaitlist] Errore critico:", error);
    if (hasCoopertoLiveConfig) {
      throw error;
    }
    return fallbackSource(await mockWaitlistCreate(input));
  }
};

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const MAX_MEMORY_CACHE_ENTRIES = 500;

export const getCached = <T>(key: string): T | undefined => {
  const entry = memoryCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return undefined;
  }
  return entry.value as T;
};

export const setCached = <T>(key: string, value: T, ttlMs: number): void => {
  if (!memoryCache.has(key) && memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of memoryCache.entries()) {
      if (now > v.expiresAt) memoryCache.delete(k);
    }
    if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey) memoryCache.delete(oldestKey);
    }
  }
  memoryCache.set(key, { value, expiresAt: Date.now() + ttlMs });
};

export const invalidateProfileCache = (queryOrCode?: string): void => {
  if (!queryOrCode) {
    memoryCache.clear();
    return;
  }
  const normalized = queryOrCode.trim().toLowerCase();
  for (const key of memoryCache.keys()) {
    if (key.includes(normalized)) {
      memoryCache.delete(key);
    }
  }
};

const getFidelityCardsCached = async (): Promise<CoopertoListResponse<CoopertoFidelityCard>> => {
  const cacheKey = "fidelity_cards_all";
  const cached = getCached<CoopertoListResponse<CoopertoFidelityCard>>(cacheKey);
  if (cached) return cached;

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey) as Promise<CoopertoListResponse<CoopertoFidelityCard>>;
  }

  const promise = (async () => {
    try {
      const res = await coopertoFetch<CoopertoListResponse<CoopertoFidelityCard>>("/api/FidelityCard/Elenco", {
        query: { skip: 0, pageSize: 100 },
      });
      setCached(cacheKey, res, 300_000);
      return res;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, promise);
  return promise;
};

export const getProfileData = async (
  lookupMode: "email" | "contactCode",
  query: string,
): Promise<ProfileResponse> => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  const normalizedQuery = query.trim().toLowerCase();
  const cacheKey = `profile:${lookupMode}:${normalizedQuery}`;

  const cachedProfile = getCached<ProfileResponse>(cacheKey);
  if (cachedProfile) {
    return cachedProfile;
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey) as Promise<ProfileResponse>;
  }

  const fetchPromise = (async () => {
    try {
      const contact = await coopertoFetch<CoopertoContact>(
        lookupMode === "email"
          ? "/api/Contatti/DettagliByEMail"
          : "/api/Contatti/DettagliByCodiceContatto",
        {
          query:
            lookupMode === "email"
              ? { email: query }
              : { codiceContatto: query },
        },
      );

      const contactCode =
        contact.CodiceContatto || (lookupMode === "contactCode" ? query : "");
      const expectedReservationEmail =
        lookupMode === "email" ? normalizeEmail(query) : normalizeEmail(contact.Email);

      const [points, coupons, cards, reservations] = await Promise.allSettled([
        contactCode
          ? coopertoFetch<number>("/api/Contatti/SaldoPuntiByCodiceContatto", {
              query: { codiceContatto: contactCode },
            })
          : Promise.resolve(null),
        contactCode
          ? coopertoFetch<ProfileResponse["coupons"]>(
              "/api/Contatti/ElencoCouponContatto",
              {
                query: { codiceContatto: contactCode },
              },
            )
          : Promise.resolve([]),
        getFidelityCardsCached(),
        contactCode
          ? coopertoFetch<CoopertoListResponse<CoopertoReservation>>(
              "/api/Prenotazioni/ElencoByCodiceContatto",
              {
                query: {
                  codiceContatto: contactCode,
                  skip: 0,
                  pageSize: 100,
                },
              },
            )
          : Promise.resolve(null),
      ]);

      const reservationData = reservations.status === "fulfilled" ? reservations.value : null;
      const upcomingReservations = normalizeUpcomingReservations(reservationData?.data ?? [], {
        expectedEmail: expectedReservationEmail,
        expectedContactCode: contactCode,
      });

      console.info("[Tortuga reservations] filtro applicato", {
        emailUtente: expectedReservationEmail || null,
        codiceContatto: contactCode || null,
        prenotazioniRicevute: reservationData?.data?.length ?? 0,
        prenotazioniMostrate: upcomingReservations.length,
        filtro: expectedReservationEmail ? "email-strict" : "contact-code-strict",
        prenotazioniRicevuteDebug:
          reservationData?.data?.map((reservation) => ({
            codicePrenotazione: reservation.CodicePrenotazione ?? null,
            email: normalizeEmail(reservation.Email) || null,
            codiceContatto: normalizeContactCode(reservation.CodiceContatto) || null,
            dataPrenotazione: reservation.DataPrenotazione ?? null,
          })) ?? [],
      });

      const profileResult: ProfileResponse = {
        source: "live",
        contact,
        points: points.status === "fulfilled" ? points.value : null,
        coupons: coupons.status === "fulfilled" ? coupons.value : [],
        fidelityCards: cards.status === "fulfilled" ? cards.value.data : [],
        upcomingReservations,
        lookupMode,
        query,
      };

      setCached(cacheKey, profileResult, 60_000);
      if (contactCode) {
        setCached(`profile:contactCode:${contactCode.toLowerCase()}`, profileResult, 60_000);
      }
      if (contact.Email) {
        setCached(`profile:email:${contact.Email.trim().toLowerCase()}`, profileResult, 60_000);
      }

      return profileResult;
    } catch (error) {
      console.error(`[Cooperto getProfileData] Profilo non disponibile per ${query} (${lookupMode}):`, error);
      throw error;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, fetchPromise);
  return fetchPromise;
};

export const updateProfileContact = async (
  input: ProfileUpdateInput,
): Promise<ProfileResponse> => {
  if (!hasCoopertoLiveConfig) {
    return mockUpdateProfileContact(input);
  }

  const requestBody: CoopertoCreateContactRequest = {
    Nome: input.firstName,
    Cognome: input.lastName,
    Email: input.email,
    Telefono: getCoopertoInternationalPhone(input.phone) || undefined,
    DataDiNascita: buildBirthDateDateTime(input.birthDate),
    ConsensoMarketing: input.marketingConsent,
    SovrascriviDati: true,
  };

  try {
    const contact = await coopertoFetch<CoopertoContact>("/api/Contatti/Crea", {
      method: "POST",
      body: JSON.stringify(requestBody),
    });

    const nextEmail = contact.Email?.trim() || input.email.trim();
    const nextContactCode = contact.CodiceContatto?.trim();

    invalidateProfileCache(nextEmail);
    if (nextContactCode) invalidateProfileCache(nextContactCode);

    if (nextEmail) {
      return getProfileData("email", nextEmail);
    }

    if (nextContactCode) {
      return getProfileData("contactCode", nextContactCode);
    }

    return {
      source: "live",
      contact,
      points: contact.SaldoPuntiCard ?? null,
      coupons: [],
      fidelityCards: [],
      upcomingReservations: [],
      lookupMode: "email",
      query: input.email,
    };
  } catch (error) {
    console.error("[Cooperto updateProfileContact] Errore critico:", error);
    if (hasCoopertoLiveConfig) {
      throw error;
    }
    return fallbackSource(await mockUpdateProfileContact(input));
  }
};

export const upsertContactByEmail = async ({
  firstName,
  email,
}: {
  firstName: string;
  email: string;
}): Promise<CoopertoContact> => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  invalidateProfileCache(email);

  return coopertoFetch<CoopertoContact>("/api/Contatti/Crea", {
    method: "POST",
    body: JSON.stringify({
      Nome: firstName.trim(),
      Email: email.trim().toLowerCase(),
      SovrascriviDati: true,
    } satisfies CoopertoCreateContactRequest),
  });
};

export const generateContactCoupon = async (
  request: CoopertoGenerateCouponRequest,
): Promise<CoopertoGenerateCouponResponse> => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  return coopertoFetch<CoopertoGenerateCouponResponse>("/api/Contatti/GeneraCoupon", {
    method: "POST",
    body: JSON.stringify(request),
  });
};

export const getFidelityCards = unstable_cache(
  async (): Promise<CoopertoFidelityCard[]> => {
    if (!hasCoopertoLiveConfig) {
      return mockFidelityCards();
    }

    const response = await coopertoFetch<CoopertoListResponse<CoopertoFidelityCard>>(
      "/api/FidelityCard/Elenco",
      {
        query: { skip: 0, pageSize: 100 },
      },
    );

    return response.data;
  },
  ["cooperto-fidelity-cards"],
  { revalidate: 300 }
);

const fidelityActivationError =
  "Non siamo riusciti ad attivare la card in automatico. Chiedi a un pirata.";

const updateContactFidelityCard = async (
  requestBody: CoopertoUpdateFidelityCardRequest,
) => {
  return await withRetry(() => 
    coopertoFetch<unknown>("/api/Contatti/AggiornaFidelityCard", {
      method: "POST",
      body: JSON.stringify(requestBody),
    })
  );
};

export const activateFidelityCard = async ({
  contactCode,
}: {
  contactCode: string;
}): Promise<FidelityActivationResponse> => {
  const normalizedContactCode = contactCode.trim();

  if (!normalizedContactCode) {
    throw new Error("Codice contatto mancante.");
  }

  const profile = await getProfileData("contactCode", normalizedContactCode);
  const activeCardCode = profile.contact?.CodiceCard?.trim() ?? "";

  if (activeCardCode) {
    return {
      source: profile.source,
      status: "already_active",
      cardCode: activeCardCode,
      profile,
    };
  }

  if (!hasCoopertoLiveConfig) {
    return mockActivateFidelityCard(
      normalizedContactCode,
      coopertoConfig.defaultFidelityCardCode || "mock-auto-fidelity",
    );
  }

  try {
    console.info(`[Cooperto Fidelity] Tentativo attivazione automatica per: ${normalizedContactCode}`);
    await updateContactFidelityCard({
      codiceContatto: normalizedContactCode,
    });
  } catch (autoActivationError) {
    console.warn(`[Cooperto Fidelity] Attivazione automatica (senza codice) fallita per: ${normalizedContactCode}`, {
      error: autoActivationError instanceof Error ? autoActivationError.message : autoActivationError,
      cause: autoActivationError instanceof Error ? autoActivationError.cause : undefined,
    });
    const configuredCardCode = coopertoConfig.defaultFidelityCardCode;

    if (!configuredCardCode) {
      console.error("[Cooperto Fidelity] Nessun codice card predefinito configurato (COOPERTO_DEFAULT_FIDELITY_CARD_CODE).");
      throw new Error(fidelityActivationError, { cause: autoActivationError });
    }

    try {
      console.info(`[Cooperto Fidelity] Tentativo attivazione con codice predefinito (${configuredCardCode}) per: ${normalizedContactCode}`);
      await updateContactFidelityCard({
        codiceContatto: normalizedContactCode,
        codiceCard: configuredCardCode,
      });
    } catch (configuredActivationError) {
      console.error(`[Cooperto Fidelity] Attivazione con codice predefinito (${configuredCardCode}) fallita per: ${normalizedContactCode}`, {
        error: configuredActivationError instanceof Error ? configuredActivationError.message : configuredActivationError,
        cause: configuredActivationError instanceof Error ? configuredActivationError.cause : undefined,
      });
      throw new Error(fidelityActivationError, {
        cause: configuredActivationError,
      });
    }
  }

  // Attende 1 secondo per consentire la propagazione dell'attivazione sul DB Cooperto
  await sleep(1000);

  const refreshedProfile = await getProfileData("contactCode", normalizedContactCode);
  const refreshedCardCode = refreshedProfile.contact?.CodiceCard?.trim() ?? "";

  if (!refreshedCardCode) {
    throw new Error(fidelityActivationError);
  }

  return {
    source: "live",
    status: "activated",
    cardCode: refreshedCardCode,
    profile: refreshedProfile,
  };
};

export const registerContactVisit = async ({
  contactCode,
  venueCode,
}: {
  contactCode: string;
  venueCode: string;
}): Promise<RegisterVisitResponse> => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  const visitDate = buildCoopertoNowDateTime();
  const requestBody: CoopertoRegisterVisitRequest = {
    codiceContatto: contactCode,
    codiceSede: venueCode,
    dataVisita: visitDate,
  };

  const visit = await coopertoFetch<CoopertoRegisterVisitResponse>(
    "/api/Contatti/RegistraVisita",
    {
      method: "POST",
      body: JSON.stringify(requestBody),
    },
  );

  return {
    source: "live",
    visit,
    visitDate,
  };
};

export const addTagsToContact = async ({
  contactCode,
  venueCode,
  tags,
}: {
  contactCode: string;
  venueCode: string;
  tags: string[];
}) => {
  if (!hasCoopertoLiveConfig) {
    throw new Error("Configurazione Cooperto non presente.");
  }

  const requestBody: CoopertoAddContactTagsRequest = {
    CodiceSede: venueCode,
    CodiceContatto: contactCode,
    CreaTagSeNonPresente: true,
    Tags: tags,
  };

  const added = await coopertoFetch<boolean>("/api/Contatti/AggiungiTags", {
    method: "POST",
    body: JSON.stringify(requestBody),
  });

  if (!added) {
    throw new Error("Cooperto non ha confermato l'associazione del tag visita.");
  }

  return added;
};

export const addTagsToContactByEmailOrCode = async ({
  email,
  contactCode,
  tags,
}: {
  email?: string;
  contactCode?: string;
  tags: string[];
}) => {
  if (!hasCoopertoLiveConfig || tags.length === 0) return false;
  try {
    let targetCode = contactCode;
    if (!targetCode && email) {
      const profile = await getProfileData("email", email).catch(() => null);
      targetCode = profile?.contact?.CodiceContatto;
    }
    if (!targetCode) return false;
    const venueCode = coopertoConfig.sedeCode;
    if (!venueCode) return false;

    await addTagsToContact({
      contactCode: targetCode,
      venueCode,
      tags,
    });

    invalidateProfileCache(email);
    invalidateProfileCache(targetCode);
    return true;
  } catch (err) {
    console.warn("[Cooperto AddTags] Impossibile applicare i tag:", tags, err);
    return false;
  }
};

export const getVenuesData = async (): Promise<VenueResponse> => {
  if (!hasCoopertoLiveConfig) {
    return mockVenues();
  }

  try {
    const venuesResponse = await coopertoFetch<CoopertoListResponse<CoopertoVenue>>(
      "/api/Sedi/Elenco",
      {
        query: { skip: 0, pageSize: 100 },
      },
    );

    const hoursEntries = await Promise.allSettled(
      venuesResponse.data.map(async (venue) => ({
        code: venue.CodiceSede ?? "",
        hours: venue.CodiceSede
          ? await coopertoFetch<CoopertoVenueHours>("/api/Sedi/ElencoOrari", {
              query: { codiceSede: venue.CodiceSede },
            })
          : null,
      })),
    );

    return {
      source: "live",
      venues: venuesResponse.data.map((venue) => {
        const hoursResult = hoursEntries.find(
          (entry) =>
            entry.status === "fulfilled" && entry.value.code === venue.CodiceSede,
        );

        return {
          ...venue,
          isPrimary: venue.CodiceSede === coopertoConfig.sedeCode,
          hours: hoursResult?.status === "fulfilled" ? hoursResult.value.hours : null,
        };
      }),
    };
  } catch {
    return fallbackSource(await mockVenues());
  }
};

export const addPointsToContact = async (
  request: CoopertoAddPointsRequest,
): Promise<number> => {
  if (!hasCoopertoLiveConfig) {
    console.info("[Cooperto Mock] Aggiunti punti:", request);
    return (request.punti || 0) + 100; // Mock return
  }

  console.info(`[Cooperto API] Aggiunta punti per ${request.codiceContatto}: ${request.punti} punti.`);

  return await withRetry(() => 
    coopertoFetch<number>("/api/Contatti/AggiungiPuntiCard", {
      method: "POST",
      body: JSON.stringify(request),
    }),
    { maxRetries: 3, delayMs: 2000 }
  );
};

export const createContactMovement = async (
  request: CoopertoCreateContactMovementRequest,
): Promise<boolean> => {
  if (!hasCoopertoLiveConfig) {
    console.info("[Cooperto Mock] Creato movimento contatto:", request);
    return true;
  }

  console.info(`[Cooperto API] Creazione movimento per ${request.CodiceContatto}: €${request.Importo}.`);

  return await coopertoFetch<boolean>("/api/Contatti/CreaMovimento", {
    method: "POST",
    body: JSON.stringify(request),
  });
};

export const createReservationMovement = async (
  request: CoopertoCreateReservationMovementRequest,
): Promise<boolean> => {
  if (!hasCoopertoLiveConfig) {
    console.info("[Cooperto Mock] Creato movimento prenotazione:", request);
    return true;
  }

  console.info(`[Cooperto API] Creazione movimento su prenotazione ${request.CodicePrenotazione}: €${request.Importo}.`);

  return await coopertoFetch<boolean>("/api/Prenotazioni/CreaMovimento", {
    method: "POST",
    body: JSON.stringify(request),
  });
};

export const getContactReservations = async (
  contactCode: string,
): Promise<CoopertoReservation[]> => {
  if (!hasCoopertoLiveConfig) {
    return [];
  }

  const response = await coopertoFetch<CoopertoListResponse<CoopertoReservation>>(
    "/api/Prenotazioni/ElencoByCodiceContatto",
    {
      query: {
        codiceContatto: contactCode,
        skip: 0,
        pageSize: 100,
      },
    },
  );

  return response.data;
};
