# Architecture: solaroll-meter-gateway

How this repo fits into Solaroll and how it is built inside. Update it in the same pull request as any change that adds a component, a dependency between repos, or a trust boundary.

## The project as a whole

```mermaid
flowchart LR
  Household -->|top_up| Meter[meter contract]
  Sim[Meter simulator / device] -->|signed usage| Gateway[meter-gateway]
  Gateway -->|report_usage| Meter
  Meter -->|credit change events| Gateway
  Gateway -->|on/off command| Sim
  Meter -->|revenue| Split[revenue contract]
  Split --> Operator
  Split --> Investors
  Web[operator-web] --> Meter
  Web --> Split
```

| Repo | What it is |
| --- | --- |
| [`solaroll-contracts`](https://github.com/solaroll/solaroll-contracts) | Soroban smart contracts (Rust) |
| [`solaroll-meter-gateway`](https://github.com/solaroll/solaroll-meter-gateway) | Meter protocol, gateway and simulator (TypeScript) |
| [`solaroll-operator-web`](https://github.com/solaroll/solaroll-operator-web) | Operator dashboard and household top-up page (Next.js) |

This repo: **solaroll-meter-gateway** (TypeScript service and meter simulator).

## Inside this repo

| Component | Path | Responsibility |
| --- | --- | --- |
| Config | `src/config.ts` | Reads and validates the environment once at start-up |
| HTTP server | `src/server.ts` | `/health`, the meter routes in `docs/API.md`, one error format |
| Protocol | `src/protocol.ts` | Encodes and checks the messages in `docs/METER_PROTOCOL.md`: the usage message the device signs (the same 48 bytes the `meter` contract verifies) and the signed on/off command |
| Report queue (M2) | `src/queue.ts` | Keeps accepted usage reports in order per meter, on disk, and resubmits after an RPC failure |
| Chain client (M2) | `src/chain.ts` | The only module that talks to Stellar RPC: submits `report_usage`, reads `power_off` and `topped_up` events |
| Commands (M2) | `src/commands.ts` | Turns events into on/off commands, with the off grace period |
| Simulator (M2) | `src/simulator/` | A household meter with its own device key and load curve (`npm run simulate`) |

## Data flow

1. A meter (or the simulator) measures energy, signs `meter_id || wh || report_seq` with its device key, and posts the report (`POST /v1/meters/:meterId/usage`).
2. The gateway checks the signature and sequence before queueing, so bad reports never reach the chain.
3. The queue submits `meter.report_usage` in sequence order, one meter at a time.
4. The gateway watches `power_off` and `topped_up` events. After `power_off` and the grace period it issues a signed "off" command; after `topped_up` it issues "on" at once.
5. The meter polls `GET /v1/meters/:meterId/command`, checks the gateway's signature and switches its relay.

## Trust boundaries

| Boundary | What crosses it | How it is checked |
| --- | --- | --- |
| Meter to gateway | usage report | device signature checked here and again on chain; the gateway holds no device keys |
| Gateway to `meter` contract | `report_usage` | the gateway's Stellar account authorizes the call; the contract re-checks signature and sequence |
| Gateway to meter | on/off command | signed with the gateway's key; the meter accepts only increasing command sequence numbers |
| Gateway to RPC | reads and submissions | testnet only; failures leave reports queued |

## State

| Where | What is stored | Who can change it |
| --- | --- | --- |
| Report queue (disk, M2) | accepted, not yet confirmed usage reports per meter | the gateway; removed only after the chain confirms |
| Command state (disk, M2) | latest command and its sequence per meter | the gateway |

The chain is the source of truth for credit; the gateway keeps nothing that cannot be rebuilt from events except reports still waiting to be submitted.

## External dependencies

| Dependency | Used for | What happens if it is down |
| --- | --- | --- |
| Stellar RPC (testnet) | submitting reports, reading events | reports stay queued and are resubmitted in order; no new commands until events can be read, so meters keep their last state |

## Deployment

A container image (`Dockerfile`) running as a non-root user. Testnet only until the mainnet milestone.
