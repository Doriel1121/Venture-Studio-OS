import type { IncidentFix } from "./schema.js";

const fence = (lang: string, body: string) => "```" + lang + "\n" + body + "\n```";
const lang = (path: string) => path.split(".").pop() ?? "";

export function renderIncidentFix(o: IncidentFix): string {
  const t = o.triage;
  const r = o.rootCause;
  return [
    `# Incident fix: ${o.pullRequest.title}`,
    `Severity **${t.severity}** · fix risk **${o.riskLevel}** · root-cause confidence **${r.confidence}**${t.isRegression ? " · **regression**" : ""}`,
    "",
    "## Impact",
    t.userImpact,
    "",
    `Blast radius: ${t.blastRadius}`,
    "",
    "## Root cause",
    r.summary,
    "",
    r.mechanism,
    "",
    ...r.evidence.flatMap((e) => [`**\`${e.file}\`**: ${e.why}`, fence(lang(e.file), e.excerpt), ""]),
    "## Reproduction (must fail before the fix)",
    `\`${o.reproduction.testPath}\` (${o.reproduction.framework}) · run with \`${o.reproduction.command.command}\``,
    "",
    o.reproduction.failsBecause,
    "",
    fence(lang(o.reproduction.testPath), o.reproduction.content),
    "",
    "## Fix",
    o.fix.summary,
    "",
    ...o.fix.files.flatMap((f) => [`### ${f.action} \`${f.path}\``, f.purpose, ...(f.content ? [fence(lang(f.path), f.content)] : []), ""]),
    "## Checks after the fix",
    ...o.checks.map((c) => `- ${c.purpose}: \`${c.command}\` in \`${c.workingDirectory}\``),
    "",
    "## Verification in production",
    `${o.verification.successCriteria} Watch for ${o.verification.watchHours} h: ${o.verification.signals.join("; ")}.`,
    "",
    "## Rollback",
    ...o.rollback.steps.map((s, i) => `${i + 1}. ${s}`),
    ...(o.followUps.length ? ["", "## Follow-ups (not in this fix)", ...o.followUps.map((f) => `- ${f}`)] : []),
    "",
    `Pull request \`${o.pullRequest.branch}\` → \`${o.pullRequest.baseBranch}\` (draft; a human merges).`,
  ].join("\n");
}
