# TradePilot 贸航

客户发来一封英文询盘，尺寸写在箱单里，路线可能刚在邮件里改过。货代要先确认这票货有几件、怎么计费、还缺哪些资料，再决定能给客户什么答复。

**TradePilot 贸航**面向美线海空运货代。从邮件和附件提取货况，保留原文证据，按缺项生成中英双语回复。业务员还能在沙盘练习报价与订舱，在履约时间线按实际凭据更新客户进度。

知乎黑客松 S3「AI × 出海」参赛作品。

[公网体验](https://tradepilot-m1-356863-8-1545184728.sh.run.tcloudbase.com/) · [知乎 AI Works 项目页](https://www.zhihu.com/project/detail/90744)

![TradePilot 询盘工作台实拍，显示合成询盘、解析字段与计费重](./docs/preview-desk.png)

截图使用合成询盘和本地规则。附件解析和 3D Docky 可按下方步骤在本地体验。

## 从一封询盘体验

打开「询盘工作台」，选一封内置「测试询盘」，或粘贴以下合成邮件，点击「解析询盘」。

```text
Subject: EXW air freight inquiry — Dongguan to Los Angeles
Please quote EXW air freight from Dongguan, China to Los Angeles (LAX), USA.
Pickup: an industrial park in Dongguan.
Commodity: lamp housings.
Total: 8 cartons, gross weight 96 kg.
Each carton: 60 × 40 × 40 cm. Non-stackable.
```

在「字段与证据」中可以核对 **8 箱、96 kg 毛重和 128 kg 计费重**。回复草稿会补问起运机场、货好日及货物属性。在同一标签页进入知识与资源库，可以查知乎经验，并把合适的话术采纳到刚才的英文草稿。

## 四个工作台

| 入口 | 一次能完成的操作 |
| --- | --- |
| 询盘工作台 `/desk` | 从邮件和箱单核对路线、件重尺、堆叠和服务要求，对照原文处理改单、并列方案和运输方式冲突，再生成双语回复。配置模型后可查看成单诊断并将知乎经验融入草稿。 |
| 出海实战沙盘 `/simulator` | 演练盐田至洛杉矶首票业务。例如，先试着承诺一个尚未确认的舱位，查看拦截原因和改写建议，再继续谈判并查看复盘。 |
| 知识与资源库 `/hub` | 查航线、对比外部资源、看知乎原帖。可让 AI 从同行报价预填表单，核对后再保存。 |
| 履约时间线 `/timeline` | 载入订舱演示单，登记一个带凭据的实际节点，再点「生成双语播报」，核对话术是否与已登记的节点一致。 |

四个工作台首次打开时提供操作导览，可跳过或从页头「使用指引」重开。3D 桌宠 Docky 在首页和四个工作台提供场景提示，模型不可用时仍会给出预设建议。

## AI 与业务规则如何分工

- **先对上原文，再入字段。** 本地规则先区分本次正文、引用历史和箱单。模型提出的地点、服务选项和堆叠条件需核对原文证据。件数、单位换算和计费重由程序计算。
- **报价与履约按凭据推进。** 草稿检查内部底价、供应商代号和审批内码。沙盘核对报价有效期、费用范围、舱位和班期回执。履约播报使用已登记的节点与凭据。
- **把知乎经验带进业务操作。** 支持知乎开放平台检索、查看原帖、采纳话术和 AI 融稿，也可使用知乎 OAuth 登录。模型缺失、超时或返回无效内容时，询盘仍用本地规则解析并生成双语补问。

## 附件与本地解析

询盘正文和附件可以一起提交，也可以只传附件。每次最多 3 个，总大小不超过 10 MiB。

| 格式 | 单文件上限 | 处理方式 |
| --- | --- | --- |
| TXT、EML | 2 MiB | 读取 UTF-8 文本，和正文交给同一套解析规则。 |
| PDF | 5 MiB | 读取前 8 页的文字层，保留来源和页码。扫描件或缺少文字层的页面需要补录。 |
| PNG、JPG、JPEG、WebP | 5 MiB | 配置兼容的视觉模型后转写。模型缺失或识别失败时，附件显示「待补读」，可手动补录。 |

补录和重试会按当前正文与附件重新计算，避免重复累计件重尺。文本型 PDF、TXT 和 EML 无需模型即可解析。

## 本地运行与服务配置

需要 Node.js 20.9.0 或更新版本。安装依赖后可直接使用 Demo Mode，体验本地解析、沙盘和演示订单。

```sh
npm ci
npm run dev
```

启动后打开 [本地询盘工作台](http://localhost:3000/desk)。

### 自带 API Key（BYOK）

在顶栏「API 设置」选择 DeepSeek、OpenAI、通义千问、智谱 GLM、Moonshot 或自定义厂商，填写 HTTPS API Base URL、Model 和 API Key，再测试连接。图片解析可另填同一厂商支持的视觉模型。配置保存在当前浏览器，可从「API 设置」清除。

### 服务端配置

本地可复制 [.env.example](.env.example) 为 `.env.local`。部署时在服务环境变量中填写同名配置。

| 功能 | 环境变量 |
| --- | --- |
| 文本模型 | `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`。例如 DeepSeek 可用 `https://api.deepseek.com` 和 `deepseek-flash`。 |
| 图片转写（可选） | `OPENAI_VISION_MODEL`。如使用不同厂商，同时填写 `OPENAI_VISION_BASE_URL` 和该厂商的 `OPENAI_VISION_API_KEY`。 |
| 知乎内容检索（可选） | `ZHIHU_API_KEY` 为知乎开放平台的 Access Secret，服务地址可用 `ZHIHU_OPENAPI_BASE_URL` 配置。 |
| 知乎 OAuth 登录（可选） | `APP_ID`、`APP_KEY`、`ZHIHU_OAUTH_REDIRECT_URI`、`AUTH_SESSION_SECRET`。回调需与开放平台登记的公开 HTTPS 地址一致，路径为 `/api/auth/zhihu/callback`。会话密钥至少 32 字节。 |

`GET /api/mode` 可查看服务端文本模型与知乎检索的配置状态。复验单次询盘时，查看「字段与证据」里的「模型解析」或「本地规则解析」标记。体验和截图请使用内置示例或脱敏材料。底价、供应商代号和审批内码须留在内部，API Key 只填写在环境变量或「API 设置」中。

## 开发与验收

工程栈为 Next.js 16 App Router、React 19、TypeScript 和 Tailwind CSS v4。文本型 PDF 使用 `unpdf` 抽取文字层，3D Docky 使用 `@google/model-viewer` 渲染仓库内的 GLB。

```sh
npm run typecheck
npm test
npm run build
npm run start
```

`npm test` 覆盖改单、包装件数和净毛重、双语补问、附件重试、B01–B15 沙盘用例、A2 回放、知乎 OAuth 和 Docky。也可在 [沙盘压力验收](http://localhost:3000/simulator/cases) 逐题复跑。

公网由 CloudBase 托管。发布后用脱敏询盘检查模型调用与本地回退，再核对附件补录、四个工作台、知乎登录和移动端操作。
