// Voice engines a professor can pick per session.
// Realtime models must match APPROVED_REALTIME_MODELS (backend app/services/openai_service.py).
// GPT-Live models must match APPROVED_LIVE_MODELS (backend app/services/live_service.py).

export interface ModelOption { value: string; label: string }

export const REALTIME_MODEL_OPTIONS: ModelOption[] = [
  { value: "gpt-realtime-2.1", label: "GPT Realtime 2.1 (default)" },
  { value: "gpt-realtime-2.1-mini", label: "GPT Realtime 2.1 Mini" },
];

export const LIVE_MODEL_OPTIONS: ModelOption[] = [
  { value: "gpt-live-1.1", label: "GPT-Live 1.1 (full duplex)" },
  { value: "gpt-live-1", label: "GPT-Live 1" },
];

export const ALL_MODEL_OPTIONS = [...REALTIME_MODEL_OPTIONS, ...LIVE_MODEL_OPTIONS];
export const DEFAULT_REALTIME_MODEL = "gpt-realtime-2.1";

export const isLiveModel = (model: string | null | undefined): boolean =>
  !!model && model.startsWith("gpt-live-");

export const isKnownModel = (model: string | null | undefined): boolean =>
  ALL_MODEL_OPTIONS.some((o) => o.value === model);

// Realtime voices (these have samples in /public/audio/voice_samples).
export const REALTIME_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"];

// A curated subset of the GPT-Live voice enum (create reference). Default "marin".
// Voices also offered on Realtime keep their samples; the rest have none.
export const LIVE_VOICES = [
  "marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse",
  "pearl", "willow", "quartz", "meridian", "halo", "stone",
];
export const DEFAULT_LIVE_VOICE = "marin";

export const voicesFor = (model: string): string[] => (isLiveModel(model) ? LIVE_VOICES : REALTIME_VOICES);

/** Keep the voice when the new engine has it, otherwise use that engine's default. */
export const voiceForModel = (model: string, voice: string): string => {
  const list = voicesFor(model);
  if (list.includes(voice)) return voice;
  return isLiveModel(model) ? DEFAULT_LIVE_VOICE : REALTIME_VOICES[0];
};

export const hasVoiceSample = (voice: string): boolean => REALTIME_VOICES.includes(voice);

export const voiceLabel = (v: string): string => v.charAt(0).toUpperCase() + v.slice(1);
