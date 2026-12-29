---
name: terra-sdk-interaction
description: 在 Terra SDK 桌面 Web Viewer 中开发相机运动、点击拾取、高程查询和状态提示。用于排查首帧、精度受限、切图失败、资源预算和事件清理问题。
---

# 交互和加载诊断

先明确用户需要的是当前画面、驻留高程或主动下载查询。以项目中实际的 `terra_viewer.d.ts` 和 Viewer 实例为准。

- Globe 使用经度、纬度，Planar 使用数据集本地 x、y。Globe 飞行示例为 `viewer.camera.flyTo([116.4, 39.9], {rangeMeters: 220000, durationMs: 1500})`，距离从相机到目标。连续地点导览用 `const result = await viewer.camera.flyTo(center, {altitudeMode: 'surface'})`，仅在 `result.status === 'arrived'` 时展示详情。需要等待画面稳定时保留飞行句柄并调用其 `whenSettled()`。
- `pickGround` 命中最后提交画面的最近可见地表。使用画布相对 CSS 像素，避免再乘 DPR。以下假设画布无边框、无 CSS 缩放。同步拾取可能等待 GPU，优先响应点击。
- 坐标采样当前几何用 `sampleRenderedSurface`。只读驻留地形用 `await viewer.sampleTerrain(coordinate)`。允许网络时用 `await viewer.queryTerrain(coordinate, {signal})`，切换和销毁前中止请求并处理拒绝。空高度、参考球面和真实零高程要分开显示。采样间距不能代替垂直精度。

```js
export function connectMap(viewer, canvas, heightLabel, statusLabel) {
  const pick = event => {
    const rect = canvas.getBoundingClientRect()
    const hit = viewer.pickGround({x: event.clientX - rect.left, y: event.clientY - rect.top})
    heightLabel.textContent = !hit ? '未命中' : hit.source === 'reference-sphere'
      ? '参考球面' : hit.heightMeters.toFixed(1) + ' m · ' + hit.status
  }
  const refresh = () => {
    const s = viewer.getSceneState()
    statusLabel.textContent = s.error ? '加载失败' : s.ready ? '已达到目标精度'
      : s.settled ? '精度受限' : s.coverage.available ? '细化中' : '等待首帧'
  }
  canvas.addEventListener('click', pick)
  viewer.on('statechange', refresh)
  refresh()
  return () => {
    viewer.off('statechange', refresh)
    canvas.removeEventListener('click', pick)
  }
}
```

在销毁 Viewer 前调用返回的解绑函数。已有 `bindInteraction` 时复用手势绑定，避免重复安装。

## 定位问题

1. 创建失败先检查画布、同版 Worker 和 Wasm。已有实例时分别查看 `coverage.available`、`coverage.current` 和 `ready`。相机抵达不保证瓦片齐全。
2. 加载中检查 `waitingReasons`。停在受限状态时对照 `limitationReasons`、`terrain.targetMet` 和 `imagery.targetMet`，区分来源上限、容量不足与传输失败。网络恢复后可调用 `viewer.retryFailed()`。避免无界等待或反复重建。
3. 用未命中、参考球面、真实地表和卸载后事件验证 UI。报告 SDK 版本、渲染模式和错误分类，去除位置、请求地址、Cookie 与凭据。
