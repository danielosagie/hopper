import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { parents } from './observe.mjs';
import { onNode } from './prove.mjs';

import { armFile, finishFile } from '../extension/file-policy.js';
export { installFileProof } from '../extension/file-policy.js';

export async function selectDryFile(node, path) {
  const root = [...parents(node)].find(ancestor => ancestor.tag === 'html');
  const { size } = await stat(path);
  const token = await onNode(node, armFile, [basename(path), size]);
  try {
    await node.session.send('DOM.setFileInputFiles', { backendNodeId: node.backend, files: [path] });
  } catch (error) {
    await onNode(root, finishFile, [token]).catch(() => {});
    throw error;
  }
  return onNode(root, finishFile, [token]);
}
