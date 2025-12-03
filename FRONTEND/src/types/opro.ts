/**
 * State of a prompt in the OPRO optimization process
 */
export type PromptState = 'pending' | 'scoring' | 'scored';

/**
 * Stage of the funnel optimization
 */
export type FunnelStage = 'exploration' | 'crossover' | 'exploitation';

/**
 * A single prompt with its score and state
 */
export interface Prompt {
  id: string;
  text: string;
  score: number | null;
  state: PromptState;
  createdAt: number;
  stage: FunnelStage; // Which stage generated this prompt
}

/**
 * A step in the OPRO optimization process
 */
export interface Step {
  stepNumber: number;
  prompts: Prompt[];
  stage: FunnelStage; // Current stage for this step
}

/**
 * A question-answer pair from the test dataset
 */
export interface QuestionAnswer {
  question: string;
  goldAnswer: string;
}

/**
 * Configuration for OPRO optimization
 */
export interface OPROConfig {
  k: number; // Number of prompts to generate per step
  topX: number; // Number of top-scoring prompts to include in meta-prompt
  optimizerModel: string; // Model to use for generating prompts
  optimizerTemperature: number; // Temperature for prompt generation
  scorerModel: string; // Model to use for scoring prompts
  scorerTemperature: number; // Temperature for scoring prompts
}

/**
 * Funnel configuration for 3-stage optimization
 */
export interface FunnelConfig {
  // Stage 1: Exploration
  stage1TargetPrompts: number; // n - total prompts to generate in exploration
  
  // Stage 2: Crossover
  stage2TopX: number; // x - top prompts to select from Stage 1
  stage2SampleSize: number; // m - random prompts to sample for meta-prompt
  stage2NoImprovementLimit: number; // Stop after N steps without improvement
  
  // Stage 3: Exploitation
  stage3TopX: number; // x - top prompts to keep in exploitation
  stage3NoImprovementLimit: number; // Stop after N steps without improvement
}

/**
 * A complete OPRO session
 */
export interface Session {
  id: string;
  name: string;
  currentStep: number;
  steps: Step[];
  config: OPROConfig;
  funnelConfig: FunnelConfig;
  currentStage: FunnelStage;
  stageData: {
    exploration: {
      totalPromptsGenerated: number;
    };
    crossover: {
      selectedPrompts: Prompt[];
      noImprovementCount: number;
      bestScore: number;
    };
    exploitation: {
      selectedPrompts: Prompt[];
      noImprovementCount: number;
      bestScore: number;
    };
  };
  createdAt: number;
  updatedAt: number;
}
