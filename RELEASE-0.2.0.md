## 0.2.0 · 会话输入框实时听写

在 DeepSeek Harness 的可编辑会话中按住 **Alt** 说话。文字直接写入光标处，随整段识别持续修正。松手后关闭麦克风并定稿，**不会自动发送**。

### 本次更新

- 新增 F8、F9 和仅按钮模式。可在听写按钮右侧切换，录音时显示秒数和输入电平。
- 按下时记住插入点，保留已有选区的文字。Esc 撤回本轮仍可安全定位的片段。手动编辑、失焦、切换会话或设备中断时停止继续改写。
- 处理迟到的识别结果和定稿超时。最终识别没有结果时，保留最近一次成功的草稿。
- 复用 PCM16 缓冲，慢请求不排队。最长 60 秒，服从宿主更低的音频时长与大小上限。

### 安装和隐私

在 DSH 插件管理器中选择 `dsh-live-dictation`，核对目标版本为 **0.2.0**。如应用商店尚未同步，可使用此版本源码压缩包解压后的项目目录进行本地安装。旧目录请保留，切换前停用同名旧插件。回退时恢复原 0.1.0 的注册。

插件复用 DSH 的语音服务和识别语言。想让音频留在本机，请明确选择已就绪的本地 SenseVoice。若选择云端服务，重复整段识别可能消耗额度。

### 验证与边界

59 项自动化测试通过。使用 DSH 0.3.0-rc.5 隔离 Web 环境、WebView2 虚拟麦克风、英文合成语音和真实本地 SenseVoice，验证了输入框连续改写、定稿、Esc、焦点切换、F8、鼠标按住移出和 60 秒自动收尾。**物理麦克风、中文输入法与原生桌面外壳快捷键尚未真人验证。** 其他 DSH 版本和云端模型也未实测。

本地验收的 npm 安装包 `dsh-live-dictation-0.2.0.tgz` 的 SHA-256 为 `8797d79ecd20d6da40cb809a0ceca98dc06dec25defac9e8788567c23e0e5bf2`。该校验值仅用于 npm 安装包，GitHub 自动生成的源码压缩包使用不同格式。

### English

Hold Alt to dictate directly into the DSH composer. Release to finalize without sending. Use the dropdown for F8, F9 or pointer-only operation. Esc cancels the current guarded span. Editing, focus loss and session changes stop further writes. The plugin uses your configured DSH provider. Choose local SenseVoice for offline processing.

Tested with DSH 0.3.0-rc.5 Web, synthetic English speech, a virtual microphone and the local model. Physical microphones, Chinese IMEs and native desktop shortcuts still need hands-on testing.
