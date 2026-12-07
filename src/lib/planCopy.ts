// The marketing plan's wording (PlanPage). One vetted standard for every agent,
// with an optional per-agent override an operator can set (Forms → Thanks tab →
// "Marketing plan wording"). Stored as agent_profiles.plan_copy — only the
// fields that differ from the standard, so an unedited field keeps tracking the
// standard even if we change it here later. Blank always falls back to standard.
//
// Only prose that is true for every seller lives here. The timing tip (which
// depends on the lead's timeline) and the status banner (which uses the agent's
// name) stay in code. Each field is a small, safe HTML string (<strong>/<em>
// only) — operators edit it inline on the plan preview like a doc, and what
// they save is sanitised to that same subset.
//
// KEEP IN STEP with: PlanPage (renders this + the inline editor), the three
// plan RPCs (open/get_sample/get_page_plan return plan_copy).

export interface PlanCopy {
  /** The bold line under the big title. */
  subtitle: string;
  sellHeading: string;
  /** Selling points, each a small HTML string (<strong>/<em> only). */
  sellBullets: string[];
  docsHeading: string;
  docs: string[];
  docsSmall: string;
  tipHeading: string;
  salesHeading: string;
  ctaHeading: string;
  ctaBody: string;
  footerNote: string;
}

export const DEFAULT_PLAN_COPY: PlanCopy = {
  subtitle: "How I'll sell your home, what to have ready, and the one thing to do now.",
  sellHeading: "How I'll sell your home",
  sellBullets: [
    "<strong>You pay nothing until your home is sold.</strong> My commission is only paid on transfer.",
    "<strong>The right asking price, from real sales.</strong> Homes that start too high take longer, sell for less, or go stale.",
    "<strong>Marketed online, and to buyers I'm already talking to</strong> in your area.",
    "<strong>I handle the viewings and the offers</strong>, so you don't have to.",
    "<strong>You choose the attorney.</strong> If you don't have one, I can recommend attorneys I trust.",
    "<strong>Regular updates</strong> on who viewed your home and what they said.",
  ],
  docsHeading: "Documents to have ready",
  docs: [
    "Your ID (and your spouse's ID, if you are married in community of property)",
    "Proof of address (a utility bill, or any account with your address on it)",
    "Your latest rates bill from the municipality",
    "Your levy statement (only for a sectional title)",
  ],
  docsSmall:
    "Certificates for electrical, gas, an electric fence or solar come later. The attorney asks for them after the sale is signed. I will help you arrange them.",
  tipHeading: "The one thing to do now",
  salesHeading: "Homes I've sold recently",
  ctaHeading: "Book your free consultation",
  ctaBody:
    "When we speak, I'll go through your price and exactly how I'll market your home. Tell me when suits you for a quick call or visit.",
  footerNote: "Free. You do not have to sell.",
};

/** Only the fields an operator changed. What we store in plan_copy. */
export type PlanCopyOverride = Partial<PlanCopy>;

const STRING_KEYS = ["subtitle", "sellHeading", "docsHeading", "docsSmall", "tipHeading", "salesHeading", "ctaHeading", "ctaBody", "footerNote"] as const;
const LIST_KEYS = ["sellBullets", "docs"] as const;

/** The standard, with any set overrides laid on top. Blank/missing = standard. */
export function mergePlanCopy(override: unknown): PlanCopy {
  const o = override && typeof override === "object" ? (override as Record<string, unknown>) : {};
  const out = { ...DEFAULT_PLAN_COPY, sellBullets: [...DEFAULT_PLAN_COPY.sellBullets], docs: [...DEFAULT_PLAN_COPY.docs] };
  for (const k of STRING_KEYS) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) out[k] = v;
  }
  for (const k of LIST_KEYS) {
    const v = o[k];
    if (Array.isArray(v)) {
      const items = v.map((x) => String(x).trim()).filter(Boolean);
      if (items.length) out[k] = items;
    }
  }
  return out;
}

/** Keep only the fields that differ from the standard, so unedited copy keeps
 *  tracking the standard. An all-standard draft stores nothing ({}). */
export function diffPlanCopy(draft: PlanCopy): PlanCopyOverride {
  const out: PlanCopyOverride = {};
  for (const k of STRING_KEYS) {
    if (draft[k].trim() && draft[k].trim() !== DEFAULT_PLAN_COPY[k]) out[k] = draft[k].trim();
  }
  for (const k of LIST_KEYS) {
    const items = draft[k].map((x) => x.trim()).filter(Boolean);
    if (items.length && JSON.stringify(items) !== JSON.stringify(DEFAULT_PLAN_COPY[k])) out[k] = items;
  }
  return out;
}
