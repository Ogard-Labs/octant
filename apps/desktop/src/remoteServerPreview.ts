import { WebContentsView, type BrowserWindow } from "electron";

/** A person-only page, outside every automation context. Only main knows its
 * URL. A renderer can position or close an existing view in its own window. */
export class RemoteServerPreviews {
  readonly #pages = new Map<
    string,
    {
      readonly name: string;
      readonly owner: BrowserWindow;
      readonly view: WebContentsView;
      readonly close: () => void;
    }
  >();

  open(
    owner: BrowserWindow,
    id: string,
    name: string,
    pageOrigin: string,
    preferences: Electron.WebPreferences,
    guard: (contents: Electron.WebContents) => void,
  ) {
    const key = owner.id + "/" + id;
    this.#pages.get(key)?.close();
    const view = new WebContentsView({ webPreferences: preferences });
    const contents = view.webContents;
    guard(contents);
    view.setVisible(false);
    owner.contentView.addChildView(view);
    const sender = owner.webContents;
    const close = () => {
      if (!this.#pages.delete(key)) return;
      if (!sender.isDestroyed()) {
        sender.removeListener("destroyed", close);
        sender.removeListener("did-start-loading", close);
      }
      if (!owner.isDestroyed()) owner.contentView.removeChildView(view);
      if (!contents.isDestroyed()) contents.close();
    };
    this.#pages.set(key, { name, owner, view, close });
    sender.once("destroyed", close);
    sender.once("did-start-loading", close);
    contents.once("destroyed", close);
    void contents.loadURL(pageOrigin + "/").catch(() => {
      /* Chromium shows its load error in the view. */
    });
  }

  forget(name: string) {
    for (const page of this.#pages.values()) if (page.name === name) page.close();
  }

  update(owner: BrowserWindow, id: unknown, command: unknown): boolean {
    if (typeof id !== "string") return false;
    const page = this.#pages.get(owner.id + "/" + id);
    if (page === undefined || page.owner !== owner) return false;
    if (command === "close") {
      page.close();
      return true;
    }
    const { view } = page;
    if (command === "hide") {
      view.setVisible(false);
      return true;
    }
    if (command === "reload") {
      view.webContents.reload();
      return true;
    }
    if (command === "back" || command === "forward") {
      const history = view.webContents.navigationHistory;
      if (command === "back" && history.canGoBack()) history.goBack();
      if (command === "forward" && history.canGoForward()) history.goForward();
      return true;
    }
    if (typeof command !== "object" || command === null) return false;
    const { x, y, width, height } = command as Record<string, unknown>;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 36 ||
      width < 1 ||
      height < 1
    )
      return false;
    const scale = owner.webContents.getZoomFactor();
    const area = owner.getContentBounds();
    const left = Math.round(x * scale);
    const top = Math.max(36, Math.round(y * scale));
    const right = Math.min(area.width, Math.round((x + width) * scale));
    const bottom = Math.min(area.height, Math.round((y + height) * scale));
    if (right <= left || bottom <= top) {
      view.setVisible(false);
      return true;
    }
    view.setBounds({ x: left, y: top, width: right - left, height: bottom - top });
    view.setVisible(true);
    return true;
  }
}
