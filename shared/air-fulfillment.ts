import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const note = z.string().trim().min(1).max(160);
const number = z.number().positive();

export const airEventKeys = [
  "bk", "bookingReceipt", "warehouse", "weigh", "supplement", "preallocation", "screening", "specialDocs",
  "customsUpdate", "exportRelease", "draft", "mawb", "hawb", "handoff", "electronic", "csd", "acas",
  "loaded", "atd", "ata", "arrivalNotice", "importRelease", "terminalRelease", "airportHandover", "pod",
] as const;
export type AirEventKey = typeof airEventKeys[number];

export const airRoleKeys = ["delivery", "receiving", "preallocation", "customs", "documents", "handoff", "electronic"] as const;
export type AirRole = typeof airRoleKeys[number];

export const AirCargoSchema = z.object({
  pieces: z.number().int().positive().nullable(),
  grossKg: number.nullable(),
  volumeM3: number.nullable(),
  groups: z.array(z.object({ pieces: z.number().int().positive(), length: number, width: number, height: number }).strict()).max(50),
}).strict();
export type AirCargo = z.infer<typeof AirCargoSchema>;

export const AirEventSchema = z.object({
  status: z.enum(["planning", "awaiting", "confirmed", "exception", "na"]),
  planned: timestamp.nullable(),
  actual: timestamp.nullable(),
  evidence: note.nullable(),
  operator: note,
  customsStatus: z.enum(["accepted", "reviewed", "inspected"]).optional(),
  reason: note.nullable(),
  recorded: timestamp,
  cargoVersion: z.number().int().nonnegative(),
  flightVersion: z.number().int().nonnegative(),
}).strict().refine((entry) => entry.status !== "confirmed" || Boolean(entry.actual && entry.evidence))
  .refine((entry) => !["na", "exception"].includes(entry.status) || Boolean(entry.reason));
export type AirEvent = z.infer<typeof AirEventSchema>;

const flightSchema = z.object({
  number: note.nullable(),
  cutoff: timestamp.nullable(),
  cargoExpected: timestamp.nullable(),
  etd: timestamp.nullable(),
  eta: timestamp.nullable(),
}).strict();
export type AirFlight = z.infer<typeof flightSchema>;

const exceptionSchema = z.object({
  kind: z.enum(["delay", "offload", "rebook", "cargo_conflict", "customs_hold", "delivery_issue"]),
  reason: note,
  evidence: note,
  operator: note,
  actual: timestamp,
  nextUpdate: timestamp,
  resolved: timestamp.nullable(),
  resolution: note.nullable(),
  resolutionOperator: note.nullable(),
  previousFlight: flightSchema,
  revisedFlight: flightSchema,
}).strict();
export type AirException = z.infer<typeof exceptionSchema>;

export const AirLegSchema = z.object({
  number: note,
  from: z.string().regex(/^[A-Z]{3}$/),
  to: z.string().regex(/^[A-Z]{3}$/),
  etd: timestamp.nullable(),
  eta: timestamp.nullable(),
  atd: timestamp.nullable(),
  ata: timestamp.nullable(),
  evidence: note.nullable(),
  operator: note,
  recorded: timestamp,
  flightVersion: z.number().int().nonnegative(),
}).strict();
export type AirLeg = z.infer<typeof AirLegSchema>;

export const AirFulfillmentSchema = z.object({
  demo: z.boolean(),
  booked: AirCargoSchema,
  observed: AirCargoSchema.nullable(),
  final: z.object({ cargo: AirCargoSchema, approvedChargeableKg: number.nullable(), record: AirEventSchema }).strict().nullable(),
  divisor: number,
  commodity: note.nullable(),
  evidence: z.array(z.object({ label: note, excerpt: z.string().trim().min(1).max(240) }).strict()),
  warehouseMode: z.enum(["partner", "self"]).nullable(),
  scope: z.enum(["airport", "door"]).nullable(),
  customsArrangement: z.enum(["customer", "forwarder"]).nullable(),
  roles: z.partialRecord(z.enum(airRoleKeys), note.nullable()),
  events: z.partialRecord(z.enum(airEventKeys), AirEventSchema),
  history: z.array(z.object({ key: z.enum(airEventKeys), record: AirEventSchema }).strict()),
  cargoHistory: z.array(z.object({
    divisor: number,
    observed: AirCargoSchema.nullable(),
    final: z.object({ cargo: AirCargoSchema, approvedChargeableKg: number.nullable(), record: AirEventSchema }).strict().nullable(),
  }).strict()),
  cargoVersion: z.number().int().nonnegative(),
  flightVersion: z.number().int().nonnegative(),
  flight: flightSchema,
  legs: z.array(AirLegSchema).optional(),
  exceptions: z.array(exceptionSchema),
  nextUpdate: timestamp.nullable(),
  settlements: z.enum(["pending", "checked", "settled"]),
}).strict();
export type AirFulfillment = z.infer<typeof AirFulfillmentSchema>;
