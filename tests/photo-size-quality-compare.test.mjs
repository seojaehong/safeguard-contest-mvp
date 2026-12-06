import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { convertSize, sizeOrder } from "../scripts/photo-size-quality-compare.mjs";
import { renderReport } from "../scripts/photo-size-quality-report.mjs";

test("EXIF 6 rotates the pixels clockwise before long-edge resize", async () => {
  const red = await sharp({ create: { width: 1000, height: 1001, channels: 3, background: "red" } }).png().toBuffer();
  const input = await sharp({ create: { width: 2001, height: 1001, channels: 3, background: "blue" } })
    .composite([{ input: red, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const dimensions = (await sharp(input).metadata()).autoOrient;
  for (const edge of [1600, 1024]) {
    const variant = await convertSize(input, "image/jpeg", dimensions, edge);
    const { width, height, orientation, format } = await sharp(variant.bytes).metadata();
    assert.deepEqual([width, height, orientation, format], [Math.round(1001 * edge / 2001), edge, undefined, "jpeg"]);
    for (const [y, channel] of [[5, 0], [height - 5, 2]]) {
      const pixel = await sharp(variant.bytes).extract({ left: 5, top: y, width: 1, height: 1 }).raw().toBuffer();
      assert.ok(pixel[channel] > 240);
    }
  }
});

test("keeps original bytes at or below the threshold and flattens a larger PNG onto white", async () => {
  const png = await sharp({ create: { width: 1600, height: 1, channels: 4, background: "#0000" } }).png().toBuffer();
  const dims = (await sharp(png).metadata()).autoOrient;
  for (const size of ["original", "1600"]) {
    const variant = await convertSize(png, "image/png", dims, size);
    assert.equal(variant.bytes, png);
    assert.equal(variant.mime, "image/png");
  }
  const tiny = await sharp(png).resize(12, 1).png().toBuffer();
  assert.equal((await convertSize(tiny, "image/png", { width: 12, height: 1 }, "1024")).bytes, tiny);
  const jpeg = await convertSize(png, "image/png", dims, "1024");
  assert.deepEqual([jpeg.width, jpeg.height, jpeg.mime], [1024, 1, "image/jpeg"]);
  assert.deepEqual([...(await sharp(jpeg.bytes).raw().toBuffer()).subarray(0, 3)], [255, 255, 255]);
});

test("rotates the first size across photos and repetitions", () => {
  const sizes = ["original", "1600", "1024"];
  const orders = [sizes, ["1600", "1024", "original"], ["1024", "original", "1600"]];
  for (let photo = 0; photo < 4; photo++)
    for (let rep = 0; rep < 3; rep++)
      assert.deepEqual(sizeOrder(sizes, photo, rep), orders[(photo + rep) % 3]);
});

test("standalone HTML marks only a single-size title within a fully analyzed round", () => {
  const sizes = ["original", "1600", "1024"];
  const candidate = title => ({ title, observation: "바닥", description: "걸림 가능성" });
  const runs = sizes.map(size => ({ size, repeat: 1, candidates: [candidate("걸림")], signals: ["호스"],
    elapsedMs: 100, inputTokens: 20, outputTokens: 4, failure: null }));
  runs[0].candidates.push(candidate("가느다란 <전선>"));
  const photo = { name: "현장 & 설비", thumbnail: "ZmFrZQ==", variants: {}, runs };
  const data = { mode: "mock", sizes, photos: [photo], skipped: [] };
  const html = renderReport(data);
  assert.match(html, /<mark>가느다란 &lt;전선&gt;<\/mark>/);
  assert.doesNotMatch(html, /<mark>걸림|https?:\/\//);
  assert.match(html, /data:image\/jpeg;base64,/);
  assert.match(html, /현장 &amp; 설비/);
  assert.equal(html.match(/name="verdict-0"/g).length, 3);
  runs[2].failure = "provider_error (HTTP 429)";
  assert.doesNotMatch(renderReport(data), /<mark>/);
});

test("mock CLI saves cross-ordered calls, skips HEIC and turns its JSON into HTML", async t => {
  const dir = await mkdtemp(join(tmpdir(), "size-quality-test-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const out = join(dir, "out");
  const png = await sharp({ create: { width: 1700, height: 400, channels: 3, background: "#226688" } }).png().toBuffer();
  await writeFile(join(dir, "a.png"), png);
  await writeFile(join(dir, "b.PNG"), png);
  await writeFile(join(dir, "c.HEIC"), "");
  await writeFile(join(dir, "d.jpg"), "bad image");
  const cli = (...args) => execFileSync(process.execPath, args, {
    encoding: "utf8", stdio: "pipe", env: { ...process.env, ANTHROPIC_API_KEY: "", ANTHROPIC_VISION_MODEL: "fixture-model" }
  });
  cli("scripts/photo-size-quality-compare.mjs", "--dry-run", "--in", dir, "--out", out, "--repeat", "2");
  const data = JSON.parse(await readFile(join(out, "results.json"), "utf8"));
  assert.equal(data.model, "fixture-model");
  assert.deepEqual(data.skipped.map(s => s.name), ["c.HEIC"]);
  const [first, second, broken] = data.photos;
  assert.equal(first.runs.length, 6);
  assert.deepEqual(second.runs.map(r => r.size), ["1600", "1024", "original", "1024", "original", "1600"]);
  assert.equal(first.runs[0].inputTokens, 42);
  assert.equal(first.runs[0].outputTokens, 12);
  assert.ok(first.runs[0].elapsedMs >= 0);
  assert.deepEqual(first.runs[0].signals, ["호스"]);
  assert.equal(first.runs[0].candidates[0].title, "걸림");
  assert.match(first.runs[3].failure, /control_claim/);
  assert.equal(first.runs[3].inputTokens, 42);
  assert.ok(broken.runs.every(r => r.failure && r.elapsedMs === null));
  assert.deepEqual(await readFile(join(out, first.variants.original.path)), png);
  assert.equal((await sharp(join(out, first.variants["1600"].path)).metadata()).width, 1600);
  cli("scripts/photo-size-quality-report.mjs", "--in", join(out, "results.json"));
  const html = await readFile(join(out, "report.html"), "utf8");
  assert.match(html, /모의 응답/);
  assert.match(html, /<mark>전선 피복 손상<\/mark>/);
  assert.match(html, /c\.HEIC/);
  assert.match(html, /control_claim/);
  assert.match(await readFile(join(out, "result.md"), "utf8"), /ANTHROPIC_API_KEY/);
});
