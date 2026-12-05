// @naur/report: everything people share (spec sections 15.3–15.6): the HTML report, the README
// badge, the shareable card. Pure renderers: the CLI gathers the data and writes the files.
export {
  type BadgeJson,
  type BadgeMetric,
  badgeFor,
  badgeMarkdown,
  coverageColor,
  percentText,
} from './badge.ts';
export {
  CARD_HEIGHT,
  CARD_WIDTH,
  type CardInput,
  type CardTheme,
  renderCard,
  shorten,
  xmlText,
} from './card.ts';
export {
  REPORT_CSP,
  type ReportData,
  type ReportDirectory,
  type ReportHotspot,
  type ReportTeam,
  renderReport,
} from './html.ts';
export { squarify, type TreemapItem, type TreemapRect } from './treemap.ts';

/** npm name of this package. */
export const packageName = '@naur/report';
