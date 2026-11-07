import * as fs from "fs";
import * as path from "path";
import { parseProjectFile } from "../utils/build-parser.js";
import type { BnrConfig } from "../utils/config.js";

export function getListProjectsSchema(config: BnrConfig) {
  return {
    name: "list_projects",
    description:
      "Scan a directory recursively for B&R Automation Studio .apj project files. " +
      "Returns a list of project names and their absolute paths.",
    inputSchema: {
      type: "object" as const,
      properties: {
        searchPath: {
          type: "string",
          description: `Directory to scan (default: ${config.projectsRoot})`,
        },
        maxDepth: {
          type: "number",
          description: "Maximum directory depth (default: 5)",
        },
      },
    },
  };
}

export const getProjectInfoSchema = {
  name: "get_project_info",
  description:
    "Read a B&R .apj project file and extract metadata including project name and configurations.",
  inputSchema: {
    type: "object" as const,
    properties: {
      projectPath: {
        type: "string",
        description: "Absolute path to the .apj project file",
      },
    },
    required: ["projectPath"],
  },
};

async function findApjFiles(
  dir: string, maxDepth: number, excludedDirs: string[], currentDepth = 0
): Promise<{ name: string; path: string }[]> {
  if (currentDepth > maxDepth) return [];
  const results: { name: string; path: string }[] = [];
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".apj")) {
        results.push({ name: path.basename(entry.name, ".apj"), path: fullPath });
      } else if (entry.isDirectory() && !entry.name.startsWith(".") && !excludedDirs.includes(entry.name)) {
        results.push(...await findApjFiles(fullPath, maxDepth, excludedDirs, currentDepth + 1));
      }
    }
  } catch { /* skip */ }
  return results;
}

export async function handleListProjects(args: Record<string, unknown>, config: BnrConfig) {
  const searchPath = (args.searchPath as string) || config.projectsRoot;
  const maxDepth = (args.maxDepth as number) ?? 5;
  const projects = await findApjFiles(searchPath, maxDepth, config.excludedDirs);
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({ searchPath, projectCount: projects.length, projects }, null, 2),
    }],
  };
}

export async function handleGetProjectInfo(args: Record<string, unknown>) {
  const projectPath = args.projectPath as string;
  try {
    const info = await parseProjectFile(projectPath);
    return { content: [{ type: "text" as const, text: JSON.stringify(info, null, 2) }] };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text" as const, text: `Error reading project file: ${message}` }], isError: true };
  }
}
