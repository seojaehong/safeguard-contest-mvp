import type { BlurRect } from "@/lib/video-face-blur";
import { faceTiles, mergeFaces } from "./photo-face-tiles";
import type { FaceReply } from "./photo-face-worker";

const INIT_MS = 15_000;
const DETECT_MS = 8_000;
/** 조각을 모두 보는 데 쓰는 시간. 넘기면 그때까지 찾은 얼굴만 돌려주고 다 보지 못했다고 알린다 */
const TILES_MS = 20_000;

async function withTimeout<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException("Face detection timed out", "TimeoutError")), ms);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// MediaPipe inference is synchronous. Run it off the UI thread so even a stuck WASM call can be stopped.
let detector: { worker: Worker; ready: Promise<BlurRect[]> } | undefined;
let sequence = 0;

function request(worker: Worker, ms: number, image?: ImageData) {
  const id = image ? ++sequence : 0;
  const listeners = new AbortController();
  const result = new Promise<BlurRect[]>((resolve, reject) => {
    worker.addEventListener("message", ({ data }: MessageEvent<FaceReply>) => {
      if (data.id !== id) return;
      if ("error" in data) reject(new Error(data.error));
      else resolve(data.rects);
    }, { signal: listeners.signal });
    worker.addEventListener("error", event => reject(new Error(event.message)), { signal: listeners.signal });
    if (image) worker.postMessage({ id, image }, [image.data.buffer]);
  });
  return withTimeout(result, ms).finally(() => listeners.abort());
}

function startDetector() {
  const worker = new Worker(new URL("./photo-face-worker.ts", import.meta.url));
  return { worker, ready: request(worker, INIT_MS) };
}

/** complete 가 false 면 사진을 다 보지 못한 것이다. 찾은 얼굴은 흐리되 보내기 전에 따로 물어야 한다 */
export async function detectPhotoFaces(canvas: HTMLCanvasElement): Promise<{ rects: BlurRect[]; complete: boolean }> {
  const faces: BlurRect[] = [];
  const NativeDetector = (globalThis as { FaceDetector?: new (options: { maxDetectedFaces: number }) => {
    detect: (source: HTMLCanvasElement) => Promise<{ boundingBox: BlurRect }[]>;
  } }).FaceDetector;
  const start = performance.now();
  if (NativeDetector) {
    try {
      const found = await withTimeout(new NativeDetector({ maxDetectedFaces: 100 }).detect(canvas), DETECT_MS);
      if (found.length) return { rects: found.map(face => face.boundingBox), complete: true };
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") throw error;
      console.warn("Native face detection failed, trying MediaPipe", error);
    }
  }
  const remaining = DETECT_MS - (performance.now() - start);
  const pending = detector ??= startDetector();
  try {
    await pending.ready;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context unavailable");
    faces.push(...await request(pending.worker, remaining, context.getImageData(0, 0, canvas.width, canvas.height)));
    const deadline = performance.now() + TILES_MS;
    for (const tile of faceTiles(canvas.width, canvas.height)) {
      const found = await request(pending.worker, Math.max(0, deadline - performance.now()), context.getImageData(tile.x, tile.y, tile.width, tile.height));
      faces.push(...found.map(face => ({ ...face, x: face.x + tile.x, y: face.y + tile.y })));
    }
    return { rects: mergeFaces(faces), complete: true };
  } catch (error) {
    if (detector === pending) {
      pending.worker.terminate();
      detector = undefined;
    }
    if (faces.length === 0) throw error;
    console.warn("Face detection stopped early, blurring what was found", error);
    return { rects: mergeFaces(faces), complete: false };
  }
}
