import { handleApi } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const result = app.repositories.sessions.list().flatMap((session) =>
      app.repositories.opportunities.listBySession(session.id).map((item) => ({
        ...item,
        sessionId: session.id,
      })),
    );
    return Response.json(result);
  });
}
