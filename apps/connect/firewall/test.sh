#!/bin/sh
# Tries the gate against a real container, from a network of its own. It needs
# root and Docker on Linux, and changes this machine's firewall while it runs.
set -eu
cd "$(dirname "$0")"

PORT=18443
export PORTS=$PORT MOST=20
space=octant-gate-test

clean() {
  ./octant-connect-gate off || true
  docker rm -f "$space" >/dev/null 2>&1 || true
  ip netns del "$space" 2>/dev/null || true
  ip link del gate-host 2>/dev/null || true
}
trap clean EXIT
clean

docker run -d --name "$space" -p "$PORT:3000" oven/bun:1.4.4 \
  bun -e 'Bun.listen({ hostname: "0.0.0.0", port: 3000, socket: { data() {}, open(socket) { socket.write("hello"); } } })' >/dev/null
ip netns add "$space"
ip link add gate-host type veth peer name gate-far netns "$space"
ip addr add 10.99.0.1/24 dev gate-host
ip -6 addr add fd99::1/48 dev gate-host nodad
ip link set gate-host up
for address in 10.99.0.2/24 10.99.0.3/24; do
  ip -n "$space" addr add "$address" dev gate-far
done
for address in fd99::2/48 fd99::3/48 fd99:0:0:1::2/48; do
  ip -n "$space" -6 addr add "$address" dev gate-far nodad
done
ip -n "$space" link set gate-far up
sleep 2

# How many of 30 connections from an address are answered while all stay open,
# and then how many of 5 more once they closed.
tries() {
  ip netns exec "$space" python3 -I - "$PORT" "$@" <<'PY'
import socket
import sys
import time

port, *froms = sys.argv[1:]


def opened(source, number):
    there = "fd99::1" if ":" in source else "10.99.0.1"
    held = []
    for _ in range(number):
        try:
            one = socket.create_connection((there, int(port)), 3, (source, 0))
            one.settimeout(3)
            if one.recv(5) == b"hello":
                held.append(one)
        except OSError:
            pass
    return held


held = {source: opened(source, 30) for source in froms}
print(*(len(each) for each in held.values()), end="")
for each in held.values():
    for one in each:
        one.close()
time.sleep(1)
print(" then", len(opened(froms[0], 5)))
PY
}
expect() {
  what=$1 wanted=$2
  shift 2
  got=$(tries "$@")
  [ "$got" = "$wanted" ] || { echo "$what: expected $wanted, got $got" >&2; ./octant-connect-gate show >&2; exit 1; }
  echo "$what: $got"
}

expect "Without it" "30 30 then 5" 10.99.0.2 10.99.0.3
./octant-connect-gate on
# Turned on again, as after an update, it is still there once.
./octant-connect-gate on
expect "Each IPv4 address has its own" "20 20 then 5" 10.99.0.2 10.99.0.3
expect "One IPv6 network shares, another has its own" "20 0 20 then 5" fd99::2 fd99::3 fd99:0:0:1::2
# What a container asks of another server on that port is none of its business.
ip netns exec "$space" python3 -I -c '
import socket, sys
server = socket.create_server(("10.99.0.2", int(sys.argv[1])), backlog=64)
held = []
while True:
    held.append(server.accept()[0])
    held[-1].send(b"hello")
' "$PORT" &
far=$!
sleep 1
out=$(docker exec "$space" bun -e '
let count = 0;
const opened = () => new Promise((done) => {
  const late = setTimeout(done, 3000);
  Bun.connect({ hostname: "10.99.0.2", port: Number(process.argv.at(-1)), socket: {
    data() { count += 1; clearTimeout(late); done(); },
    connectError() { clearTimeout(late); done(); },
  } }).catch(() => done());
});
for (let i = 0; i < 30; i += 1) await opened();
console.log(count);
process.exit();
' "$PORT")
kill "$far"
[ "$out" = 30 ] || { echo "What a container asks of others: expected 30, got $out" >&2; exit 1; }
echo "What a container asks of others: $out"

./octant-connect-gate off
expect "Turned off" "30 30 then 5" 10.99.0.2 10.99.0.3
if iptables -S | grep OCTANT-CONNECT || ip6tables -S | grep OCTANT-CONNECT; then
  echo "Something was left behind." >&2
  exit 1
fi
MOST=x ./octant-connect-gate on 2>/dev/null && { echo "It took a wrong number." >&2; exit 1; }
echo "The gate holds."
