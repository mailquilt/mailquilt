import { precompressText } from "../public-pages/precompressed.ts";

const SIGNUP_HCAPTCHA_SCRIPT = `{const readTheme=()=>document.documentElement.dataset.mode==="dark"?"dark":"light";const ids=new Map();const clearWidgets=()=>{if(!window.hcaptcha)return;for(const id of ids.values()){try{window.hcaptcha.remove(id)}catch{}}ids.clear()};const renderAll=()=>{if(!window.hcaptcha)return;const theme=readTheme();const els=document.querySelectorAll(".h-captcha[data-sitekey]");for(const el of els){if(ids.has(el))continue;const sitekey=el.getAttribute("data-sitekey");if(!sitekey)continue;try{const id=window.hcaptcha.render(el,{sitekey,theme});if(id!==null&&id!==undefined)ids.set(el,id)}catch{}}};let lastTheme=readTheme();window.__mailquiltHCaptchaOnLoad=()=>{lastTheme=readTheme();renderAll()};if(window.hcaptcha)renderAll();if(typeof MutationObserver!=="undefined"){new MutationObserver(()=>{const next=readTheme();if(next===lastTheme)return;lastTheme=next;clearWidgets();renderAll()}).observe(document.documentElement,{attributeFilter:["data-mode"],attributes:true})}}`;

/**
 * Precompressed immutable static JS asset that explicitly renders `.h-captcha`
 * widgets with `theme: "dark" | "light"` matching `document.documentElement.dataset.mode`.
 */
export const SIGNUP_HCAPTCHA_SCRIPT_ASSET = precompressText(
  SIGNUP_HCAPTCHA_SCRIPT,
  "text/javascript; charset=utf-8"
);

/** Content-hashed immutable path serving `SIGNUP_HCAPTCHA_SCRIPT_ASSET`. */
export const SIGNUP_HCAPTCHA_SCRIPT_PATH: `/public-signup-hcaptcha.${string}.js` = `/public-signup-hcaptcha.${SIGNUP_HCAPTCHA_SCRIPT_ASSET.hash12}.js`;
