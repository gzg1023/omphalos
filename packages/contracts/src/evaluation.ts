export interface SkillEvaluationDimension { score: number; explanation: string }
export interface SkillEvaluation {
  version: string;
  packageHash: string;
  createdAt: string;
  rubricVersion: string;
  dimensions: Record<'trust' | 'reliability' | 'adaptability' | 'convention' | 'effectiveness', SkillEvaluationDimension>;
  score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  risk: boolean;
  riskDetails: string;
  summary: string;
  omittedFiles: string[];
}
