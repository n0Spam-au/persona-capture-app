import { useState, useRef, useCallback } from 'react';

export interface RecordingResult { blob: Blob; url: string; durationSec: number; }

export function useAudioRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startTimeRef = useRef<number>(0);
  const animRef = useRef<number | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const startRecording = useCallback(async () => {
    try {
      setError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 48000, channelCount: 1, echoCancellation: true, noiseSuppression: false }
      });
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      ctxRef.current = audioCtx;
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (mediaRecorderRef.current?.state === 'paused') {
          setAudioLevel(0);
        } else {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((a, b) => a + b, 0) / data.length;
          setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        }
        animRef.current = requestAnimationFrame(tick);
      };
      tick();
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4';
      const rec = new MediaRecorder(stream, { mimeType: mime });
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mediaRecorderRef.current = rec;
      startTimeRef.current = Date.now();
      rec.start(250);
      setIsPaused(false);
      setIsRecording(true);
    } catch { setError('Microphone access denied or requires HTTPS.'); }
  }, []);

  const pauseRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === 'recording') {
      rec.pause();
      setIsPaused(true);
    }
  }, []);

  const resumeRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === 'paused') {
      rec.resume();
      setIsPaused(false);
    }
  }, []);

  const stopRecording = useCallback((): Promise<RecordingResult | null> => {
    return new Promise((resolve) => {
      const rec = mediaRecorderRef.current;
      if (!rec || rec.state === 'inactive') return resolve(null);
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType });
        rec.stream.getTracks().forEach((t) => t.stop());
        if (animRef.current) cancelAnimationFrame(animRef.current);
        ctxRef.current?.close();
        setIsRecording(false);
        setIsPaused(false);
        setAudioLevel(0);
        resolve({ blob, url: URL.createObjectURL(blob), durationSec: Math.round((Date.now() - startTimeRef.current) / 1000) });
      };
      rec.stop();
    });
  }, []);

  return { isRecording, isPaused, audioLevel, error, startRecording, pauseRecording, resumeRecording, stopRecording };
}
