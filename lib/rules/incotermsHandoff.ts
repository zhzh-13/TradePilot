import { insertEnglishSnippet } from "../desk-draft";
import type { SimulatorState } from "../../shared/schema";

export const NEGOTIATION_LIMIT = 1600;
export const ASK_HANDOVER = "Could you confirm the agreed Incoterm, named place, exact handover point and which origin charges have already been paid?";
const ASK_EVIDENCE = "Could you confirm the precise handover point, the evidence of delivery and which origin charges have already been paid?";

export function negotiationIdentity(scenario: {
  id: string; as_of: string; version?: string | number; order_id?: string; inquiry_id?: string;
}) {
  return {
    scenarioId: scenario.id,
    orderId: scenario.order_id ?? scenario.inquiry_id ?? null,
    version: String(scenario.version ?? scenario.as_of),
  };
}

export type NegotiationSource = ReturnType<typeof negotiationIdentity> & {
  initialFields: SimulatorState["known_fields"];
};

export function handoffOffer(source: NegotiationSource, revision: symbol, known = source.initialFields) {
  return {
    scenarioId: source.scenarioId, orderId: source.orderId, version: source.version,
    // The revision and confirmed facts never enter history, local storage or an AI request.
    revision, facts: JSON.stringify(known),
    question: known.incoterm?.value ? ASK_EVIDENCE : ASK_HANDOVER,
  };
}

export type HandoffOffer = ReturnType<typeof handoffOffer>;
export type Adoption = "stale" | "tooLong" | "duplicate" | "inserted";
export interface NegotiationPort {
  capture(): HandoffOffer | null;
  adopt(offer: HandoffOffer): Adoption;
}

export function mergeHandoff(draft: string, offer: HandoffOffer, current: HandoffOffer | null):
  { draft: string; status: Adoption } {
  if (!current || !current.scenarioId || !current.version || current.revision !== offer.revision
    || current.scenarioId !== offer.scenarioId || current.orderId !== offer.orderId
    || current.version !== offer.version || current.facts !== offer.facts || current.question !== offer.question) {
    return { draft, status: "stale" };
  }
  // Use the current source, never an exercise answer or caller-provided text.
  const next = insertEnglishSnippet(draft, current.question);
  if (next.length > NEGOTIATION_LIMIT) return { draft, status: "tooLong" };
  return { draft: next, status: next === draft ? "duplicate" : "inserted" };
}
