"use client";

import { useEffect, useRef, useState } from "react";

// 애드센스 퍼블리셔 ID. 없으면 광고 자리를 아예 만들지 않는다.
const AD_CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT || "";
// 본문용 슬롯. 따로 안 만들었으면 보상형 슬롯을 그대로 쓴다.
// (슬롯을 나눠야 애드센스 보고서에서 어느 자리가 버는지 구분된다)
const AD_SLOT =
  process.env.NEXT_PUBLIC_ADSENSE_SLOT_ARTICLE ||
  process.env.NEXT_PUBLIC_ADSENSE_SLOT ||
  "";

/**
 * 본문 사이에 들어가는 디스플레이 광고.
 *
 * 왜 이렇게 생겼나:
 * - 높이를 미리 잡아두지 않는다. 광고가 안 채워지면(unfilled) 애드센스가 높이를
 *   0으로 접는데, 억지로 min-height를 주면 '광고' 라벨만 달린 빈 상자가 남는다.
 *   대신 data-ad-status를 지켜보다가 안 채워지면 통째로 숨긴다.
 * - push()는 한 번만. React StrictMode가 effect를 두 번 돌리는데, 같은 <ins>에
 *   두 번 push하면 애드센스가 TagError를 던지고 그 자리는 영영 안 뜬다.
 * - 기사마다 새로 붙어야 하므로 호출부에서 key로 기사 링크를 준다.
 */
export default function AdSlot({ hidden = false }: { hidden?: boolean }) {
  const ref = useRef<HTMLModElement>(null);
  const pushed = useRef(false);
  const [status, setStatus] = useState<"idle" | "filled" | "unfilled">("idle");

  useEffect(() => {
    if (hidden || !AD_CLIENT || !AD_SLOT) return;

    // 채워졌는지 여부를 애드센스가 <ins>에 data-ad-status로 적어준다.
    const el = ref.current;
    let mo: MutationObserver | undefined;
    if (el) {
      const read = () => {
        const s = el.getAttribute("data-ad-status");
        if (s === "filled" || s === "unfilled") setStatus(s);
      };
      read();
      mo = new MutationObserver(read);
      mo.observe(el, { attributes: true, attributeFilter: ["data-ad-status"] });
    }

    if (!pushed.current) {
      pushed.current = true;
      try {
        const w = window as unknown as { adsbygoogle?: unknown[] };
        w.adsbygoogle = w.adsbygoogle || [];
        w.adsbygoogle.push({});
      } catch {
        /* 광고가 안 떠도 본문 읽기는 그대로 */
      }
    }

    return () => mo?.disconnect();
  }, [hidden]);

  if (hidden || !AD_CLIENT || !AD_SLOT) return null;

  return (
    <div className={`mt-5 ${status === "unfilled" ? "hidden" : ""}`}>
      {status === "filled" && (
        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
          광고
        </div>
      )}
      <ins
        ref={ref}
        className="adsbygoogle block"
        style={{ display: "block" }}
        data-ad-client={AD_CLIENT}
        data-ad-slot={AD_SLOT}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
}
