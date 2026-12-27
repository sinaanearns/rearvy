export const AGENT_S_COMMIT = "3aa272d23d2994c7bbde1acbbe0ef8e8d06b8693";
export const COMPUTER_TASK_MAX_STEPS = 100;
export const COMPUTER_TASK_MAX_MS = 15 * 60 * 1000;

export type ComputerTaskDescriptor = {
  sessionId: string;
  userId: string;
  chatId: string;
  projectId: string | null;
  task: string;
  expiresAt: number;
};

export type ComputerTaskState = {
  sessionId: string;
  workflowId: string;
  userId: string;
  chatId: string;
  projectId: string | null;
  source: "agent-s";
  task: string;
  state: "starting" | "running" | "paused" | "pending-approval" | "completed" | "failed" | "stopped";
  currentStepIndex: number;
  currentStepName: string;
  totalSteps: number;
  completedSteps: string[];
  logs: Array<{ id: string; stepName: string; status: string; completedAt: string; result: string }>;
  approval: { id: string; reason: string; requestedAt: string } | null;
  screenshotDataUrl: string | null;
  startedAt: string;
  completedAt: string | null;
  error: string | null;
  summary: string | null;
};

export type ComputerUseBridge = {
  health: () => Promise<{ enabled: boolean; ready: boolean; error?: string }>;
  start: (input: { sessionId: string; token: string; userId: string }) => Promise<ComputerTaskState>;
  status: (input: { token: string; userId: string }) => Promise<ComputerTaskState | null>;
  control: (input: { sessionId: string; token: string; userId: string; action: "pause" | "resume" | "stop" | "approve" | "reject"; approvalId?: string }) => Promise<ComputerTaskState>;
  logout: () => Promise<void>;
  onState: (listener: (state: ComputerTaskState) => void) => () => void;
};
