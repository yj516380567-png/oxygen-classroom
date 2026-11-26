# WorkBuddy后续接入约定

当前可使用独立网页，老师无需打开Codex。WorkBuddy对接应以本系统业务操作为单位，不把服务器命令行权限交给老师。

| 业务能力 | 接口 | 约束 |
|---|---|---|
| 查看办公室、岗位和任务 | GET /api/office/state?class_id=… | 已登录教师的班级权限 |
| 交办生活实录或班级教研 | POST /api/office/tasks | capability、instruction、day、class_id、request_key |
| 修改教研草稿 | PATCH /api/office/tasks/{id}/draft | 原version＋原有证据引用 |
| 采用整理结果 | POST /api/office/tasks/{id}/approve | 最后一次人工审核，检查version |
| 重试未完成交办 | POST /api/office/tasks/{id}/retry | 仅failed/waiting状态 |
| 收集新需求 | POST /api/office/feature-requests | 教师与班级范围内保存 |
| 单人/多人观察 | /api/observation-batches | 复用创建、上传、对应对象、生成、草稿与整批审核 |
| Word、回访、靶展 | 既有daily、actions、materials接口 | 继续执行原授权、版本和发送约束 |

这些是网页登录与CSRF保护的业务接口，不是已发布的MCP服务器。未来接入WorkBuddy时，应在管理员确认的教师身份授权基础上增加受限MCP适配层，将上述业务操作映射为工具；不能复用管理员cookie、导出会话凭证或绕开审核。钉钉DWS个人连接仍按每位教师隔离。没有任何接口会把自然语言直接转换成shell命令。

每个新能力需要：一份岗位提示词或确定性程序、输入输出契约、班级权限、持久任务状态、对应结果面板、最终确认操作及失败恢复测试。只有这些就绪后才在办公室增加工位或按钮。
