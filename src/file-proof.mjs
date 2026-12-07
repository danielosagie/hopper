import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { parents } from './observe.mjs';
import { onNode } from './prove.mjs';

import { guardedAttachment } from '../extension/dispatch.js';
import { armFile, finishFile } from '../extension/file-policy.js';
export { installFileProof } from '../extension/file-policy.js';

export async function selectDryFile(node, path) {
  const { size } = await stat(path);
  const { selectionObserved, ...proof } = await proveFileSelection(node, basename(path), size, () =>
    node.session.send('DOM.setFileInputFiles', { backendNodeId: node.backend, files: [path] }));
  return proof;
}

export function selectAttachedFile(node, name, bytes) {
  return proveFileSelection(node, name, bytes.length, () =>
    onNode(node, guardedAttachment, [name, bytes.toString('base64')], { isolated: true }));
}

async function proveFileSelection(node, name, size, select) {
  const root = [...parents(node)].find(ancestor => ancestor.tag === 'html');
  const token = await onNode(node, armFile, [name, size]);
  try {
    await select();
  } catch (error) {
    await onNode(root, finishFile, [token]).catch(() => {});
    throw error;
  }
  return onNode(root, finishFile, [token]);
}
