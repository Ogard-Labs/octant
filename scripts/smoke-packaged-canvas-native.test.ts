import { describe, expect, it } from "vitest";
import {
  publicLinkMenuLabel,
  emptyDestinationTrigger,
  showsCardAccount,
  showsCardQuestion,
  showsFixtureCanvasTab,
  showsOwnedSharePayload,
  showsPublicShareKind,
  showsRevokeCard,
  showsServiceAddress,
} from "./smoke-packaged-canvas-native";

describe("packaged Canvas service address in Settings", () => {
  const publicUrl = "http://127.0.0.1:49570";

  it("recognizes the owned address when Vision merges the slashes or joins the Save row", () => {
    expect(showsServiceAddress([{ text: publicUrl }], publicUrl)).toBe(true);
    expect(showsServiceAddress([{ text: "http:/127.0.0.1:49570" }], publicUrl)).toBe(true);
    expect(showsServiceAddress([{ text: `${publicUrl} Save address` }], publicUrl)).toBe(true);
  });

  it.each([
    "http:/127.0.0.1:49571",
    "http://127.0.0.1:495700",
    "http:/127.0.0.2:49570",
    "https://127.0.0.1:49570",
    "http:127.0.0.1:49570",
    "http://127.0.0.1:49570/s/link",
    "other=http:/127.0.0.1:49570",
  ])("rejects a different or partial address in %s", (text) => {
    expect(showsServiceAddress([{ text }], publicUrl)).toBe(false);
  });
});

describe("packaged Canvas revoke card", () => {
  const publicUrl = "http://127.0.0.1:49262";
  const question = { text: "Revoke this public link?" };

  it.each([
    "Anyone who has http://127.0.0.1:49262/s/11JZocA5ruVFjHOKn-",
    "Anyone who has http:/127.0.0.1:49262/s/11JZocA5ruVFjHOKn-",
  ])("recognizes the owned link in %s", (text) => {
    expect(showsRevokeCard([question, { text }, { text: "Revoke link" }], publicUrl)).toBe(true);
  });

  it.each([
    "Anyone who has http://127.0.0.1:49263/s/11JZocA5ruVFjHOKn-",
    "Anyone who has http:/127.0.0.2:49262/s/11JZocA5ruVFjHOKn-",
    "Anyone who has http://127.0.0.1:49262",
  ])("rejects another link or a bare address in %s", (text) => {
    expect(showsRevokeCard([question, { text }], publicUrl)).toBe(false);
  });

  it("rejects the link's own row before the card has opened", () => {
    expect(showsRevokeCard([{ text: `${publicUrl}/s/11JZocA5ruVFjHOK` }], publicUrl)).toBe(false);
  });
});

describe("packaged Canvas export destination", () => {
  it.each([
    "Public link — Ready",
    "Public link - Ready",
    "Pubic link - Ready",
    "publi link - Ready",
  ])("keeps the observed label %s for the exact native click", (text) => {
    expect(
      publicLinkMenuLabel([
        { text: "sharehtml.org - Ready" },
        { text: "GitHub Gist — Not connected" },
        { text },
        { text: "Review export" },
      ]),
    ).toBe(text);
  });

  it("rejects a status list, disconnected destinations and partial matches", () => {
    expect(
      publicLinkMenuLabel([
        { text: "Public link" },
        { text: "Ready" },
        { text: "Public link — Not connected" },
        { text: "publi link - Not connected" },
        { text: "Other Public link - Ready" },
      ]),
    ).toBeUndefined();
  });

  it.each(["Pubic link - Ready", "publi link - Ready"])(
    "rejects a second row read as %s",
    (text) => {
      expect(publicLinkMenuLabel([{ text: "Public link — Ready" }, { text }])).toBeUndefined();
    },
  );
});

describe("the packaged Canvas tab", () => {
  const heading = { text: "Signups this week" };
  const comments = { text: "© Comments" };

  it.each(["v1", "y1 v", "v1vy"])("recognizes the fixture with its version read as %s", (text) => {
    expect(showsFixtureCanvasTab([{ text }, comments, heading])).toBe(true);
  });

  it("recognizes the fixture when its version is not read", () => {
    expect(showsFixtureCanvasTab([comments, heading])).toBe(true);
  });

  it("rejects the inline fixture and an unrelated open tab", () => {
    expect(showsFixtureCanvasTab([heading])).toBe(false);
    expect(showsFixtureCanvasTab([{ text: "v1" }, comments])).toBe(false);
  });

  it("waits for the export receipt to leave even when the toolbar is visible behind it", () => {
    const tab = [comments, { text: "2 Share" }, heading];
    const receipt = [
      { text: "Export" },
      { text: "Exported. Version 1 • Artifact page • Public link" },
      { text: "Copy link" },
      { text: "Done" },
    ];
    expect(showsFixtureCanvasTab([...tab, ...receipt])).toBe(false);
    expect(showsFixtureCanvasTab(tab)).toBe(true);
  });

  it("waits for the old Share panel to leave before reopening it for a retry", () => {
    expect(showsFixtureCanvasTab([comments, heading, { text: "Public links" }])).toBe(false);
  });
});

describe("the packaged export panel", () => {
  it("finds the empty destination choice, not the sentence above it", () => {
    expect(
      emptyDestinationTrigger([
        { text: "Destination" },
        {
          text: "Send a copy to a destination. You see the file and where it goes before it is sent.",
        },
        { text: "Choose a destination" },
      ]),
    ).toBe("Choose a destination");
  });

  it("finds none once a place on the web stands chosen without the person", () => {
    expect(emptyDestinationTrigger([{ text: "sharehtml.org — Ready" }])).toBeUndefined();
  });
});

describe("packaged Canvas approval card", () => {
  const kind = '"kind": "canvas-public-share-document",';
  const card = (...lines: string[]) =>
    ["Weekly signups brief", "Export to Public link", "{", '"schemaVersion": 1,', ...lines].map(
      (text) => ({ text }),
    );

  it.each([
    [[kind, '"title": "Weekly signups brief",']],
    [['"kind":', '"canvas-public-share-document",', '"title": "Weekly signups brief",']],
    [['"kind" : "canvas-public-share-document",', '"title": "Weekly', 'signups brief",']],
    [['"kind":', '"canvas-public-share-document",', '"title"', ': "Weekly', 'signups brief",']],
  ])("reads the previewed file however Vision breaks its lines: %j", (lines) => {
    expect(showsOwnedSharePayload(card(...lines))).toBe(true);
  });

  it.each([
    { rows: ['"title":', '"Weekly signups brief"'] },
    {
      rows: [
        '"shareSchemaVersion": 39,',
        '"title": "Weekly',
        'signups brief",',
        '"summary": "Signups grew"',
      ],
    },
    { rows: ['"title": "Weekly signups', 'brief",'] },
    { rows: ['"title":', '"Weekly', "signups", 'brief",'] },
  ])("recognizes the exact title in adjacent rows $rows", ({ rows }) => {
    expect(showsOwnedSharePayload(card(kind, ...rows))).toBe(true);
  });

  it.each([
    { rows: ["Weekly signups brief"] },
    { rows: ['"summary": "Weekly signups brief",'] },
    { rows: ['"title": "Weekly', 'signups brief revised",'] },
    { rows: ['"title": "Weekly', "Other content", 'signups brief",'] },
    { rows: ['"title":', "", '"Weekly signups brief"'] },
    { rows: ['"title": "Weekly', 'signups brief", other text'] },
    { rows: ['"title": "Weekly sign', 'ups brief",'] },
  ])("rejects a missing, different or interrupted title in $rows", ({ rows }) => {
    expect(showsOwnedSharePayload(card(kind, ...rows))).toBe(false);
  });

  it.each(['"kind®: "canvas-public-share-document",', '"kin : "canvas-public-share-document",'])(
    "reads the kind when Vision misreads its key as in %s",
    (row) => {
      expect(showsPublicShareKind(card(row))).toBe(true);
    },
  );

  it.each([
    '"kind®: "canvas-share-document",',
    '"kin : "canvas-public-share",',
    '"mankind": "canvas-public-share-document",',
    '"summary": "canvas-public-share-document",',
  ])("refuses another key or kind in %s", (row) => {
    expect(showsPublicShareKind(card(row))).toBe(false);
  });

  it("refuses another kind of file and another Canvas", () => {
    const title = '"title": "Weekly signups brief",';
    expect(showsPublicShareKind(card(title))).toBe(false);
    expect(showsPublicShareKind(card('"kind": "canvas-share-document",', title))).toBe(false);
    expect(showsOwnedSharePayload(card(title))).toBe(false);
    expect(showsOwnedSharePayload(card(kind))).toBe(false);
    expect(showsOwnedSharePayload(card(kind, '"title": "Monthly signups brief",'))).toBe(false);
  });
});

describe("packaged Canvas approval card", () => {
  const question = "Export to Public link";

  it.each(["Export to Public link", "• Export to Public link", " ® Export to Public link"])(
    "finds the question beside its shield in %j",
    (text) => {
      expect(showsCardQuestion([{ text: "Export" }, { text }], question)).toBe(true);
    },
  );

  it.each([
    "Posts as 127.0.0.1:49570",
    " Posts as 127.0.0.1.49570",
    "Don't export Approve export Posts as 127.0.0.1:49570",
  ])("finds whose name the export carries in %j", (text) => {
    expect(showsCardAccount([{ text: "Export" }, { text }], "127.0.0.1:49570")).toBe(true);
  });

  it.each([
    "Posts as 127.0.0.1:49571",
    "Posts as 127.0.0.1.495700",
    "Posts as 127.0.0.2:49570",
    "Posts as Ada",
    "Version 1 Posts as 127.0.0.1:49570",
  ])("refuses another account in %j", (text) => {
    expect(showsCardAccount([{ text }], "127.0.0.1:49570")).toBe(false);
  });

  it("refuses a longer row, another destination and a question shown twice", () => {
    expect(showsCardQuestion([{ text: "Export to Public link failed" }], question)).toBe(false);
    expect(showsCardQuestion([{ text: "• Export to Notion" }], question)).toBe(false);
    expect(showsCardQuestion([{ text: question }, { text: `• ${question}` }], question)).toBe(
      false,
    );
  });
});
