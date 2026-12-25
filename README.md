# 阿瓦隆在线游戏（独立部署版）

不依赖 Muse 的完整网页版阿瓦隆：朋友用浏览器打开网址，填昵称、输 6 位房间号即可一起玩。

## 功能

- 5～12 人全人数选项（官方 5～10 人 + 11～12 人扩展配置，任务人数/好坏比例/第 4 任务双失败规则齐全）
- 角色自选：梅林、派西维尔、忠臣、刺客、莫甘娜、莫德雷德、奥伯伦、爪牙、红蓝兰斯洛特；房主可自由增减，系统校验合法性
- 发牌方式：随机发牌，或房主指定每个人的身份（教学局/整活局）
- 完整流程：夜晚信息 → 队长组队 → 讨论计时 → 秘密投票同时亮票 → 平票否决/五连否决 → 任务秘密出牌洗牌揭晓 → 湖上夫人查验 → 刺杀梅林 → 结算复盘 → 再来一局
- 湖上夫人、红蓝兰斯洛特（固定阵营 / 忠诚牌转换两种模式）
- 聊天、快捷表情、战况记录、观战
- 机器人补位（带简单嫌疑推理），人数不够也能开
- 断线重连自动恢复座位、身份和阶段；房主可强制推进/中止，避免卡局
- 全程音乐音效 + 中文女声旁白：旁白为预生成音频（低沉、雄浑、沉稳的亚洲女性声音，语速略慢），文件在 `public/audio/narration/`，共 23 条覆盖全部关键阶段；音乐/音效为浏览器程序生成的低沉弦乐垫、低频鼓点、号角、雷声、心跳、匕首等。音乐/音效/旁白可分别调音量或一键静音
- 防作弊：服务器权威状态，身份、夜晚信息、未亮票、任务牌只下发给有权限的玩家；重连令牌只存哈希

## 本地运行

```bash
npm install
npm start        # 打开 http://localhost:3000
npm test         # 自动化测试：机器人模拟 240 局完整对局 + WebSocket 集成测试
```

环境变量：`PORT`（默认 3000）、`BOT_DELAY_MS`（机器人行动间隔，默认 900）。

## 部署到外部服务器（三选一）

> 房间状态存在内存里，**只跑一个实例**即可（朋友局完全够用）；不要开多实例扩容，否则不同实例的房间互通不了。服务重启后进行中的对局会丢失，这是内存方案的取舍。

### 方案 A：Render（推荐，免费档可跑）

1. 把本目录推到你的 GitHub 仓库（或用 Render 的手动上传）。
2. Render 控制台 New → Blueprint，选择该仓库，会自动读取 `render.yaml`。
3. 部署完成后得到 `https://avalon-web.onrender.com` 一类网址，发给朋友即可。
4. 注意：免费档闲置会休眠，首次打开要等几十秒唤醒；正式约局前先自己打开一次。

### 方案 B：Railway

1. Railway 控制台 New Project → Deploy from GitHub repo，选择本仓库。
2. 已包含 `railway.json` + `Dockerfile`，会自动构建；健康检查 `/healthz`。
3. 在 Settings → Networking 生成公开域名。

### 方案 C：自己的服务器 / Docker

```bash
docker build -t avalon-web .
docker run -d -p 3000:3000 --restart unless-stopped avalon-web
```

前面再套一层 Nginx/Caddy 反代并配 HTTPS 证书即可（WebSocket 路径 `/ws` 需要转发 Upgrade 头）。没有域名时用服务器 IP + 端口也能玩，但浏览器音频自动播放和剪贴板复制在 HTTPS 下体验更好。

## 目录结构

```
src/engine.js    游戏引擎（规则状态机、保密投影）
src/bots.js      机器人决策
src/server.js    HTTP 静态托管 + WebSocket 服务 + 健康检查 /healthz
public/          前端（index.html / style.css / app.js / audio.js）
public/audio/narration/  预生成女声旁白 mp3
test/            自动化测试
Dockerfile / render.yaml / railway.json  部署配置
```

## 说明

- 未使用任何受版权保护的游戏素材、音乐或美术；旁白为 AI 生成语音，音乐音效为程序合成。
- 本项目为朋友间非商业游玩而作，与《阿瓦隆》桌游官方无关。
