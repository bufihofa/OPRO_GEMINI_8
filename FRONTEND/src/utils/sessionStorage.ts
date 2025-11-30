import type { Session, Step, Prompt, OPROConfig, QuestionAnswer } from '../types/opro';

const SESSIONS_KEY = 'opro_sessions';
function randomSample<T>(array: T[], n: number): T[] {
  const shuffled = [...array].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, Math.min(n, array.length));
}

function generateId(): string {
  return `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

export function getAllSessions(): Session[] {
  const sessionsJson = localStorage.getItem(SESSIONS_KEY);
  if (!sessionsJson) return [];
  try {
    const sessions = JSON.parse(sessionsJson);
    return sessions;
  } catch (error) {
    console.error('Error parsing sessions from localStorage:', error);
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

export function generateMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
  if (session.currentStep === 0) {
    return createInitialMetaPrompt(testSet, session.config.k);
  } else {
    return createCurrentMetaPrompt(session, testSet, session.config.k);
  }
}

function createInitialMetaPrompt(testSet: QuestionAnswer[], k: number = 4): string {
  // Randomly select 3 examples from the test set
  const examples = randomSample(testSet, 3);

  let metaPrompt = 
`Your task is to generate ${k} instructions to enhance score in solving diverse grade school math problems. 

Below are exemplar problems. Apply your <INS> sentence at the beginning of the answer.

`;

  // Add the random examples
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

function createCurrentMetaPrompt(session: Session, testSet: QuestionAnswer[], k: number = 4, isExploitation: boolean = false): string {
  // Collect all scored prompts from all previous steps
  const allScoredPrompts: Prompt[] = [];
  for (const step of session.steps) {
    const scoredInStep = step.prompts.filter(p => p.score !== null);
    allScoredPrompts.push(...scoredInStep);
  }

  // Remove duplicate prompts, keeping only the one with highest score
  const uniquePrompts = new Map<string, Prompt>();
  for (const prompt of allScoredPrompts) {
    const existing = uniquePrompts.get(prompt.text);
    if (!existing || (prompt.score || 0) > (existing.score || 0)) {
      uniquePrompts.set(prompt.text, prompt);
    }
  }
  // Sort by score descending and take top X
  const topX = session.config.topX;
  const topPrompts = Array.from(uniquePrompts.values())
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, topX);

  // Reverse to show in ascending order (low to high)
  topPrompts.reverse();

  

  let metaPrompt = 
`Your task is to generate ${session.config.k} prompt to enhance score in solving diverse grade school math problems. Scores range from 0 to 100 (higher is better).

Below are previous instructions with their precision scores, sorted ascending.

`;

  // Add previous instructions and scores (in ascending order)
  for (const prompt of topPrompts) {
    metaPrompt += `Score: ${prompt.score} <INS>${prompt.text}</INS>\n`;
  }

  metaPrompt += 
`
Below are exemplar problems. Apply your <INS> sentence at the beginning of the answer.

`;

  // Randomly select 3 examples from the test set
  const examples = randomSample(testSet, 3);

  // Add the random examples
  for (const example of examples) {
    metaPrompt += 
`Problem: <INS> ${example.question} 
Ground truth: <SOLVE> ${example.goldAnswer}
`;
  }

  if (isExploitation) {
    metaPrompt += `

Generate ${session.config.k} new instructions by making VERY MINIMAL modifications to the highest-scoring prompts above. You must:
- Preserve the exact sentence structure and length
- Keep all key phrases and terminology unchanged
- Only replace 1-2 words or add a single short phrase
- Maintain the same instructional style and tone
The variations should be so subtle that they appear almost identical.`;

}
  else {
    metaPrompt += `
Generate ${session.config.k} new instructions that will help solve similar problems correctly.`
  }

  return metaPrompt;
}

/**
 * Generate exploitation meta-prompt that focuses on top X prompts
 */
function createExploitationMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
  return createCurrentMetaPrompt(session, testSet, session.config.k, true);
}

/**
 * Generate both meta-prompts for dual strategy
 */
export function generateDualMetaPrompts(session: Session, testSet: QuestionAnswer[]): {
  exploration: string;
  exploitation: string;
} {
  if (session.currentStep === 0) {
    const initialPrompt = createInitialMetaPrompt(testSet, session.config.k);
    return {
      exploration: initialPrompt,
      exploitation: initialPrompt  // Same for first step
    };
  }
  
  return {
    exploration: createCurrentMetaPrompt(session, testSet, session.config.k),
    exploitation: createExploitationMetaPrompt(session, testSet)
  };
}

/**
 * Create a new session
 */
export function createSession(name: string, config: OPROConfig): Session {
  const sessionId = generateId();
  const now = Date.now();

  const session: Session = {
    id: sessionId,
    name,
    currentStep: 0,
    steps: [
      {
        stepNumber: 0,
        prompts: []
      }
    ],
    config,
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
  }));
  
  step.prompts.push(...newPrompts);
  updateSession(session);
  
  return session;
}

/**
 * Update a prompt's state and score
 */
export function updatePrompt(session: Session, promptId: string, updates: Partial<Prompt>): Session {
  let found = false;
  
  for (const step of session.steps) {
    const prompt = step.prompts.find(p => p.id === promptId);
    if (prompt) {
      Object.assign(prompt, updates);
      found = true;
      break;
    }
  }
  
  if (!found) {
    throw new Error(`Prompt ${promptId} not found in session ${session.id}`);
  }
  
  updateSession(session);
  return session;
}

/**
 * Create a new step with meta-prompt based on previous step's results
 */
export function createNextStep(session: Session): Session {
  const currentStep = session.steps.find(s => s.stepNumber === session.currentStep);

  if (!currentStep) {
    throw new Error(`Current step ${session.currentStep} not found`);
  }

  const newStep: Step = {
    stepNumber: session.currentStep + 1,
    prompts: []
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

