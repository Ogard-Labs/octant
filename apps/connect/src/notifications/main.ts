import { readNotificationsConfig } from "./config.ts";
import { startNotificationsService } from "./server.ts";

const result = readNotificationsConfig(process.env);
if (result.status === "refused") {
  console.error(`octant-connect notifications: ${result.reason}`);
  process.exit(1);
}
try {
  const service = startNotificationsService(result.config);
  const phones = [
    ...(result.config.apple === undefined ? [] : [`iPhone (${result.config.apple.bundleId})`]),
    ...(result.config.google === undefined ? [] : ["Android"]),
  ];
  console.log(
    `octant-connect notifications: for ${phones.join(" and ")}, listening on ${service.listening}`,
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      service.stop();
      process.exit(0);
    });
  }
} catch {
  console.error(
    "octant-connect notifications: could not start. Check the data folder and the port.",
  );
  process.exit(1);
}
