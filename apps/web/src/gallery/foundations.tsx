import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Folder,
  GitBranch,
  House,
  Inbox,
  Layers,
  MessageSquare,
  Search,
  Settings,
  Star,
  Stop,
  X,
} from "../ui/icons";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Section, Specimen } from "./Specimen";

/**
 * What an element measures in the browser, so a label cannot drift from the
 * drawing. It reads in a passive effect: the theme and typography providers
 * write their CSS variables in layout effects, which React runs child-first
 * and before any passive effect, so the read sees the values just written.
 * `key` re-reads on a mode, material or size change.
 */
function useComputed(read: (style: CSSStyleDeclaration, element: Element) => string, key: unknown) {
  const [element, setElement] = useState<Element | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    if (element !== null) setText(read(getComputedStyle(element), element));
    // `read` is a module-level function at each call site.
  }, [element, key]);
  return [setElement, text] as const;
}

/** Every role class `surface.css` defines, with a sample line each. */
const TYPE_ROLES: ReadonlyArray<{
  readonly className: string;
  readonly element: "h1" | "h2" | "p" | "span";
  readonly sample: string;
}> = [
  { className: "oct-title", element: "h1", sample: "A page about one thing" },
  { className: "oct-title oct-title--hero", element: "h1", sample: "What should we build?" },
  { className: "oct-page-title", element: "h2", sample: "Destination or Settings page title" },
  { className: "oct-section-label", element: "h2", sample: "Section label" },
  { className: "oct-row-label", element: "p", sample: "Row label and menu option" },
  {
    className: "oct-row-detail",
    element: "p",
    sample: "Row description and subtitle, one size above metadata",
  },
  { className: "oct-meta", element: "p", sample: "Metadata, counts, hints and shortcuts" },
  { className: "oct-meta oct-meta--mono", element: "p", sample: "src/gallery/Gallery.tsx" },
];

function TypeRole(props: {
  readonly role: (typeof TYPE_ROLES)[number];
  readonly sizeKey: unknown;
}) {
  const [ref, measured] = useComputed(
    (style) =>
      `${style.fontSize} / ${style.fontWeight} / lh ${style.lineHeight === "normal" ? "normal" : style.lineHeight} / ${style.fontFamily.split(",")[0]?.trim() ?? ""}`,
    props.sizeKey,
  );
  const Tag = props.role.element;
  return (
    <Specimen note={measured} props={`className="${props.role.className}"`} wide>
      <Tag className={props.role.className} ref={ref}>
        {props.role.sample}
      </Tag>
    </Specimen>
  );
}

export function TypeRoles(props: { readonly sizeKey: unknown }) {
  return (
    <Section
      caption="Every role class in surface.css, one line each, with the size, weight, leading and face the browser computed for it."
      id="type"
      title="Type roles"
    >
      {TYPE_ROLES.map((role) => (
        <TypeRole key={role.className} role={role} sizeKey={props.sizeKey} />
      ))}
    </Section>
  );
}

const COLOUR_ROLES: ReadonlyArray<{ readonly token: string; readonly use: string }> = [
  { token: "--oct-bg", use: "Page" },
  { token: "--oct-surface", use: "Workspace and card" },
  { token: "--oct-surface-warm", use: "Warm surface" },
  { token: "--oct-fg", use: "Primary ink" },
  { token: "--oct-muted", use: "Secondary ink" },
  { token: "--oct-meta", use: "Muted ink" },
  { token: "--oct-border", use: "Border" },
  { token: "--oct-selection", use: "Selection" },
  { token: "--oct-accent", use: "Accent" },
  { token: "--oct-accent-on", use: "Text on accent" },
  { token: "--oct-success", use: "Success" },
  { token: "--oct-danger", use: "Danger" },
  { token: "--oct-success-fg", use: "Success text" },
  { token: "--octant-warning-text", use: "Held until you act" },
  { token: "--oct-in-progress", use: "In progress" },
  { token: "--oct-danger-fg", use: "Danger text" },
  { token: "--oct-success-soft", use: "Success wash" },
  { token: "--oct-held-wash", use: "Held wash" },
  { token: "--oct-danger-soft", use: "Danger wash" },
  { token: "--oct-accent-soft", use: "Accent wash" },
  { token: "--oct-fg-soft", use: "Ink wash (pressed fill)" },
];

function Swatch(props: {
  readonly token: string;
  readonly use: string;
  readonly themeKey: unknown;
}) {
  const [ref, resolved] = useComputed((style) => style.backgroundColor, props.themeKey);
  return (
    <div className="gallery-swatch">
      <span
        className="gallery-swatch__chip"
        ref={ref}
        style={{ background: `var(${props.token})` } satisfies CSSProperties}
      />
      <span className="oct-row-label">{props.use}</span>
      <code className="oct-meta oct-meta--mono">{props.token}</code>
      <span className="oct-meta oct-meta--mono">{resolved}</span>
    </div>
  );
}

export function ColourRoles(props: { readonly themeKey: unknown }) {
  return (
    <Section
      caption="The semantic colour roles by token name, with the value each resolves to in the mode shown above."
      id="colour"
      title="Colour roles"
    >
      <div className="gallery-swatches">
        {COLOUR_ROLES.map((role) => (
          <Swatch key={role.token} themeKey={props.themeKey} {...role} />
        ))}
      </div>
    </Section>
  );
}

const SPACE_STEPS = [1, 2, 3, 4, 5, 6, 8, 12] as const;

function SpaceStep(props: { readonly step: number; readonly sizeKey: unknown }) {
  const [ref, width] = useComputed((style) => style.width, props.sizeKey);
  return (
    <Specimen props={`--oct-space-${String(props.step)}`} note={width}>
      <span
        className="gallery-space"
        ref={ref}
        style={{ width: `var(--oct-space-${String(props.step)})` }}
      />
    </Specimen>
  );
}

export function SpacingScale(props: { readonly sizeKey: unknown }) {
  return (
    <Section
      caption="The spacing tokens as bars of their own width; the width in pixels is measured from the bar."
      id="spacing"
      title="Spacing scale"
    >
      {SPACE_STEPS.map((step) => (
        <SpaceStep key={step} sizeKey={props.sizeKey} step={step} />
      ))}
    </Section>
  );
}

const RADII = ["sm", "md", "inset", "pill"] as const;

function Radius(props: { readonly name: string; readonly sizeKey: unknown }) {
  const [ref, radius] = useComputed((style) => style.borderTopLeftRadius, props.sizeKey);
  return (
    <Specimen props={`--oct-radius-${props.name}`} note={radius}>
      <span
        className="gallery-radius"
        ref={ref}
        style={{ borderRadius: `var(--oct-radius-${props.name})` }}
      />
    </Specimen>
  );
}

export function Radii(props: { readonly sizeKey: unknown }) {
  return (
    <Section
      caption="The radius tokens on one 64-pixel box; the radius shown is what the browser computed."
      id="radii"
      title="Radii"
    >
      {RADII.map((name) => (
        <Radius key={name} name={name} sizeKey={props.sizeKey} />
      ))}
    </Section>
  );
}

/** What an icon cell prints under its drawings: the box the first svg draws in. */
function measureIcon(_style: CSSStyleDeclaration, element: Element): string {
  const svg = element.querySelector("svg");
  if (svg === null) return "no icon drawn";
  const box = svg.getBoundingClientRect();
  return `${String(box.width)}x${String(box.height)}`;
}

/** A row of drawings at one step, with the box the browser measured for them. */
function IconCell(props: { readonly sizeKey: unknown; readonly children: ReactNode }) {
  const [ref, measured] = useComputed(measureIcon, props.sizeKey);
  return (
    <span className="gallery-icons__cell" ref={ref}>
      {props.children}
      <span className="oct-meta">{measured}</span>
    </span>
  );
}

/**
 * Each step is its own drawing, never a scaled one, so each row names only
 * glyphs the family draws at that step. Filled is the selected, active or on
 * state, and only some glyphs have a Filled drawing at a given step.
 */
export function IconScale(props: { readonly sizeKey: unknown }) {
  return (
    <Section
      caption="The four steps the family draws each glyph at, Regular and Filled. 12, 16 and 20 stand on a 1px line, 24 on a 1.5px one. 12 is for small marks (a disclosure chevron, a tick, a close in a chip), 16 for every control (rows, menus, buttons, and header and toolbar controls on their 28px faces), 20 for a standalone mark such as an empty state's, 24 for the icon rail's controls alone. The size printed is measured from the drawn svg."
      id="icons"
      title="Icon steps and weights"
    >
      <Specimen props="size={12}">
        <span className="gallery-icons">
          <IconCell sizeKey={props.sizeKey}>
            <ChevronRight aria-hidden="true" size={12} />
            <ChevronDown aria-hidden="true" size={12} />
            <Check aria-hidden="true" size={12} />
            <X aria-hidden="true" size={12} />
            <Clock aria-hidden="true" size={12} />
          </IconCell>
          <IconCell sizeKey={props.sizeKey}>
            <Check aria-hidden="true" size={12} weight="fill" />
          </IconCell>
        </span>
      </Specimen>
      <Specimen props="size={16}">
        <span className="gallery-icons">
          <IconCell sizeKey={props.sizeKey}>
            <Folder aria-hidden="true" size={16} />
            <GitBranch aria-hidden="true" size={16} />
            <Search aria-hidden="true" size={16} />
            <Star aria-hidden="true" size={16} />
            <Check aria-hidden="true" size={16} />
          </IconCell>
          <IconCell sizeKey={props.sizeKey}>
            <Star aria-hidden="true" size={16} weight="fill" />
            <Check aria-hidden="true" size={16} weight="fill" />
            <Stop aria-hidden="true" size={16} weight="fill" />
          </IconCell>
        </span>
      </Specimen>
      <Specimen props="size={20}">
        <span className="gallery-icons">
          <IconCell sizeKey={props.sizeKey}>
            <Inbox aria-hidden="true" size={20} />
            <Bot aria-hidden="true" size={20} />
            <Layers aria-hidden="true" size={20} />
            <Compass aria-hidden="true" size={20} />
          </IconCell>
          <IconCell sizeKey={props.sizeKey}>
            <Compass aria-hidden="true" size={20} weight="fill" />
          </IconCell>
        </span>
      </Specimen>
      <Specimen props="size={24}">
        <span className="gallery-icons">
          <IconCell sizeKey={props.sizeKey}>
            <House aria-hidden="true" size={24} />
            <Inbox aria-hidden="true" size={24} />
            <MessageSquare aria-hidden="true" size={24} />
            <Settings aria-hidden="true" size={24} />
          </IconCell>
          <IconCell sizeKey={props.sizeKey}>
            <House aria-hidden="true" size={24} weight="fill" />
            <Inbox aria-hidden="true" size={24} weight="fill" />
            <MessageSquare aria-hidden="true" size={24} weight="fill" />
            <Settings aria-hidden="true" size={24} weight="fill" />
          </IconCell>
        </span>
      </Specimen>
    </Section>
  );
}
