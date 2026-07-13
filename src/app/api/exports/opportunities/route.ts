import { ApiRouteError, handleApi } from "@/server/services/api";
import { buildOpportunityLibraryItems } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

function jsonExport() {
  return buildOpportunityLibraryItems(getRuntime()).map(({ fields, ...item }) => ({
    ...item,
    ...fields,
  }));
}

function csvValue(value: unknown): string {
  const serialized = value === null || value === undefined ? "" : String(value);
  const text = /^\s*[=+\-@]/.test(serialized) || /^[ \f\v]*[\t\r]/.test(serialized)
    ? `'${serialized}`
    : serialized;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvExport(): string {
  const headers = [
    "id", "sourceSessionId", "sourceSessionTitle", "domain", "title", "customerCompany",
    "contactPerson", "needSummary", "productsServices", "budgetRaw", "budgetAmountMin",
    "budgetAmountMax", "budgetCurrency", "purchaseTiming", "stage", "purchaseIntent",
    "decisionMakers", "nextActions", "owner", "possibleDuplicate", "needsReviewFields",
    "evidenceSegmentIds", "evidenceText",
  ];
  const rows = buildOpportunityLibraryItems(getRuntime()).map((item) => [
    item.id,
    item.source.sessionId,
    item.source.title,
    item.domain,
    item.fields.title,
    item.fields.customerCompany,
    item.fields.contactPerson,
    item.fields.needSummary,
    item.fields.productsServices?.join(";"),
    item.fields.budget?.raw,
    item.fields.budget?.amountMin,
    item.fields.budget?.amountMax,
    item.fields.budget?.currency,
    item.fields.purchaseTiming,
    item.fields.stage,
    item.fields.purchaseIntent,
    item.fields.decisionMakers?.join(";"),
    item.fields.nextActions?.join(";"),
    item.fields.owner,
    item.possibleDuplicate,
    item.needsReviewFields.join(";"),
    item.evidence.all.map(({ id }) => id).join(";"),
    item.evidence.all.map(({ text }) => text).join(";"),
  ]);
  return [headers, ...rows].map((row) => row.map(csvValue).join(",")).join("\r\n") + "\r\n";
}

export async function GET(request: Request): Promise<Response> {
  return handleApi(() => {
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    if (format !== "json" && format !== "csv") {
      throw new ApiRouteError(400, "validation_error", "format must be json or csv");
    }
    if (format === "csv") {
      return new Response(csvExport(), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="opportunities.csv"',
        },
      });
    }
    return new Response(JSON.stringify(jsonExport()), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="opportunities.json"',
      },
    });
  });
}
