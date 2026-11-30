import Dexie, { type Table } from 'dexie';

export interface StoredMedia { id: string; type: 'image' | 'diagram' | 'video'; mimeType: string; blob: Blob; caption: string; }
export interface PersonaEntryRecord { id: string; dimension: string; promptQuestion: string; transcript: string; audioBlob: Blob; embedding?: number[]; media: StoredMedia[]; recordedAt: string; }

class PersonaDatabase extends Dexie {
  entries!: Table<PersonaEntryRecord, string>;
  constructor() {
    super('PersonaCaptureVault');
    this.version(1).stores({ entries: 'id, dimension, recordedAt' });
  }
}
export const db = new PersonaDatabase();

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const mat = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, mat, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onloadend = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(blob); });
}

export async function exportEncryptedPersona(passphrase: string): Promise<Blob> {
  const entries = await db.entries.toArray();
  const serialized = await Promise.all(entries.map(async (e) => ({
    ...e, audioBase64: await blobToBase64(e.audioBlob), audioBlob: undefined,
    media: await Promise.all(e.media.map(async (m) => ({ ...m, dataBase64: await blobToBase64(m.blob), blob: undefined })))
  })));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ version: 1, entries: serialized })));
  return new Blob([salt, iv, enc], { type: 'application/octet-stream' });
}
