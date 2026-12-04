import { createServer, type Server } from "node:http";

/**
 * HTTP surface of the alarm worker. For now only a health check;
 * sensor webhooks are added in the sensors and alarms module.
 */
export function createAlarmServer(): Server {
  return createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ code: "not_found" }));
  });
}
