import { fileURLToPath } from 'node:url';
import { DesktopSource, JsonPeer } from './source.mjs';

const roles = {
  AXWindow: 'window', AXSheet: 'dialog', AXGroup: 'group', AXScrollArea: 'scrollpane',
  AXToolbar: 'toolbar', AXButton: 'button', AXPopUpButton: 'combobox', AXMenuButton: 'menu',
  AXMenuItem: 'menuitem', AXTextField: 'edit', AXTextArea: 'textarea', AXStaticText: 'text',
  AXHeading: 'heading', AXCheckBox: 'checkbox', AXRadioButton: 'radio', AXSlider: 'slider',
  AXScrollBar: 'scrollbar', AXImage: 'image', AXSplitter: 'separator', AXList: 'list',
  AXRow: 'row', AXWebArea: 'document', AXUnknown: 'custom', AXProgressIndicator: 'status',
};

function axNode(node) {
  const role = roles[node.role] ?? node.role?.replace(/^AX/, '').toLowerCase() ?? 'custom';
  const password = node.subrole === 'AXSecureTextField';
  const names = node.actions ?? [];
  const actions = [];
  if (names.includes('AXPress') || names.includes('AXConfirm')) actions.push('click');
  if (node.settableValue && ['edit', 'textarea'].includes(role)) actions.push('fill');
  if (node.settableValue && ['slider', 'scrollbar'].includes(role)) actions.push('set');
  if (role === 'checkbox' && (names.includes('AXPress') || node.settableValue)) actions.push('check');
  if (node.settableSelected) actions.push('choose');
  if (node.settableExpanded) actions.push(node.expanded ? 'collapse' : 'expand');
  if (names.includes('AXScrollDown') || names.includes('AXScrollUp')) actions.push('scroll');
  if (role === 'button' && actions.length === 0 && node.bounds) actions.push('click');
  const states = [
    node.focused && 'focused', node.selected && 'selected',
    node.settableExpanded && (node.expanded ? 'expanded' : 'collapsed'),
    role === 'checkbox' && node.value === 1 && 'checked',
  ].filter(Boolean);
  return {
    token: node.token, automationId: node.identifier, role,
    name: node.title || node.label || node.description || '', bounds: node.bounds, states,
    hidden: node.hidden, offscreen: node.offscreen, disabled: node.enabled === false, password,
    value: password ? undefined : node.value, actions, children: (node.children ?? []).map(axNode),
  };
}

export class MacSource extends DesktopSource {
  static async open(app = 'textedit') {
    if (process.platform !== 'darwin') throw Error('The AX helper runs on macOS.');
    if (!['textedit', 'calculator'].includes(app)) throw Error('Choose TextEdit or Calculator.');
    const script = fileURLToPath(new URL('./macos/Helper.swift', import.meta.url));
    return new MacSource(new JsonPeer('/usr/bin/swift', [script, app]));
  }

  async observe() {
    const raw = await super.observe();
    return { ...raw, source: 'ax', tree: raw.tree.map(axNode) };
  }
}
