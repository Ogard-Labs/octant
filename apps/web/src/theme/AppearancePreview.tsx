import { DEFAULT_SIDEBAR_ROW_LAYOUTS } from "@octant/contracts/shell";
import type { ThemeSettings } from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import { INCREASED_CONTRAST_TEXT } from "@octant/theme/editor-colors";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { useId, useState, type CSSProperties } from "react";
import { UsageRing } from "../context/ComposerContextMeter";
import { ProjectIconContext } from "../projects/ProjectIcon";
import { ProjectMark } from "../projects/ProjectMark";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import {
  SAMPLE_PREVIEW_PROJECTS,
  SidebarRowPreviewList,
  type SidebarRowPreviewThread,
} from "../settings/SidebarRowLayoutDialog";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  ArrowUp,
  FileText,
  Gauge,
  GitBranch,
  Maximize2,
  Minimize2,
  PanelRight,
  Plus,
  ShieldQuestionMark,
} from "../ui/icons";
import { WELCOME_QUESTION } from "../composer/welcomeQuestion";
import { upgradeLegacyAccent } from "./accentSwatches";
import { AppBackdrop, type BackgroundImageFetcher } from "./AppBackdrop";
import { usePluginThemes } from "./pluginThemes";
import { glassCoat, glassGround, useIncreasedContrast } from "./ThemeSettingsProvider";
import { useMediaQueryMatches } from "./useMediaQueryMatches";

const PREVIEW_THREADS: ReadonlyArray<SidebarRowPreviewThread> = [
  {
    id: "review",
    title: "Any open pull requests?",
    ...SAMPLE_PREVIEW_PROJECTS.website,
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "4d" },
  },
  {
    id: "layout",
    title: "Check the layout",
    active: true,
    ...SAMPLE_PREVIEW_PROJECTS.octant,
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "1h" },
  },
  {
    id: "notes",
    title: "Release notes",
    ...SAMPLE_PREVIEW_PROJECTS.docs,
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "1w" },
  },
];

/** Which of the window's panes the desktop shows through. */
export type PreviewGlass = "off" | "sidebar" | "window";

type PreviewView = "start" | "thread";

const NO_PHOTO: BackgroundImageFetcher = () =>
  Promise.reject(new Error("No photo library is available."));

/**
 * The window as the page's choices leave it: the mode, the glass and the
 * background are the saved ones, so it has no controls of its own beyond which
 * screen it shows. Resolved locally: mounting a theme provider would repaint
 * the window.
 */
export function AppearancePreview(props: {
  readonly mode: "light" | "dark";
  readonly draft: ThemeSettings;
  /** What is see-through now; a window that cannot draw glass passes "off". */
  readonly glass?: PreviewGlass;
  /** Reads the background's photo; without it a photo ground draws nothing. */
  readonly photoFetcher?: BackgroundImageFetcher | undefined;
}) {
  const { draft, mode } = props;
  const sampleId = useId();
  const [expanded, setExpanded] = useState(false);
  const [chosenView, setChosenView] = useState<PreviewView>();
  const PreviewIcon = expanded ? Minimize2 : Maximize2;
  const pluginThemes = usePluginThemes();
  const prefersContrast = useIncreasedContrast();
  const prefersOpaque = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  const prefersStill = useMediaQueryMatches("(prefers-reduced-motion: reduce)");
  const increasedContrast = prefersContrast || draft.increasedContrast;
  const opaqueOnly = increasedContrast || draft.reducedTransparency || prefersOpaque;
  const glass = opaqueOnly ? "off" : (props.glass ?? "off");
  const tint = glassCoat(mode, draft.glassTint).subtle;
  const ground = resolveAppBackground({ ...draft, increasedContrast }, prefersStill);
  const drawn = ground.kind !== "none";
  // A background behind the start screens alone is seen on that screen, so the
  // preview opens on it.
  const view = chosenView ?? (drawn && ground.scope === "welcome" ? "start" : "thread");
  const {
    painted,
    glass: glassGrounds,
    surfaces,
  } = resolveEffectiveTokens(
    {
      ...draft,
      mode,
      increasedContrast,
      semanticOverrides: upgradeLegacyAccent(draft.semanticOverrides),
    },
    mode === "dark",
    pluginThemes,
  );
  const accessible = increasedContrast ? INCREASED_CONTRAST_TEXT[mode] : undefined;
  const style = {
    colorScheme: mode,
    "--octant-workspace-base": surfaces.base,
    "--octant-workspace": painted.workspace,
    "--octant-glass-workspace": glassGrounds.workspace,
    "--octant-sidebar": painted.sidebar,
    "--preview-glass-sidebar": glassGrounds.sidebar,
    "--octant-decision-surface": surfaces.decision,
    "--oct-composer-tint": surfaces.composer,
    "--workspace-tool-selected": surfaces.selected,
    "--oct-fg": accessible?.foreground ?? painted["text-primary"],
    "--oct-fg-strong": accessible?.foreground ?? painted["text-strong"],
    "--oct-muted": accessible?.mutedForeground ?? painted["text-secondary"],
    "--oct-accent-fg": painted["accent-text"],
    "--preview-ground": glassGround(mode, tint) + "%",
  } as CSSProperties;
  const composer = (
    <div className="settings-appearance-preview__composer">
      <div className="settings-appearance-preview__field">
        <Plus aria-hidden="true" size={16} />
        <span>{view === "start" ? "Ask anything…" : "Reply…"}</span>
        <ArrowUp aria-hidden="true" size={16} />
      </div>
      {/* The parts the composer's own strip has, in its order: where the
          thread runs, then how. Only a start screen names the Project, and only
          a thread has a context to fill. */}
      <div className="settings-appearance-preview__strip">
        <div className="settings-appearance-preview__where">
          {view === "start" ? (
            <span className="settings-appearance-preview__part">
              <ProjectIconContext.Provider value={undefined}>
                <ProjectMark
                  name={SAMPLE_PREVIEW_PROJECTS.octant.projectName}
                  projectId={SAMPLE_PREVIEW_PROJECTS.octant.projectId}
                />
              </ProjectIconContext.Provider>
              <span>{SAMPLE_PREVIEW_PROJECTS.octant.projectName}</span>
            </span>
          ) : null}
          <span className="settings-appearance-preview__part">
            <GitBranch aria-hidden="true" size={16} />
            <span>main</span>
          </span>
        </div>
        <div className="settings-appearance-preview__how">
          <span className="settings-appearance-preview__part">
            <ProviderGlyph displayName="Claude" driverKind="claude" size={14} />
            <span>Claude Opus</span>
          </span>
          <span className="settings-appearance-preview__part" data-part="level">
            <Gauge aria-hidden="true" size={16} />
            <span>High</span>
          </span>
          <span className="settings-appearance-preview__part" data-part="access">
            <ShieldQuestionMark aria-hidden="true" size={16} />
            <span>Ask first</span>
          </span>
          {view === "start" ? null : (
            <span aria-label="Context 32%" className="composer-context-meter" role="img">
              <UsageRing alert={false} usedPercent={32} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
  return (
    <div className="settings-appearance-preview" role="group" aria-label="Appearance preview">
      <div className="settings-appearance-preview__bar">
        <OctantToggleGroup<PreviewView>
          aria-label="Preview screen"
          value={[view]}
          onValueChange={([next]) => {
            if (next !== undefined) setChosenView(next);
          }}
        >
          <OctantToggleGroupItem value="start">Start screen</OctantToggleGroupItem>
          <OctantToggleGroupItem value="thread">Thread</OctantToggleGroupItem>
        </OctantToggleGroup>
        <span className="settings-appearance-preview__expand">
          <OctantIconButton
            aria-controls={sampleId}
            aria-expanded={expanded}
            label={expanded ? "Compact preview" : "Full preview"}
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            <PreviewIcon aria-hidden="true" size={16} />
          </OctantIconButton>
        </span>
      </div>
      <div
        className="settings-appearance-preview__body"
        id={sampleId}
        data-expanded={expanded}
        role="group"
        aria-label="Sample workspace"
        data-glass={glass}
        data-octant-depth={increasedContrast ? "flat" : (draft.depth ?? "flat")}
        data-view={view}
        style={style}
      >
        <div className="project-nav settings-appearance-preview__threads" data-activity-feed>
          <ProjectIconContext.Provider value={undefined}>
            <SidebarRowPreviewList
              layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
              view="activity"
              threads={PREVIEW_THREADS}
            />
          </ProjectIconContext.Provider>
        </div>
        <div
          className="settings-appearance-preview__conversation"
          data-ground-scope={ground.scope}
          data-octant-ground-sample
        >
          {drawn && (view === "start" || ground.scope === "everywhere") ? (
            <AppBackdrop
              fetcher={props.photoFetcher ?? NO_PHOTO}
              placement="sample"
              resolved={ground}
            />
          ) : null}
          {view === "start" ? (
            <>
              <p className="settings-appearance-preview__question">{WELCOME_QUESTION}</p>
              {composer}
            </>
          ) : (
            <>
              <p className="settings-appearance-preview__prose">
                The tests passed. I’ll check the app on a smaller screen next.
              </p>
              <div className="settings-appearance-preview__request">
                <ShieldQuestionMark aria-hidden="true" size={16} />
                Run device tests?
              </div>
              {composer}
            </>
          )}
        </div>
        {view === "start" ? null : (
          <div className="settings-appearance-preview__inspector">
            <div className="settings-appearance-preview__tabs">
              <span>
                <PanelRight aria-hidden="true" size={16} /> Environment
              </span>
              Files
            </div>
            <span>
              <GitBranch aria-hidden="true" size={16} /> main
            </span>
            <span>
              <FileText aria-hidden="true" size={16} /> 1 file changed
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
