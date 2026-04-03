import { useState, useRef, useEffect, useCallback } from "react";
import Vapi from "@vapi-ai/web";

type CallStatus = "idle" | "connecting" | "connected" | "error";

interface Config {
  apiKey: string;
  assistantId: string;
  displayNumber: string;
}

const DEFAULT_CONFIG: Config = {
  apiKey: "178345f8-7cff-4942-aebe-910e569630ec",
  assistantId: "",
  displayNumber: "",
};

function loadConfig(): Config {
  try {
    const stored = localStorage.getItem("vapi_config");
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<Config>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        apiKey: parsed.apiKey || DEFAULT_CONFIG.apiKey,
      };
    }
  } catch {}
  return DEFAULT_CONFIG;
}

function saveConfig(config: Config) {
  localStorage.setItem("vapi_config", JSON.stringify(config));
}

export default function VapiAssistant() {
  const [config, setConfig] = useState<Config>(loadConfig);
  const [showSettings, setShowSettings] = useState(false);
  const [status, setStatus] = useState<CallStatus>("idle");
  const [statusMsg, setStatusMsg] = useState("Ready to connect");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [volume, setVolume] = useState(100);
  const vapiRef = useRef<Vapi | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const barsRef = useRef<(HTMLDivElement | null)[]>([]);
  const animFrameRef = useRef<number>(0);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const setBar = (i: number, h: number) => {
    const el = barsRef.current[i];
    if (el) el.style.transform = `scaleY(${h})`;
  };

  const animateBars = useCallback(() => {
    if (!analyserRef.current) return;
    const data = new Uint8Array(analyserRef.current.frequencyBinCount);
    analyserRef.current.getByteFrequencyData(data);
    const chunk = Math.floor(data.length / 5);
    for (let i = 0; i < 5; i++) {
      const avg =
        data.slice(i * chunk, (i + 1) * chunk).reduce((a, b) => a + b, 0) /
        chunk;
      const scale = 0.15 + (avg / 255) * 0.85;
      setBar(i, scale);
    }
    animFrameRef.current = requestAnimationFrame(animateBars);
  }, []);

  const resetBars = () => {
    cancelAnimationFrame(animFrameRef.current);
    for (let i = 0; i < 5; i++) setBar(i, 0.15);
  };

  const setupAnalyser = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtxRef.current = new AudioContext();
      const source = audioCtxRef.current.createMediaStreamSource(stream);
      const analyser = audioCtxRef.current.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;
      animateBars();
    } catch {}
  };

  const teardownAnalyser = () => {
    cancelAnimationFrame(animFrameRef.current);
    analyserRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
  };

  const requestWakeLock = async () => {
    if ("wakeLock" in navigator) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      } catch {}
    }
  };

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      wakeLockRef.current.release();
      wakeLockRef.current = null;
    }
  };

  const initVapi = () => {
    if (!config.apiKey) {
      setStatus("error");
      setStatusMsg("API key is required. Open settings to configure.");
      return null;
    }
    if (vapiRef.current) {
      vapiRef.current.stop();
      vapiRef.current = null;
    }
    const vapi = new Vapi(config.apiKey);
    vapiRef.current = vapi;

    vapi.on("call-start", () => {
      setStatus("connected");
      setStatusMsg("Connected — listening...");
      setupAnalyser();
      requestWakeLock();
    });

    vapi.on("call-end", () => {
      endCall();
    });

    vapi.on("speech-start", () => {
      setIsSpeaking(true);
      setStatusMsg("Assistant is speaking...");
    });

    vapi.on("speech-end", () => {
      setIsSpeaking(false);
      setStatusMsg("Listening...");
    });

    vapi.on("error", (err: { message?: string }) => {
      setStatus("error");
      setStatusMsg(`Error: ${err?.message ?? "Unknown error"}`);
      resetBars();
    });

    return vapi;
  };

  const startCall = async () => {
    if (!config.apiKey || !config.assistantId) {
      setShowSettings(true);
      setStatus("error");
      setStatusMsg("Please configure your API key and Assistant ID first.");
      return;
    }

    setStatus("connecting");
    setStatusMsg("Requesting microphone permission...");

    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setStatus("error");
      setStatusMsg(
        "Microphone permission denied. Please allow access and try again.",
      );
      return;
    }

    setStatusMsg("Connecting to assistant...");

    const vapi = initVapi();
    if (!vapi) return;

    try {
      await vapi.start(config.assistantId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Connection failed";
      setStatus("error");
      setStatusMsg(`Failed to connect: ${msg}`);
    }
  };

  const endCall = useCallback(() => {
    if (vapiRef.current) {
      vapiRef.current.stop();
      vapiRef.current = null;
    }
    teardownAnalyser();
    releaseWakeLock();
    resetBars();
    setStatus("idle");
    setStatusMsg("Call ended");
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      endCall();
    };
  }, [endCall]);

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveConfig(config);
    setShowSettings(false);
    setStatus("idle");
    setStatusMsg("Ready to connect");
  };

  const isConnected = status === "connected";
  const isConnecting = status === "connecting";
  const isActive = isConnected || isConnecting;

  const statusColors: Record<CallStatus, string> = {
    idle: "bg-blue-50 text-blue-700 border-blue-200",
    connecting: "bg-amber-50 text-amber-700 border-amber-200",
    connected: "bg-emerald-50 text-emerald-700 border-emerald-200",
    error: "bg-red-50 text-red-700 border-red-200",
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-violet-600 via-purple-600 to-indigo-700 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {/* Card */}
        <div className="bg-white rounded-3xl shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-violet-600 to-indigo-600 px-6 pt-8 pb-6 text-white text-center relative">
            <button
              onClick={() => setShowSettings((s) => !s)}
              className="absolute top-4 right-4 p-2 rounded-full hover:bg-white/20 transition-colors"
              aria-label="Settings"
            >
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
            </button>

            <div
              className={`w-16 h-16 rounded-full mx-auto mb-3 flex items-center justify-center transition-all duration-300 ${isActive ? "bg-white/30 scale-110" : "bg-white/20"}`}
            >
              <svg
                className="w-8 h-8"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                />
              </svg>
            </div>

            <h1 className="text-xl font-bold tracking-tight">
              VAPI Voice Assistant
            </h1>
            <p className="text-white/70 text-sm mt-1">
              AI voice calls in your browser
            </p>

            {config.displayNumber && (
              <div className="mt-3 bg-white/20 rounded-xl px-4 py-2 text-sm font-medium tracking-wide">
                {config.displayNumber}
              </div>
            )}
          </div>

          <div className="p-6 space-y-4">
            {/* Settings Panel */}
            {showSettings && (
              <form
                onSubmit={handleSaveConfig}
                className="space-y-3 bg-gray-50 rounded-2xl p-4 border border-gray-200"
              >
                <h2 className="font-semibold text-gray-800 text-sm uppercase tracking-wide">
                  Configuration
                </h2>

                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    VAPI Public Key
                  </label>
                  <input
                    type="text"
                    value={config.apiKey}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, apiKey: e.target.value }))
                    }
                    placeholder="pk_xxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Assistant ID
                  </label>
                  <input
                    type="text"
                    value={config.assistantId}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, assistantId: e.target.value }))
                    }
                    placeholder="asst_xxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Display Number (optional)
                  </label>
                  <input
                    type="text"
                    value={config.displayNumber}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        displayNumber: e.target.value,
                      }))
                    }
                    placeholder="+1 (555) 123-4567"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent bg-white"
                  />
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 bg-violet-600 hover:bg-violet-700 text-white py-2 rounded-xl text-sm font-semibold transition-colors"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSettings(false)}
                    className="flex-1 bg-gray-200 hover:bg-gray-300 text-gray-700 py-2 rounded-xl text-sm font-semibold transition-colors"
                  >
                    Cancel
                  </button>
                </div>

                <p className="text-xs text-gray-500">
                  Get your keys from{" "}
                  <a
                    href="https://dashboard.vapi.ai"
                    target="_blank"
                    rel="noreferrer"
                    className="text-violet-600 underline"
                  >
                    dashboard.vapi.ai
                  </a>
                </p>
              </form>
            )}

            {/* Audio Visualizer */}
            <div
              className={`flex items-end justify-center gap-1.5 h-12 transition-opacity duration-300 ${isActive ? "opacity-100" : "opacity-0"}`}
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  ref={(el) => {
                    barsRef.current[i] = el;
                  }}
                  className={`w-2 rounded-full transition-colors duration-300 origin-bottom ${isSpeaking ? "bg-violet-500" : "bg-indigo-400"}`}
                  style={{ height: "100%", transform: "scaleY(0.15)" }}
                />
              ))}
            </div>

            {/* Volume */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-gray-500">
                  Volume
                </label>
                <span className="text-xs text-gray-500">{volume}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full accent-violet-600"
              />
            </div>

            {/* Status */}
            <div
              className={`text-sm font-medium px-4 py-3 rounded-xl border ${statusColors[status]} transition-all duration-300`}
            >
              {statusMsg}
            </div>

            {/* Call Buttons */}
            {!isActive ? (
              <button
                onClick={startCall}
                className="w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white font-semibold py-4 rounded-2xl text-base transition-all duration-200 active:scale-95 shadow-lg shadow-violet-200 flex items-center justify-center gap-2"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"
                  />
                </svg>
                Start Call
              </button>
            ) : (
              <button
                onClick={endCall}
                className="w-full bg-gradient-to-r from-red-500 to-rose-500 hover:from-red-600 hover:to-rose-600 text-white font-semibold py-4 rounded-2xl text-base transition-all duration-200 active:scale-95 shadow-lg shadow-red-200 flex items-center justify-center gap-2"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M16 8l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M5 3a2 2 0 00-2 2v1c0 8.284 6.716 15 15 15h1a2 2 0 002-2v-3.28a1 1 0 00-.684-.948l-4.493-1.498a1 1 0 00-1.21.502l-1.13 2.257a11.042 11.042 0 01-5.516-5.517l2.257-1.129a1 1 0 00.502-1.21L7.228 3.683A1 1 0 006.279 3H5z"
                  />
                </svg>
                End Call
              </button>
            )}

            {/* Tips */}
            <div className="space-y-3">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-700 space-y-2">
                <p className="font-semibold">Android Audio Routing</p>
                <div>
                  <p className="font-medium text-amber-800 mb-1">
                    Method 1 — SoundAbout (recommended)
                  </p>
                  <ul className="space-y-0.5 list-disc list-inside text-amber-600">
                    <li>
                      Install <span className="font-medium">SoundAbout</span>{" "}
                      from Google Play
                    </li>
                    <li>
                      Open SoundAbout and set media output to your target app
                    </li>
                    <li>Advanced audio routing &amp; output/input control</li>
                    <li>Free — no root required</li>
                  </ul>
                </div>
                <div>
                  <p className="font-medium text-amber-800 mb-1">
                    Method 2 — Developer Options
                  </p>
                  <ul className="space-y-0.5 list-disc list-inside text-amber-600">
                    <li>Go to Settings → About Phone</li>
                    <li>
                      Tap <span className="font-medium">Build Number</span> 7
                      times to unlock
                    </li>
                    <li>
                      In Developer Options, enable{" "}
                      <span className="font-medium">
                        Disable absolute volume
                      </span>
                    </li>
                    <li>Gives finer control over audio routing</li>
                  </ul>
                </div>
                <div>
                  <p className="font-medium text-amber-800 mb-1">
                    General tips
                  </p>
                  <ul className="space-y-0.5 list-disc list-inside text-amber-600">
                    <li>Enable speakerphone for best audio quality</li>
                    <li>Grant microphone permission when prompted</li>
                    <li>Screen stays on automatically during calls</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="text-white/50 text-xs text-center mt-4">
          Powered by VAPI AI &mdash; Works on Android Chrome
        </p>
      </div>
    </div>
  );
}
