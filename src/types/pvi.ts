// PVI data types matching PVITransfer supported types
export type PviDataType =
  | "BOOL"
  | "SINT"
  | "INT"
  | "DINT"
  | "USINT"
  | "UINT"
  | "UDINT"
  | "REAL"
  | "LREAL"
  | "STRING"
  | "TIME"
  | "DATE_AND_TIME";

export type PviMemoryType = "RAM" | "ROM" | "SYSROM" | "FIXRAM";

export interface ConnectionParams {
  ipAddress: string;
  waitTime: number;
  port: number;
}

export interface VariableRef {
  name: string;
  dataType: PviDataType;
  task?: string;
  appModule?: string;
  /** Structure member access via dot notation (e.g. "rValue", "aSensors[0].rValue") */
  member?: string;
  /** Array index access (e.g. 3 for myArray[3]) */
  index?: number;
}

export interface VariableValue {
  name: string;
  scope: string;
  dataType: string;
  size?: number;
  value: string;
  error?: string;
}

export interface TaskInfo {
  name: string;
  version: string;
  memoryType: string;
  date: string;
}

export interface ModuleInfo {
  name: string;
  version: string;
  memoryType: string;
  moduleType: string;
  date: string;
}

export interface MemorySection {
  total?: number;
  free?: number;
}

export interface CpuInfo {
  cpuType: string;
  arVersion: string;
  plcStatus: string;
  memory: {
    sysrom: MemorySection;
    rom: MemorySection;
    ram: MemorySection;
    fixram: MemorySection;
  };
}

export interface TrendSample {
  timestamp: number;
  values: Record<string, string>;
}

export interface WatchSession {
  id: string;
  variables: VariableRef[];
  intervalMs: number;
  maxSamples: number;
  samples: TrendSample[];
  timer: ReturnType<typeof setInterval> | null;
  startedAt: number;
  stoppedAt?: number;
}

// PviConfig is now an alias for BnrConfig (which is a superset)
// This allows all existing PVI tools to work unchanged with the merged config
export type { BnrConfig as PviConfig } from "../utils/config.js";

export interface ModuleCheckResult {
  code: number;
  description: string;
}

export interface ErrorLogEntry {
  timestamp?: string;
  errorCode?: string;
  text?: string;
  source?: string;
  raw: string;
}
