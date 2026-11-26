"""Source-checked public guidance for teacher actions and curriculum review."""

import json
from pathlib import Path

_CATALOG = json.loads((Path(__file__).parents[1] / 'research-assets/teacher-guidance.json').read_text())
VERSION = _CATALOG['version']
ENTRIES = _CATALOG['entries']
PROMPT = (
    'teacher_guidance 是附带出处的保教参考，只用于理解观察情境、设计支持行动或改进课程。'
    '幼儿行为和原话以本次观察证据为准，罗盘发展线索使用本次证据和罗盘观测点。'
    '参考资料不能作为年龄达标清单、能力分级或单次观察的结论。'
    '建议应说清可调整的环境、材料或教师行为，以及下一次可以观察什么。'
)

_COMMON = {'development:individual', 'quality-indicators:observe'}
_RESEARCH = {'quality:reflection', 'outline:planning', 'quality-indicators:play', 'quality-indicators:materials'}


def context(text, *, class_research=False):
    """Include essential principles, then match the most relevant practical excerpts."""
    pinned = _COMMON | _RESEARCH if class_research else _COMMON
    defaults = [entry for entry in ENTRIES if entry['id'] in pinned]
    matching = []
    for entry in ENTRIES:
        if entry['id'] in pinned:
            continue
        score = sum(min(len(keyword), 4) for keyword in entry['keywords'] if keyword in text)
        if score:
            matching.append((score, entry))
    matching.sort(key=lambda item: item[0], reverse=True)
    selected = defaults + [entry for _, entry in matching[:8 - len(defaults)]]
    return [
        {**{key: value for key, value in entry.items() if key != 'keywords'}, 'version': VERSION}
        for entry in selected
    ]
