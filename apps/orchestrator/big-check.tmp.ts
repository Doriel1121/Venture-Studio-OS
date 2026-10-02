import { CohereClientV2 } from "cohere-ai";

const client = new CohereClientV2({ token: process.env.COHERE_API_KEY ?? "" });
const block = (n: number) => Array.from({ length: n }, (_, i) => `Requirement R${i}: links must be validated, shortened with a 7-character code, redirect with 302, log a click with hashed IP and day bucket ${i % 7}, and show stats per day for 7 days.`).join("\n");
const schema = { type: "object", properties: { files: { type: "array", items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } }, required: ["files"] };
void (async () => {
  for (const [label, n, budget] of [["~60k chars", 400, 3000], ["~220k chars", 1450, 3000], ["~220k chars", 1450, 1000]] as const) {
    const t0 = Date.now();
    const ac = new AbortController();
    const stream = await client.chatStream(
      {
        model: "command-a-plus-05-2026",
        messages: [
          { role: "system", content: "You are a senior engineer. Answer with JSON only." },
          { role: "user", content: `${block(n)}\n\nWrite 2 Next.js files: app/page.tsx (links list page) and app/layout.tsx. About 40 lines each. Respond with a single JSON object.` },
        ],
        maxTokens: 20_000,
        temperature: 0.2,
        responseFormat: { type: "json_object", jsonSchema: schema },
        thinking: { type: "enabled", tokenBudget: budget },
      },
      { abortSignal: ac.signal },
    );
    let thinking = 0, text = 0, finish = "aborted";
    try {
      for await (const e of stream) {
        if (e.type === "content-delta") {
          thinking += (e.delta?.message?.content?.thinking ?? "").length;
          text += (e.delta?.message?.content?.text ?? "").length;
          if (thinking > budget * 3.5 * 4 && text === 0) {
            ac.abort();
            break;
          }
        } else if (e.type === "message-end") finish = String(e.delta?.finishReason);
      }
    } catch {}
    console.log(`${label} budget ${budget}: ${finish} thinking≈${Math.round(thinking / 3.5)}tok text≈${Math.round(text / 3.5)}tok ${Math.round((Date.now() - t0) / 1000)}s`);
  }
})().catch((e: Error) => console.log("error", e.message.slice(0, 300)));
