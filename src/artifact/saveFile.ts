import { capability } from './platform';

const MESSAGES: Record<string, string> = {
  declined: 'The download was cancelled. Press the button to try again.',
  rate_limited: 'Another download is still open. Finish that one first.',
  host_unavailable: 'This app cannot save files. Open the page in a browser on a computer to download the video.',
};

export async function saveFile(blob: Blob, filename: string): Promise<void> {
  const downloads = await capability('downloads');
  if (!downloads) throw new Error('Downloads are not available here. Open the page on claude.ai while signed in.');
  try {
    await downloads.save({ filename, data: blob });
  } catch (err: unknown) {
    const code = (err as { code?: string } | null)?.code ?? '';
    throw new Error(MESSAGES[code] ?? 'The video could not be saved. Please try again.');
  }
}
