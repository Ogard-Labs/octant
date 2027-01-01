import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { noteIssuedSecret } from "../../process/secretRedaction";
import { visitBoundedXml } from "../../preview/previewOfficeXml";
import {
  bounded,
  digest,
  encodedPath,
  json,
  listedSegment,
  parseRecord,
  requireStorage,
  segment,
  type IO,
  type Item,
  type Location,
} from "./transport";

const loginEndpoint =
  "https://id.jottacloud.com/auth/realms/jottacloud/protocol/openid-connect/token";
const customerEndpoint = "https://api.jottacloud.com/account/v1/customer";

function secret(value: unknown) {
  requireStorage(typeof value === "string" && /^[!-~]{1,16384}$/.test(value));
  noteIssuedSecret(value);
  return value;
}

async function exchange(io: IO, form: Record<string, string>) {
  const response = await io.send(loginEndpoint, {
    method: "POST",
    body: new URLSearchParams({ client_id: "jottacli", ...form }),
  });
  const body = await json(response, 65536);
  const bearer = "Bearer " + secret(body.access_token);
  const refresh = secret(body.refresh_token);
  requireStorage(
    typeof body.expires_in === "number" &&
      Number.isSafeInteger(body.expires_in) &&
      body.expires_in > 0,
  );
  const account = await json(
    await io.send(customerEndpoint, { headers: { authorization: bearer } }),
    65536,
  );
  return {
    bearer,
    refresh,
    expires: Date.now() + body.expires_in * 1000,
    username: segment(account.username),
  };
}

function children(xml: Uint8Array, base: string, mount: boolean): Item[] {
  const items: Item[] = [];
  let count = 0;
  visitBoundedXml(
    xml,
    mount ? "?:mountPoint" : "?:folder",
    {
      open(name, attrs, parent, depth) {
        if (depth === 0) requireStorage(!attrs.has("deleted"));
        if (depth !== 2 || attrs.has("deleted")) return;
        const folder = name === "?:folder" && parent === "?:folders";
        if (!folder && !(name === "?:file" && parent === "?:files")) return;
        requireStorage(++count <= 1600);
        const title = listedSegment(attrs.get("name"));
        if (!title) return;
        const key = base + "/" + encodeURIComponent(title);
        const uuid = attrs.get("uuid");
        items.push({
          key,
          name: title,
          folder,
          canEdit: false,
          ...(uuid ? { identity: uuid } : {}),
        });
      },
    },
    new Map(),
  );
  return items;
}

function metadata(xml: Uint8Array, item: Item) {
  let revision: string | undefined;
  let size: number | undefined;
  visitBoundedXml(
    xml,
    "?:file",
    {
      open(_name, attrs, _parent, depth) {
        if (!depth)
          requireStorage(
            !attrs.has("deleted") &&
              attrs.get("name") === item.name &&
              (!item.identity || attrs.get("uuid") === item.identity),
          );
      },
      close(name, text, parent) {
        if (parent !== "?:currentRevision") return;
        if (name === "?:number") revision = text;
        if (name === "?:size") size = Number(text);
        if (name === "?:state") requireStorage(text === "COMPLETED");
      },
    },
    new Map(),
  );
  requireStorage(
    revision &&
      size !== undefined &&
      Number.isSafeInteger(size) &&
      size >= 0 &&
      size <= 8 * 1024 * 1024,
  );
  return { revision, size };
}

type Setup = Extract<StorageOnlineSetup, { provider: "jottacloud" }>;

// The personal login token contains a discovery URL. Never request it. The
// authenticated customer, not the login hint, supplies the JFS user component.
export interface JottaSession {
  readonly provider: "jottacloud";
  readonly username: string;
  readonly mount: Setup["mount"];
  readonly root: string;
  readonly refresh: string;
}
export async function jottacloud(
  io: IO,
  setup: Setup | JottaSession,
  persist?: (value: JottaSession) => Promise<void>,
): Promise<Location> {
  const path = encodedPath(setup.root);
  const { mount, root } = setup;
  async function loginSession() {
    if ("refresh" in setup) {
      const value = await exchange(io, {
        grant_type: "refresh_token",
        refresh_token: secret(setup.refresh),
      });
      requireStorage(value.username === setup.username, "reconnect");
      return value;
    }
    const login = parseRecord(Buffer.from(secret(setup.token), "base64url").toString("utf8"));
    requireStorage(
      typeof login.username === "string" &&
        login.username.length > 0 &&
        login.username.length <= 256,
    );
    return exchange(io, {
      grant_type: "password",
      username: login.username,
      password: secret(login.auth_token),
      scope: "openid offline_access",
    });
  }
  let session = await loginSession();
  requireStorage(io.live());
  await persist?.({
    provider: "jottacloud",
    username: session.username,
    mount,
    root,
    refresh: session.refresh,
  });
  const { username } = session;
  const base =
    "https://jfs.jottacloud.com/jfs/" +
    encodeURIComponent(username) +
    "/Jotta/" +
    mount +
    (path ? "/" + path : "");
  let renewing: Promise<void> | undefined;
  async function get(io: IO, key: string, bytes = false) {
    requireStorage(key === base || key.startsWith(base + "/"));
    if (session.expires <= Date.now() + 60_000) {
      renewing ??= exchange(io, { grant_type: "refresh_token", refresh_token: session.refresh })
        .then(async (next) => {
          requireStorage(io.live() && next.username === username, "reconnect");
          await persist?.({ provider: "jottacloud", username, mount, root, refresh: next.refresh });
          requireStorage(io.live());
          session = next;
        })
        .finally(() => {
          renewing = undefined;
        });
      await renewing;
    }
    return bounded(
      await io.send(key + (bytes ? "?mode=bin" : ""), {
        headers: { authorization: session.bearer },
      }),
    );
  }
  return {
    accountKey: "jottacloud/" + username,
    label:
      "Jottacloud · " + username + " · " + mount + (path ? "/" + decodeURIComponent(path) : ""),
    canCreate: false,
    async list(io, folder) {
      const key = folder?.key ?? base;
      return { items: children(await get(io, key), key, !folder && !path) };
    },
    async read(io, item) {
      const before = metadata(await get(io, item.key), item);
      const bytes = await get(io, item.key, true);
      const after = metadata(await get(io, item.key), item);
      requireStorage(
        before.revision === after.revision &&
          before.size === bytes.length &&
          after.size === bytes.length,
        "conflict",
      );
      return {
        bytes,
        revision: digest(before.revision + ":" + digest(bytes)),
        canEdit: false,
        canRetain: false,
      };
    },
  };
}
