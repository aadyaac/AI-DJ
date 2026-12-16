// Set history: every set played, with its tracklist. A set starts with the
// first track played and carries on until nothing new has started for 30
// minutes. Kept in this browser (localStorage).

export interface SetEntry {
  trackId: string;
  title: string;
  at: number; // when it started playing (ms)
  bpm: number;
  camelot: string;
  duration: number; // seconds
}

export interface PlayedSet {
  id: string;
  startedAt: number; // ms
  tracks: SetEntry[];
}

const KEY = 'ai-dj-sets';
const MAX_SETS = 200;
export const SET_GAP_MS = 30 * 60 * 1000;

export function loadSets(): PlayedSet[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((s) => s && Array.isArray(s.tracks)) : [];
  } catch {
    return [];
  }
}

export function saveSets(sets: PlayedSet[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(sets.slice(-MAX_SETS)));
  } catch {
    // storage full
  }
}

// When the set's last track ends (or ended).
export function setEnd(s: PlayedSet): number {
  const last = s.tracks[s.tracks.length - 1];
  return last ? last.at + last.duration * 1000 : s.startedAt;
}

// A track started playing: add it to the current set, or start a new set
// after a long break. The same track twice in a row isn't listed twice.
export function recordPlay(sets: PlayedSet[], entry: SetEntry): PlayedSet[] {
  const current = sets[sets.length - 1];
  if (!current || entry.at - setEnd(current) > SET_GAP_MS) {
    return [...sets, { id: crypto.randomUUID(), startedAt: entry.at, tracks: [entry] }];
  }
  if (current.tracks[current.tracks.length - 1]?.trackId === entry.trackId) return sets;
  return [...sets.slice(0, -1), { ...current, tracks: [...current.tracks, entry] }];
}

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// The tracklist as text, with start times from the beginning of the set
// (the format SoundCloud and Mixcloud descriptions use).
export function tracklistText(s: PlayedSet): string {
  const date = new Date(s.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const lines = s.tracks.map((t) => `${clock(t.at - s.startedAt)} ${t.title}`);
  return [`AI DJ set, ${date}`, '', ...lines, ''].join('\n');
}

export function setMinutes(s: PlayedSet): number {
  return Math.max(1, Math.round((setEnd(s) - s.startedAt) / 60000));
}
