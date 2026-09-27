import { and, eq, isNull } from "drizzle-orm";
import type { IntegrationId } from "@vsos/shared";
import { integrationConnections, type Database } from "@vsos/db";
import { AppError } from "../errors.js";
import { maskSecret, type Vault } from "./vault.js";
import type { Credentials, IntegrationDefinition } from "./types.js";

export interface ResolvedConnection {
  creds: Credentials;
  settings: Record<string, unknown>;
  /** Where the credentials came from; null → not connected. */
  source: "venture" | "studio" | "env" | null;
  missing: string[];
}

/**
 * Credential resolution order: venture vault → studio vault → environment variables.
 * Credentials are decrypted only here, just before execution, and never leave the orchestrator.
 */
export class ConnectionService {
  constructor(
    private readonly db: Database,
    private readonly vault: Vault,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  private async row(integration: IntegrationId, productId: string | null) {
    const [row] = await this.db
      .select()
      .from(integrationConnections)
      .where(and(eq(integrationConnections.integration, integration), productId ? eq(integrationConnections.productId, productId) : isNull(integrationConnections.productId)));
    return row;
  }

  async resolve(def: IntegrationDefinition, productId: string | null): Promise<ResolvedConnection> {
    const candidates = [productId ? await this.row(def.id, productId) : undefined, await this.row(def.id, null)];
    for (const [i, row] of candidates.entries()) {
      if (!row?.credentialsEnc || row.status === "disconnected" || !this.vault.available) continue;
      const creds = this.vault.decrypt(row.credentialsEnc);
      const missing = def.credentials.filter((c) => c.required && !creds[c.key]).map((c) => c.key);
      if (missing.length === 0) return { creds, settings: { ...def.defaultSettings, ...row.settings }, source: i === 0 && productId ? "venture" : "studio", missing };
    }
    const envCreds: Credentials = {};
    for (const c of def.credentials) if (c.env && this.env[c.env]) envCreds[c.key] = this.env[c.env]!;
    const missing = def.credentials.filter((c) => c.required && !envCreds[c.key]).map((c) => c.key);
    // Integrations with no required credentials (e.g. the local Docker sandbox) are available from the environment.
    if (missing.length === 0) return { creds: envCreds, settings: { ...def.defaultSettings }, source: "env", missing };
    return { creds: {}, settings: { ...def.defaultSettings }, source: null, missing };
  }

  /** Stores (or replaces) credentials. Validates required fields and formats; secrets are encrypted. */
  async save(def: IntegrationDefinition, productId: string | null, creds: Credentials, settings: Record<string, unknown>) {
    const clean: Credentials = {};
    for (const spec of def.credentials) {
      const v = creds[spec.key]?.trim();
      if (!v) {
        if (spec.required) throw new AppError(`${spec.label} is required`, "validation_error", 400);
        continue;
      }
      if (spec.pattern && !spec.pattern.test(v)) throw new AppError(`${spec.label} does not look valid`, "validation_error", 400);
      clean[spec.key] = v;
    }
    const hints = Object.fromEntries(def.credentials.filter((s) => clean[s.key]).map((s) => [s.key, s.secret ? maskSecret(clean[s.key]!) : clean[s.key]!]));
    const values = {
      productId,
      integration: def.id,
      status: "connected" as const,
      credentialsEnc: this.vault.encrypt(clean),
      hints,
      settings: { ...def.defaultSettings, ...settings },
      lastError: null,
    };
    const existing = await this.row(def.id, productId);
    if (existing) await this.db.update(integrationConnections).set(values).where(eq(integrationConnections.id, existing.id));
    else await this.db.insert(integrationConnections).values(values);
  }

  async disconnect(def: IntegrationDefinition, productId: string | null) {
    const existing = await this.row(def.id, productId);
    if (existing) {
      await this.db
        .update(integrationConnections)
        .set({ status: "disconnected", credentialsEnc: null, hints: {} })
        .where(eq(integrationConnections.id, existing.id));
    }
  }

  async recordCheck(def: IntegrationDefinition, productId: string | null, ok: boolean, detail: string) {
    const existing = await this.row(def.id, productId);
    if (existing) {
      await this.db
        .update(integrationConnections)
        .set({ status: ok ? "connected" : "error", lastCheckedAt: new Date(), lastError: ok ? null : detail })
        .where(eq(integrationConnections.id, existing.id));
    }
  }

  async list(productId: string | null) {
    const rows = await this.db.select().from(integrationConnections);
    return rows
      .filter((r) => r.productId === productId || r.productId === null)
      .map(({ credentialsEnc: _secret, ...r }) => ({ ...r, hasCredentials: !!_secret }));
  }
}
