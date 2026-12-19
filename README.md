<div align="center">

<img src="docs/banner.png" alt="双屏机械手仿真器 · Dual-Screen Robot Simulator" width="100%" />

<br/>

[![Three.js](https://img.shields.io/badge/Three.js-0.186-000000?style=for-the-badge&labelColor=111827)](https://threejs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&labelColor=111827)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&labelColor=111827)](https://www.typescriptlang.org)
[![WebRTC](https://img.shields.io/badge/WebRTC-P2P-22d3ee?style=for-the-badge&labelColor=111827)](#双屏直连)
[![License](https://img.shields.io/badge/License-CC0--1.0-0b7285?style=for-the-badge&labelColor=111827)](LICENSE)

<h3>把一座工业六轴装配单元，装进浏览器</h3>

<sub><b>零外部模型</b> · <b>零贴图</b> · <b>零服务器转发</b></sub>

</div>

| 06 轴 | 60 Hz 仿真 | 20 Hz 遥控 | 0 服务器中转 |
| :---: | :---: | :---: | :---: |
| 六关节解析逆解 + 雅可比精修 | 固定步长运动学与物理步进 | WebRTC DataChannel 点对点 | 4 位房间号直连，数据不出内网 |

## 能力

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/card-manual.png" alt="手动示教" width="100%" />
<h4>手动示教</h4>
<sub>8 向连续摇杆 + 关节模式，TCP 实时跟随</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/card-program.png" alt="快速编程" width="100%" />
<h4>快速编程</h4>
<sub>记录点位 · MOVJ / MOVL · 校验通过才可运行</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/card-auto.png" alt="自动运行" width="100%" />
<h4>自动运行</h4>
<sub>单步 / 连续 / 慢放 / 循环 · 速度 / 加速度 / Jerk 曲线</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/card-render.png" alt="六种渲染模式" width="100%" />
<h4>六种渲染模式</h4>
<sub>实体 / X 光 / 剖面 / 线框 / 装配 / 爆炸</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/card-dual.png" alt="双屏直连" width="100%" />
<h4>双屏直连</h4>
<sub>主机只显示 · 遥控器全操作 · WebRTC 点对点</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/card-theme.png" alt="亮暗双主题" width="100%" />
<h4>亮暗双主题</h4>
<sub>工业暗色与白卡明亮一键切换</sub>
</td>
</tr>
</table>

## 双屏直连

```mermaid
flowchart LR
    R["遥控器 · 手机 / 平板<br/>摇杆 · 程序 · 自动 · 监视"]
    H["主机 · 大屏 / 电脑<br/>只显示 3D 仿真"]
    R -->|"WebRTC DataChannel · 20 Hz 指令"| H
    H -->|"10 Hz 状态回传"| R
```

> 4 位房间号配对 → `iceServers: []` 同 WiFi 直连 → 配对完成立即删除房间记录。无中转、无账号。

## 完整工作站

<img src="docs/screenshots/workstation.png" alt="桌面三栏工作站" width="100%" />

<sub>左操作 · 中仿真 · 右监视；手机横屏与竖屏自动重排。</sub>

## 启动

```bash
git clone https://github.com/TowTo/dual-screen-robot-simulator.git
cd dual-screen-robot-simulator
npm install
npm run dev     # http://localhost:5173
npm run lan     # 局域网双屏：构建后在 5180 托管页面并开启 4 位房间号配对
```

两台设备连同一个 WiFi，打开终端给出的局域网地址：一台选「主机」拿 4 位房间号，另一台选「遥控器」输入房间号即可。

---

<div align="center"><sub>CC0 1.0 Universal · 双屏机械手仿真器</sub></div>
