import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { afterEach, beforeEach, type TestContext } from "node:test";
import { createJiti } from "jiti";
import { workspaceTourSeenKey, workspaceTourSteps } from "../components/workspace-tour-steps";
import type { DemoOrder } from "../shared/schema";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST } = await jiti.import<typeof import("../app/api/ai/assist/route")>("../app/api/ai/assist/route");
const { computeTourDockOffset, fitDockOffset, readDockyContext } =
  await jiti.import<typeof import("../components/docky-context")>("../components/docky-context");
const { safeDockySummary } = await jiti.import<typeof import("../lib/docky-privacy")>("../lib/docky-privacy");

test("API setup remains manual and workspace guides support per-page reopening and dismissal", () => {
  const settings = readFileSync(new URL("../components/api-settings.tsx", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../components/workspace-tour.tsx", import.meta.url), "utf8");
  const targets = [...settings.matchAll(/target: "([^"]+)"/g)].map(([, target]) => target);
  assert.deepEqual(targets, ["api-intro", "api-provider-fields", "api-key-field", "api-vision-fields", "api-settings-actions"]);
  for (const target of targets) assert.ok(settings.includes('data-tour-target="' + target + '"'), target);
  assert.match(settings, /const \[tourOpen, setTourOpen\] = useState\(false\)/);
  assert.match(settings, /onClick=\{\(\) => openSettings\(true\)\}/);
  assert.match(settings, /onClick=\{\(\) => setTourOpen\(true\)\}/);
  assert.match(settings, /\{open && tourOpen && <SpotlightTour/);
  assert.doesNotMatch(settings, /tradepilot\.tour\./);
  assert.match(workspace, /<PageTour key=\{route\} route=\{route\}/);
  assert.match(workspace, /onClose=\{close\} onSkip=\{close\}/);
});

test("workspace guide dismissal keys are specific to the current version and page", () => {
  assert.equal(workspaceTourSeenKey("desk"), "tradepilot.tour.desk.v2.seen");
  assert.equal(workspaceTourSeenKey("simulator"), "tradepilot.tour.simulator.v2.seen");
  assert.equal(workspaceTourSeenKey("hub"), "tradepilot.tour.hub.v2.seen");
  assert.equal(workspaceTourSeenKey("timeline"), "tradepilot.tour.timeline.v2.seen");

  const workspace = readFileSync(new URL("../components/workspace-tour.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(workspace, /tradepilot\.tour\.skip_all|removeItem|\.clear\(/);
});

test("workspace guides choose available steps for the current business view", () => {
  const guide = (route: Parameters<typeof workspaceTourSteps>[0], ...targets: string[]) =>
    workspaceTourSteps(route, target => targets.includes(target));
  const desk = ["desk-inquiry", "desk-submit", "desk-routes"];
  assert.deepEqual(guide("desk", ...desk).map(s => s.target), desk);
  const parsed = [...desk, "desk-diagnosis", "desk-compliance-details", "desk-reply-edit"];
  const ocean = guide("desk", ...parsed);
  assert.equal(ocean.length, 6);
  assert.doesNotMatch(ocean.map(s => s.body).join(""), /计费重|以此案例去沙盘|采纳缺项/);
  const mail = guide("desk", ...parsed, "desk-packing", "desk-original-toggle", "desk-weight", "desk-adopt");
  assert.equal(mail[1].target, "desk-original-toggle");
  assert.match(mail[1].body, /补入演示箱单/);
  const packing = guide("desk", ...parsed, "desk-cargo-link", "desk-training");
  assert.equal(packing[2].target, "desk-cargo-link");
  assert.match(packing.at(-1)!.body, /以此案例去沙盘/);
  assert.equal(guide("simulator", "simulator-operations").length, 0);
  assert.deepEqual(guide("simulator", "jfk-mail", "jfk-coach", "jfk-review", "simulator-stages").map(s => s.target),
    ["jfk-mail", "jfk-coach", "jfk-review"]);
  const business = guide("simulator", "jfk-business-mail", "jfk-coach", "jfk-send");
  assert.equal(business[0].title, "读商务追问");
  assert.match(business[1].body, /KJ/);
  assert.equal(guide("simulator", "incoterms-terms", "incoterms-playback", "incoterms-fees").length, 3);
  assert.equal(guide("simulator", "incoterms-terms", "incoterms-adopt").at(-1)?.target, "incoterms-adopt");
  assert.equal(guide("hub", "hub-card-entry").length, 0);
  const cards = ["hub-card-search", "hub-card-entry", "hub-card-category", "hub-card-layout"];
  assert.deepEqual(guide("hub", ...cards).map(s => s.target), cards);
  const air = guide("timeline", "timeline-order", "timeline-air-nodes", "timeline-air-progress", "timeline-air-review");
  assert.equal(air.length, 4);
  assert.doesNotMatch(air.map(s => s.body).join(""), /生成 AI|授权/);
  assert.deepEqual(guide("timeline", "timeline-order", "timeline-empty", "timeline-terms").map(s => s.target),
    ["timeline-order", "timeline-empty", "timeline-terms"]);
});

const settings = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL"] as const;
const previous = settings.map((name) => process.env[name]);
beforeEach(() => {
  for (const name of settings) delete process.env[name];
});
afterEach(() => {
  settings.forEach((name, index) => {
    if (previous[index] === undefined) delete process.env[name];
    else process.env[name] = previous[index];
  });
});

let nextIp = 1;
function ask(fields: Record<string, unknown> = {}) {
  return POST(new Request("http://localhost/api/ai/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Real-IP": "192.0.2." + nextIp++ },
    body: JSON.stringify({ action: "mascot_help", route: "desk", question: "最急的缺口有哪些？", ...fields }),
  }));
}

function mockProvider(t: TestContext, response: (init: RequestInit) => Response) {
  process.env.OPENAI_API_KEY = "synthetic-mascot-test-key";
  process.env.OPENAI_BASE_URL = "https://mascot.example/v1";
  return t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => response(init));
}

const model = (data: object) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });

function mergeDrafts(overrides: Record<string, string> = {}) {
  return ask({
    action: "zhihu_merge", route: undefined, question: undefined,
    inquirySummary: "Air shipment to JFK, 2 packages.",
    anchorTitle: "第一封回信", zhihuSummary: "Reconfirm dimensions and report verified progress.",
    currentDraftEn: "Hello,\n\nPlease send the alloy certificate.\n\nBest regards,",
    currentDraftZh: "您好，\n\n请发送合金材质证明。\n\n顺祝商祺！",
    ...overrides,
  });
}

test("Zhihu merge accepts a bilingual addition while preserving existing paragraphs and sign-off", async t => {
  const mergedEn = "Hello,\n\nPlease send the alloy certificate.\n\nCould you confirm the dimensions?\n\nBest regards,";
  const mergedZh = "您好，\n\n请发送合金材质证明。\n\n请确认尺寸。\n\n顺祝商祺！";
  const upstream = mockProvider(t, () => model({ tip: "复核尺寸", mergedEn, mergedZh }));
  assert.deepEqual(await (await mergeDrafts()).json(), { ok: true, source: "server", tip: "复核尺寸", mergedEn, mergedZh });
  assert.equal(upstream.mock.callCount(), 1);
});

test("Zhihu merge rejects leaks, same-day promises, duties guarantees, duplicates and rewritten paragraphs", async t => {
  let mergedEn = "";
  let mergedZh = "";
  const upstream = mockProvider(t, () => model({ tip: "复核尺寸", mergedEn, mergedZh }));
  const leak = await (await mergeDrafts({ currentDraftZh: "内部成本待确认。" })).json();
  assert.equal(leak.ok, false);
  assert.equal(upstream.mock.callCount(), 0);
  for (const [en, zh] of [
    ["We’ll update you today.", "请确认尺寸。"],
    ["Could you confirm the dimensions?", "今天会先向您反馈进展。"],
    ["Could you confirm the dimensions?", "保证免关税。"],
    ["Could you confirm the dimensions?", "内部成本待确认。"],
    ["Please send the alloy certificate.", "请确认尺寸。"],
    ["Could you confirm the dimensions?", "请确认尺寸。\n\n请确认尺寸。"],
  ]) {
    mergedEn = "Hello,\n\nPlease send the alloy certificate.\n\n" + en + "\n\nBest regards,";
    mergedZh = "您好，\n\n请发送合金材质证明。\n\n" + zh + "\n\n顺祝商祺！";
    const result = await (await mergeDrafts()).json();
    assert.equal(result.ok, false);
    assert.equal(result.mergedEn, null);
    assert.equal(result.mergedZh, null);
  }
  mergedEn = "Hello,\n\nCould you confirm the dimensions?\n\nBest regards,";
  mergedZh = "您好，\n\n请确认尺寸。\n\n顺祝商祺！";
  assert.equal((await (await mergeDrafts()).json()).ok, false);
});

test("Zhihu merge returns no replacement drafts when the service is unavailable", async () => {
  const result = await (await mergeDrafts()).json();
  assert.equal(result.ok, false);
  assert.equal(result.mergedEn, null);
  assert.equal(result.mergedZh, null);
});

test("tour Docky prefers the left, then the right, then above the card", () => {
  const viewport = { width: 1440, height: 900 };
  const pet = { width: 140, height: 140 };
  const base = { left: 1280, top: 740 };
  const card = { left: 480, top: 380, width: 360, height: 200 };
  const target = { left: 0, top: 76, width: 468, height: 808 };
  const left = computeTourDockOffset(viewport, card, null, base, pet);
  assert.deepEqual(left, { x: -952, y: -330 });
  const right = computeTourDockOffset(viewport, card, target, base, pet);
  assert.deepEqual(right, { x: -428, y: -330 });
  const wideCard = { ...card, left: 20, width: 1400 };
  const above = computeTourDockOffset(viewport, wideCard, null, base, pet);
  assert.deepEqual(above, { x: -630, y: -512 });
});

test("tour Docky stays inside the mobile safe area and clears the card even when the target spans the viewport", () => {
  const viewport = { width: 360, height: 780 };
  const pet = { width: 48, height: 48 };
  const base = { left: 292, top: 712 };
  const centeredCard = { left: 14, top: 310, width: 332, height: 180 };
  const nearHeaderCard = { ...centeredCard, top: 85 };
  const target = { left: 0, top: 76, width: 360, height: 688 };
  for (const card of [centeredCard, nearHeaderCard]) {
    const offset = computeTourDockOffset(viewport, card, target, base, pet);
    assert.ok(offset);
    const left = base.left + offset.x;
    const top = base.top + offset.y;
    assert.ok(left >= 16 && left + pet.width <= viewport.width - 16);
    assert.ok(top >= 76 && top + pet.height <= viewport.height - 16);
    assert.ok(top + pet.height + 12 <= card.top || top >= card.top + card.height + 12);
  }
});

test("tour Docky can move past a full-width highlight when the card leaves no nearby space", () => {
  const offset = computeTourDockOffset({ width: 360, height: 780 },
    { left: 14, top: 109, width: 332, height: 252 },
    { left: 30, top: 377, width: 300, height: 253 },
    { left: 292, top: 712 }, { width: 48, height: 48 });
  assert.deepEqual(offset, { x: -136, y: -70 });
});

test("tour placement keeps the saved Docky offset separate and restores it within the normal viewport bounds", () => {
  const base = { left: 1280, top: 740 };
  const saved = { x: -300, y: -150 };
  const offset = computeTourDockOffset({ width: 1440, height: 900 },
    { left: 480, top: 380, width: 360, height: 200 }, null, base, { width: 140, height: 140 });
  assert.notDeepEqual(offset, saved);
  assert.deepEqual(fitDockOffset(base, saved), { x: -300, y: -150 });
  assert.deepEqual(fitDockOffset(base, { x: 0, y: 0 }), { x: 0, y: 0 });
  assert.deepEqual(fitDockOffset({ left: 292, top: 712 }, saved), { x: -272, y: -150 });
});

test("mascot_help rejects invalid route, blank/long questions, oversized context and unknown fields", async () => {
  for (const body of [
    { route: "settings" }, { question: "  " }, { question: "问".repeat(501) },
    { contextSummary: "货".repeat(3001) }, { unexpected: true },
  ]) assert.equal((await ask(body)).status, 400);
});

for (const [route, question, pattern] of [
  ["home", "贸航怎么用？", /询盘工作台/],
  ["desk", "解释风险预警", /风险等级/],
  ["simulator", "客户催保舱怎么回？", /承运人书面回执/],
  ["hub", "快船 vs 空运怎么选？", /计费重/],
  ["timeline", "下阶段最易漏哪个截点？", /SI、VGM/],
] as const) {
  test("mascot_help works without a key on " + route, async () => {
    const response = await ask({ route, question });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.ok, true);
    assert.equal(result.source, "demo");
    assert.match(result.reply, pattern);
    assert.match(result.mood, /^(wave|scan|alert|cheer)$/);
    assert.ok(result.reply.length <= 220);
  });
}

test("mascot_help blocks internal fields in questions and summaries before contacting the model", async (t) => {
  const fetch = mockProvider(t, () => model({ mood: "wave", reply: "请核对货好日。" }));
  for (const term of ["cost_floor_usd", "supplier_code", "底价"]) {
    for (const field of ["question", "contextSummary"]) {
      const response = await ask({ [field]: "请核对 " + term });
      assert.equal(response.status, 400);
      assert.ok(!(await response.text()).includes(term));
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("simulator progress reaches Docky only through the six-field allowlist", async (t) => {
  const progress = {
    stage: "quote_negotiation", exercise: "approval", missing_fields: [], available_operations: ["rate_verified"],
    blocked_code: "quote_before_clarification", booking_status: "none",
  } as const;
  let captured = "";
  const fetch = mockProvider(t, init => {
    captured = JSON.parse(JSON.parse(String(init.body)).messages[1].content).contextSummary;
    return model({ mood: "scan", reply: "请先核对费率。" });
  });
  assert.equal(safeDockySummary("simulator", ""), "沙盘合规规则：先核对货况和所缺资料，再给方案。核实费用范围和有效期后才可报价，舱位与班期须有承运人书面回执。");
  const accept = (value: object) => ask({ route: "simulator", contextSummary: JSON.stringify(value) });
  const valid = await accept(progress);
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).source, "server");
  assert.deepEqual(JSON.parse(captured), progress);
  for (const fields of [
    { cost_floor_usd: 1950 }, { privateMemo: "底价" }, { bookingId: "A2-DEMO-06" },
    { missing_fields: ["原始对话"] }, { available_operations: ["finish"] }, { example: "Private body" },
  ]) assert.equal((await accept({ ...progress, ...fields })).status, 400);
  assert.equal(fetch.mock.callCount(), 1);
});

test("simulator Docky discards generated prices and confirmation references even without labels", async t => {
  mockProvider(t, () => model({ mood: "scan", reply: "请核对书面回执。", copyText: "A2-DEMO-06" }));
  const reference = await ask({ route: "simulator" });
  assert.equal((await reference.json()).copyText, null);
  t.mock.restoreAll();
  mockProvider(t, () => model({ mood: "scan", reply: "请核对 １，９５０。", copyText: null }));
  const price = await ask({ route: "simulator" });
  assert.equal((await price.json()).source, "demo");
});

test("mascot_help sends only allowed context fields and redacts contact and order references on the server", async (t) => {
  const requests: { question: string; contextSummary: string }[] = [];
  mockProvider(t, (init) => {
    requests.push(JSON.parse(JSON.parse(String(init.body)).messages[1].content));
    return model({ mood: "scan", reply: "请核对下一节点。" });
  });
  const question = "客户邮箱 support@example.test，订单号 ORD-6579，进度如何？";
  const desk = await ask({ question, contextSummary: JSON.stringify({
    pieces: 6, commodity: "light fixtures (发件人@example.test)", rawMail: "Private body", orderId: "ORD-6579",
  }) });
  assert.equal(desk.status, 200);
  assert.doesNotMatch(requests[0].question, /support@example|ORD-6579/);
  assert.deepEqual(JSON.parse(requests[0].contextSummary), { commodity: "light fixtures ([已隐藏])", pieces: 6 });
  await ask({ route: "timeline", contextSummary: JSON.stringify({
    orderCount: 1, orderId: "ORD-6579", nodes: [{ key: "booking", state: "pending", evidence_reference: "private-779" }],
  }) });
  assert.deepEqual(JSON.parse(requests[1].contextSummary), { orderCount: 1, nodes: [{ key: "booking", state: "pending" }] });
});

test("Docky reads the selected timeline order by ID and omits nodes when no order is selected", () => {
  const order: DemoOrder = {
    id: "hidden-demo-id", confirmed_at: "2026-12-06T06:00:00Z",
    product: { id: "demo", transport_mode: "air", pol: "SZX", pod: "LAX", carrier_service: "Demo",
      etd: "2026-12-06", eta: "2026-12-08", cut_off: "2026-12-05", valid_until: "2026-12-06", transit_days: 2,
      unit_type: "kg", resource_tier: "external_partner", supplier_code: "hidden-supplier-id",
      cost_floor_usd: 20, guide_quote_usd: 30, advantage_tags: [], remarks: "" },
    nodes: [{ key: "booking", label: "Booking", confirmed_at: null, scheduled_at: null }],
  };
  const oceanOrder: DemoOrder = { ...order, id: "another-order", product: { ...order.product, transport_mode: "ocean" }, nodes: [] };
  let selectedId: string | null = null;
  const toolbar = { getAttribute: () => selectedId };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelector: () => toolbar } });
  try {
    const assets = { orders: [oceanOrder, order], externalRoutes: [], knowledgeCards: [] };
    assert.deepEqual(JSON.parse(readDockyContext("timeline", assets)!), { orderCount: 2 });
    selectedId = order.id;
    assert.deepEqual(JSON.parse(readDockyContext("timeline", assets)!), {
      orderCount: 2, mode: "air", nodes: [{ key: "booking", state: "pending" }],
    });
    selectedId = oceanOrder.id;
    assert.deepEqual(JSON.parse(readDockyContext("timeline", assets)!), { orderCount: 2, mode: "ocean", nodes: [] });
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("mascot_help falls back for rejected model replies and upstream HTTP failures", async (t) => {
  let output: Response;
  mockProvider(t, () => output);
  for (const term of ["cost_floor_usd", "supplier_code", "底价"]) {
    output = model({ mood: "wave", reply: "内部字段是 " + term });
    const response = await ask();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.source, "demo");
    assert.ok(!result.reply.includes(term));
  }
  output = new Response(null, { status: 503 });
  assert.equal((await (await ask()).json()).source, "demo");
});

test("mascot_help discards unsafe copy without losing the model reply", async (t) => {
  let copyText: string | null = null;
  mockProvider(t, (init) => {
    assert.equal(JSON.parse(String(init.body)).max_tokens, 650);
    return model({ mood: "cheer", reply: "请核对货好日。", copyText });
  });
  for (const phrase of ["内部底价已确定。", "supplier_code: DEMO", "订舱已确认。", "预计 2027-01-15 开船。", "运价 USD 1,250。",
    "请发到 contact@example.test。", "请确认订单号 ORD-6579。", "方便确认货好日吗？"]) {
    copyText = phrase;
    const response = await ask();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true, source: "server", mood: "cheer", reply: "请核对货好日。",
      copyText: phrase === "方便确认货好日吗？" ? phrase : null,
    });
  }
});
