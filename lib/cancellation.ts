/**
 * Cancellation policies, as set up in Hostaway (Settings → Cancellation
 * policies) and assigned per listing. Safe to import in client components.
 */

export interface CancellationTier {
  /** Percentage of the total refunded. */
  refund: number;
  /** Applies when cancelling at least this many days before arrival. */
  days: number;
}

export interface CancellationPolicy {
  id?: number;
  name: string;
  /** Most generous first. Empty = non-refundable. */
  tiers: CancellationTier[];
}

/** The snapshot's policy (Hostaway "Flexible"), used if Hostaway can't be reached. */
export const defaultPolicy: CancellationPolicy = {
  name: "Flexible",
  tiers: [
    { refund: 100, days: 14 },
    { refund: 50, days: 7 },
  ],
};

const period = (days: number) =>
  days >= 1
    ? `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`
    : `${Math.max(1, Math.round(days * 24))} hours`;

export interface CancellationStep {
  value: string;
  label: string;
  when: string;
  /** The last, no-refund step. */
  final?: boolean;
}

/** The policy as a timeline: one step per tier, then "None" inside the last window. */
export function policySteps(policy: CancellationPolicy = defaultPolicy): CancellationStep[] {
  if (!policy.tiers.length) return [{ value: "None", label: "refunded", when: "Non-refundable once booked", final: true }];
  const steps: CancellationStep[] = policy.tiers.map((t) => ({
    value: `${t.refund}%`,
    label: "refund",
    when: `Up to ${period(t.days)} before arrival`,
  }));
  const last = policy.tiers.at(-1)!;
  if (last.days > 0) steps.push({ value: "None", label: "refunded", when: `Within ${period(last.days)} of arrival`, final: true });
  return steps;
}

/** One line for compact spots, e.g. "100% refund up to 14 days before arrival". */
export function policySummary(policy: CancellationPolicy = defaultPolicy): string {
  const best = policy.tiers[0];
  if (!best) return "Non-refundable once booked";
  return best.refund >= 100
    ? `Full refund up to ${period(best.days)} before arrival`
    : `${best.refund}% refund up to ${period(best.days)} before arrival`;
}

/** Same policy? (Compared by rules, not id, so identical copies group together.) */
export const policyKey = (p: CancellationPolicy) => `${p.name}|${p.tiers.map((t) => `${t.refund}@${t.days}`).join(",")}`;
