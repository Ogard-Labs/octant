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
  type CanvasSavedLookChoice,
} from "@octant/contracts/canvas";
import type {
  CanvasContributedLook,
  CanvasLibraryLook,
  CanvasLibraryResult,
} from "@octant/contracts/canvas-library";
import { CANVAS_LOOKS, canvasLookOf } from "@octant/domain/canvas-looks";
import { canvasContributedLookOf, canvasSavedLookOf } from "@octant/domain/canvas-library-policy";
import type { DesignSystemList, DesignSystemLocation } from "@octant/contracts/design-systems";
import { decodeUtcTimestamp } from "@octant/contracts";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { saveCanvasLookFile, type CanvasLookFileSaver } from "./canvasLookFile";

// The host stamps its own local person on the switch and ignores what is sent;
// this is the same identity the Canvas surface sends for a drag or a deck.
const LOCAL_PERSON = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
});

/** The dialog that holds the panel names itself by its title and its sentence. */
export const CANVAS_LOOK_TITLE_ID = "canvas-look-title";
export const CANVAS_LOOK_DESCRIPTION_ID = "canvas-look-description";

export interface CanvasDesignSystemPanelProps {
  readonly client: Pick<
    CanvasClient,
    "listDesignSystems" | "applyDesignSystem" | "library" | "changeLibrary"
  >;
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
  /** Saves a look file; the browser's own download when absent. */
  readonly saveFile?: CanvasLookFileSaver;
  /** Asks an agent to make a new look; absent where the window offers no generator. */
  readonly onGenerate?: () => void;
  /** Closes the dialog. Every choice is kept as it is made, so the answer is Done. */
  readonly onClose?: () => void;
}

type Listed =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly list: DesignSystemList };

/**
 * Choose the look a Canvas wears: one of Octant's looks in a light or a dark
 * scheme, one of the person's saved looks, any of its Project's `DESIGN.md`
 * files, or none. The host reads the chosen look or file and journals the
 * switch as a new version, so the change shows in history and can be undone
 * by switching back. Typed blocks and brand designs redraw at once. The look
 * a Canvas wears can be kept in the person's library or saved as a look file,
 * and a look file can be brought in; the host checks every one it keeps.
 * Looks trusted, enabled skills offer are listed after the person's own:
 * they can be worn and saved as a look file, and leave with their skill.
 *
 * It draws the dialog's own parts: the title with what the Canvas wears now
 * under it, each further list under its label, and Done at the foot.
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
  const wornSavedLook = canvasSavedLookOf(props.current) ?? canvasContributedLookOf(props.current);
  const [savedLooks, setSavedLooks] = useState<ReadonlyArray<CanvasLibraryLook>>([]);
  const [skillLooks, setSkillLooks] = useState<ReadonlyArray<CanvasContributedLook>>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const read = client.library;
    if (read === undefined) return;
    read()
      .then((result) => {
        if (alive && result.kind === "canvas-library") {
          setSavedLooks(result.library.looks);
          setSkillLooks(result.library.contributed?.looks ?? []);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client]);

  /** Change the library, show what the host said, and keep the list in step. */
  async function changeLibrary(
    command: Parameters<NonNullable<CanvasClient["changeLibrary"]>>[0],
    done: string,
  ): Promise<void> {
    const change = client.changeLibrary;
    if (change === undefined) return;
    setPending(true);
    setMessage(undefined);
    let result: CanvasLibraryResult;
    try {
      result = await change(command);
    } catch {
      setMessage("Your library could not be changed. Try again.");
      setPending(false);
      return;
    }
    if (result.kind === "canvas-library") {
      setSavedLooks(result.library.looks);
      setSkillLooks(result.library.contributed?.looks ?? []);
      // A face read from a Project file stays with its Project.
      const faces = (result.omitted ?? []).map((omission) => omission.label);
      setMessage(
        faces.length === 0
          ? done
          : `${done} ${faces.join(", ")} stayed with this Project; elsewhere the next face in its stack draws.`,
      );
    } else {
      setMessage(result.message);
    }
    setPending(false);
  }

  async function importLookFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file === undefined) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      setMessage("That file could not be read.");
      return;
    }
    await changeLibrary({ kind: "import-look", text }, `${file.name} is in your looks now.`);
  }

  function saveFile(designSystem: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">) {
    const saved = saveCanvasLookFile(designSystem, props.saveFile);
    setMessage(
      saved
        ? `${designSystem.name} was saved as a look file.`
        : "This window cannot save files. Try again from the desktop app.",
    );
  }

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

  async function apply(
    location: DesignSystemLocation | CanvasLookChoice | CanvasSavedLookChoice | null,
    label: string,
  ) {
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
  // What the Canvas wears now: the title's own line.
  const wearing =
    props.current === undefined
      ? "This Canvas wears no look: its blocks use the workspace colours."
      : wornLook !== undefined || wornScheme !== undefined
        ? `This Canvas wears ${props.current.name}, ${wornScheme ?? "light"}. Every block and brand design draws in it, wherever the Canvas is shown.`
        : `This Canvas follows ${props.current.name}${props.current.source === undefined ? "" : ` (${props.current.source})`}. Its charts, tables, and brand designs draw in its colours.`;
  const reset =
    props.current === undefined ? undefined : (
      <OctantButton
        disabled={pending}
        onClick={() => void apply(null, "This Canvas uses the workspace colours now.")}
        type="button"
        variant="ghost"
      >
        Use the workspace colours
      </OctantButton>
    );
  return (
    <section aria-label="Canvas look" className="canvas-design-system-panel">
      <OctantDialogHeader
        description={wearing}
        descriptionId={CANVAS_LOOK_DESCRIPTION_ID}
        title="Look"
        titleId={CANVAS_LOOK_TITLE_ID}
      />
      <div className="canvas-design-system-panel__body">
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
        {savedLooks.length === 0 ? null : (
          <div className="canvas-design-system-panel__part">
            <h3 className="oct-section-label">Your looks</h3>
            <ul aria-label="Your looks" className="canvas-look-list">
              {savedLooks.map((saved) => {
                const name = saved.designSystem.name;
                return (
                  <LibraryLookRow
                    designSystem={saved.designSystem}
                    detail={undefined}
                    key={String(saved.lookId)}
                    onFile={() => saveFile(saved.designSystem)}
                    onRemove={() =>
                      void changeLibrary(
                        { kind: "remove-look", lookId: saved.lookId },
                        `${name} is no longer in your looks.`,
                      )
                    }
                    onWear={() =>
                      void apply({ savedLook: saved.lookId }, `This Canvas now wears ${name}.`)
                    }
                    pending={pending}
                    worn={wornSavedLook === String(saved.lookId)}
                  />
                );
              })}
            </ul>
          </div>
        )}
        {skillLooks.length === 0 ? null : (
          <div className="canvas-design-system-panel__part">
            <h3 className="oct-section-label">Looks from skills</h3>
            <ul aria-label="Looks from skills" className="canvas-look-list">
              {skillLooks.map((offered) => {
                const name = offered.designSystem.name;
                return (
                  <LibraryLookRow
                    designSystem={offered.designSystem}
                    detail={`from ${offered.skill}`}
                    key={String(offered.lookId)}
                    onFile={() => saveFile(offered.designSystem)}
                    onRemove={undefined}
                    onWear={() =>
                      void apply({ savedLook: offered.lookId }, `This Canvas now wears ${name}.`)
                    }
                    pending={pending}
                    worn={wornSavedLook === String(offered.lookId)}
                  />
                );
              })}
            </ul>
          </div>
        )}
        {client.changeLibrary === undefined ? null : (
          <div className="canvas-design-system-panel__library-actions">
            {wornScheme === undefined || props.current === undefined ? null : (
              <>
                <OctantButton
                  disabled={pending}
                  onClick={() =>
                    void changeLibrary(
                      { kind: "save-look", canvasId },
                      `${props.current?.name ?? "This look"} is in your looks now.`,
                    )
                  }
                  type="button"
                  variant="outline"
                >
                  Save this look
                </OctantButton>
                <OctantButton
                  disabled={pending}
                  onClick={() => {
                    if (props.current !== undefined) saveFile(props.current);
                  }}
                  type="button"
                  variant="ghost"
                >
                  Save as a look file
                </OctantButton>
              </>
            )}
            <OctantButton
              disabled={pending}
              onClick={() => fileInput.current?.click()}
              type="button"
              variant="ghost"
            >
              Import a look file…
            </OctantButton>
            {props.onGenerate === undefined ? null : (
              <OctantButton
                disabled={pending}
                onClick={props.onGenerate}
                type="button"
                variant="ghost"
              >
                New look…
              </OctantButton>
            )}
            <input
              accept="application/json,.json"
              aria-label="Look file to import"
              className="canvas-design-system-panel__file"
              hidden
              onChange={(event) => void importLookFile(event)}
              ref={fileInput}
              type="file"
            />
          </div>
        )}
        {hasProject ? (
          <div className="canvas-design-system-panel__part">
            <h3 className="oct-section-label">Design systems</h3>
            {listed.status === "loading" ? (
              <p className="canvas-design-system-panel__note">
                Reading the Project's design systems…
              </p>
            ) : null}
            {listed.status === "failed" ? (
              <OctantAlert tone="warning">
                The Project's design systems could not be read.
              </OctantAlert>
            ) : null}
            {listed.status === "ready" && systems.length === 0 ? (
              <p className="canvas-design-system-panel__note">
                This Project has no DESIGN.md. Create one from the Project's Design system row.
              </p>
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
          </div>
        ) : null}
      </div>
      {message === undefined ? null : (
        <p className="canvas-design-system-panel__status" role="status">
          {message}
        </p>
      )}
      {reset === undefined && props.onClose === undefined ? null : (
        <OctantDialogFooter {...(reset === undefined ? {} : { leading: reset })}>
          {props.onClose === undefined ? null : (
            <OctantButton onClick={props.onClose} type="button" variant="solid">
              Done
            </OctantButton>
          )}
        </OctantDialogFooter>
      )}
    </section>
  );
}

/**
 * One look kept on this host, the person's or a skill's: its name and
 * scheme, Wear with its own colours as the swatch, File, and Remove for the
 * person's own.
 */
function LibraryLookRow(props: {
  readonly designSystem: Pick<CanvasDesignSystem, "name" | "brand">;
  /** Where it came from, after its scheme; undefined for the person's own. */
  readonly detail: string | undefined;
  readonly worn: boolean;
  readonly pending: boolean;
  readonly onWear: () => void;
  readonly onFile: () => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const { brand, name } = props.designSystem;
  const scheme = canvasBrandScheme(brand) ?? "light";
  const schemeName = scheme === "dark" ? "Dark" : "Light";
  return (
    <li className="canvas-look-list__item">
      <span className="canvas-look-list__name">{name}</span>
      <span className="canvas-look-list__character">
        {props.detail === undefined ? schemeName : `${schemeName}, ${props.detail}`}
      </span>
      <span className="canvas-look-list__schemes">
        <OctantButton
          aria-label={`${name}, ${scheme}`}
          aria-pressed={props.worn}
          disabled={props.pending}
          onClick={props.onWear}
          type="button"
          variant={props.worn ? "secondary" : "ghost"}
        >
          <span
            aria-hidden="true"
            className="canvas-look-swatch"
            style={{ background: brand["color-background"] }}
          >
            {["color-primary", "color-chart-2", "color-chart-3"].map((token) => (
              <span
                className="canvas-look-swatch__chip"
                key={token}
                style={{ background: brand[token] }}
              />
            ))}
          </span>
          Wear
        </OctantButton>
        <OctantButton
          aria-label={`Save ${name} as a look file`}
          disabled={props.pending}
          onClick={props.onFile}
          type="button"
          variant="ghost"
        >
          File
        </OctantButton>
        {props.onRemove === undefined ? null : (
          <OctantButton
            aria-label={`Remove ${name} from your looks`}
            disabled={props.pending}
            onClick={props.onRemove}
            type="button"
            variant="ghost"
          >
            Remove
          </OctantButton>
        )}
      </span>
    </li>
  );
}
