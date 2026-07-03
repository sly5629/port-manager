# Ports

> 一个放在 macOS 菜单栏里的本地开发工作台。  
> 集中管理项目启动、端口占用、PID、健康状态、冲突风险和本地服务入口。

![Ports 推广海报](public/promo/ports-promo-poster.png)

## 项目简介

Ports 是一个面向本地开发场景的 macOS 菜单栏工具。它把常用项目启动、监听端口扫描、HTTP 健康检查、端口冲突识别和进程停止操作集中到一个轻量面板里，帮助开发者更快判断“哪个服务在运行、哪个端口被占用、哪个进程需要处理”。

适合这些场景：

- 同时开发多个前端、后端、本地 API 或管理后台项目。
- 经常遇到 `3000`、`5173`、`8080` 等端口被占用。
- 想快速打开本机服务或复制局域网访问地址。
- 想在菜单栏里查看本地开发环境是否干净、健康、可用。

## 核心功能

### 项目启动器

- 保存常用本地项目配置。
- 一键启动或停止项目。
- 展示项目运行状态、PID 和最近输出。
- 自动检测配置端口是否已监听。
- 支持本机地址和局域网访问地址。

### 本地服务监控

- 扫描当前 TCP 监听端口。
- 展示端口、进程名、PID、监听地址和启动命令。
- 按项目或进程进行分组。
- 支持搜索端口、PID、服务名称和命令。

### 健康检查

- 自动识别本机 HTTP 服务。
- 请求本地服务并展示状态码。
- 显示健康状态和响应延迟。
- 快速打开可访问的 localhost 服务。

### 冲突与风险提示

- 识别常见开发端口占用，例如 Vite、Node、本地 API 服务等。
- 标记未知服务、全网卡监听等潜在风险。
- 对高风险和异常服务进行醒目标注。

### 安全停止进程

- 支持从面板停止可处理进程。
- 停止前必须输入确认文本，减少误操作。
- 自动保护系统进程和 Ports 自身进程。

## 技术栈

- Electron
- Vue 3
- TypeScript
- Vite

## 快速开始

安装依赖：

```bash
npm install
```

启动桌面开发环境：

```bash
npm run dev
```

仅启动 Web 开发服务：

```bash
npm run web:dev
```

构建前端：

```bash
npm run build
```

打包 macOS 应用：

```bash
npm run pack
```

生成 DMG：

```bash
npm run dist
```

## 项目结构

```text
electron/
  main.cjs             Electron 主进程、托盘窗口和 IPC
  preload.cjs          安全暴露给前端的 API
  port-service.cjs     端口扫描、健康检查、停止进程
  project-service.cjs  项目配置、启动、停止和运行状态检测

src/
  App.vue              主界面
  main.ts              Vue 入口
  style.css            全局样式

scripts/
  package-mac.cjs      macOS 打包脚本
  watch-pack.cjs       打包监听脚本
```

## 工作原理

Ports 通过 Electron 主进程调用 macOS 系统命令读取本地监听端口，并在前端面板中展示经过整理后的结果。

- 使用 `lsof` 扫描监听端口。
- 使用 `ps` 获取进程启动命令。
- 对本机 HTTP 服务执行健康检查。
- 根据端口、命令和进程名推断服务类型。
- 通过 Electron IPC 向前端暴露受控能力。

## 注意事项

- 当前主要面向 macOS 本地开发环境。
- 端口扫描依赖系统命令 `lsof` 和 `ps`。
- 停止进程会发送 `SIGTERM`。
- 项目启动器配置保存在 Electron 的 `userData` 目录，不会写入仓库。
- 上传公开仓库前，请勿提交未打码的项目截图或内网地址截图。

## License

尚未指定许可证。公开发布前建议补充 `LICENSE` 文件。
