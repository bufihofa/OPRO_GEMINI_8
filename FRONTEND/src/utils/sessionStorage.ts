import type { Session, Step, Prompt, OPROConfig, QuestionAnswer, FunnelConfig, FunnelStage } from '../types/opro';

const SESSIONS_KEY = 'opro_sessions';

function randomSample<T>(array: T[], n: number): T[] {
  const shuffled = [...array].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, Math.min(n, array.length));
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

export function getAllSessions(): Session[] {
  const data = localStorage.getItem(SESSIONS_KEY);
  if (!data) return [];
  try {
    return JSON.parse(data);
  } catch {
    return [];
  }
}

function saveAllSessions(sessions: Session[]): void {
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
}

export function getSession(sessionId: string): Session | null {
  const sessions = getAllSessions();
  return sessions.find(s => s.id === sessionId) || null;
}

/**
 * Generate meta-prompt based on current stage
 */
export function generateMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
  switch (session.currentStage) {
    case 'exploration':
      return createInitialMetaPrompt(testSet, session.config.k);
    case 'crossover':
      return createCrossoverMetaPrompt(session, testSet);
    case 'exploitation':
      return createExploitationMetaPrompt(session, testSet);
    default:
      return createInitialMetaPrompt(testSet, session.config.k);
  }
}

/**
 * Stage 1: Initial meta-prompt without history (for exploration)
 */
function createInitialMetaPrompt(testSet: QuestionAnswer[], k: number = 4): string {
  const examples = randomSample(testSet, 3);

  let metaPrompt = 
`Your task is to generate ${k} instructions to enhance score in solving diverse grade school math problems. 

Below are exemplar problems. Apply your <INS> sentence at the beginning of the answer.

`;

  for (const example of examples) {
    metaPrompt += 
`Problem: <INS> ${example.question}
Ground truth: <SOLVE> ${example.goldAnswer}

`;
  }

  metaPrompt += 
`Write ${k} new instructions that will help solve similar problems correctly. 
`;

  return metaPrompt;
}

/**
 * Stage 2: Crossover meta-prompt - randomly sample from selected prompts
 */
function createCrossoverMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
  const selectedPrompts = session.stageData.crossover.selectedPrompts;
  const sampleSize = session.funnelConfig.stage2SampleSize;
  
  // Randomly sample m prompts from selected prompts
  const sampledPrompts = randomSample(selectedPrompts, sampleSize);
  
  // Sort by score ascending (low to high)
  sampledPrompts.sort((a, b) => (a.score || 0) - (b.score || 0));

  let metaPrompt = 
`Your task is to generate ${session.config.k} new prompts by combining and improving the best features from the following high-scoring prompts.

Below are selected high-performing instructions with their scores (sorted ascending):

`;

  for (const prompt of sampledPrompts) {
    metaPrompt += `Score: ${prompt.score} <INS>${prompt.text}</INS>\n`;
  }

  metaPrompt += `
Below are exemplar problems. Apply your <INS> sentence at the beginning of the answer.

`;

  const examples = randomSample(testSet, 3);
  for (const example of examples) {
    metaPrompt += 
`Problem: <INS> ${example.question} 
Ground truth: <SOLVE> ${example.goldAnswer}
`;
  }

  metaPrompt += `

Generate ${session.config.k} new instructions by:
1. Combining successful elements from multiple prompts above
2. Creating variations that preserve winning strategies
3. Exploring new combinations of effective phrases
`;

  return metaPrompt;
}

/**
 * Stage 3: Exploitation meta-prompt - use trajectory history
 */
function createExploitationMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
  const selectedPrompts = session.stageData.exploitation.selectedPrompts;
  const topX = session.funnelConfig.stage3TopX;
  
  // Take top X prompts, sorted ascending
  const topPrompts = [...selectedPrompts]
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, topX)
    .reverse();

  let metaPrompt = 
`Your task is to generate ${session.config.k} prompts to maximize score in solving grade school math problems. Scores range from 0 to 100 (higher is better).

Below are the current best instructions with their precision scores, sorted ascending:

`;

  for (const prompt of topPrompts) {
    metaPrompt += `Score: ${prompt.score} <INS>${prompt.text}</INS>\n`;
  }

  metaPrompt += `
Below are exemplar problems. Apply your <INS> sentence at the beginning of the answer.

`;

  const examples = randomSample(testSet, 3);
  for (const example of examples) {
    metaPrompt += 
`Problem: <INS> ${example.question} 
Ground truth: <SOLVE> ${example.goldAnswer}
`;
  }

  metaPrompt += `

Generate ${session.config.k} new instructions by making VERY MINIMAL modifications to the highest-scoring prompts above. You must:
- Preserve the exact sentence structure and length
- Keep all key phrases and terminology unchanged
- Only replace 1-2 words or add a single short phrase
- Maintain the same instructional style and tone
The variations should be so subtle that they appear almost identical.`;

  return metaPrompt;
}

/**
 * Generate dual meta-prompts (kept for compatibility but may not be used in funnel mode)
 */
export function generateDualMetaPrompts(session: Session, testSet: QuestionAnswer[]): {
  exploration: string;
  exploitation: string;
} {
  return {
    exploration: generateMetaPrompt(session, testSet),
    exploitation: generateMetaPrompt(session, testSet)
  };
}

/**
 * Get default funnel configuration
 */
export function getDefaultFunnelConfig(): FunnelConfig {
  return {
    stage1TargetPrompts: 50,
    stage2TopX: 20,
    stage2SampleSize: 5,
    stage2NoImprovementLimit: 5,
    stage3TopX: 10,
    stage3NoImprovementLimit: 5
  };
}

/**
 * Create a new session with funnel support
 */
export function createSession(name: string, config: OPROConfig, funnelConfig?: FunnelConfig): Session {
  const sessionId = generateId();
  const now = Date.now();

  const session: Session = {
    id: sessionId,
    name,
    currentStep: 0,
    steps: [
      {
        stepNumber: 0,
        prompts: [],
        stage: 'exploration'
      }
    ],
    config,
    funnelConfig: funnelConfig || getDefaultFunnelConfig(),
    currentStage: 'exploration',
    stageData: {
      exploration: {
        totalPromptsGenerated: 0
      },
      crossover: {
        selectedPrompts: [],
        noImprovementCount: 0,
        bestScore: 0
      },
      exploitation: {
        selectedPrompts: [],
        noImprovementCount: 0,
        bestScore: 0
      }
    },
    createdAt: now,
    updatedAt: now,
  };

  const sessions = getAllSessions();
  sessions.push(session);
  saveAllSessions(sessions);

  return session;
}

/**
 * Update a session
 */
export function updateSession(session: Session): void {
  const sessions = getAllSessions();
  const index = sessions.findIndex(s => s.id === session.id);
  
  if (index === -1) {
    throw new Error(`Session ${session.id} not found`);
  }
  
  session.updatedAt = Date.now();
  sessions[index] = session;
  saveAllSessions(sessions);
}

/**
 * Delete a session
 */
export function deleteSession(sessionId: string): void {
  const sessions = getAllSessions();
  const filtered = sessions.filter(s => s.id !== sessionId);
  saveAllSessions(filtered);
}

/**
 * Add prompts to a step
 */
export function addPromptsToStep(session: Session, stepNumber: number, promptTexts: string[]): Session {
  const step = session.steps.find(s => s.stepNumber === stepNumber);
  
  if (!step) {
    throw new Error(`Step ${stepNumber} not found in session ${session.id}`);
  }
  
  const newPrompts: Prompt[] = promptTexts.map(text => ({
    id: generateId(),
    text,
    score: null,
    state: 'pending' as const,
    createdAt: Date.now(),
    stage: session.currentStage
  }));
  
  step.prompts.push(...newPrompts);
  
  // Update exploration count
  if (session.currentStage === 'exploration') {
    session.stageData.exploration.totalPromptsGenerated += promptTexts.length;
  }
  
  updateSession(session);
  
  return session;
}

/**
 * Update a prompt's state and score
 */
export function updatePrompt(session: Session, promptId: string, updates: Partial<Prompt>): Session {
  for (const step of session.steps) {
    const prompt = step.prompts.find(p => p.id === promptId);
    if (prompt) {
      Object.assign(prompt, updates);
      updateSession(session);
      return session;
    }
  }
  throw new Error(`Prompt ${promptId} not found in session ${session.id}`);
}

/**
 * Get all scored prompts from all steps
 */
export function getAllScoredPrompts(session: Session): Prompt[] {
  const allPrompts: Prompt[] = [];
  for (const step of session.steps) {
    const scored = step.prompts.filter(p => p.score !== null);
    allPrompts.push(...scored);
  }
  return allPrompts;
}

/**
 * Get top X prompts by score
 */
export function getTopPrompts(session: Session, topX: number): Prompt[] {
  const allScored = getAllScoredPrompts(session);
  return allScored
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, topX);
}

/**
 * Check if should transition to next stage
 */
export function checkStageTransition(session: Session): { shouldTransition: boolean; nextStage: FunnelStage | null; reason: string } {
  const currentStage = session.currentStage;
  
  if (currentStage === 'exploration') {
    const totalGenerated = session.stageData.exploration.totalPromptsGenerated;
    const target = session.funnelConfig.stage1TargetPrompts;
    
    if (totalGenerated >= target) {
      return {
        shouldTransition: true,
        nextStage: 'crossover',
        reason: `Exploration complete: ${totalGenerated}/${target} prompts generated`
      };
    }
  }
  
  if (currentStage === 'crossover') {
    const noImprovementCount = session.stageData.crossover.noImprovementCount;
    const limit = session.funnelConfig.stage2NoImprovementLimit;
    
    if (noImprovementCount >= limit) {
      return {
        shouldTransition: true,
        nextStage: 'exploitation',
        reason: `Crossover complete: ${noImprovementCount} steps without improvement`
      };
    }
  }
  
  if (currentStage === 'exploitation') {
    const noImprovementCount = session.stageData.exploitation.noImprovementCount;
    const limit = session.funnelConfig.stage3NoImprovementLimit;
    
    if (noImprovementCount >= limit) {
      return {
        shouldTransition: true,
        nextStage: null,
        reason: `Exploitation complete: ${noImprovementCount} steps without improvement`
      };
    }
  }
  
  return { shouldTransition: false, nextStage: null, reason: '' };
}

/**
 * Transition to the next stage
 */
export function transitionToNextStage(session: Session): Session {
  const currentStage = session.currentStage;
  
  if (currentStage === 'exploration') {
    // Select top X prompts for crossover
    const topPrompts = getTopPrompts(session, session.funnelConfig.stage2TopX);
    session.stageData.crossover.selectedPrompts = topPrompts;
    session.stageData.crossover.bestScore = topPrompts[0]?.score || 0;
    session.currentStage = 'crossover';
    
    console.log(`🔄 Transitioning to CROSSOVER stage with ${topPrompts.length} selected prompts`);
  }
  else if (currentStage === 'crossover') {
    // Collect all prompts from crossover and select top X for exploitation
    const allCrossoverPrompts = getAllScoredPrompts(session).filter(p => 
      p.stage === 'crossover' || session.stageData.crossover.selectedPrompts.some(sp => sp.id === p.id)
    );
    const topPrompts = [...allCrossoverPrompts]
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, session.funnelConfig.stage3TopX);
    
    session.stageData.exploitation.selectedPrompts = topPrompts;
    session.stageData.exploitation.bestScore = topPrompts[0]?.score || 0;
    session.currentStage = 'exploitation';
    
    console.log(`🔄 Transitioning to EXPLOITATION stage with ${topPrompts.length} selected prompts`);
  }
  
  updateSession(session);
  return session;
}

/**
 * Update improvement tracking after scoring
 */
export function updateImprovementTracking(session: Session, newScores: number[]): Session {
  const maxNewScore = Math.max(...newScores);
  
  if (session.currentStage === 'crossover') {
    if (maxNewScore > session.stageData.crossover.bestScore) {
      session.stageData.crossover.bestScore = maxNewScore;
      session.stageData.crossover.noImprovementCount = 0;
      console.log(`✅ Crossover improvement! New best: ${maxNewScore}`);
    } else {
      session.stageData.crossover.noImprovementCount++;
      console.log(`⏸ Crossover no improvement: ${session.stageData.crossover.noImprovementCount}/${session.funnelConfig.stage2NoImprovementLimit}`);
    }
    
    // Add new prompts to selected pool
    const newPrompts = getAllScoredPrompts(session).filter(p => 
      p.stage === 'crossover' && !session.stageData.crossover.selectedPrompts.some(sp => sp.id === p.id)
    );
    session.stageData.crossover.selectedPrompts.push(...newPrompts);
  }
  
  if (session.currentStage === 'exploitation') {
    if (maxNewScore > session.stageData.exploitation.bestScore) {
      session.stageData.exploitation.bestScore = maxNewScore;
      session.stageData.exploitation.noImprovementCount = 0;
      console.log(`✅ Exploitation improvement! New best: ${maxNewScore}`);
      
      // Update selected prompts to keep only top X
      const allPrompts = [...session.stageData.exploitation.selectedPrompts];
      const newPrompts = getAllScoredPrompts(session).filter(p => 
        p.stage === 'exploitation' && !allPrompts.some(sp => sp.id === p.id)
      );
      allPrompts.push(...newPrompts);
      
      session.stageData.exploitation.selectedPrompts = allPrompts
        .sort((a, b) => (b.score || 0) - (a.score || 0))
        .slice(0, session.funnelConfig.stage3TopX);
    } else {
      session.stageData.exploitation.noImprovementCount++;
      console.log(`⏸ Exploitation no improvement: ${session.stageData.exploitation.noImprovementCount}/${session.funnelConfig.stage3NoImprovementLimit}`);
    }
  }
  
  updateSession(session);
  return session;
}

/**
 * Create a new step
 */
export function createNextStep(session: Session): Session {
  const newStep: Step = {
    stepNumber: session.currentStep + 1,
    prompts: [],
    stage: session.currentStage
  };

  session.steps.push(newStep);
  session.currentStep = newStep.stepNumber;
  updateSession(session);

  return session;
}

/**
 * Get the current step of a session
 */
export function getCurrentStep(session: Session): Step | null {
  return session.steps.find(s => s.stepNumber === session.currentStep) || null;
}