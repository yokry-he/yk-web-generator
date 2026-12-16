import { describe, expect, it } from "vitest";
import { formatResourceTableTotalText } from "./resourceTableSummary";

describe("formatResourceTableTotalText", () => {
  it("shows the total number of records without a current-page range when not filtered", () => {
    expect(
      formatResourceTableTotalText({
        total: 5,
        filteredTotal: 5,
        filtered: false,
      })
    ).toBe("共 5 条数据");
  });

  it("shows filtered and total counts when search is active", () => {
    expect(
      formatResourceTableTotalText({
        total: 12,
        filteredTotal: 3,
        filtered: true,
      })
    ).toBe("筛选结果 3 条 / 总计 12 条");
  });
});
