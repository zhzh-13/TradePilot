import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { modelRecordPath, readJfkModelPair } from "@/lib/jfk-model-records";
import { Capture } from "./capture";

export const dynamic = "force-dynamic";

export default async function JfkModelPage() {
  if (!modelRecordPath()) notFound();
  const incoming = await headers();
  if (!/^127\.0\.0\.1(?::\d+)?$/.test(incoming.get("host") ?? "") ||
    ![null, "127.0.0.1"].includes(incoming.get("x-forwarded-for"))) notFound();
  const pair = await readJfkModelPair();
  return <Capture initial={pair && { mail: pair.mail.receipt, packing: pair.packing.receipt }} />;
}
