# dsh-live-dictation

在 DeepSeek Harness 的会话输入框里，按住 **Alt** 听写，松手定稿。文字会直接出现在光标处，随着后文整段修正。**插件不会发送消息。** 也可以按住输入框右侧带按键标识的小麦克风。

## 快速开始

1. 在 DSH 中启用语音输入，选好识别服务和语言。需要本机离线识别时，请明确选择已准备好的 **SenseVoice 本地模型**。确保系统和浏览器允许使用麦克风。
2. 打开可编辑的会话，在输入框内放好光标。按住 Alt，等「正在听」出现再说话。首次唤醒模型可能较慢。
3. 松手后麦克风立即关闭，等待「正在定稿」消失。检查文字，再自行决定是否发送。

右侧小箭头可选 Alt、F8、F9 或仅按钮。键盘用户也可聚焦听写按钮后按住空格。界面跟随中文或英文环境及主题。按键选择保存在当前浏览器站点的本地存储中，存储受限时仍可临时使用。识别语言由 DSH 语音输入设置决定。

|操作|发生什么|
|---|---|
|按住时按 Esc|撤回本次仍可安全定位的听写片段。等待定稿时也可取消|
|按住快捷键时再按其他普通键|取消本次听写。AltGr、已带 Ctrl、Shift 或系统键的组合不启动听写|
|原来有选中文字|从选区起点插入，保留选区原文|
|同时打字、切换会话、失焦或设备中断|停止继续改写，已写入的文字留在原草稿中。需要时可手动编辑|
|没有最终结果或识别超时|保留最近一次成功的草稿并提示。没有中间结果时原文不变|

## 本地安装、升级与回滚

适用于支持会话输入扩展和内置 speech 服务的 DSH Web / 桌面客户端。包声明 DSH ≥ 0.2.0。0.2.0 候选版已在 DSH 0.3.0-rc.5 的隔离 Web 环境验证。其他版本和桌面原生快捷键仍需实机确认。

- **测试新版本**。优先使用独立 profile。已有安全测试环境且 DSH CLI 可用时，在包所在目录执行 `dsh plugin --profile web add --offline --ignore-scripts ./dsh-live-dictation-0.2.0.tgz`。这条命令修改该 CLI 所指的 web profile，请先确认 DSH_HOME 指向测试目录。仓库内的 `node qa/windows.mjs` 会自行生成隔离环境。
- **本地目录方式**。将包解压到新的空目录，选择包含 package.json 的 package 文件夹交给支持本地目录的插件管理器。目录安装可能使用 link，安装后保留这个目录。不要将新文件覆盖到正在使用的旧目录。
- **升级**。保存草稿，记下旧版来源和路径，停用同名旧插件后再切换版本。每个 profile 只启用一份，确认显示 0.2.0。重新启用或在方便时重新启动 DSH 以刷新客户端缓存。
- **回滚**。停用并移除候选版的注册，从原 0.1.0 目录或原安装来源重新启用，刷新后核对版本与按键。无需迁移聊天、模型或 DSH 配置。0.1.0 会忽略新版的快捷键偏好。

## 识别与隐私

复用 DSH 当前选择的语音服务，插件没有额外的 API 密钥、网络端点或运行时依赖。若 DSH 自动选择了云端服务，音频可能离开本机，连续重识别会重复提交已有语音并可能消耗额度。需要本地处理时请先确认服务商。插件不写录音文件，输入框草稿由 DSH 按其原有规则管理。

单次录音最多 60 秒，若服务限制更小则提前结束。识别按完整 WAV 循环进行，速度受设备、模型和句长影响。详见 [使用与兼容说明](docs/DETAIL.md) 和 [更新记录](CHANGELOG.md)。

## English

Hold **Alt** in a focused DSH composer, wait for Listening, speak, then release to finalize. Each pass updates the same text span. The plugin never sends a message. Esc cancels when the span is still safe to remove. Edits, focus loss or a session change stop further writing. The last usable draft survives a failed final pass.

Use the arrow to select Alt, F8, F9 or Button only. Hold the pill with the pointer or focus it and hold Space. Enable Voice Input in DSH and choose a provider and language there. For offline use, explicitly select a prepared local SenseVoice model. Cloud providers may process repeated audio and consume quota.

Use the unpacked package folder in a separate profile. Preserve the old folder and disable its registration before switching. To roll back, disable the candidate and restore the original 0.1.0 registration. See [English details](docs/DETAIL.en.md).

## 开发

修改 `client.js` 即可，无需构建。使用 Node.js 24 运行 `npm test`。在保留 v0.1.0 标签的 Git 克隆中运行 `npm run bench`。Windows 实机验证脚本见仓库 qa 目录。测试、报告和本地产物均不随插件分发。

MIT · [LICENSE](LICENSE)
