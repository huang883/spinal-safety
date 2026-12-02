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
