import { expect, vi } from "vitest";
export function dav() {
  const setup = {
    provider: "webdav",
    endpoint: "https://host.invalid/root/",
    username: "user",
    password: "example",
    write: true,
  } as const;
  let revision = '"1"';
  let body = "report";
  let retention = true;
  let swapped = false;
  let writes = 0;
  let loseReply = false;
  let weak = false;
  let escaped = false;
  function resource(name: string, id: number) {
    const tag = weak ? "W/" + revision : revision;
    return (
      "<d:response><d:href>/root/" +
      name +
      "</d:href><d:propstat><d:prop><d:resourcetype>" +
      (name ? "" : "<d:collection/>") +
      "</d:resourcetype><o:fileid>" +
      id +
      "</o:fileid><d:getetag>" +
      tag +
      "</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"
    );
  }
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toMatch(/^Basic /);
    expect(url.startsWith(setup.endpoint)).toBe(true);
    const name = url.slice(setup.endpoint.length);
    if (init.method === "PROPFIND") {
      const self = resource(name, name ? (swapped ? 3 : 2) : 1);
      const child =
        headers.get("depth") === "1" ? resource(escaped ? "../wrong.md" : "report.md", 2) : "";
      return new Response(
        '<d:multistatus xmlns:d="DAV:" xmlns:o="http://owncloud.org/ns">' +
          self +
          child +
          "</d:multistatus>",
        { status: 207 },
      );
    }
    if (init.method === "PUT") {
      writes++;
      if (name === "report.md" && headers.get("if-match") !== revision)
        return new Response(null, { status: 412 });
      if (name !== "report.md" && headers.get("if-none-match") !== "*")
        return new Response(null, { status: 400 });
      body = Buffer.from(init.body as Uint8Array).toString();
      revision = '"' + (writes + 1) + '"';
      if (loseReply) {
        loseReply = false;
        throw new Error("Simulated lost response after conditional commit.");
      }
      return new Response(null, {
        status: name === "report.md" ? 204 : 201,
        headers: { etag: revision },
      });
    }
    return new Response(body, {
      headers: { etag: revision, "cache-control": retention ? "private" : "private, no-store" },
    });
  });
  return {
    setup,
    transport,
    writes: () => writes,
    contents: () => body,
    noStore: () => {
      retention = false;
    },
    loseReply: () => {
      loseReply = true;
    },
    swapped: () => {
      swapped = true;
    },
    weak: () => {
      weak = true;
    },
    escape: () => {
      escaped = true;
    },
  };
}
