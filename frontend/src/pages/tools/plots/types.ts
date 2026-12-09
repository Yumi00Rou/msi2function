/** Imperative export handle shared by every plot component in this folder. */
export type PlotHandle = {
  /** PNG data URL, 2x resolution, white background, light-theme colours. */
  toPNG(): Promise<string>;
  /** Standalone SVG document string (light-theme colours). */
  toSVG(): string;
};
