import React, { useState } from 'react';
import { Send, ShieldCheck, AlertCircle, Sparkles, Volume2, Image as ImageIcon } from 'lucide-react';

export interface StoredMemory {
  id: string;
  dimension: string;
  question: string;
  transcript: string;
  audioUrl: string;
  keywords: string[];
  mediaAttachment?: { type: 'image' | 'video'; url: string; caption: string };
}

interface Props {
  subjectName: string;
  avatarUrl: string;
  memories: StoredMemory[];
  onSynthesizeFallback: (
    query: string
  ) => Promise<{
    text: string;
    synthesizedAudioUrl: string;
    mode?: 'RECORDED' | 'NO_CRITERIA' | 'SYNTHETIC';
    dimension?: string;
  }>;
}

export const PlaybackStage: React.FC<Props> = ({
  subjectName,
  avatarUrl,
  memories,
  onSynthesizeFallback,
}) => {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [resp, setResp] = useState<{
    mode: 'RECORDED' | 'SYNTHETIC' | 'NO_CRITERIA';
    transcript: string;
    audioUrl: string;
    dimension?: string;
    media?: StoredMemory['mediaAttachment'];
  } | null>(null);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true);

    const stopWords = new Set([
      'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
      'about', 'with', 'from', 'that', 'this', 'there', 'their', 'they', 'your',
      'have', 'has', 'had', 'does', 'did', 'will', 'would', 'should', 'could',
      'tell', 'please', 'know', 'think', 'feel', 'say', 'said'
    ]);

    const tokens = query
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 3 && !stopWords.has(w));

    let best: StoredMemory | null = null;
    let topScore = 0;

    for (const m of memories) {
      const text = `${m.dimension} ${m.question} ${m.transcript} ${m.keywords.join(' ')}`.toLowerCase();
      const hits = tokens.filter((t) => text.includes(t)).length;
      const score = tokens.length ? hits / tokens.length : 0;
      if (hits > 0 && score > topScore) {
        topScore = score;
        best = m;
      }
    }

    if (best && topScore >= 0.65) {
      setResp({
        mode: 'RECORDED',
        transcript: best.transcript,
        audioUrl: best.audioUrl,
        dimension: best.dimension,
        media: best.mediaAttachment,
      });
    } else {
      try {
        const syn = await onSynthesizeFallback(query);
        if (syn.mode === 'RECORDED' && syn.text) {
          setResp({
            mode: 'RECORDED',
            transcript: syn.text,
            audioUrl: syn.synthesizedAudioUrl,
            dimension: syn.dimension,
          });
        } else if (syn.mode === 'SYNTHETIC' && syn.text) {
          setResp({
            mode: 'SYNTHETIC',
            transcript: syn.text,
            audioUrl: syn.synthesizedAudioUrl,
          });
        } else {
          setResp({
            mode: 'NO_CRITERIA',
            transcript: syn.text || 'There is no criteria on file on this matter.',
            audioUrl: syn.synthesizedAudioUrl,
          });
        }
      } catch {
        const fallbackText = 'There is no criteria on file on this matter.';
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(new SpeechSynthesisUtterance(fallbackText));
        }
        setResp({
          mode: 'NO_CRITERIA',
          transcript: fallbackText,
          audioUrl: '',
        });
      }
    }

    setBusy(false);
    setQuery('');
  };

  return (
    <div className="max-w-2xl mx-auto p-6 bg-slate-900 text-slate-100 rounded-2xl border border-slate-800 space-y-6">
      <div className="flex items-center gap-4">
        <img
          src={avatarUrl}
          alt={subjectName}
          className="w-16 h-16 rounded-full object-cover border-2 border-indigo-500"
        />
        <div>
          <h2 className="text-xl font-semibold">{subjectName}</h2>
          <p className="text-xs text-slate-400">Interactive Persona & Legacy Archive</p>
        </div>
      </div>

      {resp && (
        <div
          className={`p-4 rounded-xl border space-y-3 ${
            resp.mode === 'NO_CRITERIA'
              ? 'bg-amber-950/30 border-amber-500/40'
              : 'bg-slate-800/80 border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${
                resp.mode === 'RECORDED'
                  ? 'bg-emerald-500/10 text-emerald-400'
                  : resp.mode === 'SYNTHETIC'
                  ? 'bg-indigo-500/15 text-indigo-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {resp.mode === 'RECORDED' ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" /> Original Recording
                  {resp.dimension ? ` • ${resp.dimension}` : ''}
                </>
              ) : resp.mode === 'SYNTHETIC' ? (
                <>
                  <Sparkles className="w-3.5 h-3.5" /> Conversational Persona • Simulated Voice
                </>
              ) : (
                <>
                  <AlertCircle className="w-3.5 h-3.5" /> No Criteria on File • Simulated Voice
                </>
              )}
            </span>
            <Volume2 className="w-4 h-4 text-slate-400" />
          </div>

          <p className="text-slate-200 italic">"{resp.transcript}"</p>

          {resp.media && (
            <div className="rounded-lg overflow-hidden border border-slate-700 bg-slate-950">
              <img
                src={resp.media.url}
                alt={resp.media.caption}
                className="w-full max-h-60 object-cover"
              />
              <div className="p-2 text-xs text-slate-400 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5" />
                {resp.media.caption}
              </div>
            </div>
          )}

          {resp.audioUrl && (
            <audio src={resp.audioUrl} controls autoPlay className="w-full h-9" />
          )}
        </div>
      )}

      <form onSubmit={handleAsk} className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Ask ${subjectName} a question...`}
          className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-3 bg-indigo-600 hover:bg-indigo-500 rounded-xl font-medium text-sm flex items-center gap-2 disabled:opacity-50"
        >
          <Send className="w-4 h-4" /> Ask
        </button>
      </form>
    </div>
  );
};
