# 第一次运行 Terra SDK 0.3.0 · 桌面 Web

[API 手册](API_REFERENCE.md) · [架构](ARCHITECTURE.md) · [数据与影像](DATA_AND_IMAGERY.md) · [发行说明](RELEASE_NOTES.md)

先到产品站的 `/downloads/` 选择一种归档，核对文件名、版本及 SHA-256。使用静态包可以先看到可旋转的地球，再决定如何接入数据。SDK 源码和程序使用 MIT 许可，地形与影像由宿主另行提供并取得相应授权。

| 目标 | 下载文件 | 使用方式 |
| --- | --- | --- |
| 在空目录查看示例 | `terra-sdk-0.3.0-web.tar.gz` | 解压到独立目录，保留其中的文件结构 |
| 接入已有前端项目 | `terra-sdk-0.3.0-npm.tgz` | 直接从本地文件安装，导入 `@terra/sdk` |
| 让智能体协助开发 | `terra-sdk-0.3.0-skills.tar.gz` | 解压获取三项 Skills 和同版五份文档，搭配 Web 或 npm 包使用 |

## 让智能体协助开发

将 Skills 包解压到独立目录，按任务直接让智能体读取对应的 `skills/<名称>/SKILL.md`。支持自动发现的工具可以将需要的整个技能目录复制到其技能路径。以 Codex 为例，将 `skills/terra-sdk-integrate` 放在 `$CODEX_HOME/skills/` 下，未设置该变量时使用 `~/.codex/skills/`。检查已有版本后再更新。另两项按需安装。归档内 `docs/public/` 为完整参考，可一并保留在项目中供查阅。

- “用 `$terra-sdk-integrate` 给现有页面加一个可以拖动的地球，先离线运行，组件卸载时释放资源。”
- “用 `$terra-sdk-layers` 加载我的 Terra v1 清单，切换地形时保留相机，并提供无影像模式。”
- “用 `$terra-sdk-interaction` 实现点击拾取并判断当前画面是否已达到目标精度。”

## 不接入任何数据服务

解压 Web 下载包，在含有 `example.html` 的目录启动本地静态服务器。

```sh
python3 -m http.server 8000 --bind localhost
```

用浏览器打开[编号网格地球](http://localhost:8000/example.html?sample=grid)。地球上每块方格写着层号、列号和行号。拖动旋转地球，滚轮缩近。这个示例使用参考球面和本地生成的图案，无需账号、地形或卫星底图。页面依然需要加载同目录里的 Worker 和 Wasm。关闭浏览器标签页后，在终端按 Ctrl+C 停止服务。

请保留 `?sample=grid`。直接打开 `example.html` 会使用同源的 Terra v1 地形服务与 Blue Marble 图源。通过 `file://` 打开页面可能无法加载模块和 Worker。

## 在应用里加载自己的影像

把站点下载的 npm 包放到项目根目录。本版通过站点分发，以下安装命令直接读取该文件。

```sh
npm install ./terra-sdk-0.3.0-npm.tgz
```

在页面中放置一个有实际尺寸的画布，并让容器为默认署名提供定位基准。

```html
<div style="position:relative;height:60vh">
  <canvas id="map" style="width:100%;height:100%;display:block;touch-action:none"></canvas>
</div>
```

先把 `imagery` 设为 `false`，验证应用可以离线绘制参考球面。接入自己的影像时，将应用的 `/tiles/` 映射到已获授权的 EPSG:3857 XYZ 瓦片，填写服务声明的最高层级和署名。示例使用浏览器 ES 模块。

```js
import { TerraViewer, bindInteraction, createXyzImagerySource } from '@terra/sdk'

export async function openMap(canvas, imagery = false) {
  const size = () => ({width: canvas.clientWidth, height: canvas.clientHeight,
    devicePixelRatio: window.devicePixelRatio})
  const viewer = await TerraViewer.create({
    canvas, mode: 'globe', viewport: size(), terrain: false, imagery
  })
  const gestures = bindInteraction(viewer, canvas)
  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth && canvas.clientHeight) viewer.resize(size())
  })
  observer.observe(canvas)
  viewer.camera.flyTo([116.4, 39.9], {rangeMeters: 220000, durationMs: 1500})
  return {viewer, async close() {
    observer.disconnect()
    gestures.destroy()
    await viewer.destroy()
  }}
}

// 组件挂载且画布已有宽高后执行。
const map = await openMap(document.getElementById('map'))

// 在宿主取得服务配置后调用。
function useSatellite(maximumLevel, attribution) {
  map.viewer.imagery.setSource(createXyzImagerySource({
    id: 'satellite', url: '/tiles/{z}/{x}/{y}.jpg', maximumLevel, attribution
  }))
}
```

`flyTo` 默认按两地距离选择路径和时长。需要在抵达时执行操作，可等待返回的句柄并检查 `result.status === 'arrived'`。连续地点飞行、巡航距离和影像预取的设置见[相机飞行](API_REFERENCE.md#相机飞行)。

组件卸载时调用 `await map.close()`，再用同一个画布创建下一实例。若组件在创建过程中已卸载，等创建 Promise 完成后立即清理返回的实例。需要处理后台恢复和窗口像素比变化时，可参考包内 `example.html`。

## 使用真实地形

在上例的 `openMap` 中改用以下创建参数。宿主应提供清单和清单指向的地形记录。保留 `imagery = false` 即可查看按海拔着色的地表。若要使用清单默认影像，创建时省略 `imagery` 字段。

```js
const viewer = await TerraViewer.create({
  canvas, mode: 'globe', viewport: size(), imagery,
  serviceOrigin: location.origin,
  manifestPath: '/terra/v1/datasets/globe/manifest'
})
```

读取 `map.viewer.getSceneState().coverage.available` 判断是否已有画面，读取 `ready` 判断当前视图是否完成加载并达到精度目标。接入真实地形后，可以点击山地取得当前显示地表的高程。详见[拾取与查询](API_REFERENCE.md)和[数据与影像](DATA_AND_IMAGERY.md)。

## 部署时检查

- 浏览器原生模块可从 `./terra.mjs` 导入。全局脚本版从 `TerraWebSdk.viewer` 获取 Viewer 和图源工厂，从 `TerraWebSdk.imagery` 获取 `resolveImageryProfile`，像示例页面一样显式提供资源路径。
- ESM 按模块相对位置定位 Wasm 和 Worker。先检查生产构建产物与子路径，再核对服务器是否把资源路径重写成了首页。JavaScript 应返回脚本 MIME，Wasm 应返回 `application/wasm`。
- 独立托管可同时指定 `workerUrl: '/assets/terra_worker.js'` 和 `wasmUrl: 'https://cdn.example.org/sdk/terra_sdk.wasm'`。保持 Worker 同源，配置 Wasm 的 CORS，检查 CSP 中的 Worker、网络和 Wasm 执行权限。使用 HTTPS 或回环 HTTP。
- Worker 启动失败时可显式设 `workerUrl: null` 测试 Direct。检查版本与文件哈希，避免混用不同批次的脚本和 Wasm。
