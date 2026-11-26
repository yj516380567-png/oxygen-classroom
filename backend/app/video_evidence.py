"""Local recovery of short, teacher-mapped video tracks."""
from bisect import bisect_left
from collections import defaultdict
import copy
import io
from pathlib import Path
import tempfile

from PIL import Image

from . import batch_vision
from .media import Storage, jpeg, read_video_frame, video_timestamps

RADIUS_SECONDS = 6
STEP_SECONDS = 0.75
MIN_VIDEO_FRAMES = 3
MAX_ADDED_PER_VIDEO = 24
MAX_ADDED_PER_CHILD = 4


def nearest(timestamps, target):
    index = bisect_left(timestamps, target)
    return min(timestamps[max(0, index - 1):index + 1], key=lambda time: abs(time - target))


def usable_boxes(person, frames):
    return [entry for entry in person["boxes"] if frames[entry["frame"]].get("analysis_usable", True)]


def find_anchors(people, frames, child_ids):
    anchors = []
    for child_id in child_ids:
        owned = [person for person in people if person.get("child_id") == child_id]
        evidence = [(person, entry) for person in owned for entry in usable_boxes(person, frames)]
        if not 0 < len({frames[entry["frame"]]["time"] for _, entry in evidence}) < MIN_VIDEO_FRAMES:
            continue
        # A larger confirmed view is a better starting point for local tracking.
        evidence = [(person, entry) for person, entry in evidence
                    if not frames[entry["frame"]].get("supplemental")
                    and entry["frame"] not in person.get("supplemented_anchors", ())]
        if not evidence:
            continue
        person, entry = max(evidence, key=lambda pair: pair[1]["box"]["width"] * pair[1]["box"]["height"])
        anchors.append((person, entry))
    return anchors


def continuation(previous, origin, detections):
    """Follow a unique adjacent match and stop at crossings or missing detections."""
    import numpy as np

    box, signature = previous
    matches = [
        (current, appearance) for current, appearance in detections
        if batch_vision.intersection(box, current) >= .35
        and np.dot(signature, appearance) >= .88
        and np.dot(origin, appearance) >= .88
    ]
    if len(matches) != 1:
        return None
    chosen = matches[0][0]
    if any(current is not chosen and batch_vision.intersection(chosen, current) >= .10
           for current, _ in detections):
        return None
    return matches[0]


def around_anchor(anchor, timestamps, read, occupied, child_id):
    start, previous, origin = anchor
    result = {}
    for direction in (-1, 1):
        current = previous
        seen = {start}
        last = start
        for step in range(1, int(RADIUS_SECONDS / STEP_SECONDS) + 1):
            desired = start + direction * STEP_SECONDS * step
            if not timestamps[0] <= desired <= timestamps[-1]:
                break
            time = nearest(timestamps, desired)
            if time in seen:
                continue
            if abs(time - start) > RADIUS_SECONDS or abs(time - last) > STEP_SECONDS * 1.5:
                break
            seen.add(time)
            detections, _ = read(time)
            match = continuation(current, origin, detections)
            if match is None:
                break
            if any(other != child_id and batch_vision.intersection(match[0], box) >= .10
                   for other, box in occupied.get(time, ())):
                break
            result[time] = match[0]
            current, last = match, time
    return result


def spread(values, limit):
    if len(values) <= limit:
        return values
    return [values[round(index * (len(values) - 1) / (limit - 1))] for index in range(limit)]


def supplement(media, child_ids, token):
    """Append new derivatives without changing any existing frame IDs."""
    if media.kind != "video" or not media.privacy_reviewed:
        return None
    frames = list(media.frames)
    people = copy.deepcopy(media.people)
    limit = MAX_ADDED_PER_VIDEO - sum(bool(frame.get("supplemental")) for frame in frames)
    anchors = find_anchors(people, frames, child_ids) if limit > 0 else []
    if not anchors:
        return None

    storage = Storage()
    existing = {frame["time"] for frame in frames}
    occupied = defaultdict(list)
    for person in people:
        if child_id := person.get("child_id"):
            for entry in person["boxes"]:
                occupied[frames[entry["frame"]]["time"]].append((child_id, entry["box"]))
    proposals = defaultdict(list)
    near = {}
    prefix = f"{media.id}/supplement/{token}/"
    try:
        with tempfile.TemporaryDirectory(prefix="compass-supplement-") as directory:
            source = Path(directory) / ("source" + Path(media.filename).suffix.lower())
            source.write_bytes(storage.read(media.key))
            timestamps = video_timestamps(source)

            def read(time):
                if time not in near:
                    with read_video_frame(source, time) as image:
                        boxes, masks = batch_vision.detect(image)
                        near[time] = ([(box, batch_vision.torso_signature(image, box)) for box in boxes], masks)
                return near[time]

            for person, entry in anchors:
                anchor_frame = frames[entry["frame"]]
                with Image.open(io.BytesIO(storage.read(anchor_frame["raw_key"]))) as image:
                    signature = batch_vision.torso_signature(image.convert("RGB"), entry["box"])
                anchor = (anchor_frame["time"], (entry["box"], signature), signature)
                for time, box in around_anchor(anchor, timestamps, read, occupied, person["child_id"]).items():
                    proposals[time].append((person, box))
                person["supplemented_anchors"] = [*person.get("supplemented_anchors", ()), entry["frame"]]

            # If two separately named tracks lead to the same box, discard both chains.
            conflicted = set()
            for matches in proposals.values():
                for index, (person, box) in enumerate(matches):
                    for other, other_box in matches[index + 1:]:
                        if person["child_id"] != other["child_id"] and batch_vision.intersection(box, other_box) >= .10:
                            conflicted.update([person["id"], other["id"]])

            candidates = defaultdict(list)
            for time, matches in sorted(proposals.items()):
                if time in existing or any(abs(time - known) < .15 for known in existing):
                    continue
                for person, box in matches:
                    if person["id"] not in conflicted:
                        candidates[person["id"]].append((time, person, box))
            selected = defaultdict(list)
            groups = [spread(values, MAX_ADDED_PER_CHILD) for values in candidates.values()]
            for index in range(MAX_ADDED_PER_CHILD):
                for group in groups:
                    if index < len(group):
                        time, person, box = group[index]
                        if time in selected or len(selected) < limit:
                            selected[time].append((person, box))

            for time, marks in sorted(selected.items()):
                _, masks = read(time)
                fraction = batch_vision.visible_fraction(masks)
                if fraction < .04:
                    continue
                frame = {"time": time, "raw_key": f"{prefix}{len(frames)}-raw.jpg",
                         "safe_key": f"{prefix}{len(frames)}-safe.jpg", "masks": masks,
                         "visible_fraction": fraction, "analysis_usable": True,
                         "supplemental": True, "privacy_method": "local-supplement-yolox-yunet-rapidocr"}
                with read_video_frame(source, time) as image:
                    storage.put(frame["raw_key"], jpeg(image), "image/jpeg")
                batch_vision.label_safe_frame(frame, marks)
                for person, box in marks:
                    person["boxes"].append({"frame": len(frames), "box": box})
                frames.append(frame)
    except Exception:
        storage.delete_prefix(prefix)
        raise
    return frames, people, prefix
