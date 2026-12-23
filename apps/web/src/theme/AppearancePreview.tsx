import { DEFAULT_SIDEBAR_ROW_LAYOUTS } from "@octant/contracts/shell";
import { GLASS_TINT_FLOOR, type ThemeSettings } from "@octant/contracts/theme";
import { INCREASED_CONTRAST_TEXT } from "@octant/theme/editor-colors";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { useId, useState, type CSSProperties } from "react";
import {
  SidebarRowPreviewList,
  type SidebarRowPreviewThread,
} from "../settings/SidebarRowLayoutDialog";
import { SliderField } from "../settings/SliderField";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  ArrowUp,
  FileText,
  GitBranch,
  Maximize2,
  Minimize2,
  PanelRight,
  ShieldQuestionMark,
} from "../ui/icons";
import { upgradeLegacyAccent } from "./accentSwatches";
import { usePluginThemes } from "./pluginThemes";
import { glassCoat, glassGround, useIncreasedContrast } from "./ThemeSettingsProvider";
import { useMediaQueryMatches } from "./useMediaQueryMatches";

const PREVIEW_THREADS: ReadonlyArray<SidebarRowPreviewThread> = [
  {
    id: "review",
    title: "Any open pull requests?",
    projectName: "Website",
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "4d" },
  },
  {
    id: "layout",
    title: "Check the layout",
    active: true,
    projectName: "Octant",
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "1h" },
  },
  {
    id: "notes",
    title: "Release notes",
    projectName: "Docs",
    environment: { kind: "local", label: "This computer" },
    checkout: { checkoutKind: "existing-worktree", label: "main" },
    age: { label: "1w" },
  },
];

/** Resolve locally. Mounting a theme provider would repaint the window and remember the preview mode. */
export function AppearancePreview(props: {
  readonly mode: "light" | "dark";
  readonly draft: ThemeSettings;
}) {
  const { draft } = props;
  const sampleId = useId();
  const [expanded, setExpanded] = useState(false);
  const PreviewIcon = expanded ? Minimize2 : Maximize2;
  const [mode, setMode] = useState(props.mode);
  const [material, setMaterial] = useState<"glass" | "opaque">(
    draft.translucency === "translucent" ? "glass" : "opaque",
  );
  const [opacity, setOpacity] = useState<number>();
  const pluginThemes = usePluginThemes();
  const prefersContrast = useIncreasedContrast();
  const prefersOpaque = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  const increasedContrast = prefersContrast || draft.increasedContrast;
  const opaqueOnly = increasedContrast || draft.reducedTransparency || prefersOpaque;
  const glass = !opaqueOnly && material === "glass";
  const tint = glassCoat(mode, opacity ?? draft.glassTint).subtle;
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
  return (
    <div className="settings-appearance-preview" role="group" aria-label="Appearance preview">
      <div className="settings-appearance-preview__bar">
        <span>Preview only</span>
        <OctantToggleGroup<"light" | "dark">
          aria-label="Preview theme"
          value={[mode]}
          onValueChange={([next]) => {
            if (next !== undefined) setMode(next);
          }}
        >
          <OctantToggleGroupItem value="light">Light</OctantToggleGroupItem>
          <OctantToggleGroupItem value="dark">Dark</OctantToggleGroupItem>
        </OctantToggleGroup>
        <OctantToggleGroup<"glass" | "opaque">
          aria-label="Preview material"
          value={[glass ? "glass" : "opaque"]}
          onValueChange={([next]) => {
            if (next !== undefined) setMaterial(next);
          }}
        >
          <OctantToggleGroupItem value="opaque">Opaque</OctantToggleGroupItem>
          <OctantToggleGroupItem value="glass" disabled={opaqueOnly}>
            Glass
          </OctantToggleGroupItem>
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
        {glass ? (
          <SliderField
            aria-label="Preview opacity"
            min={GLASS_TINT_FLOOR[mode]}
            max={90}
            value={tint}
            onChange={(event) => setOpacity(Number(event.currentTarget.value))}
            format={(value) => value + "%"}
          />
        ) : null}
      </div>
      <div
        className="settings-appearance-preview__body"
        id={sampleId}
        data-expanded={expanded}
        role="group"
        aria-label="Sample workspace"
        data-material={glass ? "glass" : "opaque"}
        data-octant-depth={increasedContrast ? "flat" : (draft.depth ?? "flat")}
        style={style}
      >
        <div className="project-nav settings-appearance-preview__threads" data-activity-feed>
          <SidebarRowPreviewList
            layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
            view="activity"
            threads={PREVIEW_THREADS}
          />
        </div>
        <div className="settings-appearance-preview__conversation">
          <p className="settings-appearance-preview__prose">
            The tests passed. I’ll check the app on a smaller screen next.
          </p>
          <div className="settings-appearance-preview__request">
            <ShieldQuestionMark aria-hidden="true" size={16} />
            Run device tests?
          </div>
          <div className="settings-appearance-preview__composer">
            <span>Ask first</span>
            <span>Context 32%</span>
            <ArrowUp aria-hidden="true" size={16} />
          </div>
        </div>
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
      </div>
    </div>
  );
}
