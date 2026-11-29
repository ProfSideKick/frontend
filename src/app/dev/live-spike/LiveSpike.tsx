"use client";

// GPT-Live Phase 0 spike (dev only). Tests from docs/gpt-live-plan.md (backend repo):
//  1. session starts with delegation omitted vs {type:"client"}; session.started; audio; both transcripts
//  2. matcher A (student command) and matcher B (assistant cue); thinking.append ack over the data channel
//  3. client delegation: ack suppression + commentary.append over the data channel (sideband fallback)
//  4. session.close -> session.closed (15 s timeout)
//  5. expires_at logged
// Every session costs money (15 s billed at start, then per minute): keep runs short, always Close.

import { useCallback, useEffect, useRef, useState } from "react";
import { config } from "@/lib/config";
import {
  DEFAULT_CUES, TranscriptIntentBuffer, matchAssistantCue, matchStudentCommand, resolveSlide,
  type IntentMatch,
} from "@/lib/live/slideIntent";

const DECK = [
  { title: "What is photosynthesis?", summary: "Plants turn light, water and carbon dioxide into glucose and oxygen." },
  { title: "Where it happens", summary: "Chloroplasts in leaf cells; chlorophyll absorbs mostly red and blue light." },
  { title: "Light reactions", summary: "In the thylakoids, light splits water, releasing oxygen and making ATP and NADPH." },
  { title: "Calvin cycle", summary: "In the stroma, ATP and NADPH fix carbon dioxide into sugar." },
  { title: "Why it matters", summary: "It feeds almost every food chain and supplies the oxygen we breathe." },
];

const DEFAULT_INSTRUCTIONS = `You are a friendly teaching assistant presenting a short slide deck to one student. Speak in short sentences and pause for questions.
The app shows the slides. You receive the current slide's title and summary as context whenever it changes. Only talk about the current slide.
Slide navigation (the app moves the slides when it hears these exact phrases, so never say them for any other reason):
- When you finish a slide and want to continue, say exactly: "Let's move to the next slide."
- To go back, say exactly: "Let's go back to the previous slide."
- To jump, say exactly: "Let's jump to slide" followed by the number.
If the student asks to change slides, the app moves the slide for you; just continue with the new slide.
Delegation policy: delegate to the app when the student asks about their quiz score. Do not delegate for anything else.`;

const VOICES = ["marin", "cedar", "alloy", "sage", "verse", "pearl", "willow"];

type LogKind = "info" | "send" | "recv" | "ack" | "error" | "timing" | "slide";
interface LogRow { t: number; kind: LogKind; msg: string; data?: unknown }
interface Pending { type: string; sentAt: number; via: "datachannel" | "sideband" }

const now = () => performance.now();

export default function LiveSpike() {
  // ---- settings
  const [model, setModel] = useState("gpt-live-1.1");
  const [delegationMode, setDelegationMode] = useState<"omit" | "client">("omit");
  const [ackDelay, setAckDelay] = useState(800);
  const [voice, setVoice] = useState("marin");
  const [instructions, setInstructions] = useState(DEFAULT_INSTRUCTIONS);
  const [greeting, setGreeting] = useState("Greet the student in one sentence and start with slide 1.");
  const [ackSuppressContent, setAckSuppressContent] = useState("");
  const [fakeResultDelayMs, setFakeResultDelayMs] = useState(600);
  const [crossSuppressMs, setCrossSuppressMs] = useState(4000);
  const [flushMs, setFlushMs] = useState(400);

  // ---- state
  const [status, setStatus] = useState<"idle" | "connecting" | "live" | "closing" | "closed">("idle");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [inputCaption, setInputCaption] = useState("");
  const [outputCaption, setOutputCaption] = useState("");
  const [showRaw, setShowRaw] = useState(false);

  // ---- refs (event handlers must not read stale state)
  const t0 = useRef(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const slideRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const pending = useRef(new Map<string, Pending>());
  const seq = useRef(0);
  const closedResolver = useRef<(() => void) | null>(null);
  const inputBuf = useRef(new TranscriptIntentBuffer(matchStudentCommand));
  const outputBuf = useRef(new TranscriptIntentBuffer((t, o) => matchAssistantCue(t, DEFAULT_CUES, o)));
  const inputFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outputFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMove = useRef<{ source: "A" | "B" | "button"; at: number } | null>(null);
  const settingsRef = useRef({ ackSuppressContent, fakeResultDelayMs, crossSuppressMs, flushMs });
  settingsRef.current = { ackSuppressContent, fakeResultDelayMs, crossSuppressMs, flushMs };

  const log = useCallback((kind: LogKind, msg: string, data?: unknown) => {
    const t = t0.current ? Math.round(now() - t0.current) : 0;
    console.log(`[live-spike +${t}ms] ${kind} ${msg}`, data ?? "");
    setLogs((prev) => [...prev.slice(-799), { t, kind, msg, data }]);
  }, []);

  // ---- sending
  const send = useCallback((event: Record<string, unknown>): string | null => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== "open") {
      log("error", `data channel not open; dropped ${String(event.type)}`);
      return null;
    }
    const id = (event.event_id as string) || `spk_${++seq.current}`;
    const payload = { ...event, event_id: id };
    pending.current.set(id, { type: String(event.type), sentAt: now(), via: "datachannel" });
    dc.send(JSON.stringify(payload));
    log("send", String(event.type), payload);
    return id;
  }, [log]);

  const sendViaSideband = useCallback(async (event: Record<string, unknown>) => {
    const sid = sessionIdRef.current;
    if (!sid) return log("error", "no session id for sideband");
    const started = now();
    log("send", `[sideband] ${String(event.type)}`, event);
    try {
      const r = await fetch(config.getApiUrl(`/api/session/live-spike/${encodeURIComponent(sid)}/sideband`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event, wait_seconds: 5 }),
      });
      const body = await r.json();
      log(r.ok && body.acked ? "ack" : "error",
        `[sideband] ${String(event.type)} http=${r.status} acked=${body.acked} rtt=${Math.round(now() - started)}ms`, body);
    } catch (e) {
      log("error", `[sideband] request failed: ${String(e)}`);
    }
  }, [log]);

  const slideContext = useCallback((idx: number, previous: number | null, source: string) => {
    const cur = DECK[idx];
    const next = DECK[idx + 1];
    const change = previous === null ? "" : ` (previously slide ${previous + 1}; moved by ${source})`;
    // D: prefetch the next slide's summary so the model can start on it right away.
    const upcoming = next ? ` Next slide ${idx + 2}: "${next.title}": ${next.summary}` : " This is the last slide.";
    return `The student is now on slide ${idx + 1} of ${DECK.length}${change}: "${cur.title}". ${cur.summary}${upcoming}`;
  }, []);

  // ---- slide moves (A, B, buttons)
  const moveSlide = useCallback((target: number, source: "A" | "B" | "button", detectedAt: number, why: string) => {
    const previous = slideRef.current;
    slideRef.current = target;
    lastMove.current = { source, at: now() };
    setSlide(target);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      log("timing", `slide ${previous + 1} -> ${target + 1} rendered ${Math.round(now() - detectedAt)}ms after detection (${source}: ${why})`);
    }));
    send({ type: "session.thinking.append", delegation_id: null, content: slideContext(target, previous, source) });
  }, [log, send, slideContext]);

  const applyIntent = useCallback((hit: IntentMatch, source: "A" | "B", detectedAt: number) => {
    const last = lastMove.current;
    // "next slide" from the student is usually followed by the assistant's own cue: don't move twice.
    if (last && last.source !== source && last.source !== "button" && now() - last.at < settingsRef.current.crossSuppressMs) {
      log("slide", `${source} matched "${hit.matched}" but suppressed (${last.source} moved ${Math.round(now() - last.at)}ms ago)`);
      return;
    }
    const target = resolveSlide(hit.intent, slideRef.current, DECK.length);
    if (target === null) {
      log("slide", `${source} matched "${hit.matched}" (${hit.rule}) -> no move from slide ${slideRef.current + 1}`);
      return;
    }
    log("slide", `${source} matched "${hit.matched}" (${hit.rule})`);
    moveSlide(target, source, detectedAt, hit.rule);
  }, [log, moveSlide]);

  // ---- incoming events
  const onEvent = useCallback((raw: string) => {
    let ev: Record<string, any>;
    try { ev = JSON.parse(raw); } catch { return log("error", "non-JSON data channel message", raw); }
    const type: string = ev.type ?? "<no type>";
    setCounts((c) => ({ ...c, [type]: (c[type] ?? 0) + 1 }));
    const recvAt = now();

    switch (type) {
      case "session.started": {
        const s = ev.session ?? {};
        const exp = typeof s.expires_at === "number" ? new Date(s.expires_at * 1000) : null;
        log("info", `session.started id=${s.id} model=${s.model} status=${s.status} ` +
          `expires_at=${s.expires_at} (${exp ? exp.toISOString() : "n/a"}, ` +
          `${exp ? Math.round((exp.getTime() - Date.now()) / 60000) : "?"} min from now) ` +
          `delegation=${JSON.stringify(s.delegation)}`, ev);
        log("timing", `session.started ${Math.round(recvAt - t0.current)}ms after Connect`);
        setStatus("live");
        send({ type: "session.thinking.append", delegation_id: null, content: slideContext(slideRef.current, null, "start") });
        return;
      }
      case "session.input_transcript.delta": {
        setInputCaption((c) => (c + ev.delta).slice(-400));
        const hit = inputBuf.current.push(ev.delta ?? "");
        if (hit) applyIntent(hit, "A", recvAt);
        if (inputFlushTimer.current) clearTimeout(inputFlushTimer.current);
        inputFlushTimer.current = setTimeout(() => {
          const late = inputBuf.current.flush();
          if (late) applyIntent(late, "A", now());
        }, settingsRef.current.flushMs);
        if (showRaw) log("recv", type, ev);
        return;
      }
      case "session.output_transcript.delta": {
        setOutputCaption((c) => (c + ev.delta).slice(-400));
        const hit = outputBuf.current.push(ev.delta ?? "");
        if (hit) applyIntent(hit, "B", recvAt);
        if (outputFlushTimer.current) clearTimeout(outputFlushTimer.current);
        outputFlushTimer.current = setTimeout(() => {
          const late = outputBuf.current.flush();
          if (late) applyIntent(late, "B", now());
        }, settingsRef.current.flushMs);
        if (showRaw) log("recv", type, ev);
        return;
      }
      case "session.instructions.appended":
      case "session.thinking.appended":
      case "session.commentary.appended": {
        const p = ev.client_event_id ? pending.current.get(ev.client_event_id) : undefined;
        if (p) pending.current.delete(ev.client_event_id);
        log("ack", `${type} for ${ev.client_event_id ?? "?"}` +
          (p ? ` rtt=${Math.round(recvAt - p.sentAt)}ms` : " (no matching send)") +
          ` start_ms=${ev.start_ms} end_ms=${ev.end_ms}`, ev);
        return;
      }
      case "session.delegation.created": {
        const d = ev.delegation ?? {};
        log("info", `session.delegation.created id=${d.id} target=${d.target} offset_ms=${ev.offset_ms}`, ev);
        if (d.target === "client" && d.id) {
          // Suppress the automatic acknowledgment, then return a (fake) verified result.
          send({ type: "session.thinking.append", delegation_id: d.id, content: settingsRef.current.ackSuppressContent });
          setTimeout(() => {
            send({
              type: "session.commentary.append", delegation_id: d.id,
              content: "Lookup result from the app: the student's last quiz score is 8 out of 10. They missed the Calvin cycle questions.",
            });
          }, settingsRef.current.fakeResultDelayMs);
        }
        return;
      }
      case "error": {
        const err = ev.error ?? {};
        const cid = ev.client_event_id ?? err.client_event_id;
        const p = cid ? pending.current.get(cid) : undefined;
        if (p) pending.current.delete(cid);
        log("error", `error code=${err.code} type=${err.type} param=${err.param ?? ""} ` +
          `for=${cid ?? "-"}${p ? ` (${p.type})` : ""}: ${err.message}`, ev);
        return;
      }
      case "session.closed": {
        log("info", `session.closed reason=${ev.reason} usage=${JSON.stringify(ev.usage)}`, ev);
        closedResolver.current?.();
        return;
      }
      case "session.usage.updated":
        log("recv", `session.usage.updated ${JSON.stringify(ev.usage ?? {})} ctx=${JSON.stringify(ev.context_window ?? {})}`);
        return;
      default:
        log("recv", type, ev);
    }
  }, [applyIntent, log, send, showRaw, slideContext]);

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  // ---- connect / close
  const teardown = useCallback(() => {
    dcRef.current?.close();
    pcRef.current?.close();
    micRef.current?.getTracks().forEach((t) => t.stop());
    dcRef.current = null;
    pcRef.current = null;
    micRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
  }, []);

  const connect = useCallback(async () => {
    t0.current = now();
    setLogs([]); setCounts({}); setInputCaption(""); setOutputCaption("");
    setSessionId(null); sessionIdRef.current = null;
    slideRef.current = 0; setSlide(0); lastMove.current = null;
    inputBuf.current.reset(); outputBuf.current.reset(); pending.current.clear();
    setStatus("connecting");
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      micRef.current = mic;
      log("info", "microphone granted");

      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      pc.addEventListener("connectionstatechange", () => log("info", `pc.connectionState=${pc.connectionState}`));
      pc.ontrack = (e) => {
        log("timing", `remote audio track ${Math.round(now() - t0.current)}ms after Connect`);
        if (audioRef.current) {
          audioRef.current.srcObject = e.streams[0] ?? new MediaStream([e.track]);
          audioRef.current.play().catch((err) => log("error", `audio.play() failed: ${String(err)}`));
        }
      };
      mic.getAudioTracks().forEach((t) => pc.addTrack(t, mic));

      // Data channel BEFORE the offer (docs).
      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.onopen = () => log("info", "data channel open");
      dc.onclose = () => log("info", "data channel closed");
      dc.onmessage = (m) => onEventRef.current(String(m.data));

      await pc.setLocalDescription(await pc.createOffer());
      const iceStart = now();
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        const done = () => { if (pc.iceGatheringState === "complete") { pc.removeEventListener("icegatheringstatechange", done); resolve(); } };
        pc.addEventListener("icegatheringstatechange", done);
        setTimeout(resolve, 10000);
      });
      log("timing", `ICE gathering ${Math.round(now() - iceStart)}ms (state=${pc.iceGatheringState})`);

      const reqStart = now();
      const r = await fetch(config.getApiUrl("/api/session/live-spike/connect"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: pc.localDescription?.sdp,
          model,
          delegation_mode: delegationMode,
          acknowledgement_delay_ms: delegationMode === "client" ? ackDelay : undefined,
          instructions: instructions || undefined,
          voice: voice || undefined,
          greeting: greeting || undefined,
        }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        log("error", `backend /connect HTTP ${r.status}: ${JSON.stringify(body?.detail ?? body)}`, body);
        teardown(); setStatus("idle");
        return;
      }
      log("timing", `backend /connect ${Math.round(now() - reqStart)}ms (OpenAI create ${body.create_ms}ms, HTTP ${body.openai_status})`);
      log("info", `session id=${body.session_id} config sent=${JSON.stringify(body.session_config)}`, body.session);
      setSessionId(body.session_id); sessionIdRef.current = body.session_id;
      await pc.setRemoteDescription({ type: "answer", sdp: body.sdp });
      log("info", "remote description set; waiting for session.started (do not send session.start)");
    } catch (e) {
      log("error", `connect failed: ${String(e)}`);
      teardown(); setStatus("idle");
    }
  }, [ackDelay, delegationMode, greeting, instructions, log, model, teardown, voice]);

  const close = useCallback(async () => {
    if (!dcRef.current || dcRef.current.readyState !== "open") { teardown(); setStatus("closed"); return; }
    setStatus("closing");
    const started = now();
    const closed = new Promise<boolean>((resolve) => {
      closedResolver.current = () => resolve(true);
      setTimeout(() => resolve(false), 15000);
    });
    send({ type: "session.close" });
    const ok = await closed;
    closedResolver.current = null;
    log(ok ? "timing" : "error", ok
      ? `session.closed ${Math.round(now() - started)}ms after session.close`
      : "no session.closed within 15 s; tearing down anyway (usage not confirmed)");
    teardown(); setStatus("closed");
  }, [log, send, teardown]);

  // Best effort on tab close / navigation: never leave a billed session open.
  useEffect(() => {
    const bye = () => {
      if (dcRef.current?.readyState === "open") dcRef.current.send(JSON.stringify({ type: "session.close", event_id: "spk_unload" }));
    };
    window.addEventListener("beforeunload", bye);
    return () => { window.removeEventListener("beforeunload", bye); bye(); teardown(); };
  }, [teardown]);

  const live = status === "live";
  const testAppend = (type: string, content: string, viaSideband = false) => {
    const ev = { type, delegation_id: null, content };
    if (viaSideband) void sendViaSideband(ev); else send(ev);
  };
  const manualMove = (delta: number) => {
    const target = resolveSlide(delta > 0 ? { kind: "next" } : { kind: "previous" }, slideRef.current, DECK.length);
    if (target !== null) moveSlide(target, "button", now(), delta > 0 ? "button next" : "button previous");
  };
  const copyLog = () => {
    void navigator.clipboard.writeText(JSON.stringify({ sessionId, counts, logs }, null, 2));
    log("info", "log copied to clipboard");
  };

  const kindColor: Record<LogKind, string> = {
    info: "text-gray-700", send: "text-blue-700", recv: "text-gray-500", ack: "text-green-700",
    error: "text-red-700", timing: "text-purple-700", slide: "text-amber-700",
  };

  return (
    <div className="min-h-screen bg-white p-4 text-sm text-gray-900">
      <h1 className="text-lg font-semibold">GPT-Live spike (dev only)</h1>
      <p className="mb-3 text-xs text-gray-600">
        Backend: {config.getApiUrl("/api/session/live-spike/connect")} · Each session is billed (15 s at start, then per minute). Keep it short and press Close.
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded border p-3">
          <div className="flex flex-wrap gap-3">
            <label>Model <select className="border" value={model} onChange={(e) => setModel(e.target.value)} disabled={status !== "idle" && status !== "closed"}>
              <option>gpt-live-1.1</option><option>gpt-live-1</option></select></label>
            <label>Delegation <select className="border" value={delegationMode} onChange={(e) => setDelegationMode(e.target.value as "omit" | "client")} disabled={status !== "idle" && status !== "closed"}>
              <option value="omit">omitted (test 1a)</option><option value="client">{"{type:\"client\"}"} (test 1b/3)</option></select></label>
            {delegationMode === "client" && (
              <label>ack delay ms <input className="w-16 border" type="number" min={0} max={800} value={ackDelay} onChange={(e) => setAckDelay(Number(e.target.value))} /></label>
            )}
            <label>Voice <select className="border" value={voice} onChange={(e) => setVoice(e.target.value)}>
              {VOICES.map((v) => <option key={v}>{v}</option>)}</select></label>
          </div>
          <label className="block">Instructions
            <textarea className="h-40 w-full border p-1 font-mono text-xs" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
          <label className="block">Greeting (developer message in session.input; empty = none)
            <input className="w-full border p-1 text-xs" value={greeting} onChange={(e) => setGreeting(e.target.value)} /></label>
          <div className="flex flex-wrap gap-3 text-xs">
            <label>ack-suppress content <input className="w-32 border" value={ackSuppressContent} placeholder='"" or Lookup in progress.' onChange={(e) => setAckSuppressContent(e.target.value)} /></label>
            <label>fake result delay ms <input className="w-16 border" type="number" value={fakeResultDelayMs} onChange={(e) => setFakeResultDelayMs(Number(e.target.value))} /></label>
            <label>A/B cross-suppress ms <input className="w-16 border" type="number" value={crossSuppressMs} onChange={(e) => setCrossSuppressMs(Number(e.target.value))} /></label>
            <label>transcript flush ms <input className="w-16 border" type="number" value={flushMs} onChange={(e) => setFlushMs(Number(e.target.value))} /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="rounded bg-green-700 px-3 py-1 text-white disabled:opacity-40" onClick={connect} disabled={status === "connecting" || status === "live" || status === "closing"}>Connect</button>
            <button className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-40" onClick={close} disabled={status !== "live" && status !== "connecting"}>Close (session.close)</button>
            <span className="self-center">status: <b>{status}</b>{sessionId ? ` · ${sessionId}` : ""}</span>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="self-center font-semibold">Data channel:</span>
            <button className="border px-2 disabled:opacity-40" disabled={!live} onClick={() => testAppend("session.thinking.append", `Context check: the student is on slide ${slideRef.current + 1}.`)}>thinking.append</button>
            <button className="border px-2 disabled:opacity-40" disabled={!live} onClick={() => testAppend("session.commentary.append", "Tell the student: the class ends in five minutes.")}>commentary.append</button>
            <button className="border px-2 disabled:opacity-40" disabled={!live} onClick={() => testAppend("session.instructions.append", `Stop. The student moved to slide ${slideRef.current + 1}. Acknowledge briefly and continue with it.`)}>instructions.append (interrupt)</button>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="self-center font-semibold">Sideband fallback:</span>
            <button className="border px-2 disabled:opacity-40" disabled={!live} onClick={() => testAppend("session.thinking.append", "Sideband check: context only.", true)}>thinking.append</button>
            <button className="border px-2 disabled:opacity-40" disabled={!live} onClick={() => testAppend("session.commentary.append", "Tell the student: this message came from the server.", true)}>commentary.append</button>
          </div>
          <audio ref={audioRef} autoPlay controls className="w-full" />
        </section>

        <section className="space-y-2 rounded border p-3">
          <div className="flex items-center gap-2">
            <button className="border px-2" onClick={() => manualMove(-1)} disabled={!live}>◀</button>
            <div className="flex-1 rounded bg-gray-100 p-3">
              <div className="text-xs text-gray-500">Slide {slide + 1} / {DECK.length}</div>
              <div className="font-semibold">{DECK[slide].title}</div>
              <div>{DECK[slide].summary}</div>
            </div>
            <button className="border px-2" onClick={() => manualMove(1)} disabled={!live}>▶</button>
          </div>
          <div><b>Student (input transcript):</b> <span className="text-gray-700">{inputCaption}</span></div>
          <div><b>Assistant (output transcript):</b> <span className="text-gray-700">{outputCaption}</span></div>
          <div className="text-xs">
            <b>Event counts:</b> {Object.entries(counts).sort().map(([k, v]) => `${k}: ${v}`).join(" · ") || "-"}
          </div>
          <div className="flex gap-3 text-xs">
            <label><input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} /> log every transcript delta</label>
            <button className="border px-2" onClick={copyLog}>Copy log JSON</button>
          </div>
        </section>
      </div>

      <section className="mt-4 max-h-[50vh] overflow-auto rounded border bg-gray-50 p-2 font-mono text-xs">
        {logs.map((r, i) => (
          <div key={i} className={kindColor[r.kind]}>
            +{r.t}ms [{r.kind}] {r.msg}
          </div>
        ))}
      </section>
    </div>
  );
}
