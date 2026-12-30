import { expect, it } from "vitest";
import { worktreeApproval, worktreeBrowserOptions, worktreeTitle } from "./worktreeWindow";

it("uses native opaque chrome and a private sandbox instead of inheriting macOS Glass", () => {
  const result = worktreeBrowserOptions(
    {
      title: "Octant Nightly",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        webSecurity: true,
        nodeIntegration: false,
        additionalArguments: ["--octant-window-id=one"],
      },
      transparent: true,
      titleBarStyle: "hiddenInset",
      vibrancy: "sidebar",
    },
    {} as Electron.Session,
    "checkout",
  );
  expect(result).toMatchObject({
    title: "Octant Nightly — Worktree Preview: checkout",
    transparent: false,
    frame: true,
    titleBarStyle: "default",
    autoHideMenuBar: false,
    fullscreenable: false,
    webPreferences: {
      devTools: false,
      disableDialogs: true,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      additionalArguments: ["--octant-window-id=one", "--octant-worktree-preview"],
    },
  });
  expect(result.vibrancy).toBeUndefined();
  expect(worktreeTitle("checkout", true)).toContain("New build ready");
});

it("names the actual build, access, later edits and discard risks with cancellation first", () => {
  const details = {
    name: "checkout",
    directory: "/real/apps/web/dist",
    host: "http://127.0.0.1:13774",
    hasDrafts: true,
    browser: true,
  };
  const prompt = worktreeApproval("select", details);
  expect(prompt).toMatchObject({
    cancelId: 0,
    defaultId: 0,
    buttons: ["Cancel", "Trust and Preview"],
  });
  for (const phrase of [
    details.directory,
    details.host,
    "later edits",
    "shared",
    "signed-in",
    "terminal",
    "connector",
    "Browser",
    "draft",
    "review comments",
    "questionnaire answers",
    "Restore Bundled UI",
  ])
    expect(prompt?.detail).toContain(phrase);
  for (const reason of ["restore", "reload"] as const) {
    expect(
      worktreeApproval(reason, { ...details, browser: false, hasDrafts: false }),
    ).toBeUndefined();
    expect(worktreeApproval(reason, { ...details, browser: false })?.detail).toContain("draft");
    expect(worktreeApproval(reason, { ...details, hasDrafts: false })?.detail).toContain("Browser");
  }
});
