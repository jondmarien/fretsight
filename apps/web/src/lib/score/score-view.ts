import * as alphaTab from "@coderline/alphatab";
import type { FlatSyncPoint } from "@fretsight/score";
import type { BarRange } from "../player/loop.ts";
import { renderHints } from "./first-change.ts";
import { FONT_DIRECTORY } from "./font.ts";
import type { LyricFit, LyricRow, Spot } from "./lyrics.ts";

/** What the score follows. Our `Player` fits. */
export interface Clock {
  readonly positionMs: number;
  readonly durationMs: number;
}

/** A place someone clicked, in alphaTab's own counting. `string` is null beside the notes. */
export interface ScorePick {
  bar: number;
  beat: number;
  string: number | null;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScoreViewOptions {
  /** Null for a score that cannot be played. */
  clock: Clock | null;
  scrollElement: HTMLElement;
  scale: number;
  onPick?: (pick: ScorePick) => void;
  onRendered?: () => void;
  onError?: () => void;
}

const FOLLOW_MS = 50;
/**
 * Left, top, right and bottom, in pixels at any scale. The sheet has margins of its own, and a phone has
 * no width to give away.
 */
const PADDING = [16, 8, 8, 8] as const;
/** Below a line of music, before it is scaled. */
const ROW_GAP = 20;
const TEXT_LINE = 17.5;
const TEXT_MARGIN = 9;
const NO_LYRICS: LyricFit = { textLines: 0, rowStarts: [] };

/** Says how the music has to be drawn. Gets widths at 100 %: of each bar, and of a full row. */
export type FitLyrics = (barWidths: readonly number[], rowWidth: number) => LyricFit;
/** Dark brown ink on both papers; the paper colour itself comes from the page. */
const INK = "#2b251e";
const PENCIL = "#6f6455";
const STAFF_LINE = "#a89c88";

/**
 * Owns one alphaTab instance. alphaTab only draws and moves its cursor here: it never controls the
 * audio, so every seek it asks for on its own (while loading, on a speed change) can be ignored.
 */
type Api = alphaTab.AlphaTabApi;

export class ScoreView {
  readonly #api: alphaTab.AlphaTabApi;
  readonly #element: HTMLElement;
  readonly #clock: Clock | null;
  readonly #options: ScoreViewOptions;
  #syncPoints: FlatSyncPoint[] = [];
  #timer: ReturnType<typeof setInterval> | undefined;
  #rate = 1;
  #playing = false;
  #tex = "";
  #drawnWidth = 0;
  #fitLyrics: FitLyrics | null = null;
  /** How the rows and the room under them are now. */
  #fit = NO_LYRICS;
  /** Of the music alone, as alphaTab likes it best, at 100 %. */
  #barWidths: readonly number[] = [];

  constructor(element: HTMLElement, options: ScoreViewOptions) {
    this.#element = element;
    this.#options = options;
    this.#clock = options.clock;
    this.#api = new alphaTab.AlphaTabApi(element, settingsFor(options));

    const { clock } = options;
    const output = this.#output;
    if (clock && output) {
      const rate = (): number => this.#rate;
      output.handler = {
        get backingTrackDuration() {
          return clock.durationMs;
        },
        get playbackRate() {
          return rate();
        },
        set playbackRate(_: number) {},
        masterVolume: 1,
        seekTo() {},
        play() {},
        pause() {},
      };
    }
    this.#api.playerReady.on(() => this.#follow());
    this.#api.postRenderFinished.on(() => {
      this.#drawnWidth = element.clientWidth;
      if (this.#fit.rowStarts.length === 0) this.#barWidths = this.#measureBars();
      this.#follow();
      if (this.#refit()) return;
      options.onRendered?.();
    });
    this.#api.error.on(() => options.onError?.());
    element.addEventListener("click", this.#onClick);
  }

  get #output(): alphaTab.synth.IExternalMediaSynthOutput | null {
    return (
      (this.#api.player?.output as alphaTab.synth.IExternalMediaSynthOutput | undefined) ?? null
    );
  }

  /**
   * Draws new music. `firstChangedBar` lets alphaTab keep everything before it. After an edit the bars
   * are about as wide as before, so `keepRows` saves drawing them twice.
   */
  show(tex: string, syncPoints: FlatSyncPoint[], firstChangedBar = 0, keepRows = false): void {
    if (tex === this.#tex) {
      this.setSyncPoints(syncPoints);
      return;
    }
    const isFirst = this.#tex === "";
    // Lines that are kept keep their width too, and alphaTab would believe that all is well.
    const from = this.#element.clientWidth === this.#drawnWidth ? firstChangedBar : 0;
    this.#tex = tex;
    this.#syncPoints = syncPoints;
    try {
      const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, this.#api.settings);
      if (syncPoints.length > 0) score.applyFlatSyncPoints(syncPoints);
      if (!keepRows || score.masterBars.length !== this.#barWidths.length)
        this.#fit = { ...this.#fit, rowStarts: [] };
      breakRows(score, this.#fit.rowStarts);
      this.#api.renderScore(score, [0], isFirst ? undefined : renderHints(from));
    } catch {
      this.#options.onError?.();
    }
  }

  /** Moves the timing under the drawn score. Nothing is drawn again. */
  setSyncPoints(points: FlatSyncPoint[]): void {
    if (points === this.#syncPoints || !this.#clock) return;
    this.#syncPoints = points;
    this.#api.score?.applyFlatSyncPoints(points);
    this.#api.updateSyncPoints();
    this.#follow();
  }

  setPlaying(playing: boolean): void {
    if (playing === this.#playing || !this.#clock) return;
    this.#playing = playing;
    clearInterval(this.#timer);
    if (playing) {
      this.#api.play();
      this.#timer = setInterval(() => this.#follow(), FOLLOW_MS);
    } else this.#api.pause();
    this.#follow();
  }

  /** alphaTab needs the speed to move its cursor smoothly between two beats. */
  setRate(rate: number): void {
    this.#rate = rate;
    if (!this.#clock) return;
    this.#api.playbackSpeed = rate;
    this.#follow();
  }

  /** After a seek while paused. */
  sync(): void {
    this.#follow();
  }

  setScale(scale: number): void {
    if (this.#api.settings.display.scale === scale) return;
    this.#api.settings.display.scale = scale;
    this.#api.updateSettings();
    if (this.#api.score) this.#api.render();
  }

  /** Makes room for the words under every line of music. Null for music without words. */
  setLyrics(fit: FitLyrics | null): void {
    this.#fitLyrics = fit;
    this.#refit();
  }

  /** Draws again if the words need the music in other rows, or more room under them. */
  #refit(): boolean {
    const { score, settings } = this.#api;
    // Before the first drawing nobody knows how wide a bar is. Then this is called again.
    if (!score || this.#barWidths.length === 0) return false;
    // That of the page, not of a drawn row: a short last row grows as soon as it is broken, and then
    // the words would fit without the break, and so on for ever.
    const { left, right } = this.#page;
    const rowWidth = (right - left) / settings.display.scale;
    const fit = this.#fitLyrics?.(this.#barWidths, rowWidth) ?? NO_LYRICS;
    const isSame =
      fit.textLines === this.#fit.textLines &&
      String(fit.rowStarts) === String(this.#fit.rowStarts);
    if (isSame) return false;
    this.#fit = fit;
    const room = fit.textLines > 0 ? fit.textLines * TEXT_LINE + TEXT_MARGIN : 0;
    settings.display.systemPaddingBottom = ROW_GAP + room;
    settings.display.lastSystemPaddingBottom = room;
    breakRows(score, fit.rowStarts);
    this.#api.updateSettings();
    // `render` alone would not tell the drawing thread about the new rows.
    this.#api.renderTracks(this.#api.tracks, renderHints(0));
    return true;
  }

  /** Where a full row starts and ends. */
  get #page(): { left: number; right: number } {
    return { left: PADDING[0], right: this.#drawnWidth - PADDING[2] };
  }

  #measureBars(): number[] {
    const { score, settings, boundsLookup } = this.#api;
    return (score?.masterBars ?? []).map(
      ({ index }) =>
        (boundsLookup?.findMasterBarByIndex(index)?.visualBounds.w ?? 0) / settings.display.scale,
    );
  }

  lyricRows(): LyricRow[] {
    const systems = this.#api.boundsLookup?.staffSystems ?? [];
    // The last line of music is often a short one, but its words may use the whole page.
    return systems.map(({ visualBounds: { y, h } }) => ({ ...this.#page, top: y + h }));
  }

  /** Where the music is after a share of a bar, from 0 to 1. */
  spotOf(bar: number, share: number): Spot | null {
    const bounds = this.#api.boundsLookup?.findMasterBarByIndex(bar);
    const drawn = bounds?.bars[0];
    if (!bounds?.staffSystemBounds || !drawn) return null;
    const ticks = drawn.bar.masterBar.calculateDuration();
    const { x, w } = bounds.visualBounds;
    let before = { share: 0, x: drawn.beats[0]?.onNotesX ?? x };
    let after = { share: 1, x: x + w };
    for (const { beat, onNotesX } of drawn.beats) {
      const at = beat.displayStart / ticks;
      if (at <= share && at >= before.share) before = { share: at, x: onNotesX };
      if (at > share && at < after.share) after = { share: at, x: onNotesX };
    }
    const part = (share - before.share) / (after.share - before.share || 1);
    return {
      row: bounds.staffSystemBounds.index,
      x: before.x + Math.min(1, Math.max(0, part)) * (after.x - before.x),
    };
  }

  /** Where a beat, or one of its notes, is drawn. Relative to the score element. */
  boxOf({ bar, beat, string }: ScorePick): Box | null {
    const model = this.#api.score?.tracks[0]?.staves[0]?.bars[bar]?.voices[0]?.beats[beat];
    const bounds = model && this.#api.boundsLookup?.findBeat(model);
    if (!bounds) return null;
    const note = bounds.notes?.find((n) => n.note.string === string);
    const { x, y, w, h } = note?.noteHeadBounds ?? bounds.visualBounds;
    return { x, y, width: w, height: h };
  }

  /** The area of some whole bars, one box for every line of music they run over. */
  boxesOfBars({ startBar, endBar }: BarRange): Box[] {
    const boxes: Box[] = [];
    let line: unknown = null;
    for (let bar = startBar; bar < endBar; bar++) {
      const bounds = this.#api.boundsLookup?.findMasterBarByIndex(bar);
      if (!bounds) continue;
      const { x, y, w, h } = bounds.visualBounds;
      const last = boxes.at(-1);
      if (last && line === bounds.staffSystemBounds) last.width = x + w - last.x;
      else boxes.push({ x, y, width: w, height: h });
      line = bounds.staffSystemBounds;
    }
    return boxes;
  }

  /** Throws when the browser blocks the print window. */
  print(): void {
    // On paper there are no words, so nothing makes room for them. The window draws later, so it gets
    // music of its own, without the breaks that the words needed.
    const { tracks } = alphaTab.importer.ScoreLoader.loadAlphaTex(this.#tex, this.#api.settings);
    const printer = Object.create(this.#api, { tracks: { value: tracks.slice(0, 1) } }) as Api;
    printer.print(undefined, {
      display: { systemPaddingBottom: ROW_GAP, lastSystemPaddingBottom: 0 },
    });
  }

  /** A Guitar Pro 7 file of the given alphaTex, which may hold more tracks than are on screen. */
  exportGuitarPro(tex: string): Blob {
    const { settings } = this.#api;
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
    const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings);
    return new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" });
  }

  destroy(): void {
    clearInterval(this.#timer);
    this.#element.removeEventListener("click", this.#onClick);
    // First, or tearing down alphaTab still talks to a player that is gone.
    const output = this.#output;
    if (output) output.handler = undefined;
    this.#api.destroy();
  }

  readonly #follow = (): void => {
    if (!this.#clock) return;
    // Before the first point alphaTab counts backwards, finds no beat there and loses its cursor.
    const firstMs = this.#syncPoints[0]?.millisecondOffset ?? 0;
    this.#output?.updatePosition(Math.max(firstMs, this.#clock.positionMs));
  };

  readonly #onClick = (event: MouseEvent): void => {
    const lookup = this.#api.boundsLookup;
    if (!lookup || !this.#options.onPick) return;
    const origin = this.#element.getBoundingClientRect();
    const x = event.clientX - origin.left;
    const y = event.clientY - origin.top;
    const beat = lookup.getBeatAtPos(x, y);
    if (!beat) return;
    const note = lookup.getNoteAtPos(beat, x, y);
    this.#options.onPick({
      bar: beat.voice.bar.index,
      beat: beat.index,
      string: note?.string ?? null,
    });
  };
}

function breakRows(score: alphaTab.model.Score, rowStarts: readonly number[]): void {
  for (const track of score.tracks) {
    track.lineBreaks?.clear();
    for (const bar of rowStarts) track.addLineBreaks(bar);
  }
}

const songFont = (size: number): alphaTab.model.Font =>
  alphaTab.model.Font.withFamilyList(
    ["Besley Variable", "Georgia", "serif"],
    size,
    alphaTab.model.FontStyle.Plain,
    alphaTab.model.FontWeight.Bold,
  );

function settingsFor({
  clock,
  scale,
  scrollElement,
}: ScoreViewOptions): alphaTab.json.SettingsJson {
  return {
    core: { fontDirectory: FONT_DIRECTORY, includeNoteBounds: true },
    display: {
      scale,
      padding: [...PADDING],
      systemPaddingBottom: ROW_GAP,
      lastSystemPaddingBottom: 0,
      // Frets on the top string stick out above the staff, where the chord names stand.
      effectBandPaddingBottom: 10,
      staveProfile: alphaTab.StaveProfile.Tab,
      resources: {
        mainGlyphColor: INK,
        secondaryGlyphColor: PENCIL,
        scoreInfoColor: INK,
        barNumberColor: PENCIL,
        staffLineColor: STAFF_LINE,
        barSeparatorColor: PENCIL,
        elementFonts: new Map([
          [alphaTab.NotationElement.EffectChordNames, songFont(19)],
          [alphaTab.NotationElement.EffectMarker, songFont(16)],
        ]),
      },
    },
    notation: {
      rhythmMode: alphaTab.TabRhythmMode.ShowWithBars,
      // The page already shows title and artist, and the chord diagrams next to the player.
      elements: new Map([
        [alphaTab.NotationElement.ScoreTitle, false],
        [alphaTab.NotationElement.ScoreArtist, false],
        [alphaTab.NotationElement.TrackNames, false],
        [alphaTab.NotationElement.ChordDiagrams, false],
        // Always the same mark, because nobody has worked out how loud a note should be.
        [alphaTab.NotationElement.EffectDynamics, false],
        // Nearly every picked note rings, so the labels would print over each other and the chords.
        [alphaTab.NotationElement.EffectLetRing, false],
      ]),
    },
    player: {
      playerMode: clock ? alphaTab.PlayerMode.EnabledExternalMedia : alphaTab.PlayerMode.Disabled,
      enableUserInteraction: false,
      enableCursor: clock !== null,
      scrollElement,
      // After the tour changes arrangements a phone may show only the top of the active bar.
      scrollMode:
        import.meta.env.MODE === "demo" && matchMedia("(max-width: 39.9375rem)").matches
          ? alphaTab.ScrollMode.Continuous
          : alphaTab.ScrollMode.OffScreen,
      scrollOffsetY: -24,
      nativeBrowserSmoothScroll: !matchMedia("(prefers-reduced-motion: reduce)").matches,
    },
  };
}
