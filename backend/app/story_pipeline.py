"""The original Coze prompt source and the web workflow's explicit bindings."""
import hashlib
import json
from pathlib import Path
import re

from . import learning_methods, teacher_guidance
from .agent_prompts import OUTPUT_SCHEMAS, MEDIA_INSTRUCTION, STAGE_INSTRUCTIONS
from .config import settings
from .research import ETHICS_BLOCK

VERSION = 'compass-office-2.2'
_PROMPT_FILE = Path(__file__).resolve().parents[2] / 'prompts/original/prompts.json'
ORIGINAL = json.loads(_PROMPT_FILE.read_text())['prompts']
ORIGINAL_IDS = {'media': '111095', 'notice': '124188', 'recognize': '159581', 'respond': '105122', 'assemble': '181657'}
BINDINGS = {
    'media': {'input': '匿名证据 sources 与附带图帧', 'input_text': '对象编号 focus_person_ids 与教师观察说明 teacher_notes'},
    'notice': {'input': '本名幼儿的 facts', 'data': '本名幼儿的 facts', 'input_text': '本名幼儿的 facts',
               'child_name': '当前匿名观察对象', 'output': '媒师傅的可核对事实 facts'},
    'recognize': {'notice': '实师傅的 attention.notice', 'output1': '本名幼儿的 facts'},
    'respond': {'input': '实师傅的 attention.notice', 'output': '本名幼儿的 facts',
                'output2': '识主任先生成的 recognition'},
    'assemble': {'class': '登记班级', 'time': '观察日期', 'name': '登记幼儿姓名',
                 'notice_content': '已核验的注意', 'understanding': '已核验的识别', 'echo': '已核验的回应'},
}

# Only these platform tokens are translated. Paragraphs, ordinary brackets and examples remain source text.
_VARIABLE = re.compile(r'\{\{\s*(\w+)\s*\}\}')
_LIBRARY = re.compile(r'\{#LibraryBlock\b[^}]*#\}(.*?)\{#/LibraryBlock#\}', re.DOTALL)
_CITATION = re.compile(r'\[cite_start\]|\[cite:\s*[\d,\s]+\]')


def source_text(role):
    return ORIGINAL[ORIGINAL_IDS[role]]['prompt']


def bound_text(role):
    def bind(match):
        field = match.group(1)
        if field not in BINDINGS[role]:
            raise ValueError(f'{role} 有未绑定的原工作流变量 {field}')
        return f'「{BINDINGS[role][field]}」'
    text = _VARIABLE.sub(bind, source_text(role))
    text = _LIBRARY.sub(r'\1', text)
    return _CITATION.sub('', text)


JOINT_SCHEMA = {
    'type': 'object',
    'properties': {'recognition': OUTPUT_SCHEMAS['recognize'], 'response': OUTPUT_SCHEMAS['respond']},
    'required': ['recognition', 'response'],
    'additionalProperties': False,
}

JOINT_ORDER = (
    '同一次调用包含两位岗位的原稿。现在写“识别”，将它单独放入 recognition。'
    '基于刚写出的 recognition 再写“回应”，放入 response。'
    'response 的目标必须来自 recognition；两部分在各自字段内返回。'
)
RESPONSE_EVIDENCE_RULE = (
    '回应输出约定：识别有发展线索时，每项支持行动至少对应一条已识别线索。'
    '识别的 interpretations 为空时，supports 必须返回空数组。'
    '可以邀请孩子介绍作品或回顾经历，并在 teacher_notes 提醒老师补充可观察的过程。'
)

_VIDEO_GUARD = (
    'video_evidence 是整段视频中能归给当前幼儿的事实及时间。video_context 提供同一视频从头至尾的'
    '活动场景，包括共享材料、参照物、画面上可见的变化和未归人的操作。它只用于交代情境，'
    '只能用中性主语描述，如“图案册放在一旁”“框里能看到……”。当操作者不明确，不得写成“你摆好”“你对照后改了”。'
    '同步画面支持的清晰语音可以概述为现场提示，用来理解这项活动在比较什么；转写不是引语，不归给儿童或指定成人。'
    '先找关键的前后变化，再选值得写的一条学习主线。不要把每张画面写成独立句。缺证处不要补情节、意图或结果。'
)
VIDEO_WRITING = {
    'notice': _VIDEO_GUARD + (
        '请按照原稿写给孩子听。用材料、参照物和现场提示交代你在做的事，串起不同时间的实际行动与可见变化。'
        '把重复的接触姿势合并。证据充分时，注意约250至400字，始终不超过400字。少量有效事实时短写。'
        'record.fact_ids 选出正文采用的不同时点重要事实。'
        '标题简短自然，交代孩子面对的材料和这一段有依据的任务、办法或发现。可以是一句孩子听得懂的问题，'
        '但不是把设想的成功写成结果。不要把拿、碰、一手托住等局部姿势当作整件事的标题。'
    ),
    'guidance': _VIDEO_GUARD + (
        '识别约200字，解释孩子的办法为何有用，结合不同时点的关键事实。'
        '如可证实孩子比较参照物或改变摆法，优先核对探究线索。仅有图案参照和比较提示时，'
        '可以交代活动提供的学习机会，不能据此断定孩子已经会比较。手部配合只在确为本次学习重点时解读。'
        '回应约100字，用孩子听得懂的邀请承接本次发现。教师的1至2项支持行动写出具体材料或提问，并写明下次可观察什么。'
    ),
    'recognize': _VIDEO_GUARD + '识别约200字，解释孩子采用的办法和学习价值，证据充分时引用不同时间点的事实。',
    'respond': _VIDEO_GUARD + '回应约100字，以邀请口吻提出延续本次做法的一小步。支持计划带具体材料与可观察的回访问题。',
}


def model_for(role, selection=None):
    selection_role = 'guidance' if role in {'recognize', 'respond'} else role
    if selection and selection_role in selection:
        return selection[selection_role]
    config = settings()
    return {
        'media': config.codex_media_model,
        'notice': config.codex_notice_model,
        'guidance': config.codex_guidance_model,
        'recognize': config.codex_guidance_model,
        'respond': config.codex_guidance_model,
    }.get(role, '')


def execution_prompt(role, *, include_methods=True):
    """Keep the owner's writing rules and state the already agreed execution contract separately."""
    methods = learning_methods.PROMPT + '\n' if include_methods else ''
    if role == 'media':
        return (methods + '本岗位的交付仅为带来源编号的可核对事实。原稿的写作步骤供理解观察目标，'
                '「注意」由实师傅撰写。网页运行约定如下，输出以 events 结构为准。\n'
                + MEDIA_INSTRUCTION + '\n\n' + ETHICS_BLOCK + '\n\n原岗位提示词\n' + bound_text(role))
    stage = {'notice': 'notice', 'recognize': 'recognition', 'respond': 'response'}[role]
    guard = (
        '原稿的角色、写法及例子供生成使用。已有事实、原话来源和核验过的观测点约束优先于示例。'
        'subject.person_ids 内的编号对应同一个当前观察对象，正文中的“你”专指这个孩子。'
        '共同事件中区分这个孩子与同伴各自的动作，不写出匿名编号。'
        '根据当前资料写，不把示例的动作、原话、天气或心理加入故事。'
        '旧原稿中的罗盘标注由结构化依据承载。儿童可读正文不输出内部来源编号。\n'
    )
    return methods + guard + STAGE_INSTRUCTIONS[stage] + '\n\n' + ETHICS_BLOCK + '\n\n原岗位提示词\n' + bound_text(role)


def joint_prompt():
    return (learning_methods.PROMPT + '\n' + JOINT_ORDER + '\n'
            + execution_prompt('recognize', include_methods=False) + '\n\n'
            + response_prompt(include_methods=False) + '\n\n只返回一个 JSON 对象，顶层为 recognition 和 response。'
               '原稿内的两个输出格式分别适用于对应部分。')


def response_prompt(*, include_methods=True):
    return teacher_guidance.PROMPT + '\n' + RESPONSE_EVIDENCE_RULE + '\n' + execution_prompt('respond', include_methods=include_methods)


def revision(*roles, selection=None):
    # Method notes apply to calls that actually run. Valid checkpoints keep their
    # own snapshots so pending batches can resume across a method-catalog update.
    pieces = {role: [execution_prompt(role, include_methods=False), model_for(role, selection), OUTPUT_SCHEMAS[role]] for role in roles}
    if selection and selection.get('_efforts'):
        pieces['effort'] = {role: selection['_efforts'].get('guidance' if role in {'recognize','respond'} else role) for role in roles}
    if roles == ('recognize', 'respond'):
        pieces['joint'] = [JOINT_ORDER, JOINT_SCHEMA]
    return hashlib.sha256(json.dumps(pieces, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]
