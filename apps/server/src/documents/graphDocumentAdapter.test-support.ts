import { randomUUID } from "node:crypto";
import { buildXlsxFixture } from "../preview/previewTestFixtures";
import type { CloudDocumentAccess, CloudDocumentSource } from "./cloudDocumentTypes";
import { createGraphDocumentAdapter } from "./graphDocumentAdapter";

export const consumer = "9188040d-6c67-4c5b-b112-36a304b66dad";
export const tenant = "af063058-9ec7-45ee-93ac-77a461096df1";
export const signal = new AbortController().signal;
export const book = buildXlsxFixture([["January", "25"]]);
export const files: CloudDocumentAccess = {
  connectionId: randomUUID(),
  generation: 1,
  plan: false,
  permission: "read-write",
  condition: "none",
  exclusiveCreate: true,
  source: {
    route: "microsoft",
    service: "onedrive",
    tenant,
    account: "work-user",
    kind: "folder",
    item: "folder",
    drive: "b!work",
  },
  sharePointHost: "example-my.sharepoint.com",
};
export const mail: CloudDocumentAccess = {
  connectionId: randomUUID(),
  generation: 2,
  plan: false,
  permission: "read-only",
  condition: "none",
  exclusiveCreate: false,
  source: {
    route: "microsoft",
    service: "outlook",
    tenant,
    account: "work-user",
    mailbox: "Exchange Online",
    kind: "folder",
    item: "root",
  },
};
export function at(
  access: CloudDocumentAccess,
  location: Partial<CloudDocumentSource>,
): CloudDocumentAccess {
  return { ...access, source: { ...access.source, ...location } };
}

export const item = {
  id: "book!1",
  name: "Budget.xlsx",
  parentReference: { driveId: "b!work", id: "folder" },
  file: {},
  size: book.byteLength,
  eTag: '"1"',
};
export const selected = at(files, { kind: "document", item: item.id });
export function content(bytes = book) {
  return new Response(new Uint8Array(bytes));
}
export function graph(
  reply: (request: Request, index: number) => Response | Promise<Response>,
  active: (access: CloudDocumentAccess) => boolean = () => true,
) {
  const calls: Request[] = [];
  const retired: CloudDocumentAccess[] = [];
  const adapter = createGraphDocumentAdapter({
    unauthorized: (access) => retired.push(access),
    access: async (access) => (active(access) ? "fixture-" + access.source.service : undefined),
    fetch: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const request = new Request(input, init);
        calls.push(request);
        return reply(request, calls.length - 1);
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  });
  return { adapter, calls, retired };
}
