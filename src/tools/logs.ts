import * as fs from "fs";
import { parseBuildOutput } from "../utils/build-parser.js";

export const parseBuildLogSchema = {
  name: "parse_build_log",
  description:
    "Parse B&R build output into structured errors and warnings. " +
    "Provide either raw text or a log file path.",
  inputSchema: {
    type: "object" as const,
    properties: {
      logContent: { type: "string", description: "Raw build output text" },
      logFile: { type: "string", description: "Path to build log file" },
    },
  },
};

export async function handleParseBuildLog(args: Record<string, unknown>) {
  let content = args.logContent as string | undefined;
  if (!content && args.logFile) {
    try {
      content = await fs.promises.readFile(args.logFile as string, "utf-8");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text" as const, text: `Error reading log file: ${message}` }], isError: true };
    }
  }
  if (!content) {
    return { content: [{ type: "text" as const, text: "Error: provide either logContent or logFile parameter" }], isError: true };
  }
  const entries = parseBuildOutput(content);
  const errors = entries.filter((e) => e.level === "error");
  const warnings = entries.filter((e) => e.level === "warning");
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({ totalEntries: entries.length, errorCount: errors.length, warningCount: warnings.length, errors, warnings }, null, 2),
    }],
  };
}
