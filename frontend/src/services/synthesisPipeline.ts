import type { PersonaEntryRecord, StoredMedia } from './localVault';

const API_BASE_URL = `${window.location.protocol}//${window.location.hostname}:5005/api/persona`;

export interface SpeechOptions {
  /** Exact name or voiceURI of the desired SpeechSynthesisVoice */
  voiceName?: string;
  /** Speaking speed: 0.1 to 10 (default: 1.0) */
  rate?: number;
  /** Voice pitch: 0 to 2 (default: 1.0) */
  pitch?: number;
}

export function getAvailableVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      resolve([]);
      return;
    }

    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      resolve(voices);
      return;
    }

    window.speechSynthesis.onvoiceschanged = () => {
      resolve(window.speechSynthesis.getVoices());
    };
  });
}

export async function processRecordingAudio(
  audioBlob: Blob,
  meta?: {
    subjectName: string;
    dimension: string;
    promptQuestion: string;
    notes: string;
    media: StoredMedia[];
  }
): Promise<{ transcript: string; embedding: number[]; savedDirectory?: string }> {
  const formData = new FormData();
  formData.append('audio', audioBlob, 'recording.webm');

  if (meta) {
    formData.append('subjectName', meta.subjectName);
    formData.append('dimension', meta.dimension);
    formData.append('promptQuestion', meta.promptQuestion);
    formData.append('notes', meta.notes);
    for (const item of meta.media) {
      formData.append('media', item.blob, item.caption || `${item.id}`);
    }
  }

  const res = await fetch(`${API_BASE_URL}/transcribe-and-embed`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Upload failed (${res.status}): ${detail || res.statusText}`);
  }
  return res.json();
}

export async function generateSyntheticPersonaResponse(params: {
  listenerQuestion: string;
  subjectName: string;
  voiceCloneId: string;
  avatarImageUrl: string;
  personaContext: Pick<PersonaEntryRecord, 'dimension' | 'transcript'>[];
  speechOptions?: SpeechOptions;
}): Promise<{ text: string; synthesizedAudioUrl: string }> {
  const ctx = params.personaContext
    .map((e) => `[${e.dimension}]: ${e.transcript}`)
    .join('\n');

  const res = await fetch(`${API_BASE_URL}/synthesize-persona`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      systemInstruction: `You are ${params.subjectName}. Answer in first person strictly from:\n${ctx}`,
    }),
  });

  if (!res.ok) throw new Error('Synthesis failed');

  const data: { text: string; synthesizedAudioUrl: string } = await res.json();

  if (!data.synthesizedAudioUrl && data.text && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(data.text);

    const { voiceName, rate = 1.0, pitch = 1.0 } = params.speechOptions || {};

    utterance.rate = Math.min(Math.max(rate, 0.1), 10);
    utterance.pitch = Math.min(Math.max(pitch, 0), 2);

    if (voiceName) {
      const voices = window.speechSynthesis.getVoices();
      const matchedVoice = voices.find(
        (v) => v.name === voiceName || v.voiceURI === voiceName
      );
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }
    }

    window.speechSynthesis.speak(utterance);
  }

  return data;
}
