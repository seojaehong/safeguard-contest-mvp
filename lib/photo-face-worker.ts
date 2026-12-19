import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import type { BlurRect } from "@/lib/video-face-blur";

export type FaceReply = { id: number; rects: BlurRect[] } | { id: number; error: string };

async function initialize() {
  const vision = await FilesetResolver.forVisionTasks("/mediapipe");
  const model = await FaceDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: "/mediapipe/blaze_face_short_range.tflite" },
    runningMode: "IMAGE"
  });
  self.onmessage = ({ data: { id, image } }: MessageEvent<{ id: number; image: ImageData }>) => {
    try {
      const rects = model.detect(image).detections.map(({ boundingBox }) => {
        if (!boundingBox) throw new Error("Missing face bounds");
        const { originX: x, originY: y, width, height } = boundingBox;
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
          throw new Error("Invalid face bounds");
        }
        return { x, y, width, height };
      });
      self.postMessage({ id, rects } satisfies FaceReply);
    } catch (error) {
      self.postMessage({ id, error: String(error) } satisfies FaceReply);
    }
  };
  self.postMessage({ id: 0, rects: [] } satisfies FaceReply);
}

void initialize().catch(error => self.postMessage({ id: 0, error: String(error) } satisfies FaceReply));
