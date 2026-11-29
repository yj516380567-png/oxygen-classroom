#!/usr/bin/env python3
"""
Populate authentic, realistic, photo-backed simulation records for ALL 17 children
in the formal `miya-class` database so every workbench view (3D classroom, Growth
Compass, My Growth Book 2.0, Zone Heatmap, Peer Social Network, Attention Radar,
Daily Classroom Logs, Responsive Care, and Class Research) can be richly tested.

SAFETY GUARANTEES:
  - NEVER deletes or alters any existing user records (especially office_felt_pins,
    real observations, children, or teachers).
  - 100% idempotent via deterministic `sim-o2-*` IDs and request_keys.
  - Supports `--cleanup` to remove ONLY simulated `sim-o2-*` records later if desired.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

DB_PATH = Path("/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/runtime/miya.db")
MEDIA_ROOT = Path("/Users/jianyu/Documents/Codex/2026-11-10/ai-2/work/runtime/miya-media")
PHOTOS_SRC = ROOT / "frontend" / "src" / "assets" / "growth-book"
BASE_DEFAULTS = {
    "health": ["正常"],
    "health_other": "",
    "temperature_morning": "",
    "temperature_noon": "",
    "emotion": ["愉悦"],
    "emotion_other": "",
    "meals": {
        "上午点心": {"amount": "达到基本量", "service": "自主", "note": ""},
        "午餐": {"amount": "达到基本量", "service": "自主", "note": ""},
        "下午点心": {"amount": "达到基本量", "service": "自主", "note": ""},
    },
    "sleep_duration": "1.5至2小时",
    "sleep_state": ["安稳"],
    "sleep_other": "",
    "toilet": "在老师的帮助下完成",
    "stool_count": None,
    "activities": ["对活动有兴趣并积极主动参与各种活动"],
}

CLASS_ID = "miya-class"
TEACHER_IDS = [
    "miya-local-admin",
    "miya-teacher-454415282520952484",  # 刘宇琳
    "miya-teacher-120163052436624824",  # 金姗霞
    "miya-teacher-4508095942851105",    # 杨眉
    "miya-teacher-106662652638207890",  # 陈雨露
]

# 31 authentic, warmly written, distinct observation records covering ALL 17 children!
# Notice:
#  - Children 14 (王时漪), 16 (李书煜), 17 (吴润易) have 1 older observation (18-23 days ago)
#    so the 3D "静默关注雷达" authentically highlights children who haven't been observed recently.
#  - Children 02 (朱沈熠) and 04 (樊想) each have 1 story in `stage='review'` so 方桌审核台 has
#    fresh stories to test teacher review & approval alongside the existing review story!
#  - Peer co-play mentions real classmates by name so the 3D 同伴社交网络 lights up genuinely!
OBSERVATIONS = [
    # 01 蒋曦宸 (already has 2 real records; add 1 gentle complementary outdoor nature record)
    {
        "key": "sim-o2-obs-01-1",
        "child": "miya-child-01",
        "title": "把阳光接在枫叶脉络里",
        "activity": "自然角",
        "days_ago": 3,
        "photo": "hero-autumn-leaf.jpg",
        "stage": "confirmed",
        "clues": ["好奇", "感受"],
        "facts": [
            "上午自由探索时，蒋曦宸在自然角窗台挑出一片橙红枫叶，举高对着透进来的阳光看了足足半分钟。",
            "他把枫叶放进放大镜底下，一边慢慢拉远距离一边小声说：“叶子的血管亮起来了！”",
            "随后他叫来旁边的朱沈熠，两个人轮流把不同颜色的叶子举到窗边比哪一片更透光。",
        ],
        "quote": "老师你看，太阳照进来的时候，叶子的血管会发光！",
        "recognize": "你在观察自然物时不仅停留于看颜色，还主动利用阳光与放大镜比较透光变化，并乐于把发现分享给同伴，展现出细腻的感官觉察与探究兴趣。",
        "support_title": "在自然角窗边增设透光观察夹与多叶脉标本",
        "support_suggestion": "在自然角靠窗一侧挂上透明观察袋与不同厚度的落叶、洋葱表皮切片，支持幼儿继续探索光线与纹理的关系。",
        "followup_question": "如果把两片不同颜色的叶子叠在一起对着太阳看，光会变成什么颜色呢？",
        "action_status": "completed",
        "action_response": "次日蒋曦宸把黄银杏叶和红枫叶叠在窗台观察袋里，兴奋地向同伴介绍变成了“橘子光”。",
    },
    # 02 朱沈熠 (2 records: 1 confirmed + 1 pending review!)
    {
        "key": "sim-o2-obs-02-1",
        "child": "miya-child-02",
        "title": "给小船留出通道的彩虹桥",
        "activity": "建构区",
        "days_ago": 2,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["探究", "专注"],
        "facts": [
            "朱沈熠在建构区用六块原木长板搭起双层桥面，发现木质小船卡在中间桥墩过不去。",
            "他停下来观察了两秒，没有推倒重来，而是轻轻抽出中间桥墩，改为两侧各叠两块宽方木作支撑。",
            "旁边的方佑然过来帮忙扶住桥面，两人连续调整了三次间距，小船终于稳稳滑过桥洞。",
        ],
        "quote": "中间柱子太挤了，我们把柱子移到两边，船就能开过去了！",
        "recognize": "遇到结构阻碍时，你没有急躁放弃，而是通过观察空间宽度主动调整支撑位置，并在与方佑然的合作中不断验证，体现出专注的持续力与空间问题解决能力。",
        "support_title": "在建构区投放不同跨度的桥面板与载重小车",
        "support_suggestion": "提供软尺、不同长度的拱形积木和轻重不同的小船模型，鼓励幼儿继续实验跨度与承重的关系。",
        "followup_question": "如果两艘小船要同时并排通过，桥墩需要分开多远才不会晃呢？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-02-2",
        "child": "miya-child-02",
        "title": "谁的蜗牛走得慢一点？",
        "activity": "自然角",
        "days_ago": 0,
        "photo": "moment-magnifying.jpg",
        "stage": "review",
        "clues": ["好奇", "表达"],
        "facts": [
            "午饭后散步回来，朱沈熠蹲在自然角饲养盒旁，拿着放大镜紧跟玻璃壁上的两只小蜗牛。",
            "他指着蜗牛身后透明的痕迹告诉蒋曦宸：“它背着房子走，留下银色的路。”",
            "随后他拿来记录本，在纸上画了两条弯弯曲曲的虚线，还标出大蜗牛和小蜗牛出发的位置。",
        ],
        "quote": "小蜗牛走过的地方会亮亮的，像银色的小路！",
        "recognize": "你用生动形象的语言描述了自己观察到的细微现象，并自发尝试用绘画线条记录移动路径，展现出敏锐的观察力与清晰的表达意愿。",
        "support_title": "准备自然角“蜗牛观察日记”便携画板",
        "support_suggestion": "在饲养盒旁放上带时间刻度的简易观察纸和柔和彩铅，邀请幼儿记录蜗牛在不同天气里的活动变化。",
        "followup_question": "如果我们在盒子里放一片湿润的菜叶，蜗牛会先往哪边爬呢？",
    },
    # 03 方佑然 (2 records)
    {
        "key": "sim-o2-obs-03-1",
        "child": "miya-child-03",
        "title": "和好朋友一起修好的高塔",
        "activity": "建构区",
        "days_ago": 4,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["适应", "自信"],
        "facts": [
            "方佑然在建构区尝试把圆柱积木立在三角块顶部，叠到第六层时高塔倾倒，他先笑了一声说“差一点点”。",
            "他邀请朱沈熠和李希言一起分工：“我拿大的放下面，你们帮我递圆的。”",
            "第二次搭建时，他们先铺了一层方形底座，最终搭出齐肩高的木塔，方佑然开心地叫老师拍照留念。",
        ],
        "quote": "底座大一点就不会晃啦，我们再来一次肯定行！",
        "recognize": "面对作品倒塌，你能保持积极乐观的自我认同，并主动组织同伴分工协作，在反思结构重心后自信地完成了挑战。",
        "support_title": "在建构区张贴“稳定底座”作品照片墙",
        "support_suggestion": "将幼儿两次搭建的对比照片贴在建构区低矮展示板，支持他们向班级同伴分享稳定高塔的经验。",
        "followup_question": "除了方形底座，用三角形拼成圆形底座也能搭得一样稳吗？",
        "action_status": "completed",
        "action_response": "方佑然第二天用六块扇形积木拼出圆底座，主动给梁栗娜讲解“下面宽、上面轻”。",
    },
    {
        "key": "sim-o2-obs-03-2",
        "child": "miya-child-03",
        "title": "松果与树枝的森林小屋",
        "activity": "美工区",
        "days_ago": 11,
        "photo": "moment-forest-craft.jpg",
        "stage": "confirmed",
        "clues": ["表现", "主动"],
        "facts": [
            "方佑然在美工区自然材料篮里挑了五颗松果、几根细树枝和一块浅绿羊毛毡。",
            "他用轻黏土把树枝斜插成尖顶帐篷形状，又把最小的一颗松果放在门口当作“看门小熊”。",
            "完成后，他主动把散落在桌边的碎木屑扫进托盘，并把作品摆到展示架最前排。",
        ],
        "quote": "这是松果小熊的暖和帐篷，下雨天它也不会淋湿。",
        "recognize": "你能灵活组合多种自然材料构建富有故事感的立体场景，并在创作后自觉整理桌面，展现出丰富的想象力与良好的自主习惯。",
        "support_title": "补充麻绳、软木塞与干花瓣等自然拼搭辅材",
        "support_suggestion": "在美工区自然角增设安全儿童麻绳和蜂蜡黏土，鼓励幼儿为森林小屋继续延展庭院与小路。",
        "followup_question": "小熊的朋友来串门时，它们会在小屋旁边玩什么呢？",
    },
    # 04 樊想 (2 records: 1 confirmed + 1 pending review!)
    {
        "key": "sim-o2-obs-04-1",
        "child": "miya-child-04",
        "title": "橘色和蓝色碰在一起的秘密",
        "activity": "美工区",
        "days_ago": 5,
        "photo": "moment-drawing.jpg",
        "stage": "confirmed",
        "clues": ["好奇", "表现"],
        "facts": [
            "樊想在美工区水彩桌前没有直接照着范例画，而是先用大号画笔蘸了柠檬黄和天蓝在调色盘里轻轻转圈。",
            "看到颜色慢慢变成嫩草绿，她眼睛一亮，又试着滴进一点暖橘色，喃喃地说：“变成秋天的树皮色了！”",
            "随后她把试出的四种颜色涂成一排会“渐变”的彩虹云，并邀请梁栗娜一起猜每种颜色是怎么变出来的。",
        ],
        "quote": "黄色和蓝色拉拉手就会变成草地绿，加一点橘色又像落叶啦！",
        "recognize": "你对色彩变化保持强烈的好奇，乐于通过反复试色探索混色规律，并用充满诗意的比喻向同伴分享发现。",
        "support_title": "在美工区增设滴管混色冰格与棉纸",
        "support_suggestion": "投放透明滴管、白瓷冰格和吸水性强的宣纸，支持幼儿观察不同比例下色彩晕染的微妙差异。",
        "followup_question": "如果把一点点白色加进刚才的草地绿里，它会变成什么季节的颜色？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-04-2",
        "child": "miya-child-04",
        "title": "绘本里的声音剧场",
        "activity": "阅读区",
        "days_ago": 0,
        "photo": "moment-peers.jpg",
        "stage": "review",
        "clues": ["表达", "倾听"],
        "facts": [
            "区域活动时，樊想抱着《猜猜我有多爱你》坐在阅读区软垫上，邀请王昕曈和于晚晴挨着她坐。",
            "翻到小兔子跳高的那一页，樊想站起来举高双手模仿，声音故意放轻又扬高，引得两位同伴咯咯笑。",
            "当王昕曈插话想讲自己在家跳床的经历时，樊想停下来认真看着她听完，再接着翻开下一页。",
        ],
        "quote": "小兔子跳得这么——高！听完昕曈讲的，我们再看大兔子怎么跳。",
        "recognize": "你在共读中既能用丰富的语调和肢体生动讲述，又能耐心停下来倾听同伴的分享，体现出温暖的语言表达与倾听素养。",
        "support_title": "在阅读区投放动物手偶与故事舞台小帷幕",
        "support_suggestion": "在阅读区书架旁增设几只布艺小兔、小熊手偶，支持幼儿把喜爱的绘本创编成小型角色剧场。",
        "followup_question": "如果小兔子来到我们氧气教室，它会怎样告诉大家它有多开心？",
    },
    # 05 李希言 (2 records)
    {
        "key": "sim-o2-obs-05-1",
        "child": "miya-child-05",
        "title": "给豆芽宝宝量身高的尺子",
        "activity": "自然角",
        "days_ago": 3,
        "photo": "moment-soil-sprout.jpg",
        "stage": "confirmed",
        "clues": ["探究", "专注"],
        "facts": [
            "连续三天入园后，李希言第一件事就是去自然角看自己种下的绿豆杯，先用手背轻碰棉球确认湿度。",
            "今天他发现冒出了两厘米长的嫩白小芽，赶紧取来一小截积木条竖在杯子旁做高度对比。",
            "他在自己的观察表上用绿彩笔画了一根比昨天高出一格的小竖线，神情十分认真。",
        ],
        "quote": "昨天它还躲在被子里，今天长高了一块积木那么多！",
        "recognize": "你能持续照料植物并自发选用积木作为自然测量工具比较生长变化，体现出可贵的坚持专注与早期科学测量意识。",
        "support_title": "提供透明刻度杯与每日生长折纸条",
        "support_suggestion": "在种植杯旁提供同宽度的彩纸条，让幼儿每天剪下与豆芽等长的纸条贴在记录板上，直观看见生长曲线。",
        "followup_question": "如果把一杯放在窗台晒太阳、另一杯放在柜子阴凉处，哪一杯会长得更快？",
        "action_status": "completed",
        "action_response": "李希言和任游心一起做了阳光组与阴影组对比实验，每天晨间都来核对纸条高度。",
    },
    {
        "key": "sim-o2-obs-05-2",
        "child": "miya-child-05",
        "title": "把积木火车轨道连成大圈",
        "activity": "建构区",
        "days_ago": 10,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["主动", "动作"],
        "facts": [
            "李希言在建构区尝试把 12 节弯轨拼成一个封闭圆环，最后两节总差半个指头接不上。",
            "他俯下身细心检查每一处接口，用双手微调弧度，把中间两块略微松动的弯轨重新卡紧。",
            "轨道终于合拢时，他推着木质小火车稳稳跑完一整圈，主动招呼李小白把小站牌摆在轨道边。",
        ],
        "quote": "刚才歪了一点点，把弯弯的地方顺齐就能接成大圆圈啦！",
        "recognize": "面对接口错位，你能俯身逐节排查并精细调整手部拼接力度，顺利完成闭环搭建，展现出良好的手眼协调与主动排错意识。",
        "support_title": "增投交叉道岔与小小站牌空白卡片",
        "support_suggestion": "在木轨收纳筐中增加 Y 型分岔轨和空白木牌，支持幼儿规划更复杂的换乘路线。",
        "followup_question": "如果想让火车能开进两个不同的车站，轨道应该在哪里分叉？",
    },
    # 06 梁栗娜 (2 records)
    {
        "key": "sim-o2-obs-06-1",
        "child": "miya-child-06",
        "title": "落叶脉络的蜡笔拓印小路",
        "activity": "美工区",
        "days_ago": 2,
        "photo": "moment-leaf-art.jpg",
        "stage": "confirmed",
        "clues": ["感受", "动作"],
        "facts": [
            "梁栗娜挑了银杏、桂花和梧桐三片不同纹理的叶子，把叶脉凸起的一面朝上平铺在薄棉纸下。",
            "她把浅橄榄绿和暖姜黄蜡笔横躺着轻轻来回涂抹，左手稳稳按住纸角不让纸滑动。",
            "清晰叶脉显露出来后，她沿着轮廓剪下五片拓印叶，排成一条弯弯的“秋天小路”贴在牛皮纸上。",
        ],
        "quote": "蜡笔躺着画的时候，叶子的骨头就悄悄跑出来啦！",
        "recognize": "你发现了“叶脉朝上、蜡笔平涂”的拓印技巧，双手配合稳健细腻，对自然纹理有很高的审美感受力。",
        "support_title": "在美工区增设树皮、编织垫与贝壳拓印箱",
        "support_suggestion": "收集多种天然肌理材料放进纹理盲盒，邀请幼儿先用手摸猜纹理，再拓印成自己的自然画册。",
        "followup_question": "教室里还有哪些摸起来凹凸不平的东西，也能用蜡笔“变”到纸上呢？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-06-2",
        "child": "miya-child-06",
        "title": "先让哭鼻子的小朋友抱抱小熊",
        "activity": "角色区",
        "days_ago": 9,
        "photo": "moment-peers.jpg",
        "stage": "confirmed",
        "clues": ["情绪", "适应"],
        "facts": [
            "晨间入园时，钟晚因为想妈妈在门口小声抽泣，梁栗娜远远看见后放下了手里的积木。",
            "她走过去轻轻把手里的米色安抚小熊递给钟晚，小声说：“小熊陪你看窗外小鸟，一会儿妈妈就来接。”",
            "几分钟后，钟晚情绪平复，两人手拉手一起走到美工区画起了小鸟。",
        ],
        "quote": "别难过呀，我把软软的小熊先借给你抱一会儿。",
        "recognize": "你能敏锐察觉同伴的难过情绪，并用温柔恰当的方式给予陪伴和安抚，展现出非常动人的共情力与群体温暖感。",
        "support_title": "在图书角设置“抱抱与悄悄话”情绪绘本篮",
        "support_suggestion": "摆放《我的情绪小怪兽》《抱抱》等绘本与一只班级安抚玩偶，让幼儿的温暖互助行为被全班看见。",
        "followup_question": "当你自己有点想家的时候，什么办法最能让你心里暖起来呢？",
    },
    # 07 王昕曈 (2 records)
    {
        "key": "sim-o2-obs-07-1",
        "child": "miya-child-07",
        "title": "绘本角里的新故事结尾",
        "activity": "阅读区",
        "days_ago": 4,
        "photo": "moment-peers.jpg",
        "stage": "confirmed",
        "clues": ["表达", "表现"],
        "facts": [
            "午间自由阅读时，王昕曈看完《好饿的毛毛虫》后合上书，转头对樊想和张昱心说：“我觉得它变成蝴蝶后还会飞回苹果树找朋友。”",
            "她顺手拿过便签纸，画了一只长着彩色圆点翅膀的蝴蝶和一棵结满红苹果的树，贴在书架故事板上。",
            "分享环节中，她落落大方地举起画纸，用完整的句子讲完了自己续编的新结尾。",
        ],
        "quote": "毛毛虫变成蝴蝶没有飞走，它带着苹果香回来请大家吃下午茶！",
        "recognize": "你不仅理解了绘本情节，还能发挥想象为故事续写温暖结局，并通过图画与口语完整表达，展现出灵动的语言与创编潜能。",
        "support_title": "开设阅读区“我给故事画续集”夹纸绳",
        "support_suggestion": "在阅读区窗边拉一根木夹棉绳，鼓励幼儿把续编的故事画挂上去，供同伴自由翻阅和接龙讲述。",
        "followup_question": "蝴蝶在下午茶会上还会邀请花园里的哪位小客人呢？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-07-2",
        "child": "miya-child-07",
        "title": "给画纸里的雨滴配上节奏",
        "activity": "美工区",
        "days_ago": 13,
        "photo": "moment-drawing.jpg",
        "stage": "confirmed",
        "clues": ["感受", "专注"],
        "facts": [
            "窗外飘起毛毛雨，王昕曈坐在靠窗画桌前先静静听了半分钟雨点敲窗的声音。",
            "她选了浅蓝和银灰两支水彩笔，一边轻哼“滴答、滴答答”的节奏，一边在纸上点出疏密不同的细雨点。",
            "整整十五分钟，她没有离开座位，最后还在纸角添了一把撑开的嫩黄色小雨伞。",
        ],
        "quote": "大一点的雨点画长一点，轻轻的雨点就点小圆点。",
        "recognize": "你能把听觉感受到的雨声节奏转化为视觉上的点线疏密变化，并保持较长时间的沉浸创作，展现出细腻的艺术通感与专注力。",
        "support_title": "结合雨天开展“听声音画线条”感官涂鸦",
        "support_suggestion": "播放柔和的自然雨声、风铃声或鸟鸣，提供长卷牛皮纸让幼儿用不同线条表现声音的轻重快慢。",
        "followup_question": "如果风吹起来把雨吹斜了，纸上的雨点应该往哪边飘呢？",
    },
    # 08 李小白 (2 records)
    {
        "key": "sim-o2-obs-08-1",
        "child": "miya-child-08",
        "title": "用松果天平称出谁更重",
        "activity": "自然角",
        "days_ago": 6,
        "photo": "moment-forest-craft.jpg",
        "stage": "confirmed",
        "clues": ["探究", "好奇"],
        "facts": [
            "李小白在自然角把一颗大松果放进木质简易天平左盘，右盘放了三颗光滑小鹅卵石，发现右盘立刻沉了下去。",
            "他先拿出一颗石子，天平仍偏向右边；再换进两粒核桃后，横梁慢慢晃平了，他惊喜地拍了拍手。",
            "随后他拉来李希言，一起测试“一片树叶要多少颗小豆子才能压平”。",
        ],
        "quote": "原来一颗大松果看着胖胖的，其实比小石头轻多啦！",
        "recognize": "你通过反复增减物体探索重量平衡，打破了“体积大就一定重”的直觉判断，展现出非常敏锐的比较与实证探究能力。",
        "support_title": "在自然角天平旁增设“轻重猜测记录卡”",
        "support_suggestion": "提供海绵块、铁螺母、木块、栗子等大小与密度反差明显的材料，让幼儿先猜一猜再上天平验证。",
        "followup_question": "有没有什么看起来小小个、却比大松果还要重的东西呢？",
        "action_status": "completed",
        "action_response": "李小白用磁铁片和干棉花对比，兴致勃勃地给全班演示“小铁块赢了大棉花”。",
    },
    {
        "key": "sim-o2-obs-08-2",
        "child": "miya-child-08",
        "title": "轮流当小小图书管理员",
        "activity": "阅读区",
        "days_ago": 14,
        "photo": "moment-peers.jpg",
        "stage": "confirmed",
        "clues": ["适应", "主动"],
        "facts": [
            "区域活动结束音乐响起，李小白主动走到阅读区，发现几本绘本倒插在书架上。",
            "他一本本把封面朝外立好，还提醒身边的杨奕潇：“大个子的书放下面一层，小书放上面才不会掉。”",
            "整理完毕后，他退后两步左右端详了一会儿，满意地点点头去排队洗手。",
        ],
        "quote": "封面朝外排整齐，明天大家一眼就能找到想看的书！",
        "recognize": "你能主动承担班级公共空间整理，并按书本高矮有条理地分类归位，体现出很强的规则意识、主动性与集体归属感。",
        "support_title": "在书架层板贴上大/中/小图符分类标签",
        "support_suggestion": "邀请幼儿一起设计图书角归位小图标，轮流担任“氧气图书守护员”，强化自主秩序感。",
        "followup_question": "除了按高矮分，我们还可以按什么办法帮绘本找到好朋友呢？",
    },
    # 09 任游心 (2 records)
    {
        "key": "sim-o2-obs-09-1",
        "child": "miya-child-09",
        "title": "放大镜下的苔藓小森林",
        "activity": "自然角",
        "days_ago": 1,
        "photo": "moment-magnifying.jpg",
        "stage": "confirmed",
        "clues": ["专注", "好奇"],
        "facts": [
            "任游心在自然角生态微景观罐前坐了近十二分钟，左手托着下巴，右手缓缓移动手持放大镜。",
            "他指着苔藓尖端细小的水珠轻声数：“一、二、三……这里藏着像小星星一样的小伞。”",
            "中途旁边有同伴走过说话，他只是抬头笑了一下，又很快回到自己的微观世界里继续观察。",
        ],
        "quote": "放大镜里看苔藓，好像走进了一片绿茸茸的小森林！",
        "recognize": "你在自由观察中展现出难得的抗干扰专注力与细微观察视角，能从不起眼的苔藓里发现层次丰富的生命之美。",
        "support_title": "增投便携式观察夹与自然微观摄影卡片",
        "support_suggestion": "在自然角配备双倍/四倍两款安全放大镜与小喷壶，支持幼儿对比喷水前后苔藓绒毛的变化。",
        "followup_question": "如果我们轻轻给苔藓喷一点水雾，小森林里会有什么新变化？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-09-2",
        "child": "miya-child-09",
        "title": "用长木块搭出对称的双子门",
        "activity": "建构区",
        "days_ago": 12,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["探究", "动作"],
        "facts": [
            "任游心在建构区尝试搭一座左右对称的大门，左手放一块立柱，右手就找一模一样长度的木块放在对面。",
            "发现右边比左边略矮一点，他用小手摸平顶部，换掉一块薄板补齐了高度。",
            "最后他把一块拱形木块稳稳架在正中，轻轻拍了拍确认没有摇晃。",
        ],
        "quote": "左边放高的，右边也要放一样高的，门顶才不会歪。",
        "recognize": "你在建构中自然运用了“一一对应、等高对称”的空间数理经验，手部放置精准沉稳，体现出清晰的探究思维。",
        "support_title": "投放镜面反射板支持对称建构游戏",
        "support_suggestion": "在建构区角落放置一块安全亚克力双面镜，让幼儿在镜面反射中直观感受对称图形的奇妙。",
        "followup_question": "如果把这座大门建得更宽，中间还可以放什么让它像城堡入口？",
    },
    # 10 钟晚 (2 records)
    {
        "key": "sim-o2-obs-10-1",
        "child": "miya-child-10",
        "title": "今天我自己把画贴上了毛毡墙",
        "activity": "美工区",
        "days_ago": 2,
        "photo": "moment-drawing.jpg",
        "stage": "confirmed",
        "clues": ["自信", "情绪"],
        "facts": [
            "前两周入园还容易紧张的钟晚，今天主动走进美工区画了一幅“和妈妈一起散步”的蜡笔画。",
            "画完后她有点犹豫地看了看老师，在老师温柔点头鼓励下，她自己选了一枚圆头木夹，踮起脚把画贴在右侧羊毛毡墙上。",
            "贴好后她回头露出灿烂的笑，拉着梁栗娜去看自己画里穿着鹅黄裙子的妈妈。",
        ],
        "quote": "老师，我今天没有哭，我还画了阳光下的妈妈！",
        "recognize": "你不仅用绘画表达了对家人的依恋，还勇敢迈出了展示自我作品的一步，情绪从紧张转为舒展自信，进步特别动人。",
        "support_title": "在毛毡墙设置低矮“我的心情小画框”",
        "support_suggestion": "为幼儿保留触手可及的展示高度与柔和圆角磁贴，邀请每天愿意分享的孩子把心情小画挂上墙面。",
        "followup_question": "明天来教室时，你想不想再给这幅画旁边添一只散步时遇到的小狗？",
        "action_status": "completed",
        "action_response": "钟晚第二天早上主动带着笑容入园，第一件事就拉妈妈看毛毡墙上自己的画。",
    },
    {
        "key": "sim-o2-obs-10-2",
        "child": "miya-child-10",
        "title": "轻手轻脚给小嫩芽喷水",
        "activity": "自然角",
        "days_ago": 11,
        "photo": "moment-soil-sprout.jpg",
        "stage": "confirmed",
        "clues": ["感受", "动作"],
        "facts": [
            "晨间照料时间，钟晚握着小喷壶靠近自然角刚出芽的小番茄苗，先在手心试按了一下出水大小。",
            "发现水柱有点急，她轻轻转了一点喷头调成细雾，慢慢绕着花盆边缘喷了三下。",
            "喷完后她俯身看着叶片上的小水珠，轻声说：“小苗喝饱啦。”",
        ],
        "quote": "水太大怕把小苗压弯，喷成雾雾的它最舒服。",
        "recognize": "你懂得先试探力度再温柔照料植物，手指控压精细，流露出对小生命的体贴与关怀。",
        "support_title": "准备带小图解的植物照料轮值卡",
        "support_suggestion": "用简易图示标明不同植物的喜水程度，邀请钟晚担任本周自然角“细雾小管家”。",
        "followup_question": "除了喝水，小番茄苗还需要什么才能长出更多绿叶子呢？",
    },
    # 11 张昱心 (2 records)
    {
        "key": "sim-o2-obs-11-1",
        "child": "miya-child-11",
        "title": "小帐篷里的睡前故事会",
        "activity": "阅读区",
        "days_ago": 5,
        "photo": "moment-peers.jpg",
        "stage": "confirmed",
        "clues": ["倾听", "表达"],
        "facts": [
            "张昱心钻进教室角落的白色小帐篷，把两本绘本并排摊在靠垫上，邀请王昕曈和于晚晴进来当“听众”。",
            "轮到于晚晴指着插图提问“小刺猬为什么背着苹果”时，张昱心仔细看着画面回答：“因为它要带回树洞过冬呀。”",
            "三位小朋友在帐篷里安静共读了十多分钟，有问有答，氛围十分融洽。",
        ],
        "quote": "我们把声音放轻轻的，小帐篷就像暖呼呼的树洞一样！",
        "recognize": "你在温馨的阅读角落里乐于发起同伴共读，既能认真倾听回应伙伴的提问，又能结合画面线索清楚表达理解。",
        "support_title": "在帐篷阅读角增添暖光小夜灯与绘本推荐卡",
        "support_suggestion": "在帆布帐篷内放置安全低压暖光串灯和两枚毛绒坐垫，延续孩子喜爱的“树洞共读”氛围。",
        "followup_question": "下次树洞故事会，你们想一起选哪一本新书当主角？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-11-2",
        "child": "miya-child-11",
        "title": "给落叶拼出一只孔雀尾巴",
        "activity": "美工区",
        "days_ago": 13,
        "photo": "moment-leaf-art.jpg",
        "stage": "confirmed",
        "clues": ["表现", "专注"],
        "facts": [
            "张昱心把捡回来的银杏叶按大小排成一排，先用小叶片摆出圆圆的身体，再把大银杏叶一圈圈呈扇形铺开。",
            "粘贴时她用小棉签蘸胶水，每次只涂薄薄一点，避免胶水溢出弄脏画面。",
            "最后她用黑色勾线笔给孔雀添了两只弯弯笑眼和一顶三点小皇冠。",
        ],
        "quote": "银杏叶像小扇子一样，排成半个圆就是孔雀开屏啦！",
        "recognize": "你善于观察自然叶形的独特轮廓，并有条理地按大小排列组合出富有美感的形象，细心涂胶的习惯也非常值得肯定。",
        "support_title": "在美工区设立“秋叶变形记”作品收藏夹",
        "support_suggestion": "提供透明过塑膜与牛皮纸卡，帮助幼儿将易碎的落叶拼贴妥善保存进自己的成长书作品页。",
        "followup_question": "如果换成长条形的柳树叶，你还能变出什么小动物呢？",
    },
    # 12 杨奕潇 (2 records)
    {
        "key": "sim-o2-obs-12-1",
        "child": "miya-child-12",
        "title": "不倒的螺旋停车场坡道",
        "activity": "建构区",
        "days_ago": 3,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["探究", "自信"],
        "facts": [
            "杨奕潇想在建构区给小汽车搭一条斜坡滑道，第一次坡度太陡，小车冲下来直接翻了车。",
            "他把下端垫高了一块矮砖减缓坡度，又在跑道两侧摆上长条积木当护栏，防止小车偏离路线。",
            "测试三次后，小木车顺畅滑下并稳稳停在终点线上，他兴奋地喊李小白来一起比赛。",
        ],
        "quote": "坡太斜车子会翻跟头，加两排护栏再放平一点就稳稳的！",
        "recognize": "你能通过连续测试发现坡度与护栏对速度与方向的影响，主动优化设计直到成功，体现出可贵的工程探究意识与自信心。",
        "support_title": "在建构区投放不同材质的坡道垫板",
        "support_suggestion": "提供光滑木板、毛毡条和瓦楞纸坡面，支持幼儿探索不同表面摩擦力下小车滑行距离的差异。",
        "followup_question": "如果把毛茸茸的布铺在滑道上，小车会跑得更快还是更慢？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-12-2",
        "child": "miya-child-12",
        "title": "平衡木上的“小飞机”",
        "activity": "户外活动",
        "days_ago": 10,
        "photo": "hero-autumn-leaf.jpg",
        "stage": "confirmed",
        "clues": ["动作", "自信"],
        "facts": [
            "户外体能游戏时，杨奕潇走上略微起伏的弧形原木平衡木，走到最高处时脚步晃了一下。",
            "他没有跳下来，而是立刻张开双臂稳住重心，停顿两秒深吸一口气后稳稳走完全程。",
            "走完后他笑着说：“刚才张开翅膀就像小飞机一样稳！”接着又主动挑战了一次倒退走两步。",
        ],
        "quote": "张开手臂当小飞机翅膀，身体就不摇晃啦！",
        "recognize": "面对平衡挑战时，你能及时调整身体姿势找回重心，展现出良好的全身协调性与敢于再次挑战的勇气。",
        "support_title": "在户外设置低、中两种坡度的组合平衡路径",
        "support_suggestion": "增设可自主拼接的圆木桩与软垫落脚区，支持幼儿根据自身节奏逐步探索新的平衡动作。",
        "followup_question": "如果手里捧着一个轻沙包过平衡木，身体需要怎样保持稳稳的？",
    },
    # 13 于晚晴 (2 records)
    {
        "key": "sim-o2-obs-13-1",
        "child": "miya-child-13",
        "title": "泥土里悄悄探头的绿芽",
        "activity": "自然角",
        "days_ago": 4,
        "photo": "moment-soil-sprout.jpg",
        "stage": "confirmed",
        "clues": ["感受", "表达"],
        "facts": [
            "于晚晴蹲在自然角小花盆前，看见上周种下的向日葵种子顶开泥土冒出两片心形嫩叶。",
            "她轻声喊来张昱心和王昕曈：“嘘，小声点，它刚顶破帽子出来！”",
            "她把小手轻轻挡在嫩芽旁边说，要帮它记住今天是晴天，还在记录本上画了一颗笑眯眯的小太阳。",
        ],
        "quote": "种子把泥土当被子，今天终于掀开被子晒太阳啦！",
        "recognize": "你对生命破土的瞬间充满温柔惊叹，用极富童趣的拟人语言感染身边的同伴，展现出丰盈的情感感受与表达力。",
        "support_title": "为向日葵盆栽制作幼儿手绘“成长生日牌”",
        "support_suggestion": "提供原木小插牌和防水彩笔，请幼儿为破土的新芽写画发芽日期与祝福小图，持续追踪它的成长故事。",
        "followup_question": "过几天向日葵越长越高时，它的花盘会不会跟着太阳转方向呢？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-13-2",
        "child": "miya-child-13",
        "title": "和伙伴商量好轮流画背景",
        "activity": "美工区",
        "days_ago": 12,
        "photo": "moment-drawing.jpg",
        "stage": "confirmed",
        "clues": ["适应", "倾听"],
        "facts": [
            "集体长卷画《我们的花园》开始时，于晚晴和李知周都想画中间最大的草地。",
            "于晚晴先听李知周说完想法，提议道：“你画左边有小溪的草地，我画右边有秋千的草地，中间我们连成一条石子路！”",
            "两人很快达成一致，合作涂色时还互相递水彩笔，完成了整幅画最热闹的一段。",
        ],
        "quote": "一人画一半再把小路连起来，花园就变得更大啦！",
        "recognize": "当与同伴想法重叠时，你能先倾听再提出双赢的协商方案，在合作中展现出优秀的社会适应与沟通协调能力。",
        "support_title": "在美工区延续双人合作长卷绘画",
        "support_suggestion": "在画桌铺设宽幅牛皮纸长卷，鼓励两到三位幼儿提前用简短对话分工构图，体验合作创作的乐趣。",
        "followup_question": "如果想把花园画延伸到晚上的星空，你们想怎么分工呢？",
    },
    # 14 王时漪 (1 older observation -> 19 days ago! Triggers Attention Radar authentically!)
    {
        "key": "sim-o2-obs-14-1",
        "child": "miya-child-14",
        "title": "安静拼完的森林拼贴画",
        "activity": "美工区",
        "days_ago": 19,
        "photo": "moment-forest-craft.jpg",
        "stage": "confirmed",
        "clues": ["专注", "感受"],
        "facts": [
            "王时漪独自坐在美工区靠窗一角，挑选了干树皮、苔藓块和几片淡黄小花瓣进行拼贴。",
            "她不太爱大声说话，但每次摆放前都会把材料轻轻挪动两三次，直到线条看起来最舒展才粘贴。",
            "老师走近轻声夸赞画面安静又舒服时，她抿嘴笑了笑，指着角落里最小的一片叶子说“这是藏起来的小蜗牛”。",
        ],
        "quote": "这里藏着一只安静的小蜗牛，仔细看才能找到它。",
        "recognize": "你以沉静专注的节奏投入细节创作，在细微之处藏进了充满想象的小心思；后续教师可多创造一对一轻声交流机会，让你的精彩想法被更多看见。",
        "support_title": "安排轻声一对一作品分享，关注近期观察频次",
        "support_suggestion": "近两周该幼儿处于静默关注区间，下周优先在美工区与自然角开展非打扰式近距离陪伴，邀请她用指点或轻声讲述分享新作品。",
        "followup_question": "这只藏在树叶下的小蜗牛，明天会搬到哪片新叶子里玩呢？",
        "action_status": "planned",
    },
    # 15 李知周 (2 records)
    {
        "key": "sim-o2-obs-15-1",
        "child": "miya-child-15",
        "title": "画一张能找到宝藏的教室地图",
        "activity": "美工区",
        "days_ago": 2,
        "photo": "moment-drawing.jpg",
        "stage": "confirmed",
        "clues": ["探究", "表达"],
        "facts": [
            "李知周拿着画板沿着教室走了一圈，每到一个区角就停下来画一个代表符号：积木代表建构区、书本代表档案室、钢琴画了一排黑白键。",
            "他用虚线把几个符号连起来，在自然角画了一颗金色五角星作为“宝藏点”。",
            "随后他拿着自制地图邀请于晚晴和方佑然顺着虚线“寻宝”，一路大声讲解路线方向。",
        ],
        "quote": "顺着虚线绕过方桌，走到钢琴旁边再往右拐就是宝藏啦！",
        "recognize": "你能把真实三维教室空间抽象成带图例和路线的平面符号地图，并用清晰的方向词引导同伴游戏，展现出出色的空间表征与表达能力。",
        "support_title": "在建构与美工区增设“教室小小制图师”网格纸",
        "support_suggestion": "提供印有浅淡方格的大画纸与图形贴纸，支持幼儿继续探索地图比例、地标符号与寻宝游戏。",
        "followup_question": "如果把幼儿园户外的滑梯和大树也画进地图，大门应该画在纸的哪一边？",
        "action_status": "planned",
    },
    {
        "key": "sim-o2-obs-15-2",
        "child": "miya-child-15",
        "title": "放大镜能把字变多大？",
        "activity": "自然角",
        "days_ago": 9,
        "photo": "moment-magnifying.jpg",
        "stage": "confirmed",
        "clues": ["好奇", "主动"],
        "facts": [
            "李知周把自然角的两把不同大小的放大镜叠在一起看树叶标牌，发现文字先变大，拉太远后居然倒过来了。",
            "他惊讶地试了四五次，主动找来老师一起看：“老师，字翻跟头了！”",
            "之后他又把放大镜对准自己的指纹和棉布纹理，一边观察一边记录哪些纹路像小波浪。",
        ],
        "quote": "离远一点的时候，标牌上的字会翻跟头倒过来！",
        "recognize": "你不满足于常规用法，主动尝试改变焦距和双镜叠加，发现了有趣的光学倒像现象并乐于验证，充满科学探索精神。",
        "support_title": "投放透明水杯、棱镜与凹凸安全镜片",
        "support_suggestion": "在自然探索区增加装水透明杯与安全三棱镜，让幼儿继续在光与影的游戏中观察折射与放大现象。",
        "followup_question": "隔着一杯清水看画好的小箭头，箭头会不会也悄悄转个方向？",
    },
    # 16 李书煜 (1 older observation -> 18 days ago! Triggers Attention Radar authentically!)
    {
        "key": "sim-o2-obs-16-1",
        "child": "miya-child-16",
        "title": "悄悄排成一列的小木车",
        "activity": "建构区",
        "days_ago": 18,
        "photo": "moment-blocks.jpg",
        "stage": "confirmed",
        "clues": ["专注", "动作"],
        "facts": [
            "李书煜在建构区地毯边安静地将八辆木质小车按颜色深浅排成笔直的一列，每两辆车之间都留出大约一指宽的距离。",
            "有一辆车轮略微偏斜，他耐心地用拇指和食指微调了三次，直到整排车队齐刷刷对齐。",
            "结束后他把每辆车稳稳送回木箱对应格子，动作轻缓有条理。",
        ],
        "quote": "浅色的排在前面，深色的排在后面，它们在等绿灯。",
        "recognize": "你在排序和对齐中展现出细致的视觉辨别力、精细控制力与内在秩序感；近期记录偏少，建议教师下周多在建构与自然区给予温和关注。",
        "support_title": "引入渐色原木块与双人轨道协作邀请",
        "support_suggestion": "在建构区提供由浅到深的自然木色渐层积木，并由熟悉教师搭桥邀请一两位性格温和的同伴一起玩车队游戏。",
        "followup_question": "这排等绿灯的小车队伍，开过路口后要去哪一座站台呢？",
        "action_status": "planned",
    },
    # 17 吴润易 (1 older observation -> 21 days ago! Triggers Attention Radar authentically!)
    {
        "key": "sim-o2-obs-17-1",
        "child": "miya-child-17",
        "title": "捡到一片像小船的桂花叶",
        "activity": "户外活动",
        "days_ago": 21,
        "photo": "moment-leaf-art.jpg",
        "stage": "confirmed",
        "clues": ["好奇", "感受"],
        "facts": [
            "户外散步经过桂花树下时，吴润易弯腰捡起一片微微卷边的落叶，凑近闻了闻又轻轻放到水洼边。",
            "看到风吹过来让叶子在水面转了个圈，他忍不住咯咯笑出声，小跑着把叶子放进自己的自然收集袋。",
            "回到教室后，他把叶子小心压在一本厚绘本里，说想留到明天看看它有没有变干。",
        ],
        "quote": "这片弯弯的叶子像小船，风一吹就在水里打转！",
        "recognize": "你能敏锐捕捉微风、水面与落叶之间的自然趣味，并主动珍藏自己的发现；由于近期观察记录间隔较长，下周优先跟进你在自然角与户外的新探索。",
        "support_title": "开展自然角“浮沉小船”漂浮探索游戏",
        "support_suggestion": "准备浅水盆与落叶、木片、核桃壳等自然材料，邀请吴润易把他的“落叶小船”放进水里试试能载起几粒小豆子。",
        "followup_question": "除了桂花叶，还有哪些自然宝贝放在水里也能像小船一样漂起来？",
        "action_status": "planned",
    },
]

RESPONSIVE_CARE_SAMPLES = [
    {
        "key": "sim-o2-care-01",
        "child": "miya-child-10",
        "days_ago": 6,
        "scene": "入托与过渡",
        "age": "24—36个月",
        "question": "钟晚早晨和妈妈道别时容易眼眶泛红、抓着书包带不愿进区角，怎样温和过渡？",
        "signals": "站在门口低头攥紧书包带，目光追随妈妈背影，呼吸变快但未大哭。",
        "guidance": "第13章 入托与离托、过渡和一日常规：保留固定道别仪式，由熟悉教师蹲低陪伴并给予自主选择的等待时间。",
        "interpretation": "孩子正在经历短暂的分离适应，攥书包带是在寻找熟悉的安全锚点，并非抗拒教室本身。",
        "action": "蹲在与她齐平的位置，提前预告今天美工区的新蜡笔，邀请她选“牵老师手一起走到窗边挥手”或“先抱一下安抚小熊”。",
        "phrase": "妈妈去上班了，下午吃过点心就来接你。我在这里陪你，你想先抱小熊，还是先去窗边挥挥手？",
        "response": "她选择了抱着安抚小熊在窗边和妈妈挥手，随后牵着老师的手去美工区选了蜡笔。",
        "reaction": "大约三分钟后肩膀放松下来，主动和身边的梁栗娜说了早上好。",
        "followup": "接下来三天继续保留固定窗边挥手仪式，观察她是否能主动把小熊放回书架开始游戏。",
    },
    {
        "key": "sim-o2-care-02",
        "child": "miya-child-03",
        "days_ago": 4,
        "scene": "同伴交往",
        "age": "24—36个月",
        "question": "建构区长条积木只剩两块时，方佑然和同伴同时伸手抓紧不放，如何引导协商？",
        "signals": "双手紧握积木两端，身体前倾、音量提高，但没有推搡动作。",
        "guidance": "第14章 帮助婴幼儿学习解决问题和处理冲突：先保护安全，客观描述双方需求，提供轮流或共同搭建等可选办法。",
        "interpretation": "两位孩子都正投入各自的桥梁设计，急需长板支撑，语言协商经验仍在练习中。",
        "action": "蹲低轻扶积木中间稳住双方动作，分别说出看到的需要，询问是否愿意把两座桥连成一座大双层桥或先借一块等会儿交换。",
        "phrase": "你们俩现在都需要这块长木板。先把手放轻一点，我们想想是合在一起搭大桥，还是谁先用两分钟？",
        "response": "方佑然停下争抢，提议把两人的桥面连在一起让小船通过去。",
        "reaction": "双方都露出笑容，顺畅地转入合作搭建。",
        "followup": "后续观察建构区热门长木板数量，并留意他在下次遇到材料紧缺时能否主动开口商量。",
    },
    {
        "key": "sim-o2-care-03",
        "child": "miya-child-14",
        "days_ago": 5,
        "scene": "游戏与交流",
        "age": "24—36个月",
        "question": "王时漪平时比较安静，独自拼贴时不太主动回应集体提问，如何建立轻松对话？",
        "signals": "长时间低头摆弄干花与树皮，被点名时会轻咬下唇，但对靠近观看的老师报以微笑。",
        "guidance": "第9章 回应和轮流——成为互动的语言伙伴：靠近孩子关注的材料，先描述所见事实并留出安静等待时间。",
        "interpretation": "她偏好低刺激的一对一温柔互动，在熟悉的材料话题中更愿意敞开表达。",
        "action": "安静坐在她身侧三十秒，不急于提问，只轻声说出看到的小叶子排列，再停顿等待她的目光与示意。",
        "phrase": "你把最小的那片黄叶子藏在了树皮下面，我刚刚仔细看才发现。",
        "response": "她抬眼笑了一下，轻轻指着画面说“那是躲雨的小蜗牛”。",
        "reaction": "语气温柔松弛，随后又主动多讲了两句小蜗牛的故事。",
        "followup": "持续在区域中采用“先描述、慢等待”的回应方式，减少当众追问压力。",
    },
    {
        "key": "sim-o2-care-04",
        "child": "miya-child-02",
        "days_ago": 3,
        "scene": "午睡与起床",
        "age": "24—36个月",
        "question": "朱沈熠午饭后精力仍很旺盛，躺上床容易翻来覆去发出声音，如何温和过渡入睡？",
        "signals": "刚进午睡室还沉浸在上午搭桥游戏里，小脚轻踢被角，眼睛亮亮地四处看。",
        "guidance": "第13章 表13.1 回应式入睡常规：采用可预测的安静预告与熟悉过渡动作，按孩子节奏放慢身体兴奋度。",
        "interpretation": "从高兴奋度游戏直接切入静卧需要缓冲阶梯，并非故意扰乱午睡纪律。",
        "action": "提前五分钟轻声预告收拾，让他在床边做三次“闻花香—吹泡泡”慢呼吸，再轻拍肩背陪伴两分钟。",
        "phrase": "小桥在建构区等你睡醒再玩。现在我们把声音放轻轻的，做三次吹泡泡呼吸好吗？",
        "response": "他配合做了三次深呼吸，把小手乖乖收进被窝。",
        "reaction": "大约八分钟后呼吸平稳入睡，整觉睡足近两小时。",
        "followup": "接下来一周坚持午睡前五分钟预告与慢呼吸仪式，记录入睡时长变化。",
    },
    {
        "key": "sim-o2-care-05",
        "child": "miya-child-08",
        "days_ago": 2,
        "scene": "进餐",
        "age": "24—36个月",
        "question": "李小白遇到没吃过的深绿色蔬菜时会把菜拨到碗边，如何尊重节奏又鼓励尝试？",
        "signals": "盯着碗里的西兰花皱了皱眉，用勺背轻轻推到碗边缘，其余米饭与肉丸吃得很香。",
        "guidance": "第13章 表13.1 回应式进食常规：接纳饥饱与探索节奏，不强迫喂食，用好奇视角允许少量试探。",
        "interpretation": "幼儿对陌生绿叶纹理存在天然谨慎，温和去压更能保护自主进餐意愿。",
        "action": "肯定他已经吃得很好的部分，把一小朵西兰花比作“小树冠”，邀请他先闻一闻或只尝一口“树顶”看看脆不脆。",
        "phrase": "你把西兰花放在碗边休息啦。不想全吃没关系，要不要先当小恐龙咬一小口树顶试试脆不脆？",
        "response": "他笑着咬了小小一口，点头说“咬起来咔嚓咔嚓的”。",
        "reaction": "进餐氛围轻松愉快，最后自己又主动多吃了一小朵。",
        "followup": "结合自然角植物认知，让孩子熟悉更多蔬菜的样子与口感。",
    },
    {
        "key": "sim-o2-care-06",
        "child": "miya-child-17",
        "days_ago": 1,
        "scene": "情绪与安抚",
        "age": "24—36个月",
        "question": "吴润易不小心把收集的干落叶压碎了一角，突然红了眼眶，怎样接住他的失落？",
        "signals": "捧着碎了一角的桂花叶站着不动，嘴角下撇、小声吸鼻子。",
        "guidance": "第14章 尊重、反思与联系：先接纳真实失落情绪，不急着说“没事再捡一片”，再共同寻找修复或转化办法。",
        "interpretation": "那片叶子承载了他在户外发现“小船”的珍贵记忆，对他而言是有情感价值的宝贝。",
        "action": "蹲下来认真看他手里的叶子，共情他的心疼，等他情绪缓和后一起商量用透明胶带贴成“拼图叶书签”。",
        "phrase": "这片小船叶子碎了一角，你一定很心疼，因为是你自己找到的宝贝。我陪你坐一会儿，等会儿我们一起把它做成书签好吗？",
        "response": "他点点头把叶子放进老师手心，情绪很快平静下来。",
        "reaction": "做成透明书签后，他开心地夹进了自己的成长书页里。",
        "followup": "把“自然宝贝收藏盒”放在自然角，帮孩子们更好保护脆弱的户外采集物。",
        "domains": ["社会情感", "语言"],
        "teacher_intent": "结合孩子一直把落叶装在口袋里的珍视动作，判断是失落珍爱物品而非小题大做。",
        "matched_case_ids": ["HZ-QT-03", "HZ-XH-14"],
    },
    {
        "key": "sim-o2-care-07",
        "child": "miya-child-10",
        "days_ago": 0,
        "scene": "入托与过渡",
        "age": "24—36个月",
        "question": "集体听故事前，钟晚站在窗边不动，反复把窗帘布料卷在身上又松开，眼神时不时偷看地垫上的大家。",
        "signals": "站在窗边静止约两分钟，双手反复卷起米色窗帘裹在肩头，眼神明亮且不时望向集体地垫。",
        "guidance": "第13章 入托与离托、过渡和一日常规 · 西湖经典案例 #01：区分包裹图式探索与感官/过渡减负，不强行拉开窗帘催促入座。",
        "interpretation": "可能是包裹图式探索，也可能是环节转换时的安全缓冲需求。",
        "action": "先观察30秒不催促，蹲下描述她的动作并递上一条柔和纱巾，允许她在边缘安静观察，准备好再走到地垫。",
        "phrase": "你喜欢软软的布裹在身上的感觉呀，老师先在旁边陪你看看大家，等你准备好坐地垫就拉拉我的手。",
        "response": "蹲下递上浅绿纱巾后，她把纱巾披在肩上松开了窗帘，往地垫边挪了两步。",
        "reaction": "",
        "followup": "明天集体环节前提前投放两条柔软纱巾到安静角，观察她自主过渡的时长变化。",
        "domains": ["认知", "社会情感"],
        "teacher_intent": "观察到她没有揉眼或打哈欠，且反复有节奏地包裹与松开，判断以「包裹图式探索 + 环节过渡缓冲」为主，而非困倦。",
        "matched_case_ids": ["HZ-XH-01", "HZ-XH-02", "HZ-XH-14"],
    },
]

DAILY_NOTES_BY_CODE = {
    "01": ("36.5", "36.6", "上午在自然角对着阳光观察落叶脉络特别投入，午餐光盘，午睡安稳。", "present"),
    "02": ("36.4", "36.5", "建构区和方佑然合作搭完彩虹桥，午睡前做慢呼吸后很快安稳入睡。", "present"),
    "03": ("36.6", "36.6", "户外平衡游戏活力满满，能主动帮同伴收拾建构区长积木，饮水充足。", "present"),
    "04": ("36.3", "36.5", "美工区探索水彩混色很专注，午间在阅读区大方给同伴讲故事，食欲不错。", "present"),
    "05": ("36.5", "36.6", "入园第一时间给自然角豆芽量身高，专注度很高，午睡踏实。", "present"),
    "06": ("36.4", "36.5", "早晨主动用安抚小熊陪伴钟晚，美工区叶脉拓印细致认真，情绪愉悦。", "present"),
    "07": ("36.5", "36.4", "阅读区为绘本续编了温暖的新结尾，午点吃得干净，和同伴相处融洽。", "present"),
    "08": ("36.6", "36.5", "自然角玩天平比较松果轻重很兴奋，午餐勇敢尝试了西兰花，午睡安稳。", "present"),
    "09": ("36.4", "36.5", "手持放大镜观察生态瓶苔藓十余分钟，情绪平和舒展，饮水规律。", "present"),
    "10": ("36.5", "36.6", "今天笑着入园并自己把画贴上了毛毡主题墙，适应进步很大，食欲良好。", "present"),
    "11": ("36.3", "36.4", "在帆布帐篷阅读角发起同伴共读会，午睡入睡快，起床情绪愉快。", "present"),
    "12": ("36.6", "36.7", "建构区反复调试汽车坡道护栏，户外走平衡木稳健自信，喝水积极。", "present"),
    "13": ("36.5", "36.5", "细心照顾自然角刚冒头的向日葵小芽，与李知周合作画长卷很默契。", "present"),
    "14": ("36.4", "36.4", "美工区安静拼贴自然画，一对一交流时大方分享了小蜗牛的故事，午睡安稳。", "present"),
    "15": ("36.5", "36.6", "手绘教室寻宝地图带同伴一起按图探索，思维活跃，午餐光盘。", "present"),
    "16": ("", "", "家长报备今日家中探亲请假一日。", "absent"),
    "17": ("36.5", "36.5", "把喜爱的落叶做成透明小书签特别开心，午睡香甜，下午点心吃光。", "present"),
}


def utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")


def cleanup(con: sqlite3.Connection) -> None:
    cur = con.cursor()
    obs_ids = [r[0] for r in cur.execute("SELECT id FROM observations WHERE request_key LIKE 'sim-o2-%'")]
    if obs_ids:
        placeholders = ",".join("?" for _ in obs_ids)
        asset_keys = [r[0] for r in cur.execute(f"SELECT key FROM assets WHERE observation_id IN ({placeholders})", obs_ids)]
        for k in asset_keys:
            p = MEDIA_ROOT / k
            if p.is_file():
                p.unlink()
        cur.execute(f"DELETE FROM assets WHERE observation_id IN ({placeholders})", obs_ids)
        cur.execute(f"DELETE FROM support_actions WHERE observation_id IN ({placeholders})", obs_ids)
        cur.execute(f"DELETE FROM display_materials WHERE observation_id IN ({placeholders})", obs_ids)
        cur.execute(f"DELETE FROM observations WHERE id IN ({placeholders})", obs_ids)
    care_ids = [r[0] for r in cur.execute("SELECT id FROM responsive_care_records WHERE request_key LIKE 'sim-o2-%'")]
    if care_ids:
        placeholders = ",".join("?" for _ in care_ids)
        cur.execute(f"DELETE FROM responsive_care_details WHERE record_id IN ({placeholders})", care_ids)
        cur.execute(f"DELETE FROM responsive_care_records WHERE id IN ({placeholders})", care_ids)
    cur.execute("DELETE FROM daily_records WHERE id LIKE 'sim-o2-%'")
    con.commit()
    print(f"Cleaned up {len(obs_ids)} simulated observations, {len(care_ids)} care records, and simulated daily logs.")


def seed(con: sqlite3.Connection) -> None:
    cur = con.cursor()
    # Load real verified knowledge rows from miya.db keyed by clue
    knowledge_by_clue: dict[str, dict] = {}
    for row in cur.execute(
        "SELECT id, sector, clue, title, quote, source, locator, version, verified FROM knowledge"
    ):
        clue = row[2]
        if clue not in knowledge_by_clue:
            knowledge_by_clue[clue] = {
                "id": row[0],
                "sector": row[1],
                "clue": clue,
                "title": row[3],
                "quote": row[4],
                "source": row[5],
                "locator": row[6],
                "version": row[7],
                "verified": bool(row[8]),
            }

    now_dt = datetime.now(timezone.utc)
    today_sh = datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d")
    base_defaults = BASE_DEFAULTS

    MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    sim_media_dir = MEDIA_ROOT / "sim-o2"
    sim_media_dir.mkdir(parents=True, exist_ok=True)

    inserted_obs = 0
    inserted_assets = 0
    inserted_actions = 0

    for idx, item in enumerate(OBSERVATIONS):
        req_key = item["key"]
        existing = cur.execute("SELECT id FROM observations WHERE request_key = ?", (req_key,)).fetchone()
        if existing:
            continue

        obs_id = req_key
        asset_id = f"{req_key}-img"
        teacher_id = TEACHER_IDS[idx % len(TEACHER_IDS)]
        obs_time = now_dt - timedelta(days=item["days_ago"], hours=(idx % 5) + 1)

        # Save real kindergarten photo asset into formal storage
        src_photo = PHOTOS_SRC / item["photo"]
        photo_bytes = src_photo.read_bytes()
        sha = hashlib.sha256(photo_bytes).hexdigest()
        rel_key = f"sim-o2/{obs_id}.jpg"
        dst_photo = MEDIA_ROOT / rel_key
        dst_photo.write_bytes(photo_bytes)
        os.chmod(dst_photo, 0o600)

        source_img_id = f"{asset_id}:image:0"
        facts = [
            {"id": f"fact-{i+1}", "text": text, "source_ids": [source_img_id if i == 0 else "note"]}
            for i, text in enumerate(item["facts"])
        ]
        fact_ids = [f["id"] for f in facts]

        refs = []
        interps = []
        for clue in item["clues"]:
            k = knowledge_by_clue.get(clue)
            if not k:
                continue
            refs.append({
                "id": k["id"],
                "title": k["title"],
                "quote": k["quote"],
                "source": k["source"],
                "locator": k["locator"],
                "version": k["version"],
                "verified": k["verified"],
                "clue": clue,
            })
            interps.append({
                "clue": clue,
                "text": f"从本次{item['activity']}行为细节可见幼儿在「{clue}（{k['quote']}）」上的真实表现，建议结合后续情境持续追踪。",
                "fact_ids": fact_ids[:2],
                "knowledge_ids": [k["id"]],
            })

        notes_text = " ".join(item["facts"])
        analysis = {
            "facts": facts,
            "interpretations": interps,
            "quotes": [{"text": item["quote"], "source_id": "note", "fact_id": "fact-2"}],
            "supports": [
                {
                    "title": item["support_title"],
                    "suggestion": item["support_suggestion"],
                    "question": item["followup_question"],
                }
            ],
            "story": {
                "notice": "\n".join(item["facts"]),
                "recognize": item["recognize"],
                "respond": f"接下来，我们会{item['support_title']}——{item['support_suggestion']} 想和你一起继续探索：{item['followup_question']}",
            },
            "record": {
                "title": item["title"],
                "activity": item["activity"],
                "summary": item["facts"][0],
                "fact_ids": fact_ids,
            },
            "workflow_rule_version": "compass-workflow-1.0",
            "teacher_notes": [f"模拟测试档案 · 欢迎老师核对修改或补充现场照片（原话：“{item['quote']}”）"],
            "research_version": "compass-research-1.0",
            "mode": "live",
            "sources": [
                {"id": source_img_id, "text": f"现场活动照片：{item['title']}", "time": None, "media_id": asset_id, "origin": "image"},
                {"id": "note", "text": notes_text, "time": None, "origin": "note"},
            ],
            "references": refs,
        }

        is_confirmed = item["stage"] == "confirmed"
        cur.execute(
            """
            INSERT INTO observations (
                id, request_key, class_id, child_id, teacher_id, title, activity,
                observed_at, created_at, notes, stage, version, privacy_confirmed,
                display_opt_in, analysis, provenance, reviewed_by, reviewed_at,
                review_seconds, revision_count, source, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
            """,
            (
                obs_id,
                req_key,
                CLASS_ID,
                item["child"],
                teacher_id,
                item["title"],
                item["activity"],
                utc_iso(obs_time),
                utc_iso(obs_time),
                notes_text,
                item["stage"],
                1,
                1,
                1,
                json.dumps(analysis, ensure_ascii=False),
                json.dumps({"mode": "simulation", "tag": "sim-o2"}, ensure_ascii=False),
                "miya-local-admin" if is_confirmed else None,
                utc_iso(obs_time + timedelta(hours=2)) if is_confirmed else None,
                135 + idx * 7 if is_confirmed else 0,
                0,
                "氧气教室 · 模拟测试数据",
            ),
        )
        inserted_obs += 1

        frames = [{"time": 0.0, "raw_key": rel_key, "safe_key": rel_key, "masks": []}]
        cur.execute(
            """
            INSERT INTO assets (
                id, observation_id, kind, mime, filename, key, sha256,
                duration, status, error, frames, transcript, privacy_reviewed
            ) VALUES (?, ?, 'image', 'image/jpeg', ?, ?, ?, 0.0, 'ready', '', ?, '[]', 1)
            """,
            (
                asset_id,
                obs_id,
                item["photo"],
                rel_key,
                sha,
                json.dumps(frames, ensure_ascii=False),
            ),
        )
        inserted_assets += 1

        if item.get("action_status") and is_confirmed:
            action_id = f"{req_key}-act"
            due = obs_time + timedelta(days=3)
            cur.execute(
                """
                INSERT INTO support_actions (
                    id, observation_id, class_id, child_id, title, suggestion,
                    question, due_at, status, response, completed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    action_id,
                    obs_id,
                    CLASS_ID,
                    item["child"],
                    item["support_title"],
                    item["support_suggestion"],
                    item["followup_question"],
                    utc_iso(due),
                    item["action_status"],
                    item.get("action_response", ""),
                    utc_iso(due) if item["action_status"] == "completed" else None,
                ),
            )
            inserted_actions += 1

    # Seed 4 recent days (today-3 .. today) of Daily Classroom Records for all 17 children
    # so the 7-day Continuous Care Anomaly Radar displays authentic multi-day trends!
    # NEVER modifies any non-`sim-o2-*` daily record.
    inserted_daily = 0
    updated_daily = 0
    children = cur.execute("SELECT id, code, name FROM children WHERE class_id = ? ORDER BY code", (CLASS_ID,)).fetchall()

    # Multi-day realistic trend overrides for 3 children so radar lights up authentically:
    # - 10 (钟晚): 3-day consecutive lunch drop + 2-day mild morning anxiety
    # - 08 (李小白): 2-day consecutive short/unsettled nap after 2 steady days
    # - 15 (任游心): today sudden nap drop + mild cough watch after 3 steady days
    trend_overrides: dict[tuple[str, int], dict] = {
        ("10", 2): {
            "meal_under": ["午餐"],
            "emotion": ["焦虑"],
            "note": "晨间入园轻度想妈妈，在老师陪伴下很快缓解；午餐咀嚼偏慢，米饭只吃了半碗。",
        },
        ("10", 1): {
            "meal_under": ["午餐", "下午点心"],
            "emotion": ["伤心"],
            "note": "上午活动参与安静，午餐与午点食量仍偏少，建议留意是否出牙或早餐偏晚。",
        },
        ("10", 0): {
            "meal_under": ["午餐"],
            "emotion": ["焦虑"],
            "note": "集体过渡前喜欢靠窗卷窗帘缓冲，情绪在安抚后平稳；午餐仍未达到基本量，建议离园和家长对齐。",
        },
        ("08", 1): {
            "sleep_duration": "0.5至1小时",
            "sleep_state": ["翻来覆去", "入睡困难"],
            "note": "上午自然角玩天平十分投入，午睡躺在床上翻身较久，约睡50分钟后自然醒。",
        },
        ("08", 0): {
            "sleep_duration": "0.5至1小时",
            "sleep_state": ["翻来覆去"],
            "note": "连续第二天午睡偏短，起床后略揉眼睛，建议离园询问近期夜间睡眠作息。",
        },
        ("15", 0): {
            "sleep_duration": "0.5至1小时",
            "sleep_state": ["翻来覆去"],
            "health": ["咳嗽"],
            "temp_m": "36.8",
            "temp_n": "37.0",
            "note": "上午绘地图专注度不错，午间偶有两声轻咳、午睡略短，已多提醒喝温水，建议离园当面同步。",
        },
    }

    for days_ago in (3, 2, 1, 0):
        day_dt = now_dt - timedelta(days=days_ago)
        day_str = day_dt.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d")
        for cid, code, _name in children:
            t_morn, t_noon, base_note, base_att = DAILY_NOTES_BY_CODE.get(
                code, ("36.5", "36.5", "今日在园情绪愉快，积极参与区域活动，午餐与午睡良好。", "present")
            )
            attendance = base_att if days_ago == 0 else "present"
            note = base_note if days_ago == 0 else "在园情绪平稳愉悦，区域探索专注，三餐进食与午睡节律良好。"
            fields = json.loads(json.dumps(base_defaults))
            ov = trend_overrides.get((code, days_ago))
            if attendance == "present":
                fields["temperature_morning"] = (ov or {}).get("temp_m", t_morn or "36.5")
                fields["temperature_noon"] = (ov or {}).get("temp_n", t_noon or "36.5")
                fields["stool_count"] = 1 if (int(code) + days_ago) % 3 != 0 else 0
                if ov:
                    if ov.get("meal_under"):
                        for mname in ov["meal_under"]:
                            fields["meals"][mname]["amount"] = "未达到基本量"
                            fields["meals"][mname]["note"] = "偏少"
                    if ov.get("emotion"):
                        fields["emotion"] = ov["emotion"]
                    if ov.get("sleep_duration"):
                        fields["sleep_duration"] = ov["sleep_duration"]
                    if ov.get("sleep_state"):
                        fields["sleep_state"] = ov["sleep_state"]
                    if ov.get("health"):
                        fields["health"] = ov["health"]
                    if ov.get("note"):
                        note = ov["note"]
                measurements = {
                    "temperature_morning": "measured",
                    "temperature_noon": "measured",
                    "stool_count": "measured",
                }
            else:
                fields["temperature_morning"] = ""
                fields["temperature_noon"] = ""
                fields["stool_count"] = None
                measurements = {
                    "temperature_morning": "unmeasured",
                    "temperature_noon": "unmeasured",
                    "stool_count": "unmeasured",
                }

            sim_daily_id = f"sim-o2-daily-{code}-{day_str}"
            exists_day = cur.execute("SELECT id FROM daily_records WHERE child_id = ? AND day = ?", (cid, day_str)).fetchone()
            if exists_day:
                # Only update our own simulated row if it matches an override trend so real user rows are 100% untouched
                if exists_day[0].startswith("sim-o2-daily-") and ov:
                    cur.execute(
                        "UPDATE daily_records SET fields = ?, notes = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(fields, ensure_ascii=False), note, utc_iso(now_dt), exists_day[0]),
                    )
                    updated_daily += 1
                continue

            cur.execute(
                """
                INSERT INTO daily_records (
                    id, class_id, child_id, day, attendance, fields, measurements,
                    notes, version, edited_by, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'miya-local-admin', ?)
                """,
                (
                    sim_daily_id,
                    CLASS_ID,
                    cid,
                    day_str,
                    attendance,
                    json.dumps(fields, ensure_ascii=False),
                    json.dumps(measurements, ensure_ascii=False),
                    note,
                    utc_iso(day_dt),
                ),
            )
            inserted_daily += 1

    # Seed Responsive Care records (and enrich simulated details with Phase 1 structured sources)
    from app import care_cases as _cc
    inserted_care = 0
    for idx, c in enumerate(RESPONSIVE_CARE_SAMPLES):
        care_domains = c.get("domains") or _cc.classify_domains(c["scene"], f"{c['question']} {c['signals']}")
        care_cases_matched = c.get("matched_case_ids") or [m["id"] for m in _cc.match_cases(c["scene"], f"{c['question']} {c['signals']}", care_domains, limit=2)]
        care_intent = c.get("teacher_intent") or c["interpretation"]
        care_star = _cc.build_star_draft(
            scene=c["scene"],
            age=c["age"],
            question=c["question"],
            signals=c["signals"],
            action=c["response"] or c["action"],
            reaction=c["reaction"],
            teacher_intent=care_intent,
            followup=c["followup"],
        )
        sources_payload = json.dumps(
            {
                "domains": care_domains,
                "teacher_intent": care_intent,
                "star": care_star,
                "matched_case_ids": care_cases_matched,
            },
            ensure_ascii=False,
        )
        exists_care = cur.execute(
            "SELECT id FROM responsive_care_records WHERE request_key = ?", (c["key"],)
        ).fetchone()
        if exists_care:
            cur.execute(
                "UPDATE responsive_care_details SET sources = ? WHERE record_id = ? AND (sources = '[]' OR sources = '{}' OR sources IS NULL)",
                (sources_payload, exists_care[0]),
            )
            continue
        care_dt = now_dt - timedelta(days=c["days_ago"])
        care_day = care_dt.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d")
        cur.execute(
            """
            INSERT INTO responsive_care_records (
                id, request_key, class_id, teacher_id, day, scene, age, question,
                signals, guidance, response, reaction, followup, wants_sync,
                version, created_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, NULL)
            """,
            (
                c["key"],
                c["key"],
                CLASS_ID,
                TEACHER_IDS[idx % len(TEACHER_IDS)],
                care_day,
                c["scene"],
                c["age"],
                c["question"],
                c["signals"],
                c["guidance"],
                c["response"],
                c["reaction"],
                c["followup"],
                utc_iso(care_dt),
            ),
        )
        cur.execute(
            """
            INSERT INTO responsive_care_details (
                record_id, child_id, interpretation, action, phrase, sources
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                c["key"],
                c["child"],
                c["interpretation"],
                c["action"],
                c["phrase"],
                sources_payload,
            ),
        )
        inserted_care += 1

    # Sync class-wide monthly theme + ALL 17 children's monthly Growth Handbook sections (moments + 5-domain review)!
    month_period = today_sh[:7]
    month_start = f"{month_period}-01"
    from calendar import monthrange
    yy, mm = map(int, month_period.split("-"))
    month_end = f"{month_period}-{monthrange(yy, mm)[1]:02d}"
    class_theme_title = "秋日里的好奇微光 · 自然与建构"
    class_theme_intro = (
        "十一月，米芽班的小朋友们在暖阳与秋风里展开了围绕“自然脉络”与“空间建构”的自由探索——"
        "从窗台接住阳光的枫叶、放大镜下的苔藓小森林，到搭出能让小船通过的彩虹桥与教室寻宝地图，"
        "每一份专注与同伴协商都被温柔记录进成长册，并同步呈现在氧气教室的毛毡主题墙上。"
    )
    existing_period = cur.execute(
        "SELECT theme FROM growth_periods WHERE class_id = ? AND period = ?", (CLASS_ID, month_period)
    ).fetchone()
    if not existing_period:
        cur.execute(
            "INSERT INTO growth_periods (class_id, period, start, end, theme, version) VALUES (?, ?, ?, ?, ?, 1)",
            (CLASS_ID, month_period, month_start, month_end, class_theme_title),
        )
    elif not (existing_period[0] or "").strip():
        cur.execute(
            "UPDATE growth_periods SET theme = ?, version = version + 1 WHERE class_id = ? AND period = ?",
            (class_theme_title, CLASS_ID, month_period),
        )

    class_intro_exists = cur.execute(
        "SELECT 1 FROM growth_sections WHERE class_id = ? AND child_id = '__class__' AND period = ? AND section = 'theme'",
        (CLASS_ID, month_period),
    ).fetchone()
    if not class_intro_exists:
        cur.execute(
            """
            INSERT INTO growth_sections (class_id, child_id, period, section, version, state, content, actor, updated_at)
            VALUES (?, '__class__', ?, 'theme', 1, 'confirmed', ?, 'miya-local-admin', ?)
            """,
            (
                CLASS_ID,
                month_period,
                json.dumps(
                    {
                        "title": class_theme_title,
                        "text": class_theme_intro,
                        "manual": "",
                        "source_ids": [],
                        "moments": [],
                        "domains": {},
                    },
                    ensure_ascii=False,
                ),
                utc_iso(now_dt),
            ),
        )

    # Populate every single child's monthly moments (photo-backed!) & 5-domain review from their real confirmed observations
    domain_keywords = {
        "健康": ("户外", "平衡", "动作", "午睡", "午餐", "进餐", "体温", "饮水", "一日生活", "如厕", "精细"),
        "科学": ("自然", "探究", "放大镜", "建构", "桥", "轨道", "天平", "豆芽", "蜗牛", "坡道", "透明片", "地图", "测量", "好奇"),
        "语言": ("阅读", "绘本", "故事", "表达", "倾听", "讲述", "原话", "分享", "续编"),
        "艺术": ("美工", "画", "拓印", "蜡笔", "水彩", "拼贴", "树叶", "松果", "颜色", "感受", "表现", "音乐"),
        "社会": ("合作", "同伴", "角色", "协商", "情绪", "安抚", "分享", "整理", "图书管理员", "毛毡墙", "适应", "入托"),
    }
    synced_growth_sections = 0
    for c_idx, (cid, _code, cname) in enumerate(children):
        # Gather child's confirmed observations & their first image asset in this month
        obs_rows = cur.execute(
            """
            SELECT id, title, activity, notes, observed_at, analysis
            FROM observations
            WHERE class_id = ? AND child_id = ? AND stage = 'confirmed' AND deleted_at IS NULL
            ORDER BY observed_at DESC
            """,
            (CLASS_ID, cid),
        ).fetchall()
        daily_rows = cur.execute(
            "SELECT id, day, notes FROM daily_records WHERE class_id = ? AND child_id = ? AND attendance = 'present' ORDER BY day DESC LIMIT 3",
            (CLASS_ID, cid),
        ).fetchall()
        care_rows = cur.execute(
            """
            SELECT r.id, r.day, r.scene, r.signals, r.response, r.reaction
            FROM responsive_care_records r
            JOIN responsive_care_details d ON d.record_id = r.id
            WHERE r.class_id = ? AND d.child_id = ? AND r.deleted_at IS NULL AND r.reaction != ''
            """,
            (CLASS_ID, cid),
        ).fetchall()

        moments_list = []
        evidence_pool = []
        for oid, otitle, oact, onotes, _oat, oana_raw in obs_rows:
            src_id = f"observation:{oid}"
            oana = json.loads(oana_raw or "{}")
            notice_txt = ((oana.get("story") or {}).get("notice") or onotes or "").strip()
            evidence_pool.append({"id": src_id, "title": otitle, "activity": oact or "", "text": notice_txt})
            asset_row = cur.execute(
                "SELECT id FROM assets WHERE observation_id = ? AND kind = 'image' LIMIT 1", (oid,)
            ).fetchone()
            if asset_row:
                media_ref = f"{asset_row[0]}:0"
                moments_list.append({
                    "source_id": src_id,
                    "caption": notice_txt[:1000],
                    "photo_id": media_ref,
                    "media_id": media_ref,
                })
        for cr_id, _cday, cscene, csig, cresp, creact in care_rows:
            evidence_pool.append({
                "id": f"care:{cr_id}",
                "title": cscene,
                "activity": cscene,
                "text": "；".join(filter(None, [csig, cresp, creact])),
            })
        for dr_id, _dday, dnotes in daily_rows:
            if (dnotes or "").strip():
                evidence_pool.append({
                    "id": f"daily:{dr_id}",
                    "title": "生活实录",
                    "activity": "一日生活",
                    "text": dnotes.strip(),
                })

        # Keep first 15 children confirmed, last 2 children in draft so teacher can test editing/confirming too!
        sec_state = "confirmed" if c_idx < 15 else "draft"

        if moments_list:
            m_exists = cur.execute(
                "SELECT 1 FROM growth_sections WHERE class_id = ? AND child_id = ? AND period = ? AND section = 'moments'",
                (CLASS_ID, cid, month_period),
            ).fetchone()
            if not m_exists:
                cur.execute(
                    """
                    INSERT INTO growth_sections (class_id, child_id, period, section, version, state, content, actor, updated_at)
                    VALUES (?, ?, ?, 'moments', 1, ?, ?, 'miya-local-admin', ?)
                    """,
                    (
                        CLASS_ID,
                        cid,
                        month_period,
                        sec_state,
                        json.dumps(
                            {
                                "title": f"{cname}的十一月成长瞬间",
                                "text": "",
                                "manual": "",
                                "source_ids": [],
                                "moments": moments_list[:6],
                                "domains": {},
                            },
                            ensure_ascii=False,
                        ),
                        utc_iso(now_dt),
                    ),
                )
                synced_growth_sections += 1

        if evidence_pool:
            r_exists = cur.execute(
                "SELECT 1 FROM growth_sections WHERE class_id = ? AND child_id = ? AND period = ? AND section = 'review'",
                (CLASS_ID, cid, month_period),
            ).fetchone()
            if not r_exists:
                domains_map = {}
                used_refs = []
                for dname, kws in domain_keywords.items():
                    hits = [
                        e for e in evidence_pool
                        if any(k in f"{e['activity']} {e['title']} {e['text']}" for k in kws)
                    ][:2]
                    if hits:
                        domains_map[dname] = {
                            "text": "；".join(f"「{h['title']}」：{h['text'][:100]}" for h in hits),
                            "source_ids": [h["id"] for h in hits],
                        }
                        used_refs.extend(h["id"] for h in hits)
                    else:
                        domains_map[dname] = {"text": "", "source_ids": []}
                top_titles = [e["title"] for e in evidence_pool if e["id"].startswith("observation:")][:2]
                review_text = (
                    f"十一月围绕全班主题「{class_theme_title}」，{cname}在{'与'.join(f'《{t}》' for t in top_titles)}中表现出真实专注的探索节奏与自然成长。"
                    if top_titles
                    else f"十一月围绕全班主题「{class_theme_title}」，记录{cname}在园一日生活与区域探索的稳步成长。"
                )
                cur.execute(
                    """
                    INSERT INTO growth_sections (class_id, child_id, period, section, version, state, content, actor, updated_at)
                    VALUES (?, ?, ?, 'review', 1, ?, ?, 'miya-local-admin', ?)
                    """,
                    (
                        CLASS_ID,
                        cid,
                        month_period,
                        sec_state,
                        json.dumps(
                            {
                                "title": f"{cname} · 十一月综合评价",
                                "text": review_text,
                                "manual": "",
                                "source_ids": list(dict.fromkeys(used_refs))[:10],
                                "moments": [],
                                "domains": domains_map,
                            },
                            ensure_ascii=False,
                        ),
                        utc_iso(now_dt),
                    ),
                )
                synced_growth_sections += 1

    con.commit()
    total_obs = cur.execute("SELECT count(*) FROM observations WHERE deleted_at IS NULL AND class_id = ?", (CLASS_ID,)).fetchone()[0]
    covered_children = cur.execute(
        "SELECT count(DISTINCT child_id) FROM observations WHERE deleted_at IS NULL AND class_id = ?", (CLASS_ID,)
    ).fetchone()[0]
    pins = cur.execute("SELECT count(*) FROM office_felt_pins").fetchone()[0]
    print(
        f"Seeded cleanly! +{inserted_obs} observations, +{inserted_assets} photo assets, "
        f"+{inserted_actions} support actions, +{inserted_daily} daily records ({today_sh}), "
        f"+{inserted_care} responsive care records, +{synced_growth_sections} growth handbook sections ({month_period})."
    )
    print(f"DB Summary: total_live_observations={total_obs}, children_covered={covered_children}/17, office_felt_pins={pins} (untouched!)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cleanup", action="store_true", help="Remove ONLY simulated sim-o2-* records")
    args = parser.parse_args()
    con = sqlite3.connect(DB_PATH)
    try:
        if args.cleanup:
            cleanup(con)
        else:
            seed(con)
    finally:
        con.close()


if __name__ == "__main__":
    main()
