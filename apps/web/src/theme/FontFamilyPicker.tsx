import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { GEIST_UI_FAMILY, SYSTEM_UI_FAMILY, savedUiFamily } from "@octant/theme";
import { Check, ChevronDown } from "../ui/icons";
import {
  OctantCombobox,
  OctantComboboxEmpty,
  OctantComboboxInput,
  OctantComboboxInputGroup,
  OctantComboboxItem,
  OctantComboboxItemIndicator,
  OctantComboboxList,
  OctantComboboxPopup,
  OctantComboboxPortal,
  OctantComboboxPositioner,
  OctantComboboxTrigger,
} from "../ui/base/OctantCombobox";

export interface FontFamilyPickerProps {
  readonly label: string;
  readonly onChange: (family: string) => void;
  readonly surface: "ui" | "editor" | "terminal";
  readonly value: string;
}

interface FontOption {
  readonly family: string;
  readonly label: string;
}

// The default entries name the face they bundle. They used to read "Octant
// interface" and "Octant monospace", which looked like a separate house face
// was still the default after Geist replaced it, and a second "Geist" entry
// named a family Octant does not bundle, so choosing it fell back to the
// system face.
const UI_FONTS: ReadonlyArray<FontOption> = [
  { label: "System interface", family: SYSTEM_UI_FAMILY },
  { label: "Geist", family: GEIST_UI_FAMILY },
  { label: "SF Pro", family: "'SF Pro Text', -apple-system, system-ui, sans-serif" },
  { label: "Inter", family: "Inter, system-ui, sans-serif" },
  { label: "Helvetica Neue", family: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  { label: "Segoe UI", family: "'Segoe UI', system-ui, sans-serif" },
  { label: "Roboto", family: "Roboto, system-ui, sans-serif" },
  { label: "Open Sans", family: "'Open Sans', system-ui, sans-serif" },
];

const MONO_FONTS: ReadonlyArray<FontOption> = [
  {
    label: "Geist Mono",
    family:
      "'Geist Mono Variable', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
  },
  { label: "JetBrains Mono", family: "'JetBrains Mono', ui-monospace, monospace" },
  { label: "SF Mono", family: "'SF Mono', ui-monospace, monospace" },
  { label: "Menlo", family: "Menlo, ui-monospace, monospace" },
  { label: "Monaco", family: "Monaco, ui-monospace, monospace" },
  { label: "Fira Code", family: "'Fira Code', ui-monospace, monospace" },
  { label: "Source Code Pro", family: "'Source Code Pro', ui-monospace, monospace" },
  { label: "Cascadia Code", family: "'Cascadia Code', ui-monospace, monospace" },
  { label: "IBM Plex Mono", family: "'IBM Plex Mono', ui-monospace, monospace" },
  { label: "Hack Nerd Font", family: "'Hack Nerd Font Mono', ui-monospace, monospace" },
  { label: "MesloLGS NF", family: "'MesloLGS NF', ui-monospace, monospace" },
];

// The terminal's own default is a list of faces that no single entry names, so
// it read as a "Custom stack" nobody had made.
const TERMINAL_FONTS: ReadonlyArray<FontOption> = [
  { label: "Default", family: DEFAULT_THEME_SETTINGS.typography.terminal.family },
  ...MONO_FONTS,
];

const SURFACE_FONTS = { ui: UI_FONTS, editor: MONO_FONTS, terminal: TERMINAL_FONTS } as const;

export function FontFamilyPicker(props: FontFamilyPickerProps) {
  const baseOptions = SURFACE_FONTS[props.surface];
  const value = props.surface === "ui" ? savedUiFamily(props.value) : props.value;
  const known = baseOptions.some((option) => option.family === value);
  const options = known
    ? baseOptions
    : // Short enough for the 150px field; the field cuts anything longer
      // with an ellipsis, never mid-letter.
      [{ label: "Custom stack", family: value }, ...baseOptions];
  const families = options.map((option) => option.family);
  const labelFor = (family: string) =>
    options.find((option) => option.family === family)?.label ?? "Custom font stack";

  return (
    <OctantCombobox
      itemToStringLabel={labelFor}
      itemToStringValue={(family) => family}
      items={families}
      onValueChange={(family) => {
        if (family !== null) props.onChange(family);
      }}
      value={value}
    >
      <OctantComboboxInputGroup className="settings-font-picker">
        <OctantComboboxInput
          aria-label={props.label}
          className="truncate"
          placeholder="Search fonts…"
          title={labelFor(value)}
        />
        <OctantComboboxTrigger aria-label={`Open ${props.label} options`}>
          {/* The one down chevron every select shows, so the font field reads as a select. */}
          <ChevronDown aria-hidden="true" size={12} />
        </OctantComboboxTrigger>
      </OctantComboboxInputGroup>
      <OctantComboboxPortal>
        <OctantComboboxPositioner
          className="settings-font-picker__positioner"
          align="end"
          sideOffset={4}
        >
          <OctantComboboxPopup>
            <OctantComboboxEmpty>No matching fonts</OctantComboboxEmpty>
            <OctantComboboxList>
              {(family: string) => (
                <OctantComboboxItem key={family} value={family} title={labelFor(family)}>
                  <span className="settings-font-picker__preview" style={{ fontFamily: family }}>
                    {labelFor(family)}
                  </span>
                  <span className="settings-font-picker__sample" style={{ fontFamily: family }}>
                    Aa 01
                  </span>
                  <OctantComboboxItemIndicator>
                    <Check aria-hidden="true" />
                  </OctantComboboxItemIndicator>
                </OctantComboboxItem>
              )}
            </OctantComboboxList>
          </OctantComboboxPopup>
        </OctantComboboxPositioner>
      </OctantComboboxPortal>
    </OctantCombobox>
  );
}
