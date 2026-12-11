"use client";

import { createContext, useCallback, useContext, useState, type RefCallback } from "react";
import { useRouter } from "next/navigation";
import { useCurrentCustomerStatus } from "@/components/customer-status-context";
import { useDemoScenario } from "@/components/demo-scenario-provider";
import { useOnPremiseAccess } from "@/lib/on-premise-access";
type BookingContextValue = {
  openBooking: () => void;
  showBookingButton: boolean;
  hasUpcomingReservationSoon: boolean;
  bookingCtaRef: RefCallback<HTMLElement>;
};

const BookingContext = createContext<BookingContextValue>({
  openBooking: () => undefined,
  showBookingButton: false,
  hasUpcomingReservationSoon: false,
  bookingCtaRef: () => undefined,
});
export const useBookingOverlay = () => useContext(BookingContext);
 
export function BookingOverlayProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const openBooking = useCallback(() => router.push("/prenota"), [router]);
  const [now] = useState(() => Date.now());
  const customer = useCurrentCustomerStatus();
  const { scenario } = useDemoScenario();
  const { hasAccess: hasOnPremiseAccess } = useOnPremiseAccess();
  const fifteenDays = 15 * 24 * 60 * 60 * 1000;
  const hasUpcomingReservationSoon = scenario.enabled
    ? scenario.hasReservation
    : (customer.profile?.upcomingReservations ?? []).some((reservation) => {
        const timestamp = Date.parse(reservation.dateTime);
        const elapsed = timestamp - now;
        return Number.isFinite(timestamp) && elapsed >= 0 && elapsed <= fifteenDays;
      });
  const isOnPremise = scenario.enabled ? scenario.onPremise : hasOnPremiseAccess;
  const showBookingButton = scenario.enabled
    ? !hasUpcomingReservationSoon && !isOnPremise
    : !customer.loading && !hasUpcomingReservationSoon && !isOnPremise;

  const bookingCtaRef = useCallback<RefCallback<HTMLElement>>(() => undefined, []);
 
  return <BookingContext.Provider value={{ openBooking, showBookingButton, hasUpcomingReservationSoon, bookingCtaRef }}>
    {children}
  </BookingContext.Provider>;
}
