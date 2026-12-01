import type {
  SkillTestRun,
  SkillVersion,
} from '@omphalos/contracts';

/** 可替换的本机运行时；首版只实现 Codex CLI 适配器。 */
export interface SkillRuntimePort {
  run(input: {
    version: SkillVersion;
    input: string;
    runId: string;
    timeoutMs: number;
    workDir: string;
    onOutput: (text: string) => void;
  }): Promise<{ exitCode: number; runtime: string; output: string }>;
  cancel?(runId: string): void;
}
