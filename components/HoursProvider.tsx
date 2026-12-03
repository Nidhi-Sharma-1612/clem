"use client";

import { createContext, useContext } from "react";
import { site } from "@/lib/site";

export interface Hours {
  checkIn: string;
  checkOut: string;
}

const HoursContext = createContext<Hours>({ checkIn: site.checkIn, checkOut: site.checkOut });

/** Check-in/out times from Hostaway, set once in the root layout. */
export function HoursProvider({ hours, children }: { hours: Hours; children: React.ReactNode }) {
  return <HoursContext.Provider value={hours}>{children}</HoursContext.Provider>;
}

export const useHours = () => useContext(HoursContext);
