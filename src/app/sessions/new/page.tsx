import { SessionStart } from "@/features/workbench/SessionStart";

interface NewSessionPageProps {
  searchParams: Promise<{ mode?: string }>;
}

export default async function NewSessionPage({ searchParams }: NewSessionPageProps) {
  const { mode } = await searchParams;
  return (
    <SessionStart
      replayMode={(process.env.AI_MODE ?? "replay") === "replay"}
      initialMode={mode === "realtime" ? "realtime" : "upload"}
    />
  );
}
