import { detectPhotoFaces } from "@/lib/photo-face-detector";
import { pixelateRects, requiresFaceConsent, type SceneFaceStatus } from "@/lib/video-face-blur";

export type PreparedPhoto = {
  name: string;
  file: File;
  faceCount: number;
  faceStatus: SceneFaceStatus;
};

export const photoPrivacyNotice = "사진 속 얼굴은 보내기 전에 자동으로 흐려요. 이름표는 보이지 않게 찍어 주세요. 사진은 분석을 위해 해외 AI 사업자에게 보내지고, SafeClaw에는 저장하지 않아요.";

async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  try {
    if (!context) throw new Error("Canvas 2D context unavailable");
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  let faceStatus: SceneFaceStatus = "unavailable";
  let faceCount = 0;
  try {
    const rects = await detectPhotoFaces(canvas);
    if (rects.length) {
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const applied = pixelateRects(image.data, canvas.width, canvas.height, rects);
      context.putImageData(image, 0, 0);
      faceCount = applied;
      if (applied !== rects.length) throw new Error("Face outside photo bounds");
    }
    faceStatus = faceCount ? "blurred" : "none_found";
  } catch (error) {
    console.warn("Photo face blur unavailable", error);
  }

  const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!jpeg?.size || jpeg.type !== "image/jpeg") throw new Error("JPEG encoding unavailable");
  const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return { name, file: new File([jpeg], name, { type: jpeg.type }), faceCount, faceStatus };
}

/** Decode sequentially. Only JPEG copies from the current selection may leave this function. */
export async function prepareHazardPhotos(files: File[], signal?: AbortSignal): Promise<PreparedPhoto[] | null> {
  const photos: PreparedPhoto[] = [];
  for (const file of files) {
    if (signal?.aborted) return null;
    photos.push(await preparePhoto(file));
  }
  if (signal?.aborted) return null;
  if (requiresFaceConsent(photos.map(photo => photo.faceStatus)) &&
      !window.confirm("얼굴 흐림을 할 수 없어요. 사람 얼굴이 없는 사진이면 그대로 보낼 수 있어요")) return null;
  return photos;
}
