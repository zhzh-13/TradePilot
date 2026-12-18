import assert from "node:assert/strict";
import test from "node:test";
import { chargeableWeightSnippet, insertChineseSnippet, insertEnglishSnippet } from "../lib/desk-draft";
import { jfkExperienceByTopic, jfkExperienceReply, removePackingExperienceReplies } from "../lib/jfk-experiences";
import { matchesJfkExperiencePacking } from "../lib/jfk-experience-evidence";
import { analyzeLocally } from "../lib/rules/inquiry-check";
import { packingText } from "../app/desk/demo-packing";

const analysis = analyzeLocally({ body: [
  "Air freight to JFK",
  "127 x 55 x 115 CM - 147 kgs",
  "201 x 64 x 69 CM - 165 kgs",
  "Total: 2 packages / 312 kgs gross",
].join("\n") });

test("complete air freight details use the reviewed reply and retain edits, A1 and signatures once", () => {
  const { en, zh } = chargeableWeightSnippet(analysis);
  assert.equal(en, "We will verify the chargeable weight based on the gross weight and outer dimensions of the two packages provided, and confirm the applicable rate break and rounding rules with the airline. The final chargeable weight will be subject to reweighing and remeasurement upon cargo acceptance.");
  assert.equal(zh, "我们将根据您提供的两件货物的实际毛重及外包装尺寸核算计费重量，并向航司确认适用的运价档位及进位规则。最终计费重量以实际收货复磅、复尺结果为准。");
  for (const [insert, phrase, body, signature] of [
    [insertEnglishSnippet, en, "My edit.\nA1: please confirm the alloy.", "Best regards, Sam"],
    [insertChineseSnippet, zh, "手改。\nA1 请提供材质证明。", "顺祝商祺！小李"],
  ] as const) {
    const actual = insert(body + "\n\n" + signature, phrase);
    assert.equal(actual, body + "\n\n" + phrase + "\n\n" + signature);
    assert.equal(insert(actual, phrase), actual);
  }
});

test("JFK references keep their original source and the first reply omits the optional commitment", () => {
  const sources = Object.values(jfkExperienceByTopic);
  assert.equal(sources.length, 4);
  for (const article of sources) {
    assert.ok(article?.author && article.title && article.summary && article.application && article.note);
    assert.match(article.url, /^https:\/\/www\.zhihu\.com\/en\/(?:answer|article)\/\d+$/);
  }
  const reply = jfkExperienceReply(jfkExperienceByTopic.first_reply!);
  assert.match(reply.en, /KJ and D0/);
  assert.match(reply.zh, /分别向 KJ 和 D0/);
  assert.doesNotMatch(reply.en, /today/);
  assert.doesNotMatch(reply.zh, /今天/);
});

test("JFK experience requires the full packing evidence, including in restored sessions", async () => {
  const file = new File([packingText], "JFK copy.txt", { type: "text/plain" });
  const attachment = { file, result: { name: file.name, kind: "txt", status: "parsed", source: "text", extracted_chars: packingText.length } as const,
    complianceText: packingText, manualText: "" };
  assert.equal(await matchesJfkExperiencePacking(attachment), true);
  const restored = { ...attachment, restored: true, complianceText: "[附件: JFK copy.pdf · 第 1 页]\n" + packingText };
  assert.equal(await matchesJfkExperiencePacking(restored), true);
  assert.equal(await matchesJfkExperiencePacking({ ...restored, complianceText: restored.complianceText.replace("40 pcs", "41 pcs") }), false);
  assert.equal(await matchesJfkExperiencePacking({ ...attachment, manualText: packingText }), false);
  assert.equal(await matchesJfkExperiencePacking({ ...attachment, result: { ...attachment.result, status: "partial" } }), false);
});

test("removing JFK packing advice keeps manual edits, the quote and both signatures", () => {
  const motor = jfkExperienceReply(jfkExperienceByTopic.jfk_motor!);
  const remote = jfkExperienceReply(jfkExperienceByTopic.jfk_remote!);
  const edits = { en: "My edits.\r\n\r\nBest regards", zh: "手改保留。\n\n顺祝商祺！" };
  const withMotor = { en: insertEnglishSnippet(edits.en, motor.en), zh: insertChineseSnippet(edits.zh, motor.zh) };
  const withRemote = { en: insertEnglishSnippet(withMotor.en, remote.en), zh: insertChineseSnippet(withMotor.zh, remote.zh) };
  assert.deepEqual(removePackingExperienceReplies(withRemote), edits);
});

test("chargeable weight only asks for absent evidence and follows the current package count", () => {
  const other = analyzeLocally({ body: "Air freight from PVG to SFO. 3 cartons, 120 kg gross, 40x50x60 cm each." });
  assert.match(chargeableWeightSnippet(other).en, /3 packages/);
  const noWeight = chargeableWeightSnippet({ ...other, gross_weight: null });
  assert.match(noWeight.zh, /总毛重/);
  assert.doesNotMatch(noWeight.zh, /件数|尺寸|两件/);
  const one = chargeableWeightSnippet({ ...other, pieces: { value: 1, evidence_text: "1 carton" } });
  assert.match(one.en, /the package provided/);
  const noSizes = chargeableWeightSnippet({ ...analysis, packages: analysis.packages?.slice(0, 1) });
  assert.match(noSizes.zh, /尺寸/);
  assert.doesNotMatch(noSizes.zh, /件数|毛重|两件/);
  const conflict = chargeableWeightSnippet({ ...analysis, warnings: [{ code: "packing_mismatch", message: "待核", evidence_text: null }] });
  assert.match(conflict.zh, /差异/);
  assert.doesNotMatch(conflict.en, /two packages/);
});
