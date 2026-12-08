import { useQuery } from "@tanstack/react-query";
import { Box, Button, Typography } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import EditNoteIcon from "@mui/icons-material/EditNoteRounded";
import { tokens } from "../theme";
import { getPlanCopy } from "../api/planCopy";
import InfoTip from "./InfoTip";

/** Operator-only. The marketing plan's wording is edited in place on the plan
 *  itself (open the preview, hit "Edit the wording", type and highlight to bold
 *  or italicise, Save). This card just explains that and opens it; it starts
 *  from one vetted standard and saves only what you change, for this agent. */
export default function PlanWordingCard({ agentId }: { agentId: string; accentColor?: string }) {
  const { data } = useQuery({ queryKey: ["planCopy", agentId], queryFn: () => getPlanCopy(agentId) });
  const edited = !!data && Object.keys(data).length > 0;
  const label = { fontSize: 12, fontWeight: 500, color: "text.secondary", textTransform: "uppercase", letterSpacing: "0.06em" } as const;

  return (
    <Box sx={{ border: `1px solid ${tokens.divider}`, borderRadius: "8px", bgcolor: "background.paper", p: 2, display: "flex", flexDirection: "column", gap: 1.25 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
        <Typography sx={label}>Marketing plan wording</Typography>
        <InfoTip>
          The words sellers read on this agent's marketing plan. Everyone starts with the same standard wording — open the plan, turn on Edit, and
          change any text right there (highlight to set bold, italic, colour, a highlighter or the size). Anything you leave alone keeps the standard. Operators only.
        </InfoTip>
        {edited && (
          <Box component="span" sx={{ ml: 0.5, fontSize: 10.5, fontWeight: 700, color: tokens.primary, border: `1px solid ${tokens.primary}`, borderRadius: "4px", px: 0.5, py: "1px" }}>EDITED</Box>
        )}
      </Box>

      <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>
        Edit it like a document — click into any line, highlight to <b>bold</b>, <i>italic</i>, colour, highlight or resize, then Save. Changes apply only to this agent.
      </Typography>

      <Button
        variant="contained"
        size="small"
        startIcon={<EditNoteIcon />}
        endIcon={<OpenInNewIcon />}
        href={`/plan/sample/${agentId}`}
        target="_blank"
        rel="noopener"
        sx={{ alignSelf: "flex-start", textTransform: "none" }}
      >
        Open &amp; edit the plan
      </Button>
    </Box>
  );
}
