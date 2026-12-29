import {
  CONNECT_SHARED_MAX_FILE_BYTES,
  decodeConnectSharedStatement,
  isConnectInvitationName,
  isConnectSharedId,
} from "@octant/contracts/connect-shared";
import {
  CONNECT_SHARED_ROUTES,
  decodeConnectInvitationAnswerRequest,
  decodeConnectInvitationRequest,
  decodeConnectSharedAddRequest,
  decodeConnectSharedAskSealRequest,
  decodeConnectSharedSealRequest,
  decodeConnectSharedStopRequest,
} from "@octant/contracts/connect-shared-store";
import { CONNECT_LIBRARY_MAX_SENT_BYTES } from "@octant/contracts/connect-library-store";
import type { Shares } from "./shared.ts";
import { exactly, lengthOf, Refused, type SignedRequests, whole } from "./signedRequests.ts";
import type { StoredEntry } from "./store.ts";

/** Anything that is asked for with it but entries of a book and files. */
const MOST_ASKED_BYTES = 256 * 1024;
/** Whoever reads JSON of some length takes about three times as long for it as for a file. */
const JSON_TAKES = 3;

const PATHS: ReadonlySet<string> = new Set(Object.values(CONNECT_SHARED_ROUTES));
const DIGEST = /^[0-9a-f]{64}$/;

/** What a computer asks about what people share with each other. */
export class SharedApi {
  readonly #shares: Shares;
  readonly #requests: SignedRequests;

  constructor(options: { readonly shares: Shares; readonly requests: SignedRequests }) {
    this.#shares = options.shares;
    this.#requests = options.requests;
  }

  /** Undefined when no route here has that path. */
  async handle(request: Request, url: URL, client: string): Promise<Response | undefined> {
    if (!PATHS.has(url.pathname)) return undefined;
    return this.#requests.handle(client, () => this.#route(request, url, client));
  }

  async #route(request: Request, url: URL, client: string): Promise<Response | undefined> {
    const requests = this.#requests;
    const shares = this.#shares;
    /** Who asks and what for, once its account may ask so much more. */
    const asked = async (names: ReadonlyArray<string>, about?: "all") => {
      const entry = requests.signedBy(request, url, client);
      const values = exactly(url, names);
      await this.#spend(entry, about);
      return { entry, values };
    };
    const sent = async <A>(decode: (value: unknown) => A, most = MOST_ASKED_BYTES) => {
      const { entry } = await asked([]);
      await requests.spend(entry, lengthOf(request, most) * JSON_TAKES);
      return { entry, said: await requests.read(request, entry, most, decode) };
    };

    switch (`${request.method} ${url.pathname}`) {
      case `GET ${CONNECT_SHARED_ROUTES.shares}`: {
        const { entry } = await asked([], "all");
        return requests.answer(entry, shares.state(entry));
      }

      case `PUT ${CONNECT_SHARED_ROUTES.card}`: {
        const { entry, said } = await sent(decodeConnectSharedStatement);
        return requests.answer(entry, shares.setCard(entry, said));
      }

      case `GET ${CONNECT_SHARED_ROUTES.book}`: {
        const { entry, values } = await asked(["share", "after"]);
        const [share = "", after = ""] = values;
        return requests.answer(entry, shares.read(entry, shareOf(share), whole(after, 0)));
      }

      case `POST ${CONNECT_SHARED_ROUTES.book}`: {
        const { entry, said } = await sent(
          decodeConnectSharedAddRequest,
          CONNECT_LIBRARY_MAX_SENT_BYTES,
        );
        await this.#spend(entry, said.share);
        return requests.answer(entry, await shares.add(entry, said));
      }

      case `GET ${CONNECT_SHARED_ROUTES.people}`: {
        const { entry, values } = await asked(["share"]);
        return requests.answer(entry, shares.people(entry, shareOf(values[0])));
      }

      case `GET ${CONNECT_SHARED_ROUTES.file}`: {
        const { entry, values } = await asked(["share", "file"]);
        const found = await shares.file(entry, shareOf(values[0]), digestOf(values[1]));
        if (found.status === "refused") throw new Refused(found.kind);
        return requests.stream(entry, found.pieces);
      }

      case `PUT ${CONNECT_SHARED_ROUTES.file}`: {
        const { entry, values } = await asked(["share", "file"]);
        return this.#addFile(request, entry, shareOf(values[0]), digestOf(values[1]));
      }

      case `POST ${CONNECT_SHARED_ROUTES.seal}`: {
        const { entry, said } = await sent(decodeConnectSharedAskSealRequest);
        return requests.answer(entry, shares.askSeal(entry, said.share, said.key));
      }

      case `PUT ${CONNECT_SHARED_ROUTES.seal}`: {
        const { entry, said } = await sent(decodeConnectSharedSealRequest);
        return requests.answer(entry, shares.seal(entry, said.share, said.seal));
      }

      case `GET ${CONNECT_SHARED_ROUTES.invitation}`: {
        const { entry, values } = await asked(["name"]);
        return requests.answer(entry, shares.invitation(entry, invitationOf(values[0])));
      }

      case `PUT ${CONNECT_SHARED_ROUTES.invitation}`: {
        const { entry, said } = await sent(decodeConnectInvitationRequest);
        return requests.answer(entry, shares.invite(entry, said));
      }

      case `DELETE ${CONNECT_SHARED_ROUTES.invitation}`: {
        const { entry, values } = await asked(["name"]);
        return requests.answer(entry, shares.takeBack(entry, invitationOf(values[0])));
      }

      case `POST ${CONNECT_SHARED_ROUTES.answer}`: {
        const { entry, said } = await sent(decodeConnectInvitationAnswerRequest);
        return requests.answer(entry, shares.answer(entry, said));
      }

      case `DELETE ${CONNECT_SHARED_ROUTES.answer}`: {
        const { entry, values } = await asked(["name", "answer"]);
        const [name, answer] = values;
        return requests.answer(entry, shares.refuse(entry, invitationOf(name), digestOf(answer)));
      }

      case `POST ${CONNECT_SHARED_ROUTES.stop}`: {
        const { entry, said } = await sent(decodeConnectSharedStopRequest);
        return requests.answer(entry, await shares.stop(entry, said.share));
      }

      default:
        return undefined;
    }
  }

  /** Waits for the account's turn, for as much as it takes to find out who asks and what there is. */
  async #spend(entry: StoredEntry, about?: "all" | string): Promise<void> {
    const may = this.#shares.mayAsk(entry, about);
    if (may === undefined) throw new Refused("not-allowed");
    await this.#requests.spend(entry, may.effort);
  }

  async #addFile(
    request: Request,
    entry: StoredEntry,
    share: string,
    digest: string,
  ): Promise<Response> {
    const requests = this.#requests;
    const bytes = lengthOf(request, CONNECT_SHARED_MAX_FILE_BYTES);
    const may = await this.#shares.mayAddFile(entry, share, digest, bytes);
    if (may.status !== "may") return requests.answer(entry, may);
    const body = await requests.body(request, entry, bytes);
    try {
      return await requests.answer(
        entry,
        await this.#shares.addFile(entry, share, digest, body.bytes),
      );
    } finally {
      body.giveBack();
    }
  }
}

function shareOf(value = ""): string {
  if (!isConnectSharedId(value)) throw new Refused("invalid");
  return value;
}

function invitationOf(value = ""): string {
  if (!isConnectInvitationName(value)) throw new Refused("invalid");
  return value;
}

function digestOf(value = ""): string {
  if (!DIGEST.test(value)) throw new Refused("invalid");
  return value;
}
