"""Publish and read back the approved Oxygen Classroom knowledge collection."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import sqlite3
import sys

from dotenv import dotenv_values
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
WORKSPACE = 'nb9XJyK6w5nbOzyA'
DIRECTORIES = {
    '观察与成长': ('指领性罗盘', '3-6岁发展指南', '循证观察方法', '教师支持策略'),
    '托班回应性照护': ('米芽班生活日志规范', '杭州回应性照护案例', '安全合规与保教指引', '照护月历'),
    '教研与合规': ('评估指南与合规底线', '杭州教研操作指引'),
    '班本资料': ('本班班本资料', '本班教研积累'),
}
BOOK = '0—3岁婴幼儿发展与回应式课程设计'
RESEARCH = '运动、感知与脑发展'
RESEARCH_NOTES = (
    ('脑可塑性与早期经验', 'National Research Council & Institute of Medicine，2000，第8章',
     'https://www.nationalacademies.org/read/9824/chapter/12',
     '发展神经科学综述；覆盖早期脑发育与持续的可塑性，未检验某一托班游戏。'
     '记录孩子在熟悉关系和变化环境中的真实经历，用连续观察检验教师对行为的理解。'),
    ('动作、感知与环境', 'Adolph & Robinson，2015，Motor Development',
     'https://onlinelibrary.wiley.com/doi/10.1002/9781118963418.childpsy204',
     '动作发展研究综述；覆盖婴幼儿到儿童的动作、身体条件与任务环境。'
     '推车卡住、换方向、改变双手位置，可以作为动作适应的观察线索。记录坡度、材料、成人协助和每次尝试；换了环境需重新观察。'),
    ('24–36个月幼儿的交替动作', 'Schröer、Cooper 与 Mareschal，2022，Infancy',
     'https://doi.org/10.1111/infa.12494',
     '研究对70名24–36个月幼儿安排左右交替投币，另用游戏测量工作记忆和运动能力。'
     '这两项指标分别与任务表现有关。教学观察可记录孩子如何完成多步动作、在何处改变顺序，以及是否有成人示范。'),
    ('12个月婴儿的步行经验与脑电', 'Corbetta、Friedman 与 Bell，2014，Frontiers in Psychology',
     'https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2014.00245/full',
     '研究按步行经验比较约12个月婴儿，测量静息脑电、伸手动作和步行表现。'
     '研究提供不同步行阶段与部分脑电指标关联的背景。用于教研讨论，照护记录应表述为所见姿势、停顿或动作调整。'),
)

STAR_GUIDE = """## 动作与探索

孩子推车遇阻、停下看车轮、改向或再尝试时，先记录材料、动作顺序和当时的成人协助。可提供稳定空间和供选择的路径，跟随孩子发出的信号。下一次观察孩子是否在相似情境里再次改变方向。出处：第10章「运动学习与发展」、第13章「促进积极游戏和运动发展的机会」。

## 入托分离与哭闹

记下哭闹开始的情境、孩子与成人的距离、靠近或回避的动作。由熟悉的成人接应，保留简短可预测的告别过程，等待孩子选择靠近或继续观察。回看孩子何时恢复探索，以及成人做了什么。出处：第6章「情感学习与发展」、第13章「一日常规、环境和机会」、第14章「尊重、反思与联系」。

## 进餐转头与自主取勺

分别记录转头、推碗、伸手等可见信号。成人可以暂停递勺、留出等待时间，观察孩子是否通过动作或发声表示继续或结束。下一次记录等待后的真实反应。出处：第13章回应式进食常规、第4章「观察的力量」。

## 从现场事实写到 STAR

S 写发生的情境和材料。T 写能核对的信号，由教师确认可能的意图。A 分开记录建议和教师实际做法。R 记录实际反应与下一次可观察的问题。保留证据定位和出处。出处：第4章「观察的力量」、第14章「尊重、反思与联系」。"""


@dataclass(frozen=True)
class Document:
    key: str
    title: str
    body: str
    folder: str = ''


def cli(*args, content=None):
    result = subprocess.run(['dws', *args, '--format', 'json'], input=content,
                            capture_output=True, text=True, timeout=160)
    try:
        payload = json.loads(result.stdout)
    except ValueError:
        raise RuntimeError(f'DWS 未返回结构化回执：{args[:2]}') from None
    if result.returncode or payload.get('ok') is False or payload.get('status') in ('failure', 'partial_success'):
        error = payload.get('error') or {}
        raise RuntimeError(f'DWS {args[:2]}：{error.get("message") or payload.get("outcome") or payload.get("status")}')
    return payload


def list_nodes(parent=''):
    args = ['wiki', '+node-list', '--workspace', WORKSPACE, '--page-all']
    if parent:
        args += ['--folder', parent]
    payload = cli(*args)['data']
    if payload.get('autoPageComplete') is not True or payload.get('hasMore'):
        raise RuntimeError('钉钉目录分页未完成')
    return payload['nodes']


def by_title(nodes, title):
    matches = [n for n in nodes if n.get('name') == title]
    if len(matches) > 1:
        raise RuntimeError(f'存在重名条目：{title}')
    return matches[0] if matches else None


def folder(parent, title):
    node = by_title(list_nodes(parent), title)
    if node is None:
        args = ['wiki', '+node-create', '--workspace', WORKSPACE, '--name', title, '--type', 'folder']
        if parent:
            args += ['--folder', parent]
        cli(*args)
        node = by_title(list_nodes(parent), title)
    if not node or node.get('type') != 'folder':
        raise RuntimeError(f'目录核对失败：{title}')
    return node['nodeId']


def chapters(path):
    raw = path.read_text(encoding='utf-8-sig')
    marks = list(re.finditer(r'^## (第(\d+)章 .+)$', raw, flags=re.M))
    if [int(m[2]) for m in marks] != list(range(1, 17)):
        raise ValueError('整理稿的16章未能按顺序定位')
    for index, mark in enumerate(marks):
        body = raw[mark.end():marks[index + 1].start() if index + 1 < len(marks) else len(raw)]
        body = re.sub(r'(?m)^\s*(?:P Pearson|© Pearson|\d{1,3}\s*/\s*\d{1,3})\s*$', '', body)
        body = re.sub(r'(?<=[\u3400-\u9fff])\n(?=[\u3400-\u9fff])', '', body)
        body = re.sub(r'\n{3,}', '\n\n', body).strip()
        yield Document(f'book-{index + 1:02d}', mark[1],
                       f'来源：威特莫、彼得森《0—3岁婴幼儿发展与回应式课程设计》，中译本2022，ISBN 978-7-5184-3846-4。\n\n{body}', BOOK)


def collection(config, book_path):
    from app.skills_center import _collect_all_kb_documents, list_class_skills

    db_uri = Path(config['DATABASE_URL'].removeprefix('sqlite:///')).resolve().as_uri() + '?mode=ro'
    def connect_readonly():
        conn = sqlite3.connect(db_uri, uri=True)
        conn.execute('PRAGMA query_only=ON')
        return conn

    with Session(create_engine('sqlite://', creator=connect_readonly)) as db:
        roles = list_class_skills(db, config['AITABLE_CLASS_ID'])
        groups = {group for role in roles for group in role['mounted_kb_groups']}
        entries = {d['id']: d for d in _collect_all_kb_documents(db, config['AITABLE_CLASS_ID'])
                   if groups & {d['group'], *d.get('alt_groups', [])}}
    if set(group for names in DIRECTORIES.values() for group in names) != groups:
        raise RuntimeError('配置中的岗位挂载与归档目录不同，请先核对')
    docs = []
    for directory, names in DIRECTORIES.items():
        for name in names:
            sections = []
            for ident, doc in entries.items():
                if name == doc['group']:
                    sections.append(f'## {doc["title"]}\n\n来源编号：`{ident}`\n\n出处：{doc["source"]}\n\n{doc["body"]}')
                elif name in doc.get('alt_groups', []):
                    sections.append(f'- {doc["title"]} · 来源编号 `{ident}` · 正文见「{doc["group"]}」')
            docs.append(Document('group-'+name, name, '\n\n'.join(sections) or '本组供班级教师补充资料。', directory))
    docs.extend(chapters(book_path))
    docs.append(Document('star-guide', '托班 STAR 应用摘记', STAR_GUIDE, BOOK))
    for index, (title, ref, url, summary) in enumerate(RESEARCH_NOTES, 1):
        docs.append(Document(f'research-{index}', title, f'出处：{ref}\n\n原文：{url}\n\n## 可用于教研的证据\n\n{summary}', RESEARCH))
    index_text = f'覆盖 {len(groups)} 个挂载分组、{len(entries)} 条既有知识。\n\n'
    index_text += '\n'.join(f'- {role["name"]}：{"、".join(role["mounted_kb_groups"])}' for role in roles)
    return [*docs, Document('index', '按岗位查找知识', index_text)]


def atomically_save(target, snapshot):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=target.parent, delete=False) as out:
        json.dump(snapshot, out, ensure_ascii=False)
        temporary = Path(out.name)
    temporary.replace(target)


def read_document(node):
    result = cli('doc', '+fetch', '--node', node, '--scope', 'full')
    content = result.get('content', {})
    if result.get('complete') is not True or not content.get('markdown', '').strip():
        raise RuntimeError('未能完整读回钉钉正文')
    return content


def publish(docs, target):
    root = {name: folder('', name) for name in DIRECTORIES}
    root.update({name: folder(root['托班回应性照护'], name) for name in (BOOK, RESEARCH)})
    manifests = {}
    nodes_by_parent = {ident: list_nodes(ident) for ident in ('', *root.values())}
    for doc in docs:
        parent = root.get(doc.folder, '')
        node = by_title(nodes_by_parent[parent], doc.title)
        if node is None:
            location = ('--folder', parent) if parent else ('--workspace', WORKSPACE)
            try:
                cli('doc', '+create', '--name', doc.title, '--content', '-', *location, content=doc.body)
            except (RuntimeError, subprocess.TimeoutExpired):
                # Some writes lose their response after the node has committed. Only read it back.
                nodes_by_parent[parent] = list_nodes(parent)
                if not by_title(nodes_by_parent[parent], doc.title):
                    raise
            nodes_by_parent[parent] = list_nodes(parent)
            node = by_title(nodes_by_parent[parent], doc.title)
        if not node or node.get('extension') != 'adoc':
            raise RuntimeError(f'在线文档核对失败：{doc.title}')
        content = read_document(node['nodeId'])
        body = content['markdown']
        markers = re.findall(r'来源编号：?`([^\n`]+)`', doc.body)
        if len(body) < len(doc.body) * .80 or any(marker not in body for marker in markers):
            raise RuntimeError(f'正文未完整读回：{doc.title}')
        manifests[doc.key] = {'id': node['nodeId'], 'title': doc.title, 'group': doc.folder,
                              'url': content.get('docUrl') or node.get('url'), 'body': body,
                              'version': sha256(body.encode()).hexdigest()}
        print(f'已读回 {doc.title}', flush=True)
    atomically_save(target, {'workspace': WORKSPACE, 'documents': manifests})


def refresh(target):
    snapshot = json.loads(target.read_text())
    if snapshot['workspace'] != WORKSPACE:
        raise RuntimeError('知识空间与索引配置不一致')
    for document in snapshot['documents'].values():
        body = read_document(document['id'])['markdown']
        document.update(body=body, version=sha256(body.encode()).hexdigest())
    atomically_save(target, snapshot)


def link_catalog(target):
    snapshot = json.loads(target.read_text())
    documents = snapshot['documents']
    for key, doc in documents.items():
        if key == 'index':
            names = [name for groups in DIRECTORIES.values() for name in groups]
        elif key.startswith('group-'):
            names = list(dict.fromkeys(re.findall(r'正文见「([^」]+)」', doc['body'])))
        else:
            continue
        heading = '本组引用的正文入口' if key != 'index' else '按分组打开知识'
        current = read_document(doc['id'])['markdown']
        if not names or heading in current:
            continue
        links = '\n'.join(f'- [{name}]({documents["group-"+name]["url"]})' for name in names)
        try:
            cli('doc', '+update', '--node', doc['id'], '--command', 'append', '--content', '-', '--yes',
                content=f'\n\n## {heading}\n\n{links}')
        except (RuntimeError, subprocess.TimeoutExpired):
            pass
        updated = read_document(doc['id'])['markdown']
        if heading not in updated or any(doc_url not in updated for doc_url in
                                         (documents['group-'+name]['url'].split('?')[0] for name in names)):
            raise RuntimeError(f'链接未读回：{doc["title"]}')
        doc.update(body=updated, version=sha256(updated.encode()).hexdigest())
        print(f'已核对文档链接 {doc["title"]}', flush=True)
    atomically_save(target, snapshot)


def main():
    os.chdir(ROOT)
    parser = argparse.ArgumentParser()
    parser.add_argument('--book', type=Path)
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--link-catalog', action='store_true')
    parser.add_argument('--target', type=Path, default=ROOT / '.runtime/oxygen-knowledge.json')
    args = parser.parse_args()
    if args.link_catalog:
        link_catalog(args.target)
    elif args.refresh:
        refresh(args.target)
    elif args.book:
        publish(collection(dotenv_values(ROOT / '.runtime/formal.env', interpolate=False), args.book), args.target)
    else:
        parser.error('请提供 --book、--refresh 或 --link-catalog')


if __name__ == '__main__':
    main()
