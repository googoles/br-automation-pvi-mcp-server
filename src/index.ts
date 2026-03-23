import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { loadConfig } from "./utils/config.js";

// Build tools (from BnRMCP)
import { buildProjectSchema, handleBuildProject } from "./tools/build.js";
import {
  getListProjectsSchema, getProjectInfoSchema,
  handleListProjects, handleGetProjectInfo,
} from "./tools/projects.js";
import { parseBuildLogSchema, handleParseBuildLog } from "./tools/logs.js";

// Connection tools
import {
  pviConnectSchema, pviDisconnectSchema, pviAutoConnectSchema,
  handlePviConnect, handlePviDisconnect, handlePviAutoConnect,
} from "./tools/connect.js";

// Variable tools
import {
  pviReadVariableSchema, pviWriteVariableSchema,
  pviListVariablesSchema, pviWriteVariablesBatchSchema,
  handleReadVariable, handleWriteVariable,
  handleListVariables, handleWriteVariablesBatch,
} from "./tools/variables.js";

// PLC info tools
import {
  pviGetCpuInfoSchema, pviListTasksSchema,
  pviListModulesSchema, pviReadErrorLogSchema,
  handleGetCpuInfo, handleListTasks,
  handleListModules, handleReadErrorLog,
} from "./tools/plcinfo.js";

// Watch/trending tools (PVITransfer-based)
import {
  pviWatchVariablesSchema, pviGetTrendDataSchema, pviStopWatchSchema,
  pviExportCsvSchema, pviDashboardSchema,
  handleWatchVariables, handleGetTrendData, handleStopWatch,
  handleExportCsv, handleDashboard,
} from "./tools/watch.js";

// Module transfer tools
import {
  pviDownloadModuleSchema, pviUploadModuleSchema, pviCheckModuleSchema,
  handleDownloadModule, handleUploadModule, handleCheckModule,
} from "./tools/modules.js";

// PLC control tools
import {
  pviColdstartSchema, pviWarmstartSchema, pviDiagnosticsSchema,
  handleColdstart, handleWarmstart, handleDiagnostics,
} from "./tools/control.js";

// Fast trending tools (C# companion)
import {
  pviFastWatchSchema, pviFastTrendChartSchema, pviFastStopSchema,
  handleFastWatch, handleFastTrendChart, handleFastStop,
} from "./tools/trending.js";

const config = loadConfig();

const getConfigSchema = {
  name: "get_config",
  description: "Show the unified B&R MCP server configuration — build, PVI, and companion paths.",
  inputSchema: { type: "object" as const, properties: {} },
};

const server = new Server(
  { name: "bnr-mcp-server", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

const listProjectsSchema = getListProjectsSchema(config);

// Register all 28 tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      // Build (4)
      buildProjectSchema,
      listProjectsSchema,
      getProjectInfoSchema,
      parseBuildLogSchema,
      // Connection (4)
      pviConnectSchema,
      pviDisconnectSchema,
      pviAutoConnectSchema,
      getConfigSchema,
      // Variables (4)
      pviReadVariableSchema,
      pviWriteVariableSchema,
      pviListVariablesSchema,
      pviWriteVariablesBatchSchema,
      // Trending - PVITransfer (5)
      pviWatchVariablesSchema,
      pviGetTrendDataSchema,
      pviStopWatchSchema,
      pviExportCsvSchema,
      pviDashboardSchema,
      // Trending - C# fast (3)
      pviFastWatchSchema,
      pviFastTrendChartSchema,
      pviFastStopSchema,
      // PLC Info (4)
      pviGetCpuInfoSchema,
      pviListTasksSchema,
      pviListModulesSchema,
      pviReadErrorLogSchema,
      // Modules (3)
      pviDownloadModuleSchema,
      pviUploadModuleSchema,
      pviCheckModuleSchema,
      // Control (3)
      pviColdstartSchema,
      pviWarmstartSchema,
      pviDiagnosticsSchema,
    ],
  };
});

// Route tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    // Build
    case "build_project": return handleBuildProject(args ?? {}, config);
    case "list_projects": return handleListProjects(args ?? {}, config);
    case "get_project_info": return handleGetProjectInfo(args ?? {});
    case "parse_build_log": return handleParseBuildLog(args ?? {});

    // Connection
    case "pvi_connect": return handlePviConnect(args ?? {}, config);
    case "pvi_disconnect": return handlePviDisconnect();
    case "pvi_auto_connect": return handlePviAutoConnect(args ?? {}, config);
    case "get_config":
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            version: "1.0.0",
            build: {
              buildExePath: config.buildExePath || "(not found)",
              projectsRoot: config.projectsRoot,
              buildTimeoutMs: config.buildTimeoutMs,
            },
            pvi: {
              transferExePath: config.transferExePath || "(not found)",
              plcIp: config.plcIp,
              waitTime: config.waitTime,
              tempDir: config.tempDir,
            },
            companion: {
              exePath: config.companionExePath || "(not found)",
            },
          }, null, 2),
        }],
      };

    // Variables
    case "pvi_read_variable": return handleReadVariable(args ?? {}, config);
    case "pvi_write_variable": return handleWriteVariable(args ?? {}, config);
    case "pvi_list_variables": return handleListVariables(args ?? {}, config);
    case "pvi_write_variables_batch": return handleWriteVariablesBatch(args ?? {}, config);

    // Trending (PVITransfer)
    case "pvi_watch_variables": return handleWatchVariables(args ?? {}, config);
    case "pvi_get_trend_data": return handleGetTrendData(args ?? {});
    case "pvi_stop_watch": return handleStopWatch(args ?? {});
    case "pvi_export_csv": return handleExportCsv(args ?? {});
    case "pvi_dashboard": return handleDashboard(args ?? {});

    // Trending (C# fast)
    case "pvi_fast_watch": return handleFastWatch(args ?? {}, config);
    case "pvi_fast_trend_chart": return handleFastTrendChart(args ?? {}, config);
    case "pvi_fast_stop": return handleFastStop(args ?? {}, config);

    // PLC Info
    case "pvi_get_cpu_info": return handleGetCpuInfo(args ?? {}, config);
    case "pvi_list_tasks": return handleListTasks(args ?? {}, config);
    case "pvi_list_modules": return handleListModules(args ?? {}, config);
    case "pvi_read_error_log": return handleReadErrorLog(args ?? {}, config);

    // Modules
    case "pvi_download_module": return handleDownloadModule(args ?? {}, config);
    case "pvi_upload_module": return handleUploadModule(args ?? {}, config);
    case "pvi_check_module": return handleCheckModule(args ?? {}, config);

    // Control
    case "pvi_coldstart": return handleColdstart(args ?? {}, config);
    case "pvi_warmstart": return handleWarmstart(args ?? {}, config);
    case "pvi_diagnostics": return handleDiagnostics(args ?? {}, config);

    default:
      return { content: [{ type: "text" as const, text: `Unknown tool: ${name}` }], isError: true };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});
