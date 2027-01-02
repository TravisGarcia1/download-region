export function closestText(regions: string[]): string {
  const [first, ...others] = regions;
  if (!first) return "";
  return `Start with ${first}, then try ${others.join(" or ")}.`;
}
