import type { BlurRect } from "@/lib/video-face-blur";

async function loadDetector() {
  const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const vision = await FilesetResolver.forVisionTasks("/mediapipe");
  return FaceDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: "/mediapipe/blaze_face_short_range.tflite" },
    runningMode: "IMAGE"
  });
}

let detector: ReturnType<typeof loadDetector> | undefined;

export async function detectPhotoFaces(canvas: HTMLCanvasElement): Promise<BlurRect[]> {
  const NativeDetector = (globalThis as { FaceDetector?: new (options: { maxDetectedFaces: number }) => {
    detect: (source: HTMLCanvasElement) => Promise<{ boundingBox: BlurRect }[]>;
  } }).FaceDetector;
  if (NativeDetector) {
    try {
      return (await new NativeDetector({ maxDetectedFaces: 100 }).detect(canvas)).map(face => face.boundingBox);
    } catch (error) {
      console.warn("Native face detection failed, trying MediaPipe", error);
    }
  }
  const pending = detector ??= loadDetector();
  try {
    const model = await pending;
    return model.detect(canvas).detections.map(({ boundingBox }) => {
      if (!boundingBox) throw new Error("Missing face bounds");
      const { originX: x, originY: y, width, height } = boundingBox;
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
        throw new Error("Invalid face bounds");
      }
      return { x, y, width, height };
    });
  } catch (error) {
    if (detector === pending) detector = undefined;
    throw error;
  }
}
