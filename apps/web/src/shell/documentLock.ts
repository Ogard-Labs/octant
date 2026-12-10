/**
 * Who holds this window's document inert. An interactive Quit locks every
 * window's document while its unsaved-Files check runs, and a question the
 * desktop asks in the window must still be answerable. Both go through here,
 * so the document's state always follows what is held now rather than a
 * snapshot taken earlier: whichever lets go first, the other's state stands.
 */
let filesHeld = false;
let dialogOpen = false;
/** `body.inert` as found before anything here touched it. */
let found: boolean | undefined;
/** The page's own top-level nodes made inert while a dialog stands over a held page. */
let pageNodes: Array<Element> = [];

function apply(): void {
  const body = document.body;
  if (!filesHeld && !dialogOpen) {
    for (const node of pageNodes) (node as HTMLElement).inert = false;
    pageNodes = [];
    if (found !== undefined) body.inert = found;
    found = undefined;
    return;
  }
  found ??= body.inert;
  if (dialogOpen) {
    // The dialog's portal joins the body after this, so it is the one thing
    // left live; everything already on the page stays inert under it.
    if (pageNodes.length === 0)
      for (const node of Array.from(body.children)) {
        if (node instanceof HTMLElement && !node.inert) {
          node.inert = true;
          pageNodes.push(node);
        }
      }
    body.inert = false;
    return;
  }
  for (const node of pageNodes) (node as HTMLElement).inert = false;
  pageNodes = [];
  body.inert = true;
}

/** The unsaved-Files check holds (or frees) the document. */
export function holdDocumentForFiles(held: boolean): void {
  filesHeld = held;
  apply();
}

/** A desktop question stands (or stops standing) over the document. */
export function openDialogOverDocument(open: boolean): void {
  dialogOpen = open;
  apply();
}
