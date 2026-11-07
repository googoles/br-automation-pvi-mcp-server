import { runBuild } from "../utils/build-runner.js";
import { parseBuildOutput } from "../utils/build-parser.js";
import type { BnrConfig } from "../utils/config.js";
import type { BuildOptions } from "../types/build.js";

export const buildProjectSchema = {
  name: "build_project",
  description:
    "Build a B&R Automation Studio project using BR.AS.Build.exe. " +
    "Returns exit code (0=success, 1=warnings, 3=error), build output, and parsed errors/warnings. " +
    'Use buildMode "BuildAndTransfer" with simulation=true to deploy to ARSim.',
  inputSchema: {
    type: "object" as const,
    properties: {
      projectPath: {
        type: "string",
        description: "Absolute path to the .apj project file",
      },
      configuration: {
        type: "string",
        description: "Configuration name to build (default: first project configuration)",
      },
      buildMode: {
        type: "string",
        enum: ["Build", "Rebuild", "BuildAndTransfer", "BuildAndCreateCompactFlash"],
        description: 'Build mode (default: "Build")',
      },
      simulation: {
        type: "boolean",
        description: "Build for simulation target (ARSim)",
      },
      outputDir: { type: "string", description: "Binaries output directory" },
      tempDir: { type: "string", description: "Temporary build files directory" },
      rebuildAll: { type: "boolean", description: "Force full rebuild (-all)" },
      referenceOnly: { type: "boolean", description: "Only generate reference list (-X)" },
      buildRUCPackage: { type: "boolean", description: "Create RUC package" },
    },
    required: ["projectPath"],
  },
};

export async function handleBuildProject(args: Record<string, unknown>, config: BnrConfig) {
  const options: BuildOptions = {
    buildExePath: config.buildExePath,
    projectPath: args.projectPath as string,
    configuration: args.configuration as string | undefined,
    buildMode: args.buildMode as BuildOptions["buildMode"],
    simulation: args.simulation as boolean | undefined,
    outputDir: args.outputDir as string | undefined,
    tempDir: args.tempDir as string | undefined,
    rebuildAll: args.rebuildAll as boolean | undefined,
    referenceOnly: args.referenceOnly as boolean | undefined,
    buildRUCPackage: args.buildRUCPackage as boolean | undefined,
    timeoutMs: config.buildTimeoutMs,
  };

  const result = await runBuild(options);
  const logEntries = parseBuildOutput(result.stdout + "\n" + result.stderr);
  const errors = logEntries.filter((e) => e.level === "error");
  const warnings = logEntries.filter((e) => e.level === "warning");

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        exitCode: result.exitCode,
        success: result.success,
        statusMessage: result.statusMessage,
        errors, warnings,
        errorCount: errors.length,
        warningCount: warnings.length,
        rawOutput: result.stdout,
        rawErrors: result.stderr,
      }, null, 2),
    }],
    isError: !result.success,
  };
}
