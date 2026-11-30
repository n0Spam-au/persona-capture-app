import React, { useState, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Mic,
  Square,
  Upload,
  Download,
  MessageSquare,
  Radio,
  CheckCircle2,
  Volume2,
  RotateCcw,
  Pause,
  Play,
} from 'lucide-react';
import { useAudioRecorder } from './hooks/useAudioRecorder';
import { PlaybackStage, type StoredMemory } from './components/PlaybackStage';
import { db, exportEncryptedPersona, type StoredMedia } from './services/localVault';
import {
  processRecordingAudio,
  generateSyntheticPersonaResponse,
  getAvailableVoices,
  type SpeechOptions,
} from './services/synthesisPipeline';

const DIMENSIONS = [
  { id: '1', label: '1. Core Beliefs', prompt: 'What fundamental truths guide how you view the world?' },
  { id: '2', label: '2. Values & Principles', prompt: 'Tell me about a principle you stood by even when it was hard.' },
  { id: '3', label: '3. Relationships', prompt: 'Who shaped you most, and what do you want them to remember?' },
  { id: '4', label: '4. Life Events', prompt: 'What single turning point altered the trajectory of your life?' },
  { id: '5', label: '5. Work & Hobbies', prompt: 'What craft, career milestone, or hobby gave you deep flow?' },
  { id: '6', label: '6. Contributions', prompt: 'How do you hope your family or community is better off because of you?' },
  { id: '7', label: '7. Health & Wellbeing', prompt: 'What has your health journey taught you about resilience?' },
  { id: '8', label: '8. Adversity', prompt: 'Describe a hardship you faced, how you prevailed, and what you learned.' },
  { id: '9', label: '9. Joyous Memories', prompt: 'Paint a picture of one of the happiest days of your life.' },
  { id: '10', label: '10. Legacy Messages', prompt: 'What do you want loved ones listening years from now to hear?' },
  { id: '11', label: '11. Estate & Final Wishes', prompt: 'What practical instructions or final arrangements matter most?' },
  { id: '12', label: '12. Personal Advice', prompt: 'What hard-earned wisdom would you pass on to future generations?' },
];

interface MatchedVoiceProfile {
  agent_name: string;
  agent_label: string;
  tone: string;
  base_hz: number;
  orig_hz: number;
  std_hz: number;
  pitch_shift: string;
  wpm: number;
  wps: number;
  rate_shift: string;
  source_audio: string;
}

const DEFAULT_AVATAR =
  'data:image/svg+xml;utf8,<svg xmlns="http://w3.org" viewBox="0 0 100 100"><rect width="100" height="100" fill="%23312e81"/><circle cx="50" cy="38" r="18" fill="%23a5b4fc"/><path d="M20 88c0-17 13-28 30-28s30 11 30 28" fill="%23a5b4fc"/></svg>';

export function App() {
  const [tab, setTab] = useState<'studio' | 'playback'>('studio');
  const [dim, setDim] = useState(DIMENSIONS.at(0)!);
  const [name, setName] = useState('Alex Mercer');
  const [notes, setNotes] = useState('');
  const [media, setMedia] = useState<StoredMedia[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [matchedVoice, setMatchedVoice] = useState<MatchedVoiceProfile | null>(null);
  const [serverEntries, setServerEntries] = useState<StoredMemory[]>([]);
  const [knownSubjects, setKnownSubjects] = useState<string[]>([]);
  const [speechOptions, setSpeechOptions] = useState<SpeechOptions>({
    voiceName: '',
    rate: 1.0,
    pitch: 1.0,
  });

  const { isRecording, isPaused, audioLevel, error, startRecording, pauseRecording, resumeRecording, stopRecording } = useAudioRecorder();

  useEffect(() => {
    if (!isRecording) {
      setRecorderStatus((prev) => (prev === 'recording' || prev === 'paused' ? 'stopped' : prev));
      return;
    }
    setRecorderStatus(isPaused ? 'paused' : 'recording');
    if (isPaused) return;
    const interval = setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isRecording, isPaused]);

  const handleStartFresh = async () => {
    setRecordingSeconds(0);
    setSaveError(null);
    await startRecording();
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60).toString().padStart(2, '0');
    const rem = (sec % 60).toString().padStart(2, '0');
    return `${mins}:${rem}`;
  };
  const entries = useLiveQuery(() => db.entries.toArray()) || [];

  useEffect(() => {
    getAvailableVoices().then((loadedVoices) => {
      setVoices(loadedVoices);
      const firstVoice = loadedVoices.find((v) => v.default) || loadedVoices.at(0);
      if (firstVoice) {
        setSpeechOptions((prev) => (prev.voiceName ? prev : { ...prev, voiceName: firstVoice.name }));
      }
    });
  }, []);

  const fetchMatchedProfile = (subject: string) => {
    const clean = subject.trim() || 'Unnamed_Subject';
    const apiBase = `${window.location.protocol}//${window.location.hostname}:5005/api/persona`;

    fetch(`${apiBase}/voice-profile/${encodeURIComponent(clean)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setMatchedVoice(data?.voiceProfile ?? null))
      .catch(() => setMatchedVoice(null));

    fetch(`${apiBase}/entries/${encodeURIComponent(clean)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const list = Array.isArray(data?.entries) ? data.entries : [];
        setServerEntries(
          list.map((item: any, idx: number) => ({
            id: item.audioFile || `srv-${idx}`,
            dimension: item.dimension || 'General',
            question: item.promptQuestion || '',
            transcript: item.transcript || '',
            audioUrl: item.audioUrl || '',
            keywords: (item.dimension || '').toLowerCase().split(/\W+/),
          }))
        );
      })
      .catch(() => setServerEntries([]));

    fetch(`${apiBase}/subjects`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.subjects)) setKnownSubjects(data.subjects);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const timer = setTimeout(() => fetchMatchedProfile(name), 350);
    return () => clearTimeout(timer);
  }, [name]);

  const handleTestVoice = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      `Hello, I am ${name}. This is how my voice sounds.`
    );
    utterance.rate = speechOptions.rate ?? 1.0;
    utterance.pitch = speechOptions.pitch ?? 1.0;
    const selected = voices.find((v) => v.name === speechOptions.voiceName);
    if (selected) utterance.voice = selected;
    window.speechSynthesis.speak(utterance);
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const res = await stopRecording();
      if (!res || !res.blob || res.blob.size < 500) {
        setSaveError('No audio captured from microphone. Check Windows 11 mic permissions and speak for at least 2 seconds.');
        return;
      }

      let transcript = notes.trim();
      let embedding: number[] | undefined;

      const processed = await processRecordingAudio(res.blob, {
        subjectName: name,
        dimension: dim.label,
        promptQuestion: dim.prompt,
        notes,
        media,
      });
      if (!transcript) transcript = processed.transcript;
      embedding = processed.embedding;

      await db.entries.put({
        id: crypto.randomUUID(),
        dimension: dim.label,
        promptQuestion: dim.prompt,
        transcript,
        audioBlob: res.blob,
        embedding,
        media,
        recordedAt: new Date().toISOString(),
      });

      setNotes('');
      setMedia([]);
      setRecorderStatus('stopped');
      fetchMatchedProfile(name);
    } catch (err: any) {
      setSaveError(
        err?.message ||
          'Failed to reach backend on port 5005. Open https://192.168.1 once to trust the SSL certificate.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleClear = async () => {
    if (isSaving) return;
    if (isRecording) {
      await stopRecording();
    }
    setNotes('');
    setMedia([]);
    setSaveError(null);
    setRecorderStatus('stopped');
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.item(0);
    if (!file) return;
    setMedia((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        type: file.type.startsWith('video/') ? 'video' : 'image',
        mimeType: file.type,
        blob: file,
        caption: file.name,
      },
    ]);
  };

  const handleExport = async () => {
    const passphrase = prompt('Enter passphrase to encrypt .persona archive:');
    if (!passphrase) return;
    const url = URL.createObjectURL(await exportEncryptedPersona(passphrase));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name.toLowerCase().replace(/\s+/g, '-')}.persona`;
    link.click();
  };

  const localMemories: StoredMemory[] = entries
    .filter((entry) => entry.audioBlob && entry.audioBlob.size >= 500 && !entry.transcript.startsWith('Recorded answer for '))
    .map((entry) => {
      const firstMedia = entry.media?.at(0);
      return {
        id: entry.id,
        dimension: entry.dimension,
        question: entry.promptQuestion,
        transcript: entry.transcript,
        audioUrl: URL.createObjectURL(entry.audioBlob),
        keywords: entry.dimension.toLowerCase().split(/\W+/),
        mediaAttachment: firstMedia
          ? {
              type: firstMedia.type === 'video' ? 'video' : 'image',
              url: URL.createObjectURL(firstMedia.blob),
              caption: firstMedia.caption,
            }
          : undefined,
      };
    });

  const memories: StoredMemory[] = [
    ...serverEntries,
    ...localMemories.filter(
      (loc) => !serverEntries.some((srv) => srv.transcript.trim() === loc.transcript.trim())
    ),
  ];

  const avatarImage =
    memories.find((m) => m.mediaAttachment?.type === 'image')?.mediaAttachment?.url ||
    DEFAULT_AVATAR;

  const isBusy = isRecording || isSaving;
  const hasDraft = isRecording || notes.trim().length > 0 || media.length > 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
      <header className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-800">
        <div>
          <h1 className="text-2xl font-bold">15D Persona Studio</h1>
          <p className="text-xs text-slate-400">Biographical Capture & Conversational Legacy</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('studio')}
            disabled={isBusy}
            className={`px-4 py-2 rounded-lg text-sm flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${
              tab === 'studio' ? 'bg-indigo-600' : 'bg-slate-900 text-slate-400'
            }`}
          >
            <Radio className="w-4 h-4" /> Studio
          </button>
          <button
            type="button"
            onClick={() => setTab('playback')}
            disabled={isBusy}
            className={`px-4 py-2 rounded-lg text-sm flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${
              tab === 'playback' ? 'bg-indigo-600' : 'bg-slate-900 text-slate-400'
            }`}
          >
            <MessageSquare className="w-4 h-4" /> Playback ({memories.length})
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={memories.length === 0 || isBusy}
            className="px-3 py-2 rounded-lg text-sm bg-slate-900 border border-slate-800 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4" /> Export
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto mt-8">
        {tab === 'studio' ? (
          <div className="grid md:grid-cols-3 gap-6">
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-1.5 max-h-[70vh] overflow-y-auto">
              <input
                list="subject-options"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isBusy}
                placeholder="Subject name..."
                className="w-full mb-2 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-sm disabled:opacity-50"
              />
              <datalist id="subject-options">
                {knownSubjects.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
              {DIMENSIONS.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  onClick={() => setDim(d)}
                  disabled={isBusy}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between disabled:opacity-50 ${
                    dim.id === d.id
                      ? 'bg-indigo-600/20 border border-indigo-500/40 text-indigo-200'
                      : 'hover:bg-slate-800/60 text-slate-300'
                  }`}
                >
                  <span className="truncate">{d.label}</span>
                  {memories.some((e) => e.dimension === d.label) && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                </button>
              ))}
            </div>

            <div className="md:col-span-2 bg-slate-900/60 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div>
                  <span className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">
                    {dim.label}
                  </span>
                  <h2 className="text-xl font-semibold mt-1 text-slate-100">{dim.prompt}</h2>
                </div>

                <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col items-center justify-center gap-4">
                  <div className="flex items-center justify-center">
                    {isRecording && !isPaused ? (
                      <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold bg-rose-600 text-white shadow-lg shadow-rose-600/30">
                        <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
                        Recording • {formatTimer(recordingSeconds)}
                      </span>
                    ) : isRecording && isPaused ? (
                      <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold bg-amber-400 text-slate-950 shadow-lg shadow-amber-400/30">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-950" />
                        Paused • {formatTimer(recordingSeconds)}
                      </span>
                    ) : isSaving ? (
                      <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold bg-emerald-600 text-white">
                        <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
                        Stopped ({formatTimer(recordingSeconds)}) • Saving...
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold bg-emerald-600 text-white shadow-lg shadow-emerald-600/20">
                        <span className="w-2.5 h-2.5 rounded-full bg-white" />
                        Stopped • {formatTimer(recordingSeconds)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={handleStartFresh}
                        disabled={isSaving}
                        className="px-6 py-3 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-2 shadow-lg shadow-indigo-600/20 transition disabled:opacity-50"
                      >
                        <Mic className="w-5 h-5" />
                        Start Recording
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={isPaused ? resumeRecording : pauseRecording}
                          disabled={isSaving}
                          className="px-5 py-3 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold flex items-center gap-2 shadow-lg shadow-amber-400/20 transition disabled:opacity-50"
                        >
                          {isPaused ? <Play className="w-5 h-5 fill-current" /> : <Pause className="w-5 h-5 fill-current" />}
                          {isPaused ? 'Resume' : 'Pause'}
                        </button>
                        <button
                          type="button"
                          onClick={handleSave}
                          disabled={isSaving}
                          className="px-6 py-3 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-2 shadow-lg shadow-emerald-600/30 transition disabled:opacity-50"
                        >
                          <Square className="w-5 h-5 fill-current" />
                          {isSaving ? 'Saving...' : 'Stop & Save'}
                        </button>
                      </>
                    )}

                    {hasDraft && (
                      <button
                        type="button"
                        onClick={handleClear}
                        disabled={isSaving}
                        className="px-4 py-3 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm flex items-center gap-1.5 transition disabled:opacity-50"
                      >
                        <RotateCcw className="w-4 h-4" />
                        Clear
                      </button>
                    )}
                  </div>

                  <div className="w-full max-w-xs bg-slate-800 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-75 ${
                        isRecording ? 'bg-rose-500' : 'bg-slate-700'
                      }`}
                      style={{
                        width: `${isRecording ? Math.min(100, Math.round(audioLevel * 100)) : 0}%`,
                      }}
                    />
                  </div>

                  {error && <p className="text-xs text-rose-400 text-center">{error}</p>}
                  {saveError && <p className="text-xs text-rose-400 text-center font-medium">{saveError}</p>}
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Notes or Manual Transcript (optional — auto-transcribed via Whisper if left blank)
                  </label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    disabled={isSaving}
                    rows={3}
                    placeholder="Add context or type notes while speaking..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                  <label className="cursor-pointer px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-2 transition">
                    <Upload className="w-4 h-4 text-indigo-400" />
                    Attach Photo / Video
                    <input
                      type="file"
                      accept="image/*,video/*"
                      onChange={handleFile}
                      disabled={isSaving}
                      className="hidden"
                    />
                  </label>

                  {media.length > 0 && (
                    <span className="text-xs text-emerald-400">
                      {media.length} file{media.length > 1 ? 's' : ''} attached (
                      {media.map((m) => m.caption).join(', ')})
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 space-y-3 text-xs text-slate-400">
                {matchedVoice ? (
                  <div className="bg-indigo-950/40 border border-indigo-500/30 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] uppercase tracking-wider text-indigo-400 font-semibold">
                        Matched Neural Voice
                      </span>
                      <p className="text-sm font-medium text-slate-100 mt-0.5">
                        {matchedVoice.agent_label}{' '}
                        <span className="text-slate-400 font-normal">({matchedVoice.tone})</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-slate-200">
                        {matchedVoice.orig_hz} Hz ({matchedVoice.pitch_shift})
                      </span>
                      <span className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-slate-200">
                        {matchedVoice.wpm} WPM ({matchedVoice.rate_shift})
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-2.5 text-slate-500">
                    Record a voice clip for <strong className="text-slate-300">{name}</strong> to automatically match pitch, rate, and Microsoft Neural voice.
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-slate-400" />
                    <select
                      value={speechOptions.voiceName}
                      onChange={(e) =>
                        setSpeechOptions((prev) => ({ ...prev, voiceName: e.target.value }))
                      }
                      className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-300 max-w-[200px]"
                    >
                      {voices.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleTestVoice}
                    className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                  >
                    Test Browser Fallback
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <PlaybackStage
            subjectName={name}
            avatarUrl={avatarImage}
            memories={memories}
            onSynthesizeFallback={(question: string) =>
              generateSyntheticPersonaResponse({
                listenerQuestion: question,
                subjectName: name,
                voiceCloneId: matchedVoice?.agent_name || speechOptions.voiceName || 'default',
                avatarImageUrl: avatarImage,
                personaContext: memories.map((e) => ({
                  dimension: e.dimension,
                  transcript: e.transcript,
                })),
                speechOptions,
              })
            }
          />
        )}
      </main>
    </div>
  );
}

export default App;
