"""Run MLX in its own environment and synthesize short Mandarin narration locally."""
import base64
import contextlib
from functools import lru_cache
import io
import json
from pathlib import Path
import sys

import numpy as np
import soundfile as sf
from mlx_audio.tts.utils import load_model
from mlx_audio.utils import load_audio


@lru_cache(maxsize=4)
def reference(path, text_path, sample_rate):
    return load_audio(path, sample_rate=sample_rate), Path(text_path).read_text().strip()


def main():
    output = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        model = load_model(sys.argv[1])
    for line in sys.stdin:
        try:
            request = json.loads(line)
            ref, words = reference(request["reference"], request["transcript"], model.sample_rate)
            if not words:
                raise ValueError("Missing reference transcript")
            with contextlib.redirect_stdout(sys.stderr):
                chunks = [
                    np.asarray(result.audio).reshape(-1)
                    for result in model.generate(
                        text=request["text"], ref_audio=ref, ref_text=words, lang_code="chinese",
                        max_tokens=700, verbose=False,
                    )
                ]
            if not chunks:
                raise ValueError("Empty audio")
            wav = io.BytesIO()
            sf.write(wav, np.concatenate(chunks), model.sample_rate, format="WAV", subtype="PCM_16")
            result = {"audio": base64.b64encode(wav.getvalue()).decode("ascii")}
        except Exception:
            result = {"error": "synthesis"}
        print(json.dumps(result), file=output, flush=True)


if __name__ == "__main__":
    main()
