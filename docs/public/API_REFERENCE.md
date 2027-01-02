# TerraViewer API · 桌面 Web 0.6.0

[快速上手](QUICKSTART.md) · [架构](ARCHITECTURE.md) · [数据与影像](DATA_AND_IMAGERY.md) · [发行说明](RELEASE_NOTES.md)

Web 包中的 `terra_viewer.d.ts` 列出完整参数和返回类型。ESM 从 `@terra/sdk` 或静态包的 `./terra.mjs` 导入。全局脚本的 Viewer、输入绑定和图源工厂位于 `TerraWebSdk.viewer`，内置图层解析函数位于 `TerraWebSdk.imagery`。

## 创建与配置

`await TerraViewer.create(options)` 返回实例。实例创建成功后数据可能仍在加载。先处理创建时的异常，再按[场景状态](#进度限制和错误)更新页面。

| 配置 | 含义 |
| --- | --- |
| `canvas`、`viewport` | 传入已挂载的画布，以及 CSS 像素宽高 `width`、`height` 与像素比 `devicePixelRatio`。尺寸变化时调用 `viewer.resize(viewport)` |
| `mode` | `'globe'` 使用经纬度，`'planar'` 使用数据集的平面坐标 |
| `profile` | Web 默认 `'desktop'`，触控与鼠标共用配置。兼容旧值 `'mobile'`，实际使用 `'desktop'`。`'mini'` 仍为独立档位 |
| `maximumResourceBytes`、`maximumTerrainMeshBytes`、`maximumImageryBytes` | 分别限制受管总预算、地形网格和影像纹理，单位为字节。只可收紧[默认上限](ARCHITECTURE.md#执行与内存) |
| `verticalFovRadians` | 创建时的垂直视场角，单位为弧度，默认值为 `Math.PI / 6` |
| `serviceOrigin`、`manifestPath` | 配置 Terra v1 服务。已有清单对象时可用 `manifest`，相对记录路径仍需能解析到数据服务 |
| `terrain: false` | 仅 Globe 可用，改为零高程参考球面。同时提供含纹理描述的图源或 `imagery: false`，省略地形清单及地形层级配置 |
| `imagery` | 传入图源，或省略以使用清单中的影像。Globe 传 `false` 关闭影像 |
| `workerUrl`、`wasmUrl` | ESM 默认按模块相对位置加载。使用全局脚本时显式指定对应文件，`workerUrl: null` 选择 Direct |
| `terrainPixelError`、`imageryPixelError` | 控制地形和影像的屏幕误差目标。Web 默认均为 1.25 CSS 像素。调整时一并检查内存占用与加载时间 |

## 一次点击能取到什么

```js
function onClick(event) {
  const rect = canvas.getBoundingClientRect()
  const hit = viewer.pickGround({x: event.clientX - rect.left, y: event.clientY - rect.top})
  // 只在当前页面显示，避免向日志服务发送精确位置。
  const result = document.getElementById('ground-height')
  if (result) result.textContent = hit ? hit.heightMeters.toFixed(1) + ' m (' + hit.status + ')' : ''
}
canvas.addEventListener('click', onClick)
// 卸载前调用 canvas.removeEventListener('click', onClick)
```

示例使用页面中的 `<output id="ground-height"></output>`，假设画布没有边框和 CSS 缩放变换。屏幕原点在画布左上角，单位为 CSS 像素，不乘设备像素比。Globe 坐标依次为经度、纬度和米制高程，Planar 使用数据集的本地 x、y 和米制高程。相机 `rangeMeters` 指眼点到目标的距离。

| 需求 | 调用 | 结果和代价 |
| --- | --- | --- |
| 点击可见地表 | `pickGround({x,y})` | 同步，依据最后提交的画面和最近可见交点。返回含 `coordinate`、`revision`、`mode` 的结果。天空、越界或没有可信帧时返回 `null` |
| 把坐标标在屏幕上 | `project(coordinate)` | 读取返回的 x、y 与可见性，随相机更新标签 |
| 在已知坐标读取显示地表 | `sampleRenderedSurface(coordinate)` | 同步，结果随显示切面变化 |
| 从驻留地形获取高程 | `await sampleTerrain(coordinate)` | 无额外请求。无数据时高度为 `null` |
| 主动查询地形 | `await queryTerrain(coordinate, {signal})` | 可能下载独立记录，支持取消。检查可用性和采样间距 |

`source: 'rendered-surface'` 表示当前显示几何，状态可能是 `ready` 或 `approximate`。同步拾取可能等待 GPU，适合点击或节流后的指针操作。参考球面返回 `source: 'reference-sphere'`、`status: 'reference'` 和零高程，它的真实高程采样与查询均为 `unavailable`。

`queryTerrain` 的 `sampleSpacingMeters` 表示采样间距，`verticalAccuracyMeters` 为 `null`。无法从屏幕误差或采样间距推断数据源的垂直精度。暂停、销毁或中止 `AbortSignal` 都可能取消查询，调用方需处理 Promise 拒绝。

## 运行时操作

| 入口 | 用途 |
| --- | --- |
| `bindInteraction(viewer, canvas)` | 绑定浏览器输入。自定义控制器可投递 `interaction.begin/update/end/cancel`，避免重复绑定 |
| `viewer.camera` | `getView/setView`、`zoomBy/panBy/orbitBy`、`setTilt/topDown/northUp`。Globe 环绕视图可用 `flyTo/showGlobe`、`playRoute`、`stopMotion` |
| `resolveImageryProfile(name, credential, textureId, proxyOrigin)` | 内置 `tianditu-img-c`、`tianditu-img-w` 和 `blue-marble`。参见[矩阵与服务路径](DATA_AND_IMAGERY.md) |
| `viewer.imagery.setSource(source)` | 切换图源。Globe 传 `false` 切至仅地形，状态 ID 为 `none`。实际生效与请求状态分别见 `getStatus().imageryId`、`requestedImageryId` |
| `viewer.environment` | 通过 `getAtmosphere()` 和 `setAtmosphere(options)` 查看或调整光照与雾效 |
| `viewer.setPois / clearPois / pickPoi` | 更新、清空与拾取兴趣点 |
| `viewer.setRoute / getRouteView / clearRoute` | 显示、取景与清除路线 |
| `viewer.pause / resume / resize` | 处理后台、恢复、尺寸及 DPR 变化 |
| `viewer.destroy()` | 解除宿主事件与输入绑定后调用并等待完成。调用方负责取消自身的异步加载 |

## 双指手势与跨极浏览

创建 Viewer 时可传入 `interaction: { twoFingerMode: 'dominant' }`，也可用 `viewer.interaction.setOptions({ twoFingerMode: 'dominant' })` 切换。默认的 `'combined'` 保持组合手势。选择 `'dominant'` 后，控制器根据双指的初始位移区分捏合缩放、扭转和同向上下滑动，在本次双指接触期间只执行一个动作。扭转时画面跟随手指转动，和相机航向的正方向相反。缩放与扭转尽量保持初始中点的地物位置。

地球模式下可平移越过南北极。目标纬度仍在 ±90° 之间。经过极点时局部正北方向改变，经度和相对于正北的航向可同时改变约 180°。极点本身没有唯一的地理北向，应用可在此时暂缓刷新指北针并禁用回正。

## 固定眼位与视场角

从 0.4.0 起，传入 `fixedPosition: true` 可锁定 Globe 眼位。在同一地点转动视线、切换镜头时，地形净空保护仍然生效。旧版 0.3.1 仅支持创建时配置视场角，应用可先检查方法是否存在。

```js
const { camera } = viewer
camera.setView({
  schema: 'terra.eye-view.v1', mode: 'globe', fixedPosition: true,
  position: { longitudeDegrees: 101.4091037, latitudeDegrees: 30.0447737, heightMeters: 4462.541 },
  headingDegrees: 131.968, pitchDegrees: 4
})
const horizontal = 44 * Math.PI / 180
camera.setVerticalFovRadians(2 * Math.atan(Math.tan(horizontal / 2) * canvas.height / canvas.width))
const vertical = camera.getVerticalFovRadians()
```

所有相机模式都能读取垂直视场角。写入值须为有限数，单精度下位于 0 和 π 之间，投影系数须可表示。非固定眼位或参数无效时抛出 `invalid_camera_change`。同值写入不触发刷新。若要锁定水平视场角，在 `viewer.resize()` 后按实际画布宽高重新换算。

固定时可以原地转向，禁止 `walkBy()` 和跨位置动画。切换观景点时用无动画的 `setView()`，连续两个固定眼位保留镜头角度。切换到普通眼位、环绕视图或调用 `reset()` 会恢复创建时的视场角。`zoomBy()` 仍用于环绕视图的距离缩放。保存和还原镜头时，分别记录 `getView()` 和 `getVerticalFovRadians()`。

## 相机飞行

在 Globe 环绕视图中调用 `viewer.camera.flyTo(target, options)`。目标可以是 `[经度, 纬度, 高程?]`，也可以是 Globe 环绕视角，例如保存的 `camera.getView()` 或 `viewer.getRouteView()` 结果。传入视角时沿用其中的距离、朝向和倾角，显式选项优先。平面和第一人称视图不支持飞行。下例从当前视角飞往正定县，先过渡到俯视巡航，再下降到距目标 32 km 的斜视视角。

```js
viewer.camera.flyTo([114.565135, 38.145693, 74], {
  path: 'staged', durationMs: 4000,
  rangeMeters: 32000, tiltDegrees: 15, headingDegrees: 0,
  cruiseRangeMeters: 800000, easing: 'smoothstep',
  prefetch: true, quality: 'balanced', maxWaitMs: 500
})
```

`path` 默认为 `'auto'`。SDK 以起点和终点两个观察目标的球面距离选择路径，沿球面大圆移动。观察距离按对数尺度插值。同样的时间进度下，远景移动较快，近景移动较慢。也可直接指定下列路径。表中 `d` 以千米计，时长单位为秒。

| 路径 | 默认距离范围 | 运动方式 | 省略 `durationMs` 时的时长 |
| --- | --- | --- | --- |
| `direct` | d ≤ 50 | 移动时直接过渡到目标距离 | 0.8 + d / 50，上限 2.5 |
| `arc` | 50 < d < 300 | 移动中拉远再靠近，峰值在起点或终点时只做一次拉近或拉远 | 2 + d / 150，上限 5 |
| `staged` | d ≥ 300 | 前 25% 逐步转为俯视，中间 50% 巡航，最后 25% 下降，全程向目的地移动 | 4.5 + d / 250，上限 9 |

| 选项 | 默认值与限制 |
| --- | --- |
| `altitudeMode` | 默认 `'absolute'`，坐标高程默认为 0 米。`'surface'` 把高程作为离地偏移量，飞行前查询落点地形。缺测或超时时使用已渲染表面高程，再缺测取 0 米。只计算终点，不检测沿途障碍 |
| `surfaceTimeoutMs` | 默认 350 毫秒，范围 0–120000。设为 0 时跳过主动查询。准备期间 `phase` 为 `waiting_for_terrain`，这段时间另计。迟到的查询结果不会修改飞行轨迹 |
| `signal` | 可选的 `AbortSignal`，可中止准备或运动中的飞行。已中止的信号不会替换现有飞行 |
| `nearDistanceMeters`、`farDistanceMeters` | 自动路径的两个分界值，默认 50000 和 300000 米。两者相等时，恰在分界处选 `staged` |
| `durationMs` | 可指定 0–60000 毫秒，0 立即到达。冷启动等待首个根地形提交、暂停及可选的影像等待另计 |
| `rangeMeters`、`tiltDegrees`、`headingDegrees` | 到达时眼点到目标的距离、倾角和朝向，默认 12000 米、45° 和 0°。倾角 0° 为俯视，上限 89.5° |
| `cruiseRangeMeters` | 指定 `arc` 的峰值距离或 `staged` 的巡航距离，至少取起终点距离中的较大值。省略时自动估算。与 `rangeMeters` 一样，取值为 0.1 米至球半径的 19 倍 |
| `easing` | 默认 `'smoothstep'` 使水平运动在起终点平滑启停。可选 `'linear'` 线性推进时间，距离仍按对数尺度插值 |
| `prefetch` | 默认 `true`。在支持的全球图源上尝试提前加载沿途和目的地影像。设为 `false` 仍会加载当前视野所需的瓦片 |
| `quality` | 预测请求预算由低到高为 `'performance'`、`'balanced'`（默认）、`'quality'`。可用内存、并发和图源层级仍限制实际画质 |
| `maxWaitMs` | 默认 0。仅用于 `staged`。目的地中心的基础影像未就绪时放慢下降，额外用时上限为 0–60000 毫秒 |

示例的动画时长为 4 秒，下降最多额外用时 0.5 秒。通过 `camera.getMotionState()` 或 `cameramotion` 事件读取实际 `path`、`phase` 和 `progress`。缓降时 `phase` 为 `waiting_for_imagery`，进度继续增加，影像就绪后恢复正常速度。使用 `pauseMotion()`、`resumeMotion()`、`stopMotion()` 控制飞行。

### 抵达、取消与场景稳定

`flyTo` 和 `showGlobe` 立即返回 `CameraFlightHandle`。每次请求在当前 Viewer 中有唯一的 `flightId`，可与 `cameramotion`、`getMotionState()` 和 `getSceneState().camera` 关联。调用 `handle.cancel()` 只取消这一次尚未抵达的飞行，返回是否成功取消。中途调用新的 `flyTo` 会替换上一站。

```js
async function visit(viewer, stops, signal) {
  for (const center of stops) {
    const flight = viewer.camera.flyTo(center, {
      altitudeMode: 'surface', rangeMeters: 32000, tiltDegrees: 15, signal
    })
    const result = await flight
    if (result.status !== 'arrived') return result
    // 到达后可以展示地点详情。需要等地形和影像稳定时再执行下一步。
    const end = await flight.whenSettled({timeoutMs: 5000})
    if (end.status !== 'settled' || !end.scene.ready) return end
  }
}
```

`await flight` 返回含 `flightId`、`status`、`reason` 的结果。正常抵达为 `arrived`，原因为 `flying_complete`。其他状态包括手势打断 `interaction`、程序接管 `programmatic`、后续运动替换 `replaced`、主动取消 `cancelled`、信号中止 `aborted`、销毁 `destroyed` 和运行失败 `failed`。失败时可读取 `error`。参数错误仍同步抛出，运行中的取消或失败通过结果返回。

`whenSettled()` 从调用时开始计时，默认 10000 毫秒，范围 0–120000。返回 `settled` 时，检查 `scene.ready` 确认精度是否达标。超时返回 `timeout`，不停止相机。等待时切换视角会收到对应的中断结果，已抵达的飞行结果保持不变。若要沿连续折线匀速前进并跟随路线朝向，可用 `camera.playRoute(coordinates, options)`。

## 进度、限制和错误

`statechange` 通知宿主重新读取状态。卸载前用同一函数调用 `off`。

```js
function refresh() {
  const scene = viewer.getSceneState()
  if (scene.error) return '加载失败'
  if (scene.ready) return '当前视图已达标'
  if (scene.settled) return '已停止细化，请检查限制原因'
  return scene.coverage.available ? '正在更新' : '等待首帧'
}
const renderStatus = () => { statusElement.textContent = refresh() }
viewer.on('statechange', renderStatus)
renderStatus()
// 卸载时调用 viewer.off('statechange', renderStatus)
```

`statusElement` 为宿主提供的状态文本节点。`coverage.available` 表示已有完整覆盖，`coverage.current` 表示准备和显示的视图已与请求一致。`camera.arrived` 表示飞行完成。切换图源时应以 `getStatus().imageryAttributions` 显示实际署名。

检查飞行中的纹理时，读取 `viewer.diagnostics.snapshot().imagery?.maximumBoundLevel`。它给出最近一帧可见绘制绑定的最高影像层级，无可用结果时为 `null`。某个区域已绑定高等级瓦片时，其他区域仍可能使用粗略影像。整幅视图的精度以 `scene.imagery.targetMet` 为准。

加载中查看 `waitingReasons`。`settled` 表示当前没有待完成的工作且没有场景错误，达到来源或资源上限也可能进入此状态。需要最终精度时检查 `ready`，并处理 `source-limited`、`capacity-limited`、`degraded` 和 `failed`，避免无限等待。通过 `limitationReasons`、`terrain.targetMet` 和 `imagery.targetMet` 定位原因。网络恢复后可调用 `viewer.retryFailed()`。只记录必要状态和错误分类，分享前按[凭据和诊断说明](DATA_AND_IMAGERY.md#鉴权署名和故障排查)脱敏。


## 平面地形选项

平面场景设置 `mode: 'planar'`。服务可以返回单根地形或[平面分幅服务](DATA_AND_IMAGERY.md#平面分幅服务)的统一清单。相机、拾取和高程查询使用清单的平面米制坐标。

- `planarLevel` 为每个根的几何细分深度。默认按影像源选择 1 或 2。可显式调整，以节点、记录和几何预算能容纳为限。每增加一级，完整细分所需的三角形数约翻倍。该值与影像瓦片层级相互独立。
- `planarFollowTerrain: true` 让轨道相机跟随当前渲染地形的采样高程。默认关闭。采样只读取当前驻留网格，异步返回，不提供避障保证。
