import type { InquiryInput, RiskCheck } from "@/shared/schema";

const freeMail = new Set(["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "aol.com", "163.com", "qq.com", "freemail.example"]);
const address = (header = "") => header.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0].toLowerCase();

export function checkRisk(input: InquiryInput): RiskCheck {
  const findings: RiskCheck["findings"] = [];
  const sender = address(input.from);
  const replyTo = address(input.reply_to);
  if (sender && freeMail.has(sender.split("@")[1]) && input.from) {
    findings.push({ code: "free_mail_impersonation", evidence_text: input.from,
      verification_action: "用企业官网或现有客户档案中的独立联系方式核实发件人身份。" });
  }
  if (sender && replyTo && sender.split("@")[1] !== replyTo.split("@")[1] && input.reply_to) {
    findings.push({ code: "reply_to_mismatch", evidence_text: input.reply_to,
      verification_action: "用已知企业邮箱新建邮件，核对回邮域名与联系人授权。" });
  }
  const link = input.body.match(/https?:\/\/[^\s<>"']+/gi)?.find((item) => {
    try {
      const url = new URL(item);
      return url.protocol === "http:" || !!url.username || url.hostname.startsWith("xn--")
        || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)
        || /(?:^|\/)(?:verify-payment|update-payment|bank-details|signin)(?:\/|$)/i.test(url.pathname);
    } catch { return true; }
  });
  if (link) {
    findings.push({ code: "suspicious_link", evidence_text: link,
      verification_action: "通过已知网址独立登录业务系统核验附件或付款资料，保留原邮件。" });
  }
  const payment = input.body.match(/\b(?:change|update|replace)\s+(?:the\s+|our\s+|your\s+)?(?:bank|payment|wire|beneficiary)\b[^.!?\r\n]{0,100}|\bnew\s+(?:bank details|bank account|payment instructions)\b[^.!?\r\n]{0,80}/i);
  if (payment) {
    findings.push({ code: "payment_change_pressure", evidence_text: payment[0],
      verification_action: "暂停变更与付款，通过历史留档电话独立回拨，经财务双人复核后再处理。" });
  }
  const strongSignal = payment || (link && sender && replyTo && sender !== replyTo);
  return { level: strongSignal && findings.length >= 2 ? "high" : findings.length ? "medium" : "low", findings };
}
