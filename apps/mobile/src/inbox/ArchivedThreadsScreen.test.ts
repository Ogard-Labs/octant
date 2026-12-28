// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { MOBILE_COPY } from "../copy";
import { ArchivedThreadsScreen } from "./ArchivedThreadsScreen";

const paired = vi.hoisted(() => ({
  transports: [] as MobileRemoteTransport[],
  actingAsPerson: new Set<string>(),
  /** Computers the phone has not yet asked whether it acts as their person. */
  notHeardFrom: new Set<string>(),
  /** What the screen noted each computer said, as `hostId:actsAsHostPerson`. */
  noted: [] as string[],
  /** Computers that answer nothing, as one asleep does. */
  asleep: new Set<string>(),
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
// The header belongs to the navigation stack, which this screen is drawn without.
vi.mock("../navigation/ScreenHeader", () => ({ ScreenHeader: () => null }));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    transports: paired.transports,
    hosts: paired.transports.map(({ hostId }) => ({ hostId, label: "Name " + hostId })),
    inboxHostFilter: "all",
  }),
}));
vi.mock("./MobileThreadsContext", () => {
  const lastStanding = (hostId: string) =>
    paired.notHeardFrom.has(String(hostId))
      ? undefined
      : { actsAsHostPerson: paired.actingAsPerson.has(String(hostId)) };
  const noteStanding = (hostId: string, standing: { readonly actsAsHostPerson: boolean }) =>
    paired.noted.push(`${hostId}:${standing.actsAsHostPerson}`);
  const knownToolsOff = (hostId: string, threadId: string) =>
    hostId === studio && threadId === "older-20";
  return { useMobileThreadActions: () => ({ lastStanding, noteStanding, knownToolsOff }) };
});
// A row's own drawing is covered beside it; here each one is its title.
vi.mock("./ThreadRow", () => ({
  // A tap stands for an action from the row's menu that its computer took.
  ThreadRow: (props: { readonly row: MobileInboxRow; readonly onChanged?: () => void }) =>
    createElement(
      "div",
      { "data-testid": "archived-row", onClick: () => props.onChanged?.() },
      props.row.title,
    ),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  paired.transports = [];
  paired.actingAsPerson.clear();
  paired.notHeardFrom.clear();
  paired.noted = [];
  paired.asleep.clear();
});

const studio = "11111111-1111-4111-8111-111111111111";
const laptop = "22222222-2222-4222-8222-222222222222";
const shared = "33333333-3333-4333-8333-333333333333";

interface ArchivePage {
  readonly titles: ReadonlyArray<string>;
  readonly next?: string;
}

/** A row's title is its thread id, and its day of the month orders it. */
const archivedRow = (title: string) => ({
  mode: title.startsWith("Private") || title.startsWith("Older") ? "chat" : "code",
  ...(title.startsWith("Private") ? { toolsOff: true } : {}),
  threadId: title.toLowerCase().replaceAll(" ", "-"),
  title,
  lifecycle: "archived",
  updatedAt: `2026-11-${title.slice(-2)}T10:00:00.000Z`,
  version: 1,
});

/**
 * One paired computer, answering its archive by cursor: the first page under
 * "" and each later one under the cursor that asks for it.
 */
function computer(
  hostId: string,
  pages: Readonly<Record<string, ArchivePage>>,
  options: { readonly actsAsPerson: boolean; readonly heardFrom?: boolean } = {
    actsAsPerson: true,
  },
) {
  const reads: string[] = [];
  if (options.actsAsPerson) paired.actingAsPerson.add(hostId);
  if (options.heardFrom === false) paired.notHeardFrom.add(hostId);
  paired.transports.push({
    hostId,
    authenticatedFetch: async (input) => {
      // Joined as the transport joins them, so a query without its "?" shows.
      reads.push(`${input.method} ${input.path}${input.query ?? ""}`);
      if (paired.asleep.has(hostId)) throw new TypeError("Network request failed");
      if (input.path === "/api/remote/auth/device") {
        return new Response(
          JSON.stringify({
            deviceId: "44444444-4444-4444-8444-444444444444",
            deviceLabel: "Phone",
            origin: "https://computer.example",
            credentialGeneration: 1,
            createdAt: "2026-11-01T00:00:00.000Z",
            expiresAt: "2026-12-31T00:00:00.000Z",
            lastSeenAt: "2026-11-30T00:00:00.000Z",
            state: "active",
            actsAsHostPerson: options.actsAsPerson,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const page = pages[new URLSearchParams(input.query).get("before") ?? ""];
      if (input.path !== "/api/thread-list" || page === undefined) {
        return new Response("{}", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          version: 1,
          shelf: "archived",
          rows: page.titles.map(archivedRow),
          ...(page.next === undefined ? {} : { next: { before: page.next } }),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  return reads;
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function openArchived(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ArchivedThreadsScreen, { onOpenThread: () => undefined }),
      ),
    );
  });
  await settle();
  return host;
}

const shownTitles = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-testid="archived-row"]')].map((row) => row.textContent);
const loadMoreRow = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[data-testid="mobile-archived-more"]');

async function pressLoadMore(host: HTMLElement) {
  const more = loadMoreRow(host);
  if (more === null) throw new Error(`There is no "${MOBILE_COPY.archivedMore}" to press.`);
  await act(async () => more.click());
  await settle();
}

const firstRead = "GET /api/thread-list?shelf=archived";
const readBefore = (cursor: string) => `${firstRead}&before=${cursor}`;

describe("the Archived screen", () => {
  it("hides Tools off titles as soon as access narrows, including on an older list", async () => {
    const reads = computer(studio, { "": { titles: ["Private 21", "Older 20"] } });
    computer(laptop, { "": { titles: ["Private 19"] } });
    const host = await openArchived();
    expect(shownTitles(host)).toEqual(["Private 21", "Older 20", "Private 19"]);

    paired.actingAsPerson.delete(studio);
    const root = roots.at(-1);
    await act(async () =>
      root?.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ArchivedThreadsScreen, { onOpenThread: () => undefined }),
        ),
      ),
    );
    expect(shownTitles(host)).toEqual(["Private 19"]);
    expect(reads).toEqual([firstRead]);
  });

  it("shows the archive of each computer that lets this phone act as its person, and reads no other", async () => {
    const studioReads = computer(studio, { "": { titles: ["Studio thread 20"] } });
    const laptopReads = computer(laptop, { "": { titles: ["Laptop thread 21"] } });
    const sharedReads = computer(
      shared,
      { "": { titles: ["Shared thread 22"] } },
      { actsAsPerson: false },
    );

    const host = await openArchived();

    expect(studioReads).toEqual([firstRead]);
    expect(laptopReads).toEqual([firstRead]);
    expect(sharedReads).toEqual([]);
    expect(shownTitles(host)).toEqual(["Laptop thread 21", "Studio thread 20"]);
  });

  it("asks a computer it has not heard from whether this phone acts as its person, then reads its archive", async () => {
    const studioReads = computer(
      studio,
      { "": { titles: ["Studio thread 20"] } },
      { actsAsPerson: true, heardFrom: false },
    );
    const sharedReads = computer(
      shared,
      { "": { titles: ["Shared thread 22"] } },
      { actsAsPerson: false, heardFrom: false },
    );

    const host = await openArchived();

    expect(studioReads).toEqual(["GET /api/remote/auth/device", firstRead]);
    expect(sharedReads).toEqual(["GET /api/remote/auth/device"]);
    expect(paired.noted.sort()).toEqual([`${studio}:true`, `${shared}:false`]);
    expect(shownTitles(host)).toEqual(["Studio thread 20"]);
  });

  it("says the archive could not be read, not that nothing is archived, and reads it again on Try again", async () => {
    // No first page yet: the computer answers its archive read with an error.
    const pages: Record<string, ArchivePage> = {};
    const studioReads = computer(studio, pages);

    const host = await openArchived();

    expect(studioReads).toEqual([firstRead]);
    expect(host.textContent).toContain(MOBILE_COPY.archivedUnread);
    expect(host.textContent).not.toContain(MOBILE_COPY.archivedNone);

    pages[""] = { titles: ["Studio thread 20"] };
    const tryAgain = host.querySelector<HTMLElement>('[data-testid="mobile-archived-try-again"]');
    if (tryAgain === null) throw new Error(`There is no "${MOBILE_COPY.archivedTryAgain}".`);
    await act(async () => tryAgain.click());
    await settle();

    expect(studioReads).toEqual([firstRead, firstRead]);
    expect(shownTitles(host)).toEqual(["Studio thread 20"]);
    expect(host.textContent).not.toContain(MOBILE_COPY.archivedUnread);
  });

  it("says the archive could not be read when a computer it has not heard from does not answer, and asks it again on Try again", async () => {
    const studioReads = computer(
      studio,
      { "": { titles: ["Studio thread 20"] } },
      { actsAsPerson: true, heardFrom: false },
    );
    paired.asleep.add(studio);

    const host = await openArchived();

    expect(host.textContent).toContain(MOBILE_COPY.archivedUnread);
    expect(host.textContent).not.toContain(MOBILE_COPY.archivedNone);
    expect(paired.noted).toEqual([]);

    paired.asleep.delete(studio);
    const tryAgain = host.querySelector<HTMLElement>('[data-testid="mobile-archived-try-again"]');
    if (tryAgain === null) throw new Error(`There is no "${MOBILE_COPY.archivedTryAgain}".`);
    await act(async () => tryAgain.click());
    await settle();

    expect(studioReads).toEqual([
      "GET /api/remote/auth/device",
      "GET /api/remote/auth/device",
      firstRead,
    ]);
    expect(shownTitles(host)).toEqual(["Studio thread 20"]);
    expect(host.textContent).not.toContain(MOBILE_COPY.archivedUnread);
  });

  it("keeps an offline computer distinct from an empty archive", async () => {
    const host = await openArchived();
    expect(host.textContent).toContain("Connect to read archived threads.");
    expect(host.textContent).not.toContain(MOBILE_COPY.archivedNone);
  });

  it("says nothing is archived, and offers no more, when the archives are empty", async () => {
    computer(studio, { "": { titles: [] } });

    const host = await openArchived();

    expect(host.textContent).toContain(MOBILE_COPY.archivedNone);
    expect(shownTitles(host)).toEqual([]);
    expect(loadMoreRow(host)).toBeNull();
  });

  it("reads the archive again after a row's action, so a thread unarchived from it leaves the list", async () => {
    const archive: Record<string, ArchivePage> = {
      "": { titles: ["Studio thread 20", "Studio thread 19"] },
    };
    const studioReads = computer(studio, archive);
    const host = await openArchived();
    expect(shownTitles(host)).toEqual(["Studio thread 20", "Studio thread 19"]);

    // The person unarchives the older thread from its row.
    archive[""] = { titles: ["Studio thread 20"] };
    const unarchived = [...host.querySelectorAll<HTMLElement>('[data-testid="archived-row"]')].at(
      1,
    );
    await act(async () => unarchived?.click());
    await settle();

    expect(studioReads).toEqual([firstRead, firstRead]);
    expect(shownTitles(host)).toEqual(["Studio thread 20"]);
  });

  it("keeps the computer's order when rows across two archive pages share an activity time", async () => {
    const first = ["A 21", "B 21"];
    const second = ["C 21", "D 21"];
    computer(studio, {
      "": { titles: first, next: "studio-2" },
      "studio-2": { titles: second },
    });
    const host = await openArchived();
    expect(shownTitles(host)).toEqual(first);
    await pressLoadMore(host);
    expect(shownTitles(host)).toEqual([...first, ...second]);
  });

  it("shows each archived thread once when Load more runs after a computer's archive ended", async () => {
    const studioReads = computer(studio, {
      "": { titles: ["Studio thread 28"], next: "studio-2" },
      "studio-2": { titles: ["Studio thread 18"] },
    });
    const laptopReads = computer(laptop, {
      "": { titles: ["Laptop thread 27"], next: "laptop-2" },
      "laptop-2": { titles: ["Laptop thread 17"], next: "laptop-3" },
      // A page may hand back a row an earlier one already held.
      "laptop-3": { titles: ["Laptop thread 17", "Laptop thread 07"] },
    });
    const host = await openArchived();
    expect(shownTitles(host)).toEqual(["Studio thread 28", "Laptop thread 27"]);
    expect(loadMoreRow(host)).not.toBeNull();

    await pressLoadMore(host);

    expect(studioReads).toEqual([firstRead, readBefore("studio-2")]);
    expect(laptopReads).toEqual([firstRead, readBefore("laptop-2")]);
    expect(shownTitles(host)).toEqual([
      "Studio thread 28",
      "Laptop thread 27",
      "Studio thread 18",
      "Laptop thread 17",
    ]);
    expect(loadMoreRow(host)).not.toBeNull();

    await pressLoadMore(host);

    expect(studioReads).toEqual([firstRead, readBefore("studio-2")]);
    expect(laptopReads).toEqual([firstRead, readBefore("laptop-2"), readBefore("laptop-3")]);
    expect(shownTitles(host)).toEqual([
      "Studio thread 28",
      "Laptop thread 27",
      "Studio thread 18",
      "Laptop thread 17",
      "Laptop thread 07",
    ]);
    expect(loadMoreRow(host)).toBeNull();
  });
});
