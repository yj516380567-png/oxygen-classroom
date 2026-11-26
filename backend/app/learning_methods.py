"""Select source-checked method summaries for each stage of a learning story."""

import json
from pathlib import Path

_CATALOG = json.loads((Path(__file__).parents[1] / 'research-assets/learning-methods.json').read_text())
VERSION = _CATALOG['version']
_ANCHORS = {
    'media': 'observe-context',
    'notice': 'focused-episode',
    'recognize': 'interpret-learning',
    'respond': 'next-opportunity',
    'research': 'curriculum-evidence',
}
PROMPT = (
    'method_notes 按岗位提供学习故事方法归纳。请用对应岗位的 summary 指导本阶段。'
    '行为、结果和原话只取自当前材料已核实的证据。'
    '“注意”只写已经发生的事和可见事实。缺少过程证据时，把未来的回看、讲述、演示和补证邀请放到“回应”或教师提示。'
    '研究观测点和保教参考沿用原有字段。方法归纳、出版信息和内部编号不写入给幼儿朗读的正文。'
)


def context(stage, text):
    anchor = _ANCHORS[stage]
    eligible = [entry for entry in _CATALOG['entries'] if stage in entry['stages']]
    scored = [
        (entry['id'] == anchor, sum(min(len(word), 4) for word in entry['keywords'] if word in text), entry)
        for entry in eligible
    ]
    ranked = sorted(scored, key=lambda row: row[:2], reverse=True)
    return [
        {'id': entry['id'], 'title': entry['title'], 'locator': entry['locator'], 'summary': entry['summary'],
         **_CATALOG['sources'][entry['source_id']], 'kind': 'summary', 'version': VERSION}
        for pinned, score, entry in ranked[:3] if pinned or score
    ]


def library():
    methods = []
    for entry in _CATALOG['entries']:
        source = _CATALOG['sources'][entry['source_id']]
        methods.append({'id':entry['id'],'title':entry['title'],'body':entry['summary'],'locator':entry['locator'],
                        'source':f'{source["author"]} · {source["source"]} · {source["edition"]}',
                        'url':source['url'],'version':VERSION,'stages':entry['stages']})
    return methods, _CATALOG['books']


def preserve_references(analysis, saved):
    """Keep reference and video context snapshots server-owned during review."""
    for key in ('guidance_references', 'method_references', 'video_context'):
        analysis.pop(key, None)
        if saved.get(key):
            analysis[key] = saved[key]
