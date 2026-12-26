# PPDK Classroom v2 公网部署后验收测试手册（手机扫码、链接复制与多设备联调）

- **适用版本**：PPDK Classroom v2（`classroom-v2-r3` · Flyway `V9` · 41 操作 OpenAPI 2.0）
- **面向对象**：负责将前后端部署到公网 HTTPS 服务器的组员与测试人员
- **配套部署文档**：[`public-deployment.md`](public-deployment.md) · [`nginx-ppdk.conf`](nginx-ppdk.conf) · [`Caddyfile.example`](Caddyfile.example)

> **为什么需要部署后再测本手册内容？**  
> 在本机 `localhost` 环境下，手机无法访问电脑回环地址且自签证书不受 iOS/Android 系统信任；部署到**具备受信任 HTTPS 证书的公网域名**（如 `https://ppdk.example.edu`）后，才能完整验证手机真机摄像头扫码、`navigator.clipboard` 一键复制、公网反代无缓冲 SSE 推送、息屏唤醒重连与跨网络离线补传。

---

## 1. 测试前准备与环境要求

### 1.1 所需设备与浏览器
- **设备 A（教师端）**：1 台电脑或平板，使用最新 Chrome / Edge / Safari，打开公网域名 `https://<你的域名>/login`。
- **设备 B（学生真机 1 — iOS）**：1 台 iPhone 或 iPad（使用系统原生相机 + **Safari**；勿使用微信/QQ 内置浏览器）。
- **设备 C（学生真机 2 — Android）**：1 台 Android 手机或平板（使用系统相机/扫码器 + **Chrome**）。
- *(可选)* **设备 D（单机验证补充）**：教师电脑上另开 1 个**无痕/隐私窗口**（`Ctrl+Shift+N`），用于验证“同机双窗复制链接”。

### 1.2 部署前置自检（先跑完这 5 条再上真机）
在终端或浏览器确认以下 5 项均通过，否则不要进入真机测试：

| 序号 | 检查项 | 校验方式 | 通过标准 |
| :---: | :--- | :--- | :--- |
| **P1** | 公网 HTTPS 证书有效 | 手机浏览器直接访问 `https://<你的域名>/pair` | 地址栏显示正常安全锁，**无任何证书不受信任警告** |
| **P2** | `PPDK_HTTP_ORIGIN` 配置精确匹配 | 用教师账号登录 `https://<你的域名>/login` | 登录成功（返回 `200`）；若报 `403 ORIGIN_FORBIDDEN`，检查后端 `PPDK_HTTP_ORIGIN` 是否完全等于 `https://<你的域名>`（**末尾不能带 `/`**） |
| **P3** | `__Host-ppdk-session` Cookie 正常种入 | 登录成功后在浏览器 DevTools → Application → Cookies 检查 | 存在 `__Host-ppdk-session`（`Secure=✓`、`HttpOnly=✓`、`SameSite=Lax`、`Path=/`、无 `Domain` 属性） |
| **P4** | `/actuator` 未暴露到公网 | `curl -s -o /dev/null -w "%{http_code}\n" https://<你的域名>/actuator/health/readiness` | 返回 **`404`** |
| **P5** | SSE 代理未缓冲 | 登录后打开 `Classroom` 页，DevTools → Network 查看 `GET /api/v1/classroom/events` | 响应状态 `200`，类型 `eventsource`，Header 含 `Cache-Control: no-cache, no-store, no-transform` 与 `X-Accel-Buffering: no`，**1 秒内**收到首帧 `event: connected`，且每隔 15 秒持续不断开 |

---

## 2. 核心测试项清单（请逐项在真实部署环境勾验）

### 模块 A：手机真机扫码配对（QR Code Pairing）

| 用例编号 | 测试场景 | 具体操作步骤 | 预期结果（通过标准） |
| :---: | :--- | :--- | :--- |
| **TC-QR-01** | **iOS 真机原生相机扫码配对** | 1. 设备 A 教师登录 → 进入顶部 **`Classroom`** → 点击 **`Pair a tablet`**。<br>2. 设备 B（iPhone/iPad）打开系统原生相机扫描弹窗二维码 → 点击弹出的 Safari 链接。<br>3. 观察页面是否自动带入配对码 → 可选填写 `iPad 1` → 点击 **`Pair this tablet`**。 | 1. 手机直接打开 `https://<域名>/pair?code=<token>` 且配对码输入框**自动回填**，无需手敲。<br>2. 点击配对后跳入 `/learn`，显示 `iPad 1 · Ready for your teacher`（Kiosk Standby）。<br>3. 设备 A 弹窗在 **`< 1.5 秒`** 内自动提示 **`Tablet paired!`**（无需刷新教师页）。 |
| **TC-QR-02** | **Android 真机扫码配对** | 1. 设备 A 在弹窗点击 **`Pair another tablet`** 生成新二维码。<br>2. 设备 C（Android）用系统相机或 Chrome 扫码打开链接，命名 `Android 1` 并提交。 | 1. 与 TC-QR-01 一致，设备 C 进入 Standby。<br>2. 设备 A 弹窗再次实时提示 **`Tablet paired!`**，关闭弹窗后监控墙同时显示 `iPad 1` 与 `Android 1`。 |
| **TC-QR-03** | **二维码单次使用防重放** | 用另一台手机（或无痕窗口）再次扫描 **TC-QR-01 已经配对用过的同一个二维码**，点击 **`Pair this tablet`**。 | 拒绝配对，页面显示清晰错误提示（码已失效或已使用），不会抢占已配对设备。 |
| **TC-QR-04** | **过期二维码 / 取消弹窗吊销** | 1. 设备 A 点 **`Pair a tablet`** 生成二维码，但**直接关闭弹窗（不配对）**（或等待 10 分钟倒计时归零）。<br>2. 手机扫描该已关闭/过期的二维码并提交。 | 后端返回 `401 PAIRING_TOKEN_INVALID`，页面提示二维码已失效并引导重新生成。 |
| **TC-QR-05** | **12 小时持久配对（关掉浏览器重开）** | 在已配对的设备 B（iOS Safari）或设备 C（Android Chrome）上，**彻底划掉关闭浏览器 App**，再重新打开浏览器访问 `https://<域名>/learn`。 | 仍保持 `KIOSK` 已配对状态，直接显示 `iPad 1 · Ready for your teacher`，**不会退回 `/pair` 重新配对**（验证 `Max-Age=43200` 生效）。 |

---

### 模块 B：链接复制（Copy Link）与 6 位短码降级兜底

| 用例编号 | 测试场景 | 具体操作步骤 | 预期结果（通过标准） |
| :---: | :--- | :--- | :--- |
| **TC-CP-01** | **教师弹窗一键复制链接** | 1. 设备 A 点 **`Pair a tablet`**。<br>2. 点击弹窗里的 **`Copy link`** 按钮。<br>3. 将剪贴板粘贴到聊天工具/记事本，再发到手机或无痕窗口打开。 | 1. 按钮旁立刻出现无障碍提示气泡 **`Copied pairing link`**（不会弹报错）。<br>2. 粘贴出的链接严格为 `https://<你的公网域名>/pair?code=<token>`（**绝对不能出现 `localhost`、`127.0.0.1` 或 `:8091`**）。<br>3. 手机/无痕窗口打开该链接可成功完成配对。 |
| **TC-CP-02** | **已登录教师误点配对链接保护 + 复制按钮** | 在设备 A（已登录教师的同一浏览器窗口）直接访问刚刚复制的 `https://<域名>/pair?code=...`。 | 页面不会误把教师端变成学生平板，而是显示 **`This window is signed in as a teacher`** 引导页，且页面里的 **`Copy pairing link`** 按钮可正常复制并弹出 **`Copied pairing link`**。 |
| **TC-CP-03** | **6 位短码手输配对（大小写/无横杠容错）** | 1. 设备 A 生成新配对弹窗，记录 6 位短码（例如 `K7M-4PX`）。<br>2. 手机手动打开 `https://<域名>/pair`，输入**小写且不带横杠**的 `k7m4px` 并点击 **`Pair this tablet`**。 | 自动归一化并配对成功，手机进入 Standby，教师监控墙实时上线。 |
| **TC-CP-04** | **配对码防暴力破解限流** | 手机在 `/pair` 连续故意输入错误短码 `AAA-AAA` 提交 10+ 次。 | 第 11 次触发 `429 Too Many Requests`，页面显示明确等待时间提示，不会暴露有效码枚举信息；正常其他设备的正确码仍可正常配对（或等待冷却后恢复）。 |

---

### 模块 C：公网多设备端到端协同与弱网/移动端韧性

| 用例编号 | 测试场景 | 具体操作步骤 | 预期结果（通过标准） |
| :---: | :--- | :--- | :--- |
| **TC-E2E-01** | **1 对 N 批量派发（EN + BM 双语）** | 设备 A 进入 **`Students`** → 勾选 2 名学生（建议 1 名英文、1 名马来文）→ **`Set activities`** 选活动并 **`Apply`** → **`Assign to paired tablets`** 分别选 `iPad 1` 与 `Android 1` → **`Send to 2 tablets`**。 | 两台手机无需任何点击或输入密码，在 **`< 5 秒`** 内自动下载素材并进入各自语言的 **`Your activities` / `Aktiviti anda`** 页面；教师弹窗状态同步变为 `Ready`。 |
| **TC-E2E-02** | **公网 `< 1.5s` 静音只读实时观摩** | 设备 A 在监控墙点 `iPad 1` 的 **`Observe`**；在 iPad 上开始做题，依次点击错误选项、**`Help`**、**`More help`**、正确选项、**`Break`**。 | 1. 设备 A 的画面在 **`< 1.5 秒`** 内逐帧同步（题目卡片顺序、高亮与反馈与 iPad 完全一致）。<br>2. 教师端画面**不可误点**（`inert`），且**完全静音**（不发出声音回声）。 |
| **TC-E2E-03** | **无密码双语 `Ask teacher` 与跨页告警** | 设备 A 切换到 **`Students`** 页；设备 C（Android）在答题页点 **`Break`** → **`Ask teacher`**。 | 1. Android 端仅显示平静的双语等待卡，**零密码输入框**。<br>2. 设备 A 顶部 `< 1.5s` 弹出 **`Top Help Alert Strip`**；教师点 **`Acknowledge`** 后 Android 端即时变为 *"Your teacher is on the way."*；点击 **`Continue learning`** 平滑回题且告警消失。 |
| **TC-E2E-04** | **手机息屏唤醒 SSE 自动重连** | 让正在做题的设备 B（iOS Safari）按电源键**息屏锁屏 30 秒**，再解锁回到浏览器继续点击下一选项。 | 浏览器唤醒后自动重新建立 SSE 连接并同步最新状态（`visibilitychange` 重同步），教师端监控墙/观摩页恢复实时更新，无假死或报错。 |
| **TC-E2E-05** | **真机飞行模式离线做题 + 教师强制释放零丢数（`BR-41`）** | 1. 设备 C（Android）开启**飞行模式**彻底断网，继续把当前活动做完（页面显示本地已保存）。<br>2. 设备 A 在监控墙对 `Android 1` 点 **`End & release`** → 等 8 秒点 **`Force release now`**。<br>3. 关闭设备 C 飞行模式恢复网络。 | 恢复联网后设备 C 自动在后台补传刚才离线完成的作答（`201 Created`）并自动退回 `Standby`；设备 A 打开该学生 **`Progress`** 页能看到完整的已确认练习记录，**零数据丢失**。 |
| **TC-E2E-06** | **教师端即时解绑（`Unpair`）与 `401` 吊销** | 设备 A 在监控墙对 `iPad 1` 点击 **`Unpair`** 并确认。 | iPad 在 **`< 2 秒`** 内自动跳回 `/pair`；刷新页面确认已退出 Kiosk 状态；监控墙卡片消失。 |
| **TC-E2E-07** | **移动端长按 3 秒成人紧急维护角标** | 在已配对的手机右上角角标处，手指**长按持续 3 秒**（观察底部进度条平滑走满）。 | 弹出成人维护对话框（不会触发系统文本选中菜单）；可测试手动触发同步或输入教师账号密码执行自助解绑（`unpair-self`）。 |

---

## 3. 公网部署常见排错速查表

| 现象 | 常见原因 | 排查与解决 |
| :--- | :--- | :--- |
| 点击 **`Copy link`** 提示 **`Copy failed`** | 通过纯 `http://` 访问，或内嵌在受限 WebView（如部分 App 内置浏览器）中 | 必须使用有效 **`https://`** 域名并在系统原生浏览器（Chrome / Edge / Safari）打开；若极端环境剪贴板受限，可直接使用同一弹窗的 **6 位短码** 手动配对。 |
| 复制出来的配对链接域名仍是 `localhost` 或 `http://` | 反代未正确透传 `Host` / `X-Forwarded-Proto`，或访问地址本身走 HTTP | 检查 [`nginx-ppdk.conf`](nginx-ppdk.conf) / [`Caddyfile.example`](Caddyfile.example) 的 `X-Forwarded-Proto $scheme` 和 80→443 强制跳转，并确认直接从 `https://<域名>` 打开教师端。 |
| 扫码后教师端弹窗超过 5 秒才更新，或观摩画面卡顿不实时 | Nginx / Cloudflare 对 `/api/v1/*/events` 开启了缓冲或 gzip 压缩 | 核查 `nginx-ppdk.conf` 中 `location ~ ^/api/v1/(?:classroom|kiosk)/events$` 必须排在 `/api/v1/` 之前，且具备 `proxy_buffering off;`、`gzip off;`、`X-Accel-Buffering "no"`；若套了 Cloudflare，需关闭该路径压缩缓冲或使用 DNS-Only。 |
| 手机扫码后点配对报 `403 ORIGIN_FORBIDDEN` | 后端环境变量 `PPDK_HTTP_ORIGIN` 与公网访问地址不一致（如多了末尾 `/`、大小写或 `www.` 不匹配） | 将 `PPDK_HTTP_ORIGIN` 严格设为 `https://<你的实际域名>`（无尾斜杠）并重启后端。 |
| 微信 / 企业微信内置浏览器扫码无法保持登录或离线缓存异常 | 内置 WebView 限制独立 Service Worker 与跨会话 Cookie | 引导组员点击右上角菜单选择**「在默认浏览器（Safari / Chrome）中打开」**后再操作。 |
| 手机在无网/弱网切换时一直报 `Offline` 但实际已恢复 | 手机刚重连 Wi-Fi 尚未完成 DNS/TLS 握手 | 等待 3–5 秒或下拉轻触页面；系统会在 `online` 事件后自动重连 SSE 并刷新本地队列。 |

---

## 4. 部署验收签核表（供组员填写反馈）

- **部署域名**：`https://________________________`
- **反代方案**：`[ ] Nginx`  `[ ] Caddy`  `[ ] Cloudflare Tunnel / 其他：________`
- **测试时间 & 测试人**：`2026-__-__` / `____________`
- **实测设备**：教师端 `____________` · iOS 真机 `____________` · Android 真机 `____________`

| 模块 | 通过状态 | 实测耗时 / 异常备注（若失败请附截图与 Network 状态码） |
| :--- | :---: | :--- |
| 前置检查 `P1–P5`（HTTPS / Origin / Cookie / 404 / SSE） | `[ ] PASS  [ ] FAIL` | |
| 模块 A：`TC-QR-01` ~ `TC-QR-05`（真机扫码 & 12h 持久） | `[ ] PASS  [ ] FAIL` | |
| 模块 B：`TC-CP-01` ~ `TC-CP-04`（复制链接 & 6 位短码 & 限流） | `[ ] PASS  [ ] FAIL` | |
| 模块 C：`TC-E2E-01` ~ `TC-E2E-07`（派发/观摩/求助/息屏/离线/解绑） | `[ ] PASS  [ ] FAIL` | |
