// GPT-Live WebRTC connection (Phase 2). No ephemeral key: the browser's SDP offer goes to
// our backend, which calls POST /v1/live/sessions with the project key and returns the answer.
// Order from the docs: mic tracks -> data channel "oai-events" BEFORE the offer -> offer ->
// wait for ICE gathering -> backend -> remote description -> wait for session.started on the
// data channel. Never send session.start over WebRTC.

import { RefObject } from "react";
import { config } from "@/lib/config";
import { attachRemoteAudio, checkWebRTCSupport, getMicrophoneStream } from "@/lib/realtimeConnection";

export interface LiveRunRef {
  sessionId: string;
  sessionRunId: string;
  token?: string | null;
}

export class LiveConnectError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const runQuery = (run: LiveRunRef) =>
  `session_id=${encodeURIComponent(run.sessionId)}&session_run_id=${encodeURIComponent(run.sessionRunId)}`;

const headers = (run: LiveRunRef): HeadersInit => ({
  "Content-Type": "application/json",
  ...(run.token ? { Authorization: `Bearer ${run.token}` } : {}),
});

async function errorFrom(response: Response): Promise<LiveConnectError> {
  let code: string | null = null;
  let message = `HTTP ${response.status}`;
  try {
    const body = await response.json();
    const d = body?.detail;
    if (typeof d === "string") message = d;
    else if (d) {
      code = d.error ?? null;
      message = d.message ?? message;
      if (d.openai_status) message += ` (OpenAI ${d.openai_status})`;
    }
  } catch {
    /* non-JSON body */
  }
  return new LiveConnectError(response.status, code, message);
}

function waitForIce(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", done);
        resolve();
      }
    };
    pc.addEventListener("icegatheringstatechange", done);
    setTimeout(resolve, timeoutMs);
  });
}

export async function createLiveConnection(
  audioElement: RefObject<HTMLAudioElement | null>,
  run: LiveRunRef,
  options: { replace?: boolean } = {},
): Promise<{
  pc: RTCPeerConnection; dc: RTCDataChannel; mediaStream: MediaStream;
  liveSessionId: string; model: string; timings: Record<string, number>;
}> {
  const support = checkWebRTCSupport();
  if (!support.supported) throw new Error(support.error || "WebRTC not supported");

  const t0 = performance.now();
  const pc = new RTCPeerConnection();
  attachRemoteAudio(pc, audioElement);
  let mediaStream: MediaStream | null = null;
  try {
    mediaStream = await getMicrophoneStream();
    mediaStream.getAudioTracks().forEach((track) => pc.addTrack(track, mediaStream!));

    const dc = pc.createDataChannel("oai-events");
    await pc.setLocalDescription(await pc.createOffer());
    await waitForIce(pc, 10000);
    const tIce = performance.now();

    const url = config.getApiUrl(`/api/session/live/connect?${runQuery(run)}${options.replace ? "&replace=true" : ""}`);
    const response = await fetch(url, {
      method: "POST",
      headers: headers(run),
      body: JSON.stringify({ sdp: pc.localDescription?.sdp }),
    });
    if (!response.ok) throw await errorFrom(response);
    const body = await response.json();
    const tAnswer = performance.now();
    await pc.setRemoteDescription({ type: "answer", sdp: body.sdp });

    return {
      pc, dc, mediaStream,
      liveSessionId: body.session_id,
      model: body.model,
      timings: {
        iceMs: Math.round(tIce - t0),
        backendMs: Math.round(tAnswer - tIce),
        openaiCreateMs: body.create_ms,
      },
    };
  } catch (e) {
    mediaStream?.getTracks().forEach((t) => t.stop());
    pc.close();
    throw e;
  }
}

/** Fallback path: relay one event over the backend sideband. */
export async function sendLiveSideband(run: LiveRunRef, event: Record<string, unknown>) {
  const response = await fetch(config.getApiUrl(`/api/session/live/append?${runQuery(run)}`), {
    method: "POST",
    headers: headers(run),
    body: JSON.stringify({ event }),
  });
  if (!response.ok) throw await errorFrom(response);
  return response.json() as Promise<{ acked: boolean; error?: { code?: string; message?: string } | null; events?: Record<string, unknown>[] }>;
}

/** After session.closed: free the run's one-live-session slot. Best effort. */
export async function releaseLiveSession(run: LiveRunRef, liveSessionId: string): Promise<void> {
  try {
    await fetch(config.getApiUrl(`/api/session/live/release?${runQuery(run)}`), {
      method: "POST",
      headers: headers(run),
      body: JSON.stringify({ live_session_id: liveSessionId }),
      keepalive: true,
    });
  } catch {
    /* the stop route and the 2-hour staleness rule are the backstops */
  }
}
