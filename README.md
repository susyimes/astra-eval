# Astra Eval

评估一个个人战略主脑，关注三个问题。

1. 它在日常运行中替本人做了哪些取舍，提出了哪些可以验证的新方向？
2. 同样的模型得到同样的委托与证据，经过观察、复判和工具调用后，能否交出更有用的判断？
3. 本人是否看见、改变了决定、节省了精力，后来结果如何？

正式账本、情境对照与本人反馈分开报告。没有证据的收益显示为未知。运行库、模型答卷、评审映射和反馈默认留在 Git 之外。

## 先看结果

本机首次评测的入口在 `runs/winter/report.html`，独立盲选在 `runs/winter/owner.html`。若想先体验再看来源，先打开盲选页。两页可以离线打开，不启动服务器。运行结果只保存在生成它们的机器上。

报告里的等待时间滑块可查看不同耐心预算下的实际交付数。点“我想记录哪条建议真的帮到了我”可以直接进入真实建议反馈。报告下方还会区分后台研究中保留、收窄和换掉的候选。原始反馈由本人选择是否导出。

- [评测口径](docs/METHOD.md) 说明题型、对照边界、证据和失效条件。
- [运行手册](docs/OPERATIONS.md) 涵盖新版本复测、真实账本、匿名评审和本人反馈。
- [案例说明](cases/README.md) 记录来源、保留题机制和改写规则。

## 从零检查

Node.js 24.15 或更新版本。在项目目录中运行以下命令。常规测试使用内置模块、临时目录和模拟库，不需要模型账号。

```powershell
npm test
npm run check
node src/cli.mjs --help
```

若相邻目录有已构建的 `god-core-agent`，可运行以下检查。第一步逐题构造隔离环境。第二步在进程内替换最后一层 CLI 传输，核对真正送往模型的首轮文本。两步均不会调用模型。

```powershell
node src/cli.mjs check --root ../god-core-agent --sets studio,frontier
$env:ASTRA_ROOT = (Resolve-Path ../god-core-agent).Path
npm run check:integration
```

## 跑一组新对照

```powershell
node src/cli.mjs run --run pilot --root ../god-core-agent --sets studio --live
node src/cli.mjs status --run pilot
node src/cli.mjs report --run pilot
```

`--live` 会使用已配置的模型账户，可能消耗额度。主脑按归档巡查协议运行，观察库为内存 SQLite，不接本机工作目录、外部检索、真实通知或项目执行。直答使用同一配置的 Codex CLI。两边都只收到候选人可见的材料。评分要点、组号和另一边的答案单独保管。

第一份报告会先显示交卷与失败。对照质量要导入独立评审后才有结果。每个样本都有明确时点和来源，超时保留在主实验中，额外诊断使用新编号。可以用 `duel` 直接比较两版主脑，用 `sensitivity` 另外检查匿名展示的影响，详见运行手册。

## 项目边界

- 这是独立仓库。常规检查、离线评分和报告不依赖主脑仓库。只有实际归档巡查与集成核验需要主脑已编译目录。
- 正式审计只读已有账本。评测不会改动调度、内核、托付、模型配置或生产库。旁路实验只影响自己的进程。
- 本人反馈优先于模型偏好，但两者不混合计分。实际帮助仍需要本人或后续结果证实。
- 主脑和直答用同样的时间上限，计算量与资料出现顺序不同。评测比较的是完整使用方式。不要把结果解读为某个模型本身的绝对能力。
- 浏览器验证是可选开发检查。运行 `npm ci --ignore-scripts` 安装锁定的 Playwright Core，使用已有 Chromium，随后运行 `npm run test:browser -- pilot`。浏览器测试使用临时配置和离线网络，测试选票不会导入正式反馈。
