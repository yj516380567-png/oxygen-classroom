"""Versioned working rules from the user's workflow, separate from verified knowledge."""
RULE_VERSION = 'compass-workflow-1.0'
from .research import PROMPT_VERSION
RULE_SOURCE = 'Compass_Lesson_Designer_v1-draft.yaml · 罗盘识别分析师'
DEFINITIONS = {
    '主动': '首先发起、积极响应', '专注': '抗干扰、保持时间长',
    '倾听': '理解他人、吸纳信息', '表达': '讲述清楚、乐意表达',
    '好奇': '被吸引、提问', '探究': '尝试多种方法、形成认识',
    '适应': '群体归属、良好习惯', '自信': '自我挑战、自我认同',
    '动作': '协调灵敏、精细灵活', '情绪': '情绪调节、积极情绪',
    '感受': '感受美好', '表现': '多种形式表现、艺术创造',
}
RULES = [dict(id=f'workflow:{clue}', clue=clue, text=definition,
              source=RULE_SOURCE, version=RULE_VERSION, kind='workflow_rule')
         for clue, definition in DEFINITIONS.items()]
RULE_IDS = {rule['id'] for rule in RULES}
RULE_BY_ID = {rule['id']: rule for rule in RULES}
