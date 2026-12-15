import { decodeShellSettingsReplacement, type MobileThreadViews } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { describe, expect, it, vi } from "vitest";
import { readMobileThreadViews, saveMobileThreadViews, type MobileRemoteTransport } from "./index";

const empty: MobileThreadViews = { filters: [], hidden: { projects: [], activity: [] } };
const views: MobileThreadViews = {
  filters: [{ name: "Daily", projectIds: ["one", "two"], mode: "code" }],
  hidden: { projects: ["branch", "age"], activity: ["computer"] },
};
const settings = defaultShellSettings();
const hostId = "77000000-0000-4000-8000-0000000000ff";

describe("mobile thread views on a paired computer", () => {
  it("shares views between devices and refuses a stale edit before it can overwrite them", async () => {
    let current = { settings, version: 4 };
    const connect = () => ({
      hostId,
      authenticatedFetch: vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (request) => {
        if (request.method === "GET") return Response.json(current);
        const update = decodeShellSettingsReplacement(JSON.parse(String(request.body)));
        expect(update.expectedVersion).toBe(current.version);
        current = { settings: update.settings, version: current.version + 1 };
        return Response.json({ kind: "settings-replaced", ...current });
      }),
    });
    const phone = connect();
    const tablet = connect();
    const original = await readMobileThreadViews(tablet);
    expect(original).toEqual(empty);
    await expect(saveMobileThreadViews(phone, empty, views)).resolves.toEqual(views);
    await expect(saveMobileThreadViews(tablet, original, empty)).rejects.toMatchObject({
      category: "stale",
    });
    expect(tablet.authenticatedFetch.mock.calls.map(([request]) => request.method)).toEqual([
      "GET",
      "GET",
    ]);
    await expect(readMobileThreadViews(tablet)).resolves.toEqual(views);
  });

  it("refuses to overwrite a replaced view with the same name and selection", async () => {
    const replacement = { ...views, filters: views.filters.map((f) => ({ ...f, id: hostId })) };
    const transport = {
      hostId,
      authenticatedFetch: vi.fn(async () =>
        Response.json({ settings: { ...settings, mobileThreadViews: replacement }, version: 5 }),
      ),
    };
    await expect(saveMobileThreadViews(transport, views, empty)).rejects.toMatchObject({
      category: "stale",
    });
    expect(transport.authenticatedFetch).toHaveBeenCalledTimes(1);
  });

  it("keeps unrelated settings from a fresh read and compares selections independent of order", async () => {
    const previous: MobileThreadViews = {
      hidden: { activity: ["computer"], projects: ["age", "branch"] },
      filters: [{ mode: "code", name: "Daily", projectIds: ["two", "one"] }],
    };
    const latest = {
      ...settings,
      replyDetail: "high",
      futureSetting: 42,
      mobileThreadViews: views,
    };
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json({ version: 7, settings: latest }))
      .mockResolvedValueOnce(
        Response.json({
          kind: "settings-replaced",
          settings: { ...latest, mobileThreadViews: empty },
          version: 8,
        }),
      );
    await expect(
      saveMobileThreadViews({ hostId, authenticatedFetch }, previous, empty),
    ).resolves.toEqual(empty);
    expect(authenticatedFetch.mock.calls[0]?.[0]).toEqual({
      method: "GET",
      path: "/api/shell/settings",
    });
    const post = authenticatedFetch.mock.calls[1]?.[0];
    expect(post).toMatchObject({
      method: "POST",
      path: "/api/shell/settings",
      contentType: "application/json",
    });
    expect(JSON.parse(String(post?.body))).toEqual({
      expectedVersion: 7,
      settings: { ...latest, mobileThreadViews: empty },
    });
  });

  it.each([401, 403])(
    "never treats a refused read (%i) as defaults or tries to write after it",
    async (status) => {
      const authenticatedFetch = vi.fn(async () => new Response(null, { status }));
      const device = { hostId, authenticatedFetch };
      await expect(readMobileThreadViews(device)).rejects.toMatchObject({ category: "rejected" });
      await expect(saveMobileThreadViews(device, empty, views)).rejects.toMatchObject({
        category: "rejected",
      });
      expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps device-local identifiers out of the replacement even when passed by a caller", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () =>
      Response.json({ settings, version: 7 }),
    );
    const local = { ...views, hostId };
    await expect(
      saveMobileThreadViews({ hostId, authenticatedFetch }, empty, local),
    ).rejects.toMatchObject({ category: "rejected" });
    expect(authenticatedFetch).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("reports a version race or an older computer that ignores the field without retrying", async () => {
    for (const [response, category] of [
      [new Response(null, { status: 409 }), "stale"],
      [Response.json({ kind: "settings-replaced", settings, version: 8 }), "incompatible"],
      [
        Response.json({
          kind: "settings-replaced",
          settings: { ...settings, mobileThreadViews: views },
          version: 7,
        }),
        "incompatible",
      ],
      [
        Response.json({
          kind: "settings-replaced",
          settings: { ...settings, mobileThreadViews: empty },
          version: 8,
        }),
        "incompatible",
      ],
    ] as const) {
      const authenticatedFetch = vi
        .fn<MobileRemoteTransport["authenticatedFetch"]>()
        .mockResolvedValueOnce(Response.json({ settings, version: 7 }))
        .mockResolvedValueOnce(response);
      await expect(
        saveMobileThreadViews({ hostId, authenticatedFetch }, empty, views),
      ).rejects.toMatchObject({ category });
      expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    }
  });
});
