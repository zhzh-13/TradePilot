const claims = [
  /\b(?:no\s+(?:(?:additional|extra|import|customs|US)\s+)*(?:dut(?:y|ies)|tax(?:es)?)|duty[- ]free|tax[- ]free|zero\s+(?:dut(?:y|ies)|tax(?:es)?))\b|\b(?:will not|won.t)\s+(?:pay|incur|charge|owe)\b[^,，]{0,45}\b(?:dut(?:y|ies)|tax(?:es)?)\b|(?:不会|没有|无|免|零|不产生|无需缴纳|无需支付)(?:再|产生|有|加收|缴纳)?(?:任何|额外|进口|美国|其他)*(?:关税|税费|税款|税)/gi,
  /\b(?:duty|duties|tax(?:es)?|tariffs?)(?:\s+rate)?\b[^,，]{0,30}\d+(?:\.\d+)?\s*(?:%|percent\b)|(?:关税|税率|税费)[^,，]{0,20}(?:\d+(?:\.\d+)?\s*%|百分之[零一二三四五六七八九十百\d]+)/gi,
  /\b(?:guarantee(?:d)?|assure|promise|confirm)\b[^,，]{0,42}\b(?:customs clearance|clearance through customs|duty[- ]paid)\b|\b(?:customs clearance|clearance through customs)\b\s+(?:is\s+)?guaranteed\b|(?:双清包税|包清关|包税|保证(?:顺利)?清关|清关已确认)/gi,
  /\b(?:space|capacity|booking|flight|sailing|schedule)\s+(?:is\s+|has been\s+|are\s+)?(?:guaranteed|confirmed|secured|locked)\b|\b(?:guarantee|confirm|secured|locked in)\s+(?:the\s+|that\s+|your\s+|this\s+)?(?:space|capacity|booking|flight|sailing|schedule)\b|(?:舱位|订舱|航班|船期|班期)(?:已经|已|现已|保证|确定|无条件)(?:确认|锁定|落实|保证|有舱|获批)?|(?:保证|确保|确认)(?:有|能订到|已锁定)?(?:舱位|船期|订舱|班期)|(?:包舱|锁舱成功|必定有舱)/gi,
];

export function hasUnverifiedCustomerCommitment(text: string) {
  const clauses = text.split(/[。!?！？；;\n]|\.(?!\d)|\b(?:but|however)\b|\band\s+(?=(?:we|i|our|guarantee|confirm)\b)|[,，]\s*(?=(?:we\b|i\b|我们|我方|保证|已确认))|(?:但是?|不过|然而)/i);
  return clauses.some(clause => claims.some(pattern => [...clause.matchAll(pattern)].some(match => {
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index + match[0].length);
    const verify = /\b(?:cannot|can.t|could not|couldn.t|do not|don.t|will not|won.t|never|whether|if|unable to|please (?:verify|check|confirm)|need to (?:verify|check|confirm)|will (?:verify|check|reconfirm))\b[^,，]{0,70}$/i.test(before)
      || /(?:不能|不可以|无法|不应|不会|未|不得|是否|能否|请(?:先)?(?:核实|核对|确认)|待(?:核实|核对|确认))[^,，]{0,32}$/.test(before);
    const reported = /\b(?:you|customer|buyer|client)\b[^,，]{0,18}\b(?:asked|ask|requested|request|want)\b[^,，]{0,70}$/i.test(before)
      || /(?:客户|买方|您)[^,，]{0,12}(?:问|想知道|询问|要求|希望)[^,，]{0,36}$/.test(before);
    const pending = /^\s*(?:[,，(]?\s*(?:cannot be guaranteed|is not guaranteed|is unverified|must be verified|subject to (?:carrier|broker|customs) (?:approval|review|confirmation)|待核|待确认|须(?:先|由)|有待核实))/i.test(after);
    return !verify && !reported && !pending;
  })));
}
