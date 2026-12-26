import { readConnectConfig } from "./config.ts";
import { ConnectStartRefused, startConnectService } from "./server.ts";

const result = readConnectConfig(process.env);
if (result.status === "refused") {
  console.error(`octant-connect: ${result.reason}`);
  process.exit(1);
}
try {
  const service = startConnectService(result.config);
  console.log(`octant-connect: ${service.address}, listening on ${service.listening}`);
  const { panel } = result.config;
  if (panel !== undefined) {
    console.log(`octant-connect: panel for ${panel.address} on port ${String(panel.port)}`);
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      service.stop();
      process.exit(0);
    });
  }
} catch (error) {
  console.error(
    `octant-connect: ${error instanceof ConnectStartRefused ? error.message : "The service could not start. Check its data folder and port."}`,
  );
  process.exit(1);
}
