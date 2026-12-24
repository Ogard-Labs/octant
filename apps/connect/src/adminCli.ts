import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";
import { mintServerCode } from "./keys.ts";
import { ConnectStore } from "./store.ts";

const USAGE = `Octant Connect, on the server that runs it:

  octant-connect people                    who may sign in
  octant-connect add <email>               let an address sign in
  octant-connect remove <email>            stop it, and sign its apps and computers out
  octant-connect code <email>              print a one-use code for an address, without mail
  octant-connect sign-out <email>          sign out every app and computer of one address
  octant-connect sign-out-everyone         sign out every app and computer
  octant-connect delete-account <email>    delete an address's account, list, links, profile and thread settings
  octant-connect backup <file>             write a backup
  octant-connect restore <file>            put a backup back; everyone signs in again

A change applies at once. The service keeps running.`;

export interface AdminAnswer {
  readonly code: number;
  readonly message: string;
}

const done = (message: string): AdminAnswer => ({ code: 0, message });
const failed = (message: string, code = 1): AdminAnswer => ({ code, message });
const count = (number: number, one: string, many = `${one}s`) =>
  `${String(number)} ${number === 1 ? one : many}`;

/** Runs one command against the service's own data, beside the running service. */
export function runAdmin(args: ReadonlyArray<string>, store: ConnectStore): AdminAnswer {
  const [command, argument, ...rest] = args;
  if (command === undefined || rest.length > 0) return failed(USAGE, 2);
  if (command === "people" && argument === undefined) {
    const people = store.addresses();
    return done(people.length === 0 ? "Nobody may sign in." : people.join("\n"));
  }
  if (command === "sign-out-everyone" && argument === undefined) {
    const ended = count(store.signOutEveryone(), "app or computer", "apps and computers");
    return done(`Signed out ${ended}. Pairings on each computer are untouched.`);
  }
  if (argument === undefined) return failed(USAGE, 2);
  if (command === "backup") {
    try {
      store.backup(argument);
    } catch {
      return failed("The backup could not be written. The file must not exist yet.");
    }
    return done(
      `Wrote ${argument}. It holds email addresses, computer names, profiles and thread settings.`,
    );
  }
  if (command === "restore") {
    const restored = store.restore(argument);
    return restored.status === "refused"
      ? failed(restored.reason)
      : done(
          `Restored ${count(restored.accounts, "account")}. Every app and computer has to sign in again, and passkeys have to be added again. Sign in on one of your own computers first. If this is a new server and someone signed out everywhere since the backup, ask them to choose Start over on one of their computers, in Settings › Computers & devices.`,
        );
  }
  let email: string;
  try {
    email = connectEmailKey(decodeUserEmailAddress(argument));
  } catch {
    return failed("That is not an email address.", 2);
  }
  switch (command) {
    case "add":
      return done(store.addAddress(email) ? `${email} may sign in.` : `${email} already may.`);
    case "remove":
      return store.removeAddress(email)
        ? done(
            `${email} may no longer sign in, and its apps and computers are signed out. Its passkeys are gone, and its account is kept until you run delete-account.`,
          )
        : failed(`${email} was not on the list.`);
    case "code": {
      const code = mintServerCode();
      return store.setServerCode(email, code.replaceAll("-", ""))
        ? done(`${code}\nIt works once, for ten minutes. Type it where the app asks for a code.`)
        : failed(`${email} is not on the list. Add it first.`);
    }
    case "sign-out": {
      const ended = count(store.signOutAddress(email), "app or computer", "apps and computers");
      return done(`Signed out ${ended} for ${email}.`);
    }
    case "delete-account":
      return store.deleteAccount(email)
        ? done(
            `Deleted the account of ${email}: its list, passkeys, provider links, profile and thread settings. Pairings on each computer are untouched. Published links stay until they expire or their computer revokes them.`,
          )
        : failed(`${email} has no account.`);
    default:
      return failed(USAGE, 2);
  }
}

if (import.meta.main) {
  const dataDir = process.env["OCTANT_CONNECT_DATA_DIR"];
  if (dataDir === undefined || dataDir === "") {
    console.error("Set OCTANT_CONNECT_DATA_DIR to the service's data folder.");
    process.exit(2);
  }
  const store = new ConnectStore(dataDir);
  const result = runAdmin(process.argv.slice(2), store);
  store.close();
  (result.code === 0 ? console.log : console.error)(result.message);
  process.exit(result.code);
}
