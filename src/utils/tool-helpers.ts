/**
 * Shared MCP tool response helpers
 */

export function notConnectedError() {
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify(
        { error: "Not connected to PLC. Use pvi_connect first." },
        null,
        2
      ),
    }],
    isError: true,
  };
}
