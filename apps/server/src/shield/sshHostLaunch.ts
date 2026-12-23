/**
 * Run only on the reviewed login. The expected facts arrive as JSON on
 * stdin. No name, path, credential or HTTP response becomes shell source.
 * The only output on success is the single-use launch token. A target
 * without the isolated interpreter or kernel ownership proof fails closed.
 */
export const SSH_HOST_LAUNCH_SCRIPT = String.raw`exec 2>/dev/null
[ "$(uname -s)" = Linux ] || exit 1
exec /usr/bin/python3 -I -S -c '
import base64, datetime, hashlib, http.client, json, os, pwd, re, stat, subprocess, sys, time, uuid

def require(condition):
    if not condition:
        raise SystemExit(1)

def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj

def private(metadata):
    require(metadata.st_uid == uid and not metadata.st_mode & 0o077)

def directory(path):
    require(os.path.isabs(path) and os.path.realpath(path) == path)
    info = os.lstat(path)
    require(stat.S_ISDIR(info.st_mode))
    private(info)

def read(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as file:
        info = os.fstat(file.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        private(info)
        content = file.read(4097)
        require(0 < len(content) <= 4096)
        return content.decode("utf8").strip()

def record(path):
    value = json.loads(read(path), object_pairs_hook=unique)
    require(type(value.get("schemaVersion")) == int and value["schemaVersion"] == 1)
    return value

expected = json.load(sys.stdin)
uid = os.getuid()
require(str(uid) == expected["uid"] and pwd.getpwuid(uid).pw_name == expected["user"])
state = (os.getenv("XDG_STATE_HOME") or os.path.expanduser("~/.local/state")) + "/octant"
data = (os.getenv("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")) + "/octant"
require(state == expected["stateRoot"] and data == expected["dataRoot"])
temporary = expected["owner"] == "temporary-ssh"
if temporary:
    session = expected["sessionId"]
    require(str(uuid.UUID(session)) == session)
    state += "/ssh-sessions/" + session
    data = state + "/data"
port = expected["port"]
require(type(port) == int and 0 < port <= 65535 and port != 80)
origin = "http://127.0.0.1:" + str(port)
identity = hashlib.sha256(("octant.host-runtime.socket.v1\0" + str(uid) + "\0" + data).encode()).hexdigest()[:20]
endpoint = "/tmp/octant-" + str(uid) + "/" + identity + ".sock"
token_format = r"[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]"

def receipts():
    directory(state)
    directory(data)
    directory(data + "/run")
    directory(state + "/install")
    install = record(state + "/install/installation.json")
    require(install["owner"] == expected["owner"] and install["owner"] in
            ("self-managed", "self-built", "desktop", "package-manager", "container", "temporary-ssh"))
    host = record(data + "/octant-host.json")
    owner = record(data + "/run/owner.json")
    common = {"schemaVersion", "hostId", "instanceId", "serviceMode", "serverVersion", "wireVersion"}
    require(set(host) == common | {"url", "controlEndpoint", "updatedAt"})
    require(set(owner) == common | {"endpoint", "pid", "processStart", "nonceDigest", "createdAt"})
    require(all(host[k] == owner[k] for k in common))
    for key in ("hostId", "instanceId"):
        identifier = uuid.UUID(host[key])
        require(identifier.version in (1, 2, 3, 4, 5) and host[key] == expected[key] == str(identifier))
    require(host["controlEndpoint"] == owner["endpoint"] == endpoint)
    require(host["url"] in (origin, origin + "/"))
    require(host["serviceMode"] in ("service", "foreground", "desktop", "web"))
    require(host["serverVersion"] == expected["version"] and host["wireVersion"] == expected["wire"])
    require(re.fullmatch(r"[0-9a-f]{64}", owner["nonceDigest"]))
    for timestamp in (owner["createdAt"], host["updatedAt"]):
        datetime.datetime.strptime(timestamp, "%Y-%m-%dT%H:%M:%S.%fZ")
    pid = owner["pid"]
    require(type(pid) == int and pid > 0 and os.stat("/proc/" + str(pid)).st_uid == uid)
    ps = subprocess.check_output(["/bin/ps", "-o", "ppid=,lstart=", "-p", str(pid)],
                                 env={"LC_ALL": "C", "TZ": "UTC"}, timeout=1).decode().split()
    require(owner["processStart"] == "linux:" + " ".join(ps[1:]))
    if temporary:
        require(install["origin"] == "ssh-temporary" and read(state + "/session-id") == session)
        require(read(state + "/runtime.pid") == expected["remotePid"] in (str(pid), ps[0]))
    return host, owner, install

# A valid receipt and a matching public health response are insufficient
# after a port is recycled. Prove the recorded process owns the listener
# AND the server end of this very connection. Never reconnect on a close.
def verify_socket(client_port):
    proc = "/proc/" + str(owner["pid"])
    local = "0100007F:%04X" % port
    peer = "0100007F:%04X" % client_port
    sockets = set()
    for fd in os.scandir(proc + "/fd"):
        try:
            sockets.add(os.readlink(fd.path))
        except FileNotFoundError:
            pass
    listening = connected = False
    with open(proc + "/net/tcp") as table:
        for line in table:
            fields = line.split()
            if fields[1] != local:
                continue
            if fields[3] == "0A" or (fields[3] == "01" and fields[2] == peer):
                require(int(fields[7]) == uid and "socket:[" + fields[9] + "]" in sockets)
                listening |= fields[3] == "0A"
                connected |= fields[3] == "01"
    require(listening and connected)

def response(status):
    reply = connection.getresponse()
    require(reply.status == status and not reply.will_close)
    raw = reply.read(8193)
    require(len(raw) <= 8192 and reply.isclosed() and reply.length in (None, 0))
    return json.loads(raw, object_pairs_hook=unique)

def verify():
    connection.request("GET", "/health")
    health = response(200)
    require(health["product"] == "Octant" and health["status"] == "ok")
    require(health["instanceId"] == host["instanceId"] and health["version"] == host["serverVersion"])
    require(receipts() == (host, owner, install))
    verify_socket(connection.sock.getsockname()[1])

host, owner, install = receipts()
connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
connection.connect()
connection.auto_open = 0
connection.request("GET", "/")
page = connection.getresponse()
require(page.status == 200 and not page.will_close and page.headers.get_content_type() == "text/html")
require(0 < len(page.read(131073)) <= 131072 and page.isclosed() and page.length in (None, 0))
verify()
secret = read(data + "/octant-bridge-secret")
require(re.fullmatch(token_format, secret))
body = json.dumps({"windowId": str(uuid.uuid4()), "origin": origin,
                   "capability": base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")})
connection.request("POST", "/api/desktop/launch-sessions", body,
                   {"content-type": "application/json", "x-octant-desktop-secret": secret})
receipt = response(201)
require(set(receipt) == {"launchToken", "expiresAt"})
token = receipt["launchToken"]
require(re.fullmatch(token_format, token) and token != secret)
verify()
require(type(receipt["expiresAt"]) == int and 0 < receipt["expiresAt"] - time.time() * 1000 <= 300000)
sys.stdout.write(token)
'`;
