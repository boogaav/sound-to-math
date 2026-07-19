# If Math Functions had a Sound 🎵→𝑓(𝑥)

Turn any sound or song into a math formula — and a glowing poster of its graph.

**Live preview: https://boogaav.github.io/sound-to-math/**

![poster style](https://img.shields.io/badge/style-neon%20math%20poster-ff6f61)

## What it does

- **Waveform → formula** — picks the loudest moment of the audio, runs an FFT, extracts the dominant harmonic partials and writes them as a clean Fourier-style formula like `f(x) = 5cos x − 2.6sin 2x − 1.5cos 3x`. The curve on the poster is drawn from that exact formula.
- **Melody line** — traces the pitch contour over time with autocorrelation pitch tracking and draws it as a step function, captioned `f(x) = <Song Name>` (Turkish March style).
- **▶ Play the function** — synthesizes the formula back into sound with oscillators, so you can hear that the math *is* the sound.

## Features

- Upload any audio file (mp3/wav/m4a/ogg) or drag & drop it anywhere
- Record 4 seconds from the microphone
- Two built-in demos: a plucked string and Ode to Joy
- 5 glow colors, adjustable number of harmonics (2–8)
- PNG export of the poster

## Run locally

It's a fully static app — no build step:

```bash
npx serve sound-to-math
```

## How it works

Vanilla JS + Web Audio API + canvas. Radix-2 FFT over the loudest 8192-sample Hann window, parabolic peak interpolation, fundamental chosen by best integer-ratio fit across peaks, phases snapped to sin/cos quadrants. Melody mode uses normalized autocorrelation (smallest-strong-lag to avoid octave errors) with median smoothing.
