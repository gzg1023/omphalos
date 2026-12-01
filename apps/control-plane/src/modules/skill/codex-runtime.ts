import { spawn } from 'node:child_process';
import type { SkillRuntimePort } from './skill.ports.js';

/** 本机 Codex CLI 适配器。它不把 Agent 的文本自评当作断言，断言由服务执行。 */
export class CodexCliRuntime implements SkillRuntimePort {
  private readonly children = new Map<string, import('node:child_process').ChildProcess>();

  cancel(runId: string): void {
    this.children.get(runId)?.kill('SIGTERM');
    setTimeout(() => this.children.get(runId)?.kill('SIGKILL'), 2_000).unref();
  }

  run(input: Parameters<SkillRuntimePort['run']>[0]): Promise<{ exitCode: number; runtime: string; output: string }> {
    return new Promise((resolve) => {
      const prompt = `请在当前工作目录读取 SKILL.md，并按其中的 Skill 指令处理下面的固定测试输入。只完成任务；若需要写出检查要求的文件，请写入当前工作目录。\n\n测试输入：\n${input.input}`;
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' };
      // Codex CLI 不读 macOS 系统代理，必须显式透传代理变量才能联网。
      for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
        const value = process.env[name];
        if (value) env[name] = value;
      }
      const child = spawn('codex', ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--output-last-message', '-',], {
        cwd: input.workDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.children.set(input.runId, child);
      let output = '';
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 2_000).unref(); }, input.timeoutMs);
      const receive = (data: Buffer): void => { const text = data.toString('utf8'); output += text; input.onOutput(text); };
      child.stdout.on('data', receive); child.stderr.on('data', receive);
      child.on('error', (error) => { clearTimeout(timer); this.children.delete(input.runId); resolve({ exitCode: 127, runtime: 'codex-cli-unavailable', output: `${output}\n无法启动 Codex CLI：${error.message}` }); });
      child.on('close', (code, signal) => { clearTimeout(timer); this.children.delete(input.runId); const suffix = timedOut ? '\n运行超过配置时限，已终止。' : signal ? `\n运行被 ${signal} 终止。` : ''; resolve({ exitCode: timedOut ? 124 : code ?? 1, runtime: timedOut ? 'codex-cli-timeout' : 'codex-cli', output: output + suffix }); });
      child.stdin.end(prompt);
    });
  }
}
