import { createAlarmServer } from "./server";

const port = Number(process.env.ALARMS_PORT ?? 4000);
const server = createAlarmServer();

server.listen(port, () => {
  console.log(`alarms worker listening on :${port}`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
