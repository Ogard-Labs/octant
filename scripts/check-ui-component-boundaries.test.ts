import { describe, expect, it } from "vitest";
import {
  DIALOG_HEADER_EXCEPTIONS,
  findConfirmAnswerViolations,
  findDialogHeaderViolations,
  findFormValidationOwnerViolations,
  findRawControlBoundaryViolations,
  findRawControlInventory,
  findRawInteractiveCollectionViolations,
  findRawLiveRegionViolations,
  findUiComponentBoundaryViolations,
  findWrongAdapterBoundaryViolations,
} from "./check-ui-component-boundaries";

describe("UI component boundary check", () => {
  it("requires production forms to declare app-owned validation", () => {
    expect(
      findFormValidationOwnerViolations({
        "apps/web/src/projects/ProjectForm.tsx":
          '<form className="project-form" onSubmit={submit}><OctantInput /></form>',
        "apps/web/src/projects/ProjectForm.test.tsx": "<form><input required /></form>",
        "apps/web/src/projects/ProjectCreateDialog.tsx":
          "<form noValidate onSubmit={submit}><OctantInput /></form>",
        "apps/web/src/composer/ThreadComposer.tsx":
          "/** The enclosing <form> owns submission. */\nexport const ThreadComposer = () => null;",
      }),
    ).toEqual([
      "apps/web/src/projects/ProjectForm.tsx:1 renders an app-owned form without noValidate.",
    ]);
  });

  it("keeps Base UI inside the owned UI layer", () => {
    expect(
      findUiComponentBoundaryViolations({
        "apps/web/src/projects/ProjectRow.tsx":
          'import { Menu } from "@base-ui/react/menu";\nexport const value = Menu;',
      }),
    ).toEqual([
      "apps/web/src/projects/ProjectRow.tsx imports @base-ui/react outside apps/web/src/ui.",
    ]);
  });

  it("keeps shadcn recipe imports behind product adapters", () => {
    expect(
      findUiComponentBoundaryViolations({
        "apps/web/src/shell/Toolbar.tsx":
          'import { Button } from "../ui/shadcn/button";\nexport const value = Button;',
      }),
    ).toEqual(["apps/web/src/shell/Toolbar.tsx imports ui/shadcn outside apps/web/src/ui/base."]);
  });

  it("accepts recipe and adapter implementation imports", () => {
    expect(
      findUiComponentBoundaryViolations({
        "apps/web/src/ui/shadcn/button.tsx":
          'import { Button } from "@base-ui/react/button";\nexport const value = Button;',
        "apps/web/src/ui/base/OctantButton.tsx":
          'import { Button } from "../shadcn/button";\nexport const value = Button;',
      }),
    ).toEqual([]);
  });

  it("reports ordinary raw controls in production feature files", () => {
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/agents/AgentPanel.tsx":
          'export function AgentPanel() { return <><button type="button">Run</button><input /></>; }',
      }),
    ).toEqual([
      "apps/web/src/agents/AgentPanel.tsx:1 renders raw <button>; import the corresponding Octant adapter.",
      "apps/web/src/agents/AgentPanel.tsx:1 renders raw <input>; import the corresponding Octant adapter.",
    ]);
  });

  it("keeps ui internals and native file inputs out of the ordinary inventory", () => {
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/ui/shadcn/input.tsx": "export const Input = () => <input />;",
        "apps/web/src/profile/ProfileEditor.tsx":
          'export const ProfileEditor = () => <input type="file" />;',
      }),
    ).toEqual([]);
    expect(
      findRawControlInventory({
        "apps/web/src/profile/ProfileEditor.tsx": '<input type="file" />',
      }),
    ).toEqual([
      {
        category: "native-file-input",
        file: "apps/web/src/profile/ProfileEditor.tsx",
        line: 1,
        tag: "input",
      },
    ]);

    const longHandler = "const value = event.currentTarget.files?.item(0);".repeat(20);
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/folder/FolderComposer.tsx": `<input onChange={(event) => { ${longHandler} }} type="file" />`,
      }),
    ).toEqual([]);
  });

  it("scopes an explicitly documented platform exception to the next control", () => {
    expect(
      findRawControlInventory({
        "apps/web/src/browser/BrowserWorkspace.tsx":
          "/* ui-boundary-exception: native-platform-control */\n<button />\n<input />",
      }),
    ).toEqual([
      {
        category: "native-platform-control",
        file: "apps/web/src/browser/BrowserWorkspace.tsx",
        line: 2,
        tag: "button",
      },
      {
        category: "ordinary",
        file: "apps/web/src/browser/BrowserWorkspace.tsx",
        line: 3,
        tag: "input",
      },
    ]);
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/browser/BrowserWorkspace.tsx":
          "/* ui-boundary-exception: native-platform-control */\n<button />\n<input />",
      }),
    ).toEqual([
      "apps/web/src/browser/BrowserWorkspace.tsx:3 renders raw <input>; import the corresponding Octant adapter.",
    ]);
  });

  it("accepts a raw control documented as a specialized editor surface", () => {
    const source =
      "{/* ui-boundary-exception: specialized-editor-surface */}\n" +
      '<button type="button" onPointerDown={handlePointerDown} />';
    expect(
      findRawControlInventory({
        "apps/web/src/apple/AppleSimulatorLiveFrame.tsx": source,
      }),
    ).toEqual([
      {
        category: "specialized-editor-surface",
        file: "apps/web/src/apple/AppleSimulatorLiveFrame.tsx",
        line: 2,
        tag: "button",
      },
    ]);
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/apple/AppleSimulatorLiveFrame.tsx": source,
      }),
    ).toEqual([]);
  });

  it("treats a native dialog as an ordinary control", () => {
    expect(
      findRawControlBoundaryViolations({
        "apps/web/src/projects/FolderPicker.tsx":
          'export function FolderPicker() { return <dialog aria-label="Add folder" />; }',
      }),
    ).toEqual([
      "apps/web/src/projects/FolderPicker.tsx:1 renders raw <dialog>; import the corresponding Octant adapter.",
    ]);
  });

  it("rejects checkbox and radio types on the text-input adapter", () => {
    expect(
      findWrongAdapterBoundaryViolations({
        "apps/web/src/checkout/CheckoutBoard.tsx":
          'export function Board() { return <OctantInput type="checkbox" />;\nreturn <OctantInput type="radio" />; }',
      }),
    ).toEqual([
      'apps/web/src/checkout/CheckoutBoard.tsx:1 uses OctantInput type="checkbox"; import OctantCheckbox or OctantToggleGroup.',
      'apps/web/src/checkout/CheckoutBoard.tsx:2 uses OctantInput type="radio"; import OctantCheckbox or OctantToggleGroup.',
    ]);
    expect(
      findWrongAdapterBoundaryViolations({
        "apps/web/src/checkout/CheckoutBoard.tsx":
          'export function Board() { return <OctantCheckbox type="checkbox" />;\nreturn <OctantInput type="search" />; }',
      }),
    ).toEqual([]);
  });

  it("rejects a JSX-string checkbox or radio type on OctantInput", () => {
    expect(
      findWrongAdapterBoundaryViolations({
        "apps/web/src/checkout/CheckoutBoard.tsx":
          "export function Board() { return <OctantInput type={\"checkbox\"} />;\nreturn <OctantInput type={'radio'} />; }",
      }),
    ).toEqual([
      'apps/web/src/checkout/CheckoutBoard.tsx:1 uses OctantInput type="checkbox"; import OctantCheckbox or OctantToggleGroup.',
      'apps/web/src/checkout/CheckoutBoard.tsx:2 uses OctantInput type="radio"; import OctantCheckbox or OctantToggleGroup.',
    ]);
  });

  it("does not attribute a later checkbox type to OctantInput", () => {
    expect(
      findWrongAdapterBoundaryViolations({
        "apps/web/src/checkout/CheckoutBoard.tsx":
          'export function Board() { return <OctantInput type="search" />;\nreturn <OctantCheckbox type="checkbox" />; }',
      }),
    ).toEqual([]);
  });

  it("rejects a raw alert outside the shared recipes", () => {
    expect(
      findRawLiveRegionViolations({
        "apps/web/src/shell/DockModuleBoundary.tsx":
          'export function Boundary() { return <p role="alert">Unavailable.</p>; }',
      }),
    ).toEqual([
      'apps/web/src/shell/DockModuleBoundary.tsx:1 renders raw role="alert" on <p>; use OctantAlert, OctantToast, OctantDialog, or OctantConfirmDialog, or record an exception.',
    ]);
  });

  it("accepts a recorded field-error exception and recipe owners", () => {
    const fieldError = [
      "export function Picker() {",
      "  return (",
      "    /* ui-boundary-exception: inline-field-error */",
      '    <p id="path-error" role="alert">Choose a folder.</p>',
      "  );",
      "}",
    ].join("\n");
    const panel = [
      "export function Picker() {",
      "  return (",
      "    /* ui-boundary-exception: non-modal-panel */",
      '    <OctantCard role="dialog" />',
      "  );",
      "}",
    ].join("\n");
    const wrappedFieldError = [
      "export function Picker() {",
      "  return (",
      "    <div>",
      "      {/* ui-boundary-exception: inline-field-error */}",
      '      <p id="path-error" role="alert">Choose a folder.</p>',
      "    </div>",
      "  );",
      "}",
    ].join("\n");
    expect(
      findRawLiveRegionViolations({
        "apps/web/src/projects/FolderPicker.tsx": fieldError,
        "apps/web/src/projects/ProjectPicker.tsx": wrappedFieldError,
        "apps/web/src/ui/base/OctantToast.tsx":
          'export function Toast() { return <div role={tone === "danger" ? "alert" : "status"} />; }',
        "apps/web/src/ui/base/OctantEmpty.tsx":
          'export function StateEmpty() { return <Empty role="alert" />; }',
        "apps/web/src/App.tsx":
          "if (document.querySelector(\"[role='dialog'], [role='menu']\") !== null) return;",
      }),
    ).toEqual([]);
    expect(
      findRawLiveRegionViolations({
        "apps/web/src/zen/ZenThreadPicker.tsx": panel,
      }),
    ).toEqual([]);
  });

  it("rejects a raw dialog that is not a recorded exception", () => {
    expect(
      findRawLiveRegionViolations({
        "apps/web/src/zen/ZenThreadPicker.tsx":
          'export function Picker() { return <OctantCard role="dialog" />; }',
      }),
    ).toEqual([
      'apps/web/src/zen/ZenThreadPicker.tsx:1 renders raw role="dialog" on <OctantCard>; use OctantAlert, OctantToast, OctantDialog, or OctantConfirmDialog, or record an exception.',
    ]);
  });

  it("rejects raw radiogroup, listbox, combobox, and option roles outside apps/web/src/ui", () => {
    expect(
      findRawInteractiveCollectionViolations({
        "apps/web/src/palette/CustomPicker.tsx": [
          "export function CustomPicker() {",
          '  return <div role="radiogroup"><input role="combobox" /><ul role="listbox"><li role="option" /></ul></div>;',
          "}",
        ].join("\n"),
        "apps/web/src/composer/SlashMenu.ts": [
          "export function menu() {",
          '  return createElement("ul", { role: "listbox" }, createElement("button", { "role": "option" }));',
          "}",
        ].join("\n"),
        "apps/web/src/ui/base/OctantListbox.tsx":
          '<div role="listbox"><button role="option" /></div>',
        "apps/web/src/composer/ThreadInfo.tsx":
          'const ROW_POPUP = \'[role="dialog"], [role="listbox"]\';',
        "apps/web/src/credentials/Card.tsx": [
          "export function Card() {",
          "  const onClick = (e: MouseEvent<HTMLFormElement>) => e.target.closest(\"[role='combobox'], [role='option']\");",
          "  return <p>Octant's card</p>;",
          "}",
        ].join("\n"),
      }),
    ).toEqual([
      'apps/web/src/composer/SlashMenu.ts:2 passes raw role: "listbox"; use OctantListbox, OctantListboxOption, OctantListboxInput, or OctantCombobox.',
      'apps/web/src/composer/SlashMenu.ts:2 passes raw role: "option"; use OctantListbox, OctantListboxOption, OctantListboxInput, or OctantCombobox.',
      'apps/web/src/palette/CustomPicker.tsx:2 renders raw role="radiogroup" on <div>; use OctantRadioGroup.',
      'apps/web/src/palette/CustomPicker.tsx:2 renders raw role="combobox" on <input>; use OctantListbox, OctantListboxOption, OctantListboxInput, or OctantCombobox.',
      'apps/web/src/palette/CustomPicker.tsx:2 renders raw role="listbox" on <ul>; use OctantListbox, OctantListboxOption, OctantListboxInput, or OctantCombobox.',
      'apps/web/src/palette/CustomPicker.tsx:2 renders raw role="option" on <li>; use OctantListbox, OctantListboxOption, OctantListboxInput, or OctantCombobox.',
    ]);
  });

  it("gives a dialog with a title the shared header, or a recorded reason", () => {
    const bare = '<OctantDialog label="Report" open onClose={close}><h2>Report</h2></OctantDialog>';
    const headed =
      '<OctantDialog label="Report" open onClose={close}><OctantDialogHeader title="Report" titleId={id} /></OctantDialog>';
    expect(
      findDialogHeaderViolations(
        {
          "apps/web/src/report/ReportDialog.tsx": bare,
          "apps/web/src/report/HeadedDialog.tsx": headed,
          "apps/web/src/report/ReportDialog.test.tsx": bare,
          "apps/web/src/ui/base/OctantConfirmDialog.tsx": bare,
          "apps/web/src/report/Presence.tsx":
            "<OctantDialogPresence>{open ? <ReportDialog /> : null}</OctantDialogPresence>",
        },
        {},
      ),
    ).toEqual([
      "apps/web/src/report/ReportDialog.tsx draws 1 dialog(s) without OctantDialogHeader, 0 recorded; give a dialog with a title the shared header, or record why it has none.",
    ]);
  });

  it("keeps the header record to the dialogs that still need it", () => {
    const player = "apps/web/src/canvas/Player.tsx";
    const bare = '<OctantDialog label="Player" open onClose={close} />';
    expect(findDialogHeaderViolations({ [player]: bare }, { [player]: { count: 1 } })).toEqual([]);
    expect(findDialogHeaderViolations({ [player]: bare }, { [player]: { count: 2 } })).toEqual([
      `${player} records 2 dialog(s) without OctantDialogHeader and draws 1; lower the record.`,
    ]);
    expect(findDialogHeaderViolations({}, { [player]: { count: 1 } })).toEqual([
      `${player} is recorded in the dialog list and is gone.`,
    ]);
    for (const [file, { reason }] of Object.entries(DIALOG_HEADER_EXCEPTIONS)) {
      expect(reason, file).not.toBe("");
    }
  });

  it("answers a confirm with the act, and leaves it with Cancel", () => {
    const confirm = (props: string) => `<OctantConfirmDialog title="Remove it?" ${props}>`;
    expect(
      findConfirmAnswerViolations({
        "apps/web/src/a/Bad.tsx": confirm('confirmLabel="Confirm removal" cancelLabel="Keep it"'),
        "apps/web/src/a/Good.tsx": confirm('confirmLabel="Remove Project"'),
        "apps/web/src/a/Edits.tsx": confirm(
          'confirmLabel="Discard changes" cancelLabel="Keep changes"',
        ),
        "apps/web/src/a/Alone.tsx": confirm(
          'confirmLabel="Reverse hunks" cancelLabel="Keep changes"',
        ),
      }),
    ).toEqual([
      'apps/web/src/a/Alone.tsx:1 leaves a question with "Keep changes"; the way out is Cancel, or Keep changes beside Discard changes.',
      'apps/web/src/a/Bad.tsx:1 answers a question with "Confirm"; repeat the title\'s verb and noun.',
      'apps/web/src/a/Bad.tsx:1 leaves a question with "Keep it"; the way out is Cancel, or Keep changes beside Discard changes.',
    ]);
  });
});
