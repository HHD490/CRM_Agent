import { handleApi } from "@/server/services/api";
import { buildOpportunityLibraryItems } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    return Response.json(buildOpportunityLibraryItems(app));
  });
}
