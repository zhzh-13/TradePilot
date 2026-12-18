import { Plane, Route } from "lucide-react";
import styles from "./workspace.module.css";

// Approximate terminal locations in longitude, latitude. The basemap spans 92°E–302°E, 70°N–0°.
const coordinates: Partial<Record<string, [number, number]>> = {
  CNYTN: [114.28, 22.58], CNSHA: [121.52, 31.35], CNNGB: [121.85, 29.92],
  CNTAO: [120.32, 36.05], CNNSA: [113.67, 22.63], HKHKG: [114.13, 22.34],
  USLAX: [-118.26, 33.74], USLGB: [-118.21, 33.75], USSAV: [-81.15, 32.12],
  USNYC: [-74.04, 40.67], USHOU: [-94.99, 29.68], USSEA: [-122.34, 47.59], USMIA: [-80.17, 25.77],
  SZX: [113.81, 22.64], HKG: [113.92, 22.31], PVG: [121.81, 31.14], CAN: [113.3, 23.39],
  LAX: [-118.41, 33.94], ATL: [-84.43, 33.64], DFW: [-97.04, 32.9], MIA: [-80.29, 25.8],
  JFK: [-73.78, 40.64], EWR: [-74.17, 40.69], LGA: [-73.87, 40.78], ORD: [-87.9, 41.98], SFO: [-122.38, 37.62],
};

function point(code: string) {
  const coordinate = coordinates[code];
  if (!coordinate) return;
  const [lng, lat] = coordinate;
  return { code, x: ((lng < 0 ? lng + 360 : lng) - 92) * 2.4, y: (70 - lat) * 2.4 };
}

export function RouteMap({ origin, destinations = [], pending, air }: {
  origin?: string; destinations?: string[]; pending?: boolean; air?: boolean;
}) {
  const ports = [...new Set(destinations)];
  const codes = [...new Set([...(origin ? [origin] : []), ...ports])];
  const points = pending ? [] : codes.flatMap(code => point(code) ?? []);
  const start = points.find(({ code }) => code === origin);
  const missing = codes.filter(code => !coordinates[code]);
  const caption = [origin, ports.join(" / ")].filter(Boolean).join(" → ");

  return <figure className={styles.map}>
    <figcaption><Route size={15} aria-hidden="true" /><strong>航线示意</strong><span>{caption || "待解析起讫点"}</span></figcaption>
    <svg viewBox="0 0 504 168" role="img" aria-label={`太平洋航线示意 · ${caption || "待解析"}`}>
      <image href="/assets/pacific.svg" width="504" height="168" />
      {start && points.filter(p => p !== start).map(p => {
        const x = (start.x + p.x) / 2;
        const y = Math.min(start.y, p.y) - 56;
        return <g key={p.code}>
          <path d={`M ${start.x} ${start.y} Q ${x} ${y} ${p.x} ${p.y}`} />
          {air && points.length === 2 && <g transform={`translate(${x} ${(start.y + 2 * y + p.y) / 4}) rotate(${45 + Math.atan2(p.y - start.y, p.x - start.x) * 180 / Math.PI})`}>
            <Plane x={-15} y={-15} size={30} aria-hidden="true" />
          </g>}
        </g>;
      })}
      {points.map((p, i) => {
        const nearby = points.slice(0, i).filter(q => Math.abs(q.x - p.x) < 50 && Math.abs(q.y - p.y) < 22).length;
        return <g key={p.code} transform={`translate(${p.x} ${p.y})`}>
          <circle r={5} /><text textAnchor="middle" y={nearby ? -10 - (nearby - 1) * 18 : 21}>{p.code}</text>
        </g>;
      })}
    </svg>
    {pending ? <p>运输方式或起运地待核对。</p> : missing.length > 0 && <p>{missing.join(" / ")} 位于跨太平洋示意图范围外，代码已识别。</p>}
  </figure>;
}
