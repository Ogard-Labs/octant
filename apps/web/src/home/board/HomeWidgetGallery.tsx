import {
  HOME_WIDGET_GLYPHS,
  HOME_WIDGET_GLYPH_LABELS,
  HOME_WIDGET_READS,
  HOME_WIDGET_READ_DESCRIPTIONS,
  HOME_WIDGET_READ_SHAPES,
  type HomeCustomReadWidget,
  type HomeCustomWidget,
  type HomeWidgetGlyph,
  type HomeWidgetRead,
  type HomeWidgetSize,
} from "@octant/contracts/home-widgets";
import { HOME_TILE_GEOMETRY } from "@octant/domain/home-board";
import { MAX_HOME_CARDS } from "@octant/contracts/shell";
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { IconButton } from "../../shell/IconButton";
import { usePluginHomeWidgets } from "../../theme/pluginGrounds";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantEmpty } from "../../ui/base/OctantEmpty";
import { OctantFieldError } from "../../ui/base/OctantField";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantStatusChip } from "../../ui/base/OctantStatusChip";
import { OctantToggleGroup, OctantToggleGroupItem } from "../../ui/base/OctantToggleGroup";
import { Search, Trash2, X } from "../../ui/icons";
import { HEAD_GLYPHS } from "./HomeTile";
import { SIZE_NAMES, widgetSizeLabel } from "./HomeTileArrange";
import "./home-arrange.css";

function WidgetPreview(props: {
  readonly glyph: HomeWidgetGlyph;
  readonly size: HomeWidgetSize;
  /** Make a widget draws the chosen size; the gallery's rows draw one mark. */
  readonly showSize?: boolean;
}) {
  const Glyph = HEAD_GLYPHS[props.glyph];
  const { columns, rows } = HOME_TILE_GEOMETRY[props.size];
  const label = widgetSizeLabel(props.size);
  return (
    <span className="home-gallery__preview" role="img" aria-label={label} title={label}>
      <span
        {...(props.showSize === true
          ? { style: { width: `${columns * 50}%`, height: `${rows * 50}%` } }
          : {})}
      >
        <Glyph aria-hidden="true" size={16} />
      </span>
    </span>
  );
}

const DEFAULT_READ_ICON: { readonly [Read in HomeWidgetRead]: HomeWidgetGlyph } = {
  "waiting-requests": "request",
  "working-threads": "running",
  "plan-usage": "gauge",
  "pull-requests": "pull-request",
  "turns-by-hour": "clock",
  "recent-threads": "history",
  "open-issues": "issue",
  "new-issues": "issue",
  activity: "chart",
  "local-servers": "server",
  computers: "computer",
  automations: "automation",
  handovers: "handover",
  "failing-checks": "check-failed",
  "your-repositories": "repository",
  "branches-to-push": "branch",
  "routines-due-today": "automation",
  "pinned-threads": "pin",
};

export interface HomeWidgetGalleryProps {
  /** The sizes on the board, which the gallery names as on Home rather than offering again. */
  readonly placed: ReadonlyMap<string, HomeWidgetSize>;
  /** The name a widget's tile shows. */
  readonly nameOf: (widget: HomeWidget) => string;
  readonly onAdd: (widget: HomeWidget) => void;
  /** The person's saved personal widgets (created here or pinned from a Canvas). */
  readonly customWidgets?: ReadonlyArray<HomeCustomWidget>;
  readonly onAddCustomWidget?: (widget: HomeCustomWidget) => void;
  /** Saves a newly created read widget and adds it to Home when under the tile limit. */
  readonly onCreateCustomWidget?: (
    widget: HomeCustomReadWidget,
  ) => { readonly placed: boolean } | void;
  /** Removes a personal widget from Yours and from Home if placed. */
  readonly onDeleteCustomWidget?: (id: string) => void;
  /** Its Close, and Escape while focus is inside it. */
  readonly onClose: () => void;
}

/**
 * The widgets a person can put on Home: Yours (personal widgets and pinned
 * Canvas blocks), Octant's own, and those enabled plugins offer, found by name.
 * It floats below the Customize header and stays open until it is closed:
 * adding a widget leaves it open for the next one. A widget already on the
 * board says so in place of Add.
 */
export function HomeWidgetGallery(props: HomeWidgetGalleryProps) {
  const titleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [making, setMaking] = useState(false);
  const [yoursNotice, setYoursNotice] = useState<string | undefined>(undefined);
  const octant = useMemo(() => octantHomeWidgets(), []);
  const plugins = usePluginHomeWidgets();
  const customWidgets = props.customWidgets ?? [];
  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const { nameOf } = props;
  const matches = (widget: HomeWidget) =>
    needle === "" ||
    [nameOf(widget), widget.section === "plugins" ? widget.pluginName : ""].some((text) =>
      text.toLocaleLowerCase().includes(needle),
    );
  const matchesCustom = (widget: HomeCustomWidget) =>
    needle === "" ||
    [
      widget.title,
      widget.kind === "read"
        ? HOME_WIDGET_READ_DESCRIPTIONS[widget.read].label
        : (widget.sourceLabel ?? "Canvas"),
    ].some((text) => text.toLocaleLowerCase().includes(needle));
  const yoursShown = customWidgets.filter(matchesCustom);
  const octantShown = octant.filter(matches);
  const pluginsShown = plugins.status === "read" ? plugins.widgets.filter(matches) : [];
  const full = props.placed.size >= MAX_HOME_CARDS;
  const section = (title: string, widgets: ReadonlyArray<HomeWidget>, sentence?: string) => (
    <GallerySection
      full={full}
      nameOf={nameOf}
      onAdd={props.onAdd}
      placed={props.placed}
      title={title}
      widgets={widgets}
      {...(sentence === undefined ? {} : { sentence })}
    />
  );
  const yoursSection = (
    <YoursSection
      full={full}
      making={making}
      notice={yoursNotice}
      onAdd={props.onAddCustomWidget}
      onCancelMake={() => setMaking(false)}
      onCreate={(widget) => {
        const result = props.onCreateCustomWidget?.(widget);
        setMaking(false);
        setYoursNotice(
          result?.placed === false
            ? `Saved to Yours. Home holds ${String(MAX_HOME_CARDS)} widgets — remove one to add it.`
            : undefined,
        );
      }}
      onDelete={props.onDeleteCustomWidget}
      onStartMake={
        props.onCreateCustomWidget === undefined
          ? undefined
          : () => {
              setYoursNotice(undefined);
              setMaking(true);
            }
      }
      placed={props.placed}
      widgets={yoursShown}
    />
  );
  return (
    <section
      aria-labelledby={titleId}
      className="home-gallery"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        if (making) {
          setMaking(false);
          return;
        }
        props.onClose();
      }}
    >
      <header className="home-gallery__head">
        <h2 className="home-gallery__title" id={titleId}>
          Widgets
        </h2>
        <IconButton
          className="text-muted-foreground"
          icon={X}
          label="Close widgets"
          onClick={props.onClose}
          type="button"
        />
      </header>
      <div className="home-gallery__search">
        <Search aria-hidden="true" className="home-gallery__search-glyph" size={16} />
        <OctantInput
          aria-label="Search widgets"
          className="home-gallery__search-field"
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search widgets"
          ref={searchRef}
          type="search"
          value={query}
        />
      </div>
      <div className="home-gallery__body">
        {full ? (
          <p className="home-gallery__note">
            {`Home holds ${String(MAX_HOME_CARDS)} widgets. Remove one to add another.`}
          </p>
        ) : null}
        {needle === "" ? (
          <>
            {yoursSection}
            {section("Octant", octantShown)}
            {section(
              "From plugins",
              pluginsShown,
              plugins.status === "unread"
                ? "Looking for plugins' widgets…"
                : "No plugin you have on offers a widget.",
            )}
          </>
        ) : yoursShown.length + octantShown.length + pluginsShown.length === 0 ? (
          <p className="home-gallery__note">
            No widgets match.{" "}
            <OctantButton
              onClick={() => {
                setQuery("");
                searchRef.current?.focus({ preventScroll: true });
              }}
              type="button"
              variant="link"
            >
              Clear search
            </OctantButton>
          </p>
        ) : (
          <>
            {yoursShown.length === 0 ? null : yoursSection}
            {octantShown.length === 0 ? null : section("Octant", octantShown)}
            {pluginsShown.length === 0 ? null : section("From plugins", pluginsShown)}
          </>
        )}
      </div>
    </section>
  );
}

function YoursSection(props: {
  readonly widgets: ReadonlyArray<HomeCustomWidget>;
  readonly placed: ReadonlyMap<string, HomeWidgetSize>;
  readonly full: boolean;
  readonly making: boolean;
  readonly notice: string | undefined;
  readonly onStartMake: (() => void) | undefined;
  readonly onCancelMake: () => void;
  readonly onCreate: (widget: HomeCustomReadWidget) => void;
  readonly onAdd: ((widget: HomeCustomWidget) => void) | undefined;
  readonly onDelete: ((id: string) => void) | undefined;
}) {
  const titleId = useId();
  return (
    <div className="home-gallery__section">
      <div className="home-gallery__section-head">
        <h3 className="home-gallery__section-title" id={titleId}>
          Yours
        </h3>
        {props.onStartMake === undefined || props.making ? null : (
          <OctantButton onClick={props.onStartMake} type="button" variant="outline">
            Make a widget
          </OctantButton>
        )}
      </div>
      {props.making ? (
        <MakeWidgetForm onCancel={props.onCancelMake} onCreate={props.onCreate} />
      ) : null}
      {props.notice === undefined ? null : (
        <p className="home-gallery__note" role="status">
          {props.notice}
        </p>
      )}
      {props.widgets.length === 0 ? (
        props.making ? null : (
          <OctantEmpty
            detail="Make one or pin a Canvas block."
            layout="line"
            title="No personal widgets yet"
            tone="lane"
          />
        )
      ) : (
        <ul aria-labelledby={titleId} className="home-gallery__list">
          {props.widgets.map((widget) => {
            const glyph = widget.kind === "read" ? widget.icon : (widget.icon ?? "pin");
            const subtitle =
              widget.kind === "read"
                ? HOME_WIDGET_READ_DESCRIPTIONS[widget.read].label
                : (widget.sourceLabel ?? "Canvas");
            return (
              <li className="home-gallery__row" key={widget.id}>
                <WidgetPreview
                  glyph={glyph}
                  size={props.placed.get(widget.id) ?? widget.defaultSize}
                />
                <span className="home-gallery__name">{widget.title}</span>
                <span className="home-gallery__plugin">{subtitle}</span>
                {props.placed.has(widget.id) ? (
                  <OctantStatusChip className="home-gallery__placed" tone="neutral">
                    On Home
                  </OctantStatusChip>
                ) : (
                  <OctantButton
                    aria-label={`Add ${widget.title}`}
                    className="home-gallery__add"
                    disabled={props.full || props.onAdd === undefined}
                    onClick={() => props.onAdd?.(widget)}
                    type="button"
                    variant="outline"
                  >
                    Add
                  </OctantButton>
                )}
                {props.onDelete === undefined ? null : (
                  <IconButton
                    className="home-gallery__delete text-muted-foreground"
                    icon={Trash2}
                    label={`Delete ${widget.title}`}
                    onClick={() => props.onDelete?.(widget.id)}
                    type="button"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const READ_OPTIONS = HOME_WIDGET_READS.map((read) => ({
  id: read,
  label: HOME_WIDGET_READ_DESCRIPTIONS[read].label,
}));

function MakeWidgetForm(props: {
  readonly onCreate: (widget: HomeCustomReadWidget) => void;
  readonly onCancel: () => void;
}) {
  const formId = useId();
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [read, setRead] = useState<HomeWidgetRead>("working-threads");
  const [size, setSize] = useState<HomeWidgetSize>("small");
  const [icon, setIcon] = useState<HomeWidgetGlyph>(DEFAULT_READ_ICON["working-threads"]);
  const [iconCustomized, setIconCustomized] = useState(false);
  const [titleError, setTitleError] = useState<string | undefined>(undefined);

  useEffect(() => {
    titleInputRef.current?.focus({ preventScroll: true });
  }, []);

  const allowedSizes = HOME_WIDGET_READ_SHAPES[read].sizes;
  const effectiveSize = allowedSizes.includes(size) ? size : (allowedSizes[0] ?? "wide");
  const readInfo = HOME_WIDGET_READ_DESCRIPTIONS[read];

  const handleReadChange = (next: string) => {
    const candidate = HOME_WIDGET_READS.find((entry) => entry === next);
    if (candidate === undefined) return;
    setRead(candidate);
    const nextSizes = HOME_WIDGET_READ_SHAPES[candidate].sizes;
    if (!nextSizes.includes(size)) {
      setSize(nextSizes[0] ?? "wide");
    }
    if (!iconCustomized) {
      setIcon(DEFAULT_READ_ICON[candidate]);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      setTitleError("Enter a widget title.");
      titleInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (trimmed.length > 80) {
      setTitleError("Keep the title under 80 characters.");
      titleInputRef.current?.focus({ preventScroll: true });
      return;
    }
    setTitleError(undefined);
    props.onCreate({
      id: `custom:${globalThis.crypto.randomUUID()}`,
      kind: "read",
      title: trimmed,
      icon,
      read,
      sizes: [...allowedSizes],
      defaultSize: effectiveSize,
    });
  };

  const titleInputId = `${formId}-title`;
  const titleErrorId = `${formId}-title-error`;
  const readSelectId = `${formId}-read`;

  return (
    <form
      aria-label="Make a widget"
      className="home-gallery__maker"
      noValidate
      onSubmit={handleSubmit}
    >
      <div className="home-gallery__maker-field">
        <label className="home-gallery__maker-label" htmlFor={titleInputId}>
          Title
        </label>
        <OctantInput
          aria-describedby={titleError === undefined ? undefined : titleErrorId}
          aria-invalid={titleError !== undefined || undefined}
          id={titleInputId}
          maxLength={80}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
            if (titleError !== undefined) setTitleError(undefined);
          }}
          placeholder={readInfo.label}
          ref={titleInputRef}
          type="text"
          value={title}
        />
        {titleError === undefined ? null : (
          <OctantFieldError id={titleErrorId}>{titleError}</OctantFieldError>
        )}
      </div>
      <div className="home-gallery__maker-field">
        <label className="home-gallery__maker-label" htmlFor={readSelectId}>
          What to show
        </label>
        <OctantSelectField
          aria-label="What to show"
          id={readSelectId}
          onValueChange={handleReadChange}
          options={READ_OPTIONS}
          value={read}
        />
        <p className="home-gallery__maker-hint">{readInfo.summary}</p>
      </div>
      <div className="home-gallery__maker-field">
        <div className="home-gallery__section-head">
          <span className="home-gallery__maker-label">Size</span>
          <WidgetPreview glyph={icon} showSize size={effectiveSize} />
        </div>
        <OctantToggleGroup<HomeWidgetSize>
          aria-label="Widget size"
          className="home-gallery__maker-sizes"
          onValueChange={(values) => {
            const next = values[0];
            if (next !== undefined && allowedSizes.includes(next)) setSize(next);
          }}
          value={[effectiveSize]}
        >
          {allowedSizes.map((candidate) => (
            <OctantToggleGroupItem key={candidate} value={candidate}>
              {SIZE_NAMES[candidate]}
            </OctantToggleGroupItem>
          ))}
        </OctantToggleGroup>
      </div>
      <div className="home-gallery__maker-field">
        <span className="home-gallery__maker-label">Icon</span>
        <OctantToggleGroup<HomeWidgetGlyph>
          aria-label="Widget icon"
          className="home-gallery__maker-icons"
          onValueChange={(values) => {
            const next = values[0];
            if (next !== undefined) {
              setIcon(next);
              setIconCustomized(true);
            }
          }}
          value={[icon]}
        >
          {HOME_WIDGET_GLYPHS.map((candidate) => {
            const Glyph = HEAD_GLYPHS[candidate];
            return (
              <OctantToggleGroupItem
                aria-label={HOME_WIDGET_GLYPH_LABELS[candidate]}
                className="home-gallery__maker-icon"
                key={candidate}
                title={HOME_WIDGET_GLYPH_LABELS[candidate]}
                value={candidate}
              >
                <Glyph aria-hidden="true" size={16} />
              </OctantToggleGroupItem>
            );
          })}
        </OctantToggleGroup>
      </div>
      <div className="home-gallery__maker-actions">
        <OctantButton type="submit">Create &amp; add</OctantButton>
        <OctantButton onClick={props.onCancel} type="button" variant="ghost">
          Cancel
        </OctantButton>
      </div>
    </form>
  );
}

function GallerySection(props: {
  readonly title: string;
  readonly widgets: ReadonlyArray<HomeWidget>;
  /** Said in place of the list when it has nothing in it. */
  readonly sentence?: string;
  readonly placed: ReadonlyMap<string, HomeWidgetSize>;
  readonly full: boolean;
  readonly nameOf: (widget: HomeWidget) => string;
  readonly onAdd: (widget: HomeWidget) => void;
}) {
  const titleId = useId();
  return (
    <div className="home-gallery__section">
      <h3 className="home-gallery__section-title" id={titleId}>
        {props.title}
      </h3>
      {props.widgets.length === 0 ? (
        props.sentence === undefined ? null : (
          <OctantEmpty layout="line" title={props.sentence} tone="lane" />
        )
      ) : (
        <ul aria-labelledby={titleId} className="home-gallery__list">
          {props.widgets.map((widget) => {
            const name = props.nameOf(widget);
            return (
              <li className="home-gallery__row" key={widget.id}>
                <WidgetPreview
                  glyph={widget.declaration.glyph}
                  size={props.placed.get(widget.id) ?? widget.declaration.defaultSize}
                />
                <span className="home-gallery__name">{name}</span>
                {widget.section === "plugins" ? (
                  <span className="home-gallery__plugin">{widget.pluginName}</span>
                ) : null}
                {props.placed.has(widget.id) ? (
                  <OctantStatusChip className="home-gallery__placed" tone="neutral">
                    On Home
                  </OctantStatusChip>
                ) : (
                  <OctantButton
                    aria-label={`Add ${name}`}
                    className="home-gallery__add"
                    disabled={props.full}
                    onClick={() => props.onAdd(widget)}
                    type="button"
                    variant="outline"
                  >
                    Add
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
