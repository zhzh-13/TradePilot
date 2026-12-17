const tax = /(?:dut(?:y|ies)|tax(?:es)?|tariffs?)/.source;
const taxModifiers = /(?:(?:additional|extra|any|import|customs|US|applicable)\s+)*/.source;
const percent = /\d+(?:\.\d+)?\s*(?:%|percent\b)/.source;
const claims = [
  new RegExp(String.raw`\b(?:no|zero|without)\s+`+taxModifiers+tax+String.raw`\b|\b(?:duty|tax|tariff)[ -]free\b`, "gi"),
  new RegExp(String.raw`\b(?:will not|won't|need not)\s+(?:pay|incur|charge|owe)\b[^,，]{0,45}\b`+tax+String.raw`\b`, "gi"),
  new RegExp(String.raw`\b`+tax+String.raw`(?:\s+rate)?\b[^,，]{0,30}`+percent+"|"+percent+String.raw`\s*(?:of\s+)?`+taxModifiers+tax+String.raw`\b|\b`+tax+String.raw`(?:\s+rate)?\s+(?:is|are|will be|of|at)\s+(?:zero|0)\b`, "gi"),
  new RegExp("\\b" + tax + "\\s+(?:is|are|will be)\\s+(?:waived|exempt)\\b", "gi"),
  /(?:不会|没有|无|免(?:征|缴|收)?|零|不(?:再)?(?:收(?:取)?|产生|征收)|无需(?:缴纳|支付))(?:再|产生|有|加收|缴纳)?(?:任何|额外|进口|美国|其他)*(?:关税|税费|税款|税)|(?:关税|税率|税费)[^,，]{0,20}(?:\d+(?:\.\d+)?\s*%|百分之[零一二三四五六七八九十百\d]+)|(?:\d+(?:\.\d+)?\s*%|百分之[零一二三四五六七八九十百\d]+)\s*(?:的?(?:进口|额外))?(?:关税|税率|税费)|(?:关税|税率|税费)(?:将|均)?(?:是|为|等于|降到|：|:)\s*(?:零|0(?!\d))/gi,
  /\b(?:guarantee(?:d)?|assure|promise)\b[^,，]{0,50}\b(?:customs clearance|clearance through customs|clear customs|duty[- ]paid)\b|\b(?:customs clearance|clearance through customs)\s+(?:is\s+)?guaranteed\b|\b(?:will|shall)\s+(?:successfully\s+)?clear (?:US )?customs\b|(?:双清包税|包清关|包税|包通关|包过关|(?:清关|通关)(?:包过|稳过|保证通过|已确认)|(?:保证|确保|承诺|肯定|一定)(?:能|会|顺利|可以|可|成功)*(?:清关|通关|过关))/gi,
  /\b(?:space|capacity|booking|flight|sailing|schedule|slot)\s+(?:is\s+|has been\s+|are\s+|will be\s+)?(?:guaranteed|confirmed|secured|locked|reserved)\b|\b(?:guarantee|secure[ds]|locked in)\s+(?:the\s+|that\s+|your\s+|this\s+)?(?:space|capacity|booking|flight|sailing|schedule|slot)\b|\b(?:we|i)\s+(?:hereby\s+)?confirm\s+(?:the\s+|that\s+|your\s+|this\s+)?(?:space|capacity|booking|flight|sailing|schedule|slot)\b|(?:舱位|订舱|航班|船期|班期)(?:已经|已|现已|保证|无条件)?(?:确认无误|已确认|已锁定|落实|已获批)|(?:舱位|订舱|航班|船期|班期)(?:已经|已|现已)(?:确认|确定|锁定|落实|保证|有舱|获批)|(?:保证|确保|已确认|我们确认|我方确认)(?:有|能订到|已锁定)?(?:舱位|船期|订舱|班期)|(?:包舱|锁舱成功|必定有舱)/gi,
];

// Separate coordinated assertions before examining what qualifies each claim.
// Keep decimal and thousands separators within the amount.
const clauseBoundary = /[。!?！？；;\n]|\.(?!\d)|，|,(?!\d)|\b(?:but|however|yet)\b|\b(?:and|then)\s+(?=(?:(?:we|i|our|your|there|guarantee|confirm)\b|(?:the\s+)?(?:space|booking|duty|tariffs?|tax(?:es)?)\s+(?:is|are|will|has|have|equals?)\b|no\s+[^,，]{0,35}\b(?:duties|duty|tariffs?|taxes)\s+(?:will|apply|are)\b))|(?:但是?|不过|然而|(?:并且?|而且|同时|且)(?=(?:我们|我方|保证|承诺|已确认|关税|税费|舱位)))/i;
const qualified = /(?:\b(?:cannot|can't|could not|couldn't|do not(?!\s+(?:only|just|merely))|don't(?!\s+(?:only|just|merely))|will not|won't|never|unable to|without (?:guaranteeing|promising)|whether|unless|(?:please|kindly|could you|can you|would you|need to|will)\s+(?:first\s+)?(?:verify|check|reconfirm|ask|confirm))\b[^,，]{0,70}$)|^(?:\s*if\b)[^,，]{0,100}$|(?:不能|不可以|无法|不应|不保证|不会保证|尚未|还未|未能|不得|是否|能否|请(?:先)?(?:核实|核对|确认)|待(?:核实|核对|确认)|(?:会|将)(?:向.{1,12})?(?:核实|核对|确认))[^,，]{0,35}$/i;
const reported = /\b(?:you|customer|buyer|client)\b[^,，]{0,18}\b(?:asked|ask|requested|request|want)\b[^,，]{0,70}$/i;
const reportedZh = /(?:客户|买方|您)[^,，]{0,12}(?:问|想知道|询问|要求|希望)[^,，]{0,36}$/;
const pending = /^\s*(?:is not guaranteed|cannot be guaranteed|is unverified|must be verified|subject to (?:carrier|broker|customs) (?:approval|review|confirmation)|待核|待确认|须(?:先|由)|有待核实)/i;

export function hasUnverifiedCustomerCommitment(text: string) {
  return text.replace(/[‘’]/g, "'").split(clauseBoundary).some(clause =>
    claims.some(pattern => [...clause.matchAll(pattern)].some(match => {
      const before = clause.slice(0, match.index);
      const after = clause.slice(match.index + match[0].length);
      return !qualified.test(before) && !reported.test(before) && !reportedZh.test(before) && !pending.test(after);
    })),
  );
}
