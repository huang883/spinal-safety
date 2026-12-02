# 阶段 6：管理员与站点维护（本地验收）

## 安全引导与使用

1. 运行 `npm run db:migrate` 和 `npm run dev`，在本机注册一个供你使用的测试账号。没有内置或默认管理员账号，也没有迁移旧版密码、密码摘要或固定令牌。
2. 从本地 D1 查询该测试账号 ID，只对这一个 ID 设置管理员角色。下面的占位符必须替换为本地测试账号的真实 ID；保持 `--local`：

   ```sh
   npx wrangler d1 execute spine-v2 --local --command "SELECT id, username, role FROM users"
   npx wrangler d1 execute spine-v2 --local --command "UPDATE users SET role='admin' WHERE id='本地测试账号ID'"
   ```

3. 从 `/admin/login` 使用该账号的手机号或邮箱和注册密码登录，进入 `/admin/dashboard`。普通用户登录态不提供管理员访问权。兼容 API 调用者可使用同一登录接口获得可撤销的 Bearer 会话；浏览器客户端使用 HttpOnly Cookie。
4. 删除与重置默认禁用。只在一次性测试库的 `.dev.vars` 设置 `ADMIN_ALLOW_LOCAL_MUTATIONS=1` 后重启，并用 `127.0.0.1` 或 `localhost` 打开本地站点。即使配置已启用，非回环访问也不能执行这些操作。清理后关闭本地开关。这不是生产迁移或删除流程。

## 接口与区别

| 板块 | 操作或已保留 API |
| --- | --- |
| 会话 | `POST /api/admin/login`，`GET /api/admin/me`，`POST /api/admin/logout` |
| 用户与详情 | `GET /api/admin/users` 支持 `q`、`limit`、`offset`；`GET /api/admin/users/:id` 提供安全的资料摘要和本人检测总数，不返回密码或密码摘要；`POST /api/admin/users/:id/reset-password` 更新普通账户凭证并撤销旧会话；`DELETE /api/admin/users/:id?confirm=DELETE` 删除本地普通账户和活动关联记录 |
| 统计 | `GET /api/admin/stats` 返回当前用户总数、检测总数及 UTC 当天新增数（与旧口径相同） |
| 检测管理 | `GET /api/admin/assessments` 每页最多 100 条（可按用户 ID 筛选）；`GET /api/admin/assessments/debug` 提供最近插入的 20 条及原始 SQLite 字段类型；单条或指定用户所有检测的本地删除需要 `?confirm=DELETE` |
| 批量清理 | 先 `GET /api/admin/assessments/cleanup/preview`，逐条确认候选；仅本地允许 `POST /api/admin/assessments/cleanup`，请求体 `{"ids":["选中的记录ID"],"confirm":"DELETE"}`。写入前再次校验候选条件 |
| 站点 | `GET/POST /api/admin/site-status`（状态 `open` 或 `closed`）；`GET /api/admin/check-site` 可匿名检查。在关闭状态下，普通 API 503，健康探针和具备权限的管理接口仍可用，管理员可重新开启 |
| 商城/补测 | 商品、订单、补测和积分统计由阶段 5 的管理接口提供 |

旧清理规则先命中高评分不一致组（评分 ≥95 且头 >15、肩 >3、脊柱 >15、骨盆 >10 任一超限），其次识别四指标全部为空、0、空字符串或转换后非正数的组。后者可能包含有效全零或有方向的原始值，因此候选不是删除结论；不自动选中或批量执行。所选删除只清理本地记录，不改变既往检测奖励、连续月数或积分流水。完整用户删除则清理该账户名下的会话、档案、检测、普通和实时练习、计划、学习、预测、积分、订单和补测；不回填库存或修改其他账户的积分。脱敏迁移留档属于独立的来源证据，不从管理员界面直接操作。

删除、重置和开关站点写入只记录操作及必要 ID，不记录新密码、健康档案内容或收货信息。对关联数据的删除与低敏审计在同一 D1 批处理中，任一步失败整体回滚。

## 验证

```sh
node --import tsx --test tests/admin.test.ts
```

本地 Miniflare/D1 的 7 项测试涵盖角色隔离、会话撤销、生产风格非本地主机拒绝、双账户读写、密码摘要不外发、候选边界、显式选择和注入审计失败后回滚。未连接真实数据库，未触碰真实账号。
