---
name: terra-sdk-integrate
description: 在桌面 Web 项目接入 Terra SDK。用于创建或迁移 Globe 和 Planar Viewer、验证首帧、配置同版本 Worker 和 Wasm、处理页面挂载与释放。
---

# 在应用中建立 Viewer

先确认宿主的构建工具、部署子路径、组件生命周期和所需模式。复用项目已安装的 SDK。新装时选一种入口，核对所选发行附件和 SHA256SUMS。

- 打包项目从配套的本地 `terra-sdk-0.4.0-npm.tgz` 安装 `@terra/sdk`。随包 `terra_viewer.d.ts` 是当前版本的接口依据。
- 静态页面从 Web 包的 `./terra.mjs` 导入。保留同目录运行时文件，以 HTTP 服务打开 `example.html?sample=grid` 可用本地编号网格排除数据服务问题。
- 已使用全局脚本时从 `TerraWebSdk.viewer` 取 Viewer 和输入绑定，显式传入 `workerUrl` 和 `wasmUrl`。不要再加载第二套 ESM。

## 框架无关的最小接入

宿主需提供有明确高度、相对定位的容器，画布样式设为 `display:block;width:100%;height:100%;touch-action:none`。挂载后调用，避免在服务端渲染时创建 WebGL 上下文。

```js
import {TerraViewer, bindInteraction} from '@terra/sdk'

export async function mountMap(canvas) {
  const size = () => ({
    width: canvas.clientWidth, height: canvas.clientHeight,
    devicePixelRatio: window.devicePixelRatio
  })
  if (!canvas.clientWidth || !canvas.clientHeight) throw Error('等待画布布局')
  const viewer = await TerraViewer.create({
    canvas, mode: 'globe', viewport: size(), terrain: false, imagery: false
  })
  const gestures = bindInteraction(viewer, canvas)
  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth && canvas.clientHeight) viewer.resize(size())
  })
  observer.observe(canvas)
  return {viewer, async close() {
    observer.disconnect()
    gestures.destroy()
    await viewer.destroy()
  }}
}
```

- 这是零高程参考球面，首帧无海岸线。要真实地形，去掉 `terrain: false`，设置 `serviceOrigin` 与 `manifestPath`。平面模式需真实平面清单及配套影像，移除上述两个 false。
- 创建完成后检查 `viewer.getSceneState().coverage.available`，用 `statechange` 更新后续状态。组件可能在异步创建时卸载，宿主需用卸载标志或代次检查并及时关闭迟到实例。销毁完成后再复用同一画布。
- 生产构建验证脚本、Worker 和 Wasm 来自同一归档。核对 Worker 同源及脚本类型、Wasm 的 `application/wasm` 和跨域配置。避免单页路由把资源地址重写成 HTML。可临时传 `workerUrl: null` 对比 Direct。
- 用宿主现有测试检查挂载、尺寸变化、卸载和再次挂载。报告实测范围，明确是否已验证真实画面。
