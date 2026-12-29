import type { SceneMeta } from "./sceneList";

/**
 * The scenes for documents kept with a cloud service: the Document tool in the
 * side panel, and the accounts it reads through in Settings. Kept apart from
 * the components that draw them so the check, which runs in Node, can read the
 * list without importing a stylesheet.
 */
export const CLOUD_DOCUMENT_SCENES: ReadonlyArray<SceneMeta> = [
  // Three side panels: the accounts, a folder and a new document.
  { id: "cloud-documents-panel" },
  // A document's own text: to read, with one passage being edited, and after
  // someone else changed the passage.
  { id: "cloud-documents-text" },
  // An opened range of cells: at rest, with one cell changed and one open, after
  // the original changed, and one whose shape is uncertain.
  { id: "cloud-documents-sheet" },
  // An interrupted save: before its result is known, then what Check result
  // answers when it was saved, was not, and met a changed original.
  { id: "cloud-documents-save" },
  {
    id: "settings-cloud-documents",
    narrow: true,
    waitFor: '[data-setting-id^="cloud-account-"]',
  },
  {
    id: "settings-cloud-documents-connect",
    narrow: true,
    open: '[data-setting-id="cloud-documents-onedrive"] button',
    waitFor: ".settings-form-dialog",
  },
];
