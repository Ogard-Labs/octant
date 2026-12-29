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
import { ChevronDown } from "../../ui/icons";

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
            <OctantMenuItem onClick={() => props.onChoose(undefined)}>
              Column’s format
            </OctantMenuItem>
            <OctantMenuSeparator />
            {FORMATS.map((entry) => (
              <OctantMenuItem
                key={entry.format}
                onClick={() => props.onChoose({ format: entry.format })}
              >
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
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
