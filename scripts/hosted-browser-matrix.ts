// Blank live evidence only. Offline test outcomes never fill a browser result.
const browsers = [
  "Desktop Chrome",
  "Desktop Edge",
  "Desktop Firefox",
  "Desktop Safari",
  "Android Chrome",
  "iOS Safari",
];
const routes = [
  "IP and port",
  "LAN hostname",
  "Tailscale",
  "Cloudflare Tunnel with Access",
  "Custom HTTPS",
  "Optional Connect",
];

export function hostedBrowserMatrix() {
  return browsers.flatMap((browser) =>
    routes.map((route) => ({
      browser,
      route,
      status: "unverified",
      browserVersion: "",
      osVersion: "",
      clientBuild: "",
      hostBuild: "",
      endpointClass: "",
      trustAndPermissions: "",
      preflightAndHeaders: "",
      proxyLoginAndRenewal: "",
      pairingAndReturn: "",
      streams: "",
      uploads: "",
      downloads: "",
      isolationAndRevocation: "",
      full: "",
      approveAndSteer: "",
      readOnly: "",
      hostServedControl: "",
      lastConfirmedStep: "",
      unmetAndRecovery: "",
      redactedEvidence: "",
    })),
  );
}

if (import.meta.main) {
  const rows = hostedBrowserMatrix();
  const [first] = rows;
  if (first === undefined) throw new Error("The hosted browser matrix is empty.");
  console.log(Object.keys(first).join("\t"));
  for (const row of rows) console.log(Object.values(row).join("\t"));
}
