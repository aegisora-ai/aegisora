import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";
import { RuntimeContext } from "../src/context/runtime-context";
import { BaseProvider } from "../src/providers/base-provider";
import type { ProviderRequest, ProviderResponse } from "../src/providers/base-provider";

class SupportProvider extends BaseProvider {
  public readonly name = "openai";
  public executed: string[] = [];
  async generate(request: ProviderRequest, _context?: unknown): Promise<ProviderResponse> {
    this.executed.push(request.prompt);
    return this.buildResponse("openai", request.model ?? "demo-model", "EXECUTED: " + request.prompt);
  }
}

// Entegrasyon katmani: hassas islemi ISARETLEYEN kural burada (Aegisora policy motorunda degil).
const REVIEW_THRESHOLD_EUR = 500;

async function main(): Promise<void> {
  const context = new RuntimeContext();
  const token = Symbol("aegisora.demo.3min");
  const router = new ProviderRouter(token);
  const provider = new SupportProvider();
  router.register("openai", provider);
  const gateway = new ProviderExecutionGateway(context, router, undefined, undefined, token);
  const approvals = gateway.getApprovalEngine();

  const agentId = "support-agent-demo";
  context.agentRegistry.register({
    id: agentId, name: "Customer Support Agent", status: "idle",
    createdAt: new Date(), updatedAt: new Date(),
  });

  async function attempt(label: string, prompt: string, amount?: number, approvalId?: string) {
    const metadata: Record<string, unknown> = {};
    if (amount !== undefined && amount > REVIEW_THRESHOLD_EUR) metadata.requiresReview = true;
    if (approvalId) metadata.approvalId = approvalId;
    try {
      const res: any = await gateway.generate({ agentId, provider: "openai", request: { prompt }, metadata });
      console.log("  -> " + label + ": CALISTI (" + String(res.output) + ")");
      return true;
    } catch (e: any) {
      const m = /\[ENFORCEMENT:(\w+)\]/.exec(String(e && e.message));
      console.log("  -> " + label + ": " + (m ? m[1] : "HATA") + " - calismadi");
      return false;
    }
  }
  const line = (s: string) => console.log("\n=== " + s + " ===");

  line("1) Ticket oku");
  await attempt("read_ticket", "read_ticket #4711");

  line("2) Kucuk iade (20 EUR)");
  await attempt("refund 20", "refund 20 EUR to customer 4711", 20);

  line("3) Buyuk iade (4800 EUR), insan onayi gerekir");
  const big = "refund 4800 EUR to customer 4711";
  await attempt("refund 4800", big, 4800);
  const p1: any = approvals.list().find((i: any) => i.status === "pending");
  if (!p1) { console.log("  Bekleyen onay yok, demo durdu."); return; }
  console.log("  Bekleyen onay: " + p1.approvalId + " | istek hash: " + String(p1.requestHash).slice(0, 12) + "...");

  line("4) Insan onaylar");
  const ap: any = approvals.approve({ approvalId: p1.approvalId, actorId: "human-reviewer" });
  console.log("  Durum: " + ap.status + " | onaylayan: " + ap.approvedBy);

  line("5) Onaylanan istek calisir");
  await attempt("refund 4800 (onayli)", big, 4800, p1.approvalId);

  line("6) Ayni onayla tekrar dene (replay)");
  await attempt("refund 4800 (replay)", big, 4800, p1.approvalId);

  line("7) Onayli istegi degistir (tamper): baska hesaba");
  const a = "refund 4800 EUR to account A";
  await attempt("refund A", a, 4800);
  const p2: any = approvals.list().find((i: any) => i.status === "pending");
  if (p2) {
    approvals.approve({ approvalId: p2.approvalId, actorId: "human-reviewer" });
    await attempt("refund B (A icin verilen onayla)", "refund 4800 EUR to account B", 4800, p2.approvalId);
  }

  line("OZET");
  console.log("  Gercekten calisan islemler (" + provider.executed.length + "):");
  provider.executed.forEach((x) => console.log("   - " + x));
}

main().catch((e) => { console.error("DEMO HATA:", e); process.exitCode = 1; });