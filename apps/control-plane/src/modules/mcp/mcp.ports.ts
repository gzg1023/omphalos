/** MCP Hub 未来接入的边界；当前只定义能力，不启动 MCP Hub。 */
export interface McpGatewayPort {
  registerServer(input: {
    key: string;
    transport: 'stdio' | 'sse' | 'streamable-http';
    endpoint: string;
    enabled: boolean;
  }): Promise<void>;
  health(serverKey: string): Promise<'healthy' | 'unhealthy' | 'unknown'>;
}
