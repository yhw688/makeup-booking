import { redisCache } from "./cache";
require("dotenv").config();
import { connect } from "./store";
import { createApp } from "./app";
import { webConfig, transport } from "./local";
const config = webConfig(process.env);
const db = connect(config);
const cache =
  "pool" in db && config.REDIS_URL ? redisCache(config.REDIS_URL) : undefined;
const app = createApp({ db, cache, config, send: transport(config) });
const server = app.listen(process.env.PORT || 3000, () =>
  console.info(JSON.stringify({ event: "server_started" })),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () =>
    server.close(async () => {
      cache?.close();
      await db.close();
      process.exit(0);
    }),
  );
