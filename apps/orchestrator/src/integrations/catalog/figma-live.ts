import type { AnyToolDefinition, Credentials } from "../../actions/types.js";

const API = "https://api.figma.com";

export class FigmaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function figmaClient(creds: Credentials, fetchImpl: typeof fetch = fetch) {
  return async function fg<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { "X-Figma-Token": creds.token ?? "", Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { err?: string; message?: string } | null;
      const msg = data?.err ?? data?.message ?? res.statusText;
      if (res.status === 403 && path.includes("/variables")) throw new FigmaError(403, "Figma variables need the Enterprise plan (and a token with the Variables scope). Use source \"styles\" instead.");
      if (res.status === 404) throw new FigmaError(404, "Figma file not found, or the token cannot open it (share the file with this account).");
      throw new FigmaError(res.status, `Figma ${method} ${path.split("?")[0]} → ${res.status}: ${msg}`);
    }
    return (await res.json()) as T;
  };
}

/** figma.com/design/<key>/… · figma.com/file/<key>/… · a bare key → the key. */
export function figmaFileKey(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  const m = /figma\.com\/(?:design|file|proto|board)\/([A-Za-z0-9]{10,64})/.exec(raw);
  if (m?.[1]) return m[1];
  return /^[A-Za-z0-9]{10,64}$/.test(raw) ? raw : null;
}

type Rgba = { r: number; g: number; b: number; a?: number };
const channel = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
export const rgbaToHex = (c: Rgba) => `#${channel(c.r)}${channel(c.g)}${channel(c.b)}${c.a !== undefined && c.a < 1 ? channel(c.a) : ""}`.toUpperCase();
export function hexToRgba(hex: string): Rgba {
  const h = hex.replace("#", "");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}

type Token = { name: string; type: "color" | "float" | "string" | "boolean"; value: string | number | boolean; mode: string };

interface LocalVariables {
  meta: {
    variableCollections: Record<string, { id: string; name: string; modes: Array<{ modeId: string; name: string }>; defaultModeId: string }>;
    variables: Record<string, { id: string; name: string; variableCollectionId: string; resolvedType: "COLOR" | "FLOAT" | "STRING" | "BOOLEAN"; valuesByMode: Record<string, unknown> }>;
  };
}

const TYPE_OF = { COLOR: "color", FLOAT: "float", STRING: "string", BOOLEAN: "boolean" } as const;
const FIGMA_TYPE = { color: "COLOR", float: "FLOAT", string: "STRING", boolean: "BOOLEAN" } as const;

function variableValue(type: Token["type"], raw: unknown): Token["value"] | null {
  if (raw && typeof raw === "object" && (raw as { type?: string }).type === "VARIABLE_ALIAS") return null;
  if (type === "color" && raw && typeof raw === "object") return rgbaToHex(raw as Rgba);
  if (type === "float" && typeof raw === "number") return Math.round(raw * 1000) / 1000;
  if (type === "string" && typeof raw === "string") return raw;
  if (type === "boolean" && typeof raw === "boolean") return raw;
  return null;
}

export function withFigmaLive(tools: AnyToolDefinition[], fetchImpl: typeof fetch = fetch): AnyToolDefinition[] {
  const live: Record<string, AnyToolDefinition["execute"]> = {
    "figma.read_file_tokens": async (i: { fileKey: string; source: "styles" | "variables" }, ctx) => {
      const fg = figmaClient(ctx.creds, fetchImpl);
      const file = await fg<{ name: string; styles?: Record<string, { name: string; styleType: string }> }>("GET", `/v1/files/${i.fileKey}?depth=1`);
      const tokens: Token[] = [];
      if (i.source === "variables") {
        const vars = await fg<LocalVariables>("GET", `/v1/files/${i.fileKey}/variables/local`);
        for (const v of Object.values(vars.meta.variables)) {
          const col = vars.meta.variableCollections[v.variableCollectionId];
          const type = TYPE_OF[v.resolvedType];
          for (const [modeId, raw] of Object.entries(v.valuesByMode)) {
            const value = variableValue(type, raw);
            if (value === null) continue;
            tokens.push({ name: v.name, type, value, mode: col?.modes.find((m) => m.modeId === modeId)?.name ?? "Default" });
          }
        }
      } else {
        // Local styles (in the file) plus published library styles; values come from the style nodes.
        const published = await fg<{ meta: { styles: Array<{ node_id: string; name: string; style_type: string }> } }>("GET", `/v1/files/${i.fileKey}/styles`).catch(() => ({ meta: { styles: [] } }));
        const styles = new Map<string, { name: string; type: string }>();
        for (const [id, s] of Object.entries(file.styles ?? {})) styles.set(id, { name: s.name, type: s.styleType });
        for (const s of published.meta.styles) styles.set(s.node_id, { name: s.name, type: s.style_type });
        const wanted = [...styles.entries()].filter(([, s]) => s.type === "FILL" || s.type === "TEXT").slice(0, 300);
        for (let k = 0; k < wanted.length; k += 100) {
          const ids = wanted.slice(k, k + 100).map(([id]) => id);
          const nodes = await fg<{ nodes: Record<string, { document?: { fills?: Array<{ type: string; color?: Rgba; opacity?: number; visible?: boolean }>; style?: { fontFamily?: string; fontSize?: number; fontWeight?: number; lineHeightPx?: number } } } | null> }>("GET", `/v1/files/${i.fileKey}/nodes?ids=${encodeURIComponent(ids.join(","))}`);
          for (const [id, s] of wanted.slice(k, k + 100)) {
            const doc = nodes.nodes[id]?.document;
            if (!doc) continue;
            const name = s.name.replace(/\s*\/\s*/g, "/");
            if (s.type === "FILL") {
              const fill = doc.fills?.find((f) => f.type === "SOLID" && f.visible !== false && f.color);
              if (fill?.color) tokens.push({ name: `color/${name}`, type: "color", value: rgbaToHex({ ...fill.color, a: (fill.color.a ?? 1) * (fill.opacity ?? 1) }), mode: "Default" });
            } else if (doc.style) {
              if (doc.style.fontFamily) tokens.push({ name: `font/${name}/family`, type: "string", value: doc.style.fontFamily, mode: "Default" });
              if (doc.style.fontSize) tokens.push({ name: `font/${name}/size`, type: "float", value: doc.style.fontSize, mode: "Default" });
              if (doc.style.fontWeight) tokens.push({ name: `font/${name}/weight`, type: "float", value: doc.style.fontWeight, mode: "Default" });
              if (doc.style.lineHeightPx) tokens.push({ name: `font/${name}/line-height`, type: "float", value: Math.round(doc.style.lineHeightPx * 100) / 100, mode: "Default" });
            }
          }
        }
      }
      return { fileKey: i.fileKey, fileName: file.name, source: i.source, tokens, simulated: false };
    },

    "figma.push_design_tokens": async (i: { fileKey: string; collectionName: string; tokens: Token[] }, ctx) => {
      const fg = figmaClient(ctx.creds, fetchImpl);
      const current = await fg<LocalVariables>("GET", `/v1/files/${i.fileKey}/variables/local`);
      const existingCol = Object.values(current.meta.variableCollections).find((c) => c.name === i.collectionName);
      const colId = existingCol?.id ?? "tmp:collection";
      const modeNames = [...new Set(i.tokens.map((t) => t.mode))];
      const variableCollections: unknown[] = [];
      const variableModes: unknown[] = [];
      const modeIdByName = new Map<string, string>(existingCol?.modes.map((m) => [m.name, m.modeId]) ?? []);
      if (!existingCol) {
        variableCollections.push({ action: "CREATE", id: colId, name: i.collectionName, initialModeId: "tmp:mode:0" });
        variableModes.push({ action: "UPDATE", id: "tmp:mode:0", name: modeNames[0], variableCollectionId: colId });
        modeIdByName.set(modeNames[0]!, "tmp:mode:0");
      }
      modeNames.forEach((name, idx) => {
        if (modeIdByName.has(name)) return;
        const tmp = `tmp:mode:${idx + 1}`;
        variableModes.push({ action: "CREATE", id: tmp, name, variableCollectionId: colId });
        modeIdByName.set(name, tmp);
      });

      const inCollection = Object.values(current.meta.variables).filter((v) => v.variableCollectionId === existingCol?.id);
      const byName = new Map(inCollection.map((v) => [v.name, v]));
      const variables: unknown[] = [];
      const variableModeValues: unknown[] = [];
      const previousValues: Record<string, string | number | boolean | null> = {};
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      const newIds = new Map<string, string>();
      for (const t of i.tokens) {
        const existing = byName.get(t.name);
        let varId = existing?.id ?? newIds.get(t.name);
        if (!varId) {
          varId = `tmp:var:${newIds.size}`;
          newIds.set(t.name, varId);
          variables.push({ action: "CREATE", id: varId, name: t.name, variableCollectionId: colId, resolvedType: FIGMA_TYPE[t.type] });
        }
        const modeId = modeIdByName.get(t.mode)!;
        const before = existing ? variableValue(t.type, existing.valuesByMode[modeId]) : null;
        if (existing) previousValues[`${t.name}@${t.mode}`] = before;
        if (existing && before === t.value) {
          unchanged++;
          continue;
        }
        if (existing) updated++;
        else created++;
        variableModeValues.push({ variableId: varId, modeId, value: t.type === "color" ? hexToRgba(String(t.value)) : t.value });
      }
      const res = await fg<{ meta?: { tempIdToRealId?: Record<string, string> } }>("POST", `/v1/files/${i.fileKey}/variables`, { variableCollections, variableModes, variables, variableModeValues });
      const realCol = existingCol?.id ?? res.meta?.tempIdToRealId?.[colId] ?? colId;
      return { collectionId: realCol, created, updated, unchanged, previousValues, simulated: false };
    },
  };
  return tools.map((t) => (live[t.id] ? { ...t, execute: live[t.id] } : t));
}

/** The CDO's design tokens as Figma variables: colors in a Light/Dark collection, the rest in one Default-mode collection. */
export function cdoTokensForFigma(tokens: {
  colors?: Array<{ name: string; lightHex: string; darkHex: string }>;
  spacing?: Array<{ name: string; px: number }>;
  radii?: Array<{ name: string; px: number }>;
  typography?: Array<{ name: string; sizePx: number; lineHeightPx: number; weight: number }>;
  fontFamilies?: Array<{ id: string; name: string }>;
}): { colors: Token[]; scale: Token[] } {
  const slash = (n: string) => n.replace(/\./g, "/").replace(/[^A-Za-z0-9 _./-]/g, "-").slice(0, 120);
  const okHex = (h: string) => /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h);
  const colors: Token[] = (tokens.colors ?? []).flatMap((c) => [
    ...(okHex(c.lightHex) ? [{ name: slash(c.name), type: "color" as const, value: c.lightHex.toUpperCase(), mode: "Light" }] : []),
    ...(okHex(c.darkHex) ? [{ name: slash(c.name), type: "color" as const, value: c.darkHex.toUpperCase(), mode: "Dark" }] : []),
  ]);
  const scale: Token[] = [
    ...(tokens.spacing ?? []).map((s) => ({ name: slash(s.name), type: "float" as const, value: s.px, mode: "Default" })),
    ...(tokens.radii ?? []).map((r) => ({ name: slash(r.name), type: "float" as const, value: r.px, mode: "Default" })),
    ...(tokens.typography ?? []).flatMap((t) => [
      { name: `${slash(t.name)}/size`, type: "float" as const, value: t.sizePx, mode: "Default" },
      { name: `${slash(t.name)}/line-height`, type: "float" as const, value: t.lineHeightPx, mode: "Default" },
      { name: `${slash(t.name)}/weight`, type: "float" as const, value: t.weight, mode: "Default" },
    ]),
    ...(tokens.fontFamilies ?? []).map((f) => ({ name: `font/${slash(f.id)}`, type: "string" as const, value: f.name, mode: "Default" })),
  ];
  return { colors: colors.slice(0, 500), scale: scale.slice(0, 500) };
}
