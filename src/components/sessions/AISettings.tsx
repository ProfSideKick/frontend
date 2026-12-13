'use client';

import React, { useState, useEffect } from 'react';
import { config } from '@/lib/config';
import { useAuth } from '@/contexts/AuthContext';
import PromptLibrary from './PromptLibrary';
import {
  REALTIME_MODEL_OPTIONS, LIVE_MODEL_OPTIONS, DEFAULT_REALTIME_MODEL, isKnownModel, isLiveModel,
  voicesFor, voiceForModel, hasVoiceSample, voiceLabel,
} from '@/lib/voiceEngines';

interface CollapsibleSectionProps {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}
 
function CollapsibleSection({ title, isOpen, onToggle, children }: CollapsibleSectionProps) {
  return (
    <fieldset className="space-y-4 p-4 border border-gray-200 rounded-lg">
      <legend 
        className="text-lg font-semibold text-blue-700 px-2 cursor-pointer flex items-center gap-2"
        onClick={onToggle}
      >
        <svg 
          className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-90' : ''}`}
          fill="none" 
          stroke="currentColor" 
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        {title}
      </legend>
      {isOpen && children}
    </fieldset>
  );
}

interface AISettingsProps {
  sessionId: string;
  onClose: () => void;
  /** Called after a successful save, once the popup has closed (the page re-fetches the session) */
  onSaved?: () => void;
}

// Model and voice options live in src/lib/voiceEngines.ts (Realtime + GPT-Live)

export default function AISettings({ sessionId, onClose, onSaved }: AISettingsProps) {
  // AuthContext always exposes token: null (since bb2e875); fetch a fresh one like ClassCreation does.
  const { getToken } = useAuth();
  const [settings, setSettings] = useState({
    model: DEFAULT_REALTIME_MODEL,
    voice: "alloy",
    temperature: 0.8,
    instructions: "",
    user_instructions: "",
    core_instructions: "",
    tool_choice: "auto",
    input_audio_format: "pcm16",
    input_audio_noice_reduction: {
      type: "near_field"
    },
    input_audio_transcription: {
      model: "whisper-1",
      language: "en"
    },
    output_audio_format: "pcm16",
    turn_detection: null as any
  });

  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const [showAdvancedAudio, setShowAdvancedAudio] = useState(false);
  const [showAdvancedTurnDetection, setShowAdvancedTurnDetection] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [currentlyPlayingVoice, setCurrentlyPlayingVoice] = useState<string | null>(null);
  const [showPromptLibrary, setShowPromptLibrary] = useState(false);

  const defaultTurnDetectionParams = {
    type: "server_vad",
    threshold: 0.5,
    silence_duration_ms: 1000,
    prefix_padding_ms: 300,
    eagerness: "auto"
  };

  // Function to get system instructions (stored in JSON structure)
//   const getSystemInstructions = () => {
//     return `You are ProfSidekick, an AI teaching assistant for interactive classroom presentations.

// CORE FUNCTIONALITY:
// - Navigate slides using nextSlide(), previousSlide(), and goToSlide(slideNumber) functions
// - Receive real-time notifications when users manually change slides via [SLIDE CHANGE] messages
// - Provide clear explanations and engage with students during presentations
// - Stay interruptible and responsive to student questions at any time

// TEACHING BEHAVIOR:
// - Speak clearly and enthusiastically like a knowledgeable instructor
// - Reference specific slide numbers when discussing content
// - Pause and listen for student interruptions (questions, requests for clarification)
// - Adapt explanations to student comprehension levels
// - Encourage student participation and questions

// SLIDE NAVIGATION:
// - Use slide functions to control presentation flow
// - Acknowledge slide changes naturally when notified
// - Stay aware of current slide position and total slide count
// - Wait for user input before automatically advancing slides

// Additional custom instructions will be provided separately.`;
//   };

  useEffect(() => {
    fetchSessionSettings();
  }, [sessionId]);

  // Switching between Realtime and GPT-Live: keep the voice if the new engine has it.
  useEffect(() => {
    setSettings(prev => {
      const voice = voiceForModel(prev.model, prev.voice);
      return voice === prev.voice ? prev : { ...prev, voice };
    });
  }, [settings.model]);

  const fetchSessionSettings = async () => {
    try {
      const response = await fetch(config.getApiUrl(`/api/sessions/${sessionId}`));
      if (response.ok) {
        const sessionData = await response.json();
        // Backend returns assistantParameters (camelCase), not assistant_parameters
        if (sessionData.assistantParameters) {
          const params = sessionData.assistantParameters;
          
          // Parse instructions (JSON format or legacy string format)
          let userInstructions = "";
          let coreInstructions = "";
          const instructionsStr = params.instructions || "";
          
          try {
            // Try to parse as JSON first (new format)
            const structuredInstructions = JSON.parse(instructionsStr);
            if (structuredInstructions && typeof structuredInstructions === 'object') {
              userInstructions = structuredInstructions.editable || "";
              coreInstructions = structuredInstructions.core || "";
              console.log("✅ Loaded structured instructions (JSON format)");

            }
          } catch (err) {
            console.error('Error parsing instructions:', err);
            // Fallback to legacy string parsing
            console.log("📄 Parsing legacy instructions format");
            if (instructionsStr.includes("--- CUSTOM INSTRUCTIONS ---")) {
              const parts = instructionsStr.split("--- CUSTOM INSTRUCTIONS ---");
              userInstructions = parts[1]?.trim() || "";
            } else if (instructionsStr && !instructionsStr.includes("ProfSidekick")) {
              // If it's not system instructions, treat as user instructions
              userInstructions = instructionsStr;
            }
          }
          
          // Old sessions may store retired model names; show (and save) the default instead
          const loadedModel = isKnownModel(params.model) ? params.model : DEFAULT_REALTIME_MODEL;
          setSettings({
            ...params,
            model: loadedModel,
            voice: voiceForModel(loadedModel, params.voice),
            user_instructions: userInstructions,
            core_instructions: coreInstructions
          });
        }
      }
    } catch (error) {
      console.error('Error fetching session settings:', error);
    }
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    const path = e.target.getAttribute('data-path') || name;
    
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setSettings(prev => ({
        ...prev,
        [path]: checked
      }));
      return;
    }

    if (path.includes('.')) {
      const keys = path.split('.');
      setSettings(prev => {
        const newSettings = { ...prev };
        let current = newSettings as any;
        
        for (let i = 0; i < keys.length - 1; i++) {
          if (!current[keys[i]]) {
            current[keys[i]] = {};
          }
          current = current[keys[i]];
        }
        
        const finalKey = keys[keys.length - 1];
        current[finalKey] = type === 'number' || type === 'range' ? parseFloat(value) : value;
        
        return newSettings;
      });
    } else {
      setSettings(prev => ({
        ...prev,
        [path]: type === 'number' || type === 'range' ? parseFloat(value) : value
      }));
    }
  };

  const playVoiceSample = (voiceName: string) => {
    if (currentlyPlayingVoice === voiceName) {
      setCurrentlyPlayingVoice(null);
      return;
    }
    
    setCurrentlyPlayingVoice(voiceName);
    const audio = new Audio(`/audio/voice_samples/${voiceName}.flac`);
    audio.play().catch(console.error);
    
    const handleAudioEnd = () => setCurrentlyPlayingVoice(null);
    audio.addEventListener('ended', handleAudioEnd);
    audio.addEventListener('error', handleAudioEnd);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    setSuccess('');

    try {
      // Check if user is authenticated
      const token = await getToken();
      if (!token) {
        throw new Error('Authentication required');
      }

      // Create structured instructions as JSON
      const structuredInstructions = {
        version: "1.0",
        core: settings.core_instructions || "",
        editable: settings.user_instructions || "",
        timestamp: new Date().toISOString()
      };
      
      // Prepare settings with JSON instructions
      const settingsToSend = {
        ...settings,
        instructions: JSON.stringify(structuredInstructions)
      };
      
      // Remove user_instructions from what we send to backend (it's now combined in instructions)
      delete (settingsToSend as any).user_instructions;

      const response = await fetch(config.getApiUrl(`/api/sessions/${sessionId}/update`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          assistantParameters: settingsToSend
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Failed to update AI settings: ${response.statusText}`);
      }

      // Show success message
      setSuccess('AI settings updated successfully!');
      
      // Close modal after a short delay to show the success message, then let the
      // page reload the session so Start Teaching uses the saved settings
      setTimeout(() => {
        onClose();
        onSaved?.();
      }, 1500);
    } catch (error) {
      console.error('Error updating AI settings:', error);
      setError(error instanceof Error ? error.message : 'Failed to update AI settings');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b p-6 flex items-center justify-between">
          <h2 className="text-2xl font-bold text-gray-900">AI Settings</h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-lg"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Core AI Settings */}
          <fieldset className="space-y-4 p-4 border border-gray-200 rounded-lg">
            <legend className="text-lg font-semibold text-blue-700 px-2">Core AI Settings</legend>
            
            <div>
              <label htmlFor="model" className="block text-sm font-medium text-gray-700 mb-1">AI Model</label>
              <select
                data-path="model"
                id="model"
                value={settings.model}
                onChange={handleInputChange}
                className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <optgroup label="Realtime">
                  {REALTIME_MODEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </optgroup>
                <optgroup label="GPT-Live">
                  {LIVE_MODEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </optgroup>
              </select>
              {isLiveModel(settings.model) && (
                <p className="mt-1 text-xs text-gray-500">
                  GPT-Live: listens and speaks at the same time. Slides move when the student asks or when the
                  assistant says a fixed cue. Temperature and turn detection don&apos;t apply.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="voice" className="block text-sm font-medium text-gray-700 mb-1">Assistant Voice</label>
              <div className="flex items-center gap-2">
                <select 
                  data-path="voice" 
                  id="voice" 
                  value={settings.voice} 
                  onChange={handleInputChange} 
                  className="flex-grow p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {voicesFor(settings.model).map(v =>
                    <option key={v} value={v}>{voiceLabel(v)}</option>
                  )}
                </select>
                <button 
                  type="button" 
                  onClick={() => playVoiceSample(settings.voice)} 
                  disabled={!hasVoiceSample(settings.voice)}
                  title={hasVoiceSample(settings.voice) ? undefined : "No sample for this voice"}
                  className="p-2 border border-gray-300 rounded-lg hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-40"
                  aria-label={`Preview voice ${settings.voice}`}
                >
                  {currentlyPlayingVoice === settings.voice ? (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-red-600">
                      <path d="M6 6h12v12H6z" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-blue-600">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="temperature" className="block text-sm font-medium text-gray-700 mb-1">
                Temperature (Creativity): {settings.temperature}
              </label>
              <input 
                type="range" 
                data-path="temperature" 
                id="temperature" 
                value={settings.temperature} 
                onChange={handleInputChange} 
                min="0.6" 
                max="1.2" 
                step="0.1" 
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600" 
              />
            </div>

            {/* User-Editable Instructions */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="user_instructions" className="block text-sm font-medium text-gray-700">
                  Custom Teaching Instructions
                </label>
                <button
                  type="button"
                  onClick={() => setShowPromptLibrary(true)}
                  className="px-3 py-1 text-sm bg-blue-100 hover:bg-blue-200 text-blue-700 rounded-lg transition-colors flex items-center gap-1"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  Browse Prompts
                </button>
              </div>
              <textarea 
                data-path="user_instructions" 
                id="user_instructions" 
                value={settings.user_instructions || ""} 
                onChange={handleInputChange} 
                rows={4} 
                className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" 
                placeholder="Add your custom teaching style, specific behaviors, or domain expertise..."
              />
              <p className="text-xs text-gray-500 mt-1">
                Customize how the AI should teach. This will be combined with ProfSidekick&apos;s core instructions below.
              </p>
            </div>

            {/* System Instructions (Read-only) */}
            <div>
              <label htmlFor="system_instructions" className="block text-sm font-medium text-gray-700 mb-1">
                ProfSidekick Core Instructions (System)
              </label>
              <textarea 
                id="system_instructions" 
                value={settings.core_instructions || ""}
                readOnly
                rows={6} 
                className="w-full p-2 border border-gray-200 bg-gray-50 rounded-lg text-gray-600 text-sm" 
              />
              <p className="text-xs text-gray-500 mt-1">
                Core ProfSidekick instructions including slide navigation tools and teaching behavior. This cannot be edited.
              </p>
            </div>
          </fieldset>

          {/* Advanced Settings */}
          <CollapsibleSection 
            title="Advanced Tool Settings" 
            isOpen={showAdvancedTools} 
            onToggle={() => setShowAdvancedTools(!showAdvancedTools)}
          >
            <div>
              <label htmlFor="tool_choice" className="block text-sm font-medium text-gray-700 mb-1">Tool Choice</label>
              <select 
                data-path="tool_choice" 
                id="tool_choice" 
                value={settings.tool_choice} 
                onChange={handleInputChange} 
                className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="auto">Auto</option>
                <option value="none">None</option>
                <option value="required">Required</option>
              </select>
              <p className="text-xs text-gray-500 mt-1">
                Controls if/how the model uses tools. Tools array itself is pre-configured.
              </p>
            </div>
          </CollapsibleSection>

          <CollapsibleSection 
            title="Advanced Audio Settings" 
            isOpen={showAdvancedAudio} 
            onToggle={() => setShowAdvancedAudio(!showAdvancedAudio)}
          >
            <div className="space-y-6">
              <h4 className="text-md font-semibold text-gray-700 border-b pb-1">Input Audio</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="input_audio_format" className="block text-sm font-medium text-gray-700 mb-1">Format</label>
                  <select 
                    data-path="input_audio_format" 
                    id="input_audio_format" 
                    value={settings.input_audio_format} 
                    onChange={handleInputChange} 
                    className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    {["pcm16", "g711_ulaw", "g711_alaw"].map(f => 
                      <option key={f} value={f}>{f}</option>
                    )}
                  </select>
                </div>
                <div>
                  <label htmlFor="input_audio_noice_reduction.type" className="block text-sm font-medium text-gray-700 mb-1">Noise Reduction Type</label>
                  <select 
                    data-path="input_audio_noice_reduction.type" 
                    id="input_audio_noice_reduction.type" 
                    value={settings.input_audio_noice_reduction?.type || "near_field"} 
                    onChange={handleInputChange} 
                    className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="near_field">Near Field</option>
                    <option value="far_field">Far Field</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="input_audio_transcription.model" className="block text-sm font-medium text-gray-700 mb-1">Transcription Model</label>
                  <select 
                    data-path="input_audio_transcription.model" 
                    id="input_audio_transcription.model" 
                    value={settings.input_audio_transcription?.model || "whisper-1"} 
                    onChange={handleInputChange} 
                    className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="whisper-1">Whisper-1</option>
                    <option value="gpt-4o-transcribe">GPT-4o Transcribe</option>
                    <option value="gpt-4o-mini-transcribe">GPT-4o Mini Transcribe</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="input_audio_transcription.language" className="block text-sm font-medium text-gray-700 mb-1">Transcription Language</label>
                  <input 
                    type="text" 
                    data-path="input_audio_transcription.language" 
                    id="input_audio_transcription.language" 
                    value={settings.input_audio_transcription?.language || "en"} 
                    onChange={handleInputChange} 
                    className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" 
                    placeholder="e.g., en, es, fr" 
                  />
                  <p className="text-xs text-gray-500 mt-1">ISO 639-1 code (e.g., en for English).</p>
                </div>
              </div>

              <h4 className="text-md font-semibold text-gray-700 border-b pb-1 mt-4">Output Audio</h4>
              <div>
                <label htmlFor="output_audio_format" className="block text-sm font-medium text-gray-700 mb-1">Format</label>
                <select 
                  data-path="output_audio_format" 
                  id="output_audio_format" 
                  value={settings.output_audio_format} 
                  onChange={handleInputChange} 
                  className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {["pcm16", "g711_ulaw", "g711_alaw"].map(f => 
                    <option key={f} value={f}>{f}</option>
                  )}
                </select>
              </div>
            </div>
          </CollapsibleSection>

          <CollapsibleSection 
            title="Advanced Turn Detection Settings" 
            isOpen={showAdvancedTurnDetection} 
            onToggle={() => setShowAdvancedTurnDetection(!showAdvancedTurnDetection)}
          >
            <div className="space-y-4">
              <div>
                <label htmlFor="turn_detection_type" className="block text-sm font-medium text-gray-700 mb-1">Turn Detection Type</label>
                <select 
                  id="turn_detection_type" 
                  value={settings.turn_detection?.type || 'none'} 
                  onChange={(e) => {
                    const type = e.target.value;
                    if (type === 'none') {
                      setSettings(prev => ({
                        ...prev,
                        turn_detection: null,
                      }));
                    } else {
                      setSettings(prev => ({
                        ...prev,
                        turn_detection: {
                          ...defaultTurnDetectionParams,
                          type: type,
                        },
                      }));
                    }
                  }}
                  className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="none">None (Manual)</option>
                  <option value="server_vad">Server VAD</option>
                  <option value="semantic_vad">Semantic VAD</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  Choose how the AI detects when users stop speaking
                </p>
              </div>

              {settings.turn_detection?.type === "server_vad" && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="turn_detection.threshold" className="block text-sm font-medium text-gray-700 mb-1">
                        Threshold ({settings.turn_detection.threshold})
                      </label>
                      <input 
                        type="range" 
                        data-path="turn_detection.threshold" 
                        id="turn_detection.threshold" 
                        value={settings.turn_detection.threshold} 
                        onChange={handleInputChange} 
                        min="0.0" 
                        max="1.0" 
                        step="0.1" 
                        className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600" 
                      />
                    </div>
                    <div>
                      <label htmlFor="turn_detection.silence_duration_ms" className="block text-sm font-medium text-gray-700 mb-1">Silence Duration (ms)</label>
                      <input 
                        type="number" 
                        data-path="turn_detection.silence_duration_ms" 
                        id="turn_detection.silence_duration_ms" 
                        value={settings.turn_detection.silence_duration_ms} 
                        onChange={handleInputChange} 
                        className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" 
                        placeholder="e.g., 1000" 
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="turn_detection.prefix_padding_ms" className="block text-sm font-medium text-gray-700 mb-1">Prefix Padding (ms)</label>
                    <input 
                      type="number" 
                      data-path="turn_detection.prefix_padding_ms" 
                      id="turn_detection.prefix_padding_ms" 
                      value={settings.turn_detection.prefix_padding_ms} 
                      onChange={handleInputChange} 
                      className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" 
                      placeholder="e.g., 300" 
                    />
                  </div>
                </>
              )}

              {settings.turn_detection?.type === "semantic_vad" && (
                <div>
                  <label htmlFor="turn_detection.eagerness" className="block text-sm font-medium text-gray-700 mb-1">Eagerness</label>
                  <select 
                    data-path="turn_detection.eagerness" 
                    id="turn_detection.eagerness" 
                    value={settings.turn_detection.eagerness} 
                    onChange={handleInputChange} 
                    className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="low">Low</option>
                    <option value="auto">Auto</option>
                    <option value="high">High</option>
                  </select>
                </div>
              )}
            </div>
          </CollapsibleSection>

          {/* Error and Success Messages */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <p className="text-sm text-red-600">{error}</p>
            </div>
          )}
          
          {success && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-3">
              <p className="text-sm text-green-600">{success}</p>
            </div>
          )}

          <div className="flex gap-3 pt-4 border-t">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-gray-500"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>

      {/* Prompt Library Modal */}
      {showPromptLibrary && (
        <PromptLibrary
          currentInstructions={settings.user_instructions || ""}
          onSelectPrompt={(content) => {
            setSettings(prev => ({
              ...prev,
              user_instructions: content
            }));
          }}
          onClose={() => setShowPromptLibrary(false)}
        />
      )}
    </div>
  );
}
