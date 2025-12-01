import { useState, useEffect } from 'react';
import type { Session, OPROConfig, FunnelConfig } from '../types/opro';
import { getAllSessions, createSession, deleteSession, getDefaultFunnelConfig } from '../utils/sessionStorage';
import { readTSVFile, type QuestionAnswer } from '../utils/tsvReader';

interface SessionManagerProps {
  onSelectSession: (session: Session) => void;
}

export function SessionManager({ onSelectSession }: SessionManagerProps) {
  const [sessions, setSessions] = useState<Session[]>(getAllSessions());
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [k, setK] = useState(3);
  const [topX, setTopX] = useState(20);
  const [optimizerModel, setOptimizerModel] = useState('gemini-2.5-flash');
  const [optimizerTemperature, setOptimizerTemperature] = useState(1.0);
  const [scorerModel, setScorerModel] = useState('gemini-2.5-flash-lite');
  const [scorerTemperature, setScorerTemperature] = useState(0.0);
  const [testData, setTestData] = useState<QuestionAnswer[]>([]);
  const [scoreData, setScoreData] = useState<QuestionAnswer[]>([]);
  
  // Funnel config
  const defaultFunnel = getDefaultFunnelConfig();
  const [stage1TargetPrompts, setStage1TargetPrompts] = useState(defaultFunnel.stage1TargetPrompts);
  const [stage2TopX, setStage2TopX] = useState(defaultFunnel.stage2TopX);
  const [stage2SampleSize, setStage2SampleSize] = useState(defaultFunnel.stage2SampleSize);
  const [stage2NoImprovementLimit, setStage2NoImprovementLimit] = useState(defaultFunnel.stage2NoImprovementLimit);
  const [stage3TopX, setStage3TopX] = useState(defaultFunnel.stage3TopX);
  const [stage3NoImprovementLimit, setStage3NoImprovementLimit] = useState(defaultFunnel.stage3NoImprovementLimit);

  // Load test data
  useEffect(() => {
    readTSVFile('gsm_train.tsv')
      .then(data => setTestData(data))
      .catch(error => console.error('Error loading train data:', error));
  }, []);

  const handleCreateSession = () => {
    if (!newSessionName.trim()) {
      alert('Please enter a session name');
      return;
    }

    if (testData.length === 0) {
      alert('Test data not loaded yet. Please wait a moment and try again.');
      return;
    }

    const config: OPROConfig = {
      k,
      topX,
      optimizerModel,
      optimizerTemperature,
      scorerModel,
      scorerTemperature,
    };

    const funnelConfig: FunnelConfig = {
      stage1TargetPrompts,
      stage2TopX,
      stage2SampleSize,
      stage2NoImprovementLimit,
      stage3TopX,
      stage3NoImprovementLimit
    };

    const session = createSession(newSessionName, config, funnelConfig);
    setSessions(getAllSessions());
    setNewSessionName('');
    setShowCreateForm(false);
    onSelectSession(session);
  };

  const handleDeleteSession = (sessionId: string) => {
    if (confirm('Are you sure you want to delete this session?')) {
      deleteSession(sessionId);
      setSessions(getAllSessions());
    }
  };

  const getStageColor = (stage: string) => {
    switch (stage) {
      case 'exploration': return '#2196F3';
      case 'crossover': return '#FF9800';
      case 'exploitation': return '#4CAF50';
      default: return '#999';
    }
  };

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <button onClick={() => setShowCreateForm(!showCreateForm)}>
          {showCreateForm ? 'Cancel' : 'Create New Session'}
        </button>
      </div>

      {showCreateForm && (
        <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px' }}>
          <h3>Create New Funnel OPRO Session</h3>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Session Name:
              <input
                type="text"
                value={newSessionName}
                onChange={(e) => setNewSessionName(e.target.value)}
                style={{ marginLeft: '10px', padding: '5px', width: '300px' }}
              />
            </label>
          </div>
          
          <h4 style={{ marginTop: '20px', marginBottom: '10px', color: '#2196F3' }}>Stage 1: Exploration (High Diversity)</h4>
          <div style={{ marginBottom: '10px', paddingLeft: '15px', borderLeft: '3px solid #2196F3' }}>
            <label>
              Target prompts to generate (n):
              <input
                type="number"
                value={stage1TargetPrompts}
                onChange={(e) => setStage1TargetPrompts(Number(e.target.value))}
                min="10"
                max="500"
                style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
              />
            </label>
            <div style={{ fontSize: '12px', color: '#666', marginTop: '5px' }}>
              Uses init meta-prompt without history, continuously generates k prompts per step
            </div>
          </div>

          <h4 style={{ marginTop: '20px', marginBottom: '10px', color: '#FF9800' }}>Stage 2: Selection & Crossover</h4>
          <div style={{ marginBottom: '10px', paddingLeft: '15px', borderLeft: '3px solid #FF9800' }}>
            <div style={{ marginBottom: '10px' }}>
              <label>
                Top X prompts to select from Stage 1:
                <input
                  type="number"
                  value={stage2TopX}
                  onChange={(e) => setStage2TopX(Number(e.target.value))}
                  min="5"
                  max="100"
                  style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
                />
              </label>
            </div>
            <div style={{ marginBottom: '10px' }}>
              <label>
                Random sample size for meta-prompt (m):
                <input
                  type="number"
                  value={stage2SampleSize}
                  onChange={(e) => setStage2SampleSize(Number(e.target.value))}
                  min="2"
                  max="20"
                  style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
                />
              </label>
            </div>
            <div style={{ marginBottom: '10px' }}>
              <label>
                Stop after N steps without improvement:
                <input
                  type="number"
                  value={stage2NoImprovementLimit}
                  onChange={(e) => setStage2NoImprovementLimit(Number(e.target.value))}
                  min="1"
                  max="20"
                  style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
                />
              </label>
            </div>
          </div>

          <h4 style={{ marginTop: '20px', marginBottom: '10px', color: '#4CAF50' }}>Stage 3: Exploitation (High Convergence)</h4>
          <div style={{ marginBottom: '10px', paddingLeft: '15px', borderLeft: '3px solid #4CAF50' }}>
            <div style={{ marginBottom: '10px' }}>
              <label>
                Top X prompts to keep:
                <input
                  type="number"
                  value={stage3TopX}
                  onChange={(e) => setStage3TopX(Number(e.target.value))}
                  min="3"
                  max="50"
                  style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
                />
              </label>
            </div>
            <div style={{ marginBottom: '10px' }}>
              <label>
                Stop after N steps without improvement:
                <input
                  type="number"
                  value={stage3NoImprovementLimit}
                  onChange={(e) => setStage3NoImprovementLimit(Number(e.target.value))}
                  min="1"
                  max="20"
                  style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
                />
              </label>
            </div>
          </div>

          <h4 style={{ marginTop: '20px', marginBottom: '10px' }}>OPRO Configuration</h4>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Prompts per step (k):
              <input
                type="number"
                value={k}
                onChange={(e) => setK(Number(e.target.value))}
                min="1"
                max="16"
                style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
              />
            </label>
          </div>

          <h4 style={{ marginTop: '20px', marginBottom: '10px' }}>Optimizer LLM Configuration</h4>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Optimizer Model:
              <select
                value={optimizerModel}
                onChange={(e) => setOptimizerModel(e.target.value)}
                style={{ marginLeft: '10px', padding: '5px', width: '200px' }}
              >
                <option value="gemini-2.5-flash-lite">gemini-2.5-flash-lite</option>
                <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro</option>
              </select>
            </label>
          </div>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Optimizer Temperature:
              <input
                type="number"
                value={optimizerTemperature}
                onChange={(e) => setOptimizerTemperature(Number(e.target.value))}
                min="0"
                max="2"
                step="0.1"
                style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
              />
            </label>
          </div>

          <h4 style={{ marginTop: '20px', marginBottom: '10px' }}>Scorer LLM Configuration</h4>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Scorer Model:
              <select
                value={scorerModel}
                onChange={(e) => setScorerModel(e.target.value)}
                style={{ marginLeft: '10px', padding: '5px', width: '200px' }}
              >
                <option value="gemini-2.5-flash-lite">gemini-2.5-flash-lite</option>
                <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro</option>
              </select>
            </label>
          </div>
          <div style={{ marginBottom: '10px' }}>
            <label>
              Scorer Temperature:
              <input
                type="number"
                value={scorerTemperature}
                onChange={(e) => setScorerTemperature(Number(e.target.value))}
                min="0"
                max="2"
                step="0.1"
                style={{ marginLeft: '10px', padding: '5px', width: '100px' }}
              />
            </label>
          </div>

          <button 
            onClick={handleCreateSession}
            style={{ marginTop: '15px', padding: '10px 20px', fontSize: '16px', backgroundColor: '#4CAF50', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer' }}
          >
            Create Session
          </button>
        </div>
      )}

      <h3>Existing Sessions</h3>
      {sessions.length === 0 ? (
        <p>No sessions yet. Create one to get started!</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {sessions.map(session => (
            <div 
              key={session.id}
              style={{ 
                padding: '15px', 
                border: '1px solid #ddd', 
                borderRadius: '5px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}
            >
              <div>
                <strong>{session.name}</strong>
                <span style={{
                  marginLeft: '10px',
                  padding: '3px 8px',
                  borderRadius: '3px',
                  fontSize: '11px',
                  backgroundColor: getStageColor(session.currentStage),
                  color: 'white',
                  textTransform: 'uppercase'
                }}>
                  {session.currentStage}
                </span>
                <div style={{ fontSize: '14px', color: '#666', marginTop: '5px' }}>
                  Step {session.currentStep} | k={session.config.k}
                </div>
                <div style={{ fontSize: '12px', color: '#999', marginTop: '3px' }}>
                  {session.currentStage === 'exploration' && 
                    `Exploration: ${session.stageData.exploration.totalPromptsGenerated}/${session.funnelConfig.stage1TargetPrompts} prompts`
                  }
                  {session.currentStage === 'crossover' && 
                    `Crossover: Best ${session.stageData.crossover.bestScore.toFixed(1)}% | No improvement: ${session.stageData.crossover.noImprovementCount}/${session.funnelConfig.stage2NoImprovementLimit}`
                  }
                  {session.currentStage === 'exploitation' && 
                    `Exploitation: Best ${session.stageData.exploitation.bestScore.toFixed(1)}% | No improvement: ${session.stageData.exploitation.noImprovementCount}/${session.funnelConfig.stage3NoImprovementLimit}`
                  }
                </div>
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button onClick={() => onSelectSession(session)}>
                  Open
                </button>
                <button 
                  onClick={() => handleDeleteSession(session.id)}
                  style={{ backgroundColor: '#f44336', color: 'white', border: 'none', padding: '8px 16px', borderRadius: '4px', cursor: 'pointer' }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}