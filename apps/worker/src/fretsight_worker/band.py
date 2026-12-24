"""Plays a song's own notes with synthesized instruments, as four tracks that line up exactly."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from fretsight_worker import instruments
from fretsight_worker.contracts import Bar, ChordEvent, SongAnalysis
from fretsight_worker.music.theory import Chord, parse_chord
from fretsight_worker.types import SAMPLE_RATE, TICKS_PER_QUARTER, Report

Stereo = NDArray[np.float32]

_PEAK = 0.85
_STRUM_GAP_MS = 11
_LOWEST_BASS = 28
_HUM_CENTER = 67


def render(song: SongAnalysis, report: Report) -> dict[str, Stereo]:
    """The four player tracks, shaped (frames, 2), with one gain so their loudness compares."""
    frames = round(song.durationMs * SAMPLE_RATE / 1000)
    guitar = _guitar(song, frames)
    report(0.4)
    rhythm = _bass(song, frames) + _drums(song, frames)
    report(0.6)
    voice = _voice(song, frames)
    report(0.8)
    tracks = {
        "original": guitar + rhythm + voice,
        "instrumental": guitar + rhythm,
        "guitarless": rhythm + voice,
        "guitar": guitar,
    }
    gain = _PEAK / max(float(np.abs(track).max()) for track in tracks.values())
    report(1.0)
    return {kind: track * np.float32(gain) for kind, track in tracks.items()}


def time_at(bar: Bar, tick: float) -> float:
    """Audio time in ms of a position in a bar, following its measured beats."""
    beat_ticks = TICKS_PER_QUARTER * 4 / bar.denominator
    edges = [*bar.beatsMs, bar.endMs]
    return float(np.interp(tick / beat_ticks, np.arange(len(edges)), edges))


class _Track:
    """A stereo bus with a pan position and some shared room."""

    def __init__(self, frames: int, *, pan: float = 0.0, room: float = 0.0) -> None:
        self._mono = np.zeros(frames, dtype=np.float32)
        self._pan = pan
        self._room = room

    def add(self, at_ms: float, sound: instruments.Samples, gain: float) -> None:
        start = round(at_ms * SAMPLE_RATE / 1000)
        end = min(start + sound.size, self._mono.size)
        if start < end:
            self._mono[start:end] += gain * sound[: end - start]

    def mix(self) -> Stereo:
        angle = (self._pan + 1) * np.pi / 4
        sides = [np.cos(angle), np.sin(angle)]
        channels = [self._mono * side for side in sides]
        if self._room:
            # A power of two: other lengths can make the transform many times slower.
            size = 1 << (self._mono.size + _room(0).size - 1).bit_length()
            spectrum = np.fft.rfft(self._mono, size)
            for index, channel in enumerate(channels):
                wet = np.fft.irfft(spectrum * np.fft.rfft(_room(index), size), size)
                channels[index] = channel + self._room * wet[: channel.size]
        return np.stack(channels, axis=1).astype(np.float32)


def _room(side: int) -> NDArray[np.float64]:
    """An impulse response of decaying noise, different per side to give the sound some width."""
    time = np.arange(round(0.7 * SAMPLE_RATE)) / SAMPLE_RATE
    noise = np.random.default_rng(10 + side).normal(0, 1, time.size)
    noise = np.convolve(noise, np.ones(6) / 6, mode="same") * np.exp(-8 * time)
    return noise / np.sqrt((noise**2).sum())


@dataclass(frozen=True)
class _Pluck:
    start_ms: float
    end_ms: float
    string: int
    midi: int
    gain: float


def _guitar(song: SongAnalysis, frames: int) -> Stereo:
    track = _Track(frames, pan=0.15, room=0.22)
    plucks = _plucks(song)
    next_start: dict[int, float] = {}
    for pluck in reversed(plucks):  # backwards, to know when each string is needed again
        end = min(pluck.end_ms, next_start.get(pluck.string, float("inf")))
        next_start[pluck.string] = pluck.start_ms
        track.add(pluck.start_ms, _damped(pluck.midi, end - pluck.start_ms), pluck.gain)
    return track.mix()


def _plucks(song: SongAnalysis) -> list[_Pluck]:
    original = next(item for item in song.arrangements if item.id == "original")
    plucks = []
    for bar, tab in zip(song.bars, original.bars, strict=True):
        for beat in tab.beats:
            start = time_at(bar, beat.tick)
            end = time_at(bar, beat.tick + beat.durationTicks)
            accent = 1.0 if beat.tick == 0 else 0.85
            low_first = sorted(beat.notes, key=lambda note: -note.string)
            order = low_first[::-1] if beat.strum == "up" else low_first
            for index, note in enumerate(order):
                delay = index * _STRUM_GAP_MS if beat.strum else 0
                ring = instruments.STRING_SECONDS * 1000 if note.letRing else end - start
                plucks.append(
                    _Pluck(start + delay, start + delay + ring, note.string, note.midi, accent)
                )
    return sorted(plucks, key=lambda pluck: pluck.start_ms)


def _damped(midi: int, length_ms: float) -> instruments.Samples:
    tone = instruments.plucked_string(midi)
    release = round(0.03 * SAMPLE_RATE)
    keep = round(length_ms * SAMPLE_RATE / 1000)
    if keep >= tone.size:
        return tone
    tone = tone[: keep + release].copy()
    fade = min(release, tone.size)
    tone[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)
    return tone


def _bass(song: SongAnalysis, frames: int) -> Stereo:
    track = _Track(frames)
    half = TICKS_PER_QUARTER * 2
    for chord, event, bar in _chords(song):
        midi = _LOWEST_BASS + (chord.bass - _LOWEST_BASS) % 12
        for tick in range(event.tick, event.tick + event.durationTicks, half):
            end = min(tick + half, event.tick + event.durationTicks)
            start_ms = time_at(bar, tick)
            seconds = (time_at(bar, end) - start_ms) / 1000
            track.add(start_ms, instruments.bass(midi, seconds), 0.55)
    return track.mix()


def _drums(song: SongAnalysis, frames: int) -> Stereo:
    low, high = _Track(frames), _Track(frames, pan=-0.2, room=0.12)
    for bar in song.bars:
        if bar.filler:
            continue
        for beat, (start, end) in enumerate(
            zip(bar.beatsMs, [*bar.beatsMs[1:], bar.endMs], strict=True)
        ):
            if beat % 2 == 0:
                low.add(start, instruments.kick(), 0.6)
            else:
                high.add(start, instruments.brush(), 0.4)
            high.add(start, instruments.shaker(), 0.12)
            high.add((start + end) / 2, instruments.shaker(), 0.2)
    return low.mix() + high.mix()


def _voice(song: SongAnalysis, frames: int) -> Stereo:
    """One long note per chord, always the nearest third or fifth, so the line moves smoothly."""
    track = _Track(frames, pan=-0.1, room=0.35)
    previous = _HUM_CENTER
    for chord, event, bar in _chords(song):
        tones = chord.triad().tones - {chord.root}
        choices = [midi for midi in range(60, 75) if midi % 12 in tones]
        previous = min(choices, key=lambda midi: abs(midi - previous) + abs(midi - _HUM_CENTER) / 4)
        start_ms = time_at(bar, event.tick)
        end_ms = time_at(bar, event.tick + event.durationTicks)
        track.add(start_ms, instruments.hum(previous, (end_ms - start_ms) / 1000), 0.3)
    return track.mix()


def _chords(song: SongAnalysis) -> list[tuple[Chord, ChordEvent, Bar]]:
    parsed = ((parse_chord(event.symbol), event) for event in song.chords)
    return [(chord, event, song.bars[event.bar]) for chord, event in parsed if chord]
