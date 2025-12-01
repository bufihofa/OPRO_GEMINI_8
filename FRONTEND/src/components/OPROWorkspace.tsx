import { useState, useEffect, useRef } from 'react';
import type { Session, Prompt, FunnelStage } from '../types/opro';
import {
  getCurrentStep,
  updatePrompt,
  addPromptsToStep,
  getSession,
  createNextStep,
  generateMetaPrompt,
  checkStageTransition,
  transitionToNextStage,
  updateImprovementTracking
} from '../utils/sessionStorage';
import { generatePrompts, scorePrompt } from '../api/gemini';
import { readTSVFile, type QuestionAnswer } from '../utils/tsvReader';
import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

interface OPROWorkspaceProps {
  session: Session;
  onBack: () => void;
}

export function OPROWorkspace({ session: initialSession, onBack }: OPROWorkspaceProps) {
  const [session, setSession] = useState<Session>(initialSession);
  const [testData, setTestData] = useState<QuestionAnswer[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isScoringBatch, setIsScoringBatch] = useState(false);
  const [scoringBatchIds, setScoringBatchIds] = useState<Set<string>>(new Set());
  const [fullyAutomatic, setFullyAutomatic] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [sortColumn, setSortColumn] = useState<'step' | 'score' | 'state' | 'createdAt' | 'stage'>('score');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  
  // Custom prompt scoring
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [customPromptScore, setCustomPromptScore] = useState<number | null>(null);
  const [isScoringCustom, setIsScoringCustom] = useState(false);

  // Log messages
  const [logMessages, setLogMessages] = useState<string[]>([]);

  const pendingTimeoutsRef = useRef<number[]>([]);
  const activeSessionIdRef = useRef<string>(initialSession.id);
  const stopRequestedRef = useRef<boolean>(false);

  const currentStep = getCurrentStep(session);

  const addLog = (message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setLogMessages(prev => [...prev, `[${timestamp}] ${message}`]);
  };

  // Reset state when session changes
  useEffect(() => {
    pendingTimeoutsRef.current.forEach(timeout => clearTimeout(timeout));
    pendingTimeoutsRef.current = [];
    activeSessionIdRef.current = initialSession.id;
    stopRequestedRef.current = false;
    
    setSession(initialSession);
    setIsGenerating(false);
    setIsScoringBatch(false);
    setScoringBatchIds(new Set());
    setFullyAutomatic(false);
    setIsRunning(false);
    setSortColumn('score');
    setSortDirection('desc');
    setCustomPrompt('');
    setCustomPromptScore(null);
    setIsScoringCustom(false);
    setLogMessages([]);
  }, [initialSession.id]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      pendingTimeoutsRef.current.forEach(timeout => clearTimeout(timeout));
      pendingTimeoutsRef.current = [];
      stopRequestedRef.current = true;
    };
  }, []);

  // Load test data
  useEffect(() => {
    readTSVFile('gsm_train.tsv')
      .then(data => setTestData(data))
      .catch(error => console.error('Error loading test data:', error));
  }, []);

  const refreshSession = () => {
    const updated = getSession(session.id);
    if (updated) {
      setSession(updated);
    }
  };

  const getStageColor = (stage: FunnelStage) => {
    switch (stage) {
      case 'exploration': return '#2196F3';
      case 'crossover': return '#FF9800';
      case 'exploitation': return '#4CAF50';
      default: return '#999';
    }
  };

  const getStageProgress = () => {
    switch (session.currentStage) {
      case 'exploration':
        return `${session.stageData.exploration.totalPromptsGenerated}/${session.funnelConfig.stage1TargetPrompts} prompts`;
      case 'crossover':
        return `Best: ${session.stageData.crossover.bestScore.toFixed(1)}% | No improvement: ${session.stageData.crossover.noImprovementCount}/${session.funnelConfig.stage2NoImprovementLimit}`;
      case 'exploitation':
        return `Best: ${session.stageData.exploitation.bestScore.toFixed(1)}% | No improvement: ${session.stageData.exploitation.noImprovementCount}/${session.funnelConfig.stage3NoImprovementLimit}`;
      default:
        return '';
    }
  };

  /**
   * Generate prompts for current step
   */
  const generatePromptsForStep = async (currentSession: Session): Promise<string[]> => {
    const metaPrompt = generateMetaPrompt(currentSession, testData);
    
    addLog(`📝 Stage: ${currentSession.currentStage}`);
    addLog(`📝 Generating ${currentSession.config.k} prompts...`);

    const prompts = await generatePrompts(
      metaPrompt,
      currentSession.config.k,
      currentSession.config.optimizerTemperature,
      currentSession.config.optimizerModel
    );

    addLog(`✅ Generated ${prompts.length} prompts`);
    return prompts;
  };

  /**
   * Score all prompts in a step
   */
  const scorePromptsInStep = async (currentSession: Session, promptsToScore: Prompt[]): Promise<number[]> => {
    addLog(`📊 Scoring ${promptsToScore.length} prompts...`);
    
    const newScores: number[] = [];
    
    // Mark all as scoring
    for (const prompt of promptsToScore) {
      updatePrompt(currentSession, prompt.id, { state: 'scoring' });
    }
    refreshSession();

    // Score all in parallel
    const scoringPromises = promptsToScore.map((prompt, index) => {
      return scorePrompt(
        prompt.text,
        testData,
        currentSession.config.scorerTemperature,
        currentSession.config.scorerModel
      )
      .then(score => {
        const roundedScore = Math.round(score * 100) / 100;
        newScores.push(roundedScore);
        
        updatePrompt(currentSession, prompt.id, {
          state: 'scored',
          score: roundedScore
        });
        
        addLog(`  ✓ Prompt ${index + 1}: ${roundedScore.toFixed(2)}%`);
        return roundedScore;
      })
      .catch(error => {
        console.error(`Failed to score prompt ${index + 1}:`, error);
        updatePrompt(currentSession, prompt.id, { state: 'pending' });
        throw error;
      });
    });

    await Promise.all(scoringPromises);
    refreshSession();
    
    const maxScore = Math.max(...newScores);
    const avgScore = newScores.reduce((a, b) => a + b, 0) / newScores.length;
    addLog(`📊 Batch complete: Max=${maxScore.toFixed(2)}%, Avg=${avgScore.toFixed(2)}%`);
    
    return newScores;
  };

  /**
   * Run a single step: generate → score → update tracking
   */
  const runSingleStep = async (currentSession: Session): Promise<{ session: Session; scores: number[] }> => {
    const step = getCurrentStep(currentSession);
    if (!step) throw new Error('Current step not found');

    // Generate prompts
    const prompts = await generatePromptsForStep(currentSession);
    
    // Add to step
    addPromptsToStep(currentSession, step.stepNumber, prompts);
    refreshSession();

    // Get fresh session and score
    const freshSession = getSession(currentSession.id);
    if (!freshSession) throw new Error('Session not found after adding prompts');

    const freshStep = getCurrentStep(freshSession);
    if (!freshStep) throw new Error('Step not found after adding prompts');

    const unscoredPrompts = freshStep.prompts.filter(p => p.state === 'pending');
    const scores = await scorePromptsInStep(freshSession, unscoredPrompts);

    // Update improvement tracking for crossover/exploitation
    const postScoreSession = getSession(currentSession.id);
    if (postScoreSession && postScoreSession.currentStage !== 'exploration' && scores.length > 0) {
      updateImprovementTracking(postScoreSession, scores);
      refreshSession();
    }

    const finalSession = getSession(currentSession.id);
    if (!finalSession) throw new Error('Session not found after scoring');

    return { session: finalSession, scores };
  };

  /**
   * Main funnel automation loop
   */
  const runFunnelOptimization = async () => {
    if (testData.length === 0) {
      alert('Test data not loaded yet');
      return;
    }

    setIsRunning(true);
    stopRequestedRef.current = false;
    addLog('🚀 Starting Funnel Optimization...');

    try {
      let currentSession = getSession(session.id);
      if (!currentSession) throw new Error('Session not found');

      // Main optimization loop
      while (!stopRequestedRef.current) {
        const stage = currentSession.currentStage;
        addLog(`\n${'='.repeat(50)}`);
        addLog(`📍 Stage: ${stage.toUpperCase()} | Step: ${currentSession.currentStep}`);

        // Run single step
        const result = await runSingleStep(currentSession);
        currentSession = result.session;
        refreshSession();

        // Check for stop request
        if (stopRequestedRef.current) {
          addLog('⏹️ Stop requested by user');
          break;
        }

        // Check stage transition
        const transition = checkStageTransition(currentSession);
        
        if (transition.shouldTransition) {
          addLog(`🔄 ${transition.reason}`);
          
          if (transition.nextStage) {
            // Transition to next stage
            transitionToNextStage(currentSession);
            refreshSession();
            currentSession = getSession(session.id)!;
            addLog(`✅ Transitioned to ${transition.nextStage.toUpperCase()}`);
            
            // Create new step for new stage
            currentSession = createNextStep(currentSession);
            refreshSession();
          } else {
            // Optimization complete (exploitation finished)
            addLog('🎉 Funnel optimization complete!');
            break;
          }
        } else {
          // Continue in current stage - create next step
          currentSession = createNextStep(currentSession);
          refreshSession();
        }

        // Small delay between steps
        await new Promise(resolve => setTimeout(resolve, 500));
      }

    } catch (error) {
      console.error('Error during funnel optimization:', error);
      addLog(`❌ Error: ${error}`);
      alert('Error during optimization. Check console for details.');
    } finally {
      setIsRunning(false);
      addLog('\n🏁 Optimization stopped');
    }
  };

  const handleStop = () => {
    stopRequestedRef.current = true;
    addLog('⏹️ Stopping optimization...');
  };

  const handleManualStageTransition = () => {
    const freshSession = getSession(session.id);
    if (!freshSession) return;

    const transition = checkStageTransition(freshSession);
    if (transition.shouldTransition && transition.nextStage) {
      if (confirm(`Transition to ${transition.nextStage} stage?\n${transition.reason}`)) {
        transitionToNextStage(freshSession);
        refreshSession();
        addLog(`🔄 Manually transitioned to ${transition.nextStage}`);
      }
    } else {
      alert('Stage transition conditions not met yet.');
    }
  };

  const handleGeneratePrompts = async () => {
    if (testData.length === 0) {
      alert('Test data not loaded yet');
      return;
    }

    setIsGenerating(true);
    try {
      const freshSession = getSession(session.id);
      if (!freshSession) return;

      const freshStep = getCurrentStep(freshSession);
      if (!freshStep) return;

      const prompts = await generatePromptsForStep(freshSession);
      addPromptsToStep(freshSession, freshStep.stepNumber, prompts);
      refreshSession();
    } catch (error) {
      console.error('Error generating prompts:', error);
      alert('Failed to generate prompts. Check console for details.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleScoreBatch = async () => {
    if (testData.length === 0) {
      alert('Test data not loaded yet');
      return;
    }

    setIsScoringBatch(true);
    try {
      const freshSession = getSession(session.id);
      if (!freshSession) return;

      const freshStep = getCurrentStep(freshSession);
      if (!freshStep) return;

      const unscoredPrompts = freshStep.prompts.filter(p => p.state === 'pending');
      if (unscoredPrompts.length === 0) {
        addLog('No unscored prompts');
        return;
      }

      setScoringBatchIds(new Set(unscoredPrompts.map(p => p.id)));
      const scores = await scorePromptsInStep(freshSession, unscoredPrompts);

      // Update improvement tracking
      const postScoreSession = getSession(session.id);
      if (postScoreSession && postScoreSession.currentStage !== 'exploration' && scores.length > 0) {
        updateImprovementTracking(postScoreSession, scores);
        refreshSession();
      }
    } catch (error) {
      console.error('Error scoring prompts:', error);
      alert('Failed to score prompts. Check console for details.');
    } finally {
      setIsScoringBatch(false);
      setScoringBatchIds(new Set());
    }
  };

  const handleNextStep = () => {
    const freshSession = getSession(session.id);
    if (!freshSession) return;

    const freshStep = getCurrentStep(freshSession);
    if (!freshStep) return;

    const allScored = freshStep.prompts.length > 0 && freshStep.prompts.every(p => p.state === 'scored');
    if (!allScored) {
      alert('Please score all prompts before proceeding to the next step');
      return;
    }

    const updatedSession = createNextStep(freshSession);
    setSession(updatedSession);
    addLog(`➡️ Created step ${updatedSession.currentStep}`);
  };

  const handleScoreCustomPrompt = async () => {
    if (testData.length === 0) {
      alert('Test data not loaded yet');
      return;
    }

    setIsScoringCustom(true);
    setCustomPromptScore(null);

    try {
      const score = await scorePrompt(
        customPrompt,
        testData,
        session.config.scorerTemperature,
        session.config.scorerModel
      );

      setCustomPromptScore(Math.round(score * 100) / 100);
      addLog(`📊 Custom prompt score: ${score.toFixed(2)}%`);
    } catch (error) {
      console.error('Error scoring custom prompt:', error);
      alert('Failed to score custom prompt. Check console for details.');
    } finally {
      setIsScoringCustom(false);
    }
  };

  if (!currentStep) {
    return <div>Error: Current step not found</div>;
  }

  const allScored = currentStep.prompts.length > 0 && currentStep.prompts.every(p => p.state === 'scored');
  const hasPrompts = currentStep.prompts.length > 0;

  // Get all prompts from all steps
  const allPrompts = session.steps.flatMap(step =>
    step.prompts.map(prompt => ({
      ...prompt,
      stepNumber: step.stepNumber
    }))
  );

  // Sort prompts
  const sortedPrompts = [...allPrompts].sort((a, b) => {
    let comparison = 0;
    switch (sortColumn) {
      case 'step':
        comparison = a.stepNumber - b.stepNumber;
        break;
      case 'score':
        comparison = (a.score ?? -1) - (b.score ?? -1);
        break;
      case 'state':
        comparison = a.state.localeCompare(b.state);
        break;
      case 'stage':
        comparison = a.stage.localeCompare(b.stage);
        break;
      case 'createdAt':
        comparison = a.createdAt - b.createdAt;
        break;
    }
    return sortDirection === 'asc' ? comparison : -comparison;
  });

  // Chart data
  const allPromptsChartData = session.steps.flatMap(step =>
    step.prompts
      .filter(p => p.score !== null)
      .map(prompt => ({
        step: step.stepNumber,
        score: prompt.score!,
        promptText: prompt.text.substring(0, 50) + '...',
        state: prompt.state,
        stage: prompt.stage,
        id: prompt.id
      }))
  );

  const handleSort = (column: 'step' | 'score' | 'state' | 'createdAt' | 'stage') => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection(column === 'score' ? 'desc' : 'asc');
    }
  };

  const transition = checkStageTransition(session);

  // Get top prompts for display
  const topPrompts = [...allPrompts]
    .filter(p => p.score !== null)
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 10);

  return (
    <div style={{ padding: '20px' }}>
      {/* Header */}
      <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2>{session.name} - Step {session.currentStep}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '5px' }}>
            <span style={{
              padding: '5px 12px',
              borderRadius: '4px',
              fontSize: '14px',
              fontWeight: 'bold',
              backgroundColor: getStageColor(session.currentStage),
              color: 'white',
              textTransform: 'uppercase'
            }}>
              {session.currentStage}
            </span>
            <span style={{ fontSize: '14px', color: '#666' }}>
              {getStageProgress()}
            </span>
          </div>
          <div style={{ fontSize: '12px', color: '#666', marginTop: '5px' }}>
            k={session.config.k} | Optimizer: {session.config.optimizerModel} | Scorer: {session.config.scorerModel}
          </div>
        </div>
        <button onClick={onBack} style={{ padding: '10px 20px' }}>
          Back to Sessions
        </button>
      </div>

      {/* Stage Progress Bar */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px' }}>
        <h4 style={{ marginBottom: '10px' }}>Funnel Progress</h4>
        <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
          <div style={{
            flex: 1,
            padding: '10px',
            borderRadius: '5px',
            backgroundColor: session.currentStage === 'exploration' ? '#2196F3' : '#e0e0e0',
            color: session.currentStage === 'exploration' ? 'white' : '#666',
            textAlign: 'center',
            fontWeight: session.currentStage === 'exploration' ? 'bold' : 'normal'
          }}>
            Stage 1: Exploration
            <div style={{ fontSize: '11px', marginTop: '3px' }}>
              {session.stageData.exploration.totalPromptsGenerated}/{session.funnelConfig.stage1TargetPrompts}
            </div>
          </div>
          <span>→</span>
          <div style={{
            flex: 1,
            padding: '10px',
            borderRadius: '5px',
            backgroundColor: session.currentStage === 'crossover' ? '#FF9800' : '#e0e0e0',
            color: session.currentStage === 'crossover' ? 'white' : '#666',
            textAlign: 'center',
            fontWeight: session.currentStage === 'crossover' ? 'bold' : 'normal'
          }}>
            Stage 2: Crossover
            {session.currentStage !== 'exploration' && (
              <div style={{ fontSize: '11px', marginTop: '3px' }}>
                Best: {session.stageData.crossover.bestScore.toFixed(1)}%
              </div>
            )}
          </div>
          <span>→</span>
          <div style={{
            flex: 1,
            padding: '10px',
            borderRadius: '5px',
            backgroundColor: session.currentStage === 'exploitation' ? '#4CAF50' : '#e0e0e0',
            color: session.currentStage === 'exploitation' ? 'white' : '#666',
            textAlign: 'center',
            fontWeight: session.currentStage === 'exploitation' ? 'bold' : 'normal'
          }}>
            Stage 3: Exploitation
            {session.currentStage === 'exploitation' && (
              <div style={{ fontSize: '11px', marginTop: '3px' }}>
                Best: {session.stageData.exploitation.bestScore.toFixed(1)}%
              </div>
            )}
          </div>
        </div>
        
        {transition.shouldTransition && transition.nextStage && (
          <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#fff3e0', borderRadius: '5px' }}>
            <span style={{ color: '#FF9800' }}>⚠️ {transition.reason}</span>
            <button
              onClick={handleManualStageTransition}
              disabled={isRunning}
              style={{ marginLeft: '10px', padding: '5px 10px', backgroundColor: '#FF9800', color: 'white', border: 'none', borderRadius: '3px', cursor: isRunning ? 'not-allowed' : 'pointer' }}
            >
              Transition to {transition.nextStage}
            </button>
          </div>
        )}
      </div>

      {/* Main Controls */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '2px solid #4CAF50', borderRadius: '5px', backgroundColor: '#f9fff9' }}>
        <h3 style={{ marginBottom: '15px' }}>🚀 Funnel Optimization</h3>
        
        <div style={{ display: 'flex', gap: '10px', marginBottom: '15px' }}>
          {!isRunning ? (
            <button
              onClick={runFunnelOptimization}
              disabled={testData.length === 0}
              style={{
                padding: '15px 30px',
                fontSize: '16px',
                backgroundColor: '#4CAF50',
                color: 'white',
                border: 'none',
                borderRadius: '5px',
                cursor: testData.length === 0 ? 'not-allowed' : 'pointer',
                fontWeight: 'bold'
              }}
            >
              ▶️ Start Automatic Funnel
            </button>
          ) : (
            <button
              onClick={handleStop}
              style={{
                padding: '15px 30px',
                fontSize: '16px',
                backgroundColor: '#f44336',
                color: 'white',
                border: 'none',
                borderRadius: '5px',
                cursor: 'pointer',
                fontWeight: 'bold'
              }}
            >
              ⏹️ Stop
            </button>
          )}
        </div>

        <div style={{ fontSize: '12px', color: '#666' }}>
          <strong>Funnel Flow:</strong><br/>
          1️⃣ <strong>Exploration</strong>: Generate {session.funnelConfig.stage1TargetPrompts} diverse prompts (no history)<br/>
          2️⃣ <strong>Crossover</strong>: Select top {session.funnelConfig.stage2TopX}, combine features, stop after {session.funnelConfig.stage2NoImprovementLimit} steps w/o improvement<br/>
          3️⃣ <strong>Exploitation</strong>: Keep top {session.funnelConfig.stage3TopX}, fine-tune with trajectory history, stop after {session.funnelConfig.stage3NoImprovementLimit} steps w/o improvement
        </div>
      </div>

      {/* Manual Controls */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px' }}>
        <h4 style={{ marginBottom: '10px' }}>Manual Controls</h4>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={handleGeneratePrompts}
            disabled={isGenerating || isRunning || testData.length === 0}
            style={{
              padding: '10px 20px',
              backgroundColor: '#2196F3',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: (isGenerating || isRunning || testData.length === 0) ? 'not-allowed' : 'pointer'
            }}
          >
            {isGenerating ? 'Generating...' : 'Generate Prompts'}
          </button>
          
          <button
            onClick={handleScoreBatch}
            disabled={isScoringBatch || isRunning || testData.length === 0 || !hasPrompts}
            style={{
              padding: '10px 20px',
              backgroundColor: '#FF9800',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: (isScoringBatch || isRunning || testData.length === 0 || !hasPrompts) ? 'not-allowed' : 'pointer'
            }}
          >
            {isScoringBatch ? 'Scoring...' : 'Score All Prompts'}
          </button>
          
          <button
            onClick={handleNextStep}
            disabled={!allScored || isRunning}
            style={{
              padding: '10px 20px',
              backgroundColor: '#4CAF50',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: (!allScored || isRunning) ? 'not-allowed' : 'pointer'
            }}
          >
            Next Step →
          </button>
        </div>
      </div>

      {/* Log Output */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px', backgroundColor: '#1e1e1e' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h4 style={{ color: '#fff', margin: 0 }}>📋 Log Output</h4>
          <button
            onClick={() => setLogMessages([])}
            style={{ padding: '5px 10px', fontSize: '12px', backgroundColor: '#555', color: 'white', border: 'none', borderRadius: '3px', cursor: 'pointer' }}
          >
            Clear
          </button>
        </div>
        <div style={{
          height: '200px',
          overflow: 'auto',
          fontFamily: 'monospace',
          fontSize: '12px',
          color: '#0f0',
          whiteSpace: 'pre-wrap'
        }}>
          {logMessages.length === 0 ? (
            <span style={{ color: '#666' }}>No log messages yet...</span>
          ) : (
            logMessages.map((msg, i) => <div key={i}>{msg}</div>)
          )}
        </div>
      </div>

      {/* Top Prompts */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px' }}>
        <h4 style={{ marginBottom: '10px' }}>🏆 Top 10 Prompts</h4>
        {topPrompts.length === 0 ? (
          <p style={{ color: '#666' }}>No scored prompts yet.</p>
        ) : (
          <div>
            {topPrompts.map((prompt, index) => (
              <div key={prompt.id} style={{
                padding: '10px',
                marginBottom: '5px',
                backgroundColor: index === 0 ? '#fff9c4' : '#f5f5f5',
                borderRadius: '4px',
                border: index === 0 ? '2px solid #ffc107' : '1px solid #ddd'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 'bold', color: '#333' }}>
                    #{index + 1} - {prompt.score?.toFixed(2)}%
                  </span>
                  <span style={{
                    padding: '2px 8px',
                    borderRadius: '3px',
                    fontSize: '11px',
                    backgroundColor: getStageColor(prompt.stage),
                    color: 'white'
                  }}>
                    {prompt.stage}
                  </span>
                </div>
                <div style={{ marginTop: '5px', fontSize: '13px', color: '#555' }}>
                  {prompt.text}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Custom Prompt Scoring */}
      <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #4CAF50', borderRadius: '5px', backgroundColor: '#f9fff9' }}>
        <h3>Custom Prompt Scoring</h3>
        <textarea
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder="Enter your custom prompt here..."
          disabled={isScoringCustom}
          style={{
            width: '100%',
            minHeight: '100px',
            padding: '10px',
            fontFamily: 'monospace',
            fontSize: '13px',
            border: '1px solid #ccc',
            borderRadius: '4px',
            marginBottom: '10px'
          }}
        />
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button
            onClick={handleScoreCustomPrompt}
            disabled={isScoringCustom || testData.length === 0 || !customPrompt.trim()}
            style={{
              padding: '10px 20px',
              backgroundColor: '#4CAF50',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: (isScoringCustom || testData.length === 0 || !customPrompt.trim()) ? 'not-allowed' : 'pointer'
            }}
          >
            {isScoringCustom ? 'Scoring...' : 'Score Custom Prompt'}
          </button>
          {customPromptScore !== null && (
            <div style={{ fontSize: '16px', fontWeight: 'bold', color: '#333' }}>
              Score: {customPromptScore.toFixed(2)}%
            </div>
          )}
        </div>
      </div>

      {/* All Prompts Table */}
      <div style={{ marginBottom: '20px' }}>
        <h3>All Prompts ({allPrompts.length})</h3>
        <div style={{ maxHeight: '400px', overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead style={{ position: 'sticky', top: 0, backgroundColor: '#f5f5f5' }}>
              <tr>
                <th style={{ padding: '10px', borderBottom: '2px solid #ddd', cursor: 'pointer' }} onClick={() => handleSort('step')}>
                  Step {sortColumn === 'step' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th style={{ padding: '10px', borderBottom: '2px solid #ddd', cursor: 'pointer' }} onClick={() => handleSort('stage')}>
                  Stage {sortColumn === 'stage' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th style={{ padding: '10px', borderBottom: '2px solid #ddd', textAlign: 'left' }}>
                  Prompt
                </th>
                <th style={{ padding: '10px', borderBottom: '2px solid #ddd', cursor: 'pointer' }} onClick={() => handleSort('score')}>
                  Score {sortColumn === 'score' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th style={{ padding: '10px', borderBottom: '2px solid #ddd', cursor: 'pointer' }} onClick={() => handleSort('state')}>
                  State {sortColumn === 'state' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedPrompts.map((prompt) => (
                <tr key={prompt.id} style={{ backgroundColor: prompt.state === 'scored' ? '#e8f5e9' : '#fff3e3' }}>
                  <td style={{ padding: '10px', borderBottom: '1px solid #ddd', textAlign: 'center' }}>
                    {prompt.stepNumber}
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid #ddd', textAlign: 'center' }}>
                    <span style={{
                      padding: '2px 8px',
                      borderRadius: '3px',
                      fontSize: '11px',
                      backgroundColor: getStageColor(prompt.stage),
                      color: 'white'
                    }}>
                      {prompt.stage}
                    </span>
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid #ddd', maxWidth: '400px' }}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={prompt.text}>
                      {prompt.text}
                    </div>
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid #ddd', textAlign: 'center', fontWeight: 'bold' }}>
                    {prompt.state === 'scored' ? `${prompt.score!.toFixed(2)}%` : 'N/A'}
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid #ddd', textAlign: 'center' }}>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: '3px',
                      fontSize: '11px',
                      backgroundColor: prompt.state === 'scored' ? '#c8e6c9' : prompt.state === 'scoring' ? '#bbdefb' : '#ffccbc',
                      color: prompt.state === 'scored' ? '#2e7d32' : prompt.state === 'scoring' ? '#1565c0' : '#c62828'
                    }}>
                      {prompt.state}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* All Prompts Chart */}
      <div style={{ marginBottom: '20px' }}>
        <h3>Score Distribution by Step</h3>
        <div style={{ height: '300px' }}>
          <ResponsiveContainer>
            <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
              <CartesianGrid />
              <XAxis type="number" dataKey="step" name="Step" />
              <YAxis type="number" dataKey="score" name="Score" domain={[0, 100]} />
              <Tooltip 
                content={({ payload }) => {
                  if (payload && payload.length > 0) {
                    const data = payload[0].payload;
                    return (
                      <div style={{ backgroundColor: 'white', padding: '10px', border: '1px solid #ddd', borderRadius: '4px' }}>
                        <p><strong>Step:</strong> {data.step}</p>
                        <p><strong>Score:</strong> {data.score.toFixed(2)}%</p>
                        <p><strong>Stage:</strong> {data.stage}</p>
                        <p><strong>Prompt:</strong> {data.promptText}</p>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Legend />
              <Scatter 
                name="Prompts" 
                data={allPromptsChartData} 
                fill="#8884d8"
              />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}