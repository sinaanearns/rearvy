import { createServerLogger } from "@/lib/server-logger";
import {
  buildMissionLogRecord,
  formatMissionLogRecord,
  type MissionLogInput,
} from "./mission-observability";

const log = createServerLogger("Work:Mission");

/**
 * Emits one structured mission log line.
 *
 * Telemetry must never be able to break the work it observes, so a formatting
 * or transport failure is swallowed here rather than propagated into a mission
 * cycle. The record itself is built and redacted by `mission-observability`.
 */
export function emitMissionLog(input: MissionLogInput) {
  try {
    const record = buildMissionLogRecord(input);
    const line = formatMissionLogRecord(record);
    if (record.level === "error") {
      log.error(line);
    } else if (record.level === "warn") {
      log.warn(line);
    } else {
      log.info(line);
    }
    return record;
  } catch {
    return null;
  }
}
