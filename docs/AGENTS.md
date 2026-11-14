# Agent System Architecture

How the Venture Studio OS agents work, learn, and stay under control. Code lives in `apps/orchestrator/src`.

## 1. The team

| Role | Model (default) | Produces | CEO gate | Live web research |
|---|---|---|---|---|
| Market & UX Researcher | xAI `grok-4` | `research_report` | — | yes |
| Chief Product Officer | OpenAI `gpt-5` | `prd` | PRD | yes |
| Chief Design Officer | OpenAI `gpt-5` | `design_spec` | Design | — |
| Chief Technology Officer | Claude `claude-sonnet-5` | `architecture` + ordered work items | Architecture | — |
| Senior Software Engineer (Dev) | Claude `claude-sonnet-5` (xhigh effort) | `code_change` per work item | Pull request | — |
| Chief Marketing Officer | xAI `grok-4` | `campaign` + budget request | Budget | yes |
| Principal Reviewer (Critic) | Claude `claude-sonnet-5` | review verdicts | — | — |

Any role can be re-pointed with `MODEL_<ROLE>=provider:model[:effort]`. Web evidence is gathered with
Claude's server-side web search, then analysed by the role's own model.

Workflows: **build** = researcher → cpo → cdo → cto → dev (looping over work items); **growth** = researcher → cmo.
A run may execute a subset (`stages: ["cto","dev"]`); missing upstream work is taken from the product's latest
approved artifacts.

## 2. Anatomy of an agent (`agents/<role>/`)

Every agent implements `AgentDefinition` (`agents/types.ts`):

| Part | Purpose |
|---|---|
| `systemPrompt` | Expert playbook: methodology, frameworks, quality bar, failure modes. Stable → prompt-cached. |
| `schema` (zod) | Rich structured output with stable ids; validated after every call, with automatic self-repair. |
| `rubric` | Weighted criteria (some blocking) the critic scores 0-10. Pass/fail is computed in code. |
| `normalize()` | Computes every fact that can be derived instead of trusting the model: totals, scores, orderings, back-links (e.g. `providesApiIds` from API owners), the CMO calendar, evidence labelling, and drops references to ids that do not exist. Must be idempotent. |
| `validate()` | Deterministic checks: referential integrity, coverage, math, anti-hallucination (cited URLs ⊆ evidence), secrets. Returns `ValidationFinding[]`: a plain string **blocks** the stage, `warning(...)` does not — warnings go to the critic (`<automated_warnings>`) and to the next revision as optional improvements. |
| `taskBrief()` / `memoryQuery()` / `webResearch()` | Per-task instruction, RAG query, evidence brief. |
| `render()` / `summarize()` / `insights()` | CEO-readable markdown, inbox summary, product knowledge to remember. |
| `mock()` | A complete, realistic example output — powers offline mode and the test suite. |

Agents depend on each other only through **consumer-driven contracts** (`agents/contracts.ts`), so each can evolve
independently. `pnpm --filter @vsos/orchestrator check:agents` verifies every agent offline.

## 3. Stage lifecycle (LangGraph)

```
prepare → act → review ─┬─ passed ─┬─ gate required → request_approval → await_approval ─┬─ approved → learn
             ▲          │          └─ no gate ───────────────────────────────────────────┼──────────→ learn
             │          ├─ failed, attempts left ──→ act (with reviewer feedback)         └─ rejected → act (one attempt, with CEO feedback)
             │          └─ failed, attempts exhausted → escalation to the CEO (best draft of the round; send back only)
learn → advance → next stage / next Dev work item | finalize
```

Attempts are bounded twice: `maxAttemptsPerStage` per round, and `MAX_TOTAL_ATTEMPTS_PER_TASK` (6) across every
revision and QA round of one task. A CEO rejection buys exactly one more attempt (even past the cap). The review keeps
the round's best draft (`task.input.best`: passing validation beats failing it, then fewer blocking issues, then a
higher score); an escalation shows that draft, not the last one. A failed review (`review.passed === false`)
cannot be approved: the inbox only offers "Send back to fix", and `RunService.decide` refuses an accept
with 409. The next stage does not start from a draft below the bar.

- **act**: builds the context (product profile, metrics, budget, upstream artifacts, recalled memories,
  CEO feedback, previous attempt, research evidence) and calls the model via the gateway.
- **review**: `normalize()` then deterministic `validate()` (free); only if no blocking finding remains, the
  independent critic scores the rubric, weighing the warnings. Which rules fail most, per agent, is on the Agents
  page ("Where agents get stuck", `GET /agents/failures?days=30`): a rule that keeps failing is a candidate for
  `normalize()` or for a warning.
- **await_approval**: LangGraph `interrupt()`. State is checkpointed in Postgres (`langgraph` schema), so a paused
  run survives restarts and resumes on any worker when the CEO decides.
- **learn**: versions the artifact, stores memories, reinforces the memories that were used.

Graph state holds ids only; outputs live in Postgres. Every node write is idempotent, so re-execution is safe.

## 4. Memory & self-improvement

One `memories` table, two scopes:

- **studio** — the agents getting better at their jobs across all ventures (critic lessons per role).
- **product** — knowledge about one product: distilled insights, CEO preferences, rejected-draft mistakes.

Recall ranks by `similarity × (1 + 0.35 × outcome_score)` + a small boost for mistakes − staleness. Outcome scores
move with results: memories in context when work passes first time gain weight; those present when work was
rejected lose weight. Near-duplicates (cosine ≥ 0.92) are merged instead of inserted. The CEO can add memories
directly (`POST /memories`).

## 5. Cost & safety controls

- Every call goes through `ModelGateway`: pre-flight budget check (product month + per-run cap), usage and cost
  recorded to `llm_usage` and the `budget_ledger`, activity event emitted.
- Budget exhaustion pauses the run with a **budget approval**; approving adds funds and resumes from the checkpoint.
- Transient provider errors retry with backoff (BullMQ); a Postgres advisory lock guarantees one executor per run.
- Refusals and truncation are surfaced as typed errors, never silently accepted.
- Dev output is checked for secrets and placeholders; PRs are always CEO-approved.

## 6. API (for the dashboard)

`GET /health` · `GET /agents` · `GET|POST /products` · `GET|PATCH /products/:id` · `POST /products/:id/metrics` ·
`GET /products/:id/usage` · `POST /products/:id/runs` · `GET /runs` · `GET /runs/:id` · `POST /runs/:id/cancel|retry` ·
`GET /approvals` · `GET /approvals/:id` · `POST /approvals/:id/decision` · `GET /artifacts` · `GET /artifacts/:id` ·
`GET|POST /memories` · `GET /events` · `GET /events/stream` (SSE)
