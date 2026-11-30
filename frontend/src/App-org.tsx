import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Mic, Square, Upload, Download, MessageSquare, Radio, CheckCircle2 } from 'lucide-react';
import { useAudioRecorder } from './hooks/useAudioRecorder';
import { PlaybackStage, type StoredMemory } from './components/PlaybackStage';
import { db, exportEncryptedPersona, type StoredMedia } from './services/localVault';
import { processRecordingAudio, generateSyntheticPersonaResponse } from './services/synthesisPipeline';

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

export function App() {
  const [tab, setTab] = useState<'studio' | 'playback'>('studio');
  const [dim, setDim] = useState(DIMENSIONS[0]);
  const [name, setName] = useState('Alex Mercer');
  const [notes, setNotes] = useState('');
  const [media, setMedia] = useState<StoredMedia[]>([]);
  const { isRecording, audioLevel, error, startRecording, stopRecording } = useAudioRecorder();
  const entries = useLiveQuery(() => db.entries.toArray()) || [];

  const handleSave = async () => {
    const res = await stopRecording();
    if (!res) return;
    let transcript = notes.trim();
    let embedding: number[] | undefined;
    try { const p = await processRecordingAudio(res.blob); if (!transcript) transcript = p.transcript; embedding = p.embedding; }
    catch { if (!transcript) transcript = `Recorded answer for ${dim.label}`; }
    await db.entries.put({ id: crypto.randomUUID(), dimension: dim.label, promptQuestion: dim.prompt, transcript, audioBlob: res.blob, embedding, media, recordedAt: new Date().toISOString() });
    setNotes(''); setMedia([]);
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const f = files && files.length > 0 ? files.item(0) : null;
    if (f) setMedia((p) => [...p, { id: crypto.randomUUID(), type: f.type.startsWith('video/') ? 'video' : 'image', mimeType: f.type, blob: f, caption: f.name }]);
  };

  const handleExport = async () => {
    const pw = prompt('Enter passphrase to encrypt .persona archive:');
    if (!pw) return;
    const url = URL.createObjectURL(await exportEncryptedPersona(pw));
    const a = document.createElement('a'); a.href = url; a.download = `${name.toLowerCase().replace(/\s+/g, '-')}.persona`; a.click();
  };

  const memories: StoredMemory[] = entries.map((e) => {
    const firstMedia = e.media && e.media.length > 0 ? e.media.at(0) : undefined;
    return {
      id: e.id, dimension: e.dimension, question: e.promptQuestion, transcript: e.transcript,
      audioUrl: URL.createObjectURL(e.audioBlob), keywords: e.dimension.toLowerCase().split(/\W+/),
      mediaAttachment: firstMedia ? { type: firstMedia.type === 'video' ? 'video' : 'image', url: URL.createObjectURL(firstMedia.blob), caption: firstMedia.caption } : undefined
    };
  });

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
      <header className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-800">
        <div><h1 className="text-2xl font-bold">15D Persona Studio</h1><p className="text-xs text-slate-400">Biographical Capture & Conversational Legacy</p></div>
        <div className="flex gap-2">
          <button onClick={() => setTab('studio')} className={`px-4 py-2 rounded-lg text-sm flex items-center gap-2 ${tab === 'studio' ? 'bg-indigo-600' : 'bg-slate-900 text-slate-400'}`}><Radio className="w-4 h-4" /> Studio</button>
          <button onClick={() => setTab('playback')} className={`px-4 py-2 rounded-lg text-sm flex items-center gap-2 ${tab === 'playback' ? 'bg-indigo-600' : 'bg-slate-900 text-slate-400'}`}><MessageSquare className="w-4 h-4" /> Playback ({entries.length})</button>
          <button onClick={handleExport} className="px-3 py-2 rounded-lg text-sm bg-slate-900 border border-slate-800 flex items-center gap-1.5"><Download className="w-4 h-4" /> Export</button>
        </div>
      </header>
      <main className="max-w-5xl mx-auto mt-8">
        {tab === 'studio' ? (
          <div className="grid md:grid-cols-3 gap-6">
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-1.5 max-h-[70vh] overflow-y-auto">
              <input value={name} onChange={(e) => setName(e.target.value)} className="w-full mb-2 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-sm" />
              {DIMENSIONS.map((d) => (
                <button key={d.id} onClick={() => setDim(d)} className={`w-full text-left px-3 py-2 rounded-xl text-sm flex items-center justify-between ${dim.id === d.id ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30' : 'hover:bg-slate-800/60 text-slate-300'}`}>
                  <span className="truncate">{d.label}</span>
                  {entries.some((e) => e.dimension === d.label) && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                </button>
              ))}
            </div>
            <div className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6">
              <div><span className="text-xs font-semibold uppercase text-indigo-400">{dim.label}</span><h2 className="text-xl font-medium mt-2">"{dim.prompt}"</h2></div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex justify-between text-xs text-slate-400"><span>{isRecording ? 'Recording...' : 'Ready'}</span><span>{audioLevel}%</span></div>
                <div className="h-3 bg-slate-900 rounded-full overflow-hidden"><div className="h-full bg-emerald-400 transition-all duration-75" style={{ width: `${isRecording ? Math.max(8, audioLevel) : 0}%` }} /></div>
                {error && <p className="text-xs text-rose-400">{error}</p>}
                <div className="flex flex-wrap gap-3">
                  {!isRecording ? (
                    <button onClick={startRecording} className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 rounded-xl text-sm font-medium flex items-center gap-2"><Mic className="w-4 h-4" /> Record Voice</button>
                  ) : (
                    <button onClick={handleSave} className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-sm font-medium flex items-center gap-2 animate-pulse"><Square className="w-4 h-4" /> Stop & Save</button>
                  )}
                  <label className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 rounded-xl text-sm flex items-center gap-2 cursor-pointer"><Upload className="w-4 h-4" /> Attach Media<input type="file" accept="image/*,video/*" onChange={handleFile} className="hidden" /></label>
                </div>
                {media.length > 0 && <p className="text-xs text-emerald-400">Attached: {media.map((m) => m.caption).join(', ')}</p>}
              </div>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Transcript notes or keywords..." className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-sm" />
            </div>
          </div>
        ) : (
          <PlaybackStage subjectName={name} avatarUrl="https://unsplash.com" memories={memories}
            onSynthesizeFallback={(q) => generateSyntheticPersonaResponse({ listenerQuestion: q, subjectName: name, voiceCloneId: 'default', avatarImageUrl: '', personaContext: entries })} />
        )}
      </main>
    </div>
  );
}
export default App;
