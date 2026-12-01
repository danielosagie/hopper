import { DesktopSession } from './session.mjs';
import { localVision } from '../vision-model.mjs';
import { readVisualRows } from './visual-view.mjs';

export async function openDesktop(backend, options) {
  const mode = options['desktop-mode'] ?? 'tree';
  if (!['tree', 'hybrid', 'screen'].includes(mode)) throw Error('Choose tree, hybrid or screen.');
  const vision = options['desktop-vision'];
  const ground = vision ? localVision(vision) : undefined;
  let source;
  switch (backend) {
    case 'windows': {
      const { WindowsSource } = await import('./windows.mjs');
      source = await WindowsSource.open({ app: options['desktop-app'], mode });
      break;
    }
    case 'linux': {
      const { LinuxSource } = await import('./linux.mjs');
      source = await LinuxSource.open(options['desktop-container']);
      break;
    }
    case 'macos': {
      const { MacSource } = await import('./macos.mjs');
      source = await MacSource.open(options['desktop-app']);
      break;
    }
    default: throw Error('Choose windows, linux or macos as the desktop source.');
  }
  return new DesktopSession(source, { mode, ground, scan: readVisualRows });
}
