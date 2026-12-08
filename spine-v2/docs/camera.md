# 实时动作采样与指标口径

- 用户点击启动后才调用 `getUserMedia`；不请求音频。摄像头会话单独创建 MediaPipe Pose 实例，使用固定版本 0.5.1675469404、full（`modelComplexity: 1`）、开启关键点时序平滑（`smoothLandmarks: true`），检测/跟踪门槛仍是 0.5；继续加载本地同源模型。照片检测的实例和设置不变。
- 新训练标记为 `pose-2d-v2`。已有 `pose-2d-v1` 记录不改写、仍可查看；趋势仅比较同指标版本，避免将平滑前后的测量直接混用。
- 原始画面和检测缓冲仅存在浏览器会话；退出、停止、设备断开或推理超时均停止媒体轨道并清理画布。权限弹窗还未完成时退出，之后获准的媒体轨道会立即停止。前/后测必须由页面选择两个不同的有效帧。
- 优先按视频媒体时间采样，上一帧推理未完成时跳过新帧，不能重复计入同一媒体时间。轮询回退用 `video.currentTime` 去重。未检测到有效关键点的帧没有合法测量值。
- 画布按相机原始分辨率描绘，与不镜像的画面同源坐标；L/R 为人体解剖学左右，不是屏幕左右。显示容器需采用相同的 `object-fit: contain`。
- 关键点可见性要求至少 0.5，且点在整帧内。膝角取髋-膝-踝的二维内夹角，髋角取肩-髋-膝，肘角取肩-肘-腕；先还原 x/y 像素尺度。重合、缺点或不可见为「暂不可测」。角度是投影值，不是三维或临床诊断值。
- 双肩/双髋高差是左侧 y 减右侧 y，单位为画面高度比例（×100 显示百分比；负值表示图像中的左侧点更高）。身体晃动以双髋中点为 proxy，轨迹点为归一化画面坐标；总路径及最大位移按画面高度归一化，并非厘米。采样断点不连线；摄像头尺寸改变则重置位移参考。连续有效点的时间间距不超过 250 ms 才累计有效观测时长；不会自动宣称单腿站稳或识别动作名称。
- 重复动作范围来自用户手动记录的同侧角度，取该段真实帧的角度最小/最大值，样本不足则不可比较。历史、教练反馈以本人记录为来源；不得将实时训练数据写回照片评分或原预测输入。

## 验证

```sh
node --test tests/live-metrics.test.mjs
CHROMIUM=/path/to/chromium node tests/live-metrics-browser.mjs
CHROMIUM=/path/to/chromium node tests/live-metrics-model-browser.mjs /path/to/authorized-photo.jpg
```

前两项分别是固定关键点单测、真实浏览器模拟视频流加模型替身。最后一项使用真正的固定模型文件和浏览器视频帧；画面由一张授权照片在 Canvas 中生成测试流，不等同于真人摄像头验收。测试数据不进入正式运行或用户历史。浏览器检测中使用过 [Google 官方示例所链接的 Pixabay 照片](https://colab.research.google.com/github/googlesamples/mediapipe/blob/main/examples/pose_landmarker/python/%5BMediaPipe_Python_Tasks%5D_Pose_Landmarker.ipynb)，SHA-256 为 `99e0649aa4f2553b0213982f544146565a1028877c4bb9fbe3884453659d8cdc`，未提交照片。
