"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the confirmation page every few seconds until the webhook has booked the stay. */
export default function ConfirmPoller({ every = 3000, max = 20 }: { every?: number; max?: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      if (++n > max) return clearInterval(t);
      router.refresh();
    }, every);
    return () => clearInterval(t);
  }, [router, every, max]);
  return null;
}
