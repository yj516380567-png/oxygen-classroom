# 托班知识与本地 Agent 接入

「氧气教室」的分组资料保存在钉钉知识库。初始化工具 `tools/publish_care_knowledge.py --book <整理稿.md>` 按名称对账并读取正文，索引文件只在完整读回后更新。审核钉钉文档改动后，班级管理员可在「回应性照护 → 氧气教室知识索引」点「从钉钉更新索引」，或用维护命令 `tools/publish_care_knowledge.py --refresh`。工作台会显示索引时间和各文档的版本指纹。

## Agent 提交

1. 老师在回应性照护填写幼儿、情境和速记，在「钉钉 Agent 照护收件」为当前速记生成提交凭证。凭证由工作台的教师会话签发，有效期 24 小时。已登录的本地客户端可用 `POST /api/care/agent-submissions/ticket`，提交 `class_id`、`child_id`、`day`（ISO 日期）、`scene`、`age` 和 `question`。
2. 用老师本人的园方 DWS 授权，将响应中的 `base_id`、`table_id` 和 `cells` 传入 `dws aitable record create --base-id <base_id> --table-id <table_id> --records '[{"cells": ...}]' --format json`。同一提交保存同一个创建 client token，写入结果不明确时按提交编号回读再处理。
3. 班级管理员点「接收钉钉提交」。工作台核对签名、老师状态和幼儿授权，并回写「待教师确认」或「未受理」。老师确认归档后，再次接收可读回「已归档」和对应照护记录编号。

专业知识可以通过 `dws wiki +node-list` 和 `dws doc +fetch` 按空间与文档 ID 读取。照护提交表只接收文字速记，媒体走工作台的授权上传入口。
