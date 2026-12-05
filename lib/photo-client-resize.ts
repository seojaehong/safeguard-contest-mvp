/** Prepare one attachment at a time so a batch never holds ten decoded originals. */
export async function resizeHazardPhoto(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= 1600) return file;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * 1600 / longest));
    canvas.height = Math.max(1, Math.round(bitmap.height * 1600 / longest));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!jpeg?.size || jpeg.type !== "image/jpeg") throw new Error("JPEG encoding unavailable");
    return new File([jpeg], file.name, { type: jpeg.type, lastModified: file.lastModified });
  } catch (error) {
    console.warn("Photo resize unavailable; using original attachment", error);
    return file;
  } finally {
    bitmap?.close();
  }
}
