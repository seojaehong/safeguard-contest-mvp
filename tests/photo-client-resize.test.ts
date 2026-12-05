import { afterEach, describe, expect, it, vi } from "vitest";
import { resizeHazardPhoto } from "@/lib/photo-client-resize";

function browser(width: number, height: number) {
  const bitmap = { width, height, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  const drawImage = vi.fn();
  const toBlob = vi.fn((done: BlobCallback, type: string) => done(new Blob(["encoded"], { type })));
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage, fillRect: vi.fn() }), toBlob };
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("document", { createElement: () => canvas });
  return { decode, bitmap, canvas, drawImage, toBlob };
}

afterEach(() => vi.unstubAllGlobals());

describe("browser hazard photo preparation", () => {
  it.each([[4032, 3024, 1600, 1200], [3024, 4032, 1200, 1600]])(
    "resizes oriented %i x %i pixels into a %i x %i JPEG", async (w, h, outW, outH) => {
      const { decode, bitmap, canvas, drawImage, toBlob } = browser(w, h);
      const original = new File(["pixels"], "현장.png", { type: "image/png", lastModified: 1000 });
      const output = await resizeHazardPhoto(original);
      expect(decode).toHaveBeenCalledWith(original, { imageOrientation: "from-image" });
      expect([canvas.width, canvas.height]).toEqual([outW, outH]);
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, outW, outH);
      expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.85);
      expect([output.name, output.type, output.lastModified]).toEqual([original.name, "image/jpeg", 1000]);
      expect(await output.text()).toBe("encoded");
      expect(bitmap.close).toHaveBeenCalledOnce();
    });

  it.each([640, 1600])("keeps the original bytes for a %i-pixel photo", async (width) => {
    const { toBlob, bitmap } = browser(width, 480);
    const original = new File(["small"], "small.jpg", { type: "image/jpeg" });
    expect(await resizeHazardPhoto(original)).toBe(original);
    expect(toBlob).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("keeps an undecodable HEIC and falls back on encoder failure", async () => {
    const { decode, toBlob, bitmap } = browser(4000, 3000);
    const heic = new File(["heic"], "site.heic", { type: "image/heic" });
    decode.mockRejectedValueOnce(new Error("unsupported"));
    expect(await resizeHazardPhoto(heic)).toBe(heic);
    const photo = new File(["pixels"], "site.jpg", { type: "image/jpeg" });
    toBlob.mockImplementationOnce(done => done(null));
    expect(await resizeHazardPhoto(photo)).toBe(photo);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
