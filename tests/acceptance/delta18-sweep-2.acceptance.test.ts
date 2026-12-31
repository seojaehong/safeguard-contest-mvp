import { sweepMarks, sweepNames, typed, untyped, useLightBrowser } from "./helpers/delta18-marks";

// 유형 321개와 옛 답 전부. 오래 걸려 두 파일로 나눈다(2/2).
useLightBrowser();
sweepNames([...typed, ...untyped], 1, 2);
sweepMarks([...typed, ...untyped], 1, 2);
