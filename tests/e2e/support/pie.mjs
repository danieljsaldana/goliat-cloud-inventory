import { expect } from '@playwright/test';

// Recharts replaces the sector paths when it measures the responsive container.
// Aim at the stable chart instead. In these fixtures the first sector covers 3 o'clock.
export async function hoverFirstSector(chart, radiusFraction = 0.5) {
  await chart.evaluate(async () => {
    await document.fonts.ready;
  });
  await chart.scrollIntoViewIfNeeded();
  await expect(chart.locator('.recharts-pie-sector path').first()).toBeVisible();
  const position = await chart.evaluate((node, fraction) => {
    const { width, height } = node.getBoundingClientRect();
    const radius = Math.min(width, height) / 2;
    return { x: width / 2 + radius * fraction, y: height / 2 };
  }, radiusFraction);
  await chart.hover({ position });
  return position;
}
