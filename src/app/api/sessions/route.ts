import { createSessionSchema, handleApi, parseJson, sessionProjection } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const input = await parseJson(request, createSessionSchema);
    const id = app.idFactory();
    app.repositories.sessions.create({
      id,
      sourceType: input.sourceType,
      title: input.title,
      domain: input.domain ?? "general",
      domainMode: input.domainMode ?? "auto",
      status: "active",
      speakerMap: input.sourceType === "realtime"
        ? { manual_sales: "sales", manual_customer: "customer" }
        : {},
      rollingSummary: "",
      reconciliationRequired: false,
      audioPath: null,
      createdAt: app.now(),
      endedAt: null,
    });
    return Response.json(sessionProjection(app, id), { status: 201 });
  });
}
