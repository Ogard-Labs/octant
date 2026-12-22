import { Schema } from "effect";
import { htmlToText } from "../harness/nativeHarnessWebFetch";
import { readBoundedResponseBody } from "./boundedResponseBody";

export interface GraphAccess {
  readonly service: string;
  readonly account: string;
  readonly tenant: string;
  readonly generation: number;
  readonly consent: string;
  readonly grant: string;
}

interface Graph {
  readonly active: () => GraphAccess | undefined;
  readonly send: (request: Request, access: GraphAccess) => Response;
}

type AttachmentResult =
  | { readonly outcome: "refused" | "unsupported" | "files-required" }
  | { readonly outcome: "read-only"; readonly bytes: Uint8Array };

const me = "https://graph.microsoft.com/v1.0/me";
const isDrive = Schema.is(Schema.Struct({ id: Schema.NonEmptyString }));
const isFolders = Schema.is(
  Schema.Struct({
    value: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, displayName: Schema.String })),
  }),
);
const isPage = Schema.is(
  Schema.Struct({
    value: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, subject: Schema.String })),
    "@odata.nextLink": Schema.optional(Schema.NonEmptyString),
  }),
);
const isMessage = Schema.is(
  Schema.Struct({
    id: Schema.NonEmptyString,
    body: Schema.Struct({ contentType: Schema.Literals(["text", "html"]), content: Schema.String }),
    attachments: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        "@odata.type": Schema.NonEmptyString,
      }),
    ),
  }),
);

/** Offline only. The fixture supplies both the current grant and the entire transport. */
function reader(selected: GraphAccess, graph: Graph, permission: "Mail.Read" | "Files.Read") {
  function authorized() {
    const active = graph.active();
    const supported =
      permission === "Files.Read"
        ? selected.service === "Files"
        : selected.service === "Outlook.com" || selected.service === "Exchange Online";
    if (
      supported &&
      active?.consent === "granted" &&
      active.grant === permission &&
      active.service === selected.service &&
      active.account === selected.account &&
      active.tenant === selected.tenant &&
      active.generation === selected.generation
    )
      return active;
    return undefined;
  }

  async function bytes(url: string) {
    const access = authorized();
    if (!access) return undefined;
    try {
      const reply = graph.send(new Request(url, { method: "GET", redirect: "error" }), access);
      if (reply.status !== 200 || reply.redirected) return undefined;
      const content = await readBoundedResponseBody(reply, 1024 * 1024, "Graph fixture too large.");
      return authorized() ? content : undefined;
    } catch {
      return undefined;
    }
  }

  async function json(url: string): Promise<unknown> {
    const content = await bytes(url);
    if (!content) return undefined;
    try {
      return JSON.parse(new TextDecoder().decode(content));
    } catch {
      return undefined;
    }
  }

  return { authorized, bytes, json };
}

export async function browseDrive(selected: GraphAccess, graph: Graph) {
  const files = reader(selected, graph, "Files.Read");
  return isDrive(await files.json(`${me}/drive`));
}

function validId(id: string) {
  return /^[A-Za-z0-9_=-]+$/.test(id);
}

export function outlookMailbox(selected: GraphAccess, graph: Graph) {
  const mail = reader(selected, graph, "Mail.Read");

  async function folders() {
    const result = await mail.json(`${me}/mailFolders`);
    if (!isFolders(result) || "@odata.nextLink" in result) return undefined;
    return result.value.map(({ id, displayName }) => ({ id, displayName }));
  }

  async function search(folder: string, query: string) {
    if (!validId(folder) || !query.trim()) return undefined;
    const term = encodeURIComponent(JSON.stringify(query));
    const initial = `${me}/mailFolders/${folder}/messages?$select=id,subject&$search=${term}`;
    const prefix = initial + "&$skiptoken=";
    const results: Array<{ readonly id: string; readonly subject: string }> = [];
    const visited = new Set<string>();
    let url = initial;
    while (visited.size < 16 && !visited.has(url)) {
      visited.add(url);
      const page = await mail.json(url);
      if (!isPage(page)) return undefined;
      for (const { id, subject } of page.value) results.push({ id, subject });
      const next = page["@odata.nextLink"];
      if (next === undefined) return results;
      // In this fixture only the opaque cursor can change, never origin, folder or search.
      if (!next.startsWith(prefix) || !validId(next.slice(prefix.length))) return undefined;
      url = next;
    }
    return undefined;
  }

  async function message(id: string) {
    if (!validId(id)) return undefined;
    const url = `${me}/messages/${id}`;
    const reply = await mail.json(`${url}?$expand=attachments($select=id,name)`);
    if (!isMessage(reply) || reply.id !== id || "attachments@odata.nextLink" in reply)
      return undefined;
    const attachments = new Map(reply.attachments.map((item) => [item.id, item]));
    if (attachments.size !== reply.attachments.length) return undefined;

    return {
      text: reply.body.contentType === "html" ? htmlToText(reply.body.content) : reply.body.content,
      attachments: reply.attachments.map(({ id, name }) => ({ id, name })),
      async open(attachmentId: string): Promise<AttachmentResult> {
        const item = attachments.get(attachmentId);
        if (!item || !validId(attachmentId) || !mail.authorized()) return { outcome: "refused" };
        switch (item["@odata.type"]) {
          case "#microsoft.graph.referenceAttachment":
            return { outcome: "files-required" };
          case "#microsoft.graph.fileAttachment": {
            const bytes = await mail.bytes(`${url}/attachments/${attachmentId}/$value`);
            return bytes ? { outcome: "read-only", bytes } : { outcome: "refused" };
          }
          default:
            return { outcome: "unsupported" };
        }
      },
    };
  }

  return { folders, search, message };
}
