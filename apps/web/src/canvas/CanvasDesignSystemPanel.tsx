import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import {
  CANVAS_BRAND_SCHEMES,
  CANVAS_SCHEMA_VERSION,
  canvasBrandScheme,
  decodeCanvasActor,
  decodeCanvasVersionId,
  type CanvasDesignSystem,
  type CanvasId,
  type CanvasLookChoice,
} from "@octant/contracts/canvas";
import { CANVAS_LOOKS, canvasLookOf } from "@octant/domain/canvas-looks";
import type { DesignSystemList, DesignSystemLocation } from "@octant/contracts/design-systems";
import { decodeUtcTimestamp } from "@octant/contracts";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";

// The host stamps its own local person on the switch and ignores what is sent;
// this is the same identity the Canvas surface sends for a drag or a deck.
const LOCAL_PERSON = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
});

export interface CanvasDesignSystemPanelProps {
  readonly client: Pick<CanvasClient, "listDesignSystems" | "applyDesignSystem">;
  readonly canvasId: CanvasId;
  /** The design system the version on screen follows, if any. */
  readonly current: CanvasDesignSystem | undefined;
  readonly expectedSequence: number;
  /**
   * Whether the Canvas belongs to a Project whose `DESIGN.md` files it may
   * follow. A Canvas without one may still wear a look.
   */
  readonly hasProject?: boolean;
  /** Reload the Canvas after the host journaled the switch. */
  readonly onApplied: () => Promise<void>;
}

type Listed =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly list: DesignSystemList };

/**
 * Choose the look a Canvas wears: one of Octant's looks in a light or a dark
 * scheme, any of its Project's `DESIGN.md` files, or none. The host reads the
 * chosen look or file and journals the switch as a new version, so the change
 * shows in history and can be undone by switching back. Typed blocks and
 * brand designs redraw at once.
 */
export function CanvasDesignSystemPanel(props: CanvasDesignSystemPanelProps) {
  const hasProject = props.hasProject ?? true;
  const [listed, setListed] = useState<Listed>(
    hasProject
      ? { status: "loading" }
      : { status: "ready", list: { systems: [], truncated: false } },
  );
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const { client, canvasId } = props;
  const wornLook = canvasLookOf(props.current);
  const wornScheme = canvasBrandScheme(props.current?.brand);

  useEffect(() => {
    let alive = true;
    if (!hasProject) return;
    const list = client.listDesignSystems;
    if (list === undefined) {
      setListed({ status: "failed" });
      return;
    }
    list(String(canvasId))
      .then((value) => {
        if (alive) setListed({ status: "ready", list: value });
      })
      .catch(() => {
        if (alive) setListed({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [client, canvasId, hasProject]);

  async function apply(location: DesignSystemLocation | CanvasLookChoice | null, label: string) {
    const applyDesignSystem = client.applyDesignSystem;
    if (applyDesignSystem === undefined) return;
    setPending(true);
    setMessage(undefined);
    try {
      const result = await applyDesignSystem({
        kind: "canvas-design-system-apply",
        canvasId,
        versionId: decodeCanvasVersionId(globalThis.crypto.randomUUID()),
        actor: LOCAL_PERSON,
        expectedSequence: props.expectedSequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        designSystem: location,
      });
      if (result.kind === "accepted") {
        await props.onApplied();
        setMessage(label);
      } else {
        setMessage(result.message);
        if (result.denialCode === "stale-version") await props.onApplied();
      }
    } catch {
      setMessage("The design system could not be switched. Try again.");
    } finally {
      setPending(false);
    }
  }

  const systems = listed.status === "ready" ? listed.list.systems : [];
  return (
    <section aria-label="Canvas look" className="canvas-design-system-panel">
      <p className="canvas-design-system-panel__current">
        {props.current === undefined
          ? "This Canvas wears no look: its blocks use the workspace colours."
          : wornLook !== undefined
            ? `This Canvas wears ${props.current.name}, ${wornScheme ?? "light"}. Every block and brand design draws in it, wherever the Canvas is shown.`
            : `This Canvas follows ${props.current.name}${props.current.source === undefined ? "" : ` (${props.current.source})`}. Its charts, tables, and brand designs draw in its colours.`}
      </p>
      <ul aria-label="Looks" className="canvas-look-list">
        {CANVAS_LOOKS.map((look) => (
          <li className="canvas-look-list__item" key={look.id}>
            <span className="canvas-look-list__name">{look.name}</span>
            <span className="canvas-look-list__character">{look.character}</span>
            <span className="canvas-look-list__schemes">
              {CANVAS_BRAND_SCHEMES.map((scheme) => {
                const brand = look.schemes[scheme];
                const worn = wornLook === look.id && wornScheme === scheme;
                const schemeName = scheme === "light" ? "Light" : "Dark";
                return (
                  <OctantButton
                    aria-label={`${look.name}, ${scheme}`}
                    aria-pressed={worn}
                    disabled={pending}
                    key={scheme}
                    onClick={() =>
                      void apply(
                        { look: look.id, scheme },
                        `This Canvas now wears ${look.name}, ${scheme}.`,
                      )
                    }
                    size="sm"
                    type="button"
                    variant={worn ? "secondary" : "ghost"}
                  >
                    {/* The swatch shows the look's own colours, whatever the app's theme. */}
                    <span
                      aria-hidden="true"
                      className="canvas-look-swatch"
                      style={{ background: brand["color-background"] }}
                    >
                      {["color-primary", "color-chart-2", "color-chart-3"].map((name) => (
                        <span
                          className="canvas-look-swatch__chip"
                          key={name}
                          style={{ background: brand[name] }}
                        />
                      ))}
                    </span>
                    {schemeName}
                  </OctantButton>
                );
              })}
            </span>
          </li>
        ))}
      </ul>
      {hasProject && listed.status === "loading" ? (
        <p>Reading the Project's design systems…</p>
      ) : null}
      {listed.status === "failed" ? (
        <OctantAlert tone="warning">The Project's design systems could not be read.</OctantAlert>
      ) : null}
      {hasProject && listed.status === "ready" && systems.length === 0 ? (
        <p>This Project has no DESIGN.md. Create one from the Project's Design system row.</p>
      ) : null}
      {systems.length === 0 ? null : (
        <ul aria-label="Design systems" className="canvas-design-system-panel__list">
          {systems.map((system) => {
            // A Canvas records where its design system came from as a person
            // reads it: relative in the main folder, else under its folder.
            const applied =
              props.current?.source === system.path ||
              props.current?.source === `${system.folder}/${system.path}`;
            return (
              <li key={`${system.folder}\u0000${system.path}`}>
                {/* The applied one stays a button: the Canvas keeps a copy of the
                    tokens, so choosing it again is how an edit to the file reaches it. */}
                <OctantButton
                  aria-pressed={applied}
                  disabled={pending}
                  onClick={() =>
                    void apply(
                      { folder: system.folder, path: system.path },
                      applied
                        ? `This Canvas now has the latest of ${system.name}.`
                        : `This Canvas now follows ${system.name}.`,
                    )
                  }
                  size="sm"
                  type="button"
                  variant={applied ? "secondary" : "ghost"}
                >
                  {system.name}
                </OctantButton>
                <span className="canvas-design-system-panel__path">
                  {applied
                    ? `${system.path} · applied; choose it again after editing the file`
                    : system.path}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {props.current === undefined ? null : (
        <OctantButton
          disabled={pending}
          onClick={() => void apply(null, "This Canvas uses the workspace colours now.")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Use the workspace colours
        </OctantButton>
      )}
      {message === undefined ? null : (
        <p className="canvas-design-system-panel__status" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
