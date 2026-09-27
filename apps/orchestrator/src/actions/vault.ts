import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../errors.js";
import type { Credentials } from "./types.js";

/**
 * Encrypts integration credentials at rest with AES-256-GCM (authenticated: tampering is detected).
 * The master key comes from VAULT_KEY (32 bytes, base64). Generate one with `pnpm --filter @vsos/orchestrator vault:keygen`.
 * Format: v1.<iv b64>.<tag b64>.<ciphertext b64>
 */
export class Vault {
  private readonly key: Buffer | null;

  constructor(base64Key: string | undefined) {
    if (!base64Key) {
      this.key = null;
      return;
    }
    const key = Buffer.from(base64Key, "base64");
    if (key.length !== 32) throw new Error("VAULT_KEY must be 32 bytes, base64-encoded");
    this.key = key;
  }

  get available(): boolean {
    return this.key !== null;
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new AppError("VAULT_KEY is not set: credentials cannot be stored. Use environment variables or set VAULT_KEY.", "vault_unavailable", 412);
    }
    return this.key;
  }

  encrypt(creds: Credentials): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.requireKey(), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(creds), "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
  }

  decrypt(payload: string): Credentials {
    const [version, iv, tag, data] = payload.split(".");
    if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognized vault payload");
    const decipher = createDecipheriv("aes-256-gcm", this.requireKey(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const text = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
    return JSON.parse(text) as Credentials;
  }
}

/** "ghp_abcdef123456" → "ghp_…3456". Never reveals more than 4 trailing characters. */
export function maskSecret(value: string): string {
  if (value.length <= 8) return "••••";
  const prefix = /^[a-z]{2,5}_/i.exec(value)?.[0] ?? "";
  return `${prefix}…${value.slice(-4)}`;
}

export function generateVaultKey(): string {
  return randomBytes(32).toString("base64");
}
