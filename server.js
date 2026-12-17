require("dotenv").config();
const { connect } = require("./db/store");
const { createApp } = require("./lib/app");
const db = connect();
const app = createApp({ db });
const server = app.listen(process.env.PORT || 3000, () =>
  console.info(JSON.stringify({ event: "server_started" })),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () =>
    server.close(async () => {
      await db.close();
      process.exit(0);
    }),
  );
