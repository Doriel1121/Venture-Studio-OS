# Guardrails & Human-in-the-Loop

How Venture Studio OS prevents AI agents from hallucinating actions, overstepping their role, or doing anything
the CEO did not intend. This covers **everything that leaves the studio**: code pushed to GitHub, deployments,
money, emails and content. Code: `apps/orchestrator/src/actions/`.

## Core principle: models never touch the world directly

Agents are language models. They can be wrong, invent facts, or be manipulated by what they read.
They therefore **never call tools**. The chain is:

```
model output ──► schema validation ──► deterministic validation ──► independent critic ──► CEO gate (artifact)
                                                                                              │
                              code derives actions from the accepted artifact (AgentDefinition.actions)
                                                                                              ▼
                                               ActionGateway (10 checks) ──► the outside world
```

- A model can only produce a **structured artifact** (PRD, design, change set…). Its shape is enforced by a zod schema.
- Deterministic checks catch invented references, broken math, uncited URLs, placeholders and secrets.
- An independent critic scores the artifact against a rubric. Pass/fail is computed in code, not by the model.
- Real-world effects are derived from the accepted artifact **by deterministic code**. For example,
  `agents/dev/actions.ts` maps the approved change set to "run checks in the sandbox", then "open a draft PR".
  No model decides at execution time which tool to call or with which arguments.

## The ActionGateway: 10 checks on every action

| # | Check | What it prevents |
|---|---|---|
| 1 | **Idempotency** (deterministic key) | Double execution after retries, crashes or duplicate proposals |
| 2 | **Schema validation** of the tool input | Hallucinated or malformed parameters. Invalid input is rejected, never "repaired" |
| 3 | **Kill switch** (checked on every call, no cache) | Anything at all, instantly, across all workers, including already-approved actions |
| 4 | **Role allow-list** (least privilege) | An agent using a tool outside its job, e.g. the CMO opening PRs. No agent can merge |
| 5 | **Guards**: a universal secret scan plus tool-specific rules | Secrets in inputs, path traversal, writes to protected branches, CI workflow edits, oversized changes, unsafe sandbox commands. **A violation blocks outright; no approval overrides it** |
| 6 | **Dynamic risk** assessment of this specific input | Sensitive changes (auth, billing, migrations, infra, dependency manifests, deletions, large diffs) are escalated. Risk can only go up |
| 7 | **Rate limit** per tool, venture and hour | Runaway loops |
| 8 | **Autonomy policy + earned trust** (configurable, clamped by hard floors) | Automatic execution of anything that hasn't earned it |
| 9 | **CEO approval**, with an exact preview of what will happen | Unintended effects: you approve the actual diff, amount or recipients |
| 10 | **Execution**: live only when `ACTIONS_MODE=live` and credentials exist; otherwise simulated and labelled | Accidental real effects during setup or testing |

Every request, whether allowed or blocked, is written to `tool_invocations`. The record includes:
- the proposing agent and its rationale
- the input
- the preview you saw
- the risk factors found
- every guard violation
- the decision and why
- how it ran (live or simulated)
- the output, duration and outcome

Changes to a product also go to `change_log`, with who authorized them and how to undo them.

## Risk tiers and autonomy

| Risk | Examples | Default | Hard ceiling (no configuration can exceed it) |
|---|---|---|---|
| `read` | read a PR's status, query analytics | automatic | automatic |
| `sandbox` | run tests in the Docker sandbox | automatic | automatic |
| `reversible` | open a **draft** PR, deploy a preview | **earned trust** | automatic, only if the tool allows it |
| `irreversible` | merge, deploy to production, live Stripe prices, send emails | **always ask** | earned trust |
| `forbidden` | auto-posting to communities | **never** | never |

On top of the tier ceiling, each tool has a `maxAutonomy`. For example, draft PRs can at most *earn trust*,
and live Stripe prices and email campaigns are *always ask*.

**Escalated inputs always ask.** A change that touches auth, billing, migrations, infrastructure, dependencies,
deletes files, or exceeds 25 files or 2,000 lines needs the CEO even when the tool has earned trust.

### Earned trust (configurable per venture and per tool, category or risk)

A tool runs automatically only when **all** of these hold:
- the last *N* executions succeeded and none was judged "bad" (`trustThreshold`, default 5)
- there was no failure or "bad" judgement within the cooldown (`cooldownHours`, default 24)
- there have been fewer than `maxAutoPerDay` automatic executions in 24h (default 10)
- there have been fewer than `reconfirmEvery` automatic executions since a human last approved one (default 20); after that, you are asked once more (periodic re-verification)

Trust is lost **immediately** when an action fails, is rolled back, or you mark it **Bad** in the audit trail.
A human merging an agent's PR (reported by the GitHub webhook) counts as a *good* outcome.

Configure it in the dashboard under **Guardrails**, or with `PUT /autonomy/policies`. Scopes, from most to least specific:
`tool:github.propose_change` → `category:code` → `risk:reversible` → `*`. Venture rules beat studio rules.

## Human in the loop

- **Artifact gates:** PRD, design, architecture, pull request and budget stop for the CEO.
  Your rejection note is sent back to the same agent, word for word, and becomes product memory.
- **Action approvals:** any action that isn't automatic becomes an `action` item in the Approval Inbox, showing:
  - the exact preview (diff table, commands, amounts)
  - the risk tier and escalation reasons
  - why you are being asked, e.g. "track record 2/5"
  - whether it will run live or be simulated
- **Artifact approval covers reversible follow-ups only.** Approving a Dev change set also authorizes opening it as a
  *draft* PR, but never an irreversible action or an escalated one.
- **Escalations default to fixing, not accepting.** When an agent cannot pass review in its attempts, the inbox lists
  the unresolved blocking issues; "Send back to fix" (the primary action) returns them as the guidance, and the agent
  corrects its draft in place. Accepting a draft with blocking issues is a secondary action that must be confirmed,
  and the decision note records how many known issues were accepted.
- **Approvals are not a bypass.** The kill switch is re-checked at execution time.
- **Outcome feedback:** mark any executed action Good or Bad; Bad resets trust.

## GitHub specifics (live now)

- PRs are always **drafts** (`draft: true` is enforced by the schema), on a new branch named `feat|fix|chore|…/<name>`.
- Protected branch names (`main`, `master`, `develop`, `release/*`, `production`, …) can never be targeted, and the
  base branch is re-checked at execution time.
- `.github/workflows/*` cannot be written by agents (this prevents CI privilege escalation).
- Changes are capped at 60 files and 1 MB. Every change is secret-scanned.
- Merging is a separate **irreversible** tool that **no agent role may call**. It refuses unless the PR is not a draft,
  CI is green, and the head commit is exactly the one you reviewed.
- Use a **fine-grained token** limited to the product repository (see [INTEGRATIONS.md](INTEGRATIONS.md)).

## Docker sandbox

Agent-written code is built and tested only inside throwaway containers, never on the host:
- no Linux capabilities, no privilege escalation, a non-root user
- CPU, memory and process limits, and a hard timeout per step
- **no network while checks run**; network is only allowed for dependency install
- commands limited to an allow-list (`npm`, `pnpm`, `yarn`, `npx`, `node`, `bun`, read-only `git`), with no shell
  metacharacters and no publishing, network or git-config commands
- the repository is cloned on the host, and the token is stripped from the clone before any container sees it

## QA loop and end-to-end tests (Phase 6)

- **Broken code is never proposed as if it worked.** When the Dev agent's change set really fails its checks in the
  sandbox (not a simulation, and not "Docker unavailable"), the exact failure output goes back to the Dev agent as a
  review, and the stage is redone. It is capped at 2 rounds. The fixed change set must pass the critic and be
  **approved by the CEO again**, because the approval key includes the QA round, so an old approval can never cover
  new code. After 2 rounds the PR is still only a draft, with the failures shown in its description.
- **Playwright E2E runs in the same sandbox.** The app is started by Playwright inside the container, and the tests
  run with the **network off**:
  - the app URL must be localhost
  - test files must live under `e2e/` or `tests/`
  - start and install commands pass the allow-list
- **Every test is recorded.** Videos are stored as assets with a SHA-256 checksum, shown in the dashboard as "verified".
- **Production promotion is irreversible** and always goes to the CEO. It is proposed only when the release plan is
  not "no-go" and names a preview deployment that exists in the change log. Its guard refuses it unless E2E passed on
  a real (non-simulated) run. The release plan's go/no-go criteria may be marked met or unmet only when they cite
  evidence that exists; otherwise they stay "not yet evidenced".

## Webhooks and incidents

- Webhooks are **disabled until their secret is set**. Every request must carry a valid HMAC signature
  (GitHub `X-Hub-Signature-256`, Sentry `sentry-hook-signature`), compared in constant time.
- Sentry errors become de-duplicated **incidents**, with emails, IPs, tokens and secrets scrubbed before storage.
  A resolved incident that reappears is flagged **regressed**.

## Auto-healing (Phase 7): product incidents

New and regressed incidents go to the heal dispatcher (`src/heal/dispatch.ts`), per-venture policy `off` / `ask`
(default) / `auto` (only at or above `minSeverity`, up to `dailyCap` per 24 h, `costLimitUsd` per heal).

- The **Incident Responder** (`agents/sre`) reads the scrubbed stack trace and the files it names in full, and must
  cite only code that exists (validated). Its fix is small (max 20 files), cannot touch CI workflows, env or lock files.
- **The CEO approves the fix** before anything runs. Then, deterministically: the reproduction test runs **alone on
  the current code and must fail** (a passing test "does not reproduce the bug" and is sent back); then test + fix +
  the repo's checks must pass (QA loop); then a **draft** PR. No agent can merge (`allowedRoles: []`).
- A merged heal PR marks the incident **resolved**; if the error comes back it is **regressed** and re-dispatched with
  the failed attempts in context. **Circuit breaker:** after `maxAttempts` heals on one incident, auto-healing stops
  and escalates to the CEO.

## Live mode never simulates

With `ACTIONS_MODE=live`, an action whose tool has no live adapter yet, or whose integration is not connected, is
**refused before anyone is asked** with the exact reason ("not connected: add its credentials" / "no live adapter in
this version"). Nothing returns a simulated result in live mode, so agents and the CEO never act on a fake outcome.
Simulation exists only with `ACTIONS_MODE=mock`, and every simulated result is labelled.

## Repository setup

- Connecting a repository runs a checklist with harmless reads (token, visibility, archived, empty, push, pull
  requests, statuses, Actions) and refuses a repository with blocking problems unless the CEO connects it anyway.
  Every connect / change / disconnect is recorded in the change log. Disconnecting never touches GitHub.
- `github.create_repository` and `github.initialize_repository` have **no allowed agent roles**: only the CEO can
  start them, from the dashboard, after reviewing the exact preview (recorded as the approval). They pass all gateway
  checks (kill switch, guards, preflight "name already exists", rate limit 3/hour) and **refuse to run while
  ACTIONS_MODE=mock** instead of pretending: a simulated repository would leave a fake URL on the venture.
  New repositories are private by default; public ones carry an explicit warning. The studio never deletes repositories.

## Local previews

- Built from the repository at a branch, PR head (`pull/N/head`) or change set; the GitHub token is used only for the
  clone on the host, then stripped, and never enters a container. Logs are scrubbed of it.
- Containers: no capabilities, `no-new-privileges`, non-root (uid 1000), memory / CPU / process limits, labelled
  `vsos.preview=<id>`. The app is published on **127.0.0.1 only**. The optional Postgres is throwaway, on the preview's
  own network, never published.
- Commands go through the sandbox allow-list (npm/pnpm/yarn/npx/node/bun/git, no shell operators). Environment
  values that look like live secrets are refused; `PORT`, `HOST`, `DATABASE_URL`… are set by the preview itself.
- Limits: `PREVIEW_MAX_ACTIVE` overall and 2 per venture, time limit (2 h, max 8 h), stopped at once by the kill
  switch, crashed apps detected, and after an orchestrator restart unfinished builds are failed and leftover
  containers / networks removed.
- Previewing agent code the CEO has **not approved** requires an explicit acknowledgement and is marked on the preview.
- Feedback from a preview: a bug becomes an incident (auto-healing policy applies); an idea / design note becomes
  product memory for the CPO / CDO.

## Cloud previews (Vercel + Neon)

- Only **Preview** targets are written: profile test values (the same live-secret check as local previews applies) and
  `DATABASE_URL` scoped to the PR's git branch. Production variables and databases are never created, read or changed.
- One Neon project per venture and at most 8 preview database branches; a full cap reclaims closed PRs' branches first,
  otherwise the preview is refused. Closed PRs' branches and variables are deleted (webhook + repository watch).
- An app that needs Postgres is never deployed without one: without `NEON_API_KEY` the preview action fails with the fix.
- A preview whose database or variables just changed is rebuilt rather than reusing a build made without them.

## Self-healing (studio runs and models)

- Every run failure is **diagnosed deterministically** (`src/health/diagnosis.ts`): retired model, quota, rate limit,
  overload, network, bad key, truncation, invalid output, refusal, missing upstream. The diagnosis and fix are shown
  on the run in plain language.
- **Automatic retries only when waiting is the fix**: overload / rate limit / network back off 2 → 10 → 30 min; a
  daily quota retries once after the reset. Decisions (retired model, bad key, missing approval) are never retried
  blindly. A delayed retry never revives a cancelled run.
- Gemini calls retry temporary errors and **fall back** to `GEMINI_FALLBACK_MODELS` when a model stays unavailable.
- **Model health** (`src/health/model-health.ts`) probes every configured model at startup and every
  `MODEL_HEALTH_INTERVAL_MIN`, finds a same-provider replacement that **just answered**, and offers a one-click switch.
  Switches are runtime overrides in `system_settings` (never edits to `.env`), audited as events and resettable.
  Automatic switching is **off by default** and, when on, only replaces models that cannot answer at all.

## Credentials

- Stored encrypted (AES-256-GCM, authenticated) with `VAULT_KEY`, and decrypted only just before execution.
- The API never returns them; the dashboard shows only masked hints (`ghp_…a1b2`).
- The environment-variable fallback is studio-wide. Vault entries can be per venture.

## Emergency procedures

1. **Stop everything:** Dashboard → Guardrails → **Engage kill switch** (or `POST /kill-switch {"engaged":true}`).
   Agents keep thinking and writing, but nothing leaves the studio.
2. **Undo a change:** Audit trail → Changes shows each change's rollback instructions (e.g. "Close PR #12 and delete branch").
3. **Tighten autonomy:** set the tool, category or `*` to `always_ask`, or mark the offending action **Bad**.
4. **Revoke access:** Integrations → Disconnect, and revoke the token at the provider.
