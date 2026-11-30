# 15D Persona Studio (`persona-capture-app`)

**Biographical Capture, Acoustic Voice Matching & Conversational Legacy Archive**

15D Persona Studio is a self-hosted web application designed to record, transcribe, and preserve personal stories across structured life dimensions. Alongside storing original audio, transcripts, and photo/video attachments locally, it analyzes each subject's vocal characteristics (pitch, expressiveness, and speaking rate) and maps them to the closest Microsoft Neural TTS voice so future synthesized responses imitate the subject's voice profile.

---

## Features

- **Browser Microphone Studio**: One-click audio recording (`MediaRecorder` API) with a live input level meter, manual note override, and photo/video attachments.
- **Structured Life Dimensions**: Guided prompts covering core beliefs, values, relationships, life events, adversity, legacy messages, and personal advice.
- **Local Whisper Transcription**: Automatically transcribes recorded `.webm` audio via `ffmpeg` + `faster-whisper` (`base.en`, INT8 quantized for Raspberry Pi 5 CPU performance).
- **Automatic Acoustic Voice Matching**:
  - Uses `librosa.yin` to measure fundamental frequency (F₀ median Hz & pitch variance) and active speaking rate (words per minute / words per second).
  - Selects the closest matching Microsoft Neural voice across global English accents (AU, US, UK, CA, IE, IN, NZ) and calculates exact pitch (`+Hz` / `-Hz`) and rate (`+%` / `-%`) offsets.
  - Persists a `voice_profile.json` per subject and displays the matched profile live in the Studio UI.
- **Interactive Playback & Neural Synthesis**:
  - Matches listener questions against recorded memories to play back original recordings and attached media.
  - Synthesizes new responses using `edge-tts` configured with the subject's matched Microsoft Neural voice, pitch shift, and speaking rate (with browser Web Speech API fallback).
- **Encrypted Archive Export**: Exports local IndexedDB (`Dexie`) entries and attachments into an encrypted `.persona` archive.

---

## Architecture & Directory Structure

```text
/mnt/mybook2/persona-capture-app/
├── backend/
│   └── main.py              # FastAPI server (Whisper transcription, librosa voice matching, edge-tts)
├── frontend/
│   ├── src/
│   │   ├── App.tsx          # Studio & Playback UI with live microphone & matched voice card
│   │   ├── components/
│   │   │   └── PlaybackStage.tsx
│   │   ├── hooks/
│   │   │   └── useAudioRecorder.ts
│   │   └── services/
│   │       ├── localVault.ts
│   │       └── synthesisPipeline.ts
│   └── package.json
├── memories/                # Permanent storage per subject (<Subject_Name>/)
│   └── <Subject_Name>/
│       ├── voice_profile.json
│       ├── <timestamp>_<dimension>_recording.webm
│       ├── <timestamp>_<dimension>_metadata.json
│       └── <timestamp>_synth_<voice>.mp3
├── requirements.txt
└── venv/                    # Python virtual environment
```

---

## Prerequisites

- **Hardware**: Raspberry Pi 5 (or any Linux/macOS/Windows host) with external storage mounted at `/mnt/mybook2`
- **System Packages**:
  - Python 3.11+
  - Node.js 20+ & `npm`
  - `ffmpeg` (`sudo apt-get install -y ffmpeg`)

---

## Installation & Setup

### 1. Backend Setup (FastAPI + Whisper + Librosa + Edge-TTS)

```bash
cd /mnt/mybook2/persona-capture-app
python3 -m venv venv
source venv/bin/activate
pip install fastapi uvicorn python-multipart faster-whisper librosa numpy soundfile edge-tts
```

Run the backend on port **5005** (avoiding conflicts with services on port 8000):

```bash
cd /mnt/mybook2/persona-capture-app/backend
uvicorn main:app --host 0.0.0.0 --port 5005
```

### 2. Frontend Setup (React + TypeScript + Vite)

```bash
cd /mnt/mybook2/persona-capture-app/frontend
npm install
npm run build
```

Serve the production build on port **5173**:

```bash
npm run preview -- --host 0.0.0.0 --port 5173
```

---

## Accessing Remotely (Browser Microphone Permissions)

Modern browsers block `navigator.mediaDevices.getUserMedia` (microphone access) over plain `http://` on non-localhost LAN IP addresses. When accessing the Raspberry Pi from another computer (e.g., Windows 11), forward both ports over SSH:

```bash
ssh -L 5173:localhost:5173 -L 5005:localhost:5005 pi@raspberrypi5.local
```

Then open **`http://localhost:5173/`** in your browser.

---

## Production Auto-Start (`systemd` on Raspberry Pi)

Two `systemd` unit files keep the backend and frontend running automatically on boot after `/mnt/mybook2` mounts:

- `/etc/systemd/system/persona-backend.service` — runs `uvicorn main:app --host 0.0.0.0 --port 5005`
- `/etc/systemd/system/persona-frontend.service` — runs `npm run preview -- --host 0.0.0.0 --port 5173`

### Useful Management Commands

```bash
# Check service status
sudo systemctl status persona-backend persona-frontend

# Restart after code updates
sudo systemctl restart persona-backend persona-frontend

# View live backend logs
journalctl -u persona-backend -f
```

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/persona/transcribe-and-embed` | Accepts `audio` (`.webm`), metadata, and optional `media` files; saves files to disk, transcribes via Whisper, updates `voice_profile.json`, and returns transcript + matched voice profile. |
| `GET` | `/api/persona/voice-profile/{subject_name}` | Returns the saved (or newly analyzed) Microsoft Neural voice profile (`agent_name`, `orig_hz`, `pitch_shift`, `wpm`, `rate_shift`) for a subject. |
| `POST` | `/api/persona/synthesize-persona` | Generates an `edge-tts` MP3 response using the subject's matched neural voice, pitch, and rate settings. |
| `GET` | `/api/persona/audio/{subject_name}/{filename}` | Streams generated `.mp3` audio files for playback in the UI. |
