import os
import re
import json
from datetime import datetime
from typing import List
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel
from faster_whisper import WhisperModel
import librosa
import numpy as np
import edge_tts

os.environ["NUMBA_CACHE_DIR"] = "/mnt/mybook2/persona-capture-app/numba_cache"
os.makedirs(os.environ["NUMBA_CACHE_DIR"], exist_ok=True)

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

STORAGE_ROOT = "/mnt/mybook2/persona-capture-app/memories"
os.makedirs(STORAGE_ROOT, exist_ok=True)
whisper_model = WhisperModel("base.en", device="cpu", compute_type="int8")

MS_VOICES = [
    {"name": "en-AU-NatashaNeural", "label": "Natasha (AU Female)", "base_hz": 210, "tone": "Warm & Clear", "dynamic": True},
    {"name": "en-AU-WilliamNeural", "label": "William (AU Male)", "base_hz": 120, "tone": "Natural & Calm", "dynamic": False},
    {"name": "en-US-AriaNeural", "label": "Aria (US Female)", "base_hz": 215, "tone": "Expressive & Bright", "dynamic": True},
    {"name": "en-US-JennyNeural", "label": "Jenny (US Female)", "base_hz": 195, "tone": "Friendly & Conversational", "dynamic": True},
    {"name": "en-US-GuyNeural", "label": "Guy (US Male)", "base_hz": 125, "tone": "Newscast / Neutral", "dynamic": False},
    {"name": "en-US-ChristopherNeural", "label": "Christopher (US Male)", "base_hz": 105, "tone": "Deep & Authoritative", "dynamic": False},
    {"name": "en-GB-SoniaNeural", "label": "Sonia (UK Female)", "base_hz": 200, "tone": "Polite & Crisp", "dynamic": False},
    {"name": "en-GB-LibbyNeural", "label": "Libby (UK Female)", "base_hz": 225, "tone": "Upbeat & Lively", "dynamic": True},
    {"name": "en-GB-RyanNeural", "label": "Ryan (UK Male)", "base_hz": 115, "tone": "Deep & Steady", "dynamic": False},
    {"name": "en-CA-ClaraNeural", "label": "Clara (CA Female)", "base_hz": 205, "tone": "Soft & Natural", "dynamic": False},
    {"name": "en-CA-LiamNeural", "label": "Liam (CA Male)", "base_hz": 130, "tone": "Clear & Energetic", "dynamic": True},
    {"name": "en-IE-EmilyNeural", "label": "Emily (IE Female)", "base_hz": 212, "tone": "Warm & Melodic", "dynamic": True},
    {"name": "en-IE-ConnorNeural", "label": "Connor (IE Male)", "base_hz": 118, "tone": "Steady & Warm", "dynamic": False},
    {"name": "en-IN-NeerjaNeural", "label": "Neerja (IN Female)", "base_hz": 218, "tone": "Expressive & Clear", "dynamic": True},
    {"name": "en-IN-PrabhatNeural", "label": "Prabhat (IN Male)", "base_hz": 128, "tone": "Calm & Articulate", "dynamic": False},
    {"name": "en-NZ-MollyNeural", "label": "Molly (NZ Female)", "base_hz": 208, "tone": "Bright & Friendly", "dynamic": True},
    {"name": "en-NZ-MitchellNeural", "label": "Mitchell (NZ Male)", "base_hz": 112, "tone": "Relaxed & Deep", "dynamic": False},
]


def sanitize_name(name: str, fallback: str = "Unnamed_Subject") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name.strip()).strip("_")
    return cleaned or fallback


def analyse_audio(filepath: str):
    import subprocess, tempfile
    tmp_wav = None
    load_path = filepath
    if not filepath.lower().endswith(".wav"):
        fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", filepath, "-ar", "16000", "-ac", "1", tmp_wav],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
            )
            load_path = tmp_wav
        except Exception:
            import av
            import soundfile as sf
            container = av.open(filepath)
            resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
            frames = []
            for frame in container.decode(audio=0):
                for rf in resampler.resample(frame):
                    frames.append(rf.to_ndarray().flatten())
            audio_np = np.concatenate(frames).astype(np.float32) / 32768.0
            sf.write(tmp_wav, audio_np, 16000)
            load_path = tmp_wav
    try:
        y, sr = librosa.load(load_path, sr=16000)
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            os.remove(tmp_wav)
    y_trimmed, _ = librosa.effects.trim(y, top_db=25)
    active_duration = max(len(y_trimmed) / sr, 0.5)

    f0 = librosa.yin(y_trimmed, fmin=65, fmax=400, sr=sr)
    voiced_f0 = f0[(f0 > 65) & (f0 < 400)]

    if len(voiced_f0) > 0:
        median_hz = float(np.median(voiced_f0))
        std_hz = float(np.std(voiced_f0))
    else:
        median_hz, std_hz = 150.0, 20.0

    return round(median_hz, 1), round(std_hz, 1), round(active_duration, 2)


def select_best_voice(orig_hz: float, std_hz: float):
    is_expressive = std_hz > 25.0
    return min(
        MS_VOICES,
        key=lambda v: abs(v["base_hz"] - orig_hz) - (10 if v["dynamic"] == is_expressive else 0),
    )


def build_voice_profile(audio_path: str, transcript: str, source_filename: str) -> dict:
    orig_hz, std_hz, active_sec = analyse_audio(audio_path)
    word_count = max(len(transcript.split()), 1)
    user_wps = round(word_count / active_sec, 2)
    user_wpm = int(round(user_wps * 60))
    raw_rate_pct = int(round(((user_wps - 2.5) / 2.5) * 100))
    clamped_rate_pct = max(-35, min(35, raw_rate_pct))
    rate_shift = f"{clamped_rate_pct:+d}%"

    best_voice = select_best_voice(orig_hz, std_hz)
    hz_diff = int(round(orig_hz - best_voice["base_hz"]))
    pitch_shift = f"{hz_diff:+d}Hz"

    return {
        "agent_name": best_voice["name"],
        "agent_label": best_voice["label"],
        "tone": best_voice["tone"],
        "base_hz": best_voice["base_hz"],
        "orig_hz": orig_hz,
        "std_hz": std_hz,
        "pitch_shift": pitch_shift,
        "wpm": user_wpm,
        "wps": user_wps,
        "rate_shift": rate_shift,
        "source_audio": source_filename,
        "updated_at": datetime.now().isoformat(),
    }


def load_or_create_voice_profile(subject_dir: str) -> dict | None:
    profile_path = os.path.join(subject_dir, "voice_profile.json")
    if os.path.exists(profile_path):
        with open(profile_path, "r", encoding="utf-8") as f:
            return json.load(f)

    recordings = sorted(
        [f for f in os.listdir(subject_dir) if f.endswith("_recording.webm")],
        reverse=True,
    )
    if not recordings:
        return None

    first_rec = next(iter(recordings))
    latest_audio = os.path.join(subject_dir, first_rec)
    transcript = "Sample speech for voice matching."
    meta_candidate = latest_audio.replace("_recording.webm", "_metadata.json")
    if os.path.exists(meta_candidate):
        with open(meta_candidate, "r", encoding="utf-8") as mf:
            transcript = json.load(mf).get("transcript", transcript)

    profile = build_voice_profile(latest_audio, transcript, first_rec)
    with open(profile_path, "w", encoding="utf-8") as pf:
        json.dump(profile, pf, indent=2)
    return profile


class SynthesisRequest(BaseModel):
    listenerQuestion: str
    subjectName: str
    voiceCloneId: str
    avatarImageUrl: str
    systemInstruction: str


@app.get("/api/persona/voice-profile/{subject_name}")
async def get_voice_profile(subject_name: str):
    safe_subject = sanitize_name(subject_name)
    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    if not os.path.isdir(subject_dir):
        return {"voiceProfile": None}
    return {"voiceProfile": load_or_create_voice_profile(subject_dir)}


@app.post("/api/persona/transcribe-and-embed")
async def transcribe_and_embed(
    audio: UploadFile = File(...),
    subjectName: str = Form("Unnamed Subject"),
    dimension: str = Form("General"),
    promptQuestion: str = Form(""),
    notes: str = Form(""),
    media: List[UploadFile] = File(default=[]),
):
    safe_subject = sanitize_name(subjectName)
    safe_dim = sanitize_name(dimension, "Memory")
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    os.makedirs(subject_dir, exist_ok=True)

    _, ext = os.path.splitext(audio.filename or "recording.webm")
    audio_ext = ext or ".webm"
    audio_filename = f"{timestamp}_{safe_dim}_recording{audio_ext}"
    audio_path = os.path.join(subject_dir, audio_filename)

    with open(audio_path, "wb") as f:
        f.write(await audio.read())

    saved_media_files = []
    for idx, item in enumerate(media, start=1):
        if not item.filename:
            continue
        safe_media_name = sanitize_name(item.filename, f"attachment_{idx}")
        media_filename = f"{timestamp}_{safe_dim}_media_{idx}_{safe_media_name}"
        media_path = os.path.join(subject_dir, media_filename)
        with open(media_path, "wb") as mf:
            mf.write(await item.read())
        saved_media_files.append(media_filename)

    import subprocess, tempfile
    fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", audio_path, "-ar", "16000", "-ac", "1", tmp_wav],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        y_16k, _ = librosa.load(tmp_wav, sr=16000)
    finally:
        if os.path.exists(tmp_wav):
            os.remove(tmp_wav)

    segments, _ = whisper_model.transcribe(y_16k, beam_size=5)
    whisper_transcript = " ".join(seg.text.strip() for seg in segments).strip()
    final_transcript = notes.strip() or whisper_transcript or "[No speech detected]"

    voice_profile = build_voice_profile(
        audio_path,
        whisper_transcript or final_transcript,
        audio_filename,
    )
    profile_path = os.path.join(subject_dir, "voice_profile.json")
    with open(profile_path, "w", encoding="utf-8") as pf:
        json.dump(voice_profile, pf, indent=2)

    meta_filename = f"{timestamp}_{safe_dim}_metadata.json"
    meta_path = os.path.join(subject_dir, meta_filename)
    metadata = {
        "subjectName": subjectName,
        "dimension": dimension,
        "promptQuestion": promptQuestion,
        "recordedAt": datetime.now().isoformat(),
        "transcript": final_transcript,
        "whisperTranscript": whisper_transcript,
        "notes": notes,
        "audioFile": audio_filename,
        "mediaFiles": saved_media_files,
        "voiceProfile": voice_profile,
    }
    with open(meta_path, "w", encoding="utf-8") as jf:
        json.dump(metadata, jf, indent=2, ensure_ascii=False)

    return {
        "transcript": whisper_transcript or "[No speech detected]",
        "embedding": [],
        "savedDirectory": subject_dir,
        "voiceProfile": voice_profile,
    }


@app.get("/api/persona/audio/{subject_name}/{filename}")
async def serve_synthesized_audio(subject_name: str, filename: str):
    safe_subject = sanitize_name(subject_name)
    safe_file = os.path.basename(filename)
    file_path = os.path.join(STORAGE_ROOT, safe_subject, safe_file)
    return FileResponse(file_path, media_type="audio/mpeg")


@app.post("/api/persona/synthesize-persona")
async def synthesize_persona(req: SynthesisRequest):
    safe_subject = sanitize_name(req.subjectName)
    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    os.makedirs(subject_dir, exist_ok=True)

    response_text = (
        f"As {req.subjectName}, reflecting on what I have shared: "
        f"I don't have a direct recording for '{req.listenerQuestion}', "
        f"so this is a synthesized summary based on my recorded values."
    )

    profile = load_or_create_voice_profile(subject_dir)
    voice_name = profile["agent_name"] if profile else "en-US-GuyNeural"
    pitch_str = profile["pitch_shift"] if profile else "+0Hz"
    rate_str = profile["rate_shift"] if profile else "+0%"

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    tts_filename = f"{timestamp}_synth_{voice_name}.mp3"
    tts_path = os.path.join(subject_dir, tts_filename)

    synthesized_url = ""
    try:
        communicate = edge_tts.Communicate(
            response_text,
            voice_name,
            pitch=pitch_str,
            rate=rate_str,
        )
        await communicate.save(tts_path)
        synthesized_url = f"http://localhost:5005/api/persona/audio/{safe_subject}/{tts_filename}"
    except Exception as e:
        print("Edge TTS synthesis fallback:", e)

    return {
        "text": response_text,
        "synthesizedAudioUrl": synthesized_url,
        "voiceProfile": profile,
    }
