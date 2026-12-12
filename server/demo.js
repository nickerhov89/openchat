import { createApp } from "./app.js";
import { openStore } from "./store.js";
const port = Number(process.env.PORT || 3108);
const { app, prune } = createApp({
  demo: true,
  db: openStore(),
  env: {
    PORT: String(port),
    PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN || "http://127.0.0.1:" + port,
  },
});
app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("OpenChat demo at http://127.0.0.1:" + port),
);
setInterval(prune, 3600000).unref();
