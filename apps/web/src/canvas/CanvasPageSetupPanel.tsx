import "../styles/canvas-forms.css";
import {
  CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH,
  type CanvasDocumentSetup,
  type CanvasPageMargins,
  type CanvasPageSetup,
  type CanvasPageSize,
} from "@octant/contracts/canvas";
import { useId, useState, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

/** The dialog that holds the panel names itself by its title and its sentence. */
export const CANVAS_PAGE_SETUP_TITLE_ID = "canvas-page-setup-title";
export const CANVAS_PAGE_SETUP_DESCRIPTION_ID = "canvas-page-setup-description";

/** What the form holds: every choice spelled out, so nothing reads as unset. */
export interface CanvasPageSetupForm {
  readonly size: CanvasPageSize;
  readonly margins: CanvasPageMargins;
  readonly cover: boolean;
  readonly header: string;
  readonly footer: string;
  readonly pageNumbers: boolean;
}

const SIZES: ReadonlyArray<{ readonly id: CanvasPageSize; readonly label: string }> = [
  { id: "a4", label: "A4" },
  { id: "letter", label: "Letter" },
];

const MARGINS: ReadonlyArray<{ readonly id: CanvasPageMargins; readonly label: string }> = [
  { id: "narrow", label: "Narrow" },
  { id: "normal", label: "Normal" },
  { id: "wide", label: "Wide" },
];

/** The form a page setup opens on; a document without one starts at A4 with normal margins. */
export function canvasPageSetupForm(page: CanvasPageSetup | undefined): CanvasPageSetupForm {
  return {
    size: page?.size ?? "a4",
    margins: page?.margins ?? "normal",
    cover: page?.cover === true,
    header: page?.header ?? "",
    footer: page?.footer ?? "",
    pageNumbers: page?.pageNumbers === true,
  };
}

/**
 * The page setup the form describes, written as the contract keeps it: normal
 * margins, an unticked box, and blank running text are left out rather than
 * stored, so a setup reads the same however it was made.
 */
export function canvasPageSetupFromForm(form: CanvasPageSetupForm): CanvasPageSetup {
  const header = form.header.trim().slice(0, CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH);
  const footer = form.footer.trim().slice(0, CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH);
  return {
    size: form.size,
    ...(form.margins === "normal" ? {} : { margins: form.margins }),
    ...(form.cover ? { cover: true as const } : {}),
    ...(header.length === 0 ? {} : { header }),
    ...(footer.length === 0 ? {} : { footer }),
    ...(form.pageNumbers ? { pageNumbers: true as const } : {}),
  };
}

/**
 * The document setup with this page setup in it, or with none. The header
 * fields the agent wrote stay as they are; a setup left with nothing in it is
 * taken away, as `document: {}` takes it away for the agent.
 */
export function canvasDocumentWithPage(
  document: CanvasDocumentSetup | undefined,
  page: CanvasPageSetup | undefined,
): CanvasDocumentSetup | undefined {
  const { page: _previous, ...rest } = document ?? {};
  const next: CanvasDocumentSetup = page === undefined ? rest : { ...rest, page };
  return Object.keys(next).length === 0 ? undefined : next;
}

export interface CanvasPageSetupPanelProps {
  readonly page: CanvasPageSetup | undefined;
  readonly onApply: (page: CanvasPageSetup | undefined) => void;
  readonly onClose: () => void;
  /**
   * Holds the paper the page is set to, so the dialog opens on the choice
   * that is made, as a group of radio buttons does, never on one that is not.
   */
  readonly chosenPaperRef?: RefObject<HTMLButtonElement | null>;
}

/**
 * How a Canvas prints and saves as PDF: the paper, its margins, a cover page
 * drawn from the document header, and a running header and footer with page
 * numbers. It is a change to the document like any edit, so it saves as a
 * version and undoes with the rest.
 */
export function CanvasPageSetupPanel(props: CanvasPageSetupPanelProps) {
  const fieldId = useId();
  const [form, setForm] = useState<CanvasPageSetupForm>(() => canvasPageSetupForm(props.page));
  const set = <Key extends keyof CanvasPageSetupForm>(
    key: Key,
    value: CanvasPageSetupForm[Key],
  ): void => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      aria-label="Page setup"
      className="canvas-revise-form canvas-page-setup"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        props.onApply(canvasPageSetupFromForm(form));
        props.onClose();
      }}
    >
      <OctantDialogHeader
        description="How this artifact prints and saves as PDF. Word uses the same paper, margins, header, and footer."
        descriptionId={CANVAS_PAGE_SETUP_DESCRIPTION_ID}
        title="Page setup"
        titleId={CANVAS_PAGE_SETUP_TITLE_ID}
      />
      <span className="canvas-create__label" id={`${fieldId}-size`}>
        Paper
      </span>
      <OctantToggleGroup<CanvasPageSize>
        aria-labelledby={`${fieldId}-size`}
        className="canvas-page-setup__choices"
        onValueChange={(value) => {
          const chosen = value[0];
          if (chosen !== undefined) set("size", chosen);
        }}
        value={[form.size]}
      >
        {SIZES.map((option) => (
          <OctantToggleGroupItem
            key={option.id}
            ref={option.id === form.size ? props.chosenPaperRef : undefined}
            value={option.id}
          >
            {option.label}
          </OctantToggleGroupItem>
        ))}
      </OctantToggleGroup>
      <span className="canvas-create__label" id={`${fieldId}-margins`}>
        Margins
      </span>
      <OctantToggleGroup<CanvasPageMargins>
        aria-labelledby={`${fieldId}-margins`}
        className="canvas-page-setup__choices"
        onValueChange={(value) => {
          const chosen = value[0];
          if (chosen !== undefined) set("margins", chosen);
        }}
        value={[form.margins]}
      >
        {MARGINS.map((option) => (
          <OctantToggleGroupItem key={option.id} value={option.id}>
            {option.label}
          </OctantToggleGroupItem>
        ))}
      </OctantToggleGroup>
      <label className="canvas-start-from__ask">
        <OctantCheckbox
          checked={form.cover}
          onChange={(event) => set("cover", event.target.checked)}
        />
        <span>Cover page with the title, subtitle, byline, and date</span>
      </label>
      <label className="canvas-create__label" htmlFor={`${fieldId}-header`}>
        Header
      </label>
      <OctantInput
        id={`${fieldId}-header`}
        maxLength={CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH}
        onChange={(event) => set("header", event.target.value)}
        placeholder="Optional"
        value={form.header}
      />
      <label className="canvas-create__label" htmlFor={`${fieldId}-footer`}>
        Footer
      </label>
      <OctantInput
        id={`${fieldId}-footer`}
        maxLength={CANVAS_MAX_PAGE_RUNNING_TEXT_LENGTH}
        onChange={(event) => set("footer", event.target.value)}
        placeholder="Optional"
        value={form.footer}
      />
      <label className="canvas-start-from__ask">
        <OctantCheckbox
          checked={form.pageNumbers}
          onChange={(event) => set("pageNumbers", event.target.checked)}
        />
        <span>Page numbers</span>
      </label>
      <OctantDialogFooter
        className="canvas-create__actions"
        {...(props.page === undefined
          ? {}
          : {
              leading: (
                <OctantButton
                  onClick={() => {
                    props.onApply(undefined);
                    props.onClose();
                  }}
                  type="button"
                  variant="ghost"
                >
                  Remove page setup
                </OctantButton>
              ),
            })}
      >
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton type="submit">Apply</OctantButton>
      </OctantDialogFooter>
    </form>
  );
}
