/** Кольори, що означають те саме на всіх сторінках: синій — у роботі, зелений — готово, жовтий — увага, червоний — проблема. */
export type Tint = "blue" | "green" | "amber" | "red" | "violet" | "teal" | "pink" | "gray"

/** Світле тло з темним текстом того самого кольору. */
export const tintClass: Record<Tint, string> = {
  blue: "bg-state-work text-state-work-fg",
  green: "bg-state-done text-state-done-fg",
  amber: "bg-state-break text-state-break-fg",
  red: "bg-state-bad text-state-bad-fg",
  violet: "bg-tint-violet text-tint-violet-fg",
  teal: "bg-tint-teal text-tint-teal-fg",
  pink: "bg-tint-pink text-tint-pink-fg",
  gray: "bg-state-wait text-state-wait-fg",
}

/** Насичений колір для смуг і позначок. */
export const solidClass: Record<Tint, string> = {
  blue: "bg-solid-blue",
  green: "bg-solid-green",
  amber: "bg-solid-amber",
  red: "bg-solid-red",
  violet: "bg-solid-violet",
  teal: "bg-solid-teal",
  pink: "bg-solid-pink",
  gray: "bg-solid-gray",
}
