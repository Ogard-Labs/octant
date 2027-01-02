# Providers and model endpoints

This is the current specification for the Settings pages that list bundled
provider drivers and the model endpoints Octant calls itself.
[DESIGN.md](../../DESIGN.md#settings-page) owns the Settings kit these pages
are built from and the provider card on Providers & Models;
[architecture](../architecture.md#providers) owns provider authority and
credential boundaries. Update this specification with an approved change, following the [design workflow](README.md#changing-the-design).

## Decided

The maintainer's wishes about how these pages look and are ordered.

- Octant Harness is a provider of its own. Model endpoints are where its models
  come from, so they are on its page, and Providers & Models shows it as one row
  (2027-01-01).
- One wizard adds an account or an endpoint, in a dialog over the page
  (2026-11-14, 2026-12-17).
- Model roles are one section, read as one list, with one control that suggests
  them all (2026-11-15, 2026-12-17).
- Where a model runs reads "This computer", never "Local host" (2026-11-29).

## Provider cloud opt-in

An eligible model endpoint's detail page includes **Provider cloud sessions**
after its data settings. **Allow cloud sessions** is a separate host setting,
off by default for each instance. Turning it on never starts a task or changes
the endpoint used by an existing thread. Unsupported endpoints show an
unavailable switch; an already-enabled endpoint can still be turned off after
it becomes unsupported. Turning it off blocks new submissions and requests
cancellation of known active jobs, without promising remote termination.

The Code thread's separate disclosure reviews the exact text and asks for
remote execution and cost consent per job. No key is entered in that review.
A local window or a paired device changes the setting or submits a job
(maintainer decision, 2026-11-12; built for a device the host's own person
paired).
Protocol and account
eligibility follow [Provider cloud sessions](provider-runtimes.md#provider-cloud-sessions);
this toggle is not evidence of API access or a successful billed call.

## Provider catalog

Provider catalog is a reference list of everything Octant can set up, inside
**Advanced** on Providers & Models ([Settings](settings.md#groups-and-pages)). A
deep link to a setting inside it opens the fold first. It lists every bundled
provider driver. Agent runtimes and model endpoints are two sections. A row is
one link named with its state ("Codex, off. Open setup"), and says the state in
words. The states are Ready, Sign in to use, Partly working, Checking…, Not
checked yet, Found, not added, Not looked for yet, Not on this host, Not added,
Off, Can't start, Version not supported, and Not available. The section says
that each driver is already installed and trusted, and how many are ready.
Opening a row replaces the page with that driver's setup sub-page, with Back and
Escape as on an endpoint's page. It leads with Set up, a list of steps (Find it
on this host, for runtimes only; Add it to Octant or Add the endpoint; Turn it
on; Sign in; Check the connection). The current step carries one sentence, one
action, and a polite live region where a refusal shows the host's reason with
Try again. A missing runtime's Find step offers **Install Claude Code**,
**Install Codex** or **Install Google Antigravity** when applicable, with the
sentence that says what runs and from where, and **Look again**; while it
installs, "Installing Codex…" in the live region and **Stop**. Once the host
finds it, the step adds it and switches it on ([Provider runtimes: Installing a
missing runtime](provider-runtimes.md#installing-a-missing-runtime)). Every
other runtime still says to install it from its maker, then look again. The page
also holds the runtime's own Providers & Models card (an endpoint links to its
own page under Octant Harness instead). It says its state (Available, Enabled, Signed in,
and Ready, each in words), What it can do (Chat, Work, Code, and Agent loop in
plain sentences, which also say whether Octant's sandbox or the runtime's own
confines a runtime, as the confinement matrix in the architecture records it),
and Package (Bundled with Octant, installed, trusted and by whom it was
reviewed, and the driver version). It offers no install or trust action, because
a bundled driver needs neither. Opening the page or a setup runs nothing.

### A runtime whose saved binary is gone

A scan repairs what it can prove. When a runtime's saved binary no longer exists
as a file and the scan found the same driver elsewhere, the host points the
runtime at the launcher the scan examined, in the same pass. Only the binary
path changes: the runtime's switch, sign-in, and every other setting stay as
they were, a saved binary that still exists is never replaced, and a failed or
cancelled scan repairs nothing. Runtimes move when they are reinstalled another
way or update themselves. For the same reason a runtime created from a scan
saves the launcher path (`~/.local/bin/claude`), never the versioned file it
resolves to, which the runtime's own updater deletes.

What the scan cannot repair by itself stays an offer. A runtime card whose saved
binary is missing or reported incompatible, while the latest scan found the same
driver at another path, says so on its row ("Found at ~/.local/bin/claude
(2.1.306).") beside a "Use it" button, so a closed card never reads as not
installed. The card is missing when the scan searched where the saved binary
should be and did not find it, or when its last check could not start it. A
runtime that is off and that the scan did not find counts too, wherever its
binary was saved: nothing checks a runtime that is off, and the host refuses to
turn it on while its binary is gone, so without the offer such a card had no way
out. A saved binary that starts and answers is never second-guessed, and a
failed or cancelled scan offers nothing. The offer names the launcher path the
scan examined, not the versioned file it resolves to, so it survives the
runtime's own updates; of several candidates it takes a compatible one with the
highest version, and a candidate the scan itself found incompatible or
unavailable is never offered. Pressing it opens the details, where the host's
answer is reported. Neither the repair nor the offer ever turns the runtime on.

Clicking the offer sends the `locate-binary` command on a separate route that
takes only a scan choice. The host accepts the path only when it is a candidate
of the same driver kind from its own latest scan, then checks it as it checks a
picked file (executable regular file, version probe under the same confinement)
and only then changes the card's binary path, leaving its other settings alone.
An enabled runtime is checked again right away. The answer is the version the
host read, or the host's reason. A Full pairing acting as the host's person can
also choose a scanned binary on that computer. The native file picker stays on
the host.

### Claude API-key profiles on a headless host

A browser without credential authority can create a named Claude API-key
profile without a credential.
The key input remains disabled, with guidance to run
`octant provider key set "Profile name"` on the Linux host, then check the
connection. For a macOS host, the guidance directs the person to open the
profile in Octant desktop to add its key. This guidance remains in the created
profile’s Setup section, including after returning to Settings. Creation stores only the configuration and uses the existing
per-instance account-directory allocation. Desktop creation still requires
a key and saves it through native IPC. A secret from a browser without
credential authority is refused before profile creation. A device the host's
own person paired, a paired browser included, sets the key itself
([Architecture: Security and authority](../architecture.md#security-and-authority)).

### Claude gateway accounts

A Claude account signs in with a Claude subscription, an Anthropic API key, or
a **Gateway** (maintainer decision, 2026-11-18): the person's own gateway that
speaks the Anthropic API, such as a company proxy. The wizard's Connect step
and the account's Authentication setting offer all three. Gateway asks for the
gateway's **address** and its **token**.

- **Address.** Kept in the account's configuration (`gatewayBaseUrl`, present
  exactly when the account signs in through a gateway). It must be HTTPS, or
  plain HTTP only on this computer or a private network, judged by the
  [Ollama address rule](#endpoint-address-and-stored-key); a plain-HTTP
  address on the local network shows the same warning that prompts and
  replies travel unencrypted. It may have a path (a trailing slash is
  dropped) but no credentials, query or fragment.
- **Token.** Stored, replaced and removed exactly as a Claude API key is: the
  same credential broker and host credential store, the desktop app over
  native IPC, `octant provider key set "Profile name"` on the host, or a
  paired device. A browser without credential authority creates the account
  without its token and shows the host-terminal guidance above; a token typed
  there is refused before the account is created. Changing the address, or
  moving between a gateway and Anthropic's own API, deletes the stored token
  or key, so a credential is never sent somewhere it was not entered for.
- **This computer's gateway.** When the host's own environment sets
  `ANTHROPIC_BASE_URL` to an address Octant accepts, the wizard's Gateway
  choice offers **Use the address from this computer's environment**, which
  fills the address only when the person presses it. The host sends the
  address and whether `ANTHROPIC_AUTH_TOKEN` is set, never a token value, and
  when one is set the field says Octant does not read it and the account needs
  its own.
- **Launch.** The account runs in its own account directory, like an API-key
  account, with `ANTHROPIC_BASE_URL` set to its address and
  `ANTHROPIC_AUTH_TOKEN` set to its broker-resolved token, and every other
  ambient Anthropic and Claude credential stripped (`ANTHROPIC_API_KEY`,
  `CLAUDE_CODE_OAUTH_TOKEN`, and outside Strict the host's own
  `ANTHROPIC_BASE_URL`). No other account receives its address or token, and
  Octant does not rotate, fail over or balance between accounts. Credentials
  never appear in process arguments.
- **Connection check.** Check connection reads the account's model list
  through the gateway as an API-key account's check reads Anthropic's, and a
  missing token reads as a missing key, with guidance to store the token.
  Claude artifacts and
  plan limits are not offered: a gateway has no claude.ai account.

## The Octant Harness page

**Models › Octant Harness** holds one provider's settings, in the order a person
sets it up. Octant Harness is Octant's own agent: it runs models the person
reaches with a key, a sign-in or an address, with Octant's own tools. It has
more to set than an account of another agent, so it has a page where an account
has its details. When Settings lists the page is in
[Settings](settings.md#groups-and-pages), and what its switch decides is in
[Octant Harness](native-harness.md#the-switch).

1. **Use Octant Harness**, marked **Experimental**. Off, its line says that no
   thread or agent runs on it, and the rest of the page stays and can still be
   changed, because voice, images and thread titles go on using the endpoints.
2. **Endpoints**, where its models come from ([below](#endpoints)).
3. **Models**, what the model picker offers from them ([below](#models)).
4. **Advisor**, the model its threads ask for a second opinion ([Model
   roles](#model-roles)).
5. **Instructions**, a text this provider alone gets ([Octant
   instructions](octant-instructions.md#octant-harness-instructions)).
6. **Tools** and **Limits** ([below](#tools-and-limits)).

A computer older than the switch has the endpoints, their models and the Advisor
on this page, and leaves out what it cannot keep: the switch, a model's price,
the instructions, the tools and the limits. Its harness always runs.

### Endpoints

The line under the heading says that Octant Harness's models come from here, how
many endpoints are ready and how many need the person. With none, the
section says that Octant Harness needs one, an API provider or a service the
person runs, beside **Add endpoint**; otherwise **Add endpoint** is the list's
last row. An endpoint is a single link named with its state ("Team gateway, not
working, open details"). It says its name, who is signed in, or the host and
"API key" or "No key", its state in words and never by colour alone, and how
many of its models are shown. All of that stands on one line under the name, as
a configured provider's does, and a row that needs only a button has it before
its arrow. The states are Ready, Sign in to use, Sign in
again, Signed out, Checking…, Can't connect, Key refused, Request denied, Can't
read key, Key needed, No access, Sign-in doesn't match, Not working, No models
yet, Not checked yet, and Off. Key refused is only a key the service rejected
(HTTP 401); a 403 reads Request denied, a saved key the credential store could
not give back reads Can't read key, and a check that never had a key to send
reads Key needed, so a working key is never called refused. One that needs you
adds one plain sentence and exactly one fix button (Sign in, Sign in again, Try
again, Replace key, Add key, Edit address, Add model IDs, Check now, Check
again), announced through a polite live region on that row; a failed check never
raises a page-level banner. The switch is on the detail page, and an endpoint
that is off says on its row that it is kept and not offered.

### Models

The models of every endpoint that is on are one list, so a person compares and
chooses them in one place instead of opening an endpoint at a time. Each
endpoint's models are a fold under its name, which says how many there are and
how many are hidden. A fold of at most twelve is open to begin with. One search
and one choice of Shown, Hidden or All cover all of them, open the folds they
find something in and leave out the rest. An endpoint's own page lists its
models the same way, without the fold. With nothing to list, the section says
which it is: the endpoints are still being read, there is none, or every one of
them is off. While Octant Harness is off it says that the model picker offers
these once it is on.

A model's row has its name, with its id in the tooltip, its context window and
price in one line, the plain tags "Reads images" and "No tools · Verify tools",
and the switch that shows or hides it in the model picker. An unverified model
gives the reason its last tool check left it so, whether a person ran that check
or the host ran it at the model's first use. What Verify tools sends is said
while a listed model carries it. The model's name opens what the person can set
for it:

- **Context window**, for a model whose service does not say it, or says it
  wrong.
- **Price**, in US dollars per million tokens: input, cached input and output.
  Input and output go together, and without a price of its own a cached token
  costs what an input token does. Empty boxes show Octant's own price list,
  which then applies, so clearing them goes back to it. The three are one
  setting, so half a price is never sent. Every estimate of what a request on
  that model cost uses it, whoever asked: a thread, an agent, the Advisor, a
  summary or a review. The line under the boxes says that the service bills its
  own price. A ChatGPT plan bills nothing by the token, so there the line says
  that instead, and the row names a price only where the person entered one.

Both are saved when the person leaves their boxes or presses Enter, and no box
closes while a save or a check runs: what is typed meanwhile stays, and so does
the cursor. What cannot be read as a number or is refused also stays in the box,
with what is wrong under it, and a refused one has **Retry**.

### Tools and limits

**Tools** has one switch for each thing Octant Harness does beyond reading and
searching files, which it cannot work without: Run commands, Change files, Read
web pages, Search the web, Ask you questions, Second opinion, Look up earlier
messages, Skills, Diagnostics, Goal and To-do list. A name opens what the tool
is for and what goes with it. Off keeps the tool from the model in every thread
on Octant Harness, whatever access the thread has, and on allows nothing the
thread's access does not. The switches write the same list as Settings ›
Permissions › [Blocked tools](settings.md#permissions), so each
place shows what the other blocked, a tool named there that has no switch here
is said under the list, and a change applies the next time Octant Harness starts
in a thread. Diagnostics and a goal's checks run commands, so they stop with
**Run commands** and say so. **Search the web** off also keeps a model from a
web search of its own. A device that may change the list may use the switches.

**Limits** holds four numbers. [Octant Harness](native-harness.md#limits) says
what each one stops. A number is saved when the person leaves it or presses
Enter, never while it is typed, because the next request already goes by it.
Numbers changed one after another all last, however slowly the computer answers.
One it does not take goes back to the number it holds, and that row says why,
since the top of the page is out of sight from there.

| Limit                          | Standard | Range      |
| ------------------------------ | -------- | ---------- |
| Wait for a silent model        | 120 s    | 30–1,800 s |
| Tries when a service is busy   | 5        | 1–10       |
| Time for a command             | 120 s    | 10–600 s   |
| Command output the model reads | 32 KB    | 4–48 KB    |

### Endpoint detail

Opening a row replaces the page with the endpoint's detail sub-page. Back ("Back
to Octant Harness") and Escape return to the list, with focus on the row.
The page says the endpoint's state, its model count and when it was last
checked, and has **Check now**. It leads with the one fix. Its sections are:

- **Sign-in or API key.**
- **Models.** **Use this endpoint** turns the endpoint off while keeping its
  settings. Its models follow, as in [Models](#models).
- **Where your data goes.** Two switches the person sets, with per-model
  overrides.
- **Cloud sessions**, where the endpoint offers them.
- **Connection.** Name, address, authentication, key and protocol. The
  connection has one Save; the name's own Save shows only once the name is
  edited (Enter saves it too). Clear stored API key shows only while a key is
  stored. **Diagnostics** holds the address, protocol, authentication, last
  check with the host's precise answer, tool use, and capabilities, and opens by
  itself only while the endpoint is failing.
- **Remove**, confirmed in a dialog that starts on Keep and names the model
  roles that lose a model.

Precise terms (protocol names, bearer, capability names) appear only in
Diagnostics.

### Subscription sign-in lifecycle

The sign-in section shows Checking sign-in until the host answers. Opening the
browser, waiting for consent, checking completion, signed in, cancelled, and
failed states are explicit and announced. A pending attempt offers the sign-in
page link and I've finished in the browser. Opening Settings never starts a new
sign-in or acknowledges terms. Returning to Settings resumes the originating
window's pending host attempt; repeated Begin requests reuse it. Attempts expire
with the provider deadline and do not survive a host restart. Each host request
times out after 15 seconds so a stalled connection cannot lock the completion
check; retrying keeps the same host attempt.

Signed-in account details keep Sign out visible with a description of its scope.
Octant asks for provider revocation when supported, then removes the local grant.
If revocation fails, it keeps the grant and offers an explicit local-only action.
Neither action promises removal of every provider account connection.

### Organization sign-in (Azure AI Foundry)

An Azure AI Foundry endpoint signs in with an API key or with the organization's
Microsoft Entra ID account ([Enterprise provider
identity](enterprise-provider-identity.md) owns the authority and binding
rules). Add endpoint's Connect step for Azure AI Foundry has a **Sign in with**
choice (API key, or Organization account (Microsoft Entra ID)). The organization
account replaces the key field with Directory (tenant) ID and Application
(client) ID; both must be GUIDs, are saved lowercased, and a domain name or
`common` is refused with a sentence naming what to paste. The endpoint is added
with no key and reads Sign in to use; the sign-in starts from its detail page,
never from Add endpoint: it needs the saved endpoint, whose tenant, client and
address it is bound to. Only the ChatGPT plan and OpenRouter
sign in from the dialog.

The detail page's Sign-in section works as a subscription's does, with the
button "Sign in with your organization", the consent line naming what the
sign-in does, "Signed in as" the account the directory named, and a Sign out
line that says it removes this computer's sign-in only and does not end the
organization session (sign-out answers Signed out on this computer). Connection
keeps the endpoint's sign-in method: its Authentication select (API key or
Organization account) and the tenant and client fields, and a note that
switching methods removes what was stored for the other. An organization account
adds the checkbox "Allow sign-in with a code from this computer's terminal", off
by default, whose hint names `octant provider sign-in "<name>"` for a host
without the desktop app and says many organizations block signing in with a
code. A device code is shown only in the terminal that ran the command, in a
local desktop window, or on a device the host's own person paired with Full
access; every other remote client is refused. The sign-in otherwise runs
through the browser ([Enterprise provider
identity](enterprise-provider-identity.md) owns the rule; maintainer request,
2026-11-12). Built: in a local desktop window or on such a device, a signed-out
endpoint that opted in offers "Sign in with a code" beside the browser
sign-in; it shows the terms,
then the code, its page, and a line saying to enter a code only because the
person just started the sign-in there. Diagnostics adds "Signed in for", the
tenant, client, and origin the last check bound to.

Row states read the host's reason: Sign in to use (no sign-in), Sign in again
with "Your organization asks you to sign in again in person…" (multi-factor or a
consent prompt; the sign-in is kept), Signed out (the sign-in ended), No access
(signed in without a role on the resource; no fix, a sentence naming the role to
ask for), and Sign-in doesn't match (the sign-in is for another tenant, client,
or address; Sign in again). None offers a key. The row names the account
("Signed in as" the account the directory named) once the endpoint's page has
read its sign-in in this window; the list never asks for it, because that status
renews the token at the directory, so each row would cost a request to the
organization's issuer. Until then, and whenever the last check found the sign-in
gone, the row says the host and "Organization sign-in".

### Organization sign-in (a gateway's own issuer)

An OpenAI-compatible or Anthropic-compatible endpoint the person adds by
address (not a preset) may sign in at the organization's own OpenID Connect
issuer instead of a key ([Enterprise provider identity](enterprise-provider-identity.md)
owns the authority and binding rules). Connect's **Sign in with** choice (API
key, or Organization account (your sign-in provider)) replaces the key field
with Issuer, Client ID, and Scope. The issuer is trimmed and otherwise saved
exactly as typed, since the host compares it with what the tokens name; a
value that is not an https address, a client ID with other than letters,
digits, `.`, `_`, `~`, or `-`, or an identity scope such as `openid` is
refused with a sentence naming all three. The endpoint is added with no key
and reads Sign in to use; the sign-in starts from its detail page.

The detail page's Sign-in section works as Azure AI Foundry's does, with the
gateway's own consent line. Connection shows the issuer as fixed text, never as
a field, and offers Client ID and Scope; the note says changing the client,
scope, or address signs the endpoint out and that the issuer is fixed, so
signing in at another means adding a new endpoint. It offers no key field, no
key clear button, and no subscription sign-in, and a key endpoint offers no way
to become an organization one. Diagnostics' "Signed in for" names the issuer,
client, and origin. Row states are those of the Foundry sign-in; No access says
the gateway refused the account and names no Azure role.

### Organization sign-in (Amazon Bedrock)

An Amazon Bedrock endpoint signs in only at the organization's single sign-on
portal ([Enterprise provider identity](enterprise-provider-identity.md) owns the
authority and binding rules), and that sign-in begins on the host, in a terminal
with `octant provider sign-in "<name>"` or in a local desktop window, which may
show the code itself, or from a paired device over its authenticated session
(maintainer decision, 2026-11-12). A device code shown on a page someone else
can reach is how device-code phishing works, so no unauthenticated page, peer
computer or agent grant begins one or shows a code. The card also
offers the opt-in "Use my AWS profile", off by default, which reads the person's
existing cloud profile in place of the portal sign-in (maintainer request,
2026-11-12). Built: the card shows "Sign in with a code" beside the terminal
command in a local desktop window and on a device the host's own person paired
with Full access; every other client has the command alone. Built
(maintainer decision, 2026-11-16, under [Provider reach Octant no
longer narrows](approvals.md#approval-policies)): when the endpoint is signed
out, the detail page's Sign-in section also offers "Use my AWS profile" (a
profile name and Connect profile) and long-lived access keys (Access key ID,
Secret access key and Connect keys) beneath a warning that such keys work until
someone revokes them and that a profile with single sign-on is preferred. A
local window or a device the host's own person paired connects either (unproved
and restricted remote devices are refused), after the sign-in terms were
accepted once. The host's credential broker reads the profile in place on each
renewal as the AWS CLI does (shared-file keys, the token `aws sso login` cached,
`credential_process`) and keeps the key pair; the server stores only the
pointer, the journal names only the reference, and a refusal names its cause (no
such profile, no current single sign-on session, a `credential_process` that
printed no credentials, a role that asks for an MFA code, a role AWS refused to
let the source assume, or a source Octant does not read). A profile with a
`role_arn` is built (maintainer requests, 2026-11-18 and 2026-11-19): the broker
assumes the role at the token service, from the credentials of its
`source_profile` (which may itself assume a role, up to five in a row, a cycle
refused), from the broker's environment keys for `credential_source =
Environment`, from EC2 IMDSv2 for `credential_source = Ec2InstanceMetadata`
(`PUT /latest/api/token` with `X-aws-ec2-metadata-token-ttl-seconds`, then role
discovery and `GET /latest/meta-data/iam/security-credentials/<role>` with
`X-aws-ec2-metadata-token`), from ECS container metadata for `credential_source
= EcsContainer` (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` against
`169.254.170.2`, or a validated `AWS_CONTAINER_CREDENTIALS_FULL_URI` allowing
HTTPS or plain HTTP on loopback and AWS link-local container endpoints, with
`AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE` or
`AWS_CONTAINER_AUTHORIZATION_TOKEN`), or with `AssumeRoleWithWebIdentity` and
the token in `web_identity_token_file`. Each metadata fetch is bounded by a
one-second timeout; if metadata cannot be reached, the refusal is `"This profile
reads credentials from EC2/ECS metadata, which this computer can't reach."` The
broker honours `role_session_name`, `external_id`, `duration_seconds` and the
profile's `region` (the regional token service, else the global one), signs
`AssumeRole` with its own Signature Version 4 signer, and keeps non-MFA role
credentials in the grant until five minutes before they expire, then assumes the
role again. For a role profile declaring `mfa_serial`, the existing sign-in
panel asks for the person's six-digit MFA code when connecting and again when
the role session expires; the broker passes `SerialNumber` and `TokenCode` to
STS `AssumeRole`, refuses a missing, malformed, or STS-rejected code with a
clear sentence, and keeps the assumed temporary session credentials in broker
memory only (never in the Keychain or journal) for the role session's lifetime
(default one hour). Strict changes nothing here. Provider runtimes on Bedrock
(such as Claude Code and Codex with their own Bedrock settings) read the
person's profile, environment, and refresh settings directly and do not use this
path. Add endpoint's Amazon Bedrock card opens its own Connect: Name, Region
(where the models run), Access portal, Portal region, Account ID, Role (the
permission set), and Model IDs (1 to 64, since Bedrock lists none a role may
use), each with a one-line hint, and no key or address. A pasted account written
`1234-5678-9012` and a portal address with the address bar's trailing `/#/` are
tidied; anything else the host refuses gets one sentence naming every field. It
has no further steps: the models are named on Connect and checking their tools
needs the sign-in, so after Check and add the dialog offers Check again and
Finish.

Its row names the role and account ("Signed in as <role> in account <id>") when
the host holds a sign-in for the endpoint, and otherwise is the runtime host and
"Organization sign-in". The row asks the host the same status question the
detail page does, whose answer comes from the endpoint's stored sign-in and
configuration with no broker call; as on the page, a last check refused for want
of a sign-in (it ended, or the broker no longer holds it) keeps the host and
"Organization sign-in". Row states read the host's reason: Sign in to use and
Signed out each say, in one sentence, to run the command in a terminal on the
host and enter the code at the organization's access portal, with Check again as
the fix; Sign-in doesn't match (a sign-in for another portal, account, role, or
region) says the same; No access (the portal does not give the role, or the role
may not use the model) has no fix; and Can't connect shows the host's sentence
about its sign-in service, since a check signs a request and sends nothing to
Bedrock. The detail page's Sign-in section reads whether the host holds a
sign-in: Signed in as the role and account with a Sign out that asks the portal
to end the session and removes this computer's sign-in, or the command to run
with Check again. The host's answer says only that the endpoint names a sign-in,
so when the last check was refused for want of one (it ended, or the broker no
longer holds it) the section says that sign-in no longer works and gives the
command instead of Signed in as, keeping Sign out to clear what is left of it.
It never offers Sign in, and the page does not say the same guidance twice.
Connection edits the region, portal, portal region, account, role, and models,
and its note says changing anything but the models signs the endpoint out.
Diagnostics names "Signs in for", the role, account, and portal.

Octant Harness has a mark of its own in provider lists and model pickers; the
surrounding control supplies its accessible name.

A provider's label names its runtime the way the person knows it: Claude Code
and Codex by their product names, never the library Octant drives them through
("Agent SDK"), and the label is left out where the provider's own name already
says it. A model picker group names where it runs as "This computer".

### Additional CLI accounts

Every Claude and Codex provider card offers Add account in its **…** menu, and
the Providers page offers **Add provider**. Both open one wizard, a dialog over
the page. While Next waits for a choice, the dialog says so ("Choose a
provider."). Its steps are Provider, Connect, Set up, Verify and Finish. Opened
from **Add provider** its first step also offers **Octant Harness**, and
choosing it runs [Add endpoint](#add-endpoint)'s steps in the same dialog. A
host's refusal is said in the dialog.

1. **Provider.** Every agent runtime the page offers, each with a one-line
   description. The ones the host found come first, and each says whether the
   host found it. A card that cannot be added here says why on the card. Nothing
   is chosen when the dialog opens. Opened from a card's Add account, the dialog
   is titled with the provider's name (Add Codex account) and starts on Connect
   with the card's provider chosen; Back returns to this step.
2. **Connect.** The provider's existing authentication choices (a subscription
   or the provider's own login, an API key, or for Claude a
   [gateway](#claude-gateway-accounts)), each saying what will happen. An API
   key goes only through the existing secret-store path: it is read from the
   field when the account is created and never kept in page state. A provider
   with one way to sign in and nothing to enter for it (Codex, Pi) has no
   Connect step: Set up says in one line how it signs in.
3. **Set up.** The name (suggested as "<card name> (2)", the next free number),
   the accent for Claude and Codex, and under Advanced the detected binary with
   Change… and the read-only account directory the host assigns. Add at the end
   of this step is the only step that creates the account, through the same
   create commands as before; Cancel before it adds nothing.
4. **Verify.** For Claude and Codex, **Sign in**, which runs the account's own
   sign-in from here, and the exact command for the new account (naming the
   directory the host assigned) with a copy button, for older versions and for
   whoever prefers a terminal
   ([Settings](settings.md#models-providers-and-skills)). For other runtimes,
   the provider's sign-in guidance. Check connection shows the host's own
   answer, ready or the refusal reason and next step.
5. **Finish.** A summary, and Finish.

The wizard adds no route and no authority. Its account steps cover the agent
runtimes the Providers page offers, its endpoint steps the HTTP model
endpoints, and image profiles keep Image generation. Cards for other drivers,
and the single runtime card on a provider's own page, have no Add account.

Every Claude subscription card and every Codex card also offers **Sign in**
while the account needs one, and in its **…** menu otherwise. The host runs the
account's own sign-in command, which opens the browser; the card then says to
finish signing in there, offers the sign-in page again, and checks every two
seconds until the CLI is done, when it says Signed in and checks the connection.
A Claude card also takes the code a Claude sign-in page shows when the browser
could not reach the CLI. A failed sign-in shows the CLI's own last line. The
same account steps work from the person's own terminal on the host with `octant
account add`, `list`, `sign-in`, `status` and `remove`; Octant's own terminals
do not carry them.

### Claude artifacts

Every Claude Code card's details carry one host-scoped switch, **Enable Claude
artifacts**, off for every account until the person enables it (maintainer
requests, 2026-10-27 and 2026-10-28). It makes the choice available; it switches
no thread. Its help says what it does: the account's Work and Code threads may
publish documents, reports, and pages to the person's claude.ai account instead
of making an Octant artifact; Octant's own stay the default and each thread
chooses for itself; a published page leaves this computer; below Full access
Claude asks before each publish, and at Full access nothing asks, publishing
included ([the Full access rule](approvals.md#guardrail-levels-and-strict));
Plan never publishes. A warning beside the switch says what it does to
telemetry: Claude artifacts need Claude Code's usage telemetry to Anthropic.
Outside Strict it follows the person's own Claude Code settings, as it does on
its own. Under Strict, enabling Claude artifacts turns that telemetry on for
threads that use Claude artifacts with this account; error reports and
conversation uploads stay off. Turning the switch on opens a confirmation that
repeats the warning, with Cancel focused; cancelling leaves it off. Turning it
off needs no confirmation. An API-key or gateway account cannot enable it
("Claude artifacts need a claude.ai sign-in"), nor can a host that exports its
own opt-out: `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, or a truthy
`DISABLE_TELEMETRY` or `DO_NOT_TRACK` (the card says the computer's own
telemetry opt-out keeps Claude Code's telemetry and Claude artifacts off).

The switch is the account's `artifactDelivery` field, changed only by the
`set-claude-artifact-delivery` provider command and journaled as an ordinary
`provider.instance-configuration-changed@1`. Creating an account or saving
its configuration never sets it; a saved change to API-key or gateway authentication
clears it. The provider route and remote forwarding admit the command only from
this host's own window or a Full person-paired device (journaled as that
device), exposed in a paired browser under Computer settings › Providers;
restricted, read-only, unproved, and agent-grant sessions are refused. The
command keeps the running runtime, its readiness, and its models, and reports
the account's `nativeArtifacts` capability again at once; the driver reads
the setting at every launch (one per turn) and every Artifact call. Each
thread's own choice, its offer, and its controls are in [Canvas](canvas.md);
the runtime and its launch in
[Provider runtimes](runtime-claude.md); the authority and the
telemetry exception in
[Architecture: security and authority](../architecture.md#security-and-authority).

Under the Claude artifacts and Claude Design rule ([Claude Code
runtime](runtime-claude.md) and [Approval
policies](approvals.md#approval-policies); maintainer decision, 2026-11-16) the
switch alone offers the tool in the account's Work and Code threads, with every
action so Claude Design works, the telemetry follows the person's own settings
outside Strict, and each account keeps its own switch ([several Claude
accounts](runtime-claude.md)).

### Claude Code Mode

**Settings › Experimental › Claude Code Mode** holds a switch for each Claude
account, on a row that says it is the account ("Account: Claude Code"), off
until the person enables it. The local account details show its state and open
Experimental. A paired browser or another computer's provider page without that
destination keeps the same switch in account details. It opts the account's Work
and Code threads outside Plan and Strict into Claude Code's experimental Code
Mode on Claude Code 2.1.330 or later, without lifting Octant's telemetry guards.
A warning beside the switches says that Code Mode is experimental and may change
or fall back to ordinary tools in any Claude Code release, that generated
JavaScript runs in Claude's own process outside the command sandbox, and that
resuming a Code Mode session with Code Mode off may fall back permanently to
ordinary tools (Claude Code 2.1.339+) or require Code Mode to stay on in older
releases. Turning the switch on opens a confirmation that repeats the warning,
with Cancel focused; turning it off needs no confirmation. A gateway account
cannot enable it ("Claude Code Mode does not work through a gateway account"),
and an install whose probed version is older than 2.1.330 disables enabling with
the installed version named.

The switch is the account's `codeMode` field, changed only by the
`set-claude-code-mode` provider command and journaled as an ordinary
`provider.instance-configuration-changed@1`. Creating an account or saving its
configuration never sets it; a saved change to gateway authentication clears
it. The provider route admits the host's own person (a local window or a device
they paired at Full, journaled with that device's actor) and refuses narrower
paired devices, unproved devices, agent grants, and unproved pairings
([Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing)).
The command keeps the running runtime, its readiness, and its models; the driver
reads the setting at each launch ([Provider runtimes: Code Mode](runtime-claude.md#code-mode)).

### Add endpoint

**Add provider** and Octant Harness's **Add endpoint** open one dialog. Add
provider asks first what runs the agent; choosing Octant Harness there leads to
the question **Where do Octant Harness's models come from?**, where Add endpoint
opens. It offers **API providers** (the
sign-ins, then the presets) and **Custom endpoint** (the kinds), with nothing chosen.
From Add provider, while Octant Harness is off, it says that adding one turns
Octant Harness on, and the switch goes on once the endpoint exists. ElevenLabs,
which has voices and no model for a thread, is not offered then. Add endpoint
leaves the switch alone, since an endpoint may be wanted for dictation or images
only. Its steps have the wizard's names: Connect is the endpoint's address and key,
Set up chooses its models, Verify checks their tools and Finish chooses what
agents use. Amazon Bedrock ends at Connect. Connect's Back returns to the first
step, and Cancel and the step's main action are always in reach, however long
the step is. A provider without a bundled mark is told apart by a monogram of
its own name. Connecting Amazon Bedrock? shows only on the custom
OpenAI-compatible endpoint, not on a named provider's Connect.

The sign-ins (ChatGPT plan, OpenRouter) show their terms once chosen and start
from the dialog's main button. An organization's sign-in starts on the endpoint's page
once it is added ([above](#organization-sign-in-azure-ai-foundry)).

A preset is a named service added with a pasted key (OpenAI API, OpenRouter API,
OpenCode Go, OpenCode Zen, Mistral, xAI API, Requesty, ElevenLabs, Hugging
Face). Choosing it opens Connect with
the name, address and protocol filled in and the key hint naming the page where
the key is made, as a link; the address stays editable, and the result is an
ordinary endpoint of its kind. The custom kinds are Azure AI Foundry, Amazon
Bedrock, OpenAI-compatible, Anthropic-compatible and Local (Ollama).

Connect asks for a name, the address, and the key, each with a one-line hint,
and no control is held without a sentence saying why; what is wrong with a
field (an empty name, an address the host would refuse, a missing required key,
an id that is not a GUID) is said under it once the person typed in it and left
it, or pressed Check and add, which then moves focus to the first wrong field,
and the line goes as soon as the value is right; protocol, how the key is sent,
and "It takes no key" are under Advanced, and an Azure address entered as
OpenAI-compatible offers Switch to Azure AI Foundry. Azure also names at least
one deployment, because the host cannot add it without one. Check and add adds
the endpoint and shows its row state in the dialog, with its fix; from then on
the endpoint exists, and closing the dialog keeps it.

Set up lists a short catalogue whole and chosen; a long one is searched, lists
at most eight matches with a count of the rest, starts with nothing chosen, and
has an Add by ID row; models left unchosen are hidden from the model picker.
Azure edits its deployments; Local lists the models installed in Ollama, with no
Add by ID.

Verify checks each chosen model, one request at a time, after a button that says
how many requests it sends; each model reads Checking…, Verified, or "No tools"
with the reason and Retry, and a failed check never stops the endpoint being
added. The same check also runs by itself the first time a model is used,
because it is a capability probe and not a grant, and the button stays
(maintainer request, 2026-11-12). Ollama models are checked the same way on this
computer: the button says the requests run locally rather than that the service
may bill, and a model Ollama says takes no tools reads No tools without a
generating request, with that reason.

An Ollama address may be on this computer, the local network, or hosted (see
[Endpoint address and stored key](#endpoint-address-and-stored-key)). When the
endpoint lists a voice model (a preset's known transcription or speech model, or
an id that reads as one), the last step and the endpoint's Voice section (after
Models) say so in one line and offer Use for dictation, which makes that model
Voice's choice at once and then reads "Dictation uses <model> on <endpoint>"; a
speech model is named with what it still needs, a voice from the provider, and
Open Voice settings.

Finish is optional: only verified models can be offered to helper agents or
given an Octant Harness role (an unverified model is listed, not selectable,
with a sentence saying why; role choices list verified models only, and Reading
images only those that read images). A chosen role makes the model its first
choice and keeps what it had as backups, saved with the roles' version; a stale
version reloads the roles and asks again.

A browser without credential authority adds a kind that needs a key without one:
it reads Needs key and sends the person to the desktop app. A device the host's
own person paired sets the key itself ([Claude API-key
profiles](#claude-api-key-profiles-on-a-headless-host)). Local works fully in
both. "No tools · Verify tools" is the one label for an unverified model on the
endpoint row (when no shown model is verified), the endpoint's Models, the model
pickers, and Add endpoint.

### Thread titles

**Navigator & background tasks › Automatic model calls › Thread titles** offers
**Use first message**, **API provider**, and **Subscription**. The host
remembers the chosen endpoint and model for each source so switching back
restores that choice. Among Octant Harness's endpoints, OpenAI and
OpenRouter have API-key presets, Anthropic has its own connection kind, and
compatible services use the address form. Either source works with Octant
Harness off. **Subscription** uses a model
from a ChatGPT plan endpoint whose sign-in granted plan usage. A stored API
key cannot stand in for this grant. The existing credential broker keeps
keys and sign-in credentials.

**Use first message** keeps the locally derived title. When a model is selected,
the host makes one background, tool-free request for the first person-authored
turn of a new Chat, Work, or Code thread whose title was derived from that
message. The request contains at most 2,000 characters of the message, with
recognizable secrets redacted. It includes no attachments or thread history.
The chosen endpoint can be different from the thread's model, satisfies any
Project provider policy, and accounts for spend under the thread. Requests
appear in Usage. Threads that leave no trace, threads held for a move, and
threads or Projects with a token ceiling keep the first-message title.
A supplied or manually changed title takes precedence.
If the endpoint or model cannot be used, exceeds its deadline, or returns
no title, the locally derived title stays. Each request uses only the
selected source and model.

In Chat, retrying a failed first send can generate a title when it is the
thread's only recorded turn and the title endpoint has yet to receive a
request. Retrying the first send after a later turn keeps the current title.

### Model roles

Model roles, on Settings › Orchestration, says which model does which job. It
says what uses the roles: coordinators, their workers, on any provider, and the
agents of both (maintainer decision, 2026-12-23). A thread a person starts runs
on the model picked in its composer, and so do its agents while **Agents in
threads you start**, below, keeps its default. A role is a routing slot: an
ordered list of models, the main one first and then up to 15 fallbacks. The six
primary roles a person sees, in the order the work gets harder, are Scout
(`task`), Quick edit (`quick`), Builder (`default`), Hard problems (`deep`),
Reviewer (`slow`) and Sees images (`vision`); any custom slot is under **Other
roles**, shown only when there is one; Advisor (`advisor`) is on Octant
Harness's page, since only a thread that runs on Octant Harness has an Advisor; and **Which job uses
which role** keeps the job-to-role
table for the jobs the server resolves (`researcher`, `implementer`, `reviewer`,
`image-understanding`, `summary`, `custom`). Built-in slots (`plan`, `smol`) and
jobs (`planner`, `explorer`, `title`, `compaction`) that no server caller
resolves remain in the wire schema so saved routing decodes cleanly, while
Settings hides them unless a live server-resolved job explicitly binds to `plan`
or `smol` (maintainer decision, 2026-11-19). An empty role reads "Same as
Builder" and resolves as it always has: an unconfigured slot routes to `default`
and the host journals the warning. Builder is the one role with no such
fallback, and its chooser says "Choose model" until one is picked. A choice that
cannot be made (Sees images with no ready model that reads images) is held and
says the reason. With exactly one ready endpoint and no Builder, the page offers
that endpoint's first tool-capable model as the Builder, by its name ("Use Atlas
Large as the Builder", never the model id), and saves only when asked. The
**Repository lessons** job (`summary`) uses Small jobs (`smol`) by default and
runs when the person asks for a [repository
lesson](octant-instructions.md#repository-lessons).

- **Any provider's models.** A role may hold a model from any enabled provider,
  grouped by provider in the chooser, because coordinator workers run as
  ordinary Code threads (maintainer decision, 2026-11-15) and a helper is a
  managed child run on its own provider's runtime. The page is not limited to
  harness endpoints.
- **A role's name.** A role of the person's own carries an optional name of at
  most 40 characters on one line (`label` on the slot), so "Live QA" does not
  read as `live-qa`; absent, the role shows under its id, and stored settings
  decode unchanged (maintainer decision, 2026-12-23). A built-in role keeps its
  own name whatever its slot holds. A new role's id comes from its name:
  lowercased, with every run of other characters turned into one hyphen and
  hyphens trimmed from both ends. A name that leaves no id starting with a
  letter, or whose id a role already has (a built-in one included), is refused
  under the name field. The id never changes afterwards, because a flow's stage
  and a helper name the role by it: renaming a role changes only its name.
- **Agents in threads you start.** Model roles route a helper started with no
  named model where the person asked for orchestration: in a thread that reads
  as a coordinator (a named coordinator, the [Project
  conversation](coordinator-threads.md#project-owned-conversation), a designated
  planner, a Work Project's coordinator) and in a worker a coordinator started,
  so the helpers of both follow the roles (maintainer decision, 2026-12-23). A
  worker is known by the lineage the host recorded when its coordinator started
  it, and keeps it after that coordinator stops coordinating. In every other
  Chat, Work or Code thread, one a routine started included, such a helper runs
  on the thread's own provider, model and options. That model is judged as a
  model the agent names is judged, and when it cannot run the helper the
  delegation is refused with the reason: no role is walked, so no role's breaker
  or two choices are read, and nothing falls through to a role. The route is
  journaled as `inherited-parent`, naming the job's role as the one that chose
  nothing, as it is when no role is set up. **Agents in threads you start**
  chooses between **Thread's model** (the default) and **Model roles**, which
  routes those helpers by the roles as well. It says that without model roles a
  helper there runs on the model picked in its thread, and that a model tagged
  in a message always wins. The choice is the field `helpersOfStartedThreads`
  (`thread-model` or `model-roles`) on the model roles' own settings record. An
  absent field reads as the default, so stored settings decode unchanged and
  need no migration. It is saved through the record's versioned command and
  journaled with its principal, under the record's own authority, and a change
  to a role that does not name it keeps the stored choice. The host reads the
  choice and the thread's standing at each helper start; no tool input and no
  client value reaches that decision. A paired computer's Orchestration page
  edits that computer's choice. `octant_agents` `capabilities` tells the
  thread's agent which applies (`targetSelection.unnamed`: `model-roles`,
  `thread-model`, or `picked-model` where the thread's own choice below is one
  model). A model the agent names always wins, a role the agent names is walked
  in every thread (**A helper names a role**, below), a provider's own subagents
  are never routed by roles, and the harness's own calls below keep their roles
  in every thread. With no role set up, every helper takes its thread's model.
  Rationale: model roles and a person's instruction files can name different
  models for the same job, and a provider's own subagents never follow roles, so
  in an ordinary thread two systems answered one question. A person who asked
  one thread for a change did not ask Octant to pick other models for it.
- **A thread chooses for its agents.** **Choose agent models per thread** is a
  switch, off by default (maintainer decision, 2026-12-23). It says what on
  does: it adds an Agents row to the model picker of a thread the person starts,
  where they choose the model its agents run on. The switch is the field
  `helperModelsPerThread` on the model roles' own settings record. An absent
  field reads as off, so stored settings decode unchanged and need no migration.
  It is saved through the record's versioned command and journaled with its
  principal, a change that does not name it keeps the stored value, and a paired
  computer's Orchestration page edits that computer's switch, all as
  `helpersOfStartedThreads` is. With it on, a Chat, Work or Code thread a person
  started may keep a choice on its own record, the optional field `helperModel`:
  absent (use Settings), `thread-model`, `model-roles`, or `model` with one
  provider account, one model and an optional reasoning level. The [Agents
  row](thread-view.md#agents-row) sets it through
  `set-chat-thread-helper-model`, `set-work-thread-helper-model` or
  `set-code-thread-helper-model`, which carries the thread's expected version
  and is journaled on the thread's own stream with its actor; a command without
  the field clears the choice, and a stale version is refused. Whoever may
  change the thread's model as its person may change it: a local window or a
  device the host's own person paired. A hub roster member, an agent grant, a
  routine and the host's own callers are refused ("Only you, from a window or a
  device you paired, can choose the model a thread's agents run on."), and no
  `octant_agents` action or other agent tool carries the field ("The model a
  thread's agents run on stays with the person."). A coordinator and a worker
  never carry one, because their agents follow model roles: a change there is
  refused ("A coordinator's agents follow model roles, so it keeps no choice of
  its own.", and the same for a worker), a worker's start that names one is
  refused, and a thread that becomes a coordinator keeps its stored field and
  stops reading it. `model-roles` is refused while no role a helper may use
  holds a model ("Set up model roles in Settings before a thread's agents use
  them."), and a picked model whose provider account the host does not hold is
  refused ("That model's provider account is not on this computer."). Whether a
  picked model can run a helper is judged at each start and never when it is
  saved, since readiness changes. A creation command may carry the choice beside
  the thread's model and is checked the same way ([Start screen: The agents'
  model](start-screen.md#the-agents-model)). A thread an agent, a routine or an
  automation starts carries none: a creation command from one that names a
  choice is refused, as one carrying the per-run Full access flag is, rather
  than started without it. A fork starts without its source's choice.
- **What wins at a helper's start.** The host decides in one order at each
  start, from its own records, with no tool input and no client value: a model
  the agent names, then a role the agent names (`modelRole`), then the thread's
  choice while **Choose agent models per thread** is on, then **Agents in
  threads you start** (maintainer decision, 2026-12-23). A stored choice is kept
  while the switch is off and is not read, so turning the switch on again brings
  it back. The thread's model behaves as **Thread's model** does above,
  journaled `inherited-parent`. Model roles route the helper by the role for its
  job, the Project's choice per role first, as under **A helper's route**. A
  picked model runs the helper on that account's model at that reasoning level
  (a level the agent asks for wins), judged as a model the agent names is
  judged. When it cannot run the helper the delegation is refused
  (`delegate-picked-model-unavailable`) naming the model, its provider and the
  check it failed; nothing falls back to the thread's model or to a role, and as
  for a model the agent names no route decision is journaled. `capabilities`
  then reports `targetSelection.unnamed` as `picked-model` and names the
  account, model and level in `targetSelection.pickedModel`, since neither
  `model-roles` nor `thread-model` says truthfully where such a helper runs. A
  coordinator's and a worker's helpers follow model roles whatever their records
  hold.
- **A helper's route.** Where model roles route a helper, one started with no
  named model is routed by the role for its job and may run on any enabled
  provider's model (maintainer decision, 2026-12-23). The walk of the role's
  list judges each model as a model the agent names is judged ([Managed agent
  runs](agent-runs.md#delegation-and-managed-child-runs)): its provider ready,
  allowed by the Project's policy, carrying Octant's tools at the helper's
  level, and the model offering the reasoning level asked for. A model that
  fails is stepped past with its reason in the journaled route decision's
  rejected list: `provider-not-ready` (turned off, signed out or down),
  `project-incompatible`, `capability-incompatible` (no Octant tools at the
  helper's level, or no such reasoning level), `model-unavailable` (its provider
  offers a helper other models, not this one) or `authority-incompatible` (a
  sign-in that does not cover helper runs). The role's breaker, cooldowns and
  two choices apply to the walk. With neither the job's role nor Builder set up,
  the helper takes its thread's model on any provider, judged the same way. When
  no model can run the helper the delegation is refused, the refusal names each
  model with the check it failed, and the thread's agent may name a model. A
  runtime that cannot carry Octant's tools starts no helper and is no helper's
  target. Rationale: a role's model runs a helper wherever the same model would
  run it when the agent names it. The harness-only rule below keeps the harness
  from running what it cannot run, and a helper is not run by the harness.
- **A helper names a role.** `octant_agents` `delegate` takes a role's id as
  `modelRole`, and the host then picks the helper's model from that role in
  every thread that can start a helper, one whose helpers otherwise take the
  thread's model included (maintainer decision, 2026-12-23). The walk is the one
  above: the list in force for the role ([a coordinator's own
  choice](coordinator-threads.md#a-coordinators-own-choices) first, then the
  Project's, then Settings'), the main model first, the role's breaker and
  cooldowns, each model judged as a model the agent names is judged, and a
  journaled route decision naming the role. A role with no models resolves as it
  does anywhere: Builder's list, then the thread's own model. A helper may name
  Scout, Quick edit, Builder, Hard problems, Reviewer and any role of the
  person's own; Sees images, Advisor, Planner and Small jobs read as unknown,
  and a [review flow](review-flows.md)'s check is never offered them either. A
  role with **Ask before using** starts no helper named this way: the delegation
  is refused (`delegate-model-role-asks-first`) and the thread's agent tells the
  person, with no approval card. The call only picks the model, cannot come with
  a named model, and never reaches a linked computer, whose roles are its own.
  `capabilities` lists the roles a helper may name with each one's id, name and
  whether a model in it can run a helper now ([Managed agent
  runs](agent-runs.md#delegation-and-managed-child-runs)).
- **The harness's own calls.** The Advisor, a repository lesson and an image
  description are not helpers, so they resolve through their roles in every
  thread, whatever **Agents in threads you start** says. Octant Harness runs
  only its own endpoints. For the Advisor, and for a harness thread carrying on
  with Builder once its own model stopped, it steps past a role's model of any
  other provider like an ineligible one and journals `not-harness-runnable` in
  the route decision's rejected list, and it never runs such a model itself. A
  role whose models are all skipped behaves as it did (no eligible candidate, or
  the slot's unconfigured fallback). Sees images and Repository lessons keep
  their own checks, described with those roles.
- **How the roles read.** Each role has its name, a line on what it is for, its
  models, and where the choice came from ("Chosen here · 1 fallback", or "Not
  chosen yet" for an empty Builder). Other roles says how many it holds, and
  Which job uses which role whether the bindings are Standard or Changed, while
  closed. The Model routing dialog and the Project page show the roles the same
  way; there a role that follows someone else's list is said in words (the main
  model, "then" its fallbacks, and only what differs from the usual) and gets
  its choosers once it has a list of its own.
- **A role row.** Its models are a list: each shows its place (Main, Fallback 1,
  ...), a model chooser, a reasoning level when the model declares one and plain
  tags, and can be moved up, moved down or removed, so reordering never needs a
  pointer. **Add fallback** adds a chooser that saves once a model is picked. A
  role with one model says "no fallback". Sees images offers only models that
  read images, and says what it is for: it describes an attached image for a
  model that cannot read images, and empty, such images are refused. It
  describes one a thread asks about with `look` too, and it needs a model that
  reads images on a connection that takes images from Octant (an agent runtime,
  an Ollama vision model, or an OpenAI- or Anthropic-style endpoint whose model
  reads images; Amazon Bedrock does not take an attached image, so the host
  passes over it with that reason). Empty, Sees images reads "Off" like the
  Advisor rather than "Same as Builder": the Builder may not read images, so an
  image for a model that cannot read it is refused instead ([Architecture: Sees
  images](provider-runtimes.md#sees-images)).
- **Tags** come from facts the window already has: "Reads images", "No tools"
  with Verify tools (one request the person asks for), "At usage limit until
  HH:MM" (the provider's own plan-limit reading), "Not signed in" and "Not
  ready" (the endpoint's last reported readiness), "Octant Harness is off", and "Not offered by a
  ready provider" for a saved model nobody lists.
- **While Octant Harness is off** a role keeps the endpoint's models it holds,
  by name and with the tag, and is read as before once the switch is on. A role
  whose models run agents offers no endpoint's model meanwhile, neither in its
  chooser nor in a suggestion, and its walk steps past one it holds as it steps
  past a provider that is not ready. Sees images and the Advisor still offer
  them: an image description is one question an endpoint answers either way, and
  the Advisor is set up on Octant Harness's own page.
- **Two choices per role**, shown once a role has a model: **Ask before using**
  (off by default for every role) and **Continue on the fallback if the model
  stops** (on by default). They are stored with the role, and an absent value
  means the default, so settings saved before they existed read the same. A
  coordinator worker's start reads **Ask before using** and becomes a proposal
  ([Coordinator threads: Choosing the worker's
  model](coordinator-threads.md#choosing-the-workers-model)). A coordinator
  worker whose model stops mid-run on a usage limit or an outage carries on with
  the role's next model while **Continue on the fallback** is on, disclosed and
  at most once through the list; with it off the worker pauses ([Coordinator
  threads: Running workers](coordinator-threads.md#running-workers)). A thread a
  person started never moves on its own. The native harness resolver honors both
  choices: it skips roles with **Ask before using** set (requiring an explicit
  ask rather than silent routing) and stops on the primary model without falling
  back when **Continue on the fallback if the model stops** is off.
- **A Project chooses per role** in its overview under **Models**. Each role is
  **Use Settings** (the default; the row says Settings' models in words) or
  **Choose for this Project**, which starts from Settings' own list and lets the
  Project remove and reorder models, set the reasoning level and set the two
  choices. A Project may keep only models Settings lists for that role: the host
  refuses anything else with `not-a-subset`, and the page instead offers **Add
  in Settings too**, which adds the model to Settings' role (a person's change,
  version-checked, journaled) and then to the Project. A role the Project did
  not choose resolves from Settings; a role it chose resolves from the Project's
  slot. An override stored before this decodes unchanged, and the slots it lists
  are the roles it chose.
- **A coordinator chooses per role**, over the Project and Settings (maintainer
  decision, 2026-12-23). A role's list is read in one order everywhere: the
  coordinator's own choice for the role, then the Project's, then Settings'. One
  function, `modelRoleListInForce`, reads it for a worker's start, a helper's
  route, a role a helper names and the readiness `capabilities` reports, so no
  route can read another order. The coordinator's choice reaches a coordinator's
  own helpers, its workers and their helpers; a worker finds its coordinator by
  the lineage the host recorded, and one whose coordinator stopped coordinating
  reads the Project's list again. Every other thread, and the harness's own
  calls below, read the Project's choice and then Settings'. The coordinator's
  two choices ride with its list, the Project's policy and data rules still
  judge each model, and the journaled route decision does not say whose list it
  walked, as it did not before. What a coordinator keeps, who may change it and
  the dialog are in [Coordinator threads: A coordinator's own
  choices](coordinator-threads.md#a-coordinators-own-choices) and [Review flows:
  A coordinator's own choices](review-flows.md#a-coordinators-own-choices).
- **Suggest.** In Settings, **Suggest all** proposes models for every role the
  policy knows from what is connected, in one act for all of them, and nothing
  is saved until the person accepts (maintainer decision, 2026-11-15). The
  proposal is the pure `suggestModelRoles` in `@octant/domain`: a table that
  ships in the code lists preferred families per tier (Anthropic: Opus and Fable
  top, Sonnet mid, Haiku fast; other providers by a tier word in the model name,
  and a model whose tier is unknown is placed after the known ones with "tier
  unknown" in its reason), matched against facts the catalog reports. Roles want
  a tier: Planner and Hard problems top (Fable first for Planner), Builder and
  Reviewer mid, Quick edit, Scout, Small jobs and Sees images fast. A model that
  fails a fact the role needs is never suggested: no proven tools for a role
  that runs tools, no image input for Sees images; a signed-out or at-limit
  model is not a main choice. The Reviewer comes from a different provider than
  the Builder when one is connected. Each role gets one fallback where possible,
  from a different provider, else a different account, else another model on the
  account, never the same model under the name an account gives its default
  ("Default (Opus 5.6)" beside "Opus 5.6"); otherwise it says "No fallback". A
  role nothing fits stays as it is and says why. A dialog shows for each role
  the suggested model, its provider, the reason and the fallbacks, with **Use
  these models** and **Cancel**; Use these models saves through the existing
  versioned command, so a stale version is handled as for any change. A
  suggestion keeps a role's two choices and a reasoning level the person set; a
  reasoning level hint is applied only to a row that was empty. A Project has no
  Suggest all, since most of its roles follow Settings: there a role set to
  Choose for this Project has a **Suggest** of its own, which draws only from
  the models Settings lists for that role. Octant never changes roles on its own
  after accepting.
- **Authority.** Only a person changes either layer, from a local window or a
  device the host's own person paired. A stale version is refused and the page
  reloads and says so; each change is journaled as it was. Project policy
  (allowed providers and models) still applies on top.

## Endpoint address and stored key

A remote model endpoint must use HTTPS. Plain HTTP is accepted only for a loopback address,
and for Ollama also for a private-network address (maintainer decision,
2026-11-16; built, under
[Provider reach Octant no longer narrows](approvals.md#approval-policies)):
an Ollama on this computer, another computer on the local or overlay network,
or a hosted Ollama over HTTPS. The host judges the address from its literal
host (an RFC 1918, link-local, unique-local or overlay-network address, or an
mDNS `.local` name) and resolves no DNS, so a plain-HTTP host name it cannot
place is refused as public. Add endpoint's Ollama Connect says a public
address needs HTTPS, and while the address is plain HTTP on a private network
it shows a warning that prompts and replies travel unencrypted. The address
is an origin with no path, and Octant still sends Ollama no key.

A model endpoint's API key belongs to the address it was entered for, so the
host deletes it when the saved address changes. The address field says so while
it differs from the saved one, in guidance beneath the field that is also the
field's accessible description: saving removes the stored key and it must be
entered again. A spelling that normalises to the saved address (such as a
missing trailing slash) shows nothing. Until a check runs, a keyed endpoint
whose host credential store holds no key reads Needs key with Add key on its
row, in the same state a refused or missing key uses.

A model's limits and capabilities come from the first source that names them:
observed behaviour, runtime metadata, reviewed catalog metadata, user-supplied
metadata, then unknown. User-supplied metadata can make a model selectable but
never authorizes a side effect.

## Verification

- Provider catalog: `apps/web/src/providers/catalog/ProviderCatalogView.test.tsx`.
- Add endpoint: `apps/web/src/settings/harness/AddEndpointFlow.test.tsx`.
- Render changed pages at desktop and phone width, including each refusal line
  and the keyboard path back from a detail sub-page.
