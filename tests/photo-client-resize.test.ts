import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareHazardPhotos } from "@/lib/photo-client-resize";
import { pixelateRects } from "@/lib/video-face-blur";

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
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage, fillRect: vi.fn() }), toBlob };
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("FaceDetector", class { async detect() { return []; } });
  vi.stubGlobal("document", { createElement: () => canvas });
  return { decode, bitmap, canvas, drawImage, toBlob };
}

afterEach(() => vi.unstubAllGlobals());

describe("browser hazard photo preparation", () => {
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
