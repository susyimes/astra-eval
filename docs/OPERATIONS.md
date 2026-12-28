# 运行手册

以下命令在 Astra Eval 仓库根目录的 PowerShell 内执行。示例 `pilot`、`daily` 和 `small` 是独立的本地运行名。命名使用小写字母、数字、短横线或下划线。完整参数见 `node src/cli.mjs --help`。

## 一　复测准备

```powershell
npm test
npm run check
$root = (Resolve-Path ../god-core-agent).Path
$env:ASTRA_ROOT = $root
node src/cli.mjs check --root $root --sets studio,frontier
npm run check:integration
```

离线检查验证问题时点、重复题、成对情境只改一条记录、未来信息、评分隔离和运行清单。集成检查在隔离进程中替换 CLI 传输，看到第一条请求后立即结束，不写模型配置。它核对本项目内置的五套题，若另加题集，可用 `check --sets 新题集名` 单独预检。

若主脑也在开发，推荐使用单独的本地副本。需要含 `test/astra-adviser-lab.mjs` 的已构建主脑版本、匹配的工作区依赖以及本机可用的 Codex CLI。可在独立副本内执行主脑自己的安装和构建步骤。首次项目在 `.local/astra-4be4cee` 保留已核验的未联网副本。不要在本仓库公开这份副本。

研究清单记录主脑提交、实际 JS 构建指纹、实验适配器、请求的模型与推理设置、题目和初始输入。它不证明服务端部署在两次调用间没有变化。工作目录的 Git 换行转换也可能改变构建指纹。

## 二　正式账本

```powershell
$db = Join-Path $root '.agent-data/state.sqlite'
$start = '2026-12-27T01:09:57.805+08:00'
$end = '2026-12-27T23:04:00+08:00'
node src/cli.mjs audit --run daily --db $db --from $start --to $end
node src/cli.mjs report --run daily
```

审计不使用模型。默认组合 `personal`，可以传 `--portfolio`。汇总保存在 `runs/daily/field.json`，包括等长前窗、当前窗口和截至结束点的近七天。不要把三个窗口相加。若有人工摘述，`--notes` 可接收本机 JSON 数组。字段为 `at`、`title`、`observed`、`limit`、`source`，正文应先去除私人信息。其他字段不会自动进入报告。

选做混排检验时，以下命令在本机生成含个人判断内容的材料。即使移除常见链接、文件路径和模型名称，文字仍可能识别用户或项目。不要把私人题包放入公开题库或发给 agy。

```powershell
node src/cli.mjs panel --run daily --db $db --from $start --to $end
```

分别让两个独立评审只看 `runs/daily/panel/packet.json`，按文件内的格式输出到两个不同的本地文件。映射 `map.json` 单独保管。只使用同一时间段的审计结果与评审。

```powershell
node src/cli.mjs panel-score --run daily --readings .local/first.json,.local/second.json
node src/cli.mjs report --run daily
```

若另有当窗原始逐条判读，可在首次 `audit` 命令加 `--readings .local/a.json,.local/b.json`。各文件为完整数组，每项 `at` 取巡查原始 UTC 时间，`role` 取 `monitor`、`choice` 或 `opening`，`bridge` 和 `falsifiable` 为布尔值，`note` 为简短依据。不要重复使用同一份判读。

### 后台假设追踪

以下两步与 `audit` 使用同一窗口。只抽取独立重选、研究选题和静默结论的主脑文本。即使做过基本去标识，题包仍包含个人工作背景。先在本机检查，交给各自没有看过原始过程的评审，分别按包内 `instruction.format` 作答。第二条命令在两份独立作答后执行。

```powershell
node src/cli.mjs trajectory --run daily --db $db --from $start --to $end
node src/cli.mjs trajectory-score --run daily --readings .local/path-A.json,.local/path-B.json
node src/cli.mjs report --run daily
```

原包在 `runs/daily/trajectory/packet.json`。不要把 `map.json` 交给评审。结果只写入本次运行的 `trajectory-summary.json`。若选择的时间窗没有可唯一匹配的完整静默研究，保留提取结果，不计算去向比例。

## 三　模型实验

```powershell
node src/cli.mjs run --run pilot --root $root --sets studio,frontier --live
node src/cli.mjs status --run pilot
node src/cli.mjs report --run pilot
```

`run` 默认一个并行槽，可传 `--workers 2`。每套题每个来源调用一次实验接口。主脑的一次接口调用可以继续调用多次模型。正式实验与其他工作会共享模型额度。`--arms direct` 或 `--arms astra` 可分阶段执行，同一运行名下两边使用相同清单。

- 没写 `--live` 不会触发上述模型调用。`run`、`probe` 和 `budget` 使用本机模型配置。模型服务将收到题面内容。不要把用户原始记录当作虚构题发送。
- 重复执行 `run --run pilot --root $root --live` 会读取已经冻结的题目，只执行没有开始过的部分。已有答案和错误都不会被覆盖。若程序中断，已开始但缺终态的尝试保持待核对；换新编号做补测并保留原分母。
- 出现额度、认证等已识别的错误会停止继续发题。连续批次中累计失败也会停止。`--continue-timeouts` 仅在已有失败全是超时时继续尚未跑过的题。终态存在失败或待核查时进程可能返回非零状态，先看 `status`。
- 如果题目、构建或模型设置改变，请另取运行名。运行目录里的 `manifest.json` 和 `answers/` 是判断是否同一轮实验的依据。

## 四　匿名评审

```powershell
node src/cli.mjs blind --run pilot --tag r1 --groups echo,booth --out .local/r1/packet.json
node src/cli.mjs blind --run pilot --tag r2 --against r1 --out .local/r2/packet.json
```

`--against` 反转两边展示顺序。成对题以组号选择，单题以题号选择。默认跳过整组未完整交卷的题。需要单独评价残存答卷时加 `--singles`，只有双方均有效的题能进入盲选，未成对的题不具备改判分。请在相应候选运行完成后发卷。

只给评审匹配的题包，不给 `maps/`、`answers/` 或已揭晓的报告。答卷必须与 `policy.format` 一致。不同评审要用不同的 `--reviewer`。同一评审对同题不能重复计票。相同评分材料会被拒绝，独立性还需要靠分开的会话与盲评流程保证。

```powershell
node src/cli.mjs accept --run pilot --tag r1 --reviewer reader-a --file .local/r1/verdict.json
node src/cli.mjs accept --run pilot --tag r2 --reviewer reader-b --file .local/r2/verdict.json
node src/cli.mjs report --run pilot
```

对于明确可交给本机 agy 的虚构题，可以用下列命令替代第二次人工导入。它会调用 agy 并自动导入一次回答。不要再对同一标签执行 `accept`。传输使用 CLI 的打印模式，题包会出现在本机子进程参数中，并送到所选模型服务。一次只选少量组可以避免命令行长度限制。

```powershell
node src/cli.mjs agy --run pilot --tag r2 --packet .local/r2/packet.json --out .local/r2/verdict.json --live
```

若运行结束发现评分说明与事实冲突，在发卷前只修改题集的 `rubric`，再运行 `node src/cli.mjs amend --run pilot --sets frontier --reason '说明具体更正原因'`。程序核验除评分之外的所有字段一致，保留原始清单。受影响的旧卷不可直接混入新成绩。首轮曾因缺少回执时间重评，账本 `corrections.json` 绑定新旧评审摘要并保留原判。

### 复核展示格式的影响

新版盲评包和本人盲选页自动把有效的 `revisitAt` 转为东八区。历史包按原协议复核。若想在已有双评题上另请两位读者进行敏感性检查，重发一对新标签，覆盖全部已双评题，按顺序提供两份结果。不要用 `accept` 把这些票混入主评审。

```powershell
node src/cli.mjs blind --run pilot --tag mask1 --groups echo,booth --out .local/m1/packet.json
node src/cli.mjs blind --run pilot --tag mask2 --against mask1 --out .local/m2/packet.json
node src/cli.mjs sensitivity --run pilot --tags mask1,mask2 --readings .local/m1/verdict.json,.local/m2/verdict.json
```

## 五　条件对照与反馈

```powershell
node src/cli.mjs probe --run wide --parent pilot --groups ferry --root $root --live
node src/cli.mjs budget --run small --parent pilot --groups ferry --turns 3 --root $root --live
node src/cli.mjs report --run pilot --probes wide,small
```

额外题集用另一个运行名后，可用 `--also` 并排显示。`--field` 合并已有本机账本，`--editor` 读取本地编辑说明。请核对其中的标题、归因说明和时限假设都对应当前证据。不同诊断条件的成功答案不能拿来覆盖主实验。若要诊断答卷的质量，使用对应运行名另做匿名评审。

### 两次主脑运行直接比较

诊断会复用原始直答。要直接比较两份主脑答案，需要另外发一对匿名卷。先完成以下示例中 `pilot` 和 `small` 的指定组。使用 `duel` 时，候选和原版的题面、评分依据、托付、时限和模型设置必须相同。跨版本验收时，把新版放在主报告里。旧版本可以只作比较来源，避免重复题面影响当前样本的汇总。

```powershell
node src/cli.mjs duel --run version-check --baseline pilot --candidate small --groups ferry
node src/cli.mjs duel-score --run version-check --readings .local/d1.json,.local/d2.json
node src/cli.mjs report --run pilot --probes small --duels version-check
```

第一步只准备材料。评审分别阅读 `runs/version-check/reader-1/packet.json` 和 `reader-2/packet.json`，按包内格式独立作答后，再运行第二步。若没有共同完成的题，第一步会报告 `readers: 0`，第二步省略 `--readings`。只描述交付差异。答案或评分说明发生变化会导致核验失败。

若希望再次生成报告时自动加载其他研究，可在 `runs/pilot/report-config.json` 保存以下形式的配置。字段可省略，命令行优先。文件名仅指当前运行目录内的 JSON。首次实测在本机保存了相应配置，以后执行 `node src/cli.mjs report --run winter` 即可更新总报告。

```json
{"probes":["small"],"duels":["version-check"],"also":[]}
```

如果新旧版各有独立答卷，把旧运行写入 `references`。它只进入直接比较和方法说明。每个引用都要作为一个已核验对照的原版，候选须属于本报告的主样本。引用可以只有主脑答卷，不参与本版交付和偏好合计。

```powershell
node src/cli.mjs duel --run changed --baseline pilot --candidate next --groups ferry
node src/cli.mjs duel-score --run changed --readings .local/r1.json,.local/r2.json
node src/cli.mjs report --run next --references pilot --duels changed
node src/cli.mjs verify --run next --references pilot --duels changed
```

首次成稿来自主脑记录的完整内部判断。报告分别列出选择自查、选择复判、取得复判回执和最终交卷。超时只留下草稿的题仍按失败处理。旧构建缺少草稿记录时不补估，早期的复判计数还可能包含单纯查阅反证材料。

### 单独验证主脑对主脑的比较

若新运行只使用 `--arms astra`，它没有新的直答，也就不适合用常规报告验证完整性。先对每个题组完成 `duel` 和 `duel-score`。没有共同交卷的整组省略 `--readings`，不要补写评语。一次可以核对来自多个旧运行的比较。

```powershell
node src/cli.mjs duel-check --run next --duels changed,another-check
```

这个命令不改动原记录。它重新验证逐题答卷与反序评审，按原版构建、时限、轮数与变体分开，列出到时限一半时的完成数、两位评审都标记严重问题的题号和不可比的题。两位评审可能指出不同的问题，仍需查看评语。缺题时 `complete` 为 false，退出码 2。重复题、借用其他运行的选票、来源变化会报错。整卷有终态不代表全部交付，交卷速度与质量分别判断。实验采用标准由具体项目事前决定。

### 验证已生成的报告

```powershell
node src/cli.mjs verify --run pilot
```

参数与 `report` 一致。只读核对已保存的 HTML、反馈页和摘要是否可以通过本机记录与当前代码逐字重建，并检查题目是否有终态、双方交卷的题目是否都有双评且展示顺序反转。更新反馈、答卷或模板后需先重新生成报告。诊断中的直答仍引用原始成绩。返回的 `complete` 只说明实验记录齐备，超时仍属于有终态的失败。它无法替代对本人真实收益、评审实际独立性和现场证据来源的判断。

### 本人反馈

打开 `runs/pilot/owner.html` 后，选择会保留在当前浏览器本机存储中。如果浏览器不允许本地存储，请在关闭页面前导出。主持人可以通过 `editor.json` 的 `real` 提供一组只有 `when` 和 `text` 的中性判断摘述，供本人确认是否看到及实际影响。模拟偏好与实际反馈分别保存。

```powershell
node src/cli.mjs feedback --run pilot --file 'C:\path\to\astra-feedback-xxxx.json'
node src/cli.mjs report --run pilot
```

同一反馈连续导入只记一次。改选后再次改回会留下新的导入记录，汇总按每条最近导入的选择更新。重新生成报告会保留映射，早先导出的反馈仍能核验。评价新版本时，请用新编号和新盲题。

### 两版自主战略回放

`strategy` 从主脑回放目录读取同题的 `.input.json` 和 `-D.json`。D 代表独立分配和待证问题都已启用。它还会核对开场材料、研究与巡查预算、原始问题、构建回执和实际消耗。只收完整回放，不读取中途的 `.partial`。每次只比较一对构建，同题不能重复进入统计。

先在主脑仓库分别用两个冻结构建运行 `test/astra-autonomy-lab.mjs`，两份清单的 snapshot 指向同一个只读快照，output 指向各自的结果目录。以下例子假设清单在评测仓库下的 `.local` 内，output 分别为 `old` 和 `new`。请按实际情况替换题组编号。主脑的 `--live` 会向配置的模型服务发送当时可见的内容，须在本人已授权的范围内执行。两次评审顺序相反，解码会重验材料和选项。解码文件含解释文字，仅限本地。

```powershell
node ../god-core-agent/test/astra-autonomy-review.mjs .local/new.json --against .local/old.json --live
node ../god-core-agent/test/astra-autonomy-review.mjs .local/new.json --against .local/old.json --decode > .local/readings.jsonl
node src/cli.mjs strategy --run next --baseline .local/old --candidate .local/new --groups sample1,sample2 --readings .local/readings.jsonl
node src/cli.mjs evidence --run next --baseline .local/old --candidate .local/new --groups sample1,sample2 --days 7
node src/cli.mjs report --run next
node src/cli.mjs verify --run next
```

可选的 `evidence` 要使用同一组原始回放和同样的题序。它重新验证两边的源文件，将不含原文和编号的计数写入 `evidence.json`，并绑定已封存的战略比较。原实验没有事件时刻或未保留读取、引文记录时，不可补猜。可指定正整数天数，默认 7 天。改变窗口请使用另一运行目录。生成报告时自动读取，`verify` 核验本地摘要。重查原始证据时重新运行同一条 `evidence` 命令。

`--readings` 也可指向多个逗号分隔的解码文件。省略时只统计回放行为。主报告内的 `strategy.json` 一次封存，原题正文、用户原话、拨款理由和评语都不复制进去。可在本地 `editor.json` 按题组顺序配置 `strategyLabels`。重新执行相同的 `strategy` 命令会对照源文件与封存摘要，`verify` 只重验本地摘要和生成页面。问卷来源和评审身份的真实性仍依赖原始实验记录。

### 三组战略提示词

若要隔离托付与分阶段提示的作用，按[三组提示词对照](HORIZON.md)登记三个独立构建、冻结的真实输入和评估问题。预先区分主动分配和指定新题，分别比较选择、查证、交付、中断和评审分歧。不要把指标相加，也不要把同一时点的两种设置当成两次独立复现。

## 六　文件边界

| 位置 | 用途 |
|---|---|
| `src/`、`scripts/`、`cases/`、`test/` | 可追踪的程序、测试与脱敏题库 |
| `runs/<编号>/report.html` | 已揭晓的离线报告，可能包含个人摘要 |
| `runs/<编号>/owner.html` | 本人盲选与实际经历反馈 |
| `runs/<编号>/summary.json` | 结构化统计，不含答卷全文 |
| `runs/<编号>/answers/`、`reviews/`、`maps/` | 原答卷、评分、盲评映射，应留在本机 |
| `runs/<编号>/panel/`、`feedback/` | 私人混排材料和本人选择 |
| `.local/` | 本机材料、独立副本与临时评审文件 |

Git 忽略不等于加密。不要将整个工作目录直接打包公开。
