import { describe, expect, it } from "vitest";
import { hostProcessEnv, hostStartCommand, previewDbName } from "../../src/preview/host.js";

describe("host preview", () => {
  it("points the start command at this machine and the published port", () => {
    expect(hostStartCommand("npx next dev -H 0.0.0.0 -p 3000", 41007)).toBe("npx next dev -H 127.0.0.1 -p 41007");
    expect(hostStartCommand("npx vite --host 0.0.0.0 --port 5173 --strictPort", 41008)).toBe("npx vite --host 127.0.0.1 --port 41008 --strictPort");
    expect(hostStartCommand("npm run dev", 41009)).toBe("npm run dev");
  });

  it("names the throwaway database from the preview id", () => {
    expect(previewDbName("d36a39f1-5b20-467f-88d6-9db9adc1b797")).toBe("vsos_pv_d36a39f1");
  });

  it("does not pass studio secrets to the app process", () => {
    const previous = process.env.ORCHESTRATOR_API_KEY;
    const database = process.env.DATABASE_URL;
    process.env.ORCHESTRATOR_API_KEY = "studio-secret";
    process.env.DATABASE_URL = "postgres://studio/vsos";
    try {
      const plain = hostProcessEnv({ PORT: "41007" });
      expect(plain.ORCHESTRATOR_API_KEY).toBeUndefined();
      expect(plain.DATABASE_URL).toBeUndefined();
      expect(plain.PORT).toBe("41007");
      expect(plain.PATH).toBeTruthy();
      expect(hostProcessEnv({ DATABASE_URL: "postgres://preview/vsos_pv_aaaaaaaa" }).DATABASE_URL).toBe("postgres://preview/vsos_pv_aaaaaaaa");
    } finally {
      if (previous === undefined) delete process.env.ORCHESTRATOR_API_KEY;
      else process.env.ORCHESTRATOR_API_KEY = previous;
      if (database === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = database;
    }
  });
});
