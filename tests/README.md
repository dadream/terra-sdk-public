# 桌面回归测试

配置好[构建工具链](../README.md)并安装锁定的开发依赖后，从仓库根目录运行 `npm run verify`。它会重新生成 SDK 和三份发行包、核验归档，依次执行核心测试和浏览器测试。运行过程只需本机文件与回环网络，无需地形服务、图源凭据或 npm 注册表。测试数据与驱动仅保存在开发仓库，三份归档都不包含它们。

## 分步执行

```sh
npm run build
npm run test:published
npm test
npm run test:browser
```

`npm run test:published` 使用 GNU sha256sum 对照 `tests/fixtures/SHA256SUMS-<版本>` 中的三包摘要，版本取自 `package.json`。0.3.1 沿用 0.2.2 的复建工具链，包括 Linux、Node.js 24.21.0、npm 11.19.0、Emscripten 3.1.5、Binaryen 105 和 CMake 3.22.1。0.2.0 至 0.2.2 的原始摘要保留用于旧包核对。工具链不同或有源码变更时先运行 `npm test`，再按需执行 `npm run test:browser`，不要用候选文件覆盖历史基线。核心测试需要 Bash 和 GNU timeout。仅重跑数值、资源与交互用例时执行 `npm run test:core`。浏览器测试依赖该步骤生成的 `dist/reports/geometry.json`，启动前会核对报告和当前 Wasm 的摘要。Chromium 默认通过 PATH 查找 `chromium`，可用环境变量 `CHROMIUM` 指定可执行文件。默认使用无头模式和 SwiftShader。

Linux 上缺少 SwiftShader 时，可用 Xvfb、Mesa 及支持 OpenGL 的 Chromium。完成 `npm test` 后执行以下命令。

```sh
LIBGL_ALWAYS_SOFTWARE=1 xvfb-run -a -s '-screen 0 1280x960x24' npm run test:browser -- --display
```

在普通用户下保持浏览器沙箱开启。`--isolated-container` 会关闭 Chromium 沙箱，仅供断网隔离的临时测试容器使用。驱动使用管道连接浏览器，仅在 127.0.0.1 临时端口提供固定资源，结束时关闭浏览器与服务器。测试失败时同样清理本轮浏览器配置目录。

## 检查内容

- `npm test` 会验证发布文件、许可、Wasm 导出与摘要。从 Skills 包提取代码示例，用实际的 ESM 验证画布校验、图源寻址和切换，用本地事件检查拾取、加载状态和解绑。核心测试覆盖相机净空、倾斜、拾取、独立高度查询、解码、视图打断、交互控制器、影像细分、覆盖、启动包和销毁。存储测试分别以 Direct 和 Worker 运行 78 个稠密及 53 个稀疏视角。稠密场景用零残差补足缺失的细节，稀疏场景模拟子树终止。两者都检查回访高程和存储上限。
- 用 `node tests/js/camera_flights_test.js` 验证飞行任务、落点高程、取消及场景等待。单独运行 `node tests/js/terra_camera_motion_test.js` 核对三种飞行路径、预测视角和有时间上限的缓降。运行 `node tests/js/flight_imagery_test.js` 检查飞行时的地形复用、跨视图请求和滑动预算。运行 `node tests/js/flight_projection_test.js` 检查拉高时的覆盖、局部影像回退和根切片裁剪。验证影像连续性时，同时记录 `getSceneState().revisions.presented` 与 `diagnostics.snapshot().imagery.maximumBoundLevel`，区分根地形回退和影像细节丢失。
- `dist/reports/geometry.json` 保存固定 76.3° 倾角下 Direct 和 Worker 的三档结果。逐项核对冻结的顶点、UV、原点和纹理锚点。对 324、400、986 个闭合面片逐档验证完整成员摘要。两条路径必须一致，关闭后不得残留任务或输入。
- `dist/reports/browser-*.json` 保存 WebGL 1 和 WebGL 2 下的像素一致性、上下文恢复、数据源切换、地形交接及销毁结果。固定视角限制几何资源为 20 MiB，分别检查立即细化和延迟 900 毫秒的交接。反向转动后检查 16 个根面的覆盖。Viewer 用实际发布的全局脚本、Worker 和 Wasm，Direct 与 Worker 各接收一组浏览器可信滚轮和指针事件。
- `tests/fixtures` 包含供回放的地形片段、摘要和预期结果。主回放只接受已记录的成功和缺失状态，遇到未知记录会失败。两个独立 L20 细节各走一次回环 HTTP 请求并核对摘要，另由 Wasm 检查截断拒绝与 L21 高程。它们不参与主回放。浏览器纹理由本地生成的固定色块提供。地形片段沿用数据来源的使用条件，对外分发前请核对数据授权。

## 如何看性能结果

`fixtures/lightweight_terrain/workload.json` 记录 0.2.0 Wasm 在固定地形、视角和工作预算下的基线。相同几何质量下，细化轮数、请求数、Wasm 内存、记录和高度存储峰值以及各类核心操作次数均不得超过基线。不要随候选构建自动重写基线。

`geometry.json` 的 `componentMilliseconds` 给出各类操作的 p95、最大耗时和超过 2.5 毫秒的次数。比较耗时时应保持设备、运行时与负载一致，多轮重放后比较。浏览器报告另含输入投递时长和 GPU 资源统计。这里未复现公网图源、硬件帧率或整机 A/B 性能验收，相关限制见[发行说明](../docs/public/RELEASE_NOTES.md)。
