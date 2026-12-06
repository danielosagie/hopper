import { guardedAttachment, guardedFill, guardedMutation, mutate, readClickCount, readControl, validateMutation, waitForOptions } from './dispatch.js';
import { clickPoint, cssPaths, inputValue, quietPage } from './program-queries.js';
import { armFile, finishFile, readFiles } from './file-policy.js';

export const gateExpression = `(${(() => ({
  guarded: typeof window.__fcGuard?.commitClicks === 'number',
  title: document.title,
  text: document.body?.innerText.trim().slice(0, 1200) ?? '',
  challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form,iframe[src*="challenges.cloudflare.com"]')),
  password: [...document.querySelectorAll('input[type=password]')].some(el => el.getClientRects().length),
})).toString()})()`;
export const auditExpression = '({...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? null})';
const controls = 'input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]';


export const hasControls = '!!document.querySelector(' + JSON.stringify(controls) + ')';
export function readyExpression(fixture) {
  const ready = "document.readyState === 'complete'" +
    (fixture ? '' : " || (document.readyState === 'interactive' && " + hasControls + ')');
  return "location.href !== 'about:blank' && (" + ready + ') && location.href';
}

export const readExpressions = new Set([
  gateExpression, auditExpression, hasControls, readyExpression(true), readyExpression(false),
  'location.href', 'location.href === "about:blank"',
]);
export const readFunctions = new Set([readClickCount, readControl, waitForOptions, armFile, finishFile, readFiles,
  clickPoint, cssPaths, inputValue, quietPage, validateMutation].map(fn => fn.toString()));
export const writeFunctions = new Set([guardedAttachment, guardedFill, guardedMutation, mutate.toString()]);
