# 照片检测兼容边界

- 基线：`9087(2).zip` 内的 `frontend/src/utils/poseDetection.ts` 与 `frontend/src/pages/AIDetect.tsx`。独立实现只保留旧算法可观察结果（阈值、计分、文案、顺序、缺值）；旧项目未改动，源码包不进入发布。
- 照片模型：`@mediapipe/pose@0.5.1675469404`，与实时分析的模型实例、配置分开。Vite 从锁定的 npm 依赖提供同源资源；Git 不含模型二进制。旧版 jsDelivr 同版本的 11 个必要文件与 npm 字节一致，校验值见 `pose-resource-sha256.txt`。上游 [MediaPipe](https://github.com/google-ai-edge/mediapipe)，npm 包声明 Apache-2.0。无模型升级，未复用旧照片。
- 识别前保留手机与桌面 UA 规则、尺寸、补齐偶数、白底、按原顺序映射及置信度门槛。检测图片只在浏览器读取；关键点发送给本平台服务以重算评分，原始照片不上传；主流程不在数据库保留原始关键点。
- 旧三图全成功只用正侧两图计分，背面筛选补充条目。只有背面识别时保留失败占位兼容输出，不作为有效检测入库。旧保存映射四个量化字段取第一个名称匹配，旧零值入库为 null。数值出自旧兼容映射，单位标签不代表精确临床测量。

## 复验

```sh
LEGACY_ZIP='/path/9087(2).zip' node --test tests/photo-parity.test.mjs
LEGACY_ZIP='/path/9087(2).zip' node tests/photo-browser-parity.mjs --blank
LEGACY_ZIP='/path/9087(2).zip' node tests/photo-browser-parity.mjs /path/front.jpg /path/side.jpg /path/back.jpg
```

浏览器对照分别以旧、新代码运行手机及桌面 UA，比较关键点名称、位置、可见性、文件/模型字节哈希。默认旧版直接取 CDN，新版同源取 npm 包；旧 CDN 无法直连时，可将经过哈希核对的原 CDN 原始文件放到 `PHOTO_ASSET_REPLAY_DIR`，仅测试 runner 替换网络交付。可用 `CHROMIUM` 指定 Chromium 可执行文件。本地工具不会上传测试照片，也不需要生产数据或账号。

`PHOTO_FIXED_CLOCK=1` 仅诊断两版原模型在相同帧时间戳下的输出，不代表生产浏览器时钟已改动。严格实时钟对照只接受未超过旧版独立复跑波动的结果；首次或某些输入精确一致不能替代整组成功。
