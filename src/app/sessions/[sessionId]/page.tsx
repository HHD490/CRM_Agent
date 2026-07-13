import { notFound } from "next/navigation";

import { Workbench } from "@/features/workbench/Workbench";
import type { WorkbenchProjection } from "@/features/workbench/types";
import { sessionProjection } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const dynamic = "force-dynamic";

interface SessionPageProps {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ replay?: string }>;
}

export default async function SessionPage({ params, searchParams }: SessionPageProps) {
  const [{ sessionId }, { replay }] = await Promise.all([params, searchParams]);
  let projection: WorkbenchProjection;
  try {
    projection = sessionProjection(getRuntime(), sessionId) as WorkbenchProjection;
  } catch {
    notFound();
  }

  return (
    <Workbench
      initialProjection={projection}
      replayMode={replay === "1" || (process.env.AI_MODE ?? "replay") === "replay"}
    />
  );
}
