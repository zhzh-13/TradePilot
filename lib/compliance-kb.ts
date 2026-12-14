import "server-only";
import raw from "../data/compliance-kb.json";
import { ComplianceKnowledgeSchema } from "../shared/schema";

const knowledge = ComplianceKnowledgeSchema.parse(raw);

export const publicCompliance = [
  ...knowledge.policies.map(entry => ({ ...entry, kind: "policy" as const })),
  ...knowledge.laws.map(entry => ({ ...entry, kind: "policy" as const })),
  ...knowledge.cases.map(entry => ({ ...entry, kind: "case" as const })),
].filter(entry => entry.review_status === "approved_public").map(entry => ({
  id: entry.id, title: entry.title, agency: entry.agency, jurisdiction: entry.jurisdiction, summary: entry.summary,
  as_of_date: entry.as_of_date, official_sources: entry.official_sources, kind: entry.kind,
  published_on: entry.published_on ?? null, effective_from: entry.effective_from ?? null,
  effective_until: entry.effective_until ?? null, timezone: entry.timezone ?? null, version_notes: entry.version_notes,
  citation: entry.kind === "policy" ? entry.citation : undefined, actor: entry.actor, event_status: entry.event_status,
}));

export type PublicCompliance = typeof publicCompliance[number];
