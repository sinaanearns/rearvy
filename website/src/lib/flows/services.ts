import type { Firestore } from "firebase-admin/firestore";

import { createAgentGateway } from "./agent-gateway";
import { createAiGateway } from "./ai-gateway";
import { createSafeHttpGateway } from "./http";
import { createNotifyGateway } from "./notify";
import { createSecretStore } from "./secrets";
import { createStateStore } from "./state";
import { createSuppressionGateway } from "./suppression";
import { createTableStore } from "./tables";
import { createToolGateway } from "./tool-gateway";
import type { FlowServices, SubFlowGateway } from "./services-types";

export type ServiceContext = {
  db: Firestore;
  userId: string;
  flowId: string;
  originChatId: string | null;
  subFlows: SubFlowGateway;
};

/** Production wiring for the engine's outside world, scoped to one owner and one automation. */
export function createFlowServices(context: ServiceContext): FlowServices {
  return {
    now: () => new Date(),
    tools: createToolGateway(context.db, context.userId, { chatId: context.originChatId }),
    http: createSafeHttpGateway(),
    ai: createAiGateway(context.userId),
    agent: createAgentGateway(context.db, context.userId, context.originChatId),
    notify: createNotifyGateway(context.db, context.userId),
    tables: createTableStore(context.db, context.userId),
    state: createStateStore(context.db, context.userId, context.flowId),
    suppression: createSuppressionGateway(context.db, context.userId),
    secrets: createSecretStore(context.db, context.userId),
    flows: context.subFlows,
  };
}
