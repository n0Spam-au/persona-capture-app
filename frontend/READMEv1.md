# 15D Persona Studio

## What is this app?
**15D Persona Studio** is an interactive web application designed to capture the true essence of a person's life, memories, and personality—going far beyond just mimicking a face or a voice.

Through a guided interview process across key life dimensions (Core Beliefs, Values & Principles, Relationships, Life Events, Adversity, Legacy Messages, and more), the app records a person's spoken stories, photos, and videos. Once recorded, loved ones or visitors can interact with an AI-powered persona that thinks, speaks, and responds in the first person using those authentic memories.

---

## How it works (for first-time users)

1. **Record Your Story (Studio Tab):**
   * Enter your name and select a life dimension from the sidebar.
   * Click **Record Voice** to answer the guided prompt using your microphone, or type manual notes/keywords.
   * Attach photos or videos to bring specific memories to life.
2. **Private On-Device Storage & Encrypted Export:**
   * All recordings, transcripts, and media attachments are saved privately inside your browser's local database (`localVault`).
   * Click **Export** at any time to download a password-protected, encrypted `.persona` archive file for safekeeping.
3. **Interactive Conversation & Voice Playback (Playback Tab):**
   * Switch to the **Playback** tab to ask the persona questions.
   * The app retrieves the most relevant memories and generates a first-person spoken response.
   * Customize the fallback browser speech using built-in **Voice Selection**, **Speed (Rate)**, and **Pitch** controls, and click **Test Voice** to preview changes instantly.

---

## What was built & updated today

* **Customizable Speech & Voice Controls (`synthesisPipeline.ts` & `App.tsx`):**
  * Added a **Voice Settings** bar in the Playback tab allowing users to choose from available browser voices, adjust speaking **Speed** (`0.5x` – `2.0x`), and fine-tune **Pitch** (`0.5` – `1.5`), complete with a **Test Voice** preview button.
  * Updated `generateSyntheticPersonaResponse` to accept `speechOptions` and safely clamp rate and pitch values within valid Web Speech API ranges.
  * Added `getAvailableVoices()` to reliably load browser speech voices across different devices and browsers.
* **Audio Transcription & Persona Synthesis Pipeline:**
  * Connected microphone recordings (`.webm`) to the backend transcription and embedding endpoint (`/transcribe-and-embed`).
  * Configured automatic browser text-to-speech fallback when a custom cloned voice audio URL is not returned.
* **Local Network Deployment & Build Verification:**
  * Verified production TypeScript compilation (`npm run build`) and configured Vite (`--host`) for seamless access across local network devices (such as Raspberry Pi).

---

## Running the App Locally

### 1. Start the Frontend
```bash
cd persona-capture-app/frontend
npm install
npm run dev -- --host
```
Open the printed **Local** or **Network** URL (e.g., `http://localhost:5173/`) in your browser.

### 2. Optional Backend Configuration
By default, the frontend connects to `http://localhost:8000/api/persona` for audio transcription and AI synthesis. To point to a custom server, create a `.env` file in `frontend/`:
```env
VITE_AI_PROXY_URL=http://localhost:8000/api/persona
```







# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
