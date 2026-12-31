import { describe, expect, it, vi } from "vitest";
import { createStorageOnline } from "./index";

import { dav } from "./webdav.test-support";

describe("WebDAV storage", () => {
  it("only marks a replacement as dispatched at the PUT, including when its reply is lost", async () => {
    const server = dav();
    const trace: string[] = [];
    let checks = 0;
    const online = createStorageOnline({
      transport: async (url, init) => {
        const method = init.method ?? "GET";
        trace.push(method);
        // Two file checks bracket the read. The third is the final write check.
        if (method === "PROPFIND" && url.endsWith("/report.md") && ++checks === 3)
          throw new DOMException("Timed out checking the revision", "TimeoutError");
        return server.transport(url, init);
      },
    });
    const { id } = await online.connect(server.setup);
    const ref = (await online.list(id)).items[0]!.ref;
    const onDispatch = vi.fn(() => {
      trace.push("dispatched");
    });
    const save = () =>
      online.replace(id, ref, '"1"', Buffer.from("updated"), () => true, onDispatch);
    await expect(save()).rejects.toMatchObject({ reason: "unavailable" });
    expect(onDispatch).not.toHaveBeenCalled();
    expect(server.writes()).toBe(0);
    await expect(
      online.replace(
        id,
        ref,
        '"1"',
        Buffer.from("denied"),
        () => true,
        () => {
          throw new Error("Could not claim this write");
        },
      ),
    ).rejects.toMatchObject({ reason: "unavailable" });
    expect(server.writes()).toBe(0);
    server.loseReply();
    await expect(save()).rejects.toMatchObject({ reason: "unconfirmed" });
    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(trace.slice(-2)).toEqual(["dispatched", "PUT"]);
    expect(server.writes()).toBe(1);
  });
  it("keeps the same resource and checks the strong revision before and after a conditional PUT", async () => {
    const server = dav();
    const online = createStorageOnline({ transport: server.transport });
    const { id } = await online.connect(server.setup);
    const ref = (await online.list(id)).items[0]!.ref;
    const before = await online.read(id, ref);
    expect(before.canRetain).toBe(true);
    const updated = Buffer.from("revision");
    const after = await online.replace(id, ref, before.revision, updated, () => true);
    expect(Buffer.from(after.bytes)).toEqual(updated);
    await expect(
      online.replace(id, ref, before.revision, updated, () => true),
    ).rejects.toMatchObject({ reason: "conflict" });
    server.noStore();
    expect((await online.read(id, ref)).canRetain).toBe(false);
    server.swapped();
    await expect(
      online.replace(id, ref, after.revision, updated, () => true),
    ).rejects.toMatchObject({ reason: "conflict" });
    expect(server.writes()).toEqual(1);
  });
  it("uses exclusive creation and refuses a weak revision or child outside the pinned root", async () => {
    const server = dav();
    const online = createStorageOnline({ transport: server.transport });
    const { id } = await online.connect(server.setup);
    await expect(
      online.create(id, undefined, "copy.md", Buffer.from("copy"), () => true),
    ).resolves.toMatchObject({ revision: '"2"' });
    server.weak();
    const item = (await online.list(id)).items[0]!;
    expect(item.canEdit).toBe(false);
    await expect(
      online.replace(id, item.ref, '"2"', Buffer.from("x"), () => true),
    ).rejects.toThrow();
    server.escape();
    await expect(online.list(id)).rejects.toThrow();
    expect(server.writes()).toEqual(1);
  });
  it("keeps read-only sessions read-only on capable servers and rechecks authority before sending", async () => {
    const server = dav();
    const online = createStorageOnline({ transport: server.transport });
    const { id, canCreate } = await online.connect({ ...server.setup, write: false });
    expect(canCreate).toBe(false);
    await expect(online.list(id, undefined, undefined, () => false)).rejects.toThrow();
    expect(server.transport).toHaveBeenCalledTimes(1);
    expect((await online.list(id)).items[0]?.canEdit).toBe(false);
    await expect(
      online.create(id, undefined, "copy.md", Buffer.from("copy"), () => true),
    ).rejects.toThrow();
    expect(server.writes()).toEqual(0);
  });
});

describe("S3 archive storage", () => {
  it("requires reviewed audience evidence, versioned-only exclusive writes and read-back without retries", async () => {
    let audience = "original";
    let writes = 0;
    const transport = vi.fn(async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toContain("AWS4-HMAC-SHA256");
      if (url.endsWith("?policy=")) return Response.json({ Statement: [{ Effect: "Deny" }] });
      if (url.endsWith("?acl="))
        return new Response(
          '<AccessControlPolicy xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Owner><ID>' +
            audience +
            "</ID></Owner><AccessControlList><Grant><Grantee><ID>" +
            audience +
            "</ID></Grantee></Grant></AccessControlList></AccessControlPolicy>",
        );
      expect(url).toBe("https://storage.invalid/reports/octant/jan.md");
      if (init.method === "PUT") {
        expect(headers.get("if-none-match")).toBe("*");
        if (++writes > 1) throw new Error("Interrupted");
        return new Response(null, { headers: { etag: '"v1"' } });
      }
      return new Response("test", { headers: { etag: '"v1"' } });
    });
    const online = createStorageOnline({ transport });
    const { id } = await online.connect({
      provider: "s3",
      endpoint: "https://storage.invalid",
      region: "region",
      bucket: "reports",
      prefix: "octant",
      accessKey: "id",
      secretKey: "example",
    });
    const send = (key?: string) =>
      online.create(id, undefined, "jan.md", Buffer.from("test"), () => true, key);
    await expect(send()).rejects.toThrow();
    const grant = await online.audience(id);
    expect(grant).toBeTruthy();
    await expect(send(grant)).resolves.toMatchObject({ revision: '"v1"' });
    audience = "changed";
    await expect(send(grant)).rejects.toThrow();
    expect(writes).toBe(1);
    audience = "original";
    await expect(send(grant)).rejects.toMatchObject({ reason: "unconfirmed" });
    expect(writes).toBe(2);
  });
});
