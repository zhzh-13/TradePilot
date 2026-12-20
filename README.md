# TradePilot 贸航

客户发来一封英文询盘，尺寸写在箱单里，路线可能刚在邮件里改过。货代要先确认这票货有几件、怎么计费、还缺哪些资料，再决定能给客户什么答复。

**TradePilot 贸航**面向美线海空运货代。业务员可以从邮件和箱单核对货况与证据，做出海合规预审，生成可编辑的中英双语回复，再用沙盘练习报价与订舱，或把成交单交给履约时间线。

知乎黑客松 S3「AI × 出海」参赛作品 · 1.0.0

[公网体验](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/) · [知乎 AI Works 项目页](https://www.zhihu.com/project/detail/90744) · [大赛作品与演示视频](https://www.zhihu.com/hackathon/project/174?activity_code=zhihu_hackathon_2026_p3)

![TradePilot 公网首页的海运场景，展示盐田至洛杉矶航线、四个工作台入口和 Docky](./docs/screenshots/01_home_3d_globe_docky.png)

## 快速体验 JFK 空运询盘

1. 打开[询盘工作台](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/desk)，从「测试询盘」选择「JFK 路演询盘（脱敏演示）」，点击「解析询盘」。先看邮件给出的货况和待确认项。
2. 点击「补入演示箱单」，再点「解析询盘」。对照补件前后的货物明细、合规预审和双语草稿。
3. 在草稿区点击「以此案例去沙盘」，练习如何追问品名、材质、用途和专项运输条件，再处理询价与舱位确认。

[JFK 离线演示页](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/desk/offline)使用本地规则结果，可以直接切换「仅邮件」和「补箱单」两个阶段，无需配置 API Key。

## 四个工作台

| [询盘工作台](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/desk) | [出海实战沙盘](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/simulator) |
| --- | --- |
| ![询盘工作台解析 JFK 脱敏邮件，展示件重尺、合规预审、成单诊断和双语草稿](./docs/screenshots/02_desk_inquiry_ai_diagnosis.png) | ![JFK 空运专项沙盘展示模拟客户邮件与 Docky 的风险核验建议](./docs/screenshots/03_simulator_bilingual_docky_guide.png) |
| 解析邮件和箱单，核对件重尺、贸易条款与运输冲突。查看货物分项和合规待核项，把补问或适用话术采纳到双语草稿。 | 在商务谈判中练习海运报价、订舱和 JFK 空运专项，在贸易术语模块核对交货与责任。复盘可查看拦截原因和改写建议。 |

| [知识与外部资源库](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/hub) | [履约时间线](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/timeline) |
| --- | --- |
| ![资源库展示海空运示例指导价和航线时效对比](./docs/screenshots/04_hub_routes_desensitized.png) | ![履约时间线展示 AIR-01 的五个空运节点、当前待办和到仓复磅入口](./docs/screenshots/05_timeline_tracking_docky.png) |
| 对比航线时效和报价，查知识卡与知乎原帖。用 AI 从同行报价预填外采表单，人工核对后保存，可回到询盘重新匹配。 | 切换海运或空运演示订单，也可从询盘工作台确认成交后进入。按节点登记实际进度和凭据，生成双语播报与复盘知识卡。 |

首页和四个工作台的截图均来自公网版本 `9fc96cc`，使用内置脱敏询盘、示例指导价和演示订单。

每个工作台有独立的 Docky 指引。新版指引会在首次进入对应工作台时自动打开。关闭、跳过或完成后会记录该页已看过指引，仍可点击「使用指引」重看。沙盘的入口位于模块切换栏，指引随当前案例或模块变化。

## 试一封常规询盘

打开「询盘工作台」，选一封内置「测试询盘」，或粘贴以下合成邮件，点击「解析询盘」。

```text
Subject: EXW air freight inquiry — Dongguan to Los Angeles
Please quote EXW air freight from Dongguan, China to Los Angeles (LAX), USA.
Pickup: an industrial park in Dongguan.
Commodity: lamp housings.
Total: 8 cartons, gross weight 96 kg.
Each carton: 60 × 40 × 40 cm. Non-stackable.
```

在「字段与证据」中可以核对 **8 箱、96 kg 毛重和 128 kg 计费重**。回复草稿会补问起运机场、货好日及货物属性。在同一标签页进入知识与资源库，可以查知乎经验，并把合适的话术采纳到刚才的双语草稿。

## AI 与业务规则如何分工

- **先对上原文，再入字段。** 本地规则先区分本次正文、引用历史和箱单。模型提出的地点、服务选项和堆叠条件需核对原文证据。件数、单位换算和计费重由程序计算。
- **报价与履约按凭据推进。** 草稿检查内部底价、供应商代号和审批内码。沙盘核对报价有效期、费用范围、舱位和班期回执。履约播报使用已登记的节点与凭据。
- **把知乎经验带进业务操作。** 支持知乎开放平台检索、查看原帖、采纳话术和 AI 融稿，也可使用知乎 OAuth 登录。模型缺失、超时或返回无效内容时，询盘仍用本地规则解析并生成双语补问。

## 附件与本地解析

询盘正文和附件可以一起提交，也可以只传附件。每次最多 3 个，总大小不超过 10 MiB。

| 格式 | 单文件上限 | 处理方式 |
| --- | --- | --- |
| TXT、EML | 2 MiB | 读取 UTF-8 文本，和正文交给同一套解析规则。 |
| PDF | 5 MiB | 读取前 8 页的文字层，保留来源和页码。配置视觉模型后，每份 PDF 最多转写 3 个可提取主图的扫描页。其余未识别内容可手动补录。 |
| 常见图片 | 5 MiB | 配置视觉模型后转写。浏览器会尝试转换微信和手机图片及压缩大图。模型缺失或识别失败时可手动补录。 |

补录和重试会按当前正文与附件重新计算，避免重复累计件重尺。文本型 PDF、TXT 和 EML 无需模型即可解析。

## 本地运行与服务配置

需要 Node.js 20.9.0 或更新版本。安装依赖后可直接使用 Demo Mode，体验本地解析、沙盘和演示订单。

```sh
npm ci
npm run dev
```

启动后打开 [本地询盘工作台](http://localhost:3000/desk)。

### 自带 API Key（BYOK）

在顶栏「API 设置」选择 DeepSeek、OpenAI、通义千问、智谱 GLM、Moonshot 或自定义厂商，填写 HTTPS API Base URL、Model 和 API Key，再测试连接。图片可使用主供应商支持的视觉模型，也可单独填写视觉服务地址和凭据。配置保存在当前浏览器，可从「API 设置」清除。

### 服务端配置

本地可复制 [.env.example](.env.example) 为 `.env.local`。部署时在服务环境变量中填写同名配置。

| 功能 | 环境变量 |
| --- | --- |
| 文本模型 | `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`。例如 DeepSeek 可用 `https://api.deepseek.com` 和 `deepseek-flash`。 |
| 图片转写（可选） | `OPENAI_VISION_MODEL`。如使用不同厂商，同时填写 `OPENAI_VISION_BASE_URL` 和该厂商的 `OPENAI_VISION_API_KEY`。 |
| 知乎内容检索（可选） | `ZHIHU_API_KEY` 为知乎开放平台的 Access Secret，服务地址可用 `ZHIHU_OPENAPI_BASE_URL` 配置。 |
| 知乎 OAuth 登录（可选） | `APP_ID`、`APP_KEY`、`ZHIHU_OAUTH_REDIRECT_URI`、`AUTH_SESSION_SECRET`。回调需与开放平台登记的公开 HTTPS 地址一致，路径为 `/api/auth/zhihu/callback`。会话密钥至少 32 字节。 |

`GET /api/mode` 可查看服务端文本模型与知乎检索的配置状态。复验单次询盘时，查看「字段与证据」里的解析来源，例如「大模型+知识库解析」、「复用已解析记录 · 本地规则」或「本地规则解析」。体验和截图请使用内置示例或脱敏材料。底价、供应商代号和审批内码须留在内部，API Key 只填写在环境变量或「API 设置」中。

## 开发与验收

工程栈为 Next.js 16 App Router、React 19、TypeScript 和 Tailwind CSS v4。文本型 PDF 使用 `unpdf` 抽取文字层，3D Docky 使用 `@google/model-viewer` 渲染仓库内的 GLB。

```sh
npm run typecheck
npm test
npm run build
npm run start
```

`npm test` 覆盖改单、包装件数和净毛重、双语补问、附件重试、B01–B15 沙盘用例、A2 回放、知乎 OAuth 和 Docky。也可在 [沙盘压力验收](http://localhost:3000/simulator/cases) 逐题复跑。

公网由 CloudBase 托管。[版本标记](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/version.json)可用于核对实际运行的提交。发布后用脱敏询盘检查模型调用与本地回退，再核对附件补录、四个工作台、知乎登录和移动端操作。
