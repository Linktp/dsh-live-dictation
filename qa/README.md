# 本地验收

使用 Node.js 24，测试代码不进入安装包。

- `npm test` 通过 Node 测试运行器执行真实 client.js。test/harness.mjs 提供模拟 React、时间、麦克风、speech 与输入 API。
- `npm run bench` 需要 Git 及 v0.1.0 标签，用三轮 60 秒虚拟录音比较客户端数组分配与处理时间。
- `node qa/pack.mjs` 调用 Node.js 旁的 npm CLI 离线打包，在 artifacts 下生成 tgz、清单和 SHA-256。仅包含已列出的文件。
- `node qa/windows.mjs` 在新的临时 DSH_HOME 中做离线安装、版本、客户端字节和已启用 bundle 检查，不启动桌面。
- `node qa/run.mjs artifacts/dsh-live-dictation-0.2.0/dsh-live-dictation-0.2.0.tgz` 安装指定包并运行隔离 Web 短句与控制测试。不传路径时重新打测试包。
- PowerShell 先执行 `$env:DSH_TEST_LONG='auto'` 再运行上一命令，实测 60 秒自动停止。设为 `release` 则在约 59 秒松手。恢复短句测试可用 `$env:DSH_TEST_LONG=''`。

## Windows 集成测试依赖

本机安装的 DSH Desktop 0.3.0-rc.5、系统 WebView2 Runtime、WebView2 .NET Framework SDK、Windows PowerShell 5.1、PowerShell 7、System.Speech 英文语音、Node.js + npm 及 Windows tar。仅 QA 驱动引用本机 Microsoft.Web.WebView2.Core.dll 和 x64 WebView2Loader.dll，没有把任何运行库或模型放入插件。其他电脑可指定环境变量。

|变量|位置|
|---|---|
|DSH_TEST_INSTALL|含 DeepSeek Harness.exe 的目录，默认使用 ProgramFiles 下的 DeepSeek Harness 目录|
|DSH_TEST_MODELS|已安装本地模型的 models 目录，默认用户目录下 .dsh/speech-to-text/sensevoice/models。需 sensevoice-onnx/model.int8.onnx、tokens.txt 和 silero/silero_vad.onnx|
|DSH_TEST_WEBVIEW_SDK|包含 Microsoft.Web.WebView2.Core.dll 与 runtimes/win-x64/native/WebView2Loader.dll 的受信任本地 SDK 目录。请将此变量指向本机受信任的 Microsoft WebView2 .NET SDK|

每次运行使用 artifacts/check-* 新目录、空白合成会话和独立浏览器数据目录。测试 profile 关闭云端语音，保留默认认证，自动把孤立实例的启动入口交给测试窗，不写出入口 URL。只允许本机回环页面，虚拟输入标志未通过会中止。入口依赖 0.3.0-rc.5 打包结构、中文或英文欢迎页和现有 DOM。首次启动、CPU 负载和语音合成器发音会造成时间与转写差异。不要分发临时 profile 或整个 artifacts 目录。只保留指定版本的候选包、截图与报告。
