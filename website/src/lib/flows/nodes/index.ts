import { MapNodeRegistry } from "../registry";
import { AI_NODES } from "./ai";
import { APP_NODES } from "./app";
import { DATA_BASIC_NODES } from "./data-basic";
import { DATA_CONVERT_NODES } from "./data-convert";
import { FLOW_NODES } from "./flow";
import { OUTREACH_NODES } from "./outreach";
import { PRESENTATION_NODES } from "./presentation";
import { STORAGE_NODES } from "./storage";
import { TRIGGER_NODES } from "./triggers";

export const ALL_NODES = [
  ...TRIGGER_NODES,
  ...FLOW_NODES,
  ...DATA_BASIC_NODES,
  ...DATA_CONVERT_NODES,
  ...APP_NODES,
  ...OUTREACH_NODES,
  ...AI_NODES,
  ...PRESENTATION_NODES,
  ...STORAGE_NODES,
];

/** The registry of every node type an automation can use. */
export const nodeRegistry = new MapNodeRegistry(ALL_NODES);
