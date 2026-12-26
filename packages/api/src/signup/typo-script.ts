import { createHash } from "node:crypto";

import { COMMON_DOMAIN_TYPOS } from "@repo/domain";

import { precompressText } from "../public-pages/precompressed.ts";

const serializedTypos = JSON.stringify(COMMON_DOMAIN_TYPOS);

/**
 * Progressive-enhancement script for public signup forms (`/subscribe/:slug`).
 * Shows a non-destructive inline typo suggestion below the submit button using
 * DOM nodes only (`textContent`, never `innerHTML`), reading localized prompt
 * templates from `#signup-typo-slot`'s `data-*` attributes so one immutable
 * asset serves all 50 recipient locales without network requests or revealing
 * subscription state.
 */
export const SIGNUP_TYPO_SCRIPT = `{const TYPOS=${serializedTypos};const init=()=>{const input=document.getElementById("signup-email");const slot=document.getElementById("signup-typo-slot");const keep=document.getElementById("signup-keep-email");if(!input||!slot||!keep)return;const msgDidYouMean=slot.getAttribute("data-did-you-mean")||"Did you mean {email}?";const msgUseDomain=slot.getAttribute("data-use-domain")||"Use {domain}";const msgKeep=slot.getAttribute("data-keep")||"Keep";const msgUpdatedTo=slot.getAttribute("data-updated-to")||"Updated to {email}.";let dismissed="";const detect=(raw)=>{const v=raw.trim();const at=v.lastIndexOf("@");if(at<=0||at===v.length-1)return null;const local=v.slice(0,at);const dom=v.slice(at+1).toLowerCase().replace(/\\.$/,"");const target=Object.prototype.hasOwnProperty.call(TYPOS,dom)?TYPOS[dom]:null;return target?{original:local+"@"+dom,suggested:local+"@"+target,domain:target}:null};const clearSlot=()=>{slot.replaceChildren()};const bindButtons=(box,suggestion)=>{const useBtn=box.querySelector("[data-typo-use]");const keepBtn=box.querySelector("[data-typo-keep]");if(useBtn){useBtn.addEventListener("click",(e)=>{e.preventDefault();input.value=suggestion.suggested;keep.value="";dismissed="";clearSlot();const p=document.createElement("p");p.className="mq-signup-typo-applied";p.textContent=msgUpdatedTo.replace("{email}",()=>suggestion.suggested);slot.appendChild(p);input.focus()})}if(keepBtn){keepBtn.addEventListener("click",(e)=>{e.preventDefault();dismissed=suggestion.original.toLowerCase();keep.value=input.value.trim();clearSlot();input.focus()})}};const renderSuggestion=(suggestion)=>{clearSlot();const box=document.createElement("div");box.className="mq-signup-typo";box.setAttribute("role","status");const text=document.createElement("span");text.className="mq-signup-typo-text";const parts=msgDidYouMean.split("{email}");if(parts.length>=2){text.append(parts[0]);const strong=document.createElement("strong");strong.dir="ltr";strong.textContent=suggestion.suggested;text.append(strong,parts.slice(1).join("{email}"))}else{text.textContent=msgDidYouMean+" "+suggestion.suggested}const actions=document.createElement("div");actions.className="mq-signup-typo-actions";const useBtn=document.createElement("button");useBtn.type="button";useBtn.className="mq-signup-typo-btn mq-signup-typo-use";useBtn.setAttribute("data-typo-use","1");useBtn.textContent=msgUseDomain.replace("{domain}",()=>suggestion.domain);const keepBtn=document.createElement("button");keepBtn.type="button";keepBtn.className="mq-signup-typo-btn mq-signup-typo-keep";keepBtn.setAttribute("data-typo-keep","1");keepBtn.textContent=msgKeep;actions.append(useBtn,keepBtn);box.append(text,actions);bindButtons(box,suggestion);slot.appendChild(box)};const existing=slot.querySelector(".mq-signup-typo");if(existing){const sug=existing.getAttribute("data-suggested");const dom=existing.getAttribute("data-domain");if(sug&&dom){bindButtons(existing,{original:input.value.trim(),suggested:sug,domain:dom})}}const check=()=>{const current=input.value.trim();const suggestion=detect(current);if(!suggestion||dismissed===suggestion.original.toLowerCase()){if(slot.querySelector(".mq-signup-typo"))clearSlot();return}renderSuggestion(suggestion)};input.addEventListener("blur",check);input.addEventListener("input",()=>{if(slot.querySelector(".mq-signup-typo-applied"))clearSlot();const current=input.value.trim();const suggestion=detect(current);if(!suggestion){if(slot.querySelector(".mq-signup-typo"))clearSlot();keep.value=""}else if(slot.querySelector(".mq-signup-typo")){if(dismissed!==suggestion.original.toLowerCase())renderSuggestion(suggestion)}})};if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",init)}else{init()}}`;

/** `SIGNUP_TYPO_SCRIPT`'s SHA-256 hash. */
export const SIGNUP_TYPO_SCRIPT_HASH = `sha256-${createHash("sha256").update(SIGNUP_TYPO_SCRIPT).digest("base64")}`;

/** Precompressed immutable static JS asset for `SIGNUP_TYPO_SCRIPT`. */
export const SIGNUP_TYPO_SCRIPT_ASSET = precompressText(
  SIGNUP_TYPO_SCRIPT,
  "text/javascript; charset=utf-8"
);

/** Content-hashed immutable path serving `SIGNUP_TYPO_SCRIPT_ASSET`. */
export const SIGNUP_TYPO_SCRIPT_PATH: `/public-signup-typo.${string}.js` = `/public-signup-typo.${SIGNUP_TYPO_SCRIPT_ASSET.hash12}.js`;
