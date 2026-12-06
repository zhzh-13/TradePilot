import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { afterEach, beforeEach, type TestContext } from "node:test";
import { createJiti } from "jiti";
import type { DemoOrder } from "../shared/schema";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST } = await jiti.import<typeof import("../app/api/ai/assist/route")>("../app/api/ai/assist/route");
const { readDockyContext } = await jiti.import<typeof import("../components/docky-context")>("../components/docky-context");
const { safeDockySummary } = await jiti.import<typeof import("../lib/docky-privacy")>("../lib/docky-privacy");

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

test("Docky leaves out timeline node data when the order picker shows its placeholder", () => {
  const order: DemoOrder = {
    id: "hidden-demo-id", confirmed_at: "2026-12-06T06:00:00Z",
    product: { id: "demo", transport_mode: "air", pol: "SZX", pod: "LAX", carrier_service: "Demo",
      etd: "2026-12-06", eta: "2026-12-08", cut_off: "2026-12-05", valid_until: "2026-12-06", transit_days: 2,
      unit_type: "kg", resource_tier: "external_partner", supplier_code: "hidden-supplier-id",
      cost_floor_usd: 20, guide_quote_usd: 30, advantage_tags: [], remarks: "" },
    nodes: [{ key: "booking", label: "Booking", confirmed_at: null, scheduled_at: null }],
  };
  const placeholder = { disabled: true };
  const picker = { selectedIndex: 0, selectedOptions: [placeholder] };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelector: () => picker } });
  try {
    const assets = { orders: [order], externalRoutes: [], knowledgeCards: [] };
    assert.deepEqual(JSON.parse(readDockyContext("timeline", assets)!), { orderCount: 1 });
    placeholder.disabled = false;
    assert.deepEqual(JSON.parse(readDockyContext("timeline", assets)!), {
      orderCount: 1, mode: "air", nodes: [{ key: "booking", state: "pending" }],
    });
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
