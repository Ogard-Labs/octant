# Remote server access

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Local servers, proxy sessions, and port forwards

- **Local servers and Running services.** Listener observation is ephemeral,
  scoped to listening sockets of the current user, and never journaled. One
  classifier decides what may be listed at all: a system daemon, another user's
  process, or an interpreter with no project and no editor lineage is omitted
  rather than shown disabled, so no surface can be read as a host process
  inventory. On Linux a Node main thread renames itself `MainThread`, so the
  scan names such a listener from `/proc/<pid>/cmdline` (program and script)
  before classifying; a command line it cannot read stays unclassified. The
  Code Environment reads it per thread. The start screen's
  Running services reads the same service host-wide (`list-running-services`
  on the same authenticated route; no thread or Project in the command) and
  adds one filter before anything is probed: a listener is published only when
  its working directory sits inside an active Code Project the Project
  bootstrap lists (today every active Code Project on the host, the same set
  the per-thread route resolves against; it does not vary by window), or inside
  the worktree of one thread of such a Project, which a host-written ownership
  receipt vouches for. A listener outside those roots gets no row and no health
  probe. Rows are Octant-owned (a live terminal descendant) or not owned. A
  not-owned row is any other admitted current-user listener in those roots
  whose lineage names no editor; an earlier Octant session, a terminal, Claude
  Code, or Codex could have started it, and Octant cannot tell which, so the
  row and its Stop confirmation say only that Octant does not own it. The same bounded scan, health phase and
  deadline apply, and a scan that cannot finish is a refusal, never an empty
  list. Open and Stop re-observe and re-classify by an opaque id that is not a
  process id and differs from the per-thread id for the same listener. Stop is
  judged under the origin's posture (a server in a Plan thread's own worktree is
  never stoppable; the Project folder is no one thread's, so a server there is
  judged approval-gated even when a Plan thread works in it), a server Octant
  does not own needs the confirmation naming process, folder and port, which a
  paired device gives as a local window does (maintainer decision, 2026-11-12;
  not built yet: today a paired device may stop only a server Octant owns);
  the actor comes
  from the request's authenticated principal. A window reads the host it is
  connected to; All Hosts federation does not carry these rows, with one
  exception: a desktop window whose Computer filter is narrowed to one
  connected paired computer reads that computer's Running services over its
  paired session, as that device (for a computer paired through Other
  computers the request travels through the desktop's main process, which
  holds it to the pinned key, since the window's page policy reaches loopback
  only; see Desktop pairing above), and opens its servers only live (below),
  never as one of its own Browser tabs; while that computer is not connected
  the card reads nothing and says so, never this computer's rows. A thread on
  a paired computer that the window follows (the Code start screen for that
  computer) lists the thread's own servers that computer can open (one
  Octant started, in the thread's own worktree; any other row says why it
  opens only there). **Preview** opens the page beside the thread, rendered
  on this computer. **Open in default browser** remains available. Both use
  a grant for that thread's listing (`local-servers` source). The host checks
  the row again and decides under the thread's authority. Home still opens a
  separate window.
- **Two pages in the paired desktop Browser.** The **This computer** tab
  names the port and runs the dev app locally. The **Agent** tab names the
  paired computer and shows its shared [Browser page](browser-agent-tool.md#a-paired-device-holds-the-page)
  when the host admits this device as its person. Selecting a tab never
  transfers a session, cookies, page content or control between the two.
  The local page stays loaded while hidden. Opening another preview replaces
  it. Closing the pane, changing threads or computers, disconnecting or
  losing the window destroys the view. A late grant never restores a closed
  view. The host still decides every request and WebSocket upgrade.
- **Proxy sessions and server grants.** A paired device asks for a grant to
  open one dev server from its own computer, under a proxy session that is
  separate from its product session. The rules in force:
  - **Proxy session.** Minted at `/api/remote/auth/server-proxy-session` from
    the ordinary device challenge, signed over a proxy transcript that differs
    from the product one only in its label, so neither signature becomes the
    other kind of session. It lives in the host's memory only, travels in its
    own `HttpOnly` cookie scoped to `/api/server-proxy/`, and reaches only the
    routes under that prefix, which are their own route-policy surface: never
    product routes, never forwarded or classified as product actions. A
    product session never reaches a proxy route. Each request carries the same
    signed envelope product routes use, re-reads the device, and spends a
    nonce from the session's own store (16,384 in the retention window). The
    proxy surface has its own concurrency: 64 on the listener and in the route
    policy, 32 per device in the session store, answered 503 with a one-second
    `Retry-After`, apart from the product budget, and a device decides one
    grant request at a time. A device holds at most four proxy sessions (a
    fifth ends its oldest) and the host 64. A session whose device is found
    revoked, expired, or rotated, by a request or by the minute sweep, ends at
    once, as a backstop to the credential hooks. A host restart ends every
    proxy session.
  - **Grant.** `POST /api/server-proxy/grants` names the listing its listener id
    came from. The host gathers every fact itself: the principal, whether the
    device can open the thread (an archived thread counts as unreadable), the
    listener re-observed and re-classified by that id, its ownership and health,
    the thread whose own worktree it runs in, and that thread's posture, and
    decides with the grant policy in its fixed order. A device holds at most 8
    open grants and the host 32, refused `grant-limit` after every other rule.
    The thread is read again just before a grant is minted, and a thread or
    server closed while the request was being decided mints nothing. The same
    session opening the same server again gets the same grant. A
    listing the host could not finish answers 503, never a refusal. A local
    window reaching the route on the loopback listener is answered
    `local-principal` and nothing about the server is read.
  - **Record and revocation.** Each opening (actor: the device) and closing
    (actor: the host) is journaled as `remote-server.grant-opened@1` and
    `remote-server.grant-closed@1` with the grant, device, thread, and port,
    never the endpoint, and an open-grant projection is rebuilt from them. A
    starting host closes every grant still open as `proxy-session-ended`. A
    grant closes when its proxy session ends or expires, when its device is
    revoked, rotated, expired, or signs out (before that credential change
    returns), when the listener is disabled, when its thread is archived or
    purged, and when Octant stops its server. A thread purge erases the grant's
    records with the thread's. Nothing erases a device's records, so a revoked
    device's grant history stays with its revoke.
  - **Relay.** `/api/server-proxy/<grant id>/<path>` relays one request to the
    grant's dev server. Each carries the proxy session's signed envelope, with
    its body (at most 8 MiB, any media type, 413 above) hashed into the proof.
    The proof signs the canonical query (sorted and normalized) while the dev
    server gets the query as the page wrote it; the two differ only in order
    and percent-encoding, which a request carried over TLS with a single-use
    nonce gives no one else a chance to choose. A proxy request whose cookie
    names no live proxy session, or one whose device no longer stands, has at
    most 4 KiB of its body read, 413 above, and one source holds at most four
    such requests at once (429). Before every request, which gets its
    own upstream connection, the host checks again: the grant is open and bound
    to this device, credential generation, and proxy session; Code is on; the
    thread is active and this device can still read it; and the process the
    grant was minted for (pid, untruncated name, and port, from one `lsof`
    narrowed to the port) still holds the port under an Octant terminal, and
    no other process listens where it could answer the loopback address the
    host connects to (a wildcard counts for both families, and an IPv4-mapped
    bind for the IPv4 loopback). The check and the connection are two steps:
    a server that exits and whose port another process binds in that gap
    (milliseconds) receives that one request, and the next request's check
    closes the grant; for an HTTPS dev server the pin refuses it first. The
    host does not confirm the accepting process per connection, since that is
    a host query per request and a socket still waiting to be accepted is not
    yet visible to it. A
    request never relies on a check that began before it arrived; a burst
    shares the running check's successor. A lost check closes the grant
    (`server-stopped`, `server-changed-hands`, `thread-archived`,
    `thread-unreadable`, `code-disabled`) and the request is refused
    `grant-closed`, the same answer as a grant that never existed or belongs
    to another device; a check the host could not make answers 503 and keeps
    the grant. The host connects only to the grant's `127.0.0.1` or `[::1]`
    endpoint, within five seconds or `server-unreachable`, follows no redirect,
    and sends the request's path and query with `Host: localhost:<port>`, an
    `Origin` (admitted only as the listener's own) as the dev server's origin, a
    `Referer` under the grant's path as that path on the dev server (any other
    is dropped), and `Connection: close`. Hop-by-hop headers, `x-octant-`
    headers, fetch metadata, forwarding claims, and cookies named `octant-`
    (after any `__Secure-` or `__Host-` prefix) never cross; the page's other
    cookies and `Authorization` do. The response comes back with hop-by-hop
    headers, `Content-Length`, `x-octant-` headers, `Clear-Site-Data`,
    `Alt-Svc`, and `Set-Cookie` for an `octant-` cookie removed, marked `x-octant-server-proxy: relayed` so the
    device can tell it from the host's own answers, without the listener's
    security headers or response budget, streamed with no size cap and closed
    after five minutes without a byte. An HTTPS dev server's certificate is not
    checked against a trust store; the first one under a grant is pinned for
    its life, and another closes the grant as `server-changed-hands`. Each
    request is registered under its grant before connecting, and holds its
    place in the device's proxy budget until its response ends; closing the
    grant closes the upstream socket and cuts the response before the call
    that closed it returns. `OPTIONS` is not relayed. The listener admits
    bodies up to the relay's 8 MiB, and up to 10 MiB on each mode's
    attachment upload route; every other route keeps its own budget. The
    host's own streamed answers on the product surface (NDJSON, framed
    octet-stream and server-sent events: a Simulator's frames, a terminal's
    output, a Browser page, a file watch) pass with no total-bytes cap unless
    their route declares a budget, each bounded per frame by its route and
    ended when the device stops reading. The old total-bytes cap on streamed
    answers had cut a Simulator's live view after about eight seconds and a
    terminal after 8 MiB of output (maintainer request, 2026-11-30). An
    ordinary answer keeps the listener's 32 MiB (raised from 8 MiB;
    maintainer decision, 2026-12-13). The listener passes an answer through
    in chunks and holds no copy, but a route builds its answer whole before
    sending, and that body stays in memory until a slow device has read it.
    With 32 admitted requests, 32 MiB bounds ordinary answers in flight to
    paired devices at 1 GiB. 64 MiB was rejected because 2 GiB is more than
    a small always-on host (an 8 GiB Mac mini, a small Linux server) should
    give to answers. The bounded thread list keeps everyday answers far
    below the cap; the cap is a ceiling, not a target.
  - **WebSockets.** The relay route is the only one that switches a
    connection: a signed `GET` asking to upgrade to `websocket` takes the same
    checks as any relayed request, then the host opens a WebSocket to the
    grant's endpoint with the same header rules, its own handshake key, the
    page's subprotocol list, and no extension, within the connect bound. Only
    when the dev server answers 101 with the right accept value, no extension,
    and no subprotocol or one the page offered does the page's connection
    switch, answering that subprotocol; a dev server that declines, and any
    upgrade to another protocol, is refused `upgrade-refused` (501). Every
    other route on either listener answers an upgrade request as an ordinary
    one and never switches. After the switch, messages carry no proof of their
    own: each socket is registered under its grant before the host connects,
    and closing the grant for any reason above closes the page's end with 1008
    and the dev server's with 1001 before the call that closed it returns. A
    grant holds at most four sockets and a device sixteen, answered 503 with a
    one-second `Retry-After` past either; a socket does not hold a proxy-budget
    slot once switched. A message is at most 16 MiB in either direction, and a
    larger one closes the socket with 1009 before the host buffers it; writes
    one end does not read close the socket with 1008 past twice that. The host
    answers pings itself and relays whole messages, text or binary, and close
    codes. An open socket counts as use of its proxy session, so the session
    does not idle out under it; its absolute expiry still ends the session,
    the grant, and the socket. The listener's transport (Node or Bun) switches
    a connection only when the route's answer carries an accepted upgrade, so
    an answer that does not is written as plain HTTP and the connection closed.
  - **Forwarder and signer on the device.** Two clients open a page live: the
    desktop app, and the phone app by the rules under **On the phone** below.
    The desktop's main process starts a forwarder on the first Open that
    binds `127.0.0.1` and `::1` only, on the port it recorded, else the next
    free one in 47610–47619 (said once; all taken refuses Open with that
    range), and serves each granted server at
    `<port>-<label>.octant.localhost`, `<label>` the first 10 bytes of a
    SHA-256 over the host and thread in base32, so the same server keeps its
    name. It routes by the exact `Host`, refuses an unknown name, and admits a
    request only with that name's secret (a header Octant's browser adds for
    the exact origin only, or an `HttpOnly`, `SameSite=Strict`, host-only
    cookie the default browser gets from a one-time claim token in a URL
    fragment) and, where the browser sends them, `Sec-Fetch-Site`
    `same-origin` or `none` and the page's own `Origin`. It holds no key: for
    each request it sends the method, full proxy path, and body digest (8 MiB
    cap, 413 above) to the Octant window that opened the page, which refuses
    unless the canonical path is under the proxy route of a grant it holds and
    builds and signs the envelope itself; the main process takes back only
    Octant's own headers, from that window only. The window holds its proxy
    session (minted by `issueServerProxySession`, which never clears the
    product session) and its grants in memory. The forwarder reaches the host
    through the listener trust rule with no cookie jar, rewrites the page's
    origin and `Referer` to the listener's and the grant's path, never sends
    the page's secret, and hands the page only a response marked relayed, with
    a `Location` naming the dev server's own origin moved to the name, a
    loopback `Set-Cookie` `Domain` dropped, and HSTS dropped; anything else
    becomes a failure page in the plan's copy. Octant's browser is a sandboxed
    window or child view in the same persistent partition per name. Both
    deny permissions and stay on the granted origin. The child view has no
    workspace preload or automation context. Only the opening window can
    position, hide, navigate through history, reload or close it. Removing a
    host, revoking this device from it, or forgetting a paired computer
    closes that computer's page windows and views, clears every persistent
    partition for its recorded page names through `clearRemotePageStorage`, and
    forgets the names; a name that could not be cleared stays for a retry. A page's WebSocket upgrade (live reload) takes the same admission,
    secret, and window signature as any request, signed as a `GET` with an
    empty body, and goes to the proxy route through the same listener trust.
    Once the host switches protocols with the accept value for the page's own
    key and no extension, the forwarder answers the page 101 and passes bytes
    through both ways unchanged, so the host's message cap, buffer bound, and
    close codes apply as on any relayed socket; a closed grant, a revoke, or a
    session's end closes it from the host, and closing the host's pages or
    stopping the forwarder closes it here. Any other answer reaches the page as
    the request's failure status, and no frame is sent.
  - **On the phone.** The phone app opens a server of a Code thread's Local
    servers from Environment in the thread's panes, in its own web view, under
    the same `local-servers` grant (maintainer request, 2026-12-26). The host
    decides exactly as for a paired desktop and nothing on it changed: the
    phone offers **Open** on a listening server Octant started, and shows the
    host's own words when it refuses, as it does for a server in the Project
    folder. The web view can neither check the host's pinned key nor sign, so
    the app answers it on the phone's own `127.0.0.1`
    (`packages/client-runtime/src/mobileSiteForwarder.ts`), on a port the
    system picks. The native module (`octant-pinned-tls`) only passes bytes;
    every rule below is the shared TypeScript's.
    - **Who is answered.** Any app on the phone can connect to that port, so
      the page needs a value only the web view is given. Its first address
      holds a random token that works once within a minute and is answered by
      a redirect that sets an `HttpOnly`, `SameSite=Strict` cookie; every
      other request must name `127.0.0.1:<port>` exactly, carry that cookie,
      and, where the web view sends them, `Sec-Fetch-Site` `same-origin` or
      `none` and the page's own `Origin`. Anything else is refused before the
      host is asked. The cookie never leaves the phone.
    - **What is carried.** Each request is signed on the phone and sent over
      the pinned connection, with the page's and the listener's origins,
      `Location` and `Set-Cookie` rewritten by the desktop forwarder's own
      rules. Answers are streamed, no faster than the web view reads. A
      WebSocket is switched and carried both ways, so live reload works. A
      proof the host turns away (401) is signed once more; a second refusal
      ends the page.
    - **Bounds.** At most 32 connections, 12 of them without the cookie yet;
      8 MiB for one body and 16 MiB for all held at once; 10 seconds for a
      request's head and 30 for its body.
    - **When it stops.** The port and every connection close, and the phone
      drops its proxy session, when the page is closed, the thread, its panes
      or its computer goes away, the app vault locks, Octant leaves the front
      of the phone, or the host ends the grant or the session. The person then
      reads why, with **Open again** where the panes are still there.
    - **The page is untrusted.** It has no bridge to the app, no way into the
      phone's files and a store that keeps nothing between openings (on
      Android, where web views share one store, it is cleared when the page
      closes and again before the next one opens, since the system may end the
      app in between). It gets a file only when the person picks one in the
      system's own chooser. That works on iPhone and iPad. On Android the
      chooser is another app, so Octant leaves the front and the page closes.
      The view
      denies camera, microphone and place, and because Android would lend a
      page the app's own permission, the forwarder also replaces the page's
      `Permissions-Policy` with one that denies them. A service worker is
      refused, since it would answer in the forwarder's place. A document the
      web view would save rather than show, a PDF among them, is refused with
      a sentence to open it on the computer.
    - **Going elsewhere.** The view shows that one site. A link to the
      server's own `localhost` address stays on the page; one to another local
      port says it is another server; another `http`, `https`, `mailto` or
      `tel` address is asked about in a strip above the page and opens outside
      Octant only when the person says so; any other scheme is dropped. The
      page itself is never offered to the phone's browser: Octant would leave
      the front and stop answering, and the browser holds no cookie for it.
    - **Direct only.** The phone reaches the host on its own addresses. Over a
      hub's relay or Octant Connect the host refuses the proxy as before, and
      the phone says to use the same network or Tailscale. A pairing without
      a pinned key is asked to pair again, and an app build without the native
      port says it needs a newer app.
    - **What is left open.** A cookie is not bound to a port, so a page that
      itself calls another port on the phone's `127.0.0.1` hands that app the
      cookie, which opens the page for as long as it is shown. On Android a
      link the page marks as a download may still save a file to Downloads.
      Requests a page makes to `localhost` by name do not reach the computer,
      and the page cannot open a second server of the thread.
  - **Port forwards.** A paired device may forward one port on the host's
    loopback to its own computer as raw TCP, for tools that are not a browser
    (a database client, a debugger), under the same proxy session.
    `POST /api/server-proxy/forwards` names either a port or a thread's listed
    server, as a grant names it (a thread's Local servers row, or a Running
    services row), never both; `GET /api/server-proxy/forwards` lists the
    asking device's active forwards for its current proxy session, and
    `POST /api/server-proxy/forwards/close` stops one immediately (tearing down
    live connections and journaling `remote-server.forward-closed@1` with
    `reason: "device-closed"` and the device actor). Read-only devices and
    agent grants are refused on all three routes, and paired-computer thread
    port-forward controls appear only when `actsAsHostPerson && !readOnly`.
    The host reads who the device is from its own
    record, never from the session. A device the host's own person paired may
    name any port. A device only the hub introduced must name a server
    (`source-required` otherwise), and the Act item grants it a forward only
    for a running server of a thread in a Project the item names (maintainer
    decision, 2026-11-21): the host checks the item for the thread's Project
    (from its own record of the thread; `outside-act` otherwise, and on a host
    in no hub), then re-observes the server exactly as a grant request is
    observed (thread readable, listener listed for it, Octant-owned, in that
    thread's own worktree, answering, and opening under the thread's Open
    rule; the same refusal reasons, and `unavailable` when it could not look),
    and forwards the port it saw that server hold, never one the client sent;
    a server it saw answering only on `[::1]` is refused `not-found`, since
    the forward connects to `127.0.0.1`, where another service may hold the
    same port.
    An agent grant is refused `not-the-person`. A forward of a thread's server
    is checked again at every connection: the Act item for that Project, and
    that the thread's server still holds the port; failing either closes the
    forward (`outside-act` or `server-gone`) and refuses the connection, while
    a host that could not look refuses only the connection (503). A forward
    `rpf_<64 hex>` lasts an hour; a device holds four and a host sixteen
    (`forward-limit`). Each connection is a signed `GET` WebSocket upgrade at
    `/api/server-proxy/<forward id>`, carrying binary messages only (a text
    message closes it with 1003), at most eight per forward (503 past that), and
    the host bridges it to `127.0.0.1:<port>`; an open connection counts as use
    of its proxy session, as a relayed socket does. A connection holding more
    than 8 MiB unsent toward a port that is not reading ends with 1009, so a
    stalled service cannot grow the host's memory. A forward closes when it expires,
    when its proxy session ends (a revoke, rotation, sign-out, or disabled
    listener ends that), and when the host stops; closing it ends its
    connections with 1008. Opening (actor: the device) and closing (actor: the
    host) are journaled as `remote-server.forward-opened@1` and
    `remote-server.forward-closed@1` with the forward, device, and port, never
    an address or what travels; a forward of a thread's server opens as
    `remote-server.forward-opened@2`, which also names the thread and its
    Project. A starting host records closed (`host-stopped`) every forward the
    journal still shows open, of either version. A forward is cut before its
    closing is journaled, and a journal that refuses that record stops neither
    the cut nor the closing of the session's or device's other forwards; the
    next start records it closed. On the device
    only the desktop app forwards: its main process listens on `127.0.0.1`
    alone, on the host's port number when it is free and another free port
    otherwise, asks the window that opened the forward to sign each
    connection's upgrade (that window signs only a `GET` at the forward's exact
    path), and reaches the host through the listener trust rule. The listener
    closes when the forward expires, when that window closes, when the
    computer is forgotten, and when the host says the forward or its proxy
    session has ended: a 404 for a connection's upgrade, or three refusals in
    a row other than busy (503 or 429), since one 401 may be a stale proof. Anything on the device that can open a loopback
    connection reaches the forward, including a guarded tool command with a
    `localServices` grant, a Full access turn, and any process outside
    Octant's sandbox; the row that forwarded it says so (maintainer decision,
    2026-11-20). An SSH server with no Octant (a server Project) forwards the
    same way from a window on this computer alone: each connection is its own
    `ssh -W 127.0.0.1:<port>` stdio stream, at most eight at once, under the
    dev-server preview's checks, the listener is on this computer's
    `127.0.0.1` alone, the forward ends after an hour, at stop and at restart,
    and its opening and closing are journaled as
    `server-projects.port-forward-opened@1` and
    `server-projects.port-forward-closed@1` with the Project and ports, never
    the server's address. Every device is refused, and the row states the same
    loopback sentence ([Server Projects: port forwards](server-projects.md#person-operated-port-forwards)).
