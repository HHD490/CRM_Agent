import { REPLAY_CATALOG } from "@/server/providers/replay/catalog";

function deepFreeze<Value>(value: Value): Value {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const goldenScenarios = deepFreeze({
  enterpriseBudgetChange: {
    ...REPLAY_CATALOG.enterprise_budget_change,
    generatedIds: ["opportunity-1", "event-create", "event-budget-update"],
  },
  salesOnlyIntroduction: {
    ...REPLAY_CATALOG.sales_only_introduction,
    generatedIds: [],
  },
});

export const goldenScenarioFixtures = deepFreeze({
  enterprise_budget_change: goldenScenarios.enterpriseBudgetChange,
  sales_only_introduction: goldenScenarios.salesOnlyIntroduction,
});

export type GoldenScenarioId = keyof typeof goldenScenarioFixtures;
