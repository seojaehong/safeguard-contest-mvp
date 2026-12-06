import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { offlinePhotoFetch, withPhotoModel } from "./photo-model-repro.mjs";

const help = "node scripts/photo-size-quality-compare.mjs --in <폴더> --out <폴더> [--sizes original,1600,1024] [--repeat 1] [--dry-run]";
const mimeTypes = new Map([[".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".png", "image/png"]]);

export function sizeOrder(sizes, photoIndex, repeatIndex) {
  const offset = (photoIndex + repeatIndex) % sizes.length;
  return [...sizes.slice(offset), ...sizes.slice(0, offset)];
}

export async function convertSize(bytes, mime, dimensions, size) {
  const { width, height } = dimensions;
  const longest = Math.max(width, height);
  if (size === "original" || longest <= size) return { bytes, mime, width, height, resized: false };
  const w = Math.max(1, Math.round(width * size / longest));
  const h = Math.max(1, Math.round(height * size / longest));
  const jpeg = await sharp(bytes).autoOrient().flatten({ background: "#fff" })
    .resize(w, h, { fit: "fill" }).jpeg({ quality: 85 }).toBuffer();
  return { bytes: jpeg, mime: "image/jpeg", width: w, height: h, resized: true };
}

const guide = [
  "# 사진 축소 크기별 품질 비교",
  "",
  "저장소 루트에서 실행합니다. JPG·JPEG·PNG를 입력 폴더의 첫 단계에서 읽습니다. HEIC 등 제외한 파일은 results.json과 보고서 끝에 표시합니다.",
  "",
  "~~~powershell",
  'node scripts/photo-size-quality-compare.mjs --in "<사진 폴더>" --out "<결과 폴더>"',
  'node scripts/photo-size-quality-report.mjs --in "<결과 폴더>/results.json" --out "<결과 폴더>/report.html"',
  "~~~",
  "",
  "기본값은 --sizes original,1600,1024 --repeat 1입니다. 새 결과 폴더를 지정하세요. --dry-run은 API 키 없이 모의 응답으로 동작합니다.",
  "실호출에는 ANTHROPIC_API_KEY가 필요합니다. ANTHROPIC_VISION_MODEL은 선택 사항이며 생략하면 운영 기본 모델을 사용합니다. 호출할 셸의 환경변수로 설정하세요.",
  "",
  "## 변환과 판독",
  "",
  "sharp로 EXIF 방향을 반영한 뒤 긴 변을 기준으로 가로·세로를 반올림합니다. 축소할 때만 투명 배경을 흰색으로 채우고 JPEG 품질 85로 저장합니다. 원본과 목표 크기 이하 사진은 바이트를 그대로 사용합니다. 브라우저 캔버스와 sharp의 보간·인코더 차이로 축소본의 바이트는 달라질 수 있습니다.",
  "각 크기에서 질문과 첨부 파일명은 같습니다. 사진별·반복별로 시작 크기를 바꾸고 한 건씩 호출합니다. 경과 시간은 모델 호출 구간이며 변환 시간은 제외합니다. 입력 검증에서 거절된 원본(예: 10 MiB 초과)은 사유가 기록됩니다.",
  "보고서에서 같은 회차의 제목과 관찰 근거를 대조합니다. 한 크기에서만 나온 제목은 표현 차이일 수도 있으므로 사진에서 해당 위험요인이 실제로 보이는지 확인하세요. 신호(siteSignals)는 해당 사진 응답 전체에 속합니다.",
  "",
  "## 예상 비용",
  "",
  "사진 N장, 반복 R회일 때 예정 호출 수 = N × 크기 수 × R. 10장·세 크기·1회면 30회입니다.",
  "예상 비용 = N × R × Σ(각 크기의 사진당 평균 입력 토큰 × 모델 입력 단가 + 평균 출력 토큰 × 모델 출력 단가) / 1,000,000. 단가는 선택 모델의 100만 토큰당 가격을 사용합니다. 실행 후에는 results.json의 사용량이 있는 모든 회차(파싱 실패 포함)의 실제 입력·출력 토큰을 합산해 같은 단가를 적용합니다.",
  ""
].join("\n");

async function preparePhoto(name, input, out, id, sizes, prepare) {
  const photo = { name, thumbnail: null, variants: {}, runs: [] };
  const requests = new Map();
  let bytes, dimensions;
  try {
    bytes = await readFile(join(input, name));
    dimensions = (await sharp(bytes).metadata()).autoOrient;
    const thumbnail = await sharp(bytes).autoOrient().resize({ width: 360, height: 240, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" }).jpeg({ quality: 78 }).toBuffer();
    photo.thumbnail = thumbnail.toString("base64");
  } catch (error) {
    photo.imageError = error.message;
    return { photo, requests };
  }
  for (const size of sizes) {
    let variant;
    try {
      variant = await convertSize(bytes, mimeTypes.get(extname(name).toLowerCase()), dimensions, size);
    } catch (error) {
      photo.variants[size] = { error: error.message };
      continue;
    }
    const extension = variant.mime === "image/png" ? "png" : "jpg";
    const path = `images/${id}-${size}.${extension}`;
    await writeFile(join(out, path), variant.bytes, { flag: "wx" });
    photo.variants[size] = { path, mime: variant.mime, width: variant.width, height: variant.height,
      byteLength: variant.bytes.length, resized: variant.resized };
    try {
      const file = new File([variant.bytes], name, { type: variant.mime });
      requests.set(size, await prepare(file, "", true));
    } catch (error) {
      photo.variants[size].error = error.message;
    }
  }
  return { photo, requests };
}

async function measure(request, preparationError) {
  const row = { elapsedMs: null, inputTokens: null, outputTokens: null, candidates: [], signals: [], failure: null };
  if (!request) return { ...row, failure: preparationError };
  const { output, parsed, elapsedMs, httpStatus } = await request.analyze();
  row.elapsedMs = elapsedMs;
  if (!output) return { ...row, failure: httpStatus ? `provider_error (HTTP ${httpStatus})` : "provider_error (request_failed)" };
  const diagnostic = parsed.failure?.diagnostic;
  return { ...row, model: output.model, stopReason: output.stopReason ?? null,
    inputTokens: output.usage?.input_tokens ?? null, outputTokens: output.usage?.output_tokens ?? null,
    candidates: parsed.candidates.map(c => ({ title: c.label, observation: c.observation, description: c.inference })),
    signals: parsed.siteSignals,
    failure: diagnostic ? [parsed.failure.code, diagnostic.stage, diagnostic.rule, diagnostic.path].join(" / ") : null };
}

async function main() {
  const { values } = parseArgs({ options: { in: { type: "string" }, out: { type: "string" },
    sizes: { type: "string", default: "original,1600,1024" }, repeat: { type: "string", default: "1" },
    "dry-run": { type: "boolean" }, help: { type: "boolean" } } });
  if (values.help) return console.log(help);
  if (!values.in || !values.out) throw new Error(help);
  const sizes = values.sizes.split(",").map(s => s.trim());
  if (sizes.some(s => !["original", "1600", "1024"].includes(s)) || sizes.length !== new Set(sizes).size)
    throw new Error("--sizes에는 original,1600,1024 중 서로 다른 크기를 지정하세요.");
  const repeat = Number(values.repeat);
  if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error("--repeat은 양의 정수여야 합니다.");
  const input = resolve(values.in), out = resolve(values.out);
  const files = (await readdir(input, { withFileTypes: true })).filter(e => e.isFile()).map(e => e.name).sort();
  const supported = name => !name.toLowerCase().startsWith(".env") && mimeTypes.has(extname(name).toLowerCase());
  const names = files.filter(supported);
  const skipped = files.filter(n => !supported(n)).map(name => ({ name, reason: "지원하지 않는 파일 형식" }));
  const dry = values["dry-run"] === true;
  const json = join(out, "results.json");
  async function runBatch({ model, prepare }) {
    const results = { mode: dry ? "mock" : "live", model, sizes, repeat, plannedPhotos: names.length, skipped, photos: [] };
    await mkdir(out, { recursive: true });
    await writeFile(json, JSON.stringify(results, null, 2) + "\n", { flag: "wx" });
    await writeFile(join(out, "result.md"), guide + `\n이번 실행은 ${dry ? "모의 응답" : "실제 모델"} 기준입니다. 대상 사진 ${names.length}장, 제외 ${skipped.length}개, 반복 ${repeat}회입니다.\n`, { flag: "wx" });
    skipped.forEach(({ name, reason }) => console.log(`제외 · ${name} (${reason})`));
    if (!names.length) return console.log("분석할 JPG·JPEG·PNG 사진이 없습니다.");
    await mkdir(join(out, "images"));
    for (const [i, name] of names.entries()) {
      const { photo, requests } = await preparePhoto(name, input, out, i + 1, sizes, prepare);
      results.photos.push(photo);
      for (let r = 0; r < repeat; r++) {
        for (const size of sizeOrder(sizes, i, r)) {
          const row = await measure(requests.get(size), photo.imageError ?? photo.variants[size]?.error);
          photo.runs.push({ repeat: r + 1, size, ...row });
          if (row.failure) console.warn(`${name} / ${size} / ${r + 1}회 · ${row.failure}`);
          await writeFile(json + ".tmp", JSON.stringify(results, null, 2) + "\n");
          await rename(json + ".tmp", json);
        }
      }
    }
  }
  if (names.length) await withPhotoModel(dry ? offlinePhotoFetch("comparison") : null, runBatch);
  else await runBatch({ model: null });
  console.log(json);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
