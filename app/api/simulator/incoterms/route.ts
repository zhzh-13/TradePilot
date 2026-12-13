import { z } from "zod";
import { callAiJson } from "@/lib/ai-client";
import { isLlmConfigured } from "@/lib/llm";
import { CASES } from "@/lib/data/incotermsCases";
import { EVENTS, getFees, type RiskId } from "@/lib/rules/incoterms";
import { gradeIncoterms } from "@/lib/rules/incotermsAnswers";

const requestSchema = z.object({
  id: z.string().max(4),
  point: z.enum([...Object.keys(EVENTS) as RiskId[], "clarify"]),
  fees: z.array(z.string().max(30)).min(1).max(30).optional(),
  coach: z.boolean().optional(),
}).strict();

export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null)).data;
  const item = CASES.find(c => c.id === input?.id);
  const reject = () => Response.json({ error: "请核对本题选项。" }, { status: 400 });
  if (!input || !item || input.coach && !input.fees) return reject();
  const menu = getFees(item.rawTerm, { mode: item.mode });
  const chosen = menu.filter(fee => input.fees?.includes(fee.id)).map(fee => fee.id);
  if (chosen.length !== (input.fees?.length ?? 0)) return reject();
  const { risk, answer, missingFees } = gradeIncoterms(item.id, { riskId: input.point, feeIds: chosen });
  const result = {
    id: item.id, risk, correct: answer.riskId, explanation: answer.explanation,
    evidence: answer.evidence, nodeEvidence: answer.nodeEvidence,
  };
  // Return only the submitted step. Do not send a fee key or sample reply with the first decision.
  if (!input.fees) return Response.json(result);
  const extra = chosen.filter(id => !answer.feeIds.includes(id));
  let focus: number | null = null;
  if (input.coach && (request.headers.get("x-user-llm-key")?.trim() || isLlmConfigured())) {
    // Limit the model to selecting a verified teaching point. No free-form prices, drafts or scores.
    try {
      const ai = await callAiJson({
        request, timeoutMs: 6500, maxTokens: 80,
        system: 'You are a freight tutor. Choose the best focus for this student. Reply only with JSON {"focus": index}, a zero-based index in checks.',
        user: JSON.stringify({ question: item.question, checks: answer.checks, risk, missingFees, extra }),
      });
      if (ai.ok) focus = z.object({ focus: z.number().int().min(0).max(answer.checks.length - 1) }).strict()
        .safeParse(ai.data).data?.focus ?? null;
    } catch { /* Always retain the deterministic exercise. */ }
  }
  return Response.json({ ...result, details: { missingFees, extra, checks: answer.checks, reply: answer.reply, focus } });
}
