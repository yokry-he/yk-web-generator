import type { GlobalThemeOverrides } from "naive-ui";

export const naiveThemeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: "#41c98f",
    primaryColorHover: "#32b67e",
    primaryColorPressed: "#209464",
    borderRadius: "14px",
    fontFamily:
      'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  Button: {
    borderRadiusMedium: "12px",
    heightMedium: "36px",
  },
  Card: {
    borderRadius: "20px",
  },
  DataTable: {
    borderRadius: "18px",
    thColor: "#fbfdfb",
    tdColor: "#ffffff",
    tdColorHover: "#f8fcfa",
  },
};
