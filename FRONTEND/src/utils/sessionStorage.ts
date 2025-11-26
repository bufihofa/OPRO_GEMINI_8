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
    return createCurrentMetaPrompt(session, testSet);
  }
}

function createInitialMetaPrompt(testSet: QuestionAnswer[], k: number = 4): string {
  // Randomly select 3 examples from the test set
  const examples = randomSample(testSet, 3);

  let metaPrompt = 
`Your task is to generate the answer starting sentence <Start>. Below are some previous starting sentences with their scores. The score ranges from 0 to 100.

`;

  // For initial step, we don't have old instructions, so just add placeholder instruction
  metaPrompt += `text:
Let's think step by step.
score:
0.0

`;

  metaPrompt += `Below are some problems.

`;

  // Add the random examples with <Start> format
  for (const example of examples) {
    metaPrompt += `Q: ${example.question}
A: <Start>
Ground truth answer:
${example.goldAnswer}

`;
  }

  metaPrompt += `Generate a starting sentence that is different from all the <Start> sentences above, and has a higher score than all the <Start> sentences above. The starting sentence should begin with <Start> and end with </Start>. The starting sentence should be concise, effective, and generally applicable to all QA pairs above.`;

  return metaPrompt;
}

function createCurrentMetaPrompt(session: Session, testSet: QuestionAnswer[]): string {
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
  // Sort by score ascending (lower scores first) and take top X
  const topX = session.config.topX;
  const topPrompts = Array.from(uniquePrompts.values())
    .sort((a, b) => (a.score || 0) - (b.score || 0))
    .slice(0, topX);

  let metaPrompt = 
`Your task is to generate the answer starting sentence <Start>. Below are some previous starting sentences with their scores. The score ranges from 0 to 100.

`;

  // Add previous instructions and scores (in ascending order, format: text/score)
  for (const prompt of topPrompts) {
    const scoreValue = prompt.score !== null ? (prompt.score * 100).toFixed(1) : '0.0';
    metaPrompt += `text:
${prompt.text}
score:
${scoreValue}

`;
  }

  metaPrompt += `Below are some problems.

`;

  // Randomly select 3 examples from the test set
  const examples = randomSample(testSet, 3);

  // Add the random examples with <Start> format
  for (const example of examples) {
    metaPrompt += `Q: ${example.question}
A: <Start>
Ground truth answer:
${example.goldAnswer}

`;
  }

  metaPrompt += `Generate a starting sentence that is different from all the <Start> sentences above, and has a higher score than all the <Start> sentences above. The starting sentence should begin with <Start> and end with </Start>. The starting sentence should be concise, effective, and generally applicable to all QA pairs above.`;

  return metaPrompt;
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

