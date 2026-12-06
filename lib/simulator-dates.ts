import { z } from "zod";

const monthNames = "january february march april may june july august september october november december".split(" ");
const month = /jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?/i;
const day = /\d{1,2}(?:st|nd|rd|th)?/.source;
const namedDate = String.raw`\b(?:(${month.source})\.?\s+${day}|${day}\s+(${month.source})\.?)(?:,?\s+\d{4})?\b`;
const dates = new RegExp([
  namedDate, /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/.source,
  /(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*[日号]/.source,
  /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.source,
].join("|"), "gi");
const isoDate = z.iso.date();

const validityBefore = /(?:\bvalid(?:ity)?(?:\s+(?:is|only|up to|through|thru|until|to|till|ends?))*|\bexpir(?:es|y|ation)(?:\s+(?:date|is|on))*|有效(?:期)?(?:截至|截止|至|到|为)?|(?:报价|运价)截止(?:到)?)\s*[:：]?\s*$/i;
const sailingBefore = /(?:\b(?:sail(?:ing|s)?|departure|departs?|etd|shipment|booking|space)(?:\s+(?:is|was|confirmed|scheduled|for|on|of|the|at))*|(?:航次|船期|开船|开航|启航|订舱)(?:已确认|定于|为|是|在)?)\s*[:：]?\s*$/i;
const sailingAfter = /^\s*(?:(?:direct\s+)?(?:sailing|departure|vessel)\b|(?:的|该)?(?:航次|船期|直航|班船|班次|班|船))/i;
const readyBefore = /(?:\b(?:ready(?:[- ]date)?|recorded|noted|understood)(?:\s+(?:is|was|on|for|as|now|moved|up|to))*|(?:货好日|备妥日期|已记下|已记录)(?:期|为|是|改为)?)\s*[:,]?\s*$/i;
const readyAfter = /^\s*(?:as (?:the |your |our )?(?:new |updated )?(?:cargo[- ]?)?ready date\b|(?:为|作为)?(?:新的?)?(?:货好|备妥)日)/i;

export function simulatorDates(text: string, referenceDate: string) {
  const message = text.normalize("NFKC");
  return [...message.matchAll(dates)].map((match) => {
    const raw = match[0];
    const namedMonth = match[1] ?? match[2];
    const year = raw.match(/\d{4}/)?.[0];
    const numbers = raw.replace(/\d{4}/, "").match(/\d+/g) ?? [];
    const monthNumber = namedMonth
      ? monthNames.findIndex((name) => name.startsWith(namedMonth.toLowerCase())) + 1 : Number(numbers[0]);
    const dayNumber = Number(numbers[namedMonth ? 0 : 1]);
    const iso = [year ?? referenceDate.slice(0, 4), String(monthNumber).padStart(2, "0"), String(dayNumber).padStart(2, "0")].join("-");
    const unambiguous = namedMonth || raw.includes("月") || /^\d{4}[-/]/.test(raw);
    const before = message.slice(0, match.index);
    const after = message.slice(match.index + raw.length);
    const role = validityBefore.test(before) ? "validity"
      : sailingBefore.test(before) || sailingAfter.test(after) ? "sailing"
      : readyBefore.test(before) || readyAfter.test(after) ? "ready" : "other";
    return { iso: unambiguous && isoDate.safeParse(iso).success ? iso : null, role, namedMonth: !!namedMonth || raw.includes("月"), explicitYear: !!year };
  });
}
