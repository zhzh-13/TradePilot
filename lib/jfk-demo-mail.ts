// Public, redacted inquiry shared with the offline demo.
export const jfkDemoMail = `Subject: Air freight rates to JFK / EXW Nantong / TP-JFK-01

Dear Team,

Please quote air freight rates to JFK and check options ex HKG also.
We need direct and indirect rates with flight schedules.
Please quote KJ and D0 separately if available.

1. Express rate with dedicated pickup
2. General rate with standard pickup

Terms: Ex-Works (EXW)
POD: JFK, New York, USA
Collection address: Nantong, Jiangsu, China
Commodity: Industrial frame parts and accessories
Packing List Ref: TP-JFK-01

Dimensions / Gross Weight:
127 x 55 x 115 CM - 147 kgs
201 x 64 x 69 CM - 165 kgs
Total: 2 packages / 312 kgs gross

Best regards,
Overseas Desk`;

export const normalizeJfkMail = (text: string) => text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
export const matchesJfkDemoMail = (text: string) => normalizeJfkMail(text) === jfkDemoMail;
