from pathlib import Path
import json
ROOT = Path(__file__).resolve().parents[2] / 'prompts'
REGISTRY = json.loads((ROOT / 'registry.json').read_text())
VERSION = REGISTRY['version']

def role_prompt(role):
    entry = next(r for r in REGISTRY['roles'] if r['id'] == role)
    return (ROOT / entry['prompt_file']).read_text()

OUTPUT_SCHEMAS = json.loads((ROOT / 'output-schemas.json').read_text())

RUNTIME_RULES = json.loads((ROOT / 'runtime-rules.json').read_text())
MEDIA_INSTRUCTION = RUNTIME_RULES['media']
STAGE_INSTRUCTIONS = RUNTIME_RULES['stages']


def story_common():
    from .research import writing_policy
    return RUNTIME_RULES['story_common'] + writing_policy()


def prompt_catalog():
    from . import learning_methods, teacher_guidance
    from .codex_engine import EXECUTION_RULES
    from .daily_routes import EXTRACTION_SCHEMA
    from . import story_pipeline
    entries=[]
    inputs={
        'media':'匿名人物编号、去标识画面及时间点、机器转写、教师补充和观察方法',
        'notice':'本名幼儿已校验事实、允许使用的原话、活动选项、写作案例和方法',
        'recognize':'本名幼儿事实、注意草稿、罗盘观测点与出处、工作流规则和研判方法',
        'respond':'事实、注意、识别结果、允许使用的原话、保教参考和支持方法',
        'assemble':'三个已校验阶段、身份与日期、素材来源、版本与授权',
        'coordinator':'教师明确选择的任务类型、班级、观察对象、日期和素材',
        'daily':'脱敏教师原话、班内编号、允许修改的生活字段',
        'research':'最多100条仍授权且已确认的观察事实与线索、教师交办、保教及教研方法参考',
    }
    for role in REGISTRY['roles']:
        identifier=role['id'];text=role_prompt(identifier)
        if identifier=='research':
            text+='\n'+teacher_guidance.PROMPT+'\n'+learning_methods.PROMPT
        original={}
        if identifier in story_pipeline.ORIGINAL_IDS:
            original={'source_text':story_pipeline.source_text(identifier),
                      'bindings':story_pipeline.BINDINGS[identifier]}
            if identifier=='respond':
                text=story_pipeline.response_prompt()
            elif identifier!='assemble':
                text=story_pipeline.execution_prompt(identifier)
            if identifier in {'recognize','respond'}:
                original['joint_order']=story_pipeline.JOINT_ORDER
            if identifier in story_pipeline.VIDEO_WRITING:
                text += '\n\n视频写作约定\n' + story_pipeline.VIDEO_WRITING[identifier]
            elif identifier == 'media':
                from .full_video import PROMPT
                text += '\n\n整段视频取证约定\n' + PROMPT
        entries.append({**role,'prompt_text':text,'inputs':inputs[identifier],
            'schema':EXTRACTION_SCHEMA if identifier=='daily' else OUTPUT_SCHEMAS.get(identifier),
            'model':story_pipeline.model_for(identifier),**original,
            'execution_kind':'程序规则' if role['engine']=='program' else 'AI业务提示词'})
    return {'version':story_pipeline.VERSION,'execution_rules':EXECUTION_RULES,'roles':entries,
        'note':'原稿保留扣子导出文字。运行版把节点变量换成当前输入字段，另附本次脱敏材料和罗盘依据。'}
