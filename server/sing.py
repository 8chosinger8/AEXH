#!/usr/bin/env python3
"""Backend Sing separation, streaming/progressive edition.

Usage: sing.py <input_audio> <out_accomp_wav> <out_orig_wav> [progress_json]

  * Orig wav is written immediately after decode (direct PCM16, no ffmpeg
    encode pass), so the dual-track player can start as soon as the first
    accompaniment seconds exist.
  * Accompaniment is written *progressively* to <out_accomp>.part.wav with a
    final-size WAV header up front.  Each model chunk finalizes a contiguous
    ~5.8 s region (contribution regions do not overlap), so finalized PCM is
    appended and flushed chunk by chunk; the server can Range-serve the
    growing file and the browser hears accompaniment after the first chunks
    instead of waiting for the whole song.  On completion the partial file
    is renamed to the final cache name.
  * Progress JSON carries ready_seconds / duration / provider so the UI can
    switch to accompaniment once it is safely ahead of the playhead.
  * DirectML -> CUDA -> CPU, actual provider recorded; accelerator failure
    retries the whole separation on CPU.  Graph optimization all, threads
    left to ORT (performance first).
  * iSTFT overlap-add is vectorized (hop = N_FFT/5), no per-frame Python loop.
Prints one JSON line with vocal-energy evidence on success.
"""
import json
import os
import shutil
import struct
import subprocess
import sys
import time

import numpy as np
import onnxruntime as ort

# Kim_Vocal_2 only (Aeri DEFAULT_MODEL=1, all vocals incl. backing):
# output is vocals -> accomp = orig - out. The harmony model is not
# shipped; any model argument other than kim_vocal_2 is ignored.
# (Old default here was kara_2, so a missing/unknown arg silently
# separated with the wrong model.)
MODELS = {
    "kim_vocal_2": dict(file="Kim_Vocal_2.onnx", n_fft=7680, dim_f=3072,
                        dim_t=256, compensate=1.009, primary_vocals=True),
}
MODEL_ID = "kim_vocal_2"
CFG = MODELS[MODEL_ID]
N_FFT, HOP, DIM_F, DIM_T, COMP = CFG["n_fft"], 1024, CFG["dim_f"], CFG["dim_t"], CFG["compensate"]
SEG = HOP * (DIM_T - 1)
TRIM = N_FFT // 2
STEP = SEG - 2 * TRIM
SR = 44100
MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", CFG["file"])
IS_WIN = os.name == "nt"
WIN = np.hanning(N_FFT + 1)[:-1].astype(np.float32)   # periodic Hann
# Overlap-add norm for the vectorized iSTFT (constant for every chunk).
_NORM = np.zeros(SEG + N_FFT, dtype=np.float32)
for _t in range(DIM_T):
    _NORM[_t * HOP:_t * HOP + N_FFT] += WIN ** 2
_NORM = np.maximum(_NORM, 1e-8)
_W = np.hanning(STEP + 1)[:-1].astype(np.float32) + 0.05


def hidden_kwargs():
    if not IS_WIN:
        return {}
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0  # SW_HIDE
    return {"creationflags": 0x08000000, "startupinfo": si}  # CREATE_NO_WINDOW


class Progress:
    def __init__(self, path):
        self.path = path
        self.t0 = time.time()
        self.state = {"status": "running", "stage": "start",
                      "chunks_done": 0, "chunks_total": 0, "percent": 0.0,
                      "ready_seconds": 0.0, "duration": 0.0, "provider": None}

    def write(self, **kw):
        self.state.update(kw)
        total = self.state.get("chunks_total") or 0
        if total:
            self.state["percent"] = round(
                100.0 * self.state["chunks_done"] / total, 1)
        self.state["elapsed"] = round(time.time() - self.t0, 1)
        self.state["updated_at"] = time.time()
        if not self.path:
            return
        try:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.state, f, ensure_ascii=False)
            os.replace(tmp, self.path)
        except Exception:
            pass            # progress is best-effort, never fatal


def decode(path):
    r = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-f", "f32le",
         "-ac", "2", "-ar", str(SR), "-"],
        capture_output=True, stdin=subprocess.DEVNULL, **hidden_kwargs())
    if r.returncode != 0 or not r.stdout:
        raise RuntimeError(
            f"ffmpeg decode failed: {r.stderr.decode('utf-8', 'replace')[-300:]}")
    return np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, 2).T.copy()


def wav_header(n_samples):
    data = n_samples * 4                      # stereo PCM16
    return (b"RIFF" + struct.pack("<I", 36 + data) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 1, 2, SR, SR * 4, 4, 16) +
            b"data" + struct.pack("<I", data))


def pcm16(x):
    """[2, n] float -> interleaved PCM16 bytes."""
    return (np.clip(x, -1, 1).T * 32767).astype("<i2").tobytes()


def finalize_part(part, out):
    """Rename part -> final; on Windows the growing part file may be
    open by the server Range-serving it to a browser (WinError 32),
    which used to fail the whole job at 100%. Retry briefly, then
    copy (copying an open-for-read file works) so the cache lands."""
    for i in range(10):
        try:
            os.replace(part, out)
            return
        except OSError:
            if i == 9:
                shutil.copyfile(part, out)
                return
            time.sleep(0.5)


def write_wav(path, x):
    tmp = path + ".tmp.wav"
    with open(tmp, "wb") as f:
        f.write(wav_header(x.shape[1]))
        f.write(pcm16(x))
    os.replace(tmp, path)


def stft(x):
    xp = np.pad(x, ((0, 0), (TRIM, TRIM)), mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(xp, N_FFT, axis=1)[:, ::HOP]
    spec = np.fft.rfft(frames * WIN, axis=-1)[:, :, :DIM_F]
    spec[:, :, :3] = 0
    inp = np.stack([spec[0].real, spec[0].imag, spec[1].real, spec[1].imag])
    return np.ascontiguousarray(inp.transpose(0, 2, 1)[None], dtype=np.float32)


def istft(inp):
    a = inp[0].transpose(0, 2, 1)
    full = N_FFT // 2 + 1
    specs = []
    for re_, im in ((a[0], a[1]), (a[2], a[3])):
        sp = np.zeros((DIM_T, full), dtype=np.complex64)
        sp[:, :DIM_F] = re_ + 1j * im
        specs.append(sp)
    frames = np.fft.irfft(np.stack(specs), n=N_FFT, axis=-1) * WIN
    acc = np.zeros((2, SEG + N_FFT), dtype=np.float32)
    for t in range(DIM_T):
        acc[:, t * HOP:t * HOP + N_FFT] += frames[:, t]
    out = acc / _NORM
    return out[:, TRIM:TRIM + SEG] * COMP


def make_session(progress):
    """DirectML -> CUDA -> CPU. Returns (session, actual_provider, errors)."""
    available = ort.get_available_providers()
    errors = []
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    for cand in ("DmlExecutionProvider", "CUDAExecutionProvider"):
        if cand not in available:
            continue
        try:
            sess = ort.InferenceSession(
                MODEL, sess_options=opts,
                providers=[cand, "CPUExecutionProvider"])
            actual = sess.get_providers()[0]
            progress.write(stage="model", provider=actual,
                           providers=sess.get_providers(),
                           providers_available=available)
            return sess, actual, errors
        except Exception as e:
            errors.append(f"{cand}: {e}"[:300])
    sess = ort.InferenceSession(MODEL, sess_options=opts,
                                providers=["CPUExecutionProvider"])
    progress.write(stage="model", provider="CPUExecutionProvider",
                   providers=sess.get_providers(),
                   providers_available=available,
                   provider_errors=errors)
    return sess, "CPUExecutionProvider", errors


def separate_stream(sess, x, part_path, progress):
    """Separate chunk by chunk, appending finalized PCM to part_path.

    Returns (accomp_array_for_evidence, chunks).  The full array is kept
    only for the centre-energy evidence; playback uses the growing file.
    """
    n = x.shape[1]
    name = sess.get_inputs()[0].name
    total = int(np.ceil((n + TRIM) / STEP)) if n else 0
    progress.write(stage="separate", chunks_done=0, chunks_total=total,
                   duration=round(n / SR, 1), ready_seconds=0.0)
    acc = np.zeros_like(x)
    written = 0
    # Adjacent chunk regions abut with no overlap; each came from a
    # different segment context, so a hard splice clicks every ~5.8 s.
    # Hold back XF samples and crossfade them with the next region's
    # head (Aeri overlaps segments 25% for the same reason).
    XF = 1024
    pending = None
    with open(part_path, "wb") as f:
        f.write(wav_header(n))
        f.flush()
        pos, chunks = -TRIM, 0
        while pos < n:
            seg = np.zeros((2, SEG), dtype=np.float32)
            s0, s1 = max(pos, 0), min(pos + SEG, n)
            seg[:, s0 - pos:s1 - pos] = x[:, s0:s1]
            y = istft(sess.run(None, {name: stft(seg)})[0])
            if CFG["primary_vocals"]:
                y = seg - y  # Kim outputs vocals; accompaniment is the rest
            a0, a1 = max(pos + TRIM, 0), min(pos + TRIM + STEP, n)
            if a1 > a0:
                # Extend XF past the region end: the tail is the same
                # samples the next segment will produce as its head.
                a1x = min(a1 + XF, n)
                region = y[:, a0 - pos:a1x - pos].copy()
                if pending is not None:
                    k = min(XF, pending.shape[1], region.shape[1])
                    ramp = np.linspace(0.0, 1.0, k, dtype=np.float32)
                    region[:, :k] = (pending[:, :k] * (1.0 - ramp)
                                     + region[:, :k] * ramp)
                acc[:, a0:a1] = region[:, :a1 - a0]
                # Append + flush (minus the held-back tail) so the server
                # can serve finalized bytes while later chunks separate.
                emit = region[:, :-XF] if region.shape[1] > XF else region[:, :0]
                pending = region[:, emit.shape[1]:].copy()
                if emit.shape[1]:
                    assert a0 == written, (a0, written)
                    f.write(pcm16(emit))
                    f.flush()
                    os.fsync(f.fileno())
                    written += emit.shape[1]
            pos += STEP
            chunks += 1
            progress.write(chunks_done=chunks, chunks_total=total,
                           ready_seconds=round(written / SR, 1))
        if pending is not None and pending.shape[1]:
            f.write(pcm16(pending))
            f.flush()
            os.fsync(f.fileno())
            written += pending.shape[1]
            progress.write(chunks_done=chunks, chunks_total=total,
                           ready_seconds=round(written / SR, 1))
    assert written == n, (written, n)
    return acc, chunks


def centre_db(a):
    c = (a[0] + a[1]) / 2
    win = min(SR * 5, len(c))
    if win <= 0:
        return -120.0
    cs = np.concatenate([[0], np.cumsum(c.astype(np.float64) ** 2)])
    e = (cs[win:] - cs[:-win]) / win
    return float(10 * np.log10(e.max() + 1e-12))


def main():
    inp, out_acc, out_orig = sys.argv[1], sys.argv[2], sys.argv[3]
    progress = Progress(sys.argv[4] if len(sys.argv) > 4 else None)
    part = out_acc + ".part.wav"
    try:
        progress.write(stage="decode")
        x = decode(inp)
        # Orig first: dual-track playback needs it before accomp is done.
        write_wav(out_orig, x)
        progress.write(stage="orig_ready", duration=round(x.shape[1] / SR, 1))
        sess, provider, errors = make_session(progress)
        fell_back = bool(errors)
        try:
            acc, chunks = separate_stream(sess, x, part, progress)
        except Exception as e:
            if provider == "CPUExecutionProvider":
                raise
            errors.append(f"{provider} inference: {e}"[:300])
            fell_back = True
            progress.write(stage="fallback_cpu", chunks_done=0,
                           ready_seconds=0.0, provider_errors=errors)
            opts = ort.SessionOptions()
            opts.log_severity_level = 3
            sess = ort.InferenceSession(MODEL, sess_options=opts,
                                        providers=["CPUExecutionProvider"])
            provider = "CPUExecutionProvider"
            progress.write(provider=provider, providers=sess.get_providers())
            acc, chunks = separate_stream(sess, x, part, progress)
        finalize_part(part, out_acc)
        evidence = {
            "ok": True, "model": MODEL_ID, "chunks": chunks,
            "seconds": round(x.shape[1] / SR, 1),
            "provider": provider, "providers": sess.get_providers(),
            "provider_fallback": fell_back, "provider_errors": errors,
            "centre_db_orig": round(centre_db(x), 2),
            "centre_db_accomp": round(centre_db(acc), 2),
            "elapsed": round(time.time() - progress.t0, 1),
        }
        progress.write(status="done", stage="done", percent=100.0,
                       provider=provider,
                       ready_seconds=round(x.shape[1] / SR, 1))
        print(json.dumps(evidence))
    except Exception as e:
        progress.write(status="error", stage="error", error=str(e)[:400])
        print(json.dumps({"ok": False, "error": str(e)[:400]}), file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
