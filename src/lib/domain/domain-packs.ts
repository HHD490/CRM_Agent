import type { DomainId, DomainPack } from "./types";

export const DOMAIN_PACKS = {
  general: { id: "general", label: "通用", vocabulary: [], fields: [] },
  enterprise_software: {
    id: "enterprise_software",
    label: "企业软件",
    vocabulary: ["用户数", "账号", "订阅", "私有化", "集成", "数据迁移", "POC"],
    fields: [
      "deploymentMode",
      "userCount",
      "subscriptionTerm",
      "integrations",
      "migration",
      "pocRequirement",
    ],
  },
  equipment_procurement: {
    id: "equipment_procurement",
    label: "设备采购",
    vocabulary: ["型号", "规格", "数量", "交期", "安装", "调试", "维保"],
    fields: [
      "model",
      "specification",
      "quantity",
      "delivery",
      "installation",
      "warranty",
    ],
  },
} as const satisfies { [Id in DomainId]: DomainPack<Id> };
