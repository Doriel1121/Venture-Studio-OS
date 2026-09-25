# Venture Studio OS

An OS for building and running several SaaS products with a team of AI agents. You manage the agents as "CEO"
from a central dashboard. The first product it manages is **OptiFlow AI**.

- **Start here (status, how to continue, next steps):** [`docs/HANDOFF.md`](docs/HANDOFF.md)
- Vision: [`instrucrtions.md`](instrucrtions.md)
- Architecture decisions and phased plan: [`docs/PLAN.md`](docs/PLAN.md)

## Prerequisites
Node 22+, pnpm 11+, Docker Desktop.

## Run locally
```sh
pnpm install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
pnpm infra:up               # Postgres 17 + pgvector, Redis 7
pnpm db:migrate             # apply schema migrations
pnpm db:seed                # seed OptiFlow AI + starter memories (idempotent)
pnpm dev                    # dashboard + orchestrator
```

Schema changes: edit `packages/db/src/schema.ts`, then `pnpm db:generate` and `pnpm db:migrate`.
Browse data with `pnpm db:studio`.

## Dashboard
Open http://localhost:3100. Press `Ctrl/⌘ K` (or `/`) for the command palette. Language and accent live in Settings.
In the Approval inbox: `J`/`K` move, `A` approves, `R` writes guidance and rejects, `E` expands the document.

## Agents & tests
- Architecture of the agent system: [`docs/AGENTS.md`](docs/AGENTS.md)
- `pnpm --filter @vsos/orchestrator check:agents` — offline self-check of every agent (schema, contracts, validation, rendering)
- `pnpm --filter @vsos/orchestrator test` — unit + end-to-end workflow tests (needs `pnpm infra:up`; uses a `vsos_test` database)
- `LLM_MODE=mock` (default) runs everything offline with realistic fixtures. Set `LLM_MODE=live` plus API keys for real work.

| Service | URL |
|---|---|
| CEO dashboard | http://localhost:3100 |
| Orchestrator API | http://localhost:4100 (`/health`) |
| PostgreSQL | localhost:5432 (vsos / vsos) |
| Redis | localhost:6379 |

## Layout
```
apps/dashboard      Next.js + Tailwind CEO dashboard
apps/orchestrator   Fastify API, later LangGraph agents + BullMQ worker
packages/db         Drizzle schema, migrations, seed
packages/shared     domain enums and types shared by all apps
docker/             Postgres init (enables pgvector)
```
