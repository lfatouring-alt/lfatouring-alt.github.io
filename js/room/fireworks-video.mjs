/* 窗外遠山腳煙火・實拍版（2026/12/30，備案）
 * 影片 assets/room/outside/fireworks-show.mp4 是「瓷光_煙火試看_山腳_v2」的煙火層（純黑底、只有煙火），
 * 跟 v2 同一個 1280×720 畫面座標：v2 是 pano-night.jpg 從 (0,288) 裁 1792×1008 縮成 1280×720。
 * 這裡把它貼回全景球的同一塊位置，用濾色（screen）疊在全景上，所以任何角度看都在無限遠、跟著山。
 * 只有晚上（夜權重 uW.z，日光第 4～5 段）看得到；手動打開才會放，打開後無限循環，關掉就停並隱藏。
 * 第一次打開才載影片（不預載）；render=0（腦頁面）完全不建立。
 */
import * as THREE from '../../vendor/three/three.module.js';

const QS = new URLSearchParams(location.search);
const NO_RENDER = QS.get('render') === '0';

export const FW_GLSL_UNIFORMS = [
  'uniform sampler2D tFw;',
  'uniform float uFwOn;',
  'uniform vec4  uFwRect;',
  ''].join('\n');

export const FW_GLSL_APPLY = [
  '  // ---- 遠山腳煙火（實拍版）：只在晚上，濾色疊上 ----',
  '  if(uFwOn > 0.0 && uW.z > 0.001){',
  '    vec2 fuv = (uv - uFwRect.xy) / (uFwRect.zw - uFwRect.xy);',
  '    if(fuv.x >= 0.0 && fuv.x <= 1.0 && fuv.y >= 0.0 && fuv.y <= 1.0){',
  '      vec3 fw = texture2D(tFw, fuv).rgb;',
  '      fw *= uFwOn * uW.z;',
  '      col = 1.0 - (1.0 - col) * (1.0 - fw);',
  '    }',
  '  }',
  ''].join('\n');

// 全景 4096×2304；v2 裁切 (0,288) 1792×1008
const PANO_W = 4096, PANO_H = 2304, CROP_X = 0, CROP_Y = 288, CROP_W = 1792, CROP_H = 1008;

export function createFireworksVideo({ uniforms, basePath = 'assets/room/outside/', videoName = 'fireworks-show.mp4' }){
  const x0 = CROP_X / PANO_W, x1 = (CROP_X + CROP_W) / PANO_W;
  const y1 = 1 - CROP_Y / PANO_H, y0 = 1 - (CROP_Y + CROP_H) / PANO_H;   // uv.y 從底邊算
  uniforms.tFw = { value: null };
  uniforms.uFwOn = { value: 0 };
  uniforms.uFwRect = { value: new THREE.Vector4(x0, y0, x1, y1) };

  let video = null, tex = null, on = false, manual = false, raf = 0;

  function ensureVideo(){
    if (video || NO_RENDER) return video;
    video = document.createElement('video');
    video.muted = true; video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', ''); video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', '');
    video.loop = true;               // 無限循環，播完直接接回開頭
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.disablePictureInPicture = true;
    video.src = basePath + videoName;
    video.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(video);
    tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.NoColorSpace;     // 跟全景一樣直接用編碼過的值
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    uniforms.tFw.value = tex;
    return video;
  }

  function keepDrawing(){
    if (!on) { raf = 0; return; }
    if (!manual) window.__requestRender && window.__requestRender(2);
    raf = requestAnimationFrame(keepDrawing);
  }

  const api = {
    /* 打開：無限循環播放，直到關掉 */
    play(){
      if (NO_RENDER) return { ok: false, reason: 'render0' };
      const v = ensureVideo();
      on = true; manual = false;
      const start = () => { if (!on) return; const p = v.play(); if (p && p.catch) p.catch(() => {}); uniforms.uFwOn.value = 1; window.__requestRender && window.__requestRender(3); };
      if (v.readyState >= 2) start(); else { v.addEventListener('loadeddata', start, { once: true }); v.load(); }
      if (!raf) raf = requestAnimationFrame(keepDrawing);
      window.__requestRender && window.__requestRender(4);
      return { ok: true, on };
    },
    /* 關掉：停止並隱藏 */
    stop(){
      on = false; manual = false;
      uniforms.uFwOn.value = 0;
      if (video) video.pause();
      if (raf) cancelAnimationFrame(raf); raf = 0;
      window.__requestRender && window.__requestRender(4);
      return { ok: true, on };
    },
    /* 測試用：停在第 t 秒的畫面（顯示出來，但不播） */
    seek(t){
      if (NO_RENDER) return Promise.resolve({ ok: false, reason: 'render0' });
      const v = ensureVideo();
      on = true; manual = true;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      return new Promise(res => {
        const go = () => {
          v.pause();
          const done = () => { v.removeEventListener('seeked', done); uniforms.uFwOn.value = 1; window.__requestRender && window.__requestRender(3); res({ ok: true, t: v.currentTime }); };
          v.addEventListener('seeked', done);
          const d = v.duration || 10;
          v.currentTime = Math.min(Math.max(0, Number(t) || 0), Math.max(0, d - 0.001));
        };
        if (v.readyState >= 1) go(); else { v.addEventListener('loadedmetadata', go, { once: true }); v.load(); }
      });
    },
    setOn(x){ return x ? api.play() : api.stop(); },
    on: () => on,
    state: () => ({ on, manual, loaded: !!video, t: video ? video.currentTime : 0, paused: video ? video.paused : true, night: uniforms.uW.value.z }),
    appTexture: () => { drawApp(); return appTex; },
    text: () => '窗外煙火' + (on ? '開' : '關'),
  };

  /* ---- 手機 App 畫面（跟燈條 App 同一種樣式） ---- */
  const cv = document.createElement('canvas'); cv.width = 360; cv.height = 772;
  const appTex = new THREE.CanvasTexture(cv); appTex.colorSpace = THREE.SRGBColorSpace; appTex.anisotropy = 4;
  function rr(g, x, y, w, h, r){ g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function drawApp(){
    const g = cv.getContext('2d'), Wc = cv.width, H = cv.height, F = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
    g.fillStyle = '#0d1015'; g.fillRect(0, 0, Wc, H);
    g.fillStyle = '#c9ced6'; g.font = '600 20px ' + F; g.textBaseline = 'middle';
    const hm = new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });
    g.fillText(hm, 26, 30);
    g.fillStyle = '#ffffff'; g.font = '700 34px ' + F; g.fillText('煙火', 26, 92);
    g.fillStyle = '#7d8592'; g.font = '400 18px ' + F; g.fillText('窗外・遠山腳', 26, 128);
    rr(g, Wc - 104, 72, 78, 42, 21); g.fillStyle = on ? '#34c759' : '#3a3f48'; g.fill();
    g.beginPath(); g.arc(on ? Wc - 47 : Wc - 83, 93, 17, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
    rr(g, 26, 158, Wc - 52, 300, 22); g.fillStyle = on ? '#0a1230' : '#151a22'; g.fill();
    if (on) {
      const bursts = [[110, 250, 46, '#ff5fa2'], [190, 220, 58, '#ffd36b'], [262, 270, 42, '#5fd0ff'], [150, 330, 34, '#9bff7a'], [235, 350, 30, '#c08bff']];
      for (const [bx, by, br, c] of bursts) {
        g.strokeStyle = c; g.lineWidth = 2.5; g.shadowColor = c; g.shadowBlur = 12;
        for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; g.beginPath(); g.moveTo(bx + Math.cos(a) * br * 0.25, by + Math.sin(a) * br * 0.25); g.lineTo(bx + Math.cos(a) * br, by + Math.sin(a) * br); g.stroke(); }
      }
      g.shadowBlur = 0;
    }
    g.fillStyle = on ? '#ffffff' : '#7d8592'; g.font = '600 22px ' + F; g.textAlign = 'center';
    g.fillText(on ? '已開啟' : '已關閉', Wc / 2, 420); g.textAlign = 'left';
    g.fillStyle = '#9aa1ac'; g.font = '400 16px ' + F;
    g.fillText('煙火只在晚上看得到', 26, 500);
    appTex.needsUpdate = true;
  }

  return api;
}
