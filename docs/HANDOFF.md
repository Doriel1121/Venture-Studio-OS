# Venture Studio OS: handoff and status

**Last updated:** 2026-09-27 · **Status:** Phases 1–6 complete. Agents: 7 + critic (DevOps added). Real-world actions default to `ACTIONS_MODE=mock`; GitHub + Docker sandbox (checks and Playwright E2E) are live-capable; other integrations are mock-backed until their phase. **The owner's `.env` uses `LLM_MODE=live` — launching missions costs money.**

This file is for any AI coding assistant or developer picking the project up. Read it first, then
[`PLAN.md`](PLAN.md) (architecture decisions) and [`AGENTS.md`](AGENTS.md) (how the agent system works).
The original product vision is in [`../instrucrtions.md`](../instrucrtions.md). The misspelled filename is intentional; keep it.

---

## 1. What this is

A "CEO operating system" for an autonomous venture studio. A human CEO manages a team of AI agents that
research, specify, design, architect, code and market SaaS products. The agents pause at approval gates for
the CEO, learn from feedback, and stay inside a budget.

- **First managed product:** **OptiFlow AI**, an existing app at https://github.com/Doriel1121/optiflow
  (A/B testing platform with an automated PR for the winning variant). Its real capabilities and known gaps are recorded in
  `packages/db/src/fixtures/optiflow.ts` and fed to every agent.
- **Owner's standing requirements:**
  - Production-grade quality, not an MVP.
  - A rich, distinctive dark UI.
  - Multilingual: en / he (RTL) / es.
  - Responsive down to mobile.
  - Work proceeds phase by phase, with a check-in between phases.

---

## 2. Architecture at a glance

```
Browser ── Next.js dashboard (apps/dashboard, :3100)
              │  server components + server actions (API key stays server-side)
              │  /api/stream  ── SSE proxy ──┐
              ▼                              │
           Fastify API (apps/orchestrator, :4100) ◄── Redis pub/sub (live events)
              │                 │
              │ enqueue         ▼
              ▼            BullMQ worker ── LangGraph workflow (generic stage machine)
           PostgreSQL 17 + pgvector              │
           (Drizzle schema, langgraph schema     ├─ ModelGateway → Anthropic / OpenAI / xAI / Mock
            for checkpoints)                     ├─ MemoryService (RAG, pgvector)
                                                 └─ BudgetService (ledger, caps)
```

| Layer | Tech |
|---|---|
| Monorepo | pnpm 11 workspaces + Turborepo; Node 22; TypeScript (strict, `noUncheckedIndexedAccess`) |
| DB | PostgreSQL 17 + pgvector (Docker), Drizzle ORM 0.45, migrations in `packages/db/migrations` |
| Queue / realtime | Redis 7, BullMQ 6, Redis pub/sub → SSE |
| Orchestration | LangGraph JS 1.4 + PostgresSaver checkpointer (schema `langgraph`) |
| LLM SDKs | `@anthropic-ai/sdk` (Claude, structured outputs, prompt caching, server web search), `openai` (OpenAI and xAI via base URL) |
| Validation | zod 4 everywhere (env, API bodies, agent outputs) |
| Dashboard | Next.js 16 (App Router, Turbopack), React 19, Tailwind 4, `motion`, `lucide-react`, `react-markdown` |
| Tests | Vitest 5 (unit + integration against a real `vsos_test` database) |

### Repository map

```
apps/orchestrator/src
  config.ts              zod-validated env (LLM_MODE, keys, model overrides, caps)
  container.ts           composition root; tests override queue/checkpointer/log
  index.ts               entrypoint (PROCESS_ROLE = all | api | worker)
  api/server.ts          REST API; api/insights.ts dashboard aggregates; api/event-hub.ts SSE fan-out
  graph/build-graph.ts   THE workflow: prepare → act → review → request_approval → await_approval → learn → advance → finalize
  graph/engine.ts        start / resume / retry, per-run advisory lock, budget pause
  graph/state.ts         small graph state (ids only; outputs live in Postgres)
  agents/                one folder per agent: schema.ts, prompt.ts, validate.ts, render.ts, mock.ts, index.ts
    types.ts             AgentDefinition contract          contracts.ts  consumer-driven contracts + FIXTURE_IDS
    common.ts            STUDIO_OPERATING_PRINCIPLES, shared schemas and helpers
    critic.ts            critic schema/prompt; pass/fail computed in code (scoreReview)
    executor.ts          act (+ web research) and review (validation first, then critic)
    context.ts           product snapshot, upstream artifacts, prompt rendering (fixed XML-ish sections)
    registry.ts          AGENTS map + PIPELINES (build, growth)
  llm/                   gateway (budget guard, zod validation + self-repair, usage/cost recording), providers, pricing, model-registry, embeddings
  actions/               ActionGateway (guardrails), policy (autonomy + earned trust), vault, connections, kill switch, trail
  integrations/          github.ts (live), sandbox.ts (Docker, live), catalog/* (Vercel, Stripe, Sentry, PostHog, Resend, Figma, Remotion; mock until their phase)
  memory/memory-service.ts  recall (outcome-weighted), remember (near-duplicate merge), reinforce, backfill
  services/              budget (ledger), events (Postgres + Redis), run-service (create/cancel/retry/decide), workflow-store (idempotent writes)
  queue/queue.ts         BullMQ queue/worker, transient-error retry, InlineWorkflowQueue for tests
apps/orchestrator/scripts/check-agents.ts   offline self-check of every agent
apps/orchestrator/test/                     unit + integration tests

apps/dashboard/src
  app/                   pages: / (Command Center), ventures, ventures/[id], runs, runs/[id], artifacts/[id], approvals, agents, memory, settings
  app/actions.ts         server actions (launchRun, decideApproval, cancelRun, retryRun, createVenture, updateVenture, recordMetrics, teachMemory, setLocale, setAccent)
  app/api/stream         SSE proxy to the orchestrator
  lib/api.ts             server-only typed client (safe() → null when orchestrator down; 400/404 on GET → notFound())
  lib/types.ts           DTOs     lib/agents.ts  agent colors/icons
  i18n/                  typed i18n: messages/<namespace>.ts via defineMessages({ en, he, es })
  components/ui          design-system primitives   components/charts  SVG charts   components/live  SSE provider, Agent Orbit, activity feed
  components/<feature>   command, ventures, runs, artifacts, approvals, agents, memory, settings, shell

packages/db              Drizzle schema, migrate, seed, OptiFlow fixture
packages/shared          domain enums + ProductProfile zod schema (single source of truth for DB enums)
docs/                    PLAN.md, AGENTS.md, HANDOFF.md (this file)
```

---

## 3. How to run

Prerequisites: Node ≥ 22, pnpm 11, Docker Desktop.

```sh
pnpm install
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
pnpm infra:up                 # Postgres 17 + pgvector, Redis 7
pnpm db:migrate               # builds @vsos/shared, applies migrations
pnpm db:seed                  # OptiFlow AI + starter memories (idempotent)
pnpm dev                      # dashboard :3100 + orchestrator :4100
```

- Dashboard: http://localhost:3100 · API health: http://localhost:4100/health
- **Ports 3000/4000 are taken on the owner's machine**, so this project uses **3100/4100**. Don't change them back.
- `LLM_MODE=mock` (default) runs everything offline with realistic fixture outputs and zero cost.
- **Live mode:** set `LLM_MODE=live` plus `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`. The app fails fast if a role's provider key is missing. Override a role with `MODEL_<ROLE>=provider:model[:effort]`.

### Verify before you hand anything back

```sh
pnpm build                                        # all 4 packages; dashboard lists 11 routes
pnpm --filter @vsos/orchestrator test             # 24 tests (needs infra up; creates vsos_test)
pnpm --filter @vsos/orchestrator check:agents     # all 6 agents ✓
cd apps/dashboard && npx tsc --noEmit             # dashboard typecheck
```

Last verified state: all green (build, 24/24 tests, 6/6 agent checks, dashboard typecheck).

---

## 4. Status by phase

| Phase | Status | Summary |
|---|---|---|
| 1 Foundation | ✅ | Monorepo, Docker infra, env, health checks |
| 2 Database | ✅ | 10 tables, pgvector HNSW, unified `memories` table (scopes `studio` / `product`), seed |
| 3 Orchestration | ✅ | 6 production agents + critic, LangGraph workflow, approvals, memory learning loop, budgets, queue, API, tests |
| 4 Dashboard | ✅ | "Observatory" design, en/he/es with RTL, all pages, live updates, command palette |
| 6 DevOps + QA | ✅ | DevOps & QA agent, Playwright E2E in the sandbox with recorded videos (assets), QA feedback loop (failing checks → Dev fix → CEO re-approval), release workflow, recordings in the dashboard |
| 7c Live Vercel + Figma, live-mode honesty | ✅ | `catalog/vercel-live.ts` (project create/link, exact-commit previews, promote/rollback with production checks, readiness card), `catalog/figma-live.ts` (styles / variables read, Enterprise push, CDO reads the venture's file via `settings.figma`). In `ACTIONS_MODE=live` the gateway refuses tools that cannot really run instead of simulating. Zero per-venture cloud setup: `catalog/neon.ts` gives each PR preview its own Neon database branch (`DATABASE_URL` scoped to the git branch), preview-profile test values are synced to Vercel, the build command runs migrations, and `repo/cloud-cleanup.ts` deletes a closed PR's branch and variables. |
| 7b Repository setup + local previews | ✅ | Repository card (Pipeline / Preview tabs): connect with a permission checklist (`repo/github-access.ts`), "Create on GitHub" pre-filled, studio creation via `github.create_repository` (CEO-only, live mode, probe-gated), first commit via `github.initialize_repository` (`repo/repo-service.ts`). Preview tab: detection (`preview/detect.ts`), profile (`preview/profile.ts`, products.settings.preview), hardened Docker runtime on 127.0.0.1 with throwaway Postgres (`preview/service.ts`, table `previews`), feedback → incidents / CPO-CDO memory (`api/workspace-api.ts`). |
| 7 Auto-healing + self-healing | ✅ | Product incidents → heal dispatcher (off/ask/auto, severity threshold, daily cap, cost cap, circuit breaker) → **Incident Responder** (`agents/sre`, role `sre`, `MODEL_SRE`, on-demand) → CEO-approved fix → reproduction test must fail alone → test + fix + checks must pass → draft PR → merge resolves, recurrence = regressed. Studio self-healing: deterministic failure diagnosis on runs (`workflow_runs.failure`), automatic delayed retries for temporary failures (`RunRecovery`), Gemini retries + model fallback, model health checks with verified one-click switches (Settings → Model health). See GUARDRAILS.md. |
| 7d Reliable generation | ✅ | Large artifacts are **written in parts** (`agents/sectioned.ts`): fields grouped in schema order into ~12k-token parts sized from the agent's reference example, each part a validated call that sees the parts already written (ids stay unique and consistent), capped at ~2× its expected size, resumed at the failed part on retry, then assembled and checked as a whole. Small artifacts stay one call. Streaming for Cohere / Ollama (no 5-minute header timeout), repetition-loop cut-off (`llm/repetition.ts`), one compact retry after a cut-off answer, Cohere reasoning budget by effort, provider-rejected schema limits stated in field descriptions, `normalize` hooks for derived facts (CDO contrast ratios, CTO component/API id clashes), interrupted runs resumed automatically (`RunRecovery.reconcileInterrupted`), local Ollama fallback (`MODEL_FALLBACK`) only for quota / rate limits on requests that fit its context. **Targeted revision** (`AgentExecutor.revise`): a reviewed draft is corrected, not rewritten — the model returns only the top-level fields it changes (`revisedFields` is required: Cohere's strict mode rejects objects without a required property, `test/unit/schema-compat.test.ts` guards every full / part / revision schema). Cohere reasoning budget 1k-4k (measured: 8k thinks to the limit and returns nothing). More `normalize` hooks: RICE scores (Researcher, CPO), CMO budget totals, Dev duplicate paths / `npx` commands. Builds refuse an empty repository at launch (`repo_empty`); the sandbox tolerates one. |
| 7f Code reaches the repository | ✅ | **Stacked change sets** (`agents/dev/stack.ts`): a mission's work items build on each other — the sandbox applies the earlier items (or starts from the stacked branch), each pull request branches off the previous one (or the venture's open stack tip for a follow-up mission) and carries earlier items whose PR never opened; the Dev prompt shows earlier work items' code (`<earlier_work_items>`), and the Dev validator accepts references to it. **Code delivery** (`repo/deliver.ts`, `/runs/:id/delivery`, mission page panel): lists each work item's pull request and opens the missing ones, in order and stacked, on one CEO confirmation. **Build plan** (`services/work-queue.ts`, `/products/:id/build-plan`): builds default to every planned work item (was 3), a Dev-only mission continues with the remaining ones, the mission page shows "N of M built" with "Build the remaining". Connecting an empty repository gives it its first commit; launch / repository card show the one-click fix. Environment files are never committed. Revisions: the draft is re-checked with today's rules first (stale complaints dropped, clean drafts skip the model), the studio enforces Cohere's reasoning budget (stop past max(3×budget, 15k tokens) with no answer), a correction the model cannot finish falls back to a fresh draft, and correction prompts list the ids that exist. Interrupted runs resume after 10 s. Opt-in prompt dumps for failed calls: `VSOS_DUMP_PROMPTS=1` → `apps/orchestrator/.debug/prompts/` (git-ignored). |
| 7g Agents finish their work | ✅ | **Model allocation:** frontier model (`gemini-3.1-pro-preview:high`) for `MODEL_CDO`, `MODEL_CTO`, `MODEL_DEV`, `MODEL_CRITIC`; cheap models elsewhere (`.env`). **Severity:** `validate()` returns `ValidationFinding[]`; only plain strings block, quality heuristics are `warning(...)` and reach the critic as `<automated_warnings>` (`agents/common.ts` `splitFindings`). **Derive, don't ask:** every agent's `normalize()` computes derivable facts and drops dangling references (`knownOnly` / `knownOrAsIs`, `labelEvidence`); `check:agents` asserts normalize is idempotent and the mock has no findings at all. **Bounded retries:** `MAX_TOTAL_ATTEMPTS_PER_TASK = 6` across rounds, a CEO rejection buys one attempt, escalations show the round's best draft (`graph/build-graph.ts`). **Telemetry:** `GET /agents/failures` + Agents page panel (`services/review-stats.ts`). **CI:** `.github/workflows/ci.yml` (build, typecheck, check:agents, unit + integration tests on pgvector + Redis). |
| 7e Run visibility | ✅ | Live status line on the mission page (`components/runs/run-live-status.tsx`): ephemeral `run.pulse` events (`EventBus.pulse`, never stored) with the agent, the step (draft / part n of m / correcting k issues / Critic reviewing), tokens streamed, time on the step and last sign of life; paused / retrying (countdown) / stopped states. Short mission title + collapsible brief, stage cards with a readable minimum width, "Not scored" for drafts that never reached the Critic, escalations whose review failed can only be sent back (accept is refused), Settings → Display size (CSS zoom, `--z`; auto = 90% on laptops). |
| 6b Repo revisions | ✅ | Pushes/PR updates (webhook, `RepoWatcher` poll every `REPO_WATCH_INTERVAL_SEC`, venture page open) → deterministic classification → stale approvals flagged → per-venture auto-analysis policy (`off` / `ask` default / `auto` with daily cap + per-review cost cap) → one coalesced review run that starts with the **Product Analyst** (`agents/analyst/`, role `analyst`, `MODEL_ANALYST`, on-demand only: excluded from default missions; reads the compare diff, updates the profile's capabilities/gaps on CEO approval via `AgentDefinition.profilePatch` + change log) and continues with CPO / CTO + Dev (missing upstream stages added). Code: `apps/orchestrator/src/repo/`. Docs: INTEGRATIONS.md → "Repository changes → new analysis" |
| 5 Action layer | ✅ | ActionGateway (10 guardrail checks), configurable autonomy with earned trust, kill switch, encrypted credential vault, audit trail / change log / incidents, GitHub draft PRs (live), Docker sandbox (live), mock-backed catalog for 7 future integrations, HMAC webhooks, Guardrails / Integrations / Audit trail pages. **Read [GUARDRAILS.md](GUARDRAILS.md) before touching anything under `actions/` or `integrations/`.** |

### What works (verified)
- **Full build run in mock mode, over HTTP with the real BullMQ worker and Postgres checkpointer:**
  - Researcher → CPO → CDO → CTO → Dev (one task per work item) runs end to end.
  - It pauses at every gate and resumes on approval.
  - A rejection sends the work back to the same agent with the CEO note in its prompt.
  - Repeated critic failures escalate to the CEO.
  - Cancel works.
  - A budget or cost-cap stop creates a budget approval; approving it tops up and resumes from the checkpoint.
- **Learning loop:**
  - Critic lessons are saved as studio memory.
  - Rejected-draft reasons are saved as product "mistakes".
  - CEO notes are saved as product insights.
  - Insights from each artifact are saved as product memory.
  - Memories that were in context gain or lose weight based on the outcome.
- **Dashboard:** every page renders with real data at 1440px (en/he) and 390px, and has designed empty, error and 404 states.

### Built but not yet seen with real data
- **Live LLM calls:** no API keys were used. The providers compile and follow SDK docs but have never hit the real APIs.
- **Metric charts and deltas:** OptiFlow has one metrics snapshot. Use "Record metrics" a few times to see them.
- **Spend charts:** mock mode costs $0.
- **Escalation banner in the approval inbox:** mock mode never triggers escalation unless the critic is overridden, as in the tests.
- **Semantic memory search:** returns nothing in mock mode, because hashing embeddings of short queries score below the 0.2 threshold.
- **Edit venture and Teach memory dialogs:** type-checked and the API was verified, but not submitted through the UI.

### Current dev data
The dev DB contains test missions, decisions and memories created during QA. Two approvals were still pending
(a PRD and a $274 CMO growth budget). To reset:
`docker compose down -v && pnpm infra:up && pnpm db:migrate && pnpm db:seed`.

### Git
Committed on the owner's GitHub account; commit Phase 5 work before starting Phase 6.

---

## 5. What needs to be done next (prioritized)

### Phase 5 follow-ups (small)
- Put a GitHub token in `.env` (`GITHUB_TOKEN`) or on the Integrations page, click **Test connection**, then run one
  build mission with `ACTIONS_MODE=mock` and review the simulated PR in the Audit trail before switching to `live`.
- Generate `VAULT_KEY` (`pnpm --filter @vsos/orchestrator vault:keygen`) so credentials can be stored per venture.
- Optional: configure the GitHub webhook (`GITHUB_WEBHOOK_SECRET`) so merged PRs count toward earned trust.

### Next phases (see PLAN.md): 8 Business agents (CFO, CLO, PostHog) → 9 Media + retention. (Phase 7 auto-healing is done; Sentry needs its webhook secret and a DSN in the product to feed it.)
Every new integration: implement `execute` on its catalog tools (`apps/orchestrator/src/integrations/catalog/*`),
keep guards/preflight/assessRisk strict, add a fake-HTTP integration test like `test/integration/actions.test.ts`.

### P0: before real use
1. **Live-provider smoke test, one call per agent.**
   - Run each agent once with real keys: a run with `stages: ["researcher"]`, then `["cpo"]`, and so on.
   - Risk: the agent schemas are large, and providers may reject structured-output schemas that exceed their complexity limits.
   - If one is rejected, simplify that agent's `schema.ts`, or fall back to prompt-embedded JSON schema plus zod validation. The gateway already validates and self-repairs.
2. **Check model IDs and prices.**
   - Claude defaults are current (`claude-sonnet-5`).
   - The `gpt-5` / `grok-4` defaults and their prices in `llm/pricing.ts` come from training knowledge. Confirm them on the provider pricing pages, or override with `MODEL_*` and `MODEL_PRICING_JSON`.
3. **Embedding cost tracking.** OpenAI embedding calls (`llm/embeddings.ts`) are not recorded in `llm_usage` or the ledger yet.
4. **Dashboard auth.** Set `ORCHESTRATOR_API_KEY` (the orchestrator enforces `x-api-key`; the dashboard forwards it server-side) and add a login to the dashboard itself. Today anyone who can reach :3100 is the CEO.
5. ~~Commit to git and add CI~~ — CI is in `.github/workflows/ci.yml`.

### P1: make the agents act on the real OptiFlow repo
6. **Apply Dev change sets and open PRs.**
   - The Dev agent outputs complete file sets plus a PR description (`agents/dev/schema.ts`), stored as a `code_change` artifact.
   - Build an integration that clones the product repo into a sandbox, applies the files on branch `feat/<work-item-id>`, runs the listed commands, and opens a **draft** PR with the GitHub API. Use a GitHub App, not a PAT.
   - Re-run the secret and path checks at apply time. Never auto-merge: merging stays a CEO decision.
7. **Repo context for CTO and Dev.** Give them read access to the actual code, e.g. a file tree plus relevant files as context or tools, so changes fit the existing Next.js 15 / Prisma codebase.
8. **Priority work items for OptiFlow**, from its known gaps:
   - API auth and multi-tenancy
   - the RCE risk from `shell: true` validation commands
   - edge variant assignment
   - SRM checks and sequential testing
   - an event-ingestion queue
   - CI

   Launch these as build missions from the dashboard.

### P2: growth and operations
9. **Scheduled growth runs:** run the CMO `growth` pipeline on a cron, and ingest real metrics (Stripe, analytics) into `product_metrics` instead of manual entry.
10. **Execute approved CMO budgets:** record spend in the ledger by category (content / distribution). An approved budget is recorded but not yet spent anywhere.
11. **Observability:** OpenTelemetry traces per run/node, alerts on failed runs and budget exhaustion.
12. **Deployment:** Dockerfiles for dashboard and orchestrator, managed Postgres with pgvector, managed Redis, and running the migrations before starting the app.

### P3: product polish (optional)
- **Light theme:** tokens are ready. Add a `[data-theme="light"]` block in `globals.css`.
- **More languages:** add a locale in `i18n/config.ts`; the types then require every namespace to add it.
- **Activity history:** let the shared `ActivityFeed` accept `initialEvents`, so venture pages show older activity. The runs page already merges its own history.
- **Critic model:** expose it in `/agents` (currently shown as configured by `MODEL_CRITIC`).

---

## 6. Conventions and rules (keep these)

**Agents (`apps/orchestrator/src/agents/<role>/`)**
- Implement every field of `AgentDefinition` (`agents/types.ts`).
- Schemas: prefer `.nullable()` over `.optional()`. Avoid unions, records, `.default()` and transforms in output schemas, because of structured-output limits.
- Downstream agents read upstream output only through `agents/contracts.ts` (`readUpstream`). Never import another agent's schema.
- `validate()` must be deterministic and must return `[]` for the agent's own mock. Cited URLs must be a subset of `ctx.research.sources`.
- Before adding a check, ask whether code can compute the value: if yes, put it in `normalize()` instead. Block (plain string) only on what makes the artifact wrong or unusable downstream (dangling required ids, broken math, hallucinated URLs, secrets); quality heuristics are `warning(...)`.
- The mock uses `FIXTURE_IDS` so the offline chain stays consistent.
- Run `check:agents` after any agent change.
- To add an agent: create the folder, register it in `agents/registry.ts` (and a pipeline), add the role to `AGENT_ROLES` in `packages/shared`, generate and apply a migration (the Postgres enum changes), then add its color and icon in `apps/dashboard/src/lib/agents.ts` and names in `i18n/messages/common.ts`.

**Graph**
- Nodes must be idempotent, because they re-run on resume or crash.
- Never put side effects before `interrupt()` in `await_approval`.
- Keep large data out of graph state; store ids.

**Money**
- USD `numeric` with 6 decimals for the ledger and usage; business metrics (MRR, CAC, LTV) in integer cents.
- Every model call must go through `ModelGateway`: budget guard plus cost recording.

**Memory**
- One table. `scope='studio'` means the agents improving themselves across ventures (`product_id` null). `scope='product'` means one venture's knowledge. A CHECK constraint enforces this.
- Recall only compares vectors from the same `embedding_model`.

**DB changes**
- Edit `packages/db/src/schema.ts`, then run `pnpm db:generate` and `pnpm db:migrate`.
- The migrations `0000` and `0001` are committed history. Don't rewrite them.

**Dashboard**
- Every visible string goes through `t()`. Messages live in `i18n/messages/<ns>.ts`, and TypeScript forces he/es to match en's keys.
- Use logical CSS only (`ms-/me-/ps-/pe-/start-/end-`) and add `rtl:-scale-x-100` on directional icons. Charts, code and IDs use `dir="ltr"`.
- Use design tokens and the primitives in `components/ui` (`Panel`, `Button`, `StatusPill`, `AgentAvatar`, `Dialog`, `Tabs` and others). Component classes live in `@layer components`.
- Data viz rules:
  - an agent keeps its fixed color everywhere; the palette was validated for color-blind safety on the dark surface
  - 2px lines
  - legends for ≥ 2 series
  - status always shown as icon + label
  - text never in a series color
  - never fabricate data; show a designed empty state instead
- Pages are server components using `api.*` + `safe()`. Interactivity lives in client components; mutations use server actions.

---

## 7. Gotchas (these cost time before)

- **Windows:**
  - Git Bash here has **no coreutils** (`cat`, `ls`, `mkdir` fail). Use PowerShell.
  - PowerShell 5.1: `Invoke-RestMethod` returns a JSON array as a single object. Unroll with `$x | ForEach-Object { $_ }` before filtering.
  - `Set-Content -Encoding utf8` writes a BOM; use `[IO.File]::WriteAllText` with UTF-8 without BOM.
- **pnpm 11** blocks dependency build scripts. Allow them in `pnpm-workspace.yaml` → `allowBuilds` (esbuild and msgpackr-extract are already allowed).
- **TypeScript 7** is installed. It works for Next 16 and tsc; if a tool breaks, pin TypeScript 6.
- **zod 4:** `.default()` inside `.partial()` still applies, which reset product fields on PATCH. It's fixed in `api/server.ts`, where only the profile keys actually sent get merged. Watch for this pattern elsewhere.
- **Next 16:**
  - `params` and `searchParams` are Promises.
  - Don't run `next build` while `next dev` is running; they share `.next`.
  - The dashboard loads the root `.env` through `@next/env` in `next.config.ts`.
- **Headless screenshots:** `msedge --screenshot` hangs because the SSE stream never lets the page go idle. Use Playwright with the installed Edge (`executablePath`), wait about 2.5 s after `domcontentloaded`, and screenshot.
- **Stale processes:** old orchestrator processes (`node … dist/index.js`) can linger and hold port 4100. Kill them before restarting.
- **Rebuild after API changes:** the orchestrator runs from `dist` with `pnpm start`. Rebuild (`pnpm --filter @vsos/orchestrator build`) or use `pnpm dev`.

---

## 8. Key API endpoints (orchestrator :4100)

`GET /health` · `GET /overview` · `GET /agents` · `GET /agents/stats` ·
`GET|POST /products` · `GET|PATCH /products/:id` · `GET|POST /products/:id/metrics` · `GET /products/:id/spend` · `GET /products/:id/usage` ·
`POST /products/:id/runs` (body: `graph`, `goal`, `stages?`, `instructions?`, `requireApprovals?`, `maxAttemptsPerStage?`, `maxDevWorkItems?`, `costLimitUsd?`) ·
`GET /runs` · `GET /runs/:id` · `POST /runs/:id/cancel` · `POST /runs/:id/retry` ·
`GET /approvals` · `GET /approvals/:id` · `POST /approvals/:id/decision` (body: `decision`, `note?`, `amountUsd?`) ·
`GET /artifacts` · `GET /artifacts/:id` · `GET|POST /memories` · `GET /events` · `GET /events/stream` (SSE)

Phase 5 (governance): `GET /integrations` · `PUT|DELETE /integrations/:id/connection` · `POST /integrations/:id/test` ·
`GET /autonomy` · `PUT /autonomy/policies` · `DELETE /autonomy/policies/:id` · `GET|POST /kill-switch` ·
`GET /actions` · `GET /actions/:id` · `POST /actions/:id/outcome` · `GET /changes` · `GET|POST /incidents` · `PATCH /incidents/:id` ·
`POST /webhooks/github` · `POST /webhooks/sentry/:productId` (HMAC-signed; bypass the API key)
