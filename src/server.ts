import { readFileSync } from "node:fs";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import { GatewayError, type Gateway, type UsageReport } from "./gateway.js";
import { ProtocolError } from "./protocol.js";

/** Error codes returned in `{ error: { code, message } }`; see docs/API.md. */
export type ErrorCode =
  | "INVALID_PARAMS"
  | "BAD_SIGNATURE"
  | "NOT_FOUND"
  | "REPLAYED_REPORT"
  | "RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE"
  | "INTERNAL";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

export const VERSION = packageJson.version;

const errorBody = (code: ErrorCode, message: string) => ({ error: { code, message } });

const healthResponse = {
  200: {
    type: "object",
    required: ["status", "version", "network"],
    additionalProperties: false,
    properties: {
      status: { type: "string", const: "ok" },
      version: { type: "string" },
      network: { type: "string", enum: ["testnet"] },
    },
  },
} as const;

const STATUS: Record<GatewayError["code"], number> = {
  BAD_SIGNATURE: 401,
  NOT_FOUND: 404,
  REPLAYED_REPORT: 409,
  UPSTREAM_UNAVAILABLE: 503,
};

const U64 = "^(0|[1-9][0-9]{0,19})$";
const meterParams = {
  type: "object",
  required: ["meterId"],
  properties: { meterId: { type: "string", pattern: "^[0-9a-f]{64}$" } },
} as const;
const usageBody = {
  type: "object",
  required: ["wh", "report_seq", "signature"],
  additionalProperties: false,
  properties: {
    wh: { type: "string", pattern: U64 },
    report_seq: { type: "string", pattern: U64 },
    signature: { type: "string", pattern: "^[0-9a-f]{128}$" },
  },
} as const;

function registerMeterRoutes(app: FastifyInstance, gateway: Gateway): void {
  app.post<{ Params: { meterId: string }; Body: UsageReport }>(
    "/v1/meters/:meterId/usage",
    { schema: { params: meterParams, body: usageBody } },
    async (request, reply) => {
      await gateway.acceptUsage(request.params.meterId, request.body);
      return reply.code(202).send({ status: "queued", report_seq: request.body.report_seq });
    },
  );

  app.get<{ Params: { meterId: string } }>(
    "/v1/meters/:meterId/command",
    { schema: { params: meterParams } },
    (request) => gateway.command(request.params.meterId),
  );

  app.get("/v1/gateway", () => ({ public_key: gateway.publicKey(), protocol: "v1" }));
}

export function buildServer(
  config: Config,
  options: { logger?: boolean; gateway?: Gateway } = {},
): FastifyInstance {
  const app = Fastify({
    logger: options.logger === false ? false : { level: config.LOG_LEVEL },
    // Integers arrive as strings; a JSON number may already have lost precision, so refuse it.
    ajv: { customOptions: { coerceTypes: false } },
  });

  app.get("/health", { schema: { response: healthResponse } }, () => ({
    status: "ok" as const,
    version: VERSION,
    network: config.STELLAR_NETWORK,
  }));

  if (options.gateway) registerMeterRoutes(app, options.gateway);

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(errorBody("NOT_FOUND", `No route for ${request.method} ${request.url}`)),
  );

  app.setErrorHandler((error: FastifyError | GatewayError | ProtocolError, request, reply) => {
    if (error instanceof GatewayError) {
      const body = errorBody(error.code, error.message);
      return reply
        .code(STATUS[error.code])
        .send(error.lastSeq ? { error: { ...body.error, last_seq: error.lastSeq } } : body);
    }
    if (error instanceof ProtocolError) {
      return reply.code(400).send(errorBody("INVALID_PARAMS", error.message));
    }
    if (error.validation) {
      return reply.code(400).send(errorBody("INVALID_PARAMS", error.message));
    }
    if (error.statusCode === 429) {
      return reply.code(429).send(errorBody("RATE_LIMITED", "Too many requests"));
    }
    // Never send internal details to the client; they go to the log only.
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send(errorBody("INTERNAL", "Internal error"));
  });

  return app;
}
