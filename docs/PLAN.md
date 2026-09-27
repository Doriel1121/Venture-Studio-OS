# Venture Studio OS — Implementation Plan

Source vision: [`instrucrtions.md`](../instrucrtions.md). This document records the reviewed architecture,
the changes made to the draft, and the phased build plan. Each phase ends with a CEO confirmation gate.

## 1. Architecture review — changes to the draft

### Stack
| Area | Draft | Decision | Why |
|---|---|---|---|
| Monorepo | Turborepo | Turborepo + **pnpm workspaces** | Fast, strict dependency isolation. |
| ORM | Prisma / Drizzle | **Drizzle** | First-class `vector` column + HNSW index support; SQL-close; no binary engine. |
| DB schema location | unspecified | `packages/db` shared package | Dashboard and orchestrator share one typed schema. |
| API | unspecified | **Fastify** in `apps/orchestrator` | Lightweight, typed, SSE-friendly. |
| Live agent status | unspecified | Redis pub/sub → **SSE** to dashboard | Simple, no websocket infra. |
| Background work | unspecified | **BullMQ** on Redis | Graph runs are long; never run them inside an HTTP request. |
| Graph persistence | unspecified | LangGraph **PostgresSaver** checkpointer | Required for human-in-the-loop: a run paused on approval must survive restarts and resume by `thread_id`. |

### LLM allocation
The draft names models that are now outdated (Claude 3.5 Sonnet, GPT-4o). Model choice becomes **config, not code**:
a `ModelRegistry` maps each agent role → `{provider, model}` read from env/DB, so models can be swapped per role
without redeploying.

Defaults (all overridable with `MODEL_<ROLE>=provider:model[:effort]`):
- CTO, Dev, Critic → Anthropic `claude-sonnet-5` (Dev at `xhigh` effort); live web research also runs on Claude
- CPO, CDO → OpenAI `gpt-5`
- Researcher, CMO → xAI `grok-4`
- Embeddings → one fixed embedding model for all memory (dimension is baked into the schema; changing it = re-embed)

A **mock provider** is included so the whole system runs end-to-end with zero API keys (dev + tests).

### Database — improvements
1. **Merge `GlobalMemory` and `ProductMemory` into one `memories` table** with `scope` and a nullable `product_id`:
   - `studio`: the OS and its agents learning about their own work, across every venture
     (e.g. "CPO's PRDs get rejected when they lack success metrics"). `product_id` is null.
   - `product`: insights about one product and its users (e.g. "OptiFlow users prefer X"). `product_id` required.
   - `agent_role` is optional: set = that agent's own lessons, null = shared with every agent.
   A CHECK constraint enforces the scope/product rule. One HNSW index, one retrieval query
   (`WHERE scope='studio' OR product_id=$1`), no duplicated code.
2. **Outcome-weighted memory**: add `kind` (`lesson|mistake|strategy|fact`), `outcome_score`, `usage_count`,
   `source_task_id`. Retrieval ranks by similarity × outcome, so the system learns from what actually worked.
3. **Separate `approvals` from `agent_tasks`**: a task can need several approvals (design, budget); an approval
   holds the payload shown to the CEO, the decision, and the feedback that is fed back into the graph on resume.
4. **`workflow_runs`**: one row per LangGraph thread (`thread_id`, status, current node) so the dashboard can list runs.
5. **`artifacts`**: versioned outputs (research report, PRD, design spec, architecture, PR link).
6. **`llm_usage` + `budget_ledger`**: every LLM call records tokens and cost against a product → real budget
   consumption, and a hard budget stop before a product overspends.
7. **`product_metrics`**: time-series snapshots (MRR, CAC, LTV, signups) instead of a single `mrr` column.
8. **`agent_events`**: append-only activity log powering the Agent Status Center.

### Flow — improvements
- Linear chain `Researcher → CPO → CDO → CTO → Dev`, but **each agent is wrapped in an Act → Critic loop**
  with a max-iteration cap (default 3) so a bad critic can't loop forever; on cap, escalate to the CEO.
- **Approval gates** (LangGraph `interrupt()`) after PRD (CPO), design (CDO) and architecture (CTO), plus any
  budget request. Rejection with feedback routes back to the same agent, not the start.
- **RAG in / RAG out**: a `recall` step before each agent, a `learn` step after the critic/approval that writes
  lessons (including critic rejections — these are the "past mistakes").
- CMO runs as a **separate graph** (growth loop), not at the end of the build chain — it's continuous, not one-shot.
- Dev agent opens PRs on a **sandboxed branch only**; merging stays a human approval.

## 2. Repository layout
```
apps/
  dashboard/       Next.js (App Router) + Tailwind — CEO dashboard
  orchestrator/    Fastify API + BullMQ worker + LangGraph graphs
packages/
  db/              Drizzle schema, migrations, seed           (Phase 2)
  shared/          Shared types (roles, statuses, API DTOs)   (Phase 2)
docker/            Postgres init scripts
docs/              This plan
```

## 3. Phases
Each phase ends with a stop for CEO confirmation.

### Phase 1 — Foundation ✅
- pnpm + Turborepo monorepo, shared TS config
- `apps/dashboard` Next.js + Tailwind skeleton
- `apps/orchestrator` Fastify skeleton with `/health` (checks Postgres + Redis)
- `docker-compose.yml`: Postgres 17 + pgvector, Redis 7
- `.env.example`

### Phase 2 — Database ✅
- `packages/db` with the Drizzle schema above, pgvector HNSW index, migrations
- `packages/shared` enums/types
- Seed: OptiFlow AI product, initial budget, studio + product memories (embeddings backfilled in Phase 3)

### Phase 3 — Orchestration ✅  (details: [AGENTS.md](AGENTS.md))
- Model registry + providers (Anthropic, OpenAI, xAI, mock) with usage/cost tracking
- Agent state, per-agent Act→Critic subgraph, main build graph, `interrupt()` approval gates
- PostgresSaver checkpointer, BullMQ worker, memory recall/learn
- API: start run, list runs/tasks/approvals, decide approval (resumes graph), SSE event stream
- Tests with the mock provider (a full run pauses at approval and resumes)

### Phase 4 — CEO Dashboard ✅
"Observatory" design system: dark-first, 5 accent themes, English / Hebrew (RTL) / Spanish, responsive with a mobile tab bar.
- Command Center: live Agent Orbit, decisions inbox, KPIs, AI spend, live activity, ventures, missions
- Ventures: portfolio + venture control center (KPIs, charts, spend by agent, budget, pipeline, artifacts, knowledge profile, memory)
- Missions: list + mission detail (stage timeline, review theater with rubric scores, CEO decisions) and artifact viewer
- Approval Inbox: keyboard-driven triage, critic verdict, full artifact, guidance chips, budget amounts
- Agents (character sheets, rubrics, pipeline diagram), Memory explorer (+ teach the studio), Settings
- Command palette (Ctrl/⌘K), live SSE updates + toasts, branded error and 404 pages

### Phase 5 — Action layer ✅ (details: [GUARDRAILS.md](GUARDRAILS.md), [INTEGRATIONS.md](INTEGRATIONS.md))
- ActionGateway: every real-world effect passes 10 checks (idempotency, schema, kill switch, role allow-list,
  guards + preflight, dynamic risk, rate limit, configurable autonomy with earned trust, CEO approval, labelled execution)
- Tables: integration_connections (AES-256-GCM vault), autonomy_policies, tool_invocations (audit),
  change_log (what changed / who authorized / rollback), incidents (bug → fix trail), system_settings (kill switch)
- GitHub live: draft PRs from approved Dev change sets (protected branches, no CI edits, escalation for sensitive code),
  PR status, comment, close, merge (irreversible, green CI + reviewed SHA, no agent may call it)
- Docker sandbox live: isolated checks (no network during checks, no capabilities, resource limits, command allow-list)
- Mock-backed catalog for Vercel, Stripe, Sentry, PostHog, Resend, Figma, Remotion (live in their phases)
- Webhooks: GitHub (PR merged → trust) and Sentry (incidents), HMAC-verified, disabled until configured
- Dashboard: Guardrails (kill switch, autonomy, trust), Integrations (connect/test), Audit trail (actions, changes, incidents)

### Phase 6 — DevOps + QA ✅
- DevOps & QA Lead agent (Claude): release plan with E2E plan (complete Playwright specs), go/no-go criteria that must
  cite real evidence, deploy steps, rollback, monitoring. Modes: `qa` (this mission's change sets) and `production`
  (the `release` workflow, launched after merging PRs). Build pipeline: … → dev → devops.
- `sandbox.run_e2e`: Playwright in the Docker sandbox — the app starts inside the container, tests run with the
  network OFF, a video per test is recorded and stored as a checksummed asset.
- QA feedback loop: real failing sandbox checks send the Dev change set back with the exact failures (max 2 rounds);
  the fixed version is reviewed and approved by the CEO again before any PR opens.
- Release actions: E2E → Vercel preview per PR → QA report comment on the PR → production promotion
  (irreversible: always the CEO; blocked unless E2E passed on a real, non-simulated run).
- Dashboard: DevOps in the orbit / agents / launch dialog (Release workflow), QA recordings player + gallery,
  sandbox-failure view in the review theater, release readiness in the artifact viewer.

### Phase 7 — Auto-healing
Sentry incident → triage (dedupe, severity) → reproduce as a failing test → fix → sandbox → draft PR → approval → deploy → verify error rate.
Circuit breaker, never auto-merge unless the CEO grants earned trust for low-risk fixes.

### Phase 8 — Business agents
CFO (Stripe test mode first, pricing from PRD, finance review cron), CLO (compliance pack from a real data inventory,
drafts + legal review gate), PostHog funnels → backlog items for the CPO, metrics ingestion.

### Phase 9 — Media + retention
CMO + Remotion render worker (Dev's Playwright recordings → promo videos), Resend campaigns (consent, unsubscribe, caps).