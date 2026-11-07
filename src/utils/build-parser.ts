import { XMLParser } from "fast-xml-parser";
import * as fs from "fs";
import * as path from "path";

export interface ProjectInfo {
  name: string;
  projectPath: string;
  configurations: string[];
}

export interface BuildLogEntry {
  level: "error" | "warning" | "info";
  message: string;
  file?: string;
  line?: number;
}

// Parse .apj project file to extract metadata
export async function parseProjectFile(projectPath: string): Promise<ProjectInfo> {
  const content = await fs.promises.readFile(projectPath, "utf-8");
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
  });
  const xml = parser.parse(content);

  const name = path.basename(projectPath, ".apj");

  // Extract configurations from the project XML
  const configurations: string[] = [];

  // B&R .apj files have a <Project> root with <Objects> containing <Object> entries
  // Configurations are typically under Physical directory
  try {
    const projectDir = path.dirname(projectPath);
    const physicalDir = path.join(projectDir, "Physical");

    if (fs.existsSync(physicalDir)) {
      const entries = await fs.promises.readdir(physicalDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          // Each subdirectory under Physical is a configuration
          configurations.push(entry.name);
        }
      }
    }
  } catch {
    // If we can't read Physical dir, return empty configurations
  }

  return {
    name,
    projectPath: path.resolve(projectPath),
    configurations,
  };
}

// Parse build output into structured log entries
export function parseBuildOutput(output: string): BuildLogEntry[] {
  const entries: BuildLogEntry[] = [];
  const lines = output.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Match B&R build error patterns:
    // Error <code>: <file> (<line>): <message>
    // Warning <code>: <file> (<line>): <message>
    // Also: error <code>: <message>
    const errorMatch = trimmed.match(
      /^(?:Error|error)\s*(\d+)?:?\s*(?:"?([^"(]+)"?\s*\((\d+)\)\s*:\s*)?(.+)/i
    );
    if (errorMatch) {
      entries.push({
        level: "error",
        message: errorMatch[4]?.trim() ?? trimmed,
        file: errorMatch[2]?.trim(),
        line: errorMatch[3] ? parseInt(errorMatch[3], 10) : undefined,
      });
      continue;
    }

    const warningMatch = trimmed.match(
      /^(?:Warning|warning)\s*(\d+)?:?\s*(?:"?([^"(]+)"?\s*\((\d+)\)\s*:\s*)?(.+)/i
    );
    if (warningMatch) {
      entries.push({
        level: "warning",
        message: warningMatch[4]?.trim() ?? trimmed,
        file: warningMatch[2]?.trim(),
        line: warningMatch[3] ? parseInt(warningMatch[3], 10) : undefined,
      });
      continue;
    }
  }

  return entries;
}
