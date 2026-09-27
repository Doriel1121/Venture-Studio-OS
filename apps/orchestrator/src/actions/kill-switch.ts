import { eq } from "drizzle-orm";
import { systemSettings, type Database } from "@vsos/db";

const KEY = "actions.kill_switch";

export interface KillSwitchState {
  engaged: boolean;
  reason: string | null;
  changedAt: string | null;
}

/**
 * Global emergency stop for real-world actions. While engaged, every action is denied (reads included),
 * agents still think and write artifacts, and nothing leaves the studio. Checked on every single call (no cache),
 * so engaging it takes effect immediately across all workers.
 */
export class KillSwitch {
  constructor(private readonly db: Database) {}

  async state(): Promise<KillSwitchState> {
    const [row] = await this.db.select().from(systemSettings).where(eq(systemSettings.key, KEY));
    const v = (row?.value ?? {}) as Partial<KillSwitchState>;
    return { engaged: v.engaged === true, reason: v.reason ?? null, changedAt: v.changedAt ?? null };
  }

  async set(engaged: boolean, reason: string | null): Promise<KillSwitchState> {
    const value = { engaged, reason, changedAt: new Date().toISOString() };
    await this.db
      .insert(systemSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value } });
    return value;
  }
}
