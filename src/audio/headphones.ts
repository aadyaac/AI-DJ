// Headphone cueing: listen to a deck in your headphones before the crowd
// hears it. Each deck's 🎧 button sends it (before its channel fader) to
// the cue bus; the headphones get the cue bus and the main mix, blended
// with the CUE/MASTER knob.
//
// Where the headphones are depends on the setup:
// - 'split': one pair of headphones on the computer or phone, with the
//   main mix in the left ear and the cue in the right (both mono).
// - 'device': headphones on a second sound device, e.g. a USB sound card.
//   The main mix plays on the main output as usual.
// - 'channels': a DJ controller's own sound card, which has four outputs:
//   1-2 to the speakers and 3-4 to its headphone socket.
// - 'off': no cueing; the main mix plays as usual.

export type HeadphoneMode = 'off' | 'split' | 'device' | 'channels';

export interface HeadphoneSettings {
  mode: HeadphoneMode;
  mix: number; // 0 = only the cue, 1 = only the main mix
  volume: number; // 0..1
  mainDevice: string; // audio output device id ('' = the system's default)
  phonesDevice: string;
}

const STORE = 'ai-dj-headphones';

export const DEFAULT_SETTINGS: HeadphoneSettings = { mode: 'off', mix: 0.2, volume: 0.8, mainDevice: '', phonesDevice: '' };

export function loadSettings(): HeadphoneSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<HeadphoneSettings>;
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s: HeadphoneSettings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // Private browsing: settings just aren't kept.
  }
}

// Equal-power blend, so the middle of the knob isn't quieter.
export function mixGains(mix: number): { cue: number; master: number } {
  const m = Math.max(0, Math.min(1, mix));
  return { cue: Math.cos((m * Math.PI) / 2), master: Math.sin((m * Math.PI) / 2) };
}

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };
type SinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

export class Headphones {
  readonly cueBus: GainNode; // the decks' 🎧 sends
  settings: HeadphoneSettings = loadSettings();
  devices: MediaDeviceInfo[] = [];
  error: string | null = null;

  private readonly main: GainNode; // the main mix, after the limiter
  private readonly cueLevel: GainNode;
  private readonly masterLevel: GainNode;
  private readonly phones: GainNode; // what the headphones get
  private extra: AudioNode[] = []; // nodes made for the current routing
  private out: AudioNode; // what feeds the speakers
  private element: SinkAudio | null = null;
  private stream: MediaStreamAudioDestinationNode | null = null;

  constructor(
    private readonly ctx: AudioContext,
    master: AudioNode,
    private readonly onChange: () => void,
  ) {
    this.main = ctx.createGain();
    master.connect(this.main);
    this.cueBus = ctx.createGain();
    this.cueLevel = ctx.createGain();
    this.masterLevel = ctx.createGain();
    this.phones = ctx.createGain();
    this.cueBus.connect(this.cueLevel).connect(this.phones);
    this.main.connect(this.masterLevel).connect(this.phones);
    this.applyLevels();
    // Start with plain output; the saved setup is applied by restore(),
    // since devices need a moment (and a user gesture to play).
    this.main.connect(ctx.destination);
    this.out = this.main;
  }

  // ---- What this browser can do ----

  get canPickMain(): boolean {
    return typeof (this.ctx as SinkContext).setSinkId === 'function';
  }

  get canPickPhones(): boolean {
    return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  }

  // Outputs on the main device (4 or more on most DJ controllers).
  get outputChannels(): number {
    return this.ctx.destination.maxChannelCount;
  }

  // ---- Settings ----

  private update(patch: Partial<HeadphoneSettings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.onChange();
  }

  setMix(mix: number): void {
    this.update({ mix: Math.max(0, Math.min(1, mix)) });
    this.applyLevels();
  }

  setVolume(volume: number): void {
    this.update({ volume: Math.max(0, Math.min(1, volume)) });
    this.applyLevels();
  }

  private applyLevels(): void {
    const g = mixGains(this.settings.mix);
    const t = this.ctx.currentTime;
    this.cueLevel.gain.setTargetAtTime(g.cue, t, 0.01);
    this.masterLevel.gain.setTargetAtTime(g.master, t, 0.01);
    this.phones.gain.setTargetAtTime(this.settings.volume, t, 0.01);
  }

  async setMode(mode: HeadphoneMode): Promise<void> {
    this.update({ mode });
    await this.route();
  }

  async setMainDevice(id: string): Promise<void> {
    this.update({ mainDevice: id });
    await this.applyMainDevice();
    await this.route();
  }

  async setPhonesDevice(id: string): Promise<void> {
    this.update({ phonesDevice: id });
    if (this.settings.mode === 'device') await this.route();
  }

  // Put back the saved setup (after the first click on the page).
  async restore(): Promise<void> {
    if (this.settings.mainDevice) await this.applyMainDevice();
    if (this.settings.mode !== 'off') await this.route();
  }

  private async applyMainDevice(): Promise<void> {
    if (!this.canPickMain) return;
    try {
      await (this.ctx as SinkContext).setSinkId!(this.settings.mainDevice);
      this.error = null;
    } catch {
      this.error = 'That output isn’t available. Is it plugged in?';
      this.settings = { ...this.settings, mainDevice: '' };
    }
    this.onChange();
  }

  // ---- Routing ----

  private async route(): Promise<void> {
    const ctx = this.ctx;
    const dest = ctx.destination;
    this.main.disconnect();
    this.main.connect(this.masterLevel);
    this.phones.disconnect();
    for (const n of this.extra) n.disconnect();
    this.extra = [];
    if (this.element) {
      this.element.pause();
      this.element.srcObject = null;
    }
    dest.channelCount = 2;
    dest.channelCountMode = 'explicit';
    dest.channelInterpretation = 'speakers';
    this.error = null;

    // A node that turns whatever comes in into `channels` channels.
    const shape = (channels: number) => {
      const g = ctx.createGain();
      g.channelCount = channels;
      g.channelCountMode = 'explicit';
      g.channelInterpretation = 'speakers';
      this.extra.push(g);
      return g;
    };

    let mode = this.settings.mode;
    if (mode === 'channels' && this.outputChannels < 4) {
      this.error = 'This output has only two channels. Choose your controller as the main output first.';
      mode = 'off';
    }
    if (mode === 'device' && !this.canPickPhones) {
      this.error = 'This browser can’t play to a second output. Use Chrome or Edge on a computer, or the split setup.';
      mode = 'off';
    }

    if (mode === 'split') {
      const merger = ctx.createChannelMerger(2);
      this.extra.push(merger);
      this.main.connect(shape(1)).connect(merger, 0, 0);
      this.phones.connect(shape(1)).connect(merger, 0, 1);
      merger.connect(dest);
      this.out = merger;
    } else if (mode === 'channels') {
      dest.channelCount = 4;
      dest.channelInterpretation = 'discrete';
      const merger = ctx.createChannelMerger(4);
      const mainSplit = ctx.createChannelSplitter(2);
      const phonesSplit = ctx.createChannelSplitter(2);
      this.extra.push(merger, mainSplit, phonesSplit);
      this.main.connect(shape(2)).connect(mainSplit);
      this.phones.connect(shape(2)).connect(phonesSplit);
      mainSplit.connect(merger, 0, 0);
      mainSplit.connect(merger, 1, 1);
      phonesSplit.connect(merger, 0, 2);
      phonesSplit.connect(merger, 1, 3);
      merger.connect(dest);
      this.out = merger;
    } else if (mode === 'device') {
      this.main.connect(dest);
      this.out = this.main;
      this.stream ??= ctx.createMediaStreamDestination();
      this.phones.connect(this.stream);
      this.element ??= new Audio() as SinkAudio;
      this.element.srcObject = this.stream.stream;
      try {
        await this.element.setSinkId!(this.settings.phonesDevice);
        await this.element.play();
      } catch {
        this.error = 'Couldn’t play to that output. Is it plugged in? Pick it again below.';
      }
    } else {
      this.main.connect(dest);
      this.out = this.main;
    }
    this.onChange();
  }

  // ---- Devices ----

  // The sound outputs on this computer. Browsers only give their names
  // after the page has been allowed to use a microphone, so `askNames`
  // asks for that once (the microphone itself isn't used).
  async listDevices(askNames = false): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    if (askNames) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const t of s.getTracks()) t.stop();
      } catch {
        this.error = 'Without that permission the browser won’t show the names of your sound devices.';
      }
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    this.devices = all.filter((d) => d.kind === 'audiooutput');
    this.onChange();
  }

  get devicesNamed(): boolean {
    return this.devices.some((d) => d.label);
  }

  // A short beep in the headphones only, to check the setup.
  testBeep(): void {
    const ctx = this.ctx;
    void ctx.resume();
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = 880;
    const t = ctx.currentTime;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.3, t + 0.02);
    env.gain.setValueAtTime(0.3, t + 0.35);
    env.gain.linearRampToValueAtTime(0, t + 0.45);
    osc.connect(env).connect(this.phones);
    osc.start(t);
    osc.stop(t + 0.5);
  }

  // For tests: what goes to the speakers and the headphones.
  get debugNodes(): { main: AudioNode; phones: AudioNode; out: AudioNode } {
    return { main: this.main, phones: this.phones, out: this.out };
  }
}
