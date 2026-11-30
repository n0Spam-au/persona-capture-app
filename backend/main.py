import os
import re
import json
import subprocess
import tempfile
import urllib.request
from datetime import datetime
from typing import List
from fastapi import FastAPI, UploadFile, File, Form, Request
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


def decode_to_16k_mono(filepath: str) -> np.ndarray:
    fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", filepath, "-ar", "16000", "-ac", "1", tmp_wav],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        y, _ = librosa.load(tmp_wav, sr=16000)
        return y
    finally:
        if os.path.exists(tmp_wav):
            os.remove(tmp_wav)


def analyse_audio(filepath: str):
    y = decode_to_16k_mono(filepath)
    sr = 16000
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


def ensure_metadata_for_recordings(subject_dir: str, display_name: str) -> list[dict]:
    os.makedirs(subject_dir, exist_ok=True)
    entries = []
    audio_files = sorted(
        [
            f for f in os.listdir(subject_dir)
            if f.lower().endswith((".webm", ".wav", ".mp3", ".m4a", ".ogg"))
            and "_nocriteria_" not in f
            and "_synth_" not in f
        ],
        reverse=True,
    )
    for audio_file in audio_files:
        base, _ = os.path.splitext(audio_file)
        if base.endswith("_recording"):
            meta_name = base[:-len("_recording")] + "_metadata.json"
        else:
            meta_name = base + "_metadata.json"
        meta_path = os.path.join(subject_dir, meta_name)

        if os.path.exists(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as mf:
                    entries.append(json.load(mf))
                continue
            except Exception:
                pass

        audio_path = os.path.join(subject_dir, audio_file)
        try:
            y_16k = decode_to_16k_mono(audio_path)
            segments, _ = whisper_model.transcribe(y_16k, beam_size=5)
            transcript = " ".join(seg.text.strip() for seg in segments).strip() or "[No speech detected]"
        except Exception as e:
            print(f"Backfill transcription failed for {audio_file}: {e}")
            transcript = f"Recorded audio: {audio_file}"

        parts = base.replace("_recording", "").split("_", 2)
        dim_guess = parts.replace("_", " ") if len(parts) >= 3 else "General"

        meta = {
            "subjectName": display_name,
            "dimension": dim_guess,
            "promptQuestion": "",
            "recordedAt": datetime.now().isoformat(),
            "transcript": transcript,
            "whisperTranscript": transcript,
            "notes": "",
            "audioFile": audio_file,
            "mediaFiles": [],
        }
        with open(meta_path, "w", encoding="utf-8") as jf:
            json.dump(meta, jf, indent=2, ensure_ascii=False)
        entries.append(meta)

    return entries


def load_or_create_voice_profile(subject_dir: str) -> dict | None:
    profile_path = os.path.join(subject_dir, "voice_profile.json")
    if os.path.exists(profile_path):
        with open(profile_path, "r", encoding="utf-8") as f:
            return json.load(f)

    entries = ensure_metadata_for_recordings(subject_dir, os.path.basename(subject_dir).replace("_", " "))
    if not entries:
        return None

    first_entry = next(iter(entries))
    audio_file = first_entry.get("audioFile", "")
    latest_audio = os.path.join(subject_dir, audio_file)
    if not os.path.exists(latest_audio):
        return None

    transcript = first_entry.get("transcript", "Sample speech for voice matching.")
    profile = build_voice_profile(latest_audio, transcript, audio_file)
    with open(profile_path, "w", encoding="utf-8") as pf:
        json.dump(profile, pf, indent=2)
    return profile


class SynthesisRequest(BaseModel):
    listenerQuestion: str
    subjectName: str
    voiceCloneId: str
    avatarImageUrl: str
    systemInstruction: str


@app.get("/api/persona/subjects")
async def list_subjects():
    if not os.path.isdir(STORAGE_ROOT):
        return {"subjects": []}
    names = sorted([
        d.replace("_", " ")
        for d in os.listdir(STORAGE_ROOT)
        if os.path.isdir(os.path.join(STORAGE_ROOT, d))
    ])
    return {"subjects": names}


@app.get("/api/persona/entries/{subject_name}")
async def get_subject_entries(subject_name: str, request: Request):
    safe_subject = sanitize_name(subject_name)
    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    if not os.path.isdir(subject_dir):
        return {"entries": []}
    entries = ensure_metadata_for_recordings(subject_dir, subject_name)
    base_url = str(request.base_url).rstrip("/")
    video_exts = (".mp4", ".mov", ".webm", ".mkv", ".avi")
    for item in entries:
        af = item.get("audioFile", "")
        item["audioUrl"] = f"{base_url}/api/persona/audio/{safe_subject}/{af}" if af else ""
        attachments = []
        for mf in item.get("mediaFiles", []):
            mtype = "video" if mf.lower().endswith(video_exts) else "image"
            attachments.append({
                "type": mtype,
                "url": f"{base_url}/api/persona/audio/{safe_subject}/{mf}",
                "caption": mf.split("_media_", 1)[-1] if "_media_" in mf else mf,
            })
        item["mediaAttachments"] = attachments
    return {"entries": entries}


@app.post("/api/persona/avatar/{subject_name}")
async def upload_subject_avatar(subject_name: str, avatar: UploadFile = File(...), request: Request = None):
    safe_subject = sanitize_name(subject_name)
    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    os.makedirs(subject_dir, exist_ok=True)
    avatar_path = os.path.join(subject_dir, "avatar.png")
    with open(avatar_path, "wb") as f:
        f.write(await avatar.read())
    base_url = str(request.base_url).rstrip("/") if request else ""
    return {"avatarUrl": f"{base_url}/api/persona/audio/{safe_subject}/avatar.png?t={int(datetime.now().timestamp())}"}


@app.get("/api/persona/avatar/{subject_name}")
async def get_subject_avatar(subject_name: str, request: Request):
    safe_subject = sanitize_name(subject_name)
    avatar_path = os.path.join(STORAGE_ROOT, safe_subject, "avatar.png")
    if not os.path.exists(avatar_path):
        return {"avatarUrl": None}
    base_url = str(request.base_url).rstrip("/")
    mtime = int(os.path.getmtime(avatar_path))
    return {"avatarUrl": f"{base_url}/api/persona/audio/{safe_subject}/avatar.png?t={mtime}"}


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

    y_16k = decode_to_16k_mono(audio_path)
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
    ext = os.path.splitext(safe_file)[1].lower()
    mime_map = {
        ".webm": "audio/webm",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
    }
    media_type = mime_map.get(ext, "application/octet-stream")
    return FileResponse(file_path, media_type=media_type)


@app.post("/api/persona/synthesize-persona")
async def synthesize_persona(req: SynthesisRequest, request: Request):
    safe_subject = sanitize_name(req.subjectName)
    subject_dir = os.path.join(STORAGE_ROOT, safe_subject)
    os.makedirs(subject_dir, exist_ok=True)
    base_url = str(request.base_url).rstrip("/")

    stop_words = {
        "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
        "about", "with", "from", "into", "during", "including", "until", "against",
        "among", "throughout", "despite", "towards", "upon", "concerning", "that",
        "this", "these", "those", "there", "their", "they", "them", "your", "yours",
        "have", "has", "had", "does", "did", "will", "would", "shall", "should",
        "can", "could", "may", "might", "must", "ought", "being", "been", "were",
        "tell", "please", "know", "think", "feel", "say", "said"
    }
    tokens = [
        w for w in re.split(r"\W+", req.listenerQuestion.lower())
        if len(w) > 3 and w not in stop_words
    ]

    all_meta = ensure_metadata_for_recordings(subject_dir, req.subjectName)
    scored_memories = []
    for meta in all_meta:
        searchable = " ".join([
            meta.get("dimension", ""),
            meta.get("promptQuestion", ""),
            meta.get("transcript", ""),
            meta.get("notes", ""),
        ]).lower()
        if tokens:
            hits = sum(1 for t in tokens if t in searchable)
            score = hits / len(tokens)
            if hits > 0:
                scored_memories.append((score, meta))

    scored_memories.sort(key=lambda pair: pair[0], reverse=True)

    profile = load_or_create_voice_profile(subject_dir)
    voice_name = profile["agent_name"] if profile else "en-US-GuyNeural"
    pitch_str = profile["pitch_shift"] if profile else "+0Hz"
    rate_str = profile["rate_shift"] if profile else "+0%"

    if scored_memories:
        top_score, top_meta = next(iter(scored_memories))

        # 1. High-confidence match -> play original recording directly
        if top_score >= 0.65:
            audio_file = top_meta.get("audioFile", "")
            audio_url = f"{base_url}/api/persona/audio/{safe_subject}/{audio_file}" if audio_file else ""
            return {
                "mode": "RECORDED",
                "dimension": top_meta.get("dimension", ""),
                "text": top_meta.get("transcript", ""),
                "synthesizedAudioUrl": audio_url,
                "voiceProfile": profile,
            }

        # 2. Related recorded memories -> generate a rich first-person conversational answer via Ollama
        if top_score >= 0.25:
            relevant_context = "\n".join([
                f"- [{m.get('dimension', 'Memory')}]: {m.get('transcript', '')}"
                for _, m in scored_memories[:4]
            ])
            prompt = (
                f"You are {req.subjectName}. Answer the listener's question warmly in the first person, "
                f"using ONLY the facts, stories, and tone from your recorded memories below. "
                f"Keep the answer natural, conversational, and concise (2 to 4 sentences). "
                f"Do not invent facts not present in the memories.\n\n"
                f"Recorded Memories:\n{relevant_context}\n\n"
                f"Listener Question: {req.listenerQuestion}\n"
                f"{req.subjectName}:"
            )

            llm_reply = ""
            try:
                ollama_url = os.environ.get("OLLAMA_URL", "http://127.0.0")
                ollama_model = os.environ.get("OLLAMA_MODEL", "llama3.2:3b")
                payload = json.dumps({
                    "model": ollama_model,
                    "prompt": prompt,
                    "stream": False,
                }).encode("utf-8")
                http_req = urllib.request.Request(
                    ollama_url,
                    data=payload,
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(http_req, timeout=45) as resp:
                    llm_data = json.loads(resp.read().decode("utf-8"))
                    llm_reply = llm_data.get("response", "").strip()
            except Exception as e:
                print("Ollama synthesis fallback:", e)

            if not llm_reply:
                snippets = [m.get("transcript", "").strip() for _, m in scored_memories[:2] if m.get("transcript")]
                llm_reply = f"Reflecting on what I have shared about that: {' '.join(snippets)}"

            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            tts_filename = f"{timestamp}_synth_{voice_name}.mp3"
            tts_path = os.path.join(subject_dir, tts_filename)

            synthesized_url = ""
            try:
                communicate = edge_tts.Communicate(
                    llm_reply,
                    voice_name,
                    pitch=pitch_str,
                    rate=rate_str,
                )
                await communicate.save(tts_path)
                synthesized_url = f"{base_url}/api/persona/audio/{safe_subject}/{tts_filename}"
            except Exception as e:
                print("Edge TTS synthesis fallback:", e)

            return {
                "mode": "SYNTHETIC",
                "text": llm_reply,
                "synthesizedAudioUrl": synthesized_url,
                "voiceProfile": profile,
            }

    # 3. No matching memories -> strict 'no criteria on file' reply
    response_text = "There is no criteria on file on this matter."
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    tts_filename = f"{timestamp}_nocriteria_{voice_name}.mp3"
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
        synthesized_url = f"{base_url}/api/persona/audio/{safe_subject}/{tts_filename}"
    except Exception as e:
        print("Edge TTS synthesis fallback:", e)

    return {
        "mode": "NO_CRITERIA",
        "text": response_text,
        "synthesizedAudioUrl": synthesized_url,
        "voiceProfile": profile,
    }
