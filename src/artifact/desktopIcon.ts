import icon from '@/assets/desktop-icon.png?inline';
import { capability } from './platform';

// Gives the app its own icon when the artifact is installed from the Claude desktop app. Does nothing in a browser.
export async function setDesktopIcon(): Promise<void> {
  try {
    const desktop = await capability('desktop');
    await desktop?.app?.dock.setIcon(icon);
  } catch (err: unknown) {
    console.warn('Could not set the desktop icon', err);
  }
}
