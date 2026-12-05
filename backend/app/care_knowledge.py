"""Search the last fully read-back version of the Oxygen Classroom wiki."""
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re
import tempfile
from threading import Lock

from .config import settings

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT = ROOT / '.runtime' / 'oxygen-knowledge.json'
_refresh_lock = Lock()
CARE_GROUPS = frozenset({'米芽班生活日志规范', '杭州回应性照护案例', '安全合规与保教指引', '照护月历'})
SCENE_TERMS = {
    '进餐': '进食 自主进餐 转头推碗 饥饱 勺子 进餐常规',
    '入托与过渡': '分离焦虑 过渡 告别 入托 接应 熟悉成人',
    '情绪与安抚': '哭闹 安抚 分离焦虑 调节 关系 3R',
    '午睡与起床': '入睡常规 午睡 过渡 睡眠',
    '如厕与清洁': '如厕 换尿布 洗手 清洁',
    '同伴交往': '同伴 轮流 交往 伸手 轮流 沟通',
    '游戏与交流': '游戏 探索 感知 动作 轮流 非言语交流',
}


def snapshot_for(class_id):
    if not class_id or class_id != settings().aitable_class_id or settings().app_mode == 'demo':
        return {}, None
    try:
        version = SNAPSHOT.stat().st_mtime_ns
        return read_snapshot(version), version
    except (OSError, ValueError, TypeError):
        return {}, None


@lru_cache(maxsize=2)
def read_snapshot(_version):
    manifest = json.loads(SNAPSHOT.read_text(encoding='utf-8'))
    if manifest.get('workspace') != 'nb9XJyK6w5nbOzyA':
        return {}
    return manifest.get('documents', {})


def status(class_id):
    docs, version = snapshot_for(class_id)
    return {
        'indexed_at': datetime.fromtimestamp(version / 1e9, timezone.utc).isoformat() if version else None,
        'documents': [{key: doc[key] for key in ('id', 'title', 'url', 'version')} for doc in docs.values()],
    }


def refresh(class_id, teacher):
    from . import dingtalk_bridge as dws

    if not _refresh_lock.acquire(blocking=False):
        raise dws.BridgeError('知识索引正在更新')
    try:
        current, _ = snapshot_for(class_id)
        if not current:
            raise dws.BridgeError('知识库尚未初始化')
        profile = dws.inspect_identity(teacher)['profile']
        docs = {}
        for key, entry in current.items():
            receipt = dws.run_dws(teacher.id, ['doc', '+fetch', '--node', entry['id'], '--scope', 'full'],
                                  profile=profile, timeout=20)
            content = receipt.get('content', {})
            text = content.get('markdown')
            if (receipt.get('complete') is not True or content.get('nodeId') != entry['id']
                    or not isinstance(text, str) or not text.strip()):
                raise dws.BridgeError(f'未能完整读回「{entry["title"]}」，继续使用上一版索引')
            docs[key] = {**entry, 'body': text, 'version': sha256(text.encode()).hexdigest()}
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=SNAPSHOT.parent, delete=False) as output:
            json.dump({'workspace': 'nb9XJyK6w5nbOzyA', 'documents': docs}, output, ensure_ascii=False)
            changed = Path(output.name)
        changed.replace(SNAPSHOT)
        return status(class_id)
    finally:
        _refresh_lock.release()


def terms(text):
    for word in re.findall(r'[\u3400-\u9fff]+|[a-zA-Z0-9]+', text.lower()):
        if word.isascii():
            yield word
        else:
            for size in (2, 3):
                yield from (word[i:i + size] for i in range(len(word) - size + 1))


def paragraphs(text):
    chapter = ''
    for part in re.split(r'\n\s*\n', text):
        part = part.strip()
        if not part:
            continue
        heading = re.match(r'^#{1,6}\s+([^\n]+)\n?', part)
        if heading:
            chapter = heading[1].strip()
            part = part[heading.end():].strip()
        if not part or part.startswith(('来源编号', '出处：', '原文：')) or ('· 来源编号' in part and part.startswith('- ')):
            continue
        for offset in range(0, len(part), 420):
            yield chapter, part[max(0, offset - 60):offset + 420]


@lru_cache(maxsize=2)
def indexed(version):
    return {
        key: [(heading, text, set(terms(heading)), set(terms(text)))
              for heading, text in paragraphs(doc['body'])]
        for key, doc in read_snapshot(version).items() if key != 'index'
    }


def search(class_id, query, *, scene='', age='', groups=None, limit=5):
    docs, version = snapshot_for(class_id)
    if not version or not docs:
        return []
    base = set(terms(query))
    nearby = set(terms(scene + ' ' + SCENE_TERMS.get(scene, '')))
    if re.search('卡住|推车|改向|换方向|车轮|斜坡', query):
        nearby |= set(terms('推车 遇阻 动作适应 改变方向 感知 探索'))
    found = []
    for key, chunks in indexed(version).items():
        group = key.removeprefix('group-') if key.startswith('group-') else '照护月历'
        if groups is not None and group not in groups and (key.startswith('group-') or not CARE_GROUPS.intersection(groups)):
            continue
        if key == 'research-3' and age not in ('', '24—36个月', '未填写'):
            continue
        if key == 'research-4' and age not in ('', '12—23个月', '未填写'):
            continue
        doc = docs[key]
        best = 0
        hit = None
        for index, (section, text, heading_terms, body_terms) in enumerate(chunks):
            matched = base & (heading_terms | body_terms)
            expands = nearby & (heading_terms | body_terms)
            score = len(matched) * 2 + len(expands) * .6 + len(base & heading_terms)
            if not matched and not expands:
                continue
            if key == 'star-guide':
                score += 5
            if score > best:
                best = score
                hit = {'id': f'{doc["id"]}:{index}', 'title': doc['title'], 'section': section,
                       'source': section or doc['title'], 'url': doc['url'], 'excerpt': text,
                       'version': doc['version'], 'group': group, 'score': round(score, 2),
                       'custom': False, 'mounted': True, 'matched_terms': sorted(matched)[:5]}
        if hit:
            found.append(hit)
    return sorted(found, key=lambda item: item['score'], reverse=True)[:limit]
