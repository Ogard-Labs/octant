import { describe, expect, it } from "vitest";
import { regionTargetsExample } from "./canvasChartExamples";
import {
  canvasBulletBandReading,
  canvasBulletRows,
  layoutCanvasBullet,
} from "./canvasBulletLayout";

describe("bullet layout", () => {
  const points = regionTargetsExample.series[0]?.points ?? [];

  it("reads each row's band and its standing against its target", () => {
    const rows = canvasBulletRows(points);
    expect(rows.map((row) => row.band)).toEqual([3, 3, 3]);
    expect(rows.map((row) => row.met)).toEqual([false, true, false]);
    expect(rows[0]?.ofTarget).toBeCloseTo(0.9333, 4);
    expect(rows[1]?.ofTarget).toBeCloseTo(1.12);
    expect(rows[0] === undefined ? "" : canvasBulletBandReading(rows[0])).toBe("3 of 3");
    const [above] = canvasBulletRows([{ x: "East", y: 130, target: 100, bands: [60, 80, 120] }]);
    expect(above?.band).toBe(4);
    expect(above === undefined ? "" : canvasBulletBandReading(above)).toBe("Above 3 bands");
    const [bare] = canvasBulletRows([{ x: "East", y: 0, target: 0 }]);
    expect(bare?.band).toBeUndefined();
    expect(bare?.ofTarget).toBeUndefined();
    expect(bare === undefined ? "" : canvasBulletBandReading(bare)).toBe("—");
  });

  it("places rows, bands, bars, and targets at fixed positions on one axis from zero", () => {
    const layout = layoutCanvasBullet({ points, width: 400, gutter: 80, tail: 40 });
    expect(layout.plot).toEqual({ left: 80, right: 360, top: 4, bottom: 100 });
    expect(layout.height).toBe(124);
    expect(layout.axis.ticks).toEqual([0, 50, 100, 150]);
    const expected = [80, 80 + 280 / 3, 80 + 560 / 3, 360];
    layout.ticks.forEach((tick, index) => expect(tick.x).toBeCloseTo(expected[index] ?? 0));
    expect(layout.rows.map((row) => row.top)).toEqual([4, 40, 76]);
    const north = layout.rows[0];
    expect(north?.bar.x).toBe(80);
    expect(north?.bar.y).toBeCloseTo(12);
    expect(north?.bar.height).toBeCloseTo(8);
    expect(north?.bar.width).toBeCloseTo(156.8);
    expect(north?.targetX).toBeCloseTo(248);
    expect(north?.bandRects.map((band) => band.level)).toEqual([0, 1, 2]);
    expect(north?.bandRects[0]?.width).toBeCloseTo(112);
    expect(north?.bandRects[1]?.x).toBeCloseTo(192);
    expect(north?.bandRects[1]?.width).toBeCloseTo(37.333, 2);
  });

  it("ends each row where its furthest mark ends, so its reading sits beside it", () => {
    const layout = layoutCanvasBullet({ points, width: 400, gutter: 80, tail: 40 });
    // North's last band (100) reaches past its reading (84) and goal (90);
    // the axis runs on to 150, which a reading at the far edge would follow.
    expect(layout.rows[0]?.end).toBeCloseTo(80 + (100 * 280) / 150);
    expect(layout.rows[0]?.end).toBeLessThan(layout.plot.right);
    const [past] = layoutCanvasBullet({
      points: [{ x: "East", y: 130, target: 100, bands: [60, 80, 120] }],
      width: 400,
      gutter: 80,
      tail: 40,
    }).rows;
    expect(past?.end).toBeCloseTo((past?.bar.x ?? 0) + (past?.bar.width ?? 0));
  });
});
