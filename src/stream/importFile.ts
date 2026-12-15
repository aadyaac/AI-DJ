// Reads song lists without a streaming account:
//   - a playlist exported from Apple's Music app (File > Library > Export
//     Playlist): "Text file" (tab-separated, usually UTF-16) or "XML"
//   - an .m3u / .m3u8 playlist
//   - pasted lines like "Artist - Title" (or "Title by Artist")

import type { StreamTrack } from './types';

let counter = 0;
const makeId = () => `file-${Date.now().toString(36)}-${(counter++).toString(36)}`;

function track(title: string, artist: string, extra: Partial<StreamTrack> = {}): StreamTrack | null {
  const t = title.trim();
  if (!t) return null;
  return { id: makeId(), title: t, artist: artist.trim(), source: 'file', ...extra };
}

// Bytes of a text file to a string: handles UTF-16 (what the Music app writes) and UTF-8.
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // UTF-16 without a byte-order mark: every other byte is zero.
  if (bytes.length > 3 && bytes[1] === 0 && bytes[3] === 0) return new TextDecoder('utf-16le').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
}

// The Music app's tab-separated export: a header row (Name, Artist, …, Time, …).
function parseTabbed(text: string): StreamTrack[] {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  const head = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const name = col('name', 'title', 'nom', 'titel', 'nombre');
  const artist = col('artist', 'artiste', 'künstler', 'artista');
  const album = col('album');
  const time = col('time', 'durée', 'dauer', 'duración', 'duration');
  if (name < 0) return [];
  const out: StreamTrack[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    const seconds = time >= 0 ? Number(cells[time]) : NaN;
    const t = track(cells[name] ?? '', artist >= 0 ? (cells[artist] ?? '') : '', {
      album: album >= 0 ? cells[album] || undefined : undefined,
      durationMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined,
    });
    if (t) out.push(t);
  }
  return out;
}

// The Music app's XML export (an Apple property list): tracks in a <dict>,
// the playlist's order in its "Playlist Items".
function parsePlist(text: string): StreamTrack[] {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const read = (dict: Element): Record<string, string> => {
    const out: Record<string, string> = {};
    const kids = Array.from(dict.children);
    for (let i = 0; i < kids.length - 1; i++) {
      if (kids[i].tagName === 'key') out[kids[i].textContent ?? ''] = kids[i + 1].textContent ?? '';
    }
    return out;
  };
  const root = doc.querySelector('plist > dict');
  if (!root) return [];
  const kids = Array.from(root.children);
  const after = (key: string) => {
    const i = kids.findIndex((k) => k.tagName === 'key' && k.textContent === key);
    return i >= 0 ? kids[i + 1] : null;
  };
  const tracksDict = after('Tracks');
  const byId = new Map<string, Record<string, string>>();
  if (tracksDict) {
    const t = Array.from(tracksDict.children);
    for (let i = 0; i < t.length - 1; i++) if (t[i].tagName === 'key') byId.set(t[i].textContent ?? '', read(t[i + 1]));
  }
  // Playlist order if there is one, else the tracks as listed.
  const order: string[] = [];
  const playlists = after('Playlists');
  const first = playlists?.querySelector('dict');
  if (first) {
    const items = Array.from(first.children);
    const i = items.findIndex((k) => k.tagName === 'key' && k.textContent === 'Playlist Items');
    for (const d of Array.from(items[i + 1]?.children ?? [])) {
      const id = read(d)['Track ID'];
      if (id) order.push(id);
    }
  }
  const out: StreamTrack[] = [];
  for (const id of order.length ? order : [...byId.keys()]) {
    const info = byId.get(id);
    if (!info) continue;
    const ms = Number(info['Total Time']);
    const t = track(info['Name'] ?? '', info['Artist'] ?? '', {
      album: info['Album'] || undefined,
      durationMs: Number.isFinite(ms) && ms > 0 ? ms : undefined,
    });
    if (t) out.push(t);
  }
  return out;
}

// One song per line: "Artist - Title", "Title by Artist", "#EXTINF:123,Artist - Title"
// in an .m3u, or a file path (the file name is used). Numbering like "1." is ignored.
function parseLines(text: string): StreamTrack[] {
  const out: StreamTrack[] = [];
  let seconds: number | undefined;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    let line = raw.trim();
    if (!line || line === '#EXTM3U') continue;
    const inf = /^#EXTINF:(-?\d+)[^,]*,(.*)$/.exec(line);
    if (inf) {
      // The next line is the file; use the info line for the name.
      seconds = Number(inf[1]) > 0 ? Number(inf[1]) : undefined;
      line = inf[2].trim();
    } else if (line.startsWith('#')) {
      continue;
    } else if (/[\\/]/.test(line) && /\.\w{2,4}$/.test(line)) {
      // A path after an #EXTINF line was already counted.
      if (out.length && out[out.length - 1].durationMs !== undefined && seconds === undefined) continue;
      line = line.split(/[\\/]/).pop()!.replace(/\.\w{2,4}$/, '').replace(/^\d+[\s.-]+/, '');
    }
    line = line.replace(/^\d+[.)]\s+/, '');
    let artist = '';
    let title = line;
    const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(line);
    const by = /^(.+?)\s+by\s+(.+)$/i.exec(line);
    if (dash) [artist, title] = [dash[1], dash[2]];
    else if (by) [title, artist] = [by[1], by[2]];
    const t = track(title, artist, { durationMs: seconds ? seconds * 1000 : undefined });
    seconds = undefined;
    if (t) out.push(t);
  }
  return out;
}

export function parsePlaylistText(text: string): StreamTrack[] {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<plist')) return parsePlist(trimmed);
  const firstLine = trimmed.split(/\r\n|\r|\n/)[0] ?? '';
  if (firstLine.includes('\t')) {
    const tabbed = parseTabbed(trimmed);
    if (tabbed.length) return tabbed;
  }
  return parseLines(trimmed);
}

export async function parsePlaylistFile(file: Blob): Promise<StreamTrack[]> {
  return parsePlaylistText(decodeText(new Uint8Array(await file.arrayBuffer())));
}
