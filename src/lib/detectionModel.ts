type ModelSource = { modelAssetPath: string } | { modelAssetBuffer: Uint8Array };

export async function detectionModel(): Promise<ModelSource> {
  return { modelAssetPath: `${import.meta.env.BASE_URL}models/efficientdet_lite0.tflite` };
}
