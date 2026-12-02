# 旧版建议、计划与四周预测

此目录仅保留用户明确要求兼容的核心。基线：`9087(2).zip` 的 `9087/frontend/src/api/aiSuggestion.ts`（文字建议、训练计划）和 `9087/workers/src/routes/predictions.ts`（报告四周预测）。没有沿用旧版凭证、鉴权、UI 或数据库连接。

| 能力 | V2 接口 | 兼容边界 |
| --- | --- | --- |
| 文字建议 | `generateAISuggestion(analysis, { apiKey })` | 按旧页面只传入检测的派生分析字段，不默认附上档案年龄、性别或照片。空 choices 仍返回空文本；网络、HTTP、JSON 错误仍使用旧回退。 |
| 训练计划 | `generateTrainingPlan(problems, { apiKey })` | 按旧页面只传问题标签。去除代码围栏后解析；合法但不完整的对象继续原样返回，展示层应明确反馈结果无法显示，而不要假报生成成功。对网络、HTTP、JSON 语法错误仍使用旧回退。 |
| 四周预测 | `calculatePrediction(assessments, exercises, education)` | 调用方按本账号、创建时间倒序取最近 10 次检测、20 条普通训练，加上全部学习记录；不按报告日期截断，也不纳入摄像头动作分析。零分回退、拼写 `futureForcast`、未取整风险分级及完整周分按旧函数。 |

建议、计划函数只从服务端以环境变量传入密钥；未配置时直接使用原本的本地回退，不进行外部请求。服务端用固定响应验证了协议和解析；没有验证线上 DeepSeek 可用性。预测算法是旧版规则模型而非临床预测。传入预测的数据范围应由报告页面明确显示，不应把“预测未来四周”误写成“只读取最近四周历史”。

在 V2 运行 `npm test`；单独执行 `node --import tsx --test tests/insights.test.mjs`。回归固定值是由独立执行旧版函数捕获的，保留请求 URL、方法、内容类型与 JSON 体，但不含 Authorization。要用原始基线重录，可运行 `node tests/insights-record-baseline.mjs "/path/to/9087(2).zip"`（Node 22.15+、Python 3；无远程调用）。生产数据、密钥及旧源码包不应进本仓库。
