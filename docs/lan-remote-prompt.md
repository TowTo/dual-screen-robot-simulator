# 局域网直连遥控（主机 + 遥控器）开发提示词

> 用法：整段复制给实现方。把「技术栈」「被控对象」「控制项清单」替换成新项目的内容，协议与约束建议原样保留。

## 0. 目标

同一 WiFi 下，一台设备当**主机**只负责显示（3D 画面 / 数据大屏），另一台当**遥控器**负责全部实际操作。业务数据点对点直连，不经过任何服务器；服务器只用于交换一次连接信息（SDP），配对完成后立即删除记录。

## 1. 技术栈与边界

- 前端按当前工程栈实现（本文以 React + TypeScript 描述，函数名可等价替换）。
- 必须有「主机只显示、遥控器只操作」的职责分离。
- 不允许把遥测、指令、程序文本经后端转发；不允许在通道里传账号、密钥、Token。
- 通道只传 SDP 之外的业务帧，不传凭据。

## 2. 传输层（硬性）

- WebRTC `RTCPeerConnection`，`iceServers: []`（只走 host candidate，不出内网）。
- 数据通道 `ordered: false`、`maxRetransmits: 0`（不可靠、无序），摇杆帧过期就丢，不排队。
- 通道内只发 JSON 文本帧。
- 只交换 SDP，不交换 ICE candidate，不引入 TURN。

## 3. 配对流程（4 位房间号）

1. 主机点「主机」→ 生成随机 4 位数字房间号 → 写 offer。
2. 主机显示房间号 + 「等待遥控器加入」。
3. 遥控器输入 4 位房间号 → 读 offer、生成 answer 写回。
4. 主机每 1.5 秒轮询取 answer，收到后 `setRemoteDescription` 建连。
5. 配对成功立即删除房间记录；房间 5 分钟自然过期。
6. SDP 压缩：`deflate-raw` + base64url，前缀 `z.`；不支持压缩时 `r.` + 原始 base64url。
7. 信令表：`room`(4 位) / `role`('host'|'guest') / `payload`(SDP) / `updated_at`，主键 (room, role)，写入前清理过期行。
8. 没有后端时允许本机信令服务兜底（仅开发期）；正式部署走平台临时表或轻量 KV。

可选的信令接口（便于替换实现）：

```text
GET    /lan/api/health                -> { ok: true, service: 'robot-cell-lan' }
POST   /lan/api/room                  -> { ok: true, code: '1234' }
PUT    /lan/api/room/:room/:role      body { sdp }     // role: host | guest
GET    /lan/api/room/:room/:role      -> { sdp } | 204
DELETE /lan/api/room/:room            -> 204
```

## 4. 帧协议

```ts
// 遥控器 -> 主机，20Hz
interface CmdFrame { t: 'cmd'; seq: number; j: number[]; v: number; ts: number }

// 主机 -> 遥控器，10Hz
interface StateFrame { t: 'state'; seq: number; d: StateData }

interface StateData {
  j: number[]; tcp: { x: number; y: number; z: number }
  speed: number; load: number; temp: number; battery: number
  estop: boolean; ts: number
  appearance: 'dark' | 'light'
  mode: string; status: string
  gripper: number; trayMode: string
  jogMode: 'cartesian' | 'joint'; jogSpeed: number
  playback: number; loopTarget: number; loopDone: number
  piecesDone: number; lastCycle: number
  pc: number; stepCount: number; issueCount: number
  logs: Array<{ time: string; text: string; level: string }>
  pv: number
  program?: { points: Array<{ id: string; name: string }>; steps: Step[] }
}

type Op =
  | { t:'op'; a:'mode'; v:string } | { t:'op'; a:'jogMode'; v:'cartesian'|'joint' }
  | { t:'op'; a:'speed'; v:number } | { t:'op'; a:'gripper'; open:boolean }
  | { t:'op'; a:'home' } | { t:'op'; a:'safe' } | { t:'op'; a:'record' }
  | { t:'op'; a:'tray'; v:string }
  | { t:'op'; a:'start' } | { t:'op'; a:'pause' } | { t:'op'; a:'resume' }
  | { t:'op'; a:'stop' } | { t:'op'; a:'step' }
  | { t:'op'; a:'playback'; v:number } | { t:'op'; a:'loop'; v:number }
  | { t:'op'; a:'joint'; i:number; d:number }
  | { t:'op'; a:'pointPlay'|'pointDelete'; id:string }
  | { t:'op'; a:'pointRename'; id:string; name:string }
  | { t:'op'; a:'pointOverwrite'; id:string }
  | { t:'op'; a:'stepAdd'; kind:string; pointId?:string }
  | { t:'op'; a:'stepRemove'; id:string }
  | { t:'op'; a:'stepMove'; from:number; to:number }
  | { t:'op'; a:'stepUpdate'; id:string; patch:StepPatch }
  | { t:'op'; a:'programReset' } | { t:'op'; a:'programClear' }
  | { t:'op'; a:'programImport'; json:string } | { t:'op'; a:'programExport' }
  | { t:'op'; a:'resetCell' }

{ t:'estop'; on:boolean; ts:number }
{ t:'program'; json:string }        // 主机响应导出
{ t:'hello'; ts:number } | { t:'home'; ts:number }
```

- 按角色过滤自己发出的类型，防回环：主机丢弃 `state`，遥控器丢弃 `cmd`。
- 通道未 open 时 `send` 直接丢弃，不排队、不缓存。
- 所有操作都走 `op`，不要为每个按钮新增一种帧类型。

## 5. 性能约束（照做，均是踩过的坑）

1. `send()` 内不得触发全局状态通知。发帧只写通道 + 单调计数；否则摇杆 20Hz = 整页 20 次/秒重渲染。
2. 程序数据与高频遥测分开：程序只在版本号 `pv` 变化时推一次，不要 10Hz 重复推整份程序。
3. 发送定时器只建一次：用 ref 持有回调和最新参数，`useEffect` 依赖保持稳定；否则每 100ms 一次状态刷新都会重建定时器。
4. 摇杆组件内部维护拖动状态并 memo，父级 10Hz 刷新不能影响拖动跟手。
5. 主机接收对端姿态要「直接对齐 + 渲染级平滑」，不要走本地的「目标角按最大角速度插值」，否则 20Hz 流会被限速拖成滞后、顿挫。
   - 平滑：按真实帧间隔做指数逼近，时间常数约 50ms；
   - 大偏差（>25° 或等价阈值，重连 / 复位后）直接对齐，避免长距离滑行；
   - 本地手动、回零、启动程序、急停时清空遥控目标，避免两套控制打架。
6. 状态回传 10Hz 足够；日志只推最近 20–30 条。
7. 主机端渲染循环与仿真步进分开，运动逻辑不写进渲染循环。

## 6. 角色与页面

- 配对成功即跳转，不要让用户再点一次。
- 主机：隐藏全部操作 UI，画面占满，只留一个小浮条「主机 · 房间 xxxx · 设备名 · 断开」。
- 遥控器：全屏操作台，底部固定「复位回零 / 急停」；顶部状态徽标在手机上也要显示文字，不只一个圆点。
- 连接对象放模块级单例，页面切换不断开；离开遥控器页面只退订，不 close。
- 遥控器横竖屏、明暗主题跟随主机同步。
- 设备名默认取本机局域网 IP，避免两台默认名冲突。

## 7. 遥控器操作台（必须覆盖主机全部操作）

1. 手动：8 向连续摇杆（支持斜移）+ 关节模式（双摇杆各自选轴，可同时控制两个不同关节）；速度滑块默认 500、范围 50–2000；夹爪开合、回零、安全位、料盘/工装切换、单轴微调、实时坐标。
2. 程序：记录点位、改名、复现、覆盖、删除；新增运动/夹爪/延时/等待/循环指令；指令上移下移删除、点开改参数；初始化（恢复演示程序）、清空、导出/导入 JSON；引用缺失标红并阻止启动。
3. 自动：开始/暂停/继续/单步/停止、复位单元、慢放、循环 N 次、当前指令、成品/节拍/循环计数。
4. 监视：坐标、速度、负载、温度、电量、模式状态、各轴数值、运行日志。

交互要求：

- 页签只切本地视图，不改变主机运行状态（切页不能把正在跑的程序停掉）。
- 运动指令未选点位、参数非法时按钮禁用并说明原因。
- 程序页用「点位 / 指令 / 添加指令」子页，避免手机上为了够到按钮反复拖动。
- 松开摇杆立即停发；摇杆偏差小于死区（约 0.18）视为回中。

## 8. 安全

- 急停立即生效，程序与手动都不能绕过；急停下摇杆、夹爪、料盘、回零全部锁死，只允许「解除急停」。
- 运行 / 暂停中禁止手动点动与料盘切换。
- 笛卡尔点动前校验：工作范围、最低/最高高度、腕部/肘部/肩部奇异、单帧关节速度、接近限位、末端精度；任一不过就拦住并给出可读原因。
- 程序启动前校验引用与限位；不通过只提示、不启动。
- 状态机：IDLE / RUNNING / PAUSED / ESTOP / DONE / ERROR；不可达进 ERROR 并停住。

## 9. 健壮性

- ICE 收集 6 秒超时；通道 25 秒未 open 提示重新配对。
- candidate 数为 0 → 提示检查同一 WiFi 或关闭路由器 AP 隔离。
- 断线给可读提示并允许重连；重连后重推一次完整程序与当前状态。
- 信令失败 / 房间不存在 / 已过期分别提示，不统一「连接失败」。
- 页面卸载不影响连接（单例持有），除非用户点「断开」。

## 10. 验收

- 同 WiFi 4 位房间号配对成功，拖摇杆主机连续跟随，主观无台阶、无明显延迟（目标 < 100ms）。
- 遥控器 20Hz 发帧时页面不整页重渲染（用 React DevTools / Performance 确认）。
- 连续拖动 30 秒不断线；切后台回来可恢复或明确提示重连。
- 主机与遥控器页面来回切换，连接不断。
- 暂停恢复姿态连续不跳变；急停后所有操作被拦截。
- 竖屏 390×844、横屏 844×390 都不需要横向滚动就能点到关键按钮。

## 11. 常见错误对照

| 现象 | 根因 | 修法 |
|---|---|---|
| 拖摇杆整页卡 | send 里通知全局订阅 | 发帧不触发状态更新 |
| 拖动跟手但主机一顿一顿 | 主机走目标角插值限速 | 直接对齐 + 渲染级平滑 |
| 越刷新摇杆越卡 | 20Hz 定时器随渲染重建 | 定时器只建一次，参数走 ref |
| 带宽莫名很高 | 整份程序 10Hz 重复推 | 程序版本号 + 按需推送 |
| 切页后连接断了 | 连接挂在组件生命周期上 | 模块级单例 |
| 切页把程序停了 | 页签切换顺手切了主机模式 | 页签只切本地视图 |
| 遥控器与主机抢控制 | 本地操作未清遥控目标 | 本地接管时清空遥测目标 |
| 手机上只看得到一个点 | 状态徽标小屏隐藏文字 | 小屏也显示文字 |
