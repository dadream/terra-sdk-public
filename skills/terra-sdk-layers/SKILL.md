---
name: terra-sdk-layers
description: 给 Terra SDK 桌面 Web 应用接入 Terra v1 数据集、XYZ、WMTS、天地图或 Blue Marble。用于保留视角切换地形、开关影像、定位投影或瓦片寻址错误。
---

# 接入地形与图源

从宿主取得可信服务根地址、清单路径、支持的投影、层级和署名。只使用用户授权的服务。服务端凭据留在代理，客户端使用受控的同源地址。保持地形、根记录、细节与 bootstrap 属于同一数据修订。

## 按模式选择创建参数

- Globe 真地形使用 `mode: 'globe', serviceOrigin: location.origin, manifestPath: '/terra/v1/datasets/globe/manifest'`，用实际服务替换示例路径。省略 `imagery` 采用清单默认图源，传 `imagery: false` 关闭影像。
- Globe 仅影像传 `terrain: false` 并指定带纹理描述的图源，去掉地形清单、数据集及地形层级参数。两层都关闭时为参考球面。
- Planar 使用平面数据清单及其本地坐标和配套影像。不要套用 Globe 的参考球面、关闭影像或经纬度假设。

同一投影下更换真实地形时，先保存 `const initialView = viewer.camera.getView()`，解除宿主事件和输入，等待旧实例销毁，再将 `initialView` 传给新的 `TerraViewer.create`。串行处理快速切换，保留当前选择的图源并释放过期实例。新地形可能触发相机净空修正。SDK 自动按清单的 `patch_dim` 适配 64、128 和实验性 256，无需自行计算网格。未知地形上限时省略 `terrainDataMaxLevel`。

## 仅换底图时复用当前实例

```js
import {resolveImageryProfile, createXyzImagerySource} from '@terra/sdk'

export function switchImagery(viewer, name, origin, attribution) {
  let source
  if (name === 'none') source = false
  else if (name === 'local-xyz') {
    source = createXyzImagerySource({
      id: name, projection: 'EPSG:3857', url: '/tiles/{z}/{x}/{y}.jpg',
      minimumLevel: 0, maximumLevel: 18, tileSize: 256, attribution
    })
  } else if (['tianditu-img-c', 'tianditu-img-w', 'blue-marble'].includes(name)) {
    source = resolveImageryProfile(name, '', name, origin)
  } else throw Error('未知图源')
  viewer.imagery.setSource(source)
}

export function firstTileUrl(source) {
  if (!source) return null
  return source.resolveTile({level: 0, matrix: source.matrixLevelOffset ?? 0, column: 0, row: 0})
}
```

按实际元数据替换模板与上限。内置代理传入已配置的 HTTPS 或回环 HTTP 根地址。全局脚本的 `resolveImageryProfile` 位于 `TerraWebSdk.imagery`。

- 对上面的图源用 `firstTileUrl(source)` 离线检查首级路径。仅在启用图源时解析地址，缺省矩阵偏移按 0 处理。内置 img_c 走 EPSG:4490，代理从 0 开始。img_w 是 EPSG:3857，代理从 1 开始。Blue Marble 是 EPSG:4326，从 0 开始。自建 WMTS 用 `createWmtsImagerySource` 声明实际投影、矩阵集和层号。
- 用 `viewer.getStatus()` 区分 `requestedImageryId` 与已显示的 `imageryId`。显示 `imageryAttributions`。验证无影像、换回底图、相机保持与缺图行为，避免记录密钥和完整私有 URL。
