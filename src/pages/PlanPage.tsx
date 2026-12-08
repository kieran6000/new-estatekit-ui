import { createElement, useCallback, useEffect, useRef, useState, type ElementType, type MouseEvent as ReactMouseEvent } from "react";
import QRCode from "qrcode";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../api/_client";
import "./plan.css";
import { getPagePlan } from "../api/pagePlan";
import { prettyPhone as tidyPhone, waDigits } from "../lib/phone";
import { diffPlanCopy, mergePlanCopy, type PlanCopy } from "../lib/planCopy";
import { savePlanCopy } from "../api/planCopy";
import { useIsOperator } from "../hooks/useAutomations";

// The "Marketing Plan" linked from the confirmation email
// (leads.estatekit.co/plan/<token>). One standard plan for every seller and
// every agent (Bennie, Sept 2026: keep it simple, people don't read long
// plans). Only their name, address and one timing tip are personal.
// Every line must be true for every agent: agent-specific promises (show
// house, paying for certificates...) need a per-agent opt-in first.
// Real proof only: the agent's own recent sales, no invented testimonials,
// and no generated signature.
//
// /plan/sample/<agent id>: the same page with the agent's real details and a
// made-up seller, opened from the Forms page so agents see what sellers get.
// Only for the agent themselves or an operator; nothing is logged.

const TITLE = "Your Marketing Plan";

interface Plan {
  lead_id: string;
  lead_name: string;
  address: string;
  reason: string;
  timeline: string;
  date: string;
  agent_name: string;
  company: string;
  agent_email: string;
  agent_phone: string;
  photo: string | null;
  accent: string;
  page_slug: string | null;
  sales: { address: string; price: number | null; price_label?: string | null; status: string; image_url: string | null }[];
  /** "pdf": the form's lead magnet is a PDF; only pdf_url and title come back. */
  kind?: "plan" | "pdf";
  pdf_url?: string | null;
  title?: string;
  /** Per-agent wording override (only the changed fields), laid over the
   *  standard by mergePlanCopy. Raw jsonb from the RPC. */
  plan_copy?: unknown;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const SIZE_KW = new Set(["xx-small", "x-small", "small", "medium", "large", "x-large", "xx-large"]);
/** A colour we're happy to store and show: #hex, rgb(), or a plain colour
 *  name (letters only — never url()/expressions). Anything else is dropped. */
function safeColor(v: string): string | null {
  const s = v.trim().toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
  if (/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(s)) return s;
  if (/^[a-z]{3,20}$/.test(s)) return s;
  return null;
}
/** A font size within sane bounds: a CSS keyword, or 8–48px / 0.6–3em. */
function safeSize(v: string): string | null {
  const s = v.trim().toLowerCase();
  if (SIZE_KW.has(s)) return s;
  const px = s.match(/^(\d{1,2}(?:\.\d+)?)px$/);
  if (px) return `${Math.min(48, Math.max(8, parseFloat(px[1])))}px`;
  const em = s.match(/^(\d(?:\.\d+)?)em$/);
  if (em) return `${Math.min(3, Math.max(0.6, parseFloat(em[1])))}em`;
  return null;
}
// <font size="1..7"> → the nearest CSS keyword (for browsers that still emit it).
const FONT_SIZE_ATTR = ["", "x-small", "small", "medium", "large", "x-large", "xx-large", "xx-large"];

/** Keep plain text plus the safe formatting the toolbar can apply — bold,
 *  italic, text colour, highlight colour and font size — however the browser's
 *  edit commands wrapped it (<b>/<strong>, <i>/<em>, <font>, inline styles).
 *  Everything else is unwrapped to its text, and every colour/size is
 *  validated, so nothing unsafe is ever stored or shown. */
function sanitizeInline(html: string): string {
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  const walk = (node: Node): string => {
    let out = "";
    node.childNodes.forEach((c) => {
      if (c.nodeType === Node.TEXT_NODE) { out += esc(c.textContent || ""); return; }
      if (c.nodeType !== Node.ELEMENT_NODE) return;
      const el = c as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === "br") { out += " "; return; }
      const style = (el.getAttribute("style") || "").toLowerCase();
      const decl: Record<string, string> = {};
      style.split(";").forEach((d) => {
        const i = d.indexOf(":");
        if (i > 0) decl[d.slice(0, i).trim()] = d.slice(i + 1).trim();
      });
      const bold = tag === "b" || tag === "strong" || /^(bold|[6-9]00)$/.test(decl["font-weight"] || "");
      const ital = tag === "i" || tag === "em" || decl["font-style"] === "italic";
      const color = safeColor(decl["color"] || (tag === "font" ? el.getAttribute("color") || "" : ""));
      const bg = safeColor(decl["background-color"] || decl["background"] || "");
      const sizeAttr = tag === "font" ? FONT_SIZE_ATTR[Number(el.getAttribute("size")) || 0] || "" : "";
      const size = safeSize(decl["font-size"] || sizeAttr);
      let piece = walk(el);
      if (ital) piece = `<em>${piece}</em>`;
      if (bold) piece = `<strong>${piece}</strong>`;
      const styles = [
        color && `color:${color}`,
        bg && bg !== "transparent" && `background-color:${bg}`,
        size && `font-size:${size}`,
      ].filter(Boolean);
      if (styles.length) piece = `<span style="${styles.join(";")}">${piece}</span>`;
      out += piece;
    });
    return out;
  };
  return walk(tmp).replace(/[ \t\n]+/g, " ").trim();
}

// Toolbar palettes (operator plan editor). Text colours, highlighters, sizes.
const TEXT_COLORS = ["#1a1a1a", "#1565c0", "#c62828", "#2e7d32", "#e65100", "#6a1b9a", "#616161"];
const HILITES = ["#fff59d", "#c8e6c9", "#bbdefb", "#f8bbd0", "transparent"];
const SIZES: [string, string][] = [["Small", "2"], ["Normal", "3"], ["Large", "5"], ["Huge", "6"]];

/** A text region of the plan. Shows its HTML and, in edit mode, lets an
 *  operator type and format it in place. Uncontrolled: the DOM holds the text
 *  while editing; `resetTick` forces it back to `html` on cancel/reset. */
function Editable({ html, editing, as = "span", field, item, className, resetTick }: {
  html: string; editing: boolean; as?: ElementType; field?: string; item?: boolean; className?: string; resetTick: number;
}) {
  const setContent = useCallback((el: HTMLElement | null) => { if (el) el.innerHTML = html; }, [html, resetTick]);
  return createElement(as, {
    ref: setContent,
    className,
    contentEditable: editing || undefined,
    suppressContentEditableWarning: true,
    "data-ek-field": field,
    "data-ek-item": item ? "" : undefined,
  });
}

type TimeKey = "asap" | "1-3" | "3-6" | "6-12" | "notsure";

const TIMES: Record<TimeKey, { label: string; tipTitle: string; tip: string }> = {
  asap: {
    label: "As soon as possible",
    tipTitle: "Do this this week",
    tip: "If you have a bond, tell your bank you are selling. The bank needs 90 days (3 months) of notice. This is what slows down most quick sales.",
  },
  "1-3": {
    label: "In 1 to 3 months",
    tipTitle: "Tell your bank now",
    tip: "If you have a bond, the bank needs 90 days (3 months) of notice before you sell. You plan to sell sooner than that. Tell them when the house goes on the market, or you may pay a penalty.",
  },
  "3-6": {
    label: "In 3 to 6 months",
    tipTitle: "Use this time",
    tip: "You have time to fix small things, like broken lights and leaking taps. Buyers notice these. I can tell you which fixes are worth it.",
  },
  "6-12": {
    label: "In 6 to 12 months",
    tipTitle: "No rush",
    tip: "You have time on your side. Knowing your home's value now helps you pick the right moment to sell.",
  },
  notsure: {
    label: "Not decided yet",
    tipTitle: "No rush",
    tip: "You do not need to decide today. Knowing what your house is worth makes the choice much easier.",
  },
};

function timeKey(t: string): TimeKey {
  const s = t.toLowerCase();
  if (s.startsWith("as soon") || s.startsWith("immediately")) return "asap";
  if (s.startsWith("1 –") || s.startsWith("1-")) return "1-3";
  if (s.startsWith("3 –") || s.startsWith("3-")) return "3-6";
  if (s.startsWith("6 –") || s.startsWith("6-") || s.startsWith("12")) return "6-12";
  return "notsure";
}

const tidy = (a: string) => (a === a.toLowerCase() ? a.replace(/\b([a-z])/g, (m) => m.toUpperCase()) : a);
const money = (n: number | null) => (n ? "R " + n.toLocaleString("en-ZA") : "");
const digits = (s: string) => waDigits(s) || (s || "").replace(/\D/g, "");
const prettyPhone = (s: string) => tidyPhone(s);

/** `from` = where the link was opened ("thanks" = the thank-you page; none =
 *  the email), so the lead's history says which. */
async function getPlan(token: string, from: string | null): Promise<Plan | null> {
  const { data, error } = await supabase.rpc("open_selling_plan", { p_token: token, p_from: from });
  if (error) throw new Error(error.message);
  return (data as Plan) ?? null;
}

/** From the thank-you page the plan can be opened a moment before the lead
 *  has finished saving, so wait a few seconds for it before giving up. */
async function getPlanPatiently(token: string, from: string | null): Promise<Plan | null> {
  for (let i = 0; ; i++) {
    const plan = await getPlan(token, from);
    if (plan || from !== "thanks" || i >= 6) return plan;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// The general plan's tip: true for anyone selling with a bond, whatever their timing.
const GENERAL_TIP = {
  tipTitle: "Tell your bank early",
  tip: "If you have a bond, the bank needs 90 days (3 months) of notice before you sell. Telling them early avoids a penalty and delays.",
};

async function getSamplePlan(agentId: string): Promise<Plan | null> {
  const { data, error } = await supabase.rpc("get_sample_selling_plan", { p_agent: agentId });
  if (error) throw new Error(error.message);
  return (data as Plan) ?? null;
}

export default function PlanPage() {
  const { token = "", agentId = "", slug = "" } = useParams();
  const [params] = useSearchParams();
  const from = params.get("from") === "thanks" ? "thanks" : null;
  const sample = !!agentId;
  // /plan/general/<form>: the plan without anyone's details, for people who
  // come from a Facebook instant form's end button (we don't know who they are).
  const general = !!slug;
  const valid = general ? /^[a-z0-9-]{1,80}$/.test(slug) : sample ? /^[0-9a-f-]{36}$/i.test(agentId) : /^[a-f0-9]{32}$/.test(token);
  // Read once: every load would otherwise count as another open.
  const { data: plan, isLoading, isError } = useQuery({
    queryKey: general ? ["pagePlan", slug] : sample ? ["samplePlan", agentId] : ["plan", token],
    queryFn: (): Promise<Plan | null> => (general ? getPagePlan(slug) : sample ? getSamplePlan(agentId) : getPlanPatiently(token, from)),
    enabled: valid,
    staleTime: Infinity,
    retry: 1,
  });

  const qc = useQueryClient();
  const { data: isOperator } = useIsOperator();
  const canEdit = sample && isOperator === true;
  const [editing, setEditing] = useState(false);
  const [palette, setPalette] = useState<null | "text" | "hilite" | "size">(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [resetTick, setResetTick] = useState(0);
  const [extra, setExtra] = useState({ sellBullets: 0, docs: 0 });
  const articleRef = useRef<HTMLElement>(null);

  const t = general ? { label: "", ...GENERAL_TIP } : TIMES[timeKey(plan?.timeline || "")];
  useEffect(() => {
    if (plan) document.title = `${TITLE} · ${plan.agent_name}`;
  }, [plan]);

  if (!valid || isError || (!isLoading && !plan)) {
    return (
      <div className="plan-viewer">
        <div className="plan-page plan-missing">
          <h1>This plan isn't available</h1>
          <p>{sample ? "Log in to EstateKit first, then open the sample again from your Forms page." : "The link may be incomplete. Check the email you received, or contact your agent."}</p>
        </div>
      </div>
    );
  }
  if (isLoading || !plan) return <div className="plan-viewer"><div className="plan-page plan-loading" /></div>;
  if (plan.kind === "pdf") return <PdfRedirect url={plan.pdf_url ?? ""} title={plan.title ?? ""} />;

  const copy = mergePlanCopy(plan.plan_copy);

  // --- Inline editing (sample preview, operators only) ---
  // Runs a formatting command on the current selection, keeping it inline
  // (styleWithCSS) so the sanitiser can read colour/size off the style.
  const run = (cmd: string, val?: string) => (e: ReactMouseEvent) => {
    e.preventDefault();
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand(cmd, false, val);
  };
  const togglePalette = (which: "text" | "hilite" | "size") => (e: ReactMouseEvent) => {
    e.preventDefault();
    setPalette((p) => (p === which ? null : which));
  };
  const startEdit = () => { setErr(""); setPalette(null); setExtra({ sellBullets: 0, docs: 0 }); setEditing(true); };
  const cancelEdit = () => { setErr(""); setPalette(null); setExtra({ sellBullets: 0, docs: 0 }); setResetTick((x) => x + 1); setEditing(false); };
  const ed = (field: keyof PlanCopy) => (
    <Editable as="span" html={copy[field] as string} editing={editing} field={field} resetTick={resetTick} />
  );
  async function saveEdits() {
    const root = articleRef.current;
    if (!root) return;
    setSaving(true); setErr("");
    try {
      const get = (f: keyof PlanCopy) => {
        const el = root.querySelector(`[data-ek-field="${f}"]`);
        return el ? sanitizeInline(el.innerHTML) : (copy[f] as string);
      };
      const getList = (f: keyof PlanCopy): string[] => {
        const c = root.querySelector(`[data-ek-list="${f}"]`);
        if (!c) return copy[f] as string[];
        return Array.from(c.querySelectorAll("[data-ek-item]")).map((el) => sanitizeInline((el as HTMLElement).innerHTML)).filter(Boolean);
      };
      const next: PlanCopy = {
        subtitle: get("subtitle"), sellHeading: get("sellHeading"), sellBullets: getList("sellBullets"),
        docsHeading: get("docsHeading"), docs: getList("docs"), docsSmall: get("docsSmall"),
        tipHeading: get("tipHeading"), salesHeading: get("salesHeading"),
        ctaHeading: get("ctaHeading"), ctaBody: get("ctaBody"), footerNote: get("footerNote"),
      };
      await savePlanCopy(agentId, diffPlanCopy(next));
      await qc.invalidateQueries({ queryKey: ["samplePlan", agentId] });
      setExtra({ sellBullets: 0, docs: 0 });
      setPalette(null);
      setEditing(false);
    } catch (e) {
      console.error(e);
      setErr("Couldn't save — check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }
  async function resetEdits() {
    setSaving(true); setErr("");
    try {
      await savePlanCopy(agentId, {});
      await qc.invalidateQueries({ queryKey: ["samplePlan", agentId] });
      setExtra({ sellBullets: 0, docs: 0 });
      setResetTick((x) => x + 1);
    } catch (e) {
      console.error(e);
      setErr("Couldn't reset — try again.");
    } finally {
      setSaving(false);
    }
  }

  const agentFirst = plan.agent_name.split(/\s+/)[0] || "your agent";
  const initials = plan.agent_name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const phone = digits(plan.agent_phone);
  const waUrl = phone
    ? general
      ? `https://wa.me/${phone}?text=${encodeURIComponent(`Hi ${agentFirst}, I just asked for a free home evaluation and read your marketing plan. When suits you for a quick call?`)}`
      : sample
        ? `https://wa.me/${phone}`
        : `/w/${plan.lead_id}/plan`
    : "";
  const address = tidy(plan.address);
  // Stable for this lead, so it reads the same every time they open it.
  const ref = `EK-${(plan.date.match(/\d{4}$/) || [""])[0]}-${plan.lead_id.replace(/-/g, "").slice(0, 5).toUpperCase()}`;

  return (
    <div className={`plan-viewer${editing ? " plan-edit" : ""}`} style={{ ["--accent" as string]: plan.accent }}>
      <div className="plan-bar">
        <span className="plan-file">
          {editing ? "Editing — click in any text and type; highlight to use the tools" : sample ? "Sample: what your sellers get (made-up seller, your details)" : TITLE}
        </span>
        {err && <span className="plan-bar-err">{err}</span>}
        {editing ? (
          <>
            <button type="button" className="plan-fmt" title="Bold (Ctrl+B)" onMouseDown={run("bold")}><b>B</b></button>
            <button type="button" className="plan-fmt" title="Italic (Ctrl+I)" onMouseDown={run("italic")}><i>I</i></button>

            <span className="plan-pop">
              <button type="button" className="plan-fmt plan-fmt-stack" title="Text colour" onMouseDown={togglePalette("text")}>
                A<span className="plan-fmt-bar" style={{ background: "#1565c0" }} />
              </button>
              {palette === "text" && (
                <span className="plan-swatches">
                  {TEXT_COLORS.map((c) => (
                    <button key={c} type="button" className="plan-swatch" style={{ background: c }} title={c} onMouseDown={run("foreColor", c)} />
                  ))}
                </span>
              )}
            </span>

            <span className="plan-pop">
              <button type="button" className="plan-fmt plan-fmt-stack" title="Highlight" onMouseDown={togglePalette("hilite")}>
                A<span className="plan-fmt-bar" style={{ background: "#fbc02d" }} />
              </button>
              {palette === "hilite" && (
                <span className="plan-swatches">
                  {HILITES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`plan-swatch${c === "transparent" ? " plan-swatch-none" : ""}`}
                      style={c === "transparent" ? undefined : { background: c }}
                      title={c === "transparent" ? "No highlight" : c}
                      onMouseDown={run("hiliteColor", c)}
                    />
                  ))}
                </span>
              )}
            </span>

            <span className="plan-pop">
              <button type="button" className="plan-fmt" title="Text size" onMouseDown={togglePalette("size")}>A±</button>
              {palette === "size" && (
                <span className="plan-swatches">
                  {SIZES.map(([label, v]) => (
                    <button key={v} type="button" className="plan-size" onMouseDown={run("fontSize", v)}>{label}</button>
                  ))}
                </span>
              )}
            </span>

            <button type="button" className="plan-ghost" onClick={resetEdits} disabled={saving}>Reset to standard</button>
            <button type="button" className="plan-ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
            <button type="button" className="plan-save" onClick={saveEdits} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          </>
        ) : (
          <>
            {canEdit && <button type="button" onClick={startEdit}>Edit the wording</button>}
            <button type="button" onClick={() => window.print()}>Save as PDF</button>
          </>
        )}
      </div>

      <article className="plan-page" ref={articleRef}>
        <header className="plan-letterhead">
          <div className="plan-agent">
            {plan.photo ? <img className="plan-photo" src={plan.photo} alt="" /> : <div className="plan-photo">{initials}</div>}
            <div>
              <p className="plan-agent-name">{plan.agent_name}</p>
              <p className="plan-agent-co">Registered Property Practitioner (PPRA)</p>
              {plan.company && <p className="plan-agent-co">{plan.company}</p>}
            </div>
          </div>
          <div className="plan-ref">
            {!general && (
              <>
                Ref: <b>{ref}</b>
                <br />
              </>
            )}
            Date: <b>{plan.date}</b>
            <br />
            Status: <b>In progress</b>
          </div>
        </header>

        <div className="plan-status" role="status">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#fff" /><path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke="#1565c0" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div>
            <p className="plan-status-title">Your home evaluation is being prepared</p>
            <p>{agentFirst} is working on it now. While you wait, here is how I'll sell your home.</p>
          </div>
        </div>

        <h1>{TITLE}</h1>
        <p className="plan-sub"><b>{ed("subtitle")}</b></p>

        {!general && (
          <table className="plan-facts">
            <tbody>
              <tr><th scope="row">Prepared for</th><td>{plan.lead_name || "You"}</td></tr>
              {address && <tr><th scope="row">Property</th><td>{address}</td></tr>}
              <tr><th scope="row">When you want to sell</th><td>{t.label}</td></tr>
            </tbody>
          </table>
        )}

        <h2><span>1.</span> {ed("sellHeading")}</h2>
        <ul className="plan-why" data-ek-list="sellBullets">
          {copy.sellBullets.map((b, i) => <Editable key={i} as="li" item html={b} editing={editing} resetTick={resetTick} />)}
          {Array.from({ length: extra.sellBullets }).map((_, i) => <Editable key={`x${i}`} as="li" item html="" editing={editing} resetTick={resetTick} />)}
          {editing && <li className="plan-add" contentEditable={false}><button type="button" onClick={() => setExtra((x) => ({ ...x, sellBullets: x.sellBullets + 1 }))}>+ add a point</button></li>}
        </ul>

        <h2><span>2.</span> {ed("docsHeading")}</h2>
        <ul className="plan-papers" data-ek-list="docs">
          {copy.docs.map((d, i) => <Editable key={i} as="li" item html={d} editing={editing} resetTick={resetTick} />)}
          {Array.from({ length: extra.docs }).map((_, i) => <Editable key={`x${i}`} as="li" item html="" editing={editing} resetTick={resetTick} />)}
          {editing && <li className="plan-add" contentEditable={false}><button type="button" onClick={() => setExtra((x) => ({ ...x, docs: x.docs + 1 }))}>+ add a document</button></li>}
        </ul>
        <p className="plan-small">{ed("docsSmall")}</p>

        <h2><span>3.</span> {ed("tipHeading")}</h2>
        <div className="plan-notice" role="note">
          <p className="plan-notice-title">{t.tipTitle}</p>
          <p>{t.tip}</p>
        </div>

        {plan.sales.length > 0 && (
          <>
            <h2><span>4.</span> {ed("salesHeading")}</h2>
            <ul className="plan-sales">
              {plan.sales.map((s, i) => (
                <li key={i}>
                  {s.image_url && <img src={s.image_url} alt="" />}
                  <div>
                    <b>{s.address}</b>
                    <span>{[s.status === "sold" ? "Sold" : "Listed", s.price_label?.trim() || money(s.price)].filter(Boolean).join(" · ")}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <section className="plan-next">
          <h3>{ed("ctaHeading")}</h3>
          <p>{ed("ctaBody")}</p>
          {waUrl && (
            <a className="plan-wa" href={waUrl} target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2s.2-1.1.1-1.2l-.4-.3z"/></svg>
              Book my free consultation
            </a>
          )}
          {phone && <p className="plan-tel">Or phone {agentFirst}: <b>{prettyPhone(plan.agent_phone)}</b></p>}
          {plan.agent_email && <p className="plan-tel">Email: <a href={`mailto:${plan.agent_email}`}>{plan.agent_email}</a></p>}
          {waUrl && <PlanQr url={waUrl.startsWith("http") ? waUrl : `https://leads.estatekit.co${waUrl}`} />}
        </section>

        <footer className="plan-sign">
          <p className="plan-sign-name">{plan.agent_name}</p>
          <p className="plan-small">{plan.company}</p>
          <p className="plan-small">{ed("footerNote")}</p>
        </footer>

        <p className="plan-foot">General guidance only. Your attorney and bank will confirm the details for your sale.</p>
      </article>
    </div>
  );
}

/** "Scan to WhatsApp me": for the saved PDF and computer screens only.
 *  Hidden on phones, where the button is the way in. */
function PlanQr({ url }: { url: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: "M" }).then(setSrc).catch(() => setSrc(""));
  }, [url]);
  if (!src) return null;
  return (
    <div className="plan-qr">
      <img src={src} alt="" />
      <span>Scan with your phone
        <br />to WhatsApp me</span>
    </div>
  );
}

/** A PDF lead magnet: the open is already logged (open_selling_plan), so go
 *  straight on to the PDF. The link stays for the odd browser that blocks it. */
function PdfRedirect({ url, title }: { url: string; title: string }) {
  const ok = /^https:\/\//.test(url);
  useEffect(() => {
    if (ok) window.location.replace(url);
  }, [ok, url]);
  return (
    <div className="plan-viewer">
      <div className="plan-page plan-missing">
        <h1>{ok ? "Opening your guide…" : "This guide isn't available"}</h1>
        {ok && <p><a href={url}>Tap here if it doesn't open{title ? `: ${title}` : ""}</a></p>}
      </div>
    </div>
  );
}
