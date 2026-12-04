// Gemini 호출.
//
// 예전에는 모델 3개에 '동시에' 쏘고 가장 먼저 온 응답만 썼습니다(꼬리 지연 감소).
// 무료 티어에서는 공짜였지만, 결제를 켜는 순간 이게 그대로 요금이 됩니다 —
// 진 요청도 서버에서는 200 으로 끝나고 구글은 200 을 과금하므로 모델 수만큼
// 청구됐습니다. (AI 채팅 1턴: 실제로 쓰는 건 1.10원, 청구는 3.31원)
//
// 그래서 '동시 발사'를 '시차 발사(hedging)'로 바꿨습니다.
//   - 1순위를 먼저 쏜다. 빠르면(대부분) 여기서 끝 → 1건만 과금.
//   - HEDGE_MS 안에 답이 없으면 그때 2순위를 추가로 쏜다.
//   - 하나라도 실패하면 기다리지 않고 즉시 다음 모델로 넘어간다.
//   - 승자가 나오면 나머지를 abort 한다.
// 느릴 때의 지연 이득은 그대로 두고, 빠를 때의 중복 과금만 걷어낸 구조입니다.
//
// ⚠️ abort 가 '이미 서버에서 생성이 끝난' 요청까지 되돌리지는 못합니다.
//    중복 과금을 0 으로 만드는 게 아니라 크게 줄이는 장치입니다.

// 모델은 버전을 고정합니다.
// 'gemini-flash-latest' 같은 별칭은 구글이 가리키는 세대를 바꾸면 단가가 말없이
// 올라갑니다(세대별 출력 단가 차이 최대 9배). 요금을 예측하려면 고정해야 합니다.
// 모델이 지원 종료되면 여기만 바꾸면 됩니다.
const RACE_MODELS = [
  "gemini-2.5-flash-lite", // 1순위 — 가장 저렴 (입력 $0.10 / 출력 $0.40 per 1M)
  "gemini-2.5-flash", // 2순위 — 1순위가 느리거나 막혔을 때만 ($0.30 / $2.50)
];
// 최신 3세대 — 더 똑똑하고 빠름. '제미나이 3' 어시스턴트용(의도적으로 상위 모델).
export const GEMINI3_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
];
const PER_CALL_MS = 14000;
// 1순위에 이만큼 기다렸다가 답이 없으면 2순위를 추가로 쏜다.
const HEDGE_MS = 1500;

// requestBody(JSON 문자열)를 모델에 보내 첫 성공 응답의 텍스트 반환(없으면 null)
export async function geminiRace(
  apiKey: string,
  requestBody: string,
  models: string[] = RACE_MODELS,
  // 유튜브 영상 이해처럼 오래 걸리는 작업은 기본 14초로는 반드시 타임아웃 난다.
  timeoutMs: number = PER_CALL_MS,
  // 실패 사유를 알아야 할 때 배열을 넘기면 모델별 에러가 담긴다.
  // (예: 429 한도 초과인지, 단순 지연인지 구분해 사용자에게 정확히 안내)
  errorsOut?: string[],
  hedgeMs: number = HEDGE_MS,
): Promise<string | null> {
  // 승자가 정해지면(또는 전부 실패하면) 남은 요청을 끊는 공용 신호.
  const done = new AbortController();

  const call = async (model: string): Promise<string> => {
    const ac = new AbortController();
    const onDone = () => ac.abort();
    done.signal.addEventListener("abort", onDone, { once: true });
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: requestBody,
          signal: ac.signal,
        },
      );
      if (!res.ok) {
        errorsOut?.push(`${model}:${res.status}`);
        throw new Error(`status ${res.status}`);
      }
      const d = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text =
        d.candidates?.[0]?.content?.parts?.map((p) => p?.text ?? "").join("") ?? "";
      if (!text.trim()) throw new Error("empty");
      return text;
    } finally {
      clearTimeout(t);
      done.signal.removeEventListener("abort", onDone);
    }
  };

  if (!models.length) return null;

  return new Promise<string | null>((resolve) => {
    let started = 0; // 지금까지 쏜 모델 수
    let failed = 0; // 실패로 끝난 모델 수
    let settled = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;

    const finish = (v: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(hedge);
      done.abort(); // 남은 요청 정리 — 이게 중복 과금을 막는 핵심
      resolve(v);
    };

    const scheduleHedge = () => {
      clearTimeout(hedge);
      if (started >= models.length) return;
      hedge = setTimeout(startNext, hedgeMs);
    };

    function startNext() {
      if (settled || started >= models.length) return;
      const model = models[started++];
      scheduleHedge();
      call(model).then(finish, () => {
        failed++;
        // 전부 쏘고 전부 실패 → 끝. 아니면 기다리지 말고 바로 다음 모델.
        if (failed >= models.length) finish(null);
        else startNext();
      });
    }

    startNext();
  });
}
