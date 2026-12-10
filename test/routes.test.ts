import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "../src/config.js";
import { buildServer } from "../src/server.js";
import { validEnv } from "./support/env.js";
import { meterId, setup, signed } from "./support/fake-chain.js";

const config = loadConfig(validEnv);
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function serve() {
  const parts = setup();
  app = buildServer(config, { logger: false, gateway: parts.gateway });
  return { app, ...parts };
}

describe("POST /v1/meters/:meterId/usage", () => {
  it("queues a signed report with 202", async () => {
    const { app } = serve();
    const response = await app.inject({
      method: "POST",
      url: `/v1/meters/${meterId}/usage`,
      payload: signed(1500n, 1n),
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ status: "queued", report_seq: "1" });
  });

  it("answers 409 with last_seq for a replay", async () => {
    const { app } = serve();
    const payload = signed(1n, 1n);
    await app.inject({ method: "POST", url: `/v1/meters/${meterId}/usage`, payload });
    const response = await app.inject({ method: "POST", url: `/v1/meters/${meterId}/usage`, payload });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "REPLAYED_REPORT", last_seq: "1" } });
  });

  it("answers 401 for a bad signature and 400 for a malformed body", async () => {
    const { app } = serve();
    const tampered = { ...signed(1n, 1n), wh: "2" };
    const bad = await app.inject({ method: "POST", url: `/v1/meters/${meterId}/usage`, payload: tampered });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ error: { code: "BAD_SIGNATURE" } });

    for (const payload of [{ ...signed(1n, 1n), wh: 1 }, { ...signed(1n, 1n), wh: "99999999999999999999" }]) {
      const response = await app.inject({ method: "POST", url: `/v1/meters/${meterId}/usage`, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    const badId = await app.inject({ method: "POST", url: "/v1/meters/XYZ/usage", payload: signed(1n, 1n) });
    expect(badId.statusCode).toBe(400);
  });

  it("answers 404 for an unregistered meter", async () => {
    const { app, chain } = serve();
    chain.meter = null;
    const response = await app.inject({
      method: "POST",
      url: `/v1/meters/${meterId}/usage`,
      payload: signed(1n, 1n),
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("GET routes", () => {
  it("serves the signed command and the gateway key", async () => {
    const { app, key } = serve();
    const command = await app.inject({ method: "GET", url: `/v1/meters/${meterId}/command` });
    expect(command.statusCode).toBe(200);
    expect(command.json()).toMatchObject({ state: "on", command_seq: "1" });

    const info = await app.inject({ method: "GET", url: "/v1/gateway" });
    expect(info.json()).toEqual({
      public_key: Buffer.from(key.rawPublicKey()).toString("hex"),
      protocol: "v1",
    });
  });
});
