// An artifact cannot serve .tflite files, so the build writes the model out as base64 text.
export async function detectionModel(): Promise<{ modelAssetBuffer: Uint8Array }> {
  const response = await fetch(`${import.meta.env.BASE_URL}models/efficientdet_lite0.txt`);
  if (!response.ok) throw new Error('Player tracking could not be loaded. Reload the page and try again.');
  const binary = atob(await response.text());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { modelAssetBuffer: bytes };
}
