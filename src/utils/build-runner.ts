import { execFile } from "child_process";

export interface BuildOptions {
  buildExePath: string;
  projectPath: string;
  configuration?: string;
  buildMode?: "Build" | "Rebuild" | "BuildAndTransfer" | "BuildAndCreateCompactFlash";
  simulation?: boolean;
  outputDir?: string;
  tempDir?: string;
  rebuildAll?: boolean;
  referenceOnly?: boolean;
  buildRUCPackage?: boolean;
  timeoutMs?: number;
}

export interface BuildResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  success: boolean;
  statusMessage: string;
}

export function runBuild(options: BuildOptions): Promise<BuildResult> {
  if (!options.buildExePath) {
    return Promise.resolve({
      exitCode: -1,
      stdout: "",
      stderr: "BR.AS.Build.exe path not configured. Set BR_BUILD_EXE environment variable or ensure B&R Automation Studio is installed.",
      success: false,
      statusMessage: "BR.AS.Build.exe not found",
    });
  }

  return new Promise((resolve) => {
    const args: string[] = [options.projectPath];

    if (options.configuration) {
      args.push("-c", options.configuration);
    }
    if (options.outputDir) {
      args.push("-o", options.outputDir);
    }
    if (options.tempDir) {
      args.push("-t", options.tempDir);
    }
    if (options.rebuildAll) {
      args.push("-all");
    }
    if (options.referenceOnly) {
      args.push("-X");
    }
    if (options.buildMode) {
      args.push("-buildMode", options.buildMode);
    }
    if (options.simulation) {
      args.push("-simulation");
    }
    if (options.buildRUCPackage) {
      args.push("-buildRUCPackage");
    }

    const timeout = options.timeoutMs ?? 5 * 60 * 1000;

    const child = execFile(
      options.buildExePath,
      args,
      { timeout, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        let exitCode = 0;
        if (error && "code" in error && typeof error.code === "number") {
          exitCode = error.code;
        } else if (error) {
          // Process error (timeout, not found, etc.)
          resolve({
            exitCode: -1,
            stdout: stdout ?? "",
            stderr: stderr ?? error.message,
            success: false,
            statusMessage: `Build process error: ${error.message}`,
          });
          return;
        }

        const statusMap: Record<number, string> = {
          0: "Build completed successfully (no errors or warnings)",
          1: "Build completed with warnings",
          3: "Build failed with errors",
        };

        resolve({
          exitCode,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          success: exitCode === 0 || exitCode === 1,
          statusMessage: statusMap[exitCode] ?? `Build exited with code ${exitCode}`,
        });
      }
    );
  });
}
