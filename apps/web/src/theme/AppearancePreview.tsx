import { DEFAULT_SIDEBAR_ROW_LAYOUTS } from "@octant/contracts/shell";
import type { ThemeSettings } from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import { INCREASED_CONTRAST_TEXT } from "@octant/theme/editor-colors";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { useId, useState, type CSSProperties } from "react";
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
  GitBranch,
  Maximize2,
  Minimize2,
  PanelRight,
  Plus,
  Shield,
  StateNeedsYou,
} from "../ui/icons";
import { WELCOME_QUESTION } from "../composer/welcomeQuestion";
import { upgradeLegacyAccent } from "./accentSwatches";
import { AppBackdrop, type BackgroundImageFetcher } from "./AppBackdrop";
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
  const { painted, surfaces } = resolveEffectiveTokens(
    {
      ...draft,
      mode,
      increasedContrast,
      semanticOverrides: upgradeLegacyAccent(draft.semanticOverrides),
    },
    mode === "dark",
  );
  const accessible = increasedContrast ? INCREASED_CONTRAST_TEXT[mode] : undefined;
  const style = {
    colorScheme: mode,
    "--octant-workspace-base": surfaces.base,
    "--octant-workspace": painted.workspace,
    "--octant-sidebar": painted.sidebar,
    "--oct-composer-tint": surfaces.composer,
    "--workspace-tool-selected": surfaces.selected,
    "--oct-fg": accessible?.foreground ?? painted["text-primary"],
    "--oct-fg-strong": accessible?.foreground ?? painted["text-strong"],
    "--oct-muted": accessible?.mutedForeground ?? painted["text-secondary"],
    "--oct-accent-fg": painted["accent-text"],
    "--preview-ground": glassGround(mode, tint, draft.glassTint !== undefined) + "%",
  } as CSSProperties;
  const composer = (
    <>
      <div className="settings-appearance-preview__composer">
        <span>{view === "start" ? "Ask anything…" : "Reply…"}</span>
        {/* The row of the real box, in its order: the plus, then how the
            thread runs, then Send. */}
        <div className="settings-appearance-preview__strip">
          <Plus aria-hidden="true" size={16} />
          <span className="settings-appearance-preview__part" data-part="model">
            <ProviderGlyph displayName="Claude" driverKind="claude" size={14} />
            <span>Claude Opus</span>
          </span>
          <span className="settings-appearance-preview__part" data-part="level">
            High
          </span>
          <span className="settings-appearance-preview__part" data-part="access">
            <Shield aria-hidden="true" size={16} />
            <span>Ask first</span>
          </span>
          <span className="settings-appearance-preview__send">
            <ArrowUp aria-hidden="true" size={16} />
          </span>
        </div>
      </div>
      {/* Only a start screen says where, on a line of its own. */}
      {view === "start" ? (
        <div className="settings-appearance-preview__where">
          <span className="settings-appearance-preview__part">
            <ProjectIconContext.Provider value={undefined}>
              <ProjectMark
                name={SAMPLE_PREVIEW_PROJECTS.octant.projectName}
                projectId={SAMPLE_PREVIEW_PROJECTS.octant.projectId}
              />
            </ProjectIconContext.Provider>
            <span>{SAMPLE_PREVIEW_PROJECTS.octant.projectName}</span>
          </span>
          <span className="settings-appearance-preview__part">
            <GitBranch aria-hidden="true" size={16} />
            <span>main</span>
          </span>
        </div>
      ) : null}
    </>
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
                <StateNeedsYou
                  aria-hidden="true"
                  className="settings-appearance-preview__mark"
                  size={16}
                />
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
