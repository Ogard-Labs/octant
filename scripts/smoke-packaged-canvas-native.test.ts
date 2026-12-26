import { describe, expect, it } from "vitest";
import {
  publicLinkMenuLabel,
  readyShareTrigger,
  showsFixtureCanvasTab,
  showsOwnedStaticPayload,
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
});

describe("the packaged export panel", () => {
  it.each(["sharehtml.org — Ready", "sharehtml.org - Ready"])(
    "finds the trigger read as %s",
    (text) => {
      expect(readyShareTrigger([{ text: "Destination" }, { text }])).toBe(text);
    },
  );

  it("finds no trigger for a destination that is not ready", () => {
    expect(readyShareTrigger([{ text: "sharehtml.org - Not connected" }])).toBeUndefined();
  });
});

describe("the packaged export approval payload preview", () => {
  const kind = { text: '"kind": "canvas-public-share-document",' };

  it("recognizes the exact fixture title on one line or wrapped across adjacent rows", () => {
    expect(showsOwnedStaticPayload([kind, { text: '"title": "Weekly signups brief",' }])).toBe(
      true,
    );
    expect(
      showsOwnedStaticPayload([kind, { text: '"title": "Weekly' }, { text: 'signups brief",' }]),
    ).toBe(true);
    expect(
      showsOwnedStaticPayload([
        kind,
        { text: '"title":' },
        { text: '"Weekly' },
        { text: 'signups brief",' },
      ]),
    ).toBe(true);
  });

  it("rejects a missing document kind or altered title", () => {
    expect(showsOwnedStaticPayload([{ text: '"title": "Weekly signups brief",' }])).toBe(false);
    expect(
      showsOwnedStaticPayload([kind, { text: '"title": "Weekly' }, { text: 'signups summary",' }]),
    ).toBe(false);
  });
});
