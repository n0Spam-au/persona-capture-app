import type { PersonaEntryRecord } from './localVault';

const API_BASE_URL = import.meta.env.VITE_AI_PROXY_URL || 'http://localhost:8000/api/persona';

export async function processRecordingAudio(
  audioBlob: Blob
): Promise<{ transcript: string; embedding: number[] }> {
  const formData = new FormData();
  formData.append('audio', audioBlob, 'recording.webm');
  const res = await fetch(`${API_BASE_URL}/transcribe-and-embed`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) throw new Error('Transcription failed');
  return res.json();
}

export async function generateSyntheticPersonaResponse(params: {
  listenerQuestion: string;
  subjectName: string;
  voiceCloneId: string;
  avatarImageUrl: string;
  personaContext: Pick<PersonaEntryRecord, 'dimension' | 'transcript'>[];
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
    window.speechSynthesis.speak(utterance);
  }

  return data;
}
