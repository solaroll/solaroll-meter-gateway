import { Keypair } from "@stellar/stellar-sdk";
import { stellarChain } from "./chain.js";
import { ConfigError, loadConfig } from "./config.js";
import { Gateway } from "./gateway.js";
import { buildServer } from "./server.js";
import { Store } from "./store.js";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const store = new Store(config.DATA_DIR);
  const chain = await stellarChain(config);
  const key = Keypair.fromSecret(config.GATEWAY_SECRET);

  // The gateway logs through the server's logger, which exists only once the server is built.
  const log = {
    info: (object: object, message: string) => { server.log.info(object, message); },
    warn: (object: object, message: string) => { server.log.warn(object, message); },
  };
  const gateway = new Gateway(chain, store, key, config.OFF_GRACE_SECS * 1000, log);
  const server = buildServer(config, { gateway });

  // One round at a time: read events, issue due commands, submit queued reports.
  let stopped = false;
  const round = async () => {
    try {
      const { events, cursor } = await chain.events(store.cursor());
      for (const event of events) gateway.onEvent(event, Date.now());
      store.saveCursor(cursor);
    } catch (error) {
      server.log.warn({ err: error }, "could not read contract events; will retry");
    }
    gateway.issueDueCommands(Date.now());
    await gateway.submitQueued();
  };
  const loop = async () => {
    while (!stopped) {
      await round();
      await new Promise((resolve) => setTimeout(resolve, config.EVENT_POLL_SECS * 1000));
    }
  };

  const shutdown = (signal: string) => {
    stopped = true;
    server.log.info({ signal }, "shutting down");
    server.close().then(
      () => process.exit(0),
      (error: unknown) => {
        server.log.error({ err: error }, "error during shutdown");
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await server.listen({ host: "0.0.0.0", port: config.PORT });
  server.log.info({ gateway: key.publicKey() }, "gateway ready");
  void loop();
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exit(1);
});
