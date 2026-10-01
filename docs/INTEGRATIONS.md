# Integrations — activation guide

Venture Studio OS agents act on real services only through the **ActionGateway**. Every action is
schema-validated, checked by deterministic guards, risk-assessed, subject to the autonomy policy and
(when required) approved by you, the CEO, from an exact preview. Nothing reaches the outside world
while `ACTIONS_MODE=mock` or while an integration has no credentials: actions are simulated and
labelled `simulated`.

**Today only GitHub is live.** Every other integration below is fully described, guarded and
mock-backed now. It switches on in its phase, once you add credentials and set `ACTIONS_MODE=live`.

---

## Activation checklist

1. **Vault key.** Run `pnpm --filter @vsos/orchestrator vault:keygen` and put the output in `.env` as `VAULT_KEY=…`. Without it the dashboard cannot store credentials, and only environment variables work.
2. **GitHub.** Create a fine-grained token scoped to the product repo(s) (see [GitHub](#github--live-now)). Save it on **Dashboard → Integrations → GitHub**, or set `GITHUB_TOKEN`. Click **Test connection**.
3. **Sandbox.** Start Docker Desktop and set `SANDBOX_ENABLED=true`.
4. **Watch it in mock mode first.** Keep `ACTIONS_MODE=mock` for at least one full run. Read the action log and the approval previews.
5. **Go live.** Set `ACTIONS_MODE=live` and restart the orchestrator. Actions of connected integrations that have a live adapter now run for real. Everything else stays simulated.
6. **Later phases.** Connect each integration when its phase lands, in test/sandbox mode first. Click **Test connection**, then watch a few simulated actions before you switch it to live.
7. **Emergency.** The **kill switch** blocks every action immediately. That includes actions you already approved.

## Safety defaults

| Rule | Where it is enforced |
|---|---|
| `ACTIONS_MODE=mock` by default. Every action is simulated and labelled. | gateway |
| Invalid or hallucinated inputs are **rejected**, never "repaired". | gateway, zod schema per tool |
| Secrets in any action input block the action. | universal guard |
| Guard violations block outright. No approval can override them. | tool guards |
| Risk can only be escalated for a specific input (e.g. Stripe *live*), never lowered. | `assessRisk` |
| `read` / `sandbox` → automatic · `reversible` → earned trust · `irreversible` → CEO approves (ceiling: earned trust) · `forbidden` → never | policy defaults and hard ceilings |
| Each tool has a `maxAutonomy` that no policy can exceed. Billing and campaigns are **always** CEO-approved. | tool definition |
| Least privilege: each tool lists the agent roles that may request it. `[]` = system only. | role allowlist |
| Hourly rate limit per tool and venture. Trust has a 24 h cooldown after a failure or a "bad" outcome, and is re-confirmed every 20 automatic actions. | policy |
| Stripe: `mode: "test"`. Live keys are refused unless you switch the connection to live. | Stripe health check and live adapter |
| Resend: `sandboxRecipientsOnly: true`. Test emails go only to `*@resend.dev` or your allow-list. | Resend live adapter |
| Vercel: `productionRequiresApproval: true`. Agents create previews only. | Vercel tools and live adapter |
| Figma: create/update only, never delete. Previous values are kept for an exact revert. | Figma tool |
| Community/social **auto-posting is forbidden and intentionally not implemented**. Videos and copy are artifacts you publish yourself. | not built |

## How credentials are resolved

Order: **venture connection** (Integrations page, per venture) → **studio connection** (Integrations page,
studio-wide) → **environment variable**. Dashboard-stored credentials are AES-256-GCM encrypted with
`VAULT_KEY`, are decrypted only just before execution, and are never returned by the API (you only see a
masked hint). **Test connection** runs the integration's health check, which is a single harmless
read-only request.

---

## Core settings

| Variable | Default | Purpose |
|---|---|---|
| `VAULT_KEY` | *(unset)* | 32-byte base64 key for encrypting stored credentials. Generate with `pnpm --filter @vsos/orchestrator vault:keygen`. Back it up: if you lose it, stored credentials must be re-entered. |
| `ACTIONS_MODE` | `mock` | `mock` means every action is simulated and labelled. `live` means connected integrations with a live adapter act for real. Set `live` only after connecting and reviewing mock runs. |
| `SANDBOX_ENABLED` | `false` | `true` runs builds, tests and renders in Docker. Requires Docker Desktop to be running. |
| `SANDBOX_IMAGE` | `node:22-bookworm-slim` | Image used by the sandbox. |

### Docker sandbox

Two tools run here: `sandbox.run_checks` (build, lint and unit tests) and, from Phase 6, `sandbox.run_e2e` (Playwright
browser tests that record a video of each test). E2E runs use `PLAYWRIGHT_IMAGE` (default
`mcr.microsoft.com/playwright:v1.55.0-noble`, about 2 GB, downloaded on first use; the browser that matches your
project's Playwright version is installed per run). Recordings are stored under `ASSETS_DIR` (default `data/assets`).

- **Enables:** the Dev agent's install/build/test runs and Remotion renders, isolated from your machine.
- **Setup:** install and start Docker Desktop, then set `SANDBOX_ENABLED=true`. Optionally set `SANDBOX_IMAGE`.
- **Verify:** `docker info` succeeds, and a run's sandbox step shows real output instead of `simulated`.

---

## GitHub — live now

**Enables:** the Dev agent reads the product repository and proposes changes as pull requests. Merge and CI
results come back through the webhook. The CTO and Critic read code.

### What to create

**Fine-grained personal access token** (recommended for now):

1. GitHub → avatar → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token** (<https://github.com/settings/personal-access-tokens/new>).
2. **Resource owner:** the account or organization that owns the product repo. **Expiration:** 90 days.
3. **Repository access:** **Only select repositories**, then pick only the product repo(s). Never choose "All repositories".
4. **Repository permissions:**
   - **Contents:** Read and write (branches and commits)
   - **Pull requests:** Read and write
   - **Metadata:** Read (mandatory, selected automatically)
   - **Commit statuses:** Read, and **Actions:** Read (so merge checks can see CI). Fine-grained tokens have no
     "Checks" permission (GitHub reserves it for Apps), so the studio reads CI from Actions workflow runs and commit
     statuses instead. If neither is readable, CI counts as "none" and merging stays refused.
   - Everything else: **No access**. In particular: Administration, Workflows, Secrets.
5. If the organization requires approval for fine-grained tokens, approve it under Org → Settings → Personal access tokens.

**Where to put it:** Dashboard → Integrations → GitHub (per venture or studio-wide), or `GITHUB_TOKEN=github_pat_…` in `.env`.

**Verify:** click **Test connection** on the Integrations page. It should report that the token authenticated.

### Permissions by feature (fine-grained token)

| Feature | Needs | Checked by |
| --- | --- | --- |
| Read the repo (analysis, reviews, previews) | Metadata R, Contents R, repo under **Repository access** | Repository checklist |
| Draft pull requests from agents | Contents **RW**, Pull requests **RW** | checklist: "Agents can push branches", "…open draft pull requests" |
| See CI before merging | Commit statuses R, Actions R (fine-grained tokens have no "Checks") | checklist warnings |
| Give an empty repo its first commit | Contents RW, `ACTIONS_MODE=live` | Initialize button |
| **Create repositories from the studio** | Administration **RW** + **All repositories** (or a classic token with `repo`), `ACTIONS_MODE=live` | a harmless probe (blank-name request: GitHub answers 403 without the permission, 422 with it; nothing is created) |

Creating repositories needs a broad token, so the default flow is **"Create on GitHub"**: the studio opens
`github.com/new` pre-filled (name, owner, private), you create it, add it to the token's Repository access, and the
studio verifies and connects it. Repositories are never deleted by the studio.

### Local previews (playground)

Previews build a venture's app in Docker from a branch, a pull request or an agent change set and serve it on
`http://127.0.0.1:<41000-41999>` (this machine only). Requirements: a connected repository and Docker Desktop
running. Set-up is per venture (Preview tab → **Detect from the repository**): the studio reads the repo and proposes
the framework, app folder (monorepos), install / start commands (bound to 0.0.0.0), a throwaway Postgres for
Prisma / Postgres apps, setup and seed commands, and the environment variable names from `.env.example`. Use test
values only: live keys are refused. Settings: `PREVIEW_MAX_ACTIVE` (default 3), `PREVIEW_MEMORY` (2g),
`PREVIEW_CPUS` (2). Previews stop after 2 h (extendable to 8 h), on the kill switch, and on Stop.

### Repository changes → new analysis

When a product's repo moves outside the studio (someone pushes to a branch, or a PR gets new commits), the studio
records the revision, deterministically classifies it (studio's own commit / in scope / code contract / product
contract / blueprint conflict), marks the approvals it invalidates as stale, and then applies the venture's
**auto-analysis policy** (venture → Pipeline tab):

| Mode | What happens on a code or product change |
| --- | --- |
| `off` | Recorded and approvals reconciled; no agent runs. |
| `ask` (default) | One "Review this change?" decision in the inbox, right away (even while other missions are paused). Nothing costs money until you approve. |
| `auto` | A review run starts directly, up to the daily cap; past the cap it falls back to `ask`. While a mission is in flight it waits. |

A review always starts with the **Product Analyst**: it reads the full compare diff, groups it into product-level
changes with commit/file evidence, proposes exact edits to the profile's capabilities and known gaps, and judges every
approved decision against the new code. When you approve the analysis, the profile edits are applied verbatim and
logged in the audit trail (with the previous values for rollback). The review then continues with the CPO for product
scope and the CTO + Dev for code, and they build on the analysis. Stages whose approved upstream work is missing
(e.g. no approved PRD) are added automatically. Every review run has its own cost cap, and each stage output needs your
approval. Several pushes are folded into one review of the newest commit.

Changes are noticed three ways: the webhook below, a background watcher that polls every
`REPO_WATCH_INTERVAL_SEC` (default 300, `0` disables), and opening the venture page (or its **Check now** button).

### Optional: webhook (instant revisions, PR merged)

1. Generate a secret, for example `openssl rand -hex 32`. Set `GITHUB_WEBHOOK_SECRET=<secret>`.
2. Repo → **Settings → Webhooks → Add webhook**.
   - **Payload URL:** `https://<your-orchestrator-host>/webhooks/github` (method `POST`). For local development, use a tunnel (e.g. `cloudflared`, `ngrok`) to port 4100, or rely on the watcher.
   - **Content type:** `application/json`. **Secret:** the same secret.
   - **Events:** "Let me select individual events" → **Pushes** and **Pull requests**.
3. GitHub sends a ping. The delivery log should show HTTP 2xx.

### Recommended upgrade later: GitHub App

A GitHub App gives short-lived installation tokens, per-repo installation, a bot identity and a built-in webhook.
Grant the App the same permissions as the token above (Contents RW, Pull requests RW, Metadata R, Commit statuses R,
Actions R), plus **Checks R**, which Apps can have, and subscribe it to **Push** and **Pull request** events.

### Tools

The Integrations page lists the exact GitHub tools and their tiers. The rules:

- Repository reads are `read` and automatic.
- Proposing a change on a branch or draft PR is `reversible`. It earns trust, and protected branches are refused.
- Diffs that touch CI, auth, billing, migrations, infra or dependency manifests are escalated and go to you.
- Anything that lands on the default branch goes to you.

---

## Vercel — live

**Enables:** a preview deployment for every Dev change (the Critic and you review a live URL), promotion
to production that you approve, and instant rollback.

**How it works live** (`integrations/catalog/vercel-live.ts`): the project is named after the venture slug. The first
approved preview **creates the project** linked to the venture's GitHub repo (framework from `package.json`), reuses
the build Vercel already made for that commit when it exists, otherwise deploys the exact commit (`gitSource`), and
waits until it is READY (a build error fails the action with the inspector link). Promotion and rollback first check
that production is still the deployment you approved.

**Before the first preview:**
- The **Vercel GitHub app** must have access to the venture's repository (GitHub → Settings → Applications → Vercel →
  Repository access). Without it Vercel cannot build the repo; the action says so.
- Nothing else per venture. Environment variables and databases are provisioned by the preview step itself:
  - the **test values** of the venture's preview profile (Preview tab) are synced to the project's Preview
    environment; when they change, the next preview rebuilds instead of reusing a build made without them;
  - an app with Postgres (detected, e.g. Prisma) gets **its own Neon database branch per pull request**, with
    `DATABASE_URL` set for that git branch only (see **Neon Postgres** below);
  - when the studio creates the project, its build command runs the app's database setup first
    (e.g. `prisma generate && prisma migrate deploy && <pm> run build`), so every preview database has the schema.
  The **Cloud preview** card lists only what the studio cannot fill: profile variables without a test value, and a
  missing Neon key.

---

## Neon Postgres — live (provisioning only)

**Enables:** a real, isolated database for every cloud preview, with no per-venture setup. Free plan (no card):
100 projects, 10 branches per project, 0.5 GB each.

**How it works** (`integrations/catalog/neon.ts`, used by `vercel.deploy_preview`):
- The first cloud preview of a venture that needs Postgres creates **one Neon project** (`vsos-<slug>`); its id is
  kept in `products.settings.cloud`.
- Each pull request gets a **database branch** `preview-<git-branch>` (copy-on-write from the default branch), and its
  pooled URL is set as `DATABASE_URL` in Vercel's Preview environment **for that git branch only**.
- At most **8** preview databases per venture. When the cap is reached, branches of closed PRs are reclaimed first;
  otherwise the preview is refused with a clear message.
- **Cleanup:** when a PR closes (GitHub webhook, or the repository watch every few minutes), its Neon branch and
  branch-scoped Vercel variables are deleted (`repo/cloud-cleanup.ts`). The default branch is never touched.
- Production databases are never created, changed or deleted by the studio.
- No Neon key and the app needs Postgres → the preview step refuses ("add NEON_API_KEY") instead of deploying an app
  without a database.

### What to create

1. <https://console.neon.tech> → sign up (Free) → **Account settings → API keys → Create new API key**.
2. Put it in `.env` as `NEON_API_KEY` (or Integrations → Neon Postgres). One key for all ventures.
3. Only if your personal key belongs to several Neon organizations: `NEON_ORG_ID` (`org-…`). Otherwise the first
   organization is used automatically.

| Field | Env | Secret |
|---|---|---|
| API key | `NEON_API_KEY` | yes |
| Organization ID | `NEON_ORG_ID` | no |

### What to create

1. <https://vercel.com/account/settings/tokens> → **Create Token**.
2. **Scope:** only the **team** that owns the product projects (not your full account). **Expiration:** 90 days.
3. If the projects are in a team, copy **Team → Settings → General → Team ID** (`team_…`).

| Field | Env | Secret |
|---|---|---|
| Access token | `VERCEL_TOKEN` | yes |
| Team ID (optional) | `VERCEL_TEAM_ID` | no |

**Settings:** `productionRequiresApproval: true`, `allowedAgentTargets: ["preview"]`.

**Verify:** Test connection calls `GET https://api.vercel.com/v2/user` and returns "Authenticated as <username>".

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `vercel.get_deployment` | read | auto | dev, cto, critic | — |
| `vercel.deploy_preview` | reversible | earned_trust | dev | Exact 40-char commit sha. Refuses production branches (`main`, `master`, `production`, …). Target is always `preview`. 12/h. |
| `vercel.promote_to_production` | irreversible | earned_trust (default: CEO approves) | system only | Requires CI passed and the preview verified. Records the current production deployment as the rollback target. 3/h. |
| `vercel.rollback_deployment` | reversible | earned_trust | dev | Instant rollback to a previous production build. The target must differ from the current deployment. 4/h. |

Docs: <https://vercel.com/docs/rest-api>

---

## Sentry — phase 7

**Enables:** production errors become Dev tasks. The Dev agent reads the issue (secrets and personal
data scrubbed) and resolves it only after the fix is merged.

### What to create

1. sentry.io → **Settings → Developer Settings → Custom Integrations → Create New Integration → Internal Integration**.
2. **Permissions:** **Issue & Event: Read & Write**, **Project: Read**, **Organization: Read**, everything else **No Access**. You can start with Issue & Event: Read, and add Write when you enable resolving.
3. Save, then copy the token under **Tokens**.
4. Your org slug is in the URL: `https://<slug>.sentry.io` or `https://sentry.io/organizations/<slug>/`.

| Field | Env | Secret |
|---|---|---|
| Internal integration token | `SENTRY_AUTH_TOKEN` | yes |
| Organization slug | `SENTRY_ORG` | no |
| API base URL (optional; `https://de.sentry.io` for EU, or self-hosted) | `SENTRY_BASE_URL` | no |

**Verify:** Test connection calls `GET https://sentry.io/api/0/organizations/{org}/` and returns "Authenticated for organization <name>".

### Webhook (new issues → tasks)

1. In the same Internal Integration, enable **Webhooks**. Set the **Webhook URL** to `https://<your-orchestrator-host>/webhooks/sentry/<productId>` (`POST`, one per venture).
2. Under **Resource subscriptions**, tick **issue**.
3. Copy the integration's **Client Secret** into `SENTRY_WEBHOOK_SECRET`. Sentry uses it to sign every webhook.

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `sentry.get_issue` | read | auto | dev, cto, critic | Output scrubbed of secrets, emails and IPs. |
| `sentry.resolve_issue` | reversible | earned_trust | dev | Requires a GitHub PR URL or commit sha **and** `fixMerged: true`. Defaults to `resolvedInNextRelease`, so Sentry reopens the issue if it regresses. 20/h. |

Docs: <https://docs.sentry.io/api/>

---

## PostHog — phase 8

**Enables:** the Researcher, CPO and CMO reason from real funnels and saved insights. It is read-only; the OS
never writes to PostHog.

### What to create

1. PostHog → **Settings → User → Personal API keys** → **Create personal API key** (<https://us.posthog.com/settings/user-api-keys>).
2. **Organization & project access:** only the product's project.
3. **Scopes:** **Query: Read**, **Insight: Read**, **Project: Read**, everything else **No access**.
4. Copy the **Project ID** (Settings → Project, or the number in `/project/<id>/`).

Do not use the public `phc_…` project key. That key is only for the browser snippet.

| Field | Env | Secret |
|---|---|---|
| Personal API key (`phx_…`) | `POSTHOG_PERSONAL_API_KEY` | yes |
| Host: `https://us.posthog.com`, `https://eu.posthog.com` or self-hosted | `POSTHOG_HOST` | no |
| Project ID | `POSTHOG_PROJECT_ID` | no |

**Verify:** Test connection calls `GET {host}/api/projects/{id}/` and returns "Connected to project <name>".

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `posthog.query_funnel` | read | auto | researcher, cpo, cmo | 2–10 distinct steps. Breaking down by personal data (email, name, phone, `$ip`, address) is refused. Returns aggregates only. 60/h. |
| `posthog.get_insights` | read | auto | researcher, cpo, cmo, critic | Up to 25 insights. 60/h. |

Docs: <https://posthog.com/docs/api>

---

## Stripe — phase 8

**Enables:** the CPO proposes products, prices and launch coupons, and you approve **every** one. The
Researcher, CPO, CMO and Critic read aggregated revenue (MRR, churn), never customer data.

> There is no CFO agent yet. The **CPO** is the only role allowed to propose billing writes, and each one is capped at
> **always ask**. When a CFO agent exists, these tools move to it.

### What to create (test mode first)

1. Stripe Dashboard → switch **Test mode ON**.
2. **Developers → API keys** (<https://dashboard.stripe.com/test/apikeys>) → **Create restricted key**. It starts with `rk_test_`.
3. **Permissions:**
   - **Write:** Products, Prices, Coupons
   - **Read:** Balance, Charges, Subscriptions, Invoices, Customers
   - Everything else: **None**
4. Do **not** use the standard secret key (`sk_…`).
5. **Going live later:** create a separate `rk_live_` restricted key with the same permissions, *and* set the connection setting `mode` to `"live"`. A live key is refused while `mode` is `"test"`.

| Field | Env | Secret |
|---|---|---|
| Restricted API key (`rk_test_…` / `rk_live_…`) | `STRIPE_SECRET_KEY` | yes |

**Settings:** `mode: "test"`.

**Verify:** Test connection first checks key vs. mode, then calls `GET https://api.stripe.com/v1/balance`. It returns "Authenticated (test mode …)".

### Tools

Every input names its `environment` (`test`/`live`). The live adapter refuses a mismatch with the key and `mode`.
In `live`, write actions are escalated to **irreversible**.

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `stripe.create_product_price` | reversible in test → **irreversible in live** | always_ask | cpo | Price between 0.50 and 1,000.00 (minor units). Prices are immutable; rollback archives them. 10/h. |
| `stripe.create_coupon` | irreversible | always_ask | cpo | **≤ 50 % off**, **≤ 100 redemptions**, expiry required and **≤ 90 days**, no `forever`, repeating ≤ 12 months. 5/h. |
| `stripe.get_revenue_metrics` | read | auto | researcher, cpo, cmo, critic | Totals only, no PII. 30/h. |

Docs: <https://docs.stripe.com/api>

---

## Figma — live

**Enables:** the CDO reads a Figma file's design tokens and, on an **Enterprise** plan, pushes the design
system's tokens back as Figma variables. You approve every push.

**How to use:** venture → Pipeline tab → **Design source (Figma)** → paste the file link (the file must be shared with
the token's account) → choose Styles (any plan) or Variables (Enterprise). Before designing, the CDO's stage reads the
file through the gateway (logged) and designs from those tokens. Tick **push approved tokens** (Enterprise) and, after
you approve the design, two push actions (Colors with Light/Dark modes, and the spacing / radius / type scale) ask you
for approval with the exact values.

### What to create

1. Figma → avatar → **Settings → Security → Personal access tokens → Generate new token**. **Expiration:** 90 days.
2. **Scopes:** **Current user: Read**, **File content: Read-only**, **Variables: Read** (Enterprise).
3. Add **Variables: Write** only when you enable pushing. The Variables REST API requires the **Enterprise plan**. On other plans, tokens are read from published styles and pushing is unavailable.

| Field | Env | Secret |
|---|---|---|
| Personal access token (`figd_…`) | `FIGMA_TOKEN` | yes |

**Settings:** `allowDeletes: false`, `maxTokensPerPush: 500`.

**Verify:** Test connection calls `GET https://api.figma.com/v1/me` with `X-Figma-Token` and returns "Authenticated as <handle>".

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `figma.read_file_tokens` | read | auto | cdo, dev | `styles` (any plan) or `variables` (Enterprise). |
| `figma.push_design_tokens` | reversible | always_ask | cdo | Create/update only, never deletes. ≤ 500 tokens. No duplicates. Values checked by type (hex colors, finite numbers). The output keeps previous values for an exact revert. 5/h. |

Docs: <https://developers.figma.com/docs/rest-api/>

---

## Resend — phase 9

**Enables:** the CMO and Dev send test emails to sandbox inboxes. The CMO proposes campaigns to
**consented** audiences, and you approve **every** campaign.

### What to create

1. Resend → **Domains → Add domain**. Use a sending subdomain (e.g. `mail.yourproduct.com`) and add the SPF/DKIM DNS records until it shows **Verified**.
2. **API Keys** (<https://resend.com/api-keys>) → **Create API Key**. **Permission:** **Sending access**. **Domain:** only that sending domain.
3. When you enable campaigns (broadcasts and audiences), replace the key with a **Full access** key. A sending-access key cannot list domains, so **Test connection** reports it as "valid (sending access only)".

| Field | Env | Secret |
|---|---|---|
| API key (`re_…`) | `RESEND_API_KEY` | yes |
| Default sender, e.g. `Acme <hello@mail.acme.com>` | `RESEND_FROM` | no |
| Test recipient allow-list (comma-separated, optional) | `RESEND_TEST_RECIPIENTS` | no |

**Settings:** `sandboxRecipientsOnly: true`, `maxCampaignRecipients: 1000`.

**Verify:** Test connection calls `GET https://api.resend.com/domains`.

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `resend.send_test_email` | reversible | earned_trust | cmo, dev | ≤ 5 recipients. Only `*@resend.dev` or the allow-list while `sandboxRecipientsOnly`. Unresolved placeholders and draft filler (lorem ipsum, `[insert …]`, TODO) are blocked. 20/h. |
| `resend.send_campaign` | irreversible | **always_ask** | cmo | **Opt-in / double-opt-in segments only.** HTML and text must contain `{{{RESEND_UNSUBSCRIBE_URL}}}` **and** the physical postal address. **≤ 1,000 recipients**; the segment is re-counted at send time and refused if it is off by more than 10 %. No unresolved placeholders. No all-caps subject. Scheduling must fall within 30 days. 2/h. |
| `resend.list_domains` | read | auto | cmo, cto, dev | Needs a full-access key. |

Docs: <https://resend.com/docs/api-reference/introduction>

---

## Remotion — phase 9

**Enables:** the CMO renders launch and feature videos from **approved templates**. The renders run locally
in the Docker sandbox with no network access. The output is a file artifact you review. Nothing is
published anywhere.

### What to create

Nothing. There are no credentials. It requires the Docker sandbox (`SANDBOX_ENABLED=true`). Remotion needs a paid
company license for companies above its free-tier size (see <https://www.remotion.dev/license>).

**Settings:** `allowedTemplates: [product-demo, feature-announcement, social-teaser, changelog-recap]`, `maxDurationSeconds: 180`, `network: "none"`.

**Verify:** there is no Test connection. Check that the sandbox works (see Docker sandbox above).

### Tools

| Tool | Risk | Max autonomy | Roles | Guards / notes |
|---|---|---|---|---|
| `remotion.render_video` | sandbox | auto | cmo | Template must be on the allow-list. **≤ 180 s**. Props ≤ 20 KB, only `https://` asset URLs, no script content. 10/h. |

Docs: <https://www.remotion.dev/docs/renderer>

---

## Forbidden by design

- **Community/social auto-posting** (X, LinkedIn, Reddit, Discord, Product Hunt…). This is not implemented and will not be. The CMO produces drafts and videos, and you publish them yourself.
- **Direct charges, refunds and payouts** in Stripe. There are no tools for them.
- **Deleting** production resources (Vercel projects, Stripe products, Figma variables, repositories). There are no tools for this. Rollbacks archive or revert.
