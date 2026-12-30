import { makeChart } from "./chart.js";
import { getPasskey, makePasskey, post } from "./credentials.js";
import { showGround } from "./ground.js";

const NEWS_MS = 10_000;
const DAY = 24 * 60 * 60 * 1000;
const TOAST_MS = 8_000;
const at = (id) => document.getElementById(id);

const WORDS = {
  "code-refused": "That did not work. It may be late, used or mistyped. Send a new code.",
  "not-allowed": "That is not possible here.",
  "not-offered": "A code alone does not open this panel any more. Use a passkey.",
  "not-found": "That was done already, or changed meanwhile.",
  "not-signed-in": "You were signed out. Open the panel again.",
  "name-taken": "Another passkey has that name. Choose another.",
  "plan-name-taken": "Another plan has that name. Choose another.",
  "passkeys-full": "The panel has ten passkeys, which is as many as it takes. Remove one first.",
  invalid: "Something there is not right. Check it and try again.",
  unanswered: "The panel did not answer. Check your connection, then try again.",
};
const DONE = {
  add: "Added",
  "let-in": "Let in",
  decline: "Declined",
  remove: "Removed",
  block: "Blocked",
  unblock: "Unblocked",
  "sign-out": "Signed out",
  "delete-account": "Deleted the account of",
  forget: "Forgot",
  "sign-up": "Changed sign-up to",
  "add-plan": "Added the plan",
  "change-plan": "Changed the plan",
  "remove-plan": "Removed the plan",
  plan: "Changed the plan of",
  allowance: "Changed the numbers of",
  terms: "Set the terms",
  "no-terms": "Took the terms away",
  unused: "Accounts that nobody uses",
  "add-passkey": "Added the passkey",
  "remove-passkey": "Removed the passkey",
  "add-authenticator": "Added the authenticator app",
  "remove-authenticator": "Removed the authenticator app",
};
const MET = {
  "network-waits": "A network asked too often and had to wait",
  "silent-ended": "Connections ended that never said who they were",
  "gave-up-place": "Every place was taken, and an account gave one up",
  "too-many-connections": "An account or a computer had as many connections as it may",
  "asks-too-often": "A device or a computer asked too often",
  slowed: "An account sent more than its share and was slowed",
  "memory-full": "Too much waited for a slow connection, which ended",
  "no-place-to-sign-up": "Sign-ups that got no place",
  "sign-up-mail-held": "Mails to new addresses that were held back",
  "mail-failed": "Mails that could not be sent",
};
const SURE = {
  remove: [
    "Remove this address?",
    "Its apps and computers are signed out, and its passkeys are gone. The account is kept. While sign-up is open it can sign up again, so block it if it should not.",
    "Remove",
  ],
  block: [
    "Block this address?",
    "It is removed and signed out, and cannot sign up again. The account is kept.",
    "Block",
  ],
  "delete-account": [
    "Delete this account?",
    "Its list of computers, passkeys, profile, thread settings, artifact library, shares and public links are gone for good. The address may still sign in.",
    "Delete account",
  ],
  forget: [
    "Delete all there is about this address?",
    "The account and everything it keeps here are gone for good, its public links end, and the address is nowhere any more, not even in what was done here. A blocked address stays blocked, and the last one that may sign in stays. This is for somebody who asks for it. Tell them yourself once it is done.",
    "Forget",
  ],
  terms: [
    "Give everybody these terms?",
    () =>
      mails
        ? "Every account that has not accepted them gets one mail, from ten minutes after you save. Open both pages first and check the day."
        : "This service sends no mail, so people read of them only in Octant. Open both pages first and check the day.",
    "Save",
  ],
  "no-terms": [
    "Take the terms away?",
    "Nobody is asked to accept anything any more, and no page to sign in on links the privacy notice. What each account accepted is kept.",
    "Take away",
  ],
  unused: [
    "Delete accounts that nobody uses?",
    "Each goes for good with its artifact library and what it shares, once nobody has used it for so long. The time counts from today at the earliest.",
    "Save",
  ],
  "sign-out": [
    "Sign out everything?",
    "Every app and computer of this account has to sign in again.",
    "Sign out",
  ],
  "remove-plan": [
    "Remove this plan?",
    () => `Whoever has it gets ${plans[0].name} instead. Nothing of theirs is deleted.`,
    "Remove",
  ],
  "remove-passkey": [
    "Remove this passkey?",
    "It opens this panel no more, and whoever has it open with it is signed out.",
    "Remove",
  ],
  "remove-authenticator": [
    "Remove the authenticator app?",
    "Its codes work no more, and whoever has this panel open with one is signed out.",
    "Remove",
  ],
  // The last of them, whichever it is.
  last: [
    "Remove the last one?",
    "A code alone then opens this panel, so whoever can read one can run your service.",
    "Remove",
  ],
};

let mails = false;
let leaves;
const isOpen = () => document.body.hasAttribute("data-open");
/** On the card while it is being opened, and over the page once it is. */
const say = (text, stays = false) => {
  clearTimeout(leaves);
  at("notice").textContent = isOpen() ? "" : text;
  at("toast").textContent = isOpen() ? text : "";
  if (isOpen() && !stays) leaves = setTimeout(() => say(""), TOAST_MS);
};
const day = (time) => new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });
/** A day that somebody set is one in UTC, wherever it is read. */
const lastDayOf = (typed) =>
  new Date(`${typed}T00:00:00Z`).toLocaleDateString(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
const until = (lastDay) => (lastDay === undefined ? "" : ` until ${lastDayOf(lastDay)}`);
const clock = (time) => new Date(time).toLocaleTimeString(undefined, { timeStyle: "short" });
const when = (time) => `${day(time)}, ${clock(time)}`;
const many = (number, one, more = `${one}s`) =>
  `${number.toLocaleString()} ${number === 1 ? one : more}`;
const round = (number, places) =>
  number.toLocaleString(undefined, {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
const sizeBy = (step) => (bytes) =>
  bytes >= step ** 4
    ? `${round(bytes / step ** 4, 1)} TB`
    : bytes >= step ** 3
      ? `${round(bytes / step ** 3, 1)} GB`
      : bytes >= step ** 2
        ? `${round(bytes / step ** 2, 0)} MB`
        : `${round(bytes / step, 0)} kB`;
const size = sizeBy(1000);
/** Room for artifacts reads here as it does on a person's own computers. */
const roomSize = sizeBy(1024);
const speed = (bytes) => `${round((bytes * 8) / 1e6, 1)} Mbit/s`;

const make = (tag, ...nodes) => {
  const element = document.createElement(tag);
  element.append(...nodes);
  return element;
};
const button = (words, press, about) => {
  const element = make("button", words);
  element.type = "button";
  if (about !== undefined) element.setAttribute("aria-label", `${words} ${about}`);
  element.onclick = press;
  return element;
};
const SVG = "http://www.w3.org/2000/svg";
const icon = (name) => {
  const picture = document.createElementNS(SVG, "svg");
  picture.setAttribute("class", "icon");
  picture.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG, "use");
  use.setAttribute("href", `#i-${name}`);
  picture.append(use);
  return picture;
};
const boxed = (name, ...nodes) => {
  const box = make("div", ...nodes);
  box.className = name;
  return box;
};
/** The first letter of an address, and whether it is connected now. */
const face = (email, isOn = false) => {
  const circle = boxed("face", email.slice(0, 1));
  circle.setAttribute("aria-hidden", "true");
  circle.toggleAttribute("data-on", isOn);
  return circle;
};
/** One line of a list: what it is, what is more to say, and what can be done. */
const row = (what, more, ...acts) => {
  const line = make("li", make("div", what, make("small", more)));
  if (acts.length > 0) {
    const all = make("div", ...acts);
    all.className = "acts";
    line.append(all);
  }
  return line;
};
const led = (by, line) => {
  line.prepend(by);
  return line;
};
const fill = (id, rows, none) => {
  const empty = make("li", none);
  empty.className = "none";
  at(id).replaceChildren(...(rows.length > 0 ? rows : [empty]));
};

const settled = (asked) =>
  asked
    .then((answer) => (typeof answer?.status === "string" ? answer : undefined))
    .catch(() => undefined)
    .then((answer) => answer ?? { status: "refused", kind: "unanswered" });
const get = (path, news = false) =>
  settled(
    fetch(path, news ? { headers: { "octant-panel-news": "1" } } : {}).then((answer) =>
      answer.json(),
    ),
  );
const send = (path, value) => settled(post(path, value));

let news;
/** The code that was sent last, by what its answer is to say it is for. */
let sent;
async function showAsk() {
  clearTimeout(news);
  say("");
  document.body.removeAttribute("data-open");
  document.title = "Octant Connect panel";
  at("panel").hidden = true;
  for (const name of ["views", "health", "leave"]) at(name).hidden = true;
  sent = undefined;
  hideApp();
  const ways = await get("/panel/ways");
  if (refused(ways)) return;
  mails = ways.mails;
  at("by-passkey").hidden = !ways.passkey;
  at("lost").hidden = ways.code;
  at("by-code").hidden = !ways.code;
  at("where").textContent = ways.mails
    ? "A code goes to the email address this service was set up with."
    : "This service sends no mail, so the code goes to the server's log.";
  at("where").hidden = false;
  at("send").textContent = ways.mails ? "Mail me a code" : "Write a code to the log";
  at("send").className = "first";
  at("open").reset();
  at("open").hidden = true;
  at("app-asked").hidden = !ways.authenticator;
  at("app-code").required = ways.authenticator;
  at("ask").hidden = false;
}
const refused = (answer, words) => {
  if (answer.status !== "refused") return false;
  const { kind, retryAfterSeconds } = answer;
  if (kind === "not-signed-in") void showAsk();
  if (kind === "too-many") {
    const wait = many(Math.ceil((retryAfterSeconds ?? 60) / 60), "minute");
    say(`Too many tries. Wait ${wait}, then try again.`, true);
  } else {
    say((kind === "code-refused" ? words : undefined) ?? WORDS[kind] ?? WORDS.unanswered, true);
  }
  return true;
};

/** Asks once more before what cannot be taken back. */
function sure(asks, about) {
  const words = SURE[asks];
  if (words === undefined) return Promise.resolve(true);
  const [title, says, yes] = words;
  const text = typeof says === "function" ? says() : says;
  at("sure-title").textContent = title;
  at("sure-text").textContent = about === "" ? text : `${about}: ${text}`;
  at("sure-yes").textContent = yes;
  const dialog = at("sure");
  dialog.returnValue = "no";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === "yes");
  });
}
async function act(value, about, asks = value.act, askedAbout = about) {
  if (!(await sure(asks, askedAbout))) return false;
  const answer = await send("/panel/act", value);
  const did = !refused(answer);
  if (did) say(`${`${DONE[value.act]} ${about}`.trim()}.`);
  // What was typed and cannot be read stays there to be put right.
  if (answer.kind !== "invalid" && answer.kind !== "plan-name-taken") await showAll();
  return did;
}
const actOn = (words, name, email) => button(words, () => act({ act: name, email }, email), email);

const share = ({ total, used }) => used / total;
const NEARLY = {
  sockets: 0.8,
  memory: 0.9,
  disk: 0.85,
  kept: 0.8,
  backupMs: 1.25 * DAY,
  certificateMs: 14 * DAY,
};

/** What whoever runs the service should look at, and where; nothing when all is well. */
function lookAt(state) {
  const { at: now, authenticator, backedUpAt, certificateEndsAt, passkeys, server, use } = state;
  const looks = [];
  const look = (when, words, to) => when && looks.push({ to, words });
  look(
    state.waiting.length > 0,
    `${many(state.waiting.length, "person is", "people are")} waiting to be let in.`,
    ["People", "#people"],
  );
  look(
    state.mails && passkeys.length === 0 && authenticator === undefined,
    "A mailed code alone opens this panel, so whoever reads your mail can run your service.",
    ["Add a passkey", "#security"],
  );
  look(!state.mails, "This service sends no mail, so sign-in codes have to be read on the server.");
  look(
    state.signUp.mode !== "closed" && state.terms === undefined,
    "New people may ask to sign up, and no page tells them your terms or what is kept about them.",
    ["Add them", "#people"],
  );
  look(
    state.met.some(({ what }) => what === "mail-failed"),
    "Mails could not be sent in the last day, and nobody can sign in with a code they never get.",
  );
  look(backedUpAt === undefined, "There is no backup yet. Set up the nightly backup.");
  look(
    backedUpAt !== undefined && now - backedUpAt > NEARLY.backupMs,
    `The last backup is from ${when(backedUpAt)}.`,
  );
  look(certificateEndsAt === undefined, "The certificate could not be read from here.");
  look(
    certificateEndsAt !== undefined && certificateEndsAt - now < NEARLY.certificateMs,
    `The certificate ends ${day(certificateEndsAt)} and was not renewed.`,
  );
  look(share(server.memory) > NEARLY.memory, "The server's memory is nearly full.");
  look(
    server.disk !== undefined && share(server.disk) > NEARLY.disk,
    "The server's disk is nearly full.",
  );
  look(
    state.kept.takes && share(state.kept) > NEARLY.kept,
    "The storage for artifacts is nearly full. When it is, new versions wait on people's computers.",
  );
  look(server.load > server.processors, "The server has more to do than it can keep up with.");
  look(use.sockets > use.mostSockets * NEARLY.sockets, "Nearly every place is taken.");
  return looks;
}
function showNeeds(state) {
  const looks = lookAt(state);
  at("overview-title").replaceChildren(
    ...(looks.length === 0
      ? ["Everything is ", make("em", "running.")]
      : [`${many(looks.length, "thing needs", "things need")} a look.`]),
  );
  at("health").toggleAttribute("data-look", looks.length > 0);
  at("host").textContent = new URL(state.address).host;
  at("health-says").textContent = at("overview-title").textContent.replace(/\.$/, "");
  at("needs").hidden = looks.length === 0;
  at("needs").replaceChildren(
    ...looks.map(({ to, words }) => {
      const line = make("li", icon("look"), make("span", words));
      if (to === undefined) return line;
      const link = make("a", to[0]);
      link.href = to[1];
      line.append(link);
      return line;
    }),
  );
}

/** A number with what it is counted in set smaller beside it. */
function stat(name, value, more) {
  const [number, unit] = value.split(" ");
  const said = make("dd", number, ...(unit === undefined ? [] : [make("span", unit)]));
  return make("div", make("dt", name), said, make("small", more));
}
function meter(name, { total, used }, says, looks) {
  const level = boxed("track", make("i"));
  level.firstChild.style.width = `${Math.min(100, (100 * used) / total)}%`;
  const box = boxed("meter", make("div", make("div", name), make("span", says)), level);
  box.toggleAttribute("data-look", looks);
  return box;
}
const fact = (name, value) => make("div", make("dt", name), make("dd", value));

function showNow(state) {
  const { at: now, backedUpAt, certificateEndsAt, kept, people, server, signUp, use } = state;
  const { disk, load, memory, processors, service } = server;
  at("now").replaceChildren(
    stat("People", people.toLocaleString(), `${signUp.today} signed up in the last day`),
    stat("Computers on", use.computers.toLocaleString(), "Connected to the service now"),
    stat(
      "Open connections",
      use.connections.toLocaleString(),
      `${use.sockets.toLocaleString()} of ${use.mostSockets.toLocaleString()} places taken`,
    ),
    stat("Carrying now", speed(use.bytesPerSecond), `${size(use.waitingBytes)} waiting`),
  );
  const of = ({ total, used }, says = size) => `${says(used)} of ${says(total)}`;
  at("meters").replaceChildren(
    meter(
      "Memory",
      memory,
      `${of(memory)}, ${size(service.used)} is Connect`,
      share(memory) > NEARLY.memory,
    ),
    ...(disk === undefined ? [] : [meter("Disk", disk, of(disk), share(disk) > NEARLY.disk)]),
    ...(kept.takes || kept.used > 0
      ? [
          meter(
            "Artifacts",
            kept,
            kept.takes ? of(kept, roomSize) : `${roomSize(kept.used)}, and nothing new is taken`,
            kept.takes && share(kept) > NEARLY.kept,
          ),
        ]
      : []),
    meter(
      "Processor",
      { used: load, total: processors },
      `${round(load, 2)} of ${many(processors, "processor")}`,
      load > processors,
    ),
  );
  at("facts").replaceChildren(
    fact("Address", new URL(state.address).host),
    fact("Running since", when(state.startedAt)),
    fact("Last backup", backedUpAt === undefined ? "None" : when(backedUpAt)),
    fact(
      "Certificate",
      certificateEndsAt === undefined
        ? "Unknown"
        : `${many(Math.floor((certificateEndsAt - now) / DAY), "day")} left, until ${day(certificateEndsAt)}`,
    ),
  );
}

const DRAWN = {
  carriedBytes: ["Traffic", (value) => (value === 0 ? "0" : size(value)), 1e6],
  computers: ["Computers", (value) => many(value, "computer"), 1],
  connections: ["Connections", (value) => many(value, "connection"), 1],
};
const drawChart = makeChart(at("chart"));
let drawn;
/** Every half hour of the day, those before the service started without a value. */
function showDay({ points, spanMs, spans }) {
  drawn = { points, spanMs, spans };
  const what = new FormData(at("day-form")).get("shown");
  const [name, says, least] = DRAWN[what];
  const held = new Map(points.map((point) => [point.at, point]));
  const last = points.at(-1)?.at ?? 0;
  const all = Array.from({ length: spans }, (_, index) => {
    const time = last - (spans - 1 - index) * spanMs;
    return { at: time, value: held.get(time)?.[what] };
  });
  const carried = points.reduce((sum, point) => sum + point.carriedBytes, 0);
  const from = points[0]?.at ?? 0;
  at("day-sum").textContent =
    `${size(carried)} carried${from > last - (spans - 1) * spanMs ? " since the service started" : ""}. The service reads none of it.`;
  drawChart({
    hour: (time) => {
      const date = new Date(time);
      return date.getMinutes() === 0 && date.getHours() % 6 === 0 ? clock(time) : undefined;
    },
    least,
    name,
    points: all,
    say: what === "carriedBytes" ? says : (value) => value.toLocaleString(),
    span: (time) => `${clock(time)} to ${clock(time + spanMs)}`,
    tell: says,
  });
  at("day-table").replaceChildren(
    make(
      "tr",
      ...["From", ...Object.values(DRAWN).map(([each]) => each)].map((head) => make("th", head)),
    ),
    ...points
      .toReversed()
      .map((point) =>
        make(
          "tr",
          make("td", when(point.at)),
          ...[size(point.carriedBytes), point.computers, point.connections].map((each) =>
            make("td", each.toLocaleString()),
          ),
        ),
      ),
  );
}

/** The forms that somebody types or chooses something in are left alone until that is saved. */
const editing = new Set();
for (const id of ["sign-up", "terms", "unused"]) at(id).oninput = () => editing.add(id);
function showSignUp({ mode, mostPeople, perDay }) {
  if (editing.has("sign-up")) return;
  for (const choice of document.getElementsByName("mode")) choice.checked = choice.value === mode;
  at("per-day").value = perDay;
  at("most-people").value = mostPeople;
}

/** With what stands now, by which it shows later whether somebody typed something new. */
function fillTerms({ from = "", privacy = "", terms = "" } = {}) {
  for (const [id, value] of [
    ["terms-page", terms],
    ["terms-privacy", privacy],
    ["terms-from", from],
  ]) {
    at(id).defaultValue = value;
    at(id).value = value;
  }
}
function showTerms({ terms, unusedMonths }) {
  at("terms-sum").textContent =
    terms === undefined
      ? "None yet, so nobody is asked to accept anything. A service for people you do not know needs them."
      : `${terms.accepted.toLocaleString()} of ${many(terms.accounts, "account")} accepted these.`;
  at("terms-none").hidden = terms === undefined;
  if (!editing.has("terms")) fillTerms(terms);
  if (!editing.has("unused")) at("unused-months").value = unusedMonths ?? "";
}

/** What an account has a number for, by the word the server knows it by, and how a list says it. */
const NUMBERS = {
  room: ["Room for artifacts", (most) => most, "Any room"],
  people: [
    "People to share with",
    (most) => `${most} ${most === "1" ? "person" : "people"}`,
    "any number of people",
  ],
  links: [
    "Public links at once",
    (most) => `${most} ${most === "1" ? "link" : "links"}`,
    "any number of links",
  ],
  "link-days": [
    "Days a link may last",
    (most) => `${most} ${most === "1" ? "day" : "days"} each`,
    "for any time",
  ],
};
const sayNumbers = (numbers) =>
  Object.entries(NUMBERS)
    .map(([number, [, says, none]]) => (numbers[number] === "none" ? none : says(numbers[number])))
    .join(", ");
const field = (name, words, defaultValue, more = {}) => {
  const input = make("input");
  Object.assign(input, { autocomplete: "off", maxLength: 20, name, defaultValue, ...more });
  return make("label", words, input);
};
const isNew = ({ defaultValue, value }) => value !== defaultValue;
/** The fields, what there is to say about them, and Save with what else can be done. */
function fillForm(form, fields, says, save, ...acts) {
  const quiet = make("p", says);
  quiet.className = "quiet";
  const saves = make("button", "Save");
  saves.type = "submit";
  form.replaceChildren(boxed("numbers", ...fields), quiet, boxed("acts", saves, ...acts));
  form.onsubmit = async (event) => {
    event.preventDefault();
    await save((name) => form.elements.namedItem(name));
  };
}

/** The plans there are. The first is the standard, which everybody has who was given no other. */
let plans = [];
const planOf = (id) => plans.find(({ plan }) => plan === id) ?? plans[0];
const numbersOf = ({ numbers }) => ({ ...plans[0].numbers, ...numbers });
/** What a plan is called and gives. A new one has neither yet, and goes by the standard. */
function fillPlan(form, held, ...acts) {
  const isStandard = held !== undefined && held.plan === plans[0].plan;
  const fields = Object.entries(NUMBERS).map(([number, [words]]) => {
    const most = held?.numbers[number] ?? "";
    if (isStandard) return field(number, words, most, { required: true });
    const placeholder = `${plans[0].numbers[number]}, as ${plans[0].name}`;
    return field(number, words, most, { placeholder });
  });
  const name = { maxLength: 40, required: true };
  fillForm(
    form,
    [field("plan-name", "Name", held?.name ?? "", name), ...fields],
    `Room is an amount such as 100 MB or 5 GB. Type none for no limit.${isStandard ? "" : ` Leave a number empty to go by ${plans[0].name}.`}`,
    async (input) => {
      const name = input("plan-name").value.trim();
      const numbers = Object.keys(NUMBERS)
        .filter((number) => isNew(input(number)))
        .map((number) => ({ number, most: input(number).value }));
      if (held === undefined) {
        if (await act({ act: "add-plan", name, numbers }, name)) showNewPlan(false);
        return;
      }
      const renamed = isNew(input("plan-name")) ? { name } : {};
      if (numbers.length === 0 && !("name" in renamed)) return say("Nothing was changed.");
      await act({ act: "change-plan", plan: held.plan, ...renamed, numbers }, name);
    },
    ...acts,
  );
}
function showNewPlan(isShown) {
  at("plan-new").hidden = !isShown;
  at("plan-add").hidden = isShown;
  if (!isShown) return at("plan-new").replaceChildren();
  fillPlan(
    at("plan-new"),
    undefined,
    button("Cancel", () => showNewPlan(false)),
  );
  at("plan-new").elements.namedItem("plan-name").focus();
}
at("plan-add").onclick = () => showNewPlan(true);

/** A line whose choices are on the lines under it, once somebody asks for them. */
function changeable(line, about, ...choices) {
  const show = (isShown) => {
    for (const choice of choices) choice.hidden = !isShown;
    change.setAttribute("aria-expanded", String(isShown));
  };
  const change = button("Change", () => show(choices[0].hidden), about);
  change.className = "plain";
  show(false);
  line.append(change, ...choices);
  return line;
}
/** Somebody is about to change something in this list, and keeps what they look at. */
const isBusy = (id) => at(id).querySelector('[aria-expanded="true"]') !== null;

function showPlans(held, isNews) {
  plans = held;
  const shown = at("plan-shown").value;
  at("plan-shown").replaceChildren(
    new Option("Every plan", ""),
    ...plans.map(({ name, plan }) => new Option(name, plan)),
  );
  at("plan-shown").value = plans.some(({ plan }) => plan === shown) ? shown : "";
  at("by-plan").hidden = plans.length === 1;
  if (isNews && isBusy("plans")) return;
  at("plans").replaceChildren(
    ...plans.map((held, index) => {
      const { accounts, name, plan } = held;
      const form = make("form");
      form.className = "allowance";
      form.setAttribute("aria-label", `What ${name} gives`);
      const remove = button(
        "Remove",
        () =>
          act(
            { act: "remove-plan", plan },
            name,
            "remove-plan",
            `${name}, which ${accounts === 0 ? "nobody has" : `${many(accounts, "account")} ${accounts === 1 ? "has" : "have"}`}`,
          ),
        name,
      );
      remove.className = "danger";
      fillPlan(form, held, ...(index === 0 ? [] : [remove]));
      const says = `${sayNumbers(numbersOf(held))} · ${many(accounts, "account")}`;
      return changeable(row(name, says), name, form);
    }),
  );
}
/** Which plan somebody has, and through which day. */
function fillPlanOf(form, { email, plan: held }) {
  const chosen = make("select", ...plans.map(({ name, plan }) => new Option(name, plan)));
  chosen.name = "plan";
  chosen.value = planOf(held.plan).plan;
  const isStandard = () => chosen.value === plans[0].plan;
  const lastDay = field("last-day", "Last day", held.lastDay ?? "", { type: "date" });
  const allow = () => {
    lastDay.lastChild.disabled = isStandard();
  };
  chosen.onchange = allow;
  allow();
  fillForm(
    form,
    [make("label", "Plan", chosen), lastDay],
    `Without a last day it holds until you change it. After one comes ${plans[0].name}.`,
    async (input) => {
      const day = isStandard() ? "" : input("last-day").value;
      if (chosen.value === held.plan && day === (held.lastDay ?? "")) {
        return say("Nothing was changed.");
      }
      await act({ act: "plan", email, plan: chosen.value, lastDay: day }, email);
    },
  );
}
/** What one account has instead of what its plan gives. Those that are empty go by the plan. */
function fillOwn(form, { email, numbers: own, plan }) {
  const { name } = planOf(plan.plan);
  const given = numbersOf(planOf(plan.plan));
  const inputs = Object.entries(NUMBERS).flatMap(([number, [words]]) => [
    field(number, words, own[number]?.most ?? "", { placeholder: `${given[number]}, by ${name}` }),
    field(`${number}-day`, "Last day", own[number]?.lastDay ?? "", { type: "date" }),
  ]);
  fillForm(
    form,
    inputs,
    `Leave a number empty to go by ${name}, or type none for no limit. Without a last day it holds until you change it.`,
    async (input) => {
      // The others stay as they are on the server, where they may be new since this was drawn.
      const numbers = Object.keys(NUMBERS)
        .map((number) => [number, input(number), input(`${number}-day`)])
        .filter(([, ...inputs]) => inputs.some(isNew))
        .map(([number, most, lastDay]) => ({ number, most: most.value, lastDay: lastDay.value }));
      if (numbers.length === 0) return say("Nothing was changed.");
      await act({ act: "allowance", email, numbers }, email);
    },
  );
}

const lastUsed = (time) => (time === undefined ? "Not used yet" : `Last used ${when(time)}`);
function showKeys({ authenticator, passkeys }) {
  const held = passkeys.length + (authenticator === undefined ? 0 : 1);
  const asks = (name) => (held === 1 ? "last" : name);
  at("opens").textContent =
    held === 0
      ? "A code that is sent to you opens this panel, and nothing more is asked. Once you add a passkey or an authenticator app, a code alone does not open it any more."
      : authenticator === undefined
        ? "One of your passkeys opens this panel."
        : passkeys.length === 0
          ? "A code that is sent to you opens this panel, together with one from your authenticator app."
          : "One of your passkeys opens this panel, or a code that is sent to you together with one from your authenticator app.";
  at("keys").replaceChildren(
    ...passkeys.map(({ addedAt, current, lastUsedAt, name }) =>
      led(
        boxed("tile", icon("key")),
        row(
          name,
          `Passkey, added ${when(addedAt)}. ${lastUsed(lastUsedAt)}.${current ? " This is the one you used." : ""}`,
          button(
            "Remove",
            () => act({ act: "remove-passkey", name }, name, asks("remove-passkey")),
            name,
          ),
        ),
      ),
    ),
    ...(authenticator === undefined
      ? []
      : [
          led(
            boxed("tile", icon("app")),
            row(
              "Authenticator app",
              `Added ${when(authenticator.addedAt)}. ${lastUsed(authenticator.lastUsedAt)}.`,
              button(
                "Remove",
                () => act({ act: "remove-authenticator" }, "", asks("remove-authenticator")),
                "the authenticator app",
              ),
            ),
          ),
        ]),
  );
  if (authenticator !== undefined) hideApp();
  at("app-add").hidden = authenticator !== undefined || !at("app").hidden;
}

function showState(state, isNews) {
  if (!isOpen()) {
    at("ask").hidden = true;
    document.body.setAttribute("data-open", "");
    at("panel").hidden = false;
    for (const name of ["views", "health", "leave"]) at(name).hidden = false;
    say("");
    showView();
  }
  showNeeds(state);
  showNow(state);
  showDay(state.day);
  showKeys(state);
  mails = state.mails;
  showSignUp(state.signUp);
  showPlans(state.plans, isNews);
  showTerms(state);
  setBy = state.terms;
  const mayCome = {
    closed: "Sign-up is closed, so only addresses you add may sign in.",
    waiting: "New addresses wait here until you let them in.",
    open: "Anyone with an email address may sign up.",
  };
  at("people-sum").textContent =
    `${many(state.people, "address", "addresses")} may sign in. ${mayCome[state.signUp.mode]}`;
  at("waiting-many").textContent = String(state.waiting.length);
  at("waiting-many").hidden = state.waiting.length === 0;
  at("waits").hidden = state.waiting.length === 0;
  at("waiting").replaceChildren(
    ...state.waiting.map(({ askedAt, email }) =>
      led(
        face(email),
        row(
          email,
          `Asked ${when(askedAt)}`,
          actOn("Let in", "let-in", email),
          actOn("Decline", "decline", email),
          actOn("Block", "block", email),
        ),
      ),
    ),
  );
  at("kept-out").hidden = state.blocked.length === 0;
  at("blocked").replaceChildren(
    ...state.blocked.map(({ blockedAt, email }) =>
      row(email, `Blocked ${when(blockedAt)}`, actOn("Unblock", "unblock", email)),
    ),
  );
  const heads = ["Account", "Speed", "Computers", "Connections", "Limits met"];
  at("busiest").replaceChildren(
    make("tr", ...heads.map((head) => make("th", head))),
    ...state.busiest.map(({ bytesPerSecond, computers, connections, email, limitsMet }) =>
      make(
        "tr",
        make("td", email === "" ? "A deleted account" : email),
        ...[speed(bytesPerSecond), computers, connections, limitsMet].map((each) =>
          make("td", String(each)),
        ),
      ),
    ),
  );
  at("busy").hidden = state.busiest.length === 0;
  fill(
    "met",
    [
      ...state.problems.map(({ at: time, what }) => row(what, when(time))),
      ...state.met.map(({ count, lastAt, what }) =>
        row(MET[what] ?? what, `${many(count, "time")}, last ${when(lastAt)}`),
      ),
    ],
    "Nothing was met, and nothing went wrong.",
  );
  fill(
    "log",
    state.log.map(({ about, at: time, by, what }) =>
      row(`${DONE[what] ?? what} ${about}`, `${by}, ${when(time)}`),
    ),
    "Nothing yet.",
  );
}

/** The terms that stand, by which each line says whether its account accepted them. */
let setBy;
const WAYS = { "sign-in": "by signing in", octant: "in Octant" };
const accepted = ({ at: time, by, from }) =>
  `Accepted the terms from ${lastDayOf(from)}, ${WAYS[by] ?? ""} on ${when(time)}.`;

let looksFor = 0;
async function showPeople(isNews = false) {
  const asked = (looksFor += 1);
  const asks = new URLSearchParams({
    find: at("email").value.trim(),
    plan: at("plan-shown").value,
  });
  const answer = await get(`/panel/people?${asks}`, isNews);
  // A later question was asked meanwhile, and its answer is the one to show.
  if (asked !== looksFor || refused(answer)) return;
  at("more").hidden = !answer.more;
  if (isNews && isBusy("found")) return;
  fill(
    "found",
    answer.people.map((person) => {
      const { addedAt, apps, connected, email, hasAccount, lastUsedAt, signedUp } = person;
      const { accepted: terms, goesAt, keptBytes, mostBytes, numbers, plan } = person;
      const most = mostBytes === undefined ? "" : ` of ${roomSize(mostBytes)}`;
      const hasRoom = keptBytes > 0 || numbers.room !== undefined;
      const hasOwn = Object.keys(numbers).length > 0;
      const parts = [
        hasAccount && (plans.length > 1 || hasOwn)
          ? `${planOf(plan.plan).name}${until(plan.lastDay)}${hasOwn ? " with other numbers" : ""}`
          : "",
        `${signedUp ? "Signed up" : "Added"} ${day(addedAt)}`,
        connected
          ? "Connected now"
          : lastUsedAt === undefined
            ? ""
            : `Last used ${when(lastUsedAt)}`,
        hasAccount ? many(apps, "app or computer", "apps and computers") : "Has not signed in",
        hasRoom ? `Artifacts take ${roomSize(keptBytes)}${most}, locked` : "",
        hasAccount && setBy !== undefined && terms?.from !== setBy.from
          ? "Has not accepted the terms"
          : "",
        goesAt === undefined ? "" : `Asked to be deleted, on ${day(goesAt)}`,
      ];
      const acts = [
        apps > 0 && actOn("Sign out", "sign-out", email),
        actOn("Remove", "remove", email),
        actOn("Block", "block", email),
        hasAccount && actOn("Delete account", "delete-account", email),
        actOn("Forget", "forget", email),
      ];
      const choices = [boxed("acts", ...acts.filter(Boolean))];
      if (terms !== undefined) {
        const says = make("p", accepted(terms));
        says.className = "quiet";
        choices.push(says);
      }
      if (hasAccount) {
        const [ofPlan, ofOwn] = [make("form"), make("form")];
        for (const form of [ofPlan, ofOwn]) form.className = "allowance";
        ofPlan.setAttribute("aria-label", `The plan of ${email}`);
        ofOwn.setAttribute("aria-label", `Numbers that ${email} has instead`);
        fillPlanOf(ofPlan, person);
        fillOwn(ofOwn, person);
        const own = make("details", make("summary", "Other numbers for this account"), ofOwn);
        own.className = "own";
        own.open = hasOwn;
        choices.push(ofPlan, own);
      }
      const line = led(face(email, connected), row(email, parts.filter(Boolean).join(" · ")));
      return changeable(line, email, ...choices);
    }),
    at("email").value !== ""
      ? "Nobody here has that in their address."
      : at("plan-shown").value === ""
        ? "Nobody may sign in."
        : "Nobody has that plan.",
  );
}

const VIEWS = ["overview", "people", "security"];
/** The view the address names, moved to when somebody chose it. */
function showView(isChosen = false) {
  const named = location.hash.slice(1);
  const chosen = VIEWS.includes(named) ? named : VIEWS[0];
  for (const view of VIEWS) at(view).toggleAttribute("data-shown", view === chosen);
  for (const link of at("views").children) {
    const isHere = link.hash === `#${chosen}`;
    if (isHere) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
    if (isHere) document.title = `${link.querySelector("span").textContent} · Octant Connect panel`;
  }
  if (!isChosen) return;
  scrollTo(0, 0);
  at(chosen).focus({ preventScroll: true });
}
addEventListener("hashchange", () => isOpen() && showView(true));

/** Asks for it all again, and again later while somebody can see it. */
async function showAll(isNews = false) {
  clearTimeout(news);
  const state = await get("/panel/state", isNews);
  if (refused(state)) return;
  showState(state, isNews);
  await showPeople(isNews);
  clearTimeout(news);
  news = setTimeout(() => {
    if (!document.hidden) void showAll(true);
  }, NEWS_MS);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && isOpen()) void showAll(true);
});

/** Whatever the browser says when nobody picked a passkey is no more than that. */
const picked = (asked) => asked.catch(() => undefined);
at("enter").onclick = async () => {
  say("");
  const asked = await send("/panel/passkey/ask", {});
  if (refused(asked)) return;
  const credential = await picked(getPasskey(asked.options));
  if (credential === undefined) return say("No passkey was used.");
  const used = await send("/panel/passkey/use", { askedId: asked.askedId, credential });
  if (!refused(used, "That passkey does not open this panel. Try another one.")) await showAll();
};
at("send").onclick = async () => {
  say("");
  at("send").disabled = true;
  const answer = await send("/panel/code/send", {});
  at("send").disabled = false;
  if (refused(answer)) return;
  sent = answer.askedId;
  const inLog =
    "Read it on the server with: docker compose -f apps/connect/compose.yaml logs connect";
  say(
    answer.sentTo === "mail"
      ? "The code is mailed. It works once, for ten minutes."
      : `${mails ? "The mail could not be sent, so the code is in the server's log." : "The code is in the server's log."} It works once, for ten minutes. ${inLog}`,
  );
  at("send").textContent = "Send a new code";
  at("send").className = "";
  at("where").hidden = true;
  at("open").reset();
  at("open").hidden = false;
  at("code").focus();
};
at("open").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const answer = await send("/panel/code/use", {
    askedId: sent,
    code: at("code").value,
    ...(at("app-asked").hidden ? {} : { authenticator: at("app-code").value }),
  });
  if (refused(answer)) return;
  at("open").reset();
  await showAll();
};
at("join").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const name = at("name").value.trim();
  const asked = await send("/panel/passkey/new", { name });
  if (refused(asked)) return;
  const credential = await picked(makePasskey(asked.options));
  if (credential === undefined) return say("No passkey was made.");
  const added = await send("/panel/passkey/add", { askedId: asked.askedId, credential, name });
  if (refused(added, "That passkey could not be added. Try again, or use another kind.")) return;
  at("join").reset();
  say(`Added the passkey ${name}. It opens this panel from now on.`);
  await showAll();
};
function showApp({ link, qr, secret }) {
  const picture = document.createElementNS(SVG, "svg");
  picture.setAttribute("viewBox", `0 0 ${qr.size} ${qr.size}`);
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", "A code for your authenticator app's camera");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", qr.path);
  picture.append(path);
  at("app-qr").replaceChildren(picture);
  at("app-link").href = link;
  at("app-key").textContent = secret.match(/.{4}/g).join(" ");
  at("app").hidden = false;
  at("app-add").hidden = true;
}
/** Nothing of what the app was given stays on the page. */
function hideApp() {
  at("app").reset();
  at("app-qr").replaceChildren();
  at("app-link").removeAttribute("href");
  at("app-key").textContent = "";
  at("app").hidden = true;
}
at("app-add").onclick = async () => {
  say("");
  const answer = await send("/panel/authenticator/new", {});
  if (!refused(answer)) showApp(answer);
};
at("app-cancel").onclick = () => {
  hideApp();
  at("app-add").hidden = false;
};
at("app").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const added = await send("/panel/authenticator/add", { code: at("app-first").value });
  if (refused(added, "Those digits did not work. Type the ones the app shows now.")) return;
  hideApp();
  say("Added the authenticator app. From now on a code that is sent to you needs one from it too.");
  await showAll();
};
at("leave").onclick = async () => {
  await send("/panel/sign-out", {});
  await showAsk();
  say("Signed out.");
};
at("day-form").oninput = () => showDay(drawn);
at("sign-up").onsubmit = async (event) => {
  event.preventDefault();
  const mode = new FormData(at("sign-up")).get("mode");
  const perDay = Number(at("per-day").value);
  const mostPeople = Number(at("most-people").value);
  editing.delete("sign-up");
  await act(
    { act: "sign-up", mode, perDay, mostPeople },
    `${mode}, ${perDay} a day, ${mostPeople} in all`,
  );
};
at("terms").onsubmit = async (event) => {
  event.preventDefault();
  // Only what is new, so that this takes back nothing that was set on the server meanwhile.
  const typed = Object.fromEntries(
    [
      ["terms", at("terms-page")],
      ["privacy", at("terms-privacy")],
      ["from", at("terms-from")],
    ]
      .filter(([, input]) => setBy === undefined || isNew(input))
      .map(([name, input]) => [name, input.value.trim()]),
  );
  if (Object.keys(typed).length === 0) return say("Nothing was changed.");
  const from = typed.from ?? setBy.from;
  // Another link under the same day mails nobody again.
  const asks = setBy?.from === from ? "corrected" : "terms";
  const about = `that hold from ${lastDayOf(from)}`;
  if (!(await act({ act: "terms", ...typed }, about, asks, ""))) return;
  editing.delete("terms");
  fillTerms(setBy);
};
at("terms-none").onclick = () => {
  editing.delete("terms");
  void act({ act: "no-terms" }, "");
};
at("unused").onsubmit = async (event) => {
  event.preventDefault();
  const typed = at("unused-months").value;
  const months = typed === "" ? undefined : Number(typed);
  const [about, asks] =
    months === undefined ? ["are kept", "kept"] : [`are deleted after ${months} months`, "unused"];
  if (await act({ act: "unused", months }, about, asks, "")) editing.delete("unused");
};
at("email").oninput = () => void showPeople();
at("plan-shown").onchange = () => void showPeople();
at("add").onsubmit = async (event) => {
  event.preventDefault();
  const email = at("email").value.trim();
  if (email === "") return;
  at("email").value = "";
  await act({ act: "add", email }, email);
};

showGround(at("ground"));
const first = await get("/panel/state");
if (first.kind === "not-signed-in") await showAsk();
else if (!refused(first)) await showAll();
