// The demo tracks (public/demo/), original music made by
// scripts/make_demo_tracks.py, so anyone can try the app without their own
// songs.

export interface DemoTrack {
  file: string;
  title: string;
}

export async function fetchDemoTracks(onProgress?: (done: number, total: number) => void): Promise<File[]> {
  const base = `${import.meta.env.BASE_URL}demo/`;
  const res = await fetch(`${base}tracks.json`);
  if (!res.ok) throw new Error('Couldn’t load the demo tracks.');
  const list = (await res.json()) as DemoTrack[];
  let done = 0;
  onProgress?.(0, list.length);
  return Promise.all(
    list.map(async (t) => {
      const r = await fetch(base + encodeURIComponent(t.file));
      if (!r.ok) throw new Error(`Couldn’t load ${t.title}.`);
      const file = new File([await r.blob()], t.file, { type: 'audio/mpeg' });
      onProgress?.(++done, list.length);
      return file;
    }),
  );
}

// Built as the online demo (GitHub Pages): no server, so no Claude
// planning or Apple Music token.
export const STATIC_SITE = import.meta.env.VITE_STATIC === '1';

export const STATIC_NOTE = 'The online demo plans without AI. Claude plans the set when you run the app on your own computer.';
