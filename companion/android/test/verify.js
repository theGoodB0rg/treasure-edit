// Run: node cdp-eval.js 9333 @verify.js  (after: adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>)
window.__LARGE__='movies/Meeting-l.mp4'; window.__SPACE__='audio/se/Activate%20(1).m4a';
(async () => {
  const r = {};
  r.scene = SceneManager._scene && SceneManager._scene.constructor.name;
  r.gameSystem = typeof $gameSystem;
  r.gameTitle = $dataSystem && $dataSystem.gameTitle;
  r.companionPlaceholder = window.__companionPlaceholder === true;
  r.companionScriptTag = !!document.querySelector('script[src="/__companion__/companion.js"]');
  r.host = { exists: typeof CompanionHost, hostVersion: CompanionHost.hostVersion(), gameVersion: CompanionHost.gamePackageVersion() };
  r.webAudio = { ctx: WebAudio._context && WebAudio._context.state, canPlayM4a: WebAudio.canPlayM4a(), ext: AudioManager.audioFileExt() };
  r.titleVideo = window.vid ? { paused: vid.paused, readyState: vid.readyState, t: +vid.currentTime.toFixed(2), src: vid.currentSrc } : null;
  // decode an m4a through WebAudio directly
  try {
    const buf = await (await fetch('audio/se/Cursor1.m4a')).arrayBuffer();
    const ab = await new AudioContext().decodeAudioData(buf);
    r.decodeM4a = 'ok ' + ab.duration.toFixed(3) + 's';
  } catch (e) { r.decodeM4a = String(e); }
  async function playVideo(src, seek) {
    const v = document.createElement('video'); v.src = src; v.muted = true;
    v.style.cssText = 'position:fixed;left:0;top:0;width:160px;z-index:9999';
    document.body.appendChild(v);
    const res = await v.play().then(() => 'ok', e => String(e));
    await new Promise(ok => setTimeout(ok, 1500));
    const out = { play: res, t: +v.currentTime.toFixed(2), dur: v.duration, rs: v.readyState };
    if (seek) {
      v.currentTime = v.duration * 0.8;
      await new Promise(ok => { v.addEventListener('seeked', ok, { once: true }); setTimeout(ok, 5000); });
      await new Promise(ok => setTimeout(ok, 800));
      out.afterSeek = +v.currentTime.toFixed(2);
      out.err = v.error && v.error.message;
    }
    v.remove();
    return out;
  }
  r.mp4Small = await playVideo('movies/AgVl2-l.mp4', true);
  r.mp4Large = await playVideo(window.__LARGE__, true);
  r.missing404 = (await fetch('data/NoSuchFile.json')).status;
  r.spaceUrl = window.__SPACE__ ? (await fetch(window.__SPACE__)).status : 'n/a';
  return JSON.stringify(r, null, 1);
})()
