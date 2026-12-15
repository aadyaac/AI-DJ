// Songs from a streaming service (or a playlist file). The app can't play or
// analyse these itself (the services don't let DJ apps mix their audio), so
// Planner mode plans their order and saves it back as a playlist.

export type StreamSource = 'spotify' | 'apple' | 'file';

export interface StreamTrack {
  id: string; // the service's id (or a made-up one for a file)
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  source: StreamSource;
  uri?: string; // spotify:track:… for Spotify
  catalogId?: string; // Apple Music catalog id, when known
}

export interface StreamPlaylist {
  id: string;
  name: string;
  count: number | null;
  source: StreamSource;
}

// What Claude estimates for a song it knows (it has no audio to measure).
export interface StreamStep {
  trackId: string;
  bpm: number | null;
  camelot: string | null;
  energy: number; // 1-10
  why: string;
  known: boolean; // false if Claude didn't recognise the song and guessed from the title
}

export interface StreamPlan {
  vibe: string;
  minutes: number | null;
  summary: string;
  source: 'claude' | 'none';
  notice?: string;
  steps: StreamStep[];
  createdAt: number;
}

export interface StreamPlanRequest {
  vibe: string;
  minutes: number | null;
  tracks: { id: string; title: string; artist: string; album?: string; seconds: number | null }[];
}
