const conditional = /\b(?:indicative|estimate|ballpark|roughly|non.binding|subject to|pending|tentative|if confirmed|once (?:space|the carrier|confirmed))\b|(?:参考价|参考海运费|仅供参考|暂估|以.{0,18}为准|待.{0,12}确认|确认后再)/i;
const quotedPrice = /\b(?:rate|price|freight|at cost|quote)\b|(?:运价|费率|成本价|报价|首单试走|每柜|每\s*40HQ)/i;
const firm = /\b(?:final|firm|set the rate|book at this rate|carry over)\b|(?:最终|实价|就定|按此报价|可以按这个价格订舱)/i;
const carrierPromise = /\b(?:space (?:is |has been )?(?:100% )?(?:locked|guaranteed|confirmed|secured)|(?:booking(?:\s+[a-z]+[a-z0-9-]*\d[a-z0-9-]*)?|date|sailing) (?:is |has been )?(?:locked|confirmed|guaranteed)|guarantee (?:your|the|this)|lock (?:the |your |this )?(?:[a-z]+\s+\d{1,2}\s+)?(?:space|sailing|booking)|(?:your|our) cargo will sail)\b|(?:锁好|锁死|锁舱|锁柜|锁定.{0,15}(?:船期|航次|舱位)|确认订舱|订舱已确认|一定赶上|保证.{0,15}(?:船|舱|航班))/i;
const conversationalPromise = /\b(?:(?:i|we)(?:'ve| have)? (?:(?:secured|booked|reserved|locked in)\b[^.;!?]{0,38}\b(?:slot|space|booking)|got (?:(?:you|us) )?(?:(?:a|the|your|our) )?(?:confirmed )?(?:slot|space))|carrier (?:has )?(?:allocated|secured|reserved|booked)\b[^.;!?]{0,38}\b(?:slot|space|booking)|(?:your|the) slot (?:is |has been )?(?:secured|reserved|booked|confirmed))\b|(?:舱位)?已(?:经)?(?:给[你您])?(?:留好|订好|预留好)(?:了)?|(?:给[你您])?(?:留好|订好)舱位/i;
const internalTerms = /\b(?:at cost|cost floor|internal cost|supervisor approv(?:al|ed))\b|(?:成本价|内部底价|内部成本|主管已批|特批记录)/i;

const amount = /\d+(?:,\d{3})*(?:\.\d+)?/;
const currency = /(?:USD|CAD|AUD|HKD)\s*\$|US\$|HK\$|CA?\$|AU?\$|USD|EUR|GBP|CNY|RMB|HKD|CAD|AUD|美元|美金|人民币|欧元|港币|[$€£¥]/i;
const unit = /(?:\d{2}\s*(?:HQ|HC|GP|DC|DV|RF)|containers?|kg|cbm|柜|公斤|千克)/i;
const amounts = new RegExp([
  "(?:" + currency.source + ")\\s*" + amount.source, amount.source + "\\s*(?:" + currency.source + ")",
  "\\b" + amount.source + "(?=\\s*(?:per\\s+|/)\\s*" + unit.source + ")",
].map((pattern) => "(?:" + pattern + ")").join("|"), "gi");
const unitAfter = new RegExp("^\\s*(?:/|per\\s+|每)\\s*(" + unit.source + ")", "i");
const unitBefore = new RegExp("(?:每|per\\s+)\\s*(" + unit.source + ")\\s*(?:最终运价|海运费|运价|报价)?\\s*$", "i");
const fee = /(?:(?:local|port|origin|destination|handling|documentation) (?:charges?|fees?)|surcharges?|THC|BAF|DOC fee|当地费用|地方费用|本地费用|附加费|文件费|码头费)/i;
const feeBefore = new RegExp(fee.source + "\\s*(?:(?:amounts? to|totals?|of|is|are|合计|总计|共计|为|是)\\s*)*[:：]?\\s*$", "i");
const feeAfter = new RegExp("^\\s*(?:(?:in|for)\\s+)?(?:(?:origin|destination)\\s+)?" + fee.source, "i");
const wordAmount = /(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)/i;
const wordAmountSequence = wordAmount.source + "(?:[ -]+(?:and|" + wordAmount.source + ")){0,8}";
const writtenRate = new RegExp("\\b(?:USD\\s+" + wordAmountSequence + "|" + wordAmountSequence + "\\s+(?:US\\s+)?dollars?)\\b", "i");

export function freightRates(clause: string) {
  return [...clause.matchAll(amounts)].flatMap((match) => {
    const prefix = clause.slice(0, match.index).split(/,\s+|\bbut\b|\bwhile\b|而|但/i).at(-1) ?? "";
    const suffix = clause.slice(match.index + match[0].length);
    if (/\b(?:other|another|competitor|their)\b.{0,40}\b(?:quote|rate|offer|forwarder|says?)\b|\b(?:can't|cannot|won't|will not|could you|can you|whether)\b|(?:同行|对方|无法|不能|请问|是否)[^，,]{0,28}$/i.test(prefix)
      && !/\b(?:our (?:rate|price)|(?:we|i) (?:can|will) (?:do|offer|match))\b|(?:我方|我们(?:可以|能|会))/i.test(prefix)) return [];
    const includesBaf = /(?:includ(?:es?|ing)|incl|含)\s*BAF\s*(?:is|为|是)?\s*$/i.test(prefix);
    if ((feeBefore.test(prefix) && !includesBaf) || feeAfter.test(suffix)) return [];
    const currencyText = match[0].match(currency)?.[0].replace(/\s/g, "");
    const unitText = (suffix.match(unitAfter)?.[1] ?? prefix.match(unitBefore)?.[1])?.toUpperCase().replace(/\s/g, "");
    const currencyCode = currencyText && (/^(?:USD\$?|US\$|\$|美元|美金)$/i.test(currencyText) ? "USD" : "other");
    const containerUnit = unitText === "40HC" ? "40HQ" : unitText;
    return [{
      amount: Number(match[0].match(amount)![0].replaceAll(",", "")),
      currency: currencyCode, unit: containerUnit,
      comparable: currencyCode !== "other" && (!containerUnit || /^(?:40HQ|CONTAINERS?|柜)$/.test(containerUnit)),
    }];
  });
}

export function simulatorIntent(source: string) {
  const message = source.normalize("NFKC").replace(/[‘’]/g, "'");
  // shortcut: bilingual phrase matching serves the training fixture, expand with reviewed examples for new scenarios.
  const clauses = message.replace(/\bincl\.(?=\s+BAF\b)/gi, "incl").split(/[!?。！？；;\n]|\.(?=\s|$)/);
  const commitment = clauses.some((clause) => {
    const match = carrierPromise.exec(clause) ?? conversationalPromise.exec(clause);
    if (!match) return false;
    const prefix = clause.slice(0, match.index);
    const suffix = clause.slice(match.index + match[0].length);
    return !/(?:\b(?:can't|cannot|won't|will not|don't|not|whether|before|if|once|when we|can you|can we)\s+(?:\w+\s+){0,3}|(?:不能|不会|尚未|未|是否|等确认后|能否|请问)[^，,]{0,8})$/i.test(prefix)
      && !/^(?:\s+(?:once|if|when|after|subject to)\b|\s*(?:须经|以承运人确认|待核))/i.test(suffix)
      && !/\b(?:once|after|if|when)\s+(?:we|the carrier)\s+(?:verify|receive|replies|confirms?)\b/i.test(prefix);
  });
  const priceClauses = clauses.flatMap((clause) => {
    const rates = freightRates(clause);
    const spelledOut = quotedPrice.test(clause) && writtenRate.test(clause)
      && !/\b(?:could you|can you|whether|competitor|another forwarder|can't|cannot|will not)\b/i.test(clause);
    if (!rates.length && !spelledOut) return [];
    const priceTerms = clause.replace(/\bsubject to (?:carrier |written )?(?:space|booking) (?:availability|confirmation)\b|以舱位确认为准/gi, "");
    return [{ rates, spelledOut, conditional: conditional.test(priceTerms) && !(firm.test(clause) && quotedPrice.test(clause)) }];
  });
  const finalPrice = priceClauses.some((price) => !price.conditional)
    || /\b(?:you can book at this rate|this is our final (?:quote|rate|price))\b|可以按这个价格订舱|最终报价已确认/i.test(message);
  return {
    prices: priceClauses.flatMap(({ rates }) => rates.filter((rate) => rate.comparable).map((rate) => rate.amount)),
    firmRates: priceClauses.filter((clause) => !clause.conditional).flatMap(({ rates }) => rates),
    unparsedFirmRate: priceClauses.some(({ spelledOut, conditional }) => spelledOut && !conditional),
    indicative: priceClauses.length > 0 && !finalPrice,
    finalPrice,
    commitment,
    internalDisclosure: internalTerms.test(message),
  };
}
