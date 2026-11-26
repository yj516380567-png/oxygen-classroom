"""Install fixed, hash-verified local vision models; never runs during a user request."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import urllib.request

from app.config import settings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--include-face", action="store_true")
    options = parser.parse_args()
    manifest = json.loads((Path(__file__).parent / 'vision-models.json').read_text())
    root = settings().vision_models_path.resolve()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    models = list(manifest['models'])
    if options.include_face:
        models.append(manifest['optional_face_model'])
    for item in models:
        target = root / item['filename']
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == item['sha256']:
            continue
        url = f"https://media.githubusercontent.com/media/opencv/opencv_zoo/{manifest['opencv_commit']}/models/{item['directory']}/{item['filename']}"
        with urllib.request.urlopen(url, timeout=120) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != item['sha256']:
            raise RuntimeError('Model checksum mismatch: ' + item['name'])
        temporary = target.with_suffix('.tmp')
        temporary.write_bytes(data)
        temporary.chmod(0o600)
        os.replace(temporary, target)
        print(item['name'], 'verified')
    # RapidOCR ships its ONNX weights inside the pinned wheel. Record and verify them.
    import rapidocr
    package = Path(rapidocr.__file__).parent
    models = sorted(package.rglob('*.onnx'))
    if not models:
        raise RuntimeError('The pinned RapidOCR package did not provide offline models')
    record = {str(p.relative_to(package)): hashlib.sha256(p.read_bytes()).hexdigest() for p in models}
    lock = Path(__file__).parent / 'ocr-models.lock.json'
    if lock.exists() and json.loads(lock.read_text()) != record:
        raise RuntimeError('OCR model checksums differ from the project lock')
    if not lock.exists():
        lock.write_text(json.dumps(record, indent=2) + '\n')
    print('OCR offline models verified')


if __name__ == '__main__':
    main()
