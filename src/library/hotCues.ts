// Hot cues, saved per track in the browser so they're there next time.

const KEY = 'ai-dj-hotcues';
export const HOT_CUES = 4;

type Saved = Record<string, (number | null)[]>;

function read(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

export function loadHotCues(trackId: string): (number | null)[] {
  const saved = typeof localStorage === 'undefined' ? undefined : read()[trackId];
  return Array.from({ length: HOT_CUES }, (_, i) => (typeof saved?.[i] === 'number' ? saved[i] : null));
}

export function saveHotCues(trackId: string, cues: (number | null)[]): void {
  if (typeof localStorage === 'undefined') return;
  const all = read();
  if (cues.every((c) => c === null)) delete all[trackId];
  else all[trackId] = cues;
  localStorage.setItem(KEY, JSON.stringify(all));
}

// Pad colours, like the pads on a controller.
export const HOT_CUE_COLORS = ['#ff4d6d', '#ffb547', '#58e6a0', '#b47cff'];
