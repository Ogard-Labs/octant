import { describe, expect, it, vi } from "vitest";
import { createStorageOnline } from "./index";

const token = Buffer.from(
  JSON.stringify({
    username: "login",
    auth_token: "one-time",
    well_known_link: "https://ignored.invalid",
  }),
).toString("base64url");
const setup = { provider: "jottacloud", token, mount: "Sync", root: "Demo" } as const;
const listing =
  '<folder name="Demo"><folders><folder name="Reports"/></folders><files><file name="A &amp; B.md" uuid="file"/><file name="deleted.md" deleted="true"/></files></folder>';
const file =
  '<file name="A &amp; B.md" uuid="file"><currentRevision><number>1</number><size>4</size><state>COMPLETED</state></currentRevision></file>';
function jota(fetchExtra?: (url: string, init: RequestInit) => Response | undefined) {
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    const extra = fetchExtra?.(url, init);
    if (extra) return extra;
    if (url.startsWith("https://id.jottacloud.com/"))
      return Response.json({ access_token: "access", expires_in: 3600, refresh_token: "refresh" });
    if (url === "https://api.jottacloud.com/account/v1/customer")
      return Response.json({ username: "verified" });
    if (url === "https://jfs.jottacloud.com/jfs/verified/Jotta/Sync/Demo")
      return new Response(listing);
    if (url.endsWith("A%20%26%20B.md")) return new Response(file);
    if (url.endsWith("A%20%26%20B.md?mode=bin")) return new Response("test");
    throw new Error("Unexpected request.");
  });
  return { online: createStorageOnline({ transport }), transport };
}

describe("online storage", () => {
  it("uses the verified JFS account and an opaque read-only selection inside the chosen root", async () => {
    const { online, transport } = jota();
    const profile = await online.connect(setup);
    expect(profile.canCreate).toBe(false);
    const page = await online.list(profile.id);
    expect(page.items.map((item) => item.name)).toEqual(["Reports", "A & B.md"]);
    const ref = page.items[1]!.ref;
    expect(ref).not.toContain("verified");
    const read = await online.read(profile.id, ref);
    expect(Buffer.from(read.bytes).toString()).toBe("test");
    expect(read.canEdit).toBe(false);
    const count = transport.mock.calls.length;
    await expect(
      online.replace(profile.id, ref, read.revision, read.bytes, () => true),
    ).rejects.toThrow();
    await expect(online.read(profile.id, "../file")).rejects.toThrow();
    await online.disconnect(profile.id);
    await expect(online.read(profile.id, ref)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(count);
    expect(
      transport.mock.calls.every(
        ([url, init]) => !url.includes("ignored") && init.redirect === "error",
      ),
    ).toBe(true);
  });
  it("refuses traversal before token exchange and never falls back to the login username", async () => {
    const { online, transport } = jota((url) =>
      url.includes("customer") ? new Response("denied", { status: 403 }) : undefined,
    );
    await expect(online.connect({ ...setup, root: "../../Archive" })).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    await expect(online.connect(setup)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("skips unsupported JFS names without losing readable siblings or accepting traversal", async () => {
    const { online, transport } = jota();
    const { id } = await online.connect(setup);
    const withSibling = (name: string) =>
      transport.mockResolvedValueOnce(
        new Response(listing.replace("<files>", '<files><file name="' + name + '"/>')),
      );
    for (const name of ["report%20final.pdf", "trailing.md ", "back\\slash.md"]) {
      withSibling(name);
      const { items } = await online.list(id);
      expect(items.map((item) => item.name)).toEqual(["Reports", "A & B.md"]);
      expect(Buffer.from((await online.read(id, items[1]!.ref)).bytes).toString()).toBe("test");
    }
    for (const name of ["..", "../out", "..\\out", "%2e%2e%2fout"]) {
      withSibling(name);
      await expect(online.list(id)).rejects.toThrow();
    }
  });
  it("withdraws a listing while awaiting the network and never follows redirects", async () => {
    const { online, transport } = jota();
    const profile = await online.connect(setup);
    const pending = Promise.withResolvers<Response>();
    transport.mockReturnValueOnce(pending.promise);
    const read = online.list(profile.id);
    await online.disconnect(profile.id);
    pending.resolve(new Response(listing));
    await expect(read).rejects.toThrow();
    const redirect = jota(() => Response.redirect("https://ignored.invalid"));
    await expect(redirect.online.connect(setup)).rejects.toThrow();
    expect(redirect.transport).toHaveBeenCalledTimes(1);
  });
});

function memory() {
  const values = new Map<string, unknown>();
  const vault = {
    read: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    remove: async (key: string) => {
      values.delete(key);
    },
  };
  return { values, vault };
}

it("restores only explicitly remembered accounts and linked items, without retaining personal login tokens", async () => {
  const { values, vault } = memory();
  const { transport } = jota();
  const open = () => createStorageOnline({ vault, transport });
  const online = open();
  const temporary = await online.connect(setup);
  await online.disconnect(temporary.id);
  expect(values.size).toBe(0);
  const { id } = await online.connect({ ...setup, remember: true });
  const { items } = await online.list(id);
  const ref = items[1]!.ref;
  await online.read(id, ref);
  expect(JSON.stringify([...values])).not.toContain(token);
  expect(values.get("storage-items-" + id)).toEqual([]);
  await online.rememberItem(id, ref);
  online.close();
  const count = transport.mock.calls.length;
  const restarted = open();
  expect(transport).toHaveBeenCalledTimes(count);
  await restarted.restore(id);
  expect(String(transport.mock.calls[count]?.[1].body)).toContain("grant_type=refresh_token");
  expect((await restarted.read(id, ref)).bytes).toEqual(new Uint8Array(Buffer.from("test")));
  await restarted.forgetItem(id, ref);
  restarted.close();
  const last = open();
  await last.restore(id);
  await expect(last.read(id, ref)).rejects.toThrow();
  await last.disconnect(id);
  expect(values.size).toBe(0);
});

it("rejects a changed account on refresh, including simultaneous reads", async () => {
  let account = "verified";
  const { transport } = jota((url) =>
    url.includes("customer")
      ? Response.json({ username: account })
      : url.includes("id.jottacloud.com")
        ? Response.json({ access_token: "a", expires_in: 1, refresh_token: "r" })
        : undefined,
  );
  const online = createStorageOnline({ transport });
  const { id } = await online.connect(setup);
  account = "other";
  await Promise.all([
    expect(online.list(id)).rejects.toThrow(),
    expect(online.list(id)).rejects.toThrow(),
  ]);
  expect(transport.mock.calls.filter(([url]) => url.includes("id.jotta"))).toHaveLength(2);
  expect(transport.mock.calls.some(([url]) => url.includes("jfs."))).toBe(false);
});

it("pages once per host-issued cursor and rejects forged children, redirects and over-limit data", async () => {
  const directory =
    "<folder><files>" +
    Array.from({ length: 101 }, (_, n) => '<file name="' + n + '.md"/>').join("") +
    "</files></folder>";
  const { online, transport } = jota();
  const { id } = await online.connect(setup);
  transport.mockResolvedValueOnce(new Response(directory));
  const first = await online.list(id);
  expect(first.items).toHaveLength(100);
  expect(first.cursor).toBeTruthy();
  const second = await online.list(id, undefined, first.cursor);
  expect(second.items).toHaveLength(1);
  await expect(online.list(id, undefined, first.cursor)).rejects.toThrow();
  for (const xml of [
    '<folder><files><file name="../out"/></files></folder>',
    "<!DOCTYPE folder><folder/>",
  ]) {
    transport.mockResolvedValueOnce(new Response(xml));
    await expect(online.list(id)).rejects.toThrow();
  }
  transport.mockResolvedValueOnce(new Response("x", { headers: { "content-length": "8388609" } }));
  await expect(online.list(id)).rejects.toThrow();
});

it("retires a cancelled setup during credential persistence and rejects work after the host closes", async () => {
  const { transport } = jota();
  const { values, vault } = memory();
  const controller = new AbortController();
  const online = createStorageOnline({
    transport,
    vault: {
      ...vault,
      async put(key, value) {
        await vault.put(key, value);
        if (key.startsWith("storage-credentials-")) controller.abort();
      },
    },
  });
  await expect(online.connect({ ...setup, remember: true }, controller.signal)).rejects.toThrow();
  expect(values.size).toBe(0);
  const count = transport.mock.calls.length;
  online.close();
  await expect(online.connect(setup)).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(count);
});
