import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Button, Collapse, Divider, Link, TextField, Typography } from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMoreRounded";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import RestartAltIcon from "@mui/icons-material/RestartAltRounded";
import { tokens } from "../theme";
import { getPlanCopy, savePlanCopy } from "../api/planCopy";
import { DEFAULT_PLAN_COPY, diffPlanCopy, mergePlanCopy, type PlanCopy } from "../lib/planCopy";
import { useAutosave } from "../hooks/useAutosave";
import { trackActivity } from "../lib/activity";
import InfoTip from "./InfoTip";

/** Operator-only. The agent's own wording for the marketing plan (the seller
 *  lead magnet at /plan/<token>). Starts from one vetted standard; whatever an
 *  operator changes here is saved as that agent's override, and anything left
 *  as the standard keeps tracking the standard. Saves as you go.
 *  Give it key={agentId} so it reloads per agent. */
export default function PlanWordingCard({ agentId, accentColor }: { agentId: string; accentColor: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["planCopy", agentId], queryFn: () => getPlanCopy(agentId) });
  const [draft, setDraft] = useState<PlanCopy | null>(null);
  useEffect(() => {
    if (data !== undefined && draft === null) setDraft(mergePlanCopy(data));
  }, [data, draft]);

  // Compare by the canonical override (diff of the standard), so re-ordered
  // jsonb keys or a trailing blank line can't start a save loop.
  const value = useMemo(() => (draft ? diffPlanCopy(draft) : {}), [draft]);
  const saved = useMemo(() => diffPlanCopy(mergePlanCopy(data)), [data]);

  useAutosave(
    value,
    saved,
    async (ov) => {
      await savePlanCopy(agentId, ov);
      const changed = Object.keys(ov).length;
      trackActivity("client_details_edited", { agentId, detail: changed ? "Edited the marketing plan wording" : "Reset the marketing plan wording to standard" });
      await qc.invalidateQueries({ queryKey: ["planCopy", agentId] });
    },
    { ready: draft !== null, delay: 1500 },
  );

  const label = { fontSize: 12, fontWeight: 500, color: "text.secondary", textTransform: "uppercase", letterSpacing: "0.06em" } as const;
  const edited = Object.keys(value).length > 0;
  const set = (patch: Partial<PlanCopy>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const lines = (s: string) => s.split("\n");

  return (
    <Box sx={{ border: `1px solid ${tokens.divider}`, borderRadius: "8px", bgcolor: "background.paper", p: 2, display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
        <Typography sx={label}>Marketing plan wording</Typography>
        <InfoTip>
          The words on this agent's marketing plan (what sellers read at the plan link). Everyone starts with the same standard wording — change
          anything here and it's saved for this agent only. Leave a box as-is to keep the standard. Operators only.
        </InfoTip>
        {edited && (
          <Box component="span" sx={{ ml: 0.5, fontSize: 10.5, fontWeight: 700, color: tokens.primary, border: `1px solid ${tokens.primary}`, borderRadius: "4px", px: 0.5, py: "1px" }}>EDITED</Box>
        )}
        <Box sx={{ flex: 1 }} />
        <Button size="small" href={`/plan/sample/${agentId}`} target="_blank" rel="noopener" endIcon={<OpenInNewIcon />}>Preview</Button>
      </Box>

      <Button
        onClick={() => setOpen((o) => !o)}
        endIcon={<ExpandMoreIcon sx={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }} />}
        sx={{ alignSelf: "flex-start", textTransform: "none", color: "text.primary", px: 0 }}
      >
        {open ? "Hide the wording" : edited ? "Edit the wording (edited)" : "Edit the wording"}
      </Button>

      <Collapse in={open} unmountOnExit>
        {draft && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              Wrap words in <b>**stars**</b> to make them bold. One item per line in the lists.
            </Typography>

            <TextField size="small" label="Line under the title" value={draft.subtitle} placeholder={DEFAULT_PLAN_COPY.subtitle} onChange={(e) => set({ subtitle: e.target.value })} fullWidth multiline />

            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <TextField size="small" label="Section 1 heading" value={draft.sellHeading} placeholder={DEFAULT_PLAN_COPY.sellHeading} onChange={(e) => set({ sellHeading: e.target.value })} fullWidth />
              <TextField size="small" label="Selling points (one per line)" value={draft.sellBullets.join("\n")} onChange={(e) => set({ sellBullets: lines(e.target.value) })} fullWidth multiline minRows={6} />
            </Box>

            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <TextField size="small" label="Section 2 heading" value={draft.docsHeading} placeholder={DEFAULT_PLAN_COPY.docsHeading} onChange={(e) => set({ docsHeading: e.target.value })} fullWidth />
              <TextField size="small" label="Documents (one per line)" value={draft.docs.join("\n")} onChange={(e) => set({ docs: lines(e.target.value) })} fullWidth multiline minRows={4} />
              <TextField size="small" label="Small print under the documents" value={draft.docsSmall} placeholder={DEFAULT_PLAN_COPY.docsSmall} onChange={(e) => set({ docsSmall: e.target.value })} fullWidth multiline />
            </Box>

            <TextField size="small" label="Section 3 heading (the one thing to do now)" value={draft.tipHeading} placeholder={DEFAULT_PLAN_COPY.tipHeading} onChange={(e) => set({ tipHeading: e.target.value })} fullWidth />
            <TextField size="small" label="Recent sales heading" value={draft.salesHeading} placeholder={DEFAULT_PLAN_COPY.salesHeading} onChange={(e) => set({ salesHeading: e.target.value })} fullWidth />

            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <TextField size="small" label="Call-to-action heading" value={draft.ctaHeading} placeholder={DEFAULT_PLAN_COPY.ctaHeading} onChange={(e) => set({ ctaHeading: e.target.value })} fullWidth />
              <TextField size="small" label="Call-to-action text" value={draft.ctaBody} placeholder={DEFAULT_PLAN_COPY.ctaBody} onChange={(e) => set({ ctaBody: e.target.value })} fullWidth multiline minRows={2} />
            </Box>

            <TextField size="small" label="Footer line" value={draft.footerNote} placeholder={DEFAULT_PLAN_COPY.footerNote} onChange={(e) => set({ footerNote: e.target.value })} fullWidth />

            <Divider />
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              <Button size="small" color="inherit" startIcon={<RestartAltIcon />} disabled={!edited} onClick={() => setDraft({ ...DEFAULT_PLAN_COPY, sellBullets: [...DEFAULT_PLAN_COPY.sellBullets], docs: [...DEFAULT_PLAN_COPY.docs] })}>
                Reset to standard
              </Button>
              <Box sx={{ flex: 1 }} />
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                Saved as you type · <Link href={`/plan/sample/${agentId}`} target="_blank" rel="noopener" sx={{ color: accentColor }}>preview</Link>
              </Typography>
            </Box>
          </Box>
        )}
      </Collapse>
    </Box>
  );
}
