import { createApp } from "./app.js";
const port = Number(process.env.PORT || 3108);
const { app, db, integration, prune } = createApp();
const server = app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("OpenChat listening on port " + port),
);
const jobs = setInterval(
  () =>
    void integration
      .tick()
      .catch(() => console.error("OpenChat delivery worker failed")),
  2000,
).unref();
const cleanup = setInterval(prune, 3600000).unref();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    clearInterval(jobs);
    clearInterval(cleanup);
    server.close(async () => {
      await integration.stop();
      db.close();
    });
  });
