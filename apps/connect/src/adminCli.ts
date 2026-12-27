import { addressKey, readAddress } from "./address.ts";
import { mintServerCode } from "./keys.ts";
import { SIGN_UP_MODES, SIGN_UP_NUMBERS, type SignUpMode } from "./admissions.ts";
import { GB } from "./libraryRecords.ts";
import { ConnectStore } from "./store.ts";

const USAGE = `Octant Connect, on the server that runs it:

  octant-connect people                    who may sign in
  octant-connect add <email>               let an address sign in
  octant-connect remove <email>            stop it, and sign its apps and computers out
  octant-connect code <email>              print a one-use code for an address, without mail
  octant-connect sign-out <email>          sign out every app and computer of one address
  octant-connect sign-out-everyone         sign out every app and computer
  octant-connect delete-account <email>    delete an address's account and all that is kept for it
  octant-connect block <email>             remove an address and keep it from signing up
  octant-connect unblock <email>           let it ask again; it is not added

  octant-connect sign-up                   whether new people may sign up, and how many
  octant-connect sign-up <how>             closed, waiting (you let each one in) or open
  octant-connect sign-up-per-day <n>       how many may sign up in 24 hours
  octant-connect most-people <n>           how many addresses there may be before sign-up stops
  octant-connect waiting                   who waits to be let in; add lets one in, and mails it

  octant-connect library                   whether artifact libraries are kept, and how much there is
  octant-connect library <on|off>          take new versions, or not; what is there stays
  octant-connect library-each <GB>         how much each account may keep
  octant-connect library-all <GB>          how much all of them may keep together

  octant-connect panel-reset               take the passkeys and the authenticator app off the panel

  octant-connect backup <file>             write a backup
  octant-connect restore <file>            put a backup back; everyone signs in again

A change applies at once. The service keeps running.`;

export interface AdminAnswer {
  readonly code: number;
  readonly message: string;
}

/** After a restore: says which files of the artifact libraries nobody brought, and forgets those. */
export async function missingFiles({ library }: ConnectStore): Promise<string> {
  let lost = 0;
  try {
    for (const { accountId } of library.accounts()) lost += await library.forgetLost(accountId);
  } catch {
    return "\nThe folder with the artifact libraries could not be read. The service looks at it again within a day.";
  }
  return lost === 0
    ? ""
    : `\n${count(lost, "file")} of the artifact libraries ${lost === 1 ? "is" : "are"} not here. The computers that have them send them again.`;
}

const done = (message: string): AdminAnswer => ({ code: 0, message });
const failed = (message: string, code = 1): AdminAnswer => ({ code, message });
const count = (number: number, one: string, many = `${one}s`) =>
  `${String(number)} ${number === 1 ? one : many}`;

const SIGN_UP: Readonly<Record<SignUpMode, string>> = {
  closed: "Sign-up is closed: only addresses you add may sign in.",
  waiting: "Sign-up has a waiting list: new addresses wait until you let them in.",
  open: "Sign-up is open: whoever can read a mail to their address may sign in.",
};

function signUpNow({ admissions }: ConnectStore): string {
  const { mode, mostPeople, perDay } = admissions.rules();
  return [
    SIGN_UP[mode],
    `At most ${count(perDay, "person", "people")} a day, and ${String(mostPeople)} addresses in all. ${count(admissions.today(), "person", "people")} signed up in the last 24 hours, and ${count(admissions.waiting().length, "address waits", "addresses wait")}.`,
  ].join("\n");
}

const size = (bytes: number): string =>
  bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${String(Math.ceil(bytes / 1_000_000))} MB`;

function libraryNow({ library }: ConnectStore): string {
  const { allBytes, eachBytes, takes } = library.rules();
  const { bytes, files } = library.spaceOfAll();
  return [
    takes
      ? "Artifact libraries are on: computers may keep new versions here."
      : "Artifact libraries are off: nothing new is taken, and what is there can be read and deleted.",
    `Each account may keep ${size(eachBytes)}, and all of them ${size(allBytes)}. ${count(library.accounts().length, "account")} ${library.accounts().length === 1 ? "keeps" : "keep"} ${size(bytes)} in ${count(files, "file")}.`,
    "You cannot read any of it.",
  ].join("\n");
}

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
  if (command === "waiting" && argument === undefined) {
    const waiting = store.admissions.waiting();
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);
    return done(
      waiting.length === 0
        ? "Nobody waits."
        : waiting.map(({ askedAt, email }) => `${day(askedAt)}  ${email}`).join("\n"),
    );
  }
  if (command === "panel-reset" && argument === undefined) {
    const { authenticator, passkeys } = store.operators.reset();
    const removed = `${count(passkeys, "passkey")}${authenticator ? " and the authenticator app" : ""}`;
    return done(
      `Took ${removed} off the panel. Whoever had it open is signed out, and a code alone opens it again.`,
    );
  }
  if (command === "sign-up") {
    if (argument === undefined) return done(signUpNow(store));
    const mode = SIGN_UP_MODES.find((each) => each === argument);
    if (mode === undefined) return failed("Sign-up is closed, waiting or open.", 2);
    store.admissions.setRules({ mode });
    return done(signUpNow(store));
  }
  if (command === "library") {
    if (argument === undefined) return done(libraryNow(store));
    if (argument !== "on" && argument !== "off") return failed("It is on or off.", 2);
    store.library.setRules({ takes: argument === "on" });
    return done(libraryNow(store));
  }
  if (argument === undefined) return failed(USAGE, 2);
  if (command === "library-each" || command === "library-all") {
    const most = /^\d{1,5}(\.\d)?$/.test(argument) ? Number(argument) * GB : 0;
    if (most <= 0) return failed("That is a number of gigabytes, such as 1 or 0.5.", 2);
    store.library.setRules(command === "library-all" ? { allBytes: most } : { eachBytes: most });
    return done(libraryNow(store));
  }
  if (command === "sign-up-per-day" || command === "most-people") {
    const number = /^\d{1,6}$/.test(argument) ? Number(argument) : 0;
    const { least, most } = SIGN_UP_NUMBERS;
    if (number < least || number > most) {
      return failed(`That is a whole number from ${String(least)} to ${String(most)}.`, 2);
    }
    store.admissions.setRules(
      command === "most-people" ? { mostPeople: number } : { perDay: number },
    );
    return done(signUpNow(store));
  }
  if (command === "backup") {
    try {
      store.backup(argument);
    } catch {
      return failed("The backup could not be written. The file must not exist yet.");
    }
    return done(
      `Wrote ${argument}. It holds email addresses, computer names, profiles and thread settings, and not the files of artifact libraries, which are in the library folder beside the service's data.`,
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
  // One that is here already can be taken off, however it is written.
  const email = command === "add" ? readAddress(argument) : addressKey(argument);
  if (email === undefined) return failed("That is not an email address.", 2);
  switch (command) {
    case "add":
      return done(store.addAddress(email) ? `${email} may sign in.` : `${email} already may.`);
    case "remove":
      return store.removeAddress(email)
        ? done(
            `${email} may no longer sign in, and its apps and computers are signed out. Its passkeys are gone, and its account is kept until you run delete-account.`,
          )
        : failed(`${email} was not on the list.`);
    case "block":
      return store.blockAddress(email)
        ? done(
            `${email} is blocked: off the list, signed out, and kept from signing up. Its account is kept until you run delete-account.`,
          )
        : failed(`${email} was blocked already.`);
    case "unblock":
      return store.admissions.unblock(email)
        ? done(`${email} may ask again. It is not added.`)
        : failed(`${email} was not blocked.`);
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
            `Deleted the account of ${email}: its list, passkeys, provider links, profile, thread settings and artifact library. Pairings on each computer are untouched. Published links stay until they expire or their computer revokes them.`,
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
  const args = process.argv.slice(2);
  const result = runAdmin(args, store);
  const isRestored = args[0] === "restore" && result.code === 0;
  const more = isRestored ? await missingFiles(store) : "";
  store.close();
  (result.code === 0 ? console.log : console.error)(`${result.message}${more}`);
  process.exit(result.code);
}
