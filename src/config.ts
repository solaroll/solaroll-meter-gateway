import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";

/**
 * Service configuration, read once from the environment at start-up.
 * Variables are documented in docs/API.md ("Configuration") and .env.example.
 */
const ConfigSchema = z.object({
  // Mainnet is refused until the mainnet milestone (docs/PROJECT_PLAN.md).
  STELLAR_NETWORK: z.literal("testnet", { error: "must be testnet until the mainnet milestone" }),
  STELLAR_RPC_URL: z.url({ protocol: /^https$/, error: "must be an https URL" }),
  STELLAR_NETWORK_PASSPHRASE: z.string().min(1, "must not be empty"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  METER_CONTRACT_ID: z
    .string()
    .refine((id) => StrKey.isValidContract(id), "must be a contract id (C...)"),
  // Never echoed in an error message: the issue text says only what is wrong.
  GATEWAY_SECRET: z
    .string()
    .refine((secret) => StrKey.isValidEd25519SecretSeed(secret), "must be a Stellar secret seed (S...)"),
  DATA_DIR: z.string().min(1).default("./data"),
  OFF_GRACE_SECS: z.coerce.number().int().min(0).max(86_400).default(900),
  EVENT_POLL_SECS: z.coerce.number().int().min(1).max(3_600).default(5),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Thrown when the environment is invalid; lists every problem at once. */
export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return result.data;
}
