import type { CanvasSpreadsheetCurrencyCode } from "@octant/contracts/canvas";
import type { SpreadsheetCellFormatChoice } from "@octant/domain";
import { OctantButton } from "../../ui/base/OctantButton";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuSub,
  OctantMenuSubPopup,
  OctantMenuSubTrigger,
  OctantMenuTrigger,
} from "../../ui/base/OctantMenu";
import { ChevronDown, Ellipsis } from "../../ui/icons";

const FORMATS: ReadonlyArray<{
  readonly format: Exclude<SpreadsheetCellFormatChoice["format"], "currency">;
  readonly label: string;
}> = [
  { format: "number", label: "Number" },
  { format: "compact", label: "Compact" },
  { format: "percent", label: "Percentage" },
  { format: "bytes", label: "Bytes" },
  { format: "duration", label: "Duration" },
];

const CURRENCIES: ReadonlyArray<CanvasSpreadsheetCurrencyCode> = [
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CAD",
  "AUD",
  "CHF",
  "SEK",
  "NOK",
  "DKK",
];

/**
 * How the selected cells read: in a format of their own over their column's,
 * in the vocabulary a column uses, or back in their column's format. It
 * changes how a number reads, never what the cell holds.
 */
export function SpreadsheetFormatMenu(props: {
  readonly disabled?: boolean;
  readonly onChoose: (choice: SpreadsheetCellFormatChoice | undefined) => void;
}) {
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        disabled={props.disabled === true}
        render={<OctantButton size="sm" type="button" variant="ghost" />}
      >
        Format
        <ChevronDown aria-hidden="true" size={12} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="start">
          <OctantMenuPopup aria-label="Format the selected cells">
            <FormatItems onChoose={props.onChoose} />
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

function FormatItems(props: {
  readonly onChoose: (choice: SpreadsheetCellFormatChoice | undefined) => void;
}) {
  return (
    <>
      <OctantMenuItem onClick={() => props.onChoose(undefined)}>Column’s format</OctantMenuItem>
      <OctantMenuSeparator />
      {FORMATS.map((entry) => (
        <OctantMenuItem key={entry.format} onClick={() => props.onChoose({ format: entry.format })}>
          {entry.label}
        </OctantMenuItem>
      ))}
      <OctantMenuSub>
        <OctantMenuSubTrigger>Currency</OctantMenuSubTrigger>
        <OctantMenuSubPopup>
          {CURRENCIES.map((code) => (
            <OctantMenuItem
              key={code}
              onClick={() => props.onChoose({ format: "currency", currencyCode: code })}
            >
              {code}
            </OctantMenuItem>
          ))}
        </OctantMenuSubPopup>
      </OctantMenuSub>
    </>
  );
}

/**
 * What works on the selected cells, as one menu in a sheet too narrow for the
 * words: they took two rows of their own there, with Delete row alone on the last.
 */
export function SpreadsheetMoreMenu(props: {
  readonly empty: boolean;
  /** Absent where a chart cannot be placed after the sheet. */
  readonly onChart?: (() => void) | undefined;
  readonly canChart: boolean;
  readonly onSummarize: () => void;
  readonly onChoose: (choice: SpreadsheetCellFormatChoice | undefined) => void;
  readonly deleteLabel: string;
  readonly onDeleteRow: () => void;
}) {
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        aria-label="More sheet actions"
        render={<OctantButton size="icon-sm" type="button" variant="ghost" />}
      >
        <Ellipsis aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label="More sheet actions">
            {props.onChart === undefined ? null : (
              <OctantMenuItem disabled={!props.canChart} onClick={props.onChart}>
                Chart this
              </OctantMenuItem>
            )}
            <OctantMenuItem disabled={props.empty} onClick={props.onSummarize}>
              Summarize
            </OctantMenuItem>
            <OctantMenuSub>
              <OctantMenuSubTrigger disabled={props.empty}>Format</OctantMenuSubTrigger>
              <OctantMenuSubPopup>
                <FormatItems onChoose={props.onChoose} />
              </OctantMenuSubPopup>
            </OctantMenuSub>
            <OctantMenuSeparator />
            <OctantMenuItem disabled={props.empty} onClick={props.onDeleteRow}>
              {props.deleteLabel}
            </OctantMenuItem>
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
