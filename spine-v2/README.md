# 脊安守护 V2

React / TypeScript 前端、Hono / Cloudflare Workers 服务和 D1 本地数据库。此版本仅用于本地开发与验收；没有生产部署或迁移真实数据。

## Windows 本地启动

安装 Node.js 22 或 24。进入本目录并依次运行：

```powershell
npm ci
npm run db:migrate
npm run dev
```

访问 http://127.0.0.1:5173/ 。首次使用：注册 → 登录 → 选择年龄组并填档案 → 三视角照片检测 → 保存 → 按记录 ID 打开报告。在历史列表打开较早记录，验证后一次保存没有覆盖它。报告链接要求本人登录；分享只包含本人主动确认的摘要和站点入口。

照片在浏览器内推理，发送关键点给 Worker 重算历史算法，不发送照片。安装阶段下载的 MediaPipe 资源与旧 CDN 固定版本逐文件比对一致；启动/构建时自动从依赖复制。无需浏览器运行时连接该 CDN。默认无 DeepSeek 凭证时使用旧版回退。若你有权开启 DeepSeek，用 `.dev.vars.example` 创建本地 `.dev.vars` 并填入服务端密钥。不要提交该文件或上传未经授权的用户数据。

## 验证

```powershell
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

浏览器端到端测试仅在测试中以固定关键点替换模型响应；账号、会话、Worker 和 D1 均实际运行。真实 MediaPipe 比对独立记录，不将两者混用。旧项目归档不随仓库分发。若有获授权的正、侧、背测试照片，按 [照片比对说明](src/photo/README.md) 复验。不要用真实身份和手机号跑测试。

## 主要入口

- `/register`、`/login`：账号
- `/onboarding`、`/account/profile`：个人档案
- `/assessments/new`：三视角照片检测
- `/reports`、`/reports/:id`：报告列表和本人报告
- `/coach`、`/tracking`：数字教练、普通训练、学习及历史
- `/coach/realtime`、`/coach/realtime/records`：摄像头和独立实时训练历史
- `/api/predictions/analyze`：以现有历史范围计算未来四周
- `/api/legacy/express/auth/{register,login}` 及 `/api/legacy/express/profile`：旧 Express 使用方的迁移入口；新版需重新登录，用户、报告 ID 为不透明字符串

详细状态见 [验收记录](docs/acceptance.md)。体态评分不作为医疗诊断。

## 积分、补测与管理员

- `/points`：积分余额、兑换、订单、流水和补测。
- `/admin`：管理员登录。商品、订单、补测和站点维护都在后台；没有默认管理员或默认密码。
- 建立本地管理员：先用普通注册流程创建**专用测试账号**，再在本目录用下列本地命令给这一行授予角色。把示例号码替换成自己的测试账号号码。启动或刷新后通过 `/admin` 登录。

```powershell
npx wrangler d1 execute spine-v2 --local --command "UPDATE users SET role='admin' WHERE phone='13900000000';"
```

- 只有回环地址并且本地 `.dev.vars` 明确设置 `ADMIN_ALLOW_LOCAL_MUTATIONS=1`，管理员才能重置密码、删除账号或删除检测。批量清理由管理员先预览、勾选、确认。默认关掉，不要对真实数据执行。
- 本地商城初始没有上架商品。从后台新建测试商品后，用另外一个测试账号兑换，确认积分、库存、流水和订单一致。不会自动发货。
- 旧数据兼容的本地演练见 [迁移说明](docs/migration.md)。真实、未脱敏或带凭证的数据库勿导入。
- 运行迁移回归测试还需要 Python 3。Windows 可以用 `$env:PYTHON = "python"` 指定可执行命令。
