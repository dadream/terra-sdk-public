# Terra SDK

[GitHub Releases 版本下载](https://github.com/dadream/terra-sdk-public/releases)

在桌面浏览器中显示三维地球和平面地形。浏览器包通过 ESM 或全局脚本使用，附带 Worker、WebAssembly 和 TypeScript 类型。SDK 运行时无需安装第三方 npm 库。源码采用 [MIT 许可](LICENSE)。

## 先看地球

如果已有 `terra-sdk-0.5.0-web.tar.gz`，在空目录解压，进入包含 `example.html` 的目录，执行以下命令。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

打开[本地网格地球](http://127.0.0.1:8000/example.html?sample=grid)，拖动和滚轮缩放即可观察层级与行列号变化。该模式在本地生成图案并使用零高程球面，无需账号和外部数据服务。关闭页面后按 Ctrl+C 停止静态服务器。

## 从源码构建

已验证 Linux 环境使用 Node.js 24、npm 11、CMake 3.16 以上、Emscripten 3.1.5、Binaryen 105、GNU tar 和 gzip。请确保 `emcmake`、`em++`、`wasm-opt` 均在 PATH 中。Python 3 仅用于本地示例服务器。

```sh
npm ci --ignore-scripts
npm run build
npm test
npm start
```

打开上面的本地网格地球链接。安装构建依赖需 npm 源或已有缓存。已配置的工具链和 npm 依赖无需在线数据即可编译、打包和测试。

| 命令 | 结果 |
| --- | --- |
| `npm run build:sdk` | 编译 C++14 核心和浏览器运行时，生成 `dist/sdk/current/web/` |
| `npm run package:sdk` | 将该构建打包到 `dist/release/` |
| `npm run build` | 依次运行以上两步 |
| `npm test` | 校验发行物并运行桌面 JS、Wasm、Worker 离线回归 |
| `npm run test:browser` | 在 `npm test` 之后，用本机 Chromium 进行 WebGL、地形交接与真实交互验证 |
| `npm run verify` | 从源码构建、校验三份发行包并执行上述两组回归 |

完整验证需要 Bash、GNU timeout 和支持 WebGL 的 Chromium。图形环境配置、性能基线与测试数据说明见[桌面回归测试](tests/README.md)。

`dist/release/` 含 Web、npm 和 Skills 三份归档，以及 `release_manifest.json`、`SHA256SUMS` 和 SPDX 清单。可在该目录执行 `sha256sum -c SHA256SUMS`。设置 `SOURCE_DATE_EPOCH` 可固定 SPDX 生成时间。请整体传递这一组发行物。

## 使用 Agent Skills

解压 `terra-sdk-0.5.0-skills.tar.gz`，让智能体读取任务对应的 SKILL.md，或按[安装说明](docs/public/QUICKSTART.md#让智能体协助开发)安装到技能目录。Skills 包含离线文档，运行应用时另选 Web 或 npm 包。需要修改 SDK 时，从本仓检出相应的发行标签。

| 技能 | 适用任务 |
| --- | --- |
| [terra-sdk-integrate](skills/terra-sdk-integrate/SKILL.md) | 桌面 Web 首帧、资源部署、组件挂载与销毁 |
| [terra-sdk-layers](skills/terra-sdk-layers/SKILL.md) | Terra v1 地形、影像源、切换时保留视角 |
| [terra-sdk-interaction](skills/terra-sdk-interaction/SKILL.md) | 相机、拾取、高程查询和加载诊断 |

## 在应用中安装

```sh
npm install ./terra-sdk-0.5.0-npm.tgz
```

```js
import { TerraViewer, bindInteraction } from '@terra/sdk'

const viewer = await TerraViewer.create({
  canvas, mode: 'globe', terrain: false, imagery: false,
  viewport: { width: canvas.clientWidth, height: canvas.clientHeight, devicePixelRatio }
})
const input = bindInteraction(viewer, canvas)
async function closeMap() {
  input.destroy()
  await viewer.destroy()
}
```

画布应有实际尺寸。要显示真实地形，将 `terrain: false` 换成 `serviceOrigin: location.origin` 和 `manifestPath: '/terra/v1/datasets/globe/manifest'`，保留 `imagery: false` 即可观察地形起伏。该路径由应用接入自己的 Terra v1 服务。SDK 不含地形数据库、影像服务、代理或图源凭据。地形、影像与在线服务的使用和署名条件由数据提供方规定。

## 文档

- [快速开始](docs/public/QUICKSTART.md)与[浏览器示例](examples/browser/README.md)
- [API 手册](docs/public/API_REFERENCE.md)
- [数据与影像接入](docs/public/DATA_AND_IMAGERY.md)
- [架构](docs/public/ARCHITECTURE.md)
- [桌面 0.5.0 支持范围与已知性能限制](docs/public/RELEASE_NOTES.md)
