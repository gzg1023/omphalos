/** SQL 访问先作为受控能力边界；不把它等同于 SQL 管理后台。 */
export interface SqlAccessPort {
  describe(input: { connectionRef: string; schema?: string }): Promise<unknown>;
  query(input: { connectionRef: string; statement: string; timeoutMs: number }): Promise<unknown>;
}
