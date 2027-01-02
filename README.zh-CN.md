# TrialDesignBench Studio 中文指南

[English](README.md) · [完整安装与运维说明](INSTALL.md) · [交互式演练](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh) · [公开题库](https://xjw1001001.github.io/TrialDesignBench-Studio/) · [代码许可 MIT](LICENSE)

Studio 按研究组织题库。你可以从一份 Protocol 起草整套题，也可以导入已有题目，检查考点、给整卷反馈、盲答、判卷、修改并复测。它是围绕 [TrialDesignBench](https://github.com/BBSW-org/TrialDesignBench) 开发的独立本地研究原型。

## 在线演练

| 场景 | 中文 | English |
| --- | --- | --- |
| RATIONALE-302 公开八题，重点比较 P-007 只改评分项和同时改题干的区别 | [审阅已有题库](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#review/1) | [Review a set](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#review/1) |
| VISIT-01 虚构研究，从初稿开始，根据整卷反馈增加一道推导题，盲答、判卷并定稿 | [从零出题](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#create/1) | [Create from study](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#create/1) |
| 在同一道推导题上对比两个模型，选择关键评分项，判断是否需要调整题目 | [模型对比](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#compare/1) | [Compare models](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#compare/1) |
| 查看 R 复跑结果，检查“4 天”如何修订为“5 天”，比较前后判卷 | [R 验证与反馈](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#rfeedback/1) | [R feedback](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#rfeedback/1) |

通过顶栏在演练指南和公开题库之间切换。切换语言时保留当前步骤和选择，公开题干与评分标准保留英文原文。演练中的回答、评分和 R 输出均为模拟，无需登录，不会调用模型、执行代码或读写本机工作区。左侧目录还可进入单题复核、Critic Agent、同行审批与提交、Skill 对照及人机判卷分歧练习。

## 安装

准备 Git、Python 3.12、Node.js 22.x（至少 22.13）和 npm。首次安装需要联网下载依赖。默认使用 TrialDesignBench **1.8.0**，无需设置 `STUDIO_SCORING_V2`。常规盲答和判卷不依赖 R 或 Docker。

### Windows PowerShell

```powershell
git clone https://github.com/xjw1001001/TrialDesignBench-Studio.git
Set-Location TrialDesignBench-Studio
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe scripts/dev.py --check
```

### macOS 或 Linux

```bash
git clone https://github.com/xjw1001001/TrialDesignBench-Studio.git
cd TrialDesignBench-Studio
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-dev.txt
npm ci
npm run build
python scripts/dev.py --check
```

自检会用合成数据编译和评分，预期均分为 **87.5%**。若缺少评分器，检查是否在同一虚拟环境里安装了 `requirements-dev.txt`。只装 `requirements.txt` 不包含完整评分依赖。

## 启动与部署

在仓库根目录选择一种启动方式，保持终端打开。Windows 可以直接使用下表命令，macOS 和 Linux 在新终端先执行 `. .venv/bin/activate`。

| 用途 | Windows PowerShell | macOS / Linux |
| --- | --- | --- |
| [离线练习，端口 8940](http://127.0.0.1:8940/#workflow?mode=paper&trial=synthetic-visit) | `.\.venv\Scripts\python.exe -B tests/serve_paper_fixture.py` | `python -B tests/serve_paper_fixture.py` |
| [持久化工作区，端口 8765](http://127.0.0.1:8765/#workflow?mode=paper) | `.\.venv\Scripts\python.exe scripts/dev.py` | `python scripts/dev.py` |

**离线练习**使用真实界面和预设模型回复。选择 VISIT-01 的 **Review existing questions**，依次盲答、判卷，检查为何第 30 天被误判。记录复核决定，选择两项调整并保存。此时两份回答可以复用，还需新答一题、判两题。再次测试后示例均分从 87.5% 变为 100%。按 Ctrl+C 停止服务会丢弃练习库，导出的文件仍保留。也可重启练习服务后选择 **Create from study** 体验出题。

**持久化工作区**由同一个 Python 进程提供网页和 API。默认只监听本机，每个数据目录只启动一个进程。若 8765 已占用，可在启动命令末尾加 `--port 8770` 并访问相应端口。仅改端口不会隔离数据。个人资料仅用于区分审阅者，服务没有面向公网的身份验证，请勿直接暴露到局域网或互联网。

- 默认数据目录为 Windows 的 `%LOCALAPPDATA%\TrialDesignBenchStudio` 或 macOS、Linux 的 `~/.local/share/TrialDesignBenchStudio`。如需另选目录，启动前设置 `STUDIO_DATA_DIR`。
- 备份时先停止服务，再复制整个数据目录，包括 `studio.sqlite3`。另存原始文档及可选的 Harbor 任务文件。普通工作区 JSON 不能还原全部题库版本和测试记录。
- 升级前备份。无本地代码修改时可执行 `git pull --ff-only`，再重复依赖安装、构建、自检，重启后刷新浏览器。若仍是旧面板，请核对端口和后端进程，确认没有设置 `STUDIO_PAPERS=0`。

### 评分版本与回滚

评分 v2 中，Add 项判为 pass 时得分，Deduct 项判为 fail 时扣分。每题最低为零。打开冻结题库时保留原分、评分依据和独立重算记录。旧记录没有保存原分时仍显示未知。

处理旧草稿、待判请求或单独重算 v1 成绩时，请在[独立环境](INSTALL.md#scoring-versions-and-rollback)用 `tests/scoring_v2/requirements-legacy.txt` 安装 1.7.3，并在该终端设置 `STUDIO_SCORING_V2=0`。回滚时将 `STUDIO_DATA_DIR` 指向升级前完整备份的单独副本，保留 v2 工作区。

[汇总与重判计划](INSTALL.md#validate-private-reports-and-plan-a-regrade)使用 1.8.0 环境。用 `scripts/check_scoring_report.py` 核对私有清单和独立保存的摘要后汇总。不要用上游 `tdb report` 混算不同版本。按文档运行 `scripts/plan_regrade.py` 只生成计划，不启动判卷。

## 使用自己的研究

1. 在 **Studies** 添加或选择研究，检查 Protocol 的提取文本、表格和图像。确认版本。按需添加 SAP，核对哪些题允许答题端使用 SAP。只处理有权使用和发送的资料。
2. **Create from study** 默认尝试为五类设计要素各起草一题，无需先确认 Design map。**Review existing questions** 恢复已有题库或导入原题。左侧 **Recent studies** 优先打开最新整套题，**History** 可回看旧版。
3. **List** 按题型筛选。**Coverage** 展开设计要素可查看考点、原文和对应评分项。**Asked** 表示匹配到题干和评分要求，**Check** 表示待核对，**Unasked** 表示未匹配到。英文文本规则和已有设计图提供初筛，可能漏项。一道题可以对应多个考点，空白不一定需要补题。
4. **Unasked only** 集中查看缺口。点 **+ Feedback** 只把建议写入反馈框。也可直接输入整卷意见，点 **Propose changes** 预览请求，核对前后差异后仅保存接受的修改。
5. **Test questions** 逐题盲答，只把公开题干和允许的资料交给答题端。**Grade answers** 分开判卷，权重留在本地。模型生成的代码在普通测试中仅作为文本处理。[隔离运行 R](INSTALL.md#optional-code-replay) 需要另外部署。
6. **My reviews** 处理待复核事项。**Test results → Suggest adjustments** 查看基于结果的调整选项。题干或可见资料变化需要重新答题；只改评分要求通常复用原回答重判。仅调整权重可在本地重算。
7. 全部题目判完、有分数且未决事项清零后，在 **Finalize** 冻结本地候选版。公开清单与私有复核记录分别导出。同行审批和对外提交需要独立完成。

## 两项可选验证

在 **Test results** 里按需使用。两项实验都绑定当前题目和版本，独立保存，不改变原盲答、整卷均分或定稿条件。换版后可从 History 回看旧结果。

### 强模型筛查

1. 点 **Compare models**，选题，选择同一连接下的两个不同模型，勾选 1–2 条决定结论的 High 评分项。没有 High 项的题需要先审阅 rubric。API 连接请填服务端实际返回的模型 ID，避免使用别名。
2. 点 **Lock comparison**，先预览并确认两份盲答，再预览并确认两次独立判卷，共 4 次模型调用。两个模型只看到各自的公开任务。判卷使用同一模型和 rubric，每次只看到一份回答，不提供答题模型名称或关键项标记。中断后只补跑缺失的调用。
3. 对比关键项、总分与理由。两者关键项全对且各得至少 90% 时，可以考虑加深难度。两者都答错时，先核对证据、歧义和判卷。可保存笔记，或点 **Add to feedback** 加入整卷反馈草稿，确认后再发送。不同模型仍可能有共同盲点。

### R 执行反馈

先按[安装说明](INSTALL.md#optional-code-replay)配置 Harbor。打开仅向答题模型提供 Protocol 的推导题，进入 **Harbor · R verification**。

1. **Preview structured solver** 生成独立的结构化回答。点 **Confirm isolated replay**，在断网容器内运行 R 两次，验证可执行性与可复现性。
2. 通过后展开 **R feedback**，点 **Preview revision**。原模型根据公开任务、原回答和 R 输出修正文字。评分标准与原得分不发给它，执行过的代码保持不变。
3. 点 **Preview paired grading**，让同一判卷模型按同一 rubric 分开评估两份回答，查看改动与逐项得分。整条路径共 4 次模型调用，已有通过的回放则再用 3 次。分差也可能来自额外一次修改机会或判卷波动。

## 连接模型及控制费用

在持久化工作区打开 **AI settings**，使用符合条件的 ChatGPT 账号登录，或配置 API。登录状态随服务进程结束失效。API 可能另行计费，[连接方式与环境变量](INSTALL.md#connect-a-model) 中列出了兼容服务的配置。

默认会话限制为 8 次。五题初稿、逐题答题和判卷预计共 11 次，调整提案另计。可先选一题，或核对预算后再调高上限。发送前检查请求预览。独立会话可以隔离上下文，同一模型仍可能重复相同的错误。重要结论请结合原始资料、独立判卷或人工复核。

[全部中文演练](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh) · [添加公开题库](INSTALL.md#add-the-public-collection) · [验证测试](INSTALL.md#verify-changes)

## 许可与贡献

Studio 的原创代码及配套文档采用 [MIT 许可证](LICENSE)。分发软件副本或其中的主要部分时，请保留版权和许可声明。上游 TrialDesignBench 和 Studio 打包使用的组件见[第三方声明](THIRD_PARTY_NOTICES.md)。

公开题目和评分标准保留[上游声明](docs/LICENSE.txt)。除另有说明外，TrialDesignBench Source 贡献者创建的元数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。Protocol、SAP 和原文摘录按各自来源的条款处理。分享题库或导出文件前，请先核对[数据与研究资料的使用说明](DATA_LICENSE.md)。剩余的授权和兼容性核查由 [#6](https://github.com/xjw1001001/TrialDesignBench-Studio/issues/6) 跟进。

提交代码或文档请看[贡献指南](CONTRIBUTING.md)。提交题目和评分标准请走[研究题库提交流程](src/contribute/README.md)。
