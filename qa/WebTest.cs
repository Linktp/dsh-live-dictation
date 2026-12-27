// Local harness for the isolated DSH Web profile. No connection to existing browsers.
using System;
using System.Drawing;
using System.Windows.Forms;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

public sealed class WebTest : Form {
    readonly string area = Environment.GetEnvironmentVariable("TEST_AREA");
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    CoreWebView2Controller controller;
    CoreWebView2 view;
    string stage = "starting";
    string origin;
    protected override bool ShowWithoutActivation { get { return true; } }

    public static void Run(string address) {
        using (var form = new WebTest()) {
            form.ClientSize = new Size(1320, 860);
            form.ShowInTaskbar = false;
            form.Opacity = 0;
            form.FormBorderStyle = FormBorderStyle.None;
            form.Shown += async (sender, e) => await form.Test(address);
            Application.Run(form);
        }
    }
    void Stage(string name) {
        stage = name;
        File.WriteAllText(Path.Combine(area, "stage.txt"), name);
    }
    async Task Test(string address) {
        try {
            var entry = new Uri(address);
            if (entry.Host != "127.0.0.1" || entry.Scheme != "http") throw new InvalidOperationException("Expected loopback");
            origin = entry.GetLeftPart(UriPartial.Authority);
            Stage("new QA WebView2");
            string audio = Environment.GetEnvironmentVariable("TEST_AUDIO");
            string args = "--disable-background-networking --disable-sync --disable-component-update " +
                "--use-fake-device-for-media-stream --use-fake-ui-for-media-stream " +
                "--use-file-for-fake-audio-capture=\"" + audio + "\" " +
                "--host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost\"";
            var options = new CoreWebView2EnvironmentOptions(args);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(area, "isolated-webview"), options);
            controller = await env.CreateCoreWebView2ControllerAsync(Handle);
            controller.Bounds = ClientRectangle;
            controller.IsVisible = true;
            view = controller.CoreWebView2;
            view.Settings.AreDefaultScriptDialogsEnabled = false;
            view.Settings.IsPasswordAutosaveEnabled = false;
            view.Settings.IsGeneralAutofillEnabled = false;
            view.PermissionRequested += (s, e) => { e.State = CoreWebView2PermissionState.Deny; };
            view.NewWindowRequested += (s, e) => { e.Handled = true; };
            view.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            view.WebResourceRequested += (s, e) => {
                var uri = new Uri(e.Request.Uri);
                if (uri.Scheme != "blob" && uri.Scheme != "data" && uri.Scheme != "about" &&
                    uri.GetLeftPart(UriPartial.Authority) != origin &&
                    uri.GetLeftPart(UriPartial.Authority) != origin.Replace("http:", "ws:"))
                    e.Response = env.CreateWebResourceResponse(null, 403, "Offline", "");
            };
            Stage("open DSH Web");
            view.Navigate(address);
            await Task.Delay(4000);
            await view.ExecuteScriptAsync(@"[...document.querySelectorAll('button')].find(x=>/^(?:\u7ee7\u7eed|Continue)$/i.test(x.innerText.trim()))?.click()");
            await Task.Delay(2200);
            await view.ExecuteScriptAsync(@"navigator.mediaDevices.enumerateDevices().then(d => window.audioProbe = d.filter(x=>x.kind==='audioinput').map(x=>({fake:/fake|synthetic/i.test(x.label), labelled:!!x.label})))");
            await Task.Delay(300);
            await Snapshot("initial");
            var diagnostic = await view.ExecuteScriptAsync(@"JSON.stringify({
              audioProbe: window.audioProbe, hidden: document.hidden, visibility: document.visibilityState,
              editor: document.querySelector('[data-composer-card] [contenteditable]')?.contentEditable,
              indicator: document.querySelector('[data-push-to-talk]')?.title,
              buttons: [...document.querySelectorAll('button')].map(x => x.getAttribute('aria-label') || x.title || x.innerText)
                .filter(Boolean).slice(0, 16).map(s => s.slice(0, 40)),
            })");
            File.WriteAllText(Path.Combine(area, "entry.json"), json.Deserialize<string>(diagnostic) ?? "{}");
            await CheckVoice();
            Stage("ready");
        } catch (Exception e) {
            File.WriteAllText(Path.Combine(area, "problem.txt"), stage + ": " + e.GetType().Name + " " +
              (e.Message.Contains("://") ? "navigation" : e.Message));
        }
        if (stage != "ready" && view != null) try { await Snapshot("problem"); } catch { }
        if (controller != null) controller.Close();
        Close();
    }
    async Task Key(string key, string code, int vk, bool down) {
        await view.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", json.Serialize(new {
            type = down ? "rawKeyDown" : "keyUp", key = key, code = code, windowsVirtualKeyCode = vk,
            modifiers = key == "Alt" && down ? 1 : 0
        }));
    }
    async Task Tap(string key, string code, int vk) {
        await Key(key, code, vk, true);
        await Key(key, code, vk, false);
    }
    async Task<string> Read(string script) {
        return json.Deserialize<string>(await view.ExecuteScriptAsync(script)) ?? "";
    }
    async Task Until(string test, int timeout, string label) {
        var started = DateTime.UtcNow;
        while ((DateTime.UtcNow - started).TotalMilliseconds < timeout) {
            if (await view.ExecuteScriptAsync("Boolean(" + test + ")") == "true") return;
            await Task.Delay(60);
        }
        throw new TimeoutException(label + " " + (await Read("document.querySelector('[data-push-to-talk]')?.title")));
    }
    async Task CheckVoice() {
        Stage("checking fake input");
        await Until("window.audioProbe?.length && window.audioProbe.every(x=>x.fake)", 2000, "Fake input missing");
        await Tap("Escape", "Escape", 27);
        await Task.Delay(450);
        await view.ExecuteScriptAsync(@"
          window.editor = document.querySelector('[data-composer-card] [contenteditable=true]');
          window.chip = () => document.querySelector('[data-push-to-talk]');
          window.phase = () => chip()?.dataset.pushToTalk;
          window.tracks = [];
          const openMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = async options => {
            const stream = await openMic(options);
            tracks.push(...stream.getAudioTracks());
            return stream;
          };
          editor.focus();");
        await view.CallDevToolsProtocolMethodAsync("Input.insertText", json.Serialize(new {text = "QA / "}));
        await Task.Delay(200);
        await Snapshot("before");
        var mode = Environment.GetEnvironmentVariable("TEST_LONG");
        if (!String.IsNullOrEmpty(mode)) { await CheckLong(mode); return; }
        Stage("holding Alt");
        await view.ExecuteScriptAsync(@"
          window.samples = [];
          window.start = performance.now();
          window.observeDraft = () => {
            const text = editor.innerText;
            if (samples.at(-1)?.text !== text || samples.at(-1)?.phase !== phase())
              samples.push({ms: Math.round(performance.now()-start), text, phase:phase()});
          };
          window.poll = setInterval(observeDraft,50);
          observeDraft();");
        await Key("Alt", "AltLeft", 18, true);
        await Until("phase()==='recording'", 6000, "No recording");
        await Task.Delay(4400);
        await Snapshot("live");
        await Task.Delay(4200);
        Stage("releasing Alt");
        await view.ExecuteScriptAsync("window.release = performance.now()");
        await Key("Alt", "AltLeft", 18, false);
        await Until("phase()==='idle'", 34000, "No final");
        await view.ExecuteScriptAsync(@"window.latency = Math.round(performance.now()-release);
          clearInterval(poll);observeDraft();");
        await Snapshot("final");
        await Task.Delay(350);
        string details = await Read(@"JSON.stringify({
          samples, latency, final:editor.innerText, feedback:chip().title,
          tracks: tracks.map(t=>({state:t.readyState, fake:/fake/i.test(t.label)}))
        })");
        File.WriteAllText(Path.Combine(area,"voice.json"), details);
        await CheckControls();
    }
    async Task CheckControls() {
        Stage("cancel");
        await view.ExecuteScriptAsync("window.savedDraft = editor.innerText; editor.focus()");
        await Key("Alt", "AltLeft", 18, true);
        await Until("phase()==='recording' && editor.innerText!==savedDraft", 9000, "No cancellable draft");
        await Tap("Escape", "Escape", 27);
        await Key("Alt", "AltLeft", 18, false);
        await Until("phase()==='idle' && editor.innerText===savedDraft", 2000, "Esc did not restore the draft");
        await Snapshot("cancel");
        Stage("focus loss");
        await Key("Alt", "AltLeft", 18, true);
        await Until("phase()==='recording'", 4000, "Cannot restart");
        await view.ExecuteScriptAsync("document.querySelector('button:not([disabled])').focus()");
        await Until("document.activeElement!==editor && phase()==='idle'", 2000, "Capture survived loss of focus");
        await Key("Alt", "AltLeft", 18, false);
        await Task.Delay(450);
        await Until("editor.innerText===savedDraft && tracks.every(t=>t.readyState==='ended')", 1000, "Late write after focus loss");
        Stage("switch shortcut");
        await view.ExecuteScriptAsync(@"
          window.pickKey = v => {
            const s = chip().parentElement.querySelector('select');
            s.value=v; s.dispatchEvent(new Event('change',{bubbles:true})); editor.focus();
          };
          pickKey('F8');");
        await Key("Alt", "AltLeft", 18, true);
        await Task.Delay(260);
        await Key("Alt", "AltLeft", 18, false);
        await Until("phase()==='idle' && tracks.length===3", 1000, "Old key is still active");
        await Key("F8", "F8", 119, true);
        await Until("phase()==='recording'", 4000, "F8 did not start");
        await Task.Delay(2100);
        await Key("F8", "F8", 119, false);
        await Until("phase()==='idle' && editor.innerText!==savedDraft", 12000, "No F8 final");
        Stage("pointer hold and move");
        await view.ExecuteScriptAsync(@"window.afterKey = editor.innerText; pickKey('off');
          window.pointerTrace = [];
          const logPointer = e => pointerTrace.push([e?.type, e?.pointerId, e?.buttons, e?.target?.tagName, phase(),chip()?.title,editor.innerText.length]);
          for (const type of ['pointerdown','gotpointercapture','pointermove','pointerup','pointercancel','lostpointercapture','blur','focusin']) window.addEventListener(type,logPointer,true);
          new MutationObserver(() => logPointer()).observe(chip(),{attributes:true,attributeFilter:['data-push-to-talk','title']});");
        await Task.Delay(200);
        var p = json.Deserialize<double[]>(await view.ExecuteScriptAsync(@"(() => {
          const b=chip().getBoundingClientRect(); return [b.x+b.width/2,b.y+b.height/2];
        })()"));
        await view.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",json.Serialize(new {
          type="mousePressed",x=p[0],y=p[1],button="left",buttons=1,clickCount=1 }));
        await Until("phase()==='recording'", 4000, "Pointer missed button");
        await Task.Delay(2400);
        await view.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",json.Serialize(new {
          type="mouseMoved",x=p[0]-110,y=p[1]-25,button="left",buttons=1 }));
        await view.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",json.Serialize(new {
          type="mouseReleased",x=p[0]-110,y=p[1]-25,button="left",buttons=0,clickCount=1 }));
        await Task.Delay(600);
        File.WriteAllText(Path.Combine(area,"pointer.json"), await Read("JSON.stringify(pointerTrace)"));
        await Until("phase()==='idle' && editor.innerText!==afterKey", 5000, "Pointer release failed");
        await Until("editor.innerText.startsWith(savedDraft) && tracks.length===5 && tracks.every(t=>t.readyState==='ended' && /fake/i.test(t.label))", 1500, "Incorrect cleanup");
        var summary = await Read(@"JSON.stringify({cancelRestored:true,focusReleased:true,f8:true,buttonOnly:true,
          pointerReleasedOutside:true,trackCount:tracks.length,allEnded:tracks.every(t=>t.readyState==='ended'),
          retained:editor.innerText.startsWith(savedDraft), finalChars:editor.innerText.length})");
        File.WriteAllText(Path.Combine(area,"controls.json"),summary);
    }
    async Task CheckLong(string mode) {
        Stage("long hold " + mode);
        await view.ExecuteScriptAsync(@"
          window.longSamples = [];
          window.longStart = performance.now();
          window.lastDraft = '';
          window.longTick = setInterval(() => {
            const draft = editor.innerText;
            if (lastDraft !== draft || longSamples.at(-1)?.phase !== phase()) {
              longSamples.push({ms:Math.round(performance.now()-longStart), phase:phase(), chars:draft.length});
              lastDraft = draft;
            }
            if (tracks.length && tracks.at(-1).readyState === 'ended' && !window.stoppedAt)
              window.stoppedAt = Math.round(performance.now()-longStart);
          }, 50);
          editor.focus();");
        await Key("Alt", "AltLeft", 18, true);
        await Until("phase()==='recording'", 6000, "No recording");
        var started = DateTime.UtcNow;
        var usage = new System.Collections.Generic.List<object>();
        while ((DateTime.UtcNow - started).TotalSeconds < (mode == "auto" ? 65 : 59)) {
            if (await Read("phase()") != "recording") break;
            var heap = await view.CallDevToolsProtocolMethodAsync("Runtime.getHeapUsage", "{}");
            usage.Add(json.DeserializeObject(heap));
            await Task.Delay(500);
        }
        bool released = await Read("phase()") == "recording";
        await Key("Alt", "AltLeft", 18, false);
        Stage("waiting for long final");
        await Until("phase()==='idle'", 35000, "Long final");
        await Task.Delay(150);
        var summary = await Read(@"(() => {
          clearInterval(longTick);
          return JSON.stringify({
            samples:longSamples, stoppedAt:window.stoppedAt, feedback:chip().title,
            finalChars:editor.innerText.length, keptOriginal:editor.innerText.startsWith('QA / '),
            recognized:/test/i.test(editor.innerText), allOff:tracks.every(t=>t.readyState==='ended'),
            allFake:tracks.every(t=>/fake/i.test(t.label))
          });
        })()");
        File.WriteAllText(Path.Combine(area, "long.json"), summary);
        File.WriteAllText(Path.Combine(area, "heap.json"), json.Serialize(new { usage, released }));
        await Snapshot("long");
    }
    async Task Snapshot(string name) {
        using (var file = File.Create(Path.Combine(area, name + ".png")))
            await view.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
    }
}
