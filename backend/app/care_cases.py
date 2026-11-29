"""Hangzhou frontline responsive-care intelligence engine (Phase 1).

Implements the three validated human-in-the-loop opportunities:
1. Five-domain non-verbal observation screening + STAR event draft + multi-hypothesis
   teacher intent confirmation (intent decoding is NEVER outsourced to AI).
2. 7-day continuous care anomaly radar (from daily_records) + non-template pickup
   feedback drafts grounded in real child moments + Shangcheng three-rhythm stats.
3. Hangzhou / West Lake classic toddler care case bank (Failed vs. Successful
   practice comparison) + 1-click STAR / Five-Step Closed-Loop seminar packs.
"""
from __future__ import annotations

from datetime import date, timedelta
import re
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from .agent_models import FeltBoardPin
from .models import Child, DailyRecord, Observation

CARE_DOMAINS = ('社会情感', '认知', '生活', '语言', '动作')

HUMAN_INTENT_BOUNDARY = (
    'AI 仅完成非语言行为初筛、STAR 结构草稿与相似案例检索；'
    '关于「孩子究竟是在探索图式、表达困倦，还是需要安全过渡」的意图解读，必须由熟悉孩子的教师最终确认。'
)

HUMAN_PICKUP_BOUNDARY = (
    '家长需要的不是流水线模板，而是「老师真的懂孩子」的真实感受。'
    '下方草稿仅作记忆提词，请结合离园前那次蹲下来、抱一抱、等两分钟的真实互动微调后再发给家长。'
)

HUMAN_SEMINAR_BOUNDARY = (
    '智能体仅负责整理研讨提纲、检索失败/成功对照案例与归纳策略草稿；'
    '教研现场的深度追问、真实分歧碰撞与专业共识达成，必须由教师团队亲自完成。'
)

DOMAIN_KEYWORDS: dict[str, tuple[str, ...]] = {
    '社会情感': (
        '哭', '抽泣', '眼泪', '抱', '抓衣角', '门框', '分离', '妈妈', '爸爸', '躲',
        '推', '抢', '咬', '打', '同伴', '安抚', '依恋', '情绪', '生气', '委屈', '害羞',
        '站着不动', '退后', '贴墙', '不愿进去', '安抚巾', '小熊', '牵手', '眼神回避',
    ),
    '认知': (
        '窗帘', '包裹', '钻', '盖住', '反复', '开关', '倒来倒去', '排列', '一排', '叠',
        '观察', '盯着', '光影', '声音', '图式', '好奇', '为什么', '探索', '配对', '盖子',
        '塞进', '倾倒', '积木', '镜子', '影子', '专注',
    ),
    '生活': (
        '吃', '饭', '勺', '碗', '菜', '进餐', '喝水', '杯', '午睡', '睡觉', '床', '被子',
        '揉眼', '打哈欠', '翻来覆去', '醒', '尿布', '尿不湿', '如厕', '马桶', '洗手', '脱裤',
        '擦脸', '穿鞋', '饮水', '点心', '大便',
    ),
    '语言': (
        '说', '喊', '叫', '发声', '指着', '指向', '拉衣袖', '摆手', '摇头', '点头',
        '重复', '绘本', '念', '听', '回应', '哭声', '咿呀', '表达', '嘟囔', '眼神看',
    ),
    '动作': (
        '爬', '跑', '走', '蹲', '站', '推车', '搬', '捏', '撕', '抓握', '舀', '端碗',
        '翻身', '踢腿', '挥手', '拍打', '跳', '踮脚', '来回走', '卷', '拉扯', '扶墙',
    ),
}

SCENE_DEFAULT_DOMAINS: dict[str, tuple[str, ...]] = {
    '入托与过渡': ('社会情感', '语言'),
    '进餐': ('生活', '动作'),
    '午睡与起床': ('生活', '社会情感'),
    '如厕与清洁': ('生活', '动作'),
    '情绪与安抚': ('社会情感', '语言'),
    '同伴交往': ('社会情感', '语言'),
    '游戏与交流': ('认知', '动作'),
    '其他': ('社会情感', '认知'),
}

NONVERBAL_PATTERNS: tuple[tuple[str, str], ...] = (
    ('卷窗帘', '反复卷窗帘/布料包裹'),
    ('窗帘', '躲在或拉扯窗帘'),
    ('站着不动', '原地站立静止不动'),
    ('原地站', '原地停顿观望'),
    ('贴着墙', '背靠墙边保持观察距离'),
    ('抓门框', '紧抓门框不松手'),
    ('拉衣角', '轻拉成人衣角求助'),
    ('转头', '转头回避当前刺激'),
    ('推碗', '主动推开餐碗/勺子'),
    ('推勺', '推开递来的勺子'),
    ('揉眼', '揉眼睛/身体疲倦信号'),
    ('打哈欠', '打哈欠/困倦表现'),
    ('翻来覆去', '床铺上反复翻身难入睡'),
    ('安抚巾', '紧抱熟悉安抚物'),
    ('抓紧小熊', '怀抱安抚玩偶寻求安全感'),
    ('躲', '向角落或桌下退缩躲避'),
    ('推人', '伸手推开靠近的同伴'),
    ('抢', '直接上手抓拿同伴手中材料'),
    ('咬', '情绪激动时出现口腔/咬人冲动'),
    ('踢腿', '躺卧时用力蹬腿抗拒'),
    ('扯裤子', '用手抓拉裤腰/尿布提示不适'),
    ('排成一排', '将材料反复整齐排列'),
    ('倒来倒去', '反复倾倒与盛装材料'),
    ('指向', '用手指物伴随目光看向成人'),
    ('指着', '用手指点目标物发起沟通'),
    ('哭声', '出现特定节奏或音调的哭声'),
    ('抽泣', '低声抽泣并观察成人动向'),
    ('盯着', '长时间凝视特定物体或同伴'),
)

CLASSIC_CASES: list[dict] = [
    {
        'id': 'HZ-XH-01',
        'code': '西湖经典案例 · #01',
        'region_tag': '西湖区《胜任力指引》',
        'title': '门边站立不动与反复卷窗帘：是抗拒集体还是包裹图式？',
        'scene': '入托与过渡',
        'age': '18—30个月',
        'domains': ['认知', '社会情感'],
        'keywords': ['窗帘', '包裹', '站着不动', '角落', '集体', '过渡', '躲', '蒙头', '不参与'],
        'behavior_cue': '活动过渡或集体环节时，幼儿站在窗边不动，反复把窗帘布料裹在身上并从缝隙偷看教室。',
        'failed_practice': (
            '直接上前拉开窗帘并牵手把孩子拉回座位，同时催促“别玩窗帘了，大家都在坐好听故事”。'
            '后果：忽视了孩子可能的包裹图式探索或感官减负需要，引发更强烈的哭闹与退缩。'
        ),
        'success_practice': (
            '先停下来观察 30 秒，区分是好奇布料包裹（图式）还是人多嘈杂想躲一躲（困倦/感官过载）；'
            '蹲到窗边轻声描述“你把软软的窗帘裹在身上，在看大家”，递上一条透明纱巾或引导到安静小帐篷，允许孩子按自己的节奏决定何时加入。'
        ),
        'key_phrase': '你喜欢软软的布把自己包起来的感觉呀，老师在旁边陪你看看，等你想去地垫时告诉我。',
        'decode_note': '重点区分「包裹图式探索（眼神明亮、有节奏反复操作）」与「困倦/过载退缩（揉眼、眉头皱起、回避对视）」。',
    },
    {
        'id': 'HZ-XH-02',
        'code': '西湖经典案例 · #02',
        'region_tag': '西湖区《胜任力指引》',
        'title': '晨间紧抓门框大哭：接住告别节奏而非“悄悄溜走”',
        'scene': '入托与过渡',
        'age': '12—23个月',
        'domains': ['社会情感', '语言'],
        'keywords': ['入园', '门框', '哭', '妈妈', '分离', '焦虑', '不松手', '抽泣', '安抚物', '小熊'],
        'behavior_cue': '家长送园交接时，幼儿双手紧抓门框或家长衣领哭喊，视线死死锁定门口。',
        'failed_practice': (
            '趁孩子一转头示意家长“赶紧悄悄溜走”，或用糖果/玩具强行转移并哄骗“妈妈马上去买菜就回来”。'
            '后果：破坏依恋信任，导致孩子整日紧盯门口、不敢投入游戏，次日分离焦虑更重。'
        ),
        'success_practice': (
            '固定熟悉教师接应，请家长执行简短可预测的“三步告别”（抱一抱—说清下午点心后来接—挥手再见）；'
            '教师蹲下接住孩子情绪，允许怀抱自带安抚物在窗边挥手目送，留出两分钟安静陪伴，待呼吸平复再邀请选一件熟悉材料。'
        ),
        'key_phrase': '你想妈妈了对不对？妈妈刚才亲了你，说吃完下午点心就来接你。老师陪你在窗边再挥挥手。',
        'decode_note': '托班幼儿的哭声里包含“确认安全基地”的呼救，清晰可预测的告别比哄骗更能建立安全感。',
    },
    {
        'id': 'HZ-QT-03',
        'code': '钱塘行为解码 · #03',
        'region_tag': '钱塘·行为解码',
        'title': '听懂不同的哭声：生理需求、转换抗拒还是寻求联结？',
        'scene': '情绪与安抚',
        'age': '12—23个月',
        'domains': ['社会情感', '语言'],
        'keywords': ['哭声', '哭闹', '安抚', '抱', '蹲下', '等两分钟', '哼唧', '情绪', '委屈'],
        'behavior_cue': '同一时段多位低龄幼儿哭闹，但有的急促尖锐伴蹬腿，有的断续低哼并反复看向熟悉教师。',
        'failed_practice': (
            '不加区分统一哄劝“别哭了、勇敢一点”，或轮流塞玩具试图立刻止哭。'
            '后果：急促哭闹的生理不适（胀气/湿尿布/困倦）被拖延，而求联结的孩子感觉没被听懂。'
        ),
        'success_practice': (
            '建立“哭声三步解码”：先快查生理信号（体温、尿布、饥饿、困意），再看前 2 分钟情境变化（是否刚被拿走材料或转换太急）；'
            '对生理型先柔和处置，对依恋型蹲下平视、轻拍背部并等待 1—2 分钟让情绪自然落坡。'
        ),
        'key_phrase': '我听见你在哭，先让我摸摸小肚子和尿布，咱们一起找到让你不舒服的地方。',
        'decode_note': '钱塘一线经验：13 个低龄宝宝的哭声各有“密码”，先解码再回应，远胜于盲目止哭。',
    },
    {
        'id': 'HZ-XH-04',
        'code': '西湖经典案例 · #04',
        'region_tag': '西湖区《胜任力指引》',
        'title': '进餐转头推碗却又伸手摸勺：尊重饥饱信号与自主进食意愿',
        'scene': '进餐',
        'age': '12—23个月',
        'domains': ['生活', '动作'],
        'keywords': ['进餐', '推碗', '转头', '勺子', '喂饭', '不吃', '挑食', '自主', '午餐', '点心'],
        'behavior_cue': '老师递勺时幼儿偏头推开，几秒后又自己伸手去抓餐盘边缘的小勺和菜叶。',
        'failed_practice': (
            '担心孩子吃不饱，趁其张嘴快速塞饭，或按住孩子小手说“你弄得到处都是，还是老师喂快一点”。'
            '后果：打断自主进食的内在动机，让餐桌变成拉锯战，久而久之进食量反而下降。'
        ),
        'success_practice': (
            '立刻停下递勺并后撤半步，把带防滑底的小碗和短柄勺摆在顺手位置，实行“双勺法”（孩子一把、老师备用）；'
            '用语言肯定尝试，少量多次盛饭，把“够了/还要”的选择权交回孩子手中。'
        ),
        'key_phrase': '你把我的勺子推开了，是想自己拿小勺试试对吗？这把短勺给你，慢慢舀。',
        'decode_note': '区分“吃饱了（持续推碗、注意力转向离座）”与“想自己来（推开成人勺但盯着碗伸手）”。',
    },
    {
        'id': 'HZ-SC-05',
        'code': '上城一日一志 · #05',
        'region_tag': '上城·五步闭环',
        'title': '连续两天午餐只吃半碗：用三日趋势而非单日催促与家长共探原因',
        'scene': '进餐',
        'age': '24—36个月',
        'domains': ['生活', '社会情感'],
        'keywords': ['进食量', '下降', '连续', '没吃完', '未达到基本量', '胃口', '青菜', '咀嚼'],
        'behavior_cue': '平时能自主吃完一碗饭的幼儿，连续两日午餐只吃几口米饭便把勺子放回碗里，咀嚼速度明显变慢。',
        'failed_practice': (
            '在餐桌上反复催促“再吃三口才能去玩”，或仅在离园时笼统告诉家长“今天不好好吃饭”。'
            '后果：引发餐桌压力与家长焦虑，却漏掉了出牙不适、早餐过晚或轻微积食等真实原因。'
        ),
        'success_practice': (
            '对照近 3 天一日照护日志（晨检、饮水、大便、午睡），先减少单次盛饭量降低心理负担；'
            '离园时用具体事实主动与家长对齐：“平时他能吃大半碗，这两天咀嚼偏慢、只吃软面条，家里这两天出牙或早餐时间有变化吗？”'
        ),
        'key_phrase': '今天米饭先盛一小勺，咱们不着急，你想慢慢嚼还是先喝一口温汤？',
        'decode_note': '单日食量波动属正常生理节律；连续 2 天以上偏离个体基线才是需要家园联动的关键信号。',
    },
    {
        'id': 'HZ-XH-06',
        'code': '西湖经典案例 · #06',
        'region_tag': '西湖区《胜任力指引》',
        'title': '午睡前翻来覆去、抓扯被角：用可预测过渡替代强制闭眼',
        'scene': '午睡与起床',
        'age': '12—23个月',
        'domains': ['生活', '社会情感'],
        'keywords': ['午睡', '翻来覆去', '入睡困难', '揉眼', '被子', '安抚巾', '哭闹', '床', '睡不着'],
        'behavior_cue': '躺上小床后不断翻身坐起、反复摸床栏，眼神游离却又时不时揉眼睛。',
        'failed_practice': (
            '把被子盖严按住肩膀要求“快闭眼睛不许动”，或在床边高频拍打催睡。'
            '后果：身体被束缚诱发警觉反应，孩子反而越拍越清醒甚至哭醒同伴。'
        ),
        'success_practice': (
            '提前 10 分钟调暗光线、放固定轻柔旋律，执行一致的睡前程序（如厕—脱外衣—抱熟悉安抚巾）；'
            '教师侧坐在孩子视线可及处，低声慢拍背部或轻握小手，允许先安静躺着看天花板，不强迫立刻闭眼。'
        ),
        'key_phrase': '窗帘拉好了，教室轻轻的。你可以先抱着小毯子躺着，老师就坐在这里陪你一会儿。',
        'decode_note': '揉眼+翻身常提示“过渡过快导致神经未降速”，降低环境刺激与保持熟悉节律比用力拍睡更有效。',
    },
    {
        'id': 'HZ-LP-07',
        'code': '临平分类干预 · #07',
        'region_tag': '临平·分类干预',
        'title': '换尿不湿时用力踢腿哭闹：预告触碰与把“小选择权”还给孩子',
        'scene': '如厕与清洁',
        'age': '12—23个月',
        'domains': ['生活', '动作'],
        'keywords': ['尿布', '尿不湿', '踢腿', '抗拒', '换尿布', '躺下', '如厕', '拉扯', '清洁'],
        'behavior_cue': '游戏正投入时被突然抱起去换尿不湿，幼儿在护理台用力弓背踢腿、大声抗拒。',
        'failed_practice': (
            '不打招呼直接从背后抱走，两人配合按住双腿“快速换完算了”。'
            '后果：孩子把护理台与“失控、被迫中断游戏”绑定，日后每次换尿布都提前爆发抵触。'
        ),
        'success_practice': (
            '先蹲下进入视线提前预告“我们玩完这一下就去换干爽的尿不湿，小汽车先停在停车场等你”；'
            '护理时让孩子参与一个小步骤（自己选一块新尿不湿、帮着拿湿巾或站立式穿脱拉拉裤），全程温柔告知每一步触碰。'
        ),
        'key_phrase': '小汽车先停在这里等你。我准备帮你换干爽的尿不湿啦，你想自己拿着这块新的吗？',
        'decode_note': '13 个托班孩子每日需换尿不湿三四十次，把“流水线操作”变成“一对一预告+微参与”，恰是最高频的回应性照护契机。',
    },
    {
        'id': 'HZ-XH-08',
        'code': '西湖经典案例 · #08',
        'region_tag': '西湖区《胜任力指引》',
        'title': '排便前躲到书架后抓裤腰：读懂如厕敏感期信号，零羞耻陪伴',
        'scene': '如厕与清洁',
        'age': '24—36个月',
        'domains': ['生活', '社会情感'],
        'keywords': ['如厕', '马桶', '尿裤子', '躲', '裤子', '大便', '洗手', '隐私', '不敢'],
        'behavior_cue': '幼儿突然停下游戏躲到书架角落，表情紧张并反复扯动裤腰，不愿直接坐小马桶。',
        'failed_practice': (
            '当着全班大声问“你是不是又拉裤子啦”，或强行把孩子抱上小马桶要求“不拉出来不许起”。'
            '后果：引发羞耻感与排便恐惧，甚至导致刻意憋便、连续多日无大便。'
        ),
        'success_practice': (
            '轻声靠近低音量询问，保护孩子在同伴面前的隐私；'
            '尊重其当前如厕准备度，先允许穿好裤子或自带熟悉坐便圈熟悉环境，发生尿湿时平静更换并说“湿了换干的就舒服了”。'
        ),
        'key_phrase': '我看到你在拉小裤子，是不是觉得有点胀胀的？咱们悄悄去洗手间看看，不着急。',
        'decode_note': '如厕自主建立在身体觉察与心理安全双重成熟上，保护隐私与零责备是关键底线。',
    },
    {
        'id': 'HZ-XH-09',
        'code': '西湖经典案例 · #09',
        'region_tag': '西湖区《胜任力指引》',
        'title': '建构区抢小车引发推搡：先护安全、双边翻译，再给相似材料',
        'scene': '同伴交往',
        'age': '18—36个月',
        'domains': ['社会情感', '语言'],
        'keywords': ['抢', '推', '打', '冲突', '玩具', '小车', '积木', '同伴', '轮流', '咬'],
        'behavior_cue': '两名幼儿同时拉住一辆木质小车，一方口语尚不流利，举手要推对方并急得大叫。',
        'failed_practice': (
            '远距离大声呵斥“不许推人！快给弟弟道个歉，谁先抢谁就不能玩”，直接没收玩具。'
            '后果：低龄幼儿尚未理解抽象“分享”，贴标签和没收只带来委屈，未教会社交替代方法。'
        ),
        'success_practice': (
            '快速走近蹲下，用手温和护住双方身体边界；分别翻译两人意图（“你想接着推这辆车，你也特别想玩”）；'
            '引导用简单句或手势表达“等一下/轮流”，同时在托班低龄阶段常备 2—3 份同款核心材料，降低零和冲突。'
        ),
        'key_phrase': '手先轻放下来，不推人。你们俩都想要这辆黄色小车，我陪你们看看旁边还有没有一样的小车，或者咱们数到五轮流推。',
        'decode_note': '2 岁左右“推/抢”多为语言滞后于行动意愿的社交萌芽，教师做“情绪翻译官”比做“法官”更有效。',
    },
    {
        'id': 'HZ-LP-10',
        'code': '临平分类干预 · #10',
        'region_tag': '临平·分类干预',
        'title': '兴奋或受挫时突然咬同伴：识别感官口欲/情绪过载的预警前兆',
        'scene': '同伴交往',
        'age': '12—23个月',
        'domains': ['社会情感', '动作'],
        'keywords': ['咬人', '咬', '激动', '抢玩具', '嘴巴', '冲动', '推倒'],
        'behavior_cue': '当空间拥挤或同伴突然靠近其正专注操作的玩具时，幼儿身体紧绷、张嘴凑近同伴手臂。',
        'failed_practice': (
            '情急之下用力拉开并厉声批评“再咬人就没人喜欢你了”，甚至让被咬孩子“咬回去”。'
            '后果：强化羞愧与防御应激，未解决触发源（空间过挤/语言词穷/出牙期咬合需求）。'
        ),
        'success_practice': (
            '立即平和而坚定阻断（“嘴巴不能咬人，咬会痛”），先安抚受伤同伴并冰敷检查；'
            '事后追踪触发前兆（拥挤/疲倦/语言受阻），给孩子预备安全牙胶或教会“停！/我的！”手势，高峰时段由熟悉教师近距离影子陪伴。'
        ),
        'key_phrase': '停一下，不能咬手，这样会痛。你是不想让别人拿你的积木对吗？我们可以伸手说“我的”。',
        'decode_note': '记录每次咬人前 5 分钟的“空间密度 + 生理状态 + 触发物”，连续 3 次就能找到可预防的前置规律。',
    },
    {
        'id': 'HZ-XH-11',
        'code': '西湖经典案例 · #11',
        'region_tag': '西湖区《胜任力指引》',
        'title': '反复把积木装进盒再倒出：看见“容纳/倾倒图式”而非“乱扔玩具”',
        'scene': '游戏与交流',
        'age': '12—23个月',
        'domains': ['认知', '动作'],
        'keywords': ['倒来倒去', '扔', '塞进', '倾倒', '反复', '积木', '盒子', '图式', '倒掉'],
        'behavior_cue': '幼儿连续 15 分钟把筐里的小木块倒在地上、再一把把塞进布袋，对老师示范的“搭高楼”毫无兴趣。',
        'failed_practice': (
            '制止说“怎么老是把积木倒得满地都是，过来跟老师一起搭城堡”。'
            '后果：打断低龄幼儿珍贵的「容纳与倾倒图式（Containing & Transporting）」早期认知建构。'
        ),
        'success_practice': (
            '先安静观察 1 分钟确认这是有目的的反复探索；顺势投放大小不同的软布篮、广口杯、带洞纸箱与轻质软球，'
            '在旁边轻声用丰富词汇描述“倒出来了、又装满啦”，把“乱倒”转化为深度空间与守恒探索。'
        ),
        'key_phrase': '哗啦一下全倒出来了，你又一块一块把它们送回大篮子里，装得满满的！',
        'decode_note': '托班“破坏式”重复行为往往藏着认知图式（包裹、倾倒、排列、轨线），读懂图式就能精准投放材料。',
    },
    {
        'id': 'HZ-QT-12',
        'code': '钱塘行为解码 · #12',
        'region_tag': '钱塘·行为解码',
        'title': '低头默默排列小动物且不看老师：留出“等待轮流”的十秒黄金空白',
        'scene': '游戏与交流',
        'age': '24—36个月',
        'domains': ['认知', '语言'],
        'keywords': ['排成一排', '排列', '不说话', '安静', '专注', '小动物', '轮流', '提问', '等待'],
        'behavior_cue': '幼儿独自把 8 只木质动物按大小排成一长列，手指轻点嘴巴微动，但未主动抬头看成人。',
        'failed_practice': (
            '连珠炮式追问“这是什么动物？什么颜色？有几只？数给老师听！”。'
            '后果：把自主探索变成“考问”，孩子立刻合上材料离开区角。'
        ),
        'success_practice': (
            '轻步坐到同高度一侧，用一句纯描述代替提问（“大象排在最前面，小猫排在后面”），随后刻意安静等待 5—10 秒；'
            '若孩子抬头看过来或发声，再顺着他的关注点做 1 句轻扩展，成为平等的“语言伙伴”。'
        ),
        'key_phrase': '哇，小动物们排成一条长长的队伍，小兔子站在大象后面啦。（停顿等待孩子回应）',
        'decode_note': '回应式语言互动的核心不是“多教多问”，而是“少考问、跟关注、留出等待轮流的空白”。',
    },
    {
        'id': 'HZ-SC-13',
        'code': '上城五步闭环 · #13',
        'region_tag': '上城·五步闭环',
        'title': '午睡醒来发呆拒绝穿鞋：允许“慢开机”而不是催赶全班进度',
        'scene': '午睡与起床',
        'age': '18—36个月',
        'domains': ['生活', '社会情感'],
        'keywords': ['起床', '发呆', '穿鞋', '磨蹭', '起床气', '赖床', '慢', '揉眼'],
        'behavior_cue': '午睡起床音乐响起后，幼儿坐在床沿低头抠袜子一动不动，催促两声后眼眶发红。',
        'failed_practice': (
            '大声比较“你看别的小朋友都穿好喝水啦，就你最慢”，直接把脚塞进鞋里抱走。'
            '后果：触发起床应激哭闹，影响下午点心和集体情绪。'
        ),
        'success_practice': (
            '允许分批温和唤醒，先轻拍肩膀低声打招呼，给 2—3 分钟“慢慢清醒”的缓冲；'
            '蹲下来提供阶梯式合作：“你先伸出左脚还是右脚？老师帮你扶着鞋后跟。”'
        ),
        'key_phrase': '刚醒来眼睛还有点重对吗？咱们先坐着伸个大懒腰，准备好就告诉我先穿哪只鞋。',
        'decode_note': '神经唤醒速度存在显著个体差异，为“慢开机”孩子保留 2 分钟弹性过渡，全班效率反而更高。',
    },
    {
        'id': 'HZ-XH-14',
        'code': '西湖经典案例 · #14',
        'region_tag': '西湖区《胜任力指引》',
        'title': '集体环节突然捂耳朵跑开：区分“不守规则”与“听觉/环境过载”',
        'scene': '情绪与安抚',
        'age': '18—36个月',
        'domains': ['社会情感', '动作'],
        'keywords': ['捂耳朵', '跑开', '吵', '音乐', '声音大', '集体', '发脾气', '躲角落', '感官'],
        'behavior_cue': '律动音乐声量加大、全班齐拍手时，幼儿突然双手捂住耳朵转身跑向图书角软垫。',
        'failed_practice': (
            '把孩子从图书角牵回队伍中央并强调“大家都在跳舞，不可以随便乱跑”。'
            '后果：声音刺激叠加强行拉扯，引发剧烈哭闹或抗拒后续所有音乐活动。'
        ),
        'success_practice': (
            '立刻觉察“捂耳朵”是清晰的听觉过载信号；适度调低音响音量，并在活动室边缘保留“低刺激安静角”（软垫+绘本）；'
            '允许孩子先在外圈安心观看，待其放松后再邀请用轻响乐器（沙蛋/丝巾）自由加入。'
        ),
        'key_phrase': '刚才声音对你来说有点太大了对不对？你可以先在软垫上捂着小耳朵看，老师把音乐调轻一点。',
        'decode_note': '低龄幼儿的“违纪跑开”常是自我保护机制，先调环境再看人，远比要求孩子硬扛更专业。',
    },
]


def extract_nonverbal_cues(text: str, signals: str = '') -> list[str]:
    merged = f'{signals} {text}'.strip()
    found: list[str] = []
    for needle, label in NONVERBAL_PATTERNS:
        if needle in merged and label not in found:
            found.append(label)
        if len(found) >= 5:
            break
    if not found and merged:
        # Fallback: split short clauses looking like observable behaviors
        chunks = [c.strip('，。！？；：、 ') for c in re.split(r'[，。！？；\n]+', merged) if 3 <= len(c.strip()) <= 24]
        found = chunks[:3]
    return found


def classify_domains(scene: str, text: str, extra: list[str] | None = None) -> list[str]:
    scores: dict[str, int] = {d: 0 for d in CARE_DOMAINS}
    for d in SCENE_DEFAULT_DOMAINS.get(scene, ('社会情感',)):
        scores[d] += 2
    for d, kws in DOMAIN_KEYWORDS.items():
        for kw in kws:
            if kw in text:
                scores[d] += 2
    if extra:
        for item in extra:
            if item in scores:
                scores[item] += 3
    ranked = [d for d, sc in sorted(scores.items(), key=lambda x: (-x[1], CARE_DOMAINS.index(x[0]))) if sc >= 2]
    return ranked[:3] if ranked else ['社会情感']


def build_hypotheses(scene: str, text: str, interpretation: str = '', ai_hypotheses: list[str] | None = None) -> list[dict]:
    """Generate 2-3 competing tentative hypotheses so the teacher explicitly confirms intent."""
    hypotheses: list[dict] = []
    seen: set[str] = set()

    def add(label: str, detail: str, check_tip: str):
        key = label.strip()
        if not key or key in seen or len(hypotheses) >= 3:
            return
        seen.add(key)
        hypotheses.append({
            'id': f'h{len(hypotheses) + 1}',
            'label': key,
            'detail': detail.strip(),
            'check_tip': check_tip.strip(),
        })

    # If AI provided multiple distinct hypotheses, place them first (still tentative!)
    if ai_hypotheses:
        for idx, raw in enumerate(ai_hypotheses[:3]):
            clean = str(raw).strip()
            if not clean:
                continue
            if '：' in clean:
                head, tail = clean.split('：', 1)
                add(head[:28], tail, '结合孩子当下的表情、眼神与前后 2 分钟情境现场核实。')
            else:
                add(f'备选假设 {idx + 1}', clean, '通过停顿等待与二次观察验证这一猜想。')

    # Targeted Hangzhou frontline non-verbal cue hypotheses
    if any(k in text for k in ('窗帘', '包裹', '钻', '盖住', '蒙头')):
        add(
            '认知图式 · 包裹/空间探索',
            '可能正在体验“包裹图式”（用柔软布料围裹身体、观察内外空间边界），并非故意抗拒集体。',
            '观察眼神是否明亮、动作是否有节律重复；若递上纱巾是否继续专注操作。',
        )
        add(
            '生理/感官 · 困倦或刺激过载',
            '也可能是午睡前犯困、周围人声偏大，孩子借助窗帘遮挡减少视觉与听觉刺激、自我安抚。',
            '核对今日睡眠时长与是否有揉眼、打哈欠、皱眉躲避对视等信号。',
        )
        add(
            '情绪过渡 · 需要安全缓冲',
            '对当前环节切换尚有不确定感，站在边缘保持可观察距离是在给自己留安全缓冲。',
            '蹲下预告下一步后留出 1—2 分钟等待，看身体是否逐步松弛并靠近。',
        )
    elif any(k in text for k in ('推碗', '转头', '勺', '不吃', '进餐', '吃饭', '午餐')):
        add(
            '自主意愿 · 想自己尝试进食',
            '推开成人递来的勺子，可能不是不想吃，而是想自己握勺、按自己的节奏体验自主进餐。',
            '停下递勺并把短柄勺放在顺手处，观察 10 秒是否伸手抓勺或主动看碗。',
        )
        add(
            '生理节律 · 饱腹感或口腔不适',
            '可能今日饥饱需求较平时偏低，或伴随出牙不适、对某类食物温度/质地暂时敏感。',
            '回看近 3 天进食趋势与早餐时间，先减量试探，不急于催促。',
        )
        add(
            '情绪联结 · 分心或需要熟悉陪伴',
            '餐桌周围声音嘈杂或刚从游戏切换过来尚未过渡完，需要熟悉教师安静坐在一旁稳定节奏。',
            '减少语言催促，观察换到安静靠边位置后进食专注度是否回升。',
        )
    elif any(k in text for k in ('尿布', '尿不湿', '踢腿', '换尿布', '如厕', '马桶')):
        add(
            '自主掌控 · 抗拒突然打断与失控感',
            '正在投入游戏时被突然抱起躺倒，踢腿可能是在抗议“没有预告、身体失去掌控”。',
            '下次提前 1 分钟预告并给孩子一个小参与任务（自己拿尿不湿），看抗拒是否明显减弱。',
        )
        add(
            '身体敏感 · 局部不适或怕凉',
            '护理台偏凉、动作稍急或皮肤轻微发红，可能让孩子对擦拭产生防御反应。',
            '检查皮肤状况与湿巾温度，改用温水或站立式穿脱拉拉裤对比反应。',
        )
    elif any(k in text for k in ('抢', '推', '打', '咬', '冲突', '同伴')):
        add(
            '语言滞后 · 用肢体代替“我也想玩”',
            '低龄幼儿口语表达尚跟不上参与意愿，上手抢或推常是“我也想加入/还没玩够”的直接表达。',
            '帮孩子翻译出短句“我也想玩/等一下”并观察其表情是否由紧张转为松动。',
        )
        add(
            '资源/空间 · 同款材料稀缺或过挤',
            '同一核心玩具仅有一份或区角站位太挤，诱发了低龄幼儿保护领地的本能应激。',
            '在旁边增投 1—2 份相似材料或略拉开空间，验证冲突频次是否下降。',
        )
    elif any(k in text for k in ('午睡', '翻来覆去', '入睡', '揉眼', '起床', '睡')):
        add(
            '节奏过渡 · 神经尚未从游戏降速',
            '饭后直接躺床过渡偏快，虽然困倦但身体还停留在兴奋节奏里，需要可预测的安静仪式。',
            '观察调暗光线 + 熟悉安抚物 + 固定轻拍 3 分钟后呼吸是否变长变沉。',
        )
        add(
            '安全依恋 · 寻找熟悉成人的可见确认',
            '频繁抬头或翻身可能在确认“熟悉的老师还在不在旁边”，需要稳稳的在场感。',
            '侧坐视线可及处、减少频繁走动，看孩子是否逐渐停止张望。',
        )
    else:
        scene_defaults: dict[str, list[tuple[str, str, str]]] = {
            '入托与过渡': [
                ('依恋确认 · 正在确认安全基地', '紧抓门框/哭泣是在表达对家长的依恋与对陌生转换的紧张，需要熟悉教师稳定接应。', '执行可预测的简短告别后，观察 3 分钟内情绪是否出现自然回落。'),
                ('节奏缓冲 · 需要更长预告与观察时间', '先站着不动/贴墙观望是低龄幼儿适应环境的自我保护策略，并非拒绝入班。', '蹲下预告接下来 1 件事，留出不催促的观察空白。'),
            ],
            '情绪与安抚': [
                ('情绪释放 · 需要被接住而非立刻止哭', '哭闹可能是疲倦、思念或小挫折叠加，最先需要熟悉成人的平静在场与共情命名。', '先蹲下等待 1—2 分钟、减少连环发问，看呼吸是否放缓。'),
                ('感官/生理 · 身体不适或环境过载', '光线、音量偏高或饥饿/湿尿布等生理不适，常以情绪烦躁或退缩形式表现。', '快查体温、尿布、饮水与周围声量，排除隐性生理因素。'),
            ],
            '游戏与交流': [
                ('图式探索 · 正在反复验证某种规律', '看似重复甚至“弄乱”的动作（倾倒、排列、包裹）往往是低龄认知图式的自然发展。', '观察孩子眼神是否专注、动作是否有固定顺序，尝试顺势投放同类延展材料。'),
                ('社交萌芽 · 想发起互动但等待成人接球', '指物、回头看或默默靠近，可能是想邀请成人一起看，却需要等待 5—10 秒轮流空间。', '只做一句描述后停顿等待，看孩子是否再次发声或递出材料。'),
            ],
        }
        for label, detail, tip in scene_defaults.get(scene, [
            ('内在发展需求 · 自主探索或节奏表达', '当前外显行为可能是孩子正在用非语言方式表达自己的探索兴趣或活动节奏。', '把可见动作与前后 2 分钟情境连起来看，避免直接下性格结论。'),
            ('环境/生理线索 · 疲倦、过载或过渡偏急', '也需同步排除困倦、饥饿、声量偏大或环节转换过快带来的身体负荷。', '结合今日一日照护日志交叉核对后再定回应策略。'),
        ]):
            add(label, detail, tip)

    if interpretation and len(hypotheses) < 3:
        add('书稿/本次综合线索', interpretation[:180], '请老师结合本班对该幼儿的长期了解，最终勾定或改写你的意图判断。')

    return hypotheses[:3]


def build_star_draft(
    *,
    scene: str,
    age: str,
    question: str,
    signals: str,
    action: str,
    reaction: str = '',
    teacher_intent: str = '',
    followup: str = '',
) -> dict[str, str]:
    s_text = f'{scene}（{age}）：{(question or "现场素材记录").strip()}'
    t_parts = []
    if signals.strip():
        t_parts.append(f'可见行为证据：{signals.strip()}')
    if teacher_intent.strip():
        t_parts.append(f'教师确认意图：{teacher_intent.strip()}')
    else:
        t_parts.append('意图待教师确认（先保留事实，不急于贴标签）')
    a_text = action.strip() or '先蹲下放慢语速，描述可见事实并留出等待回应的空间。'
    r_text = (
        reaction.strip()
        if reaction.strip()
        else f'待补幼儿现场回应；下次重点观察：{followup.strip() or "回应后孩子的动作、眼神与情绪变化。"}'
    )
    return {
        's': s_text[:320],
        't': '；'.join(t_parts)[:360],
        'a': a_text[:360],
        'r': r_text[:320],
    }


def match_cases(
    scene: str,
    text: str,
    domains: list[str] | None = None,
    limit: int = 3,
) -> list[dict]:
    domains = domains or classify_domains(scene, text)
    scored: list[tuple[int, int, dict, list[str]]] = []
    for idx, item in enumerate(CLASSIC_CASES):
        score = 0
        reasons: list[str] = []
        if item['scene'] == scene:
            score += 6
            reasons.append(f'同属「{scene}」高频情境')
        kw_hits = [kw for kw in item['keywords'] if kw in text]
        if kw_hits:
            score += len(kw_hits) * 5
            reasons.append('命中行为线索：' + '、'.join(kw_hits[:3]))
        domain_hits = [d for d in item['domains'] if d in domains]
        if domain_hits:
            score += len(domain_hits) * 2
            if not reasons:
                reasons.append('发展领域一致：' + '、'.join(domain_hits))
        if score == 0:
            score = 1
            reasons.append('托班常见回应性照护对照')
        scored.append((score, -idx, item, reasons))

    scored.sort(key=lambda x: (-x[0], -x[1]))
    results: list[dict] = []
    for score, _neg_idx, item, reasons in scored[:limit]:
        results.append({
            **item,
            'score': score,
            'match_reason': '；'.join(reasons[:2]),
        })
    return results


def browse_cases(scene: str = '', domain: str = '', q: str = '') -> list[dict]:
    items = CLASSIC_CASES
    if scene and scene != '全部':
        items = [c for c in items if c['scene'] == scene]
    if domain and domain != '全部':
        items = [c for c in items if domain in c['domains']]
    q = (q or '').strip()
    if q:
        items = [
            c for c in items
            if q in c['title']
            or q in c['behavior_cue']
            or q in c['failed_practice']
            or q in c['success_practice']
            or any(q in k for k in c['keywords'])
        ]
    return items


def build_seminar_pack(
    *,
    scene: str,
    age: str,
    question: str,
    signals: str,
    teacher_intent: str,
    response: str,
    reaction: str,
    action: str,
    followup: str,
    domains: list[str],
    matched_cases: list[dict],
    child_name: str = '',
    ai_extra: dict | None = None,
) -> dict:
    star = build_star_draft(
        scene=scene,
        age=age,
        question=question,
        signals=signals,
        action=response or action,
        reaction=reaction,
        teacher_intent=teacher_intent,
        followup=followup,
    )
    top_case = matched_cases[0] if matched_cases else CLASSIC_CASES[0]
    subject_label = f'{child_name} · ' if child_name else ''
    title = (ai_extra or {}).get('title') or f'「{subject_label}{scene}」回应性照护 STAR / 五步闭环研讨包'

    contrast_table = [
        {
            'case_code': c['code'],
            'case_title': c['title'],
            'failed': c['failed_practice'],
            'success': c['success_practice'],
            'decode_note': c['decode_note'],
        }
        for c in matched_cases[:3]
    ]

    default_questions = [
        f'【证据核对】回到这段真实记录中，哪些是“亲眼看见的动作/听见的声音”，哪些其实是我们下意识补进去的评价词？',
        f'【意图分歧】针对“{signals[:36] or question[:36]}”，除了“{teacher_intent[:28] or top_case["decode_note"][:28]}”，还有没有别的合理解码？班里三位老师的判断分歧在哪里？',
        f'【成败对照】对比「{top_case["code"]}」的常见失败做法，我们在忙碌的一日流程里最容易在哪个瞬间滑向催促或包办？',
        f'【明日验证】如果明天在相同情境下先“停顿等待 10 秒 + 温和预告”，我们怎么观察孩子的微表情与动作变化来验证策略是否生效？',
    ]
    focus_questions = [q for q in (ai_extra or {}).get('focus_questions', []) if str(q).strip()][:4] or default_questions

    default_strategies = [
        f'先解码再介入：出现“{signals[:24] or scene}”信号时，先留出 10—30 秒观察眼神与身体张力，再决定靠近距离。',
        f'复用成功微动作：{top_case["success_practice"].split("；")[0]}。',
        f'统一班级温暖话术：“{top_case["key_phrase"]}”——主配班与保育员口径保持一致。',
        f'二次追踪闭环：连续 3 天在「回应性照护」补记幼儿实际反应，并在下周班务小会上复盘。',
    ]
    strategy_checklist = [s for s in (ai_extra or {}).get('strategy_checklist', []) if str(s).strip()][:5] or default_strategies

    five_steps = [
        {
            'step': '01',
            'name': '看行为 · 真实片段回放',
            'ai_support': f'已提取五类初筛标签（{" / ".join(domains)}）与 STAR 事实骨架，剔除模糊评价词。',
            'human_lead': '由记录教师口述现场前 2 分钟背景与当下真实体感，全组核对证据。',
        },
        {
            'step': '02',
            'name': '读表征 · 行为解码与分歧追问',
            'ai_support': f'已列出对照解码要点：{top_case["decode_note"]}',
            'human_lead': '重点展开教师间不同解读的追问与交锋（如“图式探索 vs 困倦退缩”），不求立刻统一口径。',
        },
        {
            'step': '03',
            'name': '析策略 · 失败 vs 成功做法对照',
            'ai_support': f'已自动匹配 {len(contrast_table)} 个杭州/西湖区经典对照案例，呈现正反做法与后果对比。',
            'human_lead': '结合本班师幼比、空间动线与孩子气质，讨论哪些成功微动作明天能真正落地。',
        },
        {
            'step': '04',
            'name': '定行动 · 分类干预与家园口径',
            'ai_support': '已起草 4 条可落地的班级微策略与温暖参考话术，供教研组删改定稿。',
            'human_lead': '明确主班/配班/保育员分工，并商定是否需要离园时用具体细节与家长轻沟通。',
        },
        {
            'step': '05',
            'name': '验成效 · 二次观察闭环复盘',
            'ai_support': f'已预设下一次验证观察点：{followup or "回应后幼儿的表情、靠近距离与自主延续行为。"}',
            'human_lead': '3 天后在「待补幼儿回应」补录真实变化，把有效经验沉淀为园本活案例。',
        },
    ]

    return {
        'title': title,
        'framework': '上城区「五步闭环研讨」 × 西湖区 STAR 分组教研',
        'domains': domains,
        'star': star,
        'five_steps': five_steps,
        'contrast_table': contrast_table,
        'focus_questions': focus_questions,
        'strategy_checklist': strategy_checklist,
        'matched_cases': matched_cases[:3],
        'human_boundary': HUMAN_SEMINAR_BOUNDARY,
        'mode': (ai_extra or {}).get('mode', 'structured'),
        'model': (ai_extra or {}).get('model', ''),
    }


# ---------------------------------------------------------------------------
# Opportunity #2: 7-Day Daily Care Continuous Anomaly Radar & Pickup Drafts
# ---------------------------------------------------------------------------

SLEEP_RANK = {
    '2小时以上': 4,
    '1.5至2小时': 3,
    '1至1.5小时': 2,
    '0.5至1小时': 1,
    '未午睡': 0,
}
DISTRESS_EMOTIONS = {'伤心', '焦虑', '哭闹'}
UNSETTLED_SLEEP = {'入睡困难', '翻来覆去', '睡中哭闹'}


def _parse_temp(val: str) -> float | None:
    try:
        t = float(str(val or '').strip())
        return t if 34.0 <= t <= 42.5 else None
    except ValueError:
        return None


def _day_summary_chip(row: DailyRecord) -> dict:
    f = row.fields or {}
    meals = f.get('meals') or {}
    under_meals = [
        name for name, m in meals.items()
        if isinstance(m, dict) and m.get('amount') == '未达到基本量'
    ]
    sleep_dur = str(f.get('sleep_duration') or '')
    sleep_state = list(f.get('sleep_state') or [])
    emotion = list(f.get('emotion') or [])
    health = list(f.get('health') or [])
    temps = [t for t in (_parse_temp(f.get('temperature_morning')), _parse_temp(f.get('temperature_noon'))) if t is not None]
    max_temp = max(temps) if temps else None
    stool = f.get('stool_count')
    return {
        'day': row.day,
        'attendance': row.attendance,
        'under_meals': under_meals,
        'meal_ok': len(under_meals) == 0,
        'sleep_duration': sleep_dur,
        'sleep_rank': SLEEP_RANK.get(sleep_dur, 3),
        'sleep_state': sleep_state,
        'unsettled_sleep': any(s in UNSETTLED_SLEEP for s in sleep_state),
        'emotion': emotion,
        'distress': any(e in DISTRESS_EMOTIONS for e in emotion),
        'health': health,
        'health_abnormal': any(h != '正常' for h in health) or (max_temp is not None and max_temp >= 37.3),
        'max_temp': max_temp,
        'stool_count': stool,
        'notes': (row.notes or '').strip(),
    }


def _consecutive_tail(items: list[dict], predicate) -> int:
    count = 0
    for item in reversed(items):
        if predicate(item):
            count += 1
        else:
            break
    return count


def scan_daily_radar(
    db: Session,
    class_id: str,
    target_day: str | None = None,
    window_days: int = 7,
) -> dict:
    from .care import CareDetail, CareRecord

    window_days = max(3, min(14, int(window_days)))
    if not target_day:
        # Use latest daily record day if present, otherwise today in Asia/Shanghai
        latest = (
            db.query(DailyRecord.day)
            .filter(DailyRecord.class_id == class_id)
            .order_by(DailyRecord.day.desc())
            .first()
        )
        today_str = date.today().isoformat()
        try:
            from datetime import datetime
            today_str = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d')
        except Exception:
            pass
        target_day = latest[0] if latest and latest[0] >= today_str else today_str

    end_d = date.fromisoformat(target_day)
    start_d = end_d - timedelta(days=window_days - 1)
    start_str = start_d.isoformat()

    children = (
        db.query(Child)
        .filter_by(class_id=class_id, consent=True)
        .filter(Child.withdrawn_at.is_(None))
        .order_by(Child.code, Child.name)
        .all()
    )
    daily_rows = (
        db.query(DailyRecord)
        .filter(
            DailyRecord.class_id == class_id,
            DailyRecord.day >= start_str,
            DailyRecord.day <= target_day,
        )
        .order_by(DailyRecord.day.asc())
        .all()
    )
    by_child: dict[str, list[DailyRecord]] = {}
    for r in daily_rows:
        by_child.setdefault(r.child_id, []).append(r)

    care_rows = (
        db.query(CareRecord, CareDetail)
        .outerjoin(CareDetail, CareDetail.record_id == CareRecord.id)
        .filter(
            CareRecord.class_id == class_id,
            CareRecord.deleted_at.is_(None),
            CareRecord.day >= start_str,
        )
        .order_by(CareRecord.day.desc(), CareRecord.created_at.desc())
        .all()
    )
    care_by_child: dict[str, list[CareRecord]] = {}
    pending_reaction_count = 0
    for rec, det in care_rows:
        if not (rec.reaction or '').strip():
            pending_reaction_count += 1
        if det and det.child_id:
            care_by_child.setdefault(det.child_id, []).append(rec)

    # Latest confirmed observation per child for authentic human moments in pickup drafts
    obs_rows = (
        db.query(Observation)
        .filter(
            Observation.class_id == class_id,
            Observation.stage == 'confirmed',
            Observation.deleted_at.is_(None),
        )
        .order_by(Observation.observed_at.desc())
        .limit(120)
        .all()
    )
    latest_obs: dict[str, Observation] = {}
    for ob in obs_rows:
        if ob.child_id and ob.child_id not in latest_obs:
            latest_obs[ob.child_id] = ob

    alerts: list[dict] = []
    steady_children: list[dict] = []
    today_logged = 0

    for child in children:
        rows = by_child.get(child.id, [])
        if any(r.day == target_day for r in rows):
            today_logged += 1
        present_chips = [_day_summary_chip(r) for r in rows if r.attendance == 'present']
        recent_care = care_by_child.get(child.id, [])
        obs = latest_obs.get(child.id)
        recent_moment = ''
        if obs:
            notice_txt = ((obs.analysis or {}).get('story') or {}).get('notice') or obs.notes or ''
            snippet = notice_txt.strip()
            if len(snippet) > 84:
                cut = snippet[:84]
                for sep in ('。', '！', '？', '，'):
                    pos = cut.rfind(sep)
                    if pos >= 36:
                        cut = cut[:pos + 1]
                        break
                else:
                    cut = cut.rstrip('，、 ') + '…'
                snippet = cut
            recent_moment = f'《{obs.title}》：{snippet}' if obs.title else snippet
        elif present_chips and present_chips[-1]['notes']:
            recent_moment = present_chips[-1]['notes'][:96]

        flags: list[dict] = []

        if present_chips:
            # 1. Consecutive meal drop
            meal_streak = _consecutive_tail(present_chips, lambda c: len(c['under_meals']) > 0)
            latest_chip = present_chips[-1]
            if meal_streak >= 2:
                meals_str = '、'.join(latest_chip['under_meals'])
                flags.append({
                    'kind': 'meal_drop',
                    'severity': 'high',
                    'label': f'连续 {meal_streak} 天进食量下降',
                    'streak_days': meal_streak,
                    'detail': f'最近 {meal_streak} 个在园日出现未达到基本量（最近一天：{meals_str}），建议和家长核对在家胃口与出牙/消化情况。',
                    'parent_fact': f'这两三天在园进餐比平时稍微少了一些（今天{meals_str}吃得偏慢、未到平时基本量）',
                })
            elif len(latest_chip['under_meals']) >= 2:
                flags.append({
                    'kind': 'meal_drop',
                    'severity': 'medium',
                    'label': '今日多餐未达基本量',
                    'streak_days': 1,
                    'detail': f'今日{"、".join(latest_chip["under_meals"])}偏少，离园可轻声同步并了解早晨饮食。',
                    'parent_fact': f'今天{"、".join(latest_chip["under_meals"])}比平时吃得略少一点',
                })

            # 2. Nap duration sudden drop or unsettled sleep streak
            sleep_unsettled_streak = _consecutive_tail(
                present_chips,
                lambda c: c['sleep_rank'] <= 1 or c['unsettled_sleep'],
            )
            earlier_ranks = [c['sleep_rank'] for c in present_chips[:-1]]
            sudden_nap_drop = (
                bool(earlier_ranks)
                and (sum(earlier_ranks) / len(earlier_ranks)) >= 2.5
                and latest_chip['sleep_rank'] <= 1
            )
            if sleep_unsettled_streak >= 2:
                flags.append({
                    'kind': 'nap_change',
                    'severity': 'high',
                    'label': f'连续 {sleep_unsettled_streak} 天午睡时长偏短/不安稳',
                    'streak_days': sleep_unsettled_streak,
                    'detail': f'近 {sleep_unsettled_streak} 天午睡为「{latest_chip["sleep_duration"]}」（{"、".join(latest_chip["sleep_state"]) or "需安抚"}），建议询问近期夜间睡眠与入睡习惯变化。',
                    'parent_fact': f'近 {sleep_unsettled_streak} 天午睡时间比平时短了一些（约{latest_chip["sleep_duration"]}，入睡前翻身略多）',
                })
            elif sudden_nap_drop:
                flags.append({
                    'kind': 'nap_change',
                    'severity': 'medium',
                    'label': '午睡时长骤变',
                    'streak_days': 1,
                    'detail': f'前期通常午睡较稳，最近一天骤降为「{latest_chip["sleep_duration"]}」，建议离园同步入睡状态。',
                    'parent_fact': f'前几天午睡都挺稳，今天午睡略短了一些（约{latest_chip["sleep_duration"]}）',
                })

            # 3. Consecutive emotion fluctuation
            emo_streak = _consecutive_tail(present_chips, lambda c: c['distress'])
            if emo_streak >= 2:
                emo_words = '、'.join(e for e in latest_chip['emotion'] if e in DISTRESS_EMOTIONS) or '情绪起伏'
                flags.append({
                    'kind': 'emotion_shift',
                    'severity': 'high',
                    'label': f'连续 {emo_streak} 天情绪波动',
                    'streak_days': emo_streak,
                    'detail': f'连续 {emo_streak} 天出现{emo_words}，建议离园主动了解近期家庭作息或过渡变化。',
                    'parent_fact': f'这两三天在过渡时段情绪比平时更敏感一点（容易想家人或有点小紧张，安抚后会慢慢舒展）',
                })
            elif latest_chip['distress'] and recent_care:
                flags.append({
                    'kind': 'emotion_shift',
                    'severity': 'medium',
                    'label': '情绪波动伴照护记录',
                    'streak_days': 1,
                    'detail': f'今日出现情绪起伏，且近一周在「{recent_care[0].scene}」有照护记录，适合离园同步家园安抚方式。',
                    'parent_fact': f'今天在「{recent_care[0].scene}」时段稍微有点小情绪，老师陪着缓了一会儿好很多',
                })

            # 4. Health / temperature / bowel watch
            if latest_chip['health_abnormal']:
                h_desc = '、'.join(h for h in latest_chip['health'] if h != '正常')
                t_desc = f'体温 {latest_chip["max_temp"]:.1f}℃' if latest_chip['max_temp'] and latest_chip['max_temp'] >= 37.3 else ''
                flags.append({
                    'kind': 'health_watch',
                    'severity': 'high',
                    'label': '身体状态需重点回访',
                    'streak_days': 1,
                    'detail': f'最近一日记录{" / ".join(filter(None, [h_desc, t_desc]))}，离园务必当面同步饮水与精神状态。',
                    'parent_fact': f'今天在园留意到有一点{"、".join(filter(None, [h_desc, t_desc]))}，我们已多提醒喝温水，整体精神还不错',
                })
            else:
                no_stool_streak = _consecutive_tail(present_chips, lambda c: c['stool_count'] == 0)
                if no_stool_streak >= 3:
                    flags.append({
                        'kind': 'health_watch',
                        'severity': 'medium',
                        'label': f'连续 {no_stool_streak} 天在园未排便',
                        'streak_days': no_stool_streak,
                        'detail': f'连续 {no_stool_streak} 天在园大便记录为 0 次，建议和家长确认在家排便情况并多提醒饮水。',
                        'parent_fact': f'这 {no_stool_streak} 天在园暂时没有大便记录，白天已经多提醒喝温水了',
                    })

        # Also flag children who have an unclosed care record waiting for reaction if no other flags
        pending_child_care = [r for r in recent_care if not (r.reaction or '').strip()]
        if flags:
            high = any(fl['severity'] == 'high' for fl in flags)
            alerts.append({
                'child_id': child.id,
                'child_name': child.name,
                'child_code': child.code,
                'priority': 'high' if high else 'medium',
                'flags': flags,
                'trend_days': present_chips[-5:],
                'recent_moment': recent_moment,
                'recent_care_count': len(recent_care),
                'pending_reaction_count': len(pending_child_care),
                'suggested_focus': '；'.join(fl['label'] for fl in flags[:2]),
            })
        else:
            steady_children.append({
                'child_id': child.id,
                'child_name': child.name,
                'child_code': child.code,
                'days_logged': len(present_chips),
                'latest_day': present_chips[-1]['day'] if present_chips else '',
                'latest_note': present_chips[-1]['notes'][:60] if present_chips else '',
                'recent_moment': recent_moment,
                'pending_reaction_count': len(pending_child_care),
            })

    alerts.sort(key=lambda a: (0 if a['priority'] == 'high' else 1, -len(a['flags']), a['child_code']))

    # Shangcheng Three-Rhythm Live Stats: 一日一志 / 一周一板 / 一月一精彩
    from .growth import GrowthSection
    month_period = target_day[:7]
    felt_pins_count = db.query(FeltBoardPin).filter(FeltBoardPin.class_id == class_id).count()
    handbook_confirmed = (
        db.query(GrowthSection.child_id)
        .filter(
            GrowthSection.class_id == class_id,
            GrowthSection.period == month_period,
            GrowthSection.child_id != '__class__',
            GrowthSection.section == 'review',
            GrowthSection.state == 'confirmed',
        )
        .distinct()
        .count()
    )

    return {
        'summary': {
            'window_days': window_days,
            'latest_day': target_day,
            'total_children': len(children),
            'today_logged': today_logged,
            'alert_children': len(alerts),
            'high_priority_count': sum(1 for a in alerts if a['priority'] == 'high'),
            'pending_reaction_count': pending_reaction_count,
        },
        'weekly_rhythm': {
            'daily_log_ratio': f'{today_logged}/{len(children)}',
            'week_care_count': len(care_rows),
            'felt_pins_count': felt_pins_count,
            'month_handbook_ratio': f'{handbook_confirmed}/{len(children)}',
            'month_period': month_period,
        },
        'alerts': alerts,
        'steady_children': steady_children,
        'human_boundary': HUMAN_PICKUP_BOUNDARY,
    }


def build_pickup_feedback_draft(
    *,
    child_name: str,
    alert_item: dict | None,
    latest_chip: dict | None,
    recent_moment: str = '',
    recent_care_scene: str = '',
    teacher_touch: str = '',
    ai_result: dict | None = None,
) -> dict:
    if ai_result:
        return {
            'child_name': child_name,
            'spoken_script': ai_result.get('spoken_script', ''),
            'wechat_draft': ai_result.get('wechat_draft', ''),
            'home_question': ai_result.get('home_question', ''),
            'warm_tips': ai_result.get('warm_tips', []),
            'human_boundary': HUMAN_PICKUP_BOUNDARY,
            'mode': 'ai',
            'model': ai_result.get('model', ''),
        }

    flags = (alert_item or {}).get('flags') or []
    flag_summary = '；另外'.join((f.get('parent_fact') or f['detail']).rstrip('。') for f in flags[:2])
    moment_clean = (recent_moment or '').strip()
    touch_clean = (teacher_touch or '').strip()

    if flags:
        opening = f'{child_name}妈妈/爸爸好，今天离园想特意跟您轻声聊两句孩子这两天的小变化。'
        detail_part = f'我对照了这两天的班里记录：{flag_summary}。'
        moment_part = (
            f'不过今天他在园里也有很暖的小瞬间——{moment_clean}。'
            if moment_clean
            else '在区域里他依然保持着自己的小节奏。'
        )
        touch_part = f' {touch_clean}。' if touch_clean else ''
        ask_part = '想跟您对一下，这两天孩子在家的作息、胃口或者有没有什么让他惦记的小事？咱们家园同步着照应，他会舒服很多。'
        spoken = f'{opening}{detail_part}{moment_part}{touch_part}{ask_part}'
        wechat = (
            f'{child_name}家长您好～今天想跟您同步一下这两天观察到的细微变化：\n'
            f'1. 照护关注：{flag_summary}；\n'
            f'2. 今日闪光：{moment_clean or "在熟悉老师陪伴下逐步放松投入活动"}；\n'
            + (f'3. 现场小细节：{touch_clean}；\n' if touch_clean else '')
            + f'想顺便请教下这两天宝贝在家吃饭/入睡情况怎样？明天入园前您随时跟我说一声，我这边多留心照应。'
        )
        home_q = '这两天孩子在家晚上的入睡时间、早餐食量或情绪上有和平时不一样的地方吗？'
    else:
        note_line = (latest_chip or {}).get('notes') or '今天在园整体节奏很舒展'
        spoken = (
            f'{child_name}妈妈/爸爸好，今天宝贝在园状态很安稳，{note_line.rstrip("。")}。'
            + (f'刚才我特别记下一个小画面：{moment_clean}。' if moment_clean else '')
            + (f'{touch_clean}。' if touch_clean else '')
            + '回家路上可以顺着这个小细节跟他聊两句，他一定会很开心！'
        )
        wechat = (
            f'{child_name}家长您好～跟您分享一个今天捕捉到的真实小瞬间：\n'
            f'· 今日在园：{note_line.rstrip("。")}；\n'
            + (f'· 特别瞬间：{moment_clean}；\n' if moment_clean else '')
            + (f'· 离园陪伴：{touch_clean}；\n' if touch_clean else '')
            + f'今晚有空可以问问他今天最喜欢的小事，明天见～'
        )
        home_q = '回家后孩子有没有主动提起今天在教室里玩得最久的那件事？'

    warm_tips = [
        '先说一个只有今天才发生的真实细节（眼神、动作或原话），家长立刻就能感受到老师真的在看孩子。',
        '谈连续异常时用“我对照了这两天记录，想跟您一起核对”的平等语气，避免让家长感到焦虑或自责。',
    ]
    if recent_care_scene:
        warm_tips.append(f'近期在「{recent_care_scene}」有专项照护记录，可顺便对齐在家最管用的一句安抚话术。')

    return {
        'child_name': child_name,
        'spoken_script': spoken,
        'wechat_draft': wechat,
        'home_question': home_q,
        'warm_tips': warm_tips,
        'human_boundary': HUMAN_PICKUP_BOUNDARY,
        'mode': 'structured',
        'model': '',
    }
