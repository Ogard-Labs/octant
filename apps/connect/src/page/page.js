import { getPasskey, post } from "./credentials.js";
import { makeKey, publicKeyOf, signedHeaders } from "./request.js";

const at = (id) => document.getElementById(id);
const address = location.origin;
let keyPair;

// The key stays in this browser's own storage, where no script can read it out.
const database = () =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("octant-connect", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
const keys = async (mode, act) => {
  const store = (await database()).transaction("keys", mode).objectStore("keys");
  return await new Promise((resolve, reject) => {
    const asked = act(store);
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
};

const WORDS = {
  // The sign-in that takes its place says enough.
  "not-signed-in": "",
  "code-refused": "That passkey did not work. Try again.",
  "not-allowed": "Your sign-in here has ended. Sign in again.",
  "too-many": "Too many tries from here. Wait a while, then try again.",
  "clock-differs": "This device's clock is off. Set it to the right time, then try again.",
  unanswered: "Octant Connect did not answer. Check your connection, then try again.",
};
const say = (text) => {
  at("notice").textContent = text;
};
const PARTS = ["ask", "numeric", "account", "again"];
const show = (name) => {
  for (const id of PARTS) at(id).hidden = id !== name;
};
const isEmpty = () => PARTS.every((id) => at(id).hidden);

/** What the service answered. Nothing at all, or what only a proxy would say, is a refusal too. */
async function answerTo(asked) {
  const answer = await asked.catch(() => undefined);
  return typeof answer?.status === "string" ? answer : { status: "refused", kind: "unanswered" };
}

async function send(method, path, value, signed = true) {
  const body = value === undefined ? "" : JSON.stringify(value);
  const headers = signed ? await signedHeaders(keyPair, { address, method, path, body }) : {};
  const asked = fetch(path, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === "" ? {} : { body }),
  });
  return await answerTo(asked.then((response) => response.json()));
}
const refused = (result) => {
  if (result.status !== "refused") return false;
  if (result.kind === "not-allowed") void leave().then(askToSignIn);
  else if (result.kind === "not-signed-in" || result.kind === "bad-proof") void askToSignIn();
  // With nothing below them yet, the words alone would leave no way on.
  else if (isEmpty()) show("again");
  say(WORDS[result.kind] ?? "The service could not do that. Try again.");
  return true;
};

const registration = async () => ({
  publicKey: await publicKeyOf(keyPair),
  name: "Web browser",
  platform: "browser",
  role: "device",
});

/** Ends this page's own sign-in, which can do nothing more. While it waits it is the only one named. */
async function leave() {
  const { members } = await send("GET", "/v1/circle");
  if (members?.length !== 1) return;
  const { entryId } = members[0];
  await send("POST", "/v1/account/sign-out", { kind: "one", entryId });
}

async function askToSignIn() {
  // A browser makes no passkey for an address that is a number.
  if (/^[\d.]+$|^\[/.test(location.hostname)) return show("numeric");
  const offered = await send("GET", "/v1/passkeys/offered", undefined, false);
  // Later on, what was just said here stands, such as that everything is signed out.
  if (isEmpty() && refused(offered)) return;
  show("ask");
  at("offered").hidden = offered.signIn === false;
}

async function showAccount() {
  const account = await send("GET", "/v1/account");
  if (refused(account)) return;
  show("account");
  at("who").textContent = `Signed in as ${account.email}.`;
  at("entries").replaceChildren(
    ...account.entries.map((entry) => {
      const row = document.createElement("li");
      const what = document.createElement("div");
      const more = document.createElement("small");
      const used = new Date(entry.lastUsedAt).toLocaleString();
      const state =
        entry.computer === undefined
          ? `Last used ${used}`
          : entry.computer.online
            ? "Online"
            : `Last in contact ${used}`;
      what.append(entry.name);
      more.textContent = entry.current ? `${state}. This browser.` : state;
      what.append(more);
      const out = document.createElement("button");
      out.type = "button";
      out.textContent = "Sign out";
      out.setAttribute("aria-label", `Sign out ${entry.name}`);
      out.onclick = async () => {
        const answer = await send("POST", "/v1/account/sign-out", {
          kind: "one",
          entryId: entry.entryId,
        });
        // Gone already when the answer to an earlier press was lost.
        if (answer.kind !== "not-found" && refused(answer)) return;
        say(
          entry.current
            ? "This browser is signed out."
            : `${entry.name} is signed out here. Your computers may still accept it. Take it off in Octant on one of them, under Settings › Computers & devices.`,
        );
        if (entry.current) await askToSignIn();
        else row.remove();
      };
      row.append(what, out);
      return row;
    }),
  );
}

at("passkey").onclick = async () => {
  const wanted = { registration: await registration() };
  const started = await answerTo(post("/sign-in/passkey/start", wanted));
  if (refused(started)) return;
  const { options, requestId } = started;
  let credential;
  try {
    credential = await getPasskey(options);
  } catch {
    // The person closed the prompt, or the browser has no passkey for this address.
    return say(WORDS["code-refused"]);
  }
  const answered = await answerTo(post("/sign-in/passkey/answer", { requestId, credential }));
  if (refused(answered)) return;
  const { code } = answered.back;
  if (refused(await send("POST", "/v1/sign-in/complete", { requestId, code }))) return;
  say("");
  await showAccount();
};
at("all").onclick = async () => {
  if (refused(await send("POST", "/v1/account/sign-out", { kind: "all" }))) return;
  say(
    "Everything is signed out here. Your computers may still accept your devices. To end that too, sign in to Octant on one of them and sign out everywhere there.",
  );
  await askToSignIn();
};

at("again").onclick = () => location.reload();

keyPair = await keys("readonly", (store) => store.get("key"));
if (keyPair === undefined) {
  keyPair = await makeKey();
  await keys("readwrite", (store) => store.put(keyPair, "key"));
  await askToSignIn();
} else await showAccount();
