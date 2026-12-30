import { isConnectSharedId } from "@octant/contracts/connect-shared";
import { addressKey, readAddress } from "./address.ts";
import { mintServerCode } from "./keys.ts";
import { SIGN_UP_MODES, SIGN_UP_NUMBERS, type SignUpMode } from "./admissions.ts";
import {
  ALLOWANCE_NUMBERS,
  type AllowanceNumber,
  type Allowances,
  GB,
  MB,
  type OwnNumber,
  type Plan,
  readDay,
  readMost,
  readPlanName,
  STANDARD_PLAN,
  typeMost,
} from "./allowances.ts";
import { copyOf, isKept } from "./copy.ts";
import { monthsFrom, UNUSED_MONTHS } from "./departures.ts";
import { termsSentences } from "./mail.ts";
import { ConnectStore } from "./store.ts";
import { readTerms } from "./terms.ts";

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

  octant-connect terms                     what people accept by signing in, and how many have
  octant-connect terms <terms> <privacy> <day>
                                           the addresses of the terms and of the privacy notice,
                                           and the day these terms hold from
  octant-connect terms none                nothing to accept any more
  octant-connect copy <email>              print all that is kept about an address, for its person
  octant-connect forget <email>            delete all of that, for a person who asks for it
  octant-connect unused <months>           delete accounts that nobody uses for so long, or never

  octant-connect sign-up                   whether new people may sign up, and how many
  octant-connect sign-up <how>             closed, waiting (you let each one in) or open
  octant-connect sign-up-per-day <n>       how many may sign up in 24 hours
  octant-connect most-people <n>           how many addresses there may be before sign-up stops
  octant-connect waiting                   who waits to be let in; add lets one in, and mails it

  octant-connect library                   whether artifact libraries are kept, and how much there is
  octant-connect library <on|off>          take new versions, or not; what is there stays
  octant-connect library-all <GB>          how much all accounts may keep together, with what they share

  octant-connect sharing                   whether people share artifacts with each other, and how much
  octant-connect sharing <on|off>          take new shares, people and versions, or not; what is there stays
  octant-connect report-to [<contact|off>] whom Report… in a shared artifact says to write to
  octant-connect stop-share <name>         end one share, by the name it has in a report

  octant-connect plan                      the plans, what each gives and how many have it
  octant-connect plan add <plan>           a new one, which gives what the standard does so far
  octant-connect plan <plan> <what> <most> what it gives; standard takes a number back
  octant-connect plan rename <plan> <name>
  octant-connect plan remove <plan>        take it away; whoever has it gets the standard
  octant-connect plan <email> <plan> [--until <day>]
                                           give one account a plan; standard takes it back

  octant-connect allowance                 how much each account may keep and share
  octant-connect allowance <what> <most>   change that for everybody without another plan
  octant-connect allowance <email>         what one account may have, and how much it uses
  octant-connect allowance <email> <what> <most> [--until <day>]
                                           a number of its own; standard takes it back

    <plan>  its name, in quotes when it has a space; standard is what everybody else has
    <what>  room (of artifacts), people (to share them with), links (public ones at once) or
            link-days (how long one may last)
    <most>  a number, none for no limit, and for room an amount such as 100MB or 5GB
    <day>   the last day it holds, such as 2027-12-31

  octant-connect panel-reset               take the passkeys and the authenticator app off the panel

  octant-connect backup <file>             write a backup
  octant-connect restore <file>            put a backup back; everyone signs in again

A change applies at once. The service keeps running.`;

export interface AdminAnswer {
  readonly code: number;
  readonly message: string;
}

/** After a restore: says which files nobody brought, and forgets those of the artifact libraries. */
export async function missingFiles({ library, shares }: ConnectStore): Promise<string> {
  let lost = 0;
  let ofShares = 0;
  try {
    for (const { accountId } of library.accounts()) lost += await library.forgetLost(accountId);
    for (const share of shares.open()) {
      ofShares += (await shares.disk.lost(share, shares.files(share))).length;
    }
  } catch {
    return "\nThe folders with the locked files could not be read. The service looks at them again within a day.";
  }
  const says = (many: number, of: string, then: string) =>
    many === 0
      ? ""
      : `\n${count(many, "file")} of ${of} ${many === 1 ? "is" : "are"} not here. ${then}`;
  return `${says(lost, "the artifact libraries", "The computers that have them send them again.")}${says(
    ofShares,
    "shared artifacts",
    "They are there again once the owners begin those shares anew.",
  )}`;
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
  bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${String(Math.ceil(bytes / MB))} MB`;

function libraryNow({ allowances, library }: ConnectStore): string {
  const { allBytes, takes } = library.rules();
  const { room } = allowances.standard();
  const { bytes, files } = library.spaceOfAll();
  const each = Number.isFinite(room)
    ? `Each account may keep ${size(room)}`
    : "Each account may keep as much as there is room for";
  return [
    takes
      ? "Artifact libraries are on: computers may keep new versions here."
      : "Artifact libraries are off: nothing new is taken, and what is there can be read and deleted.",
    `${each}, and all of them ${size(allBytes)}. ${count(library.accounts().length, "account")} ${library.accounts().length === 1 ? "keeps" : "keep"} ${size(bytes)} in ${count(files, "file")}.`,
    "You cannot read any of it.",
  ].join("\n");
}

function sharingNow({ shares }: ConnectStore): string {
  const { held, open } = shares.counts();
  const { bytes, files } = shares.spaceOfAll();
  const waits =
    held === 0
      ? ""
      : ` ${String(held)} of them came with a backup, and ${held === 1 ? "waits for its owner to begin it" : "wait for their owners to begin them"} anew.`;
  return [
    shares.takes()
      ? "Sharing is on: people may share artifacts with each other here."
      : "Sharing is off: nothing new is taken, and what is shared can be read, left and ended.",
    `${count(open, "share is", "shares are")} open.${waits} ${size(bytes)} in ${count(files, "file")} count as their owners' room.`,
    "You cannot read any of it. Who shares with whom is kept, and nothing says what.",
  ].join("\n");
}

/** Each number on a line of its own: what it is of, how much, and what more there is to say. */
function numbersNow(lines: ReadonlyArray<readonly [AllowanceNumber, number, string?]>): string {
  return lines
    .map(([number, most, more = ""]) => {
      const says = Number.isFinite(most) ? typeMost(number, most) : "no limit";
      return `${number.padEnd(11)}${says}${more}`;
    })
    .join("\n");
}

function standardNow({ allowances }: ConnectStore): string {
  const standard = allowances.standard();
  return `What each account may have, unless it has a plan or numbers of its own:\n${numbersNow(
    ALLOWANCE_NUMBERS.map((number) => [number, standard[number]]),
  )}`;
}

const until = (lastDay: string | undefined, before = ""): string =>
  lastDay === undefined ? "" : `${before} until ${lastDay}`;

function ownNow(email: string, accountId: string, store: ConnectStore): string {
  const { allowances, shares } = store;
  const own = allowances.own(accountId);
  const standard = allowances.standard();
  const held = allowances.heldPlan(accountId);
  const plan = held === undefined ? undefined : allowances.plan(held.planId);
  const has = plan === undefined ? "" : `, by ${plan.name}${until(held?.lastDay)}`;
  const others = shares.guestsOf(accountId).size;
  const sharing = others === 0 ? "" : ` and shares with ${count(others, "person", "people")}`;
  return `${email} uses ${size(store.keptBytes(accountId))}${sharing}, and may have:\n${numbersNow(
    ALLOWANCE_NUMBERS.map((number) => {
      const its = own.get(number);
      if (its !== undefined) return [number, its.most, until(its.lastDay, ",")];
      const most = plan?.numbers[number];
      return most === undefined
        ? [number, standard[number], ", the standard"]
        : [number, most, has];
    }),
  )}`;
}

/** Each plan with what it gives, and how many have it. */
function plansNow({ allowances }: ConnectStore): string {
  const standard = allowances.standard();
  const having = allowances.accountsByPlan();
  return allowances
    .plans()
    .map(({ name, numbers, planId }) => {
      const whose = planId === STANDARD_PLAN ? ", for everybody without another plan" : "";
      return `${name}${whose}: ${count(having.get(planId) ?? 0, "account")}\n${numbersNow(
        ALLOWANCE_NUMBERS.map((number) => {
          const most = numbers[number];
          return most === undefined ? [number, standard[number], ", the standard"] : [number, most];
        }),
      )}`;
    })
    .join("\n\n");
}

const NUMBER_IS = {
  room: "That is an amount such as 100MB or 5GB, or none for no limit.",
  people: "That is a whole number such as 100, or none for no limit.",
  links: "That is a whole number such as 100, or none for no limit.",
  "link-days": "That is a whole number such as 100, or none for no limit.",
} as const satisfies Readonly<Record<AllowanceNumber, string>>;

/** The account of an address that was typed, or what to say when it has none. */
function accountOf(
  typed: string,
  store: ConnectStore,
): { readonly email: string; readonly accountId: string } | AdminAnswer {
  const email = addressKey(typed);
  if (email === undefined) return failed("That is not an email address.", 2);
  const accountId = store.accountId(email);
  if (accountId !== undefined) return { email, accountId };
  return failed(
    store.isListed(email)
      ? `${email} has not signed in yet, so there is no account to give anything to.`
      : `${email} has no account.`,
  );
}

/** The last day that was typed after --until, or what is wrong with it. */
function lastDayOf(
  words: ReadonlyArray<string>,
  allowances: Allowances,
): { readonly lastDay: string | undefined } | AdminAnswer {
  const [flag, typed, ...more] = words;
  if (flag === undefined) return { lastDay: undefined };
  if (flag !== "--until" || typed === undefined || more.length > 0) return failed(USAGE, 2);
  const lastDay = readDay(typed);
  if (lastDay === undefined) return failed("That is a day such as 2027-12-31.", 2);
  return allowances.isOver(lastDay) ? failed("That day has gone by.", 2) : { lastDay };
}

const isDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** What people accept, and how many of them have. */
function termsNow({ departures, terms }: ConnectStore): string {
  const current = terms.current();
  if (current === undefined) return "There are no terms, so nobody is asked to accept any.";
  const { from, privacy, terms: page } = current;
  const { accepted, accounts } = terms.progress(from);
  const toTell = departures.termsToTell(from).length;
  return [
    `Terms:           ${page}`,
    `Privacy notice:  ${privacy}`,
    `Hold from:       ${from}`,
    `${String(accepted)} of ${count(accounts, "account")} accepted them.${
      toTell === 0
        ? ""
        : ` ${count(toTell, "account gets", "accounts get")} one mail about them, from ten minutes after you set them, if this service sends mail.`
    }`,
  ].join("\n");
}

function termsCommand(words: ReadonlyArray<string>, store: ConnectStore): AdminAnswer {
  const [first, privacy, from, ...more] = words;
  if (first === undefined) return done(termsNow(store));
  if (first === "none" && privacy === undefined) {
    store.terms.set(undefined);
    return done(termsNow(store));
  }
  if (privacy === undefined || from === undefined || more.length > 0) return failed(USAGE, 2);
  const typed = readTerms({ terms: first, privacy, from });
  if (typed === "link") return failed("Both pages are https addresses.", 2);
  if (typed === "day") return failed("That is a day such as 2027-12-31.", 2);
  store.terms.set(typed);
  return done(termsNow(store));
}

function unusedNow({ departures }: ConnectStore): string {
  const months = departures.unusedMonths();
  return months === undefined
    ? "No account is deleted for not being used."
    : `An account that nobody uses for ${String(months)} months is deleted, and none before ${isDay(monthsFrom(departures.unusedSetAt(), months))}. Its person is mailed 30 days before that, and keeps it by signing in. Without mail on this service nobody can be told, and none is deleted.`;
}

/** Why an address is there still after it was forgotten. */
function whyKept(email: string, store: ConnectStore): string {
  if (store.isListed(email)) {
    return " The address stays on the list, since it is the last one there, and a service that nobody may sign in to does not start.";
  }
  return store.addressDates(email).blockedAt === undefined
    ? ""
    : " It stays blocked, and the address is kept for that alone.";
}

/** How much accounts may keep and share, which takes more words than the other commands. */
function allowance(words: ReadonlyArray<string>, store: ConnectStore): AdminAnswer {
  const { allowances } = store;
  const [first] = words;
  if (first === undefined) return done(standardNow(store));
  const one = first.includes("@") ? accountOf(first, store) : undefined;
  if (one !== undefined && "code" in one) return one;
  const now = () =>
    done(one === undefined ? standardNow(store) : ownNow(one.email, one.accountId, store));
  const [what, typed, ...rest] = one === undefined ? words : words.slice(1);
  if (what === undefined) return now();
  const number = ALLOWANCE_NUMBERS.find((each) => each === what);
  if (number === undefined || typed === undefined) return failed(USAGE, 2);
  const day = lastDayOf(rest, allowances);
  const isStandard = typed === "standard";
  if (isStandard && one === undefined) return failed("The standard is the number you set here.", 2);
  if ("code" in day) return day;
  if (day.lastDay !== undefined && (isStandard || one === undefined)) {
    return failed("The standard has no last day.", 2);
  }
  if (isStandard) {
    if (one !== undefined) allowances.setOwn(one.accountId, number, undefined);
    return now();
  }
  const most = readMost(number, typed);
  if (most === undefined) return failed(NUMBER_IS[number], 2);
  if (one === undefined) allowances.setStandard({ [number]: most });
  else {
    const own: OwnNumber = { most, lastDay: day.lastDay };
    allowances.setOwn(one.accountId, number, own);
  }
  return now();
}

const NAME_IS =
  "A plan's name has 1 to 40 characters and no @, and is not add, remove, rename or standard.";

/** The plan that was named, or which there are. */
function planCalled(name: string, { allowances }: ConnectStore): Plan | AdminAnswer {
  const names = allowances.plans().map((plan) => plan.name);
  return (
    allowances.planNamed(name) ??
    failed(
      `There is no plan called ${name}. There ${names.length === 1 ? "is" : "are"} ${names.join(", ")}.`,
    )
  );
}

/** The plans, what each gives, and who has which. */
function plan(words: ReadonlyArray<string>, store: ConnectStore): AdminAnswer {
  const { allowances } = store;
  const [first, second, third, ...rest] = words;
  if (first === undefined) return done(plansNow(store));
  if (first.includes("@")) {
    const one = accountOf(first, store);
    if ("code" in one) return one;
    const { accountId, email } = one;
    if (second !== undefined) {
      const chosen = planCalled(second, store);
      if ("code" in chosen) return chosen;
      const day = lastDayOf(words.slice(2), allowances);
      if ("code" in day) return day;
      const { planId } = chosen;
      if (planId === STANDARD_PLAN && day.lastDay !== undefined) {
        return failed("The standard has no last day.", 2);
      }
      allowances.givePlan(accountId, { planId, lastDay: day.lastDay });
    }
    const held = allowances.heldPlan(accountId);
    const { name } = allowances.plan(held?.planId ?? STANDARD_PLAN) ?? { name: "" };
    return done(`${email} has ${name}${until(held?.lastDay)}.\n${ownNow(email, accountId, store)}`);
  }
  if (second === undefined || rest.length > 0) return failed(USAGE, 2);
  if (first === "add" || first === "rename") {
    const typed = first === "add" ? second : third;
    if (typed === undefined || (first === "add" && third !== undefined)) return failed(USAGE, 2);
    const name = readPlanName(typed);
    if (name === undefined) return failed(NAME_IS, 2);
    const taken = failed(`There is a plan called ${name} already.`);
    if (first === "add") {
      return allowances.makePlan(name) === undefined ? taken : done(plansNow(store));
    }
    const chosen = planCalled(second, store);
    if ("code" in chosen) return chosen;
    return allowances.changePlan(chosen.planId, { name }) === "name-taken"
      ? taken
      : done(plansNow(store));
  }
  if (first === "remove") {
    if (third !== undefined) return failed(USAGE, 2);
    const chosen = planCalled(second, store);
    if ("code" in chosen) return chosen;
    if (chosen.planId === STANDARD_PLAN) {
      return failed(`${chosen.name} is what everybody else has, and stays.`, 2);
    }
    const had = allowances.removePlan(chosen.planId) ?? [];
    const whose = [...store.emailsOf(had).values()].sort();
    return done(
      `Removed ${chosen.name}. ${
        whose.length === 0
          ? "Nobody had it."
          : `${count(whose.length, "account goes", "accounts go")} by the standard now:\n${whose.join("\n")}`
      }`,
    );
  }
  if (third === undefined) return failed(USAGE, 2);
  const chosen = planCalled(first, store);
  if ("code" in chosen) return chosen;
  const number = ALLOWANCE_NUMBERS.find((each) => each === second);
  if (number === undefined) return failed(USAGE, 2);
  const isStandard = third === "standard";
  if (isStandard && chosen.planId === STANDARD_PLAN) {
    return failed("The standard is the number you set here.", 2);
  }
  const most = isStandard ? undefined : readMost(number, third);
  if (most === undefined && !isStandard) return failed(NUMBER_IS[number], 2);
  allowances.changePlan(chosen.planId, { numbers: new Map([[number, most]]) });
  return done(plansNow(store));
}

/** Runs one command against the service's own data, beside the running service. */
export function runAdmin(args: ReadonlyArray<string>, store: ConnectStore): AdminAnswer {
  const [command, argument, ...rest] = args;
  if (command === "allowance") return allowance(args.slice(1), store);
  if (command === "plan") return plan(args.slice(1), store);
  if (command === "terms") return termsCommand(args.slice(1), store);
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
    return done(
      waiting.length === 0
        ? "Nobody waits."
        : waiting.map(({ askedAt, email }) => `${isDay(askedAt)}  ${email}`).join("\n"),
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
  if (command === "sharing") {
    if (argument === undefined) return done(sharingNow(store));
    if (argument !== "on" && argument !== "off") return failed("It is on or off.", 2);
    store.shares.setTakes(argument === "on");
    return done(sharingNow(store));
  }
  if (command === "report-to") {
    if (argument === undefined) {
      const current = store.shares.reportTo();
      return done(
        current === undefined
          ? "No contact is set for reporting shared artifacts."
          : `Reports in shared artifacts name ${current}.`,
      );
    }
    if (argument === "off") {
      store.shares.setReportTo(undefined);
      return done("Cleared the contact for reporting shared artifacts.");
    }
    const contact = argument.trim();
    if (contact.length === 0 || contact.length > 500 || /[\p{Cc}\p{Cf}]/u.test(contact)) {
      return failed("That contact must be at most 500 plain characters.", 2);
    }
    store.shares.setReportTo(contact);
    return done(`Reports in shared artifacts now name ${contact}.`);
  }
  if (command === "stop-share" && argument !== undefined) {
    if (!isConnectSharedId(argument)) return failed("That is not the name of a share.", 2);
    if (!store.shares.stop(argument)) return failed("There is no open share of that name.");
    store.shares.disk.removeFolderNow(argument);
    return done(
      "Ended that share and deleted its files. Whoever is in it keeps what they have, and hears that it is no longer kept here.",
    );
  }
  if (command === "unused") {
    if (argument === undefined) return done(unusedNow(store));
    const { least, most } = UNUSED_MONTHS;
    const months = /^\d{1,3}$/.test(argument) ? Number(argument) : 0;
    if (argument !== "never" && (months < least || months > most)) {
      return failed(
        `That is a whole number of months from ${String(least)} to ${String(most)}, or never.`,
        2,
      );
    }
    store.departures.setUnusedMonths(argument === "never" ? undefined : months);
    return done(unusedNow(store));
  }
  if (argument === undefined) return failed(USAGE, 2);
  if (command === "library-each" || command === "library-all") {
    const most = /^\d{1,5}(\.\d)?$/.test(argument) ? Math.round(Number(argument) * GB) : 0;
    if (most <= 0) return failed("That is a number of gigabytes, such as 1 or 0.5.", 2);
    // The one for each account is the room of its allowance, under its name from before that.
    if (command === "library-all") store.library.setRules({ allBytes: most });
    else store.allowances.setStandard({ room: most });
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
      `Wrote ${argument}. It holds email addresses, computer names, profiles, thread settings, the plans and numbers of single accounts, and who shares with whom. The locked files are not in it. They are in the folders library and shares beside the service's data.`,
    );
  }
  if (command === "restore") {
    const restored = store.restore(argument);
    const { held } = store.shares.counts();
    const shares =
      held === 0
        ? ""
        : ` ${count(held, "share takes", "shares take")} nothing new until ${held === 1 ? "its owner begins it" : "their owners begin them"} anew, which Octant asks about.`;
    return restored.status === "refused"
      ? failed(restored.reason)
      : done(
          `Restored ${count(restored.accounts, "account")}. Every app and computer has to sign in again, and passkeys have to be added again. Sign in on one of your own computers first. If this is a new server and someone signed out everywhere since the backup, ask them to choose Start over on one of their computers, in Settings › Computers & devices.${shares}`,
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
            `${email} may no longer sign in, and its apps and computers are signed out. Its passkeys are gone, and its account is kept until you run delete-account or forget.`,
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
      if (!store.setServerCode(email, code.replaceAll("-", ""))) {
        return failed(`${email} is not on the list. Add it first.`);
      }
      const terms = store.terms.current();
      const accepts =
        terms === undefined
          ? []
          : ["Tell whoever types it:", ...termsSentences(terms, "this Octant Connect")];
      const works = "It works once, for ten minutes. Type it where the app asks for a code.";
      return done([code, works, ...accepts].join("\n"));
    }
    case "copy": {
      if (!isKept(store, email)) return failed(`Nothing is kept about ${email}.`);
      const copy = copyOf(store, email, { at: Date.now(), where: "this Octant Connect" });
      return done(JSON.stringify(copy, null, 2));
    }
    case "forget":
      return store.forget(email)
        ? done(
            `Forgot ${email}: its account with all that was kept there, its places on the lists, and its name in the panel's log.${whyKept(email, store)} Its published links end within a minute, while the service runs. Nothing was mailed about it. Backups from before still hold it. Restored here they do not bring the account back, but on another server they do.`,
          )
        : failed(`Nothing is kept about ${email}.${whyKept(email, store)}`);
    case "sign-out": {
      const ended = count(store.signOutAddress(email), "app or computer", "apps and computers");
      return done(`Signed out ${ended} for ${email}.`);
    }
    case "delete-account":
      return store.deleteAccount(email)
        ? done(
            `Deleted the account of ${email}: its list, passkeys, provider links, profile, thread settings, artifact library and shares. The address may sign in again, and starts anew. Pairings on each computer are untouched. Its published links end within a minute, while the service runs.`,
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
