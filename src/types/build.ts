export interface BrBuildConfig {
  buildExePath: string;
  projectsRoot: string;
  buildTimeoutMs: number;
  excludedDirs: string[];
}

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
