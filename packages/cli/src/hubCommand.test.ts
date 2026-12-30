import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  groupsEndedNotice,
  isLeaveGroupCommand,
  isRetiredHubAction,
  resolveSetupCliCommand,
  resolvePublicCliCommand,
  resolveHubCliCommand,
  runHubCliCommand,
  type HubCliCommand,
  type OfferSource,
} from "./hubCommand";
import type { LocalControlRequest, LocalControlResponse } from "./localControl";

describe("octant hub command parsing", () => {
  it("knows which old commands administered a group", () => {
    for (const action of [
      "status",
      "enable",
      "join",
      "leave",
      "remove",
      "wake",
      "offer",
      "apply",
    ]) {
      expect(isRetiredHubAction([action]), action).toBe(true);
      expect(resolveHubCliCommand([action], {}), action).toBeUndefined();
    }
    for (const action of ["public", "webhook", "visitor", "relay", "certificate"])
      expect(isRetiredHubAction([action, "list"]), action).toBe(false);
    expect(isRetiredHubAction([])).toBe(false);
  });

  it("names the command that replaced each old one", () => {
    for (const action of ["status", "join", "wake"]) {
      expect(groupsEndedNotice("octant", [action])).toContain("`octant pair`");
      expect(groupsEndedNotice("octant", [action])).not.toContain("octant setup");
    }
    for (const action of ["provision", "offer", "offer-withdraw", "apply", "dismiss", "auto-apply"])
      expect(groupsEndedNotice("octant-nightly", [action, "on"]), action).toContain(
        "`octant-nightly setup`",
      );
  });
});

type Responder = (request: LocalControlRequest) => LocalControlResponse;

function fixture(
  responder: Responder,
  options: { readonly files?: Readonly<Record<string, string>> } = {},
) {
  const sent: LocalControlRequest[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const run = (command: HubCliCommand, stdin?: NodeJS.ReadableStream) =>
    runHubCliCommand({
      command,
      ...(stdin === undefined ? {} : { stdin }),
      session: {
        kind: "opened",
        windowId: "w",
        send: async (request) => {
          sent.push(request);
          return responder(request);
        },
        close: async () => undefined,
      },
      stdout: { write: (chunk) => out.push(chunk) },
      stderr: { write: (chunk) => err.push(chunk) },
      readFile: async (path) => {
        const text = options.files?.[path];
        if (text === undefined) throw new Error("No such file.");
        return text;
      },
    });
  return { sent, out, err, run, text: () => out.join(""), errors: () => err.join("") };
}

const ok = (body: unknown): LocalControlResponse => ({ status: 200, body });
const status = "/api/desktop/hub/status";

/** What a host of this version says about setups before one is changed. */
const setupHost = (
  responder: Responder,
  options?: { readonly files?: Readonly<Record<string, string>> },
) => {
  const host = fixture(
    (request) =>
      request.path === status
        ? ok({ provision: { targets: [], sent: { enabled: false, offers: [] } } })
        : responder(request),
    options,
  );
  return { ...host, changes: () => host.sent.filter(({ path }) => path !== status) };
};

/** Status answers of a host from before groups ended. */
const olderHost = (hub: boolean, membership: string) =>
  ok({
    hub: { enabled: hub },
    spoke: { membership },
    provision: {
      hub: { enabled: false, offers: [] },
      direct: { enabled: false, offers: [] },
      targets: [],
      spoke: { offering: false, autoApply: [], proposals: [] },
    },
  });

describe("octant hub leave", () => {
  it("is read only as the plain command an older computer runs", () => {
    expect(isLeaveGroupCommand(["leave"], {})).toBe(true);
    expect(isLeaveGroupCommand(["leave", "now"], {})).toBe(false);
    expect(isLeaveGroupCommand(["leave"], { force: true })).toBe(false);
  });

  it("succeeds in the words an older computer looks for when there is no group here", async () => {
    for (const answer of [ok({}), olderHost(false, "none")]) {
      const host = fixture(() => answer);
      expect(await host.run({ action: "leave" })).toBe(0);
      expect(host.errors()).toContain("(not-a-spoke)");
      expect(host.sent.map(({ method, path }) => [method, path])).toEqual([["GET", status]]);
    }
  });

  it("never says so while a group is still here, or when the host cannot tell", async () => {
    const cases: ReadonlyArray<readonly [LocalControlResponse, string]> = [
      [ok({ groupUnfinished: true }), "Restart Octant"],
      [olderHost(true, "none"), "older version"],
      [olderHost(false, "member"), "older version"],
      [olderHost(false, "removed"), "older version"],
      [{ status: 503, body: {} }, "could not tell"],
    ];
    for (const [answer, words] of cases) {
      const host = fixture(() => answer);
      expect(await host.run({ action: "leave" })).toBe(1);
      expect(host.errors()).toContain(words);
      expect(host.errors()).not.toContain("not-a-spoke");
    }
  });
});

describe("octant setup", () => {
  const OFFER_ID = "55555555-5555-4555-8555-555555555555";
  const COMPUTER_ID = "44444444-4444-4444-8444-444444444444";

  it("reads each kind of offer and refuses the rest", () => {
    const offer = (...rest: string[]) =>
      resolveSetupCliCommand(["offer", COMPUTER_ID, ...rest], {});
    const sending = { action: "setup", mode: "offer", computerId: COMPUTER_ID };
    expect(offer("update-channel", "preview")).toEqual({
      ...sending,
      offer: { kind: "update-channel", channel: "preview" },
    });
    expect(
      resolveSetupCliCommand(["offer", COMPUTER_ID, "update-channel", "stable"], {
        mirror: "feed.json",
      }),
    ).toEqual({
      ...sending,
      offer: { kind: "update-channel", channel: "stable", mirrorFeedFile: "feed.json" },
    });
    expect(offer("routine", "routine.json")).toEqual({
      ...sending,
      offer: { kind: "routine", file: "routine.json" },
    });
    expect(offer("plugin", "octant", "review", `sha256:${"a".repeat(64)}`)).toBeUndefined();
    expect(offer("update-channel", "nightly")).toBeUndefined();
    expect(offer("secret", "x")).toBeUndefined();
    expect(resolveSetupCliCommand(["apply", OFFER_ID], { project: "p" })).toEqual({
      action: "apply",
      offerId: OFFER_ID,
      projectId: "p",
    });
    expect(resolveSetupCliCommand(["dismiss", OFFER_ID], {})).toEqual({
      action: "dismiss",
      offerId: OFFER_ID,
    });
    expect(resolveSetupCliCommand(["dismiss", OFFER_ID], { project: "p" })).toBeUndefined();
    expect(resolveSetupCliCommand(["apply"], {})).toBeUndefined();
  });

  it("offers setup only to a named computer, and lists the computers and proposals", async () => {
    expect(resolveSetupCliCommand(["offer", "update-channel", "preview"], {})).toBeUndefined();
    expect(resolveSetupCliCommand(["enable"], {})).toBeUndefined();
    const send = resolveSetupCliCommand(["offer", OFFER_ID, "update-channel", "preview"], {});
    const show = resolveSetupCliCommand(["status"], {});
    if (!send || !show) throw Error("missing setup commands");
    const host = fixture((req) =>
      req.method === "GET"
        ? ok({
            provision: {
              targets: [{ memberId: OFFER_ID, name: "Studio" }],
              sent: {
                enabled: true,
                offers: [
                  {
                    offerId: OFFER_ID,
                    kind: "routine",
                    deliveries: [{ memberId: OFFER_ID, result: "refused" }],
                  },
                ],
              },
              received: {
                proposals: [
                  {
                    from: "Laptop",
                    offerId: OFFER_ID,
                    offer: { kind: "plugin" },
                    expiresAt: "tomorrow",
                  },
                ],
              },
            },
          })
        : ok({ status: "offered", offerId: OFFER_ID, delivered: 1 }),
    );
    expect(await host.run(send)).toBe(0);
    expect(host.sent[1]).toMatchObject({
      body: { computerId: OFFER_ID, offer: { kind: "update-channel", channel: "preview" } },
    });
    expect(await host.run(show)).toBe(0);
    expect(host.text()).toContain("Studio");
    expect(host.text()).toContain(`Sent  ${OFFER_ID}  routine  ${OFFER_ID}  refused`);
    expect(host.text()).toContain(`From Laptop  ${OFFER_ID}  plugin  until tomorrow`);
  });

  it("sends an offer through the window-only route, with a mirrored feed read from its file", async () => {
    const host = setupHost(() => ok({ status: "offered", offerId: OFFER_ID, delivered: 1 }), {
      files: { "feed.json": '{"schemaVersion":1}' },
    });

    expect(
      await host.run({
        action: "setup",
        mode: "offer",
        computerId: COMPUTER_ID,
        offer: { kind: "update-channel", channel: "preview", mirrorFeedFile: "feed.json" },
      }),
    ).toBe(0);

    expect(host.changes()[0]).toMatchObject({
      path: "/api/desktop/hub/provision/offers",
      body: {
        computerId: COMPUTER_ID,
        offer: { kind: "update-channel", channel: "preview", mirror: true },
        mirrorFeed: { schemaVersion: 1 },
      },
    });
    expect(host.text()).toContain(OFFER_ID);
  });

  it("puts the kind on the fields of a profile, endpoint, or routine file, and reports a file it cannot read", async () => {
    const host = setupHost(() => ok({ status: "offered", offerId: OFFER_ID, delivered: 0 }), {
      files: { "endpoint.json": '{"displayName":"Gateway"}', "bad.json": "[1]" },
    });

    const send = (offer: OfferSource) =>
      host.run({ action: "setup", mode: "offer", computerId: COMPUTER_ID, offer });
    // The other computer did not take it, so the command says so.
    expect(await send({ kind: "model-endpoint", file: "endpoint.json" })).toBe(1);
    expect(host.errors()).toContain("could not be delivered");
    expect(host.changes()[0]).toMatchObject({
      body: { offer: { kind: "model-endpoint", displayName: "Gateway" } },
    });
    expect(await send({ kind: "routine", file: "bad.json" })).toBe(1);
    expect(await send({ kind: "routine", file: "none.json" })).toBe(1);
    expect(host.changes()).toHaveLength(1);
    expect(host.errors()).toContain("could not read that offer file");
  });

  it("turns offers on and off, and applies and dismisses through window-only routes", async () => {
    const applied = setupHost(() => ok({ status: "applied" }));
    expect(await applied.run({ action: "apply", offerId: OFFER_ID, projectId: "p" })).toBe(0);
    expect(applied.changes()[0]).toMatchObject({
      path: "/api/desktop/hub/provision/apply",
      body: { offerId: OFFER_ID, projectId: "p" },
    });
    const dismissed = setupHost(() => ok({ status: "dismissed" }));
    expect(await dismissed.run({ action: "dismiss", offerId: OFFER_ID })).toBe(0);
    for (const mode of ["on", "off"] as const) {
      const host = setupHost(() => ok({ status: "changed" }));
      expect(await host.run({ action: "setup", mode })).toBe(0);
      expect(host.changes()[0]).toMatchObject({
        path: "/api/desktop/hub/provision",
        body: { enabled: mode === "on", direct: true },
      });
    }
    const waiting = setupHost(() => ({
      status: 409,
      body: { status: "refused", kind: "needs-person" },
    }));
    expect(await waiting.run({ action: "apply", offerId: OFFER_ID })).toBe(1);
    expect(waiting.errors()).toContain("needs-person");
  });

  it("changes nothing on a host that only knows setups for a whole group", async () => {
    const commands: ReadonlyArray<HubCliCommand> = [
      { action: "setup", mode: "on" },
      { action: "setup", mode: "off" },
      { action: "setup", mode: "withdraw", offerId: OFFER_ID },
      {
        action: "setup",
        mode: "offer",
        computerId: COMPUTER_ID,
        offer: { kind: "update-channel", channel: "preview" },
      },
      { action: "apply", offerId: OFFER_ID },
      { action: "dismiss", offerId: OFFER_ID },
    ];
    for (const command of commands) {
      const host = fixture(() => olderHost(true, "none"));
      expect(await host.run(command)).toBe(1);
      expect(host.sent.map(({ method, path }) => [method, path])).toEqual([["GET", status]]);
      expect(host.errors()).toBe(
        "Octant on this computer runs an older version. Update and restart it, then try again. Nothing was changed.\n",
      );
    }
  });
});

describe("octant hub public", () => {
  it("opens a standalone entrance without starting Funnel unless explicitly requested", async () => {
    expect(resolvePublicCliCommand(["on"], {})).toEqual({
      action: "public",
      mode: "on",
      front: "own",
    });
    expect(resolvePublicCliCommand(["on"], { port: "443" })).toBeUndefined();
    expect(resolvePublicCliCommand(["on"], { funnel: true, port: "10000" })).toEqual({
      action: "public",
      mode: "on",
      front: "funnel",
      port: 10000,
    });
    for (const action of ["visitor", "relay", "webhook"])
      expect(resolvePublicCliCommand([action, "list"], {})).toEqual({ action, mode: "list" });
    expect(resolvePublicCliCommand(["standby", "on"], {})).toBeUndefined();
    expect(resolvePublicCliCommand(["enable"], {})).toBeUndefined();
    const host = fixture(() =>
      ok({
        publicEntrance: {
          enabled: true,
          listening: true,
          funnel: { enabled: false },
        },
      }),
    );
    expect(await host.run({ action: "public", mode: "status" })).toBe(0);
    expect(host.text()).toContain("Public entrance on");
    expect(host.text()).not.toMatch(/hub|standing in/i);
  });
  it("reads the fronts on another machine, and clearing them", () => {
    expect(
      resolveHubCliCommand(["public", "fronts", "100.101.102.103", "fd7a:115c:a1e0::1"], {}),
    ).toEqual({
      action: "public",
      mode: "fronts",
      addresses: ["100.101.102.103", "fd7a:115c:a1e0::1"],
    });
    expect(resolveHubCliCommand(["public", "fronts"], { clear: true })).toEqual({
      action: "public",
      mode: "fronts",
      addresses: [],
    });
    expect(resolveHubCliCommand(["public", "fronts"], {})).toBeUndefined();
    expect(
      resolveHubCliCommand(["public", "fronts", "100.101.102.103"], { clear: true }),
    ).toBeUndefined();
  });

  it("lists the fronts and says where to point them", async () => {
    const host = fixture((request) =>
      request.path === "/api/desktop/hub/public/fronts"
        ? ok({ status: "changed", fronts: ["100.101.102.103"] })
        : ok({
            publicEntrance: {
              enabled: true,
              listening: true,
              paused: false,
              address: "https://100.90.1.2:41000",
              fronts: ["100.101.102.103"],
              funnel: { enabled: false },
            },
          }),
    );
    expect(
      await host.run({ action: "public", mode: "fronts", addresses: ["100.101.102.103"] }),
    ).toBe(0);
    expect(host.sent[0]).toMatchObject({
      path: "/api/desktop/hub/public/fronts",
      body: { addresses: ["100.101.102.103"] },
    });
    expect(host.text()).toContain("https://100.90.1.2:41000");
    expect(host.text()).toContain("100.101.102.103");
  });

  it("says why a front list was refused", async () => {
    const host = fixture(() => ({
      status: 409,
      body: { status: "refused", kind: "not-a-tailscale-address" },
    }));
    expect(await host.run({ action: "public", mode: "fronts", addresses: ["192.168.1.20"] })).toBe(
      1,
    );
  });

  it("says a front list cannot reach the address family this computer listens on", async () => {
    const host = fixture(() => ({
      status: 409,
      body: { status: "refused", kind: "no-front-in-address-family" },
    }));
    expect(
      await host.run({ action: "public", mode: "fronts", addresses: ["fd7a:115c:a1e0::1"] }),
    ).toBe(1);
    expect(host.errors()).toContain("IPv4");
    expect(host.errors()).toContain("(no-front-in-address-family)");
  });

  it("reads on, off and status with a Funnel port or the person's own front", () => {
    expect(resolveHubCliCommand(["public", "on"], {})).toEqual({
      action: "public",
      mode: "on",
      front: "funnel",
      port: 443,
    });
    expect(resolveHubCliCommand(["public", "on"], { port: "10000" })).toEqual({
      action: "public",
      mode: "on",
      front: "funnel",
      port: 10000,
    });
    expect(resolveHubCliCommand(["public", "on"], { "own-front": true })).toEqual({
      action: "public",
      mode: "on",
      front: "own",
    });
    expect(resolveHubCliCommand(["public", "off"], {})).toEqual({ action: "public", mode: "off" });
    expect(resolveHubCliCommand(["public", "status"], {})).toEqual({
      action: "public",
      mode: "status",
    });
    expect(resolveHubCliCommand(["public", "on"], { port: "8080" })).toBeUndefined();
    expect(resolveHubCliCommand(["public", "on"], { port: "8443" })).toBeUndefined();
    expect(
      resolveHubCliCommand(["public", "on"], { port: "443", "own-front": true }),
    ).toBeUndefined();
    expect(resolveHubCliCommand(["public", "off"], { port: "443" })).toBeUndefined();
    expect(resolveHubCliCommand(["public"], {})).toBeUndefined();
  });

  it("turns the entrance on and then Funnel, and turns both off", async () => {
    const on = fixture((request) =>
      request.path === "/api/desktop/hub/public"
        ? ok({ status: "changed", enabled: true })
        : ok({ status: "changed", enabled: true, port: 443 }),
    );
    expect(await on.run({ action: "public", mode: "on", front: "funnel", port: 443 })).toBe(0);
    expect(on.sent.map((request) => [request.path, request.body])).toEqual([
      ["/api/desktop/hub/public", { enabled: true }],
      ["/api/desktop/hub/public/funnel", { enabled: true, port: 443 }],
    ]);
    expect(on.text()).toContain("Funnel");

    const off = fixture((request) =>
      ok({ status: "changed", enabled: false, ...(request.path.endsWith("funnel") ? {} : {}) }),
    );
    expect(await off.run({ action: "public", mode: "off" })).toBe(0);
    expect(off.sent.map((request) => request.path)).toEqual([
      "/api/desktop/hub/public/funnel",
      "/api/desktop/hub/public",
    ]);
  });

  it("turns only the entrance on for the person's own front and prints where to point it", async () => {
    const host = fixture((request) =>
      request.method === "GET"
        ? ok({
            publicEntrance: {
              enabled: true,
              listening: true,
              address: "http://127.0.0.1:41234",
              funnel: { enabled: false },
            },
          })
        : ok({ status: "changed", enabled: true }),
    );
    expect(await host.run({ action: "public", mode: "on", front: "own" })).toBe(0);
    expect(host.sent.filter((request) => request.method === "POST")).toHaveLength(1);
    expect(host.text()).toContain("http://127.0.0.1:41234");
  });

  it("records the public address of the person's own front, and takes only an https origin", async () => {
    expect(resolveHubCliCommand(["public", "address", "https://octant.example.com"], {})).toEqual({
      action: "public",
      mode: "address",
      url: "https://octant.example.com",
    });
    expect(resolveHubCliCommand(["public", "address", "clear"], {})).toEqual({
      action: "public",
      mode: "address",
    });
    for (const refused of [
      "http://octant.example.com",
      "https://octant.example.com/relay",
      "https://100.64.0.1",
      "https://user@octant.example.com",
    ]) {
      expect(resolveHubCliCommand(["public", "address", refused], {}), refused).toBeUndefined();
    }
    const host = fixture(() =>
      ok({ status: "changed", ownFrontOrigin: "https://octant.example.com" }),
    );
    expect(
      await host.run({ action: "public", mode: "address", url: "https://octant.example.com" }),
    ).toBe(0);
    expect(host.sent[0]).toMatchObject({
      path: "/api/desktop/hub/public/address",
      body: { url: "https://octant.example.com" },
    });
    expect(host.text()).toContain("https://octant.example.com");
  });

  it("says why Funnel was refused", async () => {
    const host = fixture((request) =>
      request.path === "/api/desktop/hub/public"
        ? ok({ status: "changed", enabled: true })
        : { status: 409, body: { status: "refused", kind: "funnel-not-allowed" } },
    );
    expect(await host.run({ action: "public", mode: "on", front: "funnel", port: 443 })).toBe(1);
    expect(host.errors()).toContain("funnel-not-allowed");
  });

  it.each([10000, 8443])(
    "names port %i when Tailscale would not turn Funnel off there",
    async (port) => {
      const host = fixture((request) =>
        request.method === "GET"
          ? ok({
              publicEntrance: {
                enabled: true,
                listening: true,
                funnel: { enabled: true, port },
              },
            })
          : { status: 409, body: { status: "refused", kind: "funnel-off-failed" } },
      );
      expect(await host.run({ action: "public", mode: "off" })).toBe(1);
      expect(host.errors()).toContain(`tailscale funnel --https=${port} off`);
      expect(host.errors()).not.toContain("--https=443");
    },
  );
});

describe("octant hub certificate", () => {
  it("reads the certificate flags and refuses an acknowledgement with anything but --enable", () => {
    expect(resolveHubCliCommand(["certificate"], {})).toEqual({
      action: "certificate",
      mode: "status",
      acknowledgeTransparency: false,
    });
    expect(
      resolveHubCliCommand(["certificate"], { enable: true, "acknowledge-transparency": true }),
    ).toEqual({ action: "certificate", mode: "enable", acknowledgeTransparency: true });
    expect(resolveHubCliCommand(["certificate"], { disable: true })).toEqual({
      action: "certificate",
      mode: "disable",
      acknowledgeTransparency: false,
    });
    expect(resolveHubCliCommand(["certificate"], { enable: true, disable: true })).toBeUndefined();
    expect(
      resolveHubCliCommand(["certificate"], { status: true, "acknowledge-transparency": true }),
    ).toBeUndefined();
    expect(resolveHubCliCommand(["certificate"], { enable: "yes" })).toBeUndefined();
  });

  it("asks nothing of the host and prints the transparency note when --enable comes without the acknowledgement", async () => {
    const host = fixture(() => ok({ status: "enabled" }));

    expect(
      await host.run({ action: "certificate", mode: "enable", acknowledgeTransparency: false }),
    ).toBe(1);

    expect(host.sent).toEqual([]);
    expect(host.errors()).toContain("certificate-transparency logs");
  });

  it("turns the certificate on with the acknowledgement and then asks for it", async () => {
    const host = fixture((request) =>
      ok(
        (request.body as { action?: string } | undefined)?.action === "enable"
          ? { status: "enabled" }
          : { status: "renewed", notAfter: 1 },
      ),
    );

    expect(
      await host.run({ action: "certificate", mode: "enable", acknowledgeTransparency: true }),
    ).toBe(0);

    expect(host.sent.map((request) => request.body)).toEqual([
      { action: "enable", acknowledgedCertificateTransparency: true },
      { action: "renew" },
    ]);
    expect(host.text()).toContain("Tailscale certificate on");
  });

  it("says why the host could not get a certificate", async () => {
    const host = fixture((request) =>
      (request.body as { action?: string } | undefined)?.action === "enable"
        ? ok({ status: "enabled" })
        : { status: 409, body: { status: "refused", kind: "https-not-enabled" } },
    );

    expect(
      await host.run({ action: "certificate", mode: "enable", acknowledgeTransparency: true }),
    ).toBe(1);

    expect(host.errors()).toContain("HTTPS certificates are not turned on");
    expect(host.errors()).toContain("(https-not-enabled)");
  });

  it.each([
    ["invalid-certificate", "did not check out"],
    ["could-not-apply", "could not restart with that certificate"],
  ])("says why the certificate was not installed (%s)", async (kind, sentence) => {
    const host = fixture((request) =>
      (request.body as { action?: string } | undefined)?.action === "enable"
        ? ok({ status: "enabled" })
        : { status: 409, body: { status: "refused", kind } },
    );

    expect(
      await host.run({ action: "certificate", mode: "enable", acknowledgeTransparency: true }),
    ).toBe(1);

    expect(host.errors()).toContain(sentence);
    expect(host.errors()).toContain(`(${kind})`);
  });

  it("turns the certificate off and reports its state", async () => {
    const off = fixture(() => ok({ status: "disabled" }));
    expect(
      await off.run({ action: "certificate", mode: "disable", acknowledgeTransparency: false }),
    ).toBe(0);
    expect(off.sent[0]?.body).toEqual({ action: "disable" });

    const state = fixture(() =>
      ok({ enabled: true, domain: "mini.tail1234.ts.net", renewal: "current" }),
    );
    expect(
      await state.run({ action: "certificate", mode: "status", acknowledgeTransparency: false }),
    ).toBe(0);
    expect(state.sent[0]?.method).toBe("GET");
    expect(state.text()).toContain("Tailscale certificate on");
    expect(state.text()).toContain("mini.tail1234.ts.net");
  });
});

describe("octant hub webhook", () => {
  it("reads create, list, rotate and remove", () => {
    expect(
      resolveHubCliCommand(["webhook", "create"], { scheme: "github", label: "Pushes" }),
    ).toEqual({ action: "webhook", mode: "create", scheme: "github", label: "Pushes" });
    expect(resolveHubCliCommand(["webhook", "create"], {})).toEqual({
      action: "webhook",
      mode: "create",
      scheme: "standard-webhooks",
      label: "Webhook",
    });
    expect(resolveHubCliCommand(["webhook", "list"], {})).toEqual({
      action: "webhook",
      mode: "list",
    });
    expect(resolveHubCliCommand(["webhook", "rotate", "AAAAAAAAAAAAAAAAAAAAAA"], {})).toEqual({
      action: "webhook",
      mode: "rotate",
      endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(resolveHubCliCommand(["webhook", "create"], { scheme: "stripe" })).toEqual({
      action: "webhook",
      mode: "create",
      scheme: "stripe",
      label: "Webhook",
    });
    expect(resolveHubCliCommand(["webhook", "secret", "AAAAAAAAAAAAAAAAAAAAAA"], {})).toEqual({
      action: "webhook",
      mode: "secret",
      endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(resolveHubCliCommand(["webhook", "create"], { scheme: "paypal" })).toBeUndefined();
    expect(resolveHubCliCommand(["webhook", "remove"], {})).toBeUndefined();
  });

  it("reads a signed-body endpoint's header, encoding and prefix, and refuses them for another scheme", () => {
    expect(
      resolveHubCliCommand(["webhook", "create"], {
        scheme: "hmac-sha256",
        label: "Billing",
        "signature-header": "X-Signature",
        "signature-encoding": "base64",
        "signature-prefix": "sha256=",
      }),
    ).toEqual({
      action: "webhook",
      mode: "create",
      scheme: "hmac-sha256",
      label: "Billing",
      signature: { header: "x-signature", encoding: "base64", prefix: "sha256=" },
    });
    expect(
      resolveHubCliCommand(["webhook", "create"], {
        scheme: "hmac-sha256",
        "signature-header": "x-signature",
      }),
    ).toMatchObject({ signature: { header: "x-signature", encoding: "hex", prefix: "" } });
    expect(resolveHubCliCommand(["webhook", "create"], { scheme: "hmac-sha256" })).toBeUndefined();
    expect(
      resolveHubCliCommand(["webhook", "create"], {
        scheme: "github",
        "signature-header": "x-signature",
      }),
    ).toBeUndefined();
  });

  it("refuses a signed-body endpoint whose header the public entrance never passes on, and names it", async () => {
    const host = fixture(() => ok({ status: "created" }));
    expect(
      await host.run({
        action: "webhook",
        mode: "create",
        scheme: "hmac-sha256",
        label: "Billing",
        signature: { header: "x-forwarded-signature", encoding: "hex", prefix: "" },
      }),
    ).toBe(1);
    expect(host.errors()).toContain("drops the x-forwarded-signature header");
    expect(host.sent).toEqual([]);
  });

  it("a new Stripe endpoint prints its path and asks for the secret Stripe shows", async () => {
    const created = fixture(() =>
      ok({
        status: "awaiting-secret",
        endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
        path: "/hooks/AAAAAAAAAAAAAAAAAAAAAA",
      }),
    );
    expect(
      await created.run({ action: "webhook", mode: "create", scheme: "stripe", label: "Payments" }),
    ).toBe(0);
    expect(created.text()).toContain("/hooks/AAAAAAAAAAAAAAAAAAAAAA");
    expect(created.text()).toContain("octant public webhook secret AAAAAAAAAAAAAAAAAAAAAA");
  });

  it("reads Stripe's secret from standard input, never from the command line", async () => {
    const host = fixture(() => ok({ status: "set", published: true }));
    expect(
      await host.run(
        { action: "webhook", mode: "secret", endpointId: "AAAAAAAAAAAAAAAAAAAAAA" },
        Readable.from(["whsec_fromStripe0123456789\n"]),
      ),
    ).toBe(0);
    expect(host.sent[0]).toMatchObject({
      path: "/api/desktop/hub/webhooks/secret",
      body: { endpointId: "AAAAAAAAAAAAAAAAAAAAAA", secret: "whsec_fromStripe0123456789" },
    });
    expect(host.text()).not.toContain("whsec_fromStripe0123456789");
    // The same command sets an hmac-sha256 endpoint's secret, so it names no one sender.
    expect(host.text()).toContain("The endpoint checks its deliveries with this secret now.");
    expect(host.text()).not.toContain("Stripe");
    const empty = fixture(() => ok({ status: "set", published: true }));
    expect(
      await empty.run(
        { action: "webhook", mode: "secret", endpointId: "AAAAAAAAAAAAAAAAAAAAAA" },
        Readable.from([]),
      ),
    ).toBe(1);
    expect(empty.sent).toHaveLength(0);
  });

  it("says why a paste is refused while two replaced secrets are still taken", async () => {
    const host = fixture(() => ({
      status: 409,
      body: { status: "refused", kind: "too-many-replaced-secrets" },
    }));
    expect(
      await host.run(
        { action: "webhook", mode: "secret", endpointId: "AAAAAAAAAAAAAAAAAAAAAA" },
        Readable.from(["whsec_fromStripe0123456789\n"]),
      ),
    ).toBe(1);
    expect(host.errors()).toContain("still holds two replaced secrets");
    expect(host.errors()).toContain("two days after the oldest was replaced");
    expect(host.errors()).toContain("(too-many-replaced-secrets)");
  });

  it("prints a new endpoint's secret once, with its path", async () => {
    const created = fixture(() =>
      ok({
        status: "created",
        endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
        secret: "whsec_c2VjcmV0",
        path: "/hooks/AAAAAAAAAAAAAAAAAAAAAA",
        published: true,
      }),
    );
    expect(
      await created.run({ action: "webhook", mode: "create", scheme: "github", label: "Pushes" }),
    ).toBe(0);
    expect(created.sent[0]).toMatchObject({
      path: "/api/desktop/hub/webhooks/create",
      body: { scheme: "github", label: "Pushes" },
    });
    expect(created.text()).toContain("whsec_c2VjcmV0");
    expect(created.text()).toContain("/hooks/AAAAAAAAAAAAAAAAAAAAAA");
  });
});

describe("octant hub visitor", () => {
  it("allows a binding name without changing the shared thread's scope", () => {
    for (const read of [resolveHubCliCommand, resolvePublicCliCommand]) {
      const current = read(["visitor", "share", "checkout", "thread-1"], {});
      expect(current).toMatchObject({ threadMode: "code", threadId: "thread-1", scope: "read" });
      expect(current).toEqual(read(["visitor", "share", "code", "thread-1"], {}));
      expect(read(["visitor", "share", "unknown", "thread-1"], {})).toBeUndefined();
    }
  });

  it("reads share, list, stop and the switch, and refuses retired comment flags", () => {
    expect(
      resolveHubCliCommand(["visitor", "share", "code", "thread-1"], {
        hours: "48",
      }),
    ).toEqual({
      action: "visitor",
      mode: "share",
      threadMode: "code",
      threadId: "thread-1",
      scope: "read",
      hours: 48,
    });
    expect(
      resolveHubCliCommand(["visitor", "share", "code", "thread-1"], { comment: true }),
    ).toBeUndefined();
    expect(resolveHubCliCommand(["visitor", "share", "chat", "t"], {})).toEqual({
      action: "visitor",
      mode: "share",
      threadMode: "chat",
      threadId: "t",
      scope: "read",
    });
    expect(resolveHubCliCommand(["visitor", "share", "work", "t"], {})).toEqual({
      action: "visitor",
      mode: "share",
      threadMode: "work",
      threadId: "t",
      scope: "read",
    });
    expect(resolveHubCliCommand(["visitor", "list"], {})).toEqual({
      action: "visitor",
      mode: "list",
    });
    expect(resolveHubCliCommand(["visitor", "on"], {})).toEqual({ action: "visitor", mode: "on" });
    expect(resolveHubCliCommand(["visitor", "stop", "AAAAAAAAAAAAAAAAAAAAAA"], {})).toEqual({
      action: "visitor",
      mode: "stop",
      id: "AAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(resolveHubCliCommand(["visitor", "send", "BBBBBBBBBBBBBBBBBBBBBB"], {})).toBeUndefined();
    expect(
      resolveHubCliCommand(["visitor", "dismiss", "BBBBBBBBBBBBBBBBBBBBBB"], {}),
    ).toBeUndefined();
    expect(
      resolveHubCliCommand(["visitor", "share", "code", "t"], { hours: "200" }),
    ).toBeUndefined();
    // A bare --hours names no lifetime, so it is refused rather than read as one hour.
    expect(
      resolveHubCliCommand(["visitor", "share", "code", "t"], { hours: true }),
    ).toBeUndefined();
  });

  it("prints a new link once, with its secret in the fragment", async () => {
    const shared = fixture(() =>
      ok({
        status: "shared",
        linkId: "AAAAAAAAAAAAAAAAAAAAAA",
        url: "/v/AAAAAAAAAAAAAAAAAAAAAA#k=secret",
        expiresAt: 1_800_000_000_000,
        published: true,
      }),
    );
    expect(
      await shared.run({
        action: "visitor",
        mode: "share",
        threadMode: "code",
        threadId: "thread-1",
        scope: "read",
      }),
    ).toBe(0);
    expect(shared.sent[0]).toMatchObject({
      path: "/api/desktop/hub/visitors/share",
      body: { mode: "code", threadId: "thread-1", scope: "read" },
    });
    expect(shared.out.join("")).toContain("Path  /v/AAAAAAAAAAAAAAAAAAAAAA#k=secret");
    expect(shared.out.join("")).toContain("Put your public address in front of this path");
  });

  it("prints a whole link when this computer knows its public address", async () => {
    const url = "https://octant.example.com/v/AAAAAAAAAAAAAAAAAAAAAA#k=secret";
    const shared = fixture(() =>
      ok({
        status: "shared",
        linkId: "AAAAAAAAAAAAAAAAAAAAAA",
        url,
        expiresAt: 1_800_000_000_000,
        published: true,
      }),
    );
    await shared.run({
      action: "visitor",
      mode: "share",
      threadMode: "code",
      threadId: "thread-1",
      scope: "read",
    });
    expect(shared.out.join("")).toContain(`Link  ${url}`);
    expect(shared.out.join("")).not.toContain("Put your public address");
  });
});

describe("octant hub relay", () => {
  it("reads the switch, the list, and a device's allow or forget", () => {
    expect(resolveHubCliCommand(["relay", "on"], {})).toEqual({ action: "relay", mode: "on" });
    expect(resolveHubCliCommand(["relay", "list"], {})).toEqual({ action: "relay", mode: "list" });
    expect(resolveHubCliCommand(["relay", "allow", "device-1"], {})).toEqual({
      action: "relay",
      mode: "allow",
      deviceId: "device-1",
    });
    expect(resolveHubCliCommand(["relay", "allow"], {})).toBeUndefined();
    expect(resolveHubCliCommand(["relay", "on", "extra"], {})).toBeUndefined();
  });

  it("lets one paired device through the relay from this computer's own window route", async () => {
    const allowed = fixture(() => ok({ status: "changed", allowed: true }));
    expect(await allowed.run({ action: "relay", mode: "allow", deviceId: "device-1" })).toBe(0);
    expect(allowed.sent[0]).toMatchObject({
      path: "/api/desktop/hub/relay/devices",
      body: { deviceId: "device-1", allowed: true },
    });
  });
});
