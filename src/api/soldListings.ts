import { supabase, getActiveAgentId } from "./_client";

export type SoldListingStatus = "sold" | "listed";

export interface SoldListing {
  id: string;
  agentId: string;
  imageUrl: string | null;
  address: string;
  price: number | null;
  /** Free text the agent typed where a price goes ("POA", "Offers over R2m").
   *  When set it's shown verbatim; otherwise the numeric price is shown. */
  priceLabel: string | null;
  status: SoldListingStatus;
  sortOrder: number;
}

interface Row {
  id: string;
  agent_id: string;
  image_url: string | null;
  address: string;
  price: number | null;
  price_label: string | null;
  status: SoldListingStatus;
  sort_order: number;
}

function toListing(r: Row): SoldListing {
  return {
    id: r.id,
    agentId: r.agent_id,
    imageUrl: r.image_url,
    address: r.address,
    price: r.price != null ? Number(r.price) : null,
    priceLabel: r.price_label ?? null,
    status: r.status,
    sortOrder: r.sort_order,
  };
}

/** What the agent typed in the price box. A plain rand amount (digits, with or
 *  without "R", spaces or commas) becomes a number so it shows as "R 1 970 000".
 *  Anything else — "POA", "Offers over R2m" — is kept verbatim as a label. */
export function parsePriceInput(raw: string): { price: number | null; priceLabel: string | null } {
  const t = raw.trim();
  if (!t) return { price: null, priceLabel: null };
  const bare = t.replace(/^r\s*/i, "").replace(/[\s,]/g, "");
  if (/^\d+$/.test(bare)) return { price: Number(bare), priceLabel: null };
  return { price: null, priceLabel: t };
}

/** How a listing's price reads: the label verbatim, else "R 1 970 000", else "". */
export function priceText(l: Pick<SoldListing, "price" | "priceLabel">): string {
  if (l.priceLabel) return l.priceLabel;
  return l.price != null ? "R" + Math.round(l.price).toLocaleString("en-ZA") : "";
}

/** Public: sold listings for a given agent (used on the public lead pages). */
export async function listSoldListingsForAgent(agentId: string): Promise<SoldListing[]> {
  const { data, error } = await supabase
    .from("sold_listings")
    .select("*")
    .eq("agent_id", agentId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data as Row[]).map(toListing);
}

/** Editor: the active agent's sold listings (operator manages these). */
export async function listMySoldListings(): Promise<SoldListing[]> {
  const agentId = await getActiveAgentId();
  return listSoldListingsForAgent(agentId);
}

export async function addSoldListing(input: { imageUrl: string | null; address: string; price: number | null; priceLabel?: string | null; status: SoldListingStatus }): Promise<void> {
  const agentId = await getActiveAgentId();
  const { data: maxRow } = await supabase
    .from("sold_listings")
    .select("sort_order")
    .eq("agent_id", agentId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextOrder = (maxRow?.sort_order ?? -1) + 1;
  const { error } = await supabase.from("sold_listings").insert({
    agent_id: agentId,
    image_url: input.imageUrl,
    address: input.address,
    price: input.price,
    price_label: input.priceLabel ?? null,
    status: input.status,
    sort_order: nextOrder,
  });
  if (error) throw new Error(error.message);
}

export async function deleteSoldListing(id: string): Promise<void> {
  const { error } = await supabase.from("sold_listings").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
