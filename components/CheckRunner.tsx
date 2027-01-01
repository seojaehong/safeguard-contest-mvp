"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { CheckPhotoHazards, type CheckPhotoHazardsProps } from "@/components/CheckPhotoHazards";
import { CheckPhotos } from "@/components/CheckPhotos";
import { CheckRecordPrint } from "@/components/CheckRecordPrint";
import { useCheckPhotos, type ShownPhoto } from "@/components/useCheckPhotos";
import type { FactoryCheckItem } from "@/lib/factory-check/content";
import { addPhotoHazard, parsePhotoHazards, photoHazardRows, photoHazardsKey, type PhotoHazard } from "@/lib/factory-check/photo-hazards";
import { clearPhotos, photoKey } from "@/lib/factory-check/photos";
import { CHECK_PICTURES } from "@/lib/factory-check/pictures";
import { ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import { ANSWER_LABEL, buildRecord, lawText, type RecordText } from "@/lib/factory-check/record";
import { EMPTY_STATE, koreanToday, parseState, summarize, type Answer, type CheckArea, type FactoryCheckState } from "@/lib/factory-check/result";
import { watchToday } from "@/lib/factory-check/watch-today";
import { LAUNCH_HOME } from "@/lib/launch-home";

import styles from "./FactoryCheck.module.css";

export type CheckConfig = {
  areas: readonly CheckArea[];
  /** 답을 두는 자리. 문항의 뜻을 바꾸면 이름을 바꾸고 옛 이름을 oldStorageKey 에 적어, 옛 답이 새 문항의 답으로 보이지 않게 한다. */
  storageKey: string;
  oldStorageKey?: string;
  notice: (today: string) => string;
  /** 시작 화면을 감싸는 안내. 쓰면 문항·결과 화면에는 title 만 남는다 */
  landing?: (check: ReactNode, today: string) => ReactNode;
  title?: string;
  /** 고르지 않고 모든 영역을 차례로 묻는다 */
  everyArea?: boolean;
  startTitle: string;
  startHint: string;
  /** 결과에서 고른 영역과 고르지 않은 영역을 부르는 말 */
  picked: string;
  notPicked: string;
  nothingApplies: string;
  /** 고칠 일 아래에 적는, 법에 적힌 것과 권하는 것의 구분 */
  lawNote: string;
  source: ReactNode;
  /** 인쇄물과 엑셀에 쓰는 제목·파일 이름·출처 */
  record: RecordText;
  /** 함께 볼 다른 점검 */
  related: ReactNode;
};

const DOWNLOAD_STATUS = { "": "", busy: "엑셀을 만들고 있어요.", done: "엑셀 파일을 내려받았어요.", failed: "엑셀을 만들지 못했어요. 다시 누르거나 인쇄하기를 써 주세요.", draftBusy: "위험성평가표 초안을 만들고 있어요.", draftDone: "위험성평가표 초안을 내려받았어요.", draftFailed: "위험성평가표 초안을 만들지 못했어요. 다시 눌러 주세요." };
const CHOICES = (["yes", "no", "unsure"] as const).map((value): { value: Answer; label: string } => ({ value, label: ANSWER_LABEL[value] }));

// 저장을 막아 둔 브라우저에서도 점검은 되어야 한다. 실패하면 false 를 돌려 화면에서 알린다.
function storage(action: (store: Storage) => void) {
  try {
    action(window.localStorage);
    return true;
  } catch {
    return false;
  }
}

/** 사진을 바꾸면 앞 사진의 결과는 버린다 */
function PhotoSearch({ photo, ...rest }: Omit<CheckPhotoHazardsProps, "photo"> & { photo: ShownPhoto | undefined }) {
  return photo ? <CheckPhotoHazards key={photo.url} photo={photo} {...rest} /> : null;
}

export function CheckRunner({ config, openedOn = "" }: { config: CheckConfig; openedOn?: string }) {
  const { storageKey, oldStorageKey, everyArea } = config;
  // 고르는 단계가 없는 점검은 늘 모든 영역을 고른 것으로 본다
  const withAreas = (value: FactoryCheckState): FactoryCheckState => (everyArea ? { ...value, areas: config.areas.map((item) => item.id) } : value);
  const [state, setState] = useState<FactoryCheckState>(() => withAreas(EMPTY_STATE));
  const [step, setStep] = useState<"pick" | "result" | number>("pick");
  const [today, setToday] = useState(openedOn);
  const [storageNotice, setStorageNotice] = useState("");
  const [download, setDownload] = useState<keyof typeof DOWNLOAD_STATUS>("");
  // 답을 바꾸거나 다시 누르면 앞서 만들던 파일은 저장하지 않는다
  const downloadJob = useRef(0);
  const clearDownload = () => {
    downloadJob.current += 1;
    setDownload("");
  };
  const photos = useCheckPhotos(storageKey);
  /** 사진에서 찾은 위험 가운데 평가표 초안에 넣기로 고른 것 */
  const [photoHazards, setPhotoHazards] = useState<readonly PhotoHazard[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  // 지운 뒤나 다시 연 뒤에 뒤로 가기로 옛 단계가 되살아나지 않게 점검마다 번호를 붙인다
  const run = useRef(0);

  useEffect(() => {
    storage((store) => {
      setState(withAreas(parseState(store.getItem(storageKey), config.areas)));
      setPhotoHazards(parsePhotoHazards(store.getItem(photoHazardsKey(storageKey))));
      if (!oldStorageKey || store.getItem(oldStorageKey) === null) return;
      store.removeItem(oldStorageKey);
      store.removeItem(photoHazardsKey(oldStorageKey));
      clearPhotos(oldStorageKey).catch(() => undefined);
      setStorageNotice("점검 문항이 바뀌어 지난 답을 지웠어요. 다시 답해 주세요.");
    });
    run.current = Date.now() + Math.random();
    // 휴대폰의 뒤로 가기로도 앞 단계로 돌아간다
    const restoreStep = (event: PopStateEvent) => {
      clearDownload();
      setStep(event.state?.factoryRun === run.current ? event.state.factoryStep : "pick");
      setToday(koreanToday());
      focusHeading();
    };
    const stopWatching = watchToday(setToday);
    window.addEventListener("popstate", restoreStep);
    return () => {
      stopWatching();
      window.removeEventListener("popstate", restoreStep);
    };
    // 점검 하나가 화면 하나라 config 는 바뀌지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function focusHeading() {
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }

  const save = (next: FactoryCheckState) => {
    setState(next);
    const saved = storage((store) => store.setItem(storageKey, JSON.stringify(next)));
    // 새 답을 못 남기면 옛 답이 되살아나지 않게 지운다
    if (!saved) storage((store) => store.removeItem(storageKey));
    setStorageNotice(saved ? "" : "이 브라우저에는 방금 답이 저장되지 않았어요. 다시 열면 지난 답이 보일 수 있으니, 화면을 닫기 전에 결과를 엑셀로 받거나 인쇄해 두세요.");
  };
  const savePhotoHazards = (next: readonly PhotoHazard[]) => {
    clearDownload();
    setPhotoHazards(next);
    const saved = storage((store) => store.setItem(photoHazardsKey(storageKey), JSON.stringify(next)));
    if (!saved) storage((store) => store.removeItem(photoHazardsKey(storageKey)));
    setStorageNotice(saved ? "" : "사진에서 고른 위험이 이 브라우저에 저장되지 않았어요. 화면을 닫기 전에 위험성평가표 초안을 받아 두세요.");
  };
  const answer = (id: string, value: Answer) =>
    save({ ...state, answers: { ...state.answers, [id]: value }, answeredOn: koreanToday() });
  // 이번 점검에서 지나온 단계. 마지막이 지금 화면이다
  const trail = (): (typeof step)[] =>
    window.history.state?.factoryRun === run.current ? window.history.state.factoryTrail : [step];
  const go = (next: typeof step) => {
    clearDownload();
    setToday(koreanToday());
    setStep(next);
    window.history.pushState({ factoryStep: next, factoryTrail: [...trail(), next], factoryRun: run.current }, "");
    focusHeading();
  };
  // 지나온 단계면 그 자리로 되감고, 아니면 새로 연다
  const goBack = (target: typeof step) => {
    const steps = trail();
    const index = steps.lastIndexOf(target, -2);
    if (steps.length > 1 && index >= 0) window.history.go(index - steps.length + 1);
    else go(target);
  };
  const reset = () => {
    setState(withAreas(EMPTY_STATE));
    setPhotoHazards([]);
    const removed = storage((store) => {
      store.removeItem(storageKey);
      store.removeItem(photoHazardsKey(storageKey));
    });
    setStorageNotice(removed ? "" : "지난 답을 지우지 못했어요. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요.");
    photos.clear();
    run.current += 1;
    go("pick");
  };

  const areas = config.areas.filter((area) => state.areas.includes(area.id));
  const area = typeof step === "number" ? areas[step] : undefined;

  const saveNotice = storageNotice ? <p role="status" className={styles.today}>{storageNotice}</p> : null;

  if (step === "pick" || areas.length === 0 || (typeof step === "number" && !area)) {
    const notice = config.notice(today);
    const start = (
      <section className={styles.wrap}>
        {/* 날짜를 알기 전에도 자리를 잡아 두어 목록이 아래로 밀리지 않게 한다 */}
        {notice ? <p className={styles.notice} style={today ? undefined : { visibility: "hidden" }}>{keepDates(notice)}</p> : null}
        {state.answeredOn && today && state.answeredOn < today && Object.keys(state.answers).length > 0 ? (
          <p className={styles.text}>{state.answeredOn}에 답한 내용이 남아 있어요. 그대로 이어서 고치거나 지우고 새로 시작하세요.</p>
        ) : null}
        <h2 ref={heading} tabIndex={-1} className={styles.title}>{config.startTitle}</h2>
        {everyArea ? (
          <ol className={styles.overview}>
            {config.areas.map((item) => (
              <li key={item.id}>
                <strong>{item.label}</strong> {item.pick}
              </li>
            ))}
          </ol>
        ) : (
        <ul className={styles.list}>
          {config.areas.map((item) => (
            <li key={item.id}>
              <label className={styles.pick}>
                <input
                  type="checkbox"
                  checked={state.areas.includes(item.id)}
                  onChange={(event) => {
                    // 고른 위험이 바뀌면 앞으로 가기로 옛 단계가 열리지 않게 한다
                    run.current += 1;
                    setStep("pick");
                    save({
                      ...state,
                      areas: event.target.checked ? [...state.areas, item.id] : state.areas.filter((id) => id !== item.id),
                    });
                  }}
                />
                <span>
                  <strong>{item.label}</strong>
                  <span className={styles.sub}>{item.pick}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        )}
        <p className={styles.sub}>{config.startHint}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={areas.length === 0} onClick={() => go(0)}>점검 시작</button>
          {/* 고친 뒤 사진을 넣으러 다시 온 사람이 문항을 다시 넘기지 않게 한다 */}
          {summarize(state, config.areas).answered > 0 ? <button type="button" className={styles.secondary} onClick={() => go("result")}>지난 결과 보기</button> : null}
          {Object.keys(state.answers).length > 0 ? <button type="button" className={styles.secondary} onClick={reset}>{photos.count > 0 ? "지난 답과 사진 지우기" : "지난 답 지우기"}</button> : null}
        </div>
        {saveNotice}
        <p role="status" className={styles.sub}>{photos.notice}</p>
        <p className={styles.sub}>답은 이 브라우저에만 남고 SafeClaw로 보내지 않아요.</p>
        <p className={`${styles.sub} ${styles.related}`}>{config.related}</p>
        <p className={styles.source}>{config.source}</p>
      </section>
    );
    return config.landing ? config.landing(start, today) : start;
  }

  const pageTitle = config.title ? <h1 className={styles.pageTitle}>{config.title}</h1> : null;

  if (area && typeof step === "number") {
    const last = step === areas.length - 1;
    return (
      <section className={styles.wrap}>
        {pageTitle}
        <p className={styles.sub}>{step + 1} / {areas.length}</p>
        <h2 ref={heading} tabIndex={-1} className={styles.title}>{area.label}</h2>
        {area.note ? <p className={styles.today}>{area.note}</p> : null}
        <ol className={styles.list}>
          {area.items.map((item) => (
            <li key={item.id} className={styles.card}>
              <h3 id={`q-${item.id}`} className={styles.question}>{item.question}</h3>
              <Picture id={item.id} />
              <div role="radiogroup" aria-labelledby={`q-${item.id}`} className={styles.choices}>
                {[...CHOICES, ...(item.skip ? [{ value: "skip" as const, label: item.skip }] : [])].map((choice) => (
                  <label key={choice.value} className={choice.value === "skip" ? `${styles.choice} ${styles.skip}` : styles.choice}>
                    <input
                      type="radio"
                      name={item.id}
                      value={choice.value}
                      checked={state.answers[item.id] === choice.value}
                      onChange={() => answer(item.id, choice.value)}
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
              {/* 아는 사람은 답만 누르고 지나가고, 모르겠다고 하면 바로 펼친다 */}
              <div aria-live="polite">
              <details key={state.answers[item.id] === "unsure" ? "open" : "closed"} open={state.answers[item.id] === "unsure"} className={styles.how}>
                <summary>확인하는 법</summary>
                <p>{item.how}</p>
              </details>
              </div>
              <div aria-live="polite">
                {state.answers[item.id] === "no" ? <p className={styles.today}><strong>오늘 할 일</strong> {item.today}</p> : null}
              </div>
            </li>
          ))}
        </ol>
        {saveNotice}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => go(last ? "result" : step + 1)}>{last ? "결과 보기" : "다음"}</button>
          <button type="button" className={styles.secondary} onClick={() => goBack(step === 0 ? "pick" : step - 1)}>이전</button>
        </div>
      </section>
    );
  }

  const result = summarize(state, config.areas);
  const headline =
    result.todo.length > 0
      ? `고칠 것이 ${result.todo.length}가지 있어요`
      : result.total === 0
        ? config.nothingApplies
        : result.complete && result.unsure.length === 0
          ? "답한 내용에서는 고칠 것이 없어요"
          : "아직 확인할 것이 남았어요";
  const areaOf = (item: FactoryCheckItem) => areas.find((candidate) => candidate.items.includes(item))?.label;
  const notPicked = config.areas.filter((candidate) => !areas.includes(candidate));
  // 화면에 사진 칸이 있는 「고쳐야 해요」 문항의 사진만 문서에 넣는다
  const recordPhotos = Object.fromEntries(Object.entries(photos.photos).filter(([key]) => state.answers[key.split("/")[0]] === "no"));
  const record = buildRecord(state, config.areas, config.record);
  const saveExcel = async () => {
    const job = ++downloadJob.current;
    setDownload("busy");
    try {
      const [{ buildRecordWorkbook, recordFileName }, { saveWorkbook }] = await Promise.all([import("@/lib/factory-check/record-xlsx"), import("@/lib/leave-xlsx")]);
      const book = await buildRecordWorkbook(record, recordPhotos);
      if (job !== downloadJob.current) return;
      await saveWorkbook(recordFileName(record), book);
      if (job === downloadJob.current) setDownload("done");
    } catch {
      if (job === downloadJob.current) setDownload("failed");
    }
  };
  const draftRows = [...ledgerDraftRows(state, config.areas), ...photoHazardRows(photoHazards)];
  const saveDraft = async () => {
    const job = ++downloadJob.current;
    setDownload("draftBusy");
    try {
      const [{ buildLedgerDraftWorkbook, ledgerDraftFileName }, { saveWorkbook }] = await Promise.all([import("@/lib/factory-check/ledger-draft"), import("@/lib/leave-xlsx")]);
      const book = await buildLedgerDraftWorkbook(draftRows);
      if (job !== downloadJob.current) return;
      await saveWorkbook(ledgerDraftFileName(state.answeredOn), book);
      if (job === downloadJob.current) setDownload("draftDone");
    } catch {
      if (job === downloadJob.current) setDownload("draftFailed");
    }
  };
  const hasRecord = result.answered + result.skipped > 0;
  return (
    <>
    <section className={`${styles.wrap} ${styles.result}`}>
      {pageTitle}
      <h2 ref={heading} tabIndex={-1} className={styles.title}>{headline}</h2>
      <p className={styles.text}>
        {result.total}개 중 {result.answered}개에 답했고, {result.yes}개는 괜찮다고 했어요.
        {result.unsure.length + result.unanswered.length > 0 ? <strong> 모르는 것 {result.unsure.length}개와 답하지 않은 것 {result.unanswered.length}개도 확인하세요.</strong> : null}
        {result.skipped > 0 ? ` 해당하지 않는 ${result.skipped}개는 뺐어요.` : ""}
        {state.answeredOn && hasRecord ? <> 마지막으로 답을 고친 날은 <time className={styles.date}>{state.answeredOn}</time>이에요.</> : null}
      </p>
      <p className={styles.text}>
        {config.picked}: {areas.map((item) => item.label).join(", ")}
        {notPicked.length > 0 ? <><br />{config.notPicked}: {notPicked.map((item) => item.label).join(", ")}</> : null}
      </p>
      {saveNotice}
      {areas.filter((item) => item.note && [...result.todo, ...result.unsure].some((open) => item.items.includes(open))).map((item) => (
        <p key={item.id} className={styles.today}><strong>{item.label}</strong> {item.note}</p>
      ))}
      {result.todo.length > 0 ? (
        <ol className={styles.list}>
          {result.todo.map((item) => (
            <li key={item.id} className={styles.card}>
              <p className={styles.sub}>{areaOf(item)}</p>
              <h3 className={styles.question}>{item.question}</h3>
              <dl className={styles.detail}>
                <dt>오늘 할 일</dt><dd>{item.today}</dd>
                <dt>제대로 고치기</dt><dd>{item.fix}</dd>
                <dt>남길 기록</dt><dd>{item.proof}</dd>
                <dt>관련 조문</dt><dd>{lawText(item)}</dd>
              </dl>
              <CheckPhotos
                itemId={item.id}
                question={item.question}
                photos={photos.photos}
                busy={[...photos.busy]}
                onAdd={(key, file) => { clearDownload(); void photos.add(key, file); }}
                onRemove={(key) => { clearDownload(); photos.remove(key); }}
              />
              <PhotoSearch photo={photos.photos[photoKey(item.id, "before")]} question={item.question} picked={photoHazards}
                onPick={(next) => savePhotoHazards(addPhotoHazard(photoHazards, next))}
                onDrop={(hazard) => savePhotoHazards(photoHazards.filter((entry) => entry.hazard !== hazard))} />
            </li>
          ))}
        </ol>
      ) : null}
      {result.todo.length > 0 ? (
        <>
          <p role="status" className={styles.sub}>{photos.notice}</p>
          <p className={styles.sub}>사진은 개선 계획의 사진 칸에 들어가요. 이 브라우저에만 남고, 「이 사진 보내고 위험 찾기」를 눌렀을 때만 그 사진을 보내요. 찍은 위치 정보는 지우고 넣어요. 오래 열지 않으면 브라우저가 지울 수 있으니 엑셀로 받아 두세요.</p>
          <p className={styles.sub}>{config.lawNote}</p>
        </>
      ) : null}
      <Remaining title="모르겠다고 답한 것" showHow items={result.unsure} />
      <Remaining title="아직 답하지 않은 것" items={result.unanswered} />
      <div className={styles.actions}>
        {hasRecord ? (
          <>
            <button type="button" className={styles.primary} disabled={photos.busy.size > 0} onClick={saveExcel}>점검 기록 엑셀로 받기</button>
            <button type="button" className={styles.secondary} disabled={photos.busy.size > 0} onClick={() => window.print()}>인쇄하기</button>
          </>
        ) : null}
        <button type="button" className={styles.secondary} onClick={() => goBack(0)}>답 고치기</button>
        <button type="button" className={styles.secondary} onClick={reset}>{photos.count > 0 ? "답과 사진 지우고 처음부터" : "지우고 처음부터"}</button>
      </div>
      <p role="status" className={styles.sub}>{download.startsWith("draft") ? "" : DOWNLOAD_STATUS[download]}</p>
      {hasRecord ? (
        <p className={styles.sub}>
          {record.plans.length > 0
            ? "점검 기록과 개선 계획이 한 파일에 담겨요. 사업장 이름과 담당자를 적으세요."
            : "점검 기록을 파일로 받아 사업장 이름과 점검한 사람을 적으세요."}
        </p>
      ) : null}
      <div className={styles.ledger}>
        <h3 className={styles.question}>위험성평가표로 이어서 쓰기</h3>
        {draftRows.length > 0 ? (
          <>
            <p className={styles.text}>{photoHazards.length > 0 ? `답한 내용과 사진에서 고른 위험 ${photoHazards.length}개를 더해 ` : "답한 내용 "}{draftRows.length}줄을 위험성평가표 초안에 옮겨 드려요. 위험성의 크기는 현장을 보고 작업하는 사람과 함께 정하세요. 점검하지 않은 기계와 작업은 직접 더해야 해요.</p>
            {photoHazards.length > 0 ? (
              <ul className={styles.plain} aria-label="사진에서 고른 위험">
                {photoHazards.map(({ hazard }) => (
                  <li key={hazard} className={styles.text}>{hazard}<br /><button type="button" className={styles.secondary} aria-label={`${hazard} 초안에서 빼기`}
                    onClick={() => savePhotoHazards(photoHazards.filter((entry) => entry.hazard !== hazard))}>빼기</button></li>
                ))}
              </ul>
            ) : null}
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} onClick={saveDraft}>위험성평가표 초안 받기</button>
            </div>
            <p role="status" className={styles.sub}>{download.startsWith("draft") ? DOWNLOAD_STATUS[download] : ""}</p>
            <p className={styles.sub}>받은 초안은 엑셀에서 바로 쓸 수 있어요. 로그인하고 <Link prefetch={false} href={LAUNCH_HOME}>위험성평가표 화면</Link>에 올리면 이어서 쓸 수 있고, 올리기 전까지는 SafeClaw로 보내지 않아요.</p>
          </>
        ) : (
          <p className={styles.text}>답한 내용이 없어도 <Link prefetch={false} href={LAUNCH_HOME}>위험성평가표 화면</Link>에서 처음부터 만들 수 있어요.</p>
        )}
      </div>
      <p className={`${styles.sub} ${styles.related}`}>{config.related}</p>
      <p className={styles.source}>{config.source}</p>
    </section>
    <CheckRecordPrint record={record} photos={recordPhotos} />
    </>
  );
}

/** 「2월 1일」이 줄 끝에서 갈라지지 않게 붙인다 */
function keepDates(text: string) {
  return text.replace(/(\d월) (\d)/g, "$1\u00a0$2");
}

function Picture({ id }: { id: string }) {
  const picture = CHECK_PICTURES[id];
  if (!picture) return null;
  return (
    <figure className={styles.picture}>
      {/* 아래 두 줄이 그림을 설명하므로 대체 글은 비운다 */}
      <img src={`/check/${id}.webp`} alt="" width={840} height={picture.height} loading="lazy" />
      <figcaption>
        <span><strong>괜찮은 예</strong> {picture.good}</span>
        <span><strong>고칠 예</strong> {picture.bad}</span>
      </figcaption>
    </figure>
  );
}

function Remaining({ title, showHow, items }: { title: string; showHow?: boolean; items: FactoryCheckItem[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <h3 className={styles.subtitle}>{title} {items.length}개</h3>
      {showHow ? <p className={styles.sub}>현장에서 이렇게 확인해 보세요.</p> : null}
      <ul className={styles.plain}>
        {items.map((item) => <li key={item.id}>{item.question}{showHow ? <span className={styles.sub}>{item.how}</span> : null}</li>)}
      </ul>
    </>
  );
}
