// Crates: the DJ's own folders of tracks ("Warm-up", "Peak time"...). A
// track can be in any number of crates. Picking a crate filters the
// collection, and the next-track picks and set plans can come from it.
// Kept in this browser (localStorage).

export interface Crate {
  id: string;
  name: string;
  trackIds: string[];
}

const KEY = 'ai-dj-crates';

export function loadCrates(): Crate[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((c) => c && typeof c.name === 'string' && Array.isArray(c.trackIds)) : [];
  } catch {
    return [];
  }
}

export function saveCrates(crates: Crate[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(crates));
  } catch {
    // storage full
  }
}

export function makeCrate(crates: Crate[], name: string, trackIds: string[] = []): { crates: Crate[]; crate: Crate } {
  const clean = name.trim().slice(0, 40) || 'New crate';
  // Never two crates with the same name: "Warm-up 2".
  let unique = clean;
  for (let n = 2; crates.some((c) => c.name.toLowerCase() === unique.toLowerCase()); n++) unique = `${clean} ${n}`;
  const crate = { id: crypto.randomUUID(), name: unique, trackIds: [...new Set(trackIds)] };
  return { crates: [...crates, crate], crate };
}

export function renameCrate(crates: Crate[], id: string, name: string): Crate[] {
  const clean = name.trim().slice(0, 40);
  if (!clean) return crates;
  return crates.map((c) => (c.id === id ? { ...c, name: clean } : c));
}

export function deleteCrate(crates: Crate[], id: string): Crate[] {
  return crates.filter((c) => c.id !== id);
}

// Put a track in a crate, or take it out.
export function toggleInCrate(crates: Crate[], crateId: string, trackId: string): Crate[] {
  return crates.map((c) => {
    if (c.id !== crateId) return c;
    const has = c.trackIds.includes(trackId);
    return { ...c, trackIds: has ? c.trackIds.filter((t) => t !== trackId) : [...c.trackIds, trackId] };
  });
}

// A track removed from the collection leaves every crate.
export function dropTrack(crates: Crate[], trackId: string): Crate[] {
  return crates.map((c) => (c.trackIds.includes(trackId) ? { ...c, trackIds: c.trackIds.filter((t) => t !== trackId) } : c));
}
