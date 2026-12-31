import { Bell, Check, Plus, Settings, Trash2 } from "../ui/icons";
import { useRef, useState, type ReactNode } from "react";
import { IconButton } from "../shell/IconButton";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantEnterKey, OctantKbd } from "../ui/base/OctantKbd";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import {
  OctantCombobox,
  OctantComboboxInput,
  OctantComboboxInputGroup,
  OctantComboboxTrigger,
} from "../ui/base/OctantCombobox";
import { OctantInput } from "../ui/base/OctantInput";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSplitButton } from "../ui/base/OctantSplitButton";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantSeparator, OctantSeparatorWithLabel } from "../ui/base/OctantSeparator";
import { OctantSlider } from "../ui/base/OctantSlider";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { HOVER_PRESSED_NOTE, Section, Specimen, StateRow } from "./Specimen";

const BUTTON_VARIANTS = [
  "default",
  "solid",
  "ask",
  "destructive",
  "secondary",
  "ghost",
  "link",
  "chip",
] as const;
const BUTTON_SIZES = ["xs", "sm", "default", "lg"] as const;
const ICON_SIZES = ["icon-xs", "icon-sm", "icon"] as const;

function Buttons() {
  return (
    <>
      {BUTTON_VARIANTS.map((variant) => (
        <Specimen
          adapters={["OctantButton"]}
          key={variant}
          props={`variant="${variant}" size="${variant === "chip" ? "default (a chip sizes itself)" : "xs | sm | default | lg"}"`}
          wide
        >
          <div className="gallery-row">
            {BUTTON_SIZES.map((size) => (
              <OctantButton key={size} size={size} type="button" variant={variant}>
                {size}
              </OctantButton>
            ))}
            <OctantButton size="default" type="button" variant={variant}>
              <Plus aria-hidden="true" data-icon="inline-start" size={16} />
              With icon
            </OctantButton>
          </div>
        </Specimen>
      ))}
      <Specimen
        adapters={["OctantButton"]}
        props={`variant="secondary" size="icon-xs | icon-sm | icon"`}
        note="the recipe's own icon sizes; the shell icon button follows"
      >
        <div className="gallery-row">
          {ICON_SIZES.map((size) => (
            <OctantButton
              aria-label={size}
              key={size}
              size={size}
              type="button"
              variant="secondary"
            >
              <Bell aria-hidden="true" size={16} />
            </OctantButton>
          ))}
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantButton"]}
        props={`variant="bare"`}
        note="paints nothing; a feature stylesheet owns it"
      >
        <OctantButton type="button" variant="bare">
          Bare button
        </OctantButton>
      </Specimen>
      {(["default", "secondary", "ghost", "destructive"] as const).map((variant) => (
        <StateRow
          cells={[
            {
              state: "rest",
              children: (
                <OctantButton type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
            {
              state: "hover",
              note: HOVER_PRESSED_NOTE,
              children: (
                <OctantButton type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
            {
              state: "pressed",
              note: HOVER_PRESSED_NOTE,
              children: (
                <OctantButton type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
            {
              state: "focus-visible",
              children: (
                <OctantButton type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
            {
              state: "disabled",
              note: "disabled",
              children: (
                <OctantButton disabled type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
            {
              state: "invalid",
              note: 'aria-invalid="true"',
              children: (
                <OctantButton aria-invalid="true" type="button" variant={variant}>
                  Label
                </OctantButton>
              ),
            },
          ]}
          key={variant}
          title={`variant="${variant}"`}
          adapters={["OctantButton"]}
        />
      ))}
      <Specimen
        adapters={["OctantSplitButton"]}
        note="one height, one seam, only the outside corners rounded"
        props={`groupLabel onClick menu={{ items, onValueChange, triggerLabel, value }}`}
      >
        <OctantSplitButton
          groupLabel="Open checkout in an application"
          menu={{
            items: [
              { label: "VS Code", value: "vscode" },
              { label: "Finder", value: "finder" },
            ],
            onValueChange: () => undefined,
            triggerLabel: "Choose the application to open in",
            value: "vscode",
          }}
          onClick={() => undefined}
        >
          Open in VS Code
        </OctantSplitButton>
      </Specimen>
    </>
  );
}

function IconButtons() {
  return (
    <>
      <Specimen
        adapters={["OctantIconButton"]}
        props={`<IconButton icon={Settings} label="Settings" /> (shell/IconButton.tsx, 16px glyph, in a header or toolbar as well)`}
      >
        <div className="gallery-row">
          <IconButton icon={Settings} label="Settings" />
          <IconButton icon={Bell} label="Notifications" />
          <IconButton icon={Trash2} label="Delete" />
        </div>
      </Specimen>
      <StateRow
        cells={[
          { state: "rest", children: <IconButton icon={Settings} label="Settings" /> },
          {
            state: "hover",
            note: HOVER_PRESSED_NOTE,
            children: <IconButton icon={Settings} label="Settings" />,
          },
          {
            state: "pressed",
            note: 'aria-pressed="true"',
            children: <IconButton aria-pressed="true" icon={Settings} label="Settings" />,
          },
          { state: "focus-visible", children: <IconButton icon={Settings} label="Settings" /> },
          {
            state: "disabled",
            note: "disabled",
            children: <IconButton disabled icon={Settings} label="Settings" />,
          },
        ]}
        title="via IconButton (shell/IconButton.tsx)"
        adapters={["OctantIconButton"]}
      />
    </>
  );
}

const FIELD_STATES = (
  render: (props: { disabled?: true; "aria-invalid"?: "true"; readOnly?: true }) => ReactNode,
) =>
  [
    { state: "rest", children: render({}) },
    { state: "hover", note: HOVER_PRESSED_NOTE, children: render({}) },
    { state: "focus-visible", children: render({}) },
    { state: "disabled", note: "disabled", children: render({ disabled: true }) },
    { state: "invalid", note: 'aria-invalid="true"', children: render({ "aria-invalid": "true" }) },
    { state: "read only", note: "readOnly", children: render({ readOnly: true }) },
  ] as const;

const SELECT_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

function Fields() {
  const [stepper, setStepper] = useState(13);
  const [stepperAtMin, setStepperAtMin] = useState(10);
  const [slider, setSlider] = useState(40);
  return (
    <>
      <StateRow
        cells={FIELD_STATES((state) => (
          <OctantInput aria-label="Name" defaultValue="Octant" placeholder="Name" {...state} />
        ))}
        title="states"
        adapters={["OctantInput"]}
      />
      <Specimen
        adapters={["OctantInput"]}
        props={`placeholder="Search" (empty)`}
        note="empty with placeholder"
      >
        <OctantInput aria-label="Search" placeholder="Search" />
      </Specimen>
      <StateRow
        cells={FIELD_STATES((state) => (
          <OctantTextarea
            aria-label="Notes"
            defaultValue={"Two lines of text\nin a textarea"}
            {...state}
          />
        ))}
        title="states"
        adapters={["OctantTextarea"]}
      />
      <StateRow
        cells={[
          {
            state: "rest",
            children: (
              <OctantSelectField
                aria-label="Theme"
                defaultValue="system"
                options={SELECT_OPTIONS}
              />
            ),
          },
          {
            state: "hover",
            note: HOVER_PRESSED_NOTE,
            children: (
              <OctantSelectField
                aria-label="Theme"
                defaultValue="system"
                options={SELECT_OPTIONS}
              />
            ),
          },
          {
            state: "focus-visible",
            children: (
              <OctantSelectField
                aria-label="Theme"
                defaultValue="system"
                options={SELECT_OPTIONS}
              />
            ),
          },
          {
            state: "disabled",
            note: "disabled",
            children: (
              <OctantSelectField
                aria-label="Theme"
                defaultValue="system"
                disabled
                options={SELECT_OPTIONS}
              />
            ),
          },
          {
            state: "placeholder",
            note: "value matches no option",
            children: (
              <OctantSelectField
                aria-label="Theme"
                placeholder="Choose a theme"
                value="none"
                options={SELECT_OPTIONS}
              />
            ),
          },
        ]}
        title={`OctantSelectField (the open popup is under Menu and popups)`}
      />
      <StateRow
        cells={[
          {
            state: "rest",
            children: (
              <OctantCombobox items={["Geist", "Menlo", "Monaco"]} defaultValue="Geist">
                <OctantComboboxInputGroup className="gallery-field-width">
                  <OctantComboboxInput aria-label="Font" placeholder="Search fonts" />
                  <OctantComboboxTrigger aria-label="Open fonts">
                    <Check aria-hidden="true" />
                  </OctantComboboxTrigger>
                </OctantComboboxInputGroup>
              </OctantCombobox>
            ),
          },
          {
            state: "disabled",
            note: "disabled",
            children: (
              <OctantCombobox disabled items={["Geist", "Menlo"]} defaultValue="Geist">
                <OctantComboboxInputGroup className="gallery-field-width">
                  <OctantComboboxInput aria-label="Font, disabled" placeholder="Search fonts" />
                  <OctantComboboxTrigger aria-label="Open fonts, disabled">
                    <Check aria-hidden="true" />
                  </OctantComboboxTrigger>
                </OctantComboboxInputGroup>
              </OctantCombobox>
            ),
          },
        ]}
        title="OctantCombobox with its input group, input and trigger"
      />
      <Specimen adapters={["OctantNumberStepper"]} props={`min={8} max={24} step={1} suffix="px"`}>
        <OctantNumberStepper
          label="Interface size"
          max={24}
          min={8}
          onChange={setStepper}
          suffix="px"
          value={stepper}
        />
      </Specimen>
      <Specimen
        adapters={["OctantNumberStepper"]}
        props={`value === min`}
        note="the decrease button is disabled"
      >
        <OctantNumberStepper
          label="Floor"
          max={24}
          min={10}
          onChange={setStepperAtMin}
          value={stepperAtMin}
        />
      </Specimen>
      <Specimen
        adapters={["OctantNumberFieldBox"]}
        props={`field suffix="px"`}
        note="a Settings row's number: the unit inside the box, no buttons"
      >
        <OctantNumberStepper
          field
          label="Reading width"
          max={24}
          min={8}
          onChange={setStepper}
          suffix="px"
          value={stepper}
        />
      </Specimen>
      <StateRow
        cells={[
          { state: "unchecked", children: <OctantCheckbox aria-label="Unchecked" /> },
          {
            state: "checked",
            note: "defaultChecked",
            children: <OctantCheckbox aria-label="Checked" defaultChecked />,
          },
          {
            state: "mixed",
            note: "indeterminate: some but not all; pressing it asks for the rest",
            children: (
              <OctantCheckbox
                aria-label="Mixed"
                checked={false}
                indeterminate
                onChange={() => undefined}
              />
            ),
          },
          {
            state: "hover",
            note: HOVER_PRESSED_NOTE,
            children: <OctantCheckbox aria-label="Hover" />,
          },
          { state: "focus-visible", children: <OctantCheckbox aria-label="Focus" /> },
          {
            state: "disabled",
            note: "disabled",
            children: <OctantCheckbox aria-label="Disabled" disabled />,
          },
          {
            state: "invalid",
            note: 'aria-invalid="true"',
            children: <OctantCheckbox aria-invalid="true" aria-label="Invalid" />,
          },
        ]}
        title="states"
        adapters={["OctantCheckbox"]}
      />
      <StateRow
        cells={[
          {
            state: "off",
            children: (
              <OctantSwitch checked={false} label="Off" onCheckedChange={() => undefined} />
            ),
          },
          {
            state: "on",
            children: <OctantSwitch checked label="On" onCheckedChange={() => undefined} />,
          },
          {
            state: "hover",
            note: HOVER_PRESSED_NOTE,
            children: (
              <OctantSwitch checked={false} label="Hover" onCheckedChange={() => undefined} />
            ),
          },
          {
            state: "focus-visible",
            children: <OctantSwitch checked label="Focus" onCheckedChange={() => undefined} />,
          },
          {
            state: "disabled",
            note: "disabled",
            children: (
              <OctantSwitch
                checked={false}
                disabled
                label="Disabled"
                onCheckedChange={() => undefined}
              />
            ),
          },
          {
            state: "disabled on",
            note: "disabled, with disabledReason",
            children: (
              <OctantSwitch
                checked
                disabled
                disabledReason="Managed by policy"
                label="Disabled on"
                onCheckedChange={() => undefined}
              />
            ),
          },
        ]}
        title="states"
        adapters={["OctantSwitch"]}
      />
      <StateRow
        cells={[
          {
            state: "rest",
            children: (
              <OctantSlider
                aria-label="Opacity"
                className="gallery-field-width"
                max={100}
                min={0}
                onChange={(event) => setSlider(Number(event.currentTarget.value))}
                value={slider}
              />
            ),
          },
          {
            state: "focus-visible",
            children: (
              <OctantSlider
                aria-label="Opacity focus"
                className="gallery-field-width"
                defaultValue={60}
                max={100}
                min={0}
              />
            ),
          },
          {
            state: "disabled",
            note: "disabled",
            children: (
              <OctantSlider
                aria-label="Opacity disabled"
                className="gallery-field-width"
                defaultValue={30}
                disabled
                max={100}
                min={0}
              />
            ),
          },
        ]}
        title="states"
        adapters={["OctantSlider"]}
      />
    </>
  );
}

function Labels() {
  const [view, setView] = useState<ReadonlyArray<string>>(["list"]);
  return (
    <>
      <Specimen
        adapters={["OctantSpinner"]}
        props={`size={16}; label names the wait when no word beside it does`}
        note="the one spinner; it turns slowly under reduced motion"
      >
        <div className="gallery-row">
          <OctantSpinner />
          <span className="oct-row-detail">
            <OctantSpinner size={16} /> Loading issues
          </span>
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantStatusDot"]}
        props={`tone="neutral | active | progress | success | warning | danger | accent"; small; live`}
        note="a state's dot, always beside the word that says the state"
        wide
      >
        <div className="gallery-row">
          {(
            ["neutral", "active", "progress", "success", "warning", "danger", "accent"] as const
          ).map((tone) => (
            <span className="oct-row-detail" key={tone}>
              <OctantStatusDot tone={tone} /> {tone}
            </span>
          ))}
          <span className="oct-row-detail">
            <OctantStatusDot small tone="success" /> small
          </span>
          <span className="oct-row-detail">
            <OctantStatusDot live tone="active" /> live
          </span>
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantKbd", "OctantEnterKey"]}
        props={`form="cap | bare"; decorative hides it where the control already says the chord`}
        note="a chord: a boxed cap in a sentence or a field, a bare hint at the end of a row"
      >
        <div className="gallery-row">
          <span className="oct-row-detail">
            Search <OctantKbd>⌘K</OctantKbd>
          </span>
          <span className="oct-row-detail">
            New thread <OctantKbd form="bare">⌘N</OctantKbd>
          </span>
          <span className="oct-row-detail">
            Open <OctantEnterKey />
          </span>
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantBadge"]}
        props={`variant="default | secondary | destructive | outline | dashed | success"`}
        wide
      >
        <div className="gallery-row">
          {(["default", "secondary", "destructive", "outline", "dashed", "success"] as const).map(
            (variant) => (
              <OctantBadge key={variant} variant={variant}>
                {variant}
              </OctantBadge>
            ),
          )}
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantStatusChip"]}
        props={`tone="held | progress | positive | negative | neutral"; glyph`}
        note="the one status chip; only positive and negative ink the word"
        wide
      >
        <div className="gallery-row">
          <OctantStatusChip glyph="check" tone="positive">
            Passed
          </OctantStatusChip>
          <OctantStatusChip glyph="cross" tone="negative">
            Failing
          </OctantStatusChip>
          <OctantStatusChip glyph="spinner" tone="progress">
            Running
          </OctantStatusChip>
          <OctantStatusChip tone="held">Needs you</OctantStatusChip>
          <OctantStatusChip tone="neutral">Draft</OctantStatusChip>
        </div>
      </Specimen>
      <Specimen
        adapters={["OctantBadge"]}
        props={`aria-invalid="true"`}
        note="the invalid state the recipe reads"
      >
        <OctantBadge aria-invalid="true">Invalid</OctantBadge>
      </Specimen>
      <Specimen
        adapters={["OctantButton"]}
        props={`variant="chip"`}
        note="the suggestion chip is a button; the badge is a label"
        wide
      >
        <div className="gallery-row">
          <OctantButton type="button" variant="chip">
            Suggest a fix
          </OctantButton>
          <OctantButton type="button" variant="chip">
            Explain this file
          </OctantButton>
          <OctantButton disabled type="button" variant="chip">
            Disabled chip
          </OctantButton>
        </div>
      </Specimen>
      <Specimen adapters={["OctantCollapsible"]} props={`summary="Commit message" open?`} wide>
        <OctantCollapsible summary="Commit message">
          <p>Body text shows here once open.</p>
        </OctantCollapsible>
      </Specimen>
      <Specimen adapters={["OctantSeparator"]} props={`orientation="horizontal" | "vertical"`} wide>
        <div className="gallery-row">
          <span className="oct-row-label">Left</span>
          <OctantSeparator orientation="vertical" />
          <span className="oct-row-label">Right</span>
        </div>
        <OctantSeparator orientation="horizontal" />
      </Specimen>
      <Specimen
        adapters={["OctantSeparatorWithLabel"]}
        props={`<OctantSeparatorWithLabel>Today</OctantSeparatorWithLabel>`}
        wide
      >
        <OctantSeparatorWithLabel>Today</OctantSeparatorWithLabel>
      </Specimen>
      <Specimen
        adapters={["OctantTabs", "OctantTabsList", "OctantTabsTab", "OctantTabsPanel"]}
        props={`defaultValue="overview"; one tab disabled`}
        wide
      >
        <OctantTabs defaultValue="overview">
          <OctantTabsList aria-label="Sections">
            <OctantTabsTab value="overview">Overview</OctantTabsTab>
            <OctantTabsTab value="activity">Activity</OctantTabsTab>
            <OctantTabsTab disabled value="archive">
              Archive
            </OctantTabsTab>
          </OctantTabsList>
          <OctantTabsPanel value="overview">
            <span className="oct-row-detail">The selected tab's panel.</span>
          </OctantTabsPanel>
          <OctantTabsPanel value="activity">
            <span className="oct-row-detail">Activity panel.</span>
          </OctantTabsPanel>
        </OctantTabs>
      </Specimen>
      <Specimen
        adapters={["OctantToggleGroup", "OctantToggleGroupItem"]}
        props={`value={["list"]}; one item disabled`}
      >
        <OctantToggleGroup<string> aria-label="View" onValueChange={setView} value={view}>
          <OctantToggleGroupItem value="list">List</OctantToggleGroupItem>
          <OctantToggleGroupItem value="board">Board</OctantToggleGroupItem>
          <OctantToggleGroupItem disabled value="graph">
            Graph
          </OctantToggleGroupItem>
        </OctantToggleGroup>
      </Specimen>
      <Specimen
        adapters={["OctantRadioGroup", "OctantRadioGroupItem"]}
        props={`appearance="segmented"; value="light"; one item disabled`}
      >
        <OctantRadioGroup appearance="segmented" aria-label="Theme" defaultValue="light">
          <OctantRadioGroupItem appearance="segmented" value="system">
            System
          </OctantRadioGroupItem>
          <OctantRadioGroupItem appearance="segmented" value="light">
            Light
          </OctantRadioGroupItem>
          <OctantRadioGroupItem appearance="segmented" disabled value="dark">
            Dark
          </OctantRadioGroupItem>
        </OctantRadioGroup>
      </Specimen>
      <Specimen
        adapters={["OctantListbox", "OctantListboxInput", "OctantListboxOption"]}
        props="searchable combobox input paired with a shared listbox"
      >
        <GalleryListboxSpecimen />
      </Specimen>
    </>
  );
}

const GALLERY_LISTBOX_CHOICES = [
  { id: "first", label: "First choice" },
  { id: "second", label: "Second choice" },
  { id: "third", label: "Third choice" },
] as const;

export function GalleryListboxSpecimen() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>("first");
  const visible = GALLERY_LISTBOX_CHOICES.filter((choice) =>
    choice.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const controller = useOctantListbox({
    allowHomeEnd: false,
    count: visible.length,
    onActivate: (index) => {
      const choice = visible[index];
      if (choice !== undefined) setSelectedId(choice.id);
    },
    onDismiss: () => setQuery(""),
  });
  const activeChoice = controller.activeIndex >= 0 ? visible[controller.activeIndex] : undefined;
  const activeOptionId =
    activeChoice === undefined ? undefined : `gallery-listbox-sample-${activeChoice.id}`;

  return (
    <div className="gallery-field-width">
      <OctantListboxInput
        activeDescendantId={activeOptionId}
        aria-label="Filter choices"
        controlsId="gallery-listbox-sample"
        expanded={visible.length > 0}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          controller.setActiveIndex(0);
        }}
        onKeyDown={(event) => {
          controller.handleKeyDown(event);
        }}
        placeholder="Filter choices"
        ref={inputRef}
        value={query}
      />
      <OctantListbox
        aria-label="Choices"
        id="gallery-listbox-sample"
        onKeyDown={(event) => {
          controller.handleKeyDown(event);
        }}
      >
        {visible.map((choice, index) => (
          <OctantListboxOption
            active={index === controller.activeIndex}
            id={`gallery-listbox-sample-${choice.id}`}
            key={choice.id}
            onClick={() => {
              setSelectedId(choice.id);
              controller.setActiveIndex(index);
              inputRef.current?.focus();
            }}
            selected={selectedId === choice.id}
            size="sm"
            variant={index === controller.activeIndex ? "secondary" : "ghost"}
          >
            {choice.label}
          </OctantListboxOption>
        ))}
      </OctantListbox>
    </div>
  );
}

export function ControlSections() {
  return (
    <>
      <Section
        caption="OctantButton in every variant and size, then across its states."
        id="buttons"
        title="Buttons"
      >
        <Buttons />
      </Section>
      <Section
        caption="The shell's icon button, which every window and tile bar uses."
        id="icon-buttons"
        title="Icon button"
      >
        <IconButtons />
      </Section>
      <Section
        caption="Fields and toggles across rest, focus, disabled and invalid; hover and pressed have no prop, so they are shown at rest."
        id="fields"
        title="Fields and toggles"
      >
        <Fields />
      </Section>
      <Section
        caption="Badges, chips, separators, tabs and the segmented control."
        id="labels"
        title="Labels, tabs and segments"
      >
        <Labels />
      </Section>
    </>
  );
}
