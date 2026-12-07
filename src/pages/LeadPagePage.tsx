import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AppBar,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Menu,
  MenuItem,
  Radio,
  RadioGroup,
  FormControlLabel,
  Skeleton,
  Switch,
  Tab,
  Tabs,
  TextField,
  Toolbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import FacebookIcon from "@mui/icons-material/Facebook";
import LanguageIcon from "@mui/icons-material/Language";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ShareIcon from "@mui/icons-material/Share";
import LockIcon from "@mui/icons-material/Lock";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineRounded";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PlaceIcon from "@mui/icons-material/PlaceOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { usePostHog } from "@posthog/react";
import { tokens } from "../theme";
import { PIPELINE_KIND_LABEL, type CustomQuestion, type LeadPage, type Pipeline, type PipelineKind, type QuestionType } from "../types";
import { useAddLeadPage, useDeleteLeadPage, useLeadPages, useUpdateLeadPage } from "../hooks/useLeadPages";
import { usePipelines } from "../hooks/usePipelines";
import { getFbForm, listFbForms, listFbPages, setLeadPagePipeline, type FbForm } from "../api/leadPages";
import FbFormPreview from "../components/FbFormPreview";
import { getMyProfile } from "../api/agentProfile";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { trackActivity } from "../lib/activity";
import RecentSalesEditor from "../components/RecentSalesEditor";
import {
  useAddCustomQuestion,
  useCustomQuestions,
  useMoveCustomQuestion,
  useRemoveCustomQuestion,
  useUpdateCustomQuestion,
} from "../hooks/useCustomQuestions";
import { useTier } from "../hooks/useTier";
import { useIsOperator } from "../hooks/useAutomations";
import { useSnack } from "../hooks/useSnack";
import LeadCaptureForm from "../components/LeadCaptureForm";
import LeadPageFunnelStats from "../components/LeadPageFunnelStats";
import { getCapiConfig, saveCapiConfig, listCapiEvents, checkCapiConnection, probeSystemReach } from "../api/capi";
import { timeAgo } from "../lib/timeAgo";
import FormPresetPicker from "../components/FormPresetPicker";
import InfoTip from "../components/InfoTip";
import LeadMagnetCard from "../components/LeadMagnetCard";
import PlanWordingCard from "../components/PlanWordingCard";
import { resolveMagnet } from "../lib/leadMagnet";
import ThankYouPageCard from "../components/ThankYouPageCard";
import { useFormSaving } from "../hooks/useAutosave";
import CheckIcon from "@mui/icons-material/Check";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import OptionsEditor from "../components/OptionsEditor";
import { cleanOptions } from "../lib/options";
import { applyFormPreset, FORM_PRESET_VERSION, presetByKey } from "../lib/formPresets";
import type { FormPresetKey } from "../types";
import { MAX_IMAGE_BYTES, uploadImage } from "../lib/image";
import BrandLogo from "../components/BrandLogo";

export default function LeadPagePage() {
  const navigate = useNavigate();
  const { tier } = useTier();
  const { data: isOperator } = useIsOperator();
  const { data: pages = [], isLoading: pagesLoading } = useLeadPages();
  const { data: pipelines = [], isLoading: pipelinesLoading } = usePipelines();
  const { data: profile } = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile, staleTime: 5 * 60_000 });
  // Agents use their page; setting it up (sources, questions, form type,
  // wording, link) is done by EstateKit, unless staff let this account build
  // its own (e.g. another agency runs it). Locked sections stay visible,
  // read-only, so agents can still see what their form does. The pixel and
  // tracking stay with EstateKit either way.
  const canSetUp = isOperator === true || profile?.buildsOwnForms === true;
  // The pixel and Conversions API: staff, or a self-run account for its own pages.
  const canTrack = canSetUp;
  const updatePage = useUpdateLeadPage();
  const deletePage = useDeleteLeadPage();
  const showSnack = useSnack();
  const posthog = usePostHog();

  const [pageId, setPageId] = useState<string | null>(null);
  const [pageMenuAnchor, setPageMenuAnchor] = useState<HTMLElement | null>(null);
  const [addPageOpen, setAddPageOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [renameDialogId, setRenameDialogId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Three tabs, in the order a lead goes through it: the form, what they see
  // after sending it, and sharing it. One job per screen, not ten cards.
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const setTab = (t: PageTab) => setParams((p) => { const n = new URLSearchParams(p); if (t === "form") n.delete("tab"); else n.set("tab", t); return n; }, { replace: true });

  const page: LeadPage | undefined = pages.find((p) => p.id === pageId) ?? pages[0];
  // A page can point at a pipeline this account can't see — it happens when the
  // page was created while a different account was active. Falling back keeps
  // the page openable: without this, one such page made every lead source
  // disappear behind "No lead sources yet", because the screen below bails out
  // on a missing pipeline and the page picker never gets a chance to render.
  const linkedPipeline: Pipeline | undefined = pipelines.find((p) => p.id === page?.pipelineId);
  const pipeline: Pipeline | undefined = linkedPipeline ?? pipelines[0];
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [form, setForm] = useState({
    agentName: "", headline: "", suburb: "", phone: "",
    nameLabel: "", phoneLabel: "", ctaLabel: "",
    thankYouHeadline: "", thankYouSubtext: "", fbPixelId: "",
    dqHeadline: "", dqText: "", dqCtaLabel: "", dqCtaUrl: "",
  });
  // Bumped after a preset rewrites the page's wording, so the fields reload.
  const [formResetKey, setFormResetKey] = useState(0);

  useEffect(() => {
    if (page) {
      setForm({
        agentName: page.agentName, headline: page.headline, suburb: page.suburb, phone: page.phone,
        nameLabel: page.nameLabel, phoneLabel: page.phoneLabel, ctaLabel: page.ctaLabel,
        thankYouHeadline: page.thankYouHeadline, thankYouSubtext: page.thankYouSubtext, fbPixelId: page.fbPixelId,
        dqHeadline: page.dqHeadline, dqText: page.dqText, dqCtaLabel: page.dqCtaLabel, dqCtaUrl: page.dqCtaUrl,
      });
    }
    // formResetKey: reload after a preset rewrote the wording.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id, formResetKey]);

  // Same query key as CapiSettings, so the chip and the panel share one fetch.
  const capiPixel = (form.fbPixelId || "").replace(/\D/g, "");
  const { data: capiConfig, isSuccess: capiLoaded } = useQuery({
    queryKey: ["capiConfig", capiPixel],
    queryFn: () => getCapiConfig(capiPixel),
    enabled: canTrack && !!capiPixel,
  });
  const capiOn = capiLoaded ? !!capiConfig?.enabled : undefined;

  const debouncedUpdate = useCallback(
    (patch: Partial<Omit<LeadPage, "id" | "pipelineId">>) => {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        updatePage.mutate({ id: page!.id, patch });
      }, 600);
    },
    [page?.id, updatePage],
  );

  function fieldChange(field: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    debouncedUpdate({ [field]: value });
  }

  if (pagesLoading || pipelinesLoading) return <LeadPagePageSkeleton />;
  if (!page || !pipeline) return (
    <Box>
      <AppBar position="sticky">
        <Toolbar sx={{ height: 56, minHeight: "56px !important" }}>
          <Typography sx={{ fontSize: 18, fontWeight: 500 }}>My Page</Typography>
        </Toolbar>
      </AppBar>
      <Box sx={{ maxWidth: 460, mx: "auto", mt: 6, px: 2, textAlign: "center" }}>
        <Typography sx={{ fontSize: 16, fontWeight: 600, mb: 1 }}>No lead sources yet</Typography>
        {canSetUp ? (
          <>
            <Typography sx={{ fontSize: 14, color: "text.secondary", mb: 3 }}>
              Create a lead page or connect a Facebook instant form to start capturing leads.
            </Typography>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddPageOpen(true)}>
              Add lead source
            </Button>
          </>
        ) : (
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
            EstateKit is setting up your lead page. It will appear here when it's ready.
          </Typography>
        )}
      </Box>
      <AddPageDialog
        open={addPageOpen}
        pipelines={pipelines}
        fbPageId={profile?.fbPageId || null}
        onClose={() => setAddPageOpen(false)}
        onCreated={(id) => {
          setPageId(id);
          showSnack("Page created");
        }}
      />
    </Box>
  );

  function update(patch: Partial<Omit<LeadPage, "id" | "pipelineId">>) {
    updatePage.mutate({ id: page!.id, patch });
  }

  const fb = page.sourceType === "fb_form";
  const tabs: { value: PageTab; label: string }[] = [
    { value: "form", label: "Form" },
    { value: "thanks", label: "Thank-you page" },
    ...(!fb ? [{ value: "link" as const, label: "Link" }] : []),
    ...(canTrack ? [{ value: "tracking" as const, label: "Tracking" }] : []),
  ];
  const tab: PageTab = tabs.some((t) => t.value === tabParam) ? (tabParam as PageTab) : "form";

  // Pictures go to Storage (shrunk); the row only keeps the link. They used
  // to be stored inside the row, so every page view re-downloaded them.
  async function onLogoChange(file: File | null) {
    if (!file || !page) return;
    if (file.size > MAX_IMAGE_BYTES) { showSnack("That image is too big. Try another one."); return; }
    try {
      update({ logoDataUrl: await uploadImage(file, "logo", page.agentId) });
      showSnack("Logo uploaded");
    } catch (e) {
      console.error(e);
      showSnack("Couldn't upload the logo. Try again.");
    }
  }

  async function onPhotoChange(file: File | null) {
    if (!file || !page) return;
    if (file.size > MAX_IMAGE_BYTES) { showSnack("That photo is too big. Try another one."); return; }
    try {
      update({ profilePhotoDataUrl: await uploadImage(file, "photo", page.agentId) });
      showSnack("Profile photo uploaded");
    } catch (e) {
      console.error(e);
      showSnack("Couldn't upload the photo. Try again.");
    }
  }

  // Staff only. Website pages: the pixel and its backup (Conversions API).
  // Instant forms: the dataset that gets what happened to each lead.
  const trackingSection = canTrack ? (
    <Section title="Facebook tracking">
      {/* Plain words on purpose, but Facebook's own names where you'll
          see them in Events Manager ("Dataset ID", "Conversions API"),
          so the two screens match. Meta renamed pixels to datasets;
          for a website it's the same number. */}
      <TextField
        label="Dataset ID"
        placeholder="e.g. 1234567890123456"
        value={form.fbPixelId}
        onChange={(e) => {
          let val = e.target.value;
          const match = val.match(/fbq\s*\(\s*['"]init['"]\s*,\s*['"](\d+)['"]\s*\)/);
          if (match) val = match[1];
          fieldChange("fbPixelId", val);
        }}
        helperText={page.sourceType === "fb_form"
        ? "The dataset connected to this Page's lead forms in Events Manager (Data sources). With backup tracking on, we tell Facebook when a lead books, signs or pays, so it finds more like them."
        : "In Facebook Events Manager, under Data sources. It's the same number as the old Pixel ID. Pasting the whole pixel code works too."}
        fullWidth
        multiline
        minRows={1}
        maxRows={3}
      />

      {/* Everything below is off by default and stays collapsed.
          Nobody needs it to run a page, and a wall of tracking
          options is how a simple screen turns confusing. */}
      {/* A show/hide button, not a switch: a switch read as "CAPI off"
          after every reload. The chip is the real on/off state. */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, mt: 0.5 }}>
        <Box>
          <Typography sx={{ fontSize: 13.5, fontWeight: 500, display: "flex", alignItems: "center", gap: 1 }}>
            Backup tracking
            {capiOn !== undefined && (
              <Chip size="small" label={capiOn ? "On" : "Off"} color={capiOn ? "success" : "default"} variant={capiOn ? "filled" : "outlined"} sx={{ height: 20, fontSize: 11 }} />
            )}
          </Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
            Tells Facebook about every lead, even when a phone blocks tracking, and what happens next: booked, signed, commission paid. So it finds more leads like the ones that turn into business. Facebook calls it the Conversions API.
          </Typography>
        </Box>
        <Button onClick={() => setShowAdvanced((v) => !v)} sx={{ flex: "none", whiteSpace: "nowrap", minHeight: 44 }}>{showAdvanced ? "Hide" : capiOn ? "Change" : "Set up"}</Button>
      </Box>

      {showAdvanced && <CapiSettings pixelId={form.fbPixelId} />}
    </Section>
  ) : null;

  return (
    <Box>
      <AppBar position="sticky">
        <Toolbar sx={{ height: 56, minHeight: "56px !important" }}>
          <Typography sx={{ fontSize: 18, fontWeight: 500 }}>My Page</Typography>
        </Toolbar>
      </AppBar>

      <Box sx={{ position: "sticky", top: 56, zIndex: 3, display: "flex", flexWrap: { xs: "wrap", md: "nowrap" }, alignItems: "center", columnGap: 3, px: 2, bgcolor: "background.paper", borderBottom: `1px solid ${tokens.divider}` }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, py: 1.25, flex: { xs: "1 1 100%", md: "none" }, minWidth: 0 }}>
        <Box
          component="button"
          onClick={(e) => setPageMenuAnchor(e.currentTarget)}
          sx={{ display: "flex", alignItems: "center", gap: 0.25, border: `1px solid ${tokens.divider}`, borderRadius: "4px", bgcolor: tokens.surface, fontSize: 13, fontWeight: 500, p: "7px 6px 7px 12px", cursor: "pointer" }}
        >
          {page.name} <ArrowDropDownIcon fontSize="small" />
        </Box>
        <Menu anchorEl={pageMenuAnchor} open={!!pageMenuAnchor} onClose={() => setPageMenuAnchor(null)}>
          {pages.map((p) => (
            <MenuItem
              key={p.id}
              onClick={() => {
                setPageId(p.id);
                setPageMenuAnchor(null);
              }}
              sx={{ display: "flex", alignItems: "center", gap: 1 }}
            >
              {p.sourceType === "fb_form" ? <FacebookIcon sx={{ fontSize: 16, color: "#1877f2" }} /> : <LanguageIcon sx={{ fontSize: 16, color: "text.secondary" }} />}
              <Box sx={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</Box>
              {canSetUp && (<>
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  setPageMenuAnchor(null);
                  setRenameDraft(p.name);
                  setRenameDialogId(p.id);
                }}
                aria-label={`Rename ${p.name}`}
                title="Rename"
                sx={{ ml: 0.5, p: 0.5 }}
              >
                <EditOutlinedIcon sx={{ fontSize: 15 }} />
              </IconButton>
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  setPageMenuAnchor(null);
                  setDeleteConfirmId(p.id);
                }}
                aria-label={`Delete ${p.name}`}
                title="Delete"
                sx={{ p: 0.5 }}
              >
                <DeleteOutlineIcon sx={{ fontSize: 15 }} />
              </IconButton>
              </>)}
            </MenuItem>
          ))}
          {canSetUp && (
            <MenuItem
              onClick={() => {
                setPageMenuAnchor(null);
                setAddPageOpen(true);
              }}
              sx={{ color: tokens.primary, borderTop: `1px solid ${tokens.divider2}`, mt: 0.5 }}
            >
              + Add page
            </MenuItem>
          )}
        </Menu>
        <PipelineLine page={page} linked={linkedPipeline} pipelines={pipelines} canChange={canSetUp} sx={{ display: { md: "none" } }} />
        {canSetUp && <SaveStatus sx={{ ml: "auto", display: { md: "none" } }} />}
      </Box>
      <PageTabs tabs={tabs} value={tab} onChange={setTab} />
      <Box sx={{ ml: "auto", display: { xs: "none", md: "flex" }, alignItems: "center", gap: 2.5 }}>
        {canSetUp && <SaveStatus />}
        <PipelineLine page={page} linked={linkedPipeline} pipelines={pipelines} canChange={canSetUp} sx={{ whiteSpace: "nowrap" }} />
      </Box>
      </Box>

      {/* Every tab stays loaded and is only hidden, so switching tabs never
          loses something half-edited. */}
      {page.sourceType === "fb_form" ? (
        <FbFormSource
          tab={tab}
          extras={<>
            <ThankYouPageCard key={`ty-${page.id}`} page={page} canSetUp={canSetUp} />
            <LeadMagnetCard key={`lm-${page.id}`} page={page} pipelineKind={pipeline.kind} canSetUp={canSetUp} />
          </>}
          page={page}
          onUpdateSlug={canSetUp ? (slug) => updatePage.mutate({ id: page.id, patch: { slug } }) : undefined}
          pipelineName={pipeline.name}
          fbPageId={profile?.fbPageId || null}
          pageName={[profile?.displayName, profile?.company].filter(Boolean).join(" - ") || page.fbFormName || page.name}
          avatarUrl={profile?.sidebarLogoUrl || null}
        />
      ) : null}
      {page.sourceType === "fb_form" && (
        <Box hidden={tab !== "tracking"}>
          <Box sx={{ maxWidth: 720, mx: "auto", p: 2, display: "flex", flexDirection: "column", gap: 3 }}>
            {canTrack && <LeadPageFunnelStats pageId={page.id} active={tab === "tracking"} fb />}
            {trackingSection}
          </Box>
        </Box>
      )}
      {page.sourceType !== "fb_form" && (<>
      {/* Phones: preview first, then the settings. Desktop: settings on the
          left, the preview sticky on the right. */}
      <Box hidden={tab !== "form"}>
        <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 3, p: 2, maxWidth: 1100, mx: "auto" }}>
          <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
            <Section
              title="Questions"
              locked={!canSetUp}
              info="Each question gets its own screen. Name, phone number and (if on) email are always asked last."
            >
              {pipeline.kind === "seller" && (
                <PresetBar page={page} canChange={canSetUp} onApplied={() => setFormResetKey((k) => k + 1)} />
              )}
              {canSetUp && (
                <>
                <TextField label="Contact fields description" placeholder="Where should we send your FREE home evaluation?" value={form.nameLabel} onChange={(e) => fieldChange("nameLabel", e.target.value)} fullWidth />
                <TextField label="Phone number label" value={form.phoneLabel} onChange={(e) => fieldChange("phoneLabel", e.target.value)} fullWidth />
                <TextField label="Submit button text" value={form.ctaLabel} onChange={(e) => fieldChange("ctaLabel", e.target.value)} fullWidth />
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <Box>
                    <Typography sx={{ fontSize: 14, fontWeight: 500 }}>Email</Typography>
                    <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>Turn off to collect only full name and phone number</Typography>
                  </Box>
                  <Switch checked={page.collectEmail} onChange={(e) => update({ collectEmail: e.target.checked })} />
                </Box>

                </>
              )}

              <CustomQuestionEditor pageId={page.id} tier={tier} readOnly={!canSetUp} onUpgrade={() => {
                posthog.capture("upgrade_clicked", { source: "lead_page_custom_questions" });
                navigate("/upgrade");
              }} />
            </Section>

            <Section title={canSetUp ? "Page details" : "Your details"}>
              <TextField label="Agent name" value={form.agentName} onChange={(e) => fieldChange("agentName", e.target.value)} fullWidth />
              {canSetUp && (
                <>
                  <TextField label="Intro headline" value={form.headline} onChange={(e) => fieldChange("headline", e.target.value)} fullWidth multiline minRows={2} />
                  <TextField label="Suburb / area" value={form.suburb} onChange={(e) => fieldChange("suburb", e.target.value)} fullWidth />
                </>
              )}
              <TextField label="Phone" value={form.phone} onChange={(e) => fieldChange("phone", e.target.value)} fullWidth />
              <Box sx={{ display: "flex", gap: 2 }}>
                <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.75 }}>
                  <Box sx={{ position: "relative" }}>
                    <Box
                      component="label"
                      sx={{
                        width: 64, height: 64, borderRadius: "8px", border: `2px dashed ${page.logoDataUrl ? tokens.primary : tokens.divider}`,
                        display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", overflow: "hidden",
                        bgcolor: page.logoDataUrl ? page.accentColor : tokens.bg,
                        "&:hover": { borderColor: tokens.primary },
                      }}
                    >
                      {page.logoDataUrl ? (
                        <BrandLogo src={page.logoDataUrl} size={52} onColor={page.accentColor} />
                      ) : (
                        <AddIcon sx={{ fontSize: 20, color: "text.disabled" }} />
                      )}
                      <input type="file" hidden accept="image/*" onChange={(e) => onLogoChange(e.target.files?.[0] ?? null)} />
                    </Box>
                    {page.logoDataUrl && (
                      <IconButton size="small" onClick={() => { update({ logoDataUrl: null }); showSnack("Logo removed"); }} aria-label="Remove logo" title="Remove logo"
                        sx={{ position: "absolute", top: -8, right: -8, width: 20, height: 20, bgcolor: tokens.surface2, color: tokens.ink2, "&:hover": { bgcolor: tokens.outline }, "&::after": { content: '""', position: "absolute", inset: -8 } }}>
                        <CloseIcon sx={{ fontSize: 12 }} />
                      </IconButton>
                    )}
                  </Box>
                  <Typography sx={{ fontSize: 11, color: "text.secondary" }}>Logo</Typography>
                </Box>
                <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.75 }}>
                  <Box sx={{ position: "relative" }}>
                    <Box
                      component="label"
                      sx={{
                        width: 64, height: 64, borderRadius: "50%", border: `2px dashed ${page.profilePhotoDataUrl ? tokens.primary : tokens.divider}`,
                        display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", overflow: "hidden",
                        bgcolor: page.profilePhotoDataUrl ? "transparent" : tokens.bg,
                        "&:hover": { borderColor: tokens.primary },
                      }}
                    >
                      {page.profilePhotoDataUrl ? (
                        <Box component="img" src={page.profilePhotoDataUrl} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      ) : (
                        <AddIcon sx={{ fontSize: 20, color: "text.disabled" }} />
                      )}
                      <input type="file" hidden accept="image/*" onChange={(e) => onPhotoChange(e.target.files?.[0] ?? null)} />
                    </Box>
                    {page.profilePhotoDataUrl && (
                      <IconButton size="small" onClick={() => { update({ profilePhotoDataUrl: null }); showSnack("Photo removed"); }} aria-label="Remove photo" title="Remove photo"
                        sx={{ position: "absolute", top: -4, right: -4, width: 20, height: 20, bgcolor: tokens.surface2, color: tokens.ink2, "&:hover": { bgcolor: tokens.outline }, "&::after": { content: '""', position: "absolute", inset: -8 } }}>
                        <CloseIcon sx={{ fontSize: 12 }} />
                      </IconButton>
                    )}
                  </Box>
                  <Typography sx={{ fontSize: 11, color: "text.secondary" }}>Profile photo</Typography>
                </Box>
              </Box>
              <Typography sx={{ fontSize: 12, color: "text.secondary", mt: -1 }}>
                Logo shows in the page header. Profile photo shows on the thank-you screen. New pages start from your account settings (Settings: logo, photo and colour).
              </Typography>

              <Box>
                <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1 }}>Accent color</Typography>
                <Box
                  component="label"
                  sx={{
                    position: "relative",
                    width: 36,
                    height: 36,
                    borderRadius: "50%",
                    bgcolor: page.accentColor,
                    outline: `1px solid ${tokens.divider}`,
                    cursor: "pointer",
                    display: "block",
                    overflow: "hidden",
                  }}
                >
                  <input
                    type="color"
                    value={page.accentColor}
                    onChange={(e) => update({ accentColor: e.target.value })}
                    style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer", border: 0, padding: 0 }}
                  />
                </Box>
              </Box>

              {canSetUp && (
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <Box>
                  <Typography sx={{ fontSize: 14, fontWeight: 500 }}>Intro</Typography>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>A greeting screen with your intro headline, before the first question</Typography>
                </Box>
                <Switch checked={page.showIntro} onChange={(e) => update({ showIntro: e.target.checked })} />
              </Box>
              )}
            </Section>

            <Section title="Recent sales" info="Homes you've sold or listed, shown under your form and after people send it. It helps sellers trust you.">
              <RecentSalesEditor />
            </Section>

          </Box>

          <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2, alignSelf: { md: "flex-start" }, position: { md: "sticky" }, top: { md: 120 }, order: { xs: -1, md: 0 } }}>
            <Section
              title="Live preview"
              action={
                <Typography
                  component="a"
                  href={`/p/${page.slug}`}
                  target="_blank"
                  rel="noopener"
                  sx={{ display: "flex", alignItems: "center", gap: 0.4, fontSize: 12.5, color: tokens.primary, textDecoration: "none", textTransform: "none", fontWeight: 500, "&:hover": { textDecoration: "underline" } }}
                >
                  Open live preview <OpenInNewIcon sx={{ fontSize: 14 }} />
                </Typography>
              }
            >
              <PreviewAndSubmit page={{ ...page, ...form }} pipelineKind={pipeline.kind} />
            </Section>
          </Box>
        </Box>
      </Box>
      <Box hidden={tab !== "thanks"}>
        <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 3, p: 2, maxWidth: 1100, mx: "auto" }}>
          <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
            {canSetUp && (
              <>
              <Section title="Message for leads" info="What people see right after they send the form. Write {name} for their first name and {agent} for yours.">
                <TextField
                  label="Headline"
                  value={form.thankYouHeadline}
                  onChange={(e) => fieldChange("thankYouHeadline", e.target.value)}
                  fullWidth
                 
                />
                <TextField label="Description" value={form.thankYouSubtext} onChange={(e) => fieldChange("thankYouSubtext", e.target.value)} fullWidth multiline minRows={2} />
              </Section>
              </>
            )}

            <ThankYouPageCard key={`ty-${page.id}`} page={page} canSetUp={canSetUp} />
            <LeadMagnetCard key={`lm-${page.id}`} page={page} pipelineKind={pipeline.kind} canSetUp={canSetUp} />
            {isOperator && resolveMagnet({ magnetKind: page.magnetKind, magnetTitle: page.magnetTitle, magnetText: page.magnetText, magnetButton: page.magnetButton, magnetPdfUrl: page.magnetPdfUrl }, pipeline.kind).kind === "plan" && (
              <PlanWordingCard key={`pw-${page.agentId}`} agentId={page.agentId} accentColor={page.accentColor} />
            )}
            {canSetUp && (
              <>
              <Section
                title="If they don't qualify"
                info="Shown instead of the message for leads when someone picks an answer you've set to “Send to end page”. They aren't saved as a lead. Leave it blank for our standard wording, or add a button to send them somewhere useful."
              >
                <TextField label="Headline" placeholder="Thanks for your interest!" value={form.dqHeadline} onChange={(e) => fieldChange("dqHeadline", e.target.value)} fullWidth />
                <TextField label="Description" placeholder="Based on your answers, this might not be the right time for a valuation…" value={form.dqText} onChange={(e) => fieldChange("dqText", e.target.value)} fullWidth multiline minRows={2} />
                <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
                  <TextField label="Button text" placeholder="e.g. Follow us on Facebook" value={form.dqCtaLabel} onChange={(e) => fieldChange("dqCtaLabel", e.target.value)} sx={{ flex: "1 1 160px" }} />
                  <TextField label="Website link" placeholder="https://…" value={form.dqCtaUrl} onChange={(e) => fieldChange("dqCtaUrl", e.target.value.trim())} sx={{ flex: "2 1 220px" }} />
                </Box>
              </Section>
              </>
            )}

          </Box>
          <Box sx={{ flex: 1, minWidth: 0, alignSelf: { md: "flex-start" }, position: { md: "sticky" }, top: { md: 120 }, order: { xs: -1, md: 0 } }}>
            <ThankYouPreview page={page} />
          </Box>
        </Box>
      </Box>
      <Box hidden={tab !== "link"}>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3, p: 2, maxWidth: 720, mx: "auto" }}>
          <ShareSection page={page} onUpdateSlug={canSetUp ? (slug) => updatePage.mutate({ id: page.id, patch: { slug } }) : undefined} />
        </Box>
      </Box>
      {canTrack && (
        <Box hidden={tab !== "tracking"}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 3, p: 2, maxWidth: 960, mx: "auto" }}>
            {/* The pixel first (it's set up once, and everything else depends on it), then the numbers. */}
            {trackingSection}
            <LeadPageFunnelStats pageId={page.id} active={tab === "tracking"} />
          </Box>
        </Box>
      )}
      </>)}

      <AddPageDialog
        open={addPageOpen}
        pipelines={pipelines}
        fbPageId={profile?.fbPageId || null}
        onClose={() => setAddPageOpen(false)}
        onCreated={(id) => {
          setPageId(id);
          showSnack("Page created");
        }}
      />

      <Dialog open={!!deleteConfirmId} onClose={() => setDeleteConfirmId(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>Delete this page?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
            This will permanently remove the page and its URL. Leads already captured won't be affected.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirmId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={async () => {
              if (!deleteConfirmId) return;
              await deletePage.mutateAsync(deleteConfirmId);
              if (pageId === deleteConfirmId) setPageId(null);
              setDeleteConfirmId(null);
              showSnack("Page deleted");
            }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!renameDialogId} onClose={() => setRenameDialogId(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>Rename page</DialogTitle>
        <DialogContent>
          <TextField
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            fullWidth
            autoFocus
            label="Form name"
            sx={{ mt: 1 }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && renameDraft.trim() && renameDialogId) {
                updatePage.mutate({ id: renameDialogId, patch: { name: renameDraft.trim() } });
                setRenameDialogId(null);
                showSnack("Page renamed");
              }
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameDialogId(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!renameDraft.trim()}
            onClick={() => {
              if (renameDialogId && renameDraft.trim()) {
                updatePage.mutate({ id: renameDialogId, patch: { name: renameDraft.trim() } });
                setRenameDialogId(null);
                showSnack("Page renamed");
              }
            }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function FbFormSource({
  tab,
  extras,
  page,
  onUpdateSlug,
  pipelineName,
  fbPageId,
  pageName,
  avatarUrl,
}: {
  tab: PageTab;
  extras: React.ReactNode;
  page: LeadPage;
  onUpdateSlug?: (slug: string) => void;
  pipelineName: string;
  fbPageId: string | null;
  pageName: string;
  avatarUrl: string | null;
}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["fbForm", page.fbFormId],
    // The source knows which page its form lives on; the profile is only the
    // default. Passing the wrong page made the preview show the wrong brand.
    queryFn: () => getFbForm(page.fbPageId ?? fbPageId, page.fbFormId!),
    enabled: !!page.fbFormId,
    staleTime: 10 * 60_000,
    retry: false,
    // Facebook quota is app-wide and shared by every client. Refetching this
    // whenever the tab regains focus spent it for no benefit — the form
    // definition barely changes.
    refetchOnWindowFocus: false,
  });
  const form = data?.form;
  const rateLimited = data?.rateLimited === true;
  const showSnack = useSnack();
  // The instant form's end-screen button: people who finish the form land on
  // this form's thank-you page and still get the lead magnet (general version).
  const thanksUrl = `https://leads.estatekit.co/thank-you?p=${page.slug}`;
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState(page.slug);
  function saveSlug() {
    const clean = slugDraft.toLowerCase().trim().replace(/[^a-z0-9-]+/g, "-").replace(/(^-|-$)/g, "");
    if (clean && clean !== page.slug) {
      onUpdateSlug?.(clean);
      trackActivity("page_link_changed", { agentId: page.agentId, page: { name: page.name, slug: clean }, detail: `thank-you?p=${page.slug} → thank-you?p=${clean}. Update the form's end-screen link in Facebook.` });
      showSnack("Link renamed. Update the end-screen link in Facebook.");
    }
    setEditingSlug(false);
  }
  function copyThanks() {
    navigator.clipboard.writeText(thanksUrl).then(() => showSnack("Link copied"), () => showSnack("Couldn't copy. Select the link and copy it."));
  }
  const fbName = data?.page?.name || pageName;
  const fbAvatar = data?.page?.picture || avatarUrl;

  const CONTACT = new Set(["FULL_NAME", "EMAIL", "PHONE", "FIRST_NAME", "LAST_NAME", "STREET_ADDRESS", "CITY", "ZIP", "COUNTRY", "PROVINCE", "STATE"]);

  const thanksView = (
      <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 3, p: 2, maxWidth: 1100, mx: "auto" }}>
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          <Section
            title="End screen link"
            info={<>People who finish the instant form and tap its end-screen button land on your thank-you page, with this form&apos;s lead magnet.</>}
          >
            <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 1.25 }}>
              In Facebook, open this form, go to the end screen (Completion) and set the button&apos;s website link to:
            </Typography>
            <Box sx={{ display: "flex", gap: 1, flexDirection: { xs: "column", sm: "row" } }}>
              {editingSlug ? (
                <TextField
                  size="small"
                  fullWidth
                  autoFocus
                  value={slugDraft}
                  onChange={(e) => setSlugDraft(e.target.value)}
                  onBlur={saveSlug}
                  onKeyDown={(e) => { if (e.key === "Enter") saveSlug(); if (e.key === "Escape") setEditingSlug(false); }}
                  helperText="Enter to save. Anyone using the old link in Facebook needs it updated."
                  slotProps={{ input: { startAdornment: <InputAdornment position="start" sx={{ mr: 0 }}><Box component="span" sx={{ fontSize: 13, color: "text.disabled" }}>…/thank-you?p=</Box></InputAdornment> } }}
                />
              ) : (
                <TextField
                  size="small"
                  value={thanksUrl}
                  fullWidth
                  title={onUpdateSlug ? "Click to rename the link" : undefined}
                  onClick={() => { if (!onUpdateSlug) return; setSlugDraft(page.slug); setEditingSlug(true); }}
                  slotProps={{ htmlInput: { readOnly: true }, input: { sx: { cursor: onUpdateSlug ? "pointer" : "default" } } }}
                />
              )}
              <Button variant="outlined" startIcon={<ContentCopyIcon fontSize="small" />} onClick={copyThanks} sx={{ flexShrink: 0, minHeight: 40 }}>
                Copy link
              </Button>
            </Box>
          </Section>
          {extras}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, alignSelf: { md: "flex-start" }, position: { md: "sticky" }, top: { md: 120 }, order: { xs: -1, md: 0 } }}>
          <ThankYouPreview page={page} />
        </Box>
      </Box>
  );

  const formView = (
    <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 3, p: 2, maxWidth: 1000, mx: "auto", alignItems: "flex-start" }}>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3, width: "100%" }}>
        <Section title="Questions">
          {isLoading ? (
            <Skeleton variant="rounded" height={160} sx={{ borderRadius: "8px" }} />
          ) : error || data?.noAccess || rateLimited ? (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              {data?.noAccess
                ? "EstateKit doesn't have access to this Facebook page, so the form's questions can't be shown."
                : rateLimited
                  // Not a fault — Facebook throttles the whole app for a few
                  // minutes. Saying "try again" invites the retrying that
                  // caused it, so the wording tells them to leave it alone.
                  ? "Facebook is busy right now, so the questions can't be shown for a few minutes. Nothing is broken and your leads are still coming in."
                  : "Couldn't load this form from Facebook right now. Try again in a minute."}
            </Typography>
          ) : form ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {form.questions.map((q, idx) => (
                <Box key={q.id || q.key} sx={{ display: "flex", gap: 1.25, p: "10px 12px", border: `1px solid ${tokens.divider}`, borderRadius: "6px" }}>
                  <Typography sx={{ fontSize: 13, color: "text.disabled", fontWeight: 600, minWidth: 18 }}>{idx + 1}</Typography>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 14, fontWeight: 500 }}>{q.label}</Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      {CONTACT.has(q.type)
                        ? "Contact detail"
                        : q.options?.length
                          ? `Choice — ${q.options.map((o) => o.value).join("; ")}`
                          : "Short answer"}
                    </Typography>
                  </Box>
                </Box>
              ))}
              <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
                Questions are managed in Facebook Ads Manager. Edit them there and they'll update here.
              </Typography>
            </Box>
          ) : null}
        </Section>

      </Box>

      <Box sx={{ flex: 1, minWidth: 0, width: "100%", alignSelf: { md: "flex-start" }, position: { md: "sticky" }, top: { md: 120 } }}>
        <Section title="Live preview">
          {isLoading ? (
            <Skeleton variant="rounded" height={620} sx={{ borderRadius: "12px" }} />
          ) : form ? (
            <FbFormPreview
              form={form}
              pageName={fbName}
              avatarUrl={fbAvatar}
              formName={form.name || page.fbFormName || page.name}
              pipelineName={pipelineName}
            />
          ) : (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              {rateLimited
                ? "Facebook is busy right now. The preview will come back on its own in a few minutes."
                : "Preview unavailable — couldn't load the form from Facebook."}
            </Typography>
          )}
        </Section>
      </Box>
    </Box>
  );

  return (
    <>
      <Box hidden={tab !== "form"}>{formView}</Box>
      <Box hidden={tab !== "thanks"}>{thanksView}</Box>
    </>
  );
}

type PageTab = "form" | "thanks" | "link" | "tracking";

/** Everything on this page saves as you go; this says so. */
function SaveStatus({ sx }: { sx?: object }) {
  const saving = useFormSaving();
  return (
    <Typography component="div" aria-live="polite" sx={{ display: "flex", alignItems: "center", gap: 0.5, fontSize: 12.5, color: "text.secondary", whiteSpace: "nowrap", ...sx }}>
      {saving ? <><CircularProgress size={12} sx={{ color: "inherit" }} /> Saving…</> : <><CheckIcon sx={{ fontSize: 16, color: tokens.green }} /> All changes saved</>}
    </Typography>
  );
}

/** "Sends leads to Seller pipeline". Staff can change it (new leads only;
 *  leads already in stay where they are), after a plain confirmation. */
function PipelineLine({ page, linked, pipelines, canChange, sx }: { page: LeadPage; linked: Pipeline | undefined; pipelines: Pipeline[]; canChange: boolean; sx?: object }) {
  const qc = useQueryClient();
  const showSnack = useSnack();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [pick, setPick] = useState<Pipeline | null>(null);
  const [busy, setBusy] = useState(false);
  async function move() {
    if (!pick) return;
    setBusy(true);
    try {
      await setLeadPagePipeline(page.id, pick.id);
      await qc.invalidateQueries({ queryKey: ["leadPages"] });
      showSnack(`New leads from this form now go to ${pick.name}.`);
      setPick(null);
    } catch (e) {
      console.error(e);
      showSnack("Couldn't change it. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const name = linked ? linked.name : "a pipeline";
  return (
    <>
      <Typography component="div" sx={{ fontSize: 12.5, color: "text.secondary", ...sx }}>
        {canChange ? (
          <>
            {linked ? "Sends leads to " : "Not linked yet: "}
            <Box
              component="button"
              onClick={(e: React.MouseEvent<HTMLElement>) => setAnchor(e.currentTarget)}
              sx={{ display: "inline-flex", alignItems: "center", border: 0, bgcolor: "transparent", p: 0, font: "inherit", fontWeight: 700, color: tokens.ink, cursor: "pointer", "&:hover": { textDecoration: "underline" } }}
            >
              {linked ? linked.name : "Pick a pipeline"}
              <ArrowDropDownIcon fontSize="small" />
            </Box>
            {linked ? " pipeline" : ""}
          </>
        ) : linked ? (
          <>Sends leads to <b style={{ color: tokens.ink }}>{linked.name}</b> pipeline</>
        ) : (
          <>This page isn't linked to one of your lists yet</>
        )}
      </Typography>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {pipelines.map((p) => (
          <MenuItem key={p.id} selected={p.id === linked?.id} onClick={() => { setAnchor(null); if (p.id !== linked?.id) setPick(p); }}>
            {p.name}
          </MenuItem>
        ))}
      </Menu>
      <Dialog open={!!pick} onClose={() => !busy && setPick(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>Send new leads to {pick?.name}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
            From now on, leads from this form go to the {pick?.name} pipeline. Leads already in {name} stay where they are.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPick(null)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={move} disabled={busy}>Change it</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** The page's tabs, beside the page picker (under it on phones). */
function PageTabs({ tabs, value, onChange }: { tabs: { value: PageTab; label: string }[]; value: PageTab; onChange: (t: PageTab) => void }) {
  return (
    <Tabs
      value={value}
      onChange={(_, v: PageTab) => onChange(v)}
      variant="scrollable"
      scrollButtons={false}
      sx={{
        flex: { xs: "1 1 100%", md: "none" }, mx: { xs: -2, md: 0 }, alignSelf: "stretch", minHeight: 52,
        "& .MuiTabs-flexContainer": { height: "100%" },
        "& .MuiTab-root": { minHeight: 52, minWidth: { xs: 0, md: 90 }, flex: { xs: "1 0 auto", md: "none" }, px: { xs: 1.5, md: 2 }, whiteSpace: "nowrap" },
      }}
    >
      {tabs.map((t) => <Tab key={t.value} value={t.value} label={t.label} />)}
    </Tabs>
  );
}

/** The real thank-you page, as a phone shows it, with a sample name. It
 *  reloads as changes save. Nothing in it is saved (preview mode). */
function ThankYouPreview({ page }: { page: LeadPage }) {
  const src = `/thank-you?p=${encodeURIComponent(page.slug)}&n=Thandi&preview=1`;
  return (
    <Section
      title="Preview"
      action={
        <Typography
          component="a"
          href={src}
          target="_blank"
          rel="noopener"
          sx={{ display: "flex", alignItems: "center", gap: 0.4, fontSize: 12.5, color: tokens.primary, textDecoration: "none", textTransform: "none", fontWeight: 500, "&:hover": { textDecoration: "underline" } }}
        >
          Open in a new tab <OpenInNewIcon sx={{ fontSize: 14 }} />
        </Typography>
      }
    >
      <Box sx={{ mx: "auto", width: "100%", maxWidth: 400, height: 680, border: `1px solid ${tokens.divider}`, borderRadius: "16px", overflow: "hidden", bgcolor: "#fff" }}>
        <Box component="iframe" key={JSON.stringify(page)} src={src} title="Thank-you page preview" sx={{ width: "100%", height: "100%", border: 0, display: "block" }} />
      </Box>
    </Section>
  );
}

function PreviewAndSubmit({ page, pipelineKind }: { page: LeadPage; pipelineKind: PipelineKind }) {
  const { data: customQuestions = [] } = useCustomQuestions(page.id);
  const showSnack = useSnack();
  return (
    // Preview only: filling this in on the dashboard must never create a lead
    // or fire tracking — it's the agent checking their own form.
    // Always light: it's the public page as visitors see it.
    <Box data-theme="light">
      <LeadCaptureForm
        page={page}
        pipelineKind={pipelineKind}
        customQuestions={customQuestions}
        preview
        onSubmit={() => showSnack("Preview only — nothing was saved")}
      />
    </Box>
  );
}

function UpgradeNudge({ onUpgrade }: { onUpgrade: () => void }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, p: "14px", border: `1px dashed ${tokens.divider}`, borderRadius: "6px" }}>
      <LockIcon sx={{ color: "text.disabled" }} />
      <Typography sx={{ flex: 1, fontSize: 13.5, color: "text.secondary" }}>Add custom questions with paid</Typography>
      <Button size="small" variant="contained" onClick={onUpgrade}>
        Upgrade
      </Button>
    </Box>
  );
}

function ShareSection({ page, onUpdateSlug }: { page: LeadPage; onUpdateSlug?: (slug: string) => void }) {
  const showSnack = useSnack();
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState(page.slug);
  const baseUrl = window.location.origin;
  const shareUrl = `${baseUrl}/p/${page.slug}`;

  function copyLink() {
    navigator.clipboard.writeText(shareUrl);
    showSnack("Link copied");
  }

  async function shareLink() {
    const shareData = { title: page.agentName || page.name, text: page.headline, url: shareUrl };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch {
        // user cancelled the share sheet
      }
    } else {
      copyLink();
      showSnack("Link copied — paste it into WhatsApp or your bio");
    }
  }

  function saveSlug() {
    const clean = slugDraft.toLowerCase().trim().replace(/[^a-z0-9-]+/g, "-").replace(/(^-|-$)/g, "");
    if (clean && clean !== page.slug) {
      onUpdateSlug?.(clean);
      trackActivity("page_link_changed", { agentId: page.agentId, page: { name: page.name, slug: clean }, detail: `/p/${page.slug} → /p/${clean}. Update any ads pointing at the old link.` });
      showSnack("URL updated");
    }
    setEditingSlug(false);
  }

  return (
    <Section title="Start capturing leads">
      <Typography sx={{ fontSize: 13.5, color: "text.secondary", mt: -1 }}>
        Share this link anywhere — every submission lands straight in your Leads tab.
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        {editingSlug ? (
          <TextField
            value={slugDraft}
            onChange={(e) => setSlugDraft(e.target.value)}
            size="small"
            autoFocus
            onBlur={saveSlug}
            onKeyDown={(e) => { if (e.key === "Enter") saveSlug(); if (e.key === "Escape") setEditingSlug(false); }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start" sx={{ mr: 0 }}><Box component="span" sx={{ fontSize: 13, color: "text.disabled" }}>/p/</Box></InputAdornment> } }}
            sx={{ flex: "1 1 180px", minWidth: 0 }}
          />
        ) : (
          <TextField
            value={shareUrl}
            size="small"
            slotProps={{ input: { readOnly: true, sx: { fontSize: 13 } } }}
            onClick={() => { if (!onUpdateSlug) return; setSlugDraft(page.slug); setEditingSlug(true); }}
            title={onUpdateSlug ? "Click to edit the link" : undefined}
            sx={{ flex: "1 1 180px", minWidth: 0, cursor: "pointer" }}
          />
        )}
        <Button variant="outlined" startIcon={<ContentCopyIcon fontSize="small" />} onClick={copyLink} sx={{ flexShrink: 0 }}>
          Copy
        </Button>
      </Box>
      {editingSlug && (
        <Typography sx={{ fontSize: 11.5, color: "text.secondary", mt: -0.5 }}>
          Editing the link — press Enter to save. Full link: {baseUrl}/p/{slugDraft || page.slug}
        </Typography>
      )}
      <Button variant="contained" startIcon={<ShareIcon fontSize="small" />} onClick={shareLink} sx={{ alignSelf: "flex-start" }}>
        Share
      </Button>
      <Box sx={{ display: "flex", gap: 1.25, p: "12px 14px", bgcolor: tokens.primaryBg, borderRadius: "6px" }}>
        <Typography sx={{ fontSize: 11, fontWeight: 700, color: tokens.primaryDark, textTransform: "uppercase", letterSpacing: "0.04em", flexShrink: 0 }}>
          Tip
        </Typography>
        <Typography sx={{ fontSize: 13, color: tokens.primaryDark }}>
          Post this link to your WhatsApp status or Instagram bio today — it's the fastest way to get your first lead.
        </Typography>
      </Box>
    </Section>
  );
}

/**
 * Which Facebook page a lead source reads its forms from.
 *
 * Collapsed to a single line by default, because the agent profile page is
 * right for almost everyone and a page dropdown here would be a decision
 * nobody asked for. It only expands when someone genuinely has a second page —
 * a separate brand, market or recruitment page — which is the case the
 * dashboard previously could not handle at all.
 *
 * The page list is fetched only on expand: it goes to me/accounts, the most
 * expensive Graph call we make, so it must never load speculatively.
 */
function FbPagePicker({
  agentPageId,
  selectedPageId,
  open,
  onOpen,
  onPick,
}: {
  agentPageId: string | null;
  selectedPageId: string | null;
  open: boolean;
  onOpen: () => void;
  onPick: (pageId: string | null) => void;
}) {
  const { data: pages = [], isFetching, isError } = useQuery({
    queryKey: ["fbPages"],
    queryFn: listFbPages,
    enabled: open,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const activeId = selectedPageId ?? agentPageId;
  const activeName = pages.find((p) => p.id === activeId)?.name;

  if (!open) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5, flexWrap: "wrap" }}>
        <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
          {selectedPageId
            ? `Forms from ${activeName ?? selectedPageId}`
            : "Forms from this account's Facebook page"}
        </Typography>
        <Box
          component="button"
          onClick={onOpen}
          sx={{ p: 0, border: 0, bgcolor: "transparent", cursor: "pointer", font: "inherit", fontSize: 12.5, color: tokens.primary, textDecoration: "underline" }}
        >
          Use a different page
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ mb: 1.5 }}>
      <TextField
        select
        size="small"
        label="Facebook page"
        value={activeId ?? ""}
        onChange={(e) => onPick(e.target.value === agentPageId ? null : e.target.value)}
        error={isError && !isFetching}
        helperText={isFetching ? "Loading pages from Facebook…" : isError ? "Couldn't load your other Facebook pages. Close this box and try again in a minute." : "Only change this if the form lives on another page"}
        fullWidth
      >
        {agentPageId && (
          <MenuItem value={agentPageId}>
            {pages.find((p) => p.id === agentPageId)?.name ?? "This account's page"}
          </MenuItem>
        )}
        {pages.filter((p) => p.id !== agentPageId).map((p) => (
          <MenuItem key={p.id} value={p.id} sx={{ fontSize: 13.5 }}>{p.name}</MenuItem>
        ))}
      </TextField>
    </Box>
  );
}

function AddPageDialog({
  open,
  pipelines,
  fbPageId,
  onClose,
  onCreated,
}: {
  open: boolean;
  pipelines: Pipeline[];
  fbPageId: string | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [sourceType, setSourceType] = useState<"website" | "fb_form">("website");
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<FormPresetKey | "blank">("balanced");
  const qc = useQueryClient();
  // Phones get the whole screen: a floating box with margins left the form
  // types as a cramped scroll.
  const isPhone = useMediaQuery("(max-width:599px)");
  const [pipelineId, setPipelineId] = useState("");
  const [fbForms, setFbForms] = useState<FbForm[]>([]);
  const [fbFormId, setFbFormId] = useState("");
  const [loadingForms, setLoadingForms] = useState(false);
  // Which Facebook page to read forms from. Defaults to the agent's own, so a
  // single-page client never makes this choice. Only differs when they
  // deliberately open the picker.
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [pickingPage, setPickingPage] = useState(false);
  const effectivePageId = selectedPageId ?? fbPageId;
  // Why the form list is empty, when it isn't simply "no forms on the page".
  const [formsProblem, setFormsProblem] = useState<"no_access" | "failed" | "busy" | null>(null);
  const addPage = useAddLeadPage();
  const posthog = usePostHog();

  useEffect(() => {
    if (open) {
      setName("");
      setPreset("balanced");
      setSourceType("website");
      setPipelineId(pipelines[0]?.id ?? "");
      setFbForms([]);
      setFbFormId("");
      setFormsProblem(null);
      setSelectedPageId(null);
      setPickingPage(false);
    }
  }, [open, pipelines]);

  const [refreshForms, setRefreshForms] = useState(0);
  useEffect(() => {
    if (sourceType !== "fb_form" || !open) return;
    if (!effectivePageId) { setFbForms([]); setFormsProblem(null); return; }
    let cancelled = false;
    (async () => {
      setLoadingForms(true);
      setFormsProblem(null);
      try {
        const { forms, noAccess, rateLimited } = await listFbForms(effectivePageId, refreshForms > 0);
        if (!cancelled) {
          setFbForms(forms);
          setFormsProblem(noAccess ? "no_access" : rateLimited ? "busy" : null);
        }
      } catch {
        if (!cancelled) {
          setFbForms([]);
          setFormsProblem("failed");
        }
      }
      if (!cancelled) setLoadingForms(false);
    })();
    return () => { cancelled = true; };
  }, [sourceType, open, effectivePageId, refreshForms]);

  const selectedForm = fbForms.find((f) => f.id === fbFormId);

  async function create() {
    const pipeline = pipelines.find((p) => p.id === pipelineId);
    if (!pipeline) return;
    if (sourceType === "website" && !name.trim()) return;
    if (sourceType === "fb_form" && !selectedForm) return;

    const pageName = sourceType === "fb_form" ? (selectedForm?.name || "FB Form") : name.trim();
    const p = await addPage.mutateAsync({
      name: pageName,
      pipelineId: pipeline.id,
      kind: pipeline.kind,
      sourceType,
      fbFormId: selectedForm?.id,
      fbFormName: selectedForm?.name,
      // Null when it is the agent's own page, so the row keeps the existing
      // "fall back to the profile" behaviour rather than pinning a duplicate.
      fbPageId: selectedPageId,
    });
    // Seller lead pages start from a friction preset. If that fails, the page
    // still exists and works (blank), so it's logged rather than thrown.
    const formPreset = sourceType === "website" && pipeline.kind === "seller" && preset !== "blank" ? preset : null;
    if (formPreset) {
      try {
        await applyFormPreset(p, formPreset, true);
        await qc.invalidateQueries({ queryKey: ["leadPages"] });
      } catch (e) {
        console.error("preset on create failed", e);
      }
    }
    posthog.capture("lead_page_added", { preset: pipeline.kind, sourceType, form_preset: formPreset });
    onClose();
    onCreated(p.id);
  }

  const canCreate = sourceType === "website" ? !!name.trim() && !!pipelineId : !!fbFormId && !!pipelineId;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs" fullScreen={isPhone}>
      <DialogTitle sx={{ fontSize: 18, fontWeight: 500 }}>Add lead source</DialogTitle>
      <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <Box>
          <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 0.5 }}>Source type</Typography>
          <RadioGroup row value={sourceType} onChange={(e) => setSourceType(e.target.value as "website" | "fb_form")}>
            <FormControlLabel value="website" control={<Radio />} label={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <LanguageIcon sx={{ fontSize: 16 }} /> Lead page
              </Box>
            } />
            <FormControlLabel value="fb_form" control={<Radio />} label={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <FacebookIcon sx={{ fontSize: 16, color: "#1877f2" }} /> Instant form
              </Box>
            } />
          </RadioGroup>
        </Box>

        {sourceType === "website" ? (
          <>
            <TextField label="Form name" value={name} onChange={(e) => setName(e.target.value)} fullWidth autoFocus />
            {pipelines.find((pl) => pl.id === pipelineId)?.kind === "seller" && (
              <Box>
                <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1 }}>Form type</Typography>
                <FormPresetPicker value={preset} onChange={setPreset} allowBlank />
              </Box>
            )}
          </>
        ) : (
          <Box>
            {/* Which page these forms come from. Hidden behind a link, because
                almost every agent has exactly one page and should not have to
                think about this at all. Only someone running a second brand or
                market ever opens it. */}
            <FbPagePicker
              agentPageId={fbPageId}
              selectedPageId={selectedPageId}
              open={pickingPage}
              onOpen={() => setPickingPage(true)}
              onPick={(id) => { setSelectedPageId(id); setFbFormId(""); setPickingPage(false); }}
            />
            {loadingForms ? (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 1 }}>
                <CircularProgress size={18} />
                <Typography sx={{ fontSize: 13, color: "text.secondary" }}>Loading forms from Facebook...</Typography>
              </Box>
            ) : fbForms.length > 0 ? (
              <>
              <TextField
                select
                label="Select a form"
                value={fbFormId}
                onChange={(e) => setFbFormId(e.target.value)}
                fullWidth
              >
                {fbForms.map((f) => (
                  <MenuItem key={f.id} value={f.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                    <span>{f.name}</span>
                    {f.leads !== undefined && <Typography component="span" sx={{ fontSize: 13, color: "text.secondary", whiteSpace: "nowrap" }}>{f.leads} {f.leads === 1 ? "lead" : "leads"}</Typography>}
                  </MenuItem>
                ))}
              </TextField>
              <Button size="small" disabled={loadingForms} onClick={() => setRefreshForms((n) => n + 1)} sx={{ alignSelf: "flex-start", mt: 0.5 }}>
                Can't see your new form? Refresh the list
              </Button>
              </>
            ) : (
              <Box sx={{ py: 1 }}>
                <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1 }}>
                  {formsProblem === "no_access"
                    ? "EstateKit doesn't have access to this Facebook page's forms yet."
                    : formsProblem === "busy"
                      ? "Facebook is busy right now. Your forms will show again in a few minutes — you can still create the source and pick the form after."
                      : formsProblem === "failed"
                        ? "Couldn't load forms from Facebook. Try again in a minute."
                        : fbPageId
                          ? "No forms found on this Facebook page."
                          : "No Facebook page linked to this account."}
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />}
                  onClick={() => window.open(
                    fbPageId
                      ? `https://www.facebook.com/${fbPageId}/publishing_tools/?section=INSTANT_FORMS`
                      : "https://business.facebook.com/latest/leads_center/forms",
                    "_blank"
                  )}
                  sx={{ textTransform: "none", fontSize: 12.5 }}
                >
                  {fbPageId ? "Create a form in Ads Manager" : "Set up in Ads Manager"}
                </Button>
              </Box>
            )}
          </Box>
        )}

        <Box>
          <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 0.5 }}>Which list should new leads go into?</Typography>
          <RadioGroup value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
            {pipelines.map((p) => (
              <FormControlLabel key={p.id} value={p.id} control={<Radio />} label={`${p.name} (${PIPELINE_KIND_LABEL[p.kind]})`} />
            ))}
          </RadioGroup>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canCreate} onClick={create}>
          Create
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function LeadPagePageSkeleton() {
  return (
    <Box>
      <AppBar position="sticky">
        <Toolbar sx={{ height: 56, minHeight: "56px !important" }}>
          <Typography sx={{ fontSize: 18, fontWeight: 500 }}>My Page</Typography>
        </Toolbar>
      </AppBar>
      <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 3, p: 2, maxWidth: 1100, mx: "auto" }}>
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <Skeleton variant="rounded" height={280} sx={{ borderRadius: "8px" }} />
          <Skeleton variant="rounded" height={140} sx={{ borderRadius: "8px" }} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Skeleton variant="rounded" height={340} sx={{ borderRadius: "8px" }} />
        </Box>
      </Box>
    </Box>
  );
}

/** Which form type (friction preset) this page is built on, and a way to change it. */
function PresetBar({ page, canChange, onApplied }: { page: LeadPage; canChange: boolean; onApplied: () => void }) {
  const qc = useQueryClient();
  const showSnack = useSnack();
  const posthog = usePostHog();
  const current = presetByKey(page.preset);
  // Built on an older version of this form type. Never updated silently.
  const outdated = !!current && (page.presetVersion ?? 0) < FORM_PRESET_VERSION;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<FormPresetKey | "blank">(page.preset ?? "balanced");
  const [withCopy, setWithCopy] = useState(true);
  const [busy, setBusy] = useState(false);
  const isPhone = useMediaQuery("(max-width:599px)");

  async function apply() {
    if (choice === "blank") return;
    setBusy(true);
    try {
      await applyFormPreset(page, choice, withCopy);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["customQuestions", page.id] }),
        qc.invalidateQueries({ queryKey: ["leadPages"] }),
      ]);
      posthog.capture("form_preset_applied", { preset: choice, from: page.preset ?? "custom", with_copy: withCopy });
      trackActivity("form_type_changed", { agentId: page.agentId, page: { name: page.name, slug: page.slug }, detail: `${presetByKey(page.preset)?.name ?? "Custom"} → ${presetByKey(choice)?.name}${withCopy ? " (with standard wording)" : ""}` });
      onApplied();
      setOpen(false);
      showSnack(`Form type changed to ${presetByKey(choice)?.name}`);
    } catch (e) {
      console.error(e);
      showSnack("Couldn't change the form type. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, p: "10px 12px", bgcolor: tokens.primaryBg, borderRadius: "4px" }}>
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 0.25 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 500 }}>
            {current ? `Form type: ${current.name}` : "Form type: Custom"}
          </Typography>
          {outdated && canChange && (
            <Typography component="span" sx={{ fontSize: 12, color: "warning.dark", ml: 0.5 }}>· newer version available</Typography>
          )}
          <InfoTip>
            Ready-made sets of questions. More questions means fewer leads, but more serious ones. You can still edit the
            questions afterwards.
          </InfoTip>
        </Box>
        {canChange && (
          <Button
            size="small"
            variant="outlined"
            onClick={() => { setChoice(page.preset ?? "balanced"); setWithCopy(true); setOpen(true); }}
            sx={{ flexShrink: 0, bgcolor: "background.paper" }}
          >
            {outdated ? "Update" : current ? "Change form type" : "Choose form type"}
          </Button>
        )}
      </Box>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} fullWidth maxWidth="sm" fullScreen={isPhone}>
        <DialogTitle>Choose a form type</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <FormPresetPicker value={choice} onChange={setChoice} />
          <FormControlLabel
            control={<Checkbox checked={withCopy} onChange={(e) => setWithCopy(e.target.checked)} />}
            label={<Typography sx={{ fontSize: 14 }}>Also update the headline and messages to match</Typography>}
          />
          <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
            This replaces the questions on this form. Leads you already have won't change.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button onClick={apply} disabled={busy || choice === "blank"} variant="contained">{busy ? "Applying…" : "Apply"}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function Section({ title, action, info, locked, children }: { title: string; action?: React.ReactNode; info?: React.ReactNode; locked?: boolean; children: React.ReactNode }) {
  return (
    <Box sx={{ border: `1px solid ${tokens.divider}`, borderRadius: "8px", bgcolor: "background.paper", p: 2, display: "flex", flexDirection: "column", gap: 2 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 30 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: "text.secondary", textTransform: "uppercase", letterSpacing: "0.06em" }}>{title}</Typography>
          {info && <InfoTip>{info}</InfoTip>}
        </Box>
        {locked && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "text.secondary" }}>
            <LockIcon sx={{ fontSize: 14 }} />
            <Typography sx={{ fontSize: 12 }}>Set up by EstateKit</Typography>
          </Box>
        )}
        {action}
      </Box>
      {children}
    </Box>
  );
}

const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "short_text", label: "Short answer" },
  { value: "address", label: "Street address" },
  { value: "multiple_choice", label: "Multiple choice" },
  { value: "yes_no", label: "Yes / no" },
  { value: "call_time", label: "Preferred call time" },
];

/** Starting wording for a new call-time question. */
const CALL_TIME_LABEL = "When suits you for a quick call?";

function CustomQuestionEditor({
  pageId,
  tier,
  readOnly = false,
  onUpgrade,
}: {
  pageId: string;
  tier: "free" | "paid";
  /** Agents see the questions but can't change them. */
  readOnly?: boolean;
  onUpgrade: () => void;
}) {
  const { data: questions = [] } = useCustomQuestions(pageId);
  const addQuestion = useAddCustomQuestion(pageId);
  const removeQuestion = useRemoveCustomQuestion(pageId);
  const moveQuestion = useMoveCustomQuestion(pageId);
  const posthog = usePostHog();
  const [label, setLabel] = useState("");
  const [type, setType] = useState<QuestionType>("short_text");
  const [required, setRequired] = useState(false);
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Delete asks once, in the row: one stray tap on a phone shouldn't lose a question.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const canAdd = !!label.trim() && (type !== "multiple_choice" || cleanOptions(options).length >= 2);

  async function add() {
    if (!canAdd) return;
    await addQuestion.mutateAsync({ label: label.trim(), type, required, options: type === "multiple_choice" ? cleanOptions(options) : undefined });
    posthog.capture("custom_question_added", { type });
    setLabel("");
    setOptions(["", ""]);
    setRequired(false);
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      {questions.map((q, i) =>
        editingId === q.id ? (
          <EditQuestionRow key={q.id} pageId={pageId} question={q} onDone={() => setEditingId(null)} />
        ) : (
          // Phones: the question gets the full width, its answers wrap as
          // chips, and the buttons sit in their own row underneath (44px
          // each). Wider screens: buttons on the right, as before.
          <Box key={q.id} sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "stretch", sm: "center" }, gap: { xs: 1, sm: 1.5 }, p: { xs: "12px 12px 6px", sm: "10px 12px" }, border: `1px solid ${tokens.divider}`, borderRadius: "8px", bgcolor: "background.paper" }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
                {q.type === "address" && <PlaceIcon fontSize="small" sx={{ color: "text.secondary", mt: "2px" }} />}
                {q.type === "call_time" && <ScheduleIcon fontSize="small" sx={{ color: "text.secondary", mt: "2px" }} />}
                <Typography sx={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{q.label}</Typography>
              </Box>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 0.5 }}>
                {QUESTION_TYPES.find((t) => t.value === q.type)?.label}
                {q.required ? " · Required" : " · Optional"}
                {q.validation === "street_number" ? " · Must include a street number" : ""}
              </Typography>
              {!!q.options?.length && (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mt: 1 }}>
                  {q.options.map((o) => {
                    // Answers set to end the form, or to not count as a good lead.
                    const ends = q.disqualifyAnswers?.includes(o);
                    const weak = !ends && q.lowQualityAnswers?.includes(o);
                    return (
                      <Box key={o} component="span" sx={{ fontSize: 12.5, lineHeight: 1.3, px: 1, py: 0.5, borderRadius: "6px", border: `1px solid ${ends ? tokens.redBorder : weak ? tokens.amberBorder : tokens.divider}`, bgcolor: ends ? tokens.redTint : weak ? tokens.amberTint : tokens.surface2, color: "text.primary" }}>
                        {o}
                        {(ends || weak) && <Box component="span" sx={{ color: "text.secondary" }}>{ends ? " · ends form" : " · not counted"}</Box>}
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
            {!readOnly && deletingId === q.id && (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flex: "none", borderTop: { xs: `1px solid ${tokens.divider2}`, sm: 0 }, py: { xs: 0.5, sm: 0 } }}>
                <Typography sx={{ fontSize: 13.5, flex: 1 }}>Delete this question?</Typography>
                <Button onClick={() => setDeletingId(null)} sx={{ minHeight: 44 }}>Keep</Button>
                <Button color="error" variant="contained" onClick={() => { setDeletingId(null); removeQuestion.mutate(q.id); }} sx={{ minHeight: 40 }}>Delete</Button>
              </Box>
            )}
            {!readOnly && deletingId !== q.id && (
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flex: "none", borderTop: { xs: `1px solid ${tokens.divider2}`, sm: 0 }, pt: { xs: 0.5, sm: 0 }, "& .MuiIconButton-root": { width: 44, height: 44 } }}>
                <Button startIcon={<EditOutlinedIcon />} onClick={() => setEditingId(q.id)} sx={{ minHeight: 44, mr: "auto", display: { sm: "none" } }}>Edit</Button>
                <IconButton onClick={() => setEditingId(q.id)} aria-label={`Edit "${q.label}"`} sx={{ display: { xs: "none", sm: "inline-flex" } }}>
                  <EditOutlinedIcon fontSize="small" />
                </IconButton>
                <IconButton disabled={i === 0} onClick={() => moveQuestion.mutate({ id: q.id, direction: "up" })} aria-label="Move up">
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
                <IconButton disabled={i === questions.length - 1} onClick={() => moveQuestion.mutate({ id: q.id, direction: "down" })} aria-label="Move down">
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
                <IconButton onClick={() => setDeletingId(q.id)} aria-label={`Delete "${q.label}"`}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Box>
            )}
          </Box>
        ),
      )}

      {readOnly ? null : tier === "free" ? (
        <UpgradeNudge onUpgrade={onUpgrade} />
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, p: "12px", border: `1px dashed ${tokens.divider}`, borderRadius: "6px" }}>
          <TextField label="Question" size="small" value={label} onChange={(e) => setLabel(e.target.value)} fullWidth />
          <TextField
            select
            label="Type"
            size="small"
            value={type}
            onChange={(e) => {
              const t = e.target.value as QuestionType;
              setType(t);
              if (t === "call_time" && !label.trim()) setLabel(CALL_TIME_LABEL);
            }}
            fullWidth
          >
            {QUESTION_TYPES.filter((t) => t.value !== "address").map((t) => (
              <MenuItem key={t.value} value={t.value}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          {type === "multiple_choice" && <OptionsEditor value={options} onChange={setOptions} />}
          {type === "call_time" && (
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              Leads pick a day (the next 4) and a time (08:00 to 18:00), like setting an appointment. It&apos;s a request for a
              call, not a booked slot, so the line under it says you&apos;ll confirm. Best as the last question.
            </Typography>
          )}
          {(type === "short_text" || type === "call_time") && (
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <Typography sx={{ fontSize: 13 }}>Required</Typography>
              <Switch size="small" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            </Box>
          )}
          <Button startIcon={<AddIcon />} onClick={add} disabled={!canAdd} variant="contained" sx={{ alignSelf: "flex-start" }}>
            Add question
          </Button>
        </Box>
      )}
    </Box>
  );
}

/**
 * Conversions API setup for the page's pixel.
 *
 * Kept to four controls on purpose: paste a token, choose test or live, save,
 * and see whether events are actually landing. Anything more and it stops being
 * something you can talk a client through on the phone.
 */
function CapiSettings({ pixelId }: { pixelId: string }) {
  const showSnack = useSnack();
  const qc = useQueryClient();
  const cleanPixel = (pixelId || "").replace(/\D/g, "");

  const { data: config } = useQuery({
    queryKey: ["capiConfig", cleanPixel],
    queryFn: () => getCapiConfig(cleanPixel),
    enabled: !!cleanPixel,
  });
  const { data: events = [] } = useQuery({
    queryKey: ["capiEvents", cleanPixel],
    queryFn: () => listCapiEvents(cleanPixel),
    enabled: !!cleanPixel,
    refetchInterval: 2 * 60_000,
  });

  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<null | "on" | "off" | "check">(null);
  // Revealed only when EstateKit's own connection can't reach this dataset —
  // i.e. it's on the client's own Facebook and we need a one-time key. Until
  // then the whole token business stays hidden: most datasets never see it.
  const [needKey, setNeedKey] = useState(false);
  // The green/red light. Cleared whenever they change the token, so a stale
  // "Working" can't linger over a token they've just edited.
  const [check, setCheck] = useState<{ ok: boolean; reason: string } | null>(null);

  if (!cleanPixel) {
    return (
      <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
        Add the Dataset ID above first.
      </Typography>
    );
  }

  // The one-click path. Ask Facebook whether EstateKit's own connection can
  // already send to this dataset; if it can, turn it on with nothing pasted.
  // Only when Facebook refuses do we reveal the key field.
  async function turnOn() {
    setBusy("on");
    setCheck(null);
    try {
      if (needKey || token.trim()) {
        // Client's own Facebook: save with the pasted key, then prove it works.
        await saveCapiConfig({ pixelId: cleanPixel, accessToken: token, enabled: true, testEventCode: config?.testEventCode ?? null });
        await qc.invalidateQueries({ queryKey: ["capiConfig", cleanPixel] });
        const result = await checkCapiConnection(cleanPixel, token);
        setCheck(result);
        setToken("");
        showSnack(result.ok ? "Backup tracking is on and working" : "Saved — but the test didn't pass. See the message below.");
        return;
      }
      // Try EstateKit's own connection first — no paste needed for our datasets.
      const probe = await probeSystemReach(cleanPixel);
      if (probe.reachable) {
        await saveCapiConfig({ pixelId: cleanPixel, enabled: true, system: true, testEventCode: config?.testEventCode ?? null });
        await qc.invalidateQueries({ queryKey: ["capiConfig", cleanPixel] });
        showSnack("Backup tracking is on — using EstateKit's connection");
      } else {
        // On the client's own Facebook: ask for the one-time key.
        setNeedKey(true);
      }
    } catch (e) {
      console.error(e);
      showSnack("Couldn't turn that on. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function turnOff() {
    setBusy("off");
    try {
      await saveCapiConfig({ pixelId: cleanPixel, enabled: false, testEventCode: config?.testEventCode ?? null });
      await qc.invalidateQueries({ queryKey: ["capiConfig", cleanPixel] });
      setToken(""); setNeedKey(false); setCheck(null);
      showSnack("Backup tracking is off");
    } catch (e) {
      console.error(e);
      showSnack("Couldn't turn that off. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function runCheck() {
    setBusy("check");
    try {
      setCheck(await checkCapiConnection(cleanPixel));
    } finally {
      setBusy(null);
    }
  }

  const on = !!config?.enabled;
  const systemMode = on && !config?.hasToken;

  return (
    <Box sx={{ bgcolor: tokens.surface2, border: `1px solid ${tokens.divider2}`, borderRadius: "6px", p: "12px", display: "flex", flexDirection: "column", gap: 1.25 }}>
      {on ? (
        // Already on: say in one line how, and let them switch it off. Nothing
        // to copy, nothing to maintain.
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 0.75 }}>
          <CheckCircleIcon sx={{ fontSize: 18, color: "success.main", mt: "1px", flexShrink: 0 }} />
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: "success.main", lineHeight: 1.45 }}>
              {systemMode ? "On — using EstateKit's connection" : "On — using this client's own Facebook key"}
            </Typography>
            <Typography sx={{ fontSize: 12, color: "text.secondary", lineHeight: 1.45 }}>
              Facebook is told about every lead and what happens next, even when a phone blocks tracking. Nothing else to do.
            </Typography>
          </Box>
        </Box>
      ) : (
        <Typography sx={{ fontSize: 12.5, color: "text.secondary", lineHeight: 1.5 }}>
          Phones often block the normal tracking, so Facebook misses leads. Turn this on and
          we tell Facebook about each lead ourselves. Facebook counts each lead once, so
          nothing is doubled.
        </Typography>
      )}

      {/* The key field only appears when EstateKit's own connection can't reach
          this dataset — never up front. */}
      {!on && needKey && (
        <>
          <Typography sx={{ fontSize: 12.5, color: "text.secondary", lineHeight: 1.5 }}>
            This dataset is on the client's own Facebook, so it needs a one-time key from them.
            In Events Manager → the dataset → Settings → Conversions API → Generate access token, then paste it here. You only do this once.
          </Typography>
          <TextField
            label="Access token"
            placeholder="Paste the token from Facebook"
            value={token}
            onChange={(e) => { setToken(e.target.value); setCheck(null); }}
            type="password"
            size="small"
            fullWidth
            autoFocus
          />
        </>
      )}

      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Box sx={{ flex: 1 }} />
        {on ? (
          <>
            <Button size="small" disabled={busy !== null} onClick={() => void runCheck()}>
              {busy === "check" ? "Checking…" : "Check it's working"}
            </Button>
            <Button size="small" variant="outlined" disabled={busy !== null} onClick={() => void turnOff()}>
              {busy === "off" ? "Turning off…" : "Turn off"}
            </Button>
          </>
        ) : (
          <Button
            variant="contained"
            disabled={busy !== null || (needKey && !token.trim())}
            onClick={() => void turnOn()}
            sx={{ minHeight: 44 }}
          >
            {busy === "on" ? "Turning on…" : needKey ? "Turn on with this key" : "Turn on"}
          </Button>
        )}
      </Box>

      {/* The green/red light. The one thing that turns "hit or miss" into certainty. */}
      {check && (
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 0.75 }}>
          {check.ok
            ? <CheckCircleIcon sx={{ fontSize: 18, color: "success.main", mt: "1px", flexShrink: 0 }} />
            : <WarningAmberIcon sx={{ fontSize: 18, color: "error.main", mt: "1px", flexShrink: 0 }} />}
          <Typography sx={{ fontSize: 12.5, lineHeight: 1.45, color: check.ok ? "success.main" : "error.main" }}>
            {check.reason}
          </Typography>
        </Box>
      )}

      {/* Proof it's working, rather than asking them to trust the toggle. */}
      {events.length > 0 && (
        <Box sx={{ borderTop: `1px solid ${tokens.divider2}`, pt: 1 }}>
          <Typography sx={{ fontSize: 11.5, fontWeight: 600, color: "text.secondary", textTransform: "uppercase", letterSpacing: "0.05em", mb: 0.5 }}>
            Last leads sent to Facebook
          </Typography>
          {events.map((ev) => (
            <Typography key={ev.id} sx={{ fontSize: 12.5, color: ev.status === "sent" ? "text.secondary" : "error.main" }}>
              {ev.status === "sent" ? "Sent" : "Didn't go through"} · {timeAgo(ev.created_at)}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}

/** What to do with the answers marked bad. Asked once per question. */
type BadAnswerTreatment = "stop" | "dont_count";

function EditQuestionRow({ pageId, question, onDone }: { pageId: string; question: CustomQuestion; onDone: () => void }) {
  const updateQuestion = useUpdateCustomQuestion(pageId);
  const [label, setLabel] = useState(question.label);
  const [helperText, setHelperText] = useState(question.helperText ?? "");
  const [required, setRequired] = useState(question.required);
  const [options, setOptions] = useState<string[]>(question.options?.length ? question.options : ["", ""]);
  // One list of bad answers plus one decision, rather than a setting on every
  // answer. Both database columns still exist — which one the list is saved to
  // is just the treatment — so the form engine and the migration are unchanged.
  const [bad, setBad] = useState<string[]>(() => [
    ...new Set([...(question.disqualifyAnswers ?? []), ...(question.lowQualityAnswers ?? [])]),
  ]);
  const [treatment, setTreatment] = useState<BadAnswerTreatment>(
    (question.lowQualityAnswers?.length ?? 0) > 0 ? "dont_count" : "stop",
  );

  const isChoice = question.type === "multiple_choice" || question.type === "yes_no";
  const currentOptions =
    question.type === "yes_no"
      ? ["Yes", "No"]
      : cleanOptions(options);

  function toggleBad(opt: string) {
    setBad((b) => (b.includes(opt) ? b.filter((x) => x !== opt) : [...b, opt]));
  }

  async function save() {
    if (!label.trim()) return;
    const badInOptions = bad.filter((o) => currentOptions.includes(o));
    const savedOptions = question.type === "multiple_choice" ? cleanOptions(options) : question.options;
    await updateQuestion.mutateAsync({
      id: question.id,
      patch: {
        label: label.trim(),
        required,
        ...(question.type === "address" || question.type === "call_time" ? { helperText: helperText.trim() } : {}),
        ...(question.type === "multiple_choice" ? { options: savedOptions } : {}),
        // The ticked answers go into whichever column matches the treatment,
        // and the other is cleared. Options that no longer exist are dropped,
        // so renaming one can't leave a rule pointing at nothing.
        ...(isChoice
          ? {
              disqualifyAnswers: treatment === "stop" ? badInOptions : [],
              lowQualityAnswers: treatment === "dont_count" ? badInOptions : [],
            }
          : {}),
      },
    });
    onDone();
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1, p: "12px", border: `1px solid ${tokens.primary}`, borderRadius: "6px" }}>
      <TextField label="Question" size="small" value={label} onChange={(e) => setLabel(e.target.value)} fullWidth autoFocus />
      {question.type === "address" && (
        <TextField label="Hint (optional)" placeholder="e.g. 14 Loop Street, Centurion" size="small" value={helperText} onChange={(e) => setHelperText(e.target.value)} fullWidth />
      )}
      {question.type === "multiple_choice" && <OptionsEditor value={options} onChange={setOptions} />}
      {question.type === "call_time" && (
        <TextField
          label="Line shown after they pick (optional)"
          placeholder="{agent} will call you around then to confirm."
          helperText="{agent} becomes your first name."
          size="small"
          value={helperText}
          onChange={(e) => setHelperText(e.target.value)}
          fullWidth
        />
      )}

      {isChoice && currentOptions.length > 0 && (
        <Box sx={{ bgcolor: tokens.surface2, border: `1px solid ${tokens.divider2}`, borderRadius: "6px", p: "10px 12px" }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, mb: 0.25 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.secondary" }}>
              Any answers you don&apos;t want?
            </Typography>
            <InfoTip>Tick answers that mean it isn&apos;t a good lead for you, like &quot;Just curious&quot;. Most questions need none.</InfoTip>
          </Box>

          {currentOptions.map((opt) => (
            <FormControlLabel
              key={opt}
              control={<Checkbox checked={bad.includes(opt)} onChange={() => toggleBad(opt)} />}
              label={<Typography sx={{ fontSize: 14 }}>{opt}</Typography>}
              sx={{ display: "flex", m: 0, minHeight: 44 }}
            />
          ))}

          {/* Only appears once something is ticked. With nothing marked there
              is no decision to make, and an always-visible radio would just be
              one more thing to read past. Asked once for the whole question
              rather than per answer — nobody wants to reject one bad answer and
              quietly keep another. */}
          {bad.length > 0 && (
            <Box sx={{ mt: 1.25, pt: 1.25, borderTop: `1px solid ${tokens.divider2}` }}>
              <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: "text.secondary", mb: 0.25 }}>
                What happens to them?
              </Typography>
              <RadioGroup value={treatment} onChange={(e) => setTreatment(e.target.value as BadAnswerTreatment)}>
                <FormControlLabel
                  value="stop"
                  control={<Radio size="small" />}
                  label={<Typography sx={{ fontSize: 13.5 }}>Send to end page &mdash; the lead isn&apos;t saved</Typography>}
                  sx={{ m: 0, mt: 0.25 }}
                />
                <FormControlLabel
                  value="dont_count"
                  control={<Radio size="small" />}
                  label={
                    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25 }}>
                      <Typography component="span" sx={{ fontSize: 13.5 }}>Keep the lead, but don&apos;t count it as a good one</Typography>
                      <InfoTip>Your ads learn from the leads you count. Not counting weak ones keeps Facebook looking for serious sellers.</InfoTip>
                    </Box>
                  }
                  sx={{ m: 0, mt: 0.25 }}
                />
              </RadioGroup>
            </Box>
          )}
        </Box>
      )}

      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Typography sx={{ fontSize: 13 }}>Required</Typography>
        <Switch size="small" checked={required} onChange={(e) => setRequired(e.target.checked)} />
      </Box>
      <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end" }}>
        <Button size="small" onClick={onDone}>
          Cancel
        </Button>
        <Button size="small" variant="contained" onClick={save}>
          Save
        </Button>
      </Box>
    </Box>
  );
}
