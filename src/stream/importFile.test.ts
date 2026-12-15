// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { decodeText, parsePlaylistText } from './importFile';

describe('playlist files', () => {
  it("reads the Music app's text export", () => {
    const text = 'Name\tArtist\tComposer\tAlbum\tGrouping\tWork\tGenre\tSize\tTime\n' +
      'One More Time\tDaft Punk\t\tDiscovery\t\t\tDance\t1\t320\n' +
      'Get Lucky\tDaft Punk\t\tRandom Access Memories\t\t\tDance\t1\t369\n';
    const t = parsePlaylistText(text);
    expect(t.map((x) => [x.title, x.artist, x.album, x.durationMs])).toEqual([
      ['One More Time', 'Daft Punk', 'Discovery', 320000],
      ['Get Lucky', 'Daft Punk', 'Random Access Memories', 369000],
    ]);
  });

  it('decodes UTF-16 files', () => {
    const s = 'Name\tArtist\nSong\tSomeone\n';
    const bytes = new Uint8Array(2 + s.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < s.length; i++) bytes[2 + i * 2] = s.charCodeAt(i);
    expect(decodeText(bytes)).toBe(s);
  });

  it('reads the XML export in playlist order', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Tracks</key><dict>
<key>10</key><dict><key>Track ID</key><integer>10</integer><key>Name</key><string>B Song</string><key>Artist</key><string>Two</string><key>Total Time</key><integer>200000</integer></dict>
<key>11</key><dict><key>Track ID</key><integer>11</integer><key>Name</key><string>A Song</string><key>Artist</key><string>One</string></dict>
</dict>
<key>Playlists</key><array><dict><key>Name</key><string>Mine</string>
<key>Playlist Items</key><array><dict><key>Track ID</key><integer>11</integer></dict><dict><key>Track ID</key><integer>10</integer></dict></array>
</dict></array></dict></plist>`;
    expect(parsePlaylistText(xml).map((x) => [x.title, x.artist, x.durationMs])).toEqual([
      ['A Song', 'One', undefined],
      ['B Song', 'Two', 200000],
    ]);
  });

  it('reads m3u playlists and pasted lists', () => {
    const m3u = '#EXTM3U\n#EXTINF:215,Fred again.. - Delilah\n/Music/delilah.mp3\n#EXTINF:180,Kaytranada - Glowed Up\nC:\\Music\\glowed.mp3\n';
    expect(parsePlaylistText(m3u).map((x) => [x.artist, x.title, x.durationMs])).toEqual([
      ['Fred again..', 'Delilah', 215000],
      ['Kaytranada', 'Glowed Up', 180000],
    ]);
    const pasted = '1. Disclosure - Latch\nLevitating by Dua Lipa\nJust a title\n';
    expect(parsePlaylistText(pasted).map((x) => [x.artist, x.title])).toEqual([
      ['Disclosure', 'Latch'],
      ['Dua Lipa', 'Levitating'],
      ['', 'Just a title'],
    ]);
  });
});
