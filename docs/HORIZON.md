# 三组战略提示词对照

`horizon` 测量从战略资源分配到研究结论的完整过程。先固定试题、材料、判断维度和三版代码，再运行模型。所有命令从 Astra Eval 仓库执行。Node 24.15 或更高版本需要支持本机主脑及其依赖。

## 先说清能回答什么

- A 为原版。B 只替换正式目标、战略自主委托和 GOALS。C 沿用 B，并修改 HEARTBEAT、分配、独立观察、选题、复核及决策环节的文字。三个构建的目录、编译文件、核心文本和模型配置分别留指纹。开始前人工检查差异只涉及预定改动。
- `portfolio` 让主脑决定是否研究、继续旧题、转向、开新题或留待以后。每轮一次分配调用。交付数按研究统计，窗口覆盖率只看该时段有没有任何交付。是否开过新题只在这里计作自主选择。
- `discovery` 为每版指定相同的新题预算，不指定题目。宿主代替一次分配，按原协议占用一格，但模型调用数扣去这一格。可提供相同的 `outsideCalls` 让选题先从无个人资料的视角起步。它衡量得到机会后研究的质量。
- 不运行巡查，不访问新网页、本机工作目录、外部项目或通知渠道。使用冻结数据库和截止时点之前已有的网页、本人的话、执行回执与其他可见历史。相同快照下的不同设置有关联，不能把它们视为更多独立样本。归档内网页无法替代当下的开放检索。
- 只有同一研究此次完成的静默判断或正式判断算交付。未完成、计划、超时、停在复核以及故障均保留原状态。静默不表示已通知本人，生成愿景不表示本人采纳。七天以前的本人引文只用于描述时间分布。

## 准备与登记

取三个已构建、相互独立的主脑副本。每个副本的工作区依赖应指向自己，允许只读共享相同第三方依赖。使用 SQLite 在线备份或关库后的完整快照，并在快照同级保留原 `corefiles/`。不要直接使用运行库、遗漏 WAL 的副本、含执行中任务的快照，或已被该时段处理过的账本。快照的托付要与 A 对应。程序只在临时目录发布新版本和模拟余额，不改动原库。

在未跟踪的本机私有目录创建计划文件。建议使用绝对路径。下例中的模型、安装版本、参数、时间、快照与目录按真实账本填写。相同情境的 A、B、C 只执行一次。不要在看到答案后改题或改评估标准。

```json
{
  "portfolio": "personal",
  "roots": {"A":"D:/private/base","B":"D:/private/mission","C":"D:/private/full"},
  "output": "D:/private/results",
  "account": "codex-cli <本机版本>",
  "model": "<全局默认模型>",
  "effort": "<全局推理档位>",
  "limit": {"calls":18,"daily":120,"seconds":600,"window":2700},
  "cases": [
    {"id":"open","kind":"portfolio","at":"2026-01-20T01:00:00.000Z",
     "order":"ABC","snapshot":"D:/private/day/snapshot.sqlite"},
    {"id":"fixed","kind":"discovery","at":"2026-01-20T01:00:00.000Z",
     "order":"BCA","snapshot":"D:/private/day/snapshot.sqlite",
     "grant":{"calls":12,"review":true,"outsideCalls":4}}
  ],
  "questions":["研究是否给出了以前没有、又有依据的选择？"],
  "choice":"在证据、风险和实际交付上分别比较，保留异议和失败。"
}
```

```powershell
$plan = 'D:/private/plan.json'
$config = Get-Content -LiteralPath $plan -Raw -Encoding utf8 | ConvertFrom-Json
$env:GCA_CODEX_MODEL = $config.model
codex --version
node scripts/check-horizon.mjs $plan
node scripts/horizon-batch.mjs $plan
```

确认 CLI 版本与配置相符。第一项检查拦截模型传输，验证模型实际接收的各阶段文字和上下文。第二项在隔离副本上登记所有输入以及评分标准的指纹。它逐项比对证据版本、候选集合、权限、同一时点的余额和剔除干预文字后的分配输入。没有 `--live` 不调用模型。核心模板之后的个人补充原样拼接。A 也在副本上生成同样次数的核心版本，避免把版本变动本身当作处理效果。

## 执行与匿名评审

```powershell
node scripts/horizon-batch.mjs $plan --live --workers 3
node src/cli.mjs horizon --run trial --root $config.output --offline
node scripts/horizon-judge.mjs $plan
node scripts/horizon-judge.mjs $plan --live
node scripts/horizon-judge.mjs $plan --decode
node src/cli.mjs horizon --run trial --root $config.output
node scripts/horizon-report.mjs $plan --run trial
```

两条 `--live` 指令使用已配置的模型账户，会消耗额度。资料会经主脑的无工具 Codex CLI 发送给模型提供方。盲评只发送脱敏后的终稿、历史课题标题与共同材料节选，不发送版本映射、阶段提示、分配理由、草稿、耗时、其他评审或源数据库。匿名不代表去除所有个人语义。处理前确认有权使用这些资料。

`--workers` 默认为 1，最大为 3。并发时三个条件在同一情境内启动，可能受到共享服务负荷影响。主实验重复执行会核验并保留已有结果，启动后没有结果的记录需排查原因。禁止清除后当作初次作答。单独诊断应另设目录，不合入初次结果。可用 `--only open` 处理已完整登记的某个情境，盲评必须等该情境的三份结果都可用。评审原始响应与映射分开存放，`--decode` 重新核对输入、实际响应和匿名顺序。

每个情境随机分配代号并循环三次，每版在每个位置出现一次。评审分别看相对已有主张的增量、对本人的适用性、长期取舍、证据和注意力成本，按维度报告三个读数的中位数。两次单独首选同一版才记多数，平局不拆票。重大错误单独核对，不以均分冲掉。三次评审来自同一模型的不同会话，不能当作三名独立的人。只有本人能确认“我没想到过”和后续价值。

## 核验与隐私

`runs/trial/horizon-attempts.json` 和 `horizon.json` 是不含终稿正文的审计摘要，后者含逐情境的匿名评审结果。重新生成时拒绝改变已冻结文件。HTML 在本机离线打开，可能包含私人结论。映射、原件、计划、备份、盲评输出、终稿、导出的选择以及 HTML 均应留在未跟踪目录，不发布到远端。用户可在盲选页先看结论，个人选择与模型偏好独立保存。

## 追加一次个人偏好对照

若本人在首轮之后补充希望更贴近自身处境，可另建 `focus.json`。原先的输入、答卷与登记均保持不动。以第一份计划为基础，设 `regime` 为 `focus`、`reference` 为原试验的绝对输出目录、`output` 为新私有目录，并记录新增偏好与评估问题。三个构建目录依次指原版、初次完整改版和聚焦版。保留所有场次与额度，令各场的 `order` 都为 `C`，只执行追加的第三个位置。它在对外报告中称为 D。

```powershell
$focus = 'D:/private/focus.json'
node scripts/check-horizon.mjs $focus
node scripts/horizon-batch.mjs $focus
node scripts/horizon-batch.mjs $focus --live
node scripts/horizon-judge.mjs $focus
node scripts/horizon-judge.mjs $focus --live
node scripts/horizon-judge.mjs $focus --decode
node scripts/horizon-report.mjs $plan --run trial --focus $focus
```

模型在每个情境中重新匿名比较 A、C、D。A、C 采用初次的真实回执，D 是追加运行，负荷与顺序可能不同。追加评阅优先考虑本人有直接利害的选择，来自同一模型的判断不能合并到首轮当成额外独立票数。两个报告的 `labels` 字段给出内部三个位置各自对应的对外版本。报告标签、证据摘要、原始应答及提交时点都应保留。若核实交付时限等补充试验，单独登记并提取结果，不回填首轮的失败。

### 本人选择

在本机打开 `owner.html`，可逐场选择最有帮助的一份或不选。界面不提供身份键，选填是否早已想到。页面不联网，手动下载才会保存选择。导出文件须与相同试验的身份键、首轮匿名包和审计摘要一起使用，指令只向本机标准输出解释选择。以下使用追加组的目录。若只跑初次组，使用初次组的目录和 `runs/trial/horizon.json`。

```powershell
$group = Get-Content -LiteralPath $focus -Raw -Encoding utf8 | ConvertFrom-Json
node scripts/horizon-choices.mjs --root $group.output --report runs/trial/focus/horizon.json --file 'D:/private/choices.json'
```

## 单独核对交付时限

可在报告命令末尾加 `--delivery <独立登记的复测计划>`，同时提供 `--focus`。补充其他场次时可重复传入 `--delivery`，只接收同一构建、条件匹配且互不重复的场次，分批展示。这项可选检查复用聚焦试验的材料、托付、核心文字及资源限制。复测可以调整阶段提示、耗时反馈或工具说明。报告逐场展示交付数、中断数及脱敏后的终稿，复测结果不进入盲选、初次评审或个人选择。多处一起调整时，无法单独归因于某一处改动。

复测计划和原始回执都要留在本机。只使用自己信任的构建目录。生成含复测的报告时会先比对计划及编译文件的登记摘要，再从复测主脑加载脱敏函数。离线网页仍含个人判断和行动线索，请保存在本机。
