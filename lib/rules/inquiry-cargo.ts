const cargoTerms = /\b(?:(Wi[- ]?Fi|Bluetooth|wireless|RF|radio frequency|FCC)|(batter(?:y|ies)|lithium[- ](?:ion|metal)|button[- ]cells?)|(magnets?|magnetic|magneti[sz]ed)|((?:non[- ]?)?(?:hazardous|dangerous(?:\s+goods)?|restricted)))\b|(普货|非危险品|非危品)/gi;
const newClause = /\b(?:but|however|whereas|yet)\b|(?:,|\band\b)\s+(?:(?:it|they|each\s+unit)\s+)?(?:has|have|contains?|includes?|supports?|features?|uses?)\b/i;
const negativePrefix = /\b(?:no|not(?!\s+(?:only|just)\b)|without|neither|nor|free of|\w+n['’]t)\b/i;
const negativeSuffix = /^(?:\s+(?:functions?|capabilit(?:y|ies)|modules?|components?|packs?))*\s+(?:(?:is|are|was|were)\s+)?(?:absent|(?:not\s+(?:included|fitted|present|supported)))\b/i;

export function cargoMentions(text: string) {
  // shortcut: handle explicit English clauses, revisit when quoted replies or implicit negation need support
  return [...text.matchAll(/[^;\r\n]+?(?:[.!?](?=\s|$)|(?=[;\r\n]|$))/g)].flatMap((line) => {
    const sentence = line[0].trim();
    const start = line.index + line[0].length - line[0].trimStart().length;
    return [...sentence.matchAll(cargoTerms)].map((term) => {
      const prefix = sentence.slice(0, term.index).split(newClause).at(-1) ?? "";
      const suffix = sentence.slice(term.index + term[0].length);
      const kind = term[1] ? (/^FCC$/i.test(term[1]) ? "fcc" : "wireless") : term[2] ? "battery" : term[3] ? "magnetism" : term[5] ? "general" : "dg";
      const negated = negativePrefix.test(prefix) || /\bnon[- ]$/i.test(prefix) || /^non[- ]/i.test(term[0])
        || negativeSuffix.test(suffix) || Boolean(term[5] && /(?:并非|不是|不属于|非)[ \t]*$/.test(prefix));
      return { kind, negated, sentence, start };
    });
  });
}
export const genericCommodityPattern = /\b(?:Wi-?Fi routers?|wireless routers?|Bluetooth headsets?|(?:100%\s+)?cotton thread|food shipment|network(?:ing)? (?:equipment|switches)|(?:electronic|industrial) (?:goods|equipment|components|controllers|modules|sensors)|power adapters?|consumer electronics|electronics|lithium[- ]ion batter(?:y|ies)|LED (?:lights?|fixtures?)|printed circuit boards?|tablet (?:computers?|PCs?)|iPads?|laptops?|furniture|apparel)\b/i;
