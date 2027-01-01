import { afterEach, describe, expect, it, vi } from "vitest";
import { photoPrivacyNotice, prepareHazardPhotos } from "@/lib/photo-client-resize";
import { buildHazardPhotoCandidateKey } from "@/lib/operation-improvements";
import { pixelateRects } from "@/lib/video-face-blur";

const detect = vi.fn().mockResolvedValue([]);
const initialize = vi.fn().mockResolvedValue([]);
class TestWorker extends EventTarget {
  constructor() {
    super();
    void this.reply(0, initialize());
  }
  postMessage({ id }: { id: number }) { void this.reply(id, detect()); }
  terminate = vi.fn();
  async reply(id: number, result: Promise<unknown>) {
    const rects = await result;
    this.dispatchEvent(new MessageEvent("message", { data: { id, rects } }));
  }
}

async function prepare(original: File) {
  const photos = await prepareHazardPhotos([original], new AbortController().signal);
  if (!photos) throw new Error("Unexpected cancellation");
  return photos[0].file;
}

function browser(width: number, height: number) {
  const bitmap = { width, height, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  const drawImage = vi.fn();
  const toBlob = vi.fn((done: BlobCallback, type: string) => done(new Blob(["encoded"], { type })));
  const canvas = { width: 0, height: 0, getContext: () => ({
    drawImage, fillRect: vi.fn(), putImageData: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) })
  }), toBlob };
  vi.stubGlobal("Worker", TestWorker);
  vi.stubGlobal("window", { confirm: vi.fn(() => false) });
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("FaceDetector", class { async detect() { return []; } });
  vi.stubGlobal("document", { createElement: () => canvas });
  return { decode, bitmap, canvas, drawImage, toBlob };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("browser hazard photo preparation", () => {
  it("rechecks a native miss and skips consent only after successful detection", async () => {
    browser(32, 32);
    detect.mockResolvedValueOnce([{ x: 4, y: 4, width: 10, height: 10 }]);
    const file = new File(["pixels"], "scene.png");
    const photos = await prepareHazardPhotos([file, file]);
    expect(photos).toMatchObject([{ faceCount: 1, faceStatus: "blurred" }, { faceCount: 0, faceStatus: "none_found" }]);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(photoPrivacyNotice).toContain("놓칠 수 있으니 사람과 이름표는 되도록 나오지 않게 찍어 주세요.");
  });

  it.each(["native", "initialization", "inference"])("asks on stalled %s and retries cleanly", async stage => {
    vi.useFakeTimers();
    vi.resetModules();
    const { prepareHazardPhotos: prepareBatch } = await import("@/lib/photo-client-resize");
    browser(32, 32);
    const pending = new Promise<never>(() => {});
    if (stage === "native") vi.stubGlobal("FaceDetector", class { detect() { return pending; } });
    if (stage === "initialization") initialize.mockReturnValueOnce(pending);
    if (stage === "inference") detect.mockReturnValueOnce(pending);
    const file = new File(["pixels"], "site.png");
    const result = prepareBatch([file]);
    await vi.advanceTimersByTimeAsync(stage === "initialization" ? 15000 : 8000);
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(await result).toBeNull();
    vi.stubGlobal("FaceDetector", undefined);
    expect(await prepareBatch([file])).toMatchObject([{ faceStatus: "none_found" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("blurs what it found and still asks when the tiles do not finish", async () => {
    vi.resetModules();
    const { prepareHazardPhotos: prepareBatch } = await import("@/lib/photo-client-resize");
    browser(1000, 800);
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    detect.mockResolvedValueOnce([{ x: 4, y: 4, width: 10, height: 10 }]);
    detect.mockRejectedValueOnce(new Error("tile failed"));
    vi.useFakeTimers();
    const result = prepareBatch([new File(["pixels"], "site.png")]);
    await vi.advanceTimersByTimeAsync(20000);
    expect(await result).toMatchObject([{ faceCount: 1, faceStatus: "unavailable" }]);
    expect(window.confirm).toHaveBeenCalledOnce();
  });

  it("adds small faces that the browser's own detector missed", async () => {
    browser(32, 32);
    vi.stubGlobal("FaceDetector", class { async detect() { return [{ boundingBox: { x: 2, y: 2, width: 8, height: 8 } }]; } });
    detect.mockResolvedValueOnce([{ x: 20, y: 20, width: 6, height: 6 }]);
    expect(await prepareHazardPhotos([new File(["pixels"], "site.png")])).toMatchObject([{ faceCount: 2, faceStatus: "blurred" }]);
  });

  it("keeps equal hazard text independently selectable across JPEG name collisions", async () => {
    browser(32, 32);
    const photos = await prepareHazardPhotos([new File(["a"], "site.png"), new File(["b"], "site.jpg")]);
    if (!photos) throw new Error("Unexpected cancellation");
    const later = await prepareHazardPhotos([new File(["c"], "SITE.jpeg")], undefined, photos.map(p => p.name));
    if (!later) throw new Error("Unexpected cancellation");
    const keys = [...photos, ...later].map(({ name, file }) => {
      expect(name).toBe(file.name);
      return buildHazardPhotoCandidateKey({ label: "추락", detail: "난간 없음", sourcePhotoNames: [name] });
    });
    expect(keys.filter(key => key === keys[0])).toHaveLength(1);
    expect(new Set(keys).size).toBe(3);
  });

  it.each([[4032, 3024, 1600, 1200], [3024, 4032, 1200, 1600]])(
    "resizes oriented %i x %i pixels into a %i x %i JPEG", async (w, h, outW, outH) => {
      const { decode, bitmap, canvas, drawImage, toBlob } = browser(w, h);
      const original = new File(["pixels"], "현장.png", { type: "image/png", lastModified: 1000 });
      const output = await prepare(original);
      expect(decode).toHaveBeenCalledWith(original, { imageOrientation: "from-image" });
      expect([canvas.width, canvas.height]).toEqual([outW, outH]);
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, outW, outH);
      expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.85);
      expect([output.name, output.type]).toEqual(["현장.jpg", "image/jpeg"]);
      expect(await output.text()).toBe("encoded");
      expect(bitmap.close).toHaveBeenCalledOnce();
    });

  it.each([640, 1600])("redraws even a %i-pixel photo", async (width) => {
    const { toBlob, bitmap } = browser(width, 480);
    const original = new File(["small"], "small.jpg", { type: "image/jpeg" });
    const copy = await prepare(original);
    expect(copy).not.toBe(original);
    expect(await copy.text()).toBe("encoded");
    expect(toBlob).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("counts only applied mosaics and clips faces at opposite corners", () => {
    const data = Uint8ClampedArray.from({ length: 40 * 40 * 4 }, (_, i) => Math.floor(i / 4) % 40);
    const before = data.slice();
    expect(pixelateRects(data, 40, 40, [
      { x: -2, y: -2, width: 8, height: 8 },
      { x: 36, y: 36, width: 10, height: 10 },
      { x: 40, y: 8, width: 4, height: 4 },
      { x: 70, y: 60, width: 4, height: 4 }
    ])).toBe(2);
    expect(data[0]).not.toBe(before[0]);
    expect(data.at(-4)).not.toBe(before.at(-4));
    expect(data[820 * 4]).toBe(before[820 * 4]);
  });

  it("never returns original bytes on decode or encode failure", async () => {
    const { decode, toBlob, bitmap } = browser(4000, 3000);
    const heic = new File(["heic"], "site.heic", { type: "image/heic" });
    decode.mockRejectedValueOnce(new Error("unsupported"));
    await expect(prepare(heic)).rejects.toThrow("unsupported");
    const photo = new File(["pixels"], "site.jpg", { type: "image/jpeg" });
    toBlob.mockImplementationOnce(done => done(null));
    await expect(prepare(photo)).rejects.toThrow("JPEG encoding unavailable");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
