# @octant/connect — Octant Connect

A small service you run on your own server. Each of your computers and phones
signs in to it once and is accepted once, on a computer you already use. Then it
has all your computers, at home and away. Computers can share a profile and
[thread settings](../../docs/design/octant-connect.md#thread-settings) independently.
It runs beside the [artifact share service](../share/README.md), so one
setup gives you both, and it can send [phone
notifications](#phone-notifications) if you publish your own build of the phone
app. Octant works without one. The rules are in [Octant
Connect](../../docs/design/octant-connect.md).

Signing in alone never opens a computer, and the service can let nobody in: your
computers decide that between them. Until one of them has accepted a sign-in,
the service shows it none of your computers' names. Pairing a device with a
code, without an account, works as before.

## What you need

- A server with Docker Compose, this repository, and TCP ports 80 and 443 free.
- A domain with two names under it, all three pointing at the server:
  `octant.example.com`, `share.octant.example.com` and
  `content.octant.example.com`.
- A mail account that can send (SMTP or Resend). Connect mails a code to
  whoever signs in, and to you the first time you open [the panel](#the-panel).
  Without one you read every code on the server yourself; see
  [Without mail](#without-mail). You can also register a client with Google or
  another OpenID Connect provider.

## Set it up

From the repository root, with your own values:

```sh
cat > apps/connect/.env <<'EOF'
CONNECT_DOMAIN=octant.example.com
FIRST_EMAIL=you@example.com
SMTP_HOST=smtp.example.com
SMTP_USER=octant@example.com
SMTP_PASSWORD=...
SMTP_FROM=octant@example.com
EOF
chmod 600 apps/connect/.env
docker compose -f apps/connect/compose.yaml up -d --build
curl --fail https://octant.example.com/healthz
```

Shared pages can have names of their own instead of `share.` and `content.`
under the domain. Point both at the server, and add them to `.env`:

```sh
SHARE_DOMAIN=share.example.com
CONTENT_DOMAIN=content.example.com
```

Choose them before you publish a link. A link keeps the name it was made under
and stops opening when that name changes. Computers that are signed in learn the
new name the next time Octant starts there, and each one's public links go to it
once you choose **Use this address** under **Settings › Computers & devices**.

Then enter `octant.example.com` under **Settings › Computers & devices** in Octant,
or run `octant connect sign-in octant.example.com` on a computer without a
window. Do it on a computer first: that one accepts the others. Each new one
shows eight digits, and you type them once on a computer that is in already. No
computer that asks for them ever shows them, so digits that reach you in a mail
or a message belong to somebody else. Git and Docker builds both ignore the
`.env` file.

`SMTP_SECURITY` is `starttls` (port 587) unless you set it to `tls` (port 465).
Mail is never sent without encryption.

When you update, `up -d --build` updates Connect and the share service together. If your
share service runs somewhere else, update that one first, because an older one refuses
links from a newer Connect.

### Resend

Instead of the `SMTP_` lines, set an API key and a sender. Verify the sender's
domain with Resend first. The key needs only **Sending access**, for that one
domain:

```sh
RESEND_API_KEY=re_...
RESEND_FROM=octant@example.com
```

Mail goes to `smtp.resend.com` on port 2465, which stays open on hosts that
close the usual mail ports. Whichever mail service you use can read the codes it
carries, so protect that account as you protect the server.

### Google

In Google Cloud, create an OAuth client of the type **Web application** with
this one redirect address, and leave the consent screen in **Testing** with the
people who may sign in as test users:

```
https://octant.example.com/sign-in/provider/return
```

Add to `.env`, and run `up -d` again:

```sh
OIDC_ISSUER=https://accounts.google.com
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
```

Any provider that supports OpenID Connect discovery works the same way. Set
`OIDC_NAME` to what its button should say. Its word that an email address is
verified is enough to sign that address in, so use only one you trust.

### Without mail

You must either set up mail or read codes on the server. To go without mail, set
`SERVER_CODES=1` instead of the `SMTP_` lines. Then:

- **The panel** writes its code to the log when you ask for one on its page. The
  same happens when a mail cannot be sent, so a wrong mail setting does not lock
  you out:

  ```sh
  docker compose -f apps/connect/compose.yaml logs connect | grep 'code for the panel' | tail -1
  ```

- **An app or a computer** needs a code you print on the server each time one
  signs in, with `connect code <email>`. [Who may sign in](#who-may-sign-in) sets
  that command up.

Nobody can sign up by themselves without mail, since only a mailed code shows that
an address is theirs.

### Passkeys

There is nothing to set up here. Once a computer is in, add a passkey in Octant,
under **Settings › Computers & devices**. You can then sign in with a
fingerprint, a face or a screen lock in place of a code, and open
`https://octant.example.com` in a browser to see your computers and sign one
out. A new device still has to be accepted.

A passkey needs a name to belong to, and it stays with that name. An address
that is a number has none. To try one on your own computer, use
`http://localhost:4110` and not `http://127.0.0.1:4110`: set
`OCTANT_CONNECT_ADDRESS` to it, as under [Without Docker](#without-docker).

## Who may sign in

Only addresses on the list, which is yours to change. Changes apply at once.

```sh
alias connect='docker compose -f apps/connect/compose.yaml exec connect octant-connect'
connect people                        # connect alone lists every command
connect add someone@example.com
connect code you@example.com          # a one-use code, without mail
connect remove someone@example.com    # sign their apps and computers out, and forget their passkeys
connect sign-out-everyone
connect delete-account someone@example.com   # and all that is kept for it; the address stays
```

A code from `connect code` also shows Octant that it is really you. Octant asks
for it, or for a passkey, before it starts your list of computers over while one
of them is still signed in, and before it puts an earlier list back. A mailed
code is not enough for that, since someone else may read your mail. Give the
code to nobody.

Someone you add can publish pages under your domain, and Connect carries their
connections. They see nothing of yours. You are the one answering for their
data here: see [What the service keeps](../../docs/design/octant-connect.md#what-the-service-keeps).

### Let people sign up

Out of the box nobody new gets in unless you add them. You can change that with
a command, or on [the panel](#the-panel), and change it back at any time:

```sh
connect sign-up waiting        # new addresses wait until you add them
connect waiting                # who waits
connect sign-up open           # anyone who can read a mail to their address
connect sign-up closed         # nobody new; everyone who is in stays in
connect sign-up-per-day 50     # new people in 24 hours
connect most-people 1000       # addresses in all
connect block someone@example.com
```

Adding an address that waits mails it that it may sign in. The app answers every
address the same, so nobody learns from it who is on your list. While sign-up is
open, one mail domain gets at most half of a day's places, and whoever comes when
they are taken goes on the waiting list. Only an email code signs somebody up. An
address you only `remove` can sign up again, so `block` one you want out. A
restore closes sign-up until you open it. All the rules, and what they do not
stop, are in
[Letting people sign up](../../docs/design/octant-connect.md#letting-people-sign-up).

You answer for the data of everyone you let in. [Tell them what you
keep](#terms-and-personal-data) before you open it.

## Terms and personal data

Among family and friends there is nothing to do here. If you run this for others, publish two
pages, your terms and your privacy notice, and name them with the day your terms hold from:

```sh
connect terms https://example.com/terms https://example.com/privacy 2027-02-01
connect terms             # what is set, and how many have accepted it
connect terms none        # nothing to accept any more
```

From then on, everyone who signs in is told that this accepts your terms, with links to both
pages. Whoever has an account already gets one mail about it, ten minutes later, so that you
can put a mistake right first. Another day makes a new version, which is mailed again. Nobody
is signed out for not having accepted.

For somebody who asks what you keep about them, or wants it gone:

```sh
connect copy someone@example.com > copy.json    # all of it, to send to them
connect forget someone@example.com              # delete all of it, the address too
connect unused 24                               # delete accounts nobody used for 24 months
```

People can also download that copy and delete their account themselves in Octant. An unused
account can be deleted automatically only after at least 30 days’ warning by email. Taking an
address off the list pauses this deletion. Review those accounts separately. If you restore
access and the account is still unused, the person gets a new warning and at least 30 days
to sign in. `connect unused never` turns off inactivity deletion. The [panel](#the-panel) does
all of this except the copy, under **People**.

Your notice has to say what you keep, why and for how long. [What the service
keeps](../../docs/design/octant-connect.md#what-the-service-keeps) lists it. Name whoever runs
your server and sends your mail too, and say when your [backups](#backups) are deleted, since
they hold the same until then. [All the
rules](../../docs/design/connect-terms-and-data.md).

## Artifact libraries

People's computers can keep their artifacts in step through your service, with the
pictures, videos and fonts in them. What they send is locked on the computers, so you
cannot read it, and you answer for storing it. It is off until you turn it on:

```sh
connect library on        # take new versions
connect library           # whether it is on, and how much there is
connect library-all 10    # gigabytes for all accounts together
connect library off       # take no new versions; what is there can be read and deleted
```

How much one account may keep is [its allowance](#what-each-account-may-keep-and-share).

The files are in the `library` folder of Connect's data. Give them a disk with at least
2 GB more than `library-all`, since key files still fit when the storage is full, and
new versions stop when less than 1 GB is free. The panel shows how much each account
has. [How it works, and what somebody with your server could
do](../../docs/design/connect-artifact-library.md).

## Shared artifacts

People who use your service can share an artifact with each other, to read it or to write in
it together. You cannot read that either, but you do see who shares with whom, so your
privacy notice has to say it. It is off until you turn it on:

```sh
connect sharing on                       # take new shares, people and versions
connect sharing                          # whether it is on, and how much there is
connect sharing off                      # take nothing new; what is there can be read, left and ended
connect report-to                        # print the stored reporting contact
connect report-to abuse@example.com      # set the contact shown by Report… in a shared artifact
connect report-to off                    # clear the stored override (falls back to OCTANT_CONNECT_REPORT_TO / REPORT_TO)
connect stop-share <name>                # end one share, by the name it has in a report
```

What is shared counts as room of whoever shares it, with what the others write in it, and
`library-all` holds for this and the libraries together. The files are in the `shares` folder
beside `library`. [How it works, and what somebody with your server could
do](../../docs/design/connect-shared-artifacts.md).

## What each account may keep and share

An account may keep 1 GB of artifacts, share them with any number of people and have 100
public links at once, and a link may last as long as its person chooses. That is the
standard, which holds for everybody you give no other plan. A plan is a name you make up,
with what it gives:

```sh
connect allowance room 100MB                       # the standard
connect allowance people 5
connect allowance links 5
connect allowance link-days 30
connect plan rename standard Free                  # what the standard is called
connect plan add Plus                              # a plan of your own
connect plan Plus room 25GB
connect plan Plus people none
connect plan Plus links 100
connect plan someone@example.com Plus --until 2027-12-31
connect plan someone@example.com standard          # take it back
connect plan                                       # the plans, and how many have each
```

`none` sets no limit. A number that a plan leaves out is the standard's. One account can also
have numbers of its own, which go before its plan's:

```sh
connect allowance someone@example.com              # what one account may have, and how much it uses
connect allowance someone@example.com room 40GB --until 2027-12-31
connect allowance someone@example.com room standard   # take its own number back
```

The [panel](#the-panel) does the same, under **People**. Octant works alike whatever the
numbers are, and a lower one deletes nothing. When an account has no room left, new versions
wait on the computer that made them. Its person is told before that, and can delete artifacts
from your service to make room. Octant shows people the numbers and not what you called the
plan.

Links are counted by a mark that is made with the key Connect and the share service have in
common. Keep that key: with a new one the links there are count for nobody, and they end on
the day they had.

One video can take hundreds of megabytes. If you run this for many people, give the standard
little room and a plan with more to those who need it, and keep `library-all` at what your disk
can hold. The allowances may add up to more than that. [All the
rules](../../docs/design/connect-allowances.md).

## The panel

A page for you alone: who may sign in, who waits, what each may keep, your terms, how much
is used, which limits were met, what went wrong, and how the server is. It opens on what needs you, and a
chart of the last day. It shows nothing of what goes through Connect, which the
service cannot read. It is off unless you turn it on.

It never answers at the address your apps use. It listens on the server itself,
and you bring it to your own devices with something private. With Tailscale on
the server:

```sh
sudo tailscale serve --bg 4120          # answers https://<server>.<tailnet>.ts.net
echo 'PANEL_ADDRESS=https://<server>.<tailnet>.ts.net' >> apps/connect/.env
alias compose='docker compose -f apps/connect/compose.yaml -f apps/connect/compose.panel.yaml'
compose up -d
```

1. Open that address and choose **Mail me a code**. It goes to `FIRST_EMAIL`, or to
   `PANEL_EMAIL` if you set that in `.env`. If mail is not set up, or the mail
   cannot be sent, [read the code in the log](#without-mail).
2. Type the code. The panel opens.
3. Open **Security**. Under **What opens this panel**, add a passkey, an authenticator
   app, or both.

Until you do the last step, whoever reads your mail and reaches that address can
run your service. After it, a code alone no longer opens the panel: a passkey does,
or a code together with one from your authenticator app. Add a second passkey on
another device in case you lose the first. You get a mail each time one is added
or taken off.

If you lose them all, run `connect panel-reset` on the server. It takes them off
and signs everyone out of the panel, and a code opens it again. If somebody else got
in, first make sure that only you read that mailbox, or set another `PANEL_EMAIL`.
The panel closes by itself after 15 minutes when nobody uses it, and after eight
hours in any case. What is done on it is written down there for a year.

Never publish port 4120 to the internet, and use both Compose files each time you
start or update the service.

## What one person can take

Everyone you add shares one server, so each has a share of it. One account may
have 128 connections and carry 200 megabits a second. What it sends faster waits
a little, and nobody else notices. When every place is taken, the account that
has most gives one up. The rules are in [Reaching a computer when
away](../../docs/design/octant-connect.md#reaching-a-computer-when-away).

You can change these in `.env`, and run `up -d` again:

```sh
ACCOUNT_MEGABITS=200    # for each account; 0 for no limit
MAX_SOCKETS=6000        # a computer that is on takes one, each open connection two
PROXY_MEMORY=1536m      # the most each service may use
CONNECT_MEMORY=1g
SHARE_MEMORY=512m
```

These fit a server with 4 GB, and should leave it at least half a gigabyte. The
proxy needs about 160 KB for each of `MAX_SOCKETS` and for 2,000 more, so change
the two together. A server with 2 GB has room for `MAX_SOCKETS=1000`,
`PROXY_MEMORY=640m`, `CONNECT_MEMORY=512m` and `SHARE_MEMORY=256m`.

The services run with no rights on the server, on files they cannot change, and
with a bound on processes and logs. Leave the names without an IPv6 (`AAAA`)
record unless you turn on IPv6 for the Docker network too. Without that every
IPv6 caller looks like the same one, and they share one caller's limits.

### One address with too many connections

The proxy keeps memory for each connection and has no limit for one address. On
Linux, the firewall can hold each address to its share before the proxy sees it:

```sh
cd apps/connect/firewall
sudo install -m 755 octant-connect-gate /usr/local/sbin/
sudo install -m 644 octant-connect-gate.service /etc/systemd/system/
sudo systemctl enable --now octant-connect-gate.service
sudo octant-connect-gate show          # how many were turned away
```

One IPv4 address, or one IPv6 network, then has at most 512 connections at once
and 100 new ones a second. People behind one office or mobile network share an
address, so do not set it much lower. To change it, run `sudo systemctl edit
octant-connect-gate.service` and add `Environment=MOST=1000` under `[Service]`.

## Thread settings

Turn on **Sync thread settings** in **Settings › Computers & devices** on each
accepted computer that should take part. Choose the groups on each computer.
Settle and archive start selected. Stalled-turn limits and compaction defaults
are optional. Compaction can make paid model calls.

The operator can read the shared settings. Each computer signs the groups it
changes and receives only the groups it asks for. Changing one group keeps
the others, including their signatures. Turning sync off keeps local choices.
Sync pauses if a selected group was last signed by a computer that has since
been removed. Check the list of accepted computers before sharing again.

**Delete settings copy…** removes all groups for the account. Connect keeps
the revision of the last deletion, even after someone shares a new copy.
This lets a computer that was offline notice the deletion when it reconnects.

Update the service and the participating computers together. An earlier
development build stored all settings in one signed copy. Sync pauses if it
finds that format. Check your local choices before deleting the old copy
and starting sync again from the computer whose choices you want to share.

## Phone notifications

Apple and Google take notifications for a phone app only from whoever holds that
app's push keys. This part holds them and sends for computers that have none. It
is off until you turn it on.

**You need this only for a phone app you built and signed under your own app
ID.** Nobody but Ogard Labs can send to the app from the App Store or
TestFlight, so for that one there is nothing to set up here. A computer chooses
its notification service apart from its Connect, so you can run your own Connect
and still use another service for notifications.

It is a program of its own beside Connect. It asks nobody to sign in, has no page,
and shares no data with Connect.

1. **Get the keys.** For iPhones, make an Apple Push Notifications key (a `.p8`
   file) in your Apple developer account, and note its key ID and your team ID.
   Turn on **Broadcast** under **Push Notifications** for the app's ID, or lock
   screen cards cannot be started. For Android, make a service account key (a
   JSON file) in the app's Firebase project, with the role **Firebase Cloud
   Messaging API Admin** and no other.
2. **Put them in a folder of their own on the server.** Only `root` needs to read
   it:

   ```sh
   sudo install -d -m 700 /etc/octant-push-keys
   sudo install -m 600 AuthKey_ABCDE12345.p8 firebase.json /etc/octant-push-keys/
   ```

3. **Name them in `apps/connect/.env`.** Leave out the lines of a platform you do
   not use:

   ```sh
   PUSH_KEYS_DIR=/etc/octant-push-keys
   APPLE_PUSH_KEY=AuthKey_ABCDE12345.p8     # the file's name in that folder
   APPLE_KEY_ID=ABCDE12345
   APPLE_TEAM_ID=FGHIJ67890
   APPLE_APP_ID=com.example.octant
   GOOGLE_PUSH_ACCOUNT=firebase.json        # the file's name in that folder
   ```

4. **Start it** with its own Compose file, and use both files from then on:

   ```sh
   alias compose='docker compose -f apps/connect/compose.yaml -f apps/connect/compose.notifications.yaml'
   compose up -d --build
   compose up -d --force-recreate proxy     # a proxy that ran before does not know the new address yet
   curl --fail https://octant.example.com/notifications/v1/about
   ```

   The answer names the platforms it sends to. It says nothing of whether Apple or
   Google take the keys. A test notification does.

5. **Point a computer at it.** In Octant on that computer, open **Settings ›
   Notifications**, choose **Octant Connect server…** under **Send through**, and
   enter the address. Then turn notifications on in the phone app and send a test.

With the panel as well, name all three files each time. If something only you can
mend goes wrong, such as a key Apple refuses, it is in the log, with nothing about
who was being sent to:

```sh
docker compose -f apps/connect/compose.yaml -f apps/connect/compose.notifications.yaml logs notifications
```

**What you can see.** An alert's words are encrypted for the phone. You, Apple and
Google see that a phone gets one, and when. A lock screen card cannot be encrypted:
it says how many threads work or wait, and names them only if the phone's owner
turned on **Show thread names**. It writes no log of who sends or receives. The
rules, and what somebody could do who got into the server, are in [Phone
notifications](../../docs/design/octant-connect.md#phone-notifications).

**Limits.** Each phone, card and network has one, far above what Octant sends. Apple
allows an app 10,000 cards at a time, so this takes 9,500. `NOTIFICATIONS_MEMORY`
in `.env` is the most it may use, `256m` unless you change it.

**Nothing to back up** but the key files, which you keep where you keep passwords.
Its own file holds only which cards Apple still has to delete. Without it those
cards stop following their work, and Apple keeps their channels, which count
towards the 10,000.

An Xcode-installed build gets its notifications from Apple's development service.
Set `APPLE_ENVIRONMENT=development` for one. One service sends to one of the two.

## Backups

```sh
connect backup /data/backup.sqlite
docker compose -f apps/connect/compose.yaml cp connect:/data/backup.sqlite .
```

To take one every night, install the timer in [`backup/`](backup) on a server
with systemd. It copies Connect's data, the files of artifact libraries and shares, and the
published pages while both services run, and deletes backups older than 14 days. A file of a
library or a share never changes, so each backup takes room only for the new ones:

```sh
cd apps/connect/backup
sudo install -m 755 octant-connect-backup /usr/local/sbin/
sudo install -m 644 octant-connect-backup.service octant-connect-backup.timer /etc/systemd/system/
sudo systemctl enable --now octant-connect-backup.timer
sudo systemctl start octant-connect-backup.service   # one now, in /var/backups/octant-connect
```

It looks for `compose.yaml` under `/opt/octant-connect/current/apps/connect`.
For another place, run `sudo systemctl edit octant-connect-backup.service` and
add `Environment=COMPOSE_FILE=<path>` under `[Service]`. `KEEP_DAYS` and
`BACKUP_DIR` are set the same way, and a `BACKUP_DIR` outside `/var/backups`
needs `ReadWritePaths=<path>` beside it. The backups are on the same server, so
copy them to another place too, with something that keeps hard links, such as
`rsync -aH`. They leave out `.env`, which holds your mail
password, so keep that where you keep passwords.

To put one back, stay in the repository root, point `backup` at the backup folder you want to
restore, verify `SHA256SUMS`, stage and verify its `library` and `shares` folders against
`SHA256SUMS` (refusing any missing, corrupted, or conflicting file without overwriting it), and
then restore `connect.sqlite`. Published pages are put back only on an empty share service,
because one that was withdrawn since the backup would be public again — leave
`restore_public_pages=0` unless the share service is empty (setting it to `1` stops `share`,
verifies emptiness and archive integrity, restores into `/data`, and starts `share` cleanly so
its in-memory link accounting and capacity limits reload):

```sh
(
  set -eu
  backup=/var/backups/octant-connect/<timestamp>
  restore_public_pages=0 # set to 1 only on an empty share service
  test -f "$backup/SHA256SUMS"
  test -s "$backup/connect.sqlite"
  test -s "$backup/share.tar.gz"
  test -d "$backup/library"
  test -d "$backup/shares"
  tmp=$(mktemp -d)
  stage=""
  inside=""
  trap 'rm -rf -- "$tmp"; if [ -n "$stage" ]; then docker compose -f apps/connect/compose.yaml exec -T connect rm -rf -- "$stage" 2>/dev/null || true; fi; if [ -n "$inside" ]; then docker compose -f apps/connect/compose.yaml exec -T connect rm -f -- "$inside" 2>/dev/null || true; fi' EXIT
  (
    cd "$backup"
    printf '%s\n' connect.sqlite share.tar.gz > "$tmp/expected.raw"
    find library shares -type f >> "$tmp/expected.raw"
    LC_ALL=C sort "$tmp/expected.raw" > "$tmp/expected"
    awk '{
      if (length($0) < 67 || substr($0, 1, 64) !~ /^[0-9a-fA-F]+$/ || substr($0, 65, 1) != " " || (substr($0, 66, 1) != " " && substr($0, 66, 1) != "*")) exit 1
      print substr($0, 67)
    }' SHA256SUMS > "$tmp/listed.raw"
    LC_ALL=C sort "$tmp/listed.raw" > "$tmp/listed"
    cmp -s "$tmp/expected" "$tmp/listed"
    sha256sum -c SHA256SUMS
  )
  awk '{ f = substr($0, 67); if (f ~ /^(library|shares)\//) print $0 }' "$backup/SHA256SUMS" > "$tmp/files.sha256"
  mf_sha_out=$(sha256sum "$tmp/files.sha256")
  mf_sha=${mf_sha_out%% *}
  mf_size=$(wc -c < "$tmp/files.sha256" | tr -d '[:space:]')
  stage_candidate=$(docker compose -f apps/connect/compose.yaml exec -T connect mktemp -d /data/.restore-files.XXXXXX)
  case $stage_candidate in
    /data/.restore-files.[A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-]) stage=$stage_candidate ;;
    *) exit 1 ;;
  esac
  {
    if tar -C "$backup" -cf - library shares; then
      printf '0\n' > "$tmp/tar_status"
    else
      printf '1\n' > "$tmp/tar_status"
    fi
  } | docker compose -f apps/connect/compose.yaml exec -T connect tar -C "$stage" -xf -
  test "$(cat "$tmp/tar_status")" = 0
  docker compose -f apps/connect/compose.yaml exec -T connect bun -e '
    import { createHash } from "node:crypto";
    import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
    import { dirname, join } from "node:path";
    const [stage, wantMfSize, wantMfSha] = process.argv.slice(1);
    const rawManifest = readFileSync(0);
    if (String(rawManifest.length) !== wantMfSize) throw new Error("Manifest transfer truncated.");
    if (createHash("sha256").update(rawManifest).digest("hex") !== wantMfSha) throw new Error("Manifest transfer corrupted.");
    const expected = new Map();
    for (const line of rawManifest.toString("utf8").split("\n")) {
      if (line === "") continue;
      if (line.length < 67 || !/^[0-9a-fA-F]{64}$/.test(line.slice(0, 64)) || line[64] !== " " || (line[65] !== " " && line[65] !== "*"))
        throw new Error("Malformed manifest line.");
      const rel = line.slice(66);
      if (expected.has(rel)) throw new Error(`Duplicate manifest entry: ${rel}`);
      expected.set(rel, line.slice(0, 64).toLowerCase());
    }
    const shaOf = (p) => {
      const h = createHash("sha256");
      const fd = openSync(p, "r");
      try {
        const buf = Buffer.allocUnsafe(1024 * 1024);
        for (;;) { const n = readSync(fd, buf, 0, buf.length, null); if (n === 0) break; h.update(buf.subarray(0, n)); }
      } finally { closeSync(fd); }
      return h.digest("hex");
    };
    const files = [];
    const walk = (root, rel) => {
      for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
        const next = `${rel}/${entry.name}`;
        const full = join(root, next);
        const st = lstatSync(full);
        if (st.isSymbolicLink()) throw new Error(`Refusing symlink: ${next}`);
        if (st.isDirectory()) walk(root, next);
        else if (st.isFile()) {
          const wantSha = expected.get(next);
          if (wantSha === undefined) throw new Error(`Unexpected staged file: ${next}`);
          const gotSha = shaOf(full);
          if (gotSha !== wantSha) throw new Error(`Transferred file corrupted: ${next}`);
          files.push({ src: full, dst: join("/data", next), size: st.size, sha: wantSha });
        } else throw new Error(`Refusing non-regular entry: ${next}`);
      }
    };
    for (const top of readdirSync(stage)) {
      if (top !== "library" && top !== "shares") throw new Error(`Unexpected entry: ${top}`);
      const st = lstatSync(join(stage, top));
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Invalid directory: ${top}`);
      walk(stage, top);
    }
    if (files.length !== expected.size) throw new Error("Transferred archive is missing files.");
    for (const f of files) {
      if (!existsSync(f.dst)) continue;
      const st = lstatSync(f.dst);
      if (st.isSymbolicLink() || !st.isFile() || st.size !== f.size || shaOf(f.dst) !== f.sha)
        throw new Error(`Existing file differs from backup: ${f.dst}`);
    }
    for (const f of files) {
      mkdirSync(dirname(f.dst), { recursive: true });
      try { linkSync(f.src, f.dst); } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "EEXIST") {
          const st = lstatSync(f.dst);
          if (st.isSymbolicLink() || !st.isFile() || st.size !== f.size || shaOf(f.dst) !== f.sha)
            throw new Error(`Existing file differs from backup: ${f.dst}`);
        } else throw err;
      }
    }
    for (const f of files) {
      const st = lstatSync(f.dst);
      if (st.isSymbolicLink() || !st.isFile() || st.size !== f.size || shaOf(f.dst) !== f.sha)
        throw new Error(`Verification failed: ${f.dst}`);
    }
  ' "$stage" "$mf_size" "$mf_sha" < "$tmp/files.sha256"
  docker compose -f apps/connect/compose.yaml exec -T connect rm -rf -- "$stage"
  stage=""
  db_sha_out=$(sha256sum "$backup/connect.sqlite")
  db_sha=${db_sha_out%% *}
  db_size=$(wc -c < "$backup/connect.sqlite" | tr -d '[:space:]')
  candidate=$(docker compose -f apps/connect/compose.yaml exec -T connect mktemp /data/.restore.XXXXXX)
  case $candidate in
    /data/.restore.[A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-]) inside=$candidate ;;
    *) exit 1 ;;
  esac
  docker compose -f apps/connect/compose.yaml exec -T connect sh -c 'cat > "$1"' sh "$inside" < "$backup/connect.sqlite"
  docker compose -f apps/connect/compose.yaml exec -T connect bun -e '
    import { createHash } from "node:crypto";
    import { closeSync, openSync, readSync, statSync } from "node:fs";
    const [path, wantSize, wantSha] = process.argv.slice(1);
    if (String(statSync(path).size) !== wantSize) process.exit(1);
    const h = createHash("sha256");
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      for (;;) { const n = readSync(fd, buf, 0, buf.length, null); if (n === 0) break; h.update(buf.subarray(0, n)); }
    } finally { closeSync(fd); }
    if (h.digest("hex") !== wantSha) process.exit(1);
  ' "$inside" "$db_size" "$db_sha"
  connect restore "$inside"
  docker compose -f apps/connect/compose.yaml exec -T connect rm -f -- "$inside"
  inside=""
  if [ "$restore_public_pages" = 1 ]; then
    tar -tzf "$backup/share.tar.gz" >/dev/null
    share_sha_out=$(sha256sum "$backup/share.tar.gz")
    share_sha=${share_sha_out%% *}
    share_size=$(wc -c < "$backup/share.tar.gz" | tr -d '[:space:]')
    docker compose -f apps/connect/compose.yaml exec -T share sh -c 'set -eu; found=$(find /data -type f); test -z "$found"'
    docker compose -f apps/connect/compose.yaml stop share
    docker compose -f apps/connect/compose.yaml run --rm --no-deps -T share sh -c '
      set -eu
      found=$(find /data -type f)
      test -z "$found"
      stage=""
      trap '\''if [ -n "$stage" ]; then rm -rf -- "$stage"; fi'\'' EXIT
      stage_candidate=$(mktemp -d /data/.restore-share.XXXXXX)
      case $stage_candidate in
        /data/.restore-share.[A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-][A-Za-z0-9_-]) stage=$stage_candidate ;;
        *) exit 1 ;;
      esac
      cat > "$stage/share.tar.gz"
      test "$(wc -c < "$stage/share.tar.gz" | tr -d "[:space:]")" = "$1"
      got_sha=$(sha256sum "$stage/share.tar.gz")
      test "${got_sha%% *}" = "$2"
      mkdir "$stage/files"
      tar -C "$stage/files" -xzf "$stage/share.tar.gz"
      rm -f -- "$stage/share.tar.gz"
      bun -e '\''
        import { lstatSync, mkdirSync, readdirSync, renameSync } from "node:fs";
        import { dirname, join } from "node:path";
        const srcRoot = process.argv[1];
        const walk = (rel) => {
          const dir = rel ? join(srcRoot, rel) : srcRoot;
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const next = rel ? `${rel}/${entry.name}` : entry.name;
            const src = join(srcRoot, next);
            const dst = join("/data", next);
            const st = lstatSync(src);
            if (st.isSymbolicLink()) throw new Error(`Refusing symlink: ${next}`);
            if (st.isDirectory()) { mkdirSync(dst, { recursive: true }); walk(next); }
            else if (st.isFile()) { mkdirSync(dirname(dst), { recursive: true }); renameSync(src, dst); }
            else throw new Error(`Refusing non-regular entry: ${next}`);
          }
        };
        walk("");
      '\'' "$stage/files"
      rm -rf -- "$stage"
      stage=""
    ' sh "$share_size" "$share_sha" < "$backup/share.tar.gz"
    docker compose -f apps/connect/compose.yaml start share
  fi
)
```

A backup holds email addresses, computer names, profiles, shared thread settings
and locked artifacts. After you put one back:

- **Everyone signs in again.** It comes back without any app's key or anyone's passkey, so a
  device you signed out since stays out. Sign in on one of your own computers first: until one
  is signed in, someone who reads your mail could start your list over. Then add your passkeys
  again.
- **What came or went since is kept.** What the libraries got since stays, and computers send
  again what is missing. What was deleted since stays deleted, whole accounts too. An account
  that is newer than the backup stays when it has a library or a share, and has to be added with
  `connect add <address>` again. What one account may keep and share comes back with the backup,
  unless its address has an account there already.
- **Shares that come from the backup wait for their owners.** The backup does not say who was let
  go since. So those can be read, and nothing is written in them until their owners begin them
  anew, which Octant asks about.
- **A new server knows less.** Set the rules for everybody again: `connect library on`,
  `connect sharing on`, `connect library-all`, `connect allowance`, `connect sign-up`,
  `connect terms` and `connect unused`. It cannot know which accounts were deleted since the backup, so delete those
  again. Nor can it know that someone signed out everywhere. Ask them to choose **Start over…**
  on one of their computers, in Settings › Computers & devices.
- **After putting back a copy of the whole disk,** run `connect sign-out-everyone` yourself.

## Without Docker

```sh
bun install
OCTANT_CONNECT_DATA_DIR=/var/lib/octant-connect \
OCTANT_CONNECT_ADDRESS=https://octant.example.com \
OCTANT_CONNECT_FIRST_EMAIL=you@example.com \
OCTANT_CONNECT_SMTP_HOST=smtp.example.com \
OCTANT_CONNECT_SMTP_FROM=octant@example.com \
bun apps/connect/src/main.ts
```

Put a proxy that holds a certificate in front of it. To try it on one computer,
set `OCTANT_CONNECT_ADDRESS=http://localhost:4110` and
`OCTANT_CONNECT_SERVER_CODES=1`, and enter `http://localhost:4110` in Octant.
Leave the address out and it is `http://127.0.0.1:4110`, where passkeys do not
work.

| Variable                                           | Default                      | Meaning                                                                                              |
| -------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `OCTANT_CONNECT_DATA_DIR`                          | required                     | Where it keeps its data.                                                                             |
| `OCTANT_CONNECT_ADDRESS`                           | the loopback address         | The `https://` address apps use. Every request signs it.                                             |
| `OCTANT_CONNECT_HOST`, `_PORT`                     | `127.0.0.1`, `4110`          | Where it listens.                                                                                    |
| `OCTANT_CONNECT_FIRST_EMAIL`                       | unset                        | Added to the list on the first start only.                                                           |
| `OCTANT_CONNECT_SMTP_HOST`, `_PORT`                | unset, `587`                 | The mail server.                                                                                     |
| `OCTANT_CONNECT_SMTP_SECURITY`                     | `starttls`                   | `starttls` or `tls`. `none` only for a mail server on the same computer.                             |
| `OCTANT_CONNECT_SMTP_USER`, `_PASSWORD`            | unset                        | Its sign-in. `_PASSWORD_FILE` reads the password from a file.                                        |
| `OCTANT_CONNECT_SMTP_FROM`                         | required with SMTP           | The sender.                                                                                          |
| `OCTANT_CONNECT_RESEND_API_KEY`                    | unset                        | Sends mail through Resend instead. `_API_KEY_FILE` reads the key from a file.                        |
| `OCTANT_CONNECT_RESEND_FROM`                       | required with Resend         | The sender, at a domain verified with Resend.                                                        |
| `OCTANT_CONNECT_OIDC_ISSUER`                       | unset                        | The sign-in provider.                                                                                |
| `OCTANT_CONNECT_OIDC_CLIENT_ID`                    | required with an issuer      | Its client. `_CLIENT_SECRET` or `_CLIENT_SECRET_FILE` holds the secret.                              |
| `OCTANT_CONNECT_OIDC_NAME`                         | `Google`, or its host        | What the button says.                                                                                |
| `OCTANT_CONNECT_SHARE_ORIGIN`                      | unset                        | The share service beside it. `OCTANT_CONNECT_SHARE_PASS_KEY` or `_FILE` holds the same key.          |
| `OCTANT_CONNECT_SHARE_REACHED_AT`                  | the share origin             | Where Connect itself reaches the share service, such as `http://share:4100`.                         |
| `OCTANT_CONNECT_SERVER_CODES`                      | unset                        | `1` starts it with neither mail nor a provider. You read every code on the server.                   |
| `OCTANT_CONNECT_TRUST_PROXY`                       | unset                        | `1` only behind a proxy you control, so its `X-Forwarded-For` is counted for limits.                 |
| `OCTANT_CONNECT_ACCOUNT_MEGABITS`                  | `200`                        | What one account's connections may carry in a second. `0` for no limit.                              |
| `OCTANT_CONNECT_MAX_SOCKETS`                       | `6000`                       | How many sockets of signed-in apps and computers may be open.                                        |
| `OCTANT_CONNECT_REPORT_TO` (`REPORT_TO` in `.env`) | unset                        | Default contact shown by **Report…** in a shared artifact when none is set with `connect report-to`. |
| `OCTANT_CONNECT_PANEL_ADDRESS`                     | unset                        | Turns the panel on. The private address you open it at, which its passkeys belong to.                |
| `OCTANT_CONNECT_PANEL_EMAIL`                       | `OCTANT_CONNECT_FIRST_EMAIL` | The one address the panel's codes are mailed to.                                                     |
| `OCTANT_CONNECT_PANEL_PORT`                        | `4120`                       | Where the panel listens, on the same host as the service.                                            |

Phone notifications are started apart, with `bun
apps/connect/src/notifications/main.ts`, and your proxy sends
`/notifications/v1/*` there:

| Variable                                                   | Default                    | Meaning                                                       |
| ---------------------------------------------------------- | -------------------------- | ------------------------------------------------------------- |
| `OCTANT_CONNECT_NOTIFICATIONS_DATA_DIR`                    | required                   | Where it keeps which cards Apple still has to delete.         |
| `OCTANT_CONNECT_HOST`, `OCTANT_CONNECT_NOTIFICATIONS_PORT` | `127.0.0.1`, `4130`        | Where it listens.                                             |
| `OCTANT_CONNECT_APPLE_PUSH_KEY_FILE`                       | unset                      | The `.p8` file. Needed for iPhones, with the next three.      |
| `OCTANT_CONNECT_APPLE_KEY_ID`, `_TEAM_ID`                  | required with an Apple key | Ten capital letters and digits each.                          |
| `OCTANT_CONNECT_APPLE_APP_ID`                              | required with an Apple key | The app's bundle ID, never an extension's.                    |
| `OCTANT_CONNECT_APPLE_ENVIRONMENT`                         | `production`               | `development` for a build installed from Xcode.               |
| `OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT_FILE`                  | unset                      | The Firebase service account's JSON file. Needed for Android. |
| `OCTANT_CONNECT_TRUST_PROXY`                               | unset                      | As above.                                                     |

It starts only with at least one of the two keys.

It writes no access log, network address or user agent. A code for the panel is
written to its output only when it was not mailed.

## Develop

`bun run test` in this folder runs the service against real sockets, a stand-in
sign-in provider and a stand-in mail server.
