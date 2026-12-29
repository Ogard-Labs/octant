import { expect, it } from "vitest";
import { androidMenuActions } from "./androidMenu";

it("keeps selection and disabled semantics while menu icons are loading", () => {
  const actions = androidMenuActions(
    [
      { id: "archive", label: "Archive", icon: "archive-outline", checked: true },
      { id: "other", label: "Other", disabled: true, checked: false },
    ],
    new Map(),
  );
  expect(actions[0]).toMatchObject({ state: "on", attributes: { destructive: false } });
  expect(actions[0]).not.toHaveProperty("image");
  expect(actions[1]).toMatchObject({ state: "off", attributes: { disabled: true } });
});

it("tints archive and rewind as destructive inside nested menus and keeps real image sources", () => {
  const image = { uri: "file:///archive.png" };
  const actions = androidMenuActions(
    [
      {
        id: "more",
        label: "More",
        items: [
          { id: "archive", label: "Archive", icon: "archive-outline" },
          { id: "rewind", label: "Rewind" },
          { id: "unarchive", label: "Restore" },
        ],
      },
    ],
    new Map([["archive-outline", image]]),
  );
  expect(actions[0]?.subactions).toMatchObject([
    { id: "archive", image, attributes: { destructive: true } },
    { id: "rewind", attributes: { destructive: true } },
    { id: "unarchive", attributes: { destructive: false } },
  ]);
});

it("preserves header sections as inline Material groups without adding a submenu", () => {
  const groups = androidMenuActions(
    [
      { id: "files", label: "Files" },
      { id: "diff", label: "Diff" },
      { id: "archive", label: "Archive", startsSection: true },
    ],
    new Map(),
  );
  expect(groups).toMatchObject([
    { displayInline: true, subactions: [{ id: "files" }, { id: "diff" }] },
    { displayInline: true, subactions: [{ id: "archive" }] },
  ]);
});
